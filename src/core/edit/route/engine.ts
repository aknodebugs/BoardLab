// Ablauf des neuen Verlegens: Flächennetze anbinden → alle übrigen Netze verhandeln → Enden und Breiten aufräumen.
// Füllen, Inseln und der Rückfall auf den bisherigen Router bleiben in routeAll.ts.
import type { Board, Track } from '../../model'
import { neckWidth } from '../neck'
import { rulesOf } from '../../rules'
import { netInfo } from '../../quality/common'
import { negotiate, type NegNet } from './negotiate'
import { alignPads, evenWidths, pruneLoose } from './tidy'

export interface EngineOptions {
  nets: number[]
  width: (n: number) => number
  via: { d: number; drill: number }
  viaFor?: (n: number) => { d: number; drill: number } | undefined
  layerFirst?: (n: number) => boolean
  ms: number
  shouldStop?: () => boolean
  onStep?: (label: string) => void
  onBoard?: (b: Board) => void
  /** Pads der Flächennetze anbinden (nach den Paaren, vor allem anderen) */
  fan: (b: Board) => Board
}
/** Wunschbreite der Versorgung und nächste Breiten für Signale, wo Platz ist (mm, Richtwerte) */
export const RAIL_WISH = 0.5
const SIGNAL_STEPS = [0.2]

export function routeNegotiated(board: Board, o: EngineOptions): { board: Board; left: number[]; stopped: boolean } {
  const rules = rulesOf(board), rails = netInfo(board).rails
  let b = board
  o.onStep?.('Pads an Flächen anbinden'); b = o.fan(b); o.onBoard?.(b)
  const minPad = new Map<number, number>()
  for (const f of b.footprints) for (const p of f.pads) if (p.net > 0 && p.type !== 'np_thru') minPad.set(p.net, Math.min(minPad.get(p.net) ?? Infinity, p.size.x, p.size.y))
  const spec = (n: number): NegNet => {
    const R = o.width(n), w = rails.has(n) ? Math.max(R, RAIL_WISH) : R
    // schmalste Breite: so viel, wie das kleinste Pad als Hals verträgt, höchstens 0,25 mm
    const wn = Math.min(w, Math.max(rules.trackWidth, neckWidth(b, Math.min(R, 0.25), { min: minPad.get(n) ?? 1 })))
    return { net: n, w, wn, via: o.viaFor?.(n) ?? o.via, narrow: R > wn + 1e-6 ? 4 : 1.2, viaFactor: o.layerFirst?.(n) ? 5 : w > 0.45 ? 1.5 : 1 }
  }
  const before = new Set<Track>(b.tracks), r = negotiate(b, {
    nets: o.nets.map(spec), ms: o.ms, shouldStop: o.shouldStop, onBoard: o.onBoard,
    onRound: (k, c, ph) => o.onStep?.(ph === 'verhandeln' ? `Wege verhandeln, Runde ${k}, ${c} im Konflikt` : 'Wege nachbessern')
  })
  b = r.board
  const pitch = Math.max(0.1, Math.sqrt((b.bbox.maxX - b.bbox.minX) * (b.bbox.maxY - b.bbox.minY) / 1.4e6))
  const al = alignPads(b, new Set(b.tracks.filter(t => !before.has(t))), pitch * 0.5 + 0.005)
  b = evenWidths(al.board, al.fresh, o.width, SIGNAL_STEPS)
  b = pruneLoose(b, new Set(o.nets))
  return { board: b, left: r.left, stopped: r.stopped }
}
