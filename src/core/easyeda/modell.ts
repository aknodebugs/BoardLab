// 3D-Modell eines Bauteils, wie es EasyEDA Pro im Projekt beschreibt. Die Modelldatei selbst liegt dort nur beim Hersteller; im
// Projekt stehen Kennung („3D Model"), Name („3D Model Title") und neun Zahlen („3D Model Transform"): Maße x, y, z des fertigen
// Modells, Drehung um z, x, y (Grad, in dieser Reihenfolge) und Versatz x, y, z – Längen in mil, y nach oben, bezogen auf die Bauform.
import type { FreeBody, ModelSpec, Vec2 } from '../model'
import { MIL, mm, num, pathLoops, type Rec } from './proShapes'

const r4 = (v: number) => Math.round(v * 1e4) / 1e4
/**
 * „3D-Körper", den man in EasyEDA frei auf die Platine zeichnet: Umriss, Ober- und Unterkante in mil und Farbe. Lage 54 ist die Ober-,
 * 55 die Unterseite. Gehäuseschalen stehen im selben Datensatz (shellType „T&B" und „DRAWER") und gehören nicht zur Platine.
 */
export function freeBody(d: Rec): FreeBody[] {
  if (d.shellType !== '3D Body') return []
  const a = d.attrs && typeof d.attrs === 'object' ? d.attrs as Rec : d, z0 = mm(a.standoffHeight), z1 = mm(a.overrideHeight), color = String(a.entityColor ?? '')
  if (!(z1 - z0 > 0.001) || z1 > 500) return []
  return pathLoops(d.path).filter(l => l.closed && l.pts.length > 2).map(l => ({ side: num(a.layer ?? d.layerId ?? d.layer) === 55 ? 'bottom' : 'top', outline: l.pts, z0, z1, color: /^#[0-9a-f]{6}$/i.test(color) ? color : '#cccccc' }))
}

/** org: Ursprung der Bauform in mm (y nach unten), auf den sich auch die Pads beziehen */
export function modelSpec(id: string, title: string, transform: string, org: Vec2 = { x: 0, y: 0 }): ModelSpec | undefined {
  const v = transform.split(',').map(s => s.trim() === '' ? NaN : Number(s))
  if (!title.trim() && !id.trim() || v.length !== 9 || !v.every(Number.isFinite) || !(v[0] > 0) || !(v[1] > 0)) return undefined
  return { id: id.split('|')[0], title: title.trim(), size: [r4(v[0] * MIL), r4(v[1] * MIL), r4(Math.max(0, v[2]) * MIL)], rotate: [v[4], v[5], v[3]], offset: [r4(v[6] * MIL - org.x), r4(v[7] * MIL + org.y), r4(v[8] * MIL)] }
}
