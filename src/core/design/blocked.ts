// Harte Sperren einer verlegten Platine, wie sie die Bewertung (score.ts) sieht – für die Auswahl der Varianten.
import type { Board } from '../model'
import { trackLoads } from '../current/ampacity'
import { runDrc } from '../drc'
import { findPowerStage, powerPaths, type PowerPath } from './powerStage'
import { inLine, stageFlow } from './spreadPaths'

export interface Blocked { open: number; errors: number; /** zu schmale Strompfade */ paths: PowerPath[]; /** Netze ab 1 A, deren Vias den Strom nicht tragen */ vias: number; /** gewichtet: eine offene Verbindung zählt doppelt */ hard: number }
export function blockedBy(board: Board): Blocked {
  const bad = runDrc(board).violations.filter(v => v.severity === 'error'), open = bad.filter(v => v.kind === 'open').length, errors = bad.length - open
  const stage = board.pours?.some(p => p.firm) ? findPowerStage(board) : null, flow = open ? null : stageFlow(board)
  const paths = !stage || open ? [] : (flow?.r?.paths ?? (inLine(board, stage) ? powerPaths(board, stage) : [])).filter(p => !p.ok)
  const vias = open ? 0 : trackLoads(board, 10, undefined, flow?.flows).filter(l => l.weakVias.length && !(l.area && !l.flow) && l.current >= 1).length
  return { open, errors, paths, vias, hard: 2 * open + errors + paths.length + vias }
}
