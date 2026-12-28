// Verlegen und Glätten halten alle Regeln ein: Abstand der Bohrwand, feste Bahnen, Bögen, Klassenbreite, Längen im Paar,
// Bohrabstand beim Vernähen, eigener Abstand eines Pads:  npx tsx tests/verlegenRegeln.ts
import type { Board, Footprint, Pad, Track, Vec2 } from '../src/core/model'
import { defaultRules, rulesOf } from '../src/core/rules'
import { runDrc } from '../src/core/drc'
import { checkLayout } from '../src/core/edit/copper'
import { addTeardrops, stitchVias } from '../src/core/edit/finish'
import { refillZones } from '../src/core/edit/pour'
import { Clearance } from '../src/core/edit/route/clear'
import { neaten, untidy } from '../src/core/edit/route/neat'
import { planPair, routePairs } from '../src/core/edit/route/pair'
import { autoRouteNet } from '../src/core/edit/pathfind'
import { restoreRings } from '../src/core/edit/barrels'
import { routeAll, tornPairs, unrouted, workFor, WORK } from '../src/core/edit/routeAll'
import { negotiate } from '../src/core/edit/route/negotiate'
import { trackLen } from '../src/core/edit/lengths'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { angleOff, drillAxis } from '../src/core/geom'
import { netGraph } from '../src/core/quality/netGraph'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const P = (x: number, y: number): Vec2 => ({ x, y }), near = (a: number, b: number, e = 1e-3) => Math.abs(a - b) <= e
const smd = (num: string, x: number, y: number, net: number, w = 1, h = w, o: Partial<Pad> = {}): Pad => ({ num, type: 'smd', shape: 'rect', at: P(x, y), local: P(0, 0), rot: 0, size: P(w, h), rratio: 0, layers: ['F.Cu', 'F.Mask', 'F.Paste'], net, ...o })
const thru = (num: string, x: number, y: number, net: number, d: number, drill: number, o: Partial<Pad> = {}): Pad => smd(num, x, y, net, d, d, { type: 'thru', shape: 'circle', drill: { d: drill }, layers: ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'], ...o })
const fp = (ref: string, ...pads: Pad[]): Footprint => ({ ref, value: ref, lib: 'T:P', at: { ...pads[0].at }, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false })
const mk = (nets: string[], footprints: Footprint[], tracks: Track[] = [], rules = {}, more: Partial<Board> = {}): Board => { const b: Board = { ...emptyBoard('Test', 40, 30), nets: ['', ...nets], footprints, tracks, ...more }; return { ...b, rules: { ...defaultRules(b), clearanceStd: undefined, ...rules } } }
const T = (ax: number, ay: number, bx: number, by: number, w = 0.3, net = 1, layer = 'F.Cu'): Track => ({ layer, a: P(ax, ay), b: P(bx, by), w, net })
const kinds = (b: Board, k: string) => runDrc(b).violations.filter(v => v.kind === k)
const on45 = (l: Track[]) => l.every(t => t.m || angleOff(t.a, t.b) <= 0.5)

console.log('Bohrwand zu fremder Bahn')
{
  // Ring 0,1 mm und Abstand 0,1 mm: Das Kupfer hält Abstand, die Bohrung nicht (0,28 mm neben Durchsteckpads)
  const b = mk(['A', 'B'], [fp('J1', thru('1', 20, 10, 2, 1.2, 1))], [], { clearance: 0.1, trackWidth: 0.1 }), cl = new Clearance(b)
  ok(!cl.free('F.Cu', P(10, 10.75), P(30, 10.75), 0.2, 1) && cl.free('F.Cu', P(10, 10.89), P(30, 10.89), 0.2, 1) && cl.free('F.Cu', P(10, 10.75), P(30, 10.75), 0.2, 2), 'genaue Prüfung zählt die Bohrung mit, im eigenen Netz nicht')
  let bad = 0
  for (let k = 0; k < 12; k++) {
    const a = T(5, 10, 15, 10, 0.2), m = T(15, 10, 15.15, 10.15, 0.2), c = T(15.15, 10.15, 25, 10.15, 0.2), x = mk(['A', 'B'], [fp('P1', smd('1', 5, 10, 1, 1, 0.9)), fp('P2', smd('1', 25, 10.15, 1, 1, 0.9)), fp('H', thru('1', 20, 10.85 + 0.02 * k, 2, 1.2, 1))], [a, m, c], { clearance: 0.1, trackWidth: 0.1 })
    if (kinds(neaten(x, new Set([a, m, c])), 'holeCu').length > kinds(x, 'holeCu').length) bad++
  }
  ok(!bad, 'Glätten schiebt keine Bahn an ein Loch heran')
  const r = autoRouteNet(mk(['A', 'B'], [fp('P1', smd('1', 14, 10.75, 1, 0.3)), fp('P2', smd('1', 26, 10.75, 1, 0.3)), fp('J1', thru('1', 20, 10, 2, 1.2, 1))], [], { clearance: 0.1, trackWidth: 0.1 }), 1, { w: 0.2, via: { d: 0.6, drill: 0.3 } })
  ok(!r.open && !kinds(r.board, 'holeCu').length, 'auch die Wegsuche geht mit Abstand um die Bohrung herum')
}

console.log('Sperrfläche nur für Bahnen auf Innenlagen')
{
  // Trennung unter Optokopplern: innen weder Bahn noch Fläche, ein Via darf aber hindurch
  const L4 = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], area = [P(5, 5), P(35, 5), P(35, 25), P(5, 25)], cut = (layer: string, bans: string[]) => ({ layer, poly: area, bans }) as unknown as NonNullable<Board['pourCutouts']>[number]
  const b = (cuts: NonNullable<Board['pourCutouts']>) => mk(['A'], [], [], {}, { copperLayers: L4, pourCutouts: cuts }), via = { at: P(20, 15), d: 0.6, drill: 0.3, net: 1 }, inner = b(['In1.Cu', 'In2.Cu'].map(l => cut(l, ['track', 'pour'])))
  ok(new Clearance(inner).viaFree(via.at, 0.6, 0.3, 1) && !new Clearance(inner).free('In1.Cu', P(10, 15), P(30, 15), 0.2, 1) && !kinds({ ...inner, vias: [via] }, 'keepout').length, 'Via erlaubt, Bahn auf der Innenlage nicht – wie in der Regelprüfung')
  ok(!new Clearance(b([cut('*', ['track', 'pour'])])).viaFree(via.at, 0.6, 0.3, 1) && !new Clearance(b([cut('In1.Cu', ['via'])])).viaFree(via.at, 0.6, 0.3, 1), 'gesperrte Vias und Sperren über alle Lagen gelten weiter')
  const wall = mk(['A', 'B'], [fp('P1', smd('1', 8, 15, 1, 0.6)), fp('P2', smd('1', 32, 15, 1, 0.6)), fp('W', smd('1', 20, 15, 2, 0.6, 29))], [], {}, { copperLayers: L4, pourCutouts: ['In1.Cu', 'In2.Cu'].map(l => cut(l, ['track', 'pour'])) }), r = routeAll(wall, { width: () => 0.25, via: { d: 0.6, drill: 0.3 }, engine: 'neu', nets: [1] })
  ok(!r.open && r.board.vias.length >= 2 && !runDrc(r.board).violations.some(v => v.severity === 'error' && v.kind !== 'open'), `mit Vias unter einer Sperre der Innenlagen hindurch verlegt (${r.board.vias.length} Vias)`)
}

console.log('Glätten lässt feste Bahnen in Ruhe')
{
  const A = T(5, 10, 15, 10), M = T(15, 10, 15.2, 10.2), B = T(15.2, 10.2, 25, 10.2), b = mk(['A'], [fp('P1', smd('1', 5, 10, 1)), fp('P2', smd('1', 25, 10.2, 1))], [A, M, B])
  ok(!untidy(neaten(b, new Set([A, M, B]))).length, 'alles neu: der Versatz verschwindet')
  ok(neaten(b, new Set([A, B])) === b, 'Zwischenstück fest: keine zweite Bahn darüber')
  const S = T(20, 10.2, 20, 14), c = mk(['A'], [...b.footprints, fp('P3', smd('1', 20, 14, 1))], [A, M, B, S]), r = neaten(c, new Set([A, M, S]))
  ok(r.tracks.includes(B) && r.tracks.filter(t => near(t.a.y, 10) && near(t.b.y, 10) && Math.max(t.a.x, t.b.x) > 16).length === 0, 'feste Bahn mit Abzweig: nichts läuft daneben her')
}

console.log('Bögen, Klassenbreite, Lagen')
{
  // Versatz, dahinter ein Bogen: Der Bogen darf nicht mit altem Mittelpunkt auf ein neues Ende gezogen werden
  const arc: Track = { ...T(20, 10.2, 22, 12.2), m: P(20 + Math.SQRT2, 10.2 + 2 - Math.SQRT2) }, l = [T(5, 10, 15, 10), T(15, 10, 15.2, 10.2), T(15.2, 10.2, 20, 10.2), arc, T(22, 12.2, 22, 20)]
  const b = mk(['A'], [fp('P1', smd('1', 5, 10, 1)), fp('P2', smd('1', 22, 20, 1))], l), r = neaten(b, new Set(l)), a = r.tracks.filter(t => t.m)
  ok(a.length === 1 && a[0] === arc && !checkLayout(r).airwires.length && on45(r.tracks), 'Bogen bleibt unverändert und angeschlossen')
  const w = [T(5, 10, 15, 10, 0.5), T(15, 10, 15.2, 10.2, 0.5), T(15.2, 10.2, 25, 10.2, 0.5)], c = mk(['A'], [fp('P1', smd('1', 5, 10, 1)), fp('P2', smd('1', 25, 10.2, 1)), fp('P3', smd('1', 15, 10, 1, 0.3))], w, { classes: [{ name: 'S', nets: ['A'], trackWidth: 0.5 }] }), q = neaten(c, new Set(w))
  ok(q !== c && q.tracks.every(t => t.w >= 0.5 - 1e-9), 'nie schmaler, als die Netzklasse verlangt')
  const x = T(5, 10, 15, 10, 0.3, 1, 'User.1'), d = mk(['A'], [], [x, T(15, 10, 15.2, 10.2, 0.3, 1, 'User.1'), T(15.2, 10.2, 25, 10.2, 0.3, 1, 'User.1')]); ok(neaten(d, new Set(d.tracks)) === d, 'Bahnen auf anderen als Kupferlagen bleiben, wie sie sind')
}

console.log('Paare: gleiche Länge geht vor')
{
  // P hat viele kleine Versätze, N keine: Jede Begradigung macht P kürzer
  const up: Track[] = [], y0 = 10; let x = 5, y = y0
  for (let i = 0; i < 6; i++) { const s = i % 2 ? -1 : 1; up.push(T(x, y, x + 4, y, 0.2, 1), T(x + 4, y, x + 4.15, y + 0.15 * s, 0.2, 1)); x += 4.15; y += 0.15 * s } up.push(T(x, y, 31, y, 0.2, 1))
  const dn = [T(5, 10.5, 31, 10.5, 0.2, 2)], b = mk(['USB_DP', 'USB_DM'], [fp('J1', smd('1', 5, 10, 1, 0.3), smd('2', 5, 10.5, 2, 0.3)), fp('U1', smd('1', 31, y, 1, 0.3), smd('2', 31, 10.5, 2, 0.3))], [...up, ...dn])
  const len = (z: Board, n: number) => z.tracks.filter(t => t.net === n).reduce((s, t) => s + trackLen(t), 0), skew = (z: Board) => Math.abs(len(z, 1) - len(z, 2)), r = neaten(b, new Set(b.tracks))
  ok(skew(r) <= Math.max(skew(b), 0.25) + 1e-6, `Längenunterschied ${skew(b).toFixed(2)} → ${skew(r).toFixed(2)} mm`)
}

console.log('Paar verlegen')
{
  const two = (ref: string, xx: number, yy: number, dy: number) => fp(ref, smd('1', xx - 1, yy, 1, 0.6, 1), smd('2', xx + 1, yy + dy, 2, 0.6, 1), smd('3', xx, yy + 5, 3, 0.6))
  const b = mk(['USB_DP', 'USB_DM', 'GND'], [two('J1', 20, 5, 0.2), two('U1', 20, 22, 0)], [], { diffPairs: [{ name: 'USB', p: 'USB_DP', n: 'USB_DM', gap: 0.2, width: 0.25 }] }), r = routePairs(b, { nets: [1, 2], via: { d: 0.6, drill: 0.3 } })
  ok(r.legs.length === 1 && on45(r.board.tracks), `Pads leicht versetzt: nur 0/45/90° (${r.legs[0]?.ok ? 'als Paar verlegt' : r.legs[0]?.why})`)
  const wide = mk(['USB_DP', 'USB_DM', 'GND', 'X'], [two('J1', 20, 5, 0), two('U1', 20, 22, 0), fp('X1', smd('1', 22.2, 13.5, 4, 1.4, 1.4))], [], { diffPairs: [{ name: 'USB', p: 'USB_DP', n: 'USB_DM', gap: 0.2, width: 0.25 }], classes: [{ name: 'Weit', nets: ['USB_DP', 'USB_DM'], clearance: 1, inner: 0.2 }] })
  const q = routePairs(wide, { nets: [1, 2], via: { d: 0.6, drill: 0.3 } }); ok(!!q.legs[0]?.ok && !kinds(q.board, 'clearance').length, 'Abstand der Netzklasse gilt schon bei der Suche nach dem Weg')
  ok(planPair(b, rulesOf(b).diffPairs![0]).pair.gap === 0.2, 'Vorgaben des Paars bleiben')
  // auseinandergerissen: 9 mm Unterschied
  const torn = { ...b, tracks: [T(19, 5, 19, 22, 0.25, 1), T(21, 5.2, 25.5, 5.2, 0.25, 2), T(25.5, 5.2, 25.5, 22, 0.25, 2), T(25.5, 22, 21, 22, 0.25, 2)] }
  ok(tornPairs(torn) === 1 && tornPairs(r.board) === 0 && workFor(b) === WORK, 'auseinandergerissenes Paar zählt als misslungener Versuch, kleine Platine behält den üblichen Aufwand')
}

console.log('Netzklasse über alle Lagen')
{
  let bad = 0, open = 0
  for (let s = 0; s < 6; s++) {
    const b = mk(['A', 'HV', 'C'], [fp('P1', smd('1', 8, 15, 1, 0.8)), fp('P2', smd('1', 32, 15, 1, 0.8)), fp('H1', smd('1', 9.8 + s * 0.15, 15 + s * 0.4, 2, 1, 1, { layers: ['B.Cu', 'B.Mask'] })), fp('H2', smd('1', 20, 12 + s, 2, 1, 1, { layers: ['B.Cu', 'B.Mask'] }))], [], { classes: [{ name: 'HV', nets: ['HV'], clearance: 1.2, allLayers: true }] })
    const r = negotiate(b, { nets: [{ net: 1, w: 0.25, wn: 0.25, via: { d: 0.6, drill: 0.3 }, narrow: 2, viaFactor: 1 }], work: 2e7 })
    const n = (z: Board) => runDrc(z).violations.filter(v => v.severity === 'error' && v.kind === 'clearance').length // die Pads selbst können sich schon zu nah sein
    bad += n(r.board) - n(b); open += r.left.length
  }
  ok(!bad && !open, `keine Bahn zu nah über einem Pad der getrennten Klasse (${bad} Verstöße, ${open} offen)`)
  // Zwei Netze einer Klasse müssen dicht neben den getrennten Pads durchsteigen: Auch die Zellen, die nur einem davon gehören, halten den Abstand
  let seed = 7, vias = 0; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648; bad = open = 0
  for (let s = 0; s < 30; s++) {
    const under = (y: number) => smd('1', 11.3 + rnd() * 1.2, y + rnd() * 2, 3, 1.5, 1, { layers: ['B.Cu', 'B.Mask'] }), end = (ref: string, x: number, y: number, net: number) => fp(ref, smd('1', x, y, net, 1, 0.8))
    const b = mk(['A', 'C', 'HV', 'X'], [end('P1', 8, 12, 1), end('P2', 32, 12, 1), end('Q1', 8, 18, 2), end('Q2', 32, 18, 2), fp('H1', under(11)), fp('H2', under(17))], [T(20, 0.5, 20, 29.5, 0.3, 4)], { classes: [{ name: 'HV', nets: ['HV'], clearance: 2, allLayers: true }] })
    const d = { w: 0.25, wn: 0.25, via: { d: 0.6, drill: 0.3 }, narrow: 2, viaFactor: 1 }, r = negotiate(b, { nets: [{ net: 1, ...d }, { net: 2, ...d }], work: 2e7 }), n = (z: Board) => runDrc(z).violations.filter(v => v.severity === 'error' && v.kind === 'clearance').length
    bad += n(r.board) - n(b); open += r.left.length; vias += r.board.vias.length
  }
  ok(!bad && !open && vias >= 60, `auch keine Vias (${vias} gesetzt, ${bad} Verstöße, ${open} offen)`)
}

console.log('Vernähen und Teardrops')
{
  const box = [P(0.5, 0.5), P(39.5, 0.5), P(39.5, 29.5), P(0.5, 29.5)], pours = ['F.Cu', 'B.Cu'].map(layer => ({ layer, net: 1, outline: box, clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'solid' as const, thermalGap: 0.25, spokeWidth: 0.4, removeIslands: true, priority: 0 }))
  const holes = Array.from({ length: 60 }, (_, i) => fp('J' + i, thru('1', 3 + (i % 10) * 3.7, 3 + Math.floor(i / 10) * 4.7, 1, 1.3, 1))), b = refillZones(mk(['GND'], holes, [], {}, { pours: pours as unknown as Board['pours'] })).board, r = stitchVias(b, { net: 1, pitch: 1.1, d: 0.6, drill: 0.3, stagger: false })
  const gap = Math.min(...r.board.vias.flatMap(v => holes.map(f => { const h = drillAxis(f.pads[0]); return Math.hypot(v.at.x - h.a.x, v.at.y - h.a.y) - h.r - v.drill / 2 })))
  ok(r.added > 50 && gap >= 0.45 - 1e-6 && !kinds(r.board, 'holes').length, `Massevias bleiben ${gap.toFixed(2)} mm von den Bohrungen der Pads weg (verlangt 0,45)`)
  const t = (o: Partial<Pad>) => addTeardrops(mk(['A', 'B'], [fp('P1', smd('1', 10, 10, 1, 2)), fp('P2', smd('1', 12.2, 11.1, 2, 0.6, 0.6, o))], [T(10, 10, 20, 10, 0.3)])), free = t({}), own = t({ clearance: 0.6 })
  ok(free.added > own.added && !kinds(own.board, 'clearance').length, `eigener Abstand eines Pads gilt auch für Teardrops (${free.added} → ${own.added})`)
}

console.log('Schon verlegt? und Ringe')
{
  const pour = { layer: 'B.Cu', net: 1, outline: [P(0.5, 0.5), P(39.5, 0.5), P(39.5, 29.5), P(0.5, 29.5)], clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'relief', thermalGap: 0.25, spokeWidth: 0.4, removeIslands: true, priority: 0 }, more = { pours: [pour] as unknown as Board['pours'], vias: [{ at: P(35, 25), d: 0.6, drill: 0.3, net: 1 }] }
  ok(unrouted(mk(['GND', 'S'], [fp('J1', thru('1', 5, 5, 1, 1.6, 0.8), thru('2', 8, 5, 2, 1.6, 0.8)), fp('J2', thru('1', 25, 5, 1, 1.6, 0.8), thru('2', 28, 5, 2, 1.6, 0.8))], [], {}, more)), 'Platine nur mit Durchsteckteilen: ein Masse-Via macht sie nicht zu einer verlegten')
  const v = { at: P(15, 15), d: 0.6, drill: 0.3, net: 1, bare: ['B.Cu'] }, ring = (o: Partial<Board>) => restoreRings(mk(['GND', 'S'], [], [], {}, { pours: [pour] as unknown as Board['pours'], vias: [v], ...o })).vias[0].bare === undefined
  const base = emptyBoard('x', 40, 30).outline
  ok(ring({}) && !ring({ outline: [...base, [P(10, 10), P(20, 10), P(20, 20), P(10, 20)]] }) && !ring({ vias: [{ ...v, at: P(60, 15) }], pours: [{ ...pour, outline: [P(-50, -50), P(90, -50), P(90, 90), P(-50, 90)] }] as unknown as Board['pours'] }), 'Ring kommt nicht zurück, wo gar keine Platine ist')
  ok(!ring({ tracks: [T(5, 15.4, 25, 15.4, 0.2, 2, 'B.Cu')] }) && ring({ tracks: [T(5, 17, 25, 17, 0.2, 2, 'B.Cu')] }), 'und nicht in eine fremde Bahn hinein')
  const L4 = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], pad = smd('1', 5, 5, 1, 2), g = (span?: [string, string]) => { const b = mk(['A'], [fp('U1', pad)], [], {}, { copperLayers: L4, vias: [{ at: P(5, 5), d: 0.6, drill: 0.3, net: 1, ...(span ? { span } : {}) }] }); return netGraph(b, [], b.vias, [{ p: pad, f: b.footprints[0], poly: [P(4, 4), P(6, 4), P(6, 6), P(4, 6)], layers: new Set(['F.Cu']) }] as unknown as Parameters<typeof netGraph>[3]).edges.length }
  ok(g() === 1 && g(['In1.Cu', 'In2.Cu']) === 0, 'verdecktes Via unter einem Pad ist nicht mit ihm verbunden')
}
console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen bestanden'); process.exit(failed ? 1 : 0)
