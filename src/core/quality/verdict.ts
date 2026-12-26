// Ein Urteil für Fenster und Werkzeuge: releaseState mit dem, was in der Platine selbst über den Auftrag steht (Board.design). So sagen
// Prüfung, Bestellansicht, Schrittleiste, Entwurfsdialog und die Werkzeuge auch nach Speichern und Öffnen dasselbe.
import type { Board } from '../model'
import { isSoft, wishDeviations } from '../design/built'
import { sameValue } from '../design/functions'
import { probeWaived, releaseState, stressLabel, type ReleaseInput, type ReleaseState } from './release'
import { stressTest } from './stress'

/** Auftrag aus der Platine: unbestätigte Annahmen und nicht Umgesetztes. Angaben des Aufrufers gehen vor. */
export function boardRelease(board: Board, o: ReleaseInput = {}): ReleaseState {
  const d = board.design; if (!d) return releaseState(board, o)
  // Bewusste Abweichungen stehen mit eigenem Satz da, nicht noch einmal als „nicht umgesetzt"; Hingenommenes gar nicht mehr
  const soft = (wishDeviations(board) ?? []).filter(isSoft), weak = soft.filter(x => x.key === 'weaker').map(x => x.text), settled = d.settled ?? []
  const shown = (x: string) => !weak.some(w => sameValue(w, x)) && !settled.some(w => x.startsWith(w) || sameValue(w, x))
  const all = o.task?.open ?? d.open.map(x => x.split(':')[0]), open = all.filter(shown)
  const task = open.length === all.length ? o.task ?? { complete: !open.length, open, text: open.length ? `Auftrag teilweise umgesetzt, offen: ${open.join(', ')}` : 'Auftrag umgesetzt, soweit erkannt' }
    : { complete: !open.length, open, text: `${open.length ? `Auftrag teilweise umgesetzt, offen: ${open.join(', ')}` : 'Auftrag umgesetzt, soweit erkannt'}; bewusst anders: ${weak.join(', ') || 'mit Begründung hingenommen'}` }
  return releaseState(board, {
    ...o, task, settled,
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

/** Abweichungen vom Wunsch, die der Nutzer so lassen darf */
export const wishOpen = (board: Board): string[] => (wishDeviations(board) ?? []).filter(x => x.key !== 'blind' && x.key !== 'risk').map(x => x.text)
/** Gefahren aus dem Plan und nicht bestandene Belastungsproben, die der Nutzer mit Begründung hinnehmen kann */
export function riskOpen(board: Board): string[] {
  const d = board.design; if (!d) return []
  let probes: string[] = []; try { probes = stressTest(board).probes.filter(p => p.state === 'hält nicht' && !probeWaived(board, p)).map(p => stressLabel(p.title)) } catch { /* steht als nicht geprüft im Urteil */ }
  return [...(wishDeviations(board) ?? []).filter(x => x.key === 'risk').map(x => x.text), ...probes.filter(t => !d.settled?.includes(t))]
}
/** Der Nutzer will es inzwischen anders als im Wunsch: Forderung streichen, Änderung samt Begründung zu den Annahmen schreiben */
export function acceptWish(board: Board, reason: string): { board: Board; accepted: string[] } {
  const off = (wishDeviations(board) ?? []).filter(x => x.key !== 'blind' && x.key !== 'risk'), why = reason.trim(), d = board.design
  if (!off.length || !d) throw new Error('Keine Abweichung vom Wunsch, die sich freigeben lässt.')
  if (why.length < 3) throw new Error('Ohne Begründung (reason) keine Freigabe: aufschreiben, was der Nutzer stattdessen will.')
  const settled = [...(d.settled ?? []), ...off.filter(x => x.key === 'weaker').map(x => x.text)]
  return { accepted: off.map(x => x.text), board: { ...board, design: { ...d, want: d.want!.filter(w => !off.some(x => x.key === w.key)), assumptions: [...d.assumptions, ...off.map(x => `Geändert gegenüber dem Wunsch: ${x.text} (${why})`)], ...(settled.length ? { settled } : {}) } } }
}
/** Gefahren bewusst hinnehmen: Sie stehen danach mit der Begründung bei den Annahmen. Sperren und Abweichungen vom Wunsch bleiben. */
export function acceptRisk(board: Board, reason: string): { board: Board; accepted: string[] } {
  const list = riskOpen(board), why = reason.trim(), d = board.design
  if (!list.length || !d) throw new Error('Kein Risiko offen, das sich hinnehmen lässt.')
  if (why.length < 3) throw new Error('Ohne Begründung (reason) keine Freigabe: aufschreiben, warum der Nutzer das hinnimmt oder wie es außen gelöst ist.')
  return { accepted: list, board: { ...board, design: { ...d, want: d.want?.filter(w => w.key !== 'risk'), settled: [...(d.settled ?? []), ...list], assumptions: [...d.assumptions, ...list.map(t => `Hingenommen: ${t} (${why})`)] } } }
}
