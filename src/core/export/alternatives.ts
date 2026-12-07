// Günstigere Alternativen: für Widerstände und Keramikkondensatoren ohne LCSC-Nummer oder mit „Extended"-Teil
// ein Basic-/Preferred-Teil mit gleichem Wert und gleicher Bauform aus dem JLCPCB-Sortiment vorschlagen.
// Rechnet ohne Netz auf dem lokal gespeicherten Sortiment. Andere Bauteilarten (ICs, Dioden, Spulen) lassen sich
// nicht sicher am Wert erkennen und bleiben außen vor.
import type { Board, Footprint } from '../model'
import type { OnlinePart } from '../library/online'
import { bomLines } from './jlc'
import { assemblyKind, type PartInfo } from './order'
import { applyFieldEdits, planFieldEdits } from '../schematic/fields'

export type PassiveKind = 'R' | 'C'
export interface PassiveValue { kind: PassiveKind; value: number; volts?: number }
export interface Alternative {
  refs: string[]; value: string; footprint: string; pkg: string
  /** bisherige Nummer ('' = keine) und warum ein Vorschlag kommt */
  lcsc: string; reason: 'none' | 'extended'
  part: OnlinePart
  /** Stückpreis bisher (falls bekannt) und neu, bei der Menge der Position */
  saves: number
  note: string
}

const num = (s: string) => parseFloat(s.replace(',', '.'))
const R_MULT: Record<string, number> = { '': 1, r: 1, 'ω': 1, k: 1e3, m: 1e-3, M: 1e6 }
const C_MULT: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, 'μ': 1e-6 }

/** Widerstandswert in Ohm aus „10k", „4k7", „4,7 kΩ", „100R", „0R", „2R2", „1M" … */
export function parseOhms(text: string): number | undefined {
  const s = text.trim().replace(/ohm/i, 'Ω')
  const m = /^(\d+(?:[.,]\d+)?)\s*([RrΩkKmM]?)(\d*)(?:Ω|R)?(?![0-9A-Za-zµμ])/.exec(s)
  if (!m) return undefined
  const unit = m[2] === 'K' ? 'k' : m[2] === 'M' || m[2] === 'm' ? m[2] : m[2].toLowerCase()
  if (m[3] && (m[1].includes('.') || m[1].includes(',') || !m[2])) return undefined
  const mult = R_MULT[unit]; if (mult === undefined) return undefined
  return (m[3] ? num(m[1] + '.' + m[3]) : num(m[1])) * mult
}
/** Kapazität in Farad aus „100n", „0.1uF", „4u7", „10µF/16V" …; dazu die Spannung, wenn sie im Wert steht. */
export function parseFarads(text: string): { value: number; volts?: number } | undefined {
  const s = text.trim()
  const m = /^(\d+(?:[.,]\d+)?)\s*([pnuµμ])(\d*)F?(?![0-9A-Za-z])/.exec(s)
  if (!m || (m[3] && /[.,]/.test(m[1]))) return undefined
  const v = /(\d+(?:[.,]\d+)?)\s*(k?)V(?![A-Za-z])/.exec(s.slice(m[0].length))
  return { value: (m[3] ? num(m[1] + '.' + m[3]) : num(m[1])) * C_MULT[m[2]], volts: v ? num(v[1]) * (v[2] ? 1000 : 1) : undefined }
}
const SIZES = '01005|0201|0402|0603|0805|1206|1210|1812|2010|2512'
/** Bauform (0402 … 2512) aus dem Footprint-Namen, z. B. „R_0603_1608Metric" oder „C0402". */
export function chipSize(name: string): string {
  return new RegExp(`(?:^|[^0-9])(${SIZES})(?![0-9])`).exec(name.split(':').pop() ?? name)?.[1] ?? ''
}
/** Art und Wert eines Bauteils – nur wenn Bezeichner, Wert und Bauform eindeutig auf R oder C zeigen. */
export function passiveOf(f: Pick<Footprint, 'ref' | 'value' | 'lib'>): PassiveValue | undefined {
  const lib = f.lib.split(':').pop() ?? '', pre = /^[A-Za-z]+/.exec(f.ref)?.[0].toUpperCase() ?? ''
  if (pre === 'R' || (!pre && /^R[_0-9]/i.test(lib))) { const v = parseOhms(f.value); return v === undefined ? undefined : { kind: 'R', value: v } }
  if (pre === 'C' || (!pre && /^C[_0-9]/i.test(lib))) { const v = parseFarads(f.value); return v ? { kind: 'C', ...v } : undefined }
  return undefined
}

interface StockPassive { part: OnlinePart; kind: PassiveKind; value: number; volts: number; tol: number; diel: string }
const DIEL_RANK: Record<string, number> = { C0G: 0, NP0: 0, X7R: 1, X7S: 2, X6S: 2, X5R: 3, Y5V: 5 }

/** Sortiment nach Art, Bauform und Wert aufbereiten (einmal je Sortiment). */
export function indexStock(stock: OnlinePart[]): Map<string, StockPassive[]> {
  const out = new Map<string, StockPassive[]>()
  for (const part of stock) {
    const isR = /Chip Resistor/i.test(part.category), isC = /MLCC|Ceramic Capacitor/i.test(part.category)
    if ((!isR && !isC) || !chipSize(part.pkg)) continue
    const d = part.descr
    let value: number | undefined
    if (isR) { const m = /(\d+(?:\.\d+)?)\s*([mkM]?)Ω/.exec(d); if (m) value = parseFloat(m[1]) * R_MULT[m[2]] }
    else { const m = /(\d+(?:\.\d+)?)\s*([pnuµμ])F/.exec(d); if (m) value = parseFloat(m[1]) * C_MULT[m[2]] }
    if (value === undefined) continue
    const v = /(\d+(?:\.\d+)?)\s*(k?)V(?![A-Za-z])/.exec(d), t = /±\s*(\d+(?:\.\d+)?)\s*%/.exec(d)
    const e: StockPassive = { part, kind: isR ? 'R' : 'C', value, volts: v ? parseFloat(v[1]) * (v[2] ? 1000 : 1) : 0, tol: t ? parseFloat(t[1]) : 99, diel: /(C0G|NP0|X7R|X7S|X6S|X5R|Y5V)/.exec(d)?.[1] ?? '' }
    const key = `${e.kind}|${chipSize(part.pkg)}`
    if (!out.has(key)) out.set(key, [])
    out.get(key)!.push(e)
  }
  return out
}

const same = (a: number, b: number) => a === b || Math.abs(a - b) <= 1e-3 * Math.max(Math.abs(a), Math.abs(b))
const priceAt = (prices: { qty: number; price: number }[], first: number, n: number) => { let v = first; for (const t of [...prices].sort((a, b) => a.qty - b.qty)) if (n >= t.qty) v = t.price; return v }

/**
 * Vorschläge je Stücklistenposition. stock = Basic-/Preferred-Sortiment; parts = abgerufene Teiledaten (optional),
 * damit Positionen, die schon Basic sind, sicher erkannt und Ersparnisse beziffert werden.
 */
export function findAlternatives(board: Board, stock: OnlinePart[], parts?: Record<string, PartInfo | null>, qty = 5): Alternative[] {
  const idx = indexStock(stock), known = new Set(stock.map(p => p.code.toUpperCase()))
  const byRef = new Map(board.footprints.map(f => [f.ref, f]))
  const out: Alternative[] = []
  for (const l of bomLines(board)) {
    const f = byRef.get(l.refs[0]); if (!f || assemblyKind(f) !== 'smd') continue
    if (l.lcsc && (known.has(l.lcsc) || (parts?.[l.lcsc]?.jlc && parts[l.lcsc]!.jlc !== 'extended'))) continue // schon ohne Rüstkosten
    const pv = passiveOf(f), pkg = chipSize(l.footprint)
    if (!pv || !pkg) continue
    const cand = (idx.get(`${pv.kind}|${pkg}`) ?? []).filter(e => same(e.value, pv.value) && e.part.stock > 0 && (pv.volts === undefined || e.volts >= pv.volts))
    if (!cand.length) continue
    cand.sort((a, b) => (a.part.jlc === 'basic' ? 0 : 1) - (b.part.jlc === 'basic' ? 0 : 1)
      || (pv.kind === 'R' ? a.tol - b.tol : (DIEL_RANK[a.diel] ?? 4) - (DIEL_RANK[b.diel] ?? 4) || b.volts - a.volts)
      || b.part.stock - a.part.stock)
    const best = cand[0], need = l.refs.length * qty, old = l.lcsc ? parts?.[l.lcsc] : undefined
    const newCost = priceAt(best.part.prices, best.part.price, need) * need
    const saves = old ? priceAt(old.prices, old.price, need) * need + 3 - newCost : 0
    out.push({
      refs: l.refs, value: l.value, footprint: l.footprint, pkg, lcsc: l.lcsc, reason: l.lcsc ? 'extended' : 'none', part: best.part, saves,
      note: pv.kind === 'R' ? `±${best.tol === 99 ? '?' : best.tol} %` : [best.diel, best.volts ? best.volts + ' V' : '', best.tol === 99 ? '' : `±${best.tol} %`].filter(Boolean).join(', ')
    })
  }
  return out
}

/** Vorschläge übernehmen: setzt die LCSC-Nummer an allen Bauteilen der Position – auf der Platine und im Schaltplan. */
export function applyAlternatives(board: Board, alts: Alternative[]): Board {
  if (!alts.some(a => a.refs.length)) return board
  return applyFieldEdits(board, planFieldEdits(board, alts.map(a => ({ refs: a.refs, field: 'lcsc' as const, value: a.part.code }))), new Map()).board
}
