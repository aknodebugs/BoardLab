// Harte Sperren einer verlegten Platine, wie sie die Bewertung (score.ts) sieht – für die Auswahl der Varianten – und die Nachbesserung
// einer Leistungsfläche, die von fremden Bahnen eingeschnürt ist.
import type { Board, Cutout, Vec2 } from '../model'
import { trackLoads } from '../current/ampacity'
import { runDrc } from '../drc'
import { refillZones } from '../edit/pour'
import { distToSegment } from '../geom'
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

/**
 * Eingeschnürte Leistungsfläche frei machen: Fremde Bahnen im Umkreis der engsten Stelle kommen weg, die Stelle wird für Bahnen gesperrt,
 * die betroffenen Netze werden neu verlegt (route). Zurück kommt nur ein Stand mit weniger Sperren, sonst null.
 */
export function widenPath(board: Board, route: (b: Board, nets: number[]) => Board): Board | null {
  const before = blockedBy(board); let best = before.hard, out: Board | null = null
  for (const p of before.paths.filter(p => p.at && p.layer.endsWith('.Cu')).slice(0, 2)) {
    const at = p.at as Vec2, own = board.nets.indexOf(p.net), r = p.need + 1.2
    const near = new Set(board.tracks.filter(t => t.layer === p.layer && t.net > 0 && t.net !== own && distToSegment(at, t.a, t.b) < r).map(t => t.net))
    if (!near.size || near.size > 6) continue
    const half = p.need / 2 + 0.6, lane: Cutout = { layer: p.layer, poly: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => ({ x: at.x + x * half, y: at.y + y * half })), keepout: true, bans: ['track', 'via'] }
    const free = refillZones({ ...board, tracks: board.tracks.filter(t => !near.has(t.net)), vias: board.vias.filter(v => !near.has(v.net)), pourCutouts: [...(board.pourCutouts ?? []), lane] }).board
    const n = route(free, [...near]), h = blockedBy(n).hard
    if (h < best) { best = h; out = n }
  }
  return out
}
