// Galvanisch getrennte Eingangsseite (Optokoppler): Fremdes Kupfer hält auf ALLEN Lagen Abstand, nicht nur neben ihr – auch darunter
// führt nichts durch. Umfang der Seite aus design/isolation.ts, Abstand aus ihrer Netzklasse.
import type { Board, Footprint } from '../../model'
import { isolatedNets } from '../../design/isolation'
import { netRules, rulesOf } from '../../rules'

/** Ab diesem Regelabstand (mm) gilt die Eingangsseite als bewusst getrennt; ohne solche Netzklasse bleibt alles wie bisher */
const FROM = 1
const memo = new WeakMap<Footprint[], { rules: Board['rules']; nets: Set<number> }>()
export function apartNets(board: Board): Set<number> {
  const m = memo.get(board.footprints); if (m && m.rules === board.rules) return m.nets
  const l = isolatedNets(board), nr = l.length ? netRules(board, rulesOf(board)) : [], nets = new Set(l.length && l.every(n => (nr[n]?.clearance ?? 0) >= FROM) ? l : [])
  memo.set(board.footprints, { rules: board.rules, nets }); return nets
}
/** gehört genau eines der beiden Netze zur getrennten Seite? */
export const apart = (s: Set<number>, a: number, b: number) => s.size > 0 && a > 0 && b > 0 && s.has(a) !== s.has(b)
