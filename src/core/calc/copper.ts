// Stoffwerte von Kupfer, die mehrere Rechnungen brauchen – an einer Stelle und mit Quelle.

/** Spezifischer Widerstand bei 20 °C in Ω·m: Normkupfer mit 100 % IACS = 1/58 Ω·mm²/m (IEC 60028) */
export const RHO_CU_20 = 1 / 58e6
/** Temperaturbeiwert des Widerstands, bezogen auf 20 °C, in 1/K (IEC 60028) */
export const ALPHA_CU_20 = 0.00393
/** Spezifischer Widerstand bei t °C in Ω·m, linear um 20 °C (üblich für etwa −50 bis 150 °C) */
export const rhoCu = (t: number) => RHO_CU_20 * (1 + ALPHA_CU_20 * (t - 20))
