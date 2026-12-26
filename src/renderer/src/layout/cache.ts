// Layout-Editor: fertig gezeichnetes Bild der Platine. Kupfer, Druck und Marken ändern sich beim Schieben und Zoomen nicht – sie werden
// einmal mit Rand gezeichnet und dann nur noch verschoben oder skaliert. Kommt die Ansicht zur Ruhe, entsteht das scharfe Bild neu.
import { toScreen, type View } from '../viewXform'

type Paint = (ctx: CanvasRenderingContext2D, v: View, W: number, H: number, dpr: number, coarse: boolean) => void
interface Shot { c: HTMLCanvasElement; v: View; W: number; H: number }
/** Rand rund um den sichtbaren Ausschnitt (Anteil je Seite) */
const EDGE = 0.25
/** Pause in ms, nach der das scharfe Bild entsteht */
const REST = 110
/** Wie lange darf bei ununterbrochener Bewegung ein unscharfes Bild stehen? Sehr stark vergrößert oder ohne Gesamtbild nur kurz */
export const holdOf = (k: number, whole: boolean) => !whole || k > 5 || k < 0.25 ? 400 : 1500

/** Ziel des Bildes auf dem Schirm: Mitte, Maßstab und ob es die ganze Fläche deckt */
export function place(shot: { v: View; W: number; H: number }, v: View, W: number, H: number) {
  const k = v.s / shot.v.s, p = toScreen(v, { x: shot.v.x, y: shot.v.y }, W, H), x0 = p.x - shot.W * k / 2, y0 = p.y - shot.H * k / 2
  return { k, x0, y0, w: shot.W * k, h: shot.H * k, covers: x0 <= 0.5 && y0 <= 0.5 && x0 + shot.W * k >= W - 0.5 && y0 + shot.H * k >= H - 0.5 }
}

export class BoardImage {
  private main: Shot | null = null
  private whole: Shot | null = null
  private key: unknown[] = []
  private timer: ReturnType<typeof setTimeout> | undefined
  private due = false
  /** seit wann das Bild nicht mehr genau passt (0 = passt) */
  private off = 0
  private shot(old: Shot | null, v: View, W: number, H: number, dpr: number, paint: Paint, coarse: boolean): Shot {
    const c = old?.c ?? document.createElement('canvas'), w = Math.max(1, Math.round(W * dpr)), h = Math.max(1, Math.round(H * dpr))
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h }
    paint(c.getContext('2d')!, v, W, H, dpr, coarse)
    return { c, v: { ...v }, W, H }
  }
  /** Platine ins Bild setzen; again fordert ein neues Zeichnen an, box = Platine für das grobe Gesamtbild */
  draw(ctx: CanvasRenderingContext2D, key: unknown[], v: View, W: number, H: number, dpr: number, box: { minX: number; minY: number; maxX: number; maxY: number }, paint: Paint, again: () => void, bg = '#000') {
    const full = [...key, W, H, dpr, v.rot ?? 0, !!v.flip]
    const fresh = full.length !== this.key.length || full.some((x, i) => x !== this.key[i])
    if (fresh) { this.key = full; this.whole = null }
    const now = performance.now()
    let at = this.main && !fresh ? place(this.main, v, W, H) : null
    const good = at && at.covers && Math.abs(at.k - 1) < 1e-9
    if (good) this.off = 0; else if (!this.off) this.off = now
    if (!good && (!at || this.due || now - this.off > holdOf(at.k, !!this.whole))) {
      const mx = Math.ceil(W * EDGE), my = Math.ceil(H * EDGE)
      this.main = this.shot(this.main, v, W + 2 * mx, H + 2 * my, dpr, paint, false); this.off = 0
      at = place(this.main, v, W, H); clearTimeout(this.timer); this.timer = undefined
      // Gesamtbild erst, wenn nichts drängt: Es füllt beim schnellen Schieben die Ränder
      if (!this.whole) this.later(() => {
        const bw = Math.max(1, box.maxX - box.minX) * 1.1, bh = Math.max(1, box.maxY - box.minY) * 1.1, s = Math.min(1600 / bw, 1600 / bh)
        const t = (v.rot ?? 0) % 180 !== 0
        this.whole = this.shot(null, { ...v, x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2, s }, (t ? bh : bw) * s, (t ? bw : bh) * s, 1, paint, true)
      }, 350)
    } else if (!good) this.later(() => { this.due = true; again() }, REST)
    this.due = false
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1
    // Beim Herauszoomen deckt das alte Bild die Fläche nicht: Ohne Löschen blieben rundherum die Ränder jedes Zwischenbilds stehen
    if (!at?.covers) { ctx.fillStyle = bg; ctx.fillRect(0, 0, Math.ceil(W * dpr), Math.ceil(H * dpr)) }
    if (at && !at.covers && this.whole) { const q = place(this.whole, v, W, H); ctx.drawImage(this.whole.c, q.x0 * dpr, q.y0 * dpr, q.w * dpr, q.h * dpr) }
    if (at && this.main) {
      // ruhig und unskaliert auf ganze Bildpunkte: bleibt scharf
      const one = Math.abs(at.k - 1) < 1e-9
      if (one) ctx.drawImage(this.main.c, Math.round(at.x0 * dpr), Math.round(at.y0 * dpr)); else ctx.drawImage(this.main.c, at.x0 * dpr, at.y0 * dpr, at.w * dpr, at.h * dpr)
    }
  }
  private later(f: () => void, ms: number) { clearTimeout(this.timer); this.timer = setTimeout(() => { this.timer = undefined; f() }, ms) }
  dispose() { clearTimeout(this.timer); this.main = this.whole = null }
}
