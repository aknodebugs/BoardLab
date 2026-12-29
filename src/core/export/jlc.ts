// JLCPCB-Bestückungsdaten: BOM und CPL (Pick & Place) als CSV.
import { isPin } from '../model'
import type { Board, Footprint } from '../model'
import { isFiducial } from '../model'
import { otherKind, otherValue, sameOrder, sameUnnumbered } from './partNumber'
import { catalogFit, familyZero, isPlaced, placementCenter, type CatalogPin, type CplZero } from './cplZero'

/** Text einer Zelle: Zeilenumbrüche und Tabulatoren werden Leerzeichen (jede Position bleibt eine Zeile); was eine Tabellenkalkulation als
 *  Formel ausführen würde, bekommt ein ' davor – Werte stammen auch aus fremden Dateien. „+5V" und „-12V" sind keine Formeln. */
export const csvText = (t: string) => { const s = t.replace(/[\r\n\t]+/g, ' ').trim(); return /^[=@]|^[+-].*[(|!]|^[+-]\s*\$?[A-Z]{1,3}\$?\d+$/i.test(s) ? "'" + s : s }
const csv = (rows: string[][]) => rows.map(r => r.map(csvText).map(c => /[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c).join(',')).join('\r\n') + '\r\n'
// Teilenummern: feste Schlüssel 'LCSC', 'MPN', 'Manufacturer'; gelesen werden auch die üblichen anderen Schreibweisen.
// Unterstrich, Bindestrich und Punkt zählen wie ein Leerzeichen („LCSC_PN", „Mfr. Part #", „Hersteller-Teilenr.")
export const LCSC_KEY = /^(lcsc|jlc|jlc ?pcb)([ _.-]*(part|code|pn|p\/n|teile[ _-]*(nummer|nr)|nummer|nr|number|num|no|#)[ _.-]*(number|nummer|num|nr|no|#)?)?[ _.:-]*$/i
export const MPN_KEY = /^(mpn|mfpn|(manufacturer|mfr|mfg|hersteller)[ _.-]*(part|pn|p\/n|teile[ _-]*(nummer|nr)|nummer|nr|number|no|#)[ _.-]*(number|nummer|num|nr|no|#)?)[ _.:-]*$/i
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
export interface BomLine { value: string; refs: string[]; footprint: string; lcsc: string; /** Hersteller-Teilenummer; trennt Positionen nur, solange keine LCSC-Nummer sagt, was bestellt wird */ mpn?: string; /** Hersteller-Teilenummer zu einer Position mit LCSC-Nummer, nur zur Kontrolle und für andere Lieferanten */ mpnInfo?: string; jlcClass?: 'basic' | 'preferred' | 'extended' }

/** Was eine Position der Stückliste ausmacht */
export interface BomItem { ref: string; value: string; fp: string; lcsc: string; mpn: string }
/**
 * Positionen: gleiche Bauform, gleiche Teilenummer und ein Wert, der dasselbe meint („10k", „10K", „10 kΩ"). Zwei Teilenummern (0,1 µF und
 * 1 µF unter demselben Text) kommen nie in eine Zeile, sonst käme überall dasselbe Teil hinein. Dieselbe LCSC-Nummer mit einem anderen Wert
 * bleibt getrennt: Dann stimmt an einem der Teile etwas nicht (numberConflicts).
 */
export function positions<T extends BomItem>(items: T[]): T[][] {
  const groups = new Map<string, T[][]>()
  for (const f of items) {
    const key = JSON.stringify([f.fp, f.lcsc, f.lcsc ? '' : f.mpn.toUpperCase()]), same = groups.get(key) ?? groups.set(key, []).get(key)!
    const g = same.find(g => g.every(o => bySwitch(o) && bySwitch(f) || o.value === f.value || (f.lcsc ? sameOrder : sameUnnumbered)(f.ref, o.value, f.value) && o.ref.replace(/\d.*/, '') === f.ref.replace(/\d.*/, '')))
    if (g) g.push(f); else same.push([f])
  }
  return [...groups.values()].flat()
}
/** Am Taster steht als Wert seine Aufgabe (RESET, START): Bestellt wird trotzdem ein Teil in einer Zeile */
const bySwitch = (f: BomItem) => !!f.lcsc && /^SW\d/.test(f.ref)
/** Dieselbe LCSC-Nummer an Widerständen, Kondensatoren oder Spulen mit verschiedenen Werten oder an verschiedenen Arten: Mindestens eine Angabe ist falsch. */
export function numberConflicts(lines: BomLine[]): { lcsc: string; lines: BomLine[] }[] {
  const by = new Map<string, BomLine[]>()
  for (const l of lines) if (l.lcsc) by.set(l.lcsc, [...by.get(l.lcsc) ?? [], l])
  return [...by].filter(([, ls]) => ls.some((a, i) => ls.slice(i + 1).some(b => otherValue(a.refs[0], a.value, b.value) || otherKind(a.refs[0], a.value, b.refs[0], b.value)))).map(([lcsc, lines]) => ({ lcsc, lines }))
}

export const bomLines = (board: Board): BomLine[] => bomGroups(board).map(g => g.line)
/** Zeilen der Stückliste mit ihren Bauteilen: Doppelt vergebene Bezeichner lassen sich über den Namen nicht zurücksuchen */
export function bomGroups(board: Board): { line: BomLine; parts: Footprint[] }[] {
  const parts = board.footprints.filter(f => !(f.excludeFromBom || f.dnp || !f.ref || !f.pads.some(p => isPin(p)) || isFiducial(f)))
    .map(f => ({ ref: f.ref, value: f.value, fp: f.lib.split(':').pop() ?? f.lib, lcsc: lcscOf(f.props), mpn: mpnOf(f.props), f }))
  const lines = positions(parts).map(g => {
    const { fp, lcsc, mpn } = g[0], info = lcsc ? g.find(x => x.mpn)?.mpn : undefined, cls = lcsc ? g.map(x => jlcClassOf(x.f.props)).find(Boolean) : undefined
    const l: BomLine = { value: bySwitch(g[0]) && g.some(x => x.value !== g[0].value) ? 'Taster' : labels(g), refs: g.map(x => x.ref), footprint: fp, lcsc, ...(!lcsc && mpn ? { mpn } : {}), ...(info ? { mpnInfo: info } : {}), ...(cls ? { jlcClass: cls } : {}) }
    l.refs.sort(refSort)
    return { line: l, parts: g.map(x => x.f).sort((a, b) => refSort(a.ref, b.ref)) }
  })
  return lines.sort((a, b) => refSort(a.line.refs[0], b.line.refs[0]))
}

/** Aus mehreren Schreibweisen die mit den meisten Angaben („10k 1%" vor „10k"), sonst die erste */
const fullest = (values: string[]) => { const n = (t: string) => t.match(/\d+/g)?.length ?? 0; return values.reduce((a, b) => n(b) > n(a) ? b : a) }
/** Beschriftung an Steckern („Motor", „Akku"): Unter einer Bestellnummer stehen alle da, sonst fehlte eine auf der Liste */
const labels = (g: BomItem[]) => { const all = [...new Set(g.map(x => x.value))]; return /^(J|X|H|S)\d/.test(g[0].ref) && all.length > 1 ? all.join(' / ') : fullest(g.map(x => x.value)) }

/** Stückliste für JLCPCB. Bestellt wird nach der LCSC-Nummer; die Hersteller-Teilenummer steht dahinter, sobald ein Teil eine hat – zur Kontrolle, und bei Teilen ohne LCSC-Nummer als Einziges, was sie bestimmt. */
export function jlcBomCsv(board: Board): string {
  const lines = bomLines(board), mpn = lines.some(l => l.mpn ?? l.mpnInfo)
  return csv([['Comment', 'Designator', 'Footprint', 'LCSC Part #', ...(mpn ? ['Manufacturer Part Number'] : [])], ...lines.map(l => [l.value, l.refs.join(','), l.footprint, l.lcsc, ...(mpn ? [l.mpn ?? l.mpnInfo ?? ''] : [])])])
}

export const fpName = (lib: string) => lib.split(':').pop() ?? lib
/** Drehkorrektur für die JLC-Bestückungsliste; sure=false → Drehung ist nicht belegt und muss in der Bestellvorschau angesehen werden (why = Grund). */
export type CplCorrection = CplZero
/** Schlüssel für Board.cplZero: LCSC-Nummer und Bauform – die Nulllage gehört zum bestellten Teil, nicht zur Bauform allein. */
export const cplKey = (f: Footprint) => `${lcscOf(f.props)}|${fpName(f.lib)}`
/**
 * Reihenfolge: eigener Wert (in der Bestückungsvorschau gesetzt) → Abgleich mit der Katalog-Bauform der LCSC-Nummer (Board.cplZero,
 * siehe learnCplZero) → Bauform (cplZero.ts). Gilt für beide Seiten; gezählt wird immer in der Draufsicht der Bauform.
 */
export function cplCorrection(board: Board, f: Footprint): CplCorrection {
  const own = board.cplRot?.[fpName(f.lib)]
  if (own !== undefined && Number.isFinite(own)) return { deg: ((own % 360) + 360) % 360, from: 'eigene', sure: true, why: 'von Hand gesetzt' }
  const cat = lcscOf(f.props) ? board.cplZero?.[cplKey(f)] : undefined
  if (cat !== undefined && Number.isFinite(cat)) return { deg: ((cat % 360) + 360) % 360, from: 'katalog', sure: true, why: `mit der Katalog-Bauform von ${lcscOf(f.props)} abgeglichen` }
  return familyZero(board, f)
}
/** Merkt sich die Nulllagen aus den Katalog-Bauformen (nur eindeutige). Gibt dieselbe Platine zurück, wenn nichts dazukommt. */
export function learnCplZero(board: Board, parts: Record<string, { footprint?: Footprint; pins?: CatalogPin[] } | null | undefined>): Board {
  const out: Record<string, number> = { ...(board.cplZero ?? {}) }
  let changed = false
  for (const f of cplParts(board)) {
    const p = parts[lcscOf(f.props)]
    if (!p?.footprint) continue
    const r = catalogFit(board, f, p.footprint, p.pins), key = cplKey(f)
    if (r.fit && r.sure) { if (out[key] !== r.deg) { out[key] = r.deg; changed = true } } else if (key in out) { delete out[key]; changed = true }
  }
  return changed ? { ...board, cplZero: out } : board
}
/** Teile, die der Automat setzt: SMD und gemischte (SMD-Pads mit Durchsteck-Laschen). Rein bedrahtete stehen nicht darin. */
export const cplParts = (board: Board) => board.footprints.filter(f => !f.excludeFromPos && !f.dnp && f.ref && isPlaced(f) && !isFiducial(f))

/** Eine Zeile der Bestückungsliste: Mitte (y nach oben wie im Gerber) und Drehung, wie sie in der Datei stehen. */
export interface CplRow { ref: string; value: string; pkg: string; x: number; y: number; rot: number; side: 'top' | 'bottom'; zero: CplCorrection }
export function cplRow(board: Board, f: Footprint): CplRow {
  const zero = cplCorrection(board, f), c = placementCenter(f)
  // unten zählt die Ansicht von unten: 180° − Drehung (Herleitung in cplZero.ts)
  const rot = +((((f.side === 'top' ? f.rot : 180 - f.rot) + zero.deg) % 360 + 360) % 360).toFixed(2) % 360
  return { ref: f.ref, value: f.value, pkg: fpName(f.lib), x: c.x, y: -c.y, rot, side: f.side, zero }
}
export const cplRows = (board: Board): CplRow[] => cplParts(board).sort((a, b) => refSort(a.ref, b.ref)).map(f => cplRow(board, f))
/** Teile, deren Drehung in der Liste nicht belegt ist, zusammengefasst nach Bauform – nie stillschweigend ausgeben. */
export function cplToCheck(board: Board): { refs: string[]; pkg: string; why: string }[] {
  const m = new Map<string, { refs: string[]; pkg: string; why: string }>()
  for (const r of cplRows(board)) if (!r.zero.sure) { const k = r.pkg + '|' + r.zero.why, g = m.get(k); if (g) g.refs.push(r.ref); else m.set(k, { refs: [r.ref], pkg: r.pkg, why: r.zero.why }) }
  return [...m.values()]
}
/** Begleittext zur Bestückungsliste; '' = jede Drehung ist belegt. */
export function cplCheckText(board: Board): string {
  const l = cplToCheck(board)
  if (!l.length) return ''
  return ['Bestückungsliste: Drehung dieser Bauteile bitte in der Bestellvorschau prüfen (Pin 1 bzw. Kathode).', 'Die Datei enthält für sie den wahrscheinlichsten Wert, er ist aber nicht belegt.', '', ...l.map(g => `${g.refs.join(', ')}  (${g.pkg}): ${g.why}`)].join('\r\n') + '\r\n'
}

/** CPL im JLCPCB-Format. Koordinaten wie im KiCad-Gerber (y negiert), Mitte aus den Pads, Drehung in der Zählweise von JLCPCB. */
export function jlcCplCsv(board: Board): string {
  const mm = (v: number) => `${(+v.toFixed(4) || 0).toFixed(4)}mm`
  return csv([['Designator', 'Val', 'Package', 'Mid X', 'Mid Y', 'Rotation', 'Layer'], ...cplRows(board).map(r => [r.ref, r.value, r.pkg, mm(r.x), mm(r.y), String(r.rot), r.side])])
}
