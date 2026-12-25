// Stille Änderungen am Projekt. Was BoardLab von selbst ergänzt – gefundene 3D-Modelle, daran gemessene Körpermaße – ist keine
// Bearbeitung: Es gilt nicht als ungespeichert, füllt die Rückgängig-Liste nicht und wirft keine Rechenergebnisse weg.
import type { Board, Footprint } from '@core/model'

const from = new WeakMap<Board, Board>()
/** Stand, den der Nutzer zuletzt selbst hergestellt hat (geladen, bearbeitet, gespeichert) */
export const rootOf = (b: Board): Board => from.get(b) ?? b
/** next ist b mit stillen Ergänzungen */
export function quiet(b: Board, next: Board): Board { if (next !== b) from.set(next, rootOf(b)); return next }
/** Derselbe Stand, abgesehen von stillen Ergänzungen? */
export const sameState = (a: Board | null | undefined, b: Board | null | undefined): boolean => a === b || !!a && !!b && rootOf(a) === rootOf(b)

const MODEL_KEYS = new Set<string>(['models', 'found', 'drawn', 'body'] satisfies (keyof Footprint)[])
/** Unterscheiden sich die Bauteile nur in ihren 3D-Modellen und deren Maßen? Dann bleiben Platine, 3D-Ansicht und Rechnungen, wie sie sind. */
export const sameParts = (a: Footprint[], b: Footprint[]): boolean => a === b || a.length === b.length && a.every((f, i) => {
  const g = b[i]
  return f === g || (Object.keys({ ...f, ...g }) as (keyof Footprint)[]).every(k => MODEL_KEYS.has(k) || f[k] === g[k])
})
