// Platinenumriss aus Maßen: Rechteck mit Eckradius, Kreis, Vieleck (auch mit Bögen) und Rahmen aus Mitte und Armen.
// Bögen bleiben Bögen: Sie stehen als Linien und Bögen auf Edge.Cuts (so gehen sie nach KiCad hinaus, und die Skizze
// erkennt sie wieder), der Kantenzug in board.outline ist daraus in feine Schritte aufgeteilt. Rein, Einheit mm.
import type { Board, Shape, Vec2 } from '../model'
import { boardOutline, chainLoops, offsetLoops, polyArea, rotate, unionPolys } from '../geom'
import { selfCross } from '../contour'
import { loopCurves } from '../sketch/build'
import { bareOutline, ownOutline, withPartLoops } from '../contour'

/** Ecke eines Vielecks; via = Punkt, durch den der Bogen von der vorigen Ecke hierher läuft */
export interface OutlinePoint extends Vec2 { via?: Vec2 }
export interface CutSpec { x?: number; y?: number; diameter?: number; width?: number; height?: number; radius?: number; points?: OutlinePoint[] }
export interface FrameSpec {
  /** Abstand gegenüberliegender Motorachsen (Diagonale) */ span: number
  arms: number; armWidth: number
  /** Drehung des ersten Arms gegen „nach rechts", gegen den Uhrzeigersinn; ohne Angabe X-Anordnung */ angle?: number
  /** runde Fläche am Ende jedes Arms */ padDiameter: number
  /** Loch für den Motor am Ende jedes Arms, 0 = keins */ motorHole: number
  /** Mittelteil */ width: number; height: number; radius: number
  /** Ausrundung zwischen Arm und Mittelteil */ fillet: number
}
const W = 0.1
const line = (a: Vec2, b: Vec2): Shape => ({ t: 'line', a, b, w: W })
const near = (a: Vec2, b: Vec2, e = 1e-6) => Math.hypot(a.x - b.x, a.y - b.y) < e
const mm = (v: number) => String(+v.toFixed(2)).replace('.', ',')

export const circleShape = (c: Vec2, d: number): Shape[] => [{ t: 'circle', c, r: d / 2, w: W, fill: false }]
/** Rechteck ab der linken oberen Ecke */
export const rectPoints = (x: number, y: number, w: number, h: number): Vec2[] => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]
/** Vieleck mit gleichem Radius an jeder Ecke zwischen zwei Geraden (nach außen und nach innen); Bögen über via bleiben. */
export function polyShapes(pts: OutlinePoint[], radius = 0): Shape[] {
  const p = pts.filter((q, i) => q.via || !near(q, pts[(i + pts.length - 1) % pts.length])), n = p.length
  if (n < 3 && !p.some(q => q.via)) throw new Error('Ein Vieleck braucht mindestens drei verschiedene Eckpunkte.')
  const out: Shape[] = []
  // Anfang und Ende jeder Kante; Ecken mit Radius kürzen beide Nachbarn
  const from = p.map(q => ({ x: q.x, y: q.y })), to = p.map(q => ({ x: q.x, y: q.y })), arcs: (Shape | null)[] = p.map(() => null)
  if (radius > 0) for (let i = 0; i < n; i++) {
    const a = p[(i + n - 1) % n], b = p[i], c = p[(i + 1) % n]
    if (b.via || c.via) continue
    const la = Math.hypot(a.x - b.x, a.y - b.y), lc = Math.hypot(c.x - b.x, c.y - b.y), u = { x: (a.x - b.x) / la, y: (a.y - b.y) / la }, v = { x: (c.x - b.x) / lc, y: (c.y - b.y) / lc }
    const half = Math.acos(Math.max(-1, Math.min(1, u.x * v.x + u.y * v.y))) / 2
    if (half > Math.PI / 2 - 1e-3 || half < 1e-3) continue
    // Abstand der Berührpunkte von der Ecke; mehr als die halbe Kante geht nicht
    const t = radius / Math.tan(half)
    if (t > la / 2 + 1e-6 || t > lc / 2 + 1e-6) throw new Error(`radius ${mm(radius)} mm passt nicht an die Ecke ${mm(b.x)}/${mm(b.y)}: möglich sind dort höchstens ${mm(Math.min(la, lc) / 2 * Math.tan(half))} mm.`)
    const s = { x: b.x + u.x * t, y: b.y + u.y * t }, e = { x: b.x + v.x * t, y: b.y + v.y * t }, w = { x: u.x + v.x, y: u.y + v.y }, lw = Math.hypot(w.x, w.y), d = radius / Math.sin(half) - radius
    to[i] = s; from[i] = e; arcs[i] = { t: 'arc', a: s, m: { x: b.x + w.x / lw * d, y: b.y + w.y / lw * d }, b: e, w: W }
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, via = p[j].via
    if (via) out.push({ t: 'arc', a: from[i], m: { x: via.x, y: via.y }, b: to[j], w: W })
    else if (!near(from[i], to[j])) out.push(line(from[i], to[j]))
    if (arcs[j]) out.push(arcs[j]!)
  }
  return out
}
/** Kantenzug wieder in Linien und Bögen zerlegen */
export function curvesOf(loop: Vec2[]): Shape[] {
  return loopCurves(loop).map((c): Shape => {
    if (c.t === 'line') return line(c.a, c.b)
    if (c.t === 'circle') return { t: 'circle', c: c.c, r: c.r, w: W, fill: false }
    // Bogen läuft von a nach b in positiver Winkelrichtung
    const a0 = Math.atan2(c.a.y - c.c.y, c.a.x - c.c.x); let sw = Math.atan2(c.b.y - c.c.y, c.b.x - c.c.x) - a0
    while (sw <= 1e-9) sw += 2 * Math.PI
    const r = Math.hypot(c.a.x - c.c.x, c.a.y - c.c.y)
    return { t: 'arc', a: c.a, m: { x: c.c.x + r * Math.cos(a0 + sw / 2), y: c.c.y + r * Math.sin(a0 + sw / 2) }, b: c.b, w: W }
  })
}
/** Rahmen um die Mitte c: Mittelteil, Arme, runde Enden, ausgerundete Übergänge. motors = Motorachsen im Uhrzeigersinn ab oben rechts. */
export function frameShapes(c: Vec2, f: FrameSpec): { shapes: Shape[]; motors: Vec2[]; cuts: Shape[][] } {
  if (f.span / 2 <= Math.min(f.width, f.height) / 2) throw new Error(`span ${mm(f.span)} mm (Abstand gegenüberliegender Motoren) muss größer sein als das Mittelteil ${mm(f.width)} × ${mm(f.height)} mm.`)
  if (f.motorHole && f.padDiameter < f.motorHole + 2) throw new Error(`Um das Motorloch (motor_hole ${mm(f.motorHole)} mm) bleiben weniger als 1 mm Rand: pad_diameter mindestens ${mm(f.motorHole + 2)} mm wählen.`)
  const step = 360 / f.arms, first = f.angle ?? (f.arms % 2 ? 90 : step / 2)
  const motors = Array.from({ length: f.arms }, (_, i) => { const d = rotate({ x: f.span / 2, y: 0 }, first - i * step); return { x: c.x + d.x, y: c.y + d.y } })
  // schräge Arme an einem breiten Mittelteil: Die Diagonale kann reichen und die Achse trotzdem noch darin liegen
  const deep = motors.find(m => Math.abs(m.x - c.x) <= f.width / 2 && Math.abs(m.y - c.y) <= f.height / 2)
  if (deep) throw new Error(`Die Motorachse bei ${mm(deep.x)}/${mm(deep.y)} liegt im Mittelteil ${mm(f.width)} × ${mm(f.height)} mm: span ${mm(f.span)} mm vergrößern oder das Mittelteil verkleinern.`)
  const loop = (s: Shape[]) => chainLoops(s)[0]
  const body = loop(polyShapes(rectPoints(c.x - f.width / 2, c.y - f.height / 2, f.width, f.height), f.radius))
  const parts = [body]
  for (const m of motors) {
    const L = Math.hypot(m.x - c.x, m.y - c.y), n = { x: -(m.y - c.y) / L * f.armWidth / 2, y: (m.x - c.x) / L * f.armWidth / 2 }
    parts.push([{ x: c.x + n.x, y: c.y + n.y }, { x: m.x + n.x, y: m.y + n.y }, { x: m.x - n.x, y: m.y - n.y }, { x: c.x - n.x, y: c.y - n.y }], loop(circleShape(m, f.padDiameter)))
  }
  let u = unionPolys(parts)
  // einspringende Ecken ausrunden: erst nach außen, dann zurück
  if (f.fillet > 0) u = offsetLoops(offsetLoops(u, f.fillet), -f.fillet)
  const outer = u.sort((a, b) => Math.abs(polyArea(b)) - Math.abs(polyArea(a)))[0]
  return { shapes: curvesOf(outer), motors, cuts: f.motorHole ? motors.map(m => circleShape(m, f.motorHole)) : [] }
}
/** Ausschnitt: Kreis (x, y, diameter), Rechteck (Mitte x, y mit width, height, radius) oder Vieleck (points) */
export function cutShapes(k: CutSpec): Shape[] {
  if (k.points?.length) return polyShapes(k.points, k.radius ?? 0)
  if (k.x === undefined || k.y === undefined) throw new Error('Ein Ausschnitt braucht die Mitte x, y mit diameter oder width und height – oder points.')
  if (k.diameter) return circleShape({ x: k.x, y: k.y }, k.diameter)
  if (k.width && k.height) return polyShapes(rectPoints(k.x - k.width / 2, k.y - k.height / 2, k.width, k.height), k.radius ?? 0)
  throw new Error(`Ausschnitt bei ${mm(k.x)}/${mm(k.y)}: diameter oder width und height angeben.`)
}
/**
 * Umriss setzen. outer: neue Außenkante (null = die vorhandene bleibt Punkt für Punkt); cuts: neue Ausschnitte (null = vorhandene behalten). Flächen, die über die ganze Platine gingen, folgen dem
 * neuen Umriss; gefüllt werden sie vom Aufrufer.
 */
export function applyOutline(b: Board, outer: Shape[] | null, cuts: Shape[][] | null): Board {
  const loops = outer ? chainLoops(outer) : b.outline.slice(0, 1)
  if (loops.length !== 1) throw new Error('Der Umriss ist nicht geschlossen oder besteht aus mehreren Teilen.')
  const x = outer && selfCross(loops[0]); if (x) throw new Error(`Der Umriss kreuzt sich selbst bei ${mm(x.x)}/${mm(x.y)}. Eckpunkte der Reihe nach rundherum angeben.`)
  const own = cuts ? cuts.map(c => chainLoops(c)[0]) : bareOutline(b).slice(1), r = boardOutline([loops[0], ...own])
  if (r.outline.length !== own.length + 1 || r.outline[0].length !== loops[0].length) throw new Error('Ein Ausschnitt liegt außerhalb der Platine, schneidet den Rand oder einen anderen Ausschnitt. Lage und Maß der Ausschnitte (cutouts) prüfen; [] entfernt alle eigenen (Löcher eines Bauteils bleiben bei ihm).')
  // was ein Bauteil in die Platine schneidet, bleibt bei ihm
  const cutLoops = withPartLoops(b, [loops[0], ...own]).slice(1)
  const old = b.outline[0], xs = loops[0].map(p => p.x), ys = loops[0].map(p => p.y)
  const same = (l: Vec2[]) => !!old && l.length === old.length && l.every((p, i) => near(p, old[i]))
  const edge = [...(outer ?? curvesOf(loops[0])), ...(cuts ? [...cuts.flat(), ...cutLoops.slice(own.length).flatMap(curvesOf)] : cutLoops.flatMap(curvesOf))]
  const { 'Edge.Cuts': _gone, ...sketches } = b.sketches ?? {}
  return {
    ...ownOutline(b), outline: [loops[0], ...cutLoops], bbox: { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) },
    graphics: [...b.graphics.filter(g => g.layer !== 'Edge.Cuts'), ...edge.map(shape => ({ layer: 'Edge.Cuts', shape }))],
    ...(b.sketches ? { sketches } : {}), ...(b.pours ? { pours: b.pours.map(p => same(p.outline) ? { ...p, outline: loops[0] } : p) } : {}), edited: true
  }
}
