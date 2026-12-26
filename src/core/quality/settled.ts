// Hingenommene Punkte: Eine Freigabe gilt nur für das, was beim Freigeben zu sehen war. Kommt etwas dazu oder wird ein Wert schlechter, fragt das Urteil neu.
import type { Settled } from '../model'

/** Rundung und Neuverlegen ändern Werte leicht: erst ab 2 % (Richtwert) gilt etwas als schlechter */
export const SLACK = 0.02
export type Marks = Record<string, number>
/** Deckt die Freigabe diesen Stand? Ohne Messwerte beim Freigeben zählt nur, was auch jetzt keine hat */
export const covers = (s: Settled, key: string, marks?: Marks): boolean =>
  s.key === key && Object.entries(marks ?? {}).every(([k, v]) => { const was = s.marks?.[k]; return was !== undefined && v <= was + Math.abs(was) * SLACK + 1e-9 })
export const isSettled = (list: readonly Settled[] | undefined, key: string, marks?: Marks): boolean => !!list?.some(s => covers(s, key, marks))
