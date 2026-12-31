// Prüfstand: Grenzwerte und Prüfungen, die nicht in den Bauteildaten stehen. Gate-Spannung von MOSFETs, Minderung der Belastbarkeit von
// Widerständen bei Hitze und die Regelprüfung vor und nach dem Verbreitern von Bahnen.
import type { Board } from '../model'
import { gelesen } from '../parts/origin'
import { runDrc, DRC_LABEL, type DrcKind, type Violation } from '../drc'
import { refillZones } from '../edit/pour'

/** Höchste Gate-Source-Spannung (Betrag, V) aus den Datenblättern der Hersteller, Abschnitt „Absolute Maximum Ratings“. Nachbauten anderer Hersteller können abweichen. */
// Jede Zeile trägt den Vermerk aus parts/origin.ts.
const AMR = '„Absolute Maximum Ratings"'
const VGS: [RegExp, number, string][] = [
  [/AO3400/i, 12, gelesen('AOS AO3400 (Rev. 8)', AMR)], [/AO3401/i, 12, gelesen('AOS AO3401A (Rev. 3.1)', AMR)],
  [/\bSI2301/i, 8, gelesen('Vishay Si2301CDS (Dok. 65181)', 'Vergleichstabelle') + '; Nachbauten bis 12 V'], [/\bSI2302/i, 8, gelesen('Vishay Si2302CDS (Dok. 68645)', AMR) + '; Nachbauten bis 12 V'],
  [/IRLML2502/i, 12, gelesen('Infineon IRLML2502PbF', AMR)], [/IRLML6402/i, 12, gelesen('Infineon IRLML6402PbF', AMR)], [/IRLML6344/i, 12, gelesen('Infineon IRLML6344PbF', AMR)],
  [/IRLZ34N/i, 16, gelesen('Infineon IRLZ34NPbF (Rev. 2.1)', AMR)], [/IRLZ44N/i, 16, gelesen('Infineon IRLZ44NPbF (Rev. 2.1)', AMR)]
]
/** Richtwert für alle übrigen: Die allermeisten MOSFETs vertragen ±20 V, manche nur 8 oder 12 V. Darunter ist deshalb nichts bewiesen. */
export const VGS_GUIDE = 20
export function gateLimit(value: string): { v: number; from: string } | undefined {
  const m = VGS.find(([re]) => re.test(value)); return m && { v: m[1], from: m[2] }
}

/** Anteil der Nennbelastbarkeit, der bei dieser Umgebung bleibt: voll bis 70 °C, dann gerade fallend bis 0 bei der Grenztemperatur (Lastminderungskurve nach IEC 60115-8) */
export const derate = (ambient: number, tMax: number) => ambient <= 70 ? 1 : Math.max(0, (tMax - ambient) / Math.max(1, tMax - 70))

/** Flächen nach einer Änderung am Kupfer neu füllen; ohne eigene Flächenregeln bleibt die Platine, wie sie ist */
export const refilled = (b: Board): Board => { if (!b.pours?.length) return b; try { return refillZones(b).board } catch { return b } }

export const NEAR: ReadonlySet<DrcKind> = new Set<DrcKind>(['short', 'mains', 'volt', 'keepout', 'clearance', 'edge', 'holeCu', 'outside', 'mask'])
/** Regelprüfung vor und nach einer Kupferänderung: Verstöße, die neu sind oder schlimmer wurden. kinds: welche Arten zählen (bei allen gilt: kleinerer Wert ist schlimmer) */
export function newViolations(before: Violation[], after: Board, kinds = NEAR): { n: number; text: string; bad: Violation[] } {
  const key = (v: Violation) => `${v.kind}|${v.layer ?? ''}|${v.text.replace(/\d+(?:[.,]\d+)?/g, '#')}`, old = new Map<string, number[]>()
  for (const v of before) if (kinds.has(v.kind)) old.set(key(v), [...(old.get(key(v)) ?? []), v.value ?? 0].sort((a, b) => a - b))
  const bad: Violation[] = [], now = new Map<string, Violation[]>()
  for (const v of runDrc(after).violations) if (kinds.has(v.kind)) now.set(key(v), [...(now.get(key(v)) ?? []), v])
  for (const [k, l] of now) { const o = old.get(k) ?? []; l.sort((a, b) => (a.value ?? 0) - (b.value ?? 0)).forEach((v, i) => { if (i >= o.length || (v.value ?? 0) < o[i] - 1e-3) bad.push(v) }) }
  const what = [...new Set(bad.map(v => v.kind))]
  return { bad, n: bad.length, text: bad.length ? `${bad.length} ${bad.length === 1 ? 'Verstoß' : 'Verstöße'} in der Regelprüfung (${what.map(k => DRC_LABEL[k]).join(', ')}), zuerst: ${bad[0].text}` : '' }
}
