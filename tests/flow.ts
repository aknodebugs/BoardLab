// Strom & Wärme (core/current/flow): Zusammenführung W/A → Lasten und Leistungen, Rechnung mehrerer Netze,
// Strom je Leiterbahn, Treffer unter dem Mauszeiger, Abbildung der alten Schritt-Kennungen.
//   npx tsx tests/flow.ts
import type { Board, Footprint, Pad } from '../src/core/model'
import { planFlow, simulateNets, trackFlows, hitFlow, ipc2221Rise, setTerminal, isGroundNet, type NetTerms } from '../src/core/current/flow'
import { defaultCurrentSettings } from '../src/core/current/solver'
import { ipc2221Current } from '../src/core/checks'
import type { AutoPower } from '../src/core/thermal/autoPower'
import { normalizeTab, legacyView, stepNumber, STEPS, TAB_HELP, TAB_LABEL } from '../src/renderer/src/tabs'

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
}

if (failed) { console.log(`\n${failed} Prüfung(en) fehlgeschlagen`); process.exit(1) }
console.log('\nStrom & Wärme: alles in Ordnung')
