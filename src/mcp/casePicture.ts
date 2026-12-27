// Bild des Gehäuses als PNG, ohne Fenster und ohne Grafikkarte: Dreiecke mit Tiefenspeicher, Schattierung je Fläche und
// nachgezogene Kanten. Doppelt so groß gerechnet und verkleinert, damit die Kanten glatt sind.
import type { CaseMesh } from '../core/case/build'
import type { CaseFace } from '../core/case/types'
import { Canvas } from './picture'

type V3 = [number, number, number]
export type CaseFrom = 'iso' | 'iso_back' | CaseFace
export interface Solid { mesh: CaseMesh; color: string; /** um so viel angehoben (mm) */ lift?: number }
/** Blick auf das Gehäuse (zum Betrachter) und was im Bild oben ist */
const LOOK: Record<CaseFrom, [V3, V3]> = {
  iso: [[0.55, -0.7, 0.62], [0, 0, 1]], iso_back: [[-0.55, 0.7, 0.62], [0, 0, 1]], top: [[0, 0, 1], [0, 1, 0]], bottom: [[0, 0, -1], [0, 1, 0]],
  front: [[0, -1, 0], [0, 0, 1]], back: [[0, 1, 0], [0, 0, 1]], left: [[-1, 0, 0], [0, 0, 1]], right: [[1, 0, 0], [0, 0, 1]]
}
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }

export function drawCase(solids: Solid[], from: CaseFrom, size = 1000, caption = ''): { png: Buffer; width: number; height: number } {
  const [d, u] = LOOK[from], eye = unit(d), right = unit(cross(u, eye)), up = cross(eye, right)
  // in Bildkoordinaten drehen: x nach rechts, y nach unten, z = Entfernung (kleiner = näher)
  const turned = solids.map(s => {
    const p = s.mesh.position, q = new Float32Array(p.length)
    for (let i = 0; i < p.length; i += 3) { const v: V3 = [p[i], p[i + 1], p[i + 2] + (s.lift ?? 0)]; q[i] = dot(v, right); q[i + 1] = -dot(v, up); q[i + 2] = -dot(v, eye) }
    return q
  })
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const q of turned) for (let i = 0; i < q.length; i += 3) { if (q[i] < x0) x0 = q[i]; if (q[i] > x1) x1 = q[i]; if (q[i + 1] < y0) y0 = q[i + 1]; if (q[i + 1] > y1) y1 = q[i + 1] }
  if (!(x1 > x0 && y1 > y0)) throw new Error('Vom Gehäuse gibt es nichts zu zeichnen.')
  const pad = 14, foot = caption ? 26 : 0, k = Math.min((size - 2 * pad) / (x1 - x0), (size - 2 * pad - foot) / (y1 - y0))
  const W = Math.ceil((x1 - x0) * k) + 2 * pad, H = Math.ceil((y1 - y0) * k) + 2 * pad, w = 2 * W, h = 2 * H
  const depth = new Float32Array(w * h).fill(Infinity), rgb = new Uint8ClampedArray(w * h * 3) // ein Byte je Farbe: Bei 1600 Punkten sind es 30 Mio. Werte
  for (let i = 0; i < w * h; i++) { rgb[3 * i] = 236; rgb[3 * i + 1] = 239; rgb[3 * i + 2] = 243 }
  const body = new Uint16Array(w * h), norm = new Float32Array(w * h * 3), light = unit([-0.35, -0.75, -0.6])
  solids.forEach((s, n) => {
    const q = turned[n], ix = s.mesh.index, c = [1, 3, 5].map(i => parseInt(s.color.replace(/^#?/, '#').slice(i, i + 2), 16) || 0)
    const X = (i: number) => (q[3 * i] - x0) * k * 2 + 2 * pad, Y = (i: number) => (q[3 * i + 1] - y0) * k * 2 + 2 * pad, Z = (i: number) => q[3 * i + 2]
    for (let t = 0; t < ix.length; t += 3) {
      const [a, b, e] = [ix[t], ix[t + 1], ix[t + 2]], nn = unit(cross([q[3 * b] - q[3 * a], q[3 * b + 1] - q[3 * a + 1], q[3 * b + 2] - q[3 * a + 2]], [q[3 * e] - q[3 * a], q[3 * e + 1] - q[3 * a + 1], q[3 * e + 2] - q[3 * a + 2]]))
      const ax = X(a), ay = Y(a), bx = X(b), by = Y(b), ex = X(e), ey = Y(e), det = (bx - ax) * (ey - ay) - (ex - ax) * (by - ay)
      if (Math.abs(det) < 1e-9 || nn[2] >= 0) continue // abgewandt
      const shade = 0.45 + 0.55 * Math.max(0, dot(nn, light)), col = c.map(v => 18 + (v * 0.86 + 20) * shade)
      const ly = Math.max(0, Math.floor(Math.min(ay, by, ey))), hy = Math.min(h - 1, Math.ceil(Math.max(ay, by, ey))), lx = Math.max(0, Math.floor(Math.min(ax, bx, ex))), hx = Math.min(w - 1, Math.ceil(Math.max(ax, bx, ex)))
      for (let y = ly; y <= hy; y++) for (let x = lx; x <= hx; x++) {
        const px = x + 0.5 - ax, py = y + 0.5 - ay, i = (px * (ey - ay) - (ex - ax) * py) / det, j = ((bx - ax) * py - px * (by - ay)) / det
        if (i < 0 || j < 0 || i + j > 1) continue
        const z = Z(a) + i * (Z(b) - Z(a)) + j * (Z(e) - Z(a)), o = y * w + x
        if (z < depth[o]) { depth[o] = z; body[o] = n + 1; norm[3 * o] = nn[0]; norm[3 * o + 1] = nn[1]; norm[3 * o + 2] = nn[2]; rgb[3 * o] = col[0]; rgb[3 * o + 1] = col[1]; rgb[3 * o + 2] = col[2] }
      }
    }
  })
  // Kanten im Bild suchen: anderes Teil, deutlicher Knick oder Sprung in der Tiefe zum Nachbarpunkt
  const step = 1 / (2 * k), dark = new Uint8Array(w * h)
  for (let y = 0; y + 1 < h; y++) for (let x = 0; x + 1 < w; x++) {
    const o = y * w + x
    for (const [q, m] of [[o + 1, 0], [o + w, 1]]) {
      if (body[o] === body[q] && !body[o]) continue
      const A = 3 * o, B = 3 * q, bend = norm[A] * norm[B] + norm[A + 1] * norm[B + 1] + norm[A + 2] * norm[B + 2]
      const nz = Math.min(-0.05, norm[A + 2]), jump = Math.abs(depth[q] - depth[o] + norm[A + m] / nz * step)
      if (body[o] !== body[q] || bend < 0.8 || jump > 0.35) dark[depth[q] < depth[o] ? q : o] = 1
    }
  }
  for (let o = 0; o < dark.length; o++) if (dark[o]) for (let m = 0; m < 3; m++) rgb[3 * o + m] *= 0.35
  const cv = new Canvas(W, H + foot)
  for (let i = 0; i < W * (H + foot); i++) { cv.px[3 * i] = 236; cv.px[3 * i + 1] = 239; cv.px[3 * i + 2] = 243 }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let m = 0; m < 3; m++) { const o = (2 * y * w + 2 * x) * 3 + m; cv.px[(y * W + x) * 3 + m] = (rgb[o] + rgb[o + 3] + rgb[o + 3 * w] + rgb[o + 3 * w + 3]) / 4 }
  if (caption) { const ink = cv.mask(); cv.text(ink, null, caption, pad, H + foot / 2 - 3, 13, 'left'); cv.blend(ink, [40, 44, 52]) }
  return { png: cv.png(), width: W, height: H + foot }
}
