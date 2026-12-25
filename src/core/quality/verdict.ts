// Ein Urteil für Fenster und Werkzeuge: releaseState mit dem, was in der Platine selbst über den Auftrag steht (Board.design). So sagen
// Prüfung, Bestellansicht, Schrittleiste, Entwurfsdialog und die Werkzeuge auch nach Speichern und Öffnen dasselbe.
import type { Board } from '../model'
import { wishDeviations } from '../design/built'
import { releaseState, type ReleaseInput, type ReleaseState } from './release'

/** Auftrag aus der Platine: unbestätigte Annahmen und nicht Umgesetztes. Angaben des Aufrufers gehen vor. */
export function boardRelease(board: Board, o: ReleaseInput = {}): ReleaseState {
  const d = board.design; if (!d) return releaseState(board, o)
  const open = d.open.map(x => x.split(':')[0])
  return releaseState(board, {
    ...o,
    task: o.task ?? { complete: !open.length, open, text: open.length ? `Auftrag teilweise umgesetzt, offen: ${open.join(', ')}` : 'Auftrag umgesetzt, soweit erkannt' },
    ...(o.assumptions?.length || d.unseen?.length ? { assumptions: o.assumptions ?? d.unseen } : {})
  })
}

/** Annahmen des Entwurfs gelten als bestätigt */
export function confirmAssumptions(board: Board): Board {
  if (!board.design?.unseen?.length) return board
  const { unseen: _, ...design } = board.design
  return { ...board, design }
}

/** Abweichungen vom Wunsch, die der Nutzer so lassen darf */
export const wishOpen = (board: Board): string[] => (wishDeviations(board) ?? []).filter(x => x.key !== 'blind').map(x => x.text)
/** Der Nutzer will es inzwischen anders als im Wunsch: Forderung streichen, Änderung samt Begründung zu den Annahmen schreiben */
export function acceptWish(board: Board, reason: string): { board: Board; accepted: string[] } {
  const off = (wishDeviations(board) ?? []).filter(x => x.key !== 'blind'), why = reason.trim(), d = board.design
  if (!off.length || !d) throw new Error('Keine Abweichung vom Wunsch, die sich freigeben lässt.')
  if (why.length < 3) throw new Error('Ohne Begründung (reason) keine Freigabe: aufschreiben, was der Nutzer stattdessen will.')
  return { accepted: off.map(x => x.text), board: { ...board, design: { ...d, want: d.want!.filter(w => !off.some(x => x.key === w.key)), assumptions: [...d.assumptions, ...off.map(x => `Geändert gegenüber dem Wunsch: ${x.text} (${why})`)] } } }
}
