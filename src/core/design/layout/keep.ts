// Was auf einer schon angeordneten Platine bewusst sitzt und beim Neuanordnen stehen bleibt: Kabelstecker, Buchsen, Taster und
// das Funkmodul an ihrer Kante, spiegelbildlich oder in einer Reihe gesetzte Stecker (Motoranschlüsse), Befestigungslöcher.
// Dazu: Ecken bzw. Arme, an die vier Motoranschlüsse gehören.
import type { Board, Vec2 } from '../../model'
import { distToSegment, pointInPoly, polyArea } from '../../geom'
import { isRectBoard } from '../../schematic/toBoard'
import { fpId } from '../place'
import { maskOf, partBoxes, unite, type Box } from './geo'
import { analyse } from './roles'

/** Höchstabstand zur Kante (mm), bis zu dem ein Teil als „an der Kante" gilt (Richtwert) */
const EDGE = 3
const mid = (b: Box): Vec2 => ({ x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2 })

/**
 * Bezeichner der Teile, die stehen bleiben. Leer, wenn die Platine noch nicht angeordnet ist (Bauteile liegen neben der
 * Platine oder übereinander) – dann gibt es nichts zu bewahren.
 */
export function settled(board: Board): string[] {
  const o = board.outline[0]; if (!o || o.length < 3) return []
  const inside = (p: Vec2) => pointInPoly(p.x, p.y, o), parts = board.footprints.map((f, i) => ({ f, i, r: partBoxes(f).rects })).filter(p => p.f.ref && p.f.pads.length)
  if (parts.length < 2) return []
  const box = new Map(parts.map(p => [p.i, unite(p.r)] as const)), out = parts.filter(p => !p.f.pads.some(q => inside(q.at)))
  const hit = new Set<number>()
  for (let a = 0; a < parts.length; a++) for (let b = a + 1; b < parts.length; b++) {
    if (!(maskOf(parts[a].f) & maskOf(parts[b].f))) continue
    if (parts[a].r.some(p => parts[b].r.some(q => Math.min(p[2], q[2]) - Math.max(p[0], q[0]) > 0.6 && Math.min(p[3], q[3]) - Math.max(p[1], q[1]) > 0.6))) { hit.add(parts[a].i); hit.add(parts[b].i) }
  }
  if (out.length > 0.05 * parts.length || hit.size > 0.2 * parts.length) return []
  const roles = analyse(board, new Set()).parts, free = !isRectBoard(board), bb = board.bbox, c = { x: (bb.minX + bb.maxX) / 2, y: (bb.minY + bb.maxY) / 2 }
  const gap = (b: Box) => Math.min(...[[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]], [(b[0] + b[2]) / 2, b[1]], [(b[0] + b[2]) / 2, b[3]], [b[0], (b[1] + b[3]) / 2], [b[2], (b[1] + b[3]) / 2]]
    .map(([x, y]) => inside({ x, y }) ? Math.min(...o.map((p, i) => distToSegment({ x, y }, p, o[(i + 1) % o.length]))) : 0))
  const conns = parts.filter(p => roles.get(p.i)?.kind === 'conn')
  /** gleicher Stecker auf der anderen Seite der Mitte (gespiegelt) oder mindestens drei in gleichem Abstand auf einer Linie */
  const paired = (i: number): boolean => {
    const f = board.footprints[i], m = mid(box.get(i)!), like = conns.filter(q => q.i !== i && fpId(q.f) === fpId(f)).map(q => mid(box.get(q.i)!)), near = (a: Vec2, b: Vec2) => Math.abs(a.x - b.x) < 0.7 && Math.abs(a.y - b.y) < 0.7
    if (like.some(q => near(q, { x: 2 * c.x - m.x, y: m.y }) || near(q, { x: m.x, y: 2 * c.y - m.y }) || near(q, { x: 2 * c.x - m.x, y: 2 * c.y - m.y }))) return true
    return (['x', 'y'] as const).some(k => { const v = k === 'x' ? 'y' : 'x', l = [m, ...like.filter(q => Math.abs(q[v] - m[v]) < 0.1)].map(q => q[k]).sort((a, b) => a - b); return l.length >= 3 && l.slice(2).every((x, j) => Math.abs(x - 2 * l[j + 1] + l[j]) < 0.1) })
  }
  return parts.filter(p => {
    const k = roles.get(p.i)?.kind
    if (hit.has(p.i) && k !== 'rf') return false
    if (k === 'hole') return true
    // Lagesensor in der Mitte: seine Lage gehört zur Funktion
    if (k === 'ic' && /Sensor_Motion|\bLGA-1[46]|MPU-?\d{4}|ICM-?\d{5}|LSM6|BMI\d{3}/i.test(fpId(p.f) + ' ' + p.f.value)) return Math.hypot(mid(box.get(p.i)!).x - c.x, mid(box.get(p.i)!).y - c.y) < 0.1 * Math.hypot(bb.maxX - bb.minX, bb.maxY - bb.minY)
    if (k !== 'conn' && k !== 'button' && k !== 'rf') return false
    return free || gap(box.get(p.i)!) <= EDGE || (k === 'conn' && paired(p.i))
  }).map(p => p.f.ref)
}

/** Vier Motoranschlüsse (zwei oder drei Pole, Netze eines Motors) – sonst leer */
export function motorPlugs(board: Board): number[] {
  const r = [...analyse(board, new Set()).parts.values()].filter(p => p.kind === 'conn' && board.footprints[p.fi].pads.length <= 4 && board.footprints[p.fi].pads.some(q => /(^|[/_])M(OT(OR)?)?_?\d+([_+\-AB]|$)/i.test(board.nets[q.net] ?? ''))).map(p => p.fi)
  return r.length === 4 ? r : []
}
/** Hat der Umriss vier Arme (Ausleger)? Dann füllt er seine umschließende Fläche schlecht. */
export function hasArms(board: Board): boolean {
  const o = board.outline[0], bb = board.bbox
  return !!o && o.length > 8 && Math.abs(polyArea(o)) < 0.72 * (bb.maxX - bb.minX) * (bb.maxY - bb.minY) && new Set(tips(o).map(p => `${p.x}/${p.y}`)).size === 4
}
/** Die vier Ecken bzw. Armspitzen: in jeder Diagonalrichtung der äußerste Punkt des Umrisses */
export const tips = (o: Vec2[]): Vec2[] => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => o.reduce((b, p) => p.x * sx + p.y * sy > b.x * sx + b.y * sy ? p : b))
