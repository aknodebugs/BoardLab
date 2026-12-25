// Layout-Editor: Die Modellsuche für die 3D-Ansicht trägt nach dem Öffnen nach und nach Körper und Modelle an den Bauteilen ein. Für
// Kupfer, Regelprüfung und das gezeichnete Bild ändert sich dabei nichts – ohne diesen Vergleich liefe die ganze Prüfung jedes Mal neu
// und hielte Schieben und Zoomen für eine halbe bis ganze Sekunde an.
import { useRef } from 'react'
import type { Board, Footprint } from '@core/model'

/** Felder eines Bauteils, die nur die 3D-Ansicht und das Gehäuse betreffen */
const ONLY_3D = new Set<string>(['models', 'found', 'body'] satisfies (keyof Footprint)[])
const samePart = (a: Footprint, b: Footprint) => a === b || Object.keys({ ...a, ...b }).every(k => ONLY_3D.has(k) || a[k as keyof Footprint] === b[k as keyof Footprint])
/** Unterscheiden sich zwei Stände der Platine höchstens in den 3D-Angaben der Bauteile? */
export function sameLayout(a: Board, b: Board): boolean {
  if (a === b) return true
  for (const k of Object.keys({ ...a, ...b }) as (keyof Board)[]) if (k !== 'footprints' && a[k] !== b[k]) return false
  return a.footprints.length === b.footprints.length && a.footprints.every((f, i) => samePart(f, b.footprints[i]))
}
/** Platine für Rechnungen: bleibt dasselbe Objekt, solange sich nur 3D-Angaben ändern. Geändert und gespeichert wird immer die echte Platine. */
export function useStill(board: Board): Board {
  const ref = useRef(board)
  if (ref.current !== board && !sameLayout(ref.current, board)) ref.current = board
  return ref.current
}
