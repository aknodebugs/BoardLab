// Befestigungslöcher: Durchgangsloch ohne Kupfer mit Sperrzone für Schraubenkopf und Scheibe.
import type { Board, Cutout, Footprint, Graphic, Vec2 } from '../model'
import { circlePoints } from '../geom'
import { nextRef, placeFootprint } from './edit'

export type ScrewSize = 'M2' | 'M2.5' | 'M3' | 'M4'
/** drill: Durchgangsloch nach ISO 273, Reihe fein (wie die Bauformen der KiCad-Bibliothek); washer: Außendurchmesser der Scheibe nach ISO 7089 */
export const SCREWS: Record<ScrewSize, { drill: number; washer: number }> = {
  M2: { drill: 2.2, washer: 5 }, 'M2.5': { drill: 2.7, washer: 6 }, M3: { drill: 3.2, washer: 7 }, M4: { drill: 4.3, washer: 9 }
}
export const holeLibId = (s: ScrewSize) => `MountingHole:MountingHole_${SCREWS[s].drill}mm_${s}`

export function mountingHoleFootprint(s: ScrewSize, keepout = SCREWS[s].washer): Footprint {
  const c = { x: 0, y: 0 }, d = SCREWS[s].drill, id = holeLibId(s)
  const g: Graphic[] = [{ layer: 'F.CrtYd', shape: { t: 'circle', c, r: keepout / 2, w: 0.05, fill: false } }, { layer: 'B.CrtYd', shape: { t: 'circle', c, r: keepout / 2, w: 0.05, fill: false } }, { layer: 'F.Fab', shape: { t: 'circle', c, r: d / 2, w: 0.1, fill: false } }]
  return {
    ref: 'H', value: s, lib: id, at: c, rot: 0, side: 'top',
    pads: [{ num: '', type: 'np_thru', shape: 'circle', at: c, local: c, rot: 0, size: { x: d, y: d }, rratio: 0.25, drill: { d }, layers: ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'], net: 0 }],
    graphics: g, localGraphics: g.map(x => ({ ...x })), texts: [], models: [], props: { FootprintId: id }, dnp: false, excludeFromBom: true, excludeFromPos: true, tht: true, noBody: true
  }
}
/** Loch setzen, festgesetzt; der Sperrbereich (kein Kupfer, keine Bauteile auf beiden Seiten) gehört zum Loch und zieht mit ihm mit */
export function addMountingHole(b: Board, at: Vec2, s: ScrewSize, keepout = SCREWS[s].washer): { board: Board; ref: string } {
  const ref = nextRef(b, 'H'), n = b.footprints.length
  const nb = placeFootprint(b, mountingHoleFootprint(s, keepout), at, 0, ref, s)
  const area: Cutout = { layer: '*', poly: circlePoints(at, keepout / 2, 32), keepout: true, bans: ['track', 'via', 'pad', 'pour', 'part'], part: ref }
  return { ref, board: { ...nb, footprints: nb.footprints.map((f, i) => i === n ? { ...f, locked: true } : f), pourCutouts: [...(nb.pourCutouts ?? []), area] } }
}
