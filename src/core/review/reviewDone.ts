// Hat eine KI den jetzigen Stand geprüft? Ohne das heißt keine Platine „bestellfertig" (quality/release.ts). Gezählt werden die Antworten aus
// review_board: Jede Zeile braucht ein Urteil mit brauchbarer Begründung, jeder Fund seine Gegenprobe. Ein Urteil gilt nur für den Abdruck seiner Stelle,
// nach einer Änderung an der Schaltung ist darum nur das Betroffene nachzuprüfen (guided.ts). Kupfer und Lage prüft BoardLab selbst, sie machen die Urteile meist nicht ungültig. Wie gut eine KI urteilt, kann BoardLab nicht feststellen.
import { BoardMemo } from '../memo'
import type { Board } from '../model'
import { countsAsAnswer, emptyReview, progress, reviewPlan, type LineAt } from './boardSteps'
import { FOUND, inertParts, twins } from './guided'

export const AI_REVIEW = 'KI-Prüfung'
export interface ReviewCheck {
  state: 'fehlt' | 'teilweise' | 'fertig'
  total: number; done: number
  /** Blöcke, in denen etwas fehlt */ open: string[]
  /** davon schon einmal beurteilt und seitdem geändert */ changed: boolean
  /** Schritte, deren Antworten noch nicht zählen */ steps: string[]
  /** nichts ist ganz offen, aber dieser Schritt enthält Antworten, die nicht zählen */ redo?: string
  /** Gegenproben ohne Antwort */ checks: number
  /** Name laut KI oder Programm, nie nachgeprüft */ by: string[]
  text: string
  /** so lässt sich gar nicht prüfen, erst die Platine ändern */ blocked?: boolean
  /** was als Nächstes zu tun ist, damit die Prüfung als abgeschlossen zählt; leer, wenn sie es ist */ way: string
}
/** Was die KI-Prüfung nach einer Änderung noch wert ist, ohne mehr zu versprechen */
export const AI_SCOPE = 'Änderst du die Schaltung, sind die betroffenen Stellen neu zu prüfen. Bahnbreite, Flächen, Vias und Lage prüft BoardLab selbst mit seinen Regeln; die KI-Prüfung bleibt dabei meist gültig.'
export const AI_ADVICE = 'Ein starkes, aktuelles Modell nehmen. BoardLab sieht nur den gemeldeten Namen und kann nicht feststellen, wie gut eine KI ist.'
const some = (l: readonly string[], n = 6) => l.slice(0, n).join(', ') + (l.length > n ? ` und ${l.length - n} weitere` : ''), NAMES: Record<string, string> = { Uebrige: 'übrige Teile', Anschluesse: 'Stecker', Schienen: 'Kondensatoren an den Versorgungen' }, blockOf = (l: LineAt) => { const id = l.line.point.id.split('.')[0]; return NAMES[id] ?? id }
const memo = new BoardMemo<ReviewCheck>()
export function reviewCheck(board: Board): ReviewCheck {
  const had = memo.get(board); if (had) return had
  const by = [...new Set((board.judged ?? []).flatMap(j => j.by ?? []))], none = { total: 0, done: 0, open: [], changed: false, steps: [], checks: 0, by }
  const missing = { ...none, state: 'fehlt' as const, text: `${AI_REVIEW} fehlt: Noch nicht von einer KI geprüft`, way: 'review_board ohne Angaben legt Zeile für Zeile vor.' }, nothing = { ...none, state: 'fehlt' as const, text: `${AI_REVIEW} nicht möglich: Es gibt keine Teile mit elektrischer Funktion, also nichts zu prüfen`, way: 'Erst Bauteile und Netze anlegen, dann review_board ohne Angaben.' }
  // Zwei Bausteine mit demselben Bezeichner teilen sich ihre Fragen, die Prüfung käme nie ans Ende
  const seen = new Set<string>(), double = board.footprints.some(f => f.ref && (seen.has(f.ref) || !seen.add(f.ref))) ? twins(board) : []
  if (double.length) return memo.set(board, { ...none, state: 'fehlt', text: `${AI_REVIEW} nicht möglich: Bezeichner ${some(double)} doppelt vergeben`, blocked: true, way: 'Zuerst jedem Baustein einen eigenen Bezeichner geben (renumber_refs oder im Schaltplan), dann review_board ohne Angaben.' })
  // Ohne ein einziges Urteil muss niemand die Zeilen rechnen, außer es sieht nach einer Platine ohne Schaltung aus
  const bare = () => inertParts(board).size === board.footprints.length
  if (!board.judged?.length) return memo.set(board, bare() && !progress(board).total ? nothing : missing)
  const plan = reviewPlan(board), p = progress(board, plan), weak = p.done.filter(l => l.had && !countsAsAnswer(l.had)), again = [...p.again, ...p.stuck]
  const left = [...p.open, ...weak], done = p.total - left.length, open = [...new Set([...left, ...again.filter(l => !l.line.point.id.startsWith(FOUND))].map(blockOf))], idle = !left.length && p.total > 0 && !p.done.some(l => l.whole ? l.whole.verdict !== 'nicht beurteilbar' : l.had!.state !== 'unklar') || !!emptyReview(p)
  const known = new Set(board.judged.filter(j => !j.id.startsWith(FOUND)).map(j => j.id)), changed = p.open.some(l => known.has(l.line.point.id)), steps = [...new Set([...left, ...(idle ? p.done : [])].map(l => l.step.id))]
  const state = !p.total || !done && !again.length ? 'fehlt' : left.length || again.length || idle ? 'teilweise' : 'fertig'
  if (!p.total && !again.length) return memo.set(board, { ...nothing, by })
  const redo = !p.open.length && steps.length ? steps[0] : undefined, way = state === 'fertig' ? '' : state === 'fehlt' ? missing.way : [p.open.length ? 'review_board ohne Angaben legt die offenen Zeilen vor.' : '', weak.length && redo ? `Zeilen ohne brauchbare Begründung neu beantworten: review_board {"step": "${redo}"}.` : '', again.length ? 'review_board ohne Angaben legt die offene Gegenprobe vor: Fehler oder Risiko mit Begründung = der Fund bleibt, ok mit source = doch in Ordnung. „unklar" lässt sie offen; withdraw mit place und why nimmt den Fund zurück.' : '',
    idle && !weak.length && redo ? `Zu viel ist nur „unklar". Was fehlt, den Nutzer fragen oder im Datenblatt nachsehen, dann die Zeilen neu beantworten: review_board {"step": "${redo}"}.` : ''].filter(Boolean).join(' ')
  const text = state === 'fehlt' ? `${AI_REVIEW} fehlt: Noch nicht von einer KI geprüft` : state === 'fertig' ? `${AI_REVIEW} abgeschlossen: ${p.total} Zeilen beurteilt von ${by.length ? some(by) : 'einer KI ohne Namen'}`
    : `${AI_REVIEW} nicht vollständig: ${[left.length ? `${left.length} von ${p.total} Zeilen ${changed ? 'nach einer Änderung nachzuprüfen oder offen' : 'offen'} (${some(open)})` : '', again.length ? `${again.length} ${again.length === 1 ? 'Gegenprobe' : 'Gegenproben'} nicht beantwortet` : '', idle ? 'fast alles nur mit „unklar" beantwortet' : ''].filter(Boolean).join(', ')}`
  return memo.set(board, { state, ...(redo ? { redo } : {}), total: p.total, done, open, changed, steps, checks: again.length, by, text, way })
}
/** Auftrag zum Kopieren für eine KI, die mit BoardLab verbunden ist */
export const reviewOrder = (name: string): string => `Prüfe die Platine „${name.replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 80) || 'ohne Namen'}“. Sie ist in BoardLab offen (open_boardlab verbindet dich damit).
Rufe review_board ohne Angaben auf und beantworte jeden Schritt Zeile für Zeile: die Schaltung mit dem Datenblatt vergleichen, Werte nachrechnen, jede Antwort kurz begründen. Nichts raten; was sich nicht klären lässt, ist „unklar“ mit dem Grund. Beantworte zum Schluss die Gegenprobe, bis BoardLab „Fertig“ meldet.
Danach release_check aufrufen und mir das Urteil, alle Funde und alles Offene nennen. Ändere nichts an der Platine, ohne mich zu fragen.`
/** Zeile für Berichte und Freigabe: wer geprüft hat, oder deutlich, dass es niemand getan hat */
export const aiLine = (b: Board): string => { const c = reviewCheck(b); return c.state === 'fertig' ? `${c.text} (Name so gemeldet, nicht nachgeprüft)` : `${c.text}. Diese Platine ist nicht bestellfertig` }
export const aiMarkdown = (b: Board): string => { const c = reviewCheck(b); return `## ${AI_REVIEW}\n\n${c.state === 'fertig' ? `${aiLine(b)}.` : `**${aiLine(b)}.**`}` }
