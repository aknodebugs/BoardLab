import { CL } from './clip'
import type { Pad, Vec2, Shape } from './model'

export const DEG = Math.PI / 180

/** KiCad-Drehung (y nach unten, positiver Winkel = gegen den Uhrzeigersinn am Bildschirm). */
export function rotate(p: Vec2, deg: number): Vec2 {
  if (!deg) return { x: p.x, y: p.y }
  const a = deg * DEG, c = Math.cos(a), s = Math.sin(a)
  return { x: p.x * c + p.y * s, y: -p.x * s + p.y * c }
}
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y })
/**
 * Bauteilkoordinate ↔ Koordinate der Bauform in der Draufsicht. Auf der Unterseite sind die lokalen Koordinaten eines
 * Bauteils an der x-Achse gespiegelt (y mit umgekehrtem Vorzeichen, wie bei KiCad und Altium); Bibliotheken und
 * 3D-Modelle rechnen immer mit der Draufsicht. Hin und zurück ist dieselbe Rechnung.
 */
export const sideView = (f: { side: 'top' | 'bottom' }, v: Vec2): Vec2 => f.side === 'bottom' ? { x: v.x, y: -v.y } : v
export const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y)

/** So weit darf die Sehne eines Bogens höchstens neben dem Bogen liegen (mm) – halb so viel, wie die Regelprüfung durchgehen lässt */
const ARC_ERR = 0.001
/** Zahl der Sehnen für einen Bogen mit Radius r über den Winkel sweep (rad), damit keine mehr als err neben ihm liegt */
export const arcSteps = (r: number, sweep: number, err = ARC_ERR): number => r > err && Number.isFinite(r) ? Math.min(4000, Math.ceil(Math.abs(sweep) / (2 * Math.acos(1 - err / r)))) : 1
/** Eckenzahl eines Kreises mit Radius r; durch vier teilbar, damit seine äußersten Punkte genau stimmen */
export const circleSteps = (r: number, err = ARC_ERR): number => 4 * Math.max(6, Math.ceil(arcSteps(r, 2 * Math.PI, err) / 4))

/** Bogen von a über m nach b als Polylinie. Fallen Anfang und Ende zusammen, ist es der volle Kreis mit m gegenüber. */
export function arcPoints(a: Vec2, m: Vec2, b: Vec2, maxSeg = 0.15): Vec2[] {
  const full = dist(a, b) < 1e-9 && dist(a, m) > 1e-9
  // vom Punkt a aus gerechnet: so geht bei großen Koordinaten nichts verloren
  const mx = m.x - a.x, my = m.y - a.y, bx = b.x - a.x, by = b.y - a.y, d = 2 * (mx * by - my * bx)
  if (Math.abs(d) < 1e-9 && !full) return [a, b]
  const m2 = mx * mx + my * my, b2 = bx * bx + by * by
  const cx = a.x + (full ? mx / 2 : (by * m2 - my * b2) / d), cy = a.y + (full ? my / 2 : (mx * b2 - bx * m2) / d)
  const r = Math.hypot(a.x - cx, a.y - cy)
  const t0 = Math.atan2(a.y - cy, a.x - cx)
  const t1 = Math.atan2(m.y - cy, m.x - cx)
  const t2 = Math.atan2(b.y - cy, b.x - cx)
  // Richtung so wählen, dass m zwischen a und b liegt
  const norm = (t: number) => { while (t < 0) t += 2 * Math.PI; while (t >= 2 * Math.PI) t -= 2 * Math.PI; return t }
  const dm = norm(t1 - t0), db = norm(t2 - t0)
  const sweep = full ? 2 * Math.PI : dm <= db ? db : db - 2 * Math.PI
  const n = Math.min(4000, Math.max(2, Math.ceil(Math.abs(sweep) * r / maxSeg), arcSteps(r, sweep)))
  const pts: Vec2[] = []
  for (let i = 0; i <= n; i++) {
    const t = t0 + sweep * i / n
    pts.push({ x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) })
  }
  pts[0] = a; pts[n] = b
  return pts
}

export function circlePoints(c: Vec2, r: number, n = circleSteps(r)): Vec2[] {
  const pts: Vec2[] = []
  for (let i = 0; i < n; i++) { const t = 2 * Math.PI * i / n; pts.push({ x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) }) }
  return pts
}

export function polyArea(p: Vec2[]): number {
  let s = 0
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) s += (p[j].x * p[i].y - p[i].x * p[j].y)
  return s / 2
}

export function shapeBBox(s: Shape, bb: { minX: number; minY: number; maxX: number; maxY: number }) {
  const ext = (p: Vec2, r = 0) => {
    if (p.x - r < bb.minX) bb.minX = p.x - r; if (p.x + r > bb.maxX) bb.maxX = p.x + r
    if (p.y - r < bb.minY) bb.minY = p.y - r; if (p.y + r > bb.maxY) bb.maxY = p.y + r
  }
  if (s.t === 'line') { ext(s.a); ext(s.b) }
  else if (s.t === 'arc') for (const p of arcPoints(s.a, s.m, s.b, 0.5)) ext(p)
  else if (s.t === 'circle') ext(s.c, s.r)
  else for (const p of s.pts) ext(p)
}
export const emptyBBox = () => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity })

// Kanten zu Konturen verketten, Umriss und Ausschnitte bestimmen
export { boardOutline, chainLoops, uniqueLoops } from './contour'

export function pointInPoly(x: number, y: number, p: Vec2[]): boolean {
  let inside = false
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    if ((p[i].y > y) !== (p[j].y > y) && x < (p[j].x - p[i].x) * (y - p[i].y) / (p[j].y - p[i].y) + p[i].x) inside = !inside
  }
  return inside
}

interface Bands { n: number; last: Vec2; y0: number; h: number; at: number[][] }
const bands = new WeakMap<Vec2[], Bands>()
/**
 * Wie pointInPoly, für fertige große Vielecke (gefüllte Masseflächen mit Tausenden Ecken), die oft gefragt werden: Die Kanten liegen
 * nach Höhe sortiert bereit, gerechnet wird nur mit denen auf Höhe des Punkts. Ergebnis und Rechenweg je Kante sind dieselben.
 */
export function pointInBigPoly(x: number, y: number, p: Vec2[]): boolean {
  if (p.length < 64) return pointInPoly(x, y, p)
  let b = bands.get(p)
  if (!b || b.n !== p.length || b.last !== p[p.length - 1]) {
    let y0 = Infinity, y1 = -Infinity; for (const q of p) { if (q.y < y0) y0 = q.y; if (q.y > y1) y1 = q.y }
    const k = Math.min(1024, p.length >> 2), h = (y1 - y0) / k
    if (!(h > 0) || !Number.isFinite(h)) return pointInPoly(x, y, p)
    const at: number[][] = Array.from({ length: k }, () => []), row = (v: number) => Math.max(0, Math.min(k - 1, Math.floor((v - y0) / h)))
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) for (let r = row(Math.min(p[i].y, p[j].y)); r <= row(Math.max(p[i].y, p[j].y)); r++) at[r].push(i)
    bands.set(p, b = { n: p.length, last: p[p.length - 1], y0, h, at })
  }
  const r = Math.floor((y - b.y0) / b.h); if (r < 0 || r > b.at.length) return false
  let inside = false
  for (const i of b.at[Math.min(r, b.at.length - 1)]) {
    const a = p[i], c = p[i ? i - 1 : p.length - 1]
    if ((a.y > y) !== (c.y > y) && x < (c.x - a.x) * (y - a.y) / (c.y - a.y) + a.x) inside = !inside
  }
  return inside
}

export function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x, dy = b.y - a.y
  const l2 = dx * dx + dy * dy
  let t = l2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2 : 0
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}
export function distToLoop(p: Vec2, loop: Vec2[]): number {
  let d = Infinity
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) d = Math.min(d, distToSegment(p, loop[j], loop[i]))
  return d
}

/**
 * Wachsender Kantenzug, dessen Kanten nach Höhenstreifen sortiert sind: So ist schnell gefunden, was auf der Höhe eines
 * Punktes links von ihm liegt – auch bei Flächen mit Tausenden Löchern.
 */
class Chain {
  x: number[] = []; y: number[] = []; next: number[] = []; prev: number[] = []
  private rows: number[][]; private y0: number; private h: number
  constructor(loop: Vec2[], total: number) {
    let y0 = Infinity, y1 = -Infinity
    for (const p of loop) { if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y }
    const n = Math.max(1, Math.min(8192, total >> 3)); this.y0 = y0; this.h = (y1 - y0) / n || 1
    this.rows = Array.from({ length: n }, () => [])
    const f = loop.map(p => this.node(p)); f.forEach((i, k) => this.link(i, f[(k + 1) % f.length]))
  }
  node(p: Vec2): number { this.x.push(p.x); this.y.push(p.y); this.next.push(-1); this.prev.push(-1); return this.x.length - 1 }
  private row = (y: number) => Math.max(0, Math.min(this.rows.length - 1, Math.floor((y - this.y0) / this.h)))
  link(i: number, j: number) {
    this.next[i] = j; this.prev[j] = i
    const a = this.row(this.y[i]), b = this.row(this.y[j])
    for (let r = Math.min(a, b); r <= Math.max(a, b); r++) this.rows[r].push(i)
  }
  /** Punkt im Kupfer? (Schlitze heben sich auf) */
  inside(px: number, py: number): boolean {
    const { x, y, next } = this; let c = false
    for (const i of new Set(this.rows[this.row(py)])) { const j = next[i]; if ((y[i] > py) !== (y[j] > py) && px < (x[j] - x[i]) * (py - y[i]) / (y[j] - y[i]) + x[i]) c = !c }
    return c
  }
  /** Kreuzt die Strecke a–b eine Kante (berühren zählt nicht)? */
  crosses(a: Vec2, b: Vec2): boolean {
    const { x, y, next } = this, r0 = this.row(Math.min(a.y, b.y)), r1 = this.row(Math.max(a.y, b.y)), E = 1e-9
    const side = (ox: number, oy: number, px: number, py: number, qx: number, qy: number) => (px - ox) * (qy - oy) - (py - oy) * (qx - ox)
    for (let r = r0; r <= r1; r++) for (const i of this.rows[r]) {
      const j = next[i], s1 = side(x[i], y[i], x[j], y[j], a.x, a.y), s2 = side(x[i], y[i], x[j], y[j], b.x, b.y)
      if (!((s1 > E && s2 < -E) || (s1 < -E && s2 > E))) continue
      const s3 = side(a.x, a.y, b.x, b.y, x[i], y[i]), s4 = side(a.x, a.y, b.x, b.y, x[j], y[j])
      if ((s3 > E && s4 < -E) || (s3 < -E && s4 > E)) return true
    }
    return false
  }
  /** Nächste Stelle links von p auf gleicher Höhe: Ecke oder Punkt auf einer Kante */
  left(p: Vec2, dir: number): { i: number; x: number; corner: boolean } | null {
    const { x, y, next } = this
    let i0 = -1, bx = -Infinity, corners: number[] = []
    for (const i of this.rows[this.row(p.y)]) {
      if (Math.abs(y[i] - p.y) < 1e-7 && x[i] <= p.x + 1e-9 && x[i] >= bx - 1e-9) { if (x[i] > bx + 1e-9) corners = []; if (!corners.includes(i)) corners.push(i); bx = Math.max(bx, x[i]) }
      const j = next[i]
      if ((y[i] > p.y) === (y[j] > p.y)) continue
      const q = x[i] + (p.y - y[i]) * (x[j] - x[i]) / (y[j] - y[i])
      if (q <= p.x + 1e-9 && q > bx + 1e-9) { bx = q; i0 = i; corners = [] }
    }
    if (corners.length) return { i: corners.length === 1 ? corners[0] : corners.find(i => this.opens(i, dir)) ?? corners[0], x: bx, corner: true }
    return i0 < 0 ? null : { i: i0, x: bx, corner: false }
  }
  /** Liegt rechts neben dieser Ecke Kupfer? Entscheidet, wo mehrere Stellen des Zugs aufeinanderliegen. */
  private opens(i: number, dir: number): boolean {
    const { x, y } = this, u = this.prev[i], w = this.next[i], turn = (t: number) => { const v = t % (2 * Math.PI); return v < 0 ? v + 2 * Math.PI : v }
    const a = Math.atan2(y[w] - y[i], x[w] - x[i]), b = Math.atan2(y[u] - y[i], x[u] - x[i]), [from, to] = dir > 0 ? [a, b] : [b, a]
    const s = turn(-from); return s > 1e-9 && s < turn(to - from) - 1e-9
  }
}

/**
 * Fläche mit Löchern als ein einziger Kantenzug: Jedes Loch wird über einen Schlitz der Breite null angehängt – waagerecht
 * von seinem linkesten Punkt bis zur nächsten Kante. So schneidet kein Schlitz ein anderes Loch, und die Fläche stimmt
 * unabhängig davon, in welcher Reihenfolge mehrere Flächen geschrieben werden (Gerber-Fläche, KiCad-Füllung).
 * Ragen Löcher über den Rand oder überdecken sie sich, wird vorher abgezogen: Außerhalb der Fläche entsteht nie Kupfer.
 */
export function keyhole(outer: Vec2[], holes?: Vec2[][]): Vec2[] {
  const hs = (holes ?? []).filter(h => h.length >= 3)
  if (!hs.length || outer.length < 3) return outer
  const size = (a: { outer: Vec2[] }) => Math.abs(polyArea(a.outer))
  return hangAll(outer, hs, true) ?? clipAreas('ctDifference', [outer], hs).sort((a, b) => size(b) - size(a)).map(a => hangAll(a.outer, a.holes, false)!).reduce(bridge, [])
}
/** Löcher von links nach rechts anhängen. check: null, sobald eines herausragt oder ein anderes schneidet */
function hangAll(outer: Vec2[], holes: Vec2[][], check: boolean): Vec2[] | null {
  const dir = Math.sign(polyArea(outer)) || 1
  const items = holes.map(h => {
    // Loch gegen den Umlaufsinn der Außenkontur, sonst zählte es als Fläche
    const l = Math.sign(polyArea(h)) === dir ? h.slice().reverse() : h
    let k = 0
    for (let i = 1; i < l.length; i++) if (l[i].x < l[k].x || (l[i].x === l[k].x && l[i].y < l[k].y)) k = i
    return { l, k, x: l[k].x }
  }).sort((a, b) => a.x - b.x)
  const c = new Chain(outer, outer.length + holes.reduce((n, h) => n + h.length, 0))
  for (const { l, k } of items) {
    const p = l[k]
    if (check && (!c.inside(p.x + 2e-6, p.y) || l.some((q, i) => c.crosses(q, l[(i + 1) % l.length])))) return null
    const at = c.left(p, dir)
    if (at) hang(c, l, k, at); else if (check) return null
  }
  return read(c)
}
/** Loch l ab seiner Ecke k an die gefundene Stelle hängen: hin, um das Loch herum, zurück */
function hang(c: Chain, l: Vec2[], k: number, at: { i: number; x: number; corner: boolean }) {
  const after = c.next[at.i], ring = [...l.slice(k), ...l.slice(0, k + 1)].map(q => c.node(q)), base = { x: at.x, y: at.corner ? c.y[at.i] : l[k].y }
  // an einer Ecke genügt es, sie zu verdoppeln; auf einer Kante entsteht ein neuer Punkt
  const go = at.corner ? at.i : c.node(base), back = c.node(at.corner ? { x: c.x[at.i], y: c.y[at.i] } : base)
  if (!at.corner) { c.next[at.i] = go; c.prev[go] = at.i }
  c.link(go, ring[0]); for (let i = 1; i < ring.length; i++) c.link(ring[i - 1], ring[i])
  c.link(ring[ring.length - 1], back); c.link(back, after)
}
const read = (c: Chain): Vec2[] => { const out: Vec2[] = []; let i = 0; do { out.push({ x: c.x[i], y: c.y[i] }); i = c.next[i] } while (i !== 0 && out.length <= c.x.length); return out }
/** Zwei getrennte Stücke zu einem Kantenzug verbinden (hin und zurück auf derselben Linie, ohne Fläche) */
function bridge(a: Vec2[], b: Vec2[]): Vec2[] {
  if (!a.length || !b.length) return a.length ? a : b
  let k = 0, d = Infinity; a.forEach((q, i) => { const e = dist(q, b[0]); if (e < d) { d = e; k = i } })
  return [...a.slice(0, k + 1), ...b, b[0], ...a.slice(k)]
}

/** Pad-Umriss als Polygon (absolute Koordinaten). */
export function padPolygon(at: Vec2, size: Vec2, rot: number, shape: string, rratio: number, grow = 0): Vec2[] {
  const hw = size.x / 2 + grow, hh = size.y / 2 + grow
  if (hw <= 0 || hh <= 0) return []
  let r = 0
  if (shape === 'circle') r = Math.min(hw, hh)
  else if (shape === 'oval') r = Math.min(hw, hh)
  else if (shape === 'roundrect') r = Math.min(size.x, size.y) * rratio + grow
  r = Math.min(r, hw, hh)
  const pts: Vec2[] = []
  if (r < 1e-4) pts.push({ x: -hw, y: -hh }, { x: hw, y: -hh }, { x: hw, y: hh }, { x: -hw, y: hh })
  else {
    const n = Math.max(4, arcSteps(r, Math.PI / 2))
    const corners = [[hw - r, hh - r, 0], [-(hw - r), hh - r, 90], [-(hw - r), -(hh - r), 180], [hw - r, -(hh - r), 270]]
    corners.forEach(([cx, cy, a0], k) => {
      // bei runden Enden fallen zwei Ecken zusammen: den gemeinsamen Punkt nur einmal
      const [nx, ny] = corners[(k + 1) % 4], last = Math.hypot(nx - cx, ny - cy) < 1e-9 ? n - 1 : n
      for (let i = 0; i <= last; i++) { const t = (a0 + 90 * i / n) * DEG; pts.push({ x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) }) }
    })
  }
  return pts.map(p => add(rotate(p, rot), at))
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const GROW_SCALE = 1e5
const grown = new WeakMap<Vec2[], Map<number, Vec2[]>>()
/** Kantenzug um d aufweiten (runde Ecken) oder für d < 0 verkleinern; größtes Teilstück samt Löchern (als Schlitz
 *  angebunden wie bei keyhole), leer wenn nichts bleibt */
export function growPoly(pts: Vec2[], d: number): Vec2[] {
  if (Math.abs(d) < 1e-6 || pts.length < 3) return pts
  let m = grown.get(pts)
  if (!m) grown.set(pts, m = new Map())
  const hit = m.get(d)
  if (hit) return hit
  const path = toCL(pts)
  if (!CL.Clipper.Orientation(path)) path.reverse()
  let paths = new CL.Paths(); paths.push(path)
  // Fläche mit angebundenen Löchern: zuerst in Außenkontur und Löcher zerlegen, sonst öffnet sich beim Verkleinern der Schlitz
  if (new Set(path.map((p: { X: number; Y: number }) => p.X + ',' + p.Y)).size < path.length) {
    const c = new CL.Clipper(), u = new CL.Paths()
    c.AddPath(path, CL.PolyType.ptSubject, true)
    c.Execute(CL.ClipType.ctUnion, u, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero)
    paths = u
  }
  const co = new CL.ClipperOffset(2, 0.002 * GROW_SCALE), out = new CL.Paths()
  co.AddPaths(paths, CL.JoinType.jtRound, CL.EndType.etClosedPolygon)
  co.Execute(out, d * GROW_SCALE)
  let best: { X: number; Y: number }[] = [], a = 0
  for (const q of out) { const s = CL.Clipper.Area(q); if (s > a) { a = s; best = q } }
  const outer = fromCL(best), holes = out.filter((q: { X: number; Y: number }[]) => q !== best && CL.Clipper.Area(q) < 0 && pointInPoly(q[0].X / GROW_SCALE, q[0].Y / GROW_SCALE, outer)).map(fromCL)
  const r = holes.length ? keyhole(outer, holes) : outer
  m.set(d, r)
  return r
}
const toCL = (l: Vec2[]) => l.map(p => ({ X: Math.round(p.x * GROW_SCALE), Y: Math.round(p.y * GROW_SCALE) }))
const fromCL = (q: { X: number; Y: number }[]): Vec2[] => q.map(p => ({ x: p.X / GROW_SCALE, y: p.Y / GROW_SCALE }))
/**
 * Mehrere Kantenzüge nach der Gerade-ungerade-Regel → Flächen mit ihren Löchern; Inseln in einem Loch werden eigene Flächen.
 * So schreiben EasyEDA, SVG und Schriften ihre Formen. Ein einzelner Zug bleibt unverändert.
 */
export function evenOdd(loops: Vec2[][]): { outer: Vec2[]; holes: Vec2[][] }[] {
  const ls = loops.filter(l => l.length >= 3)
  if (ls.length <= 1) return ls.map(outer => ({ outer, holes: [] }))
  const c = new CL.Clipper(), tree = new CL.PolyTree()
  c.AddPaths(ls.map(toCL), CL.PolyType.ptSubject, true)
  c.Execute(CL.ClipType.ctUnion, tree, CL.PolyFillType.pftEvenOdd, CL.PolyFillType.pftEvenOdd)
  return treeAreas(tree)
}
/** Ein Punkt gut im Innern des Vielecks: der Schwerpunkt, wenn er innen liegt, sonst die breiteste Stelle */
export function innerPoint(poly: Vec2[]): Vec2 {
  let a2 = 0, cx = 0, cy = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  // vom ersten Punkt aus gerechnet: weit vom Ursprung ginge sonst Genauigkeit verloren
  const o = poly[0]
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const px = poly[j].x - o.x, py = poly[j].y - o.y, qx = poly[i].x - o.x, qy = poly[i].y - o.y, c = px * qy - qx * py
    a2 += c; cx += (px + qx) * c; cy += (py + qy) * c
    if (poly[i].x < x0) x0 = poly[i].x; if (poly[i].x > x1) x1 = poly[i].x; if (poly[i].y < y0) y0 = poly[i].y; if (poly[i].y > y1) y1 = poly[i].y
  }
  const c = Math.abs(a2) > 1e-9 ? { x: o.x + cx / (3 * a2), y: o.y + cy / (3 * a2) } : o
  let best = c, bd = pointInPoly(c.x, c.y, poly) ? distToLoop(c, poly) : -1
  // liegt der Schwerpunkt satt im Kupfer, bleibt er; sonst Streifen für Streifen die Mitte jedes Abschnitts prüfen
  if (bd > 0.2 * Math.min(x1 - x0, y1 - y0)) return best
  for (let k = 1; k < 32; k++) {
    const y = y0 + (y1 - y0) * k / 32 + 1e-7, xs: number[] = []
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const p = poly[j], q = poly[i]; if ((p.y > y) !== (q.y > y)) xs.push(p.x + (y - p.y) * (q.x - p.x) / (q.y - p.y)) }
    xs.sort((p, q) => p - q)
    // weiter vom Rand als die halbe Breite des Abschnitts kann seine Mitte nicht liegen
    for (let i = 0; i + 1 < xs.length; i += 2) { if ((xs[i + 1] - xs[i]) / 2 <= bd) continue; const p = { x: (xs[i] + xs[i + 1]) / 2, y }, d = distToLoop(p, poly); if (d > bd) { bd = d; best = p } }
  }
  return best
}
/** Gegenstück zu `keyhole`: ein Vieleck mit Schlitzen wieder in Außenkontur und Löcher zerlegen. Ohne Schlitz bleibt es, wie es ist. */
export function splitKeyhole(poly: Vec2[]): Vec2[][] {
  const N = poly.length, id = new Int32Array(N), cells = new Map<number, number[]>(), TOL = 2e-6
  // Punkte an derselben Stelle bekommen dieselbe Nummer
  let twice = false
  const cell = (x: number, y: number) => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 0
  for (let i = 0; i < N; i++) {
    const p = poly[i], fx = p.x * 1e5, fy = p.y * 1e5, x = Math.floor(fx), y = Math.floor(fy), ux = fx - x, uy = fy - y
    let hit = -1
    for (const dx of ux < 0.2 ? [0, -1] : ux > 0.8 ? [0, 1] : [0]) for (const dy of uy < 0.2 ? [0, -1] : uy > 0.8 ? [0, 1] : [0]) if (hit < 0) for (const j of cells.get(cell(x + dx, y + dy)) ?? []) if (Math.abs(poly[j].x - p.x) < TOL && Math.abs(poly[j].y - p.y) < TOL) { hit = j; break }
    if (hit >= 0) { id[i] = hit; twice = true } else { id[i] = i; const k = cell(x, y), l = cells.get(k); if (l) l.push(i); else cells.set(k, [i]) }
  }
  if (!twice) return [poly]
  // Dem Zug folgen. Kommt eine Kante, die vorher in Gegenrichtung lief (hin von a nach b, zurück von b nach a), ist der
  // Schlitz zu Ende: Alles dazwischen ist eine eigene Schleife.
  const stack: number[] = [], edge = new Map<number, number>(), key = (a: number, b: number) => id[a] * N + id[b], loops: number[][] = [], ends = new Set<number>()
  for (let i = 0; i <= N; i++) {
    const p = i % N, t = stack[stack.length - 1]
    if (t === undefined) { stack.push(p); continue }
    if (id[p] === id[t]) continue
    const k = edge.get(key(p, t))
    if (k === undefined) { edge.set(key(t, p), stack.length - 1); stack.push(p); continue }
    for (let j = k; j + 1 < stack.length; j++) edge.delete(key(stack[j], stack[j + 1]))
    const loop = stack.splice(k + 1); loop.pop()
    if (loop.length >= 3) loops.push(loop)
    ends.add(id[p]).add(id[t])
  }
  if (stack.length > 1 && id[stack[0]] === id[stack[stack.length - 1]]) stack.pop()
  if (!ends.size) return [poly]
  if (stack.length >= 3) loops.push(stack)
  // Der Fußpunkt eines Schlitzes mitten auf einer Kante gehört nicht zur Form
  const tidy = (l: number[]) => { for (let i = 0; i < l.length && l.length > 3; i++) { const p = l[i]; if (ends.has(id[p]) && distToSegment(poly[p], poly[l[(i + l.length - 1) % l.length]], poly[l[(i + 1) % l.length]]) < TOL) l.splice(i--, 1) } return l.map(i => poly[i]) }
  return loops.map(tidy).sort((a, b) => Math.abs(polyArea(b)) - Math.abs(polyArea(a)))
}
/** Verknüpfung zweier Mengen von Vielecken (jeweils vereinigt) → Flächen mit ihren Löchern */
export function clipAreas(op: 'ctIntersection' | 'ctDifference', subject: Vec2[][], clip: Vec2[][]): { outer: Vec2[]; holes: Vec2[][] }[] {
  const c = new CL.Clipper(), tree = new CL.PolyTree(), of = (l: Vec2[][]) => l.filter(p => p.length >= 3).map(p => oriented(p, true))
  c.AddPaths(of(subject), CL.PolyType.ptSubject, true); c.AddPaths(of(clip), CL.PolyType.ptClip, true)
  c.Execute(CL.ClipType[op], tree, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero)
  return treeAreas(tree)
}
function treeAreas(tree: any): { outer: Vec2[]; holes: Vec2[][] }[] {
  const out: { outer: Vec2[]; holes: Vec2[][] }[] = []
  const walk = (node: any) => {
    for (const ch of node.Childs()) {
      if (!ch.IsHole()) out.push({ outer: fromCL(ch.Contour()), holes: ch.Childs().map((h: any) => fromCL(h.Contour())) })
      walk(ch)
    }
  }
  walk(tree)
  return out
}
const oriented = (l: Vec2[], positive: boolean) => { const p = toCL(l); if (CL.Clipper.Orientation(p) !== positive) p.reverse(); return p }
/** Flächen mit Löchern und zusätzliche Vielecke (z. B. Wärmestege) zu einer Kupferform verschmelzen */
export function uniteAreas(areas: { outer: Vec2[]; holes?: Vec2[][] }[], extra: Vec2[][]): { outer: Vec2[]; holes: Vec2[][] }[] {
  const c = new CL.Clipper(), tree = new CL.PolyTree()
  c.AddPaths(areas.flatMap(a => [oriented(a.outer, true), ...(a.holes ?? []).filter(h => h.length >= 3).map(h => oriented(h, false))]), CL.PolyType.ptSubject, true)
  const ex = extra.filter(l => l.length >= 3).map(l => oriented(l, true))
  if (ex.length) c.AddPaths(ex, CL.PolyType.ptClip, true)
  c.Execute(CL.ClipType.ctUnion, tree, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero)
  return treeAreas(tree)
}
/** Vereinigung mehrerer Vielecke als Kantenzüge (Außenkonturen und Löcher, für evenOdd) */
export function unionPolys(polys: Vec2[][]): Vec2[][] {
  const c = new CL.Clipper(), out = new CL.Paths()
  c.AddPaths(polys.filter(l => l.length >= 3).map(l => oriented(l, true)), CL.PolyType.ptSubject, true)
  c.Execute(CL.ClipType.ctUnion, out, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero)
  return [...out].map(fromCL)
}
/**
 * Kantenzüge (Gerade-ungerade-Regel) um d nach außen (d > 0) oder innen (d < 0) versetzen. Mit `open` wird erst um d
 * abgetragen und dann wieder aufgetragen: Übrig bleiben die Teile, die mindestens 2·d breit sind.
 */
export function offsetLoops(loops: Vec2[][], d: number, open = false): Vec2[][] {
  const norm = new CL.Clipper()
  let cur = new CL.Paths()
  norm.AddPaths(loops.filter(l => l.length >= 3).map(toCL), CL.PolyType.ptSubject, true)
  norm.Execute(CL.ClipType.ctUnion, cur, CL.PolyFillType.pftEvenOdd, CL.PolyFillType.pftEvenOdd)
  for (const v of open ? [-Math.abs(d), Math.abs(d)] : [d]) {
    if (!cur.length) return []
    const co = new CL.ClipperOffset(2, 0.002 * GROW_SCALE), out = new CL.Paths()
    co.AddPaths(cur, CL.JoinType.jtRound, CL.EndType.etClosedPolygon)
    co.Execute(out, v * GROW_SCALE)
    cur = out
  }
  return [...cur].map(fromCL)
}
type PadGeo = Pick<Pad, 'at' | 'size' | 'rot' | 'shape' | 'rratio' | 'poly'>
/** Umriss eines Pads in Board-Koordinaten, wahlweise um grow aufgeweitet – auch für Pads mit eigener Form. */
export function padOutline(p: PadGeo, grow = 0): Vec2[] {
  if (!p.poly || p.poly.length < 3) return padPolygon(p.at, p.size, p.rot, p.shape, p.rratio, grow)
  return growPoly(p.poly, grow).map(q => add(rotate(q, p.rot), p.at))
}
/** Mitte der Bohrung (bei manchen Footprints liegt sie nicht in der Pad-Mitte) */
export const drillPos = (p: Pick<Pad, 'at' | 'rot' | 'drill'>): Vec2 => p.drill?.off ? add(p.at, rotate(p.drill.off, p.rot)) : p.at
/** Fräsweg der Bohrung in Board-Koordinaten: Mitte des Werkzeugs am Anfang (a) und Ende (b) – beim Rundloch dieselbe Stelle – und sein Radius */
export function drillAxis(p: Pick<Pad, 'at' | 'rot' | 'drill'>): { a: Vec2; b: Vec2; r: number } {
  const c = drillPos(p), d = p.drill?.d ?? 0, w = p.drill?.w ?? d
  if (Math.abs(d - w) < 1e-6) return { a: c, b: c, r: d / 2 }
  const half = Math.abs(d - w) / 2, v = rotate(d >= w ? { x: half, y: 0 } : { x: 0, y: half }, p.rot)
  return { a: { x: c.x - v.x, y: c.y - v.y }, b: { x: c.x + v.x, y: c.y + v.y }, r: Math.min(d, w) / 2 }
}
/** Umriss der Bohrung (Kreis oder Langloch) als Vieleck in Board-Koordinaten, wahlweise um grow aufgeweitet */
export function drillOutline(p: Pick<Pad, 'at' | 'rot' | 'drill'>, grow = 0, steps?: number): Vec2[] {
  const { a, b, r } = drillAxis(p), R = r + grow, n = steps ?? circleSteps(R)
  if (R <= 0) return []
  if (a === b) return circlePoints(a, R, n)
  const t0 = Math.atan2(b.y - a.y, b.x - a.x), h = n / 2, out: Vec2[] = []
  for (let i = 0; i <= h; i++) { const t = t0 - Math.PI / 2 + Math.PI * i / h; out.push({ x: b.x + R * Math.cos(t), y: b.y + R * Math.sin(t) }) }
  for (let i = 0; i <= h; i++) { const t = t0 + Math.PI / 2 + Math.PI * i / h; out.push({ x: a.x + R * Math.cos(t), y: a.y + R * Math.sin(t) }) }
  return out
}
/** Strecke a–b mit runden Enden (halbe Breite r) als Vieleck */
export const capsule = (a: Vec2, b: Vec2, r: number, n = circleSteps(r)): Vec2[] => {
  if (dist(a, b) < 1e-9) return circlePoints(a, r, n)
  const t0 = Math.atan2(b.y - a.y, b.x - a.x), h = n / 2, out: Vec2[] = []
  for (const [c, t1] of [[b, t0 - Math.PI / 2], [a, t0 + Math.PI / 2]] as const) for (let i = 0; i <= h; i++) { const t = t1 + Math.PI * i / h; out.push({ x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) }) }
  return out
}
/** Dünner (mm) ist keine Strichbreite, sondern ein Platzhalter: Gefüllte Formen haben dann keinen Rand, Linien werden so breit gezeichnet */
export const HAIR = 0.01
/** Fläche einer Zeichnung (Füllung und Strichbreite) als geschlossene Vielecke; Löcher sind über einen Steg angebunden. */
export function shapeAreas(s: Shape, minW = 0.1): Vec2[][] {
  if (s.t === 'circle' && s.fill) return [circlePoints(s.c, s.r + Math.max(0, s.w) / 2)]
  if (s.t === 'poly' && s.fill && !(s.w >= HAIR)) return s.pts.length >= 3 ? [s.pts] : []
  const r = (s.w > 0 ? Math.max(s.w, HAIR) : minW) / 2, closed = s.t === 'poly'
  if (s.t === 'circle') return [s.r > r ? keyhole(circlePoints(s.c, s.r + r), [circlePoints(s.c, s.r - r)]) : circlePoints(s.c, s.r + r)]
  const line = s.t === 'line' ? [s.a, s.b] : s.t === 'arc' ? arcPoints(s.a, s.m, s.b, 1) : s.pts
  const parts = line.slice(closed ? 0 : 1).map((p, i) => closed ? capsule(p, line[(i + 1) % line.length], r) : capsule(line[i], p, r))
  if (s.t === 'poly' && s.fill && s.pts.length >= 3) parts.push(s.pts)
  return parts.length < 2 ? parts : uniteAreas([{ outer: parts[0] }], parts.slice(1)).map(a => keyhole(a.outer, a.holes))
}
/** Restring eines Durchsteckpads wie in der DRC: der engste Steg zwischen Bohrung und Padrand; negativ, wenn sie herausragt. */
export function padRing(p: Pad): number {
  if (p.type !== 'thru' || !p.drill) return Infinity
  // übliche Formen mit mittiger Bohrung: die engste Stelle liegt auf einer der beiden Pad-Achsen
  if (!p.poly && !p.drill.off) return Math.min(p.size.x - p.drill.d, p.size.y - (p.drill.w ?? p.drill.d)) / 2
  // eigene Form oder versetzte Bohrung: kleinster Abstand des Fräswegs zum Padrand
  const o = padOutline(p), { a, b, r } = drillAxis(p), out = (q: Vec2) => pointInPoly(q.x, q.y, o) ? 0 : distToLoop(q, o), far = Math.max(out(a), out(b))
  if (far > 0) return -far - r
  let m = Infinity
  for (let i = 0, j = o.length - 1; i < o.length; j = i++) m = Math.min(m, distToSegment(a, o[j], o[i]), distToSegment(b, o[j], o[i]), distToSegment(o[i], a, b))
  return m - r
}
/** Eigene Umrissform und passendes size (symmetrisch um den Bezugspunkt) aus Punkten im Pad-System */
export function customPad(poly: Vec2[]): { shape: 'custom'; poly: Vec2[]; size: Vec2 } {
  let x = 0, y = 0
  for (const q of poly) { x = Math.max(x, Math.abs(q.x)); y = Math.max(y, Math.abs(q.y)) }
  return { shape: 'custom', poly, size: { x: 2 * x, y: 2 * y } }
}

/** Abweichung der Strecke a–b vom nächsten Vielfachen von 45° in Grad (0 für sehr kurze Stücke) */
export function angleOff(a: Vec2, b: Vec2): number {
  const dx = b.x - a.x, dy = b.y - a.y
  if (Math.hypot(dx, dy) < 0.01) return 0
  const deg = Math.atan2(dy, dx) * 180 / Math.PI
  return Math.abs(deg - Math.round(deg / 45) * 45)
}
