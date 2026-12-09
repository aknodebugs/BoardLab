// Datenblatt-Auszug → Prüfung: Absolute-Maximum-Spannungen gegen die verfolgten Netzspannungen, Referenzspannung für die Checkliste.
// Eine Grenze wird nur geprüft, wenn der Pinname im Schaltplan sicher zum Datenblatt passt (gleicher Name); sonst steht ein Hinweis
// „Zuordnung prüfen“. Alle Werte stammen aus automatischer Lesung und sind so gekennzeichnet – nie als gesichert.
import type { Board, Footprint } from '../model'
import type { ReviewFinding } from '../review/review'
import { padRoles } from '../review/voltages'
import { datasheetFor } from './store'
import { toBase } from './units'
import type { DsEntry, DsRef, DsRow } from './types'

/** Rechenregel: Betriebsspannung sollte höchstens so viel der Absolute-Maximum-Grenze erreichen (Richtwert, kein Datenblattwert) */
export const DERATING = 0.8

const f2 = (v: number) => (Math.round(v * 100) / 100).toString().replace('.', ',')
/** Kennzeichnung der Herkunft, überall gleich */
export const dsSource = (e: DsEntry, r: { page: number; quote?: string }, quote = true) => `Datenblatt ${e.file || e.mpn} S. ${r.page}, automatisch gelesen – bitte prüfen${quote && r.quote ? `: „${r.quote}“` : ''}`

const GND = /^(?:A?P?S?GND\w*|VSS\w*|0V|COM|EP|PAD)$/i
const normPin = (s: string) => s.toUpperCase().replace(/~\{|\}|[\s_]/g, '').replace(/PIN$/, '')

/** Pin und Bezug einer Tabellenzeile: „VIN to GND“ → VIN gegen GND; „Supply voltage, VCC“ → VCC (gegen Masse angenommen, wie in Datenblättern üblich) */
export function rowPin(r: DsRow): { pin?: string; skip?: string } {
  const t = r.name
  if (/\b(?:between|across|differential)\b/i.test(t) || /\bdifferential\b/i.test(r.group ?? '')) return { skip: 'Spannung zwischen zwei Pins' }
  const m = t.match(/^([A-Za-z][A-Za-z0-9_/+\-]{0,11})\s+to\s+([A-Za-z][A-Za-z0-9_]{0,9})\b/i)
  if (m) return GND.test(m[2]) ? { pin: m[1] } : { skip: `Bezug ${m[2]} statt Masse` }
  // sonst das Formelzeichen (VCC, VIN, SW …); Formelzeichen wie VDS, VGS, VCBO bezeichnen keine Pins und passen später nicht zu einem Pinnamen
  const s = r.symbol ?? t.split(/\s+/)[0]
  return s ? { pin: s } : {}
}

export interface LimitUse {
  ref: string; part: string; entry: DsEntry; row: DsRow
  pin?: string; pads: { num: string; net: string; v: number }[]
  /** nicht prüfbar: Grund (Zuordnung unsicher, Spannung unbekannt …) */
  open?: string
}

/** Zeilen „Absolute Maximum“ des Datenblatts den Pins eines Bauteils zuordnen und mit den bekannten Netzspannungen vergleichen */
export function datasheetFindings(board: Board, volts: Map<number, { v: number }>): ReviewFinding[] {
  const out: ReviewFinding[] = []
  if (!board.datasheets) return out
  for (const f of board.footprints) {
    if (!f.ref || f.dnp) continue
    const e = datasheetFor(board, f)
    if (!e) continue
    const rows = e.extract.abs.filter(r => r.kind === 'spannung' && (r.min !== undefined || r.max !== undefined))
    if (!rows.length) continue
    const roles = padRoles(board, f)
    const byName = new Map<string, string[]>()
    for (const [num, nm] of roles) for (const part of nm.split('/')) { const k = normPin(part); if (k) byName.set(k, [...(byName.get(k) ?? []), num]) }
    const unmatched: string[] = []
    const name = `${f.ref} (${e.mpn})`
    for (const r of rows) {
      const { pin, skip } = rowPin(r)
      if (skip) continue
      const nums = pin ? byName.get(normPin(pin)) : undefined
      if (!pin || !nums?.length) { unmatched.push(`${r.symbol ?? r.name} (S. ${r.page})`); continue }
      const base = (x: number | undefined) => x === undefined ? undefined : toBase(x, r.unit)?.v
      const max = base(r.max), min = base(r.min)
      const pads = [...new Set(nums)].map(n => f.pads.find(p => p.num === n)).filter((p): p is NonNullable<typeof p> => !!p && p.net > 0)
      for (const pad of pads) {
        const v = volts.get(pad.net)?.v
        if (v === undefined) continue
        const net = board.nets[pad.net]
        const certain = r.conf !== 'niedrig' && !r.note
        const src = dsSource(e, r)
        const lim = [max !== undefined ? `Maximum ${f2(max)} V` : '', min !== undefined ? `Minimum ${f2(min)} V` : ''].filter(Boolean).join(', ')
        const hint = certain ? '' : ' Die Zeile wurde unsicher gelesen (niedrige Konfidenz oder mehrere Varianten in der Tabelle) – Wert im Datenblatt nachsehen.'
        const base2 = { category: 'Schaltung' as const, rule: 'datasheet-limit', refs: [f.ref], at: pad.at }
        if ((max !== undefined && v > max) || (min !== undefined && v < min)) {
          out.push({ ...base2, severity: certain ? 'error' : 'warn', title: `${name}: ${pin} an ${net} über der Absolute-Maximum-Grenze`,
            detail: `Am Pin ${pad.num} (${pin}, Netz ${net}) liegen ${f2(v)} V an, die Absolute-Maximum-Grenze laut Datenblatt ist ${lim}. Über diesem Wert kann das Bauteil dauerhaft Schaden nehmen.${hint}`, source: src })
        } else if (max !== undefined && max > 0 && v > max * DERATING) {
          out.push({ ...base2, severity: 'warn', title: `${name}: ${pin} an ${net} über ${Math.round(DERATING * 100)} % der Absolute-Maximum-Grenze`,
            detail: `Am Pin ${pad.num} (${pin}, Netz ${net}) liegen ${f2(v)} V an, ${Math.round(v / max * 100)} % von ${f2(max)} V (Absolute Maximum laut Datenblatt). Als Richtwert sollen Betriebswerte höchstens ${Math.round(DERATING * 100)} % der Absolute-Maximum-Werte erreichen (Faustregel, kein Datenblattwert); Spannungsspitzen beim Einschalten mitbedenken.${hint}`, source: src })
        }
      }
    }
    if (unmatched.length) {
      out.push({ severity: 'info', category: 'Schaltung', rule: 'datasheet-limit', refs: [f.ref], title: `${name}: ${unmatched.length} Grenzwert${unmatched.length === 1 ? '' : 'e'} aus dem Datenblatt ohne sichere Pin-Zuordnung – Zuordnung prüfen`,
        detail: `Gelesen (Absolute Maximum): ${unmatched.slice(0, 8).join(', ')}${unmatched.length > 8 ? ' …' : ''}. Der Pinname im Schaltplan stimmt nicht sicher mit dem Datenblatt überein (oder das Symbol hat keine Pinnamen), deshalb wird nicht gegen die Netzspannung geprüft. Die Werte stehen im Reiter Datenblätter.`,
        source: dsSource(e, { page: rows[0].page }, false) })
    }
  }
  return out
}

// ---------------------------------------------------------------- Referenzspannung

export interface DsVref { vref: number; min?: number; max?: number; symbol: string; label: string; page: number; file: string }
/** Referenz-/Rückkopplungsspannung aus dem Datenblatt in Volt, nur wenn eindeutig: mittlere oder hohe Konfidenz, alle Kandidaten stimmen überein */
export function datasheetVref(board: Pick<Board, 'datasheets'>, f: Footprint): DsVref | undefined {
  const e = datasheetFor(board, f)
  if (!e) return undefined
  const cand = e.extract.refs.filter(r => r.conf !== 'niedrig')
    .map(r => { const m = r.min === undefined ? undefined : toBase(r.min, r.unit)?.v, x = r.max === undefined ? undefined : toBase(r.max, r.unit)?.v, t = r.typ === undefined ? undefined : toBase(r.typ, r.unit)?.v
      const typ = t ?? (m !== undefined && x !== undefined ? (m + x) / 2 : undefined)
      return typ === undefined ? undefined : { r, typ, min: m, max: x } })
    .filter((c): c is { r: DsRef; typ: number; min: number | undefined; max: number | undefined } => !!c)
  if (!cand.length) return undefined
  if (cand.some(c => Math.abs(c.typ - cand[0].typ) > 0.02 * cand[0].typ)) return undefined // mehrdeutig (mehrere Bedingungen/Varianten)
  const best = cand.find(c => c.min !== undefined && c.max !== undefined) ?? cand[0]
  const band = best.min !== undefined && best.max !== undefined ? ` ${f2(best.min)}–${f2(best.max)} V, typ. ${f2(best.typ)} V` : ` typ. ${f2(best.typ)} V`
  return { vref: best.typ, min: best.min, max: best.max, symbol: best.r.symbol, page: best.r.page, file: e.file || e.mpn, label: `${dsSource(e, best.r, false)} (${best.r.symbol}${band})` }
}
