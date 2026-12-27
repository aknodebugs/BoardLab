// Zahlen aus fremden Dateien
/** Größer kommt in keiner Platinendatei vor. Solche Zahlen (auch „inf", „nan" und 1e400) werden auf ±1e9 begrenzt statt auf 0 gesetzt:
 *  So bleiben sie als unbrauchbar erkennbar (usable.ts), statt still an der falschen Stelle zu landen. */
const HUGE = 1e9
/** Größter Winkel in Grad, der noch als Angabe gilt: ein paar hundert Umdrehungen. Dieselbe Grenze für das Falten und für das Aussortieren (usable.ts), damit dazwischen nichts still durchrutscht. */
const MAX_TURN = 1e5
/** Text oder Zahl → Zahl; d, wenn es keine ist */
export function realOf(v: string | number | undefined, d = 0): number {
  const n = v === undefined || (typeof v === 'string' && !v.trim()) ? NaN : Number(v)
  if (Math.abs(n) <= HUGE) return n
  if (!Number.isNaN(n)) return n < 0 ? -HUGE : HUGE
  return typeof v === 'string' && /^\s*[-+]?(nan|inf|infinity)\s*$/i.test(v) ? /^\s*-inf/i.test(v) ? -HUGE : HUGE : d
}
/** Unbrauchbarer Winkel (aus realOf oder unendlich): nicht auf 0–360° falten, sonst wird aus „inf“ still 280° und niemand merkt es */
export const wildTurn = (a: number) => !(Math.abs(a) <= MAX_TURN)
export const turn360 = (a: number) => wildTurn(a) ? a : ((a % 360) + 360) % 360
