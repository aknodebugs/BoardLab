// Darf eine Frage nach der Leistung entfallen? Nur, wenn das Bauteil auch mit der größten geschätzten Leistung unter seiner Grenze bleibt, und zwar in der
// Wärmerechnung der Platine mit deren eigener Unsicherheit: Ohne Kupfer ringsum kommt ein Baustein auf 200 bis 300 K/W, mehr als jedes Datenblatt nennt.
// Zuerst eine schnelle obere Schranke (blankes FR4, die übrigen Bauteile dazu); reicht sie nicht, entscheidet die Wärmerechnung selbst.
import { buildKey, knowledge } from '../memo'
import type { Board, Footprint } from '../model'
import type { PkgInfo } from '../packages'
import { simulateThermal, defaultThermalSettings, K_FR4, type PartPower } from './solver'

/** Modifizierte Besselfunktionen K0 und K1 (Integraldarstellung, auf 1 % genau, das genügt hier) */
const bessel = (x: number): [number, number] => { let a = 0, b = 0; for (let t = 0.05; t < 7; t += 0.1) { const e = Math.exp(-x * Math.cosh(t)) * 0.1; a += e; b += e * Math.cosh(t) } return [a, b] }
/** Wärmeübergang beider Seiten zusammen bei kleiner Übertemperatur (W/(m²·K)), ruhende Luft mit Strahlung, unterer Wert */
const H2 = 15
/** Aufschlag für die Unsicherheiten der Wärmerechnung und für Bauteile, deren Wärme nur über wenige Lötstellen abfließt */
const SAFE = 2.2
/** größte Erwärmung je Watt (K/W) eines Bauteils allein auf blankem FR4: Bauteil bis Platine, dann eine runde Rippe; an Rand und Ecke bis zum Vierfachen */
export function bareRise(board: Board, f: Footprint, pk: PkgInfo, rb: number, uRb = 0.5): number {
  const t = Math.max(0.4, board.thickness || 1.6) * 1e-3, m = Math.sqrt(H2 / (K_FR4 * t)), a = Math.sqrt(Math.max(0.5, pk.l * pk.w) / Math.PI) * 1e-3, [k0, k1] = bessel(m * a), B = board.bbox ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 }
  const at = f.at ?? { x: 0, y: 0 }, near = (d: number) => 1 + Math.exp(-2 * m * Math.max(0, d) * 1e-3), edge = near(Math.min(at.x - B.minX, B.maxX - at.x)) * near(Math.min(at.y - B.minY, B.maxY - at.y))
  return rb * (1 + uRb) + SAFE * edge * k0 / (2 * Math.PI * K_FR4 * t * m * a * k1)
}

/** Einige Stände: Der Leistungsbaum rechnet erwarteten und größten Strom nacheinander */
const KEEP = 6
let last: { ids: unknown[]; key: string; t: Map<string, number> }[] = []
/** Endtemperatur je Bauteil mit Unsicherheit (°C), aus der Wärmerechnung mit grobem Raster; gemerkt, solange sich Platine und Leistungen nicht ändern */
function solved(board: Board, powers: PartPower[], ambient: number, calib: Calib): Map<string, number> {
  const ids = [board.footprints, board.tracks, board.vias, board.zones, board.pours, board.outline], key = JSON.stringify([ambient, powers, buildKey(board), knowledge()])
  const had = last.find(l => l.key === key && l.ids.every((x, i) => x === ids[i])); if (had) return had.t
  const r = simulateThermal(board, powers, calib({ ...defaultThermalSettings, ambient, maxCells: 12000 }, [])), t = new Map(r.parts.map(p => [p.ref, p.basis?.hi ?? p.steadyJunction]))
  last = [{ ids, key, t }, ...last].slice(0, KEEP); return t
}
type Calib = typeof import('./partPower').calibSettings
/** Höchste Temperatur (°C) der gefragten Bauteile, wenn alle ihre größte Leistung umsetzen. Fehlt ein Eintrag, ließ sie sich nicht bestimmen; undefined = noch kein Umriss, also keine Wärmerechnung */
export function hottest(board: Board, powers: PartPower[], ambient: number, ask: { ref: string; rise: number; lim: number }[], calib: Calib): Map<string, number> | undefined {
  const B = board.bbox ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 }, area = (B.maxX - B.minX) * (B.maxY - B.minY) * 1e-6, out = new Map<string, number>(); if (!(area > 0) || !board.outline?.length) return undefined
  const hi = (p: PartPower) => Math.max(p.power, p.pHi ?? 0), all = powers.reduce((s, p) => s + hi(p), 0), by = new Map(powers.map(p => [p.ref, p]))
  let exact = false
  for (const a of ask) { const p = by.get(a.ref), own = p ? hi(p) : 0, t = ambient + own * a.rise + 3 * (all - own) / (H2 * area); out.set(a.ref, t); if (t > a.lim) exact = true }
  if (!exact) return out
  try { const t = solved(board, powers, ambient, calib); for (const a of ask) { const x = t.get(a.ref); if (x !== undefined) out.set(a.ref, x) } } catch { for (const a of ask) out.delete(a.ref) }
  return out
}
