// Kühlkörper eines Leistungsteils: eingetragen als Feld am Bauteil („Kühlkörper" = „2,5 K/W") oder am Aufbau zu vermuten. Eine Platinendatei nennt ihn
// nie; ohne Angabe gibt es deshalb kein Urteil „zu heiß", sondern „nicht geprüft".
import type { Board, Footprint } from '../model'

const FIELD = /^(k(ü|ue)hlk(ö|oe)rper|heat ?sink)$/i, STANDING = /TO-?(220|247|264|218|3P)/i
/** Abstand der Teile zum Rand (mm) und wie viele in einer Reihe stehen müssen, damit ein gemeinsamer Kühlkörper zu vermuten ist */
const EDGE = 12, ROW = 3
/** eingetragener Wärmewiderstand Kühlkörper gegen Luft in K/W, je Teil gerechnet */
export function ownSink(f: Pick<Footprint, 'props'>): number | undefined {
  for (const [k, v] of Object.entries(f.props ?? {})) if (FIELD.test(k.trim())) { const m = /(\d+(?:[.,]\d+)?)\s*(?:K|°C)\s*\/\s*W/i.exec(String(v)), n = m && +m[1].replace(',', '.'); if (n && n < 200) return n }
  return undefined
}
export const SINK_HINT = 'Wärmewiderstand des Kühlkörpers: als Feld „Kühlkörper" am Bauteil eintragen, z. B. „2,5 K/W" (set_part_fields); teilen sich mehrere Teile einen, je Teil den Wert mal Anzahl'
const upright = (f: Footprint) => !f.dnp && STANDING.test(f.lib) && f.pads.some(p => p.type === 'thru')
/** Steht das Teil mit anderen in einer Reihe am Platinenrand, ohne eingetragenen Kühlkörper? */
export function sinkLikely(b: Board, f: Footprint): boolean {
  if (!upright(f) || ownSink(f)) return false
  const { minX, minY, maxX, maxY } = b.bbox, row = b.footprints.filter(upright)
  return ([['x', minX], ['x', maxX], ['y', minY], ['y', maxY]] as const).some(([k, e]) => Math.abs(f.at[k] - e) <= EDGE && row.filter(q => Math.abs(q.at[k] - f.at[k]) <= 1.5).length >= ROW)
}
