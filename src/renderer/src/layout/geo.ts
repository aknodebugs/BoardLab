// Layout-Editor, Grundlagen: Werkzeuge, übliche Breiten, Lagenfarben, Zustandstypen und die zeichenfertige Geometrie (Path2D) einer Platine
import type { Board, Shape, Vec2 } from '@core/model'
import { arcPoints, padPolygon } from '@core/geom'
import type { BundleStart } from '@core/edit/routeTools'
import { textStrokes } from '@core/export/strokeFont'
import { layerName } from '../util'
import { SKETCH_LAYERS } from '../sketchMode'

export type Tool = 'select' | 'route' | 'via' | 'pour' | 'outline' | 'cutout' | 'mark' | 'sketch'
/** Übliche Leiterbahnbreiten in mm (Auswahl, + / −) */
export const WIDTHS = [0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.8, 1, 1.2, 1.5, 2, 2.5, 3]
/** free: frei gezogen, das Netz „Frei-n“ entsteht erst mit dem ersten gesetzten Stück (net ist dann schon sein künftiger Index) */
export interface Route { net: number; layer: string; from: Vec2; w: number; free?: string }
const INNER = ['#46a758', '#f5a524', '#12a594', '#8e4ec6', '#d6409f']
export const layerColor = (b: Board, l: string) => l === 'F.Cu' ? '#e5484d' : l === 'B.Cu' ? '#3b82f6' : INNER[Math.max(0, b.copperLayers.indexOf(l) - 1) % INNER.length]
export const layerLabel = (l: string) => SKETCH_LAYERS[l] ?? (l.endsWith('.Cu') ? 'Kupfer ' + layerName(l).toLowerCase() : l)
export const BG = '#0c0f14'
/** Dauer des Aufleuchtens einer Auswahl in ms (drei Pulse) */
export const FLASH_MS = 2100

export function polyPath(path: Path2D, pts: Vec2[]) { if (pts.length < 2) return; path.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length; i++) path.lineTo(pts[i].x, pts[i].y); path.closePath() }
export function shapePath(path: Path2D, s: Shape) {
  if (s.t === 'line') { path.moveTo(s.a.x, s.a.y); path.lineTo(s.b.x, s.b.y) }
  else if (s.t === 'arc') { const p = arcPoints(s.a, s.m, s.b, 0.2); path.moveTo(p[0].x, p[0].y); for (let i = 1; i < p.length; i++) path.lineTo(p[i].x, p[i].y) }
  else if (s.t === 'circle') { path.moveTo(s.c.x + s.r, s.c.y); path.arc(s.c.x, s.c.y, s.r, 0, Math.PI * 2) }
  else polyPath(path, s.pts)
}

/** Zeichenfertige Geometrie einer Platine (wird nur bei Änderungen neu aufgebaut). cols: Netzfarbe je Netzindex (sonst Lagenfarbe). */
export function buildGeo(b: Board, cols?: (string | undefined)[] | null) {
  const outline = new Path2D(); for (const l of b.outline) polyPath(outline, l)
  const zones = new Map<string, { col?: string; path: Path2D }[]>()
  for (const z of b.zones) {
    if (!z.layer.endsWith('.Cu')) continue
    const list = zones.get(z.layer) ?? []; zones.set(z.layer, list)
    z.polys.forEach((p, i) => { const path = new Path2D(); polyPath(path, p); for (const h of z.holes?.[i] ?? []) polyPath(path, h); list.push({ col: cols?.[z.net], path }) })
  }
  const tracks = new Map<string, Map<string, { col?: string; w: number; path: Path2D }>>()
  for (const t of b.tracks) {
    let m = tracks.get(t.layer); if (!m) tracks.set(t.layer, m = new Map())
    const col = cols?.[t.net], key = `${col ?? ''}|${t.w}`
    let g = m.get(key); if (!g) m.set(key, g = { col, w: t.w, path: new Path2D() })
    shapePath(g.path, t.m ? { t: 'arc', a: t.a, m: t.m, b: t.b, w: t.w } : { t: 'line', a: t.a, b: t.b, w: t.w })
  }
  const smd = new Map<string, Map<string, Path2D>>(), thru = new Path2D(), holes = new Path2D()
  const fps = b.footprints.map(f => {
    const all = new Path2D()
    for (const p of f.pads) {
      const poly = padPolygon(p.at, p.size, p.rot, p.shape, p.rratio)
      const cu = p.layers.filter(l => l.endsWith('.Cu'))
      if (p.type !== 'np_thru' && poly.length) {
        polyPath(all, poly)
        if (cu.length === 1) { let m = smd.get(cu[0]); if (!m) smd.set(cu[0], m = new Map()); const k = cols?.[p.net] ?? ''; let s = m.get(k); if (!s) m.set(k, s = new Path2D()); polyPath(s, poly) } else if (cu.length) polyPath(thru, poly)
      }
      if (p.drill) { holes.moveTo(p.at.x + p.drill.d / 2, p.at.y); holes.arc(p.at.x, p.at.y, p.drill.d / 2, 0, Math.PI * 2) }
    }
    return all
  })
  const silk = { top: new Path2D(), bottom: new Path2D() }
  for (const g of [...b.graphics, ...b.footprints.flatMap(f => f.graphics)]) if (g.layer === 'F.SilkS') shapePath(silk.top, g.shape); else if (g.layer === 'B.SilkS') shapePath(silk.bottom, g.shape)
  for (const t of [...b.texts, ...b.footprints.flatMap(f => f.texts)]) {
    if (t.layer !== 'F.SilkS' && t.layer !== 'B.SilkS') continue
    const path = t.layer === 'F.SilkS' ? silk.top : silk.bottom
    for (const l of textStrokes(t).lines) { if (l.length < 2) continue; path.moveTo(l[0].x, l[0].y); for (let i = 1; i < l.length; i++) path.lineTo(l[i].x, l[i].y) }
  }
  const vias = new Path2D(), viaHoles = new Path2D()
  for (const v of b.vias) { vias.moveTo(v.at.x + v.d / 2, v.at.y); vias.arc(v.at.x, v.at.y, v.d / 2, 0, Math.PI * 2); viaHoles.moveTo(v.at.x + v.drill / 2, v.at.y); viaHoles.arc(v.at.x, v.at.y, v.drill / 2, 0, Math.PI * 2) }
  return { outline, zones, tracks, smd, thru, holes, fps, silk, vias, viaHoles }
}
export type Geo = ReturnType<typeof buildGeo>

/** Paralleles Verlegen: gesammelte Startpunkte und der Weg der Bündelmitte */
export type Bundle = { starts: BundleStart[]; path: Vec2[]; gap?: number; pair?: string }
/** Zustand eines gedrückten Mausknopfs auf der Zeichenfläche */
export type Ptr = { mode: 'pan' | 'drag' | 'press' | 'box' | 'corner'; sx: number; sy: number; moved: boolean; d: Vec2; fp: number; empty: boolean; w0: Vec2; add: boolean; path?: number }
