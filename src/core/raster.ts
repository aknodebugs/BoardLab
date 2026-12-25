import type { Board, Vec2 } from './model'
import { viaRing } from './edit/barrels'
import { arcPoints, padOutline, shapeAreas } from './geom'
import { textStrokes } from './export/strokeFont'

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
    if (!(y1 >= y0)) return
    // Jede Kante nur in den Zeilen, die sie kreuzt: Eine gegossene Fläche hat Zehntausende Ecken und Tausende Zeilen
    const rows = y1 - y0 + 1, at = new Uint32Array(rows + 1)
    const each = (hit: (row: number, sy: number, px: Float64Array, py: Float64Array, i: number, j: number) => void) => {
      for (const { n, px, py } of R) for (let i = 0, j = n - 1; i < n; j = i++) {
        const a = py[i], b = py[j], to = Math.min(y1, Math.ceil(Math.max(a, b)))
        for (let y = Math.max(y0, Math.floor(Math.min(a, b)) - 1); y <= to; y++) { const sy = y + 0.5; if ((a > sy) !== (b > sy)) hit(y - y0, sy, px, py, i, j) }
      }
    }
    each(row => { at[row + 1]++ })
    for (let k = 0; k < rows; k++) at[k + 1] += at[k]
    const all = new Float64Array(at[rows]), fill = at.slice(0, rows)
    each((row, sy, px, py, i, j) => { all[fill[row]++] = px[i] + (sy - py[i]) * (px[j] - px[i]) / (py[j] - py[i]) })
    for (let y = y0; y <= y1; y++) {
      const xs = all.subarray(at[y - y0], at[y - y0 + 1])
      if (xs.length === 2) { if (xs[0] > xs[1]) { const t = xs[0]; xs[0] = xs[1]; xs[1] = t } } else if (xs.length) xs.sort()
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

/** Texte und Zeichnungen einer Lage in ein Raster zeichnen; minW: Strichbreite, wenn die Zeichnung keine nennt */
export function rasterDrawings(board: Board, layer: string, r: Raster, minW = 0.1) {
  const draw = (l: Board['graphics']) => { for (const g of l) if (g.layer === layer) for (const a of shapeAreas(g.shape, minW)) r.fillPoly(a) }
  const write = (l: Board['texts']) => {
    for (const t of l) if (t.layer === layer) {
      const s = textStrokes(t)
      for (const p of s.lines) if (p.length === 1) r.fillCircle(p[0], s.width / 2); else for (let i = 1; i < p.length; i++) r.thickLine(p[i - 1], p[i], s.width)
      for (const a of s.areas) r.fillPoly(a)
    }
  }
  draw(board.graphics); write(board.texts)
  for (const f of board.footprints) { draw(f.graphics); write(f.texts) }
}

/** Kupfer einer Lage in ein Raster zeichnen: Flächen, Bahnen, Vias, Pads und was sonst auf der Lage gezeichnet ist. */
export function rasterCopper(board: Board, layer: string, r: Raster) {
  for (const z of board.zones) if (z.layer === layer) z.polys.forEach((p, i) => r.fillRings([p, ...(z.holes?.[i] ?? [])]))
  for (const t of board.tracks) {
    if (t.layer !== layer) continue
    if (t.m) { const pts = arcPoints(t.a, t.m, t.b, 0.2); for (let i = 1; i < pts.length; i++) r.thickLine(pts[i - 1], pts[i], t.w) }
    else r.thickLine(t.a, t.b, t.w)
  }
  for (const v of board.vias) if (viaRing(v, layer, board)) r.fillCircle(v.at, v.d / 2)
  for (const f of board.footprints) for (const p of f.pads) {
    if (p.type === 'np_thru' || !p.layers.includes(layer)) continue
    r.fillPoly(padOutline(p))
  }
  rasterDrawings(board, layer, r)
}

export function rasterOutline(board: Board, r: Raster) {
  if (board.outline[0]) r.fillPoly(board.outline[0], 1)
  for (let i = 1; i < board.outline.length; i++) r.fillPoly(board.outline[i], 0)
}
