// Angaben der Quelldatei zum 3D-Modell eines Bauteils (Footprint.model3d) als Hülle im Bauteilsystem: Damit lässt sich prüfen, ob
// ein gefundenes Modell das richtige ist und richtig sitzt, und wie groß ein Ersatzkörper sein muss – auch ohne die Modelldatei.
import type { Footprint, ModelSpec } from '../model'
import type { Box3 } from './partModels'

const rad = Math.PI / 180
/** Hülle laut Quelldatei, x/y wie bei den Pads (y nach unten), z ab der Seite des Bauteils. zKnown: Die Datei nennt auch die Höhe. */
export function specBox(s: ModelSpec): Box3 & { zKnown: boolean } {
  const [w, l, h] = s.size, [rx, ry, rz] = s.rotate.map(d => d * rad)
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (const x0 of [-w / 2, w / 2]) for (const y0 of [-l / 2, l / 2]) for (const z0 of [0, h]) {
    let x = x0 * Math.cos(rz) - y0 * Math.sin(rz), y = x0 * Math.sin(rz) + y0 * Math.cos(rz), z = z0, t = y
    y = t * Math.cos(rx) - z * Math.sin(rx); z = t * Math.sin(rx) + z * Math.cos(rx); t = x
    x = t * Math.cos(ry) + z * Math.sin(ry); z = -t * Math.sin(ry) + z * Math.cos(ry)
    for (const [i, v] of [x + s.offset[0], -(y + s.offset[1]), z + s.offset[2]].entries()) { lo[i] = Math.min(lo[i], v); hi[i] = Math.max(hi[i], v) }
  }
  return { minX: lo[0], minY: lo[1], maxX: hi[0], maxY: hi[1], z0: lo[2], z1: hi[2], zKnown: h > 0.01 }
}
/** … eines eingebauten Bauteils: Auf der Unterseite ist das Bauteilsystem an der x-Achse gespiegelt wie bei seinen Pads. */
export function specOf(f: Pick<Footprint, 'model3d' | 'side'>): ReturnType<typeof specBox> | undefined {
  const b = f.model3d && specBox(f.model3d)
  return b && f.side === 'bottom' ? { ...b, minY: -b.maxY, maxY: -b.minY } : b
}
