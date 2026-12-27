// Platzbedarf für das Setzen von Hand: Rechtecke, die mit ihrem Bauteil gedreht sind (ein Teil auf einem schrägen Arm braucht
// nicht das große achsparallele Rechteck), Prüfung gegeneinander, gegen Umriss und Sperrbereiche. Maße in mm.
import type { Board, Footprint, Vec2 } from '../core/model'
import { moveFootprint, bodyBox, rotateFootprint } from '../core/edit/edit'
import { chainLoops, padOutline, pointInPoly, polyArea, rotate } from '../core/geom'
import { isConnector, mouthOf, type Side } from '../core/design/place'
import { partBox } from './picture'

export type Box = [number, number, number, number]
/** Rechteck im um rot gedrehten System; aabb = achsparallel auf der Platine */
export interface Rect { rot: number; box: Box; aabb: Box }
const EPS = 0.01
export const mid = (b: Box): Vec2 => ({ x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2 })
export const corners = (b: Box): Vec2[] => [{ x: b[0], y: b[1] }, { x: b[2], y: b[1] }, { x: b[2], y: b[3] }, { x: b[0], y: b[3] }]
export const boxAround = (p: Vec2[]): Box => [Math.min(...p.map(q => q.x)), Math.min(...p.map(q => q.y)), Math.max(...p.map(q => q.x)), Math.max(...p.map(q => q.y))]
export const hull = (bs: Box[]): Box => [Math.min(...bs.map(b => b[0])), Math.min(...bs.map(b => b[1])), Math.max(...bs.map(b => b[2])), Math.max(...bs.map(b => b[3]))]
export const shift = (b: Box, d: Vec2): Box => [b[0] + d.x, b[1] + d.y, b[2] + d.x, b[3] + d.y]
const meet = (a: Box, b: Box) => a[0] < b[2] - EPS && a[2] > b[0] + EPS && a[1] < b[3] - EPS && a[3] > b[1] + EPS

/** Schräglage gegen das Raster: 0 bis unter 90° */
export const skewOf = (rot: number) => { const r = ((rot % 90) + 90) % 90; return r < 0.01 || r > 89.99 ? 0 : r }
export const world = (r: Rect): Vec2[] => r.rot ? corners(r.box).map(p => rotate(p, r.rot)) : corners(r.box)
const rect = (box: Box, rot: number): Rect => ({ rot, box, aabb: rot ? boxAround(corners(box).map(p => rotate(p, rot))) : box })
export const shiftRect = (r: Rect, d: Vec2): Rect => ({ rot: r.rot, box: shift(r.box, r.rot ? rotate(d, -r.rot) : d), aabb: shift(r.aabb, d) })
/** alles in einem Rechteck des Systems rot */
export const hullIn = (rs: Rect[], rot: number): Box => hull(rs.map(r => r.rot === rot ? r.box : boxAround(world(r).map(p => rot ? rotate(p, -rot) : p))))

/** Rechtecke zweier Teile überdecken sich */
export function meetRect(a: Rect, b: Rect): boolean {
  if (!meet(a.aabb, b.aabb)) return false
  if (a.rot === b.rot) return a.rot === 0 || meet(a.box, b.box)
  // Trennachsen: überdecken sich die Hüllen in beiden Systemen, überdecken sich auch die Rechtecke
  return meet(a.box, hullIn([b], a.rot)) && meet(b.box, hullIn([a], b.rot))
}
/** Wie weit b (im System von a) in a steckt: kleinste Verschiebung von b auf der Platine, die beide trennt */
export function wayOut(fix: Rect, move: Rect): Vec2 {
  const m = hullIn([move], fix.rot), f = fix.box, w = [{ x: f[2] - m[0], y: 0 }, { x: f[0] - m[2], y: 0 }, { x: 0, y: f[3] - m[1] }, { x: 0, y: f[1] - m[3] }].sort((p, q) => Math.hypot(p.x, p.y) - Math.hypot(q.x, q.y))[0]
  const l = Math.hypot(w.x, w.y) || 1
  return rotate({ x: w.x * (1 + 0.05 / l), y: w.y * (1 + 0.05 / l) }, fix.rot)
}

/** Strecke berührt das Innere des Rechtecks (Liang-Barsky) */
function crossesBox(a: Vec2, b: Vec2, r: Box): boolean {
  let t0 = 0, t1 = 1
  for (const [p, q] of [[a.x - b.x, a.x - r[0]], [b.x - a.x, r[2] - a.x], [a.y - b.y, a.y - r[1]], [b.y - a.y, r[3] - a.y]]) {
    if (Math.abs(p) < 1e-12) { if (q <= 0) return false; continue }
    const t = q / p
    if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t)
    if (t0 >= t1) return false
  }
  return true
}
const loopHits = (l: Vec2[], r: Box) => l.some((p, i) => crossesBox(p, l[(i + 1) % l.length], r))
const less = (b: Box): Box => [b[0] + EPS, b[1] + EPS, b[2] - EPS, b[3] - EPS]
const turned = new WeakMap<Vec2[], Map<number, Vec2[]>>()
const inFrame = (l: Vec2[], rot: number): Vec2[] => { if (!rot) return l; let m = turned.get(l); if (!m) turned.set(l, m = new Map()); let t = m.get(rot); if (!t) m.set(rot, t = l.map(p => rotate(p, -rot))); return t }
export function polyMeets(poly: Vec2[], r: Rect): boolean {
  const p = inFrame(poly, r.rot), s = less(r.box)
  return pointInPoly(mid(s).x, mid(s).y, p) || pointInPoly(p[0].x, p[0].y, corners(s)) || loopHits(p, s)
}
/** Rechteck ganz auf der Platine (Rand erlaubt) */
/** Punkt neben der Platine oder in einem Ausschnitt */
export const besideBoard = (b: Board, p: Vec2): boolean => !!b.outline[0] && b.outline.some((l, i) => pointInPoly(p.x, p.y, l) === i > 0)
/** Kupfer neben der Platine: Das gibt es auf der fertigen Platine nicht. Mit from nur, was ab diesen Stellen neu dazukam */
export function strayCopper(b: Board, from: { tracks: number; vias: number } = { tracks: 0, vias: 0 }): { what: string; net: number; at: Vec2; layer?: string }[] {
  const near = (p: Vec2) => `${Math.round(p.x * 100) / 100}/${Math.round(p.y * 100) / 100}`.replace(/\./g, ',')
  return [...b.vias.slice(from.vias).filter(v => besideBoard(b, v.at)).map(v => ({ what: `Via bei ${near(v.at)} liegt neben der Platine oder in einem Ausschnitt.`, net: v.net, at: v.at })),
    ...b.tracks.slice(from.tracks).flatMap(t => { const p = [t.a, t.b].find(q => besideBoard(b, q)); return p ? [{ what: `Bahn bei ${near(p)} liegt neben der Platine oder in einem Ausschnitt.`, net: t.net, at: p, layer: t.layer }] : [] })]
}
export function onBoard(b: Board, r: Rect): boolean {
  if (!b.outline[0]) return false
  const s = less(r.box), m = mid(s)
  return b.outline.every((l0, i) => { const l = inFrame(l0, r.rot); return !loopHits(l, s) && (i ? !pointInPoly(m.x, m.y, l) && !pointInPoly(l[0].x, l[0].y, corners(s)) : pointInPoly(m.x, m.y, l)) })
}

/** achsparallele Hülle des Hofs, nur zur Auskunft */
export const courtBox = (f: Footprint): Box => { const b = partBox(f); return b ? [b.x0, b.y0, b.x1, b.y1] : [f.at.x, f.at.y, f.at.x, f.at.y] }
const alone = (f: Footprint): Board => ({ footprints: [f] }) as Board
/** in der eigenen Schräglage messen: Bauteil gerade drehen, messen, Rechteck zurückdrehen */
function measured(f: Footprint, how: (g: Footprint) => Box[]): Rect[] {
  const rot = skewOf(f.rot); if (!rot) return how(f).map(b => rect(b, 0))
  const g = rotateFootprint(alone(f), 0, -rot).footprints[0], at = rotate(f.at, -rot)
  return how(g).map(b => rect(shift(b, { x: at.x - f.at.x, y: at.y - f.at.y }), rot))
}
/**
 * Hof als Rechtecke: Ein Funkmodul hat neben der Antenne breite Sperrflügel – als ein großes Rechteck sperrte sein Hof auch
 * den Platz neben dem Modulkörper. Höfe aus waagerechten und senkrechten Linien werden deshalb in Streifen zerlegt.
 */
export const courtRects = (f: Footprint): Rect[] => measured(f, g => {
  const box = courtBox(g), full = (box[2] - box[0]) * (box[3] - box[1]), loop = chainLoops(g.graphics.filter(q => /CrtYd$/.test(q.layer) && q.layer.startsWith(g.side === 'bottom' ? 'B' : 'F')).map(q => q.shape)).sort((a, b) => Math.abs(polyArea(b)) - Math.abs(polyArea(a)))[0]
  if (!loop || Math.abs(polyArea(loop)) > full * 0.9 || !loop.every((p, i) => { const q = loop[(i + 1) % loop.length]; return Math.abs(p.x - q.x) < 1e-3 || Math.abs(p.y - q.y) < 1e-3 })) return [box]
  const cuts = (v: number[]) => [...new Set(v.map(x => Math.round(x * 1e3) / 1e3))].sort((a, b) => a - b), xs = cuts(loop.map(p => p.x)), ys = cuts(loop.map(p => p.y)), out: Box[] = []
  for (let j = 1; j < ys.length; j++) for (let i = 1, from = -1; i <= xs.length; i++) {
    const inside = i < xs.length && pointInPoly((xs[i - 1] + xs[i]) / 2, (ys[j - 1] + ys[j]) / 2, loop)
    if (inside && from < 0) from = i - 1
    if (!inside && from >= 0) { out.push([xs[from], ys[j - 1], xs[i - 1], ys[j]]); from = -1 }
  }
  return out.length ? out : [box]
})
/** Körper und Pads: das muss auf der Platine liegen, der Hof darf überstehen */
export const bodyRect = (f: Footprint): Rect => measured(f, g => [bodyBox(g)])[0]
/** Pads samt Abstand, den sie zur Kante brauchen */
export const padsRect = (f: Footprint, grow: number): Rect | null => f.pads.some(p => p.type !== 'np_thru') ? measured(f, g => [boxAround(g.pads.filter(p => p.type !== 'np_thru').flatMap(p => padOutline(p, grow)))])[0] : null
export const moved = (f: Footprint, d: Vec2) => moveFootprint(alone(f), 0, d).footprints[0]

/** Steckseite: wie bei der automatischen Anordnung; bei liegenden Steckern ohne klaren Überstand die Seite gegenüber den Kontakten */
export function mouth(f: Footprint): Side | undefined {
  const m = mouthOf(f); if (m || !isConnector(f) || !/Horizontal|_RA_|RightAngle/i.test(f.lib + (f.props.FootprintId ?? ''))) return m
  const pins = f.pads.filter(p => /^\d+$/.test(p.num) && p.type !== 'np_thru'); if (!pins.length) return undefined
  const c = mid(bodyBox(f)), n = mid(boxAround(pins.map(p => p.at))), d = { x: c.x - n.x, y: c.y - n.y }
  if (Math.max(Math.abs(d.x), Math.abs(d.y)) < 0.5) return undefined
  return Math.abs(d.x) > Math.abs(d.y) ? d.x > 0 ? 'right' : 'left' : d.y > 0 ? 'bottom' : 'top'
}
