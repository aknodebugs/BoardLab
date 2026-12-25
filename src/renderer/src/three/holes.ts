// Bohrungen, wie man sie auf der fertigen Platine sieht: welches Loch offen ist, welches der Lötstopplack schließt, und wie tief
// man hineinsieht. Grundlage für Textur, Lochwände, Röntgenbild und Messen.
import { viaLayers, type Board, type Side, type Vec2 } from '@core/model'
import { circleSteps, circlePoints, distToLoop, drillAxis, drillOutline, drillPos, padOutline, pointInPoly, polyArea } from '@core/geom'
import { layerDepths, stackupOf } from '@core/stackup'

/** Bis zu dieser Bohrung (mm) schließt der Lack ein abgedecktes Via; größere bleiben in der Mitte offen */
export const TENT_MAX = 0.5

export interface Drill {
  /** Mitte und kleinster Radius (beim Langloch die halbe Breite) */
  c: Vec2; r: number
  /** Langloch: Umriss statt Kreis */
  slot?: Vec2[]
  /** Hülse aus Metall (Via, Durchsteckpad) oder blankes Loch */
  plated: boolean
  via: boolean
  /** Von dieser Seite offen? (sonst vom Lack verschlossen oder die Bohrung kommt hier nicht an) */
  top: boolean; bottom: boolean
  /** Der Lack verschließt die Bohrung auf dieser Seite: nur eine kleine Mulde ist zu sehen */
  tentTop: boolean; tentBottom: boolean
  /** Tiefe von/bis unter der Oberseite in mm (0 = Oberseite, Platinendicke = Unterseite) */
  z0: number; z1: number
}

const cache = new WeakMap<Board, Drill[]>()
/** Alle Bohrungen der Platine (je Platine einmal berechnet). */
export function drills(b: Board): Drill[] {
  const hit = cache.get(b)
  if (hit) return hit
  const T = b.thickness, out: Drill[] = []
  // Pads mit Lack-Öffnung: ein Via darin liegt frei, auch wenn es selbst „abgedeckt" heißt
  const open: Record<Side, { c: Vec2; r: number; o: Vec2[] }[]> = { top: [], bottom: [] }
  for (const f of b.footprints) for (const p of f.pads) {
    if (p.type !== 'np_thru') for (const [s, l] of [['top', 'F.Mask'], ['bottom', 'B.Mask']] as const) if (p.layers.includes(l)) open[s].push({ c: p.at, r: Math.hypot(p.size.x, p.size.y) / 2, o: padOutline(p) })
    if (!p.drill || !(p.drill.d > 0)) continue
    const { a, b: e, r } = drillAxis(p), long = Math.hypot(e.x - a.x, e.y - a.y) > 0.02
    out.push({ c: drillPos(p), r, ...(long ? { slot: drillOutline(p, 0, 32) } : {}), plated: p.type !== 'np_thru', via: false, top: true, bottom: true, tentTop: false, tentBottom: false, z0: 0, z1: T })
  }
  const inPad = (s: Side, p: Vec2) => open[s].some(q => Math.abs(q.c.x - p.x) <= q.r && Math.abs(q.c.y - p.y) <= q.r && pointInPoly(p.x, p.y, q.o))
  const L = b.copperLayers, depth = b.vias.some(v => v.span) ? layerDepths(b, stackupOf(b)) : []
  for (const v of b.vias) {
    if (!(v.drill > 0)) continue
    const on = viaLayers(v, L), hasT = !v.span || on.includes(L[0]), hasB = !v.span || on.includes(L[L.length - 1])
    const small = v.drill <= TENT_MAX
    const top = hasT && (!small || v.tentTop === false || inPad('top', v.at)), bottom = hasB && (!small || v.tentBottom === false || inPad('bottom', v.at))
    out.push({ c: v.at, r: v.drill / 2, plated: true, via: true, top, bottom, tentTop: hasT && !top, tentBottom: hasB && !bottom, z0: hasT ? 0 : depth[L.indexOf(on[0])] ?? 0, z1: hasB ? T : depth[L.indexOf(on[on.length - 1])] ?? T })
  }
  cache.set(b, out)
  return out
}

/** Umriss einer Bohrung als Vieleck; grow weitet auf */
export function drillRing(d: Drill, steps?: number, grow = 0): Vec2[] {
  if (!d.slot) return circlePoints(d.c, d.r + grow, steps ?? Math.min(64, circleSteps(d.r, 0.004)))
  if (!grow) return d.slot
  return d.slot.map(p => { const x = p.x - d.c.x, y = p.y - d.c.y, l = Math.hypot(x, y) || 1; return { x: p.x + x / l * grow, y: p.y + y / l * grow } })
}

/** Wandstück: geschlossener Umriss oder offener Zug (open), wo Loch und Platinenkante sich schneiden. turn: Umlaufsinn des ganzen
 *  Umrisses (ein Teilstück allein verrät ihn nicht) */
export interface Wall { ring: Vec2[]; open?: boolean; turn?: 1 | -1 }

/** Die Stücke eines geschlossenen Zugs, deren Mitte keep erfüllt; aufgetrennt wird an den Schnittpunkten mit den Zügen in by. */
function cutLoop(ring: Vec2[], by: Vec2[][], keep: (p: Vec2) => boolean): Wall[] {
  const pts: Vec2[] = []
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length], ux = b.x - a.x, uy = b.y - a.y, at = [0]
    for (const l of by) for (let k = 0, j = l.length - 1; k < l.length; j = k++) {
      const vx = l[k].x - l[j].x, vy = l[k].y - l[j].y, det = ux * vy - uy * vx; if (Math.abs(det) < 1e-12) continue
      const wx = l[j].x - a.x, wy = l[j].y - a.y, t = (wx * vy - wy * vx) / det, s = (wx * uy - wy * ux) / det
      if (t > 1e-9 && t < 1 - 1e-9 && s >= 0 && s <= 1) at.push(t)
    }
    for (const t of at.sort((p, q) => p - q)) pts.push({ x: a.x + ux * t, y: a.y + uy * t })
  })
  const n = pts.length, on = pts.map((p, i) => { const q = pts[(i + 1) % n]; return keep({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }) })
  if (on.every(Boolean)) return [{ ring }]
  const start = on.findIndex((v, i) => v && !on[(i + n - 1) % n]), out: Wall[] = [], turn = polyArea(ring) > 0 ? 1 as const : -1 as const
  if (start < 0) return out
  for (let k = 0, run = false; k < n; k++) {
    const i = (start + k) % n
    if (on[i]) { if (!run) out.push({ ring: [pts[i]], open: true, turn }); out[out.length - 1].ring.push(pts[(i + 1) % n]) }
    run = on[i]
  }
  return out
}

/**
 * Wände der Platine: Kante und Lochwände. Liegt ein Loch auf der Kante (Randkontakt, „castellated"), gibt es nur den Teil der
 * Hülse, hinter dem Platine steht, und die Kante ist im Loch offen. Löcher ganz neben der Platine haben keine Wand.
 */
export function boardWalls(b: Pick<Board, 'outline'>, holes: Drill[], ringOf: (d: Drill) => Vec2[]): { edge: Wall[]; of: Map<Drill, Wall[]> } {
  const loops = b.outline.filter(r => r.length >= 3), of = new Map<Drill, Wall[]>(), rim: Vec2[][] = []
  const inside = (p: Vec2) => pointInPoly(p.x, p.y, loops[0]) && !loops.slice(1).some(l => pointInPoly(p.x, p.y, l))
  const BACK = 0.05
  for (const d of holes) {
    const ring = ringOf(d); if (!loops.length) { of.set(d, [{ ring }]); continue }
    const far = Math.max(...ring.map(p => Math.hypot(p.x - d.c.x, p.y - d.c.y))) + 2 * BACK
    if (!loops.some(l => distToLoop(d.c, l) < far)) { of.set(d, inside(d.c) ? [{ ring }] : []); continue }
    rim.push(ring)
    // gefragt ist, ob hinter der Wand Platine steht – der Umriss kann dem halben Loch schon folgen
    of.set(d, cutLoop(ring, loops, p => { const x = p.x - d.c.x, y = p.y - d.c.y, l = Math.hypot(x, y) || 1; return inside({ x: p.x + x / l * BACK, y: p.y + y / l * BACK }) }))
  }
  return { edge: loops.flatMap(l => rim.length ? cutLoop(l, rim, p => !rim.some(r => pointInPoly(p.x, p.y, r))) : [{ ring: l }]), of }
}
