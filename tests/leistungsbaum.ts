// Leistungsbaum (core/current/tree, stages, plugs, treeUse): Aus Versorgung und Last an den Steckern folgen alle Ströme.
// Die erwarteten Werte sind von Hand gerechnet und stehen mit dem Rechenweg in der Meldung. Alle Schaltungen sind hier gebaut.
//   npx tsx tests/leistungsbaum.ts
import type { PkgInfo, PkgKind } from '../src/core/packages'
import type { Board, Footprint } from '../src/core/model'
import { plugRows, readPlugText, setPlug, type PlugInput } from '../src/core/current/plugs'
import { applyPlugs, treeReport } from '../src/core/current/plugAsk'
import { powerTree, type PowerTree } from '../src/core/current/tree'
import { ampConflicts, loadName, plugFlow, plugPowers, treeAmps } from '../src/core/current/treeUse'
import { autoPowers, unproven } from '../src/core/thermal/autoPower'
import { netCurrents } from '../src/core/current/ampacity'
import { rulesOf } from '../src/core/rules'
import { cleanExtras } from '../src/core/edit/projectExtras'

let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }
const near = (a: number | undefined, b: number, tol = 0.02) => a !== undefined && Math.abs(a - b) <= tol * Math.abs(b)
const z = (v: number | undefined) => v === undefined ? 'fehlt' : String(+v.toPrecision(4)).replace('.', ',')

type Spec = [ref: string, value: string, lib: string, pads: Record<string, string>]
/** Kleine Schaltung: je Teil Pinname → Netz; mehrere Pads mit gleichem Pinnamen als „D/2" */
function make(list: Spec[], volts: Record<string, number> = {}, plugs?: Record<string, PlugInput>): Board {
  const nets = ['', ...new Set(list.flatMap(s => Object.values(s[3])))]
  const footprints = list.map(([ref, value, lib, pads], k) => ({ ref, value, lib, props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, side: 'top', at: { x: k * 20, y: 0, rot: 0 }, localGraphics: [], graphics: [], texts: [], models: [],
    pads: Object.entries(pads).map(([pin, n], i) => ({ num: String(i + 1), pin: pin.split('/')[0], type: 'smd', shape: 'rect', local: { x: i * 2, y: 0 }, lrot: 0, w: 1, h: 1, at: { x: k * 20 + i * 2, y: 0 }, size: { x: 1, y: 1 }, rot: 0, layers: ['F.Cu'], net: nets.indexOf(n) })) }) as unknown as Footprint)
  return { name: 'Probe', nets, footprints, tracks: [], vias: [], zones: [], graphics: [], texts: [], outline: [], copperLayers: ['F.Cu', 'B.Cu'], copperThickness: {}, thickness: 1.6, bbox: { minX: 0, minY: 0, maxX: 100, maxY: 100 }, warnings: [],
    ...(Object.keys(volts).length ? { netVolts: Object.fromEntries(Object.entries(volts).map(([n, v]) => [n, { min: v, nom: v, max: v, source: 'nutzer' as const }])) } : {}), ...(plugs ? { plugs } : {}) } as unknown as Board
}
const R = 'Resistor_SMD:R_1206_3216Metric', C = 'Capacitor_SMD:C_1206_3216Metric', Q = 'Package_TO_SOT_THT:TO-220-3_Vertical', D = 'Diode_SMD:D_SMA', L = 'Inductor_SMD:L_12x12mm', K2 = 'TerminalBlock:TerminalBlock_bornier-2_P5.08mm', SO8 = 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', S5 = 'Package_TO_SOT_SMD:SOT-23-5'
const j2 = (ref: string, a: string, b = 'GND'): Spec => [ref, 'Klemme', K2, { 1: a, 2: b }], cap = (ref: string, a: string, b = 'GND', v = '10uF'): Spec => [ref, v, C, { 1: a, 2: b }]
const fet = (ref: string, g: string, d: string, s: string, v = 'IRFB4115'): Spec => [ref, v, Q, { G: g, D: d, S: s }]
const flow = (b: Board, t: PowerTree, n: string) => t.flows.get(b.nets.indexOf(n))
const KIND: [RegExp, PkgKind, number, number][] = [[/^R_/, 'chipR', 3.2, 1.6], [/^C_/, 'chipC', 3.2, 1.6], [/^TO-220/, 'to220', 10, 15], [/^D_/, 'diode', 4.3, 2.6], [/^L_/, 'chipL', 12, 12], [/^(Term|JST)/, 'terminal', 10, 8], [/./, 'gullwing', 6.5, 3.5]]
const pkgsOf = (b: Board) => new Map(b.footprints.map(f => { const n = f.lib.split(':')[1], [, kind, l, w] = KIND.find(([re]) => re.test(n))!; return [f.ref, { kind, cx: 0, cy: 0, l, w, h: 1, theta: 60, label: kind } as PkgInfo] as const }))
const autos = (b: Board) => plugPowers({ board: b, pkgs: pkgsOf(b) })

// ---------------------------------------------------------------- Gegentaktwandler mit Brückenendstufe
const amp = (trafo: string): Spec[] => [
  j2('J1', 'VIN', 'GND'), cap('C1', 'VIN', 'GND', '1000uF'), ['T1', trafo, 'Eigene:ETD44', { 1: 'P1', 2: 'VIN', 3: 'P2', 4: 'S1', 5: 'GND', 6: 'S2' }],
  fet('Q1', 'G1', 'P1', 'GND'), fet('Q2', 'G1', 'P1', 'GND'), fet('Q3', 'G2', 'P2', 'GND'), fet('Q4', 'G2', 'P2', 'GND'),
  ['D1', 'STPS30150CT', Q, { A: 'S1', K: 'VPP', 'A/2': 'S2' }], ['D2', 'STPS30150CT', Q, { 'A': 'VNN', 'K': 'S1' }], ['D3', 'STPS30150CT', Q, { 'A': 'VNN', 'K': 'S2' }], cap('C2', 'VPP', 'GND', '1000uF'), cap('C3', 'GND', 'VNN', '1000uF'),
  fet('Q5', 'G5', 'VPP', 'SWA'), fet('Q6', 'G6', 'SWA', 'VNN'), fet('Q7', 'G7', 'VPP', 'SWB'), fet('Q8', 'G8', 'SWB', 'VNN'), ['L1', '10uH', L, { 1: 'SWA', 2: 'OUTA' }], ['L2', '10uH', L, { 1: 'SWB', 2: 'OUTB' }], cap('C4', 'OUTA', 'OUTB', '1uF'), j2('J2', 'OUTA', 'OUTB')
]
console.log('Gegentaktwandler und Brückenendstufe')
{
  const b = make(amp('Übertrager ETD44, 3+3 : 6+6 Wdg.'), { VIN: 24 }, { OUTA: { ohm: 4 } }), t = powerTree(b), rows = plugRows(b), out = rows.find(r => r.kind === 'ton')
  ok(rows.filter(r => r.role === 'quelle').length === 1 && rows.find(r => r.role === 'quelle')!.nets.map(n => b.nets[n]).join() === 'VIN', 'genau eine Versorgung, am Netz VIN')
  ok(!!out && out.nets.map(n => b.nets[n]).sort().join() === 'OUTA,OUTB' && out.main, 'beide Ausgänge sind eine Zeile: Lautsprecher zwischen OUTA und OUTB')
  ok(t.questions.length === 0 && !t.notes.length, `keine Rückfrage, kein Hinweis (${[...t.questions.map(q => q.text), ...t.notes].join(' | ')})`)
  // Hand: Schienen ±24 V · 2 · 0,94 = ±45,1 V, am Scheitel weitere 6 % weniger; Û = 2 · 45,1 · 0,94 · 0,92 = 78,0 V
  const p = 78.04 ** 2 / 8, iq = p / 0.94 / 0.94 / 24
  ok(near(flow(b, t, 'VPP') && t.volts.get(b.nets.indexOf('VPP')), 45.1), `Schiene aus den Windungen: 24 V · 6/3 · 0,94 = 45,1 V (${z(t.volts.get(b.nets.indexOf('VPP')))})`)
  ok(near(flow(b, t, 'OUTA')?.amps, 78.04 / Math.SQRT2 / 4), `Lautsprecherstrom 78,0 V / (√2 · 4 Ω) = 13,8 A effektiv (${z(flow(b, t, 'OUTA')?.amps)})`)
  ok(near(t.sources[0].amps, iq, 0.03), `Batteriestrom ${z(p)} W / 0,94 / 0,94 / 24 V = ${z(iq)} A (${z(t.sources[0].amps)})`)
  ok(near(t.sources[0].eff, iq * Math.sqrt(1.5), 0.03), `Der Tonstrom pulsiert: effektiv √1,5 · Mittelwert = ${z(iq * Math.sqrt(1.5))} A (${z(t.sources[0].eff)})`)
  ok(near(flow(b, t, 'P1')?.eff, iq * Math.sqrt(1.5) / Math.SQRT2, 0.03), `je Primärhälfte Ieff/√2 = ${z(iq * Math.sqrt(1.5) / Math.SQRT2)} A (${z(flow(b, t, 'P1')?.eff)})`)
  ok(t.sources[0].lo < t.sources[0].amps && t.sources[0].hi > t.sources[0].amps * 1.05, `mit Bereich (${z(t.sources[0].lo)} bis ${z(t.sources[0].hi)} A)`)
  ok(!!t.balance && near(t.balance.output + t.balance.loss, t.balance.input, 0.01), `Energiebilanz: ${z(t.balance?.input)} W = ${z(t.balance?.output)} W + ${z(t.balance?.loss)} W Verlust`)
  const a = autos(b), d = a.find(x => x.ref === 'D1')
  ok(d?.how === 'berechnet' && near(d.current, p / 0.94 / 90.24, 0.05), `Gleichrichter rechnet mit dem Mittelwert der Schiene (${z(d?.current)} A)`)
  ok(a.length > 10 && a.filter(x => x.ref === 'T1' || x.ref === 'Q1').length === 2 && a.filter(x => x.ref === 'T1' || x.ref === 'Q1').every(x => unproven(x) && (x.w ?? 0) > 0), 'Anteile aus dem Wirkungsgrad haben einen Wert, gelten aber nicht als geprüft')
}
{
  const b = make(amp('Übertrager ETD44'), { VIN: 24 }, { OUTA: { ohm: 4 } }), t = powerTree(b)
  ok(t.questions.length === 1 && t.questions[0].key === '#T1' && t.questions[0].units.join() === 'watts', `ohne Windungsverhältnis genau eine Frage nach der Leistung (${t.questions.map(q => q.text).join(' | ')})`)
  ok(t.sources[0].least === true && !(flow(b, t, 'VIN')?.amps ?? 0) && flow(b, t, 'VIN')?.complete === false, 'bis dahin kein geratener Strom, das Netz gilt als unvollständig')
  const u = powerTree(setPlug(b, '#T1', { watts: 900 })); ok(!u.questions.length && near(u.sources[0].amps, 900 / 0.94 / 24, 0.01), `mit 900 W: 900 / 0,94 / 24 V = 39,9 A (${z(u.sources[0].amps)})`)
}

// ---------------------------------------------------------------- Regler hintereinander, Schiene am Stecker
console.log('Abwärtswandler, Linearregler, Schiene nach außen')
const chain: Spec[] = [
  j2('J1', '12V_IN'), ['F1', '3A', 'Fuse:Fuse_1812', { 1: '12V_IN', 2: 'VIN' }], cap('C1', 'VIN'), ['U1', 'TPS54331', SO8, { VIN: 'VIN', GND: 'GND', PH: 'SW', VSENSE: 'FB', BOOT: 'BST' }], ['L1', '10uH', L, { 1: 'SW', 2: '5V' }], cap('C2', '5V'), ['R1', '10k', R, { 1: '5V', 2: 'FB' }], ['R2', '1.91k', R, { 1: 'FB', 2: 'GND' }],
  ['U2', 'AMS1117-3.3', 'Package_TO_SOT_SMD:SOT-223-3_TabPin2', { GND: 'GND', VOUT: '3V3', VIN: '5V' }], cap('C3', '3V3'), ['R3', '33', R, { 1: '3V3', 2: 'GND' }], j2('J2', '5V'), ['J3', 'Stecker', K2, { 1: '5V', 2: 'GND' }]
]
{
  const b = make(chain, {}, {}), rows = plugRows(b), five = rows.filter(r => r.nets.some(n => b.nets[n] === '5V')), t = powerTree(b)
  ok(five.length === 1 && five[0].refs.join() === 'J2,J3' && five[0].pins === 2, 'dasselbe Netz an zwei Steckern ist eine Zeile')
  ok(five[0].role === 'last' && !five[0].main && /U1/.test(five[0].why), `die Schiene kommt von der Platine, also Abgang (${five[0].why})`)
  ok(t.unset.length === 1 && flow(b, t, 'VIN')?.complete === false && flow(b, t, '3V3')?.complete === true, 'ohne Angabe bleibt der Eingang ein Mindestwert, die 3,3-V-Schiene ist bekannt')
  const c = setPlug(b, '5V', { amps: 1 }), u = powerTree(c), i5 = 1 + 3.3 / 33 + 0.005 + 5 / 11910
  ok(near(flow(c, u, 'SW')?.amps, i5, 0.01), `5-V-Schiene: 1 A + 3,3 V/33 Ω + Ruhestrom = ${z(i5)} A (${z(flow(c, u, 'SW')?.amps)})`)
  ok(near(u.sources[0].amps, 5 * i5 / 12 / 0.88, 0.05), `Eingang 5 V · ${z(i5)} A / (0,88 · 12 V) = ${z(5 * i5 / 12 / 0.88)} A (${z(u.sources[0].amps)})`)
  ok(flow(c, u, 'VIN')?.complete === true, 'mit der Angabe ist der Eingang vollständig')
  const none = powerTree(setPlug(b, '5V', { amps: 0 })); ok(!none.unset.length && flow(b, none, 'VIN')?.complete === true, '0 A heißt: nichts angeschlossen')
  const own = powerTree(setPlug(c, '=5V', { amps: 2 })); ok(near(flow(c, own, 'SW')?.amps, 2, 0.001) && own.sources[0].amps > u.sources[0].amps * 1.7, 'eigener Strom für die ganze Schiene geht vor')
  const u2 = (x: Board) => autos(x).find(a => a.ref === 'U2'), w = u2(c)
  ok(near(w?.w, (5 - 3.3) * 0.1 + 5 * 0.005, 0.03) && !unproven(w!), `Linearregler (5 − 3,3) V · 0,1 A + 5 V · 5 mA = 0,195 W (${z(w?.w)})`)
  const f = plugFlow(c, {}, [], {}); ok(f.ready.includes('VIN') && f.terms['5V'].some(q => q.ref === 'J2' && q.role === 'load') && f.terms['5V'].some(q => q.ref === 'L1' && q.role === 'source'), 'Quellen und Lasten je Pad für Spannungsabfall und Engstellen')
  const mine = plugFlow(c, { VIN: [{ ref: 'F1', pad: '2', role: 'source', current: 0 }, { ref: 'U1', pad: '1', role: 'load', current: 9 }] }, [], {}); ok(mine.terms.VIN.some(q => q.current === 9) && !mine.fromTree.includes('VIN'), 'eigene Angaben je Pin gehen vor')
  const half = { ...c, loadCases: [{ name: 'halb', load: 50, duty: 0.25, on: true as const }] }, h = powerTree(half)
  ok(near(flow(half, h, 'SW')?.amps, i5 - 0.5, 0.01), 'Betriebsfall 50 %: halber Strom am Stecker')
  ok(near(treeAmps(half).get('SW')?.a, (i5 - 0.5) / 2, 0.01), 'Tastgrad 25 %: Effektivwert im Kupfer mal √0,25')
  ok(near(u2(half)?.w, u2(c)!.w! / 4, 0.02), 'Tastgrad 25 %: ein Viertel der Wärme')
}
{
  const b = make(chain), old = autoPowers({ board: b, pkgs: pkgsOf(b) })
  ok(old.length > 3 && JSON.stringify(autos(b)) === JSON.stringify(old), 'ohne Angaben an den Steckern rechnet alles wie bisher')
  ok(plugFlow(b, {}, [], {}).ready.length === 0 && treeAmps(b).size === 0, 'und es entstehen keine Ströme von selbst')
}

// ---------------------------------------------------------------- Motoren
console.log('Motorbrücken')
{
  const half = (k: string, a: number): Spec[] => [fet(`Q${a}`, `GH${k}`, 'VM', `PH${k}`), fet(`Q${a + 1}`, `GL${k}`, `PH${k}`, `SH${k}`), [`R${a}`, '0.001', R, { 1: `SH${k}`, 2: 'GND' }]]
  const b = make([j2('J1', 'VM'), cap('C1', 'VM', 'GND', '1000uF'), ...half('U', 1), ...half('V', 3), ...half('W', 5), ['J2', 'Motor', K2, { 1: 'PHU', 2: 'PHV', 3: 'PHW' }]], { VM: 48 }, { PHU: { amps: 20 } }), t = powerTree(b)
  // Hand: P = √1,5 · 48 V · 20 A = 1176 W, durch 0,98 und 48 V
  ok(plugRows(b).filter(r => r.kind === 'dreh').length === 1 && near(t.sources[0].amps, Math.sqrt(1.5) * 20 / 0.98, 0.01), `Drehstrom: √1,5 · 20 A / 0,98 = 25 A Gleichstrom (${z(t.sources[0].amps)})`)
  ok(near(flow(b, t, 'PHV')?.amps, 20, 0.001) && near(flow(b, t, 'SHU')?.eff, 20 / Math.SQRT2, 0.001), 'jede Phase 20 A, im Fußpunkt 20/√2')
  const bad = powerTree(setPlug(b, 'PHU', { ohm: 0.1 })); ok(bad.sources[0].least === true && !bad.sources[0].amps, 'Wicklungswiderstand allein wird nicht als Last genommen')
}
{
  const b = make([j2('J1', '12V'), cap('C1', '12V'), fet('Q1', 'G1', '12V', 'MA'), fet('Q2', 'G2', 'MA', 'GND'), fet('Q3', 'G3', '12V', 'MB'), fet('Q4', 'G4', 'MB', 'GND'), j2('J2', 'MA', 'MB')], {}, { MA: { amps: 5 } }), t = powerTree(b)
  ok(near(t.sources[0].amps, 5 / 0.96, 0.01), `Vollbrücke mit Gleichstrommotor 5 A: 5 / 0,96 = 5,21 A (${z(t.sources[0].amps)})`)
}
{
  // Zwei Transistoren in Reihe unter einer Last sind keine Brücke
  const b = make([j2('J1', '12V'), cap('C1', '12V'), fet('Q1', 'G1', 'OUT', 'X'), fet('Q2', 'G2', 'X', 'GND'), j2('J2', '12V', 'OUT')], {}, {}), t = powerTree(b)
  ok(!t.sources[0]?.children.some(n => /brücke/i.test(n.title)), 'zwei Schalter in Reihe werden nicht als Brücke gelesen')
}
{
  const b = make([j2('J1', '12V'), cap('C1', '12V'), fet('Q1', 'G1', 'FAN', 'GND', 'AO3400'), ['R1', '10k', R, { 1: 'G1', 2: 'GND' }], j2('J2', '12V', 'FAN')], {}, {}), r = plugRows(b).find(x => x.kind === 'schalt'), t = powerTree(b)
  ok(!!r && b.nets[r.back!] === '12V' && t.sources[0].least === true, 'geschalteter Ausgang erkannt, ohne Angabe offen')
  const u = powerTree(setPlug(b, 'FAN', { watts: 6 })); ok(near(u.sources[0].amps, 0.5, 0.001) && near(flow(b, u, 'FAN')?.amps, 0.5, 0.001), '6 W an 12 V: 0,5 A in Schiene und Schalter')
}

// ---------------------------------------------------------------- weitere Stufen
console.log('Aufwärtswandler, Ladungspumpe, Sperrwandler, Unbekanntes')
{
  const b = make([['BT1', 'LiPo 3.7V', 'Connector_JST:JST_PH_B2B-PH-K_1x02_P2.00mm_Vertical', { '+': 'VBAT', '-': 'GND' }], cap('C1', 'VBAT'), ['L1', '2.2uH', L, { 1: 'VBAT', 2: 'SW' }], ['U1', 'MT3608', S5, { SW: 'SW', GND: 'GND', FB: 'FB', EN: 'VBAT', IN: 'VBAT' }], ['D1', 'SS34', D, { K: '5V', A: 'SW' }], cap('C2', '5V'), ['R1', '73.3k', R, { 1: '5V', 2: 'FB' }], ['R2', '10k', R, { 1: 'FB', 2: 'GND' }], j2('J1', '5V')], { VBAT: 3.7 }, { '5V': { amps: 1 } }), t = powerTree(b)
  ok(near(t.sources[0]?.amps, 5 / 0.86 / 3.7, 0.1), `Aufwärtswandler 5 V · 1 A / (0,86 · 3,7 V) = 1,57 A (${z(t.sources[0]?.amps)})`)
}
{
  const b = make([j2('J1', '12V'), cap('C1', '12V'), ['T1', 'Übertrager EE16', 'Eigene:EE16', { 1: '12V', 2: 'DRAIN', 3: 'SEC', 4: 'GND2' }], fet('Q1', 'G1', 'DRAIN', 'CS'), ['R1', '0.05', R, { 1: 'CS', 2: 'GND' }], ['D1', 'SS56', D, { A: 'SEC', K: '5V_ISO' }], cap('C2', '5V_ISO', 'GND2'), j2('J2', '5V_ISO', 'GND2')], {}, { '5V_ISO': { amps: 2 } }), t = powerTree(b)
  ok(near(t.sources[0]?.amps, 10 / 0.82 / 12, 0.02), `Sperrwandler 5 V · 2 A / (0,82 · 12 V) = 1,02 A (${z(t.sources[0]?.amps)}; ${t.notes.join(' ')} ${t.questions.map(q => q.text).join(' ')})`)
}
{
  const b = make([j2('J1', '24V'), cap('C1', '24V'), ['U1', 'XQ7731', SO8, { VIN: '24V', GND: 'GND', VOUT: 'VX' }], cap('C2', 'VX'), j2('J2', 'VX')], {}, {}), t = powerTree(b), q = t.questions.filter(x => x.key.startsWith('#'))
  ok(t.questions.length === 1 && q.length === 1 && /U1/.test(q[0].text), `unbekannter Baustein mit Ein- und Ausgang: genau eine Frage (${t.questions.map(x => x.text).join(' | ')})`)
  ok(!(flow(b, t, '24V')?.amps ?? 0) && t.sources[0].least === true, 'und kein geratener Strom')
  ok(near(powerTree(setPlug(b, '#U1', { watts: 48 })).sources[0].amps, 2, 0.01), 'mit 48 W: 2 A bei 24 V')
}
{
  const b = make([j2('J1', 'VCC_EXT'), cap('C1', 'VCC_EXT'), ['U1', 'AMS1117-3.3', 'Package_TO_SOT_SMD:SOT-223-3_TabPin2', { GND: 'GND', VOUT: '3V3', VIN: 'VCC_EXT' }], cap('C2', '3V3'), ['R1', '100', R, { 1: '3V3', 2: 'GND' }]], {}, {}), t = powerTree(b)
  ok(t.questions.length === 1 && t.questions[0].units.join() === 'volts' && !t.sources.length, `fehlt die Spannung, wird genau danach gefragt (${t.questions.map(x => x.text).join(' | ')})`)
}

{
  // Gate-Treiber: Eigenbedarf und Gate-Ladung, nicht die Pulsspitze seiner Ausgänge. Hand: 0,7 mA + 2 · 60 nC · 100 kHz = 12,7 mA
  const b = make([j2('J1', '12V'), cap('C1', '12V'), ['R9', '100', R, { 1: '12V', 2: 'VG' }], cap('C2', 'VG'), ['U1', 'UCC27524ADR', SO8, { ENBA: 'VG', INA: 'PA', GND: 'GND', INB: 'PB', OUTB: 'G2', VDD: 'VG', OUTA: 'G1', ENBB: 'VG' }], fet('Q1', 'G1', 'LA', 'GND'), fet('Q2', 'G2', 'LB', 'GND'), j2('J2', '12V', 'LA'), j2('J3', '12V', 'LB')], {}, { LA: { amps: 0 }, LB: { amps: 0 } }), t = powerTree(b)
  ok(near(t.sources[0]?.amps, 0.0127, 0.1), `Gate-Treiber mit zwei Transistoren rund 12,7 mA (${z((t.sources[0]?.amps ?? 0) * 1000)} mA)`)
  ok(!t.notes.length && near((t.balance?.output ?? 0) + (t.balance?.loss ?? 0), t.balance?.input ?? 1, 0.01), `und die Bilanz geht auch hinter einem Vorwiderstand auf (${t.notes.join(' ')})`)
}

// ---------------------------------------------------------------- rückwärts und Widersprüche
console.log('Von der Quelle zur Last, Widersprüche')
{
  const s: Spec[] = [j2('J1', '12V'), cap('C1', '12V'), fet('Q1', 'G1', '12V', 'MA'), fet('Q2', 'G2', 'MA', 'GND'), fet('Q3', 'G3', '12V', 'MB'), fet('Q4', 'G4', 'MB', 'GND'), j2('J2', 'MA', 'MB')]
  const b = make(s, {}, { '12V': { amps: 10 } }), t = powerTree(b)
  ok(near(flow(b, t, 'MA')?.amps, 9.6, 0.01) && !t.questions.length, `Quelle höchstens 10 A, Last nicht angegeben: 10 A · 0,96 = 9,6 A am Motor (${z(flow(b, t, 'MA')?.amps)})`)
  ok(t.notes.some(n => /zurückgerechnet/.test(n)), 'und das steht dabei')
  const c = make(s, {}, { '12V': { amps: 3 }, MA: { amps: 10 } }); ok(powerTree(c).notes.some(n => /höchstens 3 A/.test(n)), 'Last größer als die Quelle: Hinweis')
}
{
  const b = make([...chain.slice(0, -2), ['J2', 'Signal', K2, { 1: '3V3', 2: 'GND' }]], {}, { '3V3': { amps: 3 } }); ok(powerTree(b).notes.some(n => /U2.*Grenze/.test(n)), 'Regler über seiner Grenze: Hinweis')
}

// ---------------------------------------------------------------- Unbekannte Wege, Eingaben, Stufen aus Einzelteilen
console.log('Unbekannter Lastweg macht den Strom zum Mindestwert')
const res = (ref: string, a: string, b: string, v: string, lib = R): Spec => [ref, v, lib, { 1: a, 2: b }], dio = (ref: string, v: string, a: string, k: string, lib = D): Spec => [ref, v, lib, { A: a, K: k }], coil = (ref: string, a: string, b: string): Spec => [ref, '47uH', L, { 1: a, 2: b }]
const mcu: Spec[] = [['U8', 'LM7805', Q, { VIN: '+12V', GND: 'GND', VOUT: '+5V' }], cap('C8', '+5V'), ['U9', 'STM32F103', SO8, { VDD: '+5V', GND: 'GND', PA1: 'G1' }]], RELAY = 'Relay_THT:Relay_SPDT', head = (n = '+12V'): Spec[] => [j2('J1', n), cap('C1', n, 'GND', '470uF')]
const run = (list: Spec[], say: Record<string, string> = {}, volts: Record<string, number> = {}) => { const b = applyPlugs(make(list, volts), say), t = powerTree(b); return { b, t, f: (n: string) => flow(b, t, n), p: (ref: string) => autos(b).find(a => a.ref === ref), all: [...t.notes, ...t.questions.map(q => q.text)].join(' | ') } }
const relay: Spec[] = [...head(), ['K1', 'G5LE-1 DC12', RELAY, { A1: '+12V', A2: 'KC', COM: '+12V', NO: 'OUT1' }], fet('Q1', 'G1', 'KC', 'GND', '2N7002'), j2('J2', 'OUT1'), ...mcu]
for (const [name, list] of [
  ['Relaiskontakt', relay], ['Leistungsschalter zur Plusseite', [...head(), ['U1', 'BTS50085-1TMA', SO8, { VBB: '+12V', IN: 'IN1', OUT: 'OUT1', GND: 'GND' }], j2('J2', 'OUT1'), ...mcu]], ['fremder Baustein mit Ausgang', [...head(), ['U1', 'XQ4711', SO8, { VS: '+12V', IN: 'IN1', OUT: 'OUT1', GND: 'GND' }], j2('J2', 'OUT1'), ...mcu]],
  ['Transistorfeld mit Ventil', [...head(), ['U1', 'ULN2803A', SO8, { '1B': 'G1', '1C': 'O1', COM: '+12V', GND: 'GND' }], j2('J2', '+12V', 'O1'), ...mcu]], ['Doppeltransistor', [...head(), ['Q1', 'IRF7313', SO8, { S1: 'GND', G1: 'G1', D1: 'O1', S2: 'GND', G2: 'G2', D2: 'O2' }], j2('J2', '+12V', 'O1'), ...mcu]],
  ['Leuchtdioden mit 4,7 Ω', [...head(), res('R1', '+12V', 'LA', '4R7'), ['D1', 'XPE2 LED', 'LED_SMD:LED_3535', { A: 'LA', K: 'L2' }], ['D2', 'XPE2 LED', 'LED_SMD:LED_3535', { A: 'L2', K: 'GND' }], ...mcu]], ['Motor ohne Nennwert', [...head(), ['M1', 'Pumpe', 'Eigene:Pumpe', { 1: '+12V', 2: 'MD' }], fet('Q1', 'G1', 'MD', 'GND'), ...mcu]],
  ['Lötfahne an der Schiene', [...head(), ['X5', 'Lötfahne', 'Eigene:Fahne', { 1: '+12V' }], ...mcu]], ['Schraubanschluss an der Schiene', [...head(), ['H4', 'M4 Einpressmutter', 'Eigene:M4', { 1: '+12V' }], ...mcu]],
  ['Emitterfolger auf Klemme', [...head(), ['Q1', 'BD139', Q, { B: 'G1', C: '+12V', E: 'OUT1' }], j2('J2', 'OUT1'), ...mcu]]
] as [string, Spec[]][]) { const x = run(list, { J1: '12 V' }); ok(x.f('+12V')?.complete === false && x.t.sources[0].least === true && x.t.questions.length + x.t.unset.length > 0, `${name}: mindestens (${x.t.questions[0]?.text ?? `ohne Angabe: ${x.t.unset[0]?.title}`})`) }
{
  const x = run(relay, { J1: '12 V', J2: '10 A' }); ok(near(x.f('+12V')?.amps, 10.05, 0.01) && x.f('+12V')?.complete === true, 'mit 10 A an der Klemme fließen sie durch den Kontakt und die Schiene')
  const m = run([...head(), ['M1', 'Pumpe 12V 3A', 'Eigene:Pumpe', { 1: '+12V', 2: 'MD' }], fet('Q1', 'G1', 'MD', 'GND'), ['HE1', 'Heizfolie 40W', 'Eigene:Folie', { 1: '+12V', 2: 'GND' }]], { J1: '12 V' }); ok(near(m.f('+12V')?.amps, 3 + 40 / 12, 0.01) && near(m.f('MD')?.amps, 3, 0.01), `Nennwerte im Text zählen: 3 A + 40 W / 12 V = 6,33 A (${z(m.f('+12V')?.amps)})`)
  const px = run([j2('J1', '+5V'), ...Array.from({ length: 50 }, (_, i): Spec => ['LED' + (i + 1), 'WS2812B', 'LED_SMD:LED_WS2812B', { VDD: '+5V', DOUT: 'D' + (i + 1), VSS: 'GND', DIN: 'D' + i }])], { J1: '5 V' }); ok(near(px.f('+5V')?.amps, 3, 0.02), `50 Leuchtdioden mit Treiber: 50 · 60 mA = 3 A (${z(px.f('+5V')?.amps)})`)
  const h = run([...head(), res('R1', '+12V', 'HD', '4R7 25W', 'Resistor_THT:R_Axial_Power_L25'), fet('Q1', 'G1', 'HD', 'GND', 'IRLZ44N'), ...mcu], { J1: '12 V' }); ok(near(h.f('HD')?.amps, 12 / 4.7, 0.01) && near(h.p('R1')?.w, 144 / 4.7, 0.02) && near(h.p('Q1')?.w, 2.553 ** 2 * 0.033, 0.05), `geschalteter Heizwiderstand 12 V / 4,7 Ω = 2,55 A, 30,6 W; Schalter 0,21 W (${z(h.p('R1')?.w)}, ${z(h.p('Q1')?.w)})`)
}
{
  const lug = (n: string, ref = 'X5', v = 'Lötfahne'): Spec => [ref, v, 'Eigene:Fahne', { 1: n, 2: n }], x = run([...head(), lug('+12V'), ...mcu], { J1: '12 V', X5: '6 A' }), none = run([...head(), lug('+12V'), ...mcu], { J1: '12 V', X5: 'nichts' })
  ok(near(x.f('+12V')?.amps, 6.04, 0.01) && x.f('+12V')?.complete === true && none.f('+12V')?.complete === true && !none.t.unset.length, 'mit 6 A oder „nichts" an der Lötfahne ist die Schiene wieder vollständig')
  const still = run([...head(), lug('GND', 'H1', 'M3 Befestigung'), lug('GND', 'KK1', 'Kühlkörper'), lug('GND', 'SH1', 'Abschirmhaube'), ['TP1', 'TP', 'TestPoint:TestPoint_Pad', { 1: '+12V' }], ...mcu], { J1: '12 V' }); ok(still.f('+12V')?.complete === true && !still.t.unset.length, 'Befestigung, Kühlkörper und Abschirmung an Masse und ein Messpunkt bleiben still')
  const node = [...amp('Übertrager ETD44, 3+3 : 6+6 Wdg.'), lug('P1', 'XT1'), lug('SWA', 'XL1')], n = run(node, { J1: '24 V', J2: '4 Ohm' }), row = n.t.rows.filter(r => r.kind === 'fahne'), m = run(node, { J1: '24 V', J2: '4 Ohm', XT1: 'nichts' })
  ok(row.length === 1 && row[0].refs.join() === 'XL1,XT1' && n.t.sources[0].least === true && m.t.sources[0].least !== true, 'Anschlussteile an Wicklung und Drossel stehen in einer Zeile; ohne Angabe bleibt der Eingang ein Mindestwert')
  ok(loadName(x.b) === 'eingetragene Last' && loadName(n.b) === 'Dauerton bei Vollaussteuerung' && loadName({ ...n.b, loadCases: [{ name: 'Musik', load: 12.5, duty: 1, on: true }] }) === 'Fall „Musik“' && loadName({ ...n.b, plugs: undefined }) === undefined, 'der Lastfall heißt, wie er gerechnet ist')
}
{
  const two = run([['J1', 'DC005', 'CONN-TH:DC-005', { 1: 'VDC', 2: 'GND' }], ['J2', 'DC005', 'CONN-TH:DC-005', { 1: 'VAUX', 2: 'GND' }], ['D1', 'SS34', D, { K: 'VSUM', A: 'VDC' }], ['D2', 'SS34', D, { K: 'VSUM', A: 'VAUX' }], ['U1', 'AMS1117-3.3', 'SOT-223', { VIN: 'VSUM', VOUT: '3V3', GND: 'GND' }], ['R9', '10', 'R_2512', { 1: 'VSUM', 2: 'GND' }]], { J1: '12 V', J2: '5 V' })
  const at = (ref: string) => two.t.sources.find(x => x.refs.includes(ref))!
  ok(two.t.sources.length === 2 && near(at('J1').amps, 1.16, 0.05) && near(at('J2').amps, 0.465, 0.03) && !two.t.notes.some(x => /Energiebilanz/.test(x)), 'zwei Quellen über Dioden an einer Schiene: jede rechnet mit ihrer eigenen Spannung')
}
console.log('Metallteile, Module, Z-Dioden, Spulen')
{
  const S = (ref: string, v: string, pads: Record<string, string>, lib = SO8): Spec => [ref, v, lib, pads], res = (ref: string, v: string, a: string, b: string): Spec => [ref, v, R, { 1: a, 2: b }], refuse = (b: Board, said: Record<string, string>) => { try { applyPlugs(b, said); return '' } catch (e) { return (e as Error).message } }

  // Lötfahnen an Prüfpunkten: erkennbar am Namen, an der Größe oder als einziger Weg hinter einem Schalter
  const tp = (v: string): Spec => ['TP1', v, 'TestPoint:TestPoint_Pad', { 1: '+12V' }], small = run([...head(), tp('TP'), ...mcu], { J1: '12 V' }), named = run([...head(), tp('Pumpe +'), ...mcu], { J1: '12 V' }), drain = run([...head(), fet('Q9', 'G9', 'O9', 'GND'), ['TP2', 'TP', 'TestPoint:TestPoint_Pad', { 1: 'O9' }], ...mcu], { J1: '12 V' }), drainA = run([...head(), fet('Q9', 'G9', 'O9', 'GND'), ['TP2', 'TP', 'TestPoint:TestPoint_Pad', { 1: 'O9' }], ...mcu], { J1: '12 V', TP2: '8 A' })
  ok(small.f('+12V')?.complete === true && named.f('+12V')?.complete === false && drain.f('+12V')?.complete === false && near(drainA.f('+12V')?.amps, 8.04, 0.01) && drainA.f('+12V')?.complete === true, 'Prüfpunkt: still nur ohne Hinweis auf eine Last; am geschalteten Ausgang erfragt, 8 A dort zählen')
  const feed = run([['H1', 'M4', 'Eigene:M4', { 1: '+24V' }], j2('J2', '+24V'), cap('C1', '+24V'), ...mcu.map((x): Spec => x)], { H1: '24 V', J2: '5 A' }); ok(feed.t.sources.length === 1 && feed.t.sources[0].refs.join() === 'H1' && (feed.f('+24V')?.amps ?? 0) >= 5, 'speist ein Schraubanschluss, ist die Klemme daneben die Last')
  { const b = make([...head(), ['CU1', 'Stromschiene Cu 12 x 3', 'Eigene:Schiene', { 1: '+12V', 2: '+12V' }], ...mcu]); b.footprints.find(f => f.ref === 'CU1')!.pads[1].at.x += 60; const t = powerTree(applyPlugs(b, { J1: '12 V', CU1: 'nichts' })); ok(t.notes.some(n => /^CU1: .*zu hoch/.test(n)) && t.sources[0].least !== true, 'aufgesetzte Stromschiene: Hinweis, dass die Kupferrechnung ohne sie rechnet') }
  // Modul oder unbekannter Regler zwischen zwei Schienen
  const kit: Spec[] = [['J1', 'USB_C', 'Connector_USB:USB_C', { VBUS: '+5V', GND: 'GND' }], cap('C1', '+5V'), S('U1', 'ESP32-DEVKITC', { '5V': '+5V', '3V3': '+3V3', GND: 'GND' }, 'Module:DevKit'), j2('J2', '+3V3')], k = run(kit, { J1: '5 V', J2: '0,5 A' })
  ok(k.t.rows.find(r => r.refs.includes('J2') && r.role === 'last')?.input.amps === 0.5 && (k.f('+5V')?.amps ?? 0) >= 0.42 && k.f('+5V')?.complete === false, `Modul speist 3V3: die 0,5 A gehen als Last durch, +5V bleibt ein Mindestwert (${z(k.f('+5V')?.amps)} A)`)
  const own = run(kit, { J1: '5 V', J2: '0,5 A', U1: '3 W' }); ok(near(own.f('+5V')?.amps, 0.6) && own.f('+5V')?.complete === true, 'mit 3 W für das Modul samt Last ist +5V vollständig (0,6 A)')
  const strip = run([...kit.slice(0, 3), ...Array.from({ length: 8 }, (_, i): Spec => ['D' + (i + 1), 'WS2812B', 'LED_SMD:LED_WS2812B', { VDD: '+3V3', DOUT: 'X' + i, VSS: 'GND', DIN: 'X' + (i - 1) }])], { J1: '5 V' }); ok(strip.f('+5V')?.complete === false && (strip.f('+5V')?.amps ?? 0) > 0.3, 'Pixel hinter dem Modul zählen am Eingang mit')
  const cvt: Spec[] = [j2('J1', '+12V'), cap('C1', '+12V'), S('U1', 'XC9999', { 1: '+12V', 2: 'GND', 3: '+5V' }), cap('C2', '+5V'), j2('J2', '+5V')], x = run(cvt, { J1: '12 V', J2: '2 A' }); ok(near(x.f('+12V')?.amps, 0.833) && x.f('+12V')?.complete === false && run(cvt, { J1: '12 V', J2: 'Last 2 A' }).f('+5V')?.amps === 2, 'unbekannter Regler ohne Pinnamen: Last am Ausgang, Eingang mindestens 0,83 A')
  const mc: Spec[] = [j2('J1', '+12V'), cap('C1', '+12V'), S('U1', 'MC34063ADR', { VCC: '+12V', SWC: 'IPK', SWE: 'SW', GND: 'GND' }), res('R1', '0.33', '+12V', 'IPK'), ['L1', '100uH', L, { 1: 'SW', 2: '+5V' }], ['D1', 'SS34', D, { K: 'SW', A: 'GND' }], cap('C2', '+5V'), j2('J2', '+5V')], no = refuse(make(mc), { J1: '12 V', J2: '0,5 A' })
  ok(/Last 0,5 A/.test(no) && applyPlugs(make(mc), { J1: '12 V', J2: 'Last 0,5 A' }).plugs?.['+5V']?.role === 'last', 'Ampere an einer nur vermuteten Versorgung: nachfragen, „Last 0,5 A" setzt die Rolle')
  // Z-Diode hinter 100 Ohm: (24 − 12) V / 100 Ω = 120 mA, je 1,44 W
  const zen: Spec[] = [j2('J1', '+24V'), cap('C1', '+24V'), ['R1', '100', 'Resistor_SMD:R_2512', { 1: '+24V', 2: 'VZ' }], ['D1', 'BZX85C12', 'Diode_THT:D_DO-41', { K: 'VZ', A: 'GND' }], S('U1', 'LM358', { 'V+': 'VZ', 'V-': 'GND' })], q = run(zen, { J1: '24 V' })
  ok(near(q.f('+24V')?.amps, 0.12, 0.01) && q.f('+24V')?.complete === true && near(q.p('R1')?.w, 1.44) && near(q.p('D1')?.w, 1.43), `Z-Diode als Regler: 120 mA, Widerstand 1,44 W, Diode 1,43 W (${z(q.f('+24V')?.amps)} A, ${z(q.p('R1')?.w)} W, ${z(q.p('D1')?.w)} W)`)
  ok(run([...head(), ['D1', 'BZX84C15', D, { K: '+12V', A: 'GND' }], ...mcu], { J1: '12 V' }).f('+12V')?.complete === true && run([...head(), ['D1', 'BZX84C5V1', D, { K: '+12V', A: 'GND' }], ...mcu], { J1: '12 V' }).f('+12V')?.complete === false, 'Z-Diode über der Schienenspannung bleibt still, darunter nicht')
  // Relais: Leistung aus dem Datenblatt der Reihe, sonst offen
  const coils = (v: string, n: number): Spec[] => [j2('J1', '+5V'), cap('C1', '+5V'), ...Array.from({ length: n }, (_, i): Spec[] => [['K' + (i + 1), v, 'Relay_THT:Relay_SPDT', { A1: '+5V', A2: 'C' + i, COM: 'CO' + i, NO: 'NO' + i, NC: 'NC' + i }], fet('Q' + (i + 1), 'G' + i, 'C' + i, 'GND'), ['J' + (i + 3), 'Klemme', K2, { 1: 'CO' + i, 2: 'NO' + i, 3: 'NC' + i }]]).flat()]
  const srd = run(coils('SRD-05VDC-SL-C', 4), { J1: '5 V' }), any = run(coils('Relais 5V', 4), { J1: '5 V' }), told = run(coils('Relais 5V', 1), { J1: '5 V', K1: '0,2 W' })
  ok(near(srd.f('+5V')?.amps, 0.288, 0.01) && srd.f('+5V')?.complete === true && any.f('+5V')?.complete === false && (any.f('+5V')?.hi ?? 0) >= 0.8 && near(told.f('+5V')?.amps, 0.04) && told.f('+5V')?.complete === true, 'vier SRD-Relais 288 mA; unbekannte Relais bleiben offen, bis 1 W möglich, eine Angabe gilt')
  const cq = srd.t.questions; ok(cq.length === 1 && cq[0].units.join() === 'amps' && !srd.t.unset.length && /J3, J4, J5, J6/.test(cq[0].text), 'potentialfreie Kontakte: eine Frage für alle Klemmen')
  const ca = run(coils('SRD-05VDC-SL-C', 3), { J1: '5 V', J3: '10 A', J5: '2 A' }); ok(ca.f('CO1')?.amps === 10 && ca.f('NO2')?.amps === 2 && ca.f('NO0')?.amps === 10 && near(ca.f('+5V')?.amps, 0.216, 0.01), 'Kontaktstrom liegt auf COM und Schließer, nicht auf der Versorgung')
  // Messwiderstand zwischen Stützkondensator und Schalter: 10 A · √(5/24) = 4,56 A, 0,21 W
  const buck = (shunt: 'davor' | 'dahinter'): Spec[] => [j2('J1', '+24V'), ['R1', '0.01', 'Resistor_SMD:R_2512', { 1: '+24V', 2: 'VP' }], cap('C1', shunt === 'davor' ? 'VP' : '+24V', 'GND', '470uF'), cap('C9', 'VP', 'GND', '100nF'), fet('Q1', 'GH', 'VP', 'SW', 'IRLR7843'), fet('Q2', 'GL', 'SW', 'GND', 'IRLR7843'), ['L1', '10uH', L, { 1: 'SW', 2: '+5V' }], cap('C2', '+5V', 'GND', '470uF'), j2('J2', '+5V')]
  const b1 = run(buck('dahinter'), { J1: '24 V', J2: '10 A' }), b2 = run(buck('davor'), { J1: '24 V', J2: '10 A' }); ok(near(b1.p('R1')?.w, 0.208, 0.03) && near(b2.p('R1')?.w, 0.0536, 0.03), `Messwiderstand hinter dem Elko ${z(b1.p('R1')?.w)} W, davor ${z(b2.p('R1')?.w)} W`)
  { const m = treeAmps(b1.b).get('+24V'); ok(near(m?.a, 4.56, 0.02) && near(m?.mean, 2.31, 0.02), 'Pulsstrom und Mittelwert stehen beide zur Verfügung: Vor dem Stützkondensator fließt nur der Mittelwert') }
  // Synchroner Abwärtswandler hinter einer Sicherung
  const fused: Spec[] = [j2('J1', '+24V'), ['F1', '5A', 'Fuse:Fuse_1206', { 1: '+24V', 2: 'VIN' }], ...buck('davor').slice(2).map((s): Spec => [s[0], s[1], s[2], Object.fromEntries(Object.entries(s[3]).map(([p, n]) => [p, n === 'VP' ? 'VIN' : n]))])], fu = run(fused, { J1: '24 V', J2: '10 A' }); ok(near(fu.f('+24V')?.amps, 2.31) && fu.t.sources[0].refs.join() === 'J1', 'Abwärtswandler hinter einer Sicherung: J1 speist, J2 ist die Last')
  // Mehrere Ausgänge an einem Stecker
  const px: Spec[] = [j2('J1', '+5V'), cap('C1', '+5V'), ['D1', 'WS2812B', 'LED_SMD:LED_WS2812B', { VDD: '+5V', DOUT: 'DO', VSS: 'GND', DIN: 'DI' }], ['J2', 'Klemme', K2, { 1: '+5V', 2: 'DO', 3: 'GND' }]]; ok(run(px, { J1: '5 V', J2: 'nichts' }).f('+5V')?.complete === true && /DO, \+5V|\+5V, DO/.test(refuse(make(px), { J2: '1 A' })), '„nichts" gilt für den ganzen Stecker; sonst nennt die Meldung die Netze')
  const cc = run([j2('J1', '+24V'), cap('C1', '+24V'), S('U1', 'LM317T', { VIN: '+24V', VOUT: 'IO', ADJ: 'LP' }, Q), res('R1', '3R3', 'IO', 'LP'), j2('J2', 'LP')], { J1: '24 V' }); ok(near(cc.f('+24V')?.amps, 0.379, 0.01) && cc.f('+24V')?.complete === true && !cc.t.questions.length, 'LM317 als Stromquelle: 1,25 V / 3,3 Ω = 379 mA, ohne Frage')
  const tsr = run([j2('J1', '+12V'), cap('C1', '+12V'), S('U1', 'TSR 1-2450', { VIN: '+12V', GND: 'GND', VOUT: '+5V' }, Q), cap('C2', '+5V'), j2('J2', '+5V')], { J1: '12 V', J2: '1 A' }); ok(near(tsr.f('+12V')?.amps, 0.47, 0.06), `Schaltregler im Reglergehäuse: ${z(tsr.f('+12V')?.amps)} A statt 1 A`)
  const bar = run([j2('J1', '+24V'), cap('C1', '+24V'), ...Array.from({ length: 8 }, (_, i): Spec[] => [res('R' + i, '390', '+24V', `A${i}`), ['D1' + i, 'LED red', 'LED_SMD:LED_2835', { A: `A${i}`, K: `B${i}` }], ['D2' + i, 'LED red', 'LED_SMD:LED_2835', { A: `B${i}`, K: `C${i}` }], ['D3' + i, 'LED red', 'LED_SMD:LED_2835', { A: `C${i}`, K: 'GND' }]]).flat()], { J1: '24 V' }); ok(near(bar.f('+24V')?.amps, 0.381, 0.02) && bar.f('+24V')?.complete === true, 'LED-Leiste: acht Zweige (24 − 3 · 1,8) V / 390 Ω')
  const dac = run([j2('J1', '+5V'), cap('C1', '+5V'), S('U1', 'PCM5102A', { VDD: '+5V', GND: 'GND', OUTL: 'L' })], { J1: '5 V' }); ok(dac.f('+5V')?.complete === false && dac.t.questions.some(y => y.key === '#U1' && y.minor), 'ein Richtwert der Bausteinart wird angesetzt, schließt aber keine Frage')
  { const b = make([j2('J1', '+5V'), cap('C1', '+5V'), S('U1', 'PCM5102A', { VDD: '+5V', GND: 'GND', OUTL: 'L' }), S('U2', 'SX1262', { VDD: '+5V', GND: 'GND' }), S('U3', 'W25Q128', { VCC: '+5V', GND: 'GND' })]), l = autoPowers({ board: b, pkgs: pkgsOf(b) }), at = (r: string) => l.find(y => y.ref === r); ok((at('U1')?.w ?? 0) > 0 && unproven(at('U1')!) && (at('U2')?.w ?? 0) > 0 && unproven(at('U2')!) && !unproven(at('U3')!), 'auch ohne Steckerangaben: Audiowandler und Funkbaustein sind geschätzt und bleiben offen') }
  ok(near(treeAmps(run([j2('J1', '+5V'), cap('C1', '+5V'), S('U1', 'ESP32-WROOM-32E', { '3V3': '+5V', GND: 'GND' })], { J1: '5 V' }).b).get('+5V')?.a, 0.38), 'die Funkspitze eines Moduls zählt beim Strom je Netz')

}
console.log('Jede Eingabe wirkt oder wird genannt')
{
  const fused: Spec[] = [j2('J1', 'VIN'), ['F1', '10A', 'Fuse:Fuse_1206', { 1: 'VIN', 2: '+12V' }], j2('J2', '+12V'), cap('C1', '+12V'), ...mcu], open = run(fused, { J1: '12 V' }), x = run(fused, { J1: '12 V', J2: '5 A' })
  ok(open.t.sources.length === 1 && open.f('VIN')?.complete === false && /J2/.test(open.all), 'Klemme hinter der Sicherung: eine Einspeisung, die andere Klemme wird erfragt'); ok(near(x.f('VIN')?.amps, 5.04, 0.01), `ihre 5 A fließen durch die Sicherung (${z(x.f('VIN')?.amps)})`)
  const same = run([j2('J1', '+12V'), j2('J2', '+12V'), cap('C1', '+12V')], { J1: '12 V', J2: '8 A' }), term = plugFlow(same.b, {}, [], {}).terms['+12V'] ?? []
  ok(term.some(q => q.ref === 'J1' && q.role === 'source') && term.some(q => q.ref === 'J2' && q.role === 'load' && near(q.current, 8, 0.01)) && !term.some(q => q.ref === 'J2' && q.role === 'source'), 'Netzteil- und Lastklemme am selben Netz: J1 Quelle, J2 Last mit vollen 8 A')
  const valve: Spec[] = [...head(), fet('Q1', 'G1', 'O1', 'GND', 'IRLZ44N'), j2('J2', '+12V', 'O1'), ...mcu]; for (const s of ['2 A', '24 W', '6 Ohm', '12 V 2 A']) ok(near(run(valve, { J1: '12 V', J2: s }).f('O1')?.amps, 2, 0.01), `„${s}" an der Ventilklemme ist die Last, keine Grenze der Quelle`)
  const err = (s: Record<string, string>, l = valve) => { try { run(l, s); return '' } catch (e) { return (e as Error).message } }
  ok(/Ausgang/.test(err({ J1: '12 V', J2: '5 V' })) && /Versorgung/.test(err({ J1: '8 Ohm' })) && /Masse/.test(err({ GND: '5 A' })) && /Gleichrichter/.test(err({ J1: '12 V AC' })), 'Mehrdeutiges wird mit Grund zurückgefragt')
  ok(near(run([j2('J1', '+12V'), cap('C1', '+12V'), res('R1', '+12V', 'GND', '12')], { J1: '12 V' }).f('+12V')?.amps, 1, 0.01), 'auch ohne Baustein an der Schiene nimmt J1 „12 V" an')
  const lost = run([...head('+320V'), ['T1', 'Trafo EE16', 'Eigene:EE16', { 1: '+320V', 2: 'DR', 3: 'S1', 4: 'GND2' }], ['U1', 'TNY268', SO8, { D: 'DR', S: 'GND', EN: 'EN', BP: 'BP' }], dio('D1', 'SB540', 'S1', 'VAUS'), cap('C2', 'VAUS', 'GND2'), j2('J2', 'VAUS', 'GND2')], { '+320V': '320 V', VAUS: '2 A' }); ok(/2 A wird nicht verwendet/.test(lost.all) && lost.t.sources[0]?.least === true, `ohne erkannten Weg steht die Angabe als nicht verwendet da (${lost.t.notes[0]?.slice(0, 80)} …)`)
  const cls = (b: Board, current: number): Board => ({ ...b, rules: { ...rulesOf(b), classes: [{ ...rulesOf(b).classes[0], name: 'Leistung', nets: ['+12V', 'X'], current }] } } as unknown as Board), base = run([...head(), res('R5', '+12V', 'X', '0.01', 'Resistor_SMD:R_2512'), cap('C2', 'X'), ['U2', 'LM7805', Q, { VIN: 'X', GND: 'GND', VOUT: '+5V' }], cap('C8', '+5V'), mcu[2]], { J1: '12 V' }).b
  ok(near(autos(cls(base, 10)).find(a => a.ref === 'R5')?.w, 1, 0.02) && ampConflicts(cls(base, 10)).some(s => /X: in der Netzklasse 10 A/.test(s)), 'Netzklasse 10 A gegen 40 mA aus dem Baum: gerechnet wird mit 10 A, der Widerspruch steht da')
  ok(JSON.stringify(autos({ ...base, plugs: {}, netVolts: undefined } as unknown as Board)) === JSON.stringify(autoPowers({ board: { ...base, plugs: undefined, netVolts: undefined } as unknown as Board, pkgs: pkgsOf(base) })), 'ein leeres Feld ohne Angabe ändert keinen Wert')
}
console.log('Wandler und Brücken aus Einzelteilen')
{
  const up = run([...head(), coil('L1', '+12V', 'SW'), fet('Q1', 'G1', 'SW', 'CS', 'IRFB4110'), res('R1', 'CS', 'GND', '10m', 'Resistor_SMD:R_2512'), dio('D1', 'MBR20100', 'SW', '+48V', Q), cap('C2', '+48V', 'GND', '470uF'), j2('J2', '+48V')], { '+12V': '12 V', '+48V': '2 A' })
  ok(near(up.f('+12V')?.amps, 96 / 0.86 / 12, 0.02) && near(up.f('CS')?.eff, 9.3 * Math.sqrt(0.75), 0.02) && near(up.p('R1')?.w, 8.06 ** 2 * 0.01, 0.05), `Aufwärtswandler 96 W / 0,86 / 12 V = 9,3 A, im Messwiderstand 9,3 · √0,75 = 8,06 A effektiv (${z(up.f('+12V')?.amps)}, ${z(up.f('CS')?.eff)})`)
  const dn = run([...head('+24V'), fet('Q1', 'GH', '+24V', 'SW', 'IRLZ44N'), dio('D1', 'MBR2045', 'GND', 'SW', Q), coil('L1', 'SW', '+5V'), cap('C2', '+5V', 'GND', '470uF'), j2('J2', '+5V')], { '+24V': '24 V', '+5V': '10 A' }); ok(near(dn.f('+24V')?.amps, 50 / 0.88 / 24, 0.03) && near(dn.p('D1')?.w, 10 * 0.5 * 19 / 24, 0.12) && near(dn.p('Q1')?.w, 100 * 0.033 * 5 / 24, 0.05), `Abwärtswandler mit Diode: 2,4 A, Diode 10 A · 0,5 V · 0,79 = 4 W, Schalter 0,69 W (${z(dn.f('+24V')?.amps)}, ${z(dn.p('D1')?.w)}, ${z(dn.p('Q1')?.w)})`)
  const sy = run([...head('+24V'), fet('Q1', 'GH', '+24V', 'SW', 'IRLZ44N'), fet('Q2', 'GL', 'SW', 'GND', 'IRLZ44N'), coil('L1', 'SW', '+5V'), cap('C2', '+5V', 'GND', '470uF'), j2('J2', '+5V')], { '+24V': '24 V', '+5V': '10 A' }); ok(near(sy.f('+24V')?.amps, 50 / 0.9 / 24, 0.02) && near(sy.f('+24V')?.eff, 10 * Math.sqrt(5 / 24), 0.02), `synchron mit Klemme am Ausgang: 2,31 A im Mittel, am Schalter 10 · √0,21 = 4,56 A effektiv (${z(sy.f('+24V')?.amps)}, ${z(sy.f('+24V')?.eff)})`)
  const inv = run([...head(), ['U1', 'LM2596S-ADJ', Q, { VIN: '+12V', OUT: 'SW', FB: 'GND', GND: '-12V', ON: '-12V' }], coil('L1', 'SW', 'GND'), dio('D1', 'SS54', '-12V', 'SW'), cap('C2', 'GND', '-12V', '220uF'), j2('J2', '-12V')], { '+12V': '12 V', '-12V': '1 A' }); ok((inv.f('+12V')?.amps ?? 0) > 1.05 && (inv.f('+12V')?.amps ?? 0) < 1.45, `invertierend −12 V, 1 A: 12 W / 0,8 bis 0,9 / 12 V = 1,1 bis 1,25 A (${z(inv.f('+12V')?.amps)})`)
  const hb = (pair: Spec[]): Spec[] => [...head('VM'), fet('Q1', 'G1', 'VM', 'A', 'IRLZ44N'), fet('Q2', 'G2', 'A', 'GND', 'IRLZ44N'), fet('Q3', 'G3', 'VM', 'B', 'IRLZ44N'), fet('Q4', 'G4', 'B', 'GND', 'IRLZ44N'), ...pair], two = run(hb([j2('J2', 'A'), j2('J3', 'B')]), { VM: '24 V', J2: '10 A', J3: '10 A' }), dc = run(hb([j2('J2', 'A', 'B')]), { VM: '24 V', J2: '10 A' })
  ok(near(two.f('VM')?.amps, 20 / 0.96, 0.01), `zwei Halbbrücken an eigenen Klemmen sind zwei Lasten: 20,8 A (${z(two.f('VM')?.amps)})`); ok(near(dc.p('Q1')?.w, 100 * 0.033, 0.02) && dc.p('Q2')?.w === 0 && near(dc.p('Q2')?.basis?.hi, 3.3, 0.02), `Gleichstrommotor: zwei Transistoren leiten dauernd, 10² · 33 mΩ = 3,3 W, die anderen erst rückwärts (${z(dc.p('Q1')?.w)})`)
  const fly = run([...head('VIN'), ['T1', 'Übertrager 10:3 Wdg.', 'Eigene:EFD20', { 1: 'VIN', 2: 'DR', 3: 'S1', 4: 'GND2' }], fet('Q1', 'G1', 'DR', 'CS', 'IRFR220'), res('R1', 'CS', 'GND', '50m', 'Resistor_SMD:R_2512'), dio('D1', 'STPS1045', 'S1', '+5V', Q), cap('C2', '+5V', 'GND2', '1000uF'), j2('J2', '+5V', 'GND2')], { VIN: '24 V', '+5V': '4 A' }), Df = 16.67 / 40.67
  ok(near(fly.f('S1')?.amps, 4, 0.01) && near(fly.f('S1')?.eff, 4 / Math.sqrt(1 - Df), 0.02) && near(fly.f('CS')?.eff, 1.016 / Math.sqrt(Df), 0.02), `Sperrwandler: sekundär 4 A im Mittel, 4/√0,59 = 5,2 A effektiv; Fußpunkt 1,02/√0,41 = 1,59 A (${z(fly.f('S1')?.eff)}, ${z(fly.f('CS')?.eff)})`)
  const g2 = run([j2('J1', '+24V'), cap('C1', '+24V'), j2('J3', '+12V'), cap('C3', '+12V'), fet('Q1', 'G1', 'O1', 'GND', 'IRLZ44N'), fet('Q2', 'G2', 'O2', 'GND', 'IRLZ44N'), j2('J4', '+24V', 'O1'), j2('J5', '+12V', 'O2')], { '+24V': '24 V', '+12V': '12 V', J4: '10 A', J5: '8 A' }); ok(near(g2.f('GND')?.amps, 18, 0.01), 'zwei Versorgungen mit eigenen Lasten: 18 A in der gemeinsamen Masse')
  const orD = run([['J1', 'USB_C', 'Connector_USB:USB_C', { VBUS: 'VBUS', GND: 'GND' }], dio('D1', 'SS34', 'VBUS', '+5V'), cap('C2', '+5V'), j2('J2', '+5V')], { VBUS: '5 V', '+5V': '2 A' }); ok((orD.p('D1')?.w ?? 0) > 0.6, `Diode im Lastweg: 2 A · 0,5 V statt „sperrt" (${z(orD.p('D1')?.w)} W)`)
  const ac = run([['J1', 'Trafo', K2, { 1: 'AC1', 2: 'AC2' }], ['BR1', 'KBU810', 'Diode_THT:Diode_Bridge_KBU', { '~': 'AC1', '~/2': 'AC2', '+': '+16V', '-': 'GND' }], cap('C1', '+16V', 'GND', '4700uF'), ['U1', 'LM7812', Q, { VIN: '+16V', GND: 'GND', VOUT: '+12V' }], cap('C2', '+12V'), j2('J2', '+12V')], { AC1: '12 V AC', '+12V': '1 A' }); ok(near(ac.f('+16V')?.amps, 1, 0.02) && near(ac.f('AC1')?.amps, 17.9 / 12 / 0.6, 0.03), `Gleichrichter: 1 A Gleichstrom, davor 17,9 W / (12 V · 0,6) = 2,5 A (${z(ac.f('AC1')?.amps)})`)
}
console.log('Lineare Endstufe')
{
  const amp35: Spec[] = [['J1', 'Netzteil', K2, { 1: '+35V', 2: 'GND', 3: '-35V' }], cap('C1', '+35V', 'GND', '1000uF'), cap('C2', 'GND', '-35V', '1000uF'), ['U1', 'LM3886TF', SO8, { 'V+': '+35V', 'V-': '-35V', OUT: 'SPK', 'IN+': 'INP', 'IN-': 'FB', MUTE: 'M', GND: 'GND' }], res('R1', 'SPK', 'FB', '22k'), res('R2', 'FB', 'GND', '1k'), j2('J2', 'SPK')], x = run(amp35, { '+35V': '35 V', J2: '8 Ohm' }), U = 0.92 * 35
  // Hand: Û = 32,2 V; P = Û²/16 = 64,8 W; je Schiene Û/(8π) = 1,28 A und Û/16 = 2,01 A effektiv; dazu 50 mA Ruhestrom
  ok(near(x.f('+35V')?.amps, U / 8 / Math.PI + 0.05, 0.01) && near(x.f('-35V')?.amps, U / 8 / Math.PI + 0.05, 0.01) && near(x.f('SPK')?.amps, U / 8 / Math.SQRT2, 0.01), `±35 V an 8 Ω: 1,33 A je Schiene, 2,85 A im Lautsprecher (${z(x.f('+35V')?.amps)}, ${z(x.f('SPK')?.amps)})`)
  const w = (y: Board) => autos(y).find(a => a.ref === 'U1')?.w, music = { ...x.b, loadCases: [{ name: 'Musik', load: 12.5, duty: 1, on: true as const }] }, u8 = U * Math.sqrt(0.125)
  ok(near(w(x.b), 70 * (U / 8 / Math.PI + 0.05) - U * U / 16, 0.03), `Verlust 70 V · 1,33 A − 64,8 W = 28,4 W (${z(w(x.b))})`); ok(near(w(music), 70 * (u8 / 8 / Math.PI + 0.05) - u8 * u8 / 16, 0.03), `bei einem Achtel der Leistung kaum weniger: ${z(70 * (u8 / 8 / Math.PI + 0.05) - u8 * u8 / 16)} W (${z(w(music))})`)
  ok(/8 Ω bei 12,5 % Leistung/.test(JSON.stringify(powerTree(music).sources)), 'der Betriebsfall nennt weiter die 8 Ω')
  const disc = run([amp35[0], amp35[1], amp35[2], ['Q1', 'MJL3281', Q, { B: 'B1', C: '+35V', E: 'E1' }], ['Q2', 'MJL1302', Q, { B: 'B2', C: '-35V', E: 'E2' }], res('R1', 'E1', 'SPK', '0R22'), res('R2', 'E2', 'SPK', '0R22'), j2('J2', 'SPK')], { SPK: '8 Ohm' }); ok(near(disc.f('E1')?.eff, U / 16, 0.01) && near(disc.p('R1')?.w, (U / 16) ** 2 * 0.22, 0.03), `aus Einzeltransistoren dasselbe, Emitterwiderstand 2,01² · 0,22 Ω = 0,89 W (${z(disc.p('R1')?.w)})`)
}

// ---------------------------------------------------------------- Eingabe als Text, Speichern
console.log('Eingabe')
const txt = (s: string) => JSON.stringify(readPlugText(s))
ok(txt('12 V') === '{"input":{},"volts":[12,12]}' && txt('10-14,4 V 160 A') === '{"input":{"amps":160},"volts":[10,14.4]}', `Spannung, Bereich und Strom (${txt('10-14,4 V 160 A')})`)
ok(txt('1 Ohm') === '{"input":{"ohm":1}}' && txt('2,2 kΩ') === '{"input":{"ohm":2200}}' && txt('500 mA') === '{"input":{"amps":0.5}}' && txt('30W') === '{"input":{"watts":30}}', 'Ohm, Ampere, Watt mit Vorsatz')
ok(txt('4R7') === '{"input":{"ohm":4.7}}' && txt('±35 V') === '{"input":{},"volts":[35,35]}' && txt('ca. 10 A') === '{"input":{"amps":10}}' && txt('12 Volt') === '{"input":{},"volts":[12,12]}' && /"ac":true/.test(txt('230V~')!), 'übliche Schreibweisen')
ok(['1.500 W', '1M Ohm', '0 Ohm', '3000 A', '1 MW'].every(s => readPlugText(s) === undefined), 'Mehrdeutiges und Unmögliches wird abgelehnt, nicht still verworfen')
ok(txt('nichts') === '{"input":{"amps":0}}' && readPlugText('viel') === undefined && readPlugText('12') === undefined && readPlugText('5 A oder so') === undefined && readPlugText('') === undefined, 'Unlesbares ergibt nichts, keinen halben Wert')
{
  const keep = { ...make(chain), plugs: { VIN: { amps: 5 }, OUT: { ohm: -3 }, X: { role: 'quatsch' } }, loadCases: [{ name: 'Spitze', load: 100, duty: 0.1, minutes: 2 }, { name: 'x', load: -1, duty: 2 }] } as unknown as Board; cleanExtras(keep)
  ok(JSON.stringify(keep.plugs) === '{"VIN":{"amps":5}}' && keep.loadCases?.length === 1, 'beim Laden bleiben nur gültige Angaben')
}
// ---------------------------------------------------------------- Angaben je Stecker als Text (KI-Programme)
console.log('Angaben je Stecker, Baum als Text')
{
  const b = make(amp('Übertrager ETD44, 3+3 : 6+6 Wdg.')), c = applyPlugs(b, { J1: '24 V, 60 A', J2: '4 Ohm' }), t = powerTree(c), rep = treeReport(c, t), text = JSON.stringify(rep)
  ok(c.netVolts?.VIN.nom === 24 && c.plugs?.VIN.amps === 60 && Object.values(c.plugs ?? {}).some(p => p.ohm === 4) && b.plugs === undefined && b.netVolts === undefined, 'J1 und J2 finden ihre Netze, die offene Platine bleibt unverändert')
  ok(near(t.sources[0].amps, 35.9, 0.03) && /Gegentaktwandler/.test(rep.power_tree![1]) && /35,9 A/.test(rep.power_tree![0]) && /Richtwert/.test(text), `der Baum ist als Text lesbar (${rep.power_tree![0]})`)
  const bad = (s: Record<string, string>) => { try { applyPlugs(b, s); return '' } catch (e) { return (e as Error).message } }
  ok(/nicht lesbar/.test(bad({ J1: 'viel' })) && /weder ein Stecker/.test(bad({ J9: '5 V' })), 'Unlesbares und Unbekanntes wird abgelehnt, mit Beispiel und Auswahl')
  const q = make(amp('Übertrager ETD44'), { VIN: 24 }, {}), r = treeReport(q, powerTree(applyPlugs(q, { J2: '4 Ohm' }))); ok(r.ask_user?.length === 1 && /T1: W/.test(r.ask_user[0]), `die offene Frage steht dabei (${r.ask_user})`)
  ok(near(powerTree(applyPlugs(applyPlugs(q, { J2: '4 Ohm' }), { T1: '900 W' })).sources[0].amps, 39.9, 0.01), 'und wird mit dem Namen des Teils beantwortet')
}
const ohm = (ref: string, a: string, b: string, v: string): Spec => [ref, v, R, { 1: a, 2: b }]
// ---------------------------------------------------------------- Transistor im Linearbetrieb
console.log('Transistor als Regler oder Schalter')
{
  const sink = (drv: Spec[], typ = 'IRFP250'): Spec[] => [j2('J1', 'VIN'), cap('C1', 'VIN'), j2('J2', 'VIN', 'LK'), typ === 'BD139' ? ['Q1', typ, Q, { B: 'G', C: 'LK', E: 'SS' }] : fet('Q1', 'G', 'LK', 'SS', typ), ['R1', '0.1', 'Resistor_SMD:R_2512_6332Metric', { 1: 'SS', 2: 'GND' }], ...drv]
  const op: Spec[] = [['U1', 'LM358', SO8, { 'V+': 'VIN', 'V-': 'GND', OUT1: 'G', 'IN1-': 'SS', 'IN1+': 'SOLL' }]], mcu: Spec[] = [['U1', 'STM32F103C8T6', SO8, { PA1: 'G', GND: 'GND' }]]
  const q1 = (l: Spec[], p: Record<string, string>) => { const b = applyPlugs(make(l), p); return { a: autos(b).find(x => x.ref === 'Q1'), t: powerTree(b) } }
  const say = (a: ReturnType<typeof autos>[number] | undefined) => `${z(a?.w)} W, ${a?.how}${a && unproven(a) ? ', nicht geprüft' : ''}`
  const known = q1(sink(op), { J1: '24 V', J2: '12 V 1 A' }), blank = q1(sink(op), { J1: '24 V', J2: '1 A' })
  ok(near(known.a?.w, 12, 0.03) && !unproven(known.a!), `Stromsenke mit Operationsverstärker, Last 12 V an 24 V: 12 V · 1 A = 12 W (${say(known.a)})`)
  ok(!!blank.a && unproven(blank.a) && blank.t.questions.some(x => x.units.join() === 'volts'), `ohne Spannung der Last bleibt der Verlust offen, gefragt wird danach (${say(blank.a)}; ${blank.t.questions.map(x => x.text).join(' | ')})`)
  const drives: [string, Spec[]][] = [['TL431', [['U1', 'TL431', 'Package_TO_SOT_SMD:SOT-23', { K: 'G', A: 'GND', REF: 'RF' }], ['R2', '4.7k', R, { 1: 'VIN', 2: 'G' }]]], ['Potentiometer', [['RV1', '10k', 'Potentiometer_THT:Potentiometer', { 1: 'VIN', 2: 'G', 3: 'GND' }]]],
    ['Komparator mit Rückführung', [['U1', 'LM393', SO8, { VCC: 'VIN', GND: 'GND', OUT1: 'G', 'IN1-': 'SS', 'IN1+': 'SOLL' }], ['R2', '10k', R, { 1: 'VIN', 2: 'G' }]]], ['Strombegrenzer', [['Q2', 'BC547', Q, { C: 'G', B: 'SS', E: 'GND' }], ['R2', '10k', R, { 1: 'VIN', 2: 'G' }]]], ['unbekannter Baustein', [['U1', 'XQ1234', SO8, { VCC: 'VIN', GND: 'GND', OUT: 'G' }]]], ['gar kein Treiber', []]]
  for (const [name, d] of drives) { const x = q1(sink(d), { J1: '24 V', J2: '1 A' }).a; ok(!!x && unproven(x), `${name} am Gate: kein belegter Verlust (${say(x)})`) }
  const bjt = q1(sink(op, 'BD139'), { J1: '24 V', J2: '1 A' }).a; ok(!!bjt && unproven(bjt), `Bipolartransistor als Senke ebenso (${say(bjt)})`)
  const npn = q1([j2('J1', 'VIN'), ['Q1', '2N3055', Q, { B: 'G', C: 'VIN', E: 'VO' }], j2('J2', 'VO'), ['U1', 'LM358', SO8, { 'V+': 'VIN', 'V-': 'GND', OUT1: 'G', 'IN1-': 'VO', 'IN1+': 'SOLL' }]], { J1: '24 V', J2: '1 A' }); ok(!!npn.a && unproven(npn.a) && npn.t.questions.some(x => x.units.join() === 'volts'), `Emitterfolger: 0,7 V sind die Untergrenze, nicht der Abfall (${say(npn.a)})`)
  const drv: [string, Spec[]][] = [['Mikrocontroller', mcu], ['Gate-Treiber über 10 Ω', [['U1', 'TC4427', SO8, { OUTA: 'GV', GND: 'GND' }], ['R2', '10', R, { 1: 'GV', 2: 'G' }]]], ['fester Pegel über einen Widerstand', [['R2', '10k', R, { 1: 'VIN', 2: 'G' }]]]]
  for (const [name, d] of drv) { const x = q1(sink(d, 'IRLZ44N'), { J1: '12 V', J2: '2 A' }).a; ok(!!x && !unproven(x) && (x.w ?? 9) < 0.3, `${name}: Er schaltet, I² · Rds(on) gilt (${say(x)})`) }
  // Ohne Angaben an den Steckern: Der Strom steht nur in den Vorgaben des Netzes
  const own = make(sink(op, 'IRLZ44N'), { VIN: 12 }), set = { ...own, rules: { ...rulesOf(own), netCurrent: { LK: 2, SS: 2 } } } as Board, x = autoPowers({ board: set, pkgs: pkgsOf(set) }).find(a => a.ref === 'Q1'); ok(!!x && unproven(x), `eingetragener Netzstrom ohne Steckerangaben: ebenfalls offen (${say(x)})`)
}
// ---------------------------------------------------------------- Akku als Verbraucher
console.log('Akku und Speicherkondensator laden')
{
  const akku = (ref: string, n: string): Spec => [ref, 'Akku', 'Eigene:Akku', { '+': n, '-': 'GND' }], load: Spec[] = [['U9', 'LM7805', Q, { VIN: 'VBAT', GND: 'GND', VOUT: '+5V' }], cap('C9', '+5V'), ['R9', '100', R, { 1: '+5V', 2: 'GND' }]]
  const l: Spec[] = [j2('J1', 'VSOL'), ['D1', 'SB1045', D, { A: 'VSOL', K: 'VBAT' }], akku('BT1', 'VBAT'), cap('C1', 'VBAT'), ...load], b = applyPlugs(make(l), { J1: '18 V', BT1: '12 V' }), t = powerTree(b), d = autos(b).find(x => x.ref === 'D1')
  ok(flow(b, t, 'VSOL')?.complete === false && !!d && unproven(d) && t.questions.some(x => x.key === '>VBAT' && x.units[0] === 'amps'), `Akku hinter einer Diode: Ladestrom unbekannt, Strom und Diode bleiben offen (${t.questions.map(x => x.text).join(' | ')})`)
  const c = applyPlugs(make(l), { J1: '18 V', BT1: '12 V', '>VBAT': '4 A' }), u = powerTree(c); ok(near(flow(c, u, 'VSOL')?.amps, 4.06, 0.03) && flow(c, u, 'VSOL')?.complete === true && !u.questions.some(x => x.key[0] === '>'), `mit 4 A Ladestrom: 4 A und die Last (${z(flow(c, u, 'VSOL')?.amps)} A)`)
  const m = applyPlugs(make(l), { J1: '18 V 5 A', BT1: '12 V' }), v = powerTree(m); ok(near(flow(m, v, 'VSOL')?.amps, 5, 0.03), `sonst gilt der Höchststrom der Quelle (${z(flow(m, v, 'VSOL')?.amps)} A)`)
  for (const val of ['1F', '10F', '0.47F']) { const k = applyPlugs(make([j2('J1', 'VIN'), ['C1', val, 'Capacitor_THT:CP_Radial', { 1: 'VIN', 2: 'GND' }], ['R1', '100', R, { 1: 'VIN', 2: 'GND' }]]), { J1: '5 V' }), w = powerTree(k); ok(flow(k, w, 'VIN')?.complete === false && w.questions.some(x => x.key === '#C1'), `Speicherkondensator ${val}: Ladestrom erfragt`) }
  const r = applyPlugs(make([j2('J1', 'VIN'), ohm('R1', 'VIN', 'SC', '10'), ['C1', '1F', 'Capacitor_THT:CP_Radial', { 1: 'SC', 2: 'GND' }]]), { J1: '5 V' }), rt = powerTree(r); ok(near(flow(r, rt, 'VIN')?.amps, 0.5) && near(flow(r, rt, 'SC')?.amps, 0.5), `über 10 Ω höchstens 5 V / 10 Ω = 0,5 A (${z(flow(r, rt, 'VIN')?.amps)} A)`)
}
// ---------------------------------------------------------------- Mindestwert ist keine Obergrenze
console.log('Unvollständige Ströme, Schrittmotor, je Ausgang')
{
  const b = applyPlugs(make([j2('J1', 'VIN'), ohm('R2', 'VIN', 'GND', '10k'), j2('J2', 'VIN', 'LK'), fet('Q1', 'G', 'LK', 'SS', 'IRLZ44N'), ['U1', 'STM32F103C8T6', SO8, { PA1: 'G', GND: 'GND' }], ['R1', '0.05', 'Resistor_SMD:R_2512_6332Metric', { 1: 'SS', 2: 'GND' }]]), { J1: '24 V' })
  ok(autos(b).filter(x => /^(R1|Q1)$/.test(x.ref)).every(x => unproven(x)), `Last nicht angegeben: Messwiderstand und Transistor haben keinen belegten Verlust (${autos(b).filter(x => /^(R1|Q1)$/.test(x.ref)).map(x => `${x.ref} ${z(x.w)} W`).join(', ')})`)
  const l: Spec[] = [j2('J1', 'VM'), cap('C1', 'VM'), ['U1', 'TMC2209', SO8, { VS: 'VM', GND: 'GND', OA1: 'A1', OA2: 'A2', OB1: 'B1', OB2: 'B2', BRA: 'SA', BRB: 'SB' }], ['J2', 'Motor', 'Connector_JST:JST_XH_B4B', { 1: 'A1', 2: 'A2', 3: 'B1', 4: 'B2' }], ohm('R1', 'SA', 'GND', '0.11'), ohm('R2', 'SB', 'GND', '0.11')]
  const bad = (() => { try { applyPlugs(make(l), { J2: '1,5 A' }); return '' } catch (e) { return (e as Error).message } })(); ok(/je 1,5 A/.test(bad), `mehrere Ausgänge an einem Stecker: Die Meldung nennt „je“ (${bad})`)
  const c = applyPlugs(make(l), { J1: '24 V', J2: 'je 1,5 A' }), t = powerTree(c), r1 = autos(c).find(x => x.ref === 'R1'); ok(near(flow(c, t, 'A1')?.amps, 1.5) && near(flow(c, t, 'B2')?.amps, 1.5) && (flow(c, t, 'VM')?.amps ?? 9) < 1.5, `„je 1,5 A“ gilt für jeden Strang, aus der Versorgung kommt weniger (${z(flow(c, t, 'VM')?.amps)} A)`)
  ok(!!r1 && (unproven(r1) || (r1.basis?.hi ?? 0) >= 0.24), `der Messwiderstand der Brücke führt den Strangstrom, nicht den kleineren Versorgungsstrom (${z(r1?.w)} W)`)
}
// ---------------------------------------------------------------- weitere Formen derselben drei Annahmen, auch ohne Angaben an den Steckern
console.log('Ohne Steckerangaben, Selbsthaltung, mehrere Akkus')
{
  const at = (l: Spec[], volts: Record<string, number>, amps: Record<string, number>, ref = 'Q1') => { const b0 = make(l, volts), b = { ...b0, rules: { ...rulesOf(b0), netCurrent: amps } } as Board; return autoPowers({ board: b, pkgs: pkgsOf(b) }).find(x => x.ref === ref) }
  const say = (a: ReturnType<typeof at>) => `${z(a?.w)} W, ${a?.how}${a && unproven(a) ? ', nicht geprüft' : ''}; ${a?.note}`
  const free = (a: ReturnType<typeof at>, w: number) => !!a && (unproven(a) || (a.w ?? 0) >= 0.9 * w)
  const opv = (out: string, fb: string, sup = 'VIN'): Spec => ['U1', 'MCP6002', SO8, { 'V+': sup, 'V-': 'GND', OUT1: out, 'IN1-': fb, 'IN1+': 'SOLL' }]
  const series = at([j2('J1', 'VIN'), ['Q1', 'IRF9540', Q, { G: 'G', S: 'VIN', D: 'VO' }], j2('J2', 'VO'), ohm('R5', 'VO', 'FB', '10k'), ohm('R6', 'FB', 'GND', '10k'), opv('G', 'FB')], { VIN: 24, VO: 9 }, { VO: 1.5 })
  ok(near(series?.w, 22.5, 0.02), `Längsregler 24 V auf 9 V bei 1,5 A: 22,5 W (${say(series)})`)
  const drives: [string, Spec[]][] = [['Operationsverstärker über 1 kΩ', [opv('GO', 'SS'), ohm('R7', 'GO', 'G', '1k')]], ['Wandler-Ausgang am Mikrocontroller', [['U1', 'STM32F405', SO8, { DAC_OUT1: 'G', GND: 'GND' }]]], ['geglättetes PWM', [['U1', 'STM32F103C8T6', SO8, { PA1: 'PWM1', GND: 'GND' }], ohm('R7', 'PWM1', 'G', '10k'), cap('C7', 'G', 'GND', '10uF')]], ['Temperaturfühler im Teiler', [['RT1', 'NTC 10k', R, { 1: 'VIN', 2: 'G' }], ohm('R7', 'G', 'GND', '10k')]], ['Pegel von außen', [j2('J9', 'G')]], ['Referenz hinter einem Operationsverstärker', [opv('G', 'SS'), ['U2', 'TL431', 'Package_TO_SOT_SMD:SOT-23', { K: 'SOLL', A: 'GND', REF: 'SOLL' }]]]]
  for (const [name, d] of drives) { const a = at([j2('J1', 'VIN'), j2('J2', 'VIN', 'LK'), fet('Q1', 'G', 'LK', 'SS', 'IRLZ44N'), ohm('R1', 'SS', 'GND', '0.1'), ...d], { VIN: 24 }, { LK: 2, SS: 2 }); ok(free(a, 20), `${name}: kein belegter kleiner Verlust (${say(a)})`) }
  const npn = at([j2('J1', 'VIN'), j2('J2', 'VIN', 'LK'), ['Q1', 'TIP122', Q, { B: 'G', C: 'LK', E: 'SS' }], ohm('R1', 'SS', 'GND', '0.1'), opv('G', 'SS')], { VIN: 24 }, { LK: 2, SS: 2 }); ok(free(npn, 20), `Darlington als Senke (${say(npn)})`)
  const pair = at([j2('J1', 'VIN'), j2('J2', 'VIN', 'LK'), fet('Q1', 'G', 'LK', 'SS', 'IRLZ44N'), fet('Q2', 'G', 'LK', 'SS', 'IRLZ44N'), ohm('R1', 'SS', 'GND', '0.1'), opv('G', 'SS')], { VIN: 24 }, { LK: 4, SS: 4 }); ok(free(pair, 20), `zwei parallele Transistoren einer Senke (${say(pair)})`)
  // Gegenproben: Hier ist der Schalter belegt, obwohl etwas Regelndes in der Nähe liegt
  const rev = at([j2('J1', 'VIN'), ['Q1', 'IRF9540', Q, { G: 'G', D: 'VIN', S: 'VB' }], ['D1', 'BZX84C12', D, { K: 'VB', A: 'G' }], ohm('R1', 'G', 'GND', '100k'), j2('J2', 'VB')], { VIN: 24, VB: 24 }, { VB: 2 }); ok(!!rev && !unproven(rev) && (rev.w ?? 9) < 2, `Verpolschutz mit Klemmdiode am Gate schaltet (${say(rev)})`)
  const pull = at([j2('J1', 'VIN'), j2('J2', 'VIN', 'LK'), fet('Q1', 'G', 'LK', 'GND', 'IRLZ44N'), ['U1', 'TC4427', SO8, { OUTA: 'GV', GND: 'GND' }], ohm('R1', 'GV', 'G', '10'), ohm('R2', 'G', 'GND', '10k'), ['D1', 'SMAJ15A', D, { K: 'G', A: 'GND' }]], { VIN: 24 }, { LK: 2 }); ok(!!pull && !unproven(pull), `Gate-Treiber mit Schutzdiode schaltet (${say(pull)})`)
}
{
  const akku = (ref: string, n: string): Spec => [ref, 'LiFePO4', 'Eigene:Akku', { '+': n, '-': 'GND' }], look = (l: Spec[], p: Record<string, string>, n: string) => { const b = applyPlugs(make(l), p), t = powerTree(b); return { b, t, f: flow(b, t, n), pw: autos(b) } }
  const two = look([j2('J1', 'VIN'), ['D1', 'SB1045', D, { A: 'VIN', K: 'VB1' }], ['D2', 'SB1045', D, { A: 'VIN', K: 'VB2' }], akku('BT1', 'VB1'), akku('BT2', 'VB2')], { J1: '15 V', BT1: '12 V', BT2: '12 V' }, 'VIN')
  ok(two.f?.complete !== true && two.t.questions.filter(x => x.key[0] === '>').length === 2, `zwei Akkus an einer Quelle: zwei Fragen, nichts vollständig (${two.t.questions.map(x => x.key).join(', ')})`)
  const fuse = look([j2('J1', 'VIN'), ['D1', 'SB1045', D, { A: 'VIN', K: 'VX' }], ['F1', '10A', 'Fuse:Fuse_1812', { 1: 'VX', 2: 'VB' }], ohm('R1', 'VX', 'GND', '1k'), akku('BT1', 'VB')], { J1: '15 V', BT1: '12 V' }, 'VIN')
  ok(fuse.f?.complete !== true && fuse.pw.filter(x => x.ref === 'D1').every(unproven), 'Akku hinter Diode und Sicherung: Der Ladestrom fehlt, die Diode hat keinen belegten Verlust')
  const sense = look([j2('J1', 'VIN'), ['D1', 'SB1045', D, { A: 'VIN', K: 'VX' }], ohm('R9', 'VX', 'VB', '0.01'), ohm('R1', 'VX', 'GND', '1k'), akku('BT1', 'VB')], { J1: '15 V', BT1: '12 V' }, 'VIN')
  ok(sense.f?.complete !== true && sense.pw.filter(x => /^(D1|R9)$/.test(x.ref)).every(x => unproven(x) && (x.w ?? 0) < 5), `Messwiderstand vor dem Akku: weder belegt noch aus 15 V gegen 12 V gerechnet (${sense.pw.filter(x => x.ref === 'R9').map(x => `${z(x.w)} W, ${x.how}`)})`)
  const caps = look([j2('J1', 'VIN'), ['D1', 'SB1045', D, { A: 'VIN', K: 'VC' }], ['C1', '2.7V 50F', 'Capacitor_THT:CP_Radial', { 1: 'VC', 2: 'VM' }], ['C2', '2.7V 50F', 'Capacitor_THT:CP_Radial', { 1: 'VM', 2: 'GND' }]], { J1: '5 V' }, 'VIN')
  ok(caps.f?.complete !== true && caps.pw.filter(x => x.ref === 'D1').every(unproven), `zwei Speicherkondensatoren in Reihe hinter einer Diode (${caps.t.questions.map(x => x.key).join(', ')})`)
  // Nur eine von zwei Lasten genannt: Der kleinere bekannte Strom darf die gemeinsamen Teile nicht freisprechen
  const half = look([j2('J1', 'VIN'), ohm('R1', 'VIN', 'V1', '0.05'), j2('J2', 'V1', 'LA'), fet('Q1', 'GA', 'LA', 'GND', 'IRLZ44N'), j2('J3', 'V1', 'LB'), fet('Q2', 'GB', 'LB', 'GND', 'IRLZ44N'), ['U1', 'STM32F103C8T6', SO8, { PA1: 'GA', PA2: 'GB', GND: 'GND' }]], { J1: '24 V', J2: '0,1 A' }, 'VIN')
  ok(half.f?.complete !== true && half.pw.filter(x => x.ref === 'R1').every(unproven), `eine von zwei Lasten fehlt: gemeinsamer Messwiderstand nicht belegt (${z(half.pw.find(x => x.ref === 'R1')?.w)} W)`)
}
// ---------------------------------------------------------------- „schaltet" braucht einen Beleg
console.log('Ansteuerung: Filter, Regler aus Einzelteilen, Reglerbausteine, Brücke mit Messwiderständen')
{
  const q1 = (l: Spec[], p: Record<string, string>, loss?: { duty: number }) => { const { U1, ...rest } = p, b1 = applyPlugs(make(l), rest), b0 = U1 ? setPlug(b1, '#U1', { watts: +U1 }) : b1, b = loss ? { ...b0, footprints: b0.footprints.map(f => f.ref === 'Q1' ? { ...f, loss } : f) } as Board : b0; return { a: plugPowers({ board: b, pkgs: pkgsOf(b), loss: loss ? { Q1: loss } : undefined }).find(x => x.ref === 'Q1'), t: powerTree(b) } }
  const fan = (...g: Spec[]): Spec[] => [j2('J1', 'VIN'), j2('J2', 'VIN', 'LK'), fet('Q1', 'G', 'LK', 'GND', 'IRLZ44N'), ...g], S = { J1: '12 V', J2: '0,5 A' }, mcu: Spec = ['U1', 'STM32F103C8T6', SO8, { PA1: 'PA1', GND: 'GND' }], say = (a: ReturnType<typeof q1>['a']) => `${z(a?.w)} W, ${a && unproven(a) ? 'nicht geprüft' : 'belegt'}; ${a?.note}`
  for (const [r, k] of [['10k', '10uF'], ['100k', '470nF'], ['4.7k', '100nF']]) { const x = q1(fan(mcu, ohm('R1', 'PA1', 'G', r), cap('C5', 'G', 'GND', k)), S); ok(!!x.a && unproven(x.a) && x.t.questions.some(y => y.units.join() === 'volts'), `PWM über ${r} und ${k}: offen mit Frage, der Netzname spielt keine Rolle (${say(x.a)})`) }
  const full = q1(fan(mcu, ohm('R1', 'PA1', 'G', '10k'), cap('C5', 'G', 'GND', '10uF')), { ...S, J2: '12 V 0,5 A' }).a; ok(!!full && unproven(full), `auch mit dem Nennwert „12 V 0,5 A“ kein Beleg (${say(full)})`)
  for (const [r, k] of [['100', '1nF'], ['10', '']]) { const x = q1(fan(mcu, ohm('R1', 'PA1', 'G', r), ...(k ? [cap('C5', 'G', 'GND', k)] : [])), S).a; ok(!!x && !unproven(x), `über ${r} Ω${k ? ` und ${k}` : ''}: schaltet (${say(x)})`) }
  const npn = q1([j2('J1', 'VIN'), cap('C1', 'VIN'), fet('Q1', 'G', 'VO', 'VIN', 'IRF9540'), ohm('R5', 'VIN', 'G', '10k'), ['Q2', 'BC547', Q, { B: 'FB', C: 'G', E: 'GND' }], ohm('R2', 'VO', 'FB', '68k'), ohm('R3', 'FB', 'GND', '10k'), cap('C2', 'VO'), j2('J2', 'VO')], { J1: '12 V', J2: 'Last 5 V 1 A' }).a; ok(near(npn?.w, 7, 0.03), `Regler aus P-Kanal und NPN am Ausgangsteiler, 12 auf 5 V, 1 A: 7 W (${say(npn)})`)
  for (const [typ, pin] of [['MCP73843', 'DRV'], ['MIC5158', 'GATE'], ['XQ77', 'GATE']]) { const x = q1([j2('J1', 'VIN'), cap('C1', 'VIN'), ['U1', typ, SO8, { VDD: 'VIN', [pin]: 'G', FB: 'FB', GND: 'GND' }], fet('Q1', 'G', 'VIN', 'VO', 'IRLZ44N'), ohm('R2', 'VO', 'FB', '17k'), ohm('R3', 'FB', 'GND', '10k'), cap('C2', 'VO'), j2('J2', 'VO')], { J1: '5 V', J2: '3 A', U1: '0.05' }).a; ok(!!x && unproven(x), `${typ}, Pin ${pin}: Der Pinname ist kein Beleg (${say(x)})`) }
  const sw = q1([j2('J1', 'VIN'), cap('C1', 'VIN'), ['U1', 'XQ99', SO8, { VDD: 'VIN', GATE: 'G', FB: 'FB', GND: 'GND' }], fet('Q1', 'G', 'VIN', 'SW', 'IRLZ44N'), ['D1', 'SS54', D, { A: 'GND', K: 'SW' }], ['L1', '22uH', L, { 1: 'SW', 2: 'VO' }], ohm('R2', 'VO', 'FB', '17k'), ohm('R3', 'FB', 'GND', '10k'), cap('C2', 'VO'), j2('J2', 'VO')], { J1: '12 V', J2: '5 V 1 A' }).a; ok(!/linear|Linear/.test(sw?.note ?? ''), `dieselbe Art Baustein mit Drossel und Freilauf ist ein Schaltregler (${say(sw)})`)
  const wrong = q1(fan(['U1', 'LM358', SO8, { 'V+': 'VIN', 'V-': 'GND', OUT1: 'G', 'IN1-': 'LK', 'IN1+': 'SOLL' }]), S, { duty: 0.5 }).a; ok(!!wrong && unproven(wrong) && /Schaltbetrieb, aber/.test(wrong.note), `eingetragener Tastgrad an einem geregelten Transistor: Warnung (${say(wrong)})`)
  const hot = q1([j2('J1', 'VIN'), ohm('R1', 'VIN', 'SN', '0.005'), fet('Q1', 'G', 'SN', 'VO', 'IRLZ44N'), ['U1', 'LM5069', SO8, { VIN: 'VIN', SENSE: 'SN', GATE: 'G', OUT: 'VO', GND: 'GND' }], cap('C3', 'VO', 'GND', '2200uF'), j2('J2', 'VO')], { J1: '48 V Versorgung', J2: '5 A' }).a; ok(hot?.basis?.limits?.some(x => /Einschalten.*Linearbetrieb/.test(x)) === true, 'Einschaltbegrenzer: Hinweis auf den Linearbetrieb beim Einschalten')
  // Relaisspule 24 V, 1,6 kΩ: 15 mA. Auch im Linearbetrieb bleiben dem Transistor höchstens U² / 4R = 0,09 W; mit Ansteuerung schaltet er
  const rel = (typ: string, ...g: Spec[]) => { const b = make([j2('J1', 'VIN'), ['K1', 'SRD-24VDC-SL-C', 'Relay', { A1: 'VIN', A2: 'LK', COM: 'X1', NO: 'X2' }], ['D1', '1N4148', D, { K: 'VIN', A: 'LK' }], ['Q1', typ, Q, typ === 'BC547' ? { B: 'G', C: 'LK', E: 'GND' } : { G: 'G', D: 'LK', S: 'GND' }], ...g], { VIN: 24 }); return autoPowers({ board: b, pkgs: pkgsOf(b), currents: netCurrents(b) }).find(x => x.ref === 'Q1') }
  for (const typ of ['BC547', 'AO3400', '2N7002']) for (const [n, chip] of [['Controller-Pin', mcu], ['Gate-Treiber', ['U1', 'TC4427', SO8, { OUTA: 'PA1', GND: 'GND' }]]] as [string, Spec][]) for (const r of ['1k', '10k']) { const x = rel(typ, chip, ohm('R1', 'PA1', 'G', r)); ok(!!x && !unproven(x) && (x.w ?? 9) < 0.1 && !/nicht belegt/.test(x.note), `${typ} schaltet eine Relaisspule, ${n} über ${r}: belegt (${say(x)})`) }
  const bare = rel('AO3400', ['U1', 'LM358', SO8, { 'V+': 'VIN', 'V-': 'GND', OUT1: 'G', 'IN1-': 'LK', 'IN1+': 'SOLL' }]); ok(!!bare && !unproven(bare) && (bare.basis?.hi ?? 0) > 0.085, `Operationsverstärker vor der Spule: belegt ist U · I / 4, nicht der Durchlassverlust (${say(bare)}, höchstens ${z(bare?.basis?.hi)} W)`)
  const mixed = autoPowers((() => { const b = make([j2('J1', 'VIN'), ohm('R9', 'VIN', 'LK', '2k'), j2('J3', 'LK'), ['Q1', 'AO3400', Q, { G: 'G', D: 'LK', S: 'GND' }], ['U1', 'LM358', SO8, { 'V+': 'VIN', 'V-': 'GND', OUT1: 'G', 'IN1-': 'LK', 'IN1+': 'SOLL' }]], { VIN: 24 }); return { board: b, pkgs: pkgsOf(b), currents: netCurrents(b) } })()).find(x => x.ref === 'Q1'); ok(!!mixed && unproven(mixed), `Widerstand und Klemme am selben Anschluss: bleibt offen (${say(mixed)})`)
  // Quellenumschalter: Akku über P-Kanal, USB über Diode, Gate an USB mit Widerstand nach Masse
  const over = (gate: Spec[], g = 'VUSB', p: Record<string, string> = { J1: '5 V Versorgung', J2: '3,7 V Versorgung', J3: '1 A' }) => q1([j2('J1', 'VUSB'), j2('J2', 'VBAT'), j2('J3', 'VSYS'), fet('Q1', g, 'VBAT', 'VSYS', 'AO3401'), ['D1', 'SS34', D, { A: 'VUSB', K: 'VSYS' }], cap('C1', 'VSYS'), ...gate], p).a
  for (const [n, x] of [['direkt an der zweiten Quelle', over([ohm('R1', 'VUSB', 'GND', '100k')])], ['über 1 kΩ an der zweiten Quelle', over([ohm('R1', 'G', 'GND', '100k'), ohm('R2', 'VUSB', 'G', '1k')], 'G')]] as const) ok(!!x && !unproven(x) && near(x.w, 0.075, 0.05), `Quellenumschalter, Gate ${n}: 1 A² · 50 mΩ · 1,5 = 75 mW (${say(x)})`)
  for (const [n, x] of [['ohne Widerstand nach Masse', over([])], ['zweite Quelle 3,3 V gegen 4,2 V: halb offen', over([ohm('R1', 'VUSB', 'GND', '100k')], 'VUSB', { J1: '3,3 V Versorgung', J2: '4,2 V Versorgung', J3: '1 A' })], ['dasselbe über 1 kΩ', over([ohm('R1', 'G', 'GND', '100k'), ohm('R2', 'VUSB', 'G', '1k')], 'G', { J1: '3,3 V Versorgung', J2: '4,2 V Versorgung', J3: '1 A' })], ['Widerstand von der Last ans Gate', over([ohm('R1', 'VUSB', 'GND', '100k'), ohm('R3', 'VSYS', 'VUSB', '10k')])]] as const) ok(!!x && !/Rds\(on\)/.test(x.note), `Quellenumschalter, ${n}: nicht als Schalter belegt (${say(x)})`)
  // ---------- Vollständig heißt: Jeder Zweig an der geschalteten Leitung ist gezählt
  const leds = (...x: Spec[]) => { const b = applyPlugs(make([j2('J1', 'VIN'), cap('C1', 'VIN'), ['Q1', 'BC817', Q, { B: 'G', C: 'LK', E: 'GND' }], mcu, ohm('R9', 'PA1', 'G', '1k'), ...x]), { J1: '12 V Versorgung' }); return { t: powerTree(b), b } }
  const red: Spec[] = [['D1', 'LED', 'LED_SMD:LED_0805', { A: 'VIN', K: 'M1' }], ohm('R2', 'M1', 'LK', '100')], one = leds(ohm('R1', 'VIN', 'LK', '2.2k')), two = leds(ohm('R1', 'VIN', 'LK', '2.2k'), ...red), three = leds(ohm('R1', 'VIN', 'LK', '2.2k'), ['D1', '1N4148', D, { A: 'VIN', K: 'M1' }], ohm('R2', 'M1', 'LK', '100')), free = leds(ohm('R1', 'VIN', 'LK', '2.2k'), ['D1', '1N4148', D, { A: 'LK', K: 'VIN' }])
  for (const [n, x, full] of [['2,2 kΩ allein', one, true], ['2,2 kΩ und Freilaufdiode', free, true], ['2,2 kΩ und Leuchtdiode mit 100 Ω (wahr rund 105 mA)', two, false], ['2,2 kΩ und Diode mit 100 Ω', three, false]] as const) { const f = flow(x.b, x.t, 'LK'); ok(!!f && f.complete === full, `Leitung mit ${n}: ${full ? 'vollständig' : 'nur mindestens'} (${z(f?.amps)} A, ${f?.complete ? 'vollständig' : f?.why[0]})`) }
  const k12 = (() => { const x = leds(['K1', 'SRD-12VDC-SL-C', 'Relay:SRD', { A1: 'VIN', A2: 'LK', COM: 'X1', NO: 'X2' }]); return { coil: flow(x.b, x.t, 'LK'), gnd: flow(x.b, x.t, 'GND') } })(); ok(near(k12.coil?.amps, 0.03, 0.15) && (k12.gnd?.amps ?? 0) >= 0.95 * (k12.coil?.amps ?? 9), `Relaisspule 12 V, 0,36 W: 30 mA in der Leitung und im Rückstrom (${z(k12.coil?.amps)} und ${z(k12.gnd?.amps)} A)`)
  // ---------- Ein Messpin speist nicht
  const sense = applyPlugs(make([j2('J1', 'VIN'), cap('C1', 'VIN'), ['Q1', '2N3055', Q, { B: 'G', C: 'VIN', E: 'VO' }], ['U1', 'LT1575', SO8, { VDD: 'VIN', GATE: 'G', VBAT: 'VO', GND: 'GND' }], j2('J2', 'VO')]), { J1: '12 V', J2: '5 V 2 A' }); ok(plugRows(sense).find(r => r.refs.includes('J2') && r.role !== 'masse')?.role === 'last' && near(flow(sense, powerTree(sense), 'VO')?.amps, 2), `Klemme hinter einem Regler, der dort nur misst: Last mit 2 A (${z(flow(sense, powerTree(sense), 'VO')?.amps)} A)`)
  // ---------- Elektronische Last: Die Spannung kommt von außen
  const sink = (p: Record<string, string>) => q1([['J1', 'Prüfling', K2, { 1: 'VX', 2: 'GND' }], fet('Q1', 'G', 'VX', 'SS', 'IRFP250'), ohm('R1', 'SS', 'GND', '0.1'), ['U1', 'LM358', SO8, { 'V+': 'VIN', 'V-': 'GND', OUT1: 'G', 'IN1-': 'SS', 'IN1+': 'REF' }], j2('J2', 'VIN')], p).a
  for (const p of [{ J2: '12 V', J1: '3 A' }, { J2: '12 V', J1: '24 V 3 A' }]) { const x = sink(p); ok(!!x && (unproven(x) ? x.basis?.hi === undefined || x.basis.hi >= 70 : near(x.w, 71, 0.05)), `elektronische Last ${p.J1} an 12 V Hilfsspannung: keine Obergrenze unter 71 W (${say(x)})`) }
  // ---------- Anstiegsbegrenzung oder Filter
  const soft = (to: string, load: Spec) => q1([j2('J1', 'VIN'), cap('C1', 'VIN'), fet('Q1', 'G', 'VO', 'VIN', 'AO3401'), ohm('R1', 'VIN', 'G', '100k'), ohm('R2', 'PA1', 'G', '10k'), cap('C5', 'G', to, '100nF'), cap('C2', 'VO'), mcu, load], { J1: '3,3 V' }).a, gps: Spec = ['U5', 'MAX-M10S', SO8, { VCC: 'VO', V_IO: 'VO', GND: 'GND' }]
  ok(!/glätten/.test(soft('VO', gps)?.note ?? '') && !/nicht belegt/.test(soft('VO', gps)?.note ?? ''), `Kondensator von Drain nach Gate vor der Versorgung eines Bausteins: Anstiegsbegrenzung, schaltet (${say(soft('VO', gps))})`)
  ok(/glätten/.test(soft('GND', gps)?.note ?? ''), 'derselbe Kondensator nach Masse: bleibt offen'); ok(/glätten/.test(soft('VO', j2('J2', 'VO'))?.note ?? ''), 'dahinter eine Klemme statt eines Bausteins: bleibt offen')
  // ---------- Die Drossel des Wandlers davor macht aus dem Regler dahinter keinen Schaltregler
  const post = q1([j2('J1', 'VIN'), cap('C1', 'VIN'), ['U2', 'LM2596S-5.0', S5, { VIN: 'VIN', OUT: 'SW', FB: '+5V', GND: 'GND', ON: 'GND' }], ['L1', '47uH', L, { 1: 'SW', 2: '+5V' }], ['D1', 'SS54', D, { K: 'SW', A: 'GND' }], ['Q1', 'IRF9540', Q, { G: 'G', D: 'VO', S: '+5V' }], ['U1', 'MIC5158', SO8, { VDD: '+5V', GATE: 'G', FB: 'VO', GND: 'GND' }], j2('J2', 'VO'), ['Q3', 'IRF9540', Q, { G: 'G3', D: 'V3', S: '+5V' }], ohm('R3', 'G3', 'GND', '10k'), j2('J3', 'V3')], { J1: '12 V', J2: '2 A', J3: '1 A', U1: '0.05' }).a
  ok(!!post && unproven(post), `Linearregler hinter einem Abwärtswandler ohne Spannungsangabe: offen (${say(post)})`)
  const legs = ['A', 'B', 'C'], br: Spec[] = [j2('J1', 'VM'), cap('C1', 'VM', 'GND', '470uF'), ...legs.flatMap((p, k): Spec[] => [fet(`Q${2 * k + 1}`, 'GH' + p, 'VM', p), fet(`Q${2 * k + 2}`, 'GL' + p, p, 'S' + p), ohm(`R${k + 1}`, 'S' + p, 'GND', '0.001')]), ['U1', 'DRV8323', SO8, { VM: 'VM', GND: 'GND', ...Object.fromEntries(legs.flatMap(p => [['GH' + p, 'GH' + p], ['GL' + p, 'GL' + p]])) }], ['J2', 'Motor', K2, { 1: 'A', 2: 'B', 3: 'C' }]]
  const b = setPlug(applyPlugs(make(br), { J1: '24 V', J2: '20 A' }), '#U1', { watts: 0.1 }), pw = autos(b), hi = pw.find(x => x.ref === 'Q1'), lo = pw.find(x => x.ref === 'Q2'); ok(!!hi?.w && near(lo?.w, hi.w, 0.02), `Drehstrombrücke mit Messwiderstand je Zweig: oben und unten derselbe Verlust (${z(hi?.w)} und ${z(lo?.w)} W)`)
}
console.log(fails ? `\n${fails} Fehler` : '\nalles in Ordnung'); process.exit(fails ? 1 : 0)
