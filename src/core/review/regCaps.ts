// Kapazität, die ein Spannungsregler laut Datenblatt am Ein- und Ausgang braucht. Eigene Datei, weil zwei Prüfungen sie nutzen: der Nennwert
// (valueRules.ts) und die wirksame Kapazität unter Gleichspannung (physics.ts).
import { gelesen, NOT_READ } from '../parts/origin'

const les = (doc: string, place: string) => gelesen(doc, place, '2026-12-26')
const T54 = 'TI TPS54360B (SNVSB93)', T63 = 'TI TPS63000/1/2 (SLVS520C)', T632 = 'TI TPS63020/21 (SLVS916I)', AP = 'Diodes AP63200/1/3/5 (DS41326 Rev. 3)'
/** Kondensatoren am Ein- und Ausgang laut Datenblatt */
export const REG_CAP: [RegExp, { inp?: number; out?: number; /** Angabe gilt für die wirksame Kapazität, nicht für den Nennwert */ real?: true }, string][] = [
  [/AP6320[0135]/, { inp: 1e-5, out: 2.2e-5 }, les(AP, 'Kap. 11 und 12: Eingang mehr als 10 µF, Ausgang 22 bis 68 µF Keramik')], [/TPS6300[0-2]/, { inp: 4.7e-6, out: 1.5e-5 }, les(T63, 'Kap. 8.2.2.3: Eingang mindestens 4,7 µF, Ausgang 15 µF')],
  [/TPS54202(?!\d)/, { out: 2.4e-5 }, gelesen('TI TPS54202 (SLVSD26C)', 'Kap. „Output Capacitor Selection": im Rechenbeispiel mindestens 24 µF', '2026-12-31')],
  [/TPS6302[01]/, { inp: 1e-5, out: 6.6e-5 }, gelesen(T632, 'Kap. 8.2.2.3 und 8.2.2.4: Eingang 10 µF, Ausgang dreimal 22 µF', '2026-12-27')], [/TPS54360/, { inp: 3e-6, real: true }, les(T54, 'Kap. 8.2.2.6: Eingang mindestens 3 µF wirksam')]
]
/** Nur für die wirksame Kapazität: übliche Mindestwerte der Reihen (allgemeine Kenntnis), am Nennwert sollen sie nichts melden */
const MORE: typeof REG_CAP = [
  [/1117/, { inp: 1e-5, out: 1e-5 }, `TI LM1117, „Input/Output Capacitor“: je 10 µF: ${NOT_READ}`], [/LM[123]17/, { inp: 1e-7, out: 1e-6 }, `TI LM317, „Typical Application“: 0,1 µF und 1 µF: ${NOT_READ}`], [/78[LM]?\d\d/, { inp: 3.3e-7, out: 1e-7 }, `Reihe 78xx, „Typical Application“: 0,33 µF und 0,1 µF: ${NOT_READ}`]
]
export const capNeed = (type: string): { inp?: number; out?: number; real?: true; src: string } | undefined => { const r = REG_CAP.find(([re]) => re.test(type)) ?? MORE.find(([re]) => re.test(type)); return r && { ...r[1], src: r[2] } }
