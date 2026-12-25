// Breitester Weg durch eine Kupferfläche: Wie breit darf ein Streifen sein, der überall Platz hat?
//
// Der Weg folgt der Mittellinie des Kupfers; an jeder Stelle ist er so breit wie zweimal der Abstand zum nächsten Rand.
// Gesucht ist der Weg, dessen engste Stelle am weitesten ist. Schritt 1: Raster mit exakter Distanztransformation, die
// Zellen in der Reihenfolge ihres Randabstands zusammenfügen, bis beide Anschlüsse verbunden sind – das liefert die
// Engstelle. Schritt 2: An dieser Stelle aus den echten Kanten genau rechnen. Passt beides nicht zusammen oder ist die
// Stelle für das Raster zu fein, bleibt w offen; der Aufrufer sucht dann zwischen lo und hi auf dem langsamen Weg.
import type { Vec2 } from '../model'
import { distToSegment, pointInPoly } from '../geom'
import { Raster } from '../raster'

/** Kürzester Abstand jeder gesetzten Zelle zur nächsten leeren, in Zellen (Felzenszwalb/Huttenlocher, exakt). */
export function innerDistance(mask: Uint8Array, nx: number, ny: number): Float32Array {
  const INF = 1e12, n = Math.max(nx, ny)
  const f = new Float64Array(n), d = new Float64Array(n), z = new Float64Array(n + 1), v = new Int32Array(n), out = new Float32Array(nx * ny)
  const line = (len: number) => {
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF
    for (let q = 1; q < len; q++) {
      let s: number
      do { const p = v[k]; s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p) } while (s <= z[k] && --k >= 0)
      k++; v[k] = q; z[k] = s; z[k + 1] = INF
    }
    k = 0
    for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; const p = v[k]; d[q] = (q - p) * (q - p) + f[p] }
  }
  // Spalten: Abstand zur nächsten leeren Zelle der Spalte (zwei Durchläufe statt der Parabelhülle)
  for (let i = 0; i < nx; i++) {
    let c = 1e6
    for (let j = 0, p = i; j < ny; j++, p += nx) { c = mask[p] ? c + 1 : 0; out[p] = c }
    c = 1e6
    for (let j = ny - 1, p = (ny - 1) * nx + i; j >= 0; j--, p -= nx) { c = mask[p] ? c + 1 : 0; if (c < out[p]) out[p] = c }
  }
  for (let j = 0; j < ny; j++) {
    const o = j * nx
    let any = false
    for (let i = 0; i < nx; i++) { const c = out[o + i]; if (c) any = true; f[i] = c * c }
    if (!any) continue
    line(nx)
    for (let i = 0; i < nx; i++) out[o + i] = Math.sqrt(d[i])
  }
  return out
}

interface Field { dx: number; ox: number; oy: number; nx: number; ny: number; dist: Float32Array; order: Int32Array }
/** Randabstand der letzten Kupferflächen – mehrere Messungen am selben Netz rechnen das Raster nur einmal */
const fields: { loops: Vec2[][]; field: Field }[] = []
const sameLoops = (a: Vec2[][], b: Vec2[][]) => a.length === b.length && a.every((p, i) => p.length === b[i].length && p.every((q, k) => q.x === b[i][k].x && q.y === b[i][k].y))

function fieldOf(loops: Vec2[][]): Field {
  const known = fields.findIndex(f => sameLoops(f.loops, loops))
  if (known >= 0) { const [f] = fields.splice(known, 1); fields.push(f); return f.field }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const l of loops) for (const p of l) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y }
  const dx = Math.min(0.25, Math.max(0.02, Math.sqrt((x1 - x0) * (y1 - y0) / 400000)))
  const nx = Math.ceil((x1 - x0) / dx) + 4, ny = Math.ceil((y1 - y0) / dx) + 4, r = new Raster(nx, ny, x0 - 2 * dx, y0 - 2 * dx, 1 / dx)
  r.fillRings(loops)
  // die Kanten selbst zählen als Rand: Ein Spalt, der schmaler ist als eine Zelle, ginge im Raster sonst verloren
  for (const l of loops) l.forEach((b, k) => { const a = l[(k + l.length - 1) % l.length], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / dx * 2)); for (let q = 0; q <= n; q++) r.data[Math.floor((a.y + (b.y - a.y) * q / n - r.oy) / dx) * nx + Math.floor((a.x + (b.x - a.x) * q / n - r.ox) / dx)] = 0 })
  const dist = innerDistance(r.data, nx, ny)
  // Zellen nach Randabstand, größter zuerst (Fächer von 1/8 Zelle)
  let top = 0; for (let i = 0; i < dist.length; i++) if (dist[i] > top) top = dist[i]
  const B = Math.floor(top * 8) + 1, cnt = new Int32Array(B + 1)
  for (let i = 0; i < dist.length; i++) if (dist[i] > 0) cnt[B - 1 - Math.floor(dist[i] * 8) + 1]++
  for (let k = 0; k < B; k++) cnt[k + 1] += cnt[k]
  const order = new Int32Array(cnt[B])
  for (let i = 0; i < dist.length; i++) if (dist[i] > 0) order[cnt[B - 1 - Math.floor(dist[i] * 8)]++] = i
  const field = { dx, ox: x0 - 2 * dx, oy: y0 - 2 * dx, nx, ny, dist, order }
  fields.push({ loops, field }); if (fields.length > 3) fields.shift()
  return field
}

type Seg = [Vec2, Vec2]
const segs = (loops: Vec2[][]): Seg[] => loops.flatMap(l => l.map((b, k): Seg => [l[(k + l.length - 1) % l.length], b]))
const nearest = (p: Vec2, a: Vec2, b: Vec2): Vec2 => {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy, t = l < 1e-18 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l))
  return { x: a.x + dx * t, y: a.y + dy * t }
}
/** Teil der Strecke im Kreis um c, null = außerhalb */
function clip([a, b]: Seg, c: Vec2, r: number): Seg | null {
  const dx = b.x - a.x, dy = b.y - a.y, fx = a.x - c.x, fy = a.y - c.y, A = dx * dx + dy * dy, C = fx * fx + fy * fy - r * r
  if (A < 1e-18) return C <= 0 ? [a, b] : null
  const B = fx * dx + fy * dy, D = B * B - A * C
  if (D <= 0) return null
  const s = Math.sqrt(D), t0 = Math.max(0, (-B - s) / A), t1 = Math.min(1, (-B + s) / A)
  return t0 < t1 ? [{ x: a.x + dx * t0, y: a.y + dy * t0 }, { x: a.x + dx * t1, y: a.y + dy * t1 }] : null
}

/**
 * Größte Breite eines Streifens durch das Kupfer (Kantenzüge nach der Gerade-Ungerade-Regel) von `from` nach `to`.
 * Der Streifen darf am Anschluss enden, sobald sein Rand ihn bis auf `slack` erreicht: Ist ein Pad schmaler als der
 * Streifen, zählt das nicht als Engstelle. w fehlt, wenn es so nicht sicher bestimmbar ist: Dann liegt die Breite
 * zwischen lo und hi (lo = 0: vielleicht gar nicht verbunden).
 */
export function widestPath(loops: Vec2[][], from: Vec2[][], to: Vec2[][], max: number, slack = 0.03): { w?: number; lo: number; hi: number } {
  const F = fieldOf(loops), { dx, ox, oy, nx, dist, order } = F
  const terminal = (ps: Vec2[][]) => {
    const S = segs(ps); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const l of ps) for (const p of l) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y) }
    const at = (p: Vec2, limit: number) => {
      if (Math.max(x0 - p.x, p.x - x1, y0 - p.y, p.y - y1) > limit) return Infinity
      if (ps.some(l => pointInPoly(p.x, p.y, l))) return 0
      let d = Infinity; for (const [a, b] of S) { const e = distToSegment(p, a, b); if (e < d) d = e }
      return d
    }
    return at
  }
  const ta = terminal(from), tb = terminal(to), N = dist.length
  const root = new Int32Array(N).fill(-1), da = new Float32Array(N), db = new Float32Array(N)
  const find = (i: number) => { while (root[i] !== i) { root[i] = root[root[i]]; i = root[i] } return i }
  const all = segs(loops)
  // Ob ein Streifen den Anschluss gerade noch erreicht, entscheiden Hundertstel – dort zählt der genaue Randabstand
  const rand = (p: Vec2, d: number) => { let m = Infinity; for (const [a, b] of all) { if (Math.min(a.x, b.x) - p.x > d || p.x - Math.max(a.x, b.x) > d || Math.min(a.y, b.y) - p.y > d || p.y - Math.max(a.y, b.y) > d) continue; const e = distToSegment(p, a, b); if (e < m) m = e } return m }
  let hit = -1, kind: 'neck' | 'a' | 'b' = 'neck'
  for (let k = 0; k < order.length && hit < 0; k++) {
    const i = order[k], x = i % nx, y = (i - x) / nx, p = { x: ox + (x + 0.5) * dx, y: oy + (y + 0.5) * dx }, d = dist[i] * dx
    let ea = ta(p, d + slack + dx), eb = tb(p, d + slack + dx)
    if ((ea > d + slack - dx && ea < Infinity) || (eb > d + slack - dx && eb < Infinity)) { const e = rand(p, d + 2 * dx) + slack; if (ea > e) ea = Infinity; if (eb > e) eb = Infinity }
    root[i] = i; da[i] = ea; db[i] = eb
    let r = i, a = ea, b = eb
    for (const o of [-1, 1, -nx, nx, -nx - 1, -nx + 1, nx - 1, nx + 1]) {
      const j = i + o; if (root[j] < 0) continue
      const q = find(j); if (q === r) continue
      root[r] = q; r = q
      if (da[q] < a) a = da[q]; if (db[q] < b) b = db[q]
      da[q] = a; db[q] = b
    }
    if (a < Infinity && b < Infinity) { hit = i; kind = ea < Infinity && a === ea ? 'a' : eb < Infinity && b === eb ? 'b' : 'neck' }
  }
  if (hit < 0) return { lo: 0, hi: 9 * dx }
  const x = hit % nx, y = (hit - x) / nx, guess = 2 * dist[hit] * dx
  if (guess - 3 * dx >= max) return { w: max, lo: max, hi: max }
  const open = { lo: Math.max(0, guess - 3 * dx), hi: guess + 3 * dx }
  if (guess < 6 * dx) return { lo: 0, hi: open.hi }
  // ---------- genau an der Engstelle ----------
  let c = { x: ox + (x + 0.5) * dx, y: oy + (y + 0.5) * dx }
  const R = guess / 2 + 5 * dx, near = all.filter(([a, b]) => distToSegment(c, a, b) < R + 2 * dx)
  const good = (w: number) => w >= open.lo && w <= open.hi ? { ...open, w: Math.min(max, w) } : open
  if (kind === 'neck') {
    for (let round = 0; round < 6; round++) {
      let u: Vec2 | null = null, best = Infinity
      for (const [a, b] of near) { const q = nearest(c, a, b), d = Math.hypot(q.x - c.x, q.y - c.y); if (d < best) { best = d; u = { x: q.x - c.x, y: q.y - c.y } } }
      if (!u || best < 1e-6) return open
      const one: Seg[] = [], two: Seg[] = []
      for (const s of near) { const k = clip(s, c, R); if (!k) continue; const q = nearest(c, k[0], k[1]); ((q.x - c.x) * u.x + (q.y - c.y) * u.y > 0 ? one : two).push(k) }
      let w = Infinity, m = c
      for (const [a, b] of one) for (const [p, q] of two) for (const [s, t] of [[a, nearest(a, p, q)], [b, nearest(b, p, q)], [nearest(p, a, b), p], [nearest(q, a, b), q]] as const) {
        const d = Math.hypot(s.x - t.x, s.y - t.y); if (d < w - 1e-9) { w = d; m = { x: (s.x + t.x) / 2, y: (s.y + t.y) / 2 } }
      }
      if (!Number.isFinite(w)) return open
      const moved = Math.hypot(m.x - c.x, m.y - c.y)
      if (moved < 1e-4 || round === 5) return good(w)
      if (moved > R / 2) return open
      c = m
    }
    return open
  }
  // Der Streifen endet am Anschluss: weiteste Stelle, von der aus er ihn noch erreicht
  const t = kind === 'a' ? ta : tb, wide = (p: Vec2) => { let d = Infinity; for (const [a, b] of near) { const e = distToSegment(p, a, b); if (e < d) d = e } return d }
  const rate = (p: Vec2) => { const d = wide(p); return d - 8 * Math.max(0, t(p, Infinity) - slack - d) }
  let v = rate(c)
  for (let h = dx; h > 5e-4; h /= 2) for (let go = 0; go < 12; go++) {
    let to2: Vec2 | null = null
    for (const [ex, ey] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]) { const p = { x: c.x + ex * h, y: c.y + ey * h }, q = rate(p); if (q > v + 1e-9) { v = q; to2 = p } }
    if (!to2) break
    c = to2
  }
  return good(2 * v)
}
