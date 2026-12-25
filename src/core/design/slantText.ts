// Beschriftung schräg stehender Bauteile (Arme eines Drohnenrahmens): Text im Winkel des Bauteils, direkt neben seinem Anschluss.
// Gerechnet wird im Koordinatensystem des Bauteils. Dort steht es gerade, und Hindernisse sind Vielecke statt ihrer umschließenden
// Rechtecke – die sind bei 45° doppelt so groß und verdecken fast den ganzen Arm.
import { bodyBox, rotateFootprint } from '../edit/edit'
import type { Box } from '../edit/labels'
import { textLines } from '../export/strokeFont'
import { distToLoop, padOutline, pointInPoly, rotate } from '../geom'
import type { Board, Footprint, Side, TextItem, Vec2 } from '../model'

export const isSlanted = (f: Footprint) => { const d = ((f.rot % 90) + 90) % 90; return d > 1 && d < 89 }

const box = (pts: Vec2[], m = 0): Box => ({ minX: Math.min(...pts.map(p => p.x)) - m, minY: Math.min(...pts.map(p => p.y)) - m, maxX: Math.max(...pts.map(p => p.x)) + m, maxY: Math.max(...pts.map(p => p.y)) + m })
const corners = (b: Box): Vec2[] => [{ x: b.minX, y: b.minY }, { x: b.maxX, y: b.minY }, { x: b.maxX, y: b.maxY }, { x: b.minX, y: b.maxY }]
/** Trennt eine Kante eines der beiden konvexen Vielecke? */
function apart(a: Vec2[], b: Vec2[]): boolean {
  for (const [p, q] of [[a, b], [b, a]]) for (let i = 0; i < p.length; i++) {
    const s = p[i], e = p[(i + 1) % p.length], n = { x: e.y - s.y, y: s.x - e.x }, at = (v: Vec2) => v.x * n.x + v.y * n.y
    if (Math.abs(n.x) + Math.abs(n.y) < 1e-9) continue
    if (Math.max(...p.map(at)) <= Math.min(...q.map(at)) || Math.max(...q.map(at)) <= Math.min(...p.map(at))) return true
  }
  return false
}
export const overlaps = (a: Vec2[], b: Vec2[]) => !apart(a, b)
/** Umriss eines Textes als Rechteck in seinem eigenen Winkel */
export function textPoly(t: TextItem, m = 0): Vec2[] {
  const pts = textLines(t).flatMap(l => l.pts), w = Math.max(0, ...textLines(t).map(l => l.w)) / 2 + m
  if (!pts.length) return corners(box([t.at], m))
  const area = (b: Box) => (b.maxX - b.minX) * (b.maxY - b.minY)
  const [r, b] = [t.rot, -t.rot].map(r => [r, box(pts.map(p => rotate(p, r)), w)] as const).sort((x, y) => area(x[1]) - area(y[1]))[0]
  return corners(b).map(p => rotate(p, -r))
}
/** Körper eines Bauteils als Rechteck in seinem eigenen Winkel */
export function bodyPoly(b: Board, i: number, m = 0.2): Vec2[] {
  const f = b.footprints[i], [x0, y0, x1, y1] = bodyBox(rotateFootprint(b, i, -f.rot).footprints[i])
  return corners({ minX: x0 - m, minY: y0 - m, maxX: x1 + m, maxY: y1 + m }).map(p => { const q = rotate({ x: p.x - f.at.x, y: p.y - f.at.y }, f.rot); return { x: q.x + f.at.x, y: q.y + f.at.y } })
}

export interface SlantLabel { at: Vec2; t: string }
/**
 * Setzt Texte neben ein schräges Bauteil: erst alle in einer Flucht, dann einzeln, je Seite in der Reihenfolge von sides. Ein Text gilt nur,
 * wenn er auf der Platine liegt, nichts überdeckt und sein eigener Anschluss der nächste ist. Zurück kommt null, wo kein Platz war.
 */
export function slantTexts(b: Board, i: number, labels: SlantLabel[], sides: Side[], make: (t: string, at: Vec2, size: number, layer: string, rot: number) => TextItem, ignore?: (t: TextItem) => boolean): (TextItem | null)[] {
  const f = b.footprints[i], loc = (p: Vec2) => rotate({ x: p.x - f.at.x, y: p.y - f.at.y }, -f.rot), out = (p: Vec2) => { const q = rotate(p, f.rot); return { x: q.x + f.at.x, y: q.y + f.at.y } }
  const norm = (d: number) => { const r = ((d % 180) + 180) % 180; return r > 90 ? r - 180 : r }
  const rots = [...new Set([f.rot, f.rot + 90, -f.rot, 90 - f.rot].map(norm))], done: (TextItem | null)[] = labels.map(() => null)
  const P = labels.map(l => loc(l.at)), pads = f.pads.filter(p => p.type !== 'np_thru').map(p => loc(p.at)), near = f.at, reach = 25
  for (const side of sides) {
    if (done.every(Boolean)) break
    const s = side === 'top' ? 'F' : 'B', layer = `${s}.SilkS`, walls: Vec2[][] = []
    b.footprints.forEach((g, k) => {
      if (Math.hypot(g.at.x - near.x, g.at.y - near.y) > reach) return
      for (const p of g.pads) if (p.type !== 'smd' || p.layers.some(l => l === `${s}.Cu` || l === `${s}.Mask`)) walls.push(corners(box(padOutline(p).map(q => rotate(q, -g.rot)), 0.15)).map(q => rotate(q, g.rot)))
      if (k !== i && g.side === side) walls.push(bodyPoly(b, k))
      for (const t of g.texts) if (t.layer === layer && t.text.trim() && !ignore?.(t)) walls.push(textPoly(t, 0.15))
    })
    for (const t of b.texts) if (t.layer === layer && t.text.trim()) walls.push(textPoly(t, 0.15))
    const own = f.side === side ? box(bodyPoly(b, i).map(loc)) : box(f.pads.flatMap(p => padOutline(p)).map(loc), 0.15)
    const free = (x: Box, set: Vec2[][]) => {
      const poly = corners(x).map(out)
      if (walls.some(w => overlaps(w, poly)) || set.some(w => overlaps(w, poly))) return false
      for (let k = 0; k < 4; k++) for (let n = 0, a = poly[k], c = poly[(k + 1) % 4], m = Math.ceil(Math.hypot(c.x - a.x, c.y - a.y) / 0.4); n < m; n++) {
        const p = { x: a.x + (c.x - a.x) * n / m, y: a.y + (c.y - a.y) * n / m }
        if (!b.outline.every((l, j) => pointInPoly(p.x, p.y, l) === (j === 0) && distToLoop(p, l) > 0.3)) return false
      }
      return true
    }
    type Dir = 'l' | 'r' | 'o' | 'u'
    const one = (n: number, d: Dir, gap: number, size: number, rot: number, set: Vec2[][]): { t: TextItem; poly: Vec2[] } | null => {
      const p0 = box(textLines(make(labels[n].t, { x: 0, y: 0 }, size, layer, rot)).flatMap(l => l.pts.map(q => rotate(q, -f.rot))), size * 0.08), w = p0.maxX - p0.minX, h = p0.maxY - p0.minY
      if (Math.min(w, h) > size * 1.7) return null   // passt nicht zum Winkel des Bauteils
      const c = d === 'l' ? { x: own.minX - gap - w / 2, y: P[n].y } : d === 'r' ? { x: own.maxX + gap + w / 2, y: P[n].y } : d === 'o' ? { x: P[n].x, y: own.minY - gap - h / 2 } : { x: P[n].x, y: own.maxY + gap + h / 2 }
      const x: Box = { minX: c.x - w / 2, maxX: c.x + w / 2, minY: c.y - h / 2, maxY: c.y + h / 2 }
      // näher am eigenen Anschluss als an jedem anderen, sonst liest man ihn falsch
      const far = (p: Vec2) => Math.hypot(Math.max(x.minX - p.x, 0, p.x - x.maxX), Math.max(x.minY - p.y, 0, p.y - x.maxY)), mine = far(P[n])
      if (pads.some(p => Math.hypot(p.x - P[n].x, p.y - P[n].y) <= 0.05) && pads.some(p => Math.hypot(p.x - P[n].x, p.y - P[n].y) > 0.05 && far(p) < mine + 0.3) || !free(x, set)) return null
      const m = { x: (p0.minX + p0.maxX) / 2, y: (p0.minY + p0.maxY) / 2 }
      return { t: make(labels[n].t, out({ x: c.x - m.x, y: c.y - m.y }), size, layer, rot), poly: corners(x).map(out) }
    }
    const open = () => labels.map((_, n) => n).filter(n => !done[n])
    let best: { n: number; t: TextItem }[] = []
    for (const size of [1, 0.9, 0.8]) for (const gap of [0.3, 0.8, 1.4]) for (const d of ['l', 'r', 'o', 'u'] as Dir[]) for (const rot of rots) {
      if (best.length === open().length) break
      const set: Vec2[][] = [], got = open().flatMap(n => { const g = one(n, d, gap, size, rot, set); if (!g) return []; set.push(g.poly); return [{ n, t: g.t }] })
      if (got.length > best.length) best = got
    }
    for (const g of best) done[g.n] = g.t
    const set = best.map(g => textPoly(g.t, 0.1))
    for (const n of open()) search: for (const size of [1, 0.9, 0.8]) for (const gap of [0.3, 0.8, 1.4, 2]) for (const d of ['l', 'r', 'o', 'u'] as Dir[]) for (const rot of rots) {
      const g = one(n, d, gap, size, rot, set); if (g) { done[n] = g.t; set.push(g.poly); break search }
    }
  }
  return done
}
