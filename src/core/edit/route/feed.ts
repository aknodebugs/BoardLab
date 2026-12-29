// Fläche ohne Anschluss: Führt kein Via und kein durchgestecktes Pad in eine Versorgungsfläche auf einer Innenlage, liegt sie
// ungenutzt da (beim Füllen fällt sie als Insel weg). Die Pads des Netzes in ihrem Umriss bekommen je ein Via hinein.
import { viaOn, type Board, type Pad, type Track, type Vec2, type Via } from '../../model'
import { distToSegment, padOutline, pointInPoly } from '../../geom'
import { checkLayout } from '../copper'
import { refillZones } from '../pour'
import { netRules } from '../../rules'
import { Clearance } from './clear'

/** So weit (mm) darf das Via vom Rand seines Pads weg sitzen und so viele Pads je Fläche werden angebunden (Richtwerte) */
const REACH = [0.15, 0.4, 0.8, 1.3, 2], MOST = 12
const r4 = (v: number) => Math.round(v * 1e4) / 1e4

export function feedPours(board: Board, nets: ReadonlySet<number> | null, width: (n: number) => number, via: { d: number; drill: number }): Board {
  const inner = board.copperLayers.slice(1, -1), rim = via.d / 2 + 0.1, tracks: Track[] = [], vias: Via[] = [], nr = netRules(board), fed = new Map<Pad, Via>(); let cl: Clearance | null = null
  for (const p of board.pours ?? []) {
    if (p.firm || p.net <= 0 || nets && !nets.has(p.net) || !inner.includes(p.layer) || p.outline.length < 3) continue
    const inside = (q: Vec2, r = 0) => pointInPoly(q.x, q.y, p.outline) && !p.outline.some((a, i) => distToSegment(q, a, p.outline[(i + 1) % p.outline.length]) < r)
    const own = board.footprints.flatMap(f => f.pads.filter(x => x.net === p.net && x.type !== 'np_thru').map(x => ({ x, f })))
    if (board.vias.some(v => v.net === p.net && viaOn(v, p.layer, board) && inside(v.at)) || own.some(({ x }) => x.type === 'thru' && inside(x.at))) continue
    cl ??= new Clearance(board)
    // größte Pads zuerst: dort fließt der Strom
    let n = 0
    for (const { x, f } of own.filter(({ x }) => x.type === 'smd' && inside(x.at)).sort((a, b) => b.x.size.x * b.x.size.y - a.x.size.x * a.x.size.y)) {
      if (n >= MOST) break
      // Das Via einer anderen Innenlage desselben Netzes geht auch durch diese
      const has = fed.get(x); if (has && inside(has.at, rim)) { n++; continue }
      const layer = x.layers.find(l => board.copperLayers.includes(l)); if (!layer) continue
      const o = padOutline(x), out = { x: x.at.x - f.at.x, y: x.at.y - f.at.y }, spots = REACH.flatMap(d => [0, 1, 2, 3, 4, 5, 6, 7].map(k => {
        const u = { x: Math.round(Math.cos(k * Math.PI / 4)), y: Math.round(Math.sin(k * Math.PI / 4)) }, l = Math.hypot(u.x, u.y), e = Math.max(...o.map(q => ((q.x - x.at.x) * u.x + (q.y - x.at.y) * u.y) / l)), s = (e + d + via.d / 2) / l
        return { at: { x: r4(x.at.x + u.x * s), y: r4(x.at.y + u.y * s) }, cost: d + (l > 1 ? 0.3 : 0) - 0.2 * Math.sign(u.x * out.x + u.y * out.y) }
      })).sort((a, b) => a.cost - b.cost), ws = [Math.max(width(p.net), 0.5), 0.5, 0.3, 0.2].map(w => Math.min(w, x.size.x, x.size.y)).filter((w, i, l) => l.indexOf(w) === i && w >= Math.min(nr[p.net].trackWidth, x.size.x, x.size.y) - 1e-9)
      for (const s of spots) {
        if (!inside(s.at, rim) || own.some(q => q.x !== x && Math.hypot(q.x.at.x - s.at.x, q.x.at.y - s.at.y) < Math.max(q.x.size.x, q.x.size.y) / 2 + rim) || !cl.viaFree(s.at, via.d, via.drill, p.net)) continue
        const w = cl.widest(layer, x.at, s.at, ws, p.net); if (!w) continue
        const v: Via = { at: s.at, d: via.d, drill: via.drill, net: p.net }, t: Track = { layer, a: x.at, b: s.at, w, net: p.net }
        vias.push(v); tracks.push(t); fed.set(x, v); cl.addVia(v); cl.addTrack(t); n++; break
      }
    }
  }
  if (!vias.length) return board
  const b = refillZones({ ...board, tracks: [...board.tracks, ...tracks], vias: [...board.vias, ...vias], edited: true }).board
  return checkLayout(b).airwires.length > checkLayout(board).airwires.length ? board : b
}
