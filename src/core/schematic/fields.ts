// Bauteiltabelle (Feldtabelle): alle Bauteile aus Schaltplan und Platine in einer Tabelle – Wert, Footprint,
// LCSC-Nummer, Hersteller-Teilenummer, Hersteller, „nicht bestücken" und eigene Felder.
// Erst entsteht ein Plan (was ändert sich, was wird auf der anderen Seite nur ergänzt, welche Bauform wird getauscht),
// dann schreibt applyFieldEdits alles in EINEN neuen Stand: alle Teile eines Bauteils im Schaltplan und den Footprint
// auf der Platine. Ein anderer Footprint wird auf der Platine an derselben Stelle getauscht, die Pads behalten ihre Netze.
// Alles rein: Die Funktionen geben neue Objekte zurück und ändern nichts am Eingang.
import { isPin } from '../model'
import type { Board, Footprint, Side } from '../model'
import { LCSC_KEY, MAN_KEY, MPN_KEY, fpName, lcscOf, manufacturerOf, mpnOf, positions, setAliased } from '../export/jlc'
import { assemblyKind, type AssemblyKind } from '../export/order'
import { checkNumber, sameMeaning } from '../export/partNumber'
import { copperCount, fpId, sameFp, swapFootprint } from './eco'
import { buildNetlist, isPowerDef, partProps, unitProps, type Netlist, type SchSymbol, type Schematic } from './schematic'

/** Spalten der Tabelle; eigene Felder als „prop:Name". */
export type FieldKey = 'value' | 'footprint' | 'lcsc' | 'mpn' | 'manufacturer' | 'dnp' | `prop:${string}`
export const BASE_FIELDS: FieldKey[] = ['value', 'footprint', 'lcsc', 'mpn', 'manufacturer', 'dnp']
const LABEL: Record<string, string> = { value: 'Wert', footprint: 'Footprint', lcsc: 'LCSC-Nr.', mpn: 'Hersteller-Teilenr.', manufacturer: 'Hersteller', dnp: 'nicht bestücken' }
export const fieldLabel = (k: FieldKey) => k.startsWith('prop:') ? k.slice(5) : LABEL[k] ?? k

export interface PartRow {
  ref: string
  /** angezeigte Werte: Schaltplan, sonst Platine */
  value: string; footprint: string; lcsc: string; mpn: string; manufacturer: string; dnp: boolean
  /** eigene Felder (ohne feste Schlüssel wie Datasheet oder FootprintId) */
  props: Record<string, string>
  /** Werte je Seite; dnp als '1' oder '' */
  sch: Partial<Record<FieldKey, string>>; pcb: Partial<Record<FieldKey, string>>
  inSch: boolean; onBoard: boolean; side?: Side
  /** Bestückungsart auf der Platine, '' = nur im Schaltplan */
  kind: AssemblyKind | ''
  /** beide Seiten haben einen Wert, und er weicht ab („Schaltplan ≠ Platine") */
  conflicts: FieldKey[]
  /** nur eine Seite hat den Wert (z. B. LCSC-Nummer eines LCSC-Footprints) – kein Konflikt, wird beim Schreiben ergänzt */
  oneSided: Partial<Record<FieldKey, 'sch' | 'pcb'>>
  /** Bezeichner doppelt vergeben: eine Änderung trifft alle */
  dupRef: boolean
}
export interface PartGroup { key: string; refs: string[]; rows: PartRow[]; mixed: FieldKey[] }
export interface FieldEdit { refs: string[]; field: FieldKey; value: string | boolean }
export interface FieldChange { ref: string; field: FieldKey; from: string; to: string }
export interface FieldSwap { ref: string; from: string; to: string; onBoard: boolean; tracks: number; padsWithoutNet: string[] }
export interface FieldPlan {
  /** sichtbare Änderungen */
  changes: FieldChange[]
  /** Wert bleibt, auf einer Seite fehlt er oder steht unter anderem Schlüssel – wird ergänzt */
  heals: { ref: string; field: FieldKey; side: 'sch' | 'pcb' }[]
  /** Bauform wird auf der Platine getauscht */
  swaps: FieldSwap[]
  invalid: { ref: string; field: FieldKey; why: string }[]
  /** geprüfte Änderungen, je Bezeichner eine Zeile */
  edits: FieldEdit[]
}
export interface FieldResult { board: Board; notes: string[]; applied: number }

const natural = (a: string, b: string) => a.localeCompare(b, 'de', { numeric: true })
type NumField = 'lcsc' | 'mpn' | 'manufacturer'
const NUM: Record<NumField, { key: string; re: RegExp; get: (p: Record<string, string>) => string }> = {
  lcsc: { key: 'LCSC', re: LCSC_KEY, get: lcscOf },
  mpn: { key: 'MPN', re: MPN_KEY, get: mpnOf },
  manufacturer: { key: 'Manufacturer', re: MAN_KEY, get: manufacturerOf }
}
const isNum = (k: FieldKey): k is NumField => k === 'lcsc' || k === 'mpn' || k === 'manufacturer'
/** Schlüssel, die keine eigenen Felder sind: Bibliotheks- und Importangaben sowie die Teilenummern (eigene Spalten). */
const HIDDEN = /^(reference|value|footprint|datasheet|description|footprintid|libref|ki_.*|sheet ?file|sheet ?name|3d model title)$/i
export const isHiddenProp = (k: string) => { const t = k.trim(); return HIDDEN.test(t) || LCSC_KEY.test(t) || MPN_KEY.test(t) || MAN_KEY.test(t) }
const hasAlias = (props: Record<string, string>, f: NumField) => Object.keys(props).some(k => k !== NUM[f].key && NUM[f].re.test(k.trim()))
const realSymbols = (s: Schematic | undefined, ref: string) => s ? s.symbols.filter(y => y.ref === ref && !isPowerDef(s.defs[y.def])) : []

// ---------- Lesen ----------

function schSide(ys: SchSymbol[], s: Schematic): Partial<Record<FieldKey, string>> {
  const first = (vals: string[]) => vals.find(v => v) ?? ''
  const p = unitProps(ys, s.defs) ?? {}
  const out: Partial<Record<FieldKey, string>> = {
    value: first(ys.map(y => y.value)), footprint: first(ys.map(y => y.footprint)),
    lcsc: lcscOf(p), mpn: mpnOf(p), manufacturer: manufacturerOf(p),
    dnp: ys.some(y => y.dnp) ? '1' : ''
  }
  for (const y of ys) for (const [k, v] of Object.entries(y.props ?? {})) if (!isHiddenProp(k) && v.trim() && !out[`prop:${k}`]) out[`prop:${k}`] = v.trim()
  return out
}
function pcbSide(f: Footprint): Partial<Record<FieldKey, string>> {
  const out: Partial<Record<FieldKey, string>> = { value: f.value, footprint: fpId(f), lcsc: lcscOf(f.props), mpn: mpnOf(f.props), manufacturer: manufacturerOf(f.props), dnp: f.dnp ? '1' : '' }
  for (const [k, v] of Object.entries(f.props)) if (!isHiddenProp(k) && v.trim()) out[`prop:${k}`] = v.trim()
  return out
}

/** Alle Bauteile aus Schaltplan (ohne Versorgungssymbole, Teile eines Bauteils einmal) und Platine, natürlich nach Bezeichner sortiert. */
export function partRows(board: Board): PartRow[] {
  const s = board.schematic
  const bySch = new Map<string, SchSymbol[]>(), byFp = new Map<string, Footprint[]>()
  if (s) for (const y of s.symbols) { if (isPowerDef(s.defs[y.def])) continue; const l = bySch.get(y.ref) ?? []; l.push(y); bySch.set(y.ref, l) }
  for (const f of board.footprints) { if (!f.ref) continue; const l = byFp.get(f.ref) ?? []; l.push(f); byFp.set(f.ref, l) }
  return [...new Set([...bySch.keys(), ...byFp.keys()])].sort(natural).map(ref => {
    const ys = bySch.get(ref) ?? [], fs = byFp.get(ref) ?? []
    const sch = ys.length && s ? schSide(ys, s) : {}, pcb = fs.length ? pcbSide(fs[0]) : {}
    const inSch = ys.length > 0, onBoard = fs.length > 0
    const keys = [...new Set([...Object.keys(sch), ...Object.keys(pcb)])] as FieldKey[]
    const conflicts: FieldKey[] = [], oneSided: PartRow['oneSided'] = {}
    if (inSch && onBoard) for (const k of keys) {
      const a = sch[k] ?? '', b = pcb[k] ?? ''
      if (k === 'dnp') { if (a !== b) conflicts.push(k) }
      else if (a && b) { if (k === 'footprint' ? !sameFp(a, b) : a !== b) conflicts.push(k) }
      else if (a || b) oneSided[k] = a ? 'sch' : 'pcb'
    }
    const pick = (k: FieldKey) => sch[k] || pcb[k] || ''
    const props: Record<string, string> = {}
    for (const k of keys) if (k.startsWith('prop:') && pick(k)) props[k.slice(5)] = pick(k)
    const dupRef = fs.length > 1 || ys.some((y, i) => ys.some((o, j) => j < i && (o.def !== y.def || o.unit === y.unit)))
    return {
      ref, value: pick('value'), footprint: pick('footprint'), lcsc: pick('lcsc'), mpn: pick('mpn'), manufacturer: pick('manufacturer'),
      dnp: sch.dnp === '1' || pcb.dnp === '1', props, sch, pcb, inSch, onBoard, ...(fs.length ? { side: fs[0].side } : {}),
      kind: fs.length ? assemblyKind(fs[0]) : '', conflicts, oneSided, dupRef
    }
  })
}

/** Eigene Felder aller Zeilen, natürlich sortiert. */
export const customFieldKeys = (rows: PartRow[]): string[] => [...new Set(rows.flatMap(r => Object.keys(r.props)))].sort(natural)

/** Angezeigter Text einer Zelle (dnp: '1' oder ''). */
export function fieldText(r: PartRow, k: FieldKey | 'ref'): string {
  switch (k) {
    case 'ref': return r.ref
    case 'value': return r.value
    case 'footprint': return r.footprint
    case 'lcsc': return r.lcsc
    case 'mpn': return r.mpn
    case 'manufacturer': return r.manufacturer
    case 'dnp': return r.dnp ? '1' : ''
    default: return r.props[k.slice(5)] ?? ''
  }
}

/** Gleiche Bauteile zusammenfassen: gleicher Wert und gleiche Bauform (Footprint-Name). mixed = Felder, die innerhalb abweichen. */
export function groupRows(rows: PartRow[]): PartGroup[] {
  const m = new Map<string, PartRow[]>()
  for (const r of rows) { const k = r.value + '|' + fpName(r.footprint); const l = m.get(k) ?? []; l.push(r); m.set(k, l) }
  return [...m].map(([key, rs]) => {
    const cols: FieldKey[] = ['footprint', 'lcsc', 'mpn', 'manufacturer', 'dnp', ...customFieldKeys(rs).map(k => `prop:${k}` as FieldKey)]
    return { key, refs: rs.map(r => r.ref), rows: rs, mixed: cols.filter(k => new Set(rs.map(r => fieldText(r, k))).size > 1) }
  }).sort((a, b) => natural(a.refs[0], b.refs[0]))
}

/**
 * Fehlt die LCSC-Nummer für die Bestellung? Für Bauteile auf der Platine zählt – wie in Bestellampel und Stückliste – die
 * Nummer des Footprints; steht sie nur im Schaltplan, fehlt sie noch. Nicht bestückte Bauteile brauchen keine.
 */
export const lacksLcsc = (r: PartRow): boolean => !r.dnp && r.kind !== 'none' && !(r.onBoard ? r.pcb.lcsc : r.lcsc)

/**
 * Positionen zählen wie die Stückliste: bestückte Bauteile mit gleichem Wert, gleicher Bauform und gleicher LCSC-Nummer
 * sind eine Position; nicht bestückte und solche ohne Bestückung (Bohrungen, Logos) zählen nicht. Für Bauteile auf der Platine
 * gelten deren Angaben, denn daraus entsteht die Stückliste; Bauteile nur im Schaltplan kommen mit ihren Angaben dazu.
 */
export const positionCount = (rows: PartRow[]): number =>
  positions(rows.map(r => ({ ref: r.ref, ...(r.onBoard ? { ...r.pcb, no: r.pcb.dnp === '1' || r.kind === 'none' } : { value: r.value, footprint: r.footprint, lcsc: r.lcsc, mpn: r.mpn, no: r.dnp }) }))
    .filter(r => !r.no).map(r => ({ ref: r.ref, value: r.value ?? '', fp: fpName(r.footprint ?? ''), lcsc: r.lcsc ?? '', mpn: r.mpn ?? '' }))).length

/** Natürlich sortieren (R2 vor R10); dir = -1 dreht um. Gleiche Werte bleiben nach Bezeichner geordnet. */
export function sortRows<T extends PartRow>(rows: T[], key: FieldKey | 'ref', dir: 1 | -1 = 1): T[] {
  return [...rows].sort((a, b) => dir * natural(fieldText(a, key), fieldText(b, key)) || natural(a.ref, b.ref))
}

/** Bezeichner kurz: „R1–R4, R7". */
export function refRange(refs: string[]): string {
  const out: string[] = []
  const list = [...refs].sort(natural)
  for (let i = 0; i < list.length;) {
    const m = /^(.*?)(\d+)$/.exec(list[i])
    let j = i
    if (m) while (j + 1 < list.length) { const n = /^(.*?)(\d+)$/.exec(list[j + 1]); if (!n || n[1] !== m[1] || +n[2] !== +m[2] + (j + 1 - i)) break; j++ }
    out.push(j - i >= 2 ? `${list[i]}–${list[j]}` : list.slice(i, j + 1).join(', '))
    i = j + 1
  }
  return out.join(', ')
}

// ---------- Planen ----------

/** Eingabe prüfen und vereinheitlichen (LCSC groß, Text getrimmt, dnp als Schalter). */
function normalize(field: FieldKey, value: string | boolean): { v: string | boolean } | { why: string } {
  if (field === 'dnp') return { v: value === true || (typeof value === 'string' && /^(1|ja|j|x|true|yes|dnp|nicht bestücken)$/i.test(value.trim())) }
  const s = String(value).trim()
  if (field === 'lcsc') { const u = s.toUpperCase(); return !u || /^C\d+$/.test(u) ? { v: u } : { why: `„${s}" ist keine LCSC-Nummer – die Form ist C mit Ziffern, z. B. C25804` } }
  if (field === 'value' && !s) return { why: 'Der Wert darf nicht leer sein' }
  if (field === 'footprint' && !/^[^:\s][^:]*:[^:]+$/.test(s)) return { why: s ? `Footprint als „Bibliothek:Name" angeben, z. B. Resistor_SMD:R_0603_1608Metric` : 'Ohne Footprint geht es nicht – „Bibliothek:Name" eintragen' }
  if (field.startsWith('prop:')) {
    const name = field.slice(5).trim()
    if (!name) return { why: 'Der Feldname fehlt' }
    if (isHiddenProp(name)) return { why: `„${name}" ist ein festes Feld und lässt sich nicht als eigenes Feld setzen` }
  }
  return { v: s }
}
type PerRef = Map<string, Map<FieldKey, string | boolean>>
/** Ein LCSC-Footprint bringt seine Nummer mit – und, solange keine andere Nummer gesetzt wird, auch MPN und Hersteller. */
function expand(per: PerRef, footprints?: Map<string, Footprint>, rows?: Map<string, PartRow>) {
  for (const [ref, e] of per) {
    // Ein anderer Wert ist ein anderes Teil: Die alte Bestellnummer würde weiter das alte bestellen
    const row = rows?.get(ref), to = e.get('value'), body = e.get('footprint')
    const other = typeof to === 'string' && !!row?.value.trim() && !sameMeaning(ref, row.value, to) && !(row.mpn && row.mpn.toUpperCase().startsWith(to.toUpperCase())) && checkNumber({ ref, value: to, lib: row.footprint, props: { LCSC: row.lcsc } })?.state !== 'passt', size = typeof body === 'string' && !!row?.footprint && !/^LCSC:/i.test(body) && !sameFp(row.footprint, body)
    const type = e.get('mpn'), swap = typeof type === 'string' && !!type && !!row?.lcsc && type.toUpperCase() !== row.mpn.toUpperCase()
    if (row && (other || size || swap) && !e.has('lcsc') && (row.lcsc || row.mpn)) { e.set('lcsc', ''); if (!e.has('mpn')) { e.set('mpn', ''); if (!e.has('manufacturer')) e.set('manufacturer', '') } }
    const fp = e.get('footprint'), code = typeof fp === 'string' ? /^LCSC:(C\d+)$/i.exec(fp)?.[1]?.toUpperCase() : undefined
    if (!code) continue
    if (!e.has('lcsc')) e.set('lcsc', code)
    const src = e.get('lcsc') === code ? footprints?.get(fp as string) : undefined
    if (!src) continue
    const mpn = mpnOf(src.props), man = manufacturerOf(src.props)
    if (mpn && !e.has('mpn')) e.set('mpn', mpn)
    if (man && !e.has('manufacturer')) e.set('manufacturer', man)
  }
}
const toText = (field: FieldKey, v: string | boolean) => field === 'dnp' ? (v ? '1' : '') : String(v)

/** Weicht der Schaltplan vom Zielwert ab (oder steht er unter einem anderen Schlüssel)? */
function schDiffers(s: Schematic, ref: string, field: FieldKey, to: string | boolean): boolean {
  return realSymbols(s, ref).some(y => {
    if (field === 'value') return y.value !== to
    if (field === 'footprint') return y.footprint !== to
    if (field === 'dnp') return !!y.dnp !== to
    if (isNum(field)) return NUM[field].get(partProps(y, s.defs[y.def]) ?? {}) !== to || hasAlias(y.props ?? {}, field)
    return (y.props?.[field.slice(5)] ?? '') !== to
  })
}
function pcbDiffers(f: Footprint, field: FieldKey, to: string | boolean): boolean {
  if (field === 'value') return f.value !== to || ('Value' in f.props && f.props.Value !== to)
  if (field === 'footprint') return !sameFp(fpId(f), to as string)
  if (field === 'dnp') return f.dnp !== to
  if (isNum(field)) return NUM[field].get(f.props) !== to || hasAlias(f.props, field)
  return (f.props[field.slice(5)] ?? '') !== to
}
/** Netz eines Pins laut Schaltplan als Netznummer der Platine – nur wenn verbunden und das Netz dort schon existiert. */
const netForOf = (b: Board, nl: Netlist | null, ref: string) => nl ? (num: string) => {
  const name = nl.pinNet.get(ref + ':' + num)
  if (!name) return undefined
  const i = b.nets.findIndex((n, k) => k > 0 && n.toUpperCase() === name.toUpperCase())
  return i > 0 ? i : undefined
} : undefined
/** Pads der neuen Bauform ohne Netz: weder ein altes Pad gleicher Nummer noch ein Netz im Schaltplan. */
const padsWithoutNet = (old: Footprint, src: Footprint, netFor?: (n: string) => number | undefined) =>
  [...new Set(src.pads.filter(p => isPin(p) && p.num && !old.pads.some(q => q.num === p.num && q.net) && !netFor?.(p.num)).map(p => p.num))].sort(natural)

/**
 * Änderungen planen. footprints (optional): schon geladene Footprints – dann stehen bei einem Tausch auch die Pads ohne Netz
 * und MPN/Hersteller eines LCSC-Footprints im Plan.
 */
export function planFieldEdits(board: Board, edits: FieldEdit[], footprints?: Map<string, Footprint>): FieldPlan {
  const rows = new Map(partRows(board).map(r => [r.ref, r]))
  const plan: FieldPlan = { changes: [], heals: [], swaps: [], invalid: [], edits: [] }
  const per: PerRef = new Map()
  for (const e of edits) {
    const field: FieldKey = e.field.startsWith('prop:') ? `prop:${e.field.slice(5).trim()}` : e.field
    const n = normalize(field, e.value)
    for (const raw of e.refs) {
      const ref = raw.trim()
      if (!rows.has(ref)) { plan.invalid.push({ ref, field, why: `Bezeichner ${ref} ist unbekannt` }); continue }
      if ('why' in n) { plan.invalid.push({ ref, field, why: n.why }); continue }
      const m = per.get(ref) ?? new Map(); m.set(field, n.v); per.set(ref, m)
    }
  }
  expand(per, footprints, rows)
  let nl: Netlist | null | undefined
  for (const [ref, m] of per) {
    const row = rows.get(ref)!
    const fi = board.footprints.findIndex(f => f.ref === ref), f = board.footprints[fi]
    for (const [field, to] of m) {
      plan.edits.push({ refs: [ref], field, value: to })
      const from = fieldText(row, field), t = toText(field, to)
      if (from !== t) plan.changes.push({ ref, field, from, to: t })
      else {
        if (row.inSch && schDiffers(board.schematic!, ref, field, to)) plan.heals.push({ ref, field, side: 'sch' })
        if (f && pcbDiffers(f, field, to)) plan.heals.push({ ref, field, side: 'pcb' })
      }
      if (field === 'footprint' && f && !sameFp(fpId(f), t)) {
        const src = footprints?.get(t)
        if (src && nl === undefined) nl = board.schematic ? buildNetlist(board.schematic) : null
        plan.swaps.push({ ref, from: fpId(f), to: t, onBoard: true, tracks: copperCount(board, fi), padsWithoutNet: src ? padsWithoutNet(f, src, netForOf(board, nl ?? null, ref)) : [] })
      }
    }
  }
  return plan
}

// ---------- Anwenden ----------

function applySymbol(y: SchSymbol, e: Map<FieldKey, string | boolean>, s: Schematic): SchSymbol {
  const n: SchSymbol = { ...y }
  let props: Record<string, string> = { ...(y.props ?? {}) }
  const def = s.defs[y.def]
  for (const [field, v] of e) {
    if (field === 'value') n.value = String(v)
    else if (field === 'footprint') n.footprint = String(v)
    else if (field === 'dnp') { if (v) n.dnp = true; else delete n.dnp }
    else if (isNum(field)) {
      const { key, re } = NUM[field]
      props = setAliased(props, key, re, String(v))
      // Löschen: Hat die Symbolzeichnung die Nummer, bleibt sie mit '' bewusst leer – sonst käme sie von dort zurück
      if (!String(v) && Object.entries(def?.props ?? {}).some(([k, x]) => re.test(k.trim()) && x.trim())) props[key] = ''
    } else { const k = field.slice(5); if (v) props[k] = String(v); else delete props[k] }
  }
  if (Object.keys(props).length) n.props = props; else delete n.props
  return n
}
function applyFootprint(f: Footprint, e: Map<FieldKey, string | boolean>): Footprint {
  let props: Record<string, string> = { ...f.props }
  let value = f.value, dnp = f.dnp
  for (const [field, v] of e) {
    if (field === 'value') { value = String(v); if ('Value' in props) props.Value = value }
    else if (field === 'dnp') dnp = !!v
    else if (isNum(field)) props = setAliased(props, NUM[field].key, NUM[field].re, String(v))
    else if (field.startsWith('prop:')) { const k = field.slice(5); if (v) props[k] = String(v); else delete props[k] }
  }
  return { ...f, value, dnp, props }
}

/**
 * Plan anwenden – Schaltplan (alle Teile eines Bezeichners) und Platine in einem neuen Stand, also ein Rückgängig-Schritt.
 * footprints: geladene Footprints für den Tausch; fehlt einer, wird der Footprint nur im Schaltplan eingetragen.
 * Ohne Schaltplan entsteht keiner.
 */
export function applyFieldEdits(board: Board, plan: FieldPlan, footprints: Map<string, Footprint>): FieldResult {
  const per: PerRef = new Map()
  for (const e of plan.edits) for (const ref of e.refs) { const m = per.get(ref) ?? new Map(); m.set(e.field, e.value); per.set(ref, m) }
  expand(per, footprints)
  if (!per.size) return { board, notes: [], applied: 0 }
  const notes: string[] = []
  let b = board
  // Schaltplan: alle Teile eines Bauteils
  const s = b.schematic
  if (s && s.symbols.some(y => per.has(y.ref) && !isPowerDef(s.defs[y.def]))) {
    b = { ...b, schematic: { ...s, symbols: s.symbols.map(y => { const e = per.get(y.ref); return e && !isPowerDef(s.defs[y.def]) ? applySymbol(y, e, s) : y }) } }
  }
  // Platine: erst die Bauform tauschen, dann die Felder setzen
  let nl: Netlist | null | undefined
  for (const [ref, e] of per) {
    const old = b.footprints.find(f => f.ref === ref)
    if (!old) continue
    const fp = e.get('footprint')
    if (typeof fp === 'string' && !sameFp(fpId(old), fp)) {
      const src = footprints.get(fp)
      if (!src) notes.push(`${ref}: Footprint ${fp} nicht gefunden – nur im Schaltplan eingetragen, auf der Platine bleibt ${fpName(fpId(old))}.`)
      else {
        if (nl === undefined) nl = b.schematic ? buildNetlist(b.schematic) : null
        const netFor = netForOf(b, nl, ref)
        // eigene LCSC-Nummer gesetzt: die Nummern des LCSC-Footprints gelten dann nicht
        const code = /^LCSC:(C\d+)$/i.exec(fp)?.[1]?.toUpperCase(), own = e.has('lcsc') && e.get('lcsc') !== code
        const use = own ? { ...src, props: Object.fromEntries(Object.entries(src.props).filter(([k]) => !LCSC_KEY.test(k.trim()) && !MPN_KEY.test(k.trim()) && !MAN_KEY.test(k.trim()))) } : src
        const loose = padsWithoutNet(old, use, netFor)
        b = swapFootprint(b, ref, fp, use, netFor)
        if (loose.length) notes.push(`${ref}: ${loose.length === 1 ? 'Pad' : 'Pads'} ${loose.join(', ')} der neuen Bauform ${loose.length === 1 ? 'hat' : 'haben'} kein Netz – mit „Mit der Platine abgleichen" setzen oder im Layout zuweisen.`)
        if (b.models3d?.some(m => m.ref === ref)) notes.push(`${ref}: Das eigene 3D-Modell bleibt an seinem Platz, passt aber vielleicht nicht zur neuen Bauform – in der 3D-Ansicht prüfen.`)
      }
    }
    b = { ...b, footprints: b.footprints.map(f => f.ref === ref ? applyFootprint(f, e) : f) }
  }
  const healed = new Set(plan.heals.map(h => h.ref + '|' + h.field)).size
  return { board: b, notes, applied: plan.changes.length + healed }
}

// ---------- Text ----------

const shortFp = (id: string) => id ? fpName(id) : '–'
/** Eine Änderung als Satz, z. B. „R1: LCSC-Nr. – → C25804". */
export function changeText(c: FieldChange): string {
  if (c.field === 'dnp') return `${c.ref}: ${c.to ? 'nicht bestücken' : 'wieder bestücken'}`
  const v = (x: string) => c.field === 'footprint' ? shortFp(x) : x || '–'
  return `${c.ref}: ${fieldLabel(c.field)} ${v(c.from)} → ${v(c.to)}`
}
const KIND: Record<string, [string, string]> = {
  value: ['Wert', 'Werte'], footprint: ['Footprint', 'Footprints'], lcsc: ['LCSC-Nummer', 'LCSC-Nummern'], mpn: ['Hersteller-Teilenummer', 'Hersteller-Teilenummern'],
  manufacturer: ['Hersteller', 'Hersteller'], dnp1: ['× nicht bestücken', '× nicht bestücken'], dnp0: ['× wieder bestücken', '× wieder bestücken'], prop: ['eigenes Feld', 'eigene Felder']
}
/** Zusammenfassung für den Fuß der Tabelle und die Ergebniszeile. */
export function planLines(plan: FieldPlan): string[] {
  const n = plan.changes.length, out: string[] = []
  if (n) {
    const count = new Map<string, number>()
    for (const c of plan.changes) { const k = c.field === 'dnp' ? (c.to ? 'dnp1' : 'dnp0') : c.field.startsWith('prop:') ? 'prop' : c.field; count.set(k, (count.get(k) ?? 0) + 1) }
    out.push(`${n} Änderung${n === 1 ? '' : 'en'}: ` + [...count].map(([k, x]) => `${x}${k.startsWith('dnp') ? '' : ' '}${KIND[k][x === 1 ? 0 : 1]}`).join(', '))
  }
  if (plan.swaps.length) out.push(`${plan.swaps.length} Bauform${plan.swaps.length === 1 ? ' wird' : 'en werden'} auf der Platine getauscht (` + plan.swaps.map(w => `${w.ref}: ${shortFp(w.from)} → ${shortFp(w.to)}${w.tracks ? `, ${w.tracks} ${w.tracks === 1 ? 'Leiterbahn hängt' : 'Leiterbahnen hängen'} daran – danach im Layout prüfen` : ''}${w.padsWithoutNet.length ? `, Pads ohne Netz: ${w.padsWithoutNet.join(', ')}` : ''}`).join('; ') + ')')
  const healed = new Set(plan.heals.map(h => h.ref + '|' + h.field)).size
  if (healed) out.push(`${healed} Angabe${healed === 1 ? ' wird' : 'n werden'} auf der anderen Seite ergänzt`)
  return out
}
