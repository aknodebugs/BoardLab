// Ein Urteil für Fenster und Werkzeuge: releaseState mit dem, was in der Platine selbst über den Auftrag steht (Board.design). So sagen
// Prüfung, Bestellansicht, Schrittleiste, Entwurfsdialog und die Werkzeuge auch nach Speichern und Öffnen dasselbe.
import type { Board } from '../model'
import { isSoft, wishDeviations } from '../design/built'
import { sameValue } from '../design/functions'
import { pointKey, releaseState, type OpenPoint, type ReleaseInput, type ReleaseState } from './release'

/** Auftrag aus der Platine: unbestätigte Annahmen und nicht Umgesetztes. Angaben des Aufrufers gehen vor. */
export function boardRelease(board: Board, o: ReleaseInput = {}): ReleaseState {
  const d = board.design; if (!d) return releaseState(board, o)
  // Bewusste Abweichungen stehen mit eigenem Satz da, nicht noch einmal als „nicht umgesetzt"; Hingenommenes gar nicht mehr
  const soft = (wishDeviations(board) ?? []).filter(isSoft), weak = soft.filter(x => x.key === 'weaker').map(x => x.text), settled = (board.settled ?? []).map(x => x.key)
  const shown = (x: string) => !weak.some(w => sameValue(w, x)) && !settled.some(w => w === pointKey(x) || sameValue(w, x))
  const all = o.task?.open ?? d.open.map(x => x.split(': ')[0]), open = all.filter(shown)
  const task = open.length === all.length ? o.task ?? { complete: !open.length, open, text: open.length ? `Auftrag teilweise umgesetzt, offen: ${open.join(', ')}` : 'Auftrag umgesetzt, soweit erkannt' }
    : { complete: !open.length, open, text: `${open.length ? `Auftrag teilweise umgesetzt, offen: ${open.join(', ')}` : 'Auftrag umgesetzt, soweit erkannt'}; bewusst anders: ${weak.join(', ') || 'mit Begründung hingenommen'}` }
  // „Heizbett: 15 A gewünscht …" als Sperre und „15 A je Lastausgang" als offener Punkt sind derselbe Sachverhalt
  const wrong = (wishDeviations(board) ?? []).filter(x => !isSoft(x) && x.key !== 'blind').map(x => x.text.replace(/^Es fehlt: /, ''))
  const covered = open.filter(x => wrong.some(w => sameValue(w, x) || w.toLowerCase().includes(pointKey(x).toLowerCase())))
  return releaseState(board, {
    ...o, task, covered,
    risks: [...weak.map(t => `Schwächer als gewünscht, vom Nutzer so gewählt: ${t}`), ...soft.filter(x => x.key === 'risk').map(x => x.text), ...(o.risks ?? [])],
    ...(o.assumptions?.length || d.unseen?.length ? { assumptions: o.assumptions ?? d.unseen } : {})
  })
}

/** Annahmen des Entwurfs gelten als bestätigt */
export function confirmAssumptions(board: Board): Board {
  if (!board.design?.unseen?.length) return board
  const { unseen: _, ...design } = board.design
  return { ...board, design }
}

const uniq = (l: string[]) => [...new Set(l)]
/** Abweichungen vom Wunsch und nicht Umgesetztes, die der Nutzer so lassen darf. points: aus dem schon gerechneten Urteil */
export function wishOpen(board: Board, points: readonly OpenPoint[] = boardRelease(board).points): string[] {
  const off = (wishDeviations(board) ?? []).filter(x => x.key !== 'blind' && x.key !== 'risk').map(x => x.text)
  return uniq([...off, ...points.filter(p => p.way === 'wish' && !off.includes(p.key)).map(p => p.text)])
}
/** Gefahren, nicht bestandene oder knappe Proben und nicht Prüfbares: Der Nutzer kann sie mit Begründung hinnehmen */
export const riskOpen = (points: readonly OpenPoint[]): string[] => uniq(points.filter(p => p.way === 'risk').map(p => p.text))
/** Punkte an der Platine als hingenommen vermerken, bei einem Entwurf auch bei den Annahmen */
const settle = (board: Board, keys: string[], reason: string, lines: string[]): Board => ({
  ...board, settled: [...(board.settled ?? []), ...uniq(keys).map(key => ({ key, reason }))], ...(board.design ? { design: { ...board.design, assumptions: [...board.design.assumptions, ...lines.map(t => `${t} (${reason})`)] } } : {})
})
/** Mit einer Abweichung ist auch der gleichbedeutende offene Punkt entschieden */
const covering = (board: Board, off: string[]): string[] => [...off.map(t => t.replace(/^Es fehlt: /, '')), ...(board.design?.open ?? []).map(pointKey).filter(k => off.some(t => sameValue(t.replace(/^Es fehlt: /, ''), k) || t.toLowerCase().includes(k.toLowerCase())))]
/** Der Nutzer will es inzwischen anders als im Wunsch: Forderung streichen, Änderung samt Begründung zu den Annahmen schreiben */
export function acceptWish(board: Board, reason: string, points: readonly OpenPoint[] = boardRelease(board).points): { board: Board; accepted: string[] } {
  const off = (wishDeviations(board) ?? []).filter(x => x.key !== 'blind' && x.key !== 'risk'), why = reason.trim(), d = board.design, list = wishOpen(board, points)
  if (!list.length || !d) throw new Error('Keine Abweichung vom Wunsch, die sich freigeben lässt.')
  if (why.length < 3) throw new Error('Ohne Begründung (reason) keine Freigabe: aufschreiben, was der Nutzer stattdessen will.')
  const rest: Board = { ...board, design: { ...d, want: d.want?.filter(w => !off.some(x => x.key === w.key)) } }
  return { accepted: list, board: settle(rest, [...covering(board, off.map(x => x.text)), ...points.filter(p => p.way === 'wish').map(p => p.key)], why, list.map(t => `Geändert gegenüber dem Wunsch: ${t}`)) }
}
/** Gefahren bewusst hinnehmen: Sie stehen danach mit der Begründung an der Platine. Sperren und Abweichungen vom Wunsch bleiben. */
export function acceptRisk(board: Board, reason: string, points: readonly OpenPoint[] = boardRelease(board).points): { board: Board; accepted: string[] } {
  const list = riskOpen(points), why = reason.trim()
  if (!list.length) throw new Error('Kein Risiko offen, das sich hinnehmen lässt.')
  if (why.length < 3) throw new Error('Ohne Begründung (reason) keine Freigabe: aufschreiben, warum der Nutzer das hinnimmt oder wie es außen gelöst ist.')
  return { accepted: list, board: settle(board, points.filter(p => p.way === 'risk').map(p => p.key), why, list.map(t => `Hingenommen: ${t}`)) }
}
