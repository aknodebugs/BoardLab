// E-Reihen nach IEC 60063 (Normwerte für Widerstände) und Spannungsteiler aus Normwerten.
// E6/E12/E24 sind fest vorgegeben – sie weichen bei 2,7 … 4,7 und 8,2 von der Formel 10^(i/n) ab. E48 und E96 folgen
// der Formel mit drei Stellen; E48 ist jeder zweite Wert der E96.

export type ESeries = 'E6' | 'E12' | 'E24' | 'E48' | 'E96'
export const SERIES_NAMES: ESeries[] = ['E6', 'E12', 'E24', 'E48', 'E96']

const E24 = [1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1]
const E96 = [
  100, 102, 105, 107, 110, 113, 115, 118, 121, 124, 127, 130, 133, 137, 140, 143, 147, 150, 154, 158, 162, 165, 169, 174,
  178, 182, 187, 191, 196, 200, 205, 210, 215, 221, 226, 232, 237, 243, 249, 255, 261, 267, 274, 280, 287, 294, 301, 309,
  316, 324, 332, 340, 348, 357, 365, 374, 383, 392, 402, 412, 422, 432, 442, 453, 464, 475, 487, 499, 511, 523, 536, 549,
  562, 576, 590, 604, 619, 634, 649, 665, 681, 698, 715, 732, 750, 768, 787, 806, 825, 845, 866, 887, 909, 931, 953, 976
].map(v => v / 100)

/** Werte einer Reihe in einer Dekade (1 ≤ m < 10), aufsteigend. */
export const E_VALUES: Record<ESeries, number[]> = {
  E6: E24.filter((_, i) => i % 4 === 0),
  E12: E24.filter((_, i) => i % 2 === 0),
  E24,
  E48: E96.filter((_, i) => i % 2 === 0),
  E96
}

/** Mantisse × Zehnerpotenz ohne Gleitkomma-Rest (1,37·10⁴ ergäbe sonst 13700,000000000002). */
export const eValue = (m: number, decade: number) => +(m * 10 ** decade).toPrecision(3)

export interface Nearest {
  /** nächster Normwert (logarithmisch gemessen) und seine Abweichung (relativ, +0,02 = 2 % darüber) */
  value: number; err: number
  /** nächster Normwert darunter (≤) und darüber (≥) */
  below: number; above: number
}

/** Nächster Normwert einer Reihe; verglichen wird logarithmisch, auch über Dekadengrenzen hinweg (9,5 k → 10 k). */
export function nearestE(value: number, series: ESeries): Nearest {
  const vals = E_VALUES[series]
  const d = Math.floor(Math.log10(value) + 1e-12)
  // Kandidaten: die Dekade darunter bis darüber, damit auch 9,5 k → 10 k und 1,02 → 0,976 gefunden werden
  const cand: number[] = []
  for (const k of [d - 1, d, d + 1]) for (const m of vals) cand.push(eValue(m, k))
  let below = cand[0], above = cand[cand.length - 1]
  for (const c of cand) { if (c <= value * (1 + 1e-12) && c > below) below = c; if (c >= value * (1 - 1e-12) && c < above) above = c }
  const best = Math.abs(Math.log(value / below)) <= Math.abs(Math.log(above / value)) ? below : above
  return { value: best, err: best / value - 1, below, above }
}

/** Alle Werte einer Reihe in der Dekade eines Werts (z. B. 1 k … 9,1 k). */
export function decadeValues(value: number, series: ESeries): number[] {
  const d = Math.floor(Math.log10(value) + 1e-12)
  return E_VALUES[series].map(m => eValue(m, d))
}

/** Widerstand lesbar: 5100 → „5,1 kΩ", 4990 → „4,99 kΩ", 470 → „470 Ω", 1e6 → „1 MΩ". */
export function formatOhm(v: number): string {
  const [div, unit] = v >= 1e6 ? [1e6, 'MΩ'] : v >= 1e3 ? [1e3, 'kΩ'] : [1, 'Ω']
  return (+(v / div).toPrecision(3)).toLocaleString('de-DE', { maximumFractionDigits: 3 }) + ' ' + unit
}

export interface DividerHit {
  /** R1 oben (zwischen Eingang und Ausgang), R2 unten (Ausgang nach Masse), in Ω – exakte Normwerte */
  r1: number; r2: number
  /** R2/(R1 + R2) */
  ratio: number
  /** relative Abweichung vom gewünschten Teilerverhältnis */
  err: number
  sum: number
}

/**
 * Spannungsteiler aus zwei Normwerten für das Verhältnis ratio = R2/(R1 + R2).
 * Je Mantissenpaar und Dekadenabstand (R2 eine Dekade kleiner, gleich, größer) wird die Dekade gewählt, deren Summe
 * R1 + R2 logarithmisch am nächsten an sum liegt. Sortiert nach Abweichung, dann nach Nähe zur Summe; gleiche
 * Verhältnisse (2 k/3,9 k und 20 k/39 k) erscheinen nur einmal, mit der Summe näher am Wunsch.
 */
export function findDivider(a: { ratio: number; series: ESeries; sum: number; rmin?: number; rmax?: number; n?: number }): DividerHit[] {
  const vals = E_VALUES[a.series], rmin = a.rmin ?? 10, rmax = a.rmax ?? 10e6, n = a.n ?? 5
  if (!(a.ratio > 0 && a.ratio < 1) || !(a.sum > 0)) return []
  // Verhältnis und Abweichung hängen nur vom Mantissenpaar ab: erst alle Abweichungen, dann nur die kleinsten ausrechnen
  const pairs = vals.length * vals.length * 3, errs = new Float64Array(pairs)
  let at = 0
  for (const m1 of vals) for (const m2 of vals) for (const k of [-1, 0, 1]) { const q = m2 * 10 ** k; errs[at++] = Math.abs(q / (m1 + q) / a.ratio - 1) }
  const sorted = errs.slice().sort()
  const best = (limit: number): DividerHit[] => {
    const all: (DividerHit & { dist: number })[] = []
    let i = 0
    for (const m1 of vals) for (const m2 of vals) for (const k of [-1, 0, 1]) {
      if (errs[i++] > limit) continue
      const d = Math.round(Math.log10(a.sum / (m1 + m2 * 10 ** k)))
      for (const dd of [d - 1, d, d + 1]) {
        const r1 = eValue(m1, dd), r2 = eValue(m2, dd + k)
        if (r1 < rmin || r2 < rmin || r1 > rmax || r2 > rmax) continue
        const sum = r1 + r2, ratio = r2 / sum
        all.push({ r1, r2, ratio, sum, err: ratio / a.ratio - 1, dist: Math.abs(Math.log(sum / a.sum)) })
      }
    }
    // je Mantissenpaar nur die Dekade mit der Summe am nächsten am Wunsch. Dasselbe Verhältnis aus verschiedenen Dekaden
    // (44,2/106,1 und 442/1061) weicht nur im Rundungsrest ab (~1e-16) – das zählt als gleich, dann entscheidet die Summe.
    all.sort((x, y) => { const de = Math.abs(x.err) - Math.abs(y.err); return Math.abs(de) > 1e-12 ? de : x.dist - y.dist })
    const out: DividerHit[] = []
    for (const h of all) {
      if (out.some(o => Math.abs(o.ratio - h.ratio) < 1e-9)) continue
      if (Math.abs(h.err) > limit - 1e-9) break // kurz vor der Grenze könnte ein gleich guter Kandidat fehlen
      out.push({ r1: h.r1, r2: h.r2, ratio: h.ratio, err: h.err, sum: h.sum })
      if (out.length >= n) break
    }
    return out
  }
  for (let take = 40 * n; ; take *= 4) {
    const hits = best(take >= pairs ? Infinity : sorted[take])
    if (hits.length >= n || take >= pairs) return hits
  }
}

export interface DividerOut {
  vout: number
  /** Strom durch R1 in A */
  current: number
  /** Verlustleistung je Widerstand in W */
  p1: number; p2: number
}
/** Ausgang eines belasteten Teilers: R2 parallel zur Last. */
export function dividerOut(vin: number, r1: number, r2: number, rload?: number): DividerOut {
  const low = rload && rload > 0 ? r2 * rload / (r2 + rload) : r2
  const vout = vin * low / (r1 + low), current = (vin - vout) / r1
  return { vout, current, p1: (vin - vout) ** 2 / r1, p2: vout * vout / r2 }
}
