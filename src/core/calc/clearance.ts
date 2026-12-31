// Abstand zwischen Leitern nach Spannung: IPC-2221A Tabelle 6-1 (Spalten B1–B4, Leiter auf der blanken Platine; A6, Pads).
// Das ist eine Funktionsregel für die Leiterplatte, keine Sicherheitsnorm. Für Netzspannung gelten Kriech- und
// Luftstrecken nach IEC 60664-1 (safety/mains.ts prüft sie); mainsAdvice nennt sie für die eingegebene Spannung.
import { mainsLimits } from '../safety/mains'

/**
 * B1 innen, B2 außen ohne Lack bis 3050 m, B3 außen ohne Lack über 3050 m, B4 außen mit dauerhaftem Schutzlack, A6 Pads und
 * Anschlüsse ohne Lack bis 3050 m. B4C = Spalte B4 der Ausgabe C (2023): Dort gilt B4 für Lötstopplack und verlangt mehr als
 * die alte Spalte für „permanent polymer coating".
 */
export type SpacingCol = 'B1' | 'B2' | 'B3' | 'B4' | 'A6' | 'B4C'
export const SPACING_COLS: { col: SpacingCol; label: string }[] = [
  { col: 'B2', label: 'Bahnen außen ohne Lack' }, { col: 'A6', label: 'Pads und Anschlüsse ohne Lack' }, { col: 'B4C', label: 'außen unter Lötstopplack, Ausgabe C 2023' },
  { col: 'B4', label: 'außen mit dauerhaftem Schutzlack, Ausgabe A' }, { col: 'B1', label: 'innen' }, { col: 'B3', label: 'außen über 3050 m Höhe' }
]

/**
 * IPC-2221A, Tabelle 6-1 „Electrical Conductor Spacing", Spalten B1–B4 und A6, Werte in mm. B4C aus der Ausgabe C (2023); sie
 * liegt nicht im Original vor, die Zahlen stammen aus dem öffentlichen Quelltext von pcb-toolkit (docs.rs, spacing.rs, 12/2026). upTo = Obergrenze der Zeile
 * (Spitzenspannung, Gleich- oder Scheitelwert). Über 500 V: Wert bei 500 V plus perVolt je Volt darüber.
 * B2 bei 251 bis 300 V: Eine Abschrift im Netz nennt 2,5 mm. Zwei unabhängige andere (Tab. 6-1 in der Hilfe von Altair PollEx und der genannte
 * Quelltext, abgerufen 12/2026) nennen 1,25 mm; am Original nicht nachgesehen.
 */
export const IPC2221_SPACING = {
  source: 'IPC-2221A Tab. 6-1',
  rows: [
    { upTo: 15, B1: 0.05, B2: 0.1, B3: 0.1, B4: 0.05, A6: 0.13, B4C: 0.075 },
    { upTo: 30, B1: 0.05, B2: 0.1, B3: 0.1, B4: 0.05, A6: 0.25, B4C: 0.075 },
    { upTo: 50, B1: 0.1, B2: 0.6, B3: 0.6, B4: 0.13, A6: 0.4, B4C: 0.3 },
    { upTo: 100, B1: 0.1, B2: 0.6, B3: 1.5, B4: 0.13, A6: 0.5, B4C: 0.3 },
    { upTo: 150, B1: 0.2, B2: 0.6, B3: 3.2, B4: 0.4, A6: 0.8, B4C: 0.8 },
    { upTo: 170, B1: 0.2, B2: 1.25, B3: 3.2, B4: 0.4, A6: 0.8, B4C: 0.8 },
    { upTo: 250, B1: 0.2, B2: 1.25, B3: 6.4, B4: 0.4, A6: 0.8, B4C: 0.8 },
    { upTo: 300, B1: 0.2, B2: 1.25, B3: 12.5, B4: 0.4, A6: 0.8, B4C: 0.8 },
    { upTo: 500, B1: 0.25, B2: 2.5, B3: 12.5, B4: 0.8, A6: 1.5, B4C: 1.6 }
  ],
  perVolt: { B1: 0.0025, B2: 0.005, B3: 0.025, B4: 0.00305, A6: 0.00305, B4C: 0.00305 }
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

/** Alle Spalten auf einmal. */
export const spacingAll = (vPeak: number): Record<SpacingCol, number> => ({ B1: spacingFor(vPeak, 'B1'), B2: spacingFor(vPeak, 'B2'), B3: spacingFor(vPeak, 'B3'), B4: spacingFor(vPeak, 'B4'), A6: spacingFor(vPeak, 'A6'), B4C: spacingFor(vPeak, 'B4C') })

/** Oberhalb der Kleinspannung (Wechsel über 50 V eff., Gleich über 120 V): Dort gelten Kriech- und Luftstrecken statt der IPC-Werte */
export const isMains = (v: number, ac: boolean) => Math.abs(v) > (ac ? 50 : 120)
/** Kriech- und Luftstrecke [Basisisolierung, verstärkt] in mm nach IEC 60664-1 (Tabellen siehe mainsAdvice); undefined unter der Grenze und über 1000 V */
export function mainsSpacing(v: number, ac: boolean, ovc: 2 | 3): { air: [number, number]; creep: [number, number] } | undefined {
  const u = Math.abs(v), over = (net: number) => u > (ac ? net : net * Math.SQRT2 + 1)
  if (!isMains(v, ac) || u > 1000) return undefined
  const L = mainsLimits(ovc), air: [number, number] = over(690) ? ovc === 3 ? [8, 14] : [5.5, 8] : over(480) ? ovc === 3 ? [5.5, 8] : [3, 5.5] : [L.airBasic, L.airReinforced], creep = Math.max(2.5, u / 100)
  return { air, creep: [Math.max(creep, air[0]), Math.max(2 * creep, air[1])] }
}

/** auf 0,1 mm aufgerundet */
const de = (v: number) => (Math.ceil(v * 10 - 1e-6) / 10).toFixed(1).replace('.', ',')
/**
 * Hinweise für Netzspannung: oberhalb der Kleinspannung (Wechsel über 50 V eff., Gleich über 120 V) gelten Kriech- und
 * Luftstrecken nach IEC 60664-1 statt der IPC-Werte.
 *  – Kriechstrecke Tab. F.4, Verschmutzungsgrad 2, Werkstoffgruppe III: 250 V 2,5 mm, 400 V 4,0 mm, 800 V 8,0 mm, 1000 V 10,0 mm,
 *    dazwischen linear; bis 250 V wird die 250-V-Zeile genommen (Netz 230 V). Verstärkt das Doppelte.
 *  – Luftstrecke Tab. F.1/F.2: hängt an der Stoßspannung des Netzes, nicht an der Spannung zwischen den Leitern. Netze bis
 *    300 V gegen Erde (230/400 V, 277/480 V): Kategorie II 2500 V → 1,5 mm, III 4000 V → 3,0 mm; bis 600 V (400/690 V) eine
 *    Stufe mehr; bis 1000 V noch eine (6 kV → 5,5 mm, 8 kV → 8,0 mm); verstärkt ebenfalls eine Stufe mehr (12 kV → 14 mm).
 * (Zahlen nachgelesen in Texas Instruments SLUP421 und SLUP419, Auszüge der Tabellen F.1, F.2 und F.4.)
 */
export function mainsAdvice(v: number, ac: boolean): string[] {
  const out: string[] = [], u = Math.abs(v)   // −230 V Gleichspannung braucht denselben Abstand wie +230 V
  if (!isMains(v, ac)) return out
  if (u > 1000) return ['Netzspannung: Über 1000 V reichen die hier hinterlegten Werte der IEC 60664-1 nicht – Kriech- und Luftstrecken in der Norm nachsehen.']
  const II = mainsSpacing(v, ac, 2)!, III = mainsSpacing(v, ac, 3)!, n = u <= 250 ? 'bis 250 V' : `für ${Math.round(u)} V`
  out.push(`Netzspannung ${n}, Gerät mit Stecker (Überspannungskategorie II): Kriechstrecke ${de(II.creep[0])} mm (Basisisolierung) bzw. ${de(II.creep[1])} mm (verstärkt), Luftstrecke ${de(II.air[0])}/${de(II.air[1])} mm nach IEC 60664-1 für FR4, Verschmutzungsgrad 2, bis 2000 m Höhe.`)
  out.push(`Fest angeschlossen, z. B. im Schaltschrank (Kategorie III): Kriechstrecke ${de(III.creep[0])}/${de(III.creep[1])} mm, Luftstrecke ${de(III.air[0])}/${de(III.air[1])} mm. Die Regelprüfung prüft Netze wie L/N nach der in den Regeln gewählten Kategorie.`)
  return out
}
