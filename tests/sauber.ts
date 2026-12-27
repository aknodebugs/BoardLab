// Saubere Führung: Pads durch die Mitte verlassen, kein Versatz unter Bahnbreite, breite Bahn gerade an kleinen Pads vorbei, Paare
// spiegelbildlich – gefunden (untidy), behoben (neaten) und nach dem Verlegen nicht mehr da.  Start: npx tsx tests/sauber.ts
import { checkLayout } from '../src/core/edit/copper'
import { refillZones } from '../src/core/edit/pour'
import { routeAll, unrouted } from '../src/core/edit/routeAll'
import { neaten, untidy } from '../src/core/edit/route/neat'
import { routePairs } from '../src/core/edit/route/pair'
import { runDrc } from '../src/core/drc'
import { rulesOf } from '../src/core/rules'
import type { Board, Pour, Track, Vec2 } from '../src/core/model'
import { Mini, type PadSpec } from './fixtures/miniBoard'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number, e = 0.02) => Math.abs(a - b) < e
const V = (x: number, y: number): Vec2 => ({ x, y })
const lay = (b: Board, net: number, w: number, ...p: [number, number][]): Track[] => p.slice(1).map((q, i) => ({ layer: 'F.Cu', a: V(...p[i]), b: V(...q), w, net }))
const all = (b: Board) => new Set(b.tracks), errs = (b: Board) => runDrc(b).violations.filter(v => v.severity === 'error').length, kinds = (b: Board) => untidy(b).map(u => u.kind).join()
const pad1 = (net: string, w: number, h: number): PadSpec[] => [{ n: '1', x: 0, y: 0, w, h, net }]

console.log('Bahn streift die Padkante')
{
  const m = new Mini(40, 40); m.part('BT1', V(10, 30), pad1('BAT', 2.3, 4.5)).part('U1', V(20, 10), pad1('BAT', 1, 1)); const n = m.net('BAT')
  const b: Board = { ...m.board, tracks: lay(m.board, n, 0.25, [10, 30], [10.6, 30], [11.15, 29.45], [11.15, 18.85], [20, 10]) }
  ok(kinds(b) === 'edge' && untidy(b)[0].refs[0] === 'BT1', 'gefunden, mit Bauteil'); const c = neaten(b, all(b))
  const out = c.tracks.filter(t => (t.a.y - 27.75) * (t.b.y - 27.75) < 0); ok(!untidy(c).length && out.length === 1 && near(out[0].a.x, 10) && near(out[0].b.x, 10), 'danach verlässt sie das Pad in der Mitte')
  ok(!checkLayout(c).airwires.length && c.tracks.every(t => { const x = Math.abs(t.a.x - t.b.x), y = Math.abs(t.a.y - t.b.y); return x < 2e-3 || y < 2e-3 || near(x, y, 2e-3) }), 'verbunden, nur 0/45/90°')
  ok(neaten(b, new Set()) === b, 'fremde Bahnen bleiben, wie sie sind')
}

console.log('Breite Bahn über kleine Pads')
{
  const m = new Mini(60, 40); m.two('R4', 20, 20, '3V3', 'A').part('U1', V(8, 8), pad1('3V3', 2, 2)).part('U2', V(26.2, 27.2), pad1('3V3', 2, 2)); const n = m.net('3V3')
  const b: Board = { ...m.board, tracks: [...lay(m.board, n, 1, [8, 8], [18.5, 18.5]), ...lay(m.board, n, 0.5, [18.5, 18.5], [19.2, 18.5], [19.2, 20.2]), ...lay(m.board, n, 1, [19.2, 20.2], [26.2, 27.2])] }
  const before = untidy(b).length, c = neaten(b, all(b)); ok(before > 0 && !untidy(c).length, `Versatz weg (${before} → ${untidy(c).length})`)
  const wide = c.tracks.filter(t => t.w > 0.9); ok(new Set(wide.map(t => (t.a.y - t.a.x).toFixed(2))).size === 1, 'die breite Bahn läuft in einer Flucht')
  ok(checkLayout(c).airwires.filter(x => x.net === n).length === checkLayout(b).airwires.filter(x => x.net === n).length, 'das Pad am Weg bleibt angeschlossen')
}

console.log('Kein Platz: bleibt und wird gemeldet')
{
  const m = new Mini(40, 40); m.part('J1', V(10, 10), pad1('S', 1, 1)).part('J2', V(10.3, 30), pad1('S', 1, 1)).part('X1', V(10.75, 14), pad1('A', 0.6, 6)).part('X2', V(9.25, 26), pad1('B', 0.6, 6)); const n = m.net('S')
  const b: Board = { ...m.board, tracks: lay(m.board, n, 0.4, [10, 10], [10, 19], [10.2, 19.2], [10.2, 29.9], [10.3, 30]) }, c = neaten(b, all(b))
  ok(errs(c) <= errs(b), 'kein neuer Regelfehler'); ok(!checkLayout(c).airwires.some(a => a.net === n), 'verbunden')
}

console.log('Paare')
{
  const m = new Mini(40, 40), two = (ref: string, x: number, y: number, d: number, w: number) => m.part(ref, V(x, y), [{ n: '1', x: -d, y: 0, w, h: 1, net: 'USB_DP' }, { n: '2', x: d, y: 0, w, h: 1, net: 'USB_DN' }, { n: '3', x: 0, y: ref === 'D1' ? -3 : 3, w: 0.6, h: 0.6, net: '' }])
  two('D1', 20, 10, 0.95, 0.6); two('J1', 20.15, 20, 1.75, 1.6); const p = m.net('USB_DP'), q = m.net('USB_DN')
  const b0: Board = { ...m.board, rules: { ...rulesOf(m.board), diffPairs: [{ name: 'USB', p: 'USB_DP', n: 'USB_DN', gap: 0.2, width: 0.3 }] } }, r = routePairs(b0, { nets: [p, q], via: { d: 0.6, drill: 0.3 } }), len = (n: number) => r.board.tracks.filter(t => t.net === n).reduce((s, t) => s + Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y), 0)
  ok(r.legs.length === 1 && r.legs[0].ok, 'als Paar verlegt'); ok(!untidy(r.board).length, 'Anschlüsse 0,15 mm versetzt: Das Paar läuft trotzdem in einer Flucht')
  const mids = [p, q].map(n => new Set(r.board.tracks.filter(t => t.net === n && near(t.a.x, t.b.x, 1e-3) && Math.abs(t.a.y - t.b.y) > 3).map(t => t.a.x.toFixed(2)))); ok(mids.every(s => s.size === 1) && Math.abs(len(p) - len(q)) < 0.2, `je eine gerade Mitte, ${Math.abs(len(p) - len(q)).toFixed(2)} mm Längenunterschied`)
  const bend = (k: number): Board => ({ ...b0, tracks: [...lay(b0, p, 0.2, [19.05, 10], [19.05, 12], [19.2, 12.15], [19.2, 17], [18.4, 17.8], [18.4, 20]), ...lay(b0, q, 0.2, [20.95, 10], [20.95, 12], [20.95 + k * 0.15, 12.15], [20.95 + k * 0.15, 17], [21.9, 17 + 0.95 - k * 0.15], [21.9, 20])] })
  ok(!untidy(bend(-1)).some(u => u.at.y < 13), 'spiegelbildlich zusammen: nötiger Übergang, keine Meldung'); ok(untidy(bend(1)).filter(u => u.at.y < 13).length === 2, 'beide zur selben Seite: unnötiger Versatz, wird gemeldet')
}

console.log('Bahn vorab von Hand')
{
  const m = new Mini(40, 30); for (let i = 0; i < 6; i++) m.two('R' + i, 8 + 5 * i, 8, 'S' + i, 'GND').two('C' + i, 8 + 5 * i, 20, 'S' + i, 'GND')
  const g = m.net('GND'), o = [V(0.5, 0.5), V(39.5, 0.5), V(39.5, 29.5), V(0.5, 29.5)], pours = ['F.Cu', 'B.Cu'].map((layer): Pour => ({ layer, net: g, outline: o, clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'relief', thermalGap: 0.25, spokeWidth: 0.4, removeIslands: true, priority: 0 }) as Pour)
  const s0 = m.net('S0'), A = m.board.footprints.filter(f => /^[RC]0$/.test(f.ref)).map(f => f.pads.find(p => p.net === s0)!.at), b = refillZones({ ...m.board, pours, tracks: lay(m.board, s0, 0.3, [A[0].x, A[0].y], [A[1].x, A[1].y]) }).board
  const gp = b.footprints.flatMap(f => f.pads.filter(p => p.net === g)).map(p => ({ at: { ...p.at }, d: 0.6, drill: 0.3, net: g })) as Board['vias']
  ok(unrouted(b) && unrouted({ ...b, vias: gp.slice(0, 2) }) && !unrouted({ ...b, vias: gp }), 'eine einzelne Bahn oder zwei Masse-Vias machen die Platine nicht zu einer verlegten; angebundene Masse schon')
  const two = routeAll({ ...b, vias: gp.slice(0, 2) }, { width: () => 0.25, via: { d: 0.6, drill: 0.3 }, engine: 'neu' }); ok(!two.open && two.fanout >= 10, `mit Vias vorab werden die übrigen Masse-Pads angebunden (${two.fanout})`)
  const r = routeAll(b, { width: () => 0.25, via: { d: 0.6, drill: 0.3 }, engine: 'neu' }); ok(!r.open && r.fanout >= 12 && r.board.tracks.some(t => t.net === s0), `Masse trotzdem angebunden (${r.fanout} Pads)`)
  ok(!untidy(r.board).length && !errs(r.board), 'fertig verlegt ohne unsaubere Stelle und ohne Regelfehler')
}
console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
