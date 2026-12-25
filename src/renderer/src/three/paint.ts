// Zeichnet die Platinenoberfläche (Lötstopp, Kupfer, Pads, Bestückungsdruck) als hochauflösende Texturen aus den echten
// Layoutdaten: ein Farbbild und ein Datenbild (Rot = Höhe, Grün = Rauheit, Blau = Metall).
import type { Board, Side, Vec2 } from '@core/model'
import { drawArt, layerArt, type Art, type Box } from './art'
import { drillRing, drills } from './holes'

export type MaskColor = 'green' | 'black' | 'blue' | 'red' | 'white' | 'purple' | 'yellow'
export type Finish = 'enig' | 'hasl'
export interface BoardStyle { mask: MaskColor; finish: Finish }

/**
 * Farben des Lötstopplacks: base = Lack auf dem Trägermaterial, cu = Lack über Kupfer. Der Lack ist durchscheinend – über
 * Kupfer wirkt er heller und satter. Werte sind so gewählt, dass sie bei neutralem Licht wie eine fertige Platine aussehen.
 */
export const MASKS: Record<MaskColor, { base: string; cu: string; silk: string; label: string }> = {
  green: { base: '#0b4a2b', cu: '#157244', silk: '#f4f4ef', label: 'Grün' },
  black: { base: '#101113', cu: '#1f2023', silk: '#f4f4ef', label: 'Schwarz' },
  blue: { base: '#0b2f6d', cu: '#1650a4', silk: '#f4f4ef', label: 'Blau' },
  red: { base: '#7c1315', cu: '#b32324', silk: '#f4f4ef', label: 'Rot' },
  white: { base: '#d9d9d3', cu: '#eeeeea', silk: '#17181a', label: 'Weiß' },
  purple: { base: '#321150', cu: '#532381', silk: '#f4f4ef', label: 'Violett' },
  yellow: { base: '#b28c0c', cu: '#dcb420', silk: '#17181a', label: 'Gelb' }
}
/** Pads: Nickel/Gold (warm, seidig) oder Zinn (silbern, glänzend) */
export const FINISH: Record<Finish, string> = { enig: '#e9c277', hasl: '#d9dbdc' }
/** blankes Trägermaterial (Öffnung im Lack ohne Kupfer) und Platinenkante */
export const FR4 = '#b3a36c'
/** Ab diesem Durchmesser (mm) wird eine Bohrung in der Grundtextur ausgeschnitten, kleinere erscheinen dort als dunkler Punkt */
export const CUT_MIN = 0.55

export interface PaintResult { color: HTMLCanvasElement; data: HTMLCanvasElement; ppm: number }
/** Ausschnitt der Platine (mm) für die Detailansicht beim Hineinzoomen */
export interface PaintRegion { x0: number; y0: number; x1: number; y1: number }

const mix = (a: string, b: string, t: number) => { const h = (s: string, i: number) => parseInt(s.slice(i, i + 2), 16); return '#' + [1, 3, 5].map(i => Math.round(h(a, i) + (h(b, i) - h(a, i)) * t).toString(16).padStart(2, '0')).join('') }

/** Zeichenflächen wiederverwenden: Die großen Bilder jedes Mal neu anzulegen kostet Zeit und Speicher */
const pool: HTMLCanvasElement[] = []
function take(w: number, h: number): { c: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const c = pool.pop() ?? document.createElement('canvas'), ctx = c.getContext('2d')!
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h } else ctx.reset()
  return { c, ctx }
}
const give = (...cs: HTMLCanvasElement[]) => { for (const c of cs) if (pool.length < 6) pool.push(c) }
/** Speicher der Zeichenflächen freigeben (nach dem Malen einer ganzen Platine) */
export function freeCanvases(): void { for (const c of pool) { c.width = 1; c.height = 1 } pool.length = 0 }

/** Größe der Grundtextur in Pixel je mm: höchstens maxPx auf der langen Seite und nie mehr als 64 je mm */
export const basePpm = (b: Board, maxPx: number) => Math.max(4, Math.min(64, maxPx / Math.max(b.bbox.maxX - b.bbox.minX, b.bbox.maxY - b.bbox.minY, 1)))

/**
 * Malt eine Platinenseite. Ohne `region` die ganze Platine, mit `region` nur diesen Ausschnitt in beliebiger Auflösung.
 * Das Farbbild ist in Bohrungen durchsichtig (Grundbild: nur in größeren), damit man hindurchsieht.
 */
export function paintSide(board: Board, side: Side, style: BoardStyle, maxPx = 4096, region?: PaintRegion): PaintResult {
  const bb = region ? { minX: region.x0, minY: region.y0, maxX: region.x1, maxY: region.y1 } : board.bbox
  const W = bb.maxX - bb.minX, H = bb.maxY - bb.minY
  const ppm = region ? maxPx / Math.max(W, H) : basePpm(board, maxPx)
  const cw = Math.max(2, Math.round(W * ppm)), ch = Math.max(2, Math.round(H * ppm))
  const pre = side === 'top' ? 'F' : 'B', m = MASKS[style.mask] ?? MASKS.green
  const clip: Box | undefined = region && [bb.minX, bb.minY, bb.maxX, bb.maxY]
  const mm = (ctx: CanvasRenderingContext2D) => ctx.setTransform(cw / W, 0, 0, ch / H, -bb.minX * cw / W, -bb.minY * ch / H)
  const px = (ctx: CanvasRenderingContext2D) => ctx.setTransform(1, 0, 0, 1, 0, 0)
  const layer = (a: Art) => { const x = take(cw, ch); mm(x.ctx); x.ctx.fillStyle = x.ctx.strokeStyle = '#fff'; drawArt(x.ctx, a, clip); return x }

  // Schablonen (weiß auf durchsichtig): Kupfer, Öffnungen im Lack, Druck, freiliegendes Kupfer
  const cu = layer(layerArt(board, `${pre}.Cu`)), open = layer(layerArt(board, `${pre}.Mask`)), silk = layer(layerArt(board, `${pre}.SilkS`))
  const bare = take(cw, ch)
  bare.ctx.drawImage(cu.c, 0, 0); bare.ctx.globalCompositeOperation = 'destination-in'; bare.ctx.drawImage(open.c, 0, 0)

  const holes = drills(board).filter(d => !clip || (d.c.x + d.r + 8 > clip[0] && d.c.x - d.r - 8 < clip[2] && d.c.y + d.r + 8 > clip[1] && d.c.y - d.r - 8 < clip[3]))
  const seen = holes.filter(d => side === 'top' ? d.top : d.bottom), dent = holes.filter(d => side === 'top' ? d.tentTop : d.tentBottom)
  const holePath = (ctx: CanvasRenderingContext2D, list: typeof holes, grow = 0, k = 1) => {
    ctx.beginPath()
    for (const d of list) {
      if (d.slot) { const r = drillRing(d, undefined, grow); ctx.moveTo(r[0].x, r[0].y); for (let i = 1; i < r.length; i++) ctx.lineTo(r[i].x, r[i].y); ctx.closePath() }
      else { const r = d.r * k + grow; ctx.moveTo(d.c.x + r, d.c.y); ctx.arc(d.c.x, d.c.y, r, 0, Math.PI * 2) }
    }
    ctx.fill()
  }

  interface Paint { base: string; cu: string; silk: string; fr4: string; metal: string; hole: string; dent: string }
  const tmp = take(cw, ch)
  /** Schablone in einer Farbe auf das Bild legen */
  const stamp = (ctx: CanvasRenderingContext2D, src: HTMLCanvasElement, col: string) => {
    const t = tmp.ctx; px(t)
    t.globalCompositeOperation = 'copy'; t.drawImage(src, 0, 0); t.globalCompositeOperation = 'source-in'; t.fillStyle = col; t.fillRect(0, 0, cw, ch)
    ctx.drawImage(tmp.c, 0, 0)
  }
  const pass = (p: Paint) => {
    const { c, ctx } = take(cw, ch)
    ctx.fillStyle = p.base; ctx.fillRect(0, 0, cw, ch)
    stamp(ctx, cu.c, p.cu)
    // abgedeckte Vias: Der Lack sinkt in die Bohrung ein und wirkt dort dunkler
    mm(ctx); ctx.fillStyle = p.dent; holePath(ctx, dent, 0, 0.82); px(ctx)
    stamp(ctx, silk.c, p.silk)
    stamp(ctx, open.c, p.fr4)
    stamp(ctx, bare.c, p.metal)
    // Bohrungen zuletzt: Öffnung im Lack und Lötfläche haben sie sonst übermalt (Vias in Pads, freigestellte Vias)
    mm(ctx); ctx.fillStyle = p.hole; holePath(ctx, seen); px(ctx)
    return { c, ctx }
  }
  const color = pass({ base: m.base, cu: m.cu, silk: m.silk, fr4: FR4, metal: FINISH[style.finish], hole: '#0b0906', dent: mix(m.base, '#000000', 0.5) })

  // Datenbild: Höhe (Relief), Rauheit, Metall
  const px3 = (h: number, r: number, k: number) => `rgb(${Math.round(h * 255)},${Math.round(r * 255)},${Math.round(k * 255)})`
  const enig = style.finish === 'enig', soft = style.mask === 'white' || style.mask === 'yellow' ? 0.06 : 0
  const data = pass({ base: px3(0.36, 0.38 + soft, 0), cu: px3(0.55, 0.33 + soft, 0), silk: px3(0.64, 0.8, 0), fr4: px3(0.26, 0.85, 0), metal: px3(0.5, enig ? 0.36 : 0.24, 1), hole: px3(0, 0.95, 0), dent: px3(0.24, 0.5, 0) })
  if (!enig) {
    // Zinn liegt als flacher Hügel auf dem Pad: zur Mitte hin höher
    const t = tmp.ctx; px(t)
    t.globalCompositeOperation = 'copy'; t.drawImage(bare.c, 0, 0); t.globalCompositeOperation = 'source-in'; t.fillStyle = px3(0.3, 0, 0); t.fillRect(0, 0, cw, ch)
    const hill = take(cw, ch)
    hill.ctx.filter = `blur(${Math.max(0.5, 0.11 * ppm).toFixed(2)}px)`; hill.ctx.drawImage(tmp.c, 0, 0); hill.ctx.filter = 'none'
    hill.ctx.globalCompositeOperation = 'destination-in'; hill.ctx.drawImage(bare.c, 0, 0)
    data.ctx.globalCompositeOperation = 'lighter'; data.ctx.drawImage(hill.c, 0, 0); data.ctx.globalCompositeOperation = 'source-over'
    give(hill.c)
  }
  // Relief leicht weichzeichnen, damit Kanten nicht pixelig wirken
  const fine = take(cw, ch)
  fine.ctx.filter = `blur(${Math.max(0.6, Math.min(3, ppm / 40)).toFixed(2)}px)`; fine.ctx.drawImage(data.c, 0, 0); fine.ctx.filter = 'none'

  // Bohrungen durchsichtig: im Grundbild nur die größeren, in der Nahansicht alle; außerhalb der Kontur ist dort nichts
  const x = color.ctx
  mm(x); x.globalCompositeOperation = 'destination-out'; x.fillStyle = '#000'
  holePath(x, region ? seen : seen.filter(d => d.r * 2 >= CUT_MIN))
  if (region) {
    x.globalCompositeOperation = 'destination-in'; x.beginPath()
    const ring = (r: Vec2[]) => { if (r.length < 3) return; x.moveTo(r[0].x, r[0].y); for (let i = 1; i < r.length; i++) x.lineTo(r[i].x, r[i].y); x.closePath() }
    for (const r of board.outline) ring(r)
    x.fill('evenodd')
  }
  give(cu.c, open.c, silk.c, bare.c, tmp.c, data.c)
  return { color: color.c, data: fine.c, ppm }
}
