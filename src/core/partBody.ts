// Körper eines Bauteils als wenige senkrechte Prismen und Zylinder – für STEP-Export, Gehäusebau und Prüfungen.
// Bauteilsystem wie bei den Pads (x rechts, y nach unten, ungedreht); z zählt ab der Seite, auf der das Bauteil sitzt,
// und zeigt von der Platine weg. Negative z liegen auf der Gegenseite (durchgesteckte Leisten).
import type { Footprint, Vec2 } from './model'
import type { PkgInfo } from './packages'
import { guessedModel, heightUnsaid, measuredBelow, measuredBody } from './modelBody'

export interface BodyPrism { poly?: Vec2[]; c?: Vec2; r?: number; z0: number; z1: number; rgb: [number, number, number] }

/** Hülle des Körpers: Mitte, Länge × Breite, z-Bereich */
export interface BodySpan { cx: number; cy: number; l: number; w: number; z0: number; z1: number }

/** Der Körper aus der Datei sitzt auf der Gegenseite (Altium: negativer Abstand, z. B. durchgesteckte Buchsenleiste). */
export const bodyBelow = (f: Footprint) => !!f.solids?.length && f.solids.every(s => s.z1 <= -0.4)

/** Sagt der Körper aus der Datei mehr als die erkannte Bauform? Nur bei unbekannten Teilen oder wenn er auf der Gegenseite sitzt. */
export function useFileBody(f: Footprint, pk: PkgInfo): boolean {
  if (!f.solids?.length) return false
  if (bodyBelow(f)) return true
  if (pk.kind === 'none') return f.solids.some(s => s.z1 > 0.05)
  return pk.kind === 'generic' || pk.style === 'box' && (pk.kind === 'connector' || pk.kind === 'tht' || pk.kind === 'radial')
}

const DARK: [number, number, number] = [0.12, 0.12, 0.13], METAL: [number, number, number] = [0.74, 0.75, 0.77], WHITE: [number, number, number] = [0.92, 0.91, 0.87]
/** Körperfarbe für vereinfachte Darstellungen (0…1) */
export function bodyColor(pk: PkgInfo): [number, number, number] {
  if (pk.style === 'bolt') return METAL
  switch (pk.kind) {
    case 'chipC': return [0.74, 0.65, 0.5]
    case 'chipLED': case 'led5050': return [0.93, 0.93, 0.88]
    case 'ledTHT': return [0.85, 0.85, 0.8]
    case 'tantal': return [0.85, 0.62, 0.2]
    case 'chipL': return pk.style === 'antenna' ? WHITE : [0.3, 0.3, 0.32]
    case 'usb': case 'rj45': case 'sdcard': case 'mech': case 'crystalSMD': case 'crystalTHT': case 'elecSMD': return METAL
    case 'terminal': return pk.style === 'spring' ? [0.62, 0.63, 0.64] : [0.16, 0.45, 0.24]
    case 'connector': return pk.style === 'jst' || pk.style === 'fpc' ? WHITE : ['hdmi', 'dsub', 'sma', 'ufl', 'bnc', 'sata', 'card'].includes(pk.style ?? '') ? METAL : DARK
    case 'elecTHT': return [0.14, 0.17, 0.3]
    case 'radial': return pk.style === 'film' ? [0.72, 0.16, 0.14] : pk.style === 'disc' ? [0.76, 0.5, 0.2] : [0.3, 0.3, 0.32]
    case 'axial': return pk.style === 'glass' ? [0.75, 0.42, 0.2] : pk.style === 'cement' ? WHITE : [0.78, 0.7, 0.55]
    case 'relay': return [0.12, 0.22, 0.45]
    case 'module': return pk.style === 'box' ? DARK : METAL
    default: return DARK
  }
}

const hex = (c: string | undefined): [number, number, number] | undefined => {
  const m = c?.match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i)
  return m ? [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255] : undefined
}

/** Bauhöhe nur geschätzt: aus der Bauform geraten oder an einem Modell gemessen, das nur nach dem Namen ausgesucht ist */
export function heightGuessed(f: Footprint, pk: PkgInfo): boolean {
  if (useFileBody(f, pk)) return false
  const b = measuredBody(f); if (b && !guessedModel(f) && !heightUnsaid(f) && (pk.kind === 'none' || measuredBelow(b))) return false
  return pk.hFrom === undefined || pk.hFrom === 'est' || pk.hFrom === 'model' && (guessedModel(f) || pk.kind === 'elecTHT' && heightUnsaid(f))
}

/** Am echten 3D-Modell gemessene Hülle, so weit sie über die Platine ragt; Anschlussdrähte in den Bohrungen zählen nicht mit. */
function measuredSpan(f: Footprint, pk: PkgInfo): BodySpan | undefined {
  const b = measuredBody(f)
  if (!b) return undefined
  const below = measuredBelow(b), own = !below && guessedModel(f) && (pk.hFrom === 'file' || pk.hFrom === 'name') || !below && pk.kind === 'elecTHT' && pk.hFrom !== 'model' && heightUnsaid(f)
  return { cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2, l: b.maxX - b.minX, w: b.maxY - b.minY, z0: below ? b.z0 : Math.max(0, b.z0), z1: own ? pk.h : b.z1 }
}

/** Prismen des Bauteils; leer, wenn es keinen Körper hat. */
export function bodyPrisms(f: Footprint, pk: PkgInfo): BodyPrism[] {
  // Teile ohne erkannte Bauform (Abstandsbolzen auf einem Loch), mit Körper aus der Datei oder auf der Gegenseite: Quader in
  // gemessener Größe. Alles andere behält seine Form – classify kennt die gemessenen Maße schon.
  const m = measuredSpan(f, pk)
  if (m && (pk.kind === 'none' || m.z1 <= 0.3 || useFileBody(f, pk))) return [{ poly: [{ x: m.cx - m.l / 2, y: m.cy - m.w / 2 }, { x: m.cx + m.l / 2, y: m.cy - m.w / 2 }, { x: m.cx + m.l / 2, y: m.cy + m.w / 2 }, { x: m.cx - m.l / 2, y: m.cy + m.w / 2 }], z0: m.z0, z1: m.z1, rgb: bodyColor(pk) }]
  if (useFileBody(f, pk)) return f.solids!.filter(s => s.pts.length >= 3 && s.z1 - s.z0 > 0.02).map(s => ({ poly: s.pts, z0: s.z0, z1: s.z1, rgb: hex(s.color) ?? bodyColor(pk) }))
  if (pk.kind === 'none' || pk.h <= 0.05 || pk.l <= 0.05 || pk.w <= 0.05) return []
  const c = { x: pk.cx, y: pk.cy }, r = Math.min(pk.l, pk.w) / 2, rgb = bodyColor(pk), up = !pk.flat
  const square = Math.abs(pk.l - pk.w) < 0.15 * Math.max(pk.l, pk.w)
  const box = (z0: number, z1: number, l = pk.l, w = pk.w): BodyPrism => ({ poly: [{ x: c.x - l / 2, y: c.y - w / 2 }, { x: c.x + l / 2, y: c.y - w / 2 }, { x: c.x + l / 2, y: c.y + w / 2 }, { x: c.x - l / 2, y: c.y + w / 2 }], z0, z1, rgb })
  const round = up && square && (pk.kind === 'elecTHT' || pk.kind === 'ledTHT' && pk.style !== 'box' || pk.kind === 'buzzer' && pk.style !== 'box'
    || pk.kind === 'crystalTHT' && pk.style === 'cylinder' || pk.kind === 'tht' && (pk.style === 'can' || pk.style === 'glass') || pk.kind === 'mech' && (pk.style === 'standoff' || pk.style === 'screw')
    || pk.kind === 'radial' && pk.style === 'drum' || pk.kind === 'battery' && pk.style === 'coin') || square && pk.kind === 'radial' && pk.style === 'toroid'
  if (round) return [{ c, r, z0: 0, z1: pk.h, rgb }]
  // Becher auf quadratischer Bodenplatte
  if (pk.kind === 'elecSMD' && square && pk.h > 1.5) { const base = Math.min(1.2, pk.h * 0.25); return [box(0, base), { c, r: Math.max(0.3, r - 0.15), z0: base, z1: pk.h, rgb }] }
  return [box(0, pk.h)]
}

/** Hülle über alles, was von dem Bauteil übersteht. */
export function bodySpan(f: Footprint, pk: PkgInfo): BodySpan | undefined {
  const m = measuredSpan(f, pk)
  if (m) return m
  const parts = bodyPrisms(f, pk)
  if (!parts.length) return undefined
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity
  for (const p of parts) {
    z0 = Math.min(z0, p.z0); z1 = Math.max(z1, p.z1)
    if (p.c) { x0 = Math.min(x0, p.c.x - p.r!); x1 = Math.max(x1, p.c.x + p.r!); y0 = Math.min(y0, p.c.y - p.r!); y1 = Math.max(y1, p.c.y + p.r!) }
    for (const q of p.poly ?? []) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y) }
  }
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, l: x1 - x0, w: y1 - y0, z0, z1 }
}
