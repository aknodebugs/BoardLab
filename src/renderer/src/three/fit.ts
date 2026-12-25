// Kamera so stellen, dass alles ins Bild passt – mit der Platine auch die Bauteile, die über den Rand oder in die Höhe ragen
// (hohe Teile wirken näher und damit größer), und neben den Bedienleisten, die über dem Bild liegen.

export type V3 = [number, number, number]
/** Streifen am Bildrand, die von Bedienleisten verdeckt sind (Anteil der Bildbreite bzw. -höhe) */
export interface Inset { l: number; r: number; t: number; b: number }

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }

/**
 * Kleinster Abstand, bei dem alle Punkte im freien Teil des Bildes liegen, und dazu die Kameraposition und das Blickziel.
 * dir = vom Ziel zur Kamera, up = im Bild oben (nicht parallel zu dir), fov = senkrechter Bildwinkel in Grad, margin = Rand als
 * Anteil des freien Bereichs je Seite. planeY = Höhe der Platine: Dort liegt das Ziel, damit sich die Ansicht um die Platine dreht.
 */
export function fitCamera(pts: V3[], dir: V3, up: V3, fov: number, aspect: number, margin = 0.05, inset: Inset = { l: 0, r: 0, t: 0, b: 0 }, planeY = 0): { eye: V3; target: V3; dist: number } {
  const d = unit(dir), r = unit(cross(up, d)), u = cross(d, r)
  const tv = Math.tan(fov * Math.PI / 360), th = tv * aspect
  // freier Bereich in Bildkoordinaten (−1 … 1), um den Rand verkleinert
  // Leisten auf beiden Seiten zusammen höchstens drei Viertel des Bildes – sonst bliebe für die Platine nichts übrig
  const range = (a: number, b: number): [number, number] => { const k = a + b > 0.75 ? 0.75 / (a + b) : 1, lo = -1 + 2 * a * k, hi = 1 - 2 * b * k, m = (hi - lo) * margin; return [lo + m, hi - m] }
  const [xl, xr] = range(inset.l, inset.r), [yb, yt] = range(inset.b, inset.t)
  let xa = -Infinity, xb = Infinity, ya = -Infinity, yc = Infinity, zm = -Infinity
  for (const p of pts) {
    const x = dot(p, r), y = dot(p, u), z = dot(p, d)
    xa = Math.max(xa, x + xr * th * z); xb = Math.min(xb, x + xl * th * z)
    ya = Math.max(ya, y + yt * tv * z); yc = Math.min(yc, y + yb * tv * z)
    zm = Math.max(zm, z)
  }
  const cz = Math.max((xa - xb) / ((xr - xl) * th), (ya - yc) / ((yt - yb) * tv), zm + 1)
  // Spielraum quer zur Blickrichtung gleichmäßig verteilen
  const cx = ((xa - xr * th * cz) + (xb - xl * th * cz)) / 2, cy = ((ya - yt * tv * cz) + (yc - yb * tv * cz)) / 2
  const eye: V3 = [cx * r[0] + cy * u[0] + cz * d[0], cx * r[1] + cy * u[1] + cz * d[1], cx * r[2] + cy * u[2] + cz * d[2]]
  // Ziel: Schnitt des Mittelstrahls mit der Platinenebene; bei fast waagerechtem Blick die Tiefe des Ursprungs
  const k = Math.abs(d[1]) > 0.12 ? (eye[1] - planeY) / d[1] : cz
  const dist = Math.max(1, Math.min(k, cz * 1.6))
  return { eye, target: [eye[0] - d[0] * dist, eye[1] - d[1] * dist, eye[2] - d[2] * dist], dist }
}

/** Die acht Ecken eines Quaders */
export const corners = (lo: V3, hi: V3): V3[] => [0, 1, 2, 3, 4, 5, 6, 7].map(i => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]])

/** Punkt im Bild (−1 … 1, y nach oben) für eine Kamera aus fitCamera – für Prüfungen */
export function project(p: V3, eye: V3, dir: V3, up: V3, fov: number, aspect: number): [number, number] {
  const d = unit(dir), r = unit(cross(up, d)), u = cross(d, r), tv = Math.tan(fov * Math.PI / 360), q: V3 = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]], z = -dot(q, d)
  return [dot(q, r) / (z * tv * aspect), dot(q, u) / (z * tv)]
}
