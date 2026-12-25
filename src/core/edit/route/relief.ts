// Platz für die Versorgung schaffen: Bleibt eine Leistungsbahn trotz Fläche zu schmal, wird sie an der Engstelle verbreitert, so
// weit Pads und andere Leistungsbahnen es zulassen. Nur die Signalnetze, die dort im Weg liegen, werden gelöst und neu verlegt.
import type { Board, Track } from '../../model'
import { distToSegment } from '../../geom'
import { netRules, pairClearance, rulesOf } from '../../rules'
import { checkLayout, segSeg } from '../copper'
import { Clearance } from './clear'
import { thinTracks, type Thin } from './pinch'
import { TRUNK } from './trunk'

const ROUNDS = 4
/** Versuche: Anteil der möglichen Breite, Zahl der Stellen */
const TRY = [[1, 99], [1, 2], [1, 1], [0.8, 99], [0.8, 1]] as const

/**
 * trunks: Leistungsflächen anlegen (addTrunks); route: diese Netze verlegen, alles andere bleibt stehen. Zurück kommt die
 * Platine ohne die Flächen – oder unverändert, wenn mehr offen bliebe oder die Engstelle nicht besser würde.
 */
export function relieve(board: Board, before: Set<Track>, width: (n: number) => number, movable: (n: number) => boolean, trunks: (b: Board) => Board, route: (b: Board, nets: number[]) => Board): Board {
  const bad = (b: Board) => thinTracks(trunks(b), width).filter(x => !x.short && x.limit > TRUNK + 1e-6 && !before.has(x.t))
  /** fehlende Breite mal Länge */
  const lack = (l: Thin[]) => l.reduce((s, x) => s + (x.limit - x.w) * Math.hypot(x.t.b.x - x.t.a.x, x.t.b.y - x.t.a.y), 0)
  const rules = rulesOf(board), nr = netRules(board, rules)
  let b = board, now = bad(b), open = checkLayout(b).airwires.length
  // zuerst alles, was Platz fände; bliebe dann etwas offen, etwas bescheidener oder nur die engste Stelle
  for (let round = 0, k = 0; round < ROUNDS && now.length && k < TRY.length;) {
    const still = new Clearance({ ...b, tracks: b.tracks.filter(t => !movable(t.net) || before.has(t)), vias: b.vias.filter(v => !movable(v.net)) }), wide = new Map<Track, Track>()
    const [part, only] = TRY[k]
    for (const { t, limit } of [...now].sort((p, q) => p.w / p.limit - q.w / q.limit).slice(0, only)) {
      const w = still.widest(t.layer, t.a, t.b, [1, 0.85, 0.7, 0.55, 0.4].map(f => Math.round(limit * f * part * 100) / 100).filter(w => w > t.w + 0.05), t.net)
      if (w) wide.set(t, { ...t, w })
    }
    if (!wide.size) { k++; continue }
    const hit = new Set<number>()
    for (const s of wide.values()) {
      for (const t of b.tracks) if (t.net !== s.net && t.layer === s.layer && movable(t.net) && !before.has(t) && segSeg(s.a, s.b, t.a, t.b).d < (s.w + t.w) / 2 + pairClearance(nr, s.net, t.net, rules.clearance) - 1e-6) hit.add(t.net)
      for (const v of b.vias) if (v.net !== s.net && movable(v.net) && distToSegment(v.at, s.a, s.b) < (s.w + v.d) / 2 + pairClearance(nr, s.net, v.net, rules.clearance) - 1e-6) hit.add(v.net)
    }
    const base: Board = { ...b, tracks: b.tracks.filter(t => !hit.has(t.net) || before.has(t)).map(t => wide.get(t) ?? t), vias: b.vias.filter(v => !hit.has(v.net)), edited: true }
    const next = hit.size ? route(base, [...hit]) : base, o = checkLayout(next).airwires.length, left = o > open ? now : bad(next)
    if (o > open || lack(left) > lack(now) * 0.99) { k++; continue }
    b = next; now = left; open = o; round++
  }
  return b
}
