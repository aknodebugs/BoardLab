// Einzelne Netze neu verlegen: ihre Bahnen und Vias lösen, neu suchen, alles andere bleibt liegen.
import type { Board } from '../model'
import { netRules } from '../rules'
import { checkLayout } from './copper'
import { refillZones } from './pour'
import { routeAll, type RouteAllOptions, type RouteAllResult } from './routeAll'

export interface RerouteResult extends RouteAllResult { /** neu verlegte Netze (das Partnernetz eines Paars ist immer dabei) */ nets: number[]; /** false: danach bliebe mehr offen als vorher, die alte Verlegung bleibt */ changed: boolean }
/** Netze lösen und neu verlegen; bliebe mehr offen als vorher, kommt die alte Platine zurück. */
export function reroute(board: Board, nets: number[], o: Omit<RouteAllOptions, 'nets'>): RerouteResult {
  const nr = netRules(board), all = [...new Set(nets.flatMap(n => nr[n]?.pair ? [n, nr[n].pair!.net] : [n]))].filter(n => n > 0), s = new Set(all), before = checkLayout(board).airwires.length
  const bare: Board = { ...board, tracks: board.tracks.filter(t => !s.has(t.net)), vias: board.vias.filter(v => !s.has(v.net) || v.stitch), edited: true }
  const r = routeAll(refillZones(bare).board, { ...o, nets: all }), after = checkLayout(r.board).airwires.length
  return after > before ? { ...r, board, open: before, nets: all, changed: false } : { ...r, nets: all, changed: true }
}
