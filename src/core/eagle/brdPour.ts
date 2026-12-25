// EAGLE/Fusion: Kupferflächen. Die Datei nennt nur Umriss und Regeln – gefüllt wird im Programm bei jedem Öffnen neu.
// BoardLab füllt deshalb selbst (refillZones) und bildet dafür die Regeln der Datei ab: Rang, Abstand („isolate"),
// Wärmefallen mit der Stegbreite je Pad, Inseln („orphans") und Gitter.
import ClipperLib from 'clipper-lib'
import type { Board, Pad, Pour, Vec2, Zone } from '../model'
import { dist, offsetLoops, shapeAreas } from '../geom'
import { dropUnusable } from '../import/usable'
import { refillZones } from '../edit/pour'
import { clamp, hatchLines, r4 } from './brdFile'
import type { BrdRules } from './brdRules'

/** Kupferfläche der Datei: w = Breite des Rand- und Füllstrichs, rank 1–6 (1 wird zuerst gefüllt) */
export interface BrdPour { layer: string; net: number; outline: Vec2[]; w: number; isolate: number; relief: boolean; orphans: boolean; rank: number; hatch?: number }

/* eslint-disable @typescript-eslint/no-explicit-any */
const CL = ClipperLib as any, S = 1e4
const toP = (l: Vec2[]) => { const p = l.map(q => ({ X: Math.round(q.x * S), Y: Math.round(q.y * S) })); if (!CL.Clipper.Orientation(p)) p.reverse(); return p }
const fromP = (l: { X: number; Y: number }[]): Vec2[] => l.map(q => ({ x: q.X / S, y: q.Y / S }))

/** Gefüllte Fläche zum Gitter ausdünnen: Rand und Linien in beiden Richtungen, jeweils in der Strichbreite der Fläche */
function hatchZone(z: Zone, gap: number, w: number): Zone {
  const polys: Vec2[][] = [], holes: Vec2[][][] = []
  z.polys.forEach((poly, i) => {
    const area = [toP(poly), ...(z.holes?.[i] ?? []).map(h => toP(h).reverse())], c = new CL.Clipper(), tree = new CL.PolyTree()
    // Rand: alles, was höchstens eine Strichbreite vom Umriss entfernt ist
    const inner = offsetLoops([poly, ...(z.holes?.[i] ?? [])], -w), rim = new CL.Clipper(), edge = new CL.Paths()
    rim.AddPaths(area, CL.PolyType.ptSubject, true); if (inner.length) rim.AddPaths(inner.map(l => l.map(q => ({ X: Math.round(q.x * S), Y: Math.round(q.y * S) }))), CL.PolyType.ptClip, true)
    rim.Execute(CL.ClipType.ctDifference, edge, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftEvenOdd)
    const grid = new CL.Clipper(), bars = new CL.Paths()
    grid.AddPaths(hatchLines(poly, gap, w).slice(poly.length).flatMap(s => shapeAreas(s)).map(toP), CL.PolyType.ptSubject, true); grid.AddPaths(area, CL.PolyType.ptClip, true)
    grid.Execute(CL.ClipType.ctIntersection, bars, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero)
    c.AddPaths([...edge, ...bars], CL.PolyType.ptSubject, true); c.Execute(CL.ClipType.ctUnion, tree, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero)
    const walk = (n: any) => { for (const ch of n.Childs()) { if (!ch.IsHole()) { polys.push(fromP(ch.Contour())); holes.push(ch.Childs().map((h: any) => fromP(h.Contour()))) } walk(ch) } }
    walk(tree)
  })
  return { ...z, polys, holes }
}

/** Flächen anlegen und füllen. edgeHalf: halbe Strichbreite des gezeichneten Umrisses – der Kantenabstand zählt ab dem Strich. */
export function fillPours(board: Board, list: BrdPour[], rules: BrdRules, edgeHalf: number): Board {
  const pours = list.map((p): Pour => {
    const w = Math.max(p.w, 0.01), gap = Math.max(p.isolate, rules.wireGap) || board.rules?.clearance || 0.2
    return {
      layer: p.layer, net: p.net, outline: p.outline, clearance: r4(gap), edgeClearance: rules.edge ? r4(Math.max(rules.edge, p.isolate) + edgeHalf) : 0, minWidth: w,
      connect: p.relief ? 'relief' : 'solid', thermalGap: rules.thermalGap, spokeWidth: r4(2 * w), removeIslands: !p.orphans, priority: -p.rank
    }
  })
  // Steg einer Wärmefalle: halbe Bohrung bzw. halbe kleinere Seite des SMD-Pads, mindestens ein, höchstens zwei Strichbreiten
  const thin = new Map<string, number>()
  for (const p of list) if (p.relief) { const k = p.layer + '|' + p.net; thin.set(k, Math.min(thin.get(k) ?? Infinity, Math.max(p.w, 0.01))) }
  const bore = (pads: Pad[], p: Pad) => p.drill ?? pads.find(q => q.drill && q.num === p.num && dist(q.at, p.at) < Math.max(q.drill.d, 0.1))?.drill
  if (thin.size) board = { ...board, footprints: board.footprints.map(f => ({ ...f, pads: f.pads.map(p => {
    if (!p.net || p.type === 'np_thru' || p.join?.how === 'solid') return p
    const w = Math.min(...p.layers.map(l => thin.get(l + '|' + p.net) ?? Infinity)); if (!Number.isFinite(w)) return p
    const d = bore(f.pads, p), width = r4(clamp((d ? Math.min(d.d, d.w ?? d.d) : Math.min(p.size.x, p.size.y)) / 2, w, 2 * w))
    return width < 2 * w - 1e-3 ? { ...p, join: { ...p.join, width } } : p
  }) })) }

  dropUnusable({ ...board, pours })
  let filled = refillZones({ ...board, pours }).board
  // Hat eine Fläche nirgends Anschluss an ihr Signal, lässt EAGLE alle Teile stehen
  const empty = pours.map((_, i) => i).filter(i => pours[i].removeIslands && !filled.zones.some(z => z.pour === i))
  if (empty.length) {
    const kept = pours.map((p, i) => empty.includes(i) ? { ...p, removeIslands: false } : p), again = refillZones({ ...board, pours: kept }).board
    if (again.zones.some(z => empty.includes(z.pour!))) { filled = again; pours.splice(0, pours.length, ...kept) }
  }
  const hatched = list.filter(p => p.hatch).length
  if (hatched) filled = { ...filled, zones: filled.zones.map(z => { const p = z.pour === undefined ? undefined : list[z.pour]; return p?.hatch ? hatchZone(z, p.hatch, Math.max(p.w, 0.01)) : z }) }

  const w = board.warnings, n = pours.length
  // Fläche neben der Platine gezeichnet (Umriss verschoben, die Fläche einer ausgeblendeten Innenlage vergessen)
  const box = (l: Vec2[]) => { const x = l.map(q => q.x), y = l.map(q => q.y); return { x0: Math.min(...x), y0: Math.min(...y), x1: Math.max(...x), y1: Math.max(...y) } }, B = box(board.outline[0])
  const off = new Set<Pour>(), aside = pours.flatMap(p => {
    const P = box(p.outline), c = new CL.Clipper(), out = new CL.Paths()
    if (P.x1 - P.x0 > 1.3 * (B.x1 - B.x0) || P.y1 - P.y0 > 1.3 * (B.y1 - B.y0) || P.x0 < B.x0 + 1 && P.x1 > B.x1 - 1 && P.y0 < B.y0 + 1 && P.y1 > B.y1 - 1) return []
    c.AddPath(toP(p.outline), CL.PolyType.ptSubject, true); c.AddPath(toP(board.outline[0]), CL.PolyType.ptClip, true)
    c.Execute(CL.ClipType.ctIntersection, out, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero)
    const part = out.reduce((s: number, l: { X: number; Y: number }[]) => s + CL.Clipper.Area(l), 0) / CL.Clipper.Area(toP(p.outline))
    if (part < 1e-3) off.add(p)
    return part < 0.6 ? [`${board.nets[p.net] || 'ohne Netz'} auf ${p.layer} (${Math.round(100 * part)} % auf der Platine)`] : []
  })
  if (aside.length) w.push(`${aside.length === 1 ? 'Diese Kupferfläche liegt' : 'Diese Kupferflächen liegen'} in der Datei zum großen Teil neben der Platine: ${aside.slice(0, 6).join(', ')}${aside.length > 6 ? ' …' : ''}. Verbindungen darüber fehlen deshalb – vermutlich wurde die Platine verschoben und die Fläche dabei vergessen.`)
  w.push(`EAGLE speichert bei Kupferflächen nur Umriss und Regeln, nicht die Füllung. BoardLab hat ${n === 1 ? 'die Kupferfläche' : `die ${n} Kupferflächen`} nach den Regeln der Datei selbst gefüllt; Feinheiten am Rand können abweichen.`)
  const still = pours.filter((p, i) => !off.has(p) && !filled.zones.some(z => z.pour === i)).length
  if (still) w.push(`${still} Kupferfläche(n) bleiben leer: Zwischen Rand und fremdem Kupfer ist nach den Regeln kein Platz.`)
  if (hatched) w.push(`${hatched} Kupferfläche(n) sind in EAGLE ein Gitter und so übernommen. Beim Neufüllen legt BoardLab sie voll an – Strom und Wärme rechnen dann mit mehr Kupfer.`)
  if (rules.thermalVias && list.some(p => p.relief)) w.push('Laut Entwurfsregeln hängen auch Vias über Wärmefallen an den Flächen. BoardLab bindet Vias immer voll an, Strom und Wärme fallen dort etwas günstiger aus.')
  return { ...filled, pours, edited: undefined }
}
