// Elektrische Übersicht je Netz und Paar:  npx tsx tests/netElectrics.ts [Platinen ...]
// Sollwerte sind geschlossen gerechnet (R = ρ·L/A, Reihen- und Parallelschaltung, Schnitte), nicht aus dem Programm übernommen.
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { Board, Footprint, Pad, Pour, Track, Vec2 } from '../src/core/model'
import { demoKicadPcb } from '../src/core/demo'
import { importBoard } from '../src/core/importBoard'
import { netElectrics, type ElectricsOptions, type NetElectrics } from '../src/core/current/overview'
import { maxThrough, longestResistance, spreading, type NetGraph } from '../src/core/current/netGraph'
import { simulateCurrent, type CurrentTerminal } from '../src/core/current/solver'
import { simulateCoupled } from '../src/core/current/coupled'
import { netStats, runChecks, ipc2221Current } from '../src/core/checks'
import { defaultThermalSettings } from '../src/core/thermal/solver'
import { hConv, hRad } from '../src/core/thermal/film'
import { pairZ, type LineGeom } from '../src/core/calc/impedance'
import { lineGeometry } from '../src/core/stackup'
import { rulesOf, type DesignRules } from '../src/core/rules'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const cmp = (what: string, got: number | undefined, exp: number, tol: number, unit: string) => { const d = ((got ?? NaN) / exp - 1) * 100; ok(Math.abs(d) <= tol, `${what}: ${got?.toPrecision(5)} ${unit}, Soll ${exp.toPrecision(5)} ${unit} (${d >= 0 ? '+' : ''}${d.toFixed(2)} %, erlaubt ${tol} %)`) }

const T = 0.035, RHO40 = 1 / 58e6 * (1 + 0.00393 * 20) // Normkupfer IEC 60028, 40 °C
/** Widerstand in Ω: L und Querschnitt in mm und mm² */
const R = (l: number, a: number) => RHO40 * 1e3 * l / a
const SP = R(0.2498, T) // Aufweitung von 1 mm Bahn auf 2 mm Pad
const pad = (num: string, x: number, y: number, net: number, o: Partial<Pad> = {}): Pad => ({ num, type: 'smd', shape: 'rect', at: { x, y }, local: { x, y }, rot: 0, size: { x: 2, y: 2 }, rratio: 0, layers: ['F.Cu'], net, ...o }) as Pad
const fp = (ref: string, ...pads: Pad[]): Footprint => ({ ref, value: '', lib: 'x', at: { x: 0, y: 0 }, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false }) as unknown as Footprint
const tr = (x0: number, y0: number, x1: number, y1: number, w: number, net = 1, layer = 'F.Cu'): Track => ({ layer, a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, w, net })
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
const mk = (p: Partial<Board>, rules: Partial<DesignRules> = {}): Board => {
  const b = { name: 't', source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': T, 'B.Cu': T }, outline: [], bbox: { minX: -10, minY: -30, maxX: 110, maxY: 30 }, graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints: [], nets: ['', 'P', 'GND'], warnings: [], ...p } as unknown as Board
  return { ...b, rules: { ...rulesOf(b), ...rules } }
}
const amps = (a: number, name = 'P'): Partial<DesignRules> => ({ netCurrent: { [name]: a } })
const one = (b: Board, o: ElectricsOptions = {}, name = 'P'): NetElectrics => netElectrics(b, o).nets.find(n => n.name === name)!
const AB = [fp('A', pad('1', 0, 0, 1)), fp('B', pad('1', 100, 0, 1))]
const plane = { layer: 'B.Cu', net: 2, polys: [rect(-10, -30, 110, 30)], filled: true }

console.log('Abschätzung gegen geschlossene Rechnung')
{
  // Bahn 1 mm von Padmitte zu Padmitte (100 mm), dazu zweimal die Aufweitung von 1 auf 2 mm:
  // α = 0,5: (1/π)·[2,5·ln 3 − 2·ln(2/0,75)] = 0,2498 Quadrate je Pad; 1,8 A
  const b = mk({ footprints: AB, tracks: [tr(0, 0, 100, 0, 1)], zones: [plane] }, amps(1.8)), n = one(b, { volts: new Map([['P', 12]]) })
  cmp('Spannungsabfall 100 mm × 1 mm × 35 µm, 1,8 A', n.drop!.v * 1e3, 1.8 * (R(100, T) + 2 * SP) * 1e3, 0.01, 'mV')
  ok(Math.abs(spreading(0.1, 1) - 1.2223) < 1e-3 && spreading(1, 1) === 0, 'Aufweitung 1 : 10 = 1,22 Quadrate')
  ok(n.drop!.bound && n.drop!.from === 'A.1' && n.drop!.to === 'B.1', 'Obergrenze, von A.1 nach B.1')
  cmp('Abfall in Prozent von 12 V', n.drop!.percent, 1.8 * (R(100, T) + 2 * SP) / 12 * 100, 0.01, '%')
  cmp('Stromdichte', n.density!.j, 1.8 / T, 1e-6, 'A/mm²')
  // IPC-2221: ΔT = (I/(0,048·A^0,725))^(1/0,44), A in mil²
  cmp('Erwärmung (IPC-2221, Fläche darunter)', n.rise!.k, (1.8 / (0.048 * (1 / 0.0254 * T / 0.0254) ** 0.725)) ** (1 / 0.44), 1e-6, 'K')
  ok(n.state === 'ok' && n.current.from === 'net' && n.current.trust === 'eingabe', `ok, Strom eingegeben: ${n.why}`)
  // Lagenwechsel: Hülse in Reihe, Kupfermitte zu Kupfermitte 1,6 mm − 35 µm
  const v = mk({ footprints: [AB[0], fp('B', pad('1', 100, 0, 1, { layers: ['B.Cu'] }))], tracks: [tr(0, 0, 50, 0, 1), tr(50, 0, 100, 0, 1, 1, 'B.Cu')], vias: [{ at: { x: 50, y: 0 }, d: 0.6, drill: 0.3, net: 1 }] }, amps(1))
  cmp('mit Via 0,3 mm in Reihe', one(v).drop!.v * 1e3, (R(100, T) + 2 * SP + R(1.565, Math.PI * 0.318 * 0.018)) * 1e3, 0.1, 'mV')
  const nv = one(v)
  ok(nv.vias.n === 1 && nv.vias.load!.bound && nv.vias.load!.amps === 1, 'Via: Anzahl 1, voller Netzstrom als Obergrenze')
  cmp('Stromdichte in der Hülse', nv.vias.load!.j, 1 / (Math.PI * 0.318 * 0.018), 1e-6, 'A/mm²')
}
{
  // Zwei Wege: gerade 98 mm und Umweg; der wahre Widerstand ist die Parallelschaltung, die Schranke der kürzere Weg
  const b = mk({ footprints: AB, tracks: [tr(0, 0, 100, 0, 1), tr(20, 0, 20, 10, 1), tr(20, 10, 80, 10, 1), tr(80, 10, 80, 0, 1)] }, amps(1)), n = one(b)
  const r = R(38, T) + 1 / (1 / R(60, T) + 1 / R(80, T))
  ok(n.drop!.bound && n.drop!.v >= r - 1e-12 && n.drop!.v <= (R(100, T) + 2 * SP) * 1.0001, `Masche: Obergrenze ${(n.drop!.v * 1e3).toFixed(2)} mV ≥ wahrer Abfall ${(r * 1e3).toFixed(2)} mV`)
}
{
  // Stern mit zwei Lasten, gegen den Stromlöser
  const F = [...AB, fp('U3', pad('1', 50, 25, 1))], t = [tr(0, 0, 100, 0, 1), tr(50, 0, 50, 25, 0.5)], b = mk({ footprints: F, tracks: t, zones: [plane] }, amps(1.8))
  const terms: CurrentTerminal[] = [{ ref: 'A', pad: '1', role: 'source', current: 0 }, { ref: 'B', pad: '1', role: 'load', current: 0.9 }, { ref: 'U3', pad: '1', role: 'load', current: 0.9 }]
  const res = simulateCurrent(b, 'P', terms, { maxCells: 30000, copperTemp: 40 }), q = one(b), s = one(b, { results: [res] })
  // Weg A–B: 49 mm mit 1,8 A, 49 mm mit 0,9 A; Weg A–C: 49 mm mit 1,8 A, Stich 0,5 mm breit
  const vb = (R(49, T) * 2 + R(49, T)) * 0.9, vc = (R(49, T) * 2 + R(24, T * 0.5)) * 0.9
  cmp('Verteilung gerechnet: größter Abfall', s.drop!.v * 1e3, Math.max(vb, vc) * 1e3, 1.5, 'mV')
  ok(s.solved && !s.drop!.bound && s.drop!.v <= q.drop!.v * 1.001, `Obergrenze ${(q.drop!.v * 1e3).toFixed(1)} mV ≥ gerechnet ${(s.drop!.v * 1e3).toFixed(1)} mV`)
  cmp('höchste Stromdichte (0,9 A in 0,5 mm wie 1,8 A in 1 mm)', s.density!.j, 1.8 / T, 3, 'A/mm²')
  ok(q.state === 'warn' && s.state === 'ok', `Stich 0,5 mm: ohne Verteilung „warn" (${q.why.slice(0, 60)}…), mit Verteilung ok`)
  const less = simulateCurrent(b, 'P', terms.map(x => ({ ...x, current: x.current / 4 })), { maxCells: 10000, copperTemp: 40 }), l = one(b, { results: [less] })
  ok(!l.solved && l.state !== 'ok' && /nur mit 0,45 A/.test(l.why), 'Verteilung mit weniger Strom als angegeben entlastet das Netz nicht')
}

console.log('Schranke für den Strom aller Wege')
{
  // A–1: zwei Kanten 2 A und 3 A nach Knoten 1; von dort 4 A nach B und 0,5 A nach C → kleinster Schnitt: A hinaus 4,5, B 4, C 0,5
  const g: NetGraph = { nodes: 5, zone: false, pads: [{ part: 0, name: 'A.1', node: 0 }, { part: 1, name: 'B.1', node: 2 }, { part: 2, name: 'C.1', node: 3 }], edges: [{ a: 0, b: 1, r: 1, cap: 2 }, { a: 0, b: 4, r: 1, cap: 3 }, { a: 4, b: 1, r: 1, cap: 9 }, { a: 1, b: 2, r: 5, cap: 4 }, { a: 1, b: 3, r: 7, cap: 0.5 }] }
  cmp('kleinster Schnitt des besten Bauteils', maxThrough(g, 100)!, 4.5, 1e-6, 'A')
  ok(maxThrough(g, 1)! >= 1 && maxThrough({ ...g, pads: g.pads.slice(0, 1) }, 1) === null, 'bricht ab, sobald genug zusammenkommt; ein Bauteil allein: kein Urteil')
  ok(longestResistance(g)!.r === 12, 'größter Wegwiderstand B–C 5 + 7 Ω')
}

console.log('Urteil und Grund')
{
  const base = { footprints: AB, zones: [plane] }
  const none = one(mk({ ...base, tracks: [tr(0, 0, 100, 0, 5)] }))
  ok(none.state === 'unknown' && none.current.amps === undefined && none.current.from === 'unknown' && !none.drop && none.narrow!.cap > 5, `ohne Strom nie ok: ${none.why}`)
  const thin = one(mk({ ...base, tracks: [tr(0, 0, 50, 0, 2), tr(50, 0, 100, 0, 0.3)] }, amps(3)))
  ok(thin.state === 'fail' && thin.at!.x === 75 && thin.narrow!.w === 0.3, `einziger Weg zu schmal: ${thin.why}`)
  cmp('Belastbarkeit der Engstelle', thin.narrow!.cap, 0.048 * 10 ** 0.44 * (0.3 / 0.0254 * T / 0.0254) ** 0.725, 1e-6, 'A')
  const branch = one(mk({ ...base, footprints: [...AB, fp('U3', pad('1', 50, 20, 1))], tracks: [tr(0, 0, 100, 0, 3), tr(50, 0, 50, 20, 0.3)] }, amps(3)))
  ok(branch.state === 'warn' && /Wie viel hier wirklich fließt/.test(branch.why), 'schmaler Abzweig: Warnung statt Fehler, weil die Verteilung fehlt')
  const cut = one(mk({ ...base, tracks: [tr(0, 0, 40, 0, 3)] }, amps(1)))
  ok(cut.state === 'unknown' && cut.open === 1 && !cut.drop, `offenes Netz: ${cut.why}`)
  // 12 A auf 10 mm: IPC-2221 rund 9 K, Messungen der IPC-2152 ohne Fläche darunter 215,3·144/(394^1,15·1,378) = 23 K
  const wide = (z: Board['zones']) => one(mk({ footprints: AB, tracks: [tr(0, 0, 100, 0, 10)], zones: z }, amps(12)))
  const w0 = wide([]), k = 215.3 * 144 / ((10 / 0.0254) ** 1.15 * (T / 0.0254))
  ok(w0.state === 'warn' && /IPC-2152/.test(w0.why) && w0.rise!.from === 'IPC-2152' && Math.abs(w0.rise!.k / k - 1) < 1e-6, `breite Bahn ohne Fläche darunter: ${w0.why}`)
  ok(wide([plane]).rise!.from === 'IPC-2221' && !/IPC-2152/.test(wide([plane]).why), 'dieselbe Bahn über einer Kupferfläche: Kurven der IPC-2221')
  // Kupferfläche im Weg
  const area = { layer: 'F.Cu', net: 1, polys: [rect(0, -10, 100, 10)], filled: true }, za = one(mk({ footprints: AB, zones: [area] }, amps(3)))
  ok(za.state === 'unknown' && za.areas.join() === 'F.Cu' && !za.drop && /engste Stelle/.test(za.why), `Fläche: ${za.why}`)
  const pour = { layer: 'F.Cu', net: 1, outline: area.polys[0], minWidth: 0.25 } as Pour, zs = one(mk({ footprints: AB, zones: [{ ...area, pour: 0 }], pours: [pour] }, amps(0.2)))
  ok(zs.state === 'ok', `Fläche mit 0,2 A: Schon ein Steg von 0,25 mm trägt sie (${ipc2221Current(0.25, T).toFixed(2)} A)`)
  // Herkunft
  const w = { ...base, tracks: [tr(0, 0, 100, 0, 2)] }, cls = rulesOf(mk(w)), cb = mk(w, { classes: [{ name: 'Last', nets: ['P'], clearance: cls.clearance, trackWidth: 0.2, viaDrill: 0.3, viaDia: 0.6, current: 2 }] as unknown as DesignRules['classes'] })
  ok(one(cb).current.from === 'class' && one(cb).current.amps === 2, 'Strom aus der Netzklasse')
  ok(one(cb, { simulated: new Map([['P', 2.5]]) }).current.from === 'sim' && one(cb, { simulated: new Map([['P', 1]]) }).current.amps === 2, 'Schaltungssimulation: gerechnet wird mit dem größeren Wert')
}

console.log('Kupferfläche: Obergrenze der Erwärmung')
{
  // Streifen 20 mm: j = I/(b·t) überall gleich, Heizleistung je Fläche q = j²·ρ·t, Obergrenze q/h
  const F = [fp('A', pad('1', 1, 0, 1, { size: { x: 2, y: 20 } })), fp('B', pad('1', 99, 0, 1, { size: { x: 2, y: 20 } }))], b = mk({ footprints: F, zones: [{ layer: 'F.Cu', net: 1, polys: [rect(0, -10, 100, 10)], filled: true }] }, amps(8))
  const terms: CurrentTerminal[] = [{ ref: 'A', pad: '1', role: 'source', current: 0 }, { ref: 'B', pad: '1', role: 'load', current: 8 }], res = simulateCurrent(b, 'P', terms, { maxCells: 20000, copperTemp: 40 }), n = one(b, { results: [res] })
  const q = (8 / (20 * T) * 1e6) ** 2 * RHO40 * T * 1e-3, s = { areaPerPerimeter: 0.12 * 0.06 / 0.36, short: 0.06, flow: 0.12 }, h = hConv('up', s, 10, 25) + hConv('down', s, 10, 25) + 2 * hRad(0.9, 35, 25)
  cmp('q/h bei 8 A auf 20 mm', n.rise!.k, q / h, 2, 'K')
  ok(n.state === 'ok' && n.rise!.bound, `ok: ${n.why}`)
  const c = simulateCoupled(b, { P: terms }, ['P'], [], { maxCells: 8000, copperTemp: 40 }, { ...defaultThermalSettings }), m = one(b, { coupled: c })
  ok(c.converged && m.rise!.k > 0 && m.rise!.k <= n.rise!.k * 1.05, `gekoppelte Rechnung ${m.rise!.k.toFixed(1)} K bleibt unter der Obergrenze ${n.rise!.k.toFixed(1)} K`)
  ok(m.rise!.from === 'Strom & Wärme' && (m.rise!.hi ?? 0) >= m.rise!.k * 1.39, `Bereich nach oben ${m.rise!.hi?.toFixed(1)} K (Abstand zu den Messungen der IPC-2152)`)
  const hot = one({ ...b, rules: { ...b.rules!, netCurrent: { P: 20 } } }, { results: [simulateCurrent(b, 'P', terms.map(t => ({ ...t, current: t.current * 2.5 })), { maxCells: 20000, copperTemp: 40 })] })
  ok(hot.state === 'unknown' && /Wärmerechnung/.test(hot.why), `20 A: nicht belegt, also kein ok (${hot.why})`)
}

console.log('Differenzpaare')
{
  const L4 = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], y = 0.35 // Mittenabstand: 0,2 mm Bahn + 0,15 mm Spalt
  const mk4 = (extra: number, gnd: boolean, names = ['USB_DP', 'USB_DM']) => mk({
    copperLayers: L4, copperThickness: { 'F.Cu': T, 'In1.Cu': 0.0152, 'In2.Cu': 0.0152, 'B.Cu': T }, nets: ['', ...names, 'GND'],
    footprints: [fp('U1', pad('1', 0, 0, 1, { size: { x: 0.2, y: 0.2 } }), pad('2', 0, y, 2, { size: { x: 0.2, y: 0.2 } })), fp('J1', pad('1', 40, 0, 1, { size: { x: 0.2, y: 0.2 } }), pad('2', 40 + extra, y, 2, { size: { x: 0.2, y: 0.2 } }))],
    tracks: [tr(0, 0, 40, 0, 0.2), tr(0, y, 40 + extra, y, 0.2, 2)], zones: gnd ? [{ layer: 'In1.Cu', net: 3, polys: [rect(-10, -30, 110, 30)], filled: true }] : [] })
  const b = mk4(0, true), p = netElectrics(b).pairs[0], g = lineGeometry(b, 'F.Cu') as unknown as LineGeom, z = pairZ(g, 0.2, 0.15).z
  ok(p.suggested && p.target?.ohm === 90 && p.length!.ok && Math.abs(p.length!.p - 40) < 1e-6, 'Paar am Namen erkannt, Ziel 90 Ω (USB 2.0), Länge 40 mm')
  ok(Math.abs(p.z!.ohm - z) < 1e-9 && Math.abs(p.z!.gap - 0.15) < 1e-9 && p.z!.share > 0.99 && p.z!.basis!.hi! > z, `Impedanz ${p.z!.ohm.toFixed(1)} Ω aus Bahnbreite 0,2 und gemessenem Spalt 0,15 mm`)
  ok(p.state === (Math.abs(z - 90) <= 13.5 ? 'ok' : 'warn'), `${p.state}: ${p.why}`)
  ok(netElectrics(b, { targets: { [p.name]: { ohm: z * 1.3, tol: 0.1 } } }).pairs[0].state === 'warn', 'eigener Zielwert geht vor: 30 % daneben ist eine Warnung')
  const s = netElectrics(mk4(0.6, true)).pairs[0]
  ok(s.state === 'warn' && !s.length!.ok && Math.abs(s.length!.skew - 0.6) < 1e-6, `Längenunterschied: ${s.why}`)
  const o = netElectrics(mk4(0, false)).pairs[0]
  ok(o.state !== 'ok' && /Bezugsfläche/.test(o.why), `ohne Masse darunter kein ok: ${o.why}`)
  const u = netElectrics(mk4(0, true, ['LVDS_P', 'LVDS_N'])).pairs[0], free = netElectrics(mk4(0, true, ['SIG_P', 'SIG_N'])).pairs[0]
  ok(free.state === 'unknown' && !free.target && /kein Zielwert/.test(free.why), `ohne Zielwert unbekannt: ${free.why}`)
  ok(u.target?.ohm === 100 && u.target.trust === 'richtwert' && /Richtwert/.test(u.why), `LVDS: Ziel als Richtwert gekennzeichnet: ${u.why}`)
  const can = netElectrics(mk4(0, true, ['CANH', 'CANL'])).pairs[0]; ok(can.state === 'ok' && /langsam/.test(can.why), `CAN daneben ist kein Mangel: ${can.why}`)
  const bare = netElectrics(mk4(0, false, ['CANH', 'CANL'])).pairs[0]; ok(bare.state === 'ok' && /langsam/.test(bare.why) && /Bezugsfläche/.test(bare.why), `CAN ohne Bezugsfläche: kein offener Punkt, aber genannt (${bare.why})`)
  // Masse auf derselben Lage gehört zur Leitung. Sollwerte: Randelementrechnung (Gesamtladungen, eigenes Prüfprogramm 12/2026) für
  // 2 Lagen, FR4 1,53 mm, εr 4,5, Bahnen 0,6 mm, Spalt 0,15 mm, 35 µm rechteckig, ohne Lack: 90,10 Ω allein, 86,15 Ω mit Masse in
  // 0,2 mm nur auf einer Seite. Mit Lack und Ätzprofil, wie die Übersicht rechnet: 76,24 Ω bei Masse in 0,2 mm auf beiden Seiten.
  const y2 = 0.75, two = (up: number | undefined, lo: number | undefined, x1 = 60) => mk({ nets: ['', 'USB_DP', 'USB_DM', 'GND'],
    footprints: [fp('U1', pad('1', 0, 0, 1, { size: { x: 0.2, y: 0.2 } }), pad('2', 0, y2, 2, { size: { x: 0.2, y: 0.2 } })), fp('J1', pad('1', 40, 0, 1, { size: { x: 0.2, y: 0.2 } }), pad('2', 40, y2, 2, { size: { x: 0.2, y: 0.2 } }))],
    tracks: [tr(0, 0, 40, 0, 0.6), tr(40, y2, 0, y2, 0.6, 2)],
    zones: [{ layer: 'B.Cu', net: 3, polys: [rect(-10, -30, 110, 30)], filled: true }, ...(up === undefined ? [] : [{ layer: 'F.Cu', net: 3, polys: [rect(-5, -20, x1, -0.3 - up)], filled: true }]), ...(lo === undefined ? [] : [{ layer: 'F.Cu', net: 3, polys: [rect(-5, y2 + 0.3 + lo, x1, 20)], filled: true }])] })
  const both = netElectrics(two(0.2, 0.2)).pairs[0].z!, side = netElectrics(two(0.2, 0.8)).pairs[0].z!, none = netElectrics(two(undefined, undefined)).pairs[0].z!
  cmp('Paar mit Masse in 0,2 mm daneben', both.ohm, 76.24, 0.3, 'Ω')
  ok(both.beside!.join() === '0.2,0.2' && side.beside!.join() === '0.2,0.8' && none.beside!.every(v => v === undefined), 'Abstände je Seite am Kupfer gemessen')
  ok(side.ohm > both.ohm + 1 && side.ohm < none.ohm - 1 && both.basis!.inputs!.some(i => /Masse neben dem Paar/.test(i.name) && i.trust === 'platine') && !both.basis!.inputs!.some(i => i.ask && /Masse/.test(i.name)), `einseitig ${side.ohm.toFixed(1)} Ω liegt zwischen beidseitig ${both.ohm.toFixed(1)} und ohne ${none.ohm.toFixed(1)} Ω`)
  const g2: LineGeom = { kind: 'micro', h: 1.53, er: 4.5, t: 0.035 }
  cmp('Mittel beider Seiten gegen die Randelementrechnung mit einseitiger Masse', (pairZ({ ...g2, coplanar: 0.2 }, 0.6, 0.15).z + pairZ(g2, 0.6, 0.15).z) / 2, 86.15, 1.5, 'Ω')
  const part = netElectrics(two(0.2, 0.2, 20)).pairs[0]
  ok(/Nur neben 50 % des Paars liegt Masse/.test(part.why) && part.state !== 'ok', `Masse nur auf dem halben Weg: ${part.why}`)
}

console.log('Zwei Speisungen teilen sich den Strom')
{
  // A1 speist B1, A2 speist B2, je 2 A über eigene 1-mm-Bahnen (2,39 A); dazwischen eine dünne Verbindung. Das Netz führt 4 A, überlastet ist nichts.
  const y = 10, b = mk({ footprints: [fp('A1', pad('1', 0, 0, 1)), fp('B1', pad('1', 50, 0, 1)), fp('A2', pad('1', 0, y, 1)), fp('B2', pad('1', 50, y, 1))], tracks: [tr(0, 0, 50, 0, 1), tr(0, y, 50, y, 1), tr(25, 0, 25, y, 0.3)], zones: [plane] }, amps(4)), r = one(b)
  ok(r.state === 'fail' && r.basis.limits!.some(l => /teilen sich mehrere die Speisung/.test(l)), 'mehr als zwei Bauteile: Die Einschränkung des Urteils steht dabei')
  const s = one(mk({ footprints: AB, tracks: [tr(0, 0, 100, 0, 1)], zones: [plane] }, amps(4)))
  ok(s.state === 'fail' && !s.basis.limits!.some(l => /Speisung/.test(l)), 'zwei Bauteile: ohne Einschränkung')
}

console.log('Innenlage: Norm und Messung')
{
  // 0,254 mm (10 mil) auf 17,5 µm innen, 0,5 A: IPC-2221 mit k = 0,024 -> (0,5/(0,024·A^0,725))^(1/0,44) K; Messung IPC-2152 innen, 0,5 oz (Brooks/Adam,
  // Anhang 6): 130·I²·B^-1,10·D^-1,52 = 4,6 K. Die App nennt die Formel für Außenlagen als Obergrenze.
  const b = mk({ copperLayers: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], copperThickness: { 'F.Cu': T, 'In1.Cu': 0.0175, 'In2.Cu': 0.0175, 'B.Cu': T }, footprints: [fp('A', pad('1', 0, 0, 1, { type: 'thru', layers: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], drill: { d: 1 } })), fp('B', pad('1', 50, 0, 1, { type: 'thru', layers: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], drill: { d: 1 } }))], tracks: [tr(0, 0, 50, 0, 0.254, 1, 'In1.Cu')] }, amps(0.5))
  const r = one(b), D = 0.0175 / 0.0254, meas = 130 * 0.25 * 10 ** -1.1 * D ** -1.52, said = +(r.basis.limits!.find(l => /^Innenlagen/.test(l))?.match(/rund (\d+) K/)?.[1] ?? NaN)
  cmp('Erwärmung nach IPC-2221 innen', r.rise?.k, (0.5 / (0.024 * (10 * D) ** 0.725)) ** (1 / 0.44), 0.01, 'K')
  ok(said >= meas && said < 1.5 * meas, `daneben steht die Messung: höchstens rund ${said} K (Ausgleichsformel für 0,5 oz innen ${meas.toFixed(1)} K)`)
}

console.log('Prüfungen (checks.ts)')
{
  // 0,3 mm innen (17,5 µm, k = 0,024) trägt weniger als 0,25 mm außen (35 µm, k = 0,048)
  const b = mk({ copperLayers: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], copperThickness: { 'F.Cu': T, 'In1.Cu': 0.0175, 'In2.Cu': 0.0175, 'B.Cu': T }, bbox: { minX: 0, minY: 0, maxX: 80, maxY: 40 }, nets: ['', '+24V', 'VSENSE', '5V_IN'], footprints: [fp('A', pad('1', 0, 0, 1), pad('2', 0, 9, 3)), fp('B', pad('1', 50, 0, 1), pad('2', 50, 9, 3))], tracks: [tr(0, 0, 50, 0, 0.25), tr(0, 0, 50, 0, 0.3, 1, 'In1.Cu'), tr(0, 9, 50, 9, 2, 3)] })
  const s = netStats(b)[0], F = runChecks(b)
  cmp('schwächste Bahn ist die breitere Innenbahn', s.maxCurrent, 0.024 * 10 ** 0.44 * (0.3 / 0.0254 * 0.0175 / 0.0254) ** 0.725, 1e-6, 'A')
  ok(s.minWidth === 0.25 && s.weak!.layer === 'In1.Cu', 'schmalste Bahn 0,25 mm, schwächste auf In1.Cu')
  ok(netStats(b).map(n => n.power).join() === 'true,false,true', '+24V und 5V_IN sind Versorgungen, der Messabgriff VSENSE nicht')
  ok(F.some(f => f.severity === 'warn' && /\+24V: Engstelle 0,3 mm/.test(f.title) && /kein Strom angegeben/.test(f.detail) && !!f.source && !!f.at), 'Engstelle mit Quelle, Ort und Hinweis auf den fehlenden Strom')
  ok(F.some(f => /Strom nicht geprüft/.test(f.title) && /5V_IN/.test(f.detail)), 'Netz ohne Stromangabe und ohne Engstelle steht als „nicht geprüft" da')
  ok(F.some(f => /80 × 40 mm/.test(f.title) && /50 × 50/.test(f.detail)), '4 Lagen: Kleinformat-Preis nur bis 50 × 50 mm')
  const rated = runChecks({ ...b, rules: { ...b.rules!, netCurrent: { '+24V': 2, '5V_IN': 2 } } })
  ok(rated.some(f => /\+24V: Leiterbahn zu schmal für 2 A/.test(f.title) && /eingegeben/.test(f.source!)) && !rated.some(f => /Strom nicht geprüft|Engstelle/.test(f.title)), 'mit Stromangabe wird gerechnet statt gefragt')
  const mech = (ref: string) => fp(ref, pad('1', 20, 20, 0)), two = runChecks({ ...b, footprints: [...b.footprints, mech('H'), mech('H')] })
  ok(!two.some(f => /Doppelte/.test(f.title)) && runChecks({ ...b, footprints: [...b.footprints, b.footprints[0]] }).some(f => /Doppelte/.test(f.title)), 'gleiche Bezeichner: Befestigungslöcher zählen nicht, Bauteile schon')
}

console.log('Ganze Platinen')
{
  // Obergrenze des Abfalls gegen den Stromlöser: voller Strom über den ungünstigsten Weg, echte Geometrie mit Ecken, Vias und Durchsteckpads
  const b0 = await importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb())), b: Board = { ...b0, rules: { ...rulesOf(b0), netCurrent: Object.fromEntries(b0.nets.slice(1).map(n => [n.replace(/^\//, ''), 0.5])) } }
  const E = netElectrics(b, { impedance: false }).nets.filter(n => n.drop && n.drop.v > 5e-3).sort((x, y) => y.drop!.v - x.drop!.v).filter((_, i) => i % 3 === 0)
  const q = E.map(n => { const [f, t] = [n.drop!.from!, n.drop!.to!].map(x => x.split('.')); return simulateCurrent(b, b.nets[n.net], [{ ref: f[0], pad: f[1], role: 'source', current: 0 }, { ref: t[0], pad: t[1], role: 'load', current: 0.5 }], { maxCells: 20000, copperTemp: 40 }).maxDrop / n.drop!.v })
  ok(q.length >= 5 && q.every(x => x <= 1.005 && x > 0.6), `Abfall: Stromlöser durch Obergrenze ${q.map(x => x.toFixed(2)).join(' ')} – nie darüber`)
}
for (const file of ['demo', ...process.argv.slice(2)]) {
  const b = file === 'demo' ? await importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb())) : await importBoard(basename(file), new Uint8Array(readFileSync(file)))
  const bare = netElectrics(b), given = rulesOf(b).netCurrent ? undefined : b.nets.length - 1
  ok(bare.nets.length === b.nets.length - 1 && (given === undefined || bare.nets.every(n => n.current.amps !== undefined || n.state === 'unknown')), `${basename(file)}: ${b.footprints.length} Teile, ${bare.nets.length} Netze, ohne Strom keines ok (${bare.ms} ms)`)
  const power = bare.nets.filter(n => n.power && n.pads > 1), full = netElectrics({ ...b, rules: { ...rulesOf(b), netCurrent: Object.fromEntries(power.map(n => [n.name, 0.5])) } })
  const bad = full.nets.filter(n => !n.why || /NaN|undefined|Infinity/.test(n.why) || (n.state === 'ok' && (n.current.amps === undefined || n.open > 0)) || (n.drop && !(n.drop.v >= 0)))
  ok(!bad.length && full.ms < 1500, `  0,5 A je Versorgungsnetz: ${full.ms} ms; ${(['ok', 'warn', 'fail', 'unknown'] as const).map(s => `${s} ${full.nets.filter(n => n.state === s && n.current.amps).length}`).join(', ')}${bad.length ? ' · fehlerhaft: ' + bad.map(n => n.name + ' ' + n.why).join(' | ') : ''}`)
  for (const n of full.nets.filter(n => n.current.amps).slice(0, 4)) console.log(`        ${n.name} [${n.state}] ${n.why.slice(0, 170)}${n.drop ? ` · Abfall ≤ ${(n.drop.v * 1e3).toFixed(1)} mV` : ''}`)
  for (const p of full.pairs.slice(0, 4)) console.log(`        Paar ${p.name} [${p.state}] ${p.why.slice(0, 200)}`)
}
console.log(failed ? `\n${failed} FEHLER` : '\nElektrische Übersicht: alles in Ordnung')
process.exit(failed ? 1 : 0)
