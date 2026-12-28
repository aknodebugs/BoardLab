// Ebenen auf Innenlagen beim Verlegen: Masse gesperrt, Versorgung nur als letzte Wahl, leere Flächen anbinden, Paare ohne
// Schleife, spitze Winkel, Antennenleitungen:  npx tsx tests/ebenen.ts
import type { Board, Footprint, Pad, Pour, Track, Vec2 } from '../src/core/model'
import { defaultRules } from '../src/core/rules'
import { runDrc } from '../src/core/drc'
import { checkLayout } from '../src/core/edit/copper'
import { newPour } from '../src/core/edit/edit'
import { refillZones } from '../src/core/edit/pour'
import { setLayerCount } from '../src/core/edit/layers'
import { tuneNet } from '../src/core/edit/lengths'
import { routeAll, routeNets, tornPairs, type RouteAllOptions } from '../src/core/edit/routeAll'
import { blunt } from '../src/core/edit/route/blunt'
import { feedPours } from '../src/core/edit/route/feed'
import { mendPairs } from '../src/core/edit/route/mend'
import { groundPlanes, lockPlanes } from '../src/core/edit/route/planes'
import { fence, rfNets } from '../src/core/edit/route/rf'
import { exportDsn } from '../src/core/export/dsn'
import { routeMetrics } from '../src/core/quality/routeMetrics'
import { netRules } from '../src/core/rules'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { angleOff } from '../src/core/geom'
import { Session } from '../src/mcp/session'
import { rerouteTool } from '../src/mcp/hand'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const P = (x: number, y: number): Vec2 => ({ x, y }), L4 = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], VIA = { d: 0.6, drill: 0.3 }, NETS = ['', 'GND', '3V3', 'A', 'B', 'C']
const smd = (num: string, x: number, y: number, net: number, w = 1, h = w, layer = 'F.Cu'): Pad => ({ num, type: 'smd', shape: 'rect', at: P(x, y), local: P(0, 0), rot: 0, size: P(w, h), rratio: 0, layers: [layer], net })
const fp = (ref: string, ...pads: Pad[]): Footprint => ({ ref, value: ref, lib: 'T:P', at: { ...pads[0].at }, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false })
const T = (ax: number, ay: number, bx: number, by: number, net: number, layer = 'F.Cu', w = 0.25): Track => ({ layer, a: P(ax, ay), b: P(bx, by), w, net })
const rect = (x0: number, y0: number, x1: number, y1: number) => [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)]
const mk = (footprints: Footprint[], more: Partial<Board> = {}, pours: [string, number, Vec2[]?][] = [['In1.Cu', 1], ['In2.Cu', 2]]): Board => {
  const b: Board = { ...emptyBoard('Test', 40, 30), nets: NETS, copperLayers: L4, footprints, tracks: [], ...more }, r = { ...b, rules: { ...defaultRules(b), clearanceStd: undefined, ...more.rules } } as Board
  return refillZones({ ...r, pours: pours.map(([l, n, o]): Pour => newPour(r, l, n, o ?? r.outline[0])) }).board
}
const opt = (o: Partial<RouteAllOptions> = {}): RouteAllOptions => ({ width: () => 0.25, via: VIA, ...o }), on = (b: Board, layer: string, own: number) => b.tracks.filter(t => t.layer === layer && t.net !== own).length
const errors = (b: Board) => runDrc(b).violations.filter(v => v.severity === 'error' && v.kind !== 'open' && v.kind !== 'mask').length, on45 = (b: Board) => b.tracks.every(t => t.m || angleOff(t.a, t.b) <= 0.5)
/** Wand aus fremdem Kupfer von Kante zu Kante auf diesen Lagen, links und rechts davon je ein Pad: hinüber geht es nur auf den übrigen Lagen */
const wall = (layers: string[]) => layers.map((l, i) => fp('W' + i, smd('1', 20, 15, 0, 0.6, 29.2, l))), ends = [fp('P1', smd('1', 8, 15, 3)), fp('P2', smd('1', 32, 15, 3))]

console.log('Masseebene gesperrt')
{
  const b = mk([...ends, ...wall(['F.Cu', 'B.Cu', 'In2.Cu'])]), r = routeAll(b, opt()), lock = lockPlanes(b)
  ok(groundPlanes(b).join() === 'In1.Cu' && r.open > 0 && !on(r.board, 'In1.Cu', 1) && r.closed?.join() === 'In1.Cu', `einziger Weg führt durch die Masse: bleibt offen, mit Grund (${r.open} offen, ${r.closed})`)
  ok(r.board.pourCutouts === undefined && lock.unlock(lock.board) === b, 'die Sperre bleibt nicht auf der Platine')
  const n = routeNets(b, [3], { width: () => 0.25, via: VIA, vias: true, planes: [] })
  ok(!on(n.board, 'In1.Cu', 1) && checkLayout(n.board).airwires.length > 0 && n.closed?.join() === 'In1.Cu', 'auch „Netz verlegen" geht nicht hindurch')
  const free = routeAll({ ...b, rules: { ...b.rules!, planeTracks: true } }, opt())
  ok(!free.open && on(free.board, 'In1.Cu', 1) > 0 && !free.closed, 'in den Regeln aufgehoben: verlegt')
  const mine = T(10, 5, 30, 5, 4, 'In1.Cu'), kept = routeAll(mk([...ends, fp('Q1', smd('1', 8, 5, 4)), fp('Q2', smd('1', 32, 5, 4))], { tracks: [mine, T(8, 5, 10, 5, 4), T(30, 5, 32, 5, 4)], vias: [10, 30].map(x => ({ at: P(x, 5), ...VIA, net: 4 })) }), opt())
  ok(kept.board.tracks.some(t => t.layer === 'In1.Cu' && t.net === 4) && !kept.board.tracks.some(t => t.layer === 'In1.Cu' && t.net === 3), 'Bahn von Hand auf der Ebene bleibt liegen')
  ok(/\(layer In1\.Cu\s+\(type power\)/.test(exportDsn(b).text) && /\(layer B\.Cu\s+\(type signal\)/.test(exportDsn(b).text), 'externer Autorouter bekommt sie als Versorgungslage')
}
console.log('Versorgungsebene nur als letzte Wahl')
{
  const r = routeAll(mk([...ends, ...wall(['F.Cu', 'B.Cu'])]), opt())
  ok(!r.open && on(r.board, 'In2.Cu', 2) > 0 && !on(r.board, 'In1.Cu', 1) && !errors(r.board), 'kein anderer Weg: durch die Versorgung, nicht durch die Masse')
  const x = routeAll(mk([...ends, ...wall(['F.Cu'])]), opt())
  ok(!x.open && !on(x.board, 'In2.Cu', 2) && !on(x.board, 'In1.Cu', 1) && !errors(x.board) && on45(x.board), 'Platz auf der Unterseite: beide Ebenen bleiben ganz')
}
console.log('Was keine Masseebene ist')
{
  const small = mk(ends, {}, [['In1.Cu', 1, rect(2, 2, 14, 14)]]), busy = mk(ends, { tracks: Array.from({ length: 4 }, (_, i) => T(5, 5 + 2 * i, 35, 5 + 2 * i, 4, 'In1.Cu')) })
  ok(!groundPlanes(small).length, 'kleiner Massefleck sperrt die Lage nicht')
  ok(!groundPlanes(busy).length, 'Signallage, die mit Masse aufgefüllt ist, bleibt Signallage')
  ok(!groundPlanes(mk(ends, { copperLayers: ['F.Cu', 'B.Cu'] }, [['B.Cu', 1]])).length, 'Massefläche auf einer Außenlage zählt nicht')
}
console.log('Andere Wege, auf denen Bahnen entstehen')
{
  const b = mk([fp('P1', smd('1', 5, 15, 3)), fp('P2', smd('1', 35, 15, 3))], { tracks: [T(5, 15, 35, 15, 3, 'In1.Cu')] })
  ok(!tuneNet(b, 3, 40, { maxAmp: 4 } as never).reached, 'Längenausgleich legt keine Mäander in die Masseebene')
  const six = mk(ends, { copperLayers: ['F.Cu', 'In1.Cu', 'In2.Cu', 'In3.Cu', 'In4.Cu', 'B.Cu'], tracks: [T(8, 15, 32, 15, 3, 'In2.Cu')] }, [['In1.Cu', 1]])
  const m = setLayerCount(six, { n: 4, remove: ['In2.Cu', 'In3.Cu'], moveTo: 'In1.Cu' })
  ok(m.ok && !on(m.board, 'In1.Cu', 1) && m.reroute.includes(3), 'Lagen weglassen: Bahnen ziehen nicht in die Masseebene um, sondern werden neu verlegt')
}
console.log('Netze neu verlegen')
{
  // vorhandener Weg quer durch die Masse; sonst geht es nur unten um eine Wand herum, doppelt so lang
  const old = { tracks: [T(8, 15, 10, 15, 3), T(10, 15, 30, 15, 3, 'In1.Cu'), T(30, 15, 32, 15, 3)], vias: [10, 30].map(x => ({ at: P(x, 15), ...VIA, net: 3 })) }
  const part = ['F.Cu', 'B.Cu', 'In2.Cu'].map((l, i) => fp('W' + i, smd('1', 20, 13, 0, 0.6, 25.6, l))), len = (b: Board) => b.tracks.reduce((q, t) => q + Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y), 0)
  const s = new Session(); s.board = mk([...ends, ...part], old); const r = rerouteTool(s, { nets: ['A'] }) as { changed: boolean; note?: string }, b = s.board!
  ok(r.changed && !on(b, 'In1.Cu', 1) && len(b) > 1.45 * 24 && !checkLayout(b).airwires.length && !errors(b), `heraus aus der Masseebene, auch wenn der Weg außen herum länger ist (${len(b).toFixed(0)} statt 24 mm)`)
  const q = new Session(); q.board = mk([...ends, ...wall(['F.Cu', 'B.Cu', 'In2.Cu'])], old); const k = rerouteTool(q, { nets: ['A'] }) as { changed: boolean; note?: string }
  ok(!k.changed && on(q.board!, 'In1.Cu', 1) === 1 && !!k.note?.includes('In1.Cu'), 'gibt es keinen anderen Weg, bleibt der alte liegen, und der Grund steht dabei')
}
console.log('Leere Versorgungsfläche')
{
  const area = rect(4, 8, 20, 22), b = mk([fp('J1', smd('1', 8, 15, 2, 1.5)), fp('U1', smd('1', 16, 15, 2, 1)), fp('U2', smd('1', 34, 5, 2, 1))], {}, [['In1.Cu', 1], ['In2.Cu', 2, area]])
  const n = (x: Board) => x.vias.filter(v => v.net === 2 && v.at.x > 4 && v.at.x < 20 && v.at.y > 8 && v.at.y < 22).length, r = routeAll(b, opt())
  ok(!n(b) && n(r.board) >= 2 && r.board.zones.some(z => z.layer === 'In2.Cu' && z.net === 2 && z.filled) && !r.open && !errors(r.board), `Pads im Umriss bekommen Vias, die Fläche ist gefüllt (${n(r.board)} Vias)`)
  ok(feedPours(r.board, null, () => 0.25, VIA) === r.board, 'schon angebunden: nichts weiter')
  const both = mk([fp('U1', smd('1', 10, 15, 2, 1)), fp('C1', smd('1', 30, 15, 2, 1))], {}, [['In1.Cu', 2], ['In2.Cu', 2]]), fed = feedPours(both, null, () => 0.5, VIA)
  ok(fed.vias.length === 2 && fed.tracks.length === 2 && !errors(fed), `dasselbe Netz auf zwei Innenlagen: ein Via je Pad erreicht beide (${fed.vias.length} Vias)`)
  const part = [['In1.Cu', 2, rect(2, 2, 11, 11)], ['In2.Cu', 2]] as [string, number, Vec2[]?][], many = [part, [...part].reverse()].map(l => feedPours(mk([fp('U0', smd('1', 6, 6, 2)), ...[14, 20, 26, 32].map((x, i) => fp(`U${i + 1}`, smd('1', x, 20, 2)))], {}, l), null, () => 0.5, VIA))
  ok(many.every(x => x.vias.length === 5 && !checkLayout(x).airwires.length && !errors(x)), `kleine und große Fläche desselben Netzes: jedes Pad kommt in die große, in beiden Reihenfolgen (${many.map(x => x.vias.length).join(' und ')} Vias)`)
}
console.log('Paare')
{
  const pads = (ref: string, x: number, y: number, s: number) => fp(ref, smd('1', x, y - 0.3, 3, 0.8, 0.3), smd('2', x, y + 0.3, 4, 0.8, 0.3), smd('3', x + 2 * s, y - 0.3, 5, 0.8, 0.3), smd('4', x + 2 * s, y + 0.3, 1, 0.8, 0.3))
  const pair = { name: 'D', p: 'USB_DP', n: 'USB_DN', gap: 0.15, width: 0.2 }, nets = ['', 'GND', '3V3', 'USB_DP', 'USB_DN', 'C']
  const b = mk([pads('J1', 10, 15, -1), pads('U1', 16, 15, 1)], { nets, rules: { diffPairs: [pair] } as never }), nr = netRules(b)
  ok(Math.abs(nr[3].width - 0.2) < 1e-9 && Math.abs(nr[4].width - 0.2) < 1e-9, 'Breite des Paars gilt auch für seine einzelnen Stücke')
  // gut gekoppelt, aber im Bogen: 6 mm Luftlinie, über 20 mm Bahn
  const bow = (n: number, d: number): Track[] => [T(10, n === 3 ? 14.7 : 15.3, 10, 7 + d, n, 'F.Cu', 0.2), T(10, 7 + d, 16, 7 + d, n, 'F.Cu', 0.2), T(16, 7 + d, 16, n === 3 ? 14.7 : 15.3, n, 'F.Cu', 0.2)]
  const loop: Board = { ...b, footprints: [fp('J1', smd('1', 10, 14.7, 3, 0.3), smd('2', 9.65, 15.3, 4, 0.3)), fp('U1', smd('1', 16, 14.7, 3, 0.3), smd('2', 16.35, 15.3, 4, 0.3))], tracks: [...bow(3, 0), T(9.65, 15.3, 9.65, 6.65, 4, 'F.Cu', 0.2), T(9.65, 6.65, 16.35, 6.65, 4, 'F.Cu', 0.2), T(16.35, 6.65, 16.35, 15.3, 4, 'F.Cu', 0.2)] }
  const straight = (x: Board): Board => ({ ...x, tracks: [...x.tracks, T(10, 14.7, 16, 14.7, 3, 'F.Cu', 0.2), T(9.65, 15.3, 16.35, 15.3, 4, 'F.Cu', 0.2)] })
  let led: boolean | undefined; const m = mendPairs(loop, { tracks: new Set(), vias: new Set() }, new Set([3, 4]), () => false, (x, _, l) => { led = l; return straight(x) }, x => x, () => false), len = m.tracks.reduce((s, t) => s + Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y), 0)
  ok(led === false && len < 13, `Umwegschleife weicht dem direkten Weg (${len.toFixed(1)} mm statt 44)`)
  ok(mendPairs(m, { tracks: new Set(), vias: new Set() }, new Set([3, 4]), () => false, () => { throw new Error('unnötig') }, x => x, () => false) === m, 'gut geführtes Paar bleibt, wie es ist')
  const r = routeAll(b, opt({ width: n => nr[n].width })), q = routeMetrics(r.board).pairs[0]
  ok(!r.open && Math.max(q.lenP, q.lenN) < 1.45 * 6 && !errors(r.board), `kurze Verbindung bleibt kurz (${q.lenP}/${q.lenN} mm auf 6 mm)`)
  // Auswahl von Netzen: Wird darin ein Paar nachgebessert, zählen offene Verbindungen anderer Netze nicht mit
  const two = { nets: ['', 'USB_DP', 'USB_DN', 'A', 'X', 'E', 'F', 'ETH_TXP', 'ETH_TXN'], copperLayers: ['F.Cu', 'B.Cu'], rules: { diffPairs: [pair, { name: 'ETX', p: 'ETH_TXP', n: 'ETH_TXN', gap: 0.15, width: 0.2 }] } as never }
  const some = mk([fp('J1', smd('1', 6, 14.7, 1, 0.8, 0.3), smd('2', 6, 15.3, 2, 0.8, 0.3)), fp('U1', smd('1', 29.3, 21.8, 2, 0.8, 0.3), smd('2', 29.3, 22.4, 1, 0.8, 0.3)), fp('Q1', smd('1', 3, 3, 3)), fp('Q2', smd('1', 37, 3, 3)), fp('E1', smd('1', 10, 6, 5), smd('2', 10, 19.1, 6), smd('3', 20, 9.1, 6)), fp('E2', smd('1', 22, 21.4, 5), smd('2', 18.4, 13.5, 6)), fp('J2', smd('1', 10.5, 28, 7, 0.3, 0.8), smd('2', 11.1, 28, 8, 0.3, 0.8)), fp('U2', smd('1', 14.7, 2, 7, 0.3, 0.8), smd('2', 15.3, 2, 8, 0.3, 0.8)), fp('X0', smd('1', 10.6, 12.8, 4, 1.2, 1.8)), fp('X1', smd('1', 9.7, 22, 4, 2.2, 0.7))], two, [])
  const pick = routeAll(some, opt({ width: () => 0.2, nets: [1, 2, 5, 6, 7, 8] })), rest = checkLayout(pick.board).airwires.filter(a => a.net !== 3 && a.net !== 4).length
  ok(pick.open === rest && !rest && pick.passes === 1, `Auswahl von Netzen: offen gemeldet wird nur, was dazugehört (${pick.open} offen, ${pick.passes} Durchgang)`)
  // Pads verschieden weit auseinander: der Unterschied ist vorgegeben, kein Riss
  const uneven: Board = { ...b, footprints: [fp('J1', smd('1', 5, 10, 3, 0.4), smd('2', 5, 11, 4, 0.4)), fp('A1', smd('1', 20, 10, 3, 0.4)), fp('A2', smd('1', 30, 11, 4, 0.4))], tracks: [T(5, 10, 20, 10, 3), T(5, 11, 30, 11, 4)] }
  ok(tornPairs(uneven) === 0 && tornPairs({ ...uneven, tracks: [T(5, 10, 5, 2, 3), T(5, 2, 20, 2, 3), T(20, 2, 20, 10, 3), T(5, 11, 30, 11, 4)], footprints: [uneven.footprints[0], uneven.footprints[1], fp('A2', smd('1', 20, 11, 4, 0.4))] }) === 1, 'ungleich weit entfernte Pads gelten nicht als auseinandergerissenes Paar, ein Umweg schon')
}
console.log('Spitze Winkel und Mini-Knicke')
{
  const acute = (b: Board) => routeMetrics(b).acute.value ?? 0, all = (b: Board) => new Set(b.tracks), same = (x: Board) => !checkLayout(x).airwires.length && !errors(x) && on45(x)
  const tee = mk([fp('P1', smd('1', 5, 15, 3)), fp('P2', smd('1', 30, 15, 3)), fp('P3', smd('1', 25, 5, 3))], { tracks: [T(5, 15, 15, 15, 3), T(15, 15, 30, 15, 3), T(25, 5, 15, 15, 3)] }), t1 = blunt(tee, all(tee))
  ok(acute(tee) === 1 && !acute(t1) && same(t1), 'schräge Einmündung kommt senkrecht an')
  const mid = { ...tee, tracks: [T(5, 15, 30, 15, 3), tee.tracks[2]] }, m1 = blunt(mid, all(mid)), slant = (b: Board) => b.tracks.some(t => Math.abs(t.a.x - t.b.x) > 0.1 && Math.abs(t.a.y - t.b.y) > 0.1 && [t.a, t.b].some(p => Math.abs(p.y - 15) < 0.01))
  ok(slant(mid) && !slant(m1) && same(m1) && m1.tracks.length === 4, 'auch mitten auf einer durchgehenden Bahn')
  const fold = mk([fp('P1', smd('1', 5, 15, 3)), fp('P2', smd('1', 5, 5, 3))], { tracks: [T(5, 15, 20, 15, 3), T(20, 15, 10, 5, 3), T(10, 5, 5, 5, 3)] }), f1 = blunt(fold, all(fold))
  ok(acute(fold) === 1 && !acute(f1) && same(f1), 'spitz gefaltete Bahn wird stumpf')
  const tiny = mk([fp('P1', smd('1', 5, 5, 3)), fp('P2', smd('1', 20, 20, 3))], { tracks: [T(5, 5, 19.9, 5, 3), T(19.9, 5, 20, 5.1, 3), T(20, 5.1, 20, 20, 3)] }), m = blunt(tiny, all(tiny)), short = (b: Board) => Math.min(...b.tracks.map(t => Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y)))
  ok(short(tiny) < 0.15 && short(m) > 0.6 && same(m), 'winzige Schräge an der Ecke wird größer')
  const near = mk([fp('P1', smd('1', 5, 5, 3)), fp('P2', smd('1', 6, 20, 3))], { tracks: [T(5, 5, 5.9, 5, 3), T(5.9, 5, 6, 5.1, 3), T(6, 5.1, 6, 20, 3)] }), n1 = blunt(near, all(near)), inPad = (p: Vec2) => Math.abs(p.x - 5) < 0.5 && Math.abs(p.y - 5) < 0.5
  ok(n1 !== near && same(n1) && !n1.tracks.some(t => inPad(t.a) !== inPad(t.b) && Math.abs(t.a.x - t.b.x) > 0.01 && Math.abs(t.a.y - t.b.y) > 0.01), 'dabei verlässt keine Bahn ihr Pad schräg')
  const tight = { ...tee, footprints: [...tee.footprints, fp('X', smd('1', 16.2, 14.3, 4, 0.5))] }
  ok(errors(blunt(tight, all(tight))) <= errors(tight), 'neben fremdem Kupfer kein neuer Fehler')
  ok(blunt(tee, new Set()) === tee, 'vorhandene Bahnen bleiben')
}
console.log('Antennenleitungen')
{
  const nets = ['', 'GND', '3V3', 'RF_OUT', 'ANT', 'C', 'RF_TX_EN'], b = mk([fp('U1', smd('1', 5, 15, 3, 0.5)), fp('C1', smd('1', 12, 15, 3, 0.5), smd('2', 13, 15, 4, 0.5)), fp('ANT1', smd('1', 30, 15, 4, 0.8)), fp('H1', { ...smd('1', 3, 3, 1, 1.6), type: 'thru', shape: 'circle', drill: { d: 1 }, layers: L4 })], { nets, tracks: [T(5, 15, 12, 15, 3), T(13, 15, 30, 15, 4)] }, [['F.Cu', 1], ['In1.Cu', 1], ['B.Cu', 1]])
  ok([...rfNets(b)].sort().join() === '3,4', 'Netze bis zur Antenne erkannt, die Steuerleitung daneben nicht')
  const named = (net: string, cls?: string) => { const x = mk([fp('U1', smd('1', 5, 15, 3, 0.5)), fp('U2', smd('1', 30, 15, 3, 0.5))], { nets: ['', 'GND', '3V3', net], rules: cls ? { classes: [{ name: cls, nets: [net] }] } as never : undefined }); return rfNets(x).has(3) }
  ok(['Antenne', 'Antenna', '50 Ohm', 'ANT', 'RF', 'HF-Signale', 'RFpfad'].every(c => named('FUNK1', c)) && ['ANTENNA', 'ANTENNE', 'LNA_IN'].every(n => named(n)) && !named('FUNK1', 'Signale') && !named('RF_EN') && !named('3V3_RF'), 'HF-Klassen und Namen wie in der Prüfung, Steuerleitung und Versorgung nicht')
  const f = fence(b, new Set([4]), VIA), g = f.vias.filter(v => v.net === 1), sides = [1, -1].map(s => g.filter(v => (v.at.y - 15) * s > 0).length)
  ok(sides.every(n => n >= 5) && g.every(v => Math.abs(v.at.y - 15) >= 0.125 + 0.5 + 0.3 - 0.01) && !errors(f), `Massezaun auf beiden Seiten mit Abstand (${sides.join(' und ')} Vias)`)
  ok(fence({ ...b, zones: [], pours: [] }, new Set([4]), VIA).vias.length === 0, 'ohne Masseflächen kein Zaun')
  // Signal, das ohne Wunschabstand dicht neben der Antennenleitung liefe
  const c = mk([fp('U1', smd('1', 5, 15, 4, 0.5)), fp('ANT1', smd('1', 35, 15, 4, 0.5)), fp('R1', smd('1', 5, 16, 5, 0.4)), fp('R2', smd('1', 35, 16, 5, 0.4))], { nets }), r = routeAll(c, opt({ width: () => 0.3 }))
  let near = 0; for (const t of r.board.tracks.filter(t => t.net === 4)) for (let x = Math.min(t.a.x, t.b.x); x <= Math.max(t.a.x, t.b.x); x += 0.25) if (x > 9 && x < 31) for (const q of r.board.tracks.filter(q => q.net === 5 && q.layer === t.layer)) if (x >= Math.min(q.a.x, q.b.x) && x <= Math.max(q.a.x, q.b.x) && Math.abs(q.a.y - q.b.y) < 0.01 && Math.abs(t.a.y - t.b.y) < 0.01 && Math.abs(q.a.y - t.a.y) - 0.3 < 0.55) near++
  ok(!r.open && !near && !errors(r.board), 'der Nachbar läuft mit rund doppelter Bahnbreite Abstand')
}
console.log(failed ? `\n${failed} fehlgeschlagen` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
