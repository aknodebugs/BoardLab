// Abstand zwischen Leitern nach Spannung: IPC-2221A Tabelle 6-1 (Spalten B1–B4, Leiter auf der blanken Platine).
// Das ist eine Funktionsregel für die Leiterplatte, keine Sicherheitsnorm. Für Netzspannung gelten Kriech- und
// Luftstrecken nach IEC 60664-1; die Werte dafür stehen in drc.ts (MAINS_LIMITS) und werden hier nur genannt.
import { MAINS_LIMITS } from '../drc'

/** B1 innen, B2 außen ohne Lack bis 3050 m, B3 außen ohne Lack über 3050 m, B4 außen mit dauerhaftem Lack */
export type SpacingCol = 'B1' | 'B2' | 'B3' | 'B4'
export const SPACING_COLS: { col: SpacingCol; label: string }[] = [
  { col: 'B2', label: 'außen ohne Lack' }, { col: 'B4', label: 'außen mit Lack' }, { col: 'B1', label: 'innen' }, { col: 'B3', label: 'außen über 3050 m Höhe' }
]

/**
 * IPC-2221A, Tabelle 6-1 „Electrical Conductor Spacing", Spalten B1–B4, Werte in mm. upTo = Obergrenze der Zeile
 * (Spitzenspannung, Gleich- oder Scheitelwert). Über 500 V: Wert bei 500 V plus perVolt je Volt darüber.
 */
export const IPC2221_SPACING = {
  source: 'IPC-2221A Tab. 6-1',
  rows: [
    { upTo: 15, B1: 0.05, B2: 0.1, B3: 0.1, B4: 0.05 },
    { upTo: 30, B1: 0.05, B2: 0.1, B3: 0.1, B4: 0.05 },
    { upTo: 50, B1: 0.1, B2: 0.6, B3: 0.6, B4: 0.13 },
    { upTo: 100, B1: 0.1, B2: 0.6, B3: 1.5, B4: 0.13 },
    { upTo: 150, B1: 0.2, B2: 0.6, B3: 3.2, B4: 0.4 },
    { upTo: 170, B1: 0.2, B2: 1.25, B3: 3.2, B4: 0.4 },
    { upTo: 250, B1: 0.2, B2: 1.25, B3: 6.4, B4: 0.4 },
    { upTo: 300, B1: 0.2, B2: 1.25, B3: 12.5, B4: 0.4 },
    { upTo: 500, B1: 0.25, B2: 2.5, B3: 12.5, B4: 0.8 }
  ],
  perVolt: { B1: 0.0025, B2: 0.005, B3: 0.025, B4: 0.00305 }
} as const

/** Spitzenspannung: bei Wechselspannung Effektivwert × √2. */
export const peakOf = (v: number, ac: boolean) => ac ? v * Math.SQRT2 : v

/** Mindestabstand in mm für eine Spitzenspannung (V) in einer Spalte. Zeilen enden ganzzahlig: 30,1 V zählt zu 31–50 V. */
export function spacingFor(vPeak: number, col: SpacingCol): number {
  const v = Math.abs(vPeak), T = IPC2221_SPACING
  for (const r of T.rows) if (v <= r.upTo + 1e-9) return r[col]
  const last = T.rows[T.rows.length - 1]
  return +(last[col] + T.perVolt[col] * (v - last.upTo)).toFixed(4)
}

/** Alle vier Spalten auf einmal. */
export const spacingAll = (vPeak: number): Record<SpacingCol, number> => ({ B1: spacingFor(vPeak, 'B1'), B2: spacingFor(vPeak, 'B2'), B3: spacingFor(vPeak, 'B3'), B4: spacingFor(vPeak, 'B4') })

const de = (v: number) => v.toFixed(1).replace('.', ',')
/**
 * Hinweise für Netzspannung: oberhalb der Kleinspannung (Wechsel über 50 V eff., Gleich über 120 V) gelten Kriech- und
 * Luftstrecken nach IEC 60664-1 statt der IPC-Werte. Die Zahlen gelten bis 250 V eff. (Verschmutzungsgrad 2, FR4 IIIb).
 */
export function mainsAdvice(v: number, ac: boolean): string[] {
  const L = MAINS_LIMITS, out: string[] = []
  if (ac ? v <= 50 : v <= 120) return out
  out.push(`Netzspannung: Kriechstrecke ${de(L.creepBasic)} mm (Basisisolierung) bzw. ${de(L.creepReinforced)} mm (verstärkt), Luftstrecke ${de(L.airBasic)}/${de(L.airReinforced)} mm nach IEC 60664-1 – die Regelprüfung prüft das bei Netzen wie L/N.`)
  if (v > 250) out.push('Die Werte gelten bis 250 V – darüber in der Norm nachsehen.')
  return out
}
