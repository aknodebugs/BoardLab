// Messen in der 3D-Ansicht: Fangpunkte auf der Platine (Pad-Mitten, Bohrungen, Vias, Ecken, Kanten) und die Maße zwischen zwei
// Punkten. Gerechnet wird mit den Koordinaten der Platinendatei, nicht mit Bildpunkten.
import { type Board, type Side, type Vec2 } from '@core/model'
import { padOutline, pointInPoly } from '@core/geom'
import { drills } from './holes'

export type SnapKind = 'pad' | 'hole' | 'via' | 'corner' | 'edge' | 'part' | 'free'
export interface SnapPoint {
  /** Punkt auf der Platine (mm, y nach unten) */
  pt: Vec2
  kind: SnapKind
  /** Was gefangen wurde, z. B. „Pad U1.3" */
  text: string
  side: Side
  /** Höhe über der Platinenseite in mm (0 auf der Platine), bei einem Bauteil die Oberkante an dieser Stelle */
  h: number
  /** woher die Bauhöhe stammt: 3D-Modell, Datei oder geschätzt */
  hSrc?: string
  ref?: string
}
export interface Measurement { a: SnapPoint; b: SnapPoint; dx: number; dy: number; dist: number; /** Höhenunterschied, wenn beide Punkte auf derselben Seite liegen und mindestens einer auf einem Bauteil */ dh?: number }

const de = (v: number, d = 2) => v.toFixed(d).replace('.', ',')
export const mm = (v: number, d = 2) => `${de(v, d)} mm`

/** Kreis hinter einem Umrissring: Mitte und Halbmesser, wenn alle Ecken und Kantenmitten (fast) gleich weit von der Mitte liegen */
export function roundOpening(ring: readonly Vec2[]): { c: Vec2; r: number } | null {
  if (ring.length < 8) return null
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const p of ring) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y) }
  const c = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, r = (x1 - x0 + y1 - y0) / 4, tol = Math.max(0.02, r * 0.02)
  if (r <= 0 || ring.some(p => Math.abs(Math.hypot(p.x - c.x, p.y - c.y) - r) > tol)) return null
  // ein Achteck ist kein Loch: auch die Kantenmitten müssen auf dem Kreis liegen
  return ring.some((p, i) => { const q = ring[(i + 1) % ring.length]; return Math.hypot((p.x + q.x) / 2 - c.x, (p.y + q.y) / 2 - c.y) < r * 0.96 - tol }) ? null : { c, r }
}

/** Fangpunkte einer Platine, je Seite einmal vorbereitet */
export class Snapper {
  private pads: Record<Side, { c: Vec2; r: number; text: string; o: Vec2[]; ref: string }[]> = { top: [], bottom: [] }
  private holes: { c: Vec2; r: number; text: string; kind: 'hole' | 'via'; top: boolean; bottom: boolean }[] = []
  private corners: Vec2[] = []
  private edges: [Vec2, Vec2][] = []
  constructor(readonly board: Board) {
    for (const f of board.footprints) for (const p of f.pads) {
      const name = `Pad ${f.ref || '?'}${p.num ? '.' + p.num : ''}`
      for (const [side, cu] of [['top', 'F.Cu'], ['bottom', 'B.Cu']] as const) if (p.type !== 'np_thru' && (p.type === 'thru' || p.layers.includes(cu))) this.pads[side].push({ c: p.at, r: Math.hypot(p.size.x, p.size.y) / 2, text: name, o: padOutline(p), ref: f.ref })
    }
    for (const d of drills(board)) this.holes.push({ c: d.c, r: d.r, kind: d.via ? 'via' : 'hole', text: `${d.via ? 'Via' : d.plated ? 'Bohrung' : 'Loch'} ${mm(d.r * 2)}${d.slot ? ' (Langloch)' : ''}`, top: d.z0 === 0, bottom: d.z1 >= board.thickness })
    // Befestigungslöcher sind oft als runder Ausschnitt im Umriss gezeichnet (EasyEDA): auch dort ist die Mitte gemeint
    for (const ring of board.outline) { const o = roundOpening(ring); if (o && board.outline.some(q => q !== ring && pointInPoly(o.c.x, o.c.y, q) && pointInPoly(ring[0].x, ring[0].y, q))) this.holes.push({ ...o, kind: 'hole', text: `Öffnung ${mm(o.r * 2)}`, top: true, bottom: true }) }
    for (const ring of board.outline) ring.forEach((p, i) => {
      const a = ring[(i - 1 + ring.length) % ring.length], b = ring[(i + 1) % ring.length]
      this.edges.push([p, b])
      // Ecke nur bei deutlichem Knick zwischen zwei längeren Kanten – ein Bogen besteht aus vielen kleinen Knicken
      const u = { x: p.x - a.x, y: p.y - a.y }, v = { x: b.x - p.x, y: b.y - p.y }, lu = Math.hypot(u.x, u.y), lv = Math.hypot(v.x, v.y)
      if (lu > 1e-6 && lv > 1e-6 && (u.x * v.x + u.y * v.y) / (lu * lv) < 0.95) this.corners.push(p)
    })
  }

  /** Nächster Fangpunkt um p; tol = Fangradius in mm. Ohne Treffer der freie Punkt selbst. */
  snap(p: Vec2, side: Side, tol: number): SnapPoint {
    let best: SnapPoint = { pt: p, kind: 'free', text: 'freier Punkt', side, h: 0 }, score = tol
    // Rang: kleinerer Wert gewinnt. Ecken und Mitten ziehen stärker als Kanten, die überall in der Nähe liegen.
    const take = (d: number, weight: number, s: Omit<SnapPoint, 'side' | 'h'>) => { const q = d * weight; if (d <= tol && q < score) { score = q; best = { ...s, side, h: 0 } } }
    for (const h of this.holes) if (side === 'top' ? h.top : h.bottom) { const d = Math.hypot(h.c.x - p.x, h.c.y - p.y); if (d < h.r + tol) take(d < h.r ? Math.min(d * 0.35, tol * 0.6) : d, 0.7, { pt: h.c, kind: h.kind, text: h.text }) }
    for (const q of this.pads[side]) {
      const d = Math.hypot(q.c.x - p.x, q.c.y - p.y)
      if (d > q.r + tol) continue
      // irgendwo im Pad geklickt: die Mitte ist gemeint, auch wenn sie weiter weg liegt als der Fangradius
      const inside = d <= q.r && pointInPoly(p.x, p.y, q.o)
      take(inside ? Math.min(d, tol * 0.6) : d, 0.8, { pt: q.c, kind: 'pad', text: q.text, ref: q.ref })
    }
    for (const c of this.corners) take(Math.hypot(c.x - p.x, c.y - p.y), 0.6, { pt: c, kind: 'corner', text: 'Ecke' })
    if (best.kind === 'free') for (const [a, b] of this.edges) {
      const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0, q = { x: a.x + t * dx, y: a.y + t * dy }
      take(Math.hypot(q.x - p.x, q.y - p.y), 1, { pt: q, kind: 'edge', text: 'Kante' })
    }
    return best
  }
}

/** Maße zwischen zwei Punkten (in der Platinenebene; Höhen getrennt). dy ist positiv nach oben wie auf dem Bildschirm der Draufsicht. */
export function measure(a: SnapPoint, b: SnapPoint): Measurement {
  const dx = b.pt.x - a.pt.x, dy = a.pt.y - b.pt.y
  return { a, b, dx, dy, dist: Math.hypot(dx, dy), ...(a.side === b.side && (a.h > 0 || b.h > 0) ? { dh: b.h - a.h } : {}) }
}
/** Gibt es den Punkt noch? Nach einer Änderung an der Platine wäre ein Maß zu einem verschobenen Pad falsch; Bauhöhen können sich mit jedem Modell ändern. */
export const stillThere = (s: Snapper, p: SnapPoint): boolean => {
  if (p.kind === 'free') return true
  if (p.kind === 'part') return false
  const q = s.snap(p.pt, p.side, 0.02)
  return q.kind === p.kind && q.text === p.text && Math.hypot(q.pt.x - p.pt.x, q.pt.y - p.pt.y) < 0.005
}
/** Messung in Worten, z. B. für die Zwischenablage */
export function measureText(m: Measurement): string {
  const h = (p: SnapPoint) => p.h > 0 ? ` (Höhe ${mm(p.h)}${p.hSrc ? ', ' + p.hSrc : ''})` : ''
  return `${m.a.text}${h(m.a)} → ${m.b.text}${h(m.b)}: ${mm(m.dist)}, dx ${mm(Math.abs(m.dx))}, dy ${mm(Math.abs(m.dy))}${m.dh !== undefined ? `, Höhenunterschied ${mm(Math.abs(m.dh))}` : ''}`
}
