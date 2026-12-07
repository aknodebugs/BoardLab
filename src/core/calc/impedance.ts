// Wellenwiderstand von Leiterbahnen: Mikrostreifen (Bahn außen über einer Fläche), Streifenleiter (Bahn innen
// zwischen zwei Flächen) und Differenzpaare. Geschlossene Formeln aus der Literatur, etwa ±5 % gegenüber einem
// Feldlöser; Lötstopplack ist nicht berücksichtigt (senkt den Wert um etwa 1–3 Ω). Alle Maße in mm.
//
// Quellen (jede Funktion nennt ihre):
//  – E. Hammerstad, Ø. Jensen: „Accurate Models for Microstrip Computer-Aided Design", IEEE MTT-S 1980
//  – H. A. Wheeler: „Transmission-Line Properties of a Strip Line Between Parallel Planes", IEEE MTT 1978,
//    in der Form aus B. C. Wadell: „Transmission Line Design Handbook", Artech House 1991, Kap. 3.5
//  – S. B. Cohn: „Characteristic Impedance of the Shielded-Strip Transmission Line", IRE MTT 1954 (Prüfwert für t = 0)
//  – IPC-2141A „Design Guide for High-Speed Controlled Impedance Circuit Boards" (2004), Näherungen und Paarformeln

/** Freiraumwellenwiderstand in Ω */
export const ETA0 = 376.73
/** Laufzeit im Vakuum in ps je mm (1/c) */
export const PS_PER_MM = 3.33564

/** Leitungsart mit den Maßen, die die Formeln brauchen. h, h1, h2 = Abstand Bahn ↔ Fläche (Dielektrikum), t = Kupferdicke. */
export type LineGeom =
  | { kind: 'micro'; h: number; er: number; t: number }
  | { kind: 'strip'; h1: number; h2: number; er: number; t: number }

export interface LineResult {
  /** Wellenwiderstand in Ω (beim Paar: differentiell) */
  z: number
  /** wirksame Dielektrizitätszahl */
  eeff: number
  /** Laufzeit in ps je mm */
  delay: number
  /** Vergleichswert nach der einfachen IPC-2141A-Formel, nur wo sie gilt */
  ipc?: number
}

// ---------- Mikrostreifen ----------

/** Hammerstad-Jensen 1980, Gl. (1)/(2): Wellenwiderstand einer unendlich dünnen Bahn in Luft, u = w/h. */
export function z01(u: number): number {
  const f = 6 + (2 * Math.PI - 6) * Math.exp(-Math.pow(30.666 / u, 0.7528))
  return ETA0 / (2 * Math.PI) * Math.log(f / u + Math.sqrt(1 + 4 / (u * u)))
}

/** Hammerstad-Jensen 1980, Gl. (3)–(5): wirksame Dielektrizitätszahl einer unendlich dünnen Bahn. */
export function eeff0(u: number, er: number): number {
  const a = 1 + Math.log((u ** 4 + (u / 52) ** 2) / (u ** 4 + 0.432)) / 49 + Math.log(1 + (u / 18.1) ** 3) / 18.7
  const b = 0.564 * Math.pow((er - 0.9) / (er + 3), 0.053)
  return (er + 1) / 2 + (er - 1) / 2 * Math.pow(1 + 10 / u, -a * b)
}

/**
 * Mikrostreifen nach Hammerstad-Jensen 1980 mit Dickenkorrektur (Gl. 6–9): Δu1 für Luft, Δur für das Dielektrikum.
 * Ohne Dicke (t ≤ 0) entfällt die Korrektur.
 */
export function microstrip(w: number, h: number, er: number, t: number): LineResult {
  const u = w / h, T = t / h
  let du1 = 0, dur = 0
  if (T > 0) {
    const coth = 1 / Math.tanh(Math.sqrt(6.517 * u))
    du1 = T / Math.PI * Math.log(1 + 4 * Math.E / (T * coth * coth))
    dur = 0.5 * (1 + 1 / Math.cosh(Math.sqrt(er - 1))) * du1
  }
  const u1 = u + du1, ur = u + dur
  const ee = eeff0(ur, er)
  const z = z01(ur) / Math.sqrt(ee)
  const eeff = ee * (z01(u1) / z01(ur)) ** 2
  const ipc = u > 0.1 && u < 2 ? microstripIpc(w, h, er, t) : undefined
  return { z, eeff, delay: PS_PER_MM * Math.sqrt(eeff), ipc }
}

/** IPC-2141A, Gl. 4-1 (Mikrostreifen, gültig etwa für 0,1 < w/h < 2,0 und 1 < εr < 15). */
export function microstripIpc(w: number, h: number, er: number, t: number): number {
  return 87 / Math.sqrt(er + 1.41) * Math.log(5.98 * h / (0.8 * w + t))
}

// ---------- Streifenleiter ----------

/**
 * Symmetrischer Streifenleiter nach Wheeler 1978 (Form aus Wadell 1991, Gl. 3.5.1–3.5.4).
 * b = Abstand der beiden Flächen, t = Kupferdicke der Bahn in der Mitte. Bei t → 0 ist der Korrekturterm 0·ln 0;
 * deshalb entfällt er unter 1 nm (Grenzwert 0).
 */
export function striplineSym(w: number, b: number, er: number, t: number): number {
  const x = t / b
  let dW = 0 // ΔW/(b − t)
  if (t > 1e-9) {
    const m = 2 / (1 + 2 / 3 * x / (1 - x))
    dW = x / (Math.PI * (1 - x)) * (1 - 0.5 * Math.log((x / (2 - x)) ** 2 + Math.pow(0.0796 * x / (w / b + 1.1 * x), m)))
  }
  const mw = w / (b - t) + dW // W'/(b − t)
  const A = 4 / (Math.PI * mw)
  // Wheeler/Wadell schreiben den Vorfaktor als 30 Ω (= 120π/4π), nicht mit η0 = 376,73 Ω
  return 30 / Math.sqrt(er) * Math.log(1 + A * (2 * A + Math.sqrt(4 * A * A + 6.27)))
}

/** Cohn 1954: exakter Wert für die unendlich dünne Bahn, Z = 30π/√εr · K(k)/K(k'), k = sech(πw/2b). Nur zur Kontrolle. */
export function striplineCohn(w: number, b: number, er: number): number {
  const k = 1 / Math.cosh(Math.PI * w / (2 * b)), kp = Math.tanh(Math.PI * w / (2 * b))
  return 30 * Math.PI / Math.sqrt(er) * ellipK(k) / ellipK(kp)
}
/** Vollständiges elliptisches Integral 1. Art über das arithmetisch-geometrische Mittel. */
function ellipK(k: number): number {
  let a = 1, g = Math.sqrt(1 - k * k)
  for (let i = 0; i < 40 && Math.abs(a - g) > 1e-15; i++) { const n = (a + g) / 2; g = Math.sqrt(a * g); a = n }
  return Math.PI / (2 * a)
}

/** IPC-2141A, Gl. 4-3 (Streifenleiter, gültig etwa für w/b < 0,35 und t/b < 0,25). b = Abstand der Flächen. */
export function striplineIpc(w: number, b: number, er: number, t: number): number {
  return 60 / Math.sqrt(er) * Math.log(1.9 * b / (0.8 * w + t))
}

/**
 * Streifenleiter außermittig (h1 ≠ h2): Parallelschaltung zweier gedachter symmetrischer Leitungen mit b = 2·h1 + t und
 * b = 2·h2 + t (Wadell 1991, Kap. 3.6; ebenso IPC-2141A, „asymmetric stripline").
 */
export function stripline(w: number, h1: number, h2: number, er: number, t: number): LineResult {
  const za = striplineSym(w, 2 * h1 + t, er, t), zb = striplineSym(w, 2 * h2 + t, er, t)
  const z = 2 * za * zb / (za + zb)
  const b = h1 + h2 + t
  const ipc = Math.abs(h1 - h2) < 1e-9 && w / b < 0.35 ? striplineIpc(w, b, er, t) : undefined
  return { z, eeff: er, delay: PS_PER_MM * Math.sqrt(er), ipc }
}

// ---------- Gemeinsame Schnittstelle ----------

/** Wellenwiderstand einer einzelnen Bahn der Breite w. */
export function lineZ(g: LineGeom, w: number): LineResult {
  return g.kind === 'micro' ? microstrip(w, g.h, g.er, g.t) : stripline(w, g.h1, g.h2, g.er, g.t)
}

/**
 * Differenzpaar, Bahnen nebeneinander auf derselben Lage, freier Spalt s (IPC-2141A):
 *  Mikrostreifen  Zdiff = 2·Z0·(1 − 0,48·e^(−0,96·s/h))
 *  Streifenleiter Zdiff = 2·Z0·(1 − 0,347·e^(−2,9·s/b)), b = Abstand der Flächen
 * Gilt etwa auf ±5–10 %.
 */
export function pairZ(g: LineGeom, w: number, s: number): LineResult {
  const one = lineZ(g, w)
  const k = g.kind === 'micro' ? 1 - 0.48 * Math.exp(-0.96 * s / g.h) : 1 - 0.347 * Math.exp(-2.9 * s / (g.h1 + g.h2 + g.t))
  return { z: 2 * one.z * k, eeff: one.eeff, delay: one.delay, ipc: one.ipc !== undefined ? 2 * one.ipc * k : undefined }
}

export interface WidthResult { w: number; res: LineResult }
/** Spanne der Suche: 0,01 … 20 mm */
export const W_MIN = 0.01, W_MAX = 20

/**
 * Breite für einen Ziel-Wellenwiderstand (mit s: differentiell im Paar). Der Wert fällt mit der Breite; gesucht wird
 * geometrisch halbierend zwischen 0,01 und 20 mm. null = mit Breiten in dieser Spanne nicht erreichbar.
 * ipc = mit der einfachen IPC-Formel statt der genauen rechnen (Vergleich).
 */
export function widthFor(g: LineGeom, target: number, s?: number, ipc = false): WidthResult | null {
  const zOf = (w: number) => {
    const r = s === undefined ? lineZ(g, w) : pairZ(g, w, s)
    if (!ipc) return r.z
    const one = g.kind === 'micro' ? microstripIpc(w, g.h, g.er, g.t) : striplineIpc(w, g.h1 + g.h2 + g.t, g.er, g.t)
    return s === undefined ? one : one * r.z / lineZ(g, w).z
  }
  if (!(target > 0) || target > zOf(W_MIN) || target < zOf(W_MAX)) return null
  let lo = W_MIN, hi = W_MAX
  for (let i = 0; i < 60; i++) { const mid = Math.sqrt(lo * hi); if (zOf(mid) > target) lo = mid; else hi = mid }
  const w = Math.sqrt(lo * hi)
  return { w, res: s === undefined ? lineZ(g, w) : pairZ(g, w, s) }
}
