// Letzte offene Verbindungen: alles, was rund um die Lücke liegt, gemeinsam lösen und noch einmal aushandeln – erst eng um die
// Stelle, dann weiter. Der Rest der Platine bleibt liegen. Übernommen wird nur, was weniger offen lässt.
import type { Board, Track, Via } from '../../model'
import { arcPoints, distToSegment } from '../../geom'
import { checkLayout, segSeg } from '../copper'

const REACH = [2.5, 5, 9]
/** Höchstens so viele Lücken lohnen das Nachfassen; bei mehr ist die Platine insgesamt zu eng */
const MOST = 4

export function untangle(board: Board, keep: { tracks: Set<Track>; vias: Set<Via> }, only: (n: number) => boolean, movable: (n: number) => boolean, route: (b: Board, nets: number[]) => Board, stop: () => boolean): Board {
  const gaps = (x: Board) => checkLayout(x).airwires.filter(a => only(a.net))
  let b = board, open = gaps(b); if (!open.length || open.length > MOST) return b
  for (let i = 0; i < open.length;) {
    let done = false
    for (const r of REACH) {
      if (stop()) return b
      const g = open[i], nets = new Set([g.net])
      for (const t of b.tracks) if (movable(t.net) && !keep.tracks.has(t) && (t.m ? arcPoints(t.a, t.m, t.b, 0.1) : [t.a, t.b]).some((p, k, q) => k && segSeg(g.a, g.b, q[k - 1], p).d < r + t.w / 2)) nets.add(t.net)
      for (const v of b.vias) if (movable(v.net) && !keep.vias.has(v) && distToSegment(v.at, g.a, g.b) < r + v.d / 2) nets.add(v.net)
      const base: Board = { ...b, tracks: b.tracks.filter(t => !nets.has(t.net) || keep.tracks.has(t)), vias: b.vias.filter(v => !nets.has(v.net) || keep.vias.has(v)), edited: true }
      const x = route(base, [...nets]), left = gaps(x)
      if (left.length < open.length) { b = x; open = left; done = true; break }
    }
    if (!done) i++; else i = 0
  }
  return b
}
