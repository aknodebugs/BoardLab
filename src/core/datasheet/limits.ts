// Datenblatt-Auszug → Prüfung: Absolute-Maximum-Spannungen gegen die verfolgten Netzspannungen, Referenzspannung für die Checkliste.
// Eine Grenze wird nur geprüft, wenn der Pinname im Schaltplan sicher zum Datenblatt passt (gleicher Name); sonst steht ein Hinweis
// „Zuordnung prüfen“. Alle Werte stammen aus automatischer Lesung und sind so gekennzeichnet – nie als gesichert.
import type { Board, Footprint } from '../model'
import type { ReviewFinding } from '../review/review'
import { padRoles, regulatorNets } from '../review/voltages'
import { netCurrents } from '../current/ampacity'
import { datasheetFor } from './store'
import { fmtNum, toBase } from './units'
import type { DsEntry, DsRow } from './types'

/** Rechenregel: Betriebsspannung sollte höchstens so viel der Absolute-Maximum-Grenze erreichen (Richtwert, kein Datenblattwert) */
export const DERATING = 0.8

const f2 = (v: number) => (Math.round(v * 100) / 100).toString().replace('.', ',')
/** Kennzeichnung der Herkunft, überall gleich */
export const dsSource = (e: DsEntry, r: { page: number; quote?: string }, quote = true) => `Datenblatt ${e.file || e.mpn} S. ${r.page}, automatisch gelesen – bitte prüfen${quote && r.quote ? `: „${r.quote}“` : ''}`

const f3 = (v: number) => (Math.round(v * 1000) / 1000).toString().replace('.', ',')
/** Versorgungspins: nur dort ist eine zu kleine Spannung ein Fehler */
const SUPPLY = /^[AP]?V(?:IN|CC|DD|S|SUP|BAT|M)[A-Z0-9]?$/
const GND = /^(?:A?P?S?GND\w*|VSS\w*|0V|COM|EP|PAD)$/i
const normPin = (s: string) => s.toUpperCase().replace(/~\{|\}|[\s_]/g, '').replace(/PIN$/, '')

const PINWORD = /^[A-Z][A-Z0-9_/+\-]{0,11}$/
/** Pins und Bezug einer Tabellenzeile: „VIN to GND“ → VIN gegen GND; „AVIN, PVIN“ → beide; „Supply voltage, VCC“ → VCC (gegen Masse angenommen, wie in Datenblättern üblich) */
export function rowPin(r: DsRow): { pins: string[]; skip?: string } {
  const t = r.name
  if (/\b(?:between|across|differential)\b/i.test(t) || /\bdifferential\b/i.test(r.group ?? '')) return { pins: [], skip: 'Spannung zwischen zwei Pins' }
  const m = t.match(/^([A-Za-z][A-Za-z0-9_/+\-]*(?:\s*(?:,|and)\s*[A-Za-z][A-Za-z0-9_/+\-]*)*)\s+to\s+([A-Za-z][A-Za-z0-9_]{0,9})\b/)
  const list = (m ? m[1] : t).split(/\s*,\s*|\s+and\s+/).map(x => x.trim()).filter(Boolean)
  if (m && list.every(x => PINWORD.test(x.toUpperCase()))) return GND.test(m[2]) ? { pins: list } : { pins: [], skip: `Bezug ${m[2]} statt Masse` }
  if (list.length > 1 && list.every(x => PINWORD.test(x))) return { pins: list }
  // sonst das Formelzeichen (VCC, VIN, SW …); Formelzeichen wie VDS, VGS, VCBO bezeichnen keine Pins und passen später nicht zu einem Pinnamen
  const s = r.symbol ?? t.split(/\s+/)[0]
  return { pins: s ? [s] : [] }
}

/** Datenblatt ohne Zweifel an Zeile und Spalte; ein Hinweis nur zur relativen Obergrenze macht die Zahlen nicht unsicher */
const sure = (r: DsRow) => r.conf !== 'niedrig' && (!r.note || (!!r.rel && !r.note.includes(';')))
const OUT_CURRENT = /^(?:continuous\s+|maximum\s+|dc\s+)*(?:output|load)\s+current\b|^IOUT\b/i

/**
 * Grenzen des Datenblatts gegen die Platine: Absolute-Maximum-Spannungen und empfohlene Spannungen je Pin, Ausgangsstrom eines Reglers gegen
 * die Stromvorgabe des Netzes. Alles, wofür eine Angabe fehlt (Temperatur, Ströme ohne Vorgabe, Pins ohne sichere Zuordnung), wird genannt.
 */
export function datasheetFindings(board: Board, volts: Map<number, { v: number }>): ReviewFinding[] {
  const out: ReviewFinding[] = []
  if (!board.datasheets) return out
  let amps: ReturnType<typeof netCurrents> | undefined
  for (const f of board.footprints) {
    if (!f.ref || f.dnp) continue
    const e = datasheetFor(board, f)
    if (!e) continue
    const name = `${f.ref} (${e.mpn})`
    const base = (x: number | undefined, r: DsRow) => x === undefined ? undefined : toBase(x, r.unit)?.v
    // Prüfspannungen gegen Entladung (ESD) sind keine Betriebsgrenzen
    const isV = (r: DsRow) => r.kind === 'spannung' && !/\bESD\b|electrostatic|human[\s-]body|charged[\s-]device|machine model/i.test(`${r.name} ${r.symbol ?? ''}`) && (r.min !== undefined || r.max !== undefined || !!r.rel)
    const rows = e.extract.abs.filter(isV)
    const roles = padRoles(board, f)
    const byName = new Map<string, string[]>()
    for (const [num, nm] of roles) for (const part of new Set([nm, ...nm.split('/')])) { const k = normPin(part); if (k) byName.set(k, [...new Set([...(byName.get(k) ?? []), num])]) }
    const padsOf = (pin: string) => (byName.get(normPin(pin)) ?? []).map(n => f.pads.find(p => p.num === n)).filter((p): p is NonNullable<typeof p> => !!p && p.net > 0)
    const voltAt = (pin: string) => { const vs = padsOf(pin).map(p => volts.get(p.net)?.v).filter((x): x is number => x !== undefined); return vs.length ? Math.max(...vs) : undefined }
    // empfohlener Bereich je Pin; innerhalb davon ist eine Warnung „nahe am Absolute Maximum“ falsch (5 V an einem 5,5-V-Eingang mit 6 V Grenze); ganz oben im Bereich bleibt sie
    const recOf = new Map<string, DsRow>()
    for (const r of e.extract.rec) if (isV(r) && sure(r)) { const p = rowPin(r); if (!p.skip) for (const x of p.pins) if (!recOf.has(normPin(x))) recOf.set(normPin(x), r) }
    const unmatched: string[] = [], open: string[] = [], flagged = new Set<string>()
    for (const r of rows) {
      const { pins, skip } = rowPin(r)
      if (skip) { open.push(`${r.name} (${skip}, S. ${r.page})`); continue }
      if (!pins.some(p => byName.has(normPin(p)))) { unmatched.push(`${r.symbol ?? r.name} (S. ${r.page})`); continue }
      const min = base(r.min, r), certain = sure(r), src = dsSource(e, r)
      for (const pin of pins) {
        // „VIN + 0.3 V“: Obergrenze aus der Spannung des Bezugspins, sofern bekannt
        const ref = r.rel ? voltAt(r.rel.pin.replace(/\(.*$/, '')) : undefined
        const relMax = ref === undefined ? undefined : ref + (base(r.rel!.add, r) ?? 0), fix = base(r.max, r)
        const byRel = relMax !== undefined && (fix === undefined || relMax < fix)
        const max = byRel ? relMax : fix
        if (r.rel && relMax === undefined && fix === undefined && min === undefined) open.push(`${pin} (Grenze ${r.rel.pin} ± …, Spannung an ${r.rel.pin} unbekannt)`)
        for (const pad of padsOf(pin)) {
          const v = volts.get(pad.net)?.v
          if (v === undefined) continue
          const net = board.nets[pad.net]
          const lim = [max !== undefined ? `Maximum ${f2(max)} V${byRel ? ` (${r.rel!.pin}${r.rel!.add ? ` ${r.rel!.add < 0 ? '−' : '+'} ${f2(Math.abs(base(r.rel!.add, r) ?? 0))} V` : ''})` : ''}` : '', min !== undefined ? `Minimum ${f2(min)} V` : ''].filter(Boolean).join(', ')
          const hint = certain ? '' : ' Die Zeile wurde unsicher gelesen (niedrige Konfidenz, verbundene Zellen oder mehrere Varianten in der Tabelle) – Wert im Datenblatt nachsehen.'
          const base2 = { category: 'Schaltung' as const, rule: 'datasheet-limit', refs: [f.ref], at: pad.at }
          const rec = recOf.get(normPin(pin)), recMax = rec && base(rec.max, rec)
          if ((max !== undefined && v > max + 1e-6) || (min !== undefined && v < min - 1e-6)) {
            flagged.add(`${pad.num}`)
            out.push({ ...base2, severity: certain ? 'error' : 'warn', title: `${name}: ${pin} an ${net} über der Absolute-Maximum-Grenze`,
              detail: `Am Pin ${pad.num} (${pin}, Netz ${net}) liegen ${f2(v)} V an, die Absolute-Maximum-Grenze laut Datenblatt ist ${lim}. Über diesem Wert kann das Bauteil dauerhaft Schaden nehmen.${hint}`, source: src })
          } else if (max !== undefined && max > 0 && !byRel && v > max * DERATING && !(recMax !== undefined && v <= recMax * 0.95)) {
            out.push({ ...base2, severity: 'warn', title: `${name}: ${pin} an ${net} über ${Math.round(DERATING * 100)} % der Absolute-Maximum-Grenze`,
              detail: `Am Pin ${pad.num} (${pin}, Netz ${net}) liegen ${f2(v)} V an, ${Math.round(v / max * 100)} % von ${f2(max)} V (Absolute Maximum laut Datenblatt). Als Richtwert sollen Betriebswerte höchstens ${Math.round(DERATING * 100)} % der Absolute-Maximum-Werte erreichen (Faustregel, kein Datenblattwert); Spannungsspitzen beim Einschalten mitbedenken.${hint}`, source: src })
          }
        }
      }
    }
    // empfohlener Betriebsbereich der Pins (nur sicher gelesene Zeilen)
    for (const [key, r] of recOf) {
      const max = base(r.max, r), min = base(r.min, r)
      for (const pad of padsOf(key)) {
        const v = volts.get(pad.net)?.v
        if (v === undefined || v <= 0 || flagged.has(pad.num)) continue
        const over = max !== undefined && v > max * 1.001, under = min !== undefined && v < min * 0.999 && SUPPLY.test(key)
        if (!over && !under) continue
        out.push({ category: 'Schaltung', rule: 'datasheet-limit', refs: [f.ref], at: pad.at, severity: 'warn', title: `${name}: ${key} an ${board.nets[pad.net]} ${over ? 'über' : 'unter'} dem empfohlenen Betriebsbereich`,
          detail: `Am Pin ${pad.num} (${key}, Netz ${board.nets[pad.net]}) liegen ${f2(v)} V an, empfohlen sind laut Datenblatt ${[min !== undefined ? `mindestens ${f2(min)} V` : '', max !== undefined ? `höchstens ${f2(max)} V` : ''].filter(Boolean).join(' und ')}. Außerhalb dieses Bereichs sichert der Hersteller die Kennwerte nicht zu.`, source: dsSource(e, r) })
      }
    }
    // Ausgangsstrom eines Reglers gegen die Stromvorgabe des Ausgangsnetzes
    const cur = [...e.extract.abs.map(r => ({ r, abs: true })), ...e.extract.rec.map(r => ({ r, abs: false }))].filter(x => x.r.kind === 'strom' && x.r.max !== undefined)
    const io = cur.filter(x => OUT_CURRENT.test(x.r.name) || /^IO(?:UT)?$/.test(x.r.symbol ?? ''))
    const outNet = io.length ? regulatorNets(board, f)?.out : undefined
    const given = outNet !== undefined ? (amps ??= netCurrents(board)).get(outNet)?.current : undefined
    if (outNet !== undefined && given !== undefined) {
      const hit = io.map(x => ({ ...x, max: Math.abs(base(x.r.max, x.r) ?? Infinity) })).filter(x => given > x.max * 1.001).sort((x, y) => Number(sure(y.r)) - Number(sure(x.r)) || Number(y.abs) - Number(x.abs))[0]
      if (hit) out.push({ category: 'Schaltung', rule: 'datasheet-limit', refs: [f.ref], at: f.at, severity: hit.abs && sure(hit.r) ? 'error' : 'warn', title: `${name}: Ausgangsstrom an ${board.nets[outNet]} über der Grenze des Datenblatts`,
        detail: `Für das Netz ${board.nets[outNet]} sind ${f2(given)} A vorgegeben, das Datenblatt nennt für den Ausgang höchstens ${f2(hit.max)} A (${hit.abs ? 'Absolute Maximum' : 'empfohlener Betrieb'}).${sure(hit.r) ? '' : ' Die Zeile wurde unsicher gelesen – Wert im Datenblatt nachsehen.'}`, source: dsSource(e, hit.r) })
    }
    if (unmatched.length) {
      out.push({ severity: 'info', category: 'Schaltung', rule: 'datasheet-limit', refs: [f.ref], title: `${name}: ${unmatched.length} Grenzwert${unmatched.length === 1 ? '' : 'e'} aus dem Datenblatt ohne sichere Pin-Zuordnung – Zuordnung prüfen`,
        detail: `Gelesen (Absolute Maximum): ${unmatched.slice(0, 8).join(', ')}${unmatched.length > 8 ? ' …' : ''}. Der Pinname im Schaltplan stimmt nicht sicher mit dem Datenblatt überein (oder das Symbol hat keine Pinnamen), deshalb wird nicht gegen die Netzspannung geprüft. Die Werte stehen im Reiter Datenblätter.`,
        source: dsSource(e, { page: rows[0].page }, false), unknown: true })
    }
    // Was aus dem Auszug nicht geprüft werden kann, steht da – sonst sähe das Schweigen wie „in Ordnung“ aus
    if (!rows.length) open.unshift('Grenzspannungen (keine gelesen)')
    const show = (r: DsRow) => `${r.symbol ?? r.name} ${r.max !== undefined ? `max. ${fmtNum(r.max)}` : `min. ${fmtNum(r.min)}`} ${r.unit} (S. ${r.page})`
    const rest = cur.filter(x => !(given !== undefined && io.includes(x))).map(x => x.r), temp = [...e.extract.abs, ...e.extract.rec].filter(r => r.kind === 'temperatur' && /^T(?:J|A)\b|junction|ambient|free-air/i.test(`${r.symbol ?? ''} ${r.name}`) && r.max !== undefined)
    if (rest.length) open.push(`Ströme: ${rest.slice(0, 4).map(show).join(', ')}${rest.length > 4 ? ' …' : ''} – dafür fehlt der Strom am Pin`)
    if (temp.length) open.push(`Temperatur: ${temp.slice(0, 3).map(show).join(', ')} – mit dem Ergebnis im Schritt „Strom & Wärme“ vergleichen`)
    if (open.length) out.push({ severity: 'info', category: 'Schaltung', rule: 'datasheet-offen', refs: [f.ref], unknown: true, title: `${name}: Grenzwerte aus dem Datenblatt nicht geprüft (${[!rows.length ? 'Spannung' : '', rest.length ? 'Strom' : '', temp.length ? 'Temperatur' : '', rows.length && open.length > Number(!!rest.length) + Number(!!temp.length) ? 'Spannung zwischen Pins' : ''].filter(Boolean).join(', ')})`,
      detail: `${open.slice(0, 8).join('; ')}.`, source: dsSource(e, { page: (rows[0] ?? rest[0] ?? temp[0])?.page ?? 1 }, false) })
  }
  // derselbe Hinweis für zehn gleiche Dioden steht einmal da, mit allen Bezeichnern
  const merged = new Map<string, ReviewFinding>()
  return out.filter(x => {
    if (x.severity !== 'info') return true
    const k = `${x.rule}|${x.title.replace(/^\S+ /, '')}|${x.detail}`, m = merged.get(k)
    if (!m) { merged.set(k, x); return true }
    m.refs = [...m.refs!, ...x.refs!]
    return false
  }).map(x => x.refs!.length > 1 ? { ...x, title: x.title.replace(/^\S+ /, `${x.refs!.slice(0, 4).join(', ')}${x.refs!.length > 4 ? ` und ${x.refs!.length - 4} weitere` : ''} `) } : x)
}

// ---------------------------------------------------------------- Referenzspannung

export interface DsVref { vref: number; min?: number; max?: number; symbol: string; label: string; page: number; file: string }
/** Kandidaten der Referenzspannung in Volt, mit mittlerer oder hoher Konfidenz */
function vrefCandidates(e: DsEntry) {
  return e.extract.refs.filter(r => r.conf !== 'niedrig')
    .map(r => { const m = r.min === undefined ? undefined : toBase(r.min, r.unit)?.v, x = r.max === undefined ? undefined : toBase(r.max, r.unit)?.v, t = r.typ === undefined ? undefined : toBase(r.typ, r.unit)?.v
      const typ = t ?? (m !== undefined && x !== undefined ? (m + x) / 2 : undefined)
      return typ === undefined ? undefined : { r, typ, hasTyp: t !== undefined, min: m, max: x } })
    .filter((c): c is NonNullable<typeof c> => !!c)
}
type VrefCand = ReturnType<typeof vrefCandidates>[number]
/** Zwei Zeilen meinen dieselbe Referenz: Nennwerte bis 2 % auseinander oder der eine im Band des anderen (25 °C gegen ganzer Temperaturbereich) */
const sameRef = (a: VrefCand, b: VrefCand) => Math.abs(a.typ - b.typ) <= 0.02 * Math.min(a.typ, b.typ)
  || (a.min !== undefined && a.max !== undefined && b.typ >= a.min && b.typ <= a.max) || (b.min !== undefined && b.max !== undefined && a.typ >= b.min && a.typ <= b.max)

/** Mehrere verschiedene Referenzspannungen im Datenblatt (Varianten): Text für den Hinweis, sonst undefined */
export function datasheetVrefConflict(board: Pick<Board, 'datasheets'>, f: Footprint): string | undefined {
  const e = datasheetFor(board, f), cand = e ? vrefCandidates(e) : []
  if (!e || !cand.some(c => cand.some(d => !sameRef(c, d)))) return undefined
  return `${f.ref}: Das Datenblatt ${e.file || e.mpn} nennt verschiedene Referenzspannungen (${cand.map(c => `${c.r.symbol} ${f3(c.typ)} V, S. ${c.r.page}`).join('; ')}) – keine davon verwendet, die richtige Variante selbst nachsehen.`
}

/** Referenz-/Rückkopplungsspannung aus dem Datenblatt in Volt, nur wenn eindeutig: mittlere oder hohe Konfidenz, alle Kandidaten stimmen überein */
export function datasheetVref(board: Pick<Board, 'datasheets'>, f: Footprint): DsVref | undefined {
  const e = datasheetFor(board, f)
  if (!e) return undefined
  const cand = vrefCandidates(e)
  if (!cand.length || cand.some(c => cand.some(d => !sameRef(c, d)))) return undefined // mehrdeutig (mehrere Varianten), siehe datasheetVrefConflict
  // Nennwert aus einer Zeile mit TYP; das Band aus derselben Zeile, sonst das weiteste
  const best = cand.find(c => c.hasTyp && c.min !== undefined && c.max !== undefined) ?? cand.find(c => c.hasTyp) ?? cand[0]
  const wide = best.min !== undefined && best.max !== undefined ? best : cand.find(c => c.min !== undefined && c.max !== undefined)
  const min = wide?.min, max = wide?.max
  const band = min !== undefined && max !== undefined ? ` ${f3(min)}–${f3(max)} V, typ. ${f3(best.typ)} V` : ` typ. ${f3(best.typ)} V`
  return { vref: best.typ, min, max, symbol: best.r.symbol, page: best.r.page, file: e.file || e.mpn, label: `${dsSource(e, best.r, false)} (${best.r.symbol}${band})` }
}
