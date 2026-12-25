// Platinenumriss aus den Linien der Umrisslage – für EasyEDA Standard und Pro.
import type { Shape, Vec2 } from '../model'
import { arcPoints, boardOutline, chainLoops, dist, distToLoop, distToSegment, polyArea } from '../geom'

export interface Contour {
  /** [0] = Außenkontur, Rest = Ausschnitte */
  outline: Vec2[][]
  /** geschlossene Konturen außerhalb der Platine */
  other: number
  /** Linien, die die Platine teilen (zwei Platinen Kante an Kante, Trennlinie eines Nutzens) */
  split: Vec2[][]
  /** übrige offene Linien auf der Umrisslage */
  open: Vec2[][]
}
const TOL = 0.05

/** Rand eines Vielecks von p nach q, beide Wege; p und q liegen auf dem Rand */
function ways(l: Vec2[], p: Vec2, q: Vec2): [Vec2[], Vec2[]] {
  const n = l.length
  const pos = (v: Vec2) => {
    let best = 0, bd = Infinity
    l.forEach((a, i) => {
      const b = l[(i + 1) % n], d = distToSegment(v, a, b); if (d >= bd) return
      const L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2
      bd = d; best = i + (L2 ? Math.min(0.999999, Math.max(0, ((v.x - a.x) * (b.x - a.x) + (v.y - a.y) * (b.y - a.y)) / L2)) : 0)
    })
    return best
  }
  const walk = (from: number, to: number) => { const o: Vec2[] = []; for (let i = Math.floor(from) + 1, e = Math.floor(to) + (to > from ? 0 : n); i <= e; i++) o.push(l[i % n]); return o }
  const sp = pos(p), sq = pos(q)
  return [[p, ...walk(sp, sq), q], [q, ...walk(sq, sp), p].reverse()]
}

/** Linien ohne geschlossene Kontur zu möglichst langen Zügen verbinden */
function chains(segs: Vec2[][]): Vec2[][] {
  const rest = segs.slice(), out: Vec2[][] = []
  while (rest.length) {
    let c = rest.pop()!
    for (let grew = true; grew;) {
      grew = false
      for (let i = 0; i < rest.length; i++) {
        const s = rest[i], a = s[0], b = s[s.length - 1], e = c[c.length - 1], h = c[0]
        const next = dist(a, e) <= TOL ? [...c, ...s.slice(1)] : dist(b, e) <= TOL ? [...c, ...s.slice(0, -1).reverse()] : dist(b, h) <= TOL ? [...s.slice(0, -1), ...c] : dist(a, h) <= TOL ? [...s.slice(1).reverse(), ...c] : null
        if (next) { c = next; rest.splice(i, 1); grew = true; break }
      }
    }
    out.push(c)
  }
  return out
}

/**
 * Konturen der Umrisslage. Eine offene Linie, die mit beiden Enden auf der Kontur sitzt, gehört dazu: Außen angesetzt ist sie
 * eine zweite Platine mit gemeinsamer Kante (die Kontur wächst, die gemeinsame Kante wird Trennlinie), innen teilt sie die Platine.
 */
export function contourOf(edge: Shape[], cutouts: Vec2[][] = []): Contour {
  let open: Vec2[][] = [], loops = chainLoops(edge, TOL, open)
  if (!loops.length && edge.length > 2) loops = chainLoops(edge, 3 * TOL, open = []) // Enden, die sich nur in der Strichbreite berühren
  const split: Vec2[][] = []
  if (loops.length) {
    open = []
    const lines = edge.flatMap((s): Vec2[][] => s.t === 'line' ? [[s.a, s.b]] : s.t === 'arc' ? [arcPoints(s.a, s.m, s.b)] : []).filter(p => dist(p[0], p[p.length - 1]) > 1e-3)
    const mid = (p: Vec2[]): Vec2 => p.length === 2 ? { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 } : p[p.length >> 1]
    const rest = lines.filter(p => !loops.some(l => distToLoop(mid(p), l) < TOL))
    for (const c of chains(rest)) {
      const p = c[0], q = c[c.length - 1], k = loops.findIndex(l => distToLoop(p, l) < TOL && distToLoop(q, l) < TOL)
      if (k < 0 || dist(p, q) < TOL) { open.push(c); continue }
      const [w1, w2] = ways(loops[k], p, q), poly = (w: Vec2[]) => [...c, ...w.slice(1, -1).reverse()]
      const a1 = Math.abs(polyArea(poly(w1))), a2 = Math.abs(polyArea(poly(w2))), a0 = Math.abs(polyArea(loops[k]))
      if (Math.max(a1, a2) > a0 * 1.0001) { loops[k] = poly(a1 > a2 ? w1 : w2); split.push(a1 > a2 ? w2 : w1) } else split.push(c)
    }
    loops = loops.sort((a, b) => Math.abs(polyArea(b)) - Math.abs(polyArea(a)))
  }
  const { outline, other } = boardOutline(loops.length ? [...loops, ...cutouts] : [])
  return { outline, other, split, open }
}
