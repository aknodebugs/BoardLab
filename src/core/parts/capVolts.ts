// Nennspannung eines Kondensators: Was im Wert steht und was bestellt wird, können sich widersprechen. Bestückt wird das bestellte Teil.
import type { Footprint } from '../model'
import { PART_META } from '../design/partMeta.gen'
import { lcscOf, mpnOf } from '../export/jlc'
import { capOf } from '../export/partNumber'
import { catalogLimits } from './catalog'
import { capRating } from './resolve'

/** Nennspannung des bestellten Teils: aus dem Bestellschlüssel des Herstellers, sonst aus dem Katalogtext */
export function orderedVolts(f: Footprint): { v: number; from: string } | undefined {
  const mpn = (mpnOf(f.props) || PART_META[lcscOf(f.props) ?? '']?.mpn || f.value).toUpperCase().replace(/\s+/g, ''), n = capOf(mpn).volts; if (n) return { v: n, from: `aus Teilenummer ${mpn}` }
  const k = catalogLimits(f); return k?.volts ? { v: k.volts, from: `aus Katalog (${k.code})` } : undefined
}
/** Gemeinsamer Leser; nennt das bestellte Teil weniger, zählt es. Ohne Angabe im Wert das bestellte Teil, sonst die Angabe im Footprintnamen („…100V47UF…") */
export function ratedVolts(f: Footprint): { v: number; from: string } | undefined {
  const r = capRating(f), o = orderedVolts(f); if (r && !(o && o.v < r * 0.98)) return { v: r, from: 'Wert oder Bauteilfeld' }
  if (o) return o
  const m = /(?<![\d.])(\d{1,3}(?:\.\d)?)V\d+(?:\.\d+)?UF/i.exec(f.lib.split(':').pop() ?? ''); return m ? { v: +m[1], from: 'Footprintname' } : undefined
}
