// Proberechnung für die Vorschläge der Kritik: Stand vor und nach den Aufrufen messen und vergleichen. Empfohlen wird nur, was nachweislich
// hilft und nichts anderes verschlechtert. Gerechnet wird in src/mcp/trial.ts mit denselben Werkzeugen, die danach auch laufen.
import type { Board } from '../model'
import { runDrc } from '../drc'
import type { CritiqueItem, Step } from './critique'
import { PART_READY } from './limits'
import { layoutQuality, type QualityKey } from './quality'

export interface BoardState {
  score: number | null; /** ungerundetes Mittel der Teilnoten ohne Deckel: Fortschritt, den die ganze Note noch nicht zeigt */ mean: number
  parts: Partial<Record<QualityKey, number>>; open: number; shorts: number; /** Regelfehler ohne offene Verbindungen */ errors: number; /** Verstöße der Anordnung, auch wenn sie nur als Warnung gelten: Überlappung, Sperrfläche, Platinenrand, Netzspannung */ overlaps: number; width: number; height: number
}
export const LABEL: Record<QualityKey, string> = { supply: 'Versorgung', decap: 'Stützkondensatoren', pairs: 'Differenzpaare', return: 'Rückstrom und Schleifen', routing: 'Leitungsführung', placement: 'Anordnung' }

const PLACE_KINDS = new Set(['overlap', 'keepout', 'outside', 'mains'])
export function boardState(b: Board): BoardState {
  const q = layoutQuality(b), d = runDrc(b), err = d.violations.filter(v => v.severity === 'error' && v.kind !== 'open'), judged = q.parts.filter(p => p.score !== null)
  return {
    score: q.score, mean: judged.reduce((s, p) => s + p.score! * p.weight, 0) / Math.max(1, judged.reduce((s, p) => s + p.weight, 0)), parts: Object.fromEntries(judged.map(p => [p.key, p.score!])),
    open: d.airwires.length, shorts: err.filter(v => v.kind === 'short').length, errors: err.length, overlaps: d.violations.filter(v => PLACE_KINDS.has(v.kind)).length, width: Math.round((b.bbox.maxX - b.bbox.minX) * 10) / 10, height: Math.round((b.bbox.maxY - b.bbox.minY) * 10) / 10
  }
}

/** hilft = empfehlen; abwägen = löst eine Sperre, kostet aber Layoutnote; hilft nicht = nicht empfehlen; offen = nicht (zu Ende) gerechnet */
export type TrialState = 'hilft' | 'abwägen' | 'hilft nicht' | 'offen'
export interface Trial { state: TrialState; fix: Step[]; /** gerechnete Wirkung in Worten */ effect: string; after?: BoardState; /** offen, weil schon diese eine Rechnung die Zeitgrenze sprengt: Noch einmal aufrufen hilft nicht */ slow?: boolean }

const change = (label: string, a: number | null | undefined, b: number | null | undefined) => `${label} ${a ?? '–'} → ${b ?? '–'}`
export const resized = (a: BoardState, b: BoardState): boolean => Math.abs(a.width - b.width) + Math.abs(a.height - b.height) > 0.05
/** Was sich geändert hat, das Wichtigste zuerst: „Note 70 → 74, Differenzpaare 35 → 60" */
export function effectText(a: BoardState, b: BoardState, part?: QualityKey): string {
  const keys = Object.keys(LABEL) as QualityKey[], moved = keys.filter(k => a.parts[k] !== undefined && b.parts[k] !== undefined && a.parts[k] !== b.parts[k]).sort((x, y) => +(y === part) - +(x === part) || Math.abs((b.parts[y] ?? 0) - (a.parts[y] ?? 0)) - Math.abs((b.parts[x] ?? 0) - (a.parts[x] ?? 0)))
  return [
    a.open !== b.open && change('offene Verbindungen', a.open, b.open), a.shorts !== b.shorts && change('Kurzschlüsse', a.shorts, b.shorts), a.errors !== b.errors && change('Regelfehler', a.errors, b.errors), a.overlaps !== b.overlaps && change('Überlappungen und Sperrabstände', a.overlaps, b.overlaps),
    (a.score !== null || b.score !== null) && (a.score === b.score ? `Note bleibt ${a.score}` : change('Note', a.score, b.score)), ...moved.slice(0, 3).map(k => change(LABEL[k], a.parts[k], b.parts[k])),
    resized(a, b) && `Platine ${a.width} × ${a.height} → ${b.width} × ${b.height} mm`.replace(/\./g, ',')
  ].filter(Boolean).join(', ')
}
/** Vergleich der Stände für einen Punkt der Kritik; solved: Die Sperre, um die es geht, ist weg */
export function compareStates(item: Pick<CritiqueItem, 'kind' | 'part'>, a: BoardState, b: BoardState, solved = false): Exclude<TrialState, 'offen'> {
  const keys = Object.keys(a.parts) as QualityKey[], lost = (a.score !== null && b.score === null) || keys.some(k => b.parts[k] === undefined || (a.parts[k]! >= PART_READY && b.parts[k]! < PART_READY))
  if (b.open > a.open || b.shorts > a.shorts || b.errors > a.errors || b.overlaps > a.overlaps) return 'hilft nicht'
  const worse = lost || (b.score ?? 0) < (a.score ?? 0), gone = item.kind === 'sperre' && (solved || b.open < a.open || b.errors < a.errors)
  if (item.kind === 'sperre') return !gone ? 'hilft nicht' : worse ? 'abwägen' : 'hilft'
  // Steigt nur die Teilnote, muss auch das Mittel aller Teile steigen: Sonst schieben zwei Vorschläge denselben Mangel hin und her
  const up = (b.score ?? 0) > (a.score ?? 0), partUp = !!item.part && (b.parts[item.part] ?? 0) > (a.parts[item.part] ?? 0) && b.mean > a.mean + 1e-6
  return !worse && (up || partUp) ? 'hilft' : 'hilft nicht'
}
