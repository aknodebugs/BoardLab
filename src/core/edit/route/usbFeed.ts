// USB-C-Buchse mit hohem Strom: VBUS liegt links und rechts der Datenpads. Sucht der Router dafür eine Bahn in Sollbreite, läuft sie
// unter der Metallschale durch oder nimmt dem Datenpaar den Platz vor der Reihe. Deshalb wird die Verbindung vorab gelegt: je Seite ein
// kurzes Stück gerade aus dem Pad auf ein Via, auf der Gegenseite eine breite Brücke quer hinter der Reihe. Oben bleibt dem Paar der Weg frei.
import type { Board, Track, Vec2, Via } from '../../model'
import { distToSegment, padOutline, pointInPoly } from '../../geom'
import { rulesOf } from '../../rules'
import { Clearance } from './clear'
import { shellAreas } from '../shell'

/** Ab dieser Sollbreite (mm) kommt die Bahn nicht mehr neben dem Paar aus der Pad-Reihe heraus (Richtwert) */
const FEED = 0.6
/** Je Seite fließt nur die Hälfte: kleinere Vias, damit CC und Paar daneben herauskommen (Bohrung trägt nach IPC-2221 bei 10 K rund 1,5 A, Richtwert) */
const VIAS = [{ d: 0.7, drill: 0.4 }, { d: 0.6, drill: 0.3 }]
export function usbFeed(board: Board, nets: number[], width: (net: number) => number, least: { d: number; drill: number }): Board {
  const tracks: Track[] = [], vias: Via[] = [], gap = rulesOf(board).clearance
  // auch ohne eine Bahn gibt es Rand, Ausschnitte, Sperrflächen, Bohrungen und Vias; Gesetztes kommt dazu
  const cl = new Clearance(board), put = (ts: Track[], vs: Via[]) => { for (const t of ts) { tracks.push(t); cl.addTrack(t) } for (const v of vs) { vias.push(v); cl.addVia(v) } }
  for (const s of shellAreas(board)) for (const n of nets) {
    if (!s.nets.has(n) || width(n) < FEED - 1e-6 || board.copperLayers.length < 2) continue
    const f = board.footprints.find(f => f.ref === s.ref)!, far = s.layer === 'F.Cu' ? 'B.Cu' : 'F.Cu'
    const row = f.pads.filter(p => p.type === 'smd' && p.net > 0 && Math.min(p.size.x, p.size.y) < 0.7), at = (q: Vec2[]): Vec2 => ({ x: q.reduce((v, p) => v + p.x, 0) / q.length, y: q.reduce((v, p) => v + p.y, 0) / q.length })
    // aus der Reihe hinaus: von der Mitte der Schale weg
    const c = at(row.map(p => p.at)), m = at(s.poly), flat = Math.abs(c.x - m.x) < Math.abs(c.y - m.y), out = flat ? { x: 0, y: Math.sign(c.y - m.y) } : { x: Math.sign(c.x - m.x), y: 0 }
    const own: typeof row = []; for (const p of row) if (p.net === n && !own.some(q => Math.hypot(q.at.x - p.at.x, q.at.y - p.at.y) < 0.3)) own.push(p)
    if (own.length !== 2) continue
    // beim Neuverlegen einzelner Netze liegt schon fremdes Kupfer da; ist VBUS an der Buchse noch angeschlossen, bleibt es dabei
    if (board.tracks.some(t => t.net === n && own.some(p => [t.a, t.b].some(e => Math.hypot(e.x - p.at.x, e.y - p.at.y) < 1)))) continue
    const foreign = board.footprints.flatMap(g => g.pads.filter(p => p.net !== n && Math.hypot(p.at.x - c.x, p.at.y - c.y) < 12).map(p => ({ p, o: padOutline(p) })))
    const clear = (a: Vec2, b: Vec2, half: number, layer: string) => cl.free(layer, a, b, 2 * half, n) && foreign.every(({ p, o }) => (p.type === 'smd' && !p.layers.includes(layer)) || (!pointInPoly(a.x, a.y, o) && !pointInPoly(b.x, b.y, o) && Math.min(...o.map(q => distToSegment(q, a, b)), ...o.map((q, i) => Math.min(distToSegment(a, q, o[(i + 1) % o.length]), distToSegment(b, q, o[(i + 1) % o.length])))) >= half + gap - 1e-6))
    for (const v of [...VIAS.filter(v => v.d > least.d), least]) {
    // so weit vor dem Pad, dass das Via frei vom Pad bleibt und beide auf einer Linie liegen
    const reach = Math.max(...own.flatMap(p => padOutline(p).map(q => q.x * out.x + q.y * out.y))) + v.d / 2 + 0.1
    const ends = own.map(p => flat ? { x: p.at.x, y: reach * out.y } : { x: reach * out.x, y: p.at.y }), w = Math.min(...own.flatMap(p => [p.size.x, p.size.y]))
    if (!ends.every((e, i) => cl.viaFree(e, v.d, v.drill, n) && clear(e, e, v.d / 2, s.layer) && clear(e, e, v.d / 2, far) && clear(own[i].at, e, w / 2, s.layer)) || !clear(ends[0], ends[1], width(n) / 2, far)) continue
    put([...ends.map((e, i) => ({ layer: s.layer, a: { ...own[i].at }, b: e, w, net: n })), { layer: far, a: ends[0], b: ends[1], w: width(n), net: n }], ends.map(e => ({ at: e, d: v.d, drill: v.drill, net: n })))
    // Schutzbaustein hinter der Buchse: sein VBUS-Pin liegt zwischen den beiden Datenpins und käme oben nur quer durch das Paar heran
    for (const g of board.footprints) {
      if (g === f || g.pads.length < 5 || g.pads.length > 8 || !g.pads.some(p => p.net !== n && row.some(q => q.net === p.net))) continue
      const p = g.pads.find(p => p.net === n && p.type === 'smd' && p.layers.includes(s.layer) && Math.hypot(p.at.x - c.x, p.at.y - c.y) < 6); if (!p) continue
      const mid = at(g.pads.map(p => p.at)), along = flat ? mid.y - p.at.y : mid.x - p.at.x, o = padOutline(p).map(q => (flat ? q.y - p.at.y : q.x - p.at.x) * Math.sign(along)), r = (Math.max(...o) + least.d / 2 + 0.1) * Math.sign(along)
      const e = flat ? { x: p.at.x, y: p.at.y + r } : { x: p.at.x + r, y: p.at.y }, from = flat ? { x: e.x, y: ends[0].y } : { x: ends[0].x, y: e.y }, lo = Math.min(...ends.map(q => flat ? q.x : q.y)), hi = Math.max(...ends.map(q => flat ? q.x : q.y)), k = flat ? e.x : e.y
      if (Math.abs(along) < 0.1 || k < lo || k > hi || !cl.viaFree(e, least.d, least.drill, n) || !clear(e, e, least.d / 2, s.layer) || !clear(p.at, e, Math.min(p.size.x, p.size.y) / 2, s.layer) || !clear(e, from, width(n) / 2, far)) continue
      put([{ layer: s.layer, a: { ...p.at }, b: e, w: Math.min(p.size.x, p.size.y), net: n }, { layer: far, a: from, b: e, w: width(n), net: n }], [{ at: e, d: least.d, drill: least.drill, net: n }])
    }
    break
    }
  }
  return tracks.length ? { ...board, tracks: [...board.tracks, ...tracks], vias: [...board.vias, ...vias] } : board
}
