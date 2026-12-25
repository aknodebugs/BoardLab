// Am echten 3D-Modell gemessene Bauteilmaße. Die Ansicht misst jedes geladene Modell aus (library/partModels.ts) und legt die
// Hülle am Bauteil ab; Gehäuse, STEP-Ersatzkörper und Wärme rechnen damit statt mit Norm- oder Schätzwerten.
import type { Footprint, ModelRef } from './model'

const v3 = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)
/** Verweis, mit dem sich rechnen lässt (von Hand geänderte Projektdateien können anderes enthalten) */
export const goodModel = (m: ModelRef | undefined | null): m is ModelRef => !!m && typeof m.path === 'string' && m.path !== '' && v3(m.offset) && v3(m.rotate) && v3(m.scale)
/** Sichtbare Modelle aus der Quelldatei – ein Bauteil kann mehrere haben (Sockel und Modul, Kühlkörper und Transistor). */
export const visibleModels = (f: Pick<Footprint, 'models'>): ModelRef[] => f.models.filter(m => goodModel(m) && !m.hide)
/** Modell aus der automatischen Suche */
export const foundModel = (f: Footprint) => goodModel(f.found) ? f.found : undefined

/** Kennung der Modelle, zu denen eine gemessene Hülle gehört: anderes Modell, andere Lage oder andere Seite = neu messen */
export function bodySig(f: Footprint): string {
  const found = foundModel(f)
  const text = [f.side === 'bottom' ? 'B' : 'T', f.lib, ...[...visibleModels(f), ...(found ? [found] : [])].map(m => [m.path, ...m.offset, ...m.scale, ...m.rotate].join(' '))].join('|')
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(36)
}

export type MeasuredBody = NonNullable<Footprint['body']>
/** Gemessene Hülle des Bauteils, falls sie noch zu seinen Modellen gehört und Maße hat, mit denen sich rechnen lässt */
export function measuredBody(f: Footprint): MeasuredBody | undefined {
  const b = f.body
  if (!b || ![b.minX, b.minY, b.maxX, b.maxY, b.z0, b.z1].every(Number.isFinite)) return undefined
  if (b.maxX - b.minX < 0.05 || b.maxY - b.minY < 0.05 || b.z1 - b.z0 < 0.02) return undefined
  // „+": an einem eigenen Modell des Nutzers gemessen, das nicht in der Bauform steht
  return typeof b.sig === 'string' && b.sig.replace(/\+$/, '') === bodySig(f) ? b : undefined
}
/** Liegt der gemessene Körper auf der Gegenseite der Platine (durchgesteckte Leiste)? */
export const measuredBelow = (b: MeasuredBody) => b.z1 <= 0.3
/** Nur über die Pads gefundenes Bibliotheksmodell: Die Grundfläche stimmt, die Bauhöhe kann die einer anderen Ausführung sein */
export const guessedModel = (f: Footprint) => foundModel(f)?.src === 'kicad'
/**
 * Die Radial-Elkos der KiCad-Bibliothek nennen nur Durchmesser und Raster; ihre Modelle sind schlicht so hoch wie breit
 * („CP_Radial_D10.0mm" = 10 mm). Echte Becher sind fast immer höher (10 × 12,5 … 10 × 25) – als Bauhöhe taugt das nicht.
 */
export const asTallAsWide = (path: string): boolean => /^CP_Radial_D(?!.*_[HL]\d)/i.test(path.replace(/^.*[\\/]/, ''))
export const heightUnsaid = (f: Footprint): boolean => {
  const shown = visibleModels(f), auto = foundModel(f), l = shown.length ? shown : auto ? [auto] : []
  return l.length > 0 && l.every(m => asTallAsWide(m.path))
}
