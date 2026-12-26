// Bild der Platine als PNG für view_board: damit eine KI Platzierung und Verlegung ansehen kann, ohne Fenster und ohne
// Zusatzprogramm. Eigener kleiner Zeichner (Flächen mit weichen Kanten), Maßstab in mm am Rand – so passen Stellen im Bild
// zu den Koordinaten der Werkzeuge. Blick immer von oben durch die Platine; mirror zeigt sie wie umgedreht.
import { deflateSync } from 'node:zlib'
import type { Board, Footprint, Shape, Vec2 } from '../core/model'
import { arcPoints, capsule, circlePoints, drillOutline, padOutline } from '../core/geom'
import { textLines, textStrokes } from '../core/export/strokeFont'
import type { Airwire } from '../core/edit/copper'

export interface ViewOptions {
  /** 'all', 'top', 'bottom' oder Name einer Kupferlage */
  layer: string
  area?: { x: number; y: number; w: number; h: number }
  /** hervorgehobene Netze (Nummern) */
  nets?: number[]
  /** längere Bildseite in Pixeln */
  size?: number
  mirror?: boolean
  refs?: boolean
  airwires?: Airwire[]
  marks?: { at: Vec2; label: string }[]
  /** Wofür die Markierungen stehen (Legende) */
  marksName?: string
}
export interface Picture { png: Buffer; width: number; height: number; area: { x: number; y: number; w: number; h: number }; scale: number; hiddenLabels: number; legend: Record<string, string> }

type RGB = [number, number, number]
/** Farben je Kupferlage von oben nach unten, mit Namen für die Beschreibung */
const TOP: [RGB, string] = [[214, 64, 58], 'rot'], BOTTOM: [RGB, string] = [[62, 116, 222], 'blau']
const INNER: [RGB, string][] = [[[74, 176, 92], 'grün'], [[214, 148, 44], 'orange'], [[170, 92, 206], 'violett'], [[44, 178, 178], 'türkis'], [[200, 96, 150], 'rosa'], [[150, 160, 60], 'oliv']]
export function layerColor(b: Board, l: string): [RGB, string] {
  const i = b.copperLayers.indexOf(l)
  return i === 0 ? TOP : i === b.copperLayers.length - 1 ? BOTTOM : INNER[Math.max(0, i - 1) % INNER.length]
}
const BACK: RGB = [24, 26, 30], BOARD: RGB = [38, 44, 46], HI: RGB = [255, 226, 40], GOLD: RGB = [206, 178, 98]

/** Bildfläche mit Deckkraft-Masken: Eine Lage wird erst als Maske gezeichnet, dann einmal eingefärbt – überlappendes Kupfer wird so nicht doppelt dunkel. */
export class Canvas {
  readonly px: Uint8ClampedArray
  constructor(readonly w: number, readonly h: number) { this.px = new Uint8ClampedArray(w * h * 3); for (let i = 0; i < w * h; i++) { this.px[i * 3] = BACK[0]; this.px[i * 3 + 1] = BACK[1]; this.px[i * 3 + 2] = BACK[2] } }
  mask() { return new Uint8Array(this.w * this.h) }
  /** Vielecke (ungerade Überdeckung = innen) in die Maske zeichnen, 4 Unterzeilen, waagerecht genau */
  fill(m: Uint8Array, loops: Vec2[][]) {
    const { w, h } = this, SUB = 4
    let y0 = Infinity, y1 = -Infinity, x0 = Infinity, x1 = -Infinity
    for (const l of loops) for (const p of l) { if (!Number.isFinite(p.x + p.y)) return; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x }
    if (!(y1 > 0 && y0 < h && x1 > 0 && x0 < w)) return
    const r0 = Math.max(0, Math.floor(y0)), r1 = Math.min(h - 1, Math.floor(y1)), c0 = Math.max(0, Math.floor(x0)), c1 = Math.min(w - 1, Math.floor(x1)), n = c1 - c0 + 1
    if (n <= 0 || r1 < r0) return
    const rows: number[][] = Array.from({ length: (r1 - r0 + 1) * SUB }, () => [])
    for (const l of loops) for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
      const a = l[j], b = l[i]
      if (a.y === b.y) continue
      const lo = Math.min(a.y, b.y), hi = Math.max(a.y, b.y), k = (b.x - a.x) / (b.y - a.y)
      for (let s = Math.max(0, Math.ceil((lo - r0) * SUB - 0.5)), e = Math.min(rows.length - 1, Math.ceil((hi - r0) * SUB - 0.5) - 1); s <= e; s++) rows[s].push(a.x + (r0 + (s + 0.5) / SUB - a.y) * k)
    }
    const cov = new Float32Array(n)
    for (let r = r0; r <= r1; r++) {
      cov.fill(0); let any = false
      for (let s = 0; s < SUB; s++) {
        const xs = rows[(r - r0) * SUB + s]; if (xs.length < 2) continue
        xs.sort((p, q) => p - q)
        for (let i = 0; i + 1 < xs.length; i += 2) {
          const a = Math.max(c0, xs[i]), b = Math.min(c1 + 1, xs[i + 1]); if (!(b > a)) continue
          any = true
          const ia = Math.floor(a), ib = Math.min(c1, Math.floor(b))
          if (ia === ib) cov[ia - c0] += b - a
          else { cov[ia - c0] += ia + 1 - a; for (let x = ia + 1; x < ib; x++) cov[x - c0] += 1; cov[ib - c0] += b - ib }
        }
      }
      if (!any) continue
      const o = r * w + c0
      for (let x = 0; x < n; x++) { const v = Math.min(255, Math.round(cov[x] * 255 / SUB)); if (v > m[o + x]) m[o + x] = v }
    }
  }
  blend(m: Uint8Array, c: RGB, alpha = 1) {
    const { px } = this
    for (let i = 0; i < m.length; i++) if (m[i]) { const a = m[i] / 255 * alpha, k = i * 3; px[k] += (c[0] - px[k]) * a; px[k + 1] += (c[1] - px[k + 1]) * a; px[k + 2] += (c[2] - px[k + 2]) * a }
  }
  /** Linienzug mit Strichbreite w (Pixel) */
  stroke(m: Uint8Array, pts: Vec2[], w: number) { if (pts.length === 1) this.fill(m, [circlePoints(pts[0], w / 2, 12)]); for (let i = 1; i < pts.length; i++) this.fill(m, [capsule(pts[i - 1], pts[i], w / 2, Math.min(24, Math.max(8, 4 * Math.ceil(w / 4))))]) }
  dashed(m: Uint8Array, a: Vec2, b: Vec2, w: number, on = 7, off = 5) {
    const L = Math.hypot(b.x - a.x, b.y - a.y), u = { x: (b.x - a.x) / (L || 1), y: (b.y - a.y) / (L || 1) }
    // nur der Teil im Bild – eine Luftlinie weit nach draußen hat sonst Tausende Striche
    for (let t = 0, k = 0; t < L && k < 4000; t += on + off, k++) { const e = Math.min(L, t + on), p = { x: a.x + u.x * t, y: a.y + u.y * t }; if (p.x > -20 && p.y > -20 && p.x < this.w + 20 && p.y < this.h + 20) this.stroke(m, [p, { x: a.x + u.x * e, y: a.y + u.y * e }], w) }
  }
  /** Beschriftung in Pixeln; liefert die Breite */
  text(m: Uint8Array, halo: Uint8Array | null, s: string, x: number, y: number, size: number, justify: 'left' | 'right' | 'center' = 'center') {
    const t = textStrokes({ layer: '', text: s, at: { x, y }, rot: 0, size, thickness: size * 0.15, mirror: false, justify, vAlign: 'middle' })
    for (const l of t.lines) { this.stroke(m, l, Math.max(1.1, t.width)); if (halo) this.stroke(halo, l, Math.max(1.1, t.width) + 3) }
  }
  png(): Buffer {
    const { w, h, px } = this, stride = w * 3, raw = Buffer.alloc((stride + 1) * h)
    // Filter „Up": Flächen und senkrechte Kanten werden zu Nullen, das packt gut
    for (let y = 0; y < h; y++) { const o = y * (stride + 1); raw[o] = 2; for (let i = 0; i < stride; i++) raw[o + 1 + i] = px[y * stride + i] - (y ? px[(y - 1) * stride + i] : 0) }
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
  }
}
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0 })
function chunk(type: string, data: Buffer): Buffer {
  const b = Buffer.alloc(data.length + 12); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8)
  let c = 0xffffffff; for (let i = 4; i < data.length + 8; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8)
  b.writeUInt32BE((c ^ 0xffffffff) >>> 0, data.length + 8)
  return b
}

const lineOf = (s: Shape): Vec2[] => s.t === 'line' ? [s.a, s.b] : s.t === 'arc' ? arcPoints(s.a, s.m, s.b, 0.5) : s.t === 'circle' ? [...circlePoints(s.c, s.r), circlePoints(s.c, s.r)[0]] : s.pts.length ? [...s.pts, s.pts[0]] : []
/** Platzbedarf eines Bauteils als Rechteck (Hof, sonst Gehäusezeichnung, sonst Pads) */
export function partBox(f: Footprint): { x0: number; y0: number; x1: number; y1: number } | null {
  const pick = (re: RegExp) => f.graphics.filter(g => re.test(g.layer)).flatMap(g => lineOf(g.shape))
  let pts = pick(/CrtYd/); if (pts.length < 3) pts = pick(/\.Fab$/); if (pts.length < 3) pts = [...pick(/SilkS/), ...f.pads.flatMap(p => padOutline(p))]
  if (!pts.length) return null
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y) }
  return { x0, y0, x1, y1 }
}
const nice = (v: number) => { const p = 10 ** Math.floor(Math.log10(v)); return [1, 2, 5, 10].map(k => k * p).find(k => k >= v)! }

export function drawBoard(b: Board, o: ViewOptions): Picture {
  const top = b.copperLayers[0], bottom = b.copperLayers[b.copperLayers.length - 1], all = o.layer === 'all'
  const layer = o.layer === 'top' ? top : o.layer === 'bottom' ? bottom : o.layer, layers = all ? [...b.copperLayers].reverse() : [layer]
  const sides = new Set(all ? ['top', 'bottom'] : layer === top ? ['top'] : layer === bottom ? ['bottom'] : [])
  // Ausschnitt: angegeben oder ganze Platine samt Bauteilen, die daneben liegen (nach sync_to_board)
  let a = o.area
  if (!a) {
    let { minX, minY, maxX, maxY } = b.bbox
    for (const f of b.footprints) { const r = partBox(f); if (r) { minX = Math.min(minX, r.x0); minY = Math.min(minY, r.y0); maxX = Math.max(maxX, r.x1); maxY = Math.max(maxY, r.y1) } }
    const m = Math.max(1, Math.max(maxX - minX, maxY - minY) * 0.02)
    a = { x: minX - m, y: minY - m, w: maxX - minX + 2 * m, h: maxY - minY + 2 * m }
  }
  if (!(a.w > 0 && a.h > 0) || !Number.isFinite(a.x + a.y + a.w + a.h)) throw new Error('Der Ausschnitt ist leer.')
  const L = 46, T = 22, size = o.size ?? 1400
  const scale = Math.min((size - L) / a.w, (size - T) / a.h), W = Math.max(120, Math.round(a.w * scale)) + L, H = Math.max(80, Math.round(a.h * scale)) + T
  const cv = new Canvas(W, H), area = a
  const X = (x: number) => L + (o.mirror ? area.x + area.w - x : x - area.x) * scale, Y = (y: number) => T + (y - area.y) * scale
  const P = (p: Vec2): Vec2 => ({ x: X(p.x), y: Y(p.y) }), loops = (l: Vec2[][]) => l.map(k => k.map(P))
  const hi = new Set(o.nets ?? []), dim = hi.size > 0

  const body = cv.mask(); if (b.outline.length) cv.fill(body, loops(b.outline)); cv.blend(body, BOARD)
  // Raster mit runden mm-Werten
  const step = nice(70 / scale), grid = cv.mask(), ticks: [number, number, string][] = [], dec = step < 1 ? Math.ceil(-Math.log10(step)) : 0
  const lab = (v: number) => v.toFixed(dec).replace(/^-0(\.0*)?$/, '0')
  for (let v = Math.ceil(a.x / step) * step; v <= a.x + a.w + 1e-9; v += step) { cv.stroke(grid, [{ x: X(v), y: T }, { x: X(v), y: H }], 1); ticks.push([X(v), T / 2, lab(v)]) }
  for (let v = Math.ceil(a.y / step) * step; v <= a.y + a.h + 1e-9; v += step) { cv.stroke(grid, [{ x: L, y: Y(v) }, { x: W, y: Y(v) }], 1); ticks.push([-1, Y(v), lab(v)]) }
  cv.blend(grid, [120, 130, 140], 0.22)

  const hot = cv.mask(), hotArea = cv.mask(), legend: Record<string, string> = {}
  for (const l of layers) {
    const [color, name] = layerColor(b, l), area2 = cv.mask(), line = cv.mask()
    legend[l] = name
    for (const z of b.zones) if (z.layer === l) {
      if (z.filled) z.polys.forEach((p, i) => cv.fill(hi.has(z.net) ? hotArea : area2, loops([p, ...(z.holes?.[i] ?? [])])))
      else z.polys.forEach(p => cv.stroke(line, [...p, ...p.slice(0, 1)].map(P), 1))
    }
    for (const t of b.tracks) if (t.layer === l) cv.stroke(hi.has(t.net) ? hot : line, (t.m ? arcPoints(t.a, t.m, t.b, 0.3) : [t.a, t.b]).map(P), Math.max(1, t.w * scale))
    for (const f of b.footprints) for (const p of f.pads) if (p.type !== 'np_thru' && p.layers.includes(l) && !(all && p.drill)) cv.fill(p.net && hi.has(p.net) ? hot : line, loops([padOutline(p)]))
    for (const g of b.graphics) if (g.layer === l) { const s = g.shape; if ((s.t === 'poly' || s.t === 'circle') && s.fill) cv.fill(line, loops([lineOf(s)])); else cv.stroke(line, lineOf(s).map(P), Math.max(1, s.w * scale)) }
    cv.blend(area2, color, (all ? 0.24 : 0.38) * (dim ? 0.6 : 1))
    cv.blend(line, color, (all ? 0.82 : 0.95) * (dim ? 0.38 : 1))
  }
  // Fläche des Netzes nur getönt – eine Masse- oder Versorgungslage deckte sonst alles zu
  cv.blend(hotArea, HI, all ? 0.2 : 0.32); cv.blend(hot, HI, 0.95)
  if (dim) legend.hervorgehoben = 'gelb (Flächen blassgelb)'
  // Durchgehende Pads und Vias mit Bohrung
  const pads = cv.mask(), hotRing = cv.mask(), hole = cv.mask()
  for (const f of b.footprints) for (const p of f.pads) if (p.drill) { if (p.type !== 'np_thru' && (all || p.layers.includes(layer))) cv.fill(p.net && hi.has(p.net) ? hotRing : pads, loops([padOutline(p)])); cv.fill(hole, loops([drillOutline(p)])) }
  const rank = (l: string) => b.copperLayers.indexOf(l)
  for (const v of b.vias) {
    if (!all && v.span && (rank(layer) < Math.min(rank(v.span[0]), rank(v.span[1])) || rank(layer) > Math.max(rank(v.span[0]), rank(v.span[1])))) continue
    cv.fill(hi.has(v.net) ? hotRing : pads, [circlePoints(P(v.at), v.d / 2 * scale, 20)]); cv.fill(hole, [circlePoints(P(v.at), v.drill / 2 * scale, 16)])
  }
  cv.blend(pads, GOLD, dim ? 0.5 : 0.95); cv.blend(hotRing, HI); cv.blend(hole, [12, 12, 14])
  legend['Vias und Durchsteckpads'] = 'gold mit dunkler Bohrung'

  // Bauteile: Bestückungsdruck und Platzbedarf
  const silk = cv.mask(), box = cv.mask()
  const drawn = b.footprints.filter(f => sides.has(f.side))
  for (const f of drawn) {
    for (const g of f.graphics) if (/\.SilkS$/.test(g.layer)) { const s = g.shape; if ((s.t === 'poly' || s.t === 'circle') && s.fill) cv.fill(silk, loops([lineOf(s)])); else cv.stroke(silk, lineOf(s).map(P), Math.max(1, s.w * scale)) }
    const r = f.noBody ? null : partBox(f)
    if (r) { const c = [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }].map(P); for (let i = 0; i < 4; i++) cv.dashed(box, c[i], c[(i + 1) % 4], 1, 3, 3) }
  }
  // freie Texte der Platine (Klemmenbelegung, Name) – die Seite steht vorn im Lagennamen
  for (const t of b.texts) if (/\.SilkS$/.test(t.layer) && sides.has(t.layer.startsWith('B') ? 'bottom' : 'top')) for (const l of textLines(t)) cv.stroke(silk, l.pts.map(P), Math.max(1, l.w * scale))
  cv.blend(silk, [226, 226, 218], (dim ? 0.4 : 0.75) * (all ? 0.6 : 1)); cv.blend(box, [150, 200, 190], 0.6)
  if (drawn.length) legend['Bauteile'] = 'helle Linien = Bestückungsdruck, gepunktetes Rechteck = Platzbedarf'

  const edge = cv.mask(); for (const l of b.outline) cv.stroke(edge, [...l, ...l.slice(0, 1)].map(P), 2); cv.blend(edge, [240, 208, 60]); legend.Platinenkante = 'gelbe Linie'
  if (o.airwires?.length) { const m = cv.mask(); for (const w of o.airwires) if (!dim || hi.has(w.net)) cv.dashed(m, P(w.a), P(w.b), 1.6); cv.blend(m, [120, 255, 255]); legend['Offene Verbindungen'] = 'türkis gestrichelt' }

  // Bezeichner: große Bauteile zuerst, überlappende bleiben weg (ihre Zahl steht im Ergebnis)
  const used: number[][] = [], ink = cv.mask(), halo = cv.mask(); let hidden = 0
  const free = (x0: number, y0: number, x1: number, y1: number) => { if (used.some(u => x0 < u[2] && x1 > u[0] && y0 < u[3] && y1 > u[1])) return false; used.push([x0, y0, x1, y1]); return true }
  const mark = cv.mask()
  for (const m of o.marks ?? []) { const c = P(m.at); if (c.x < L || c.y < T || c.x > W || c.y > H) continue; cv.stroke(mark, circlePoints(c, 11, 28).concat(circlePoints(c, 11, 28)[0]), 2.4); if (free(c.x + 12, c.y - 20, c.x + 14 + m.label.length * 9, c.y - 6)) cv.text(mark, halo, m.label, c.x + 13, c.y - 13, 11, 'left') }
  if (o.refs !== false) for (const { f, r } of drawn.filter(f => f.ref && !f.noBody && /\d/.test(f.ref)).map(f => ({ f, r: partBox(f) })).filter(x => x.r).sort((p, q) => (q.r!.x1 - q.r!.x0) * (q.r!.y1 - q.r!.y0) - (p.r!.x1 - p.r!.x0) * (p.r!.y1 - p.r!.y0))) {
    const c = P({ x: (r!.x0 + r!.x1) / 2, y: (r!.y0 + r!.y1) / 2 }); if (c.x < L || c.y < T || c.x > W || c.y > H) continue
    const s = Math.max(9, Math.min(16, (r!.y1 - r!.y0) * scale * 0.5)), w = f.ref.length * s * 0.86
    if (free(c.x - w / 2 - 1, c.y - s / 2 - 2, c.x + w / 2 + 1, c.y + s / 2 + 2)) cv.text(ink, halo, f.ref, c.x, c.y, s); else hidden++
  }
  cv.blend(halo, [10, 10, 12], 0.8); cv.blend(ink, [255, 255, 255]); cv.blend(mark, [255, 70, 200])
  if (o.marks?.length) legend[o.marksName ?? 'Fehler der Regelprüfung'] = 'rosa Kreise mit Nummer'

  // Ränder über allem, damit Maßzahlen lesbar bleiben
  const rim = cv.mask(); cv.fill(rim, [[{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: T }, { x: 0, y: T }]]); cv.fill(rim, [[{ x: 0, y: 0 }, { x: L, y: 0 }, { x: L, y: H }, { x: 0, y: H }]]); cv.blend(rim, [16, 17, 20])
  const nums = cv.mask()
  for (const [x, y, s] of ticks) if (x < 0) { if (y > T + 5) cv.text(nums, null, s, L - 5, y, 10, 'right') } else if (x > L + 8 && x < W - 12) cv.text(nums, null, s, x, y, 10)
  cv.text(nums, null, 'mm', 4, T / 2, 10, 'left'); cv.blend(nums, [205, 210, 215])
  return { png: cv.png(), width: W, height: H, area: { x: a.x, y: a.y, w: a.w, h: a.h }, scale, hiddenLabels: hidden, legend }
}
