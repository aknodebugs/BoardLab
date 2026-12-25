// Zeitschritt der Wärmesimulation: ADI (Peaceman-Rachford) in der Ebene, in jedem Halbschritt mit der Kopplung zwischen
// den Ebenen (z) und der Wärmeabgabe implizit (Block-Thomas längs der Linie). Den Endzustand löst steady.ts.
// TypeScript ist die Referenz, native/kernels/src/thermal.rs und thermal_ml.rs rechnen dasselbe bitgleich.
import { kernels } from '../native/kernels'
import { TAB_N, TAB_STEP } from './film'
import { relax } from './steady'

/** Höchstzahl der Ebenen (wie MAX_M in native/kernels/src/thermal.rs) */
export const MAX_M = 8

/** Gleichungssystem: m Ebenen mit je nx·ny Zellen, Felder je Ebene hintereinander */
export interface ThermalSystem {
  nx: number; ny: number; m: number
  inside: Uint8Array
  /** Leitwerte zum rechten und unteren Nachbarn in W/K (m·n) */
  gx: Float64Array; gy: Float64Array
  /** Leitwerte zur nächsten Ebene in W/K ((m−1)·n) */
  gz: Float64Array
  /** Wärmekapazität J/K, Quelle W, fester Leitwert zur Bezugsluft W/K, Starttemperatur °C (m·n) */
  C: Float64Array; Q: Float64Array; Gx: Float64Array; T: Float64Array
  /** wärmeabgebende Flächen in m²: Oberseite und Unterseite (n), Rand der Platine (m·n) */
  aTop: Float64Array; aBot: Float64Array; aEdge: Float64Array
  /** Wärmeübergang oben, unten, Rand als Tabellen über der Übertemperatur (film.ts), hintereinander */
  tab: Float64Array
  /** Bezugsluft °C */
  Ta: number
}
export interface Stepper {
  /** count Zeitschritte der Länge dt */
  steps(count: number, dt: number): void
  /** Summe der Beträge der Restleistung aller Zellen in W (0 = Endzustand erreicht) */
  residual(): number
  /** Temperaturen für den Wärmeübergang aus dem letzten residual() lösen, Fehler auf den Bruchteil cut; Rückgabe Schritte */
  relax(cut: number): number
  /** aktuelle Temperaturen (nur bis zum nächsten Aufruf gültig) */
  T(): Float64Array
}

interface TmExports {
  memory: WebAssembly.Memory
  tm_prep(nx: number, ny: number, m: number, nt: number): number; tm_ptr(k: number): number; tm_set(ta: number, inv: number): void
  tm_steps(count: number, dt: number): void; tm_residual(): number; tm_relax(cut: number): number
}
function nativeStepper(s: ThermalSystem): Stepper | undefined {
  const k = kernels() as unknown as TmExports | null
  if (!k || !('tm_relax' in k) || !k.tm_prep(s.nx, s.ny, s.m, TAB_N)) return undefined
  const mn = s.m * s.nx * s.ny
  const f64 = (i: number, len: number) => new Float64Array(k.memory.buffer, k.tm_ptr(i), len)
  ;[s.gx, s.gy, s.C, s.Q, s.Gx, s.T, s.aEdge, s.gz, s.aTop, s.aBot, s.tab].forEach((a, i) => f64(i, a.length).set(a))
  new Uint8Array(k.memory.buffer, k.tm_ptr(11), s.inside.length).set(s.inside)
  k.tm_set(s.Ta, 1 / TAB_STEP)
  return { steps: (c, dt) => { if (dt > 0) k.tm_steps(c, dt) }, residual: () => k.tm_residual(), relax: c => k.tm_relax(c), T: () => f64(5, mn) }
}

/** Wärmeübergang aus Tabelle nr (0 oben, 1 unten, 2 Rand) bei der Übertemperatur d */
export function film(tab: Float64Array, nr: number, d: number): number {
  let x = d / TAB_STEP
  if (!(x > 0)) x = 0
  if (x > TAB_N - 1.001) x = TAB_N - 1.001
  const i = Math.floor(x), o = nr * TAB_N + i
  return tab[o] + (tab[o + 1] - tab[o]) * (x - i)
}

function tsStepper(s: ThermalSystem): Stepper {
  const { nx, ny, m, inside, gx, gy, gz, C, Q, Gx, aTop, aBot, aEdge, tab, Ta } = s
  const n = nx * ny, mm = m * m, last = (m - 1) * n
  const T = s.T.slice(), Tn = new Float64Array(m * n), Hh = new Float64Array(m * n)
  const len = Math.max(nx, ny)
  const aV = new Float64Array(len * m), cV = new Float64Array(len * m), dV = new Float64Array(len * m), Dm = new Float64Array(len * mm)
  const Ew = new Float64Array(len * mm), ew = new Float64Array(len * m)
  const G = new Float64Array(mm), R = new Float64Array(m), Y = new Float64Array(m), P = new Float64Array(m)

  /** Leitwert jeder Zelle zur Luft bei der jetzigen Temperatur */
  const updateH = () => {
    for (let c = 0; c < n; c++) {
      if (!inside[c]) { for (let f = 0; f < m; f++) Hh[f * n + c] = 0; continue }
      for (let f = 0; f < m; f++) {
        const fc = f * n + c
        let h = Gx[fc]
        if (aEdge[fc] > 0) h += film(tab, 2, T[fc] - Ta) * aEdge[fc]
        Hh[fc] = h
      }
      Hh[c] += film(tab, 0, T[c] - Ta) * aTop[c]
      Hh[last + c] += film(tab, 1, T[last + c] - Ta) * aBot[c]
    }
  }
  /** Block-Thomas längs einer Linie: je Position m Unbekannte, Nachbarn längs der Linie diagonal gekoppelt */
  const solveLine = (ln: number) => {
    for (let p = 0; p < ln; p++) {
      const pm = p * m, pmm = p * mm
      for (let k = 0; k < mm; k++) G[k] = Dm[pmm + k]
      for (let l = 0; l < m; l++) R[l] = dV[pm + l]
      if (p > 0) {
        const qm = pm - m, qmm = pmm - mm
        for (let l = 0; l < m; l++) { const al = aV[pm + l]; for (let k = 0; k < m; k++) G[l * m + k] -= al * Ew[qmm + l * m + k]; R[l] -= al * ew[qm + l] }
      }
      // LU ohne Tausch (G ist diagonaldominant), Kehrwerte der Pivots
      for (let k = 0; k < m; k++) { const ip = 1 / G[k * m + k]; P[k] = ip; for (let i = k + 1; i < m; i++) { const f = G[i * m + k] * ip; G[i * m + k] = f; for (let j = k + 1; j < m; j++) G[i * m + j] -= f * G[k * m + j] } }
      // rechte Seiten: Spalten von diag(c) und R
      for (let col = 0; col <= m; col++) {
        for (let i = 0; i < m; i++) Y[i] = col < m ? (i === col ? cV[pm + col] : 0) : R[i]
        for (let i = 1; i < m; i++) for (let k = 0; k < i; k++) Y[i] -= G[i * m + k] * Y[k]
        for (let i = m - 1; i >= 0; i--) { for (let k = i + 1; k < m; k++) Y[i] -= G[i * m + k] * Y[k]; Y[i] *= P[i] }
        if (col < m) for (let i = 0; i < m; i++) Ew[pmm + i * m + col] = Y[i]
        else for (let i = 0; i < m; i++) ew[pm + i] = Y[i]
      }
    }
    for (let p = ln - 2; p >= 0; p--) {
      const pm = p * m, pmm = p * mm, qm = pm + m
      for (let l = 0; l < m; l++) { let v = ew[pm + l]; for (let k = 0; k < m; k++) v -= Ew[pmm + l * m + k] * ew[qm + k]; ew[pm + l] = v }
    }
  }
  /** Koeffizienten einer Position: längs = along (Nachbar im Abstand sl, Position p), quer = across (Abstand sb, Linie q) */
  const fill = (p: number, c: number, r: number, src: Float64Array, along: Float64Array, across: Float64Array, sl: number, sb: number, q: number, len: number, lines: number) => {
    const pm = p * m, pmm = p * mm
    for (let k = 0; k < mm; k++) Dm[pmm + k] = 0
    if (!inside[c]) { for (let l = 0; l < m; l++) { aV[pm + l] = 0; cV[pm + l] = 0; Dm[pmm + l * m + l] = 1; dV[pm + l] = Ta } return }
    for (let f = 0; f < m; f++) {
      const fc = f * n + c
      const gl = p > 0 ? along[fc - sl] : 0, gr = p + 1 < len ? along[fc] : 0
      const gu = q > 0 ? across[fc - sb] : 0, gd = q + 1 < lines ? across[fc] : 0
      const zu = f > 0 ? gz[(f - 1) * n + c] : 0, zd = f < m - 1 ? gz[f * n + c] : 0
      aV[pm + f] = -gl; cV[pm + f] = -gr
      const cr = C[fc] * r
      let bv = cr + gl + gr + Hh[fc]
      bv += zu; bv += zd
      Dm[pmm + f * m + f] = bv
      if (f > 0) Dm[pmm + f * m + f - 1] = -zu
      if (f < m - 1) Dm[pmm + f * m + f + 1] = -zd
      const tc = src[fc]
      dV[pm + f] = cr * tc + (gu !== 0 ? gu * (src[fc - sb] - tc) : 0) + (gd !== 0 ? gd * (src[fc + sb] - tc) : 0) + Q[fc] + Hh[fc] * Ta
    }
  }
  const step = (dt: number) => {
    const r = 2 / dt
    updateH()
    // Halbschritt 1: x und z implizit (Zeilen), T → Tn
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) fill(i, j * nx + i, r, T, gx, gy, 1, nx, j, nx, ny)
      solveLine(nx)
      for (let i = 0; i < nx; i++) for (let f = 0; f < m; f++) Tn[f * n + j * nx + i] = ew[i * m + f]
    }
    // Halbschritt 2: y und z implizit (Spalten), Tn → T
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) fill(j, j * nx + i, r, Tn, gy, gx, nx, 1, i, ny, nx)
      solveLine(ny)
      for (let j = 0; j < ny; j++) for (let f = 0; f < m; f++) T[f * n + j * nx + i] = ew[j * m + f]
    }
  }
  const residual = () => {
    updateH()
    let sum = 0
    for (let c = 0; c < n; c++) {
      if (!inside[c]) continue
      const i = c % nx
      for (let f = 0; f < m; f++) {
        const fc = f * n + c, t = T[fc]
        let r = Q[fc] - Hh[fc] * (t - Ta)
        if (i > 0) { const g = gx[fc - 1]; if (g !== 0) r += g * (T[fc - 1] - t) }
        if (i + 1 < nx) { const g = gx[fc]; if (g !== 0) r += g * (T[fc + 1] - t) }
        if (c >= nx) { const g = gy[fc - nx]; if (g !== 0) r += g * (T[fc - nx] - t) }
        if (c + nx < n) { const g = gy[fc]; if (g !== 0) r += g * (T[fc + nx] - t) }
        if (f > 0) r += gz[(f - 1) * n + c] * (T[fc - n] - t)
        if (f < m - 1) r += gz[f * n + c] * (T[fc + n] - t)
        sum += Math.abs(r)
      }
    }
    return sum
  }
  return { steps: (count, dt) => { if (dt > 0) for (let i = 0; i < count; i++) step(dt) }, residual, relax: cut => relax(s, Hh, T, cut), T: () => T }
}

export function stepperOf(s: ThermalSystem): Stepper {
  if (!(s.nx > 0 && s.ny > 0 && s.m > 0 && s.m <= MAX_M)) throw new Error('Wärmerechnung: leeres Raster')
  return nativeStepper(s) ?? tsStepper(s)
}

/** Bis zum Endzustand rechnen: abwechselnd Wärmeübergang aus den Temperaturen und Temperaturen bei festem Wärmeübergang
 *  (steady.ts), bis die Restleistung aller Zellen zusammen unter tol · Leistung liegt. */
export function toSteady(st: Stepper, power: number, tol = 1e-4, onRound?: (rest: number) => void): { rounds: number; rest: number } {
  let rest = st.residual(), rounds = 0
  if (!(power > 0)) return { rounds, rest }
  for (rest /= power; rounds < 40 && rest > tol; rounds++) {
    st.relax(0.03)
    rest = st.residual() / power
    onRound?.(rest)
  }
  return { rounds, rest }
}
