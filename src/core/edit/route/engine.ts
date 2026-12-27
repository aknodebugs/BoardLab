// Ablauf des neuen Verlegens: Flächennetze anbinden → alle übrigen Netze verhandeln → Enden und Breiten aufräumen.
// Füllen, Inseln und der Rückfall auf den bisherigen Router bleiben in routeAll.ts.
import { COST, WISH_EXTRA } from './costs'
import type { Effort } from './effort'
import { neckSegments } from '../../drc'
import type { Board, Track, Via } from '../../model'
import { neckWidth } from '../neck'
import { padsToFan } from '../pathfind'
import { rulesOf } from '../../rules'
import { netInfo } from '../../quality/common'
import { negotiate, type NegNet } from './negotiate'
import { routePairs } from './pair'
import { rfNets, rfWish } from './rf'
import { alignPads, coolVias, dropBad, evenWidths, pruneLoose, wideRails } from './tidy'

export interface EngineOptions {
  nets: number[]
  width: (n: number) => number
  /** Mindestbreite der Netzklasse */
  minWidth: (n: number) => number
  via: { d: number; drill: number }
  viaFor?: (n: number) => { d: number; drill: number } | undefined
  layerFirst?: (n: number) => boolean
  work: number; effort?: Effort
  shouldStop?: () => boolean
  onStep?: (label: string) => void
  onBoard?: (b: Board) => void
  /** beim ersten Verlegen jedes Netzes */
  onNet?: (net: number) => void
  /** Netze mit nur örtlicher Fläche */
  local?: Set<number>
  /** Rastermaß (mm) und ob Differenzpaare als Paar geführt werden – für weitere Versuche */
  pitch?: number; pairs?: boolean
  /** Gewicht der weichen Aufpreise (negotiate.ts) */
  soft?: number
  /** nirgends schmaler als die Mindestbreite der Netzklasse, auch nicht als Hals am Pad */
  strict?: boolean
  /** Netze mit Fläche, deren Pads je ein Via zur Fläche brauchen */
  planes: number[]
}
/** Wunschbreite der Versorgung und nächste Breiten für Signale, wo Platz ist (mm, Richtwerte) */
export const RAIL_WISH = 0.5
const SIGNAL_STEPS = [0.2]

export function routeNegotiated(board: Board, o: EngineOptions): { board: Board; left: number[]; stopped: boolean; fan: number } {
  // Abgriffe an einer Leistungsfläche tragen den Strom nicht: dort keine breitere Bahn als verlangt
  const rules = rulesOf(board), firm = new Set((board.pours ?? []).filter(p => p.firm && !p.trunk).map(p => p.net)), rails = new Set([...netInfo(board).rails].filter(n => !firm.has(n)))
  const rf = rfNets(board)
  let b = board; const had = new Set(board.tracks)
  o.onStep?.('Differenzpaare verlegen')
  if (o.pairs !== false) { b = routePairs(b, { nets: o.nets, via: o.via, effort: o.effort, shouldStop: o.shouldStop }).board; o.onBoard?.(b) }
  b = coolVias(b, o.planes, o.via)
  const minPad = new Map<number, number>()
  for (const f of b.footprints) for (const p of f.pads) if (p.net > 0 && p.type !== 'np_thru') minPad.set(p.net, Math.min(minPad.get(p.net) ?? Infinity, p.size.x, p.size.y))
  const spec = (n: number): NegNet => {
    const R = o.width(n), w = rails.has(n) ? Math.max(R, RAIL_WISH) : R
    // schmalste Breite: so viel, wie das kleinste Pad als Hals verträgt, höchstens 0,25 mm
    const wn = Math.min(w, Math.max(rules.trackWidth, o.strict ? o.minWidth(n) : 0, neckWidth(b, Math.min(R, Math.max(0.25, Math.min(o.minWidth(n), 0.4))), { min: minPad.get(n) ?? 1 })))
    // unter der Mindestbreite der Netzklasse nur als Hals am Pad, unter der Sollbreite nur an Engstellen
    return { net: n, w, wn, via: o.viaFor?.(n) ?? o.via, narrow: o.minWidth(n) > wn + 1e-6 ? 8 : R > wn + 1e-6 ? 4 : 1.2, viaFactor: o.layerFirst?.(n) ? COST.heavyVia : w > 0.45 ? 1.5 : 1, noFill: o.local?.has(n), ...(rf.has(n) ? { apart: Math.max(WISH_EXTRA, rfWish(R, rules.clearance)) } : {}) }
  }
  const planes = o.planes.map((n): NegNet => {
    const plane = padsToFan(b, n).map(x => ({ at: x.pad.at, layer: x.layer })), w = Math.min(Math.max(o.width(n), 0.3), 0.4)
    return { net: n, w, wn: Math.min(w, Math.max(rules.trackWidth, neckWidth(b, w, { min: minPad.get(n) ?? 1 }))), via: o.via, narrow: 0.6, plane, fill: (b.pours ?? []).filter(p => p.net === n && !p.firm).map(p => ({ layer: p.layer, outline: p.outline })) }
  }).filter(x => x.plane!.length || x.fill!.length)
  const before = new Set<Track>(b.tracks), beforeV = new Set<Via>(b.vias), r = negotiate(b, {
    nets: [...planes, ...o.nets.map(spec)], pitch: o.pitch, soft: o.soft, work: o.work, effort: o.effort, shouldStop: o.shouldStop, onBoard: o.onBoard, onNet: o.onNet,
    onRound: (k, c, ph) => o.onStep?.(ph === 'verhandeln' ? `Wege verhandeln, Runde ${k}, ${c} im Konflikt` : 'Wege nachbessern')
  })
  b = r.board
  const pitch = Math.max(o.pitch ?? 0.1, Math.sqrt((b.bbox.maxX - b.bbox.minX) * (b.bbox.maxY - b.bbox.minY) / 1.4e6))
  const al = alignPads(b, new Set(b.tracks.filter(t => !before.has(t))), pitch * 0.5 + 0.005)
  b = evenWidths(al.board, al.fresh, o.width, SIGNAL_STEPS)
  b = wideRails(b, new Set(b.tracks.filter(t => !had.has(t) && rails.has(t.net))))
  // unter der Klassenbreite ist nur der Hals am Pad erlaubt (wie in der Regelprüfung); längere schmale Stücke bleiben offen
  const isThin = (t: Track) => !before.has(t) && t.w < o.minWidth(t.net) - 1e-6, necksOf = (x: Board) => neckSegments(x, rules.trackWidth, t => o.minWidth(t.net))
  let necks = necksOf(b)
  // ein Stück zwischen zwei Pads besteht aus zwei Hälsen: an der Stelle teilen, bis zu der beide reichen
  for (const t of b.tracks.filter((t, i) => isThin(t) && !necks.has(i))) for (const k of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
    const m = { x: t.a.x + (t.b.x - t.a.x) * k, y: t.a.y + (t.b.y - t.a.y) * k }, two = [{ ...t, b: m }, { ...t, a: m }], x: Board = { ...b, tracks: b.tracks.flatMap(q => q === t ? two : [q]) }, nx = necksOf(x)
    if (two.every(q => nx.has(x.tracks.indexOf(q)))) { b = x; necks = nx; break }
  }
  const thin = new Set(b.tracks.filter((t, i) => isThin(t) && !necks.has(i)))
  if (thin.size) b = { ...b, tracks: b.tracks.filter(t => !thin.has(t)) }
  const dr = dropBad(b, new Set(b.tracks.filter(t => !before.has(t))), new Set(b.vias.filter(v => !beforeV.has(v)))); b = dr.board
  b = pruneLoose(b, new Set(o.nets))
  return { board: b, left: [...new Set([...r.left, ...dr.nets, ...[...thin].map(t => t.net)])].filter(n => !o.planes.includes(n)), stopped: r.stopped, fan: planes.reduce((s, x) => s + x.plane!.length, 0) }
}
