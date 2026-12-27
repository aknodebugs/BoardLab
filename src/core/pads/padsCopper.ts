// Kupfer aus Dateien, die es in Einzelteilen nennen (PADS, P-CAD): doppelte Leiterbahnstücke, gegossene Flächen aus Umriss
// und Aussparungen, dazu Flächen und Versorgungslagen, deren Füllung in der Datei fehlt.
import ClipperLib from 'clipper-lib'
import type { Board, Footprint, Pad, Pour, Track, Vec2, Zone } from '../model'
import { keyhole, padOutline, pointInPoly, rotate } from '../geom'
import { INNER_CU } from '../edit/layers'
import { dropUnusable } from '../import/usable'
import { refillZones } from '../edit/pour'
import { trimRings } from '../edit/barrels'

/* eslint-disable @typescript-eslint/no-explicit-any */
const CL = ClipperLib as any, S = 1e5
type Path = { X: number; Y: number }[]
const toP = (l: Vec2[]): Path => { const p = l.map(q => ({ X: Math.round(q.x * S), Y: Math.round(q.y * S) })); if (!CL.Clipper.Orientation(p)) p.reverse(); return p }
const fromP = (p: Path): Vec2[] => p.map(q => ({ x: q.X / S, y: q.Y / S }))

export interface Area { outer: Vec2[]; holes: Vec2[][] }
function cut(subj: Path[], clip: Path[]): Area[] {
  if (!subj.length) return []
  const c = new CL.Clipper(), tree = new CL.PolyTree(), out: Area[] = []
  c.AddPaths(subj, CL.PolyType.ptSubject, true)
  if (clip.length) c.AddPaths(clip, CL.PolyType.ptClip, true)
  c.Execute(clip.length ? CL.ClipType.ctDifference : CL.ClipType.ctUnion, tree, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero)
  const walk = (n: any) => { for (const ch of n.Childs()) { if (!ch.IsHole()) out.push({ outer: fromP(ch.Contour()), holes: ch.Childs().map((h: any) => fromP(h.Contour())) }); walk(ch) } }
  walk(tree)
  return out
}
/** Flächen ohne ihre Aussparungen. Aussparungen dürfen sich überlappen und über den Rand hinausgehen. */
export const cutAreas = (outer: Vec2[][], voids: Vec2[][]): Area[] => cut(outer.filter(l => l.length > 2).map(toP), voids.filter(l => l.length > 2).map(toP))

/** Umriss und Strichbreite eines Stücks der Füllung */
export interface Stroke { loop: Vec2[]; w: number }
/**
 * Gegossenes Kupfer aus Umriss und Aussparungen. PADS nennt die Mitte des Strichs, mit dem es die Ränder zeichnet: Kupfer
 * reicht außen um die halbe Breite weiter, Aussparungen sind ringsum um die halbe Breite kleiner. Dabei können sie in
 * mehrere Teile zerfallen, und ihre Züge dürfen sich selbst überschneiden.
 */
export function pouredAreas(hat: Stroke, voids: Stroke[]): Area[] {
  const move = (q: Stroke, d: number): Path[] => {
    if (q.loop.length < 3) return []
    const co = new CL.ClipperOffset(2, 0.002 * S), out = new CL.Paths()
    co.AddPaths(CL.Clipper.SimplifyPolygon(toP(q.loop), CL.PolyFillType.pftNonZero), CL.JoinType.jtRound, CL.EndType.etClosedPolygon)
    co.Execute(out, d * S)
    return [...out]
  }
  return cut(move(hat, hat.w / 2), voids.flatMap(v => move(v, -v.w / 2)))
}

/**
 * Doppelte und überlappende gerade Stücke desselben Netzes auf derselben Lage zu einem Zug zusammenfassen. Alle Enden
 * bleiben als Stoßstellen erhalten; wo verschieden breite Stücke übereinanderliegen, zählt das breitere.
 */
export function mergeTracks(list: Track[]): Track[] {
  const out: Track[] = [], arcs = new Set<string>(), lines = new Map<string, { dir: Vec2; o: Vec2; items: { a: number; b: number; w: number; p: Vec2; q: Vec2 }[]; t: Track }>()
  const K = (v: number, q = 1e4) => Math.round(v * q) || 0
  for (const t of list) {
    if (t.m) {
      const a = K(t.a.x) + ',' + K(t.a.y), b = K(t.b.x) + ',' + K(t.b.y), key = [t.net, t.layer, K(t.w), K(t.m.x), K(t.m.y), a < b ? a + '|' + b : b + '|' + a].join('|')
      if (!arcs.has(key)) { arcs.add(key); out.push(t) }
      continue
    }
    const l = Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y); if (l < 1e-6) continue
    let dx = (t.b.x - t.a.x) / l, dy = (t.b.y - t.a.y) / l; if (dx < -1e-9 || (Math.abs(dx) <= 1e-9 && dy < 0)) { dx = -dx; dy = -dy }
    // Gerade: Richtung und Abstand vom Ursprung; kurze Stücke legen ihre Richtung nur grob fest und bleiben für sich
    const off = t.a.x * dy - t.a.y * dx, key = l < 0.05 ? [t.net, t.layer, 'k', ...[t.a, t.b].map(p => K(p.x) + ',' + K(p.y)).sort()].join('|') : [t.net, t.layer, K(dx, 2e4), K(dy, 2e4), K(off, 2e3)].join('|')
    let g = lines.get(key); if (!g) lines.set(key, g = { dir: { x: dx, y: dy }, o: t.a, items: [], t })
    const s = (p: Vec2) => (p.x - g!.o.x) * g!.dir.x + (p.y - g!.o.y) * g!.dir.y, a = s(t.a), b = s(t.b)
    g.items.push(a < b ? { a, b, w: t.w, p: t.a, q: t.b } : { a: b, b: a, w: t.w, p: t.b, q: t.a })
  }
  for (const { items, t } of lines.values()) {
    if (items.length === 1) { out.push(t); continue }
    const cut: { v: number; p: Vec2 }[] = []; for (const e of items.flatMap(i => [{ v: i.a, p: i.p }, { v: i.b, p: i.q }]).sort((x, y) => x.v - y.v)) if (!cut.length || e.v - cut[cut.length - 1].v > 2e-4) cut.push(e)
    for (let i = 1; i < cut.length; i++) {
      const m = (cut[i - 1].v + cut[i].v) / 2; let w = 0; for (const x of items) if (x.a < m && x.b > m && x.w > w) w = x.w
      if (w) out.push({ ...t, a: cut[i - 1].p, b: cut[i].p, w })
    }
  }
  return out
}

/** Flächen füllen, zu denen die Datei keine Füllung nennt; alle übrigen Füllungen bleiben, wie sie dort stehen. */
export function fillEmpty(board: Board): { board: Board; filled: number } {
  const pours = dropUnusable(board).pours ?? [], empty = pours.map((_, i) => i).filter(i => !board.zones.some(z => z.pour === i)); if (!empty.length) return { board, filled: 0 }
  const rest = board.zones.map(({ pour: _, ...z }) => z), b = refillZones({ ...board, pours: empty.map(i => pours[i]), zones: rest }).board
  return { board: { ...board, zones: [...board.zones, ...b.zones.slice(rest.length).map(z => ({ ...z, pour: empty[z.pour!] }))] }, filled: empty.length }
}
/**
 * Versorgungslagen, die nur als Negativ in der Datei stehen: planes füllen und als Flächen anhängen. Pads und Vias ohne
 * Anschluss haben auf diesen Lagen keinen Ring; der Abstand der Fläche gilt deshalb ab der Bohrung.
 */
export function fillPlanes(board: Board, planes: Pour[]): Board {
  dropUnusable({ ...board, pours: planes }); planes = planes.filter(p => p.outline?.length); if (!planes.length) return board
  const ls = [...new Set(planes.map(p => p.layer))], n = board.pours?.length ?? 0, b = refillZones(trimRings({ ...board, zones: [], pours: planes }, { via: () => ls, pad: () => ls })).board
  return {
    ...board, vias: b.vias, footprints: b.footprints, pours: [...board.pours ?? [], ...planes], zones: [...board.zones, ...b.zones.map(z => ({ ...z, pour: n + z.pour! }))],
    copperThickness: { ...board.copperThickness, ...Object.fromEntries(ls.filter(l => !board.copperThickness[l]).map(l => [l, INNER_CU])) }
  }
}

/**
 * Kupfer ohne Netz, auf dem Pads mehrerer Netze desselben Bauteils liegen, verbindet diese Netze mit Absicht (Sternpunkt,
 * Netzbrücke). Es gehört dann zu diesem Bauteil. Liegt noch Kupfer eines weiteren Netzes darauf, bleibt es, wie es ist.
 */
export function tieCopper(zones: Zone[], footprints: Footprint[]): { zones: Zone[]; footprints: Footprint[]; refs: string[] } {
  const parts = [...footprints], refs: string[] = [], rest = zones.filter(z => {
    if (z.net || z.pour !== undefined) return true
    const on = (p: Pad) => !!p.net && p.layers.includes(z.layer) && z.polys.some((l, k) => padOutline(p).every(v => pointInPoly(v.x, v.y, l)) && !z.holes?.[k]?.some(h => pointInPoly(p.at.x, p.at.y, h)))
    const hit = parts.map((f, i) => ({ i, nets: new Set(f.pads.filter(on).map(p => p.net)) })).filter(x => x.nets.size), host = hit.filter(x => x.nets.size > 1).sort((a, b) => b.nets.size - a.nets.size)[0]
    if (!host || hit.some(x => [...x.nets].some(n => !host.nets.has(n)))) return true
    const f = parts[host.i], shape = (l: Vec2[]) => ({ layer: z.layer, shape: { t: 'poly' as const, pts: l, w: 0, fill: true } }), loops = z.polys.map((l, k) => keyhole(l, z.holes?.[k] ?? []))
    parts[host.i] = { ...f, netTie: true, graphics: [...f.graphics, ...loops.map(shape)], localGraphics: [...f.localGraphics, ...loops.map(l => shape(l.map(p => rotate({ x: p.x - f.at.x, y: p.y - f.at.y }, -f.rot))))] }
    refs.push(f.ref)
    return false
  })
  return { zones: rest, footprints: parts, refs: [...new Set(refs)] }
}
export const tieNote = (refs: string[]) => `Kupfer ohne Netz verbindet an ${refs.length > 1 ? 'den Bauteilen' : 'dem Bauteil'} ${refs.slice(0, 12).join(', ')}${refs.length > 12 ? ' …' : ''} mehrere Netze. BoardLab wertet das als gewollte Netzbrücke, nicht als Kurzschluss.`
