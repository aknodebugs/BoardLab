// Datenblatt-Erkennung: Aus dem Text mit Positionen (Zeilen und Wörter) die Tabellen „Absolute Maximum Ratings“, „Recommended
// Operating Conditions“ und die Pinbeschreibung lesen sowie Referenzspannung und einige Kenndaten.
// Arbeitet mit Textregeln und den x-Lagen der Spaltenüberschriften (MIN/TYP/MAX/UNIT) – ohne KI. Es gilt: lieber leer lassen als raten.
// Jeder Fund trägt Seite, die gelesene Zeile als Zitat und eine Konfidenz; mehrdeutige Tabellen (mehrere Varianten in Spaltengruppen)
// werden mit der strengsten Grenze und niedriger Konfidenz übernommen und als solche vermerkt.
import type { Line, Page, Tok } from './text'
import type { Art, DsExtract, DsPin, DsRef, DsRow, DsSpec, DsText, Fund, Konfidenz, Werte } from './types'
import { isDash, isUnit, normUnit, numTok, toBase, unitKind, type NumTok } from './units'

/** Zeile mit Seitenzahl */
interface Ln { page: number; w: number; line: Line; /** Seitenhöhe-Median der Zeilenhöhen */ body: number; /** Laufnummer im ganzen Dokument */ i: number }

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0 }
const clip = (s: string, n = 220) => s.length > n ? s.slice(0, n - 1) + '…' : s
const wordsOf = (l: Line) => l.toks.map(t => t.s)
const isFootnoteMark = (s: string) => /^\(\d{1,2}\)$|^[*†‡]+$|^\[\d+\]$/.test(s)

// ---------------------------------------------------------------- Überschriften und Abschnitte

type SecId = 'abs' | 'rec' | 'elec' | 'pins'
const HEAD: { id: SecId; re: RegExp }[] = [
  { id: 'abs', re: /^(?:\d+(?:\.\d+)*\.?\s*)?(?:absolute\s+maximum\s+ratings?|absolute\s+max(?:imum)?\.?\s+ratings?|maximum\s+ratings?|limiting\s+values|stress\s+ratings)\b/i },
  { id: 'rec', re: /^(?:\d+(?:\.\d+)*\.?\s*)?(?:recommended\s+operating\s+(?:conditions?|ratings?|range)|recommended\s+operation|operating\s+ratings?|operating\s+conditions?)\b/i },
  { id: 'elec', re: /^(?:\d+(?:\.\d+)*\.?\s*)?electrical\s+characteristics?\b/i },
  { id: 'pins', re: /^(?:table\s+\d+(?:-\d+)?\.?\s*)?(?:\d+(?:\.\d+)*\.?\s*)?(?:pin\s+(?:functions?|descriptions?|configurations?|assignments?|definitions?|list)|terminal\s+(?:functions?|descriptions?)|pinning|pin\s+out)\b/i }
]
/** Wörter, die verraten, dass die Zeile ein Satz im Fließtext ist und keine Überschrift */
const SENTENCE = /\b(are|is|may|can|will|should|must|exceed\w*|stress\w*|beyond|above|below|see|refer|listed|under|if|when|that|cause\w*)\b/i

/** Inhaltsverzeichnis-Zeile: Punktfolge oder Seitenzahl am Ende hinter großem Abstand */
function isToc(ln: Ln): boolean {
  const l = ln.line
  if (/\.{4,}|…{2,}|(?:\.\s){4,}/.test(l.text)) return true
  const t = l.toks
  // Seitenzahl ganz rechts am Rand hinter großem Abstand (Verzeichnis ohne Punktfolge)
  if (t.length >= 3 && /^\d{1,3}$/.test(t[t.length - 1].s) && t[t.length - 1].x >= ln.w * 0.85 && t[t.length - 1].x - t[t.length - 2].x2 > l.h * 6) return true
  return false
}
/** Überschrift: Großbuchstaben, größere Schrift als der Fließtext der Seite oder nummeriert – und kurz */
function looksHeading(ln: Ln, lenient = false): boolean {
  const l = ln.line
  if (l.text.length > 90 || isToc(ln) || headerOf(l)) return false
  // Untertitel, Fortsetzungen („for VS = 5 V …“, „(unless otherwise noted)“) und Bildunterschriften sind keine Überschriften;
  // „MAXIMUM RATINGS (TA=25 °C unless otherwise noted)“ schon (lenient: bei der Suche nach dem Anfang eines Abschnitts; dort gilt auch eine reine Großbuchstabenzeile als Überschrift, am Ende nicht – Tabellenköpfe wie „TYPE DESCRIPTION“ sind es nicht)
  if (/^[a-z(]/.test(l.text) || /^(?:figure|fig\.|table)\s*\d/i.test(l.text)) return false
  if (!lenient && (/[=,;]\s*$|=/.test(l.text) || /unless otherwise/i.test(l.text))) return false
  const main = l.text.split('(')[0], letters = main.replace(/[^A-Za-z]/g, '')
  if (lenient && letters.length >= 6 && letters === letters.toUpperCase() && !/\d/.test(main) && main.trim().split(/\s+/).length <= 8) return true
  if (l.h >= ln.body * 1.1 && !/\d\s*(?:V|A|mA|W|°C)\b/.test(l.text)) return true
  return /^\d+(?:\.\d+)+\.?\s+[A-Z]/.test(l.text) && !SENTENCE.test(l.text.slice(0, 40)) && l.h >= ln.body * 0.98 && l.toks.length <= 8
}
function headingKind(ln: Ln): SecId | undefined {
  const l = ln.line
  if (isToc(ln) || l.text.length > 110) return undefined
  for (const h of HEAD) {
    const m = l.text.match(h.re)
    if (!m) continue
    const rest = l.text.slice(m[0].length)
    // „Absolute Maximum Ratings may cause …“ ist Fließtext; Überschriften haben höchstens einen Zusatz wie (Note 1) oder (TA = 25 °C)
    if (SENTENCE.test(rest) && !/^\s*[\(\[]/.test(rest)) continue
    // „Table 5-1. Pin Functions“ ist die Überschrift der Pintabelle
    if (!(looksHeading(ln, true) || (h.id === 'pins' && /^table\s*\d/i.test(l.text)) || /^\s*(?:\d+(?:\.\d+)*\.?\s)/.test(l.text))) continue
    return h.id
  }
  return undefined
}

interface Section { id: SecId; page: number; lines: Ln[] }
/** Abschnitte: von der Überschrift bis zur nächsten Überschrift (größere Schrift o. Ä.), höchstens maxPages Seiten */
function findSections(all: Ln[]): Section[] {
  const out: Section[] = []
  // Seiten, die großteils aus Inhaltsverzeichnis bestehen, liefern keine Überschriften
  const tocPages = new Set<number>()
  const tocCount = new Map<number, number>()
  for (const ln of all) if (isToc(ln)) tocCount.set(ln.page, (tocCount.get(ln.page) ?? 0) + 1)
  for (const [pg, n] of tocCount) if (n >= 6) tocPages.add(pg)
  for (let k = 0; k < all.length; k++) {
    if (tocPages.has(all[k].page)) continue
    const id = headingKind(all[k]); if (!id) continue
    // direkt aufeinanderfolgende gleiche Überschriften (Seitenkopf wiederholt) nicht doppelt zählen
    const maxPages = id === 'elec' ? 3 : id === 'pins' ? 3 : 2
    const lines: Ln[] = []
    for (let j = k + 1; j < all.length; j++) {
      const ln = all[j]
      if (ln.page - all[k].page >= maxPages) break
      if (looksHeading(ln, false) || headingKind(ln)) break
      lines.push(ln)
    }
    out.push({ id, page: all[k].page, lines })
  }
  return out
}

// ---------------------------------------------------------------- Spaltenköpfe

type ColKind = 'min' | 'typ' | 'max' | 'value'
interface Col { kind: ColKind; x: number }
interface Hdr { cols: Col[]; unitX?: number; symX?: number; condX?: number }
const HWORD: Record<string, string> = { MIN: 'min', MINIMUM: 'min', TYP: 'typ', TYPICAL: 'typ', MAX: 'max', MAXIMUM: 'max', VALUE: 'value', VALUES: 'value', RATING: 'value', RATINGS: 'value', LIMIT: 'value', LIMITS: 'value', UNIT: 'unit', UNITS: 'unit', SYMBOL: 'sym', CONDITIONS: 'cond', CONDITION: 'cond', PARAMETER: 'param', CHARACTERISTIC: 'param', TEST: 'cond' }
const center = (t: Tok) => (t.x + t.x2) / 2

function headerOf(l: Line): Hdr | undefined {
  if (l.toks.length > 16) return undefined
  const cols: Col[] = []
  let unitX: number | undefined, symX: number | undefined, condX: number | undefined, hits = 0
  for (const t of l.toks) {
    const k = HWORD[t.s.replace(/[.:,()]/g, '').toUpperCase()]
    if (!k) continue
    hits++
    if (k === 'unit') unitX = center(t)
    else if (k === 'sym') symX = t.x
    else if (k === 'cond') condX = Math.min(condX ?? 1e9, t.x)
    else if (k === 'min' || k === 'typ' || k === 'max' || k === 'value') cols.push({ kind: k, x: center(t) })
  }
  // „TYP“ steht auch in „MIN TYP MAX“, eine Kopfzeile braucht aber mindestens eine Wertspalte und ein weiteres Kopfwort
  if (!cols.length || hits < 2) { return cols.length >= 2 ? { cols, unitX, symX, condX } : undefined }
  // Fließtext, der zufällig „maximum value“ enthält: die Wörter einer Kopfzeile stehen weit auseinander oder machen die ganze Zeile aus
  if (hits < l.toks.length * 0.4) return undefined
  return { cols, unitX, symX, condX }
}

// ---------------------------------------------------------------- Zeilen lesen

interface Val { v: number; pm?: boolean; to?: number; x: number }
interface RowRead { name: string; symbol?: string; unit?: string; unitLine?: boolean; vals: Val[]; nameEndX: number; tooLong: boolean }

/** Wort ist eine Bedingung („VIN = 12 V“): davor steht ein Gleichheits-/Vergleichszeichen */
const isCond = (prev: string | undefined) => !!prev && /(?:=|≤|≥|<|>|≈)$/.test(prev)
const SYMBOL = /^(?:[A-Z][A-Za-z]{1,6}[A-Z0-9]\w{0,4}|[A-Z]{2,8}\d?|[VITRPf][A-Za-z]{1,4}(?:\([A-Za-z0-9,\-]+\)[A-Za-z]{0,4})?|[VITRPf]\([A-Za-z0-9\-]+\)[A-Za-z]{0,4}|[A-Za-z]\w{0,3}\([A-Za-z0-9\-]+\)\w{0,4}|Tstg|Tamb|Tsol|Rθ\w+|θ\w+|ψ\w+)$/
const NOT_SYMBOL = /^(?:Input|Output|Supply|Voltage|Current|Power|Total|Range|Pin|Free|Case|Lead|Ambient|Storage|Operating|Junction|Duration|Reverse|Forward|Peak|Value|Rating|Unit|Units|Notes?|Temp|Time|Gate|Drain|Source|Base|Emitter|Collector|Bias|Load|Logic|High|Low|Differential|Common|Mode|Static|Enable|Switch|Dissipation|Continuous|Pulsed|Thermal|Resistance|Stress|Series|Clamp|Average|Surge|Digital|Analog|Ground|Diode)$/i

/**
 * Eine Tabellenzeile in Name, Zahlen und Einheit zerlegen. Mit Kopfzeile zählen nur Zahlen in der Nähe einer Wertspalte,
 * Bedingungen („VIN = 12 V“) fallen so weg; ohne Kopfzeile werden Zahlen mit vorangehendem „=“ übergangen.
 */
function readRow(l: Line, hdr: Hdr | undefined): RowRead | null {
  const toks = l.toks.filter(t => !isFootnoteMark(t.s))
  if (!toks.length) return null
  const colTol = hdr && hdr.cols.length ? Math.max(14, 0.58 * minSpacing(hdr.cols)) : 0
  const vals: Val[] = []
  let unit: string | undefined, nameEnd = toks.length, firstVal = -1
  const nameLimitX = hdr?.condX ?? Infinity
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i], prev = toks[i - 1]?.s
    // Einheit allein
    if (isUnit(t.s) && vals.length && !isCond(prev)) { unit = normUnit(t.s); continue }
    const n: NumTok | null = numTok(t.s)
    if (!n) { if (isDash(t.s) && i > 0 && vals.length === 0) { /* Platzhalter vor dem ersten Wert: Spalte leer */ if (firstVal < 0) { firstVal = i; nameEnd = i } } ; continue }
    if (isCond(prev) || (n.rangeEnd && !vals.length)) continue
    const c = center(t)
    if (hdr && hdr.cols.length) {
      if (t.x < nameLimitX - 1 && c < Math.min(...hdr.cols.map(k => k.x)) - colTol) continue            // Zahl im Namen (z. B. „Pin 3“, „60 seconds“)
      if (!hdr.cols.some(k => Math.abs(k.x - c) <= colTol)) {
        // Zahl mit Einheit, die in keine Spalte passt (Bedingung): ignorieren
        continue
      }
    }
    if (firstVal < 0) { firstVal = i; nameEnd = i }
    vals.push({ v: n.v, pm: n.pm, to: n.to, x: c })
    if (n.unit) unit = n.unit
    // Bereich mit Wörtern: „-55 to 150“, „0 … 70“
    const sep = toks[i + 1]?.s, nxt = toks[i + 2] && numTok(toks[i + 2].s)
    if (sep && /^(?:to|bis|…|\.\.\.|~)$/i.test(sep) && nxt && !nxt.rangeEnd) { vals[vals.length - 1].to = nxt.v; if (nxt.unit) unit = nxt.unit; i += 2 }
  }
  if (firstVal < 0) return null
  let nameToks = toks.slice(0, nameEnd).filter(t => t.x < nameLimitX - 1)
  // Spalte „Symbol“ trennt das Formelzeichen vom Namen
  let symbol: string | undefined
  if (hdr?.symX !== undefined) {
    const sx = hdr.symX
    const sym = nameToks.filter(t => Math.abs(t.x - sx) < 22 && SYMBOL.test(t.s.replace(/,$/, '')))
    if (sym.length) { symbol = sym.map(t => t.s.replace(/,$/, '')).join(''); nameToks = nameToks.filter(t => !sym.includes(t)) }
  }
  const raw = nameToks.map(t => t.s).join(' ').replace(/\s+/g, ' ').trim()
  if (!symbol) {
    // „Supply voltage, VCC“ – letztes Wort nach Komma, oder erstes Wort in Großbuchstaben („VDS Drain-source voltage“)
    const m = raw.match(/,\s*([A-Za-z][\w()\-]{0,12})$/)
    if (m && SYMBOL.test(m[1]) && !NOT_SYMBOL.test(m[1])) symbol = m[1]
    else { const f = nameToks[0]?.s; if (f && SYMBOL.test(f) && !NOT_SYMBOL.test(f) && /[A-Z].*[A-Z0-9]|^[VITRP]/.test(f) && nameToks.length > 1) symbol = f }
  }
  return { name: raw, symbol, unit, vals, nameEndX: nameToks.length ? nameToks[nameToks.length - 1].x2 : 0, tooLong: nameToks.length > 12, unitLine: false }
}
function minSpacing(cols: Col[]): number {
  const xs = [...new Set(cols.map(c => Math.round(c.x)))].sort((a, b) => a - b)
  if (xs.length < 2) return 60
  let m = Infinity; for (let i = 1; i < xs.length; i++) m = Math.min(m, xs[i] - xs[i - 1])
  return m
}

/** Zahlen einer Zeile den Spalten zuordnen → min/typ/max. mixed: mehrere Spaltengruppen (Varianten) */
function assignCols(vals: Val[], hdr: Hdr | undefined): { w: { min?: number; typ?: number; max?: number }; variants: number; viaHeader: boolean; guess: boolean } | null {
  if (!vals.length) return null
  const lists: Record<ColKind, number[]> = { min: [], typ: [], max: [], value: [] }
  let viaHeader = false, guess = false
  if (hdr && hdr.cols.length) {
    viaHeader = true
    for (const v of vals) {
      const col = hdr.cols.reduce((b, c) => Math.abs(c.x - v.x) < Math.abs(b.x - v.x) ? c : b)
      if (v.to !== undefined) { lists.min.push(Math.min(v.v, v.to)); lists.max.push(Math.max(v.v, v.to)); continue }
      if (v.pm) { lists.max.push(Math.abs(v.v)); if (!hdr.cols.some(c => c.kind === 'min')) lists.min.push(-Math.abs(v.v)); else lists.min.push(-Math.abs(v.v)); continue }
      lists[col.kind].push(v.v)
    }
    // einzelne Spalte „Value“: Betrag als Obergrenze, negativer Wert (z. B. PNP) als Untergrenze
    if (lists.value.length) {
      for (const v of lists.value) { if (v < 0) lists.min.push(v); else lists.max.push(v) }
      guess = true
    }
  } else {
    guess = true
    if (vals.length === 1 && vals[0].to !== undefined) { lists.min.push(Math.min(vals[0].v, vals[0].to)); lists.max.push(Math.max(vals[0].v, vals[0].to)) }
    else if (vals.length === 1 && vals[0].pm) { lists.min.push(-Math.abs(vals[0].v)); lists.max.push(Math.abs(vals[0].v)) }
    else if (vals.length === 1) { if (vals[0].v < 0) lists.min.push(vals[0].v); else lists.max.push(vals[0].v) }
    else if (vals.length === 2) { lists.min.push(vals[0].v); lists.max.push(vals[1].v) }
    else if (vals.length === 3) { lists.min.push(vals[0].v); lists.typ.push(vals[1].v); lists.max.push(vals[2].v) }
    else return null
  }
  const w: { min?: number; typ?: number; max?: number } = {}
  // mehrere Spaltengruppen: strengste Grenze (größte Untergrenze, kleinste Obergrenze)
  const distinct = (a: number[]) => new Set(a.map(x => +x.toPrecision(9))).size
  const variants = Math.max(distinct(lists.min), distinct(lists.max), distinct(lists.typ))
  if (lists.min.length) w.min = Math.max(...lists.min)
  if (lists.max.length) w.max = Math.min(...lists.max)
  if (lists.typ.length) w.typ = lists.typ[0]
  if (w.min === undefined && w.max === undefined && w.typ === undefined) return null
  return { w, variants: variants > 1 ? variants : 1, viaHeader, guess }
}

/** Einheit aus der Folgezeile (Einheit steht manchmal eine Zeile tiefer, z. B. „150“ … darunter „°C“) */
function unitBelow(seq: Ln[], k: number): string | undefined {
  const cur = seq[k].line, nxt = seq[k + 1]?.line
  if (!nxt || nxt.y > cur.y || cur.y - nxt.y > cur.h * 1.4) return undefined
  const ws = wordsOf(nxt).filter(s => !isFootnoteMark(s))
  return ws.length >= 1 && ws.length <= 2 && ws.every(isUnit) ? normUnit(ws[ws.length - 1]) : undefined
}

const worse = (a: Konfidenz, b: Konfidenz): Konfidenz => a === 'niedrig' || b === 'niedrig' ? 'niedrig' : a === 'mittel' || b === 'mittel' ? 'mittel' : 'hoch'

/** Tabelle (Abschnittszeilen) in Zeilen mit Werten zerlegen */
function readTable(sec: Ln[], fallbackHdr?: Hdr): DsRow[] {
  const out: DsRow[] = []
  let hdr: Hdr | undefined = fallbackHdr, group: string | undefined, groupY = 0, groupPage = 0
  for (let k = 0; k < sec.length; k++) {
    const { line: l, page } = sec[k]
    const h = headerOf(l)
    if (h) { hdr = h; group = undefined; continue }
    if (page !== groupPage) group = undefined
    const r = readRow(l, hdr)
    if (!r) {
      const t = l.text.replace(/^\(\d\)\s*/, '')
      if (t.length >= 4 && t.length <= 70 && !/^(?:note|\(\d\)|\*)/i.test(t) && !/[=≤≥<>0-9]/.test(t) && !/^[a-z]/.test(t) && l.toks.length <= 9) { group = t; groupY = l.y; groupPage = page }
      continue
    }
    if (!r.unit) r.unit = unitBelow(sec, k), r.unitLine = !!r.unit
    if (!r.unit || r.tooLong) continue
    const a = assignCols(r.vals, hdr)
    if (!a) continue
    const kind = unitKind(r.unit)
    let conf: Konfidenz = a.viaHeader && !a.guess ? 'hoch' : a.viaHeader ? 'mittel' : 'niedrig'
    if (!r.name && !r.symbol) conf = 'niedrig'
    if (a.variants > 1) conf = 'niedrig'
    // andere Bauteilnummern im Namen (BC556/BC557/BC558 in einer Tabelle): Zeilen und Spalten mehrerer Varianten sind vermischt
    const mixed = /\b[A-Z]{2,}\d{3,}[A-Z]?\b/.test(r.name)
    if (mixed) conf = 'niedrig'
    // Spalte „Value“ mit einer Zahl ist auch mit Kopfzeile geraten (Vorzeichen entscheidet)
    const note = mixed ? 'Name nennt eine Bauteilvariante: Die Tabelle enthält mehrere Typen, Zeile und Spalte können vermischt sein – im Datenblatt prüfen' : a.variants > 1 ? `mehrere Spaltengruppen (${a.variants} verschiedene Werte, z. B. Bauteilvarianten): strengste Grenze übernommen – Variante im Datenblatt prüfen` : undefined
    const g = group && groupPage === page && groupY > l.y && groupY - l.y < l.h * 3.2 ? group : undefined
    out.push({
      name: r.name || r.symbol || '', symbol: r.symbol, group: g, kind, ...a.w, unit: r.unit,
      page, quote: clip(l.text + (r.unitLine ? ' ' + r.unit : '')), conf, ...(note ? { note } : {})
    })
  }
  return out
}

// ---------------------------------------------------------------- Pins

const PIN_TYPE = /^(?:I\/O|IO|I|O|P|G|A|D|PWR|GND|POWER|GROUND|INPUT|OUTPUT|ANALOG|DIGITAL|SUPPLY|BIDIRECTIONAL|BIDIR|NC|OD|OPEN-DRAIN|OUT|IN|PASSIVE)$/i
const PIN_NAME = /^[A-Z0-9][A-Za-z0-9_\/\-+–−±\.#~{}\\()]{0,17}$/
const PIN_NUM = /^(?:\d{1,3}|[A-Z]{1,2}\d{1,2}|\d{1,3}(?:,|\/)\d{1,3}[\d,\/]*)[,]?$/
const PIN_HEAD = /^(?:PIN|NAME|NO\.?|NUMBER|NUM\.?|TYPE|I\/O|DESCRIPTION|FUNCTION|DESCRIPTIONS|SYMBOL|#|NR\.?|TERMINAL|PAD|PACKAGE)$/i

function readPins(sec: Ln[]): DsPin[] {
  const out: DsPin[] = []
  let started = false, descX = 0, typeX = 0
  for (const { line: l, page } of sec) {
    const ws = wordsOf(l)
    const heads = ws.filter(w => PIN_HEAD.test(w.replace(/[.:]$/, ''))).length
    if (heads >= 2 && heads >= ws.length * 0.5) {
      started = true
      const toks = l.toks
      const d = toks.find(t => /^(?:DESCRIPTION|FUNCTION|DESCRIPTIONS)$/i.test(t.s)); if (d) descX = d.x
      const ty = toks.find(t => /^(?:TYPE|I\/O)$/i.test(t.s)); if (ty) typeX = ty.x
      continue
    }
    if (/^(?:PIN|NAME|NO\.?|TYPE|DESCRIPTION)$/i.test(ws[0] ?? '') && ws.length <= 3) { started = true; continue }
    const toks = l.toks.filter(t => !isFootnoteMark(t.s))
    if (toks.length < 2) continue
    // Zeile: Name und Nummer(n) in beliebiger Reihenfolge, dann Typ, dann Beschreibung
    let nameTok: Tok | undefined, nums: string[] = [], i = 0
    const take = (): boolean => {
      const t = toks[i]; if (!t) return false
      const s = t.s
      if (!nameTok && PIN_NAME.test(s) && !PIN_NUM.test(s.replace(/,$/, '')) && /[A-Za-z]/.test(s) && /^[A-Z0-9]/.test(s) && !(s.length > 2 && /^[A-Z][a-z]/.test(s))) { nameTok = t; i++; return true }
      if (PIN_NUM.test(s) || (nums.length && /^[\d,\/]+$/.test(s))) { nums.push(s.replace(/,$/, '')); i++; return true }
      if (isDash(s) && (nameTok || nums.length)) { i++; return true }
      return false
    }
    // Reihenfolge Nummer-zuerst vs. Name-zuerst folgt der Kopfzeile, sonst der Zeile selbst
    const firstIsNum = PIN_NUM.test(toks[0].s.replace(/,$/, ''))
    if (!started && !firstIsNum) continue
    let guard = 0
    while (i < toks.length && guard++ < 12 && take()) { /* weiter */ }
    if (!nameTok || !nums.length) {
      // Fortsetzung der Beschreibung der vorigen Zeile (weiter rechts eingerückt)
      const prev = out[out.length - 1]
      if (prev && started && descX && toks[0].x >= descX - 4 && toks.length >= 1 && !nameTok) prev.func = clip((prev.func ? prev.func + ' ' : '') + toks.map(t => t.s).join(' '), 200)
      continue
    }
    let type: string | undefined
    if (toks[i] && PIN_TYPE.test(toks[i].s)) { type = toks[i].s; i++ }
    else if (typeX && toks[i] && Math.abs(toks[i].x - typeX) < 30 && toks[i].s.length <= 12 && !/^[a-z]/.test(toks[i].s)) { type = toks[i].s; i++ }
    const func = toks.slice(i).map(t => t.s).join(' ').trim()
    const name = (nameTok as Tok).s
    if (/^\d+$/.test(name)) continue
    // Beschriftungen aus der Gehäusezeichnung (Nummer, Name, nächster Name) haben weder Typ noch eine Beschreibung in Worten
    if (!type && (!func || !/[a-z]/.test(func) || /^Pad\b/.test(func))) continue
    const colsPerRow = nums.length
    const conf: Konfidenz = started && (type || func) && colsPerRow === 1 ? 'hoch' : started ? 'mittel' : 'niedrig'
    out.push({ num: nums.join(' / '), name, type, func: func ? clip(func, 200) : undefined, page, quote: clip(l.text), conf: colsPerRow > 1 ? worse(conf, 'mittel') : conf })
  }
  // doppelte Zeilen (gleiche Nummer und Name) entfernen
  const seen = new Set<string>()
  return out.filter(p => { const k = `${p.num}|${p.name}`; if (seen.has(k)) return false; seen.add(k); return true })
}

// ---------------------------------------------------------------- Titel und Teilenummer

const BAD_TITLE = /^(?:microsoft\b|untitled|unbenannt|document\d*|\S+\.(?:docx?|pdf|indd|fm|tmp)$)/i
const PART_RE = /^[A-Z0-9][A-Za-z0-9\-\/]{3,23}$/
const NOT_PART = /^(?:TO-?\d+\w*|SOT-?\d+\w*|SOIC-?\d*|TSSOP-?\d*|QFN-?\d*|DFN-?\d*|\d+(?:V|MA|A|W|K|M|MHZ|KHZ|HZ|MM|PIN|BIT)|ISO-?\d+|IEC-?\d+|USB-?\d?|RS-?\d+|I2C|SPI|CAN|\d{4}|REV\w*|DATASHEET|DATA|SHEET|[A-Z]{1,3}\d{1,2}|[A-Za-z\-]+)$/i
function findTitle(pages: Page[], metaTitle?: string): { title?: DsText; part?: DsText } {
  const p1 = pages[0]; if (!p1) return {}
  const lines = p1.lines.filter(l => l.y > p1.height * 0.35)
  const maxH = Math.max(0, ...lines.map(l => l.h))
  const big = lines.filter(l => l.h >= maxH * 0.8 && l.text.length > 2).slice(0, 3)
  let title: DsText | undefined
  const useMeta = metaTitle && !BAD_TITLE.test(metaTitle) && metaTitle.length >= 4
  if (useMeta) title = { text: clip(metaTitle!, 160), page: 1, quote: clip(`Dokumenteigenschaft Titel: ${metaTitle}`), conf: 'mittel' }
  else if (big.length) {
    const text = big.slice(0, 2).map(l => l.text).join(' ')
    title = { text: clip(text, 160), page: 1, quote: clip(text), conf: 'niedrig' }
  }
  // Teilenummer: Wort mit Ziffer und Buchstaben in der größten Schrift oben auf Seite 1
  let part: DsText | undefined
  const cand = [...lines].sort((a, b) => b.h - a.h || b.y - a.y).slice(0, 5)
  for (const l of cand) {
    for (const t of l.toks) {
      const w = t.s.replace(/[,;:()]+$/, '').replace(/^[(]+/, '')
      if (!PART_RE.test(w) || NOT_PART.test(w) || !/\d/.test(w) || !/[A-Za-z]/.test(w)) continue
      part = { text: w, page: 1, quote: clip(l.text), conf: /[a-z]/.test(w) || w.length < 5 ? 'niedrig' : 'mittel' }
      break
    }
    if (part) break
  }
  return { title, part }
}

// ---------------------------------------------------------------- Referenzspannung und Kenndaten

const REF_NAME = /(?:reference|feedback|adjust(?:ment)?|adj)\s*(?:pin\s*)?(?:voltage|reference)|^(?:V(?:REF|FB|ADJ|ref|fb|adj)|REF)\b|\bV(?:REF|FB|ADJ)\b/i
const REF_NOT = /current|accuracy|line\s|load\s|regulation|coefficient|threshold|UVLO|under-?voltage|over-?voltage|OVP|input|output\s+voltage\s+range|ripple|noise|drift|dropout|bias/i
const SPEC: { key: DsSpec['key']; label: string; re: RegExp; not?: RegExp; kind: Art }[] = [
  { key: 'vin', label: 'Eingangsspannung', re: /(?:(?:input|supply|operating)\s+voltage(?:\s+range)?|supply\s+range|\bV(?:IN|CC|DD|S|I)\b)/i, not: /undervoltage|UVLO|overvoltage|ripple|threshold|current|rejection|differential|common|offset|low|high|logic|enable|hysteresis/i, kind: 'spannung' },
  { key: 'vout', label: 'Ausgangsspannung', re: /output\s+voltage(?:\s+range)?|\bV(?:OUT|O)\b/i, not: /ripple|noise|accuracy|current|swing|high|low|saturation|offset|logic|dropout|clamp|short/i, kind: 'spannung' },
  { key: 'iq', label: 'Ruhestrom', re: /quiescent\s+current|standby\s+current|shut-?down\s+current|\bI(?:Q|SD|STBY)\b|(?:operating|supply)\s+current|\bI(?:CC|DD)\b/i, not: /output|load|input\s+bias|limit|peak/i, kind: 'strom' },
  { key: 'fsw', label: 'Schaltfrequenz', re: /switching\s+frequency|oscillator\s+frequency|operating\s+frequency|\bf(?:SW|OSC)\b|\bF(?:SW|OSC)\b/i, not: /range|minimum\s+on|jitter|spread|sync|dither/i, kind: 'frequenz' }
]

function toRef(r: DsRow, sec: boolean): DsRef | undefined {
  const text = `${r.name} ${r.symbol ?? ''}`
  if (!REF_NAME.test(text) || REF_NOT.test(r.name)) return undefined
  if (r.kind !== 'spannung') return undefined
  const lo = [r.min, r.typ, r.max].filter((x): x is number => x !== undefined).map(x => toBase(x, r.unit)?.v)
  if (!lo.length || lo.some(x => x === undefined || x < 0.05 || x > 6.5)) return undefined
  const sym = r.symbol && /^V/.test(r.symbol) ? r.symbol : /feedback/i.test(text) ? 'VFB' : /adj/i.test(text) ? 'VADJ' : 'VREF'
  return { symbol: sym, name: r.name, min: r.min, typ: r.typ, max: r.max, unit: r.unit, page: r.page, quote: r.quote, conf: sec ? r.conf : 'niedrig' }
}

// ---------------------------------------------------------------- Gesamtauszug

export interface ExtractInput { pages: Page[]; info?: { title?: string }; numPages?: number }

export function extractDatasheet(pdf: ExtractInput): DsExtract {
  const notes: string[] = []
  const all: Ln[] = []
  let i = 0
  for (const p of pdf.pages) {
    const body = median(p.lines.map(l => l.h))
    for (const line of p.lines) all.push({ page: p.page, w: p.width, line, body, i: i++ })
  }
  if (!all.length) return { abs: [], rec: [], pins: [], refs: [], specs: [], notes: ['Im PDF steht kein lesbarer Text (vermutlich ein Scan). Eine Texterkennung (OCR) gibt es in BoardLab nicht.'] }

  const { title, part } = findTitle(pdf.pages, pdf.info?.title)
  const secs = findSections(all)
  const table = (id: SecId): DsRow[] => {
    const rows: DsRow[] = []
    for (const s of secs.filter(x => x.id === id)) rows.push(...readTable(s.lines))
    // gleiche Zeile aus mehreren Überschriften (z. B. Kopfzeile wiederholt) nur einmal
    const seen = new Set<string>()
    return rows.filter(r => { const k = `${r.page}|${r.quote}`; if (seen.has(k)) return false; seen.add(k); return true }).slice(0, 80)
  }
  const abs = table('abs'), rec = table('rec')
  if (!secs.some(s => s.id === 'abs')) notes.push('Keine Überschrift „Absolute Maximum Ratings“ gefunden.')
  else if (!abs.length) notes.push('Überschrift „Absolute Maximum Ratings“ gefunden, aber keine Tabellenzeile mit Zahl und Einheit sicher lesbar.')
  if (!secs.some(s => s.id === 'rec')) notes.push('Keine Überschrift „Recommended Operating Conditions“ gefunden.')
  else if (!rec.length) notes.push('Überschrift „Recommended Operating Conditions“ gefunden, aber keine Tabellenzeile sicher lesbar.')

  // Pins
  const pins: DsPin[] = []
  for (const s of secs.filter(x => x.id === 'pins')) pins.push(...readPins(s.lines))
  if (!secs.some(s => s.id === 'pins')) notes.push('Keine Pinbeschreibung unter einer Überschrift wie „Pin Functions“ gefunden.')
  else if (!pins.length) notes.push('Pinbeschreibung gefunden, aber keine Zeile mit Pinnummer und Name sicher lesbar.')

  // Referenzspannung und Kenndaten: erst in den Abschnitten „Electrical Characteristics“, sonst im ganzen Dokument (niedrige Konfidenz)
  const elec: DsRow[] = []
  for (const s of secs.filter(x => x.id === 'elec')) elec.push(...readTable(s.lines))
  const refs: DsRef[] = []
  for (const r of elec) { const x = toRef(r, true); if (x) refs.push(x) }
  if (!refs.length) {
    const rows = readTable(all.filter(l => /voltage|VREF|VFB|reference/i.test(l.line.text)))
    for (const r of rows) { const x = toRef(r, false); if (x) refs.push(x) }
  }
  const refSeen = new Set<string>()
  const refsU = refs.filter(r => { const k = `${r.page}|${r.quote}`; if (refSeen.has(k)) return false; refSeen.add(k); return true }).slice(0, 6)
  if (!refsU.length) notes.push('Keine Referenz-/Rückkopplungsspannung (VREF, VFB) gefunden.')

  const specs: DsSpec[] = []
  for (const sp of SPEC) {
    const pick = (rows: DsRow[], conf: Konfidenz): DsSpec | undefined => {
      for (const r of rows) {
        const t = `${r.name} ${r.symbol ?? ''}`
        if (r.kind !== sp.kind || !sp.re.test(t) || sp.not?.test(r.name)) continue
        if ((sp.key === 'vin' || sp.key === 'vout') && r.unit !== 'V') continue
        if (r.min === undefined && r.typ === undefined && r.max === undefined) continue
        return { key: sp.key, label: sp.label, min: r.min, typ: r.typ, max: r.max, unit: r.unit, page: r.page, quote: r.quote, conf: worse(conf, r.conf) }
      }
      return undefined
    }
    const f = (sp.key === 'vin' || sp.key === 'vout' ? pick(rec, 'mittel') : undefined) ?? pick(elec, 'mittel')
    if (f) specs.push(f)
  }
  return { title, part, abs, rec, pins: pins.slice(0, 250), refs: refsU, specs, notes }
}

/** Einheitlich umgerechnete Grenzen einer Zeile in Basiseinheiten (V, A, °C, W, Hz); undefined bei unbekannter Einheit */
export function rowBase(r: Werte): { min?: number; typ?: number; max?: number; base: string } | undefined {
  const c = (v: number | undefined) => v === undefined ? undefined : toBase(v, r.unit)
  const m = c(r.min), t = c(r.typ), x = c(r.max), any = m ?? t ?? x
  if (!any) return undefined
  return { min: m?.v, typ: t?.v, max: x?.v, base: any.base }
}
