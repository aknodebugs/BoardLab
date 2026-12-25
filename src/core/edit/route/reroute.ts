// Einzelne Netze neu verlegen: ihre Bahnen und Vias lösen, neu suchen, alles andere bleibt liegen.
import type { Board } from '../../model'
import { netRules } from '../../rules'
import { checkLayout } from '../copper'
import { removePour } from '../edit'
import { refillZones } from '../pour'
import { routeAll, type RouteAllOptions, type RouteAllResult } from '../routeAll'

/** Bahnen und Vias dieser Netze entfernen (gesetzte Verbindungs-Vias der Flächen bleiben) */
export function unroute(board: Board, nets: Iterable<number>): Board {
  // Vias der doppelt geführten Versorgung gehören zu ihrer Fläche und gehen mit ihr
  const s = new Set(nets), plate = new Set((board.pours ?? []).filter(p => p.trunk).map(p => p.net))
  for (let i = (board.pours ?? []).length - 1; i >= 0; i--) if (board.pours![i].trunk && s.has(board.pours![i].net)) board = removePour(board, i)
  return { ...board, tracks: board.tracks.filter(t => !s.has(t.net) || !board.copperLayers.includes(t.layer)), vias: board.vias.filter(v => !s.has(v.net) || (v.stitch && !plate.has(v.net))), edited: true }
}

export interface RerouteResult extends RouteAllResult { /** neu verlegte Netze (das Partnernetz eines Paars ist immer dabei) */ nets: number[]; /** false: Neu verlegt bliebe mehr offen als vorher, die alte Verlegung bleibt */ changed: boolean }

/**
 * Netze lösen und neu verlegen. Fremde Bahnen und Vias bleiben, wie sie sind; nur eine Fläche, die durch die neuen Bahnen
 * zerfiele, bekommt zusätzliche Verbindungen. Bliebe danach mehr offen als vorher, kommt die alte Platine zurück.
 */
export function reroute(board: Board, nets: number[], o: Omit<RouteAllOptions, 'nets'>): RerouteResult {
  const nr = netRules(board), all = [...new Set(nets.flatMap(n => nr[n]?.pair ? [n, nr[n].pair!.net] : [n]))].filter(n => n > 0), before = checkLayout(board).airwires.length
  const r = routeAll(refillZones(unroute(board, all)).board, { ...o, nets: all }), after = checkLayout(r.board).airwires.length
  return after > before ? { ...r, board, open: before, nets: all, changed: false } : { ...r, nets: all, changed: true }
}
