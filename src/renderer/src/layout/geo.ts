// Layout-Editor, Grundlagen: Werkzeuge, übliche Breiten, Lagenfarben, Zustandstypen und die zeichenfertige Geometrie (Path2D) einer Platine
import type { Board, Pad, Shape, Track, Vec2 } from '@core/model'
import { arcPoints, circlePoints, drillOutline, padOutline, polyArea } from '@core/geom'
import type { BundleStart } from '@core/edit/routeTools'
import { textStrokes } from '@core/export/strokeFont'
import { viaRing } from '@core/edit/barrels'
import { layerName } from '../util'
import { SKETCH_LAYERS } from '../sketchMode'
import { copperColor } from '../palette'

export type Tool = 'select' | 'route' | 'via' | 'pour' | 'outline' | 'cutout' | 'mark' | 'sketch'
/** Übliche Leiterbahnbreiten in mm (Auswahl, + / −) */
export const WIDTHS = [0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.8, 1, 1.2, 1.5, 2, 2.5, 3]
/** free: frei gezogen, das Netz „Frei-n“ entsteht erst mit dem ersten gesetzten Stück (net ist dann schon sein künftiger Index) */
export interface Route { net: number; layer: string; from: Vec2; w: number; free?: string }
export const layerColor = (b: Board, l: string) => copperColor(l, b.copperLayers)
export const layerLabel = (l: string) => SKETCH_LAYERS[l] ?? (l.endsWith('.Cu') ? 'Kupfer ' + layerName(l).toLowerCase() : l)
/** Dauer des Aufleuchtens einer Auswahl in ms (drei Pulse) */
export const FLASH_MS = 2100

export function polyPath(path: Path2D, pts: Vec2[]) { if (pts.length < 2) return; path.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length; i++) path.lineTo(pts[i].x, pts[i].y); path.closePath() }
export function shapePath(path: Path2D, s: Shape) {
  if (s.t === 'line') { path.moveTo(s.a.x, s.a.y); path.lineTo(s.b.x, s.b.y) }
  else if (s.t === 'arc') { const p = arcPoints(s.a, s.m, s.b, 0.2); path.moveTo(p[0].x, p[0].y); for (let i = 1; i < p.length; i++) path.lineTo(p[i].x, p[i].y) }
  else if (s.t === 'circle') { path.moveTo(s.c.x + s.r, s.c.y); path.arc(s.c.x, s.c.y, s.r, 0, Math.PI * 2) }
  else polyPath(path, s.pts)
}
/** Mittellinie einer Leiterbahn, Bögen als Bogen */
export const trackLine = (path: Path2D, t: Pick<Track, 'a' | 'b' | 'm' | 'w'>) => shapePath(path, t.m ? { t: 'arc', a: t.a, m: t.m, b: t.b, w: t.w } : { t: 'line', a: t.a, b: t.b, w: t.w })

/** Zeichnungen und Texte einer Lage: Linien nach Strichbreite, dazu gefüllte Flächen (alle im selben Umlaufsinn, damit sie sich überlappen dürfen) */
export interface Art { strokes: Map<number, Path2D>; fill: Path2D }
export function drawArt(ctx: CanvasRenderingContext2D, a: Art | undefined, minW: number) {
  if (!a) return
  for (const [w, path] of a.strokes) { ctx.lineWidth = Math.max(w, minW); ctx.stroke(path) }
  ctx.fill(a.fill)
}

/** Umgebendes Rechteck eines Pfads: Was ganz außerhalb des Ausschnitts liegt, wird nicht gezeichnet */
export interface Bounds { x0: number; y0: number; x1: number; y1: number }
const grow = (b: Bounds, p: Vec2, r = 0) => { if (p.x - r < b.x0) b.x0 = p.x - r; if (p.x + r > b.x1) b.x1 = p.x + r; if (p.y - r < b.y0) b.y0 = p.y - r; if (p.y + r > b.y1) b.y1 = p.y + r }
const empty = (): Bounds => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity })
export const meets = (a: Bounds, b: Bounds) => a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0
/** Leiterbahnen liegen in Kacheln dieser Größe (mm) – bei großer Vergrößerung bleibt der Rest der Platine außen vor */
const TILE = 20

/** Zeichenfertige Geometrie einer Platine (wird nur bei Änderungen neu aufgebaut). cols: Netzfarbe je Netzindex (sonst Lagenfarbe). */
export function buildGeo(b: Board, cols?: (string | undefined)[] | null) {
  const outline = new Path2D(); for (const l of b.outline) polyPath(outline, l)
  const zones = new Map<string, { col?: string; path: Path2D; box: Bounds }[]>()
  for (const z of b.zones) {
    if (!z.layer.endsWith('.Cu')) continue
    const list = zones.get(z.layer) ?? []; zones.set(z.layer, list)
    z.polys.forEach((p, i) => { const path = new Path2D(); polyPath(path, p); for (const h of z.holes?.[i] ?? []) polyPath(path, h); const box = empty(); for (const q of p) grow(box, q); list.push({ col: cols?.[z.net], path, box }) })
  }
  const tracks = new Map<string, Map<string, { col?: string; w: number; path: Path2D; box: Bounds }>>()
  for (const t of b.tracks) {
    let m = tracks.get(t.layer); if (!m) tracks.set(t.layer, m = new Map())
    const col = cols?.[t.net], key = `${col ?? ''}|${t.w}|${Math.floor(t.a.x / TILE)}|${Math.floor(t.a.y / TILE)}`
    let g = m.get(key); if (!g) m.set(key, g = { col, w: t.w, path: new Path2D(), box: empty() })
    trackLine(g.path, t); grow(g.box, t.a, t.w); grow(g.box, t.b, t.w); if (t.m) { const r = Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y) + Math.hypot(t.a.x - t.m.x, t.a.y - t.m.y); grow(g.box, t.m, r) }
  }
  const smd = new Map<string, Map<string, Path2D>>(), thruBy = new Map<string, { layers: string[]; path: Path2D }>(), holes = new Path2D()
  const fps = b.footprints.map(f => {
    const all = new Path2D()
    // Durchsteck-Pads mit verschieden großen Ringen kommen als mehrere Pads an derselben Stelle: Auch der äußere Ring ist dann Durchsteck-Kupfer
    const bores = f.pads.filter(p => p.drill && p.type === 'thru'), onBore = (p: Pad) => bores.some(q => q !== p && q.num === p.num && q.net === p.net && Math.hypot(q.at.x - p.at.x, q.at.y - p.at.y) < 1e-3)
    for (const p of f.pads) {
      const poly = padOutline(p)
      const cu = p.layers.filter(l => l.endsWith('.Cu'))
      if (p.type !== 'np_thru' && poly.length) {
        polyPath(all, poly)
        if (cu.length === 1 && !onBore(p)) { let m = smd.get(cu[0]); if (!m) smd.set(cu[0], m = new Map()); const k = cols?.[p.net] ?? ''; let s = m.get(k); if (!s) m.set(k, s = new Path2D()); polyPath(s, poly) } else if (cu.length) {
          // auf Lagen ohne Ring (unbenutzte Innenlagen) steht dort nur die Bohrung
          const on = cu.length === 1 && cu[0] !== '*.Cu' ? cu : p.bare?.length ? b.copperLayers.filter(l => !p.bare!.includes(l)) : b.copperLayers, k = on.join()
          let t = thruBy.get(k); if (!t) thruBy.set(k, t = { layers: on, path: new Path2D() }); polyPath(t.path, poly)
        }
      }
      if (p.drill) polyPath(holes, drillOutline(p))
    }
    return all
  })
  // Bestückungsdruck und Zeichnungen im Kupfer (Logos, Schriftzüge, Antennen)
  const art = new Map<string, Art>()
  const artOf = (l: string) => { let a = art.get(l); if (!a) art.set(l, a = { strokes: new Map(), fill: new Path2D() }); return a }
  const strokeOf = (a: Art, w: number) => { const k = Math.round((w > 0 ? w : 0.1) * 1000) / 1000; let p = a.strokes.get(k); if (!p) a.strokes.set(k, p = new Path2D()); return p }
  const fillOf = (a: Art, pts: Vec2[]) => polyPath(a.fill, polyArea(pts) < 0 ? pts.slice().reverse() : pts)
  const drawn = (l: string) => l === 'F.SilkS' || l === 'B.SilkS' || l.endsWith('.Cu')
  for (const { layer, shape: s } of [...b.graphics, ...b.footprints.flatMap(f => f.graphics)]) {
    if (!drawn(layer)) continue
    const a = artOf(layer), full = (s.t === 'poly' || s.t === 'circle') && s.fill
    if (full) fillOf(a, s.t === 'circle' ? circlePoints(s.c, s.r) : s.pts)
    if (!full || s.w > 0) shapePath(strokeOf(a, s.w), s)
  }
  for (const t of [...b.texts, ...b.footprints.flatMap(f => f.texts)]) {
    if (!drawn(t.layer)) continue
    const a = artOf(t.layer), s = textStrokes(t)
    for (const l of s.areas) fillOf(a, l)
    for (const l of s.lines) { const path = strokeOf(a, s.width); path.moveTo(l[0].x, l[0].y); if (l.length === 1) path.lineTo(l[0].x + 1e-4, l[0].y); for (let i = 1; i < l.length; i++) path.lineTo(l[i].x, l[i].y) }
  }
  // Vias nach den Lagen, auf denen sie einen Ring haben: sichtbar, sobald eine davon es ist. Sacklöcher und verdeckte Vias
  // zeigen an zwei Halbringen die Farben ihrer ersten und letzten Lage.
  const vias = new Map<string, { layers: string[]; span?: [string, string]; ring: Path2D; hole: Path2D; half: [Path2D, Path2D] }>()
  for (const v of b.vias) {
    const layers = v.span || v.bare?.length ? b.copperLayers.filter(l => viaRing(v, l, b)) : b.copperLayers, key = (v.span ? 's' : '') + layers.join()
    let g = vias.get(key); if (!g) vias.set(key, g = { layers, span: v.span, ring: new Path2D(), hole: new Path2D(), half: [new Path2D(), new Path2D()] })
    g.ring.moveTo(v.at.x + v.d / 2, v.at.y); g.ring.arc(v.at.x, v.at.y, v.d / 2, 0, Math.PI * 2)
    g.hole.moveTo(v.at.x + v.drill / 2, v.at.y); g.hole.arc(v.at.x, v.at.y, v.drill / 2, 0, Math.PI * 2)
    if (v.span) g.half.forEach((p, k) => { p.moveTo(v.at.x, v.at.y); p.arc(v.at.x, v.at.y, v.d / 2, Math.PI * (k + 0.5), Math.PI * (k + 1.5)); p.closePath() })
  }
  // Sperrflächen mit ihrer Lage (ein Bereich auf allen Lagen steht unter '*')
  const keepouts = (b.pourCutouts ?? []).map(c => { const path = new Path2D(); polyPath(path, c.poly); return { c, path } })
  return { keepouts, outline, zones, tracks, smd, thru: [...thruBy.values()], holes, fps, art, vias: [...vias.values()] }
}
export type Geo = ReturnType<typeof buildGeo>

/** Paralleles Verlegen: gesammelte Startpunkte und der Weg der Bündelmitte */
export type Bundle = { starts: BundleStart[]; path: Vec2[]; gap?: number; pair?: string }
/** Zustand eines gedrückten Mausknopfs auf der Zeichenfläche */
export type Ptr = { mode: 'pan' | 'drag' | 'press' | 'box' | 'corner'; sx: number; sy: number; moved: boolean; d: Vec2; fp: number; empty: boolean; w0: Vec2; add: boolean; path?: number; /** Abschnitte, die ein Klick ohne Ziehen wählt */ seg?: number[]; /** gedrückte Maustaste */ btn: number }
