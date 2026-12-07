import type { Vec2, Shape } from './model'

export const DEG = Math.PI / 180

/** KiCad-Drehung (y nach unten, positiver Winkel = gegen den Uhrzeigersinn am Bildschirm). */
export function rotate(p: Vec2, deg: number): Vec2 {
  if (!deg) return { x: p.x, y: p.y }
  const a = deg * DEG, c = Math.cos(a), s = Math.sin(a)
  return { x: p.x * c + p.y * s, y: -p.x * s + p.y * c }
}
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y })
export const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y)

/** Kreis durch drei Punkte → Polylinie von a über m nach b. */
export function arcPoints(a: Vec2, m: Vec2, b: Vec2, maxSeg = 0.15): Vec2[] {
  const d = 2 * (a.x * (m.y - b.y) + m.x * (b.y - a.y) + b.x * (a.y - m.y))
  if (Math.abs(d) < 1e-9) return [a, b]
  const a2 = a.x * a.x + a.y * a.y, m2 = m.x * m.x + m.y * m.y, b2 = b.x * b.x + b.y * b.y
  const cx = (a2 * (m.y - b.y) + m2 * (b.y - a.y) + b2 * (a.y - m.y)) / d
  const cy = (a2 * (b.x - m.x) + m2 * (a.x - b.x) + b2 * (m.x - a.x)) / d
  const r = Math.hypot(a.x - cx, a.y - cy)
  const t0 = Math.atan2(a.y - cy, a.x - cx)
  let t1 = Math.atan2(m.y - cy, m.x - cx)
  let t2 = Math.atan2(b.y - cy, b.x - cx)
  // Richtung so wählen, dass m zwischen a und b liegt
  const norm = (t: number) => { while (t < 0) t += 2 * Math.PI; while (t >= 2 * Math.PI) t -= 2 * Math.PI; return t }
  const dm = norm(t1 - t0), db = norm(t2 - t0)
  const sweep = dm <= db ? db : db - 2 * Math.PI
  const n = Math.max(2, Math.ceil(Math.abs(sweep) * r / maxSeg))
  const pts: Vec2[] = []
  for (let i = 0; i <= n; i++) {
    const t = t0 + sweep * i / n
    pts.push({ x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) })
  }
  pts[0] = a; pts[n] = b
  return pts
}

export function circlePoints(c: Vec2, r: number, n = 48): Vec2[] {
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

/** Kantenzüge (Edge.Cuts) zu geschlossenen Konturen verketten. */
export function chainLoops(shapes: Shape[], tol = 0.02): Vec2[][] {
  const loops: Vec2[][] = []
  const segs: Vec2[][] = []
  for (const s of shapes) {
    if (s.t === 'circle') loops.push(circlePoints(s.c, s.r, 64))
    else if (s.t === 'poly') loops.push(s.pts.slice())
    else if (s.t === 'line') { if (dist(s.a, s.b) > 1e-6) segs.push([s.a, s.b]) }
    else segs.push(arcPoints(s.a, s.m, s.b, 0.1))
  }
  const used = new Array(segs.length).fill(false)
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue
    used[i] = true
    const loop = segs[i].slice()
    let grew = true
    while (grew && dist(loop[0], loop[loop.length - 1]) > tol) {
      grew = false
      const end = loop[loop.length - 1]
      let best = -1, bestD = tol, rev = false
      for (let j = 0; j < segs.length; j++) {
        if (used[j]) continue
        const d0 = dist(segs[j][0], end), d1 = dist(segs[j][segs[j].length - 1], end)
        if (d0 <= bestD) { best = j; bestD = d0; rev = false }
        if (d1 <= bestD) { best = j; bestD = d1; rev = true }
      }
      if (best >= 0) {
        used[best] = true
        const s = rev ? segs[best].slice().reverse() : segs[best]
        for (let k = 1; k < s.length; k++) loop.push(s[k])
        grew = true
      }
    }
    if (loop.length >= 3 && dist(loop[0], loop[loop.length - 1]) <= Math.max(tol, 0.2)) {
      loop.pop()
      loops.push(loop)
    }
  }
  loops.sort((a, b) => Math.abs(polyArea(b)) - Math.abs(polyArea(a)))
  return loops
}

export function pointInPoly(x: number, y: number, p: Vec2[]): boolean {
  let inside = false
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    if ((p[i].y > y) !== (p[j].y > y) && x < (p[j].x - p[i].x) * (y - p[i].y) / (p[j].y - p[i].y) + p[i].x) inside = !inside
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
    const n = 8
    const corners = [[hw - r, hh - r, 0], [-(hw - r), hh - r, 90], [-(hw - r), -(hh - r), 180], [hw - r, -(hh - r), 270]]
    for (const [cx, cy, a0] of corners)
      for (let i = 0; i <= n; i++) { const t = (a0 + 90 * i / n) * DEG; pts.push({ x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) }) }
  }
  return pts.map(p => add(rotate(p, rot), at))
}

/** Abweichung der Strecke a–b vom nächsten Vielfachen von 45° in Grad (0 für sehr kurze Stücke) */
export function angleOff(a: Vec2, b: Vec2): number {
  const dx = b.x - a.x, dy = b.y - a.y
  if (Math.hypot(dx, dy) < 0.01) return 0
  const deg = Math.atan2(dy, dx) * 180 / Math.PI
  return Math.abs(deg - Math.round(deg / 45) * 45)
}
