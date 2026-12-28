// Antennenleitungen: welche Netze es sind, wie viel Abstand sie sich wünschen, und ein Zaun aus Masse-Vias links und rechts davon.
import type { Board, Footprint, Via } from '../../model'
import { pointInPoly } from '../../geom'
import { isGround, netLeaf } from '../../netNames'
import { isCoaxJack } from '../../parts/coax'
import { netInfo, pairsOf } from '../../quality/common'
import { RF_CLASS, RF_NAME } from '../../quality/signals'
import { netRules } from '../../rules'
import { checkLayout } from '../copper'
import { refillZones } from '../pour'
import { Clearance } from './clear'

/** Wunschabstand Kante zu Kante in Bahnbreiten: 3W-Regel, Mitte zu Mitte dreifache Breite (verbreitete Faustregel gegen Übersprechen, keine Norm) */
const WISH_W = 2
/** Teilung des Zauns (mm, Richtwert): höchstens ein Zwanzigstel der Wellenlänge auf der Platine; bei 2,4 GHz sind das auf FR4 rund 3,4 mm */
const FENCE = 2.5
/** Freier Abstand vom Bahnrand zum Via-Ring in Bahnbreiten, damit der Zaun den Wellenwiderstand kaum ändert (Richtwert) */
const FENCE_W = 2
const NAME = /^(.*_)?(RF|ANT)(_?(IN|OUT|IO|P|\d{1,3}))*$/
const part = (f: Footprint) => /^(ANT|AE)\d/i.test(f.ref) || f.pads.length <= 4 && /antenna|antenne/i.test(`${f.lib} ${f.value}`) || isCoaxJack(f)

/** Netze der HF-Klassen, dieselben wie in der Prüfung (quality/signals.ts), und alles zwischen Funkbaustein und Antenne: am Antennenteil oder am Namen erkannt, über Bauteile mit zwei Pads (Anpassung) weiterverfolgt. Paare gehören nicht dazu, sie haben eigene Regeln */
export function rfNets(board: Board): Set<number> {
  const nr = netRules(board), { ground, rails, plane } = netInfo(board), pairs = new Set(pairsOf(board).flatMap(x => [x.p, x.n])), out = new Set<number>(), may = (n: number) => n > 0 && !ground.has(n) && !rails.has(n) && !plane.has(n) && !pairs.has(n)
  board.nets.forEach((n, i) => { if (may(i) && ([/^(RF|HF)/i, RF_CLASS].some(r => r.test(nr[i]?.cls ?? '')) || NAME.test(netLeaf(n)) || RF_NAME.test(netLeaf(n)))) out.add(i) })
  for (const f of board.footprints) if (part(f)) for (const p of f.pads) if (may(p.net)) out.add(p.net)
  for (let hop = 0; hop < 3; hop++) for (const f of board.footprints) {
    if (!out.size || !/^[CLR]\d/i.test(f.ref)) continue
    const n = [...new Set(f.pads.map(p => p.net))]; if (n.length === 2 && n.every(may) && n.some(x => out.has(x))) n.forEach(x => out.add(x))
  }
  return out
}
/** Zusätzlicher Abstand (mm) über dem Regelabstand, den der Router um eine Antennenleitung dieser Breite sucht, wo Platz ist */
export const rfWish = (w: number, clearance: number) => Math.max(0, WISH_W * w - clearance)

/** Massezaun: Vias in Reihe neben den Antennenleitungen der Außenlagen, wo dort auf mindestens zwei Lagen Masse liegt */
export function fence(board: Board, nets: ReadonlySet<number>, via: { d: number; drill: number }): Board {
  const g = [...new Set((board.pours ?? []).filter(p => !p.firm && isGround(board.nets[p.net] ?? '')).map(p => p.net))].map(n => ({ n, z: board.zones.filter(z => z.net === n && z.filled) })).sort((a, b) => b.z.length - a.z.length)[0]
  if (!g || !nets.size) return board
  const cl = new Clearance(board), add: Via[] = [], gnd = board.vias.filter(v => v.net === g.n).map(v => v.at), outer = [board.copperLayers[0], board.copperLayers[board.copperLayers.length - 1]], r2 = (v: number) => Math.round(v * 100) / 100
  const pads = board.footprints.flatMap(f => f.pads.filter(p => p.net === g.n && p.type !== 'np_thru'))
  for (const t of board.tracks) {
    if (!nets.has(t.net) || t.m || !outer.includes(t.layer)) continue
    const L = Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y); if (L < 0.8) continue
    const u = { x: (t.b.x - t.a.x) / L, y: (t.b.y - t.a.y) / L }, off = t.w / 2 + FENCE_W * t.w + via.d / 2, n = Math.max(1, Math.round(L / FENCE))
    for (const side of [1, -1]) for (let i = 0; i < n; i++) {
      const k = L * (i + 0.5) / n, at = { x: r2(t.a.x + u.x * k - u.y * off * side), y: r2(t.a.y + u.y * k + u.x * off * side) }
      if (gnd.some(q => Math.hypot(q.x - at.x, q.y - at.y) < FENCE / 2) || pads.some(p => Math.hypot(p.at.x - at.x, p.at.y - at.y) < Math.max(p.size.x, p.size.y) / 2 + via.d / 2 + 0.1)) continue
      if (new Set(g.z.filter(z => z.polys.some((q, j) => pointInPoly(at.x, at.y, q) && !(z.holes?.[j] ?? []).some(h => pointInPoly(at.x, at.y, h)))).map(z => z.layer)).size < 2 || !cl.viaFree(at, via.d, via.drill, g.n)) continue
      const v: Via = { at, d: via.d, drill: via.drill, net: g.n, stitch: true }; add.push(v); cl.addVia(v); gnd.push(at)
    }
  }
  if (!add.length) return board
  const b = refillZones({ ...board, vias: [...board.vias, ...add], edited: true }).board
  return checkLayout(b).airwires.length > checkLayout(board).airwires.length ? board : b
}
