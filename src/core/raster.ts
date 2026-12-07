import type { Board, Vec2 } from './model'
import { arcPoints, padPolygon } from './geom'

/** Einfaches Binär-Raster in Board-Koordinaten (ohne Canvas, läuft auch in Node/Worker). */
export class Raster {
  data: Uint8Array
  constructor(public w: number, public h: number, public ox: number, public oy: number, public ppm: number) {
    this.data = new Uint8Array(w * h)
  }
  fillPoly(pts: Vec2[], value = 1) { this.fillRings([pts], value) }
  /** Füllt mehrere Ringe nach der Gerade-Ungerade-Regel (Außenkontur + Aussparungen). */
  fillRings(rings: Vec2[][], value = 1) {
    rings = rings.filter(r => r.length >= 3)
    if (!rings.length) return
    const { w, h, ox, oy, ppm, data } = this
    let minY = Infinity, maxY = -Infinity
    const R = rings.map(pts => {
      const n = pts.length, px = new Float64Array(n), py = new Float64Array(n)
      for (let i = 0; i < n; i++) {
        px[i] = (pts[i].x - ox) * ppm; py[i] = (pts[i].y - oy) * ppm
        if (py[i] < minY) minY = py[i]; if (py[i] > maxY) maxY = py[i]
      }
      return { n, px, py }
    })
    const y0 = Math.max(0, Math.floor(minY)), y1 = Math.min(h - 1, Math.ceil(maxY))
    const xs: number[] = []
    for (let y = y0; y <= y1; y++) {
      const sy = y + 0.5
      xs.length = 0
      for (const { n, px, py } of R) for (let i = 0, j = n - 1; i < n; j = i++) {
        if ((py[i] > sy) !== (py[j] > sy)) xs.push(px[i] + (sy - py[i]) * (px[j] - px[i]) / (py[j] - py[i]))
      }
      xs.sort((a, b) => a - b)
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const a = Math.max(0, Math.ceil(xs[k] - 0.5)), b = Math.min(w - 1, Math.floor(xs[k + 1] - 0.5))
        if (b >= a) data.fill(value, y * w + a, y * w + b + 1)
      }
    }
  }
  fillCircle(c: Vec2, r: number, value = 1) {
    const { w, h, ox, oy, ppm, data } = this
    const cx = (c.x - ox) * ppm, cy = (c.y - oy) * ppm, rr = r * ppm
    const y0 = Math.max(0, Math.floor(cy - rr)), y1 = Math.min(h - 1, Math.ceil(cy + rr))
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - cy
      const s = rr * rr - dy * dy
      if (s < 0) continue
      const dx = Math.sqrt(s)
      const a = Math.max(0, Math.ceil(cx - dx - 0.5)), b = Math.min(w - 1, Math.floor(cx + dx - 0.5))
      if (b >= a) data.fill(value, y * w + a, y * w + b + 1)
    }
  }
  thickLine(a: Vec2, b: Vec2, width: number, value = 1) {
    const r = width / 2
    const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy)
    if (l > 1e-9) {
      const nx = -dy / l * r, ny = dx / l * r
      this.fillPoly([{ x: a.x + nx, y: a.y + ny }, { x: b.x + nx, y: b.y + ny }, { x: b.x - nx, y: b.y - ny }, { x: a.x - nx, y: a.y - ny }], value)
    }
    this.fillCircle(a, r, value); this.fillCircle(b, r, value)
  }
}

/** Kupfer einer Lage in ein Raster zeichnen. */
export function rasterCopper(board: Board, layer: string, r: Raster) {
  for (const z of board.zones) if (z.layer === layer) z.polys.forEach((p, i) => r.fillRings([p, ...(z.holes?.[i] ?? [])]))
  for (const t of board.tracks) {
    if (t.layer !== layer) continue
    if (t.m) { const pts = arcPoints(t.a, t.m, t.b, 0.2); for (let i = 1; i < pts.length; i++) r.thickLine(pts[i - 1], pts[i], t.w) }
    else r.thickLine(t.a, t.b, t.w)
  }
  for (const v of board.vias) r.fillCircle(v.at, v.d / 2)
  for (const f of board.footprints) for (const p of f.pads) {
    if (p.type === 'np_thru' || !p.layers.includes(layer)) continue
    r.fillPoly(padPolygon(p.at, p.size, p.rot, p.shape, p.rratio))
  }
}

export function rasterOutline(board: Board, r: Raster) {
  if (board.outline[0]) r.fillPoly(board.outline[0], 1)
  for (let i = 1; i < board.outline.length; i++) r.fillPoly(board.outline[i], 0)
}
