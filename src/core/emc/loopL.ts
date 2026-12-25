// Induktivität einer Stromschleife aus dem echten Kupfer.
//
// Springt der Strom schnell (Schaltflanke), entscheidet nicht der Widerstand über den Weg, sondern das Magnetfeld: Der Strom
// verteilt sich so, dass die Feldenergie am kleinsten wird. Er läuft unter der Hinleitung zurück, weicht Schlitzen aus und
// erzeugt in jeder durchgehenden Fläche daneben einen Gegenstrom. Genau das wird gerechnet:
//   kleinste Energie  W = ½·Iᵀ·L·I  bei 1 A in der Schleife und geschlossener Strombilanz in jeder Zelle  →  L = 2·W
// Unbekannte sind die Ströme über die Zellgrenzen der Kupferlagen (nur der offene Teil der Grenze zählt) und die in
// Vias. L enthält die Teilinduktivitäten aller Zellpaare: zwei gleiche Quadrate in parallelen Ebenen haben eine geschlossene
// Lösung (vierfache Stammfunktion von 1/r, C. Hoer, C. Love, J. Res. NBS 69C, 1965, S. 127 ff.), die Summe über das gleichmäßige Raster ist eine
// Faltung (FFT). Gelöst mit konjugierten Gradienten, jeder Schritt auf divergenzfreie Ströme gebracht. Jede Näherungslösung hat
// zu viel Energie: Der Wert nähert sich beim Rechnen von oben.
// Geprüft in tests/loopL.ts gegen exakte Lösungen (Loch in großer Fläche, Streifen über Fläche, Rechteckschleifen).
import { scan, type Shape } from '../current/aperture'
import type { Vec2 } from '../model'

export interface Raster2 { ox: number; oy: number; dx: number; nx: number; ny: number }
/** Zellgrenzen im Kupfer: right[c] zur Zelle rechts, down[c] zur Zelle darunter = offener Anteil 0..1; rm, dm = Mitte des offenen Stücks, von der Zellmitte in Zellen */
export interface Edges { right: Float32Array; down: Float32Array; rm: Float32Array; dm: Float32Array }
export function openEdges(shapes: Shape[], { ox, oy, dx, nx, ny }: Raster2): Edges {
  const run = (vertical: boolean) => {
    const out = new Float32Array(nx * ny), mid = new Float32Array(nx * ny), m = vertical ? ny : nx, o = vertical ? oy : ox
    scan(shapes, vertical, (vertical ? ox : oy) + dx, dx, (vertical ? nx : ny) - 1).forEach((l, k) => {
      for (const [lo, hi] of l) {
        const a = Math.max(0, (lo - o) / dx), b = Math.min(m, (hi - o) / dx)
        for (let i = Math.floor(a); i < b; i++) { const c = vertical ? i * nx + k : k * nx + i, u = Math.max(a, i), v = Math.min(b, i + 1); if (v > u) { out[c] += v - u; mid[c] += (v - u) * ((u + v) / 2 - i - 0.5) } }
      }
    })
    for (let c = 0; c < out.length; c++) if (out[c] > 0) mid[c] /= out[c]
    return [out, mid]
  }
  const [right, rm] = run(true), [down, dm] = run(false)
  return { right, down, rm, dm }
}

/** Leiter auf einer Höhe z (mm) mit den offenen Anteilen seiner Zellgrenzen. Leiter auf gleicher Höhe berühren sich nicht. */
export interface Sheet extends Edges { z: number }
/** Senkrechte Verbindung zweier Leiter in den genannten Zellen (Via, Lötstelle) */
export interface Post { a: number; b: number; cells: number[] }
export interface LoopProblem {
  g: Raster2; sheets: Sheet[]; posts: Post[]
  /** Schnitt durch einen Leiter, an dem die Spannung anliegt: Strecke a–b, alle Zellverbindungen quer dazu */
  cut: { sheet: number; a: Vec2; b: Vec2 }
}
export interface LoopSolution { /** nH */ L: number; iterations: number; cells: number; /** Strom je Post in A bei 1 A in der Schleife (Reihenfolge wie posts, Vorzeichen von a nach b) */ post: number[] }

/** µ0/4π in nH/mm */
const K0 = 0.1

// ---------------------------------------------------------------- Teilinduktivitäten

/** Gerade Form der vierfachen Stammfunktion von 1/r (zweimal nach x, zweimal nach y); lineare Anteile fallen in den Differenzen weg */
function prim(x: number, y: number, z: number): number {
  const x2 = x * x, y2 = y * y, z2 = z * z, r = Math.sqrt(x2 + y2 + z2), a = Math.sqrt(y2 + z2), b = Math.sqrt(x2 + z2)
  return (a > 0 ? 0.5 * (y2 - z2) * x * Math.asinh(x / a) : 0) + (b > 0 ? 0.5 * (x2 - z2) * y * Math.asinh(y / b) : 0) - (x2 + y2 - 2 * z2) * r / 6 - (z > 0 ? x * y * z * Math.atan(x * y / (z * r)) : 0)
}
/** ∬∬ 1/r über zwei Einheitsquadrate, versetzt um (i, j), Ebenen im Abstand z (alles in Zellen), für i < nx, j < ny */
export function squareKernel(nx: number, ny: number, z: number): Float64Array {
  const w = nx + 2, F = new Float64Array(w * (ny + 2)), K = new Float64Array(nx * ny)
  for (let j = 0; j < ny + 2; j++) for (let i = 0; i < w; i++) F[j * w + i] = prim(i - 1, j - 1, z)
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const c = (j + 1) * w + i + 1
    K[j * nx + i] = F[c - w - 1] - 2 * F[c - w] + F[c - w + 1] - 2 * (F[c - 1] - 2 * F[c] + F[c + 1]) + F[c + w - 1] - 2 * F[c + w] + F[c + w + 1]
  }
  return K
}
/** Gegeninduktivität zweier senkrechter Fäden [p0, p1] und [q0, q1] im Abstand d, in nH */
export function barMutual(p0: number, p1: number, q0: number, q1: number, d: number): number {
  const G = (u: number) => u * Math.asinh(u / d) - Math.hypot(u, d)
  return K0 * (G(p1 - q0) + G(p0 - q1) - G(p0 - q0) - G(p1 - q1))
}
/** Logarithmus des mittleren geometrischen Abstands zweier Strecken auf einer Geraden (Mitte d auseinander, Breiten a und b) */
function lnGmd(d: number, a: number, b: number): number {
  const H = (u: number) => { const v = Math.abs(u); return v > 1e-12 ? v * v * (0.5 * Math.log(v) - 0.75) : 0 }
  return (H(d + (a + b) / 2) + H(d - (a + b) / 2) - H(d + (b - a) / 2) - H(d - (b - a) / 2)) / (a * b)
}
/** mittlerer geometrischer Abstand eines Quadrats zu sich selbst, Anteil der Kantenlänge */
const GMD = 0.44705

// ---------------------------------------------------------------- FFT (hin: ohne Umsortieren, zurück aus dieser Reihenfolge)

class Fft {
  private tw: { c: Float64Array; s: Float64Array }[]
  constructor(readonly mx: number, readonly my: number) {
    this.tw = [mx, my].map(n => { const c = new Float64Array(n / 2), s = new Float64Array(n / 2); for (let k = 0; k < n / 2; k++) { c[k] = Math.cos(2 * Math.PI * k / n); s[k] = -Math.sin(2 * Math.PI * k / n) } return { c, s } })
  }
  private rows(re: Float64Array, im: Float64Array, rows: number, inv: boolean) {
    const n = this.mx, { c, s } = this.tw[0]
    for (let r = 0; r < rows; r++) {
      const o = r * n
      for (let h = inv ? 1 : n / 2; inv ? h < n : h >= 1; h = inv ? h * 2 : h / 2) {
        const st = n / 2 / h
        for (let a = 0; a < n; a += 2 * h) for (let k = 0, t = 0; k < h; k++, t += st) {
          const p = o + a + k, q = p + h, wr = c[t], wi = inv ? -s[t] : s[t]
          if (inv) { const xr = re[q] * wr - im[q] * wi, xi = re[q] * wi + im[q] * wr; re[q] = re[p] - xr; im[q] = im[p] - xi; re[p] += xr; im[p] += xi }
          else { const xr = re[p] - re[q], xi = im[p] - im[q]; re[p] += re[q]; im[p] += im[q]; re[q] = xr * wr - xi * wi; im[q] = xr * wi + xi * wr }
        }
      }
    }
  }
  private cols(re: Float64Array, im: Float64Array, inv: boolean) {
    const n = this.my, m = this.mx, { c, s } = this.tw[1]
    for (let h = inv ? 1 : n / 2; inv ? h < n : h >= 1; h = inv ? h * 2 : h / 2) {
      const st = n / 2 / h
      for (let a = 0; a < n; a += 2 * h) for (let k = 0, t = 0; k < h; k++, t += st) {
        const P = (a + k) * m, Q = P + h * m, wr = c[t], wi = inv ? -s[t] : s[t]
        if (inv) for (let i = 0; i < m; i++) { const p = P + i, q = Q + i, xr = re[q] * wr - im[q] * wi, xi = re[q] * wi + im[q] * wr; re[q] = re[p] - xr; im[q] = im[p] - xi; re[p] += xr; im[p] += xi }
        else for (let i = 0; i < m; i++) { const p = P + i, q = Q + i, xr = re[p] - re[q], xi = im[p] - im[q]; re[p] += re[q]; im[p] += im[q]; re[q] = xr * wr - xi * wi; im[q] = xr * wi + xi * wr }
      }
    }
  }
  /** used = Zeilen, die Werte enthalten bzw. gebraucht werden */
  forward(re: Float64Array, im: Float64Array, used = this.my) { this.rows(re, im, used, false); this.cols(re, im, false) }
  inverse(re: Float64Array, im: Float64Array, used = this.my) { this.cols(re, im, true); this.rows(re, im, used, true) }
}
const pow2 = (n: number) => { let m = 2; while (m < n) m *= 2; return m }

// ---------------------------------------------------------------- Knotengleichung (bringt Ströme auf geschlossene Bilanz)

/**
 * Löst A·diag(w)·Aᵀ·y = b für einen Graphen: konjugierte Gradienten mit unvollständiger Zerlegung (Zeilensummen fast erhalten) und einer
 * groben Stufe: Blöcke von Knoten (agg) werden zu einem zusammengefasst und dicht gelöst. Ohne sie wandert der Ausgleich
 * zwischen Lagen, die nur wenige Vias verbinden, sehr langsam durch das Raster.
 */
function graphSolver(n: number, ea: Int32Array, eb: Int32Array, w: Float64Array, agg: Int32Array, nc: number) {
  const m = ea.length, start = new Int32Array(n + 1)
  for (let e = 0; e < m; e++) { start[ea[e] + 1]++; start[eb[e] + 1]++ }
  for (let i = 0; i < n; i++) start[i + 1] += start[i]
  const at = start.slice(0, n), nb = new Int32Array(2 * m), nw = new Float64Array(2 * m), diag = new Float64Array(n)
  for (let e = 0; e < m; e++) { const a = ea[e], b = eb[e]; nb[at[a]] = b; nw[at[a]++] = w[e]; nb[at[b]] = a; nw[at[b]++] = w[e]; diag[a] += w[e]; diag[b] += w[e] }
  // je Zeile kleinere Nachbarn nach vorn
  const mid = new Int32Array(n), up = new Float64Array(n), D = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    let p = start[i]
    for (let k = start[i]; k < start[i + 1]; k++) if (nb[k] < i) { const x = nb[k], y = nw[k]; nb[k] = nb[p]; nw[k] = nw[p]; nb[p] = x; nw[p++] = y }
    mid[i] = p
    for (let k = p; k < start[i + 1]; k++) up[i] += nw[k]
  }
  for (let i = 0; i < n; i++) {
    let d = diag[i] || 1
    for (let k = start[i]; k < mid[i]; k++) { const j = nb[k], g = nw[k]; d -= g * (g + 0.8 * (up[j] - g)) / D[j] }
    D[i] = Math.max(d, 0.02 * (diag[i] || 1))
  }
  const C = new Float64Array(nc * nc)
  for (let e = 0; e < m; e++) { const a = agg[ea[e]], b = agg[eb[e]]; if (a !== b) { C[a * nc + a] += w[e]; C[b * nc + b] += w[e]; C[a * nc + b] -= w[e]; C[b * nc + a] -= w[e] } }
  // Cholesky; getrennte Kupferstücke haben je eine freie Konstante, die ein kleiner Zuschlag festhält
  for (let j = 0; j < nc; j++) {
    const J = j * nc, d0 = C[J + j]; let d = d0 * (1 + 1e-6)
    for (let k = 0; k < j; k++) d -= C[J + k] * C[J + k]
    const l = d > 1e-9 * d0 && d0 > 0 ? Math.sqrt(d) : 0; C[J + j] = l
    for (let i = j + 1; i < nc; i++) { const T = i * nc; if (!l) { C[T + j] = 0; continue } let v = C[T + j]; for (let k = 0; k < j; k++) v -= C[T + k] * C[J + k]; C[T + j] = v / l }
  }
  const r = new Float64Array(n), z = new Float64Array(n), p = new Float64Array(n), q = new Float64Array(n), g = new Float64Array(nc)
  const pre = () => {
    g.fill(0); for (let i = 0; i < n; i++) g[agg[i]] += r[i]
    for (let i = 0; i < nc; i++) { const l = C[i * nc + i]; let t = g[i]; for (let k = 0; k < i; k++) t -= C[i * nc + k] * g[k]; g[i] = l ? t / l : 0 }
    for (let i = nc - 1; i >= 0; i--) { const l = C[i * nc + i]; if (!l) { g[i] = 0; continue } const t = g[i] /= l; for (let k = 0; k < i; k++) g[k] -= C[i * nc + k] * t }
    let s = 0
    for (let i = 0; i < n; i++) { let t = r[i]; for (let k = start[i]; k < mid[i]; k++) t += nw[k] * z[nb[k]]; z[i] = t / D[i] }
    for (let i = n - 1; i >= 0; i--) { let t = 0; for (let k = mid[i]; k < start[i + 1]; k++) t += nw[k] * z[nb[k]]; z[i] += t / D[i] }
    for (let i = 0; i < n; i++) { z[i] += g[agg[i]]; s += r[i] * z[i] }
    return s
  }
  return (b: Float64Array, y: Float64Array, tol: number) => {
    y.fill(0); r.set(b)
    let rz = pre(), it = 0
    const stop = rz * tol * tol
    p.set(z)
    while (rz > stop && rz > 1e-300 && it++ < 600) {
      let pq = 0
      for (let i = 0; i < n; i++) { let t = diag[i] * p[i]; for (let k = start[i]; k < start[i + 1]; k++) t -= nw[k] * p[nb[k]]; q[i] = t; pq += t * p[i] }
      if (!(pq > 0)) break
      const a = rz / pq
      for (let i = 0; i < n; i++) { y[i] += a * p[i]; r[i] -= a * q[i] }
      const s = pre(), be = s / rz; rz = s
      for (let i = 0; i < n; i++) p[i] = z[i] + be * p[i]
    }
    return it
  }
}

// ---------------------------------------------------------------- Löser

export function solveLoop(P: LoopProblem, tol = 1e-3): LoopSolution {
  const { g, sheets, posts, cut } = P, { ox, oy, dx, nx, ny } = g, n2 = nx * ny
  // Höhen zusammenfassen: Leiter auf derselben Höhe teilen sich ein Feld
  const zs = [...new Set(sheets.map(s => +s.z.toFixed(4)))].sort((a, b) => a - b), zi = sheets.map(s => zs.indexOf(+s.z.toFixed(4))), S = zs.length
  // ---- Knoten und Kanten
  const EPS = 0.02, idx = sheets.map(() => new Int32Array(n2).fill(-1))
  sheets.forEach((s, l) => { for (let c = 0; c < n2; c++) { if (s.right[c] > EPS && c % nx < nx - 1) idx[l][c] = idx[l][c + 1] = 0; if (s.down[c] > EPS && c + nx < n2) idx[l][c] = idx[l][c + nx] = 0 } })
  for (const p of posts) for (const c of p.cells) idx[p.a][c] = idx[p.b][c] = 0
  let N = 0
  for (const x of idx) for (let c = 0; c < n2; c++) if (x[c] >= 0) x[c] = N++
  const A: number[] = [], B: number[] = [], sl: number[] = [], extra: number[] = [], fo: number[] = [], mi: number[] = []
  const part = (f: number) => f < 1 ? 2 * K0 * dx * Math.log(1 / f) : 0 // schmaler als die Zelle: µ0/2π·ln(1/f) je Länge mehr
  let m0 = 0 // ab hier Kanten in y-Richtung
  for (const down of [false, true]) {
    sheets.forEach((s, l) => { const o = down ? s.down : s.right, md = down ? s.dm : s.rm, d = down ? nx : 1; for (let c = 0; c < n2; c++) if (o[c] > EPS && (down ? c + nx < n2 : c % nx < nx - 1)) { A.push(idx[l][c]); B.push(idx[l][c + d]); sl.push(zi[l] * n2 + c); extra.push(part(o[c])); fo.push(Math.min(1, o[c])); mi.push(md[c]) } })
    if (!down) m0 = A.length
  }
  const m1 = A.length, pz: { x: number; y: number; a: number; b: number; of: number; sg: number }[] = []
  posts.forEach((p, of) => { for (const c of p.cells) { const za = sheets[p.a].z, zb = sheets[p.b].z; A.push(idx[p.a][c]); B.push(idx[p.b][c]); pz.push({ x: c % nx * dx, y: Math.floor(c / nx) * dx, a: Math.min(za, zb), b: Math.max(za, zb), of, sg: za < zb ? 1 : -1 }) } })
  const M = A.length, np = M - m1, ea = Int32Array.from(A), eb = Int32Array.from(B)
  // Teilweise belegte Zellgrenzen: Der Kern setzt überall volle Quadrate auf Rastermitte an. Für die nächsten Nachbarn quer zum Strom
  // kommt der Unterschied dazu, den die wahre Breite und Lage ausmacht: µ0/2π·ln(g_Raster/g_wahr) je Länge (lange gerade Streifen).
  const REACH = 4, pa: number[] = [], pb: number[] = [], pv: number[] = []
  for (let dir = 0; dir < 2; dir++) {
    const e0 = dir ? m0 : 0, e1 = dir ? m1 : m0, d = dir ? 1 : nx, where = new Map<number, number[]>()
    for (let e = e0; e < e1; e++) { const l = where.get(sl[e]); if (l) l.push(e); else where.set(sl[e], [e]) }
    for (let e = e0; e < e1; e++) for (let k = 0; k <= REACH; k++) {
      const c = sl[e] + k * d
      if (dir ? c % n2 % nx < k : Math.floor(c / n2) !== Math.floor(sl[e] / n2)) break
      for (const f of where.get(c) ?? []) if ((k || f > e) && (fo[e] < 1 || fo[f] < 1)) { pa.push(e); pb.push(f); pv.push(2 * K0 * dx * ((k ? lnGmd(k, 1, 1) : -1.5) - lnGmd(k + mi[f] - mi[e], fo[e], fo[f]))) }
    }
  }
  // ---- Kerne
  const MX = pow2(2 * nx), MY = pow2(2 * ny), fft = new Fft(MX, MY), scale = K0 * dx / (MX * MY)
  const kern = new Map<string, Float64Array>(), kOf: Float64Array[] = []
  for (let a = 0; a < S; a++) for (let b = 0; b < S; b++) {
    const dz = Math.abs(zs[a] - zs[b]) / dx, key = dz.toFixed(5)
    let k = kern.get(key)
    if (!k) {
      const q = squareKernel(nx, ny, dz), im = new Float64Array(MX * MY); k = new Float64Array(MX * MY)
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const v = q[j * nx + i] * scale, i2 = (MX - i) % MX, j2 = (MY - j) % MY; k[j * MX + i] = k[j * MX + i2] = k[j2 * MX + i] = k[j2 * MX + i2] = v }
      fft.forward(k, im); kern.set(key, k)
    }
    kOf.push(k)
  }
  const self = K0 * dx * squareKernel(1, 1, 0)[0], Ld = new Float64Array(M)
  for (let e = 0; e < m1; e++) Ld[e] = self + extra[e]
  const V = new Float64Array(np * np)
  for (let i = 0; i < np; i++) for (let j = 0; j <= i; j++) {
    const p = pz[i], q = pz[j], v = p.sg * q.sg * barMutual(p.a, p.b, q.a, q.b, Math.max(Math.hypot(p.x - q.x, p.y - q.y), GMD * dx))
    V[i * np + j] = V[j * np + i] = v; if (i === j) Ld[m1 + i] = v
  }
  // Blöcke für die grobe Stufe: je Leiter Quadrate aus bs × bs Zellen, höchstens etwa 500
  const bs = Math.max(4, Math.ceil(Math.sqrt(N / 350))), agg = new Int32Array(N)
  let nc = 0
  for (const x of idx) { const id = new Map<number, number>(); for (let c = 0; c < n2; c++) if (x[c] >= 0) { const k = Math.floor(Math.floor(c / nx) / bs) * nx + Math.floor(c % nx / bs); let q = id.get(k); if (q === undefined) id.set(k, q = nc++); agg[x[c]] = q } }
  const G = Ld.map(v => 1 / v), solveY = graphSolver(N, ea, eb, G, agg, nc)
  // ---- L·I
  const Re = Array.from({ length: S }, () => new Float64Array(MX * MY)), Im = Re.map(() => new Float64Array(MX * MY)), fr = new Float64Array(MX * MY), fi = new Float64Array(MX * MY)
  const at = (k: number) => { const l = Math.floor(k / n2), c = k - l * n2, i = c % nx; return [l, (c - i) / nx * MX + i] as const }
  const eL = new Int32Array(m1), eC = new Int32Array(m1); for (let e = 0; e < m1; e++) { const [l, c] = at(sl[e]); eL[e] = l; eC[e] = c }
  const mul = (I: Float64Array, out: Float64Array) => {
    for (let l = 0; l < S; l++) { Re[l].fill(0); Im[l].fill(0) }
    for (let e = 0; e < m0; e++) Re[eL[e]][eC[e]] += I[e]
    for (let e = m0; e < m1; e++) Im[eL[e]][eC[e]] += I[e]
    for (let l = 0; l < S; l++) fft.forward(Re[l], Im[l], ny)
    const res: [Float64Array, Float64Array][] = []
    for (let l = 0; l < S; l++) {
      fr.fill(0); fi.fill(0)
      for (let q = 0; q < S; q++) { const k = kOf[l * S + q], a = Re[q], b = Im[q]; for (let c = 0; c < fr.length; c++) { fr[c] += k[c] * a[c]; fi[c] += k[c] * b[c] } }
      fft.inverse(fr, fi, ny); res.push([fr.slice(0, ny * MX), fi.slice(0, ny * MX)])
    }
    for (let e = 0; e < m1; e++) out[e] = res[eL[e]][e < m0 ? 0 : 1][eC[e]] + extra[e] * I[e]
    for (let i = 0; i < pa.length; i++) { out[pa[i]] += pv[i] * I[pb[i]]; out[pb[i]] += pv[i] * I[pa[i]] }
    for (let i = 0; i < np; i++) { let s = 0; for (let j = 0; j < np; j++) s += V[i * np + j] * I[m1 + j]; out[m1 + i] = s }
  }
  // ---- Spannung am Schnitt
  const c0 = new Float64Array(M), ux = cut.b.x - cut.a.x, uy = cut.b.y - cut.a.y, ul = ux * ux + uy * uy
  const side = (x: number, y: number) => ux * (y - cut.a.y) - uy * (x - cut.a.x)
  let any = false, base = 0
  for (let l = 0; l < cut.sheet; l++) for (let c = 0; c < n2; c++) if (idx[l][c] >= 0) base++
  let top = base; for (let c = 0; c < n2; c++) if (idx[cut.sheet][c] >= 0) top++
  for (let e = 0; e < m1; e++) if (ea[e] >= base && ea[e] < top) {
    const c = sl[e] % n2, i = c % nx, j = (c - i) / nx, x = ox + (i + 0.5) * dx, y = oy + (j + 0.5) * dx, X = e < m0 ? x + dx : x, Y = e < m0 ? y : y + dx
    const s0 = side(x, y), s1 = side(X, Y); if (s0 < 0 === s1 < 0) continue
    const f = s0 / (s0 - s1), px = x + f * (X - x), py = y + f * (Y - y), t = ((px - cut.a.x) * ux + (py - cut.a.y) * uy) / ul
    if (t >= 0 && t <= 1) { c0[e] = s0 < 0 ? 1 : -1; any = true }
  }
  if (!any) throw new Error('Schnitt trifft den Leiter nicht')
  // ---- projizierte konjugierte Gradienten
  const I = new Float64Array(M), r = c0.slice(), z = new Float64Array(M), p = new Float64Array(M), q = new Float64Array(M), rhs = new Float64Array(N), y = new Float64Array(N)
  const project = () => {
    rhs.fill(0)
    for (let e = 0; e < M; e++) { const v = G[e] * r[e]; rhs[ea[e]] -= v; rhs[eb[e]] += v }
    solveY(rhs, y, 1e-5)
    // der Anteil Aᵀy trägt nichts zur Energie bei; gleich abziehen hält die Zahlen klein
    let s = 0
    for (let e = 0; e < M; e++) { r[e] -= y[eb[e]] - y[ea[e]]; z[e] = G[e] * r[e]; s += r[e] * z[e] }
    return s
  }
  let rz = project(), cur = 0, it = 0, small = 0
  p.set(z)
  for (; it < 200 && rz > 0; it++) {
    mul(p, q)
    let pq = 0; for (let e = 0; e < M; e++) pq += p[e] * q[e]
    if (!(pq > 0)) break
    const a = rz / pq, gain = a * rz
    for (let e = 0; e < M; e++) { I[e] += a * p[e]; r[e] -= a * q[e] }
    cur += gain
    if (gain < tol * 0.1 * cur) { if (++small >= 2) { it++; break } } else small = 0
    const s = project(), be = s / rz; rz = s
    for (let e = 0; e < M; e++) p[e] = z[e] + be * p[e]
  }
  if (!(cur > 1e-12)) throw new Error('Die Schleife ist im Kupfer nicht geschlossen')
  const post = posts.map(() => 0); pz.forEach((v, i) => { post[v.of] += I[m1 + i] / cur })
  return { L: 1 / cur, iterations: it, cells: N, post }
}
