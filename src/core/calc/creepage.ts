// Kriechstrecken: kürzester Weg auf der Oberfläche der Platine zwischen zwei Kupferteilen. Eine Fräsung unterbricht den Weg,
// wenn sie breit genug ist (IEC 60664-1: ab 1 mm bei Verschmutzungsgrad 2) – dann führt er um ihr Ende herum oder über die
// Platinenkante auf die andere Seite. Schmalere Schlitze zählen nicht: über sie wird gerade hinweg gemessen.
import type { Board, Vec2 } from '../model'
import { arcPoints, clipAreas, distToSegment, drillOutline, evenOdd, offsetLoops, uniteAreas } from '../geom'
import { boardOutline } from '../contour'
import type { Owner } from '../edit/copper'

/** Kante eines Kupferteils: Strecke mit halber Breite r */
export interface Prim { a: Vec2; b: Vec2; r: number }

/** Kanten eines Kupferteils aus der Kupferanalyse */
export function primsOf(board: Board, o: Owner): Prim[] {
  if (o.segs) return o.segs
  if (o.kind === 'track') { const t = board.tracks[o.i], p = t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]; return p.slice(1).map((b, k) => ({ a: p[k], b, r: t.w / 2 })) }
  if (o.kind === 'via') { const v = board.vias[o.i]; return [{ a: v.at, b: v.at, r: v.d / 2 }] }
  return [o.poly ?? [], ...(o.holes ?? [])].flatMap(l => l.map((b, k) => ({ a: l[(k + l.length - 1) % l.length], b, r: 0 })))
}

const near = (p: Vec2, a: Vec2, b: Vec2): Vec2 => {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy
  const t = l < 1e-18 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l))
  return { x: a.x + dx * t, y: a.y + dy * t }
}
const cross = (o: Vec2, a: Vec2, b: Vec2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
const cuts = (a: Vec2, b: Vec2, c: Vec2, d: Vec2) => { const p = cross(c, d, a), q = cross(c, d, b), r = cross(a, b, c), s = cross(a, b, d); return ((p > 0 && q < 0) || (p < 0 && q > 0)) && ((r > 0 && s < 0) || (r < 0 && s > 0)) }
/** Führt der Weg a–b über die Wand c–d? Eine Ecke gehört zu genau einer ihrer Kanten, sonst liefe ein Weg mitten durch zwei Ecken einer Bohrung hindurch. */
const passes = (a: Vec2, b: Vec2, c: Vec2, d: Vec2) => { const p = cross(c, d, a), q = cross(c, d, b); return ((p > 0 && q < 0) || (p < 0 && q > 0)) && cross(a, b, c) >= 0 !== cross(a, b, d) >= 0 }
/** nächste Punkte zweier Strecken */
function closest(p: Prim, q: Prim): { d: number; a: Vec2; b: Vec2 } {
  if (cuts(p.a, p.b, q.a, q.b)) return { d: 0, a: p.a, b: p.a }
  let best = { d: Infinity, a: p.a, b: q.a }
  const take = (a: Vec2, b: Vec2) => { const d = Math.hypot(a.x - b.x, a.y - b.y); if (d < best.d) best = { d, a, b } }
  take(p.a, near(p.a, q.a, q.b)); take(p.b, near(p.b, q.a, q.b)); take(near(q.a, p.a, p.b), q.a); take(near(q.b, p.a, p.b), q.b)
  return best
}
/** Engste Stelle zweier Kupferteile: Abstand Kante zu Kante und die beiden Punkte auf den Kanten */
export function closestPoints(A: Prim[], B: Prim[]): { d: number; a: Vec2; b: Vec2 } {
  let best = { d: Infinity, a: A[0]?.a ?? { x: 0, y: 0 }, b: B[0]?.a ?? { x: 0, y: 0 } }
  for (const p of A) for (const q of B) { const c = closest(p, q), d = Math.max(0, c.d - p.r - q.r); if (d < best.d) best = { d, a: rim(c.a, c.b, p.r), b: rim(c.b, c.a, q.r) } }
  return best
}
/** Punkt auf dem Rand des Kupfers statt auf der Bahnmitte */
const rim = (from: Vec2, to: Vec2, r: number): Vec2 => { const d = Math.hypot(to.x - from.x, to.y - from.y); return d <= r || d < 1e-9 ? from : { x: from.x + (to.x - from.x) * r / d, y: from.y + (to.y - from.y) * r / d } }
const boxOf = (ps: Prim[]) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const { a, b, r } of ps) { x0 = Math.min(x0, a.x - r, b.x - r); y0 = Math.min(y0, a.y - r, b.y - r); x1 = Math.max(x1, a.x + r, b.x + r); y1 = Math.max(y1, a.y + r, b.y + r) } return [x0, y0, x1, y1] as const }
const boxDist = (p: Vec2, b: readonly number[]) => Math.hypot(Math.max(0, b[0] - p.x, p.x - b[2]), Math.max(0, b[1] - p.y, p.y - b[3]))

const flat = (areas: { outer: Vec2[]; holes: Vec2[][] }[]) => areas.flatMap(a => [a.outer, ...a.holes])
/** Unbeschichtete Bohrungen und Langlöcher ab einer Breite */
const bores = (board: Board, min = 0, n = 24) => board.footprints.flatMap(f => f.pads.filter(p => p.type === 'np_thru' && p.drill && Math.min(p.drill.d, p.drill.w ?? p.drill.d) >= min - 1e-6 && p.drill.d > 0).map(p => drillOutline(p, 0, n)))

/** Oberfläche der Platine mit allem, was einen Kriechweg unterbricht: Rand, Ausschnitte und unbeschichtete Bohrungen ab minWidth. */
export class Surface {
  /** Ecken, um die ein Weg herumführen kann */
  private nodes: Vec2[] = []
  /** Kanten der Hindernisse, um einen Hauch verkleinert: Wege entlang der Kante gelten als frei */
  private walls: [Vec2, Vec2][] = []
  private grid = new Map<number, number[]>()
  private seen = new Map<number, boolean>()
  constructor(board: Board, minWidth: number) {
    // Was fehlt: alles außerhalb der Platine, dazu Ausschnitte und Bohrungen. Vereinigt, denn sie dürfen sich überdecken
    // oder doppelt gezeichnet sein – übereinander gelegt würden sie sich sonst gegenseitig aufheben.
    const [outer, ...cut] = boardOutline(board.outline).outline, bb = board.bbox, F = 20
    const frame = [{ x: bb.minX - F, y: bb.minY - F }, { x: bb.maxX + F, y: bb.minY - F }, { x: bb.maxX + F, y: bb.maxY + F }, { x: bb.minX - F, y: bb.maxY + F }]
    const gone = uniteAreas(outer ? clipAreas('ctDifference', [frame], [outer]) : [], [...cut, ...bores(board)])
    // davon nur, was breit genug ist; Bohrungen ab minWidth ganz, auch wenn sie als Vieleck eine Spur schmaler sind
    const wide = gone.length ? evenOdd(offsetLoops(flat(gone), minWidth / 2 - 0.005, true)) : [], obs = flat(uniteAreas(wide, bores(board, minWidth)))
    for (const l of obs) this.nodes.push(...l)
    for (const l of obs.length ? offsetLoops(obs, -0.002) : [])
      l.forEach((b, k) => { const a = l[(k + l.length - 1) % l.length], i = this.walls.length; this.walls.push([a, b]); this.cells(a, b, c => { const g = this.grid.get(c); if (g) g.push(i); else this.grid.set(c, [i]) }) })
  }
  private cells(a: Vec2, b: Vec2, fn: (k: number) => void) {
    const S = 2
    for (let x = Math.floor(Math.min(a.x, b.x) / S); x <= Math.floor(Math.max(a.x, b.x) / S); x++) for (let y = Math.floor(Math.min(a.y, b.y) / S); y <= Math.floor(Math.max(a.y, b.y) / S); y++) fn((x + 20000) * 65536 + y + 20000)
  }
  /** Liegt die gerade Verbindung ganz auf der Platine? */
  free(a: Vec2, b: Vec2): boolean {
    let ok = true
    this.cells(a, b, c => { if (ok) for (const i of this.grid.get(c) ?? []) if (passes(a, b, this.walls[i][0], this.walls[i][1])) { ok = false; return } })
    return ok
  }
  private link(i: number, j: number): boolean {
    const k = Math.min(i, j) * this.nodes.length + Math.max(i, j)
    let v = this.seen.get(k); if (v === undefined) this.seen.set(k, v = this.free(this.nodes[i], this.nodes[j]))
    return v
  }
  /**
   * Kriechstrecke zwischen zwei Kupferteilen, soweit sie unter limit liegt (sonst Infinity). around: Der Weg führt um eine
   * Fräsung oder die Kante herum, statt gerade zu verlaufen.
   */
  creep(A: Prim[], B: Prim[], limit: number): { d: number; around: boolean } {
    const ba = boxOf(A), bb = boxOf(B)
    const pa = A.filter(p => boxDist({ x: (p.a.x + p.b.x) / 2, y: (p.a.y + p.b.y) / 2 }, bb) - Math.hypot(p.a.x - p.b.x, p.a.y - p.b.y) / 2 - p.r < limit)
    const pb = B.filter(p => boxDist({ x: (p.a.x + p.b.x) / 2, y: (p.a.y + p.b.y) / 2 }, ba) - Math.hypot(p.a.x - p.b.x, p.a.y - p.b.y) / 2 - p.r < limit)
    // gerade Wege: der nächste, der nicht über eine Fräsung führt
    let best = limit, around = false
    const direct: { d: number; a: Vec2; b: Vec2 }[] = []
    for (const p of pa) for (const q of pb) { const c = closest(p, q), d = Math.max(0, c.d - p.r - q.r); if (d < best) direct.push({ d, a: rim(c.a, c.b, p.r), b: rim(c.b, c.a, q.r) }) }
    direct.sort((x, y) => x.d - y.d)
    for (const x of direct) if (this.free(x.a, x.b)) { best = x.d; break }
    if (direct.length && direct[0].d === best) return { d: best, around: false }
    // Wege über die Ecken der Fräsungen (Dijkstra)
    const idx = this.nodes.map((_, i) => i).filter(i => boxDist(this.nodes[i], ba) + boxDist(this.nodes[i], bb) < best)
    const reach = (ps: Prim[], v: Vec2) => {
      let d = best
      for (const { q, e } of ps.map(p => { const q = near(v, p.a, p.b); return { q: rim(q, v, p.r), e: Math.max(0, Math.hypot(v.x - q.x, v.y - q.y) - p.r) } }).filter(x => x.e < best).sort((x, y) => x.e - y.e)) if (this.free(q, v)) { d = e; break }
      return d
    }
    const dist = idx.map(i => reach(pa, this.nodes[i])), end = idx.map(i => reach(pb, this.nodes[i])), done = idx.map(() => false)
    for (;;) {
      let u = -1
      for (let k = 0; k < idx.length; k++) if (!done[k] && dist[k] < best && (u < 0 || dist[k] < dist[u])) u = k
      if (u < 0) break
      done[u] = true
      if (dist[u] + end[u] < best) { best = dist[u] + end[u]; around = true }
      for (let k = 0; k < idx.length; k++) {
        if (done[k]) continue
        const d = dist[u] + Math.hypot(this.nodes[idx[u]].x - this.nodes[idx[k]].x, this.nodes[idx[u]].y - this.nodes[idx[k]].y)
        if (d < dist[k] && d < best && this.link(idx[u], idx[k])) dist[k] = d
      }
    }
    return { d: best < limit ? best : Infinity, around }
  }
  /** Stellen am Rand (Kante, Ausschnitte, Bohrungen), an denen ein Kriechweg auf die andere Seite wechseln kann, im Abstand step */
  static rimPoints(board: Board, step = 0.5): Vec2[] {
    const [outer, ...cut] = boardOutline(board.outline).outline, holes = bores(board, 0, 16)
    const loops = flat(outer ? clipAreas('ctDifference', [outer], [...cut, ...holes]) : uniteAreas([], holes))
    return loops.flatMap(l => l.flatMap((b, k) => { const a = l[(k + l.length - 1) % l.length], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step)); return Array.from({ length: n }, (_, i) => ({ x: a.x + (b.x - a.x) * i / n, y: a.y + (b.y - a.y) * i / n })) }))
  }
}
export const distToPrims = (p: Vec2, ps: Prim[]) => { let d = Infinity; for (const q of ps) d = Math.min(d, distToSegment(p, q.a, q.b) - q.r); return Math.max(0, d) }
