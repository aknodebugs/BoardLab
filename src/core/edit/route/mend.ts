// Schlecht geführte Paare nachbessern: Die beiden Leitungen lösen und gemeinsam neu verlegen, alles andere bleibt liegen – das
// spart einen ganzen weiteren Durchgang. Reicht das nicht, weichen auch die Signale auf dem direkten Weg. Übernommen wird nur, was
// die Paare insgesamt besser führt und nichts zusätzlich offen lässt. Länge kostet: Ein Umweg nur fürs Nebeneinander lohnt nicht.
import type { Board, Track, Via } from '../../model'
import { arcPoints, distToSegment } from '../../geom'
import { pairRun, routeMetrics } from '../../quality/routeMetrics'
import { direct } from '../../quality/common'
import { checkLayout, segSeg } from '../copper'

/** So nah (mm) am direkten Weg liegende Signale weichen in den weiteren Versuchen, im letzten auch andere Paare (Richtwerte) */
const REACH = [0, 0.8, 2]
/** Höchstens so viele Paare je Lauf, ab diesem Mangel, und so viel besser muss es werden (Richtwerte; 1 = Paar läuft gar nicht zusammen) */
const MOST = 3, WEAK = 0.35, GAIN = 0.1
/** Ab diesem Vielfachen des kürzesten Wegs zählt ein Paar als Umweg (Richtwert) */
export const FAR = 1.45

/** Mangel je schnellem Paar: Nebeneinander, Vias und Längen ungleich (den Umweg zählt far); cost dazu Länge, Vias und Umweg */
const rate = (b: Board, nets: ReadonlySet<number>) => routeMetrics(b).pairs.flatMap(x => {
  const p = b.nets.indexOf(x.p), n = b.nets.indexOf(x.n); if (!x.fast || !nets.has(p) || !nets.has(n)) return []
  const bad = 1 - pairRun({ ...x, detour: undefined }) + 0.05 * Math.abs(x.viasP - x.viasN) + 0.04 * x.skew; const far = Math.max(0, x.lenP / (direct(b, p) || 1) - FAR, x.lenN / (direct(b, n) || 1) - FAR)
  return [{ p, n, bad, /** Umweg: gemeinsam im Bogen geführt, obwohl es kürzer ginge */ loop: far > 0, cost: bad + 0.02 * Math.max(x.lenP, x.lenN) + 0.06 * (x.viasP + x.viasN) + 0.5 * far }]
})
export function mendPairs(board: Board, keep: { tracks: Set<Track>; vias: Set<Via> }, nets: ReadonlySet<number>, movable: (n: number, far: boolean) => boolean, route: (b: Board, nets: number[], led: boolean) => Board, fill: (b: Board) => Board, stop: () => boolean): Board {
  const l = rate(board, nets).filter(x => x.bad > WEAK || x.loop).sort((x, y) => y.bad - x.bad).slice(0, MOST); if (!l.length) return board
  const sum = (b: Board) => rate(b, nets).reduce((s, x) => s + x.cost, 0), open = checkLayout(board).airwires.length; let b = board, now = sum(b)
  for (const x of l) {
    for (const r of x.bad > WEAK ? REACH : [0]) {
      if (stop()) return b
      const go = new Set([x.p, x.n]), bare = without(b, go, keep), far = r === REACH[REACH.length - 1]
      if (r) {
        const ways = checkLayout(bare).airwires.filter(a => go.has(a.net))
        for (const t of b.tracks) if (movable(t.net, far) && !keep.tracks.has(t) && (t.m ? arcPoints(t.a, t.m, t.b, 0.1) : [t.a, t.b]).some((p, k, q) => k && ways.some(a => segSeg(a.a, a.b, q[k - 1], p).d < r + t.w / 2))) go.add(t.net)
        for (const v of b.vias) if (movable(v.net, far) && !keep.vias.has(v) && ways.some(a => distToSegment(v.at, a.a, a.b) < r + v.d / 2)) go.add(v.net)
        if (go.size === 2) continue
      }
      // gut gekoppelt, aber mit Umweg: jede Leitung für sich
      const raw = route(r ? without(b, go, keep) : bare, [...go], x.bad > WEAK), s = sum(raw); if (s >= now - GAIN) continue
      // Flächen füllen dauert am längsten: nur, wenn die Führung schon besser ist
      const next = fill(raw); if (checkLayout(next).airwires.length <= open) { b = next; now = s; break }
    }
  }
  return b
}
const without = (b: Board, nets: ReadonlySet<number>, keep: { tracks: Set<Track>; vias: Set<Via> }): Board => ({ ...b, tracks: b.tracks.filter(t => !nets.has(t.net) || keep.tracks.has(t)), vias: b.vias.filter(v => !nets.has(v.net) || keep.vias.has(v)), edited: true })
