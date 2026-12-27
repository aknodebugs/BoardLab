// Datenblätter im Projekt (Board.datasheets): Zuordnung zum Bauteiltyp, Bereinigung beim Laden, Größenbegrenzung.
// Gespeichert wird nicht das PDF, sondern der Auszug mit Zitaten, dazu Dateiname, Größe und SHA-256 der Datei.
import type { Board, Footprint } from '../model'
import { mpnOf } from '../export/jlc'
import { extractDatasheet } from './extract'
import type { PdfText } from './pdf'
import type { DsEntry, DsExtract, DsMap, DsPin, DsRef, DsRow, DsSpec, DsText, Fund, Konfidenz } from './types'

/** höchstens so viele Datenblätter je Projekt, und höchstens so viele Bytes Auszug je Datenblatt */
export const MAX_SHEETS = 40
export const MAX_ENTRY_BYTES = 90_000

/** Schlüssel eines Bauteiltyps: Großbuchstaben und Ziffern der Teilenummer */
export const dskey = (mpn: string): string => mpn.toUpperCase().replace(/[^A-Z0-9]/g, '')

/** Teilenummer eines Bauteils: Feld MPN, sonst Wert */
export const partNumberOf = (f: Footprint): string => (mpnOf(f.props) || f.value || '').trim()

/** Zwei Teilenummern gehören zum selben Typ: gleich, oder eine ist der Anfang der anderen (Gehäuse-/Verpackungssuffix, z. B. TPS54360DDA ↔ TPS54360) */
export function samePart(a: string, b: string): boolean {
  const x = dskey(a), y = dskey(b)
  if (!x || !y) return false
  if (x === y) return true
  const [s, l, raw] = x.length <= y.length ? [x, y, b] : [y, x, a]
  if (s.length < 5 || !l.startsWith(s)) return false
  // Zusatz hinter der Teilenummer beginnt mit einem Buchstaben (Gehäuse, Verpackung, Variante) – nicht mit einer Ziffer (TPS5436 ≠ TPS54360)
  if (/^[A-Z]/.test(l.slice(s.length))) return true
  // … außer, der Hersteller trennt damit die Ausgangsspannung ab: AMS1117-3.3 steht im Datenblatt des AMS1117
  let n = 0, i = 0; while (n < s.length) if (/[A-Z0-9]/i.test(raw[i++])) n++
  return /^[\s_/-]+\d{1,2}(?:[.,V]\d{1,2})?V?(?![\dA-Z.,])/i.test(raw.slice(i))
}

/** Datenblatt zu einem Bauteil: über MPN-Feld, Wert oder LibRef; der genaueste Treffer gewinnt. */
export function datasheetFor(board: Pick<Board, 'datasheets'>, f: Footprint): DsEntry | undefined {
  const map = board.datasheets
  if (!map) return undefined
  const names = [mpnOf(f.props), f.value, f.props.LibRef].filter((x): x is string => !!x)
  let best: DsEntry | undefined, bestScore = 0
  for (const e of Object.values(map)) for (const n of names) {
    if (!samePart(e.mpn, n)) continue
    const score = dskey(e.mpn) === dskey(n) ? 3 : 1
    if (score > bestScore) { best = e; bestScore = score }
  }
  return best
}
/** Bauteile eines Projekts, die zu diesem Datenblatt gehören */
export const partsOf = (board: Board, e: DsEntry): Footprint[] => board.footprints.filter(f => f.ref && datasheetFor({ datasheets: { [dskey(e.mpn)]: e } }, f))

export function makeEntry(mpn: string, pdf: PdfText, file: string, today = new Date().toISOString().slice(0, 10)): DsEntry {
  return fit({ mpn: mpn.trim(), file, sha: pdf.sha, size: pdf.size, pages: pdf.numPages, added: today, extract: extractDatasheet(pdf) })
}

export function withDatasheet(board: Board, e: DsEntry): Board {
  const map: DsMap = { ...(board.datasheets ?? {}) }
  const k = dskey(e.mpn)
  if (!k) throw new Error('Das Datenblatt braucht einen Bauteiltyp bzw. eine Hersteller-Teilenummer.')
  if (!map[k] && Object.keys(map).length >= MAX_SHEETS) throw new Error(`Höchstens ${MAX_SHEETS} Datenblätter je Projekt.`)
  map[k] = fit(e)
  return { ...board, datasheets: map }
}
export function withoutDatasheet(board: Board, mpn: string): Board {
  const map: DsMap = { ...(board.datasheets ?? {}) }
  delete map[dskey(mpn)]
  const b: Board = { ...board, datasheets: map }
  if (!Object.keys(map).length) delete b.datasheets
  return b
}

// ---------------------------------------------------------------- Bereinigung beim Laden

const str = (v: unknown, n = 300): string | undefined => typeof v === 'string' ? v.slice(0, n) : undefined
const num = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) ? v : undefined
const conf = (v: unknown): Konfidenz => v === 'hoch' || v === 'mittel' ? v : 'niedrig'
const page = (v: unknown): number => { const n = num(v); return n && n >= 1 && n <= 5000 ? Math.floor(n) : 1 }
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function fund(o: Record<string, unknown>): Fund { return { page: page(o.page), quote: str(o.quote, 240) ?? '', conf: conf(o.conf) } }
function text(v: unknown): DsText | undefined { return isObj(v) && typeof v.text === 'string' ? { ...fund(v), text: v.text.slice(0, 200) } : undefined }
const KINDS = ['spannung', 'strom', 'temperatur', 'leistung', 'frequenz', 'sonst']
function row(v: unknown): DsRow | undefined {
  if (!isObj(v) || typeof v.unit !== 'string' || typeof v.name !== 'string') return undefined
  const r: DsRow = { ...fund(v), name: v.name.slice(0, 160), unit: v.unit.slice(0, 12), kind: KINDS.includes(v.kind as string) ? v.kind as DsRow['kind'] : 'sonst' }
  for (const k of ['min', 'typ', 'max'] as const) { const n = num(v[k]); if (n !== undefined) r[k] = n }
  const rl = isObj(v.rel) && typeof v.rel.pin === 'string' && num(v.rel.add) !== undefined ? { pin: v.rel.pin.slice(0, 24), add: num(v.rel.add)! } : undefined
  if (rl) r.rel = rl
  if (r.min === undefined && r.typ === undefined && r.max === undefined && !rl) return undefined
  const sy = str(v.symbol, 24), gr = str(v.group, 80), no = str(v.note, 200)
  if (sy) r.symbol = sy; if (gr) r.group = gr; if (no) r.note = no
  return r
}
function pin(v: unknown): DsPin | undefined {
  if (!isObj(v) || typeof v.name !== 'string' || typeof v.num !== 'string') return undefined
  const p: DsPin = { ...fund(v), num: v.num.slice(0, 40), name: v.name.slice(0, 40) }
  const t = str(v.type, 20), f = str(v.func, 200); if (t) p.type = t; if (f) p.func = f
  return p
}
function ref(v: unknown): DsRef | undefined {
  if (!isObj(v) || typeof v.unit !== 'string') return undefined
  const r: DsRef = { ...fund(v), symbol: str(v.symbol, 12) ?? 'VREF', name: str(v.name, 120) ?? '', unit: v.unit.slice(0, 8) }
  for (const k of ['min', 'typ', 'max'] as const) { const n = num(v[k]); if (n !== undefined) r[k] = n }
  return r.min === undefined && r.typ === undefined && r.max === undefined ? undefined : r
}
function spec(v: unknown): DsSpec | undefined {
  if (!isObj(v) || typeof v.unit !== 'string' || !['vin', 'vout', 'iq', 'fsw'].includes(v.key as string)) return undefined
  const s: DsSpec = { ...fund(v), key: v.key as DsSpec['key'], label: str(v.label, 40) ?? String(v.key), unit: v.unit.slice(0, 8) }
  for (const k of ['min', 'typ', 'max'] as const) { const n = num(v[k]); if (n !== undefined) s[k] = n }
  return s
}
const list = <T>(v: unknown, f: (x: unknown) => T | undefined, max: number): T[] => Array.isArray(v) ? v.slice(0, max).map(f).filter((x): x is T => x !== undefined) : []

function extract(v: unknown): DsExtract {
  const o = isObj(v) ? v : {}
  return { title: text(o.title), part: text(o.part), abs: list(o.abs, row, 80), rec: list(o.rec, row, 80), pins: list(o.pins, pin, 250), refs: list(o.refs, ref, 6), specs: list(o.specs, spec, 8), notes: list(o.notes, x => str(x, 240), 12) }
}
/** Größe begrenzen: erst die Beschreibungen der Pins kürzen, dann Pins, dann Zeilen niedriger Konfidenz weglassen */
function fit(e: DsEntry): DsEntry {
  const size = (x: DsEntry) => JSON.stringify(x).length
  if (size(e) <= MAX_ENTRY_BYTES) return e
  const x = e.extract
  let out: DsEntry = { ...e, extract: { ...x, pins: x.pins.map(p => ({ ...p, func: p.func?.slice(0, 60), quote: p.quote.slice(0, 80) })) } }
  if (size(out) > MAX_ENTRY_BYTES) out = { ...out, extract: { ...out.extract, pins: out.extract.pins.slice(0, 120) } }
  if (size(out) > MAX_ENTRY_BYTES) out = { ...out, extract: { ...out.extract, abs: out.extract.abs.filter(r => r.conf !== 'niedrig'), rec: out.extract.rec.filter(r => r.conf !== 'niedrig') } }
  return out
}

/** Verzeichnis beim Laden bereinigen: kaputte Einträge fallen weg; leer → undefined (Feld wird entfernt) */
export function sanitizeDatasheets(raw: unknown): DsMap | undefined {
  if (!isObj(raw)) return undefined
  const out: DsMap = {}
  for (const [, v] of Object.entries(raw).slice(0, MAX_SHEETS)) {
    if (!isObj(v) || typeof v.mpn !== 'string' || !dskey(v.mpn)) continue
    const e: DsEntry = {
      mpn: v.mpn.slice(0, 60), file: str(v.file, 200) ?? '', sha: typeof v.sha === 'string' && /^[0-9a-f]{64}$/.test(v.sha) ? v.sha : '',
      size: num(v.size) ?? 0, pages: page(v.pages), added: str(v.added, 10) ?? '', extract: extract(v.extract)
    }
    out[dskey(e.mpn)] = fit(e)
  }
  return Object.keys(out).length ? out : undefined
}
