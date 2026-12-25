// Galvanisch getrennte Seiten (Optokoppler-Eingänge, Kontakte jedes Relais für sich): Fremdes Kupfer hält auf ALLEN Lagen Abstand, nicht nur neben ihnen – auch darunter
// führt nichts durch. Umfang der Seite aus design/isolation.ts, Abstand aus ihrer Netzklasse.
import type { Board, Footprint } from '../../model'
import { isolatedSides } from '../../design/isolation'
import { netRules, rulesOf } from '../../rules'

/** Ab diesem Regelabstand (mm) gilt die Eingangsseite als bewusst getrennt; ohne solche Netzklasse bleibt alles wie bisher. Netz → Nummer der Seite */
const FROM = 1
const memo = new WeakMap<Footprint[], { rules: Board['rules']; nets: Map<number, number> }>()
export function apartNets(board: Board): Map<number, number> {
  const m = memo.get(board.footprints); if (m && m.rules === board.rules) return m.nets
  const l = isolatedSides(board), nr = l.length ? netRules(board, rulesOf(board)) : [], nets = new Map<number, number>()
  l.forEach((s, i) => { if (s.nets.every(n => (nr[n]?.clearance ?? 0) >= FROM)) for (const n of s.nets) nets.set(n, i + 1) })
  memo.set(board.footprints, { rules: board.rules, nets }); return nets
}
/** gehören die beiden Netze zu verschiedenen Seiten? */
export const apart = (s: Map<number, number>, a: number, b: number) => s.size > 0 && a > 0 && b > 0 && s.get(a) !== s.get(b)
