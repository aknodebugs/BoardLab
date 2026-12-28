// Rückweg und empfindliche Leitungen: zerschnittene Masseebene, Spalte zwischen Flächen, Flächen ohne Anbindung, Quarz, HF, Umweg bei Paaren –
// an selbst gebauten Platinen, bis in Note und Urteil:  npx tsx tests/rueckweg.ts
import { analyzeEmc } from '../src/core/emc/analyze'
import { deadPours, fastNets, planeCuts } from '../src/core/emc/planes'
import { layoutChecks } from '../src/core/quality/layoutChecks'
import { layoutQuality, RETURN_CAP } from '../src/core/quality/quality'
import { critique } from '../src/core/quality/critique'
import { releaseState } from '../src/core/quality/release'
import { boardRelease, acceptPoints } from '../src/core/quality/verdict'
import { placeMetrics } from '../src/core/quality/placeMetrics'
import { pairRun, routeMetrics } from '../src/core/quality/routeMetrics'
import { crystals, rfNear } from '../src/core/quality/signals'
import { scoreDesign } from '../src/core/design/score'
import { neededWidth, widenWeak } from '../src/core/current/ampacity'
import { newPour } from '../src/core/edit/edit'
import { refillZones } from '../src/core/edit/pour'
import { rulesOf } from '../src/core/rules'
import type { Board, Vec2 } from '../src/core/model'
import { scoreView } from '../src/mcp/quality'
import { Mini } from './fixtures/miniBoard'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const L4 = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], cu = { 'F.Cu': 0.035, 'In1.Cu': 0.0152, 'In2.Cu': 0.0152, 'B.Cu': 0.035 }
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
/** vier Lagen, 60 × 40 mm; jedes Netz bekommt zwei Bausteine an seinen Enden */
const four = () => { const m = new Mini(); m.board = { ...m.board, copperLayers: L4, copperThickness: cu }; return m }
let nr = 0
const line = (m: Mini, net: string, pts: [number, number][], w = 0.2, layer = 'F.Cu') => { const [a, b] = [pts[0], pts[pts.length - 1]], side = layer === 'B.Cu' ? 'bottom' as const : 'top' as const; for (const p of [a, b]) m.part(`U${++nr}`, { x: p[0], y: p[1] }, [{ n: '1', x: 0, y: 0, net }], { side }); return m.track(net, pts, w, layer) }
const holes = (m: Mini, layer: string, h: Vec2[]) => { const z = m.board.zones.find(z => z.layer === layer)!; z.holes = [[...(z.holes?.[0] ?? []), h]] }
/** Note ohne den Teil Anordnung: Auf einer fast leeren Testplatine wäre er immer der schlechteste */
const note = (b: Board) => layoutQuality(b, { place: Object.fromEntries(Object.entries(placeMetrics(b)).map(([k, v]) => [k, v && typeof v === 'object' && 'worst' in v ? { ...v, value: null, worst: [] } : v])) as unknown as ReturnType<typeof placeMetrics> })
const has = (b: Board, re: RegExp) => layoutChecks({ ...b }).find(f => re.test(f.title))

console.log('Signale in inneren Masseebenen')
{
  const mk = (len: number, layer = 'In1.Cu') => { const m = four(); m.zone('GND', 'In1.Cu', 0, 0, 60, 40).zone('GND', 'In2.Cu', 0, 0, 60, 40); m.via('GND', 3, 3).via('GND', 57, 37); line(m, 'A', [[5, 10], [55, 10]]); if (len) { line(m, 'EN', [[20, 25], [18, 25]]).via('EN', 20, 25).track('EN', [[20, 25], [20 + len, 25]], 0.2, layer); if (layer === 'In1.Cu') holes(m, layer, rect(19.6, 24.6, 20.4 + len, 25.4)) } return { ...m.board } }
  const a = planeCuts(mk(3)), f = has(mk(3), /zerschneidet/)
  ok(a.cuts.length === 1 && Math.abs(a.cuts[0].length - 3) < 0.3 && a.cuts[0].layer === 'In1.Cu', `3 mm Bahn in der Masseebene gemessen (${a.cuts[0]?.length.toFixed(2)} mm)`)
  ok(f?.severity === 'warn' && /EN auf In1\.Cu, 3 mm/.test(f.detail) && /EN zerschneidet die Masseebene In1\.Cu/.test(f.title), 'Warnung nennt Netz, Lage und Länge')
  ok(!planeCuts(mk(0)).cuts.length && !has(mk(0), /zerschneide/) && !planeCuts(mk(20, 'B.Cu')).cuts.length, 'freie Ebene und Bahn auf der Außenlage: kein Befund')
  const q0 = note(mk(0)), q3 = note(mk(3)), q12 = note(mk(12)), part = (q: typeof q0) => q.parts.find(p => p.key === 'return')!.score!
  ok(part(q0) > part(q3) && part(q3) > part(q12), `Rückstrom sinkt mit der Länge: ${part(q0)} → ${part(q3)} → ${part(q12)}`)
  ok(q3.score! <= RETURN_CAP.top && q12.score! <= RETURN_CAP.low && q3.score! > q12.score! && /Masseebene \(EN\)/.test(q3.cappedBy ?? ''), `Deckel ${q3.score} bei 3 mm, ${q12.score} bei 12 mm (vorher ${q0.score}), mit Grund`)
  const t = scoreDesign(mk(3)).reservations.find(x => /Signal in der Masseebene: EN auf In1\.Cu, 3 mm/.test(x)), rel = releaseState(mk(3), { layout: q3 }), p = rel.points.find(p => p.key === 'Signal in der Masseebene')
  ok(!!t && p?.way === 'risk' && rel.todo.some(x => /Signal in der Masseebene/.test(x)) && !releaseState(mk(0)).todo.some(x => /Masseebene/.test(x)), 'steht als Vorbehalt im Urteil')
  const taken = acceptPoints(mk(3), [p!], 'Schaltet nur beim Start').board, open = (b: Board) => boardRelease(b).points.some(p => p.key === 'Signal in der Masseebene')
  ok(!open(taken) && open({ ...mk(12), settled: taken.settled }), 'mit Begründung hingenommen, aber nur für dieses Ausmaß')
  ok(/Begrenzt durch Bahnen in der Masseebene \(EN\)\./.test(String((scoreView(rel) as { score_note?: string }).score_note)), 'score_design nennt den Grund für den Deckel')
  const c = critique(mk(3), rel, { limit: 40 }).items.find(i => /Masseebene/.test(i.what)); ok(c?.fix[0]?.tool === 'reroute_nets' && c.net === 'EN', 'die Kritik schlägt neu verlegen vor')
  // Signallage mit Massefüllung neben einer sauberen Ebene; ohne die saubere Ebene ist es ein Befund
  const busy = (second: boolean) => { const m = four(); if (second) m.zone('GND', 'In1.Cu', 0, 0, 60, 40); m.zone('GND', 'In2.Cu', 0, 0, 60, 40); for (let i = 0; i < 4; i++) { m.track('S' + i, [[5, 5 + 8 * i], [55, 5 + 8 * i]], 0.2, 'In2.Cu'); holes(m, 'In2.Cu', rect(4.6, 4.6 + 8 * i, 55.4, 5.4 + 8 * i)) } return m.board }
  ok(!planeCuts(busy(true)).cuts.length && planeCuts(busy(true)).mixed[0]?.layer === 'In2.Cu' && planeCuts(busy(false)).cuts.length === 4, 'Signallage mit Massefüllung ist keine zerschnittene Ebene, die einzige Masseebene schon')
  const few = (n: number, len: number) => { const m = four(); m.zone('GND', 'In1.Cu', 0, 0, 60, 40).zone('GND', 'In2.Cu', 0, 0, 60, 40); for (let i = 0; i < n; i++) { m.track('S' + i, [[5, 5 + 8 * i], [5 + len, 5 + 8 * i]], 0.2, 'In1.Cu'); holes(m, 'In1.Cu', rect(4.6, 4.6 + 8 * i, 5.4 + len, 5.4 + 8 * i)) } return planeCuts(m.board).cuts.length }
  ok(few(1, 50) === 1 && few(2, 50) === 2 && few(4, 10) === 4, 'ein, zwei lange Bahnen neben einer sauberen zweiten Ebene machen keine Signallage: bleibt ein Befund')
  const v = four(); v.zone('GND', 'In1.Cu', 0, 0, 60, 40).zone('+3V3', 'In2.Cu', 0, 0, 60, 40); line(v, 'EN', [[20, 25], [18, 25]]).track('EN', [[20, 25], [24, 25]], 0.2, 'In2.Cu').track('+1V8', [[20, 30], [24, 30]], 0.2, 'In2.Cu')
  const s = planeCuts(v.board); ok(!s.cuts.length && s.supply.map(x => v.board.nets[x.net]).join() === 'EN' && has(v.board, /Versorgungsfläche/)?.severity === 'info', 'Signal in der Versorgungsfläche: nur ein Hinweis, eine andere Schiene dort ist üblich')
}

console.log('Spalte der Bezugsfläche')
{
  // Unterseite: nächste Fläche ist In2 mit zwei Versorgungen, Masse liegt erst dahinter
  const mk = (net: string, o: { caps?: boolean; whole?: boolean; gap?: number } = {}) => {
    const g = (o.gap ?? 0.4) / 2, m = four(); m.zone('GND', 'In1.Cu', 0, 0, 60, 40)
    if (o.whole) m.zone('+3V3', 'In2.Cu', 0, 0, 60, 40); else m.zone('+3V3', 'In2.Cu', 0, 0, 30 - g, 40).zone('+5V', 'In2.Cu', 30 + g, 0, 60, 40)
    if (o.caps) { m.two('C1', 28, 22, '+3V3', 'GND'); m.two('C2', 32, 22, '+5V', 'GND') }
    m.via('GND', 3, 3).via('+3V3', 5, 5).via('+5V', 55, 5); return { ...line(m, net, [[5, 20], [55, 20]], 0.2, 'B.Cu').board }
  }
  const a = analyzeEmc(mk('SPI_SCK')), b = analyzeEmc(mk('EN')), f = (r: typeof a) => r.findings.find(x => /Kreuzung/.test(x.title))
  ok(a.slots?.length === 1 && !!a.slots[0].fast && a.slots[0].split?.length === 2 && Math.abs(a.slots[0].at.x - 30) < 0.3 && f(a)?.severity === 'warn' && /\+3V3 und \+5V/.test(f(a)!.detail), 'Takt über dem Spalt zweier Versorgungen: Warnung mit beiden Flächen')
  ok(b.slots?.length === 1 && !b.slots[0].fast && f(b)?.severity === 'info', 'langsames Signal: Hinweis')
  ok(!analyzeEmc(mk('SPI_SCK', { whole: true })).slots?.length && !analyzeEmc(mk('SPI_SCK', { caps: true })).slots?.length, 'durchgehende Fläche oder Kondensatoren auf beiden Seiten: kein Befund')
  ok(analyzeEmc(mk('SPI_SCK', { gap: 5 })).slots?.length === 1, 'auch ein 5 mm breiter Spalt zählt, obwohl dahinter Masse liegt')
  const fein = [0.15, 0.2, 0.25].flatMap(gap => [0, 0.04, 0.08, 0.12, 0.16].map(dx => { const m = four(), x = 30 + dx; m.zone('GND', 'In1.Cu', 0, 0, 60, 40).zone('+3V3', 'In2.Cu', 0, 0, x, 40).zone('+5V', 'In2.Cu', x + gap, 0, 60, 40).via('GND', 3, 3).via('+3V3', 5, 5).via('+5V', 55, 5); return analyzeEmc(line(m, 'SPI_SCK', [[5, 20], [55, 20]], 0.2, 'B.Cu').board).slots?.length }))
  ok(fein.every(n => n === 1), `Spalte von 0,15 bis 0,25 mm zwischen zwei Flächen in jeder Lage zum Raster gefunden (${fein.join('')})`)
  // Massefüllung neben der Bahn und zweite Masselage: helfen mit Vias beidseits, aber nur, wenn sie selbst durchgehen
  const top = (vias: boolean, cut = false) => { const m = four(); m.zone('GND', 'In1.Cu', 0, 0, 60, 40).zone('GND', 'F.Cu', 0, 0, 60, 40); holes(m, 'In1.Cu', rect(29.5, 5, 30.5, 35)); if (cut) { m.board.zones[1].holes = [[rect(4.6, 19.6, 55.4, 20.4), rect(29.8, 5, 30.2, 19.6), rect(29.8, 20.4, 30.2, 35)]] } else holes(m, 'F.Cu', rect(4.6, 19.6, 55.4, 20.4)); m.via('GND', 3, 3); if (vias) for (const x of [28, 32]) for (const y of [19, 21]) m.via('GND', x, y); return analyzeEmc(m.track('SPI_SCK', [[5, 20], [55, 20]]).board).slots?.length }
  ok(!top(true) && top(false) === 1 && top(true, true) === 1, 'Massefüllung neben der Bahn überbrückt den Schlitz mit Vias beidseits, ohne Vias oder selbst geschlitzt nicht')
  const both = (x: number, bald = false) => { const m = four(); m.zone('GND', 'In1.Cu', 0, 0, 60, 40).zone('GND', 'In2.Cu', 0, 0, 60, 40); holes(m, 'In1.Cu', rect(29.5, 5, 30.5, 35)); if (x) holes(m, 'In2.Cu', rect(x, 5, x + 1, 35)); if (bald) for (const l of ['In1.Cu', 'In2.Cu']) for (const v of [28, 32]) holes(m, l, rect(v - 0.35, 20.65, v + 0.35, 21.35)); return analyzeEmc(m.via('GND', 28, 21).via('GND', bald ? 32 : 33, 21).track('SPI_SCK', [[5, 20], [55, 20]]).board).slots?.length }
  ok(!both(0) && !both(0, true) && both(31) === 1, 'zweite Masselage hilft auch, wenn die Füllung am Via ausgespart ist, mit eigenem Schlitz zwischen den Vias nicht')
  const qa = note(mk('SPI_SCK')), qb = note(mk('EN')), qw = note(mk('EN', { whole: true })), part = (q: typeof qa) => q.parts.find(p => p.key === 'return')!.score!
  ok(part(qa) < part(qb) && part(qb) < part(qw) && /schnelle Signale/.test(qa.cappedBy ?? '') && !/schnelle/.test(qb.cappedBy ?? ''), `Note Rückstrom: Takt ${part(qa)}, langsam ${part(qb)}, ohne Spalt ${part(qw)}; Deckel durch ${qa.cappedBy} (${qa.score} statt ${qw.score})`)
  ok(releaseState(mk('SPI_SCK')).todo.some(t => /Spalt der Bezugsfläche: SPI_SCK/.test(t)) && !releaseState(mk('EN')).todo.some(t => /Spalt/.test(t)), 'nur das schnelle Signal ist ein Vorbehalt')
  const n = four(); for (const x of ['USB_DP', 'QSPI_SCLK', 'MOSI', 'I2S_BCLK', 'SDA', 'SCL', 'USB_OK', 'ETH_RST', 'SWCLK', 'CANH', 'BLOCK', 'LED1', 'LRCK', 'CLKOUT', 'SD_DQ3', 'ONEWIRE_DQ', 'CLK_EN', 'I2C_CLK']) n.net(x)
  const fast = fastNets(n.board); ok([...fast].map(i => n.board.nets[i]).join() === 'USB_DP,QSPI_SCLK,MOSI,I2S_BCLK,LRCK,CLKOUT,SD_DQ3', `schnell sind ${[...fast].map(i => n.board.nets[i]).join(', ')}`)
}

console.log('Kupferflächen ohne Anbindung')
{
  const mk = (o: { via?: boolean; routed?: boolean } = {}) => { const m = four(); m.zone('GND', 'In1.Cu', 0, 0, 60, 40).zone('+5V', 'In2.Cu', 0, 0, 60, 40).via('GND', 3, 3); m.part('J1', { x: 5, y: 10 }, [{ n: '1', x: 0, y: 0, net: '+5V' }]).part('U1', { x: 50, y: 10 }, [{ n: '1', x: 0, y: 0, net: '+5V' }]); if (o.routed !== false) m.track('+5V', [[5, 10], [50, 10]], 1); if (o.via) m.via('+5V', 20, 10); return { ...line(m, 'CLK', [[5, 30], [55, 30]], 0.2, 'B.Cu').board } }
  const d = deadPours(mk()); ok(d.length === 1 && d[0].layer === 'In2.Cu' && has(mk(), /\+5V auf In2\.Cu hängt an nichts/)?.severity === 'warn', 'Versorgungsfläche ohne Via gemeldet')
  ok(!deadPours(mk({ via: true })).length && !deadPours({ ...mk({ routed: false }), tracks: [] }).length, 'mit einem Via oder vor dem Verlegen: keine Meldung')
  ok(releaseState(mk()).todo.some(t => /Kupferfläche ohne Anbindung: \+5V auf In2\.Cu/.test(t)), 'steht als Vorbehalt im Urteil')
  const lie = (f: (m: Mini) => void) => { const m = new Mini(); m.part('J1', { x: 5, y: 5 }, [{ n: '1', x: 0, y: 0, net: '+5V' }]).part('U1', { x: 50, y: 5 }, [{ n: '1', x: 0, y: 0, net: '+5V' }]); f(m); return deadPours(m.board).length }
  ok(!lie(m => m.track('+5V', [[5, 5], [50, 5]], 1).zone('+5V', 'F.Cu', 20, 3, 30, 30)) && !lie(m => m.track('+5V', [[5, 5], [5, 1], [50, 1], [50, 5]], 0.3).zone('+5V', 'F.Cu', 5.2, 4, 15, 14))
    && !lie(m => m.track('+5V', [[5, 5], [5, 2], [50, 2]], 0.3).zone('+5V', 'F.Cu', 0, 0, 10, 10).zone('+5V', 'F.Cu', 9, 3, 20, 12)) && lie(m => m.track('+5V', [[5, 5], [50, 5]], 1).zone('+5V', 'F.Cu', 20, 10, 30, 30)) === 1, 'durchlaufende Bahn, hineinragendes Pad und überlappende Nachbarfläche gelten als Anschluss, daneben liegendes Kupfer nicht')
  const h = (b: Board) => analyzeEmc(b).nets.find(n => n.name === 'CLK')!.loopArea; ok(h(mk()) > 2 * h(mk({ via: true })), 'die lose Fläche zählt nicht als Bezugsfläche')
  // je Füllstück: Ausschnitt um das eigene Pad, lose Insel, Wärmefalle
  const base = () => new Mini().part('J1', { x: 5, y: 5 }, [{ n: '1', x: 0, y: 0, net: '+5V' }]).part('U1', { x: 50, y: 5 }, [{ n: '1', x: 0, y: 0, net: '+5V' }]).track('+5V', [[5, 5], [50, 5]], 1)
  const cut = (x: number, via = false) => { const m = base().zone('+5V', 'B.Cu', 10, 10, 50, 35).part('TP1', { x, y: 25 }, [{ n: '1', x: 0, y: 0, net: '+5V' }], { side: 'bottom' }); holes(m, 'B.Cu', rect(25, 20, 35, 30)); if (via) m.via('+5V', 15, 15); return deadPours(m.board).length }
  ok(cut(30) === 1 && !cut(30, true) && !cut(25.2) && !cut(25.42), 'Pad frei in einem Ausschnitt ist kein Anschluss; Pad am Rand des Ausschnitts oder Via daneben schon')
  const isle = (via = false, more: Vec2[][] = []) => { const m = base().via('+5V', 5, 20), net = m.net('+5V'); if (via) m.via('+5V', 45, 20); return { ...m.board, pours: [{ ...newPour(m.board, 'B.Cu', net, rect(0, 0, 60, 40)), removeIslands: false }], zones: [{ layer: 'B.Cu', net, polys: [rect(0, 10, 25, 40), rect(35, 10, 60, 40), ...more], filled: true, pour: 0 }] } }
  const i = deadPours(isle()); ok(i.length === 1 && i[0].part && i[0].area === 750 && i[0].at.x > 35 && i[0].pieces.map(p => p.i).join() === '1' && has(isle(), /^Ein Stück der Kupferfläche \+5V auf B\.Cu hängt an nichts/)?.severity === 'warn' && !deadPours(isle(true)).length, 'lose Insel einer sonst angeschlossenen Fläche gemeldet, mit Via darin nicht')
  ok(!!has(isle(false, [rect(27, 10, 33, 40)]), /^2 Stücke der Kupferfläche \+5V auf B\.Cu hängen an nichts/), 'zwei lose Inseln derselben Fläche: eine Meldung')
  const abut = isle(false, [rect(25, 10, 35, 40)]); ok(!deadPours(abut).length, 'aneinanderstoßende Vielecke einer Fläche sind ein Stück')
  const pads = (connect: 'relief' | 'solid') => { const m = base(); m.board.tracks = []; for (let k = 0; k < 5; k++) line(m, 'S' + k, [[10, 12 + 5 * k], [50, 12 + 5 * k]]); const fill = (b: Board) => refillZones({ ...b, pours: [{ ...newPour(b, 'F.Cu', m.net('+5V'), rect(1, 1, 59, 39)), connect }] }).board, b = fill(m.board); return b.zones.length > 0 && !deadPours(b).length && deadPours({ ...b, footprints: b.footprints.map(f => /^(J1|U1)$/.test(f.ref) ? { ...f, pads: f.pads.map(p => ({ ...p, layers: ['B.Cu'] })) } : f) }).length === 1 }
  ok(pads('relief') && pads('solid'), 'Pads über Wärmefalle oder voll verbunden: angeschlossen')
  const near = four(); near.zone('GND', 'In1.Cu', 0, 0, 60, 40).zone('GND', 'In2.Cu', 0, 0, 60, 40).via('GND', 3, 3); near.board.zones[0].holes = [[rect(2.9, 2.9, 3.1, 3.1)]]
  ok(!deadPours(line(near, 'GND', [[3, 3], [10, 3]]).board).length, 'Via, dessen Ring über den Rand eines Lochs reicht, zählt als Anschluss')
}

console.log('Quarz und HF')
{
  const mk = (ya: number, names = ['NetY1_1', 'NetY1_3'], ref = 'Y1', r = false) => { const m = new Mini(); m.part('U1', { x: 10, y: 20 }, [{ n: '1', x: 0, y: -1, net: names[0] }, { n: '2', x: 0, y: 1, net: r ? 'XOUT' : names[1] }]).part(ref, { x: 15, y: 20 }, [{ n: '1', x: 0, y: -1, net: names[0] }, { n: '2', x: 0, y: 1, net: names[1] }, { n: '3', x: 2, y: 0, net: 'GND' }], { value: '12MHz' })
    m.track(names[0], [[10, 19], [10, 19 - ya], [15, 19 - ya], [15, 19]]); if (r) m.two('R1', 12, 21, 'XOUT', names[1]).track('XOUT', [[10, 21], [11.2, 21]]).track(names[1], [[12.8, 21], [15, 21]]); else m.track(names[1], [[10, 21], [15, 21]]); return { ...m.board } }
  const f = has(mk(4), /Quarz/); ok(crystals(mk(4))[0]?.uneven === true && f?.severity === 'warn' && /13 mm, NetY1_3 5 mm/.test(f.detail), 'ungleiche Wege am Quarz ohne sprechende Netznamen gemeldet')
  ok(crystals(mk(1))[0]?.uneven === false && !has(mk(1), /Quarz/), '7 gegen 5 mm: gemessen, unauffällig')
  ok(crystals(mk(4, undefined, undefined, true))[0]?.len[1] < 4 && crystals(mk(4, undefined, undefined, true))[0].uneven, 'Weg führt durch den Serienwiderstand weiter')
  ok(!crystals(mk(4, ['CLK_IN', '+3V3'])).length, 'Oszillator mit Versorgung ist kein Quarz')
  const q = (b: Board) => layoutQuality(b).parts.find(p => p.key === 'routing')!; ok(!!q(mk(4)).metrics.find(m => m.key === 'xtal') && !q(mk(1)).metrics.some(m => m.key === 'xtal'), 'zählt in der Leitungsführung, nur wenn etwas zu beanstanden ist')

  const rf = (net: string, gap: number, other = 'SDA') => { const m = new Mini(); line(m, net, [[5, 10], [35, 10]], 0.35); m.track(other, [[12, 10 + 0.35 / 2 + gap + 0.1], [28, 10 + 0.35 / 2 + gap + 0.1]]); return { ...m.board } }
  const near = rfNear(rf('LORA_ANT', 0.2)); ok(near.length === 1 && Math.abs(near[0].value - 16) < 2.5 && /SDA läuft 1\d(,\d)? mm dicht daneben, Abstand 0,2 mm, üblich sind 0,7 mm/.test(near[0].text) && !!has(rf('LORA_ANT', 0.2), /HF-Leitung/), `Bahn dicht neben der Antennenleitung: ${near[0]?.text}`)
  ok(!rfNear(rf('LORA_ANT', 0.8)).length && !rfNear(rf('LORA_ANT', 0.2, 'GND')).length && !rfNear(rf('RF_EN', 0.2)).length && !rfNear(rf('3V3_RF', 0.2)).length, 'genug Abstand, Masse daneben, Steuerleitung und HF-Versorgung: kein Befund')
  const by = (w: number, gap: number) => rfNear(line(new Mini(), 'RF_OUT', [[5, 10], [50, 10]], 0.3).track('SIG', [[5, 10.15 + gap + w / 2], [50, 10.15 + gap + w / 2]], w).board).length
  ok(by(1, 0.35) === 1 && by(2, 0.45) === 1 && by(0.2, 0.55) === 1 && !by(1, 0.65) && !by(0.2, 0.65) && !by(3, 0.65), 'breite und schmale Nachbarn: es zählt der Abstand der Kanten, zwei Breiten der HF-Bahn')
  const k = rf('NetL1_2', 0.2); ok(['RF_50', 'Antenna', 'RFpfad'].every(name => rfNear({ ...k, rules: { ...rulesOf(k), classes: [{ name, nets: ['NetL1*'] }] } }).length === 1), 'auch über die Netzklasse erkannt')
}

console.log('Umweg bei Differenzpaaren')
{
  const mk = (loop: number) => { const m = new Mini(); for (const [i, n] of ['USB_DP', 'USB_DM'].entries()) { const x = 10 + 0.4 * i, X = 16 - 0.4 * i, y = 10 + loop - 0.4 * i; line(m, n, loop ? [[x, 10], [x, y], [X, y], [X, 10]] : [[10, 10 + 0.8 * i], [16, 10 + 0.8 * i]]) } return routeMetrics({ ...m.board }).pairs[0] }
  const short = mk(0), loop = mk(5)
  ok(short.detour === 1 && loop.detour! > 2 && loop.coupled > 0.8, `Umweg gemessen: ${short.detour} und ${loop.detour}, gekoppelt ${loop.coupled}`)
  ok(pairRun(loop) < pairRun(short) && pairRun(loop) < 0.7, `Schleife (${pairRun(loop).toFixed(2)}) wird nicht besser bewertet als der kurze Weg (${pairRun(short).toFixed(2)})`)
  const x = { p: 'HDMI_D0_P', lenP: 20, lenN: 20, coupled: 0.9 }; ok(pairRun({ ...x, detour: 1.4 }) === 1 && pairRun({ ...x, detour: 2.2 }) === 0.55 && pairRun(x) === 1 && pairRun({ ...x, lenP: 5, lenN: 5, detour: 2.2 }) === 1, 'bis zum 1,45-Fachen frei, sehr kurze Paare und solche ohne messbaren Weg bleiben unberührt')
}

console.log('Zielbreite beim Verbreitern')
{
  const mk = (layer: string) => { const m = four(); line(m, '+3V3', [[5, 10], [10, 10]], 1); m.part('U99', { x: 40, y: 10 }, [{ n: '1', x: 0, y: 0, net: '+3V3' }]).via('+3V3', 10, 10).track('+3V3', [[10, 10], [35, 10]], 0.3, layer).via('+3V3', 35, 10).track('+3V3', [[35, 10], [40, 10]], 1); return { ...m.board, rules: { ...rulesOf(m.board), netCurrent: { '+3V3': 1.2 } } } }
  for (const layer of ['In2.Cu', 'F.Cu']) {
    const b = mk(layer), h = scoreDesign(b).hints.find(x => /widenWeak/.test(x)) ?? '', to = neededWidth(b, layer, 1.2), got = Number(/auf ([\d,]+) mm verbreitern/.exec(h)?.[1].replace(',', '.')), w = widenWeak(b).board.tracks.find(t => t.layer === layer && t.a.x === 10)!.w
    ok(Math.abs(got - to) < 1e-6 && Math.abs(w - to) < 1e-6 && got > 0.3 && /Innenlage/.test(h) === (layer === 'In2.Cu'), `${layer}: Hinweis nennt ${got} mm, widenWeak macht ${w} mm`)
  }
}
if (failed) { console.log(`${failed} Prüfung(en) fehlgeschlagen`); process.exit(1) }
console.log('Alles in Ordnung')
