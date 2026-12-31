// Angaben der Quelldatei zum 3D-Modell eines Bauteils (Footprint.model3d) als Hülle im Bauteilsystem: Damit lässt sich prüfen, ob
// ein gefundenes Modell das richtige ist und richtig sitzt, und wie groß ein Ersatzkörper sein muss – auch ohne die Modelldatei.
import type { Footprint, ModelSpec } from '../model'
import type { Box3 } from './partModels'

const rad = Math.PI / 180
/** Welche Kanten der Hülle feststehen: Nennt die Datei keine Höhe, ist jede Seite unbekannt, in die sie nach dem Kippen zeigt. */
export interface SpecBox extends Box3 { xKnown: boolean; yKnown: boolean; zKnown: boolean }
/** Hat die Datei das Modell um x oder y gedreht (halbe Drehungen lassen die Grundfläche, wie sie ist)? */
export const tilted = (s: ModelSpec): boolean => s.rotate.slice(0, 2).some(d => Math.abs(Math.sin(d * rad)) > 0.02)
/**
 * Hülle laut Quelldatei, x/y wie bei den Pads (y nach unten), z ab der Seite des Bauteils. Gedreht wird um die Mitte der Grundfläche.
 * settle: Das gedrehte Modell wird danach wieder mittig aufgesetzt. Welche Lesart bei gekippten Modellen gilt, steht in keiner
 * Quelle, darum lässt die Prüfung beide gelten (modelCheck.ts).
 */
export function specBox(s: ModelSpec, settle = false): SpecBox {
  const [w, l, h] = s.size, [rx, ry, rz] = s.rotate.map(d => d * rad)
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  const turn = (x0: number, y0: number, z0: number): [number, number, number] => {
    let x = x0 * Math.cos(rz) - y0 * Math.sin(rz), y = x0 * Math.sin(rz) + y0 * Math.cos(rz), z = z0, t = y
    y = t * Math.cos(rx) - z * Math.sin(rx); z = t * Math.sin(rx) + z * Math.cos(rx); t = x
    x = t * Math.cos(ry) + z * Math.sin(ry); z = -t * Math.sin(ry) + z * Math.cos(ry)
    return [x, y, z]
  }
  for (const x0 of [-w / 2, w / 2]) for (const y0 of [-l / 2, l / 2]) for (const z0 of [0, h]) for (const [i, v] of turn(x0, y0, z0).entries()) { lo[i] = Math.min(lo[i], v); hi[i] = Math.max(hi[i], v) }
  const from = settle ? [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]] : [0, 0, 0], d = s.offset.map((v, i) => v - from[i]), up = turn(0, 0, 1), [xKnown, yKnown, zKnown] = up.map(v => h > 0.01 || Math.abs(v) < 0.02)
  return { minX: lo[0] + d[0], maxX: hi[0] + d[0], minY: -(hi[1] + d[1]), maxY: -(lo[1] + d[1]), z0: lo[2] + d[2], z1: hi[2] + d[2], xKnown, yKnown, zKnown }
}
/** … eines eingebauten Bauteils: Auf der Unterseite ist das Bauteilsystem an der x-Achse gespiegelt wie bei seinen Pads. */
export function specOf(f: Pick<Footprint, 'model3d' | 'side'>, settle = false): SpecBox | undefined {
  const b = f.model3d && specBox(f.model3d, settle)
  return b && f.side === 'bottom' ? { ...b, minY: -b.maxY, maxY: -b.minY } : b
}
