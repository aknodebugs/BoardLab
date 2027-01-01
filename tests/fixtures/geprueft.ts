// Die Platine, wie sie nach einer abgeschlossenen Prüfung durch eine KI aussieht: jede Zeile mit „ok" und Begründung beantwortet, über denselben Weg wie review_board.
// Für Prüfungen, die „bestellfertig" erwarten und denen es um etwas anderes geht als die KI-Prüfung.
import type { Board } from '../../src/core/model'
import { answer, linesOf, reviewPlan } from '../../src/core/review/boardSteps'
import { reviewCheck } from '../../src/core/review/reviewDone'

export function geprueft(b: Board, model = 'Testmodell'): Board {
  const tries = new Map<string, number>()
  for (let i = 0; i < 400; i++) {
    const open = linesOf(b).filter(l => !l.line.gap && !l.had && !l.whole); if (!open.length) break
    const step = open[0].step.id; b = answer(b, step, open.filter(l => l.step.id === step).map(l => ({ line: l.z, state: 'ok' as const, why: 'mit der üblichen Beschaltung verglichen, passt' })), { model, tries }).board
  }
  const c = reviewCheck(b); if (reviewPlan(b).steps.length && c.state !== 'fertig') throw new Error(`Prüfung nicht abgeschlossen: ${c.text}`)
  return b
}
