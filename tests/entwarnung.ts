// Falsche Entwarnungen: Jede Ausnahme von einer Warnung braucht eine geprüfte Bedingung. Je Fall einer, in dem gewarnt werden muss, und einer, der
// zu Recht still bleibt.   npx tsx tests/entwarnung.ts
import { netCurrents, trackLoads } from '../src/core/current/ampacity'
import { farAmps, indicator, inOwnPad, smallDiode } from '../src/core/current/loadPath'
import { setNetVoltageTool } from '../src/core/design/netVolts'
import { carryOver, inputsOf, withInputs } from '../src/core/easyeda/wechsel'
import { stageNeed } from '../src/core/design/powerStage'
import { thinTracks } from '../src/core/edit/route/pinch'
import { ipc2221Width, runChecks } from '../src/core/checks'
import { stressTest } from '../src/core/quality/stress'
import { runDrc } from '../src/core/drc'
import { rulesOf } from '../src/core/rules'
import type { Board, Footprint } from '../src/core/model'
import { readCatalog } from '../src/core/parts/catalog'
import { valueCoverage } from '../src/core/quality/coverage'
import { boardRelease } from '../src/core/quality/verdict'
import { designReview } from '../src/core/review/review'
import { guidedBlocks, guidedState, judge } from '../src/core/review/guided'
import { releaseView } from '../src/mcp/quality'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const R6 = 'Resistor_SMD:R_0603_1608Metric', R8 = 'Resistor_SMD:R_0805_2012Metric', C = 'Capacitor_SMD:C_0805_2012Metric', SOT = 'Package_TO_SOT_SMD:SOT-23', J = (net: string, ref = 'J1'): P => [ref, 'Klemme', 'TerminalBlock', `1:${net} 2:GND`]
const V = (b: Board, l: Record<string, number>) => Object.entries(l).reduce((s, [net, volts]) => setNetVoltageTool(s, { net, volts }).board, b)
const has = (b: Board, rule: string) => designReview(b).filter(x => x.rule === rule).sort((a, z) => ['error', 'warn', 'info'].indexOf(a.severity) - ['error', 'warn', 'info'].indexOf(z.severity))[0]
const is = (b: Board, rule: string, want: string | undefined, m: string) => { const f = has(b, rule); ok(f?.severity === want, `${m}: ${f ? `${f.severity} – ${f.title}` : 'still'}`) }
const openAt = (b: Board, re: RegExp) => designReview(b).some(x => x.rule === 'review-offen' && re.test(x.detail))
const at = (b: Board, ref: string, num: string) => b.footprints.find(f => f.ref === ref)!.pads.find(p => p.num === num)!.at
const move = (f: Footprint, dx: number, dy: number) => { f.at = { x: f.at.x + dx, y: f.at.y + dy }; f.pads = f.pads.map(p => ({ ...p, at: { x: p.at.x + dx, y: p.at.y + dy } })) }

const padBoard = (len: number) => { const b = schaltung([['Q1', 'IRFB4115', 'TO-220', '1/G:G 2/D:BUS 3/S:GND']], {}), p = b.footprints[0].pads.find(q => q.num === '2')!; p.size = { x: 10, y: 8 }; p.shape = 'rect'; p.type = 'smd'; p.layers = ['F.Cu']; b.tracks = [{ layer: 'F.Cu', a: { ...p.at }, b: { x: p.at.x, y: p.at.y + len }, w: 0.6, net: p.net }]; return b }

console.log('Fläche als Umweg')
{
  const box = (w: number, neck = 0) => { const h = w / 2, k = neck / 2; return neck ? [[9, -h], [30, -h], [30, -k], [40, -k], [40, -h], [61, -h], [61, h], [40, h], [40, k], [30, k], [30, h], [9, h]] : [[9, -h], [61, -h], [61, h], [9, h]] }
  const run = (amps: number, zone: number, neck = 0) => {
    const b = schaltung([['J1', 'Klemme', 'TB', '1:BUS 2:GND'], ['Q1', 'IRF540N', 'TO-220', '1/G:G 2/D:BUS 3/S:GND']], { BUS: amps }), n = b.nets.indexOf('BUS')
    for (const [ref, x] of [['J1', 10], ['Q1', 60]] as const) { const f = b.footprints.find(q => q.ref === ref)!, p = f.pads.find(q => q.net === n)!; move(f, x - p.at.x, 50 - p.at.y) }
    b.tracks.push({ layer: 'F.Cu', a: { x: 10, y: 50 }, b: { x: 60, y: 50 }, w: 0.5, net: n }); if (zone) b.zones.push({ net: n, layer: 'F.Cu', filled: true, polys: [box(zone, neck).map(([x, y]) => ({ x, y: 50 + y }))] } as never)
    return trackLoads(b).find(l => l.name === 'BUS')!
  }
  ok(run(20, 0).level === 'weak', '0,5 mm allein an 20 A: zu schmal'); ok(run(20, 1).level === 'weak', 'Fläche 1 mm daneben trägt selbst nur 2,4 A: zu schmal'); ok(run(20, 10, 0.6).level === 'weak', 'Fläche 10 mm mit Hals 0,6 mm: zu schmal')
  const wide = run(8, 12); ok(wide.level !== 'weak' && wide.basis!.limits!.some(t => /Flächen des Netzes/.test(t)), 'Fläche 12 mm an 8 A trägt den Strom: Bahn darin zählt nicht, die Grenze der Rechnung steht dabei')
}
console.log('Was als Last gilt')
{
  const cap: P = ['C1', '100nF 100V', C, '1:BUS 2:GND'], q: P = ['Q1', 'IRF540N', 'TO-220', '1/G:G 2/D:BUS 3/S:GND']
  /** breite Bahn zwischen den ersten beiden, 0,25 mm zum dritten Teil */
  const run = (parts: P[], amps: number, mid: [string, string], last: [string, string]) => {
    const b = schaltung([J('BUS'), ...parts, cap], { BUS: amps }), n = b.nets.indexOf('BUS'); move(b.footprints.find(f => f.ref === last[0])!, 0, 30)
    b.tracks.push({ layer: 'F.Cu', a: at(b, 'J1', '1'), b: at(b, ...mid), w: 8, net: n }, { layer: 'F.Cu', a: at(b, ...mid), b: at(b, ...last), w: 0.25, net: n }); return trackLoads(b).find(l => l.name === 'BUS')!.level
  }
  const res = (v: string, lib = 'R_TO-220') => run([q, ['R1', v, lib, '1:BUS 2:X']], 10, ['Q1', '2'], ['R1', '1']); ok(res('2R2 50W') === 'weak', 'Bremswiderstand 2,2 Ω 50 W an 10 A: 0,25 mm zu schmal'); ok(res('10k', R6) !== 'weak', '10 kΩ 0603 ist keine Last')
  const led = (v: string, lib: string, a: number) => run([['RS1', '0.1R', 'R_2512', '1:BUS 2:X'], ['LED1', v, lib, '1/A:BUS 2/K:Y']], a, ['RS1', '1'], ['LED1', '1']); ok(led('LED COB 3A', 'LED', 3) === 'weak', 'Leistungs-LED 3 A: zu schmal'); ok(led('gruen', 'LED_SMD:LED_0603_1608Metric', 3) !== 'weak', 'Anzeige-LED 0603 ist keine Last')
  const dio = (v: string, a: number) => run([q, ['D1', v, 'TO-220-2', '1/K:BUS 2/A:X']], a, ['Q1', '2'], ['D1', '1']); ok(dio('MUR1560', 12) === 'weak' && dio('S10MC', 11) === 'weak', 'MUR1560 (15 A) und S10MC (10 A) tragen den Strom: zu schmal'); ok(dio('SS14', 12) === 'weak' && dio('1N4148', 12) !== 'weak', 'SS14 führt 1 A, 0,25 mm tragen 0,88 A: zu schmal; 1N4148 (0,3 A) nicht')
  const amps = (l: string[]) => l.map(v => smallDiode({ value: v } as Footprint)).join(); ok(amps(['SS34', 'SS310', 'SS1040', 'MUR1560', 'MUR3060PT', 'MUR460', 'S10MC', 'S15KC', 'B1045', 'SK1545', 'ES1D', 'US1M', '1N4148W', 'B5819W']) === '3,3,10,15,30,4,10,15,10,15,1,1,0.35,1', `Strom aus dem Namen: ${amps(['SS34', 'MUR1560', 'S10MC'])}`)
  ok(amps(['B0520W', 'B0530WS', 'B0540WS-7-F', 'MBR0520L', 'B540C', 'B560C', 'SK54']) === '0.5,0.5,0.5,0.5,5,5,5', `führende Null: B0520W ist 0,5 A, B540C 5 A (${amps(['B0520W', 'B0530WS', 'B0540WS-7-F', 'MBR0520L', 'B540C', 'B560C', 'SK54'])})`)
  const clamp = (far: P[]) => run([q, ['D1', 'MUR1560', 'TO-220-2', '1/K:CL 2/A:BUS'], ['C5', '100uF 63V', 'CP', '1:CL 2:GND'], ...far], 10, ['Q1', '2'], ['D1', '2'])
  ok(clamp([['R5', '47Ω 35W', 'R_TO-220', '1:CL 2:+12V']]) !== 'weak', 'Klemmdiode auf einen Kondensator, den 47 Ω 35 W entladen: höchstens 0,9 A'); ok(clamp([['J5', 'Klemme', 'TB', '1:CL 2:GND']]) === 'weak', 'dieselbe Diode zu einer Klemme: Last')
  ok(run([q, ['U3', 'TPS25982', 'QFN', '1/IN:BUS 2/OUT:X 3/GATE:G3 4/GND:GND']], 10, ['Q1', '2'], ['U3', '1']) === 'weak', 'Schalter mit eingebautem Transistor führt die Last')
}
console.log('Vias in Flächen, Stromschiene')
{
  /** J1 speist oben, Q1 entnimmt unten: Fläche der Breite w auf F.Cu und B.Cu, dazwischen k Vias; bar: Stromschiene über die ganze Strecke */
  const run = (amps: number, w: number, k: number, bar = '') => {
    const b = schaltung([['J1', 'Klemme', 'TB', '1:BUS 2:GND'], ['Q1', 'IRFB4115', 'TO-220', '1/G:G 2/D:BUS 3/S:GND'], ...(bar ? [['CU1', bar, 'Schiene', '1:BUS 2:BUS'] as P] : [])], { BUS: amps }), n = b.nets.indexOf('BUS'), put = (ref: string, num: string, x: number) => { const f = b.footprints.find(q => q.ref === ref)!, p = f.pads.find(q => q.num === num)!; move(f, x - p.at.x, 50 - p.at.y); return p }
    put('J1', '1', 10); put('Q1', '2', 60); for (const [ref, num, l] of [['J1', '1', 'F.Cu'], ['Q1', '2', 'B.Cu']] as const) { const p = b.footprints.find(f => f.ref === ref)!.pads.find(q => q.num === num)!; p.type = 'smd'; p.layers = [l] }
    if (bar) { const f = b.footprints.find(q => q.ref === 'CU1')!; f.pads.forEach((p, i) => { p.type = 'thru'; p.layers = ['F.Cu', 'B.Cu']; p.at = { x: i ? 58 : 12, y: 50 } }) }
    const box = (x0: number, x1: number) => [[x0, 50 - w / 2], [x1, 50 - w / 2], [x1, 50 + w / 2], [x0, 50 + w / 2]].map(([x, y]) => ({ x, y })); b.zones.push({ net: n, layer: 'F.Cu', filled: true, polys: [box(5, 40)] }, { net: n, layer: 'B.Cu', filled: true, polys: [box(30, 65)] } as never)
    for (let i = 0; i < k; i++) b.vias.push({ at: { x: 35, y: 50 + (i - (k - 1) / 2) * 3 }, d: 0.6, drill: 0.3, layers: ['F.Cu', 'B.Cu'], net: n } as never); return trackLoads(b).find(l => l.name === 'BUS')!
  }
  ok(run(12, 24, 6).weakVias.length === 0, '6 Vias zwischen zwei großen Flächen an 12 A: je 2 bis 3 A, die Flächen kühlen sie'); ok(run(40, 24, 2).weakVias.length === 2, '2 Vias an 40 A: zu schwach, auch in Flächen'); ok(run(12, 1, 1).weakVias.length === 1, 'Via in 1 mm breitem Kupfer an 12 A: keine Fläche, zu schwach')
  ok(run(40, 24, 2, 'Stromschiene Cu 12 × 3 × 60 mm').weakVias.length === 0, 'Stromschiene führt den Strom an den Vias vorbei'); ok(run(40, 24, 2, 'Brücke').weakVias.length === 2, 'Ein Teil ohne diese Angabe zählt nicht als Schiene')
  const pair = (net2: string) => { const b = schaltung([['J1', 'Klemme', 'TB', '1:SW 2:GND'], ['Q1', 'IRFB4115', 'TO-220', '1/G:G 2/D:SW 3/S:GND'], ['D1', 'FSV20150V', 'TO-277', '1/A:SW 3/K:CL'], ['D2', 'FSV20150V', 'TO-277', net2], ['C1', '220uF 63V', 'CP', '1:CL 2:GND'], ['R1', '47Ω 2W', 'R_2512', '1:CL 2:GND']], { SW: 40 }); return farAmps(b, b.footprints.find(f => f.ref === 'D1')!, b.nets.indexOf('SW')) }
  ok(pair('1/A:SW2 3/K:CL') < 1, 'Klemmdioden zweier Wicklungen auf denselben Kondensator nehmen einander keinen Strom ab'); ok(pair('1/A:CL 3/K:OUT') > 100, 'Diode, die vom Kondensator wegführt: Der Strom kann fließen')
}
console.log('Dünne Bahn ohne breites Kupfer')
{
  const run = (w: number, len: number, a: number) => {
    const b = schaltung([['R1', '0.1R', R6, '1:X 2:N'], ['Q1', 'AO3400A', SOT, '1/G:G 2/S:GND 3/D:N']], { N: a }), n = b.nets.indexOf('N'), p = at(b, 'R1', '2'), f = b.footprints.find(q => q.ref === 'Q1')!, d = at(b, 'Q1', '3'); move(f, p.x + len - d.x, p.y - d.y)
    b.tracks.push({ layer: 'F.Cu', a: p, b: at(b, 'Q1', '3'), w, net: n }); return { level: trackLoads(b)[0].level, drc: thinTracks(b, () => ipc2221Width(a, 0.035, 10, true)) }
  }
  const hot = run(0.3, 4, 3); ok(hot.level === 'weak' && hot.drc[0] && !hot.drc[0].short, `0,3 × 4 mm zwischen zwei Pads an 3 A: Fehler, ${hot.drc[0]?.heat?.dT.toFixed(0)} K`); ok(run(0.25, 3, 1).drc[0]?.short, 'knapp darunter (12 K in Luft gerechnet): Warnung'); ok(!run(0.3, 4, 0.9).drc.length, '0,3 mm an 0,9 A: still')
}
console.log('Innenlage ohne Angabe der Kupferdicke')
{
  // Zwei breite Bahnen auf In1.Cu, dazwischen eine Engstelle 0,4 × 3 mm an 3 A
  const run = (cu: Record<string, number>) => {
    const b = schaltung([['J1', 'Klemme', 'TB', '1:BUS 2:GND'], ['Q1', 'IRFB4115', 'TO-220', '1/G:G 2/D:BUS 3/S:GND']], { BUS: 3 }), n = b.nets.indexOf('BUS'), t = (x: number, x2: number, w: number) => b.tracks.push({ layer: 'In1.Cu', a: { x, y: 50 }, b: { x: x2, y: 50 }, w, net: n })
    for (const [r, k, x] of [['J1', '1', 10], ['Q1', '2', 60]] as const) { const f = b.footprints.find(q => q.ref === r)!, p = f.pads.find(q => q.num === k)!; move(f, x - p.at.x, 50 - p.at.y); p.type = 'thru'; p.layers = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']; p.drill = { d: 1 } as never }
    b.copperLayers = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']; b.copperThickness = cu; t(10, 34, 12); t(34, 37, 0.4); t(37, 60, 12); return thinTracks(b, () => 1.3, undefined, true)[0]?.heat?.dT ?? NaN
  }
  const none = run({ 'F.Cu': 0.035, 'B.Cu': 0.035 }), half = run({ 'F.Cu': 0.035, 'In1.Cu': 0.0175, 'In2.Cu': 0.0175, 'B.Cu': 0.035 }), full = run({ 'F.Cu': 0.035, 'In1.Cu': 0.035, 'In2.Cu': 0.035, 'B.Cu': 0.035 })
  ok(Math.abs(none - half) < 1e-6 && half > 3.5 * full, `gerechnet wird mit 17,5 µm wie überall sonst (${none.toFixed(1)} K, mit 17,5 µm ${half.toFixed(1)} K, mit 35 µm ${full.toFixed(1)} K)`)
  const bare = schaltung([['J1', 'K', 'TB', '1:A 2:GND']]); bare.copperLayers = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']; bare.copperThickness = {}; ok(stageNeed(bare, 'In1.Cu', 5) > 1.9 * stageNeed(bare, 'F.Cu', 5), 'auch die Breite der Leistungsfläche innen')
}
console.log('Stück am Rand einer breiten Bahn')
{
  /** breiter Stamm 1,3 mm ab x 30, am Anfang senkrecht 0,4 mm hinauf (gerade bis zum Rand des Stamms) und weiter zu einem Pad; mid: der Abzweig sitzt mitten auf dem Stamm */
  const run = (up: number, mid = false, out = 0.5) => {
    const b = schaltung([['J1', 'Klemme', 'TB', '1:SW 2:GND'], ['Q1', 'IRFB4115', 'TO-220', '1/G:G 2/D:SW 3/S:GND']], { SW: 3 }), n = b.nets.indexOf('SW'), x0 = mid ? 36 : 30, put = (ref: string, num: string, x: number, y: number) => { const f = b.footprints.find(q => q.ref === ref)!, p = f.pads.find(q => q.num === num)!; move(f, x - p.at.x, y - p.at.y); p.type = 'smd'; p.layers = ['F.Cu']; p.size = { x: 0.6, y: 0.4 } }
    put('J1', '1', 45, 50); put('Q1', '2', x0 - out, 50 - up); const t = (ax: number, ay: number, bx: number, by: number, w: number) => b.tracks.push({ layer: 'F.Cu', a: { x: ax, y: ay }, b: { x: bx, y: by }, w, net: n })
    t(30, 50, 45, 50, 1.3); t(x0, 50 - up, x0, 50, 0.4); t(x0 - out, 50 - up, x0, 50 - up, 0.4); return thinTracks(b, k => k === n ? 1.3 : 0, undefined, true)
  }
  const edge = run(0.651, false, 2.5); ok(edge.length > 0 && edge.every(x => x.short && !x.heat?.alone), `am Anfang des Stamms bleibt das Stück verbunden: ${edge.map(x => x.heat?.dT.toFixed(1) + ' K').join(', ')}`)
  const a = run(4, true).map(x => x.heat!.dT), z = run(4).map(x => x.heat!.dT); ok(Math.max(...a) < Math.max(...z) && Math.max(...a) > 10, `mitten im Stamm zählt erst ab dessen Rand (${Math.max(...a).toFixed(0)} statt ${Math.max(...z).toFixed(0)} K), 4 mm bleiben zu lang`)
}
console.log('Kurzes Stück mit gerechnetem Strom')
{
  /** J1 links, Q1 rechts, beide in Flächen auf F.Cu mit 1 mm Spalt, darüber ein Steg der Breite w; bridge: dazu eine durchgehende Fläche auf B.Cu, k Vias je Seite */
  const run = (amps: number, w: number, bridge: boolean, k = 6) => {
    const b = schaltung([['J1', 'Klemme', 'TB', '1:BUS 2:GND'], ['Q1', 'IRFB4115', 'TO-220', '1/G:G 2/D:BUS 3/S:GND']], { BUS: amps }), n = b.nets.indexOf('BUS')
    for (const [ref, num, x] of [['J1', '1', 10], ['Q1', '2', 60]] as const) { const f = b.footprints.find(q => q.ref === ref)!, p = f.pads.find(q => q.num === num)!; move(f, x - p.at.x, 50 - p.at.y); p.type = 'smd'; p.layers = ['F.Cu'] }
    const box = (x0: number, x1: number) => [[x0, 35], [x1, 35], [x1, 65], [x0, 65]].map(([x, y]) => ({ x, y })), z = (layer: string, x0: number, x1: number) => b.zones.push({ net: n, layer, filled: true, polys: [box(x0, x1)] } as never)
    z('F.Cu', 5, 34.5); z('F.Cu', 35.5, 65); if (bridge) { z('B.Cu', 5, 65); for (const x of [25, 45]) for (let i = 0; i < k; i++) b.vias.push({ at: { x, y: 38 + i * 24 / (k - 1) }, d: 0.8, drill: 0.4, layers: ['F.Cu', 'B.Cu'], net: n } as never) }
    b.tracks.push({ layer: 'F.Cu', a: { x: 34, y: 50 }, b: { x: 36, y: 50 }, w, net: n }); return { b, l: trackLoads(b).find(l => l.name === 'BUS')!, t: thinTracks(b, () => ipc2221Width(amps, 0.035, 10, true))[0] }
  }
  const alone = run(20, 0.4, false); ok(alone.l.level === 'weak' && !alone.t.short && !alone.t.share, `Steg 0,4 mm als einziger Weg an 20 A: Fehler mit dem ganzen Strom, ${alone.t.heat?.dT.toFixed(0)} K`)
  const by = run(20, 0.4, true); ok(!by.t || !!by.t.share && by.t.share.amps < 10 && by.t.short, `derselbe Steg neben einer Fläche auf der Rückseite: ${by.t ? by.t.share?.amps.toFixed(1) + ' A, ' + by.t.heat?.dT.toFixed(1) + ' K' : 'still'}`)
  const much = run(50, 0.4, true, 3); ok(!!much.t?.share && !much.t.short && much.t.share.need < much.t.limit && runDrc(much.b, { ...rulesOf(much.b), netCurrent: { BUS: 50 } }).violations.every(v => v.kind !== 'width' || !/verlangt/.test(v.text)), `bei 50 A und nur 3 Vias je Seite bleibt er ein Fehler: ${much.t?.share?.amps.toFixed(1)} A, ${much.t?.heat?.dT.toFixed(0)} K`)
}
console.log('Bahn im eigenen Pad')
{
  const run = (len: number) => { const b = schaltung([['J1', 'Klemme', 'TB', '1:BUS 2:GND'], ['Q1', 'IRFB4115', 'TO-220', '1/G:G 2/D:BUS 3/S:GND']], { BUS: 20 }), n = b.nets.indexOf('BUS'), p = b.footprints.find(f => f.ref === 'Q1')!.pads.find(q => q.num === '2')!; p.size = { x: 10, y: 8 }; p.shape = 'rect'; p.type = 'smd'; p.layers = ['F.Cu']; b.tracks.push({ layer: 'F.Cu', a: at(b, 'J1', '1'), b: { ...p.at }, w: 20, net: n }, { layer: 'F.Cu', a: { ...p.at }, b: { x: p.at.x, y: p.at.y + len }, w: 0.6, net: n }); return trackLoads(b).find(l => l.name === 'BUS')!.weak.length + thinTracks(b, () => 15).length }
  ok(inOwnPad(padBoard(3), padBoard(3).tracks[0]) && !inOwnPad(padBoard(5), padBoard(5).tracks[0]), 'ganz im Pad oder 1 mm darüber hinaus wird unterschieden'); ok(run(3) === 0, 'dünne Bahn ganz im Pad: kein Engpass')
}
console.log('Referenz als Regler oder als Überwachung')
{
  const fly = (out: P[]) => schaltung([J('+12V'), ['R1', '38.3k', R6, '1:+12V 2:REF'], ['R2', '10k', R6, '1:REF 2:GND'], ['U1', 'TL431', SOT, '1/REF:REF 2/K:KA 3/A:GND'], ['C1', '470uF 16V', 'Capacitor_SMD:CP_Elec_10x10', '1:+12V 2:GND'], ['U2', 'PC817', 'DIP-4', '1/A:LEDA 2/K:KA 3/E:PGND 4/C:FBP'], ['R3', '1k', R6, '1:+12V 2:LEDA'], ...out])
  is(fly([]), 'trip-level', undefined, 'über Optokoppler zurück'); is(fly([['U3', 'UC3843', 'SOIC-8', '1/COMP:FBP 2/FB:PGND 5/GND:PGND 7/VCC:+15P']]), 'trip-level', undefined, 'Optokoppler an COMP eines Reglers'); is(fly([['U3', 'STM32G030K6T6', 'LQFP-32', '4/VDD:+3V3 5/VSS:PGND 7/PA0:FBP']]), 'trip-level', 'warn', 'Optokoppler meldet an einen Controller: Überwachung')
  // PNP mit dem Emitter an der gemessenen Schiene sperrt den Schalter dahinter, er speist die Schiene nicht
  const ovp = (typ: string) => schaltung([J('EIN'), ['Q1', typ, SOT, '1/B:BAS 2/E:EIN 3/C:SPERR'], ['R1', '10k', R6, '1:EIN 2:BAS'], ['R2', '4.7k', R6, '1:BAS 2:KAT'], ['U1', 'TL431', SOT, '1/REF:REF 2/K:KAT 3/A:GND'], ['R3', '12k', R6, '1:EIN 2:REF'], ['R4', '1k', R6, '1:REF 2:GND'], ['C1', '10uF 28V', C, '1:EIN 2:GND']])
  is(ovp('MMBT3906'), 'trip-level', 'warn', 'PNP am Eingang: Überwachung, kein Regler'); is(ovp('XY-UNBEKANNT'), 'trip-level', 'warn', 'Transistor unbekannter Bauart gilt nicht als Regler')
  const pass = (e: string, c: string) => schaltung([J('+12V'), ['Q1', 'BD139', 'TO-126', `1/E:${e} 2/C:${c} 3/B:KB`], ['R3', '1k', R6, '1:+12V 2:KB'], ['U1', 'TL431', SOT, '1/REF:REF 2/K:KB 3/A:GND'], ['R1', '10k', R6, '1:+5V 2:REF'], ['R2', '10k', R6, '1:REF 2:GND'], ['C1', '100uF 10V', 'Capacitor_SMD:CP_Elec_6.3x7.7', '1:+5V 2:GND']])
  is(pass('+5V', '+12V'), 'trip-level', undefined, 'mit Längstransistor: ein Regler'); is(pass('AUS', '+5V'), 'trip-level', 'warn', 'Transistor hinter der gemessenen Schiene: Überwachung an der Betriebsspannung')
  // P-Kanal als Schalter, gemessen wird dahinter: Liegt die Schwelle über dem Eingang, kann er sie nicht einregeln. Dann ist es eine Abschaltung
  const off = (top: string, set = 24, drive: P[] = [['Q2', 'MMBT3906', SOT, '1/B:BAS 2/E:EIN 3/C:SPERR'], ['R1', '10k', R6, '1:EIN 2:BAS'], ['R2', '4.7k', R6, '1:BAS 2:KAT'], ['R5', '10k', R6, '1:SPERR 2:GND']]) => { const b = schaltung([J('EIN'), ['Q1', 'AO3401A', SOT, '1/G:SPERR 2/S:EIN 3/D:AUS'], ...drive, ['U1', 'TL431', SOT, '1/REF:REF 2/K:KAT 3/A:GND'], ['R3', top, R6, '1:AUS 2:REF'], ['R4', '1k', R6, '1:REF 2:GND'], ['C1', '10uF 28V', C, '1:AUS 2:GND']]); return set ? setNetVoltageTool(b, { net: 'EIN', volts: set }).board : b }
  is(off('12k'), 'trip-level', 'warn', 'Schwelle 32 V hinter dem P-Kanal an 24 V: Überwachung, der Kondensator hält 28 V'); is(off('3.8k'), 'trip-level', undefined, 'Sollwert 12 V hinter dem P-Kanal an 24 V: ein Regler')
  { const o = designReview(off('12k', 0)).filter(f => f.rule === 'review-offen' && /regelt oder überwacht/.test(f.detail)); ok(o.length === 1, `Eingang ohne bekannte Spannung: offen, ob geregelt oder überwacht wird${o.length ? '' : ' – fehlt'}`) }
}
console.log('Geführte Prüfung')
{
  const mk = () => { const b = schaltung([J('+12V'), ['U1', 'TPS54202DDCR', 'SOT-23-6', '1/GND:GND 2/SW:SW 3/VIN:+12V 4/FB:FB 5/EN:+12V 6/BOOT:BST'], ['L1', '10uH', 'L', '1:SW 2:VLOG'], ['C1', '22uF 10V', C, '1:VLOG 2:GND'], ['R1', '45.3k', R6, '1:VLOG 2:FB'], ['R2', '10k', R6, '1:FB 2:GND'], ['U2', 'STM32G030K6T6', 'LQFP-32', '4/VDD:VLOG 5/VSS:GND 7/PA0:X']], { '+12V': 2 }), n = b.nets.indexOf('+12V'); b.tracks.push({ layer: 'F.Cu', a: at(b, 'J1', '1'), b: at(b, 'U1', '3'), w: 1, net: n }); return b }
  const all = (b: Board) => judge(b, guidedBlocks(b).flatMap(x => x.points).map(p => ({ id: p.id, verdict: 'in Ordnung' as const, reason: 'verglichen und passt soweit', source: 'Datenblatt' })), 'Modell'), j = all(mk())
  const ed = (m: string, f: (b: Board) => void, want: string[]) => { const x = structuredClone(j); f(x); const s = guidedState(x).stale.map(a => a.id); ok(want.length ? want.every(w => s.includes(w)) : !s.length, `${m}: ${s.join(', ') || 'nichts offen'}`) }
  ed('Strom 2 auf 20 A', x => { x.rules = { ...x.rules!, netCurrent: { '+12V': 20 } } }, ['U1.strom']); ed('Strom gelöscht', x => { x.rules = { ...x.rules!, netCurrent: {} } }, ['U1.strom']); ed('Kupfer halb so dick', x => { x.copperThickness = { ...x.copperThickness, 'F.Cu': 0.0175 } }, ['U1.strom'])
  ed('Teiler verstellt, Regler gibt mehr aus', x => { x.footprints.find(f => f.ref === 'R1')!.value = '68k' }, ['U1.beschaltung', 'U2.spannungen']); ed('Netz heißt jetzt +48V', x => { x.nets[x.nets.indexOf('+12V')] = '+48V' }, ['U1.spannungen']); ed('Kondensator nur noch 4 V', x => { x.footprints.find(f => f.ref === 'C1')!.value = '22uF 4V' }, ['Schienen.schienen'])
  ed('Netzname ohne Spannung neu', x => { x.nets[x.nets.indexOf('SW')] = '$1N77' }, [])
  const id = 'U1.typ', bad = judge(mk(), [{ id, verdict: 'Fehler', reason: 'falsche Variante bestellt', source: 'Datenblatt' }], 'Modell A'), good = judge(bad, [{ id, verdict: 'in Ordnung', reason: 'passt eigentlich doch gut', source: 'Fachwissen' }], 'BoardLab'), pt = boardRelease(good).points.find(p => /Widerspruch/.test(p.text))
  ok(pt && /falsche Variante/.test(pt.text) && /Modell A/.test(pt.text) && !/BoardLab\)/.test(pt.text), 'ein „in Ordnung" löscht das „Fehler" eines anderen nicht: Der Widerspruch steht im Urteil'); const x = structuredClone(bad); x.footprints.find(f => f.ref === 'U1')!.value = 'TPS54302DDCR'
  ok(!boardRelease(judge(x, [{ id, verdict: 'in Ordnung', reason: 'neuer Typ passt zum Datenblatt', source: 'Datenblatt' }])).points.some(p => /Widerspruch/.test(p.text)), 'nach der Änderung ist es kein Widerspruch mehr')
}
console.log('Abdeckung')
{
  const cap: P = ['C1', '10uF 25V X7R', 'Capacitor_SMD:C_1206_3216Metric', '1:+12V 2:GND'], b = schaltung([J('+12V'), ['U1', 'XYZ9999', 'QFN-24', '1/VM:+12V 2/GND:GND 3/OUT1:A 4/OUT2:B 5/IN:X'], ['R1', '10k', R8, '1:+12V 2:GND'], cap]), c = valueCoverage(b), r = boardRelease(b)
  ok(c.share < 1 && c.unknown.join() === 'U1' && r.notChecked.some(t => /XYZ9999/.test(t)), c.text); const only = schaltung([J('VBUS2'), ['U1', 'XYZ9999', 'QFN-24', '1/VM:VBUS2 2/GND:GND 3/OUT1:A']]), v = releaseView(boardRelease(only)) as { limits_checked: { percent: number | null } }
  ok(v.limits_checked.percent === null && /Kein Grenzwert/.test(valueCoverage(only).text), 'nichts geprüft: kein Prozentwert'); ok(valueCoverage(schaltung([J('+12V'), ['R1', '10k', R8, '1:+12V 2:GND'], cap])).unknown.length === 0, 'ohne unbekannte Bausteine fehlt der Zusatz')
}
console.log('Vorgaben am richtigen Netz')
{
  const base = schaltung([['J1', 'K', 'TB', '1:$1N5 2:GND'], ['J2', 'K', 'TB', '1:$1N6 2:GND'], ['R1', '1k', R6, '1:$1N5 2:$1N6']]), set = V(base, { $1N5: 48 }), i = JSON.parse(JSON.stringify(inputsOf({ ...set, rules: { ...set.rules!, netCurrent: { $1N5: 3 } } }, base)))
  const swap: Board = { ...base, nets: base.nets.map(n => n === '$1N5' ? '$1N6' : n === '$1N6' ? '$1N5' : n) }, w = withInputs(swap, i); ok(w.board.netVolts?.$1N6?.nom === 48 && !w.board.netVolts.$1N5 && netCurrents(w.board).get(swap.nets.indexOf('$1N6'))?.current === 3, 'EasyEDA vergibt die Namen anders: 48 V und 3 A bleiben an J1')
  const gone = withInputs({ ...base, nets: base.nets.map(n => n === '$1N5' ? 'NEU' : n), footprints: base.footprints.filter(f => f.ref === 'J2') }, i); ok(!gone.said.length && gone.lost.join().includes('$1N5 (48 V)') && !gone.board.netVolts, `Netz verschwunden: nicht angewendet, genannt (${gone.lost.join(', ')})`)
  ok(withInputs(base, i).board.netVolts?.$1N5?.nom === 48 && withInputs(V(schaltung([J('+12V')]), {}), { netVolts: { '+12V': { min: 11, nom: 12, max: 13, source: 'nutzer' } } } as never).board.netVolts?.['+12V'].nom === 12, 'unverändert oder ältere Vorgabe mit eigenem Namen: gilt weiter')
}
console.log('Einzelne Regeln')
{
  const mcu = (rail: string): P => ['U2', 'STM32F103C8T6', 'LQFP-48', Array.from({ length: 48 }, (_, i) => i === 0 ? `1/VBAT:${rail}` : i === 23 ? `24/VDD_1:${rail}` : i === 22 ? '23/VSS_1:GND' : i === 8 ? `9/VDDA:${rail}` : i === 7 ? '8/VSSA:GND' : i === 43 ? '44/BOOT0:GND' : `${i + 1}/PA${i}:P${i}`).join(' ')]
  const lm = (r2: string) => schaltung([J('+12V'), ['U1', 'LM317', 'SOT-223', '1/ADJ:ADJ 2/OUT:VLOG 3/IN:+12V'], ['R1', '240', R6, '1:VLOG 2:ADJ'], ['R2', r2, R6, '1:ADJ 2:GND'], mcu('VLOG')]); is(lm('510'), 'fb-range', 'error', 'LM317 stellt 3,93 V an einem Controller bis 3,6 V ein'); is(lm('390'), 'fb-range', undefined, '3,28 V'); ok(!openAt(lm('390'), /an ADJ gerechnet/), 'ADJ ist damit beurteilt, kein offener Punkt')
  const lg = (t: string, r = '10k', p = '+5V') => schaltung([J(p), J('+3V3', 'J2'), ['U1', t, 'SOIC-16', '3/1A:EIN 2/1Y:Y 8/GND:GND 1/VCC:+3V3'], ['R2', r, R6, `1:EIN 2:${p}`], ['J3', 'Stecker', 'PinHeader', '1:EIN 2:GND']])
  is(lg('74HC4050D'), 'logic-input', undefined, '74HC4050 ist für höhere Eingänge gebaut'); is(lg('74HC14', '220k'), 'logic-input', undefined, '220 kΩ: 5 µA über die Schutzdiode'); is(lg('74HC14'), 'logic-input', 'info', '10 kΩ: 0,1 mA'); is(lg('74HC14', '1k', '+12V'), 'logic-input', 'warn', '1 kΩ an 12 V: 8 mA')
  const esp = (c: string) => schaltung([J('+3V3'), ['U1', 'ESP32-WROOM-32E', 'ESP32-WROOM-32', '1/GND:GND 2/3V3:+3V3 3/EN:EN 25/IO0:IO0 35/TXD0:TX 34/RXD0:RX'], ['R1', '10k', R6, '1:+3V3 2:EN'], ['C1', c, C, '1:EN 2:GND'], ['Q1', 'S8050', SOT, '1/B:B1 2/E:RTS 3/C:EN']]); is(esp('1uF'), 'en-delay', undefined, '1 µF'); is(esp('4.7uF'), 'en-delay', 'info', '4,7 µF: der zweite Versuch reicht'); is(esp('47uF'), 'en-delay', 'warn', '47 µF: auch der zweite reicht nicht')
  const buck = (c: string, lib: string) => schaltung([J('+48V'), ['U1', 'TPS54360B', 'SO-8', '1/BOOT:BST 2/VIN:+48V 3/EN:+48V 4/RT:RT 5/FB:FB 6/COMP:CO 7/GND:GND 8/SW:SW'], ['L1', '10uH 5A', 'L', '1:SW 2:+5V'], ['C1', c, lib, '1:+48V 2:GND']]); is(buck('10uF 100V X7R', 'Capacitor_SMD:C_1210_3225Metric'), 'mlcc-dc-bias', 'warn', '10 µF 1210 an 48 V: 1,6 µF wirksam, verlangt sind 3 µF wirksam')
  is(schaltung([J('+48V'), ['U1', 'TPS54360B', 'SO-8', '1/BOOT:BST 2/VIN:+48V 3/EN:+48V 4/RT:RT 5/FB:FB 6/COMP:CO 7/GND:GND 8/SW:SW'], ['L1', '10uH 5A', 'L', '1:SW 2:+5V'], ...['C1', 'C2', 'C3'].map((r): P => [r, '10uF 100V X7R', 'Capacitor_SMD:C_1210_3225Metric', '1:+48V 2:GND'])]), 'mlcc-dc-bias', 'info', 'drei davon reichen')
  const g = (r: string, t: string): P => [r, t, 'SOIC-20', `1/A1:A${r} 2/1Y1:X 10/GND:GND 20/VCC:+5V 19/1OE:OE${r}`], two = (t: string) => schaltung([J('+5V'), g('U1', t), g('U2', t)]); for (const t of ['74LVC16244', 'SN74LVTH162244', '74HC173', '74HC299', '74HC670', '74LS47']) is(two(t), 'output-conflict', undefined, `${t}, abschaltbar oder offen`); is(two('74HC04'), 'output-conflict', 'error', '74HC04 treibt immer')
  const pump = (c2: string, c4 = '1uF 16V') => schaltung([J('+5V'), ['U1', 'MAX232DR', 'SOIC-16', '1/C1+:C1P 2/V+:VPL 3/C1-:C1M 4/C2+:C2P 5/C2-:C2M 6/V-:VMI 15/GND:GND 16/VCC:+5V'], ['C1', '1uF 6.3V', C, '1:C1P 2:C1M'], ['C2', c2, C, '1:C2P 2:C2M'], ['C3', '1uF 16V', C, '1:VPL 2:GND'], ['C4', c4, C, '1:GND 2:VMI']]); is(pump('1uF 6.3V'), 'pump-cap', 'warn', 'zweite Stufe sieht 10 V'); is(pump('1uF 16V', '1uF 6.3V'), 'pump-cap', 'warn', 'Speicher an −10 V'); is(pump('1uF 16V'), 'pump-cap', undefined, 'alle passend')
  const cat = (descr: string) => readCatalog({ code: 'C1', category: 'DC-DC Converters', descr }).part; ok(cat('0.8V~22V 3A 4.5V~24V Step-down type SOT-23-6')?.vinMin === 4.5 && cat('0.8V~22V 3A 4.5V~24V Step-down type')?.vinMax === 24, 'Katalogtext mit zwei Bereichen: der Eingang'); ok(!cat('3V~12V 2A 5V~24V Boost')?.vinMax && cat('5V 3A Buck 4.5V~36V')?.vinMax === 36, 'nicht zuzuordnen: nichts gelesen; ein Bereich: wie bisher')
  const H = (p: P[]) => schaltung([['J1', '230VAC', 'TB', '1:AC_L 2:AC_N'], ...p, ['PS1', 'HLK-PM01', 'PSU', '1/AC:AC_LF 2/AC:AC_N 3/-VO:GND 4/+VO:+5V']]); is(H([['RT1', 'NTC 10D-9', 'R_Disc', '1:AC_L 2:AC_LF']]), 'mains-fuse', 'warn', 'nur Heißleiter vor dem Netzteil'); is(H([['SW1', 'Schalter', 'SW', '1:AC_L 2:AC_LF']]), 'mains-fuse', 'warn', 'nur Schalter'); is(H([['F1', 'T1A 250V', 'Fuse', '1:AC_L 2:AC_LF']]), 'mains-fuse', undefined, 'mit Sicherung'); is(H([['RF1', '10R 2W Fusible', 'R_Axial', '1:AC_L 2:AC_LF']]), 'mains-fuse', undefined, 'mit Sicherungswiderstand')
  const half: P[] = [J('+48V'), ['Q1', 'IRF540N', 'TO-220', '1/G:GH 2/D:+48V 3/S:M'], ['Q2', 'IRF540N', 'TO-220', '1/G:GL 2/D:M 3/S:GND'], ['J3', 'K', 'TB', '1:+12V 2:GND'], ['R1', '2.2', R8, '1:BR 2:VB'], ['C1', '1uF 25V', C, '1:VB 2:M'], ['U1', 'IR2104', 'SOIC-8', '1/VCC:+12V 4/COM:GND 5/LO:GL 6/VS:M 7/HO:GH 8/VB:VB']]; is(schaltung([...half, ['D1', 'SS14', 'Diode_SMD:D_SMA', '1/K:BR 2/A:+12V']]), 'boot-diode', 'error', '40-V-Diode mit Widerstand dahinter an 48 V'); is(schaltung([...half, ['D1', 'ES1D', 'Diode_SMD:D_SMA', '1/K:BR 2/A:+12V']]), 'boot-diode', undefined, '200-V-Diode')
  const cmp = (hy: string, u = 'LM393') => schaltung([J('+24V'), ['J2', 'K', 'TB', '1:+5V 2:GND'], ['U1', u, 'SOIC-8', '1/OUT1:AUS 2/IN1-:REF 3/IN1+:MESS 4/GND:GND 5/IN2+:GND 6/IN2-:+5V 7/OUT2: 8/VCC:+5V'], ['R1', '150k', R6, '1:+24V 2:MESS'], ['R2', '10k', R6, '1:MESS 2:GND'], ['R3', '10k', R6, '1:+5V 2:REF'], ['R4', '10k', R6, '1:REF 2:GND'], ['C1', '470uF 35V', 'Capacitor_SMD:CP_Elec_10x10', '1:+24V 2:GND'], ...(hy ? [['R5', hy, R6, '1:MESS 2:AUS'] as P] : [])])
  is(cmp('1M'), 'trip-level', 'warn', 'Schwelle 40 V über 35 V, mit Hysterese'); is(cmp('', 'LMV393'), 'trip-level', 'warn', 'LMV393 hat dieselbe Belegung')
}
console.log('Optokoppler: Rückführung oder Meldung')
{
  const mon = (out: P[]) => schaltung([J('+12V'), ['R1', '38.3k', R6, '1:+12V 2:REF'], ['R2', '10k', R6, '1:REF 2:GND'], ['U1', 'TL431', SOT, '1/REF:REF 2/K:KA 3/A:GND'], ['C1', '470uF 16V', 'Capacitor_SMD:CP_Elec_10x10', '1:+12V 2:GND'], ['U2', 'PC817', 'DIP-4', '1/A:LEDA 2/K:KA 3/E:EX 4/C:CX'], ['R3', '1k', R6, '1:+12V 2:LEDA'], ...out])
  const said = (p: P[]) => designReview(mon(p)).some(f => /trip-level/.test(f.rule) && f.severity === 'warn')
  ok(said([['Q1', 'AO3401', SOT, '1/G:CX 2/S:+12V 3/D:OUT'], ['R4', '10k', R6, '1:CX 2:+12V']]), 'Schwelle 12,1 V an 12 V sperrt über den Optokoppler einen MOSFET: gemeldet'); ok(said([['J9', 'Alarm', 'TB', '1:CX 2:EX']]), 'an eine Alarmklemme: gemeldet'); ok(!said([['R5', '1k', R6, '1:CX 2:EX']]), 'nur ein Widerstand dahinter: gilt als Rückführung, still')
}
console.log('Geführte Prüfung: was die Frage zeigt, trägt das Urteil')
{
  const b0 = V(schaltung([J('VIN'), ['D1', 'SMAJ30A', 'Diode_SMD:D_SMA', '1/K:VIN 2/A:GND'], ['F1', '2A', 'Fuse', '1:VIN 2:VB'], ['U1', 'XY9000', 'SOIC-8', '1/VIN:VB 2/EN:EN 3/GND:GND 4/OUT:O'], ['RT1', 'NTC 10k', R6, '1:TEMP 2:GND'], ['Q5', 'IRF540N', 'TO-220', '1/G:GQ 2/D:VIN 3/S:O']], { VIN: 1.5 }), { VIN: 24 }), pts = guidedBlocks(b0).flatMap(x => x.points)
  const j = judge(b0, pts.map(p => ({ id: p.id, verdict: 'in Ordnung' as const, reason: 'geprüft und passt soweit', source: 'Datenblatt' })), 'M'), opens = (b: Board, id: string) => guidedState(b).stale.some(a => a.id === id), copy = () => structuredClone(j)
  ok(opens(V(copy(), { VIN: 48 }), 'Schutz.schutz'), 'VIN 24 → 48 V: Schutzdiode mit 30 V neu zu beurteilen'); const a = copy(); a.rules = { ...a.rules!, netCurrent: { VIN: 20 } }; ok(opens(a, 'Schutz.schutz'), 'Strom 1,5 → 20 A: Sicherung 2 A neu zu beurteilen')
  const far = copy(); move(far.footprints.find(f => f.ref === 'Q5')!, 40, 0); ok(opens(far, 'Temperatur.fuehler'), 'Wärmequelle 40 mm vom Fühler weg: neu zu beurteilen'); const near = copy(); move(near.footprints.find(f => f.ref === 'J1')!, 5, 0); ok(!opens(near, 'Temperatur.fuehler') && !opens(copy(), 'Schutz.schutz'), 'eine Klemme verschoben: Urteil über den Fühler gilt weiter')
}
console.log('Vorgaben auf einem neuen Stand aus EasyEDA')
{
  const L = (a: string, b: string): Board => { const x = schaltung([['J1', 'USB', 'USB_C', `1/D+:${a} 2/D-:${b}`], ['U1', 'STM32F103', 'LQFP-48', `33/PA12:${a} 32/PA11:${b}`]]); x.rules = { ...rulesOf(x), diffPairs: [{ name: 'Paar', p: a, n: b, gap: 0.2 }] }; return x }, base = L('$1N5', '$1N6'), i = inputsOf({ ...base, pairTargets: { Paar: { ohm: 90 } } }, { ...base, rules: undefined })
  const w = withInputs({ ...L('$1N8', '$1N9'), rules: undefined }, JSON.parse(JSON.stringify(i))); ok(w.board.rules?.diffPairs?.[0].p === '$1N8' && w.board.pairTargets?.Paar?.ohm === 90 && w.said.includes('Leitungspaare'), 'Leitungspaar wandert mit seinen Netzen')
  const none = withInputs({ ...schaltung([['J7', 'K', 'TB', '1:+12V 2:GND']]), rules: undefined }, JSON.parse(JSON.stringify(i))); ok(!none.board.pairTargets && !none.said.includes('Leitungspaare') && /Paar/.test(none.lost.join()), `Paar gibt es nicht mehr: genannt statt übernommen (${none.lost.join(', ')})`)
  const two = schaltung([['J1', 'K', 'TB', '1:VA 2:GND'], ['J2', 'K', 'TB', '1:VB 2:GND'], ['R1', '1k', R6, '1:VA 2:VB']]), k = inputsOf(V(two, { VA: 5, VB: 12 }), two), one = structuredClone(two); for (const f of one.footprints) for (const p of f.pads) if (p.net === one.nets.indexOf('VB')) p.net = one.nets.indexOf('VA')
  const m = withInputs(one, k); ok(m.board.netVolts?.VA.nom === 12 && m.merged.length === 1 && /5 V.*12 V/.test(m.merged[0]), `zwei Netze zusammengelegt: der Widerspruch wird genannt (${m.merged[0]})`); ok(!withInputs(two, k).merged.length, 'getrennte Netze: kein Hinweis')
}
console.log('Netzklassen, Paare und Längengruppen auf einem neuen Stand aus EasyEDA')
{
  const mk = (): Board => { const x = schaltung([['J1', 'K', 'TB', '1:$1N5 2:GND'], ['J2', 'K', 'TB', '1:$1N6 2:VBUS1']]); x.rules = { ...rulesOf(x), classes: [{ name: 'Leistung', nets: ['$1N5', '$1N6', 'VBUS*'], current: 10 } as never], diffPairs: [{ name: 'Paar', p: '$1N5', n: '$1N6', gap: 0.2 }], lengthGroups: [{ name: 'Bus', nets: ['$1N5', '$1N6'], tol: 1 }, { name: 'Rest', nets: ['$1N5'], tol: 1 }] }; return x }
  const old = mk(), i = JSON.parse(JSON.stringify(inputsOf(old, { ...old, rules: undefined }))), now = { ...mk(), rules: undefined }, keep = withInputs(now, i); ok(!keep.lost.length && keep.board.rules?.classes[0].nets.length === 3, 'unverändert: nichts geht verloren')
  const moved = withInputs({ ...now, nets: now.nets.map(n => n === '$1N5' ? '$1N9' : n) }, i); ok(!moved.lost.length && moved.board.rules?.classes[0].nets.join() === '$1N9,$1N6,VBUS*' && moved.board.rules.lengthGroups?.[1].nets[0] === '$1N9', 'neuer Name, gleiche Anschlüsse: wandert mit')
  const w = withInputs({ ...now, nets: now.nets.map(n => n === '$1N5' ? 'NEU' : n), footprints: now.footprints.filter(f => f.ref === 'J2') }, i), r = w.board.rules!, all = JSON.stringify([r.classes, r.diffPairs, r.lengthGroups])
  ok(!all.includes('$1N5') && r.classes[0].nets.join() === '$1N6,VBUS*' && !r.diffPairs?.length && r.lengthGroups?.length === 1, 'Netz verschwunden: in keiner Klasse, keinem Paar und keiner Gruppe mehr')
  ok(['Netzklasse Leistung', 'Leitungspaar Paar', 'Längengruppe Bus', 'Längengruppe Rest'].every(t => w.lost.includes(`$1N5 (${t})`)), `und jedes Mal genannt (${w.lost.join(', ')})`)
  const nameless = withInputs(now, { layers: 2, rules: { ...rulesOf(old), diffPairs: undefined, lengthGroups: undefined, classes: [{ name: 'Leistung', nets: ['$1N7', 'GND'], current: 10 } as never] } } as never); ok(nameless.board.rules?.classes[0].nets.join() === 'GND' && nameless.lost.join() === '$1N7 (Netzklasse Leistung)', 'Vorgabe ohne gemerkte Anschlüsse: toter Name fällt weg und wird genannt')
}
console.log('Vorgaben überstehen neue Nummern und neue Namen')
{
  const NAMES = ['VBUS', 'USB_P', 'USB_N', '$1N5', 'CLK', 'PWR', '$1N8'], pins = (l: string[]) => l.map((n, k) => `${k + 1}:${n}`).join(' ')
  // je Netz drei bis vier Anschlüsse; alle Teile an eigenem Platz
  const mk = (): Board => { const b = schaltung([['U1', 'MCU', 'QFN-8', pins([...NAMES, 'GND'])], ...NAMES.flatMap((n, k): P[] => [[`R${k + 1}`, '1k', R6, `1:${n} 2:${NAMES[(k + 1) % NAMES.length]}`]]), ['J1', 'K', 'TB', pins(['VBUS', 'GND'])]]); b.footprints.forEach((f, k) => move(f, 7 * k, 3 * (k % 5))); return b }
  const set = (b: Board): Board => ({ ...b, netVolts: { VBUS: { min: 5, nom: 5, max: 5, source: 'nutzer' }, PWR: { min: 48, nom: 48, max: 48, source: 'nutzer' }, $1N5: { min: 12, nom: 12, max: 12, source: 'nutzer' } }, rules: { ...rulesOf(b), netCurrent: { VBUS: 2, $1N8: 3 }, classes: [{ name: 'Leistung', nets: ['VBUS', 'PWR', '$1N5', 'V*'] } as never, { name: 'HF', nets: ['USB_P', 'USB_N'] } as never], diffPairs: [{ name: 'USB', p: 'USB_P', n: 'USB_N', gap: 0.2 }], lengthGroups: [{ name: 'Bus', nets: ['CLK', 'USB_P'], tol: 1 }] } })
  const rename = (b: Board, m: Record<string, string>): Board => ({ ...b, nets: b.nets.map(n => m[n] ?? n) }), refs = (b: Board, m: Record<string, string>): Board => ({ ...b, footprints: b.footprints.map(f => ({ ...f, ref: m[f.ref] ?? f.ref })) }), J = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T
  /** jede Vorgabe als „Art Wert → Netz"; Namen durch m übersetzt */
  const facts = (b: Pick<Board, 'netVolts' | 'rules'>, m: (n: string) => string = n => n): string[] => { const r = b.rules; return [...Object.entries(b.netVolts ?? {}).map(([n, v]) => `V ${v.nom} ${m(n)}`), ...Object.entries(r?.netCurrent ?? {}).map(([n, v]) => `A ${v} ${m(n)}`), ...(r?.classes ?? []).flatMap(c => c.nets.map(n => `K ${c.name} ${m(n)}`)), ...(r?.diffPairs ?? []).map(p => `P ${m(p.p)} ${m(p.n)}`), ...(r?.lengthGroups ?? []).flatMap(g => g.nets.map(n => `G ${g.name} ${m(n)}`))].sort() }
  const b0 = mk(), set0 = set(b0), i0 = J(inputsOf(set0, b0)!), all = facts(set0), eq = (a: string[], b: string[]) => a.join() === b.join(), RN = Object.fromEntries(b0.footprints.map(f => [f.ref, f.ref.replace(/(\d)$/, '1$1')]))
  const w1 = withInputs(refs(mk(), RN), i0); ok(eq(facts(w1.board), all) && !w1.lost.length && !w1.waiting, `alle Teile neu nummeriert, Namen gleich: alles gilt weiter ${w1.lost.join()}`)
  const away = refs(mk(), RN); away.footprints.forEach((f, k) => move(f, 60 - 5 * k, 40)); const w2 = withInputs(away, i0); ok(['VBUS', 'PWR'].every(n => w2.board.netVolts?.[n]) && w2.board.rules!.diffPairs!.length === 1 && w2.lost.every(t => t.startsWith('$')) && w2.waiting?.netVolts?.$1N5, 'neu nummeriert und umgestellt: selbst vergebene Namen gelten, $1N5 wird genannt und zurückgelegt')
  const N2: Record<string, string> = { VBUS: 'VIN', USB_P: 'D+', USB_N: 'D-', $1N5: '$1N9', PWR: 'HV' }, w3 = withInputs(refs(rename(mk(), N2), RN), i0); ok(eq(facts(w3.board), facts(set0, n => N2[n] ?? n)) && w3.renamed.includes('VBUS → VIN') && !w3.lost.length, 'umbenannt und neu nummeriert zugleich: am Platz erkannt, die Wanderung steht da')
  const lose = rename(mk(), { PWR: 'X1', USB_N: 'X2' }); lose.footprints = lose.footprints.map((f, k) => ({ ...f, ref: `T${k}`, at: { x: 100 + k, y: 9 } })); const w4 = withInputs(lose, i0), again = withInputs(mk(), J({ ...inputsOf(w4.board, lose, i0)!, waiting: w4.waiting }))
  ok(w4.lost.includes('PWR (48 V)') && w4.waiting?.netVolts?.PWR?.nom === 48 && !w4.board.netVolts?.PWR, `nicht mehr zu erkennen: genannt und zurückgelegt (${w4.lost.length})`); ok(eq(facts(again.board), all) && again.back.includes('PWR (48 V)') && !again.waiting, `Netz wieder da: gilt von selbst wieder (${again.back.length})`)
  const split = mk(), nn = split.nets.push('VBUS_F') - 1; split.footprints.filter(f => /U1|R1|J1/.test(f.ref)).forEach(f => f.pads.forEach(p => { if (split.nets[p.net] === 'VBUS') p.net = nn })); ok(withInputs(split, i0).board.netVolts?.VBUS?.nom === 5, 'Netz geteilt: der Name behält die Vorgabe')
  const one = mk(), pw = one.nets.indexOf('PWR'), vb = one.nets.indexOf('VBUS'); one.footprints.forEach(f => f.pads.forEach(p => { if (p.net === vb) p.net = pw })); one.nets[vb] = 'WEG'; const w5 = withInputs(one, i0), apart = withInputs(mk(), J({ ...inputsOf(w5.board, one, i0)!, waiting: w5.waiting }))
  ok(w5.board.netVolts?.PWR?.nom === 48 && w5.merged.length === 1 && w5.waiting?.netVolts?.VBUS?.nom === 5 && withInputs(one, J({ ...inputsOf(w5.board, one, i0)!, waiting: w5.waiting })).merged.length === 1, 'zusammengelegt: der höhere Wert gilt, der andere bleibt zurückgelegt und wird weiter genannt'); ok(all.every(f => facts(apart.board).includes(f)), `wieder getrennt: alle Vorgaben wieder an ihrem Netz ${all.filter(f => !facts(apart.board).includes(f)).join()}`)
  const l4 = withInputs(mk(), { copperThickness: { 'F.Cu': 0.07 }, layers: 4 }); ok(l4.lost.join() === 'Lagenaufbau für 4 Lagen' && l4.waiting?.layers === 4, 'andere Lagenzahl: Der Aufbau wird genannt und zurückgelegt')
  const here = carryOver(set0, { ...refs(rename(mk(), N2), RN), rules: undefined }, b0); ok(eq(facts(here), facts(set0, n => N2[n] ?? n)), 'in derselben Sitzung umbenannt und neu nummeriert: ebenso')

  // Zufall: mehrere Runden aus Umnummern, Umbenennen, Verschieben, Entfernen. wer[k] = heutiger Name des Netzes k
  let seed = 11; const rnd = (n: number) => { seed = seed * 48271 % 2147483647; return seed % n }, shuffle = <T,>(l: T[]) => { const o = [...l]; for (let k = o.length - 1; k > 0; k--) { const j = rnd(k + 1); [o[k], o[j]] = [o[j], o[k]] } return o }
  let wrong = 0, dropped = 0, missed = 0, runs = 0, why = ''
  for (let t = 0; t < 400; t++) {
    let i: ReturnType<typeof inputsOf> = J(i0), now = mk(), who = new Map(NAMES.map(n => [n, n]))
    for (let round = 0; round < 4; round++) {
      const kind = rnd(6), moveAll = kind === 5; let must = true
      if (kind !== 0) { const l = now.footprints.map(f => f.ref), r = rnd(2) ? shuffle(l) : l.map((x, k) => `${x[0]}${100 * (round + 1) + k}`); now = refs(now, Object.fromEntries(l.map((x, k) => [x, r[k]]))) }
      if (kind !== 1 && kind !== 5) { const m: Record<string, string> = {}, d = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9]); for (const [k, n] of [...who.values()].entries()) if (n.startsWith('$')) m[n] = `$1N${d[k]}`; else if (kind > 1 && !rnd(3)) m[n] = `NEU_${t}_${round}_${k}`; now = rename(now, m); who = new Map([...who].map(([k, n]) => [k, m[n] ?? n])) }
      if (moveAll) { now = { ...now, footprints: now.footprints.map(f => ({ ...f, at: { x: f.at.x + 31, y: f.at.y + round + 1 } })) }; must = false }
      const base = { ...now, rules: undefined }, w = withInputs(base, i), got = facts(w.board), want = facts(set0, n => who.get(n) ?? n), held = facts({ netVolts: w.waiting?.netVolts, rules: w.waiting?.rules } as never)
      runs++; const bad = got.filter(f => !want.includes(f)), gone = want.length - got.length - held.length
      // $-Namen sind nach Umnummern und Verschieben zugleich nicht zu erkennen; nur dann darf eine Vorgabe falsch liegen, und nur an einem $-Netz
      if (bad.some(f => must || !/\$/.test(f))) { wrong++; why ||= `${t}/${round}/${kind}: ${bad.join()}` } if (gone > 0) { dropped++; why ||= `${t}/${round}/${kind}: ${gone} fehlen` } if (must && !i?.waiting && w.waiting) { missed++; why ||= `${t}/${round}/${kind}: ${w.lost.join()}` }
      if (bad.length || w.waiting) break
      i = J({ ...inputsOf(w.board, base, i)!, ...(w.waiting ? { waiting: w.waiting } : {}) })
    }
  }
  ok(!wrong && !dropped && !missed, `${runs} zufällige Umnummerierungen und Umbenennungen: keine Vorgabe am falschen Netz (${wrong}), keine verschwunden (${dropped}), keine unnötig zurückgelegt (${missed}) ${why}`)
}
console.log('Kleiner Verbraucher an einem großen Netz')
{
  const run = (p: P[], ref: string) => { const b = schaltung([J('BUS'), ['Q1', 'IRFB4115', 'TO-220', '1/G:G 2/D:BUS 3/S:GND'], ...p], { BUS: 20 }), n = b.nets.indexOf('BUS'), r = rulesOf(b); move(b.footprints.find(f => f.ref === 'Q1')!, 60, 0); move(b.footprints.find(f => f.ref === ref)!, 60, 60)
    b.tracks.push({ layer: 'F.Cu', a: at(b, 'J1', '1'), b: at(b, 'Q1', '2'), w: 30, net: n }, { layer: 'F.Cu', a: at(b, 'Q1', '2'), b: at(b, ref, '1'), w: 0.5, net: n }); b.rules = { ...r, classes: [{ name: 'Leistung', nets: ['BUS'], trackWidth: ipc2221Width(20, 0.035, 10, true), clearance: 0.2 } as never] }
    return { d: runDrc(b, b.rules).violations.filter(v => v.kind === 'width').map(v => v.severity).join(), l: trackLoads(b).find(x => x.name === 'BUS')!.level } }
  const r = run([['R1', '4R7 25W', 'R_TO-220', '1:BUS 2:X'], ['J2', 'K', 'TB', '1:X 2:GND']], 'R1'), m = run([['MOD1', 'Endstufe', 'Modul', '1:BUS 2:X 3:GND'], ['J2', 'K', 'TB', '1:X 2:GND']], 'MOD1'), s = run([['R1', '10k', R6, '1:BUS 2:X'], ['J2', 'K', 'TB', '1:X 2:GND']], 'R1')
  ok(r.d === 'warn' && r.l === 'weak', `4,7 Ω 25 W an 20 A über 0,5 mm: bis 2,3 A möglich, Warnung (${r.d})`); ok(m.d === 'error', `unbekanntes Modul an derselben Stelle: Fehler (${m.d})`); ok(!s.d && s.l === 'ok', `10 kΩ: still (${s.d || s.l})`)
}
console.log('Viele kleine Teile hinter einer Bahn')
{
  // Der Abzweig beginnt am Pad des großen Verbrauchers: Sein erstes Stück liegt mit Pad und Stamm auf einem Kreis
  const same: [boolean, string][] = [], run = (count: number, part: (i: number) => P) => {
    const b = schaltung([J('+5V'), ['Q1', 'IRFB4115', 'TO-220', '1/G:G 2/D:+5V 3/S:GND'], ...Array.from({ length: count }, (_, i) => part(i + 1))], { '+5V': 5 }), n = b.nets.indexOf('+5V'), t = (x: number, y: number, x2: number, y2: number, w: number) => b.tracks.push({ layer: 'F.Cu', a: { x, y }, b: { x: x2, y: y2 }, w, net: n })
    const put = (f: Board['footprints'][number], x: number, y: number) => { const p = f.pads.find(q => q.net === n)!; move(f, x - p.at.x, y - p.at.y) }
    put(b.footprints[0], 0, 0); put(b.footprints[1], 40, 0); b.footprints.slice(2).forEach((f, i) => put(f, 40 + i * 15, 80))
    t(0, 0, 40, 0, 8); t(40, 0, 40, 60, 0.3); t(40, 60, 41 + (count - 1) * 15, 60, 8); for (let i = 0; i < count; i++) t(40 + i * 15, 60, 40 + i * 15, 80, 3)
    const r = rulesOf(b); b.rules = { ...r, classes: [{ name: 'Leistung', nets: ['+5V'], trackWidth: ipc2221Width(5, 0.035, 10, true), clearance: 0.2 } as never] }
    const weak = trackLoads(b).find(x => x.name === '+5V')!.weak.includes(1), drc = thinTracks(b, () => ipc2221Width(5, 0.035, 10, true)).find(x => x.t === b.tracks[1]); same.push([weak, drc ? drc.soft ? 'warn' : 'error' : 'still'])
    return weak
  }
  const reg = (i: number): P => [`U${i}`, '74HC595', 'SOIC-16', `16/VCC:+5V 8/GND:GND 15/QA:O${i}`], led = (lib: string) => (i: number): P => [`LED${i}`, 'WS2812B', lib, `1/VDD:+5V 2/DOUT:O${i} 3/VSS:GND 4/DIN:O${i - 1}`]
  ok(run(20, reg), '20 Schieberegister (zusammen 1,4 A) über 0,3 mm ab dem Pad: gemeldet'); ok(!run(6, reg), '6 davon (0,4 A): still')
  ok(run(24, led('LED_SMD:LED_WS2812B_PLCC4_5.0x5.0mm_P3.2mm')) && run(24, led('LED-SMD_4P-L5.0-W5.0-TL_WS2812B')), '24 WS2812B (zusammen 1,4 A) über 0,3 mm: gemeldet, gleich wie das Footprint heißt')
  ok(same.every(([weak, drc]) => weak === (drc !== 'still')) && same[0][1] === 'warn', `Regelprüfung und Ampel urteilen über den Seitenzweig gleich; beim Höchststrom kleiner Teile als Warnung (${same.map(([w, d]) => `${w ? 'zu schmal' : 'still'}/${d}`).join(', ')})`)
  const lamp = (value: string, lib: string, pads: string) => indicator(schaltung([['LED1', value, lib, pads]]).footprints[0]); ok(lamp('rot', 'LED_THT:LED_D5.0mm', '1/K:GND 2/A:X') && !lamp('LED RGB', 'LED_THT:LED_D5.0mm-4_RGB', '1/R:R 2/A:X 3/G:G 4/B:B') && !lamp('SK6812', 'LED_THT:LED_D5.0mm', '1/K:GND 2/A:X'), '5-mm-LED mit zwei Beinen ist eine Anzeige-LED, RGB und SK6812 nicht')
  { const l = ['LED_SMD:LED_5.0x5.0mm', 'LED_SMD:LED_3.0 x 3.0 mm', 'LED_SMD:LED_5.0mm x 5.0mm', 'LED_SMD:LED_Cree-XHP50_6.0x5mm'].filter(x => lamp('weiß', x, '1/K:GND 2/A:X')); ok(!l.length && lamp('grün', 'LED:LED-TH_BD5.0mm', '1/K:GND 2/A:X') && lamp('grün', 'LED 3 mm bedrahtet', '1/K:GND 2/A:X') && lamp('grün', 'LED_SMD:LED_0805', '1/K:GND 2/A:X'), `Maß eines SMD-Gehäuses ist kein Durchmesser${l.length ? `: ${l.join(', ')}` : ''}`) }
}
console.log('Einzelnes Via zwischen zwei Flächen')
{
  const run = (amps: number) => {
    const b = schaltung([['J1', 'Klemme', 'TB', '1:BUS 2:GND'], ['Q1', 'IRFB4115', 'TO-220', '1/G:G 2/D:BUS 3/S:GND']], { BUS: amps }), n = b.nets.indexOf('BUS'), box = (x0: number, x1: number) => [[x0, 38], [x1, 38], [x1, 62], [x0, 62]].map(([x, y]) => ({ x, y }))
    for (const [r, k, x, l] of [['J1', '1', 10, 'F.Cu'], ['Q1', '2', 60, 'B.Cu']] as const) { const p = b.footprints.find(f => f.ref === r)!.pads.find(q => q.num === k)!; p.type = 'smd'; p.layers = [l]; p.at = { x, y: 50 } }
    b.zones.push({ net: n, layer: 'F.Cu', filled: true, polys: [box(5, 40)] }, { net: n, layer: 'B.Cu', filled: true, polys: [box(30, 65)] } as never); b.vias.push({ at: { x: 35, y: 50 }, d: 0.6, drill: 0.3, layers: ['F.Cu', 'B.Cu'], net: n } as never); return runChecks(b).filter(f => /Via/.test(f.title)).map(f => f.severity).join()
  }
  ok(run(2) === '' && run(5) === 'info' && run(20) === 'warn', `Tabelle 1,5 A: 2 A still, 5 A Hinweis, 20 A Warnung (${[2, 5, 20].map(a => run(a) || 'still').join(', ')})`)
}
console.log('Was als prüfpflichtig zählt')
{
  const cov = (p: P) => { const b = schaltung([J('+24V'), ['R1', '10k', R6, '1:+24V 2:GND'], ['C1', '10uF 50V', C, '1:+24V 2:GND'], p]), r = boardRelease(b); return { u: valueCoverage(b).unknown.includes(p[0]), t: valueCoverage(b).text, r: r.notChecked.some(t => t.includes(p[1])) } }
  for (const p of [['MOD1', 'Treibermodul X', 'Modul', '1/VM:+24V 2/GND:GND 3/OUT:A'], ['PS1', 'ABC-24S05', 'Conv', '1/VIN:+24V 2/GND:GND 3/VOUT:+5V'], ['A1', 'RFX99', 'Modul', '1/VCC:+24V 2/GND:GND 3/TX:A 4/RX:B'], ['N1', 'XYZ1', 'SOIC-8', '1/VCC:+24V 2/GND:GND 3/OUT:A 4/IN:B'], ['U5', 'XY4040', 'SOT-23', '1/K:+24V 2/A:GND'], ['K1', 'XYREL', 'Relais', '1/A1:+24V 2/A2:GND 3/COM:A 4/NO:B'], ['D1', 'KBXY', 'Bruecke', '1/+:+24V 2/A:A 3/B:B 4/-:GND']] as P[]) { const x = cov(p); ok(x.u && x.r && !/zu 100 %/.test(x.t), `${p[0]} ${p[1]}: gezählt und in der Freigabe genannt`) }
  for (const p of [['R2', '4k7', R6, '1:+24V 2:A'], ['C2', '100nF 50V', C, '1:+24V 2:GND'], ['J2', 'Klemme', 'TerminalBlock', '1:+24V 2:A 3:GND'], ['LED1', 'rot', 'LED_SMD:LED_0603_1608Metric', '1/K:GND 2/A:A'], ['TP1', 'TP', 'TestPoint', '1:+24V'], ['Y1', '16MHz', 'Crystal_SMD_3225-4Pin', '1:A 2:GND 3:B 4:GND']] as P[]) ok(!cov(p).u, `${p[0]} ${p[1]}: sicher erkannt, zählt nicht als unbekannt`)
}
console.log('Bauteile ohne Angaben')
{
  const bare = () => { const b = schaltung([J('+24V'), ['U1', 'LM2596S-5.0', 'TO-263-5', '1/VIN:+24V 2/OUT:SW 3/GND:GND 4/FB:+5V 5/ON:GND'], ['D1', 'SS34', 'D_SMA', '1/K:SW 2/A:GND'], ['Q1', 'IRF540N', 'TO-220', '1/G:G 2/D:+24V 3/S:X']], { '+24V': 2 }); for (const f of b.footprints) delete (f as { props?: unknown }).props; return b }
  for (const [n, f] of Object.entries({ boardRelease, runChecks, designReview, stressTest, valueCoverage, runDrc, guidedBlocks, trackLoads }) as [string, (b: Board) => unknown][]) { let why = ''; try { f(bare()) } catch (e) { why = (e as Error).message } ok(!why, `${n} läuft ohne das Feld props${why && ': ' + why}`) }
}
if (failed) { console.error(`\n${failed} Prüfungen fehlgeschlagen`); process.exit(1) }
console.log('\nalle Prüfungen bestanden')
