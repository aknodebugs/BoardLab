// Differenzpaare nach dem Verlegen in Worten: Der Plan nennt Breite und Spalt, die das Paar haben soll; was gilt, sagt die gebaute
// Bahn. Gerechnet wird mit derselben Übersicht wie in „Ansicht" und „Elektrik", damit nirgends eine andere Zahl steht.
import type { Board } from '../model'
import type { PairPlan } from '../edit/route/pair'
import { netElectrics, PAIR_RUN, type PairElectrics } from './overview'

const de = (v: number, n = 2) => String(+v.toFixed(n)).replace('.', ',')
export function builtPair(p: PairElectrics | undefined): string {
  if (!p) return ''
  if (!p.z) return `Wie gebaut: keine Impedanz zu nennen. ${p.why}`
  const { ohm, w, gap, share } = p.z, part = `${de(share * 100, 0)} %`
  return share < PAIR_RUN ? `Wie gebaut: läuft nicht als Paar, nur ${part} des Wegs liegen gleichmäßig nebeneinander, dort mit ${de(gap)} mm Abstand (rund ${de(ohm, 0)} Ω).`
    : `Wie gebaut: rund ${de(ohm, 0)} Ω auf ${part} des Wegs (${de(w)} mm Bahn, ${de(gap)} mm Abstand).`
}
/** Je geplantem Paar ein Hinweis; ohne Leiterbahnen nur der Plan */
export function pairNotes(board: Board, plans: readonly PairPlan[]): string[] {
  if (!plans.length || !board.tracks.length) return plans.map(p => p.note)
  const nets = new Set(plans.flatMap(p => [p.pair.p, p.pair.n]).map(n => board.nets.findIndex(x => x.replace(/^\//, '') === n.replace(/^\//, ''))).filter(n => n > 0))
  const built = netElectrics(board, { nets, targets: board.pairTargets }).pairs
  return plans.map(p => [p.note, builtPair(built.find(x => x.name === p.pair.name))].filter(Boolean).join(' '))
}
