// Deterministische Grundfunktionen für den Schaltungslöser (src/core/sim, native/kernels/src/sim.rs).
//
// Math.exp/log/sin unterscheiden sich je nach Laufzeit in der letzten Stelle; der Rust-Kern muss aber bitgenau dasselbe
// liefern wie TypeScript. Deshalb gibt es hier eigene Fassungen, die nur +, −, ·, / und floor benutzen – die sind in
// IEEE 754 überall gleich. Der Rust-Kern hat sie Zeile für Zeile nachgebaut (sim.rs, Abschnitt „Mathe“).
// Genauigkeit: etwa 1e-15 relativ (siehe tests/sim.ts).

export const LN2 = 0.6931471805599453
export const TWO_PI = 6.283185307179586

/** e^x; für x > 80 linear fortgesetzt (gegen Überlauf in der Newton-Iteration), unterhalb von −100 wie bei −100. */
export function expl(x: number): number {
  if (x > 80) return expd(80) * (1 + x - 80)
  return expd(x)
}

/** e^x für −100 ≤ x ≤ 80 (außerhalb auf den Bereich begrenzt). Zerlegung x = k·ln2 + r, |r| ≤ ln2/2, Taylor-Reihe bis r^16. */
export function expd(x: number): number {
  if (x < -100) x = -100
  if (x > 80) x = 80
  const k = Math.floor(x / LN2 + 0.5)
  const r = x - k * LN2
  // Horner, Koeffizienten 1/n!
  let s = 1 / 20922789888000
  s = s * r + 1 / 1307674368000
  s = s * r + 1 / 87178291200
  s = s * r + 1 / 6227020800
  s = s * r + 1 / 479001600
  s = s * r + 1 / 39916800
  s = s * r + 1 / 3628800
  s = s * r + 1 / 362880
  s = s * r + 1 / 40320
  s = s * r + 1 / 5040
  s = s * r + 1 / 720
  s = s * r + 1 / 120
  s = s * r + 1 / 24
  s = s * r + 1 / 6
  s = s * r + 0.5
  s = s * r + 1
  s = s * r + 1
  let n = k
  while (n > 0) { s *= 2; n-- }
  while (n < 0) { s *= 0.5; n++ }
  return s
}

/** Natürlicher Logarithmus für x > 0 (x ≤ 0 gibt −745, unendlich gibt 709,8 = ln der größten Zahl). Zerlegung x = m·2^k mit m in [0,707; 1,414], dann atanh-Reihe. */
export function lnd(x: number): number {
  if (!(x > 0)) return -745
  if (x > 1.7976931348623157e308) return 709.782712893384 // sonst endete das Halbieren unten nie
  let k = 0
  while (x >= 2) { x *= 0.5; k++ }
  while (x < 1) { x *= 2; k-- }
  if (x > 1.4142135623730951) { x *= 0.5; k++ }
  const s = (x - 1) / (x + 1), s2 = s * s
  let p = 1 / 25
  p = p * s2 + 1 / 23
  p = p * s2 + 1 / 21
  p = p * s2 + 1 / 19
  p = p * s2 + 1 / 17
  p = p * s2 + 1 / 15
  p = p * s2 + 1 / 13
  p = p * s2 + 1 / 11
  p = p * s2 + 1 / 9
  p = p * s2 + 1 / 7
  p = p * s2 + 1 / 5
  p = p * s2 + 1 / 3
  p = p * s2 + 1
  return 2 * s * p + k * LN2
}

/** sin(2π·ph) für ph in [0, 1) (Viertelperioden-Symmetrie, dann Taylor-Reihe bis x^23). */
export function sinTurn(ph: number): number {
  let sign = 1
  if (ph >= 0.5) { ph -= 0.5; sign = -1 }
  if (ph > 0.25) ph = 0.5 - ph
  const x = TWO_PI * ph, x2 = x * x
  let s = -1 / 25852016738884976640000
  s = s * x2 + 1 / 51090942171709440000
  s = s * x2 - 1 / 121645100408832000
  s = s * x2 + 1 / 355687428096000
  s = s * x2 - 1 / 1307674368000
  s = s * x2 + 1 / 6227020800
  s = s * x2 - 1 / 39916800
  s = s * x2 + 1 / 362880
  s = s * x2 - 1 / 5040
  s = s * x2 + 1 / 120
  s = s * x2 - 1 / 6
  s = s * x2 + 1
  return sign * (x * s)
}

/** cos(2π·ph), ph beliebig reell */
export function cosTurn(ph: number): number { return sinTurn(frac(ph + 0.25)) }
export function frac(u: number): number { return u - Math.floor(u) }

// ------------------------------------------------------------------ Pseudozufall (nur TypeScript, reproduzierbar)

/** xoshiro128**: 4×32 Bit, nur ganzzahlige Rechnung – dieselbe Folge auf jeder Maschine. Seed → SplitMix32. */
export class Rng {
  private s = new Uint32Array(4)
  private spare: number | null = null
  constructor(seed: number) {
    let z = (seed >>> 0) || 0x9e3779b9
    for (let i = 0; i < 4; i++) {
      z = (z + 0x9e3779b9) >>> 0
      let t = z ^ (z >>> 16); t = Math.imul(t, 0x21f0aaad); t ^= t >>> 15; t = Math.imul(t, 0x735a2d97); t ^= t >>> 15
      this.s[i] = t >>> 0
    }
  }
  private next(): number {
    const s = this.s
    const r = Math.imul(rotl(Math.imul(s[1], 5), 7), 9) >>> 0
    const t = s[1] << 9
    s[2] ^= s[0]; s[3] ^= s[1]; s[1] ^= s[2]; s[0] ^= s[3]; s[2] ^= t; s[3] = rotl(s[3], 11)
    return r
  }
  /** gleichverteilt in [0, 1) mit 53 Bit */
  uniform(): number { return ((this.next() >>> 5) * 67108864 + (this.next() >>> 6)) / 9007199254740992 }
  /** Normalverteilung (Mittel 0, σ 1), Box-Muller mit den deterministischen Funktionen oben */
  gauss(): number {
    if (this.spare !== null) { const v = this.spare; this.spare = null; return v }
    let u = this.uniform(); if (u < 1e-300) u = 1e-300
    const v = this.uniform(), rad = Math.sqrt(-2 * lnd(u))
    this.spare = rad * sinTurn(v)
    return rad * cosTurn(v)
  }
}
const rotl = (x: number, k: number) => ((x << k) | (x >>> (32 - k))) >>> 0
