// Geometrie der Fertigungsprüfung: Raster für Nachbarn, schnelle Flächenabfrage, Abstand und Eindringtiefe von Umrissen.
import type { Vec2, Zone } from '../model'
import { clipAreas, distToSegment, pointInPoly, polyArea } from '../geom'
import { segSeg } from '../edit/copper'

export type Box = [number, number, number, number]
export function boxOf(p: Vec2[], g = 0): Box {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity
  for (const q of p) { if (q.x < a) a = q.x; if (q.x > c) c = q.x; if (q.y < b) b = q.y; if (q.y > d) d = q.y }
  return [a - g, b - g, c + g, d + g]
}
export const boxHit = (a: Box, b: Box, g = 0) => a[0] - g <= b[2] && b[0] - g <= a[2] && a[1] - g <= b[3] && b[1] - g <= a[3]

/** Raster über Dinge mit Hüllrechteck */
export class Grid<T> {
  private cells = new Map<number, number[]>(); private items: T[] = []; private boxes: Box[] = []; private seen: number[] = []; private run = 0
  constructor(private cell = 2) {}
  private each(b: Box, fn: (k: number) => void) {
    const c = this.cell
    for (let x = Math.floor(b[0] / c); x <= Math.floor(b[2] / c); x++) for (let y = Math.floor(b[1] / c); y <= Math.floor(b[3] / c); y++) fn((x + 20000) * 65536 + y + 20000)
  }
  add(b: Box, t: T) {
    if (!b.every(Number.isFinite)) return
    const i = this.items.push(t) - 1; this.boxes.push(b); this.seen.push(0)
    this.each(b, k => { const a = this.cells.get(k); if (a) a.push(i); else this.cells.set(k, [i]) })
  }
  near(b: Box): T[] {
    const out: T[] = [], r = ++this.run
    if (!b.every(Number.isFinite)) return out
    this.each(b, k => { for (const i of this.cells.get(k) ?? []) if (this.seen[i] !== r) { this.seen[i] = r; if (boxHit(b, this.boxes[i])) out.push(this.items[i]) } })
    return out
  }
}

/** Welche gefüllte Fläche liegt an einem Punkt? Kanten nach Zeilen sortiert, damit auch große Masseflächen schnell sind. */
export class AreaIndex {
  private rows = new Map<number, number[]>(); private e: number[] = []; private nets: number[] = []
  constructor(zones: Zone[], private h = 0.5) {
    for (const z of zones) z.polys.forEach((p, k) => {
      const id = this.nets.push(z.net) - 1
      for (const l of [p, ...(z.holes?.[k] ?? [])]) for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
        const a = l[j], b = l[i]; if (a.y === b.y) continue
        const n = this.e.length; this.e.push(a.x, a.y, b.x, b.y, id)
        for (let r = Math.floor(Math.min(a.y, b.y) / h); r <= Math.floor(Math.max(a.y, b.y) / h); r++) { const q = this.rows.get(r); if (q) q.push(n); else this.rows.set(r, [n]) }
      }
    })
  }
  /** Netz der Fläche an der Stelle, undefined ohne Fläche */
  at(x: number, y: number): number | undefined {
    const row = this.rows.get(Math.floor(y / this.h)); if (!row) return undefined
    const e = this.e, odd: number[] = []
    for (const n of row) {
      if ((e[n + 1] > y) === (e[n + 3] > y) || x >= (e[n + 2] - e[n]) * (y - e[n + 1]) / (e[n + 3] - e[n + 1]) + e[n]) continue
      const id = e[n + 4], k = odd.indexOf(id); if (k < 0) odd.push(id); else odd.splice(k, 1)
    }
    return odd.length ? this.nets[odd[0]] : undefined
  }
}

const convex = (p: Vec2[]) => {
  let s = 0
  for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length], c = p[(i + 2) % p.length], z = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x); if (Math.abs(z) < 1e-9) continue; if (s && Math.sign(z) !== s) return false; s = Math.sign(z) }
  return true
}
/** Wie tief zwei Umrisse ineinander stecken in mm (0 = gar nicht); nicht konvexe Umrisse über die Schnittfläche */
export function overlapDepth(P: Vec2[], Q: Vec2[]): number {
  let best = Infinity
  for (const S of [P, Q]) for (let i = 0; i < S.length; i++) {
    const a = S[i], b = S[(i + 1) % S.length], L = Math.hypot(b.x - a.x, b.y - a.y); if (L < 1e-9) continue
    const nx = (b.y - a.y) / L, ny = (a.x - b.x) / L
    let p0 = Infinity, p1 = -Infinity, q0 = Infinity, q1 = -Infinity
    for (const v of P) { const d = v.x * nx + v.y * ny; if (d < p0) p0 = d; if (d > p1) p1 = d }
    for (const v of Q) { const d = v.x * nx + v.y * ny; if (d < q0) q0 = d; if (d > q1) q1 = d }
    best = Math.min(best, Math.min(p1 - q0, q1 - p0)); if (best <= 0) return 0
  }
  if (!Number.isFinite(best)) return 0
  if (convex(P) && convex(Q)) return best
  const cut = clipAreas('ctIntersection', [P], [Q])
  return cut.reduce((m, c) => { const b = boxOf(c.outer); return Math.max(m, Math.min(b[2] - b[0], b[3] - b[1], Math.sqrt(Math.abs(polyArea(c.outer))))) }, 0)
}
/** Abstand zweier Umrisse; 0, wenn sie sich berühren oder überlappen */
export function polyGap(P: Vec2[], Q: Vec2[], stop = Infinity): { d: number; at: Vec2 } {
  if (pointInPoly(P[0].x, P[0].y, Q)) return { d: 0, at: P[0] }
  if (pointInPoly(Q[0].x, Q[0].y, P)) return { d: 0, at: Q[0] }
  let d = Infinity, at = P[0]
  const qb = boxOf(Q)
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const a = P[j], b = P[i], lim = Math.min(d, stop)
    if (Math.min(a.x, b.x) - lim > qb[2] || Math.max(a.x, b.x) + lim < qb[0] || Math.min(a.y, b.y) - lim > qb[3] || Math.max(a.y, b.y) + lim < qb[1]) continue
    for (let k = 0, l = Q.length - 1; k < Q.length; l = k++) { const s = segSeg(a, b, Q[l], Q[k]); if (s.d < d) { d = s.d; at = s.p; if (!d) return { d, at } } }
  }
  return { d, at }
}
/** Abstand einer Strecke zu einem Umriss; 0, wenn sie hineinragt */
export function segGap(a: Vec2, b: Vec2, Q: Vec2[]): { d: number; at: Vec2 } {
  if (pointInPoly(a.x, a.y, Q)) return { d: 0, at: a }
  let d = Infinity, at = a
  for (let k = 0, l = Q.length - 1; k < Q.length; l = k++) { const s = segSeg(a, b, Q[l], Q[k]); if (s.d < d) { d = s.d; at = s.p; if (!d) break } }
  return { d, at }
}
/** Abstand eines Punkts zu einem Umriss: außen positiv, innen negativ */
export function pointGap(p: Vec2, Q: Vec2[]): number {
  let d = Infinity
  for (let k = 0, l = Q.length - 1; k < Q.length; l = k++) d = Math.min(d, distToSegment(p, Q[l], Q[k]))
  return pointInPoly(p.x, p.y, Q) ? -d : d
}
/** Punkte auf einem geschlossenen Umriss im festen Abstand */
export function walk(p: Vec2[], step: number): Vec2[] {
  const out: Vec2[] = []
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const a = p[j], b = p[i], n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / step))
    for (let k = 0; k < n; k++) out.push({ x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n })
  }
  return out
}
export const perimeter = (p: Vec2[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + Math.hypot(b.x - a.x, b.y - a.y) }, 0)
