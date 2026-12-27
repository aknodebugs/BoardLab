// Zwei Netze als Differenzpaar eintragen (Rechtsklick, Seitenleiste): Rolle und Schnittstelle aus den Namen, wenn sie dazu passen
import type { Board } from '../model'
import { isGround } from '../netNames'
import { rulesOf, type DiffPair } from '../rules'
import { setDiffPair, suggestPairs } from './lengths'

const up = (s: string) => s.replace(/^\//, '').toUpperCase()
/** Paar, zu dem das Netz schon gehört */
export const pairOfNet = (board: Board, net: string): DiffPair | undefined => rulesOf(board).diffPairs?.find(p => up(p.p) === up(net) || up(p.n) === up(net))

/** Paar aus zwei Netzen; null, wenn es dasselbe Netz ist, eins Masse ist oder eins schon vergeben */
export function pairFrom(board: Board, a: string, b: string): DiffPair | null {
  if (!a || !b || up(a) === up(b) || isGround(a) || isGround(b) || pairOfNet(board, a) || pairOfNet(board, b)) return null
  const rules = rulesOf(board), known = suggestPairs(board, rules).find(p => [p.p, p.n].every(n => up(n) === up(a) || up(n) === up(b)))
  const [x, y] = [a, b].map(s => s.replace(/^\//, ''))
  return known ?? { name: `${x} / ${y}`, p: x, n: y, gap: Math.max(0.15, rules.clearance) }
}
/** Am Namen erkannter Partner eines Netzes, solange das Paar nicht eingetragen ist */
export const partnerOf = (board: Board, net: string): DiffPair | null => net && !pairOfNet(board, net) ? suggestPairs(board, rulesOf(board)).find(p => up(p.p) === up(net) || up(p.n) === up(net)) ?? null : null
export const addPair = (board: Board, p: DiffPair): Board => ({ ...board, rules: setDiffPair(rulesOf(board), p) })
