// JLCPCB-Bestückungsdaten: BOM und CPL (Pick & Place) als CSV.
import type { Board, Footprint } from '../model'
import { isFiducial } from '../model'

const csv = (rows: string[][]) => rows.map(r => r.map(c => /[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c).join(',')).join('\r\n') + '\r\n'
// Teilenummern: feste Schlüssel 'LCSC', 'MPN', 'Manufacturer'; gelesen werden auch die üblichen anderen Schreibweisen.
export const LCSC_KEY = /^(lcsc|jlc|jlcpcb)(\s*(part)?\s*(#|no\.?|number)?)?$/i
export const MPN_KEY = /^(mpn|manufacturer[ _]?part([ _]?(number|#|no\.?))?|mfr[ _]?(part|no\.?|#))$/i
export const MAN_KEY = /^(manufacturer|hersteller|mfr)$/i
/** LCSC-Nummer (C und Ziffern, groß) aus den Zusatzangaben; '' = keine. */
export const lcscOf = (props: Record<string, string>): string => {
  for (const [k, v] of Object.entries(props)) if (LCSC_KEY.test(k.trim()) && /^C\d+$/i.test(v.trim())) return v.trim().toUpperCase()
  return ''
}
const firstOf = (props: Record<string, string>, re: RegExp) => { for (const [k, v] of Object.entries(props)) if (re.test(k.trim()) && v.trim()) return v.trim(); return '' }
/** Hersteller-Teilenummer (MPN) aus den Zusatzangaben. */
export const mpnOf = (props: Record<string, string>): string => firstOf(props, MPN_KEY)
/** Hersteller aus den Zusatzangaben ('Manufacturer', auch 'Hersteller'). */
export const manufacturerOf = (props: Record<string, string>): string => firstOf(props, MAN_KEY)
/** Setzt key auf value und entfernt alle anderen Schreibweisen (re); leerer Wert löscht. Gibt neue Angaben zurück. */
export function setAliased(props: Record<string, string>, key: string, re: RegExp, value: string): Record<string, string> {
  const out = Object.fromEntries(Object.entries(props).filter(([k]) => k !== key && !re.test(k.trim())))
  const v = value.trim()
  if (v) out[key] = v
  return out
}
/** LCSC-Nummer setzen (groß) oder mit '' löschen; andere Schreibweisen ('LCSC Part #' …) verschwinden. */
export const setLcsc = (props: Record<string, string>, code: string) => setAliased(props, 'LCSC', LCSC_KEY, code.trim().toUpperCase())
const refSort = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })

/** JLC-Klasse, wie EasyEDA sie beim Bauteil ablegt ('JLCPCB Part Class': „Basic Part", „Preferred Part", „Extended Part"). */
export const JLC_CLASS_KEY = /^(jlc|jlcpcb)\s*(part\s*)?class$/i
export function jlcClassOf(props: Record<string, string>): 'basic' | 'preferred' | 'extended' | undefined {
  const v = firstOf(props, JLC_CLASS_KEY).toLowerCase()
  return /basic/.test(v) ? 'basic' : /prefer/.test(v) ? 'preferred' : /extend/.test(v) ? 'extended' : undefined
}

/** jlcClass: Klasse aus dem Import (Stand der Quelldatei) – gilt nur, solange das JLC-Sortiment fehlt. */
export interface BomLine { value: string; refs: string[]; footprint: string; lcsc: string; jlcClass?: 'basic' | 'preferred' | 'extended' }

export function bomLines(board: Board): BomLine[] {
  const groups = new Map<string, BomLine>()
  for (const f of board.footprints) {
    if (f.excludeFromBom || f.dnp || !f.ref || !f.pads.some(p => p.type !== 'np_thru') || isFiducial(f)) continue
    const fp = f.lib.split(':').pop() ?? f.lib
    const lcsc = lcscOf(f.props)
    const key = `${f.value}|${fp}|${lcsc}`
    if (!groups.has(key)) groups.set(key, { value: f.value, refs: [], footprint: fp, lcsc })
    const g = groups.get(key)!
    g.refs.push(f.ref)
    const cls = lcsc ? jlcClassOf(f.props) : undefined
    if (cls && !g.jlcClass) g.jlcClass = cls
  }
  const lines = [...groups.values()]
  for (const l of lines) l.refs.sort(refSort)
  return lines.sort((a, b) => refSort(a.refs[0], b.refs[0]))
}

export function jlcBomCsv(board: Board): string {
  return csv([['Comment', 'Designator', 'Footprint', 'LCSC Part #'], ...bomLines(board).map(l => [l.value, l.refs.join(','), l.footprint, l.lcsc])])
}

/**
 * Gehäuse aus der KiCad-Bibliothek, deren Nulllage JLCPCB anders zählt (Werte der gängigen Umrechnungstabellen,
 * z. B. kicad-jlcpcb-tools). Der Wert wird zur Drehung addiert.
 */
const KICAD_ROT: [RegExp, number][] = [
  [/^SOT-223/i, 180], [/^SOT-23/i, 180], [/^SOT-353|^SOT-363|^SC-70/i, 180], [/^SOT-89/i, 180], [/^SOT-143/i, 180], [/^D_SOT-23/i, 180],
  [/^(SOIC|SOP|SSOP|TSSOP|MSOP|VSSOP|HTSSOP|TSOP)-/i, 270], [/^(QFN|DFN|LQFP|TQFP|VQFN|UQFN|WQFN|VSON|WSON|SON)-/i, 270],
  [/^CP_Elec_|^CP_EIA/i, 180], [/^LED_WS2812B_PLCC4|^LED_SK6812_PLCC4/i, 180]
]
export const fpName = (lib: string) => lib.split(':').pop() ?? lib
/** Stammt der Footprint aus der KiCad-Bibliothek (nur dann gilt die Umrechnungstabelle)? */
export function isKicadFootprint(board: Board, f: Footprint): boolean {
  if (board.source === 'kicad') return true
  return board.source === 'boardlab' && f.lib.includes(':') && !/^(EasyEDA|LCSC|Eigene|MountingHole):/i.test(f.lib)
}
/** Tabellenwert für ein Gehäuse aus der KiCad-Bibliothek (0 = keine Abweichung bekannt). */
export function kicadRotationHint(f: Footprint): number {
  const n = fpName(f.lib)
  for (const [re, deg] of KICAD_ROT) if (re.test(n)) return deg
  return 0
}
export interface CplCorrection { deg: number; from: 'eigene' | 'tabelle' | '' }
/**
 * Drehkorrektur für die JLC-Bestückungsliste. Eigene Werte (in der Bestückungsvorschau gesetzt) gelten für beide Seiten;
 * der Tabellenwert nur oben, weil die Umrechnung für die Unterseite je Bestücker-Vorschau verschieden ausfällt.
 */
export function cplCorrection(board: Board, f: Footprint): CplCorrection {
  const own = board.cplRot?.[fpName(f.lib)]
  if (own !== undefined) return { deg: ((own % 360) + 360) % 360, from: 'eigene' }
  if (f.side === 'top' && isKicadFootprint(board, f)) { const d = kicadRotationHint(f); if (d) return { deg: d, from: 'tabelle' } }
  return { deg: 0, from: '' }
}
export const cplParts = (board: Board) => board.footprints.filter(f => !f.excludeFromPos && !f.dnp && f.ref && !f.tht && f.pads.some(p => p.type === 'smd') && !isFiducial(f))

/** CPL im JLCPCB-Format. Koordinaten wie im KiCad-Gerber (y negiert), Drehung mit Korrektur für die JLC-Nulllage. */
export function jlcCplCsv(board: Board): string {
  const rows: string[][] = [['Designator', 'Val', 'Package', 'Mid X', 'Mid Y', 'Rotation', 'Layer']]
  const parts = cplParts(board)
  parts.sort((a, b) => refSort(a.ref, b.ref))
  for (const f of parts) {
    const rot = (((f.rot + cplCorrection(board, f).deg) % 360) + 360) % 360
    rows.push([f.ref, f.value, fpName(f.lib), `${f.at.x.toFixed(4)}mm`, `${(-f.at.y).toFixed(4)}mm`, String(+rot.toFixed(2)), f.side === 'top' ? 'top' : 'bottom'])
  }
  return csv(rows)
}
