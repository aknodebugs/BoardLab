// Leistungsbaum (core/current/tree, stages, plugs, treeUse): Aus Versorgung und Last an den Steckern folgen alle Ströme.
// Die erwarteten Werte sind von Hand gerechnet und stehen mit dem Rechenweg in der Meldung. Alle Schaltungen sind hier gebaut.
//   npx tsx tests/leistungsbaum.ts
import type { PkgInfo, PkgKind } from '../src/core/packages'
import type { Board, Footprint } from '../src/core/model'
import { plugRows, readPlugText, setPlug, type PlugInput } from '../src/core/current/plugs'
import { applyPlugs, treeReport } from '../src/core/current/plugAsk'
import { powerTree, type PowerTree } from '../src/core/current/tree'
import { plugFlow, plugPowers, treeAmps } from '../src/core/current/treeUse'
import { autoPowers, unproven } from '../src/core/thermal/autoPower'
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

// ---------------------------------------------------------------- Eingabe als Text, Speichern
console.log('Eingabe')
const txt = (s: string) => JSON.stringify(readPlugText(s))
ok(txt('12 V') === '{"input":{},"volts":[12,12]}' && txt('10-14,4 V 160 A') === '{"input":{"amps":160},"volts":[10,14.4]}', `Spannung, Bereich und Strom (${txt('10-14,4 V 160 A')})`)
ok(txt('1 Ohm') === '{"input":{"ohm":1}}' && txt('2,2 kΩ') === '{"input":{"ohm":2200}}' && txt('500 mA') === '{"input":{"amps":0.5}}' && txt('30W') === '{"input":{"watts":30}}', 'Ohm, Ampere, Watt mit Vorsatz')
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
console.log(fails ? `\n${fails} Fehler` : '\nalles in Ordnung'); process.exit(fails ? 1 : 0)
