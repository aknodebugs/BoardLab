// Strom & Wärme (core/current/flow): Zusammenführung W/A → Lasten und Leistungen, Rechnung mehrerer Netze,
// Strom je Leiterbahn, Treffer unter dem Mauszeiger, Abbildung der alten Schritt-Kennungen.
//   npx tsx tests/flow.ts
import { readFileSync } from 'node:fs'
import type { Board, Footprint, Pad } from '../src/core/model'
import { planFlow, simulateNets, trackFlows, hitFlow, ipc2221Rise, setTerminal, isGroundNet, type NetTerms } from '../src/core/current/flow'
import { defaultCurrentSettings } from '../src/core/current/solver'
import { ipc2221Current } from '../src/core/checks'
import type { AutoPower } from '../src/core/thermal/autoPower'
import { exact, partPowers, thermalRun, TYP_SPREAD } from '../src/core/thermal/partPower'
import { heatMapsOf } from '../src/core/current/coupled'
import { defaultThermalSettings, simulateThermal, type PartPower } from '../src/core/thermal/solver'
import { flowRun, netTemps, noEnd } from '../src/renderer/src/flowRun'
import type { ResolvedPart } from '../src/core/parts/resolve'
import { OWN_UNDO, normalizeTab, legacyView, stepNumber, STEPS, TAB_HELP, TAB_LABEL } from '../src/renderer/src/tabs'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const near = (a: number | undefined, b: number, rel = 1e-6) => a !== undefined && Math.abs(a - b) <= rel * Math.max(1e-12, Math.abs(b))

const NETS = ['', '+5V', '+3V3', 'GND', 'LED', 'FREI']
const N = (n: string) => NETS.indexOf(n)
const pad = (num: string, x: number, y: number, net: string, size = 1): Pad =>
  ({ num, type: 'smd', shape: 'rect', at: { x, y }, local: { x, y }, rot: 0, size: { x: size, y: size }, rratio: 0, layers: ['F.Cu'], net: N(net) })
const fp = (ref: string, value: string, pads: Pad[]): Footprint => ({ ref, value, lib: '', at: { x: 0, y: 0 }, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false })
const tr = (net: string, ax: number, ay: number, bx: number, by: number, w = 1) => ({ layer: 'F.Cu', a: { x: ax, y: ay }, b: { x: bx, y: by }, w, net: N(net) })

// J1 speist +5V; U1 (Linearregler 5 → 3,3 V) nimmt an Pin 1 auf und gibt an Pin 2 ab; R1 zieht aus +3V3 nach LED;
// U2 (Controller ohne Umrechnungsmodell) hängt an +3V3; U3 (Schaltregler) an +5V; GND ohne Kupfer.
const board: Board = {
  name: 't', source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 },
  outline: [[{ x: -5, y: -5 }, { x: 70, y: -5 }, { x: 70, y: 30 }, { x: -5, y: 30 }]], bbox: { minX: -5, minY: -5, maxX: 70, maxY: 30 },
  graphics: [], texts: [], vias: [], zones: [], nets: NETS, warnings: [],
  tracks: [tr('+5V', 0, 0, 50, 0), tr('+3V3', 50, 10, 60, 10, 0.5), tr('+3V3', 60, 10, 60, 20, 0.5), tr('+5V', 50, 0, 50, -3, 0.3)],
  footprints: [
    fp('J1', 'USB', [pad('1', 0, 0, '+5V'), pad('2', 0, 4, 'GND')]),
    fp('U1', 'AMS1117-3.3', [pad('1', 50, 0, '+5V'), pad('2', 50, 10, '+3V3'), pad('3', 52, 5, 'GND')]),
    fp('R1', '10', [pad('1', 60, 20, '+3V3'), pad('2', 62, 20, 'LED')]),
    fp('U2', 'MCU', [pad('1', 60, 10, '+3V3'), pad('2', 62, 12, 'GND')]),
    fp('U3', 'BUCK', [pad('1', 50, -3, '+5V'), pad('2', 52, -3, 'GND')])
  ]
}
const auto: AutoPower[] = [
  { ref: 'U1', w: 0.85, how: 'berechnet', note: '', amp: { kind: 'vi', v: 1.7, what: 'Uein − Uaus' } },
  { ref: 'R1', how: 'offen', note: '', amp: { kind: 'i2r', r: 10, what: 'R = 10 Ω' } },
  { ref: 'U2', w: 0.33, how: 'typisch', note: '' },
  // Schaltregler 3,3 V aus, η = 0,9: Verlust 0,33 W bei 1 A Ausgang → Eingangsstrom (3,3 + 0,3667)/5 = 0,7333 A
  { ref: 'U3', w: 3.3 * (1 / 0.9 - 1), how: 'berechnet', note: '', amp: { kind: 'vi', v: 3.3 * (1 / 0.9 - 1), what: '' }, supply: { vOut: 3.3, eta: 0.9 } }
]
const volts = new Map([['+5V', 5], ['+3V3', 3.3], ['GND', 0]])
let own: NetTerms = {}
own = setTerminal(own, '+5V', 'J1', '1', { role: 'source', volts: 5 })
own = setTerminal(own, '+3V3', 'U1', '2', { role: 'source' })
own = setTerminal(own, 'FREI', 'X', '1', { role: 'load', current: 2 })
// eigener Wert für R1 in Ampere eingegeben: 0,1 A → 0,1 W (I²R) – so speichert die Liste ihn (Watt)
const eff: Record<string, number> = { U1: 0.85, R1: 0.1, U2: 0.33, U3: 3.3 * (1 / 0.9 - 1) }

// ---------- 1) Zusammenführung ----------
{
  const plan = planFlow(board, own, auto, eff, volts)
  const u1 = plan.terms['+5V'].find(t => t.ref === 'U1'), r1 = plan.terms['+3V3'].find(t => t.ref === 'R1'), u2 = plan.terms['+3V3'].find(t => t.ref === 'U2')
  const u3 = plan.terms['+5V'].find(t => t.ref === 'U3')
  ok(near(u1?.current, 0.5) && u1?.role === 'load' && u1.part === 'U1', `Linearregler: 0,85 W / 1,7 V = 0,5 A als Last an +5V (${u1?.current})`)
  ok(!plan.terms['+3V3'].some(t => t.ref === 'U1' && t.role === 'load'), 'der Regler belastet nicht das Netz, das er selbst speist')
  ok(near(r1?.current, 0.1), `Widerstand: 0,1 W an 10 Ω → 0,1 A Last an +3V3 (${r1?.current})`)
  ok(near(u2?.current, 0.1) && plan.parts.find(p => p.ref === 'U2')?.estimated === true, `ohne Umrechnungsmodell I ≈ P/U = 0,33 W / 3,3 V = 0,1 A, als geschätzt gekennzeichnet (${u2?.current})`)
  ok(near(u3?.current, (3.3 + 3.3 * (1 / 0.9 - 1)) / 5), `Schaltregler: Eingangsstrom (Paus + Verlust)/Uein = ${u3?.current?.toFixed(4)} A`)
  ok(plan.ready.includes('+5V') && plan.ready.includes('+3V3') && !plan.ready.includes('FREI'), 'rechenbar sind die Netze mit Quelle und Last')
  ok(plan.open.some(o => o.net === 'FREI' && o.why === 'keine Quelle'), 'Netz ohne Quelle wird mit Grund genannt')
  ok(plan.parts.find(p => p.ref === 'U1')?.net === '+5V', 'Versorgungsnetz des Reglers ist +5V')
  // eigene Vorgabe am Pin geht der Bauteillast vor
  const own2 = setTerminal(own, '+5V', 'U1', '1', { role: 'load', current: 0.2 })
  const plan2 = planFlow(board, own2, auto, eff, volts)
  const u1s = plan2.terms['+5V'].filter(t => t.ref === 'U1')
  ok(u1s.length === 1 && u1s[0].current === 0.2 && !u1s[0].part, 'eigene Last am Pin ersetzt die Bauteillast (keine Doppelzählung)')
  // Diode in Reihe, Leistung aus dem Netzstrom von +5V geschätzt: nicht noch einmal als Last an +5V (keine Rückkopplung)
  const bD = { ...board, footprints: [...board.footprints, fp('D1', 'SS14', [pad('1', 40, 0, '+5V'), pad('2', 40, 2, 'LED')])] }
  const autoD: AutoPower[] = [...auto, { ref: 'D1', w: 0.5 * 2, how: 'berechnet', note: '', amp: { kind: 'vi', v: 0.5, what: 'Uf' }, current: 2, currentNet: N('+5V') }]
  const planD = planFlow(bD, own, autoD, { ...eff, D1: 1 }, volts)
  ok(!planD.terms['+5V'].some(t => t.ref === 'D1') && /schon enthalten/.test(planD.parts.find(p => p.ref === 'D1')?.why ?? ''), 'aus dem Netzstrom geschätzte Bauteile belasten dasselbe Netz nicht doppelt')
  const planD2 = planFlow(bD, own, autoD, { ...eff, D1: 0.25 }, volts)
  ok(near(planD2.terms['+5V'].find(t => t.ref === 'D1')?.current, 0.5), 'mit eigenem Wert zählt der Bauteilstrom wieder (0,25 W / 0,5 V = 0,5 A)')
  // ohne Quelle an keinem Netz: nur Wärme
  const plan3 = planFlow(board, {}, auto, eff, volts)
  ok(!plan3.ready.length && plan3.parts.every(p => p.amps === undefined && /nur für die Wärme/.test(p.why)), 'ohne Quelle zählen Bauteile nur für die Wärme')
  ok(isGroundNet('SGND') && isGroundNet('/Netzteil/GND') && isGroundNet('PE') && !isGroundNet('0V9'), 'Masse nach der gemeinsamen Namensregel: SGND, Name mit Blattpfad, Schutzleiter')
  ok(isGroundNet('GND') && isGroundNet('/AGND') && !isGroundNet('+5V') && isGroundNet('X0', new Map([['X0', 0]])), 'Masse an Name oder 0 V erkannt')
  // Speicherformat: setTerminal ersetzt, löscht und lässt leere Netze weg
  let t: NetTerms = setTerminal({}, 'A', 'J1', '1', { role: 'load', current: 1 })
  t = setTerminal(t, 'A', 'J1', '1', { role: 'source', volts: 12 })
  ok(t.A.length === 1 && t.A[0].role === 'source' && t.A[0].volts === 12, 'Rolle eines Pins wird ersetzt, Spannung gespeichert')
  ok(!('A' in setTerminal(t, 'A', 'J1', '1', null)), '„offen" entfernt den Eintrag, leeres Netz verschwindet')
}

// ---------- 2) mehrere Netze rechnen, Strom je Bahn ----------
{
  const plan = planFlow(board, own, auto, eff, volts)
  const { results, errors } = simulateNets(board, plan.terms, [...plan.ready, 'FREI'], { ...defaultCurrentSettings, copperTemp: 20 })
  ok(results.length === 2 && results.some(r => r.net === '+5V') && results.some(r => r.net === '+3V3'), `zwei Netze gerechnet (${results.map(r => r.net).join(', ')})`)
  ok(errors.length === 1 && errors[0].net === 'FREI', 'Fehler eines Netzes bricht die übrigen nicht ab')
  const r5 = results.find(r => r.net === '+5V')!, i5 = 0.5 + (3.3 + 3.3 * (1 / 0.9 - 1)) / 5
  ok(near(r5.totalCurrent, i5, 1e-9), `+5V führt Regler- und Schaltregler-Eingangsstrom: ${r5.totalCurrent.toFixed(4)} A`)
  const flows = trackFlows(board, results)
  const main = flows.find(f => f.i === 0)!, stub = flows.find(f => f.i === 3)!, t33 = flows.find(f => f.i === 1)!
  // Hauptbahn 50 × 1 mm führt beide Lasten, die Stichleitung zum Schaltregler nur dessen Strom
  ok(Math.abs(main.amps / i5 - 1) < 0.05, `Hauptbahn +5V: ${main.amps.toFixed(3)} A (soll ${i5.toFixed(3)} A, ±5 %)`)
  ok(Math.abs(stub.amps / 0.7333 - 1) < 0.12, `Stichleitung 0,3 mm: ${stub.amps.toFixed(3)} A (soll 0,733 A, ±12 %)`)
  ok(Math.abs(t33.amps / 0.2 - 1) < 0.08, `+3V3 erste Bahn führt R1 und U2: ${t33.amps.toFixed(3)} A (soll 0,2 A)`)
  ok(Math.abs(main.j / (i5 / 0.035) - 1) < 0.05, `Stromdichte der Hauptbahn ${main.j.toFixed(1)} A/mm²`)
  ok(near(main.cap10, ipc2221Current(1, 0.035, 10, true)), 'zulässiger Strom nach IPC-2221 bei 10 K')
  ok(main.drop > 0 && main.drop < r5.maxDrop + 1e-9, 'Spannungsabfall längs der Bahn zwischen 0 und dem größten Abfall')
  const rise = ipc2221Rise(2, 0.5, 0.035, true)
  ok(Math.abs(ipc2221Current(0.5, 0.035, rise, true) - 2) < 1e-9, `Erwärmung ist die Umkehrung von IPC-2221 (2 A auf 0,5 mm: ${rise.toFixed(1)} K)`)
  ok(near(main.rise, ipc2221Rise(main.amps, 1, 0.035, true)), 'Erwärmung je Bahn aus ihrem Strom')
  // Treffer: Pad vor Bahn, Bahn mit ihrem Strom, daneben nichts
  const hp = hitFlow(board, flows, { x: 0.2, y: 0.1 }, 'F.Cu')
  ok(hp?.kind === 'pad' && hp.ref === 'J1' && hp.pad === '1' && hp.net === '+5V', 'Maus auf dem Pad trifft das Pad')
  const ht = hitFlow(board, flows, { x: 25, y: 0.3 }, 'F.Cu')
  ok(ht?.kind === 'track' && ht.i === 0 && ht.flow === main, 'Maus auf der Bahn trifft die Bahn samt Strom')
  ok(hitFlow(board, flows, { x: 25, y: 5 }, 'F.Cu') === null && hitFlow(board, flows, { x: 25, y: 0 }, 'B.Cu') === null, 'daneben und auf anderer Lage kein Treffer')
}

// ---------- 3) alte Schritt-Kennungen ----------
{
  ok(normalizeTab('thermal') === 'flow' && normalizeTab('current') === 'flow', 'Thermik und Strom führen in „Strom & Wärme"')
  ok(legacyView('thermal') === 'waerme' && legacyView('current') === 'strom' && legacyView('flow') === undefined, 'alte Kennung wählt die passende Ansicht')
  ok(normalizeTab('flow') === 'flow' && normalizeTab('layout') === 'layout' && normalizeTab('gibtsnicht') === 'view' && normalizeTab(undefined) === 'view', 'gültige bleiben, unbekannte fallen auf die Ansicht')
  const ids = STEPS.flatMap(g => g.items.map(i => i[0]))
  ok(!ids.includes('thermal' as never) && !ids.includes('current' as never) && ids.includes('flow'), 'die Leiste hat einen Schritt statt zwei')
  ok(ids.every(k => TAB_HELP[k] && TAB_LABEL[k]), 'jeder Schritt hat Hilfethema und Namen')
  ok(TAB_LABEL.flow === 'Strom & Wärme' && stepNumber('flow') === 7 && stepNumber('emc') === 8 && stepNumber('bom') === 9, 'Nummerierung passt sich an (Strom & Wärme 7, EMV 8, Stückliste 9)')
  ok(STEPS.flatMap(g => g.items.map(i => i[0])).filter(t => !OWN_UNDO.has(t)).join() === 'case,checks,emc,bom' && /if \(OWN_UNDO\.has\(tab\)\) return/.test(readFileSync(new URL('../src/renderer/src/App.tsx', import.meta.url), 'utf8')), 'Strg+Z: Jeder Schritt ohne eigene Behandlung, auch „Gehäuse", bekommt die des Fensters')
}

// ---------- 4) Strom und Wärme zusammen ----------
{
  const T = { ...defaultThermalSettings, maxCells: 6000, frames: 8, gridCheck: false }, C = { ...defaultCurrentSettings, maxCells: 20000, gridCheck: false }
  const terms = (amps: number): NetTerms => ({ '+5V': [{ ref: 'J1', pad: '1', role: 'source', current: 0, volts: 5 }, { ref: 'U1', pad: '1', role: 'load', current: amps }] })
  const parts: PartPower[] = [{ ref: 'U2', power: 0.3, pLo: 0.15, pHi: 0.6 }]
  const warm = flowRun(board, terms(4), ['+5V'], parts, C, T), cold = simulateNets(board, terms(4), ['+5V'], { ...C, copperTemp: 20 })
  ok(warm.state === 'ok' && !!warm.thermal && noEnd(warm) === undefined, `4 A auf 1 mm: Endzustand nach ${warm.coupled.rounds} Runden`)
  // Bahn 50 mm × 1 mm × 35 µm: 1,724e-8 · 0,05 / 35e-9 = 24,6 mΩ bei 20 °C; der Aufschlag gegen die kalte Rechnung ist 0,393 % je K (IEC 60028)
  const t = netTemps(warm.coupled).get('+5V')!, up = warm.coupled.results[0].maxDrop / cold.results[0].maxDrop - 1
  const mean = warm.coupled.temps.find(x => x.net === '+5V' && x.layer === 'F.Cu')!.mean
  ok(Math.abs(up - 0.00393 * (mean - 20)) < 0.1 * 0.00393 * (mean - 20), `Abfall wächst mit der gerechneten Kupfertemperatur: +${(up * 100).toFixed(1)} % bei im Mittel ${mean.toFixed(0)} °C (erwartet ${(0.393 * (mean - 20)).toFixed(1)} %)`)
  ok(Math.abs(warm.thermal!.steadyMax - warm.coupled.thermal.steadyMax) < 0.6 && warm.thermal!.times.length > 2, `Verlauf endet beim gefundenen Endzustand (${warm.thermal!.steadyMax.toFixed(1)} °C, heißeste Stelle ${t.max.toFixed(1)} °C)`)
  const hot = flowRun(board, terms(60), ['+5V'], [], C, T), why = noEnd(hot)
  ok(hot.state === 'durchgehend' && !hot.thermal && why?.title === 'Kein Endzustand' && why.net === '+5V' && /60,0 A in \+5V/.test(why.text), '60 A auf 1 mm: kein Endzustand, mit Netz und Strom, ohne Temperatur')
  ok(!!why?.at && Math.abs(why.at.y) < 2 && why.at.x > 0 && why.at.x < 50, `heißeste Stelle liegt auf der Bahn (${why?.at?.x.toFixed(0)} / ${why?.at?.y.toFixed(1)})`)
  const none = flowRun(board, terms(4), ['GND'], parts, C, T)
  ok(none.state === 'ohne' && !!none.thermal && none.coupled.errors.length === 1, 'kein Netz rechenbar: Wärme der Bauteile bleibt, der Grund steht dabei')
  // Fortschritt läuft vorwärts und endet bei 1
  const f: number[] = []; flowRun(board, terms(1), ['+5V'], parts, C, T, x => f.push(x))
  ok(f.every((x, i) => !i || x >= f[i - 1]) && Math.abs(f[f.length - 1] - 1) < 1e-6, 'Fortschritt nur vorwärts, am Ende 100 %')

  // Bereich: Nur der Anteil der Bauteile schwankt mit ihrer Leistung. Rechnung mit der oberen Leistung liegt im Bereich
  const maps = heatMapsOf(cold.results), r = thermalRun(board, parts, T, maps), top = simulateThermal(board, [{ ref: 'U2', power: 0.6 }], T, undefined, maps), u2 = r.parts[0], b2 = top.parts[0]
  ok(u2.basis!.hi! >= b2.steadyJunction && u2.basis!.lo! < u2.steadyJunction, `U2 ${u2.steadyJunction.toFixed(1)} °C, Bereich bis ${u2.basis!.hi!.toFixed(1)} °C enthält die Rechnung mit doppelter Leistung (${b2.steadyJunction.toFixed(1)} °C)`)
  // 10 A auf der Bahn, U2 mit 1 mW bis 10 mW: Die heißeste Stelle macht der Strom, der zehnfache Wert von U2 ändert sie kaum
  const m10 = heatMapsOf(simulateNets(board, terms(10), ['+5V'], C).results), small: PartPower[] = [{ ref: 'U2', power: 0.001, pLo: 0.0005, pHi: 0.01 }]
  const plain = simulateThermal(board, exact(small), T, undefined, m10), wide = thermalRun(board, small, T, m10), max = simulateThermal(board, [{ ref: 'U2', power: 0.01 }], T, undefined, m10), d0 = plain.basis!.hi! - plain.steadyMax, d1 = wide.basis!.hi! - wide.steadyMax
  ok(wide.basis!.hi! >= max.steadyMax && d1 < 1.1 * d0, `heißeste Stelle auf der Bahn (${wide.steadyMax.toFixed(0)} °C): + ${d1.toFixed(1)} K, ohne den Bereich von U2 + ${d0.toFixed(1)} K`)

  // Liste für den Rechenkern
  const res = new Map([['U1', { rb: 20, ra: Infinity, tMax: 125, uRb: 0.5 }], ['U2', { rb: 30, ra: 80, tMax: 85, uRb: 0.25 }]]) as unknown as Map<string, ResolvedPart>
  const list = partPowers({ U1: 0.85, U2: 0.33, R1: 0.1, U3: 0 }, { R1: 0.1 }, [{ ...auto[0], basis: { method: '', lo: 0.6, hi: 1.2 } }, auto[2], { ref: 'R1', how: 'offen', note: '' }], res)
  const [a1, a2, a3] = list
  ok(list.length === 3 && a1.uRb === 0.5 && a1.pLo === 0.6 && a1.pHi === 1.2 && a1.ra === undefined && a1.tMax === 125, 'gerechnete Leistung mit Bereich, Unsicherheit des Wärmewiderstands dabei')
  ok(near(a2.pLo, 0.33 / TYP_SPREAD) && near(a2.pHi, 0.33 * TYP_SPREAD) && a2.ra === 80, 'typischer Wert ohne Bereich: halb bis doppelt')
  ok(a3.power === 0.1 && a3.pLo === undefined && a3.pHi === undefined, 'eigener Wert gilt als genau')
}

if (failed) { console.log(`\n${failed} Prüfung(en) fehlgeschlagen`); process.exit(1) }
console.log('\nStrom & Wärme: alles in Ordnung')
