// Masse nähen nach dem Verlegen: Rückstrom-Vias neben Signal-Vias und ein Raster zwischen den Masseflächen.
import type { Board } from '../../model'
import { pointInPoly } from '../../geom'
import { isGround } from '../../netNames'
import { rulesOf } from '../../rules'
import { checkLayout } from '../copper'
import { stitchVias } from '../finish'
import { refillZones } from '../pour'
import { Clearance } from './clear'

/** Rasterabstand der Masse-Vias (mm, Richtwert): gibt auf freier Fläche knapp 3 Vias je cm² */
export const STITCH_PITCH = 6
/**
 * Masse nähen: neben Signal-Vias, die weiter als 2,5 mm vom nächsten Masse-Via entfernt sind, eines setzen (Rückstrom), dann
 * die Flächen beider Lagen im Raster verbinden. Bestehendes Kupfer bleibt; Plätze ohne Regelabstand entfallen.
 */
export function stitchGround(board: Board, via: { d: number; drill: number }): Board {
  const g = [...new Set((board.pours ?? []).filter(p => !p.firm && isGround(board.nets[p.net] ?? '')).map(p => p.net))].filter(n => new Set(board.zones.filter(z => z.net === n && z.filled).map(z => z.layer)).size > 1)[0]
  if (g === undefined || rulesOf(board).viaDia > via.d + 1e-9) return board
  let b = stitchVias(board, { net: g, pitch: STITCH_PITCH, d: via.d, drill: via.drill, stagger: true }).board
  const cl = new Clearance(b), gnd = b.vias.filter(v => v.net === g).map(v => v.at), own = b.footprints.flatMap(f => f.pads.filter(p => p.net === g && p.type !== 'np_thru').map(p => ({ at: p.at, r: Math.max(p.size.x, p.size.y) / 2, thru: p.type === 'thru' }))), add: Board['vias'] = []
  const near = (p: { x: number; y: number }, d: number) => gnd.some(q => Math.hypot(q.x - p.x, q.y - p.y) < d)
  for (const v of b.vias) {
    if (v.net === g || v.net <= 0 || v.stitch || near(v.at, 2.5) || own.some(p => p.thru && Math.hypot(p.at.x - v.at.x, p.at.y - v.at.y) < 2.5)) continue
    let done = false
    for (const d of [1, 1.3, 1.7, 2.1]) { for (let k = 0; k < 8 && !done; k++) {
      const at = { x: Math.round((v.at.x + d * Math.cos(k * Math.PI / 4)) * 20) / 20, y: Math.round((v.at.y + d * Math.sin(k * Math.PI / 4)) * 20) / 20 }
      if (own.some(p => Math.hypot(p.at.x - at.x, p.at.y - at.y) < p.r + via.d / 2 + 0.1) || !cl.viaFree(at, via.d, via.drill, g) || !b.zones.some(z => z.net === g && z.filled && z.polys.some((q, i) => pointInPoly(at.x, at.y, q) && !(z.holes?.[i] ?? []).some(h => pointInPoly(at.x, at.y, h))))) continue
      const n = { at, d: via.d, drill: via.drill, net: g, stitch: true }; add.push(n); cl.addVia(n); gnd.push(at); done = true
    } if (done) break }
  }
  if (add.length) b = refillZones({ ...b, vias: [...b.vias, ...add], edited: true }).board
  return checkLayout(b).airwires.length > checkLayout(board).airwires.length ? board : b
}
