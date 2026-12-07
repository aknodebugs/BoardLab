// Ansicht der Platine: Mitte (x, y), Maßstab s (Pixel je mm), Drehung rot in 90°-Schritten und flip = von unten
// gesehen (gespiegelt). Alle Umrechnungen zwischen Bildschirm und Platine laufen hierüber – Zeichnen, Maus, Zoom.
import type { Vec2 } from '@core/model'

export interface View { x: number; y: number; s: number; rot?: number; flip?: boolean }

/** Lineare Abbildung Platine → Bildschirm (ohne Verschiebung): [a, b, c, d] wie bei canvas.setTransform. */
export function viewLinear(v: View): [number, number, number, number] {
  const r = ((v.rot ?? 0) % 360 + 360) % 360 * Math.PI / 180, co = Math.round(Math.cos(r)), si = Math.round(Math.sin(r)), fx = v.flip ? -1 : 1
  return [v.s * fx * co, v.s * fx * si, -v.s * si, v.s * co]
}
/** Matrix für canvas.setTransform (mit Gerätepixel-Faktor dpr), Bildgröße W × H in CSS-Pixeln. */
export function viewMatrix(v: View, W: number, H: number, dpr: number): [number, number, number, number, number, number] {
  const [a, b, c, d] = viewLinear(v)
  return [dpr * a, dpr * b, dpr * c, dpr * d, dpr * (W / 2 - (a * v.x + c * v.y)), dpr * (H / 2 - (b * v.x + d * v.y))]
}
/** Platinenpunkt → Bildschirm (CSS-Pixel relativ zur Zeichenfläche). */
export function toScreen(v: View, p: Vec2, W: number, H: number): Vec2 {
  const [a, b, c, d] = viewLinear(v), dx = p.x - v.x, dy = p.y - v.y
  return { x: a * dx + c * dy + W / 2, y: b * dx + d * dy + H / 2 }
}
/** Bildschirm-Verschiebung → Platinen-Verschiebung (für Ziehen und Verschieben der Ansicht). */
export function screenDelta(v: View, dx: number, dy: number): Vec2 {
  const [a, b, c, d] = viewLinear(v), det = a * d - b * c
  return { x: (d * dx - c * dy) / det, y: (-b * dx + a * dy) / det }
}
/** Bildschirmpunkt → Platinenpunkt. */
export function toBoard(v: View, sx: number, sy: number, W: number, H: number): Vec2 {
  const q = screenDelta(v, sx - W / 2, sy - H / 2)
  return { x: q.x + v.x, y: q.y + v.y }
}
/** Sichtbare Breite/Höhe in mm-Richtung der Platine: bei 90°/270° sind Breite und Höhe vertauscht. */
export const turned = (v: View) => ((v.rot ?? 0) / 90) % 2 !== 0
