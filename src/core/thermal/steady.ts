// Endzustand der Wärmesimulation: konjugierte Gradienten mit Mehrgitter als Vorkonditionierer. Der Zeitschritt (adi.ts)
// bräuchte bei feinem Raster sehr viele kleine Schritte bis dorthin und läuft mit großen Schritten bei so
// unterschiedlich leitenden Nachbarn (Kupfer/FR4 1 : 100) auseinander; dieses Verfahren ist davon unabhängig.
// Gegenstück in Rust: native/kernels/src/thermal_mg.rs (bitgleich).
//
// Gitter: Zellen je 2×2 zusammengefasst bis auf eine; Leitwerte der gröberen Zellen = halbe Summe der Leitwerte über die
// gemeinsame Kante (doppelter Weg), Verluste und Leitwerte durch die Dicke = Summe. Glättung: Schachbrett, je Zelle alle
// Ebenen zusammen gelöst (dreireihiges System), vorwärts und rückwärts – der Vorkonditionierer bleibt symmetrisch.
// Werte liegen je Zelle beieinander: Index Zelle·m + Ebene.

interface Level {
  nx: number; ny: number; act: Uint8Array
  gx: Float64Array; gy: Float64Array; gz: Float64Array; h: Float64Array
  /** Faktoren der Spaltenlösung */
  inv: Float64Array; e: Float64Array
  x: Float64Array; r: Float64Array
}

/** Kleinster Pivot im Verhältnis zur Diagonale: Darunter ist die Spalte ohne jeden Wärmeweg nach außen (Rest = Rundung).
 *  Sie hat keinen Endzustand und bleibt bei ihrer Temperatur, statt mit 1/0 alle anderen zu verderben. */
const PIVOT = 1e-13

/** Faktoren der Spalten: Diagonale = Verlust + alle Leitwerte, Nebendiagonale −gz */
function factor(L: Level, m: number) {
  const { nx, ny, gx, gy, gz, h, inv, e, act } = L
  for (let j = 0, c = 0; j < ny; j++) for (let i = 0; i < nx; i++, c++) {
    if (!act[c]) continue
    for (let f = 0; f < m; f++) {
      const k = c * m + f
      let d = h[k] + gx[k] + gy[k] + gz[k]
      if (i > 0) d += gx[k - m]
      if (j > 0) d += gy[k - nx * m]
      if (f > 0) d += gz[k - 1]
      const full = d
      if (f > 0) d -= gz[k - 1] * e[k - 1]
      inv[k] = d > PIVOT * full ? 1 / d : 0; e[k] = gz[k] * inv[k]
    }
  }
}
function coarsen(F: Level, m: number): Level {
  const nx = (F.nx + 1) >> 1, ny = (F.ny + 1) >> 1, n = nx * ny * m, mk = () => new Float64Array(n)
  const L: Level = { nx, ny, act: new Uint8Array(nx * ny), gx: mk(), gy: mk(), gz: mk(), h: mk(), inv: mk(), e: mk(), x: mk(), r: mk() }
  for (let j = 0, c = 0; j < F.ny; j++) for (let i = 0; i < F.nx; i++, c++) {
    if (!F.act[c]) continue
    const C = (j >> 1) * nx + (i >> 1)
    L.act[C] = 1
    for (let f = 0; f < m; f++) {
      const k = c * m + f, K = C * m + f
      L.h[K] += F.h[k]; L.gz[K] += F.gz[k]
      if (i & 1) L.gx[K] += 0.5 * F.gx[k]
      if (j & 1) L.gy[K] += 0.5 * F.gy[k]
    }
  }
  return L
}
/** Zellen einer Schachbrettfarbe lösen, Nachbarn festgehalten */
function smooth(L: Level, m: number, color: number, y: Float64Array) {
  const { nx, ny, gx, gy, inv, e, act, x, r } = L, w = nx * m
  for (let j = 0; j < ny; j++) for (let i = (j + color) & 1; i < nx; i += 2) {
    const c = j * nx + i
    if (!act[c]) continue
    const o = c * m
    for (let f = 0; f < m; f++) {
      const k = o + f
      let b = r[k]
      if (i > 0) b += gx[k - m] * x[k - m]
      if (i + 1 < nx) b += gx[k] * x[k + m]
      if (j > 0) b += gy[k - w] * x[k - w]
      if (j + 1 < ny) b += gy[k] * x[k + w]
      if (f > 0) b += e[k - 1] * y[f - 1]
      y[f] = b
    }
    let v = y[m - 1] * inv[o + m - 1]
    x[o + m - 1] = v
    for (let f = m - 2; f >= 0; f--) { v = y[f] * inv[o + f] + e[o + f] * v; x[o + f] = v }
  }
}
/** out = A·x (nur aktive Zellen) */
function apply(L: Level, m: number, x: Float64Array, out: Float64Array) {
  const { nx, ny, gx, gy, gz, h, act } = L, w = nx * m
  for (let j = 0, c = 0; j < ny; j++) for (let i = 0; i < nx; i++, c++) {
    if (!act[c]) continue
    for (let f = 0; f < m; f++) {
      const k = c * m + f, t = x[k]
      let s = h[k] * t
      if (i > 0) s += gx[k - m] * (t - x[k - m])
      if (i + 1 < nx) s += gx[k] * (t - x[k + m])
      if (j > 0) s += gy[k - w] * (t - x[k - w])
      if (j + 1 < ny) s += gy[k] * (t - x[k + w])
      if (f > 0) s += gz[k - 1] * (t - x[k - 1])
      if (f < m - 1) s += gz[k] * (t - x[k + 1])
      out[k] = s
    }
  }
}
/** Welche Werte hängen (auch über Nachbarn) an einer Wärmeabgabe? Der Rest – abgetrennte Inseln – hat keinen Endzustand. */
function cooled(L: Level, m: number): Uint8Array {
  const { nx, ny, gx, gy, gz, h, act } = L, w = nx * m, on = new Uint8Array(h.length), stack: number[] = []
  const add = (k: number) => { if (!on[k]) { on[k] = 1; stack.push(k) } }
  for (let k = 0; k < h.length; k++) if (act[Math.floor(k / m)] && h[k] > 0) add(k)
  while (stack.length) {
    const k = stack.pop()!, c = Math.floor(k / m), f = k % m, i = c % nx
    if (i > 0 && gx[k - m] > 0) add(k - m)
    if (i + 1 < nx && gx[k] > 0) add(k + m)
    if (c >= nx && gy[k - w] > 0) add(k - w)
    if (c + nx < nx * ny && gy[k] > 0) add(k + w)
    if (f > 0 && gz[k - 1] > 0) add(k - 1)
    if (f < m - 1 && gz[k] > 0) add(k + 1)
  }
  return on
}
/** Ein V-Zyklus ab Gitter l: x ≈ A⁻¹·r */
function cycle(G: Level[], l: number, m: number, y: Float64Array, tmp: Float64Array) {
  const L = G[l]
  L.x.fill(0)
  if (l === G.length - 1) { smooth(L, m, 0, y); return }
  smooth(L, m, 0, y); smooth(L, m, 1, y)
  apply(L, m, L.x, tmp)
  const N = G[l + 1], { nx, ny, act, x, r } = L
  N.r.fill(0)
  for (let j = 0, c = 0; j < ny; j++) for (let i = 0; i < nx; i++, c++) if (act[c]) { const C = (j >> 1) * N.nx + (i >> 1); for (let f = 0; f < m; f++) N.r[C * m + f] += r[c * m + f] - tmp[c * m + f] }
  cycle(G, l + 1, m, y, tmp)
  for (let j = 0, c = 0; j < ny; j++) for (let i = 0; i < nx; i++, c++) if (act[c]) { const C = (j >> 1) * N.nx + (i >> 1); for (let f = 0; f < m; f++) x[c * m + f] += N.x[C * m + f] }
  smooth(L, m, 1, y); smooth(L, m, 0, y)
}

/**
 * Löst (Leitwerte + Verluste)·θ = Q bei festen Verlusten Hh; θ = T − Ta, Start ist T. Die Felder liegen wie in adi.ts
 * (Ebene·n + Zelle). Inseln ohne jede Wärmeabgabe behalten ihre Temperatur. Bricht ab, wenn der Fehler auf `cut` gefallen ist. Rückgabe: Zahl der Schritte.
 */
export function relax(s: { nx: number; ny: number; m: number; inside: Uint8Array; gx: Float64Array; gy: Float64Array; gz: Float64Array; Q: Float64Array; Ta: number }, Hh: Float64Array, T: Float64Array, cut: number): number {
  const { nx, ny, m } = s, n = nx * ny, N = n * m
  const mk = () => new Float64Array(N)
  const L0: Level = { nx, ny, act: s.inside, gx: mk(), gy: mk(), gz: mk(), h: mk(), inv: mk(), e: mk(), x: mk(), r: mk() }
  const u = mk(), p = mk(), q = mk(), y = new Float64Array(m), tmp = mk()
  for (let c = 0; c < n; c++) if (s.inside[c]) for (let f = 0; f < m; f++) {
    const k = c * m + f, i = f * n + c
    L0.gx[k] = s.gx[i]; L0.gy[k] = s.gy[i]; L0.h[k] = Hh[i]; u[k] = T[i] - s.Ta
    if (f < m - 1) L0.gz[k] = s.gz[i]
  }
  const on = cooled(L0, m), G = [L0]
  while (G[G.length - 1].nx > 1 || G[G.length - 1].ny > 1) G.push(coarsen(G[G.length - 1], m))
  for (const L of G) factor(L, m)
  apply(L0, m, u, q)
  const r = L0.r, z = L0.x
  for (let c = 0; c < n; c++) if (s.inside[c]) for (let f = 0; f < m; f++) if (on[c * m + f]) r[c * m + f] = s.Q[f * n + c] - q[c * m + f]
  const dot = (a: Float64Array, b: Float64Array) => { let v = 0; for (let k = 0; k < N; k++) v += a[k] * b[k]; return v }
  let rz = 0, rz0 = 0, it = 0
  for (; it < 100; it++) {
    cycle(G, 0, m, y, tmp)
    const v = dot(r, z)
    if (it === 0) rz0 = v
    if (!(v > cut * cut * rz0)) break
    const beta = it === 0 ? 0 : v / rz
    rz = v
    for (let k = 0; k < N; k++) p[k] = z[k] + beta * p[k]
    apply(L0, m, p, q)
    const pq = dot(p, q)
    if (!(pq > 0)) break
    const a = v / pq
    for (let k = 0; k < N; k++) { u[k] += a * p[k]; r[k] -= a * q[k] }
  }
  for (let c = 0; c < n; c++) if (s.inside[c]) for (let f = 0; f < m; f++) if (on[c * m + f]) T[f * n + c] = u[c * m + f] + s.Ta
  return it
}
