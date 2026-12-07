// Zeichnet die Platinenoberfläche (Lötstopp, Kupfer, Pads, Bestückungsdruck) als hochauflösende
// Texturen: Farbe, Rauheit/Metall und Höhenrelief – aus den echten Layoutdaten.
import type { Board, Shape, Side, TextItem, Vec2 } from '@core/model'
import { arcPoints, padPolygon, DEG } from '@core/geom'
import { textStrokes } from '@core/export/strokeFont'

export type MaskColor = 'green' | 'black' | 'blue' | 'red' | 'white' | 'purple' | 'yellow'
export type Finish = 'enig' | 'hasl'
export interface BoardStyle { mask: MaskColor; finish: Finish }

export const MASKS: Record<MaskColor, { base: string; cu: string; silk: string; label: string }> = {
  green: { base: '#0c4a26', cu: '#1c7a3c', silk: '#f1f1ec', label: 'Grün' },
  black: { base: '#0a0a0c', cu: '#1b1b1f', silk: '#f1f1ec', label: 'Schwarz' },
  blue: { base: '#0a2a5e', cu: '#14509e', silk: '#f1f1ec', label: 'Blau' },
  red: { base: '#6f1212', cu: '#ad2020', silk: '#f1f1ec', label: 'Rot' },
  white: { base: '#d6d6d0', cu: '#ecece8', silk: '#141414', label: 'Weiß' },
  purple: { base: '#35164e', cu: '#562a7c', silk: '#f1f1ec', label: 'Violett' },
  yellow: { base: '#a08410', cu: '#cfae1e', silk: '#141414', label: 'Gelb' }
}
const FINISH: Record<Finish, string> = { enig: '#d9ad45', hasl: '#cfd3d6' }
const FR4 = '#8d8256'
/** bis zu so vielen Vias werden die Bohrungen in der 3D-Platine ausgeschnitten */
export const VIA_HOLES = 1500

interface Palette { base: string; cu: string; silk: string; fr4: string; finish: string; hole: string; viaHole: string }

function shapePath(ctx: CanvasRenderingContext2D, s: Shape, defaultW: number) {
  ctx.lineWidth = s.w > 0 ? s.w : defaultW
  if (s.t === 'line') { ctx.beginPath(); ctx.moveTo(s.a.x, s.a.y); ctx.lineTo(s.b.x, s.b.y); ctx.stroke() }
  else if (s.t === 'arc') {
    const p = arcPoints(s.a, s.m, s.b, 0.08)
    ctx.beginPath(); ctx.moveTo(p[0].x, p[0].y); for (let i = 1; i < p.length; i++) ctx.lineTo(p[i].x, p[i].y); ctx.stroke()
  } else if (s.t === 'circle') {
    ctx.beginPath(); ctx.arc(s.c.x, s.c.y, s.r, 0, Math.PI * 2)
    if (s.fill) ctx.fill()
    if (s.w > 0 || !s.fill) ctx.stroke()
  } else {
    ctx.beginPath(); ctx.moveTo(s.pts[0].x, s.pts[0].y); for (let i = 1; i < s.pts.length; i++) ctx.lineTo(s.pts[i].x, s.pts[i].y); ctx.closePath()
    if (s.fill) ctx.fill()
    if (s.w > 0 || !s.fill) ctx.stroke()
  }
}
function poly(ctx: CanvasRenderingContext2D, pts: Vec2[]) {
  if (pts.length < 3) return
  ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y)
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y)
  ctx.closePath(); ctx.fill('evenodd')
}
// Texte in derselben Strichschrift wie im Gerber-Export – die Ansicht zeigt, was gefertigt wird
function drawText(ctx: CanvasRenderingContext2D, t: TextItem) {
  if (!t.text) return
  const { lines, width } = textStrokes(t)
  ctx.save()
  ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  for (const l of lines) {
    ctx.beginPath(); ctx.moveTo(l[0].x, l[0].y)
    if (l.length === 1) ctx.lineTo(l[0].x + 1e-4, l[0].y)
    for (let i = 1; i < l.length; i++) ctx.lineTo(l[i].x, l[i].y)
    ctx.stroke()
  }
  ctx.restore()
}

function drawCopper(ctx: CanvasRenderingContext2D, board: Board, layer: string) {
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  for (const z of board.zones) if (z.layer === layer) z.polys.forEach((p, i) => {
    if (p.length < 3) return
    ctx.beginPath()
    for (const ring of [p, ...(z.holes?.[i] ?? [])]) {
      if (ring.length < 3) continue
      ctx.moveTo(ring[0].x, ring[0].y)
      for (let k = 1; k < ring.length; k++) ctx.lineTo(ring[k].x, ring[k].y)
      ctx.closePath()
    }
    ctx.fill('evenodd')
  })
  for (const t of board.tracks) {
    if (t.layer !== layer) continue
    ctx.lineWidth = t.w
    ctx.beginPath()
    if (t.m) { const p = arcPoints(t.a, t.m, t.b, 0.08); ctx.moveTo(p[0].x, p[0].y); for (let i = 1; i < p.length; i++) ctx.lineTo(p[i].x, p[i].y) }
    else { ctx.moveTo(t.a.x, t.a.y); ctx.lineTo(t.b.x, t.b.y) }
    ctx.stroke()
  }
  for (const v of board.vias) { ctx.beginPath(); ctx.arc(v.at.x, v.at.y, v.d / 2, 0, Math.PI * 2); ctx.fill() }
  for (const f of board.footprints) {
    for (const p of f.pads) if (p.type !== 'np_thru' && p.layers.includes(layer)) poly(ctx, padPolygon(p.at, p.size, p.rot, p.shape, p.rratio))
    for (const g of f.graphics) if (g.layer === layer) shapePath(ctx, g.shape, 0.1)
  }
  for (const g of board.graphics) if (g.layer === layer) shapePath(ctx, g.shape, 0.1)
}

export interface PaintResult { color: HTMLCanvasElement; orm: HTMLCanvasElement; bump: HTMLCanvasElement; ppm: number }

/** Ausschnitt der Platine (mm) für die Detailansicht beim Hineinzoomen */
export interface PaintRegion { x0: number; y0: number; x1: number; y1: number }

/**
 * Malt eine Platinenseite. Ohne `region` die ganze Platine (höchstens 64 px/mm); mit `region` nur diesen Ausschnitt
 * in beliebiger Auflösung – dann ist das Farbbild außerhalb der Kontur und in Bohrungen durchsichtig, damit es als
 * Auflage über der Grundfläche liegen kann.
 */
export function paintSide(board: Board, side: Side, style: BoardStyle, maxPx = 8192, region?: PaintRegion): PaintResult {
  const bb = region ? { minX: region.x0, minY: region.y0, maxX: region.x1, maxY: region.y1 } : board.bbox
  const W = bb.maxX - bb.minX, H = bb.maxY - bb.minY
  const ppm = region ? maxPx / Math.max(W, H) : Math.max(8, Math.min(64, maxPx / Math.max(W, H)))
  const cw = Math.max(2, Math.round(W * ppm)), ch = Math.max(2, Math.round(H * ppm))
  const pre = side === 'top' ? 'F' : 'B'
  const cuL = `${pre}.Cu`, maskL = `${pre}.Mask`, silkL = `${pre}.SilkS`
  const m = MASKS[style.mask]

  const mk = () => {
    const c = document.createElement('canvas'); c.width = cw; c.height = ch
    const ctx = c.getContext('2d')!
    ctx.setTransform(ppm, 0, 0, ppm, -bb.minX * ppm, -bb.minY * ppm)
    return { c, ctx }
  }
  const full = (ctx: CanvasRenderingContext2D) => { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillRect(0, 0, cw, ch); ctx.restore() }
  const set = (ctx: CanvasRenderingContext2D, col: string) => { ctx.fillStyle = col; ctx.strokeStyle = col }

  // Masken: Kupfer und Lötstopp-Öffnungen (weiß auf transparent)
  const cu = mk(); set(cu.ctx, '#fff'); drawCopper(cu.ctx, board, cuL)
  const open = mk(); set(open.ctx, '#fff')
  const clearance = board.maskExpansion ?? 0.05
  // nicht abgedeckte Vias: Kupferring liegt frei
  for (const v of board.vias) if ((side === 'top' ? v.tentTop : v.tentBottom) === false) { open.ctx.beginPath(); open.ctx.arc(v.at.x, v.at.y, v.d / 2 + clearance, 0, Math.PI * 2); open.ctx.fill() }
  for (const f of board.footprints) {
    for (const p of f.pads) if (p.layers.includes(maskL)) {
      if (p.type === 'np_thru' && p.drill) { open.ctx.beginPath(); open.ctx.arc(p.at.x, p.at.y, Math.max(p.size.x, p.drill.d) / 2 + clearance, 0, Math.PI * 2); open.ctx.fill() }
      else poly(open.ctx, padPolygon(p.at, p.size, p.rot, p.shape, p.rratio, p.maskGrow ?? clearance))
    }
    for (const g of f.graphics) if (g.layer === maskL) shapePath(open.ctx, g.shape, 0.1)
  }
  for (const g of board.graphics) if (g.layer === maskL) shapePath(open.ctx, g.shape, 0.1)
  const exposed = mk()
  exposed.ctx.save(); exposed.ctx.setTransform(1, 0, 0, 1, 0, 0)
  exposed.ctx.drawImage(cu.c, 0, 0); exposed.ctx.globalCompositeOperation = 'destination-in'; exposed.ctx.drawImage(open.c, 0, 0)
  exposed.ctx.restore()

  const tint = (src: HTMLCanvasElement, col: string) => {
    const t = document.createElement('canvas'); t.width = cw; t.height = ch
    const x = t.getContext('2d')!
    x.drawImage(src, 0, 0); x.globalCompositeOperation = 'source-in'; x.fillStyle = col; x.fillRect(0, 0, cw, ch)
    return t
  }
  const blit = (ctx: CanvasRenderingContext2D, img: HTMLCanvasElement) => { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(img, 0, 0); ctx.restore() }

  const pass = (p: Palette, silkOn: boolean): HTMLCanvasElement => {
    const { c, ctx } = mk()
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'
    set(ctx, p.base); full(ctx)
    blit(ctx, tint(cu.c, p.cu))
    // durchkontaktierte Vias: abgedeckt, kleine Vertiefung
    set(ctx, p.viaHole)
    for (const v of board.vias) { ctx.beginPath(); ctx.arc(v.at.x, v.at.y, v.drill / 2, 0, Math.PI * 2); ctx.fill() }
    if (silkOn) {
      set(ctx, p.silk)
      for (const g of board.graphics) if (g.layer === silkL) shapePath(ctx, g.shape, 0.12)
      for (const f of board.footprints) for (const g of f.graphics) if (g.layer === silkL) shapePath(ctx, g.shape, 0.12)
      for (const t of board.texts) if (t.layer === silkL) drawText(ctx, t)
      for (const f of board.footprints) for (const t of f.texts) if (t.layer === silkL) drawText(ctx, t)
    }
    blit(ctx, tint(open.c, p.fr4))
    blit(ctx, tint(exposed.c, p.finish))
    set(ctx, p.hole)
    for (const f of board.footprints) for (const pd of f.pads) if (pd.drill) {
      if (pd.drill.w && pd.drill.w !== pd.drill.d) {
        const long = Math.max(pd.drill.d, pd.drill.w), short = Math.min(pd.drill.d, pd.drill.w)
        const alongX = pd.drill.d >= pd.drill.w
        const a = (long - short) / 2, r = -pd.rot * DEG
        const dx = alongX ? Math.cos(r) * a : -Math.sin(r) * a, dy = alongX ? Math.sin(r) * a : Math.cos(r) * a
        ctx.lineWidth = short; ctx.beginPath(); ctx.moveTo(pd.at.x - dx, pd.at.y - dy); ctx.lineTo(pd.at.x + dx, pd.at.y + dy); ctx.stroke()
      } else { ctx.beginPath(); ctx.arc(pd.at.x, pd.at.y, pd.drill.d / 2, 0, Math.PI * 2); ctx.fill() }
    }
    return c
  }

  // three.js: G = Rauheit, B = Metall
  const orm = (rough: number, metal: number) => `rgb(0,${Math.round(rough * 255)},${Math.round(metal * 255)})`
  const g = (v: number) => `rgb(${v},${v},${v})`
  const matte = style.mask === 'white' || style.mask === 'yellow'
  const color = pass({ base: m.base, cu: m.cu, silk: m.silk, fr4: FR4, finish: FINISH[style.finish], hole: '#0d0b08', viaHole: m.base }, true)
  const ormC = pass({ base: orm(matte ? 0.45 : 0.3, 0), cu: orm(matte ? 0.42 : 0.26, 0), silk: orm(0.8, 0), fr4: orm(0.85, 0), finish: orm(style.finish === 'enig' ? 0.34 : 0.22, 1), hole: orm(0.9, 0), viaHole: orm(0.5, 0) }, true)
  const bump = pass({ base: g(96), cu: g(150), silk: g(176), fr4: g(70), finish: g(128), hole: g(0), viaHole: g(60) }, true)
  // Relief leicht weichzeichnen, damit Kanten nicht pixelig wirken
  const soft = document.createElement('canvas'); soft.width = cw; soft.height = ch
  const sx = soft.getContext('2d')!
  sx.filter = `blur(${Math.max(0.6, ppm / 40)}px)`; sx.drawImage(bump, 0, 0)
  if (region) {
    // Auflage: nur auf der Platine und nicht über Bohrungen (die sind in der Grundfläche ausgeschnitten)
    const x = color.getContext('2d')!
    x.save(); x.setTransform(ppm, 0, 0, ppm, -bb.minX * ppm, -bb.minY * ppm)
    x.globalCompositeOperation = 'destination-in'; x.fillStyle = '#000'
    x.beginPath()
    for (const ring of board.outline) { if (ring.length < 3) continue; x.moveTo(ring[0].x, ring[0].y); for (let i = 1; i < ring.length; i++) x.lineTo(ring[i].x, ring[i].y); x.closePath() }
    x.fill('evenodd')
    x.globalCompositeOperation = 'destination-out'; x.lineCap = 'round'
    for (const f of board.footprints) for (const pd of f.pads) if (pd.drill) {
      if (pd.drill.w && pd.drill.w !== pd.drill.d) {
        const long = Math.max(pd.drill.d, pd.drill.w), short = Math.min(pd.drill.d, pd.drill.w), alongX = pd.drill.d >= pd.drill.w
        const a = (long - short) / 2, r = -pd.rot * DEG
        const dx = alongX ? Math.cos(r) * a : -Math.sin(r) * a, dy = alongX ? Math.sin(r) * a : Math.cos(r) * a
        x.lineWidth = short; x.beginPath(); x.moveTo(pd.at.x - dx, pd.at.y - dy); x.lineTo(pd.at.x + dx, pd.at.y + dy); x.stroke()
      } else { x.beginPath(); x.arc(pd.at.x, pd.at.y, Math.min(pd.drill.d, pd.drill.w ?? pd.drill.d) / 2, 0, Math.PI * 2); x.fill() }
    }
    if (board.vias.length <= VIA_HOLES) for (const v of board.vias) if (v.drill > 0) { x.beginPath(); x.arc(v.at.x, v.at.y, v.drill / 2, 0, Math.PI * 2); x.fill() }
    x.restore()
  }
  return { color, orm: ormC, bump: soft, ppm }
}
