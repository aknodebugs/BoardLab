// Zeichnung einer Lage als einfache Grundformen (Flächen, Striche, Scheiben) mit Hüllrechteck. Einmal je Platine und Lage
// aufgebaut und dann beliebig oft und nur ausschnittsweise gemalt – für Oberfläche, Nahansicht, Röntgenbild und Lagenbild.
import { maskGrowOf, viaOn, type Board, type Shape, type Side, type TextItem, type Vec2 } from '@core/model'
import { arcPoints, circlePoints, drillOutline, drillPos, padOutline } from '@core/geom'
import { textStrokes } from '@core/export/strokeFont'
import { viaRing } from '@core/edit/barrels'

export type Box = [number, number, number, number]
/** Fläche (Gerade-ungerade-Regel über alle Ringe) */
export interface Fill { rings: Vec2[][]; box: Box; path?: Path2D }
export interface Stroke { w: number; pts: Vec2[]; closed?: boolean; box: Box }
export interface Disc { c: Vec2; r: number }
/** zones = gegossene Kupferflächen, getrennt von Pads und Formen: Im Röntgenbild sind sie blasser als die Bahnen */
export interface Art { zones: Fill[]; fills: Fill[]; strokes: Stroke[]; discs: Disc[] }

const boxOf = (rings: Vec2[][], g = 0): Box => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const r of rings) for (const p of r) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y }
  return [x0 - g, y0 - g, x1 + g, y1 + g]
}
class Maker {
  art: Art = { zones: [], fills: [], strokes: [], discs: [] }
  fill(rings: Vec2[][], zone = false) { const r = rings.filter(x => x.length >= 3); if (r.length) (zone ? this.art.zones : this.art.fills).push({ rings: r, box: boxOf(r) }) }
  stroke(pts: Vec2[], w: number, closed = false) { if (pts.length && w > 0) this.art.strokes.push({ w, pts, closed, box: boxOf([pts], w / 2) }) }
  disc(c: Vec2, r: number) { if (r > 0) this.art.discs.push({ c, r }) }
  shape(s: Shape, dw: number) {
    const w = s.w > 0 ? s.w : dw
    if (s.t === 'line') this.stroke([s.a, s.b], w)
    else if (s.t === 'arc') this.stroke(arcPoints(s.a, s.m, s.b, 0.08), w)
    else if (s.t === 'circle') {
      if (s.fill) this.disc(s.c, s.r + (s.w > 0 ? s.w / 2 : 0))
      else this.stroke(circlePoints(s.c, s.r), w, true)
    } else { if (s.fill) this.fill([s.pts]); if (s.w > 0 || !s.fill) this.stroke(s.pts, w, true) }
  }
  // Texte in derselben Strichschrift wie im Gerber-Export – die Ansicht zeigt, was gefertigt wird
  text(t: TextItem) {
    if (!t.text) return
    const { lines, width, areas } = textStrokes(t)
    for (const a of areas) this.fill([a])
    for (const l of lines) this.stroke(l, width)
  }
  texts(b: Board, layer: string) {
    for (const t of b.texts) if (t.layer === layer) this.text(t)
    for (const f of b.footprints) for (const t of f.texts) if (t.layer === layer) this.text(t)
  }
  shapes(b: Board, layer: string, dw: number) {
    for (const g of b.graphics) if (g.layer === layer) this.shape(g.shape, dw)
    for (const f of b.footprints) for (const g of f.graphics) if (g.layer === layer) this.shape(g.shape, dw)
  }
  done(): Art { this.art.strokes.sort((a, b) => a.w - b.w); return this.art }
}

/** Kupfer einer Lage: Füllungen, Bahnen, Via-Ringe, Pads, Grafik und Text im Kupfer */
export function copperArt(b: Board, layer: string): Art {
  const m = new Maker()
  for (const z of b.zones) if (z.layer === layer) z.polys.forEach((p, i) => { if (p.length >= 3) m.fill([p, ...(z.holes?.[i] ?? [])], true) })
  for (const t of b.tracks) if (t.layer === layer) m.stroke(t.m ? arcPoints(t.a, t.m, t.b, 0.08) : [t.a, t.b], t.w)
  for (const v of b.vias) if (viaRing(v, layer, b)) m.disc(v.at, v.d / 2)
  for (const f of b.footprints) for (const p of f.pads) if (p.type !== 'np_thru' && p.layers.includes(layer)) m.fill([padOutline(p)])
  m.shapes(b, layer, 0.1); m.texts(b, layer)
  return m.done()
}

/** Öffnungen im Lötstopplack einer Seite: Pads mit Aufweitung, freigestellte Vias, eigene Zeichnung auf der Masken-Lage */
export function maskArt(b: Board, side: Side): Art {
  const m = new Maker(), grow = b.maskExpansion ?? 0.05, layer = side === 'top' ? 'F.Mask' : 'B.Mask', cu = side === 'top' ? 'F.Cu' : 'B.Cu'
  for (const v of b.vias) if ((side === 'top' ? v.tentTop : v.tentBottom) === false && viaOn(v, cu, b)) m.disc(v.at, v.d / 2 + grow)
  for (const f of b.footprints) for (const p of f.pads) if (p.layers.includes(layer)) {
    const g = maskGrowOf(p, grow)
    if (p.type !== 'np_thru' || !p.drill) m.fill([padOutline(p, g)])
    else if (p.drill.w && p.drill.w !== p.drill.d) m.fill([drillOutline(p, g)])
    else m.disc(drillPos(p), Math.max(p.size.x, p.drill.d) / 2 + g)
  }
  m.shapes(b, layer, 0.1); m.texts(b, layer)
  return m.done()
}

/** Bestückungsdruck einer Seite */
export function silkArt(b: Board, side: Side): Art {
  const m = new Maker(), layer = side === 'top' ? 'F.SilkS' : 'B.SilkS'
  m.shapes(b, layer, 0.12); m.texts(b, layer)
  return m.done()
}

const cache = new WeakMap<Board, Map<string, Art>>()
const once = (b: Board, key: string, make: () => Art) => { let m = cache.get(b); if (!m) cache.set(b, m = new Map()); let a = m.get(key); if (!a) m.set(key, a = make()); return a }
/** Zeichnung einer Lage, je Platine einmal aufgebaut: Name einer Kupferlage, 'F.Mask'/'B.Mask' oder 'F.SilkS'/'B.SilkS' */
export function layerArt(b: Board, layer: string): Art {
  return once(b, layer, () => /\.Mask$/.test(layer) ? maskArt(b, layer[0] === 'F' ? 'top' : 'bottom') : /\.SilkS$/.test(layer) ? silkArt(b, layer[0] === 'F' ? 'top' : 'bottom') : copperArt(b, layer))
}

/** Malt eine Zeichnung in der eingestellten Farbe (Koordinaten in mm); clip = sichtbarer Ausschnitt, zone = eigene Farbe der Flächen */
export function drawArt(ctx: CanvasRenderingContext2D, a: Art, clip?: Box, zone?: string): void {
  const out = (b: Box) => !!clip && (b[2] < clip[0] || b[0] > clip[2] || b[3] < clip[1] || b[1] > clip[3])
  const fill = (f: Fill) => {
    if (out(f.box)) return
    // große Füllungen mit vielen Ecken als fertiger Pfad behalten: Die Nahansicht malt sie bei jedem Zoomschritt neu
    if (!f.path) { const p = new Path2D(); for (const r of f.rings) { p.moveTo(r[0].x, r[0].y); for (let i = 1; i < r.length; i++) p.lineTo(r[i].x, r[i].y); p.closePath() } f.path = p }
    ctx.fill(f.path, 'evenodd')
  }
  const own = ctx.fillStyle
  if (zone) ctx.fillStyle = zone
  a.zones.forEach(fill)
  ctx.fillStyle = own
  a.fills.forEach(fill)
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  // Striche gleicher Breite in einem Zug
  let w = -1, open = false
  for (const s of a.strokes) {
    if (out(s.box)) continue
    if (s.w !== w) { if (open) ctx.stroke(); ctx.beginPath(); open = true; w = s.w; ctx.lineWidth = w }
    ctx.moveTo(s.pts[0].x, s.pts[0].y)
    if (s.pts.length === 1) ctx.lineTo(s.pts[0].x + 1e-4, s.pts[0].y)
    for (let i = 1; i < s.pts.length; i++) ctx.lineTo(s.pts[i].x, s.pts[i].y)
    if (s.closed) ctx.closePath()
  }
  if (open) ctx.stroke()
  if (a.discs.length) {
    ctx.beginPath()
    for (const d of a.discs) { if (out([d.c.x - d.r, d.c.y - d.r, d.c.x + d.r, d.c.y + d.r])) continue; ctx.moveTo(d.c.x + d.r, d.c.y); ctx.arc(d.c.x, d.c.y, d.r, 0, Math.PI * 2) }
    ctx.fill()
  }
}
