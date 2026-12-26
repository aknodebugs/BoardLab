// Befestigung des Gehäuses: Platz für Schnapphaken, Wandlaschen und Hutschienen-Clip suchen, dazu der Clip selbst.
// Lage wie in derive.ts; die Plätze richten sich nach der gebauten Kontur, nicht nach dem Rechteck darum.
import type { Manifold, ManifoldToplevel } from 'manifold-3d'
import type { Vec2 } from '../model'
import { distToLoop, pointInPoly, polyArea } from '../geom'
import { CLIP_SCREW, DIN_RAIL, SCREW_LENGTHS } from './tables'

const inside = (p: Vec2, loops: Vec2[][]) => loops.reduce((k, l) => k + +pointInPoly(p.x, p.y, l), 0) % 2 === 1

/** Rechteck an einer Wand: Mitte c, Richtung nach außen n, längs t, halbe Breite, von a bis b nach außen */
export interface Strip { c: Vec2; n: Vec2; t: Vec2; half: number; a: number; b: number }
const corners = (s: Strip): Vec2[] => [[s.a, -s.half], [s.b, -s.half], [s.b, s.half], [s.a, s.half]].map(([u, v]) => ({ x: s.c.x + s.n.x * u + s.t.x * v, y: s.c.y + s.n.y * u + s.t.y * v }))
/** Zwei gedrehte Rechtecke überlappen (Trennachsen) */
export function stripsMeet(p: Strip, q: Strip): boolean {
  const A = corners(p), B = corners(q)
  return [p.n, p.t, q.n, q.t].every(k => { const f = (l: Vec2[]) => l.map(v => v.x * k.x + v.y * k.y), a = f(A), b = f(B); return Math.max(...a) > Math.min(...b) + 1e-6 && Math.max(...b) > Math.min(...a) + 1e-6 })
}

/** Halbe Breite eines Schnapphakens samt Federschlitz und Rand */
export const HOOK = { half: 4, need: 6.2 }
/**
 * Plätze für zwei Schnapphaken an gegenüberliegenden Wänden: möglichst in der Mitte langer Wände, aber neben allem, was dort
 * schon ist (free). undefined = kein Paar gefunden.
 */
export function placeHooks(cavity: Vec2[], free: (s: Strip) => boolean): Strip[] | undefined {
  const ccw = polyArea(cavity) > 0
  const walls = cavity.map((a, i) => { const b = cavity[(i + 1) % cavity.length], l = Math.hypot(b.x - a.x, b.y - a.y), t = { x: (b.x - a.x) / l, y: (b.y - a.y) / l }; return { a, l, t, n: ccw ? { x: t.y, y: -t.x } : { x: -t.y, y: t.x } } }).filter(w => w.l > 2 * HOOK.need - 0.5).sort((p, q) => q.l - p.l)
  const memo = new Map<number, Strip | null>()
  const spot = (i: number) => {
    const had = memo.get(i); if (had !== undefined) return had
    const w = walls[i], room = Math.max(0, w.l / 2 - HOOK.need)
    let hit: Strip | null = null
    for (let d = 0; d <= room + 1e-6 && !hit; d += 1) for (const s of d ? [w.l / 2 + d, w.l / 2 - d] : [w.l / 2]) {
      const q: Strip = { c: { x: w.a.x + w.t.x * s, y: w.a.y + w.t.y * s }, n: w.n, t: w.t, half: HOOK.need, a: -0.5, b: 3 }
      if (free(q)) { hit = q; break }
    }
    memo.set(i, hit)
    return hit
  }
  for (let i = 0; i < walls.length; i++) for (let j = i + 1; j < walls.length; j++) {
    const p = walls[i], q = walls[j]
    // gegenüber: entgegengesetzte Richtung und nicht dieselbe Flucht (Rücksprünge)
    if (p.t.x * q.t.x + p.t.y * q.t.y > -0.95 || Math.abs((q.a.x - p.a.x) * p.n.x + (q.a.y - p.a.y) * p.n.y) < 6) continue
    const a = spot(i); if (!a) break
    const b = spot(j); if (b) return [a, b]
  }
  return undefined
}

export interface Tab { side: -1 | 1; y: number; near: number; far: number }
/** Wandlaschen links und rechts: dort, wo die Außenwand wirklich steht, möglichst in gleicher Höhe und nah der Mitte */
export function placeTabs(outer: Vec2[][], width: number): Tab[] {
  const pts = outer.flat(), y0 = Math.min(...pts.map(p => p.y)), y1 = Math.max(...pts.map(p => p.y)), cy = (y0 + y1) / 2
  const reach = (side: -1 | 1, y: number): number | undefined => {
    let far: number | undefined
    for (const l of outer) l.forEach((a, i) => { const b = l[(i + 1) % l.length]; if ((a.y > y) === (b.y > y)) return; const x = side * (a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y)); if (far === undefined || x > far) far = x })
    return far
  }
  const at = (side: -1 | 1) => {
    const edge = Math.max(...pts.map(p => side * p.x)), out: (Tab & { cost: number })[] = []
    for (let k = 0; k <= (y1 - y0) / 2 + 1; k += 1) for (const y of k ? [cy + k, cy - k] : [cy]) {
      const r = [-1, -0.5, 0, 0.5, 1].map(f => reach(side, y + f * (width / 2 - 0.1))), whole = r.every(x => x !== undefined), some = r.filter((x): x is number => x !== undefined)
      // auf ganzer Breite an der Wand; nur bei schmalen Gehäusen darf die Lasche breiter sein als die Seite
      if (r[2] === undefined || !whole && y1 - y0 > width + 2) continue
      const near = Math.min(...some), far = Math.max(...some)
      if (far - near > 3) continue
      out.push({ side, y, near, far, cost: k + 3 * (edge - far) })
    }
    return out
  }
  const L = at(-1), R = at(1), pair = L.flatMap(l => { const r = R.find(x => Math.abs(x.y - l.y) < 0.01); return r ? [{ l, r, cost: l.cost + r.cost }] : [] }).sort((a, b) => a.cost - b.cost)[0]
  const best = (l: (Tab & { cost: number })[]) => [...l].sort((a, b) => a.cost - b.cost).slice(0, 1)
  return pair ? [pair.l, pair.r] : [...best(L), ...best(R)]
}

/** Maße des Clips: Auflage am Boden, Schraubenabstand und Federweg des Rasthakens */
export const CLIP = { w: 20, pitch: 16, y0: -20.2, y1: 25.4, leaf: 0.9, legs: 4, travel: 1.3 }
/** Schraube von innen: kürzeste Normlänge, die durch den Boden mindestens 3 mm im Clip fasst (dahinter ist die Schiene hohl) */
export const clipScrewLength = (floor: number) => SCREW_LENGTHS.find(l => l >= floor + 3) ?? Math.ceil(floor + 3)
/** Platz für den Clip am Boden: Schraubenköpfe innen frei (ok), Auflage ganz unter dem Boden; auch um 90° gedreht */
export function placeClip(outer: Vec2[][], cavity: Vec2[], ok: (p: Vec2, r: number) => boolean): { at: Vec2; turned: boolean; screws: Vec2[]; over: number } | undefined {
  const pts = outer.flat(), x0 = Math.min(...pts.map(p => p.x)), x1 = Math.max(...pts.map(p => p.x)), y0 = Math.min(...pts.map(p => p.y)), y1 = Math.max(...pts.map(p => p.y)), c = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }
  const list: { at: Vec2; turned: boolean; d: number }[] = []
  for (let x = x0 + 5; x <= x1 - 5; x += 1) for (let y = y0 + 5; y <= y1 - 5; y += 1) for (const turned of [false, true]) list.push({ at: { x, y }, turned, d: Math.hypot(x - c.x, y - c.y) + (turned ? 6 : 0) })
  let best: { at: Vec2; turned: boolean; screws: Vec2[]; over: number } | undefined, cost = Infinity
  for (const q of list.sort((a, b) => a.d - b.d)) {
    if (q.d >= cost) break
    // Clip-Lage (längs der Schiene u, quer v) → Gehäuse
    const put = (u: number, v: number): Vec2 => q.turned ? { x: q.at.x - v, y: q.at.y + u } : { x: q.at.x + u, y: q.at.y + v }
    const screws = [-1, 1].map(k => put(0, k * CLIP.pitch / 2)), head = CLIP_SCREW.head / 2 + 0.2
    if (screws.some(p => !pointInPoly(p.x, p.y, cavity) || distToLoop(p, cavity) < head || !ok(p, head))) continue
    if (![-1, 0, 1].every(a => [-1, -0.5, 0, 0.5, 1].every(b => inside(put(a * (CLIP.w / 2 - 0.5), b * (CLIP.pitch / 2 + 2.5)), outer)))) continue
    let over = 0
    for (let v = CLIP.y0; v <= CLIP.y1; v += 1) if (!inside(put(0, v), outer)) over++
    if (q.d + 2 * over < cost) { cost = q.d + 2 * over; best = { at: q.at, turned: q.turned, screws, over } }
  }
  return best
}

/**
 * Clip für Hutschiene TS 35: Profil in der Y-Z-Ebene, längs X extrudiert; Oberseite (z = 0) liegt am Gehäuseboden an. Eine feste
 * Kante greift hinter den einen Schenkel, der Rasthaken gegenüber hängt an einer gefalteten Blattfeder (vier Lagen) und weicht
 * nach außen aus. Dehnung im Blatt beim vollen Federweg ≈ 2 %, das hält auch PLA.
 */
export function dinClip(w: ManifoldToplevel): Manifold {
  const { CrossSection: CS, Manifold: M } = w, box = (y0: number, y1: number, z0: number, z1: number) => CS.square([y1 - y0, z1 - z0]).translate([y0, z0])
  const half = DIN_RAIL.width / 2, fl = DIN_RAIL.flange + 0.3, t = CLIP.leaf, in0 = half + 0.3, step = t + 1.3, low = -3 - DIN_RAIL.height + 0.6
  const plate = box(CLIP.y0, in0 + 3 * step + t, -3, 0)
  const fixed = [box(CLIP.y0, -half - 0.3, -3 - fl, -3), new CS([[[CLIP.y0, -3 - fl], [CLIP.y0, -3 - fl - 1.6], [-half + 0.4, -3 - fl - 1.6], [-half + 1.2, -3 - fl - 0.8], [-half + 1.2, -3 - fl]]], 'NonZero')]
  // Lagen von innen (Haken) nach außen (Platte); abwechselnd unten und oben verbunden, oben 0,6 mm Luft zur Platte
  const legs = [0, 1, 2, 3].map(i => box(in0 + i * step, in0 + i * step + t, low, i === 3 ? 0 : -3.6))
  const links = [box(in0, in0 + step + t, low, low + t), box(in0 + step, in0 + 2 * step + t, -3.6 - t, -3.6), box(in0 + 2 * step, in0 + 3 * step + t, low, low + t)]
  const hook = new CS([[[half - 1, -3 - fl], [half - 1, -3 - fl - 0.3], [in0 + 0.1, -3 - fl - 1.6], [in0 + 0.1, -3 - fl]]], 'NonZero')
  // Profil (y, z) → Körper: extrudieren, dann so drehen, dass die Extrusion entlang X läuft
  let m = CS.union([plate, ...fixed, ...legs, ...links, hook]).extrude(CLIP.w).translate([0, 0, -CLIP.w / 2]).transform([0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1])
  for (const k of [-1, 1]) m = m.subtract(M.cylinder(10, CLIP_SCREW.pilot / 2, CLIP_SCREW.pilot / 2, 24).translate([0, k * CLIP.pitch / 2, -9]))
  return m
}
