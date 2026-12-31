// Datenblatt-Erkennung: Aus dem Text mit Positionen (Zeilen und Wörter) die Tabellen „Absolute Maximum Ratings“, „Recommended
// Operating Conditions“ und die Pinbeschreibung lesen sowie Referenzspannung und einige Kenndaten.
// Arbeitet mit Textregeln und den x-Lagen der Spaltenüberschriften (MIN/TYP/MAX/UNIT) – ohne KI. Es gilt: lieber leer lassen als raten.
// Jeder Fund trägt Seite, die gelesene Zeile als Zitat und eine Konfidenz; mehrdeutige Tabellen (mehrere Varianten in Spaltengruppen)
// werden mit der strengsten Grenze und niedriger Konfidenz übernommen und als solche vermerkt.
import type { Line, Page, Tok } from './text'
import type { Art, DsExtract, DsPin, DsRef, DsRow, DsSpec, DsText, Fund, Konfidenz, Werte } from './types'
import { fmtNum, isDash, isUnit, normUnit, numTok, toBase, unitKind, type NumTok } from './units'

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
  // Punktfolge mit einer Seitenzahl dahinter; „VDD.......+6.5V“ ist eine Tabellenzeile mit Führungspunkten
  if (/(?:\.{4,}|…{2,}|(?:\.\s){4,})\s*(?:\d{1,3}(?:\s+(?![VAW°µm]|kV)|$)|[ivx]+\b|$)/.test(l.text)) return true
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
  if (/^(?:[a-z(]|Over\s)/.test(l.text) || /^(?:figure|fig\.|table)\s*\d/i.test(l.text)) return false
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
    if (SENTENCE.test(rest) && !/^\s*[\(\[†‡]/.test(rest)) continue
    // Überschrift in Fließtextgröße, aber allein in der Zeile oder nur mit Messbedingung („… Ratings TA=25°C unless otherwise noted“)
    if (h.id !== 'pins' && /^\s*(?:[*†‡]|\((?:note\s*)?\d\))*\s*:?\s*(?:\(?\s*T[AaCcJj]?\w*\s*=.*|\(?\s*unless\s+otherwise.*)?$/i.test(rest) && /^(?:\d|[A-Z])/.test(l.text)) return h.id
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
      // Tabellenzeilen in etwas größerer Schrift als die Fußnoten der Seite beenden den Abschnitt nicht: eine Überschrift ist etwa so groß wie die erste
      if ((looksHeading(ln, false) && (ln.line.h >= all[k].line.h * 0.95 || /^\d+\.\d/.test(ln.line.text))) || headingKind(ln)) break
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
  // „ABSOLUTE MAXIMUM RATINGS“ besteht selbst aus Kopfwörtern, ist aber die Überschrift
  if (l.toks.length > 16 || HEAD.some(h => h.re.test(l.text))) return undefined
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
interface RowRead { rel?: { pin: string; add: number }; /** Zahlen neben den erkannten Spalten: weitere Varianten */ extra: number; name: string; symbol?: string; unit?: string; unitLine?: boolean; vals: Val[]; nameEndX: number; tooLong: boolean }

/** Wort ist eine Bedingung („VIN = 12 V“): davor steht ein Gleichheits-/Vergleichszeichen */
const isCond = (prev: string | undefined) => !!prev && /(?:=|≤|≥|<|>|≈)$|^(?:above|below|@)$/i.test(prev)
const SYMBOL = /^(?:[A-Z][A-Za-z]{1,6}[A-Z0-9]\w{0,4}|[A-Z]{2,8}\d?|[VITRPf][A-Za-z]{1,4}(?:\([A-Za-z0-9,\-]+\)[A-Za-z]{0,4})?|[VITRPf]\([A-Za-z0-9\-]+\)[A-Za-z]{0,4}|[A-Za-z]\w{0,3}\([A-Za-z0-9\-]+\)\w{0,4}|Tstg|Tamb|Tsol|Rθ\w+|θ\w+|ψ\w+)$/
const NOT_SYMBOL = /^(?:Input|Output|Supply|Voltage|Current|Power|Total|Range|Pin|Free|Case|Lead|Ambient|Storage|Operating|Junction|Duration|Reverse|Forward|Peak|Value|Rating|Unit|Units|Notes?|Temp|Time|Gate|Drain|Source|Base|Emitter|Collector|Bias|Load|Logic|High|Low|Differential|Common|Mode|Static|Enable|Switch|Dissipation|Continuous|Pulsed|Thermal|Resistance|Stress|Series|Clamp|Average|Surge|Digital|Analog|Ground|Diode)$/i

/** Wörter einer Zeile für die Tabelle: ohne Fußnoten, Führungspunkte getrennt, „10 000“ (Tausendergruppe mit schmalem Abstand) als eine Zahl */
function rowToks(l: Line): Tok[] {
  const out: Tok[] = []
  for (const t of l.toks) {
    if (isFootnoteMark(t.s)) continue
    if (/\.{4,}/.test(t.s)) {
      const cw = (t.x2 - t.x) / t.s.length
      for (const m of t.s.matchAll(/(?:(?!\.{4,}).)+/g)) { const s = m[0].replace(/^\.+/, ''); if (s) out.push({ s, x: t.x + (m.index! + m[0].length - s.length) * cw, x2: t.x + (m.index! + m[0].length) * cw }) }
      continue
    }
    const p = out[out.length - 1]
    if (p?.s === '±' && /^\d/.test(t.s)) { p.s += t.s; p.x2 = t.x2; continue }
    if (p && /^\d{3}$/.test(t.s) && /^[+–−-]?[1-9]\d{0,2}$/.test(p.s) && t.x - p.x2 < l.h * 0.65) { p.s += t.s; p.x2 = t.x2; continue }
    out.push({ ...t })
  }
  return out
}
/** Anschlussname als Bezug einer relativen Grenze: VIN, VCC, AVDD, VOUT(nom), V+ */
const REL_PIN = /^[(\[]*([VAP]*V[A-Za-z0-9_]*(?:\([A-Za-z]+\))?|V\+)[)\]]*$/
/** Relative Obergrenze am Zeilenende: „VIN + 0.3“, „VCC+0.3“, „(V+) – 2“, in einer MAX-Spalte auch „VCC“ allein */
function relLimit(toks: Tok[], hdr: Hdr | undefined, from: number): { pin: string; add: number } | undefined {
  const rest = toks.slice(from), t = rest.map(x => x.s).join(' ')
  const m = t.match(/(?:^|\s)[(\[]*([VAP]*V[A-Za-z0-9_]*(?:\([A-Za-z]+\))?|V\+)[)\]]*\s*([+–−-])\s*(\d+(?:\.\d+)?)(?=\D|$)/)
  if (m && !/[=≤≥<>]\s*[(\[]*$/.test(t.slice(0, m.index! + 1)) && !/^V[+-]?$/.test(m[1].replace(/^V\+$/, 'x'))) return { pin: m[1], add: (m[2] === '+' ? 1 : -1) * Number(m[3]) }
  const mx = hdr?.cols.filter(c => c.kind === 'max')
  if (mx?.length) for (const x of rest) if (/^V[A-Z]{1,5}\d?$/.test(x.s) && mx.some(c => Math.abs(c.x - center(x)) < 14)) return { pin: x.s, add: 0 }
  return undefined
}

/**
 * Eine Tabellenzeile in Name, Zahlen und Einheit zerlegen. Mit Kopfzeile zählen nur Zahlen in der Nähe einer Wertspalte,
 * Bedingungen („VIN = 12 V“) fallen so weg; ohne Kopfzeile werden Zahlen mit vorangehendem „=“ übergangen.
 */
function readRow(l: Line, hdr: Hdr | undefined): RowRead | null {
  const toks = rowToks(l)
  if (!toks.length) return null
  const colTol = hdr && hdr.cols.length ? Math.max(14, 0.58 * minSpacing(hdr.cols)) : 0
  const vals: Val[] = []
  let unit: string | undefined, nameEnd = toks.length, firstVal = -1, condAt = -1, extra = 0
  const units = new Set<string>()
  const nameLimitX = hdr?.condX ?? Infinity
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i], prev = toks[i - 1]?.s
    // Einheit allein
    // … aber nicht die einer Bedingung („7.0 V TA = 25 °C“: °C gehört zur 25), außer sie steht in der Einheitenspalte
    if (isUnit(t.s) && vals.length && !isCond(prev)) {
      if (condAt === i - 1 && !(hdr?.unitX !== undefined && Math.abs(center(t) - hdr.unitX) < 20)) { condAt = i; continue }
      unit = normUnit(t.s)
      if (/^to$/i.test(toks[i + 1]?.s ?? '') && toks[i + 2] && isUnit(toks[i + 2].s) && normUnit(toks[i + 2].s) !== unit) return null // „µA to mA“: Spalten mit verschiedenen Einheiten
      units.add(unit); continue
    }
    const n: NumTok | null = numTok(t.s)
    if (!n) { if (isDash(t.s) && i > 0 && vals.length === 0) { /* Platzhalter vor dem ersten Wert: Spalte leer */ if (firstVal < 0) { firstVal = i; nameEnd = i } } ; continue }
    if (isCond(prev) || (n.rangeEnd && !vals.length) || (condAt >= 0 && condAt >= i - 2 && /^(?:to|bis|and|…|\.\.\.|~|[-–−])$/i.test(prev ?? ''))) { condAt = i; continue }
    // „VIN + 0.3“, „(V+) – 2“: kein fester Wert, sondern ein Abstand zu einem anderen Pin (relLimit)
    if (/^[+–−-]$/.test(prev ?? '') && i >= 2 && !numTok(toks[i - 2].s) && (REL_PIN.test(toks[i - 2].s) || /[)\]]$/.test(toks[i - 2].s)) || (/^[+–−-]\d/.test(t.s) && prev && REL_PIN.test(prev) && vals.length)) continue
    const c = center(t)
    if (hdr && hdr.cols.length) {
      if (t.x < nameLimitX - 1 && c < Math.min(...hdr.cols.map(k => k.x)) - colTol) continue            // Zahl im Namen (z. B. „Pin 3“, „60 seconds“)
      if (!hdr.cols.some(k => Math.abs(k.x - c) <= colTol)) {
        // Zahl mit Einheit, die in keine Spalte passt (Bedingung): ignorieren; blanke Zahlen direkt neben den Werten sind weitere Varianten
        if (!n.unit && !(toks[i + 1] && isUnit(toks[i + 1].s) && condAt === i - 1)) { if ((prev && numTok(prev)) || (toks[i + 1] && numTok(toks[i + 1].s))) extra++; else condAt = i }
        continue
      }
    }
    // abgesetztes Minus vor einem Bereich: „- 65 °C to +150 °C“
    if (n.v > 0 && !n.pm && /^[–−-]$/.test(prev ?? '') && /^to$/i.test(toks[i + 1]?.s ?? '')) { n.v = -n.v; if (firstVal < 0) { firstVal = i; nameEnd = i - 1 } }
    if (firstVal < 0) { firstVal = i; nameEnd = i }
    vals.push({ v: n.v, pm: n.pm, to: n.to, x: c })
    if (n.unit) { unit = n.unit; units.add(n.unit) }
    // Bereich mit Wörtern: „-55 to 150“, „0 … 70“
    const sep = toks[i + 1]?.s, nxt = toks[i + 2] && numTok(toks[i + 2].s)
    if (sep && /^(?:to|bis|…|\.\.\.|~)$/i.test(sep) && nxt && !nxt.rangeEnd) { vals[vals.length - 1].to = nxt.v; if (nxt.unit) { unit = nxt.unit; units.add(nxt.unit) } i += 2 }
    // ohne Kopfzeile: nach einem Wert mit Einheit und großer Lücke beginnt die rechte Textspalte der Seite
    if (!hdr) { const e = toks[i + 1] && isUnit(toks[i + 1].s) ? i + 1 : i, nx = toks[e + 1]; if ((unit || e > i) && nx && nx.x - toks[e].x2 > l.h * 3 && /^[A-Za-z(]/.test(nx.s)) { if (e > i) { unit = normUnit(toks[e].s); units.add(unit) } break } }
  }
  const rel = relLimit(toks, hdr, firstVal < 0 ? toks.findIndex(t => REL_PIN.test(t.s) && !!hdr && hdr.cols.some(c => Math.abs(c.x - center(t)) < colTol * 2)) : firstVal)
  if (firstVal < 0) return null
  // „4 kV; 400 V“ oder „15 V … 265 °C“: mehrere Angaben in einer Zeile, nicht zuzuordnen
  if (units.size > 1) return null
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
    // „Maximum input voltage (VIN to GND)“, „Junction temperature (TJ)“
    const b = symbol ? undefined : raw.match(/\(([VITP][A-Za-z]{1,6}\d?)(?:\s+to\s+GND)?\)$/)
    if (b && SYMBOL.test(b[1])) symbol = b[1]
    // „TC = 100 °C  9.0 A“: Bedingung statt Name
    if (nameToks[1]?.s === '=') symbol = undefined
    // „Repetitive peak reverse voltage VRRM“: Formelzeichen am Ende
    const e = nameToks[nameToks.length - 1]?.s
    if (!symbol && e && nameToks.length > 1 && /^(?:[VIPTRE][A-Z]{1,5}\d?|[VIPTR][a-z]{1,4}|I[A-Z]\([A-Z]+\)|Rth[A-Z]{2})$/.test(e) && !NOT_SYMBOL.test(e)) symbol = e
  }
  return { rel, extra, name: raw, symbol, unit, vals, nameEndX: nameToks.length ? nameToks[nameToks.length - 1].x2 : 0, tooLong: nameToks.length > 12, unitLine: false }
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
      if (v.pm) { lists.max.push(Math.abs(v.v)); lists.min.push(-Math.abs(v.v)); continue }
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
  // nur auf derselben Seite: y zählt je Seite neu
  if (!nxt || seq[k + 1].page !== seq[k].page || nxt.y > cur.y || cur.y - nxt.y > cur.h * 1.4) return undefined
  const ws = wordsOf(nxt).filter(s => !isFootnoteMark(s))
  return ws.length >= 1 && ws.length <= 2 && ws.every(isUnit) ? normUnit(ws[ws.length - 1]) : undefined
}

const worse = (a: Konfidenz, b: Konfidenz): Konfidenz => a === 'niedrig' || b === 'niedrig' ? 'niedrig' : a === 'mittel' || b === 'mittel' ? 'mittel' : 'hoch'

/** Zeile, deren Name eine Spannung verspricht („VIN to GND“, „input voltage range“) */
const VOLT_NAME = /\bto\s+[A-Z]*(?:GND|VSS)\b|\bvoltage\b|,\s*V[A-Z]{1,5}\b/i
/** Einheit aus einer über mehrere Zeilen verbundenen Zelle: nur bei Spannungszeilen, und nur wenn die nächsten Einheiten der Spalte darüber und darunter übereinstimmen */
function mergedUnit(sec: Ln[], k: number, hdr: Hdr | undefined, name: string): string | undefined {
  if (hdr?.unitX === undefined || !VOLT_NAME.test(name)) return undefined
  const found = new Set<string>()
  for (const dir of [-1, 1]) for (let j = k + dir; j >= 0 && j < sec.length && sec[j].page === sec[k].page && !headerOf(sec[j].line); j += dir) {
    const u = sec[j].line.toks.find(t => isUnit(t.s) && Math.abs(center(t) - hdr.unitX!) < 14)
    if (u) { if (unitKind(u.s) === 'spannung') found.add(normUnit(u.s)); break }
  }
  return found.size === 1 ? [...found][0] : undefined
}

/** Tabelle (Abschnittszeilen) in Zeilen mit Werten zerlegen; unread sammelt Tabellenzeilen, die sich nicht sicher lesen ließen */
function readTable(sec: Ln[], fallbackHdr?: Hdr, unread?: Ln[]): DsRow[] {
  const out: DsRow[] = []
  let hdr: Hdr | undefined = fallbackHdr, group: string | undefined, groupY = 0, groupPage = 0
  for (let k = 0; k < sec.length; k++) {
    const { line: l, page } = sec[k]
    const h = headerOf(l)
    if (h) { hdr = h; group = undefined; continue }
    if (page !== groupPage) group = undefined
    // „over operating free-air temperature range (unless otherwise noted)“ ist die Bedingung der ganzen Tabelle
    if (/unless\s+otherwise|^over\s.*\brange\b/i.test(l.text)) continue
    const r = readRow(l, hdr)
    const miss = () => { if (unread && l.toks.length <= 16 && /[A-Za-z]{3}|^V/.test(l.text) && !SENTENCE.test(l.text) && !/internally|^note\b|www\.|©|submit|folder|revised|document\s+number|\d\s+of\s+\d/i.test(l.text) && l.toks.some((t, i) => isUnit(t.s) && i > 0 || !!numTok(t.s)?.unit)) unread.push(sec[k]) }
    if (!r) {
      miss()
      const t = l.text.replace(/^\(\d\)\s*/, '')
      if (t.length >= 4 && t.length <= 70 && !/^(?:note|\(\d\)|\*)/i.test(t) && !/[=≤≥<>0-9]/.test(t) && !/^[a-z]/.test(t) && l.toks.length <= 9) { group = t; groupY = l.y; groupPage = page }
      continue
    }
    if (!r.unit) r.unit = unitBelow(sec, k), r.unitLine = !!r.unit
    let merged = false
    if (!r.unit) { r.unit = mergedUnit(sec, k, hdr, `${r.name} ${group && groupPage === page ? group : ''}`); merged = !!r.unit }
    if (!r.unit) { if (unread && hdr?.unitX !== undefined && r.name && !SENTENCE.test(l.text) && !/www\.|©|submit|folder|revised|document\s+number|\d\s+of\s+\d/i.test(l.text) && l.toks.length <= 16) unread.push(sec[k]); continue }
    if (r.tooLong || (!r.name && !r.symbol && !hdr) || /^for\s/i.test(r.name)) { miss(); continue }
    // „Peak forward surge current 8.3 ms …“: die Zahl ist die Dauer, nicht der Strom
    if (/\bcurrent\b/i.test(r.name) && /s$/.test(r.unit) && unitKind(r.unit) === 'sonst') { miss(); continue }
    const a = assignCols(r.vals, hdr)
    if (!a) { miss(); continue }
    // Wärmewiderstände in Spalten je Gehäuse: der größte ist der ungünstige
    if (/\/W$/.test(r.unit) && a.w.max !== undefined) a.w.max = Math.max(...r.vals.map(v => v.v))
    if (r.extra) a.variants = Math.max(2, a.variants + r.extra)
    const kind = unitKind(r.unit)
    let conf: Konfidenz = a.viaHeader && !a.guess ? 'hoch' : a.viaHeader ? 'mittel' : 'niedrig'
    if ((!r.name && !r.symbol) || /^\S+\s*=/.test(r.name)) conf = 'niedrig'
    if (a.variants > 1) conf = 'niedrig'
    // andere Bauteilnummern im Namen (BC556/BC557/BC558 in einer Tabelle): Zeilen und Spalten mehrerer Varianten sind vermischt
    const mixed = /\b(?!SOT|TO|SO|JS|JESD|LQFP|TQFP|QFN)[A-Z]{1,4}\d{2,}[A-Z0-9]*\b/.test(r.name) && /\b[A-Z][A-Z0-9]{4,}\b/.test(r.name)
    if (mixed) conf = 'niedrig'
    // Spalte „Value“ mit einer Zahl ist auch mit Kopfzeile geraten (Vorzeichen entscheidet)
    const note = mixed ? 'Name nennt eine Bauteilvariante: Die Tabelle enthält mehrere Typen, Zeile und Spalte können vermischt sein – im Datenblatt prüfen' : a.variants > 1 ? `mehrere Spaltengruppen (${a.variants} verschiedene Werte, z. B. Bauteilvarianten): strengste Grenze übernommen – Variante im Datenblatt prüfen` : undefined
    if (merged && conf === 'hoch') conf = 'mittel'
    const notes = [r.rel ? `Obergrenze: ${r.rel.pin}${r.rel.add ? ` ${r.rel.add < 0 ? '−' : '+'} ${fmtNum(Math.abs(r.rel.add))} ${r.unit}` : ''}${a.w.max !== undefined ? ' (zusätzlich zum Höchstwert)' : ''}` : '', note ?? '', merged ? 'Einheit steht in einer verbundenen Zelle für mehrere Zeilen' : ''].filter(Boolean).join('; ')
    const g = group && groupPage === page && groupY > l.y && groupY - l.y < l.h * 3.2 ? group : undefined
    out.push({
      name: r.name || r.symbol || '', symbol: r.symbol, group: g, kind, ...a.w, unit: r.unit,
      page, quote: clip(l.text + (r.unitLine ? ' ' + r.unit : '')), conf, ...(notes ? { note: notes } : {}), ...(r.rel ? { rel: r.rel } : {})
    })
  }
  return out
}

// ---------------------------------------------------------------- Pins

const PIN_TYPE = /^(?:I\/O|IO|I|O|P|G|A|D|PWR|GND|POWER|GROUND|INPUT|OUTPUT|ANALOG|DIGITAL|SUPPLY|BIDIRECTIONAL|BIDIR|NC|OD|OPEN-DRAIN|OUT|IN|PASSIVE)$/i
const PIN_NAME = /^[A-Z0-9][A-Za-z0-9_\/\-+–−±\.#~{}\\()]{0,17}$/
const PIN_NUM = /^(?:\d{1,3}|[A-Z]{1,2}\d{1,2}|\d{1,3}(?:,|\/)\d{1,3}[\d,\/]*|\d{1,3}(?:,\d{1,3})*,(?:TAB|EP|PAD))[,]?$/
const PIN_HEAD = /^(?:PIN|NAME|NO\.?|NUMBER|NUM\.?|TYPE|I\/O|DESCRIPTION|FUNCTION|DESCRIPTIONS|SYMBOL|#|NR\.?|TERMINAL|PAD|PACKAGE)$/i

/** Pinnummer eines Rasters (BGA), die ebenso gut ein Pinname sein kann: A0, D1, IO2, PA5 */
const GRID = /^[A-Z]{1,2}\d{1,2}$/
/** Wörter einer Pinzeile: ohne Fußnoten; „2,“ „5“ bzw. „2,“ „TAB“ gehören als „2,5“ zusammen */
function pinToks(l: Line): Tok[] {
  const out: Tok[] = []
  for (const t of l.toks) {
    if (isFootnoteMark(t.s)) continue
    const p = out[out.length - 1]
    if (p && t.s === ',' && /^\d[\d,]*$/.test(p.s)) { p.s += ','; p.x2 = t.x2; continue }
    if (p && /^\d[\d,]*,$/.test(p.s) && /^(?:\d{1,3},?|TAB|EP|PAD)$/i.test(t.s)) { p.s += t.s; p.x2 = t.x2 } else out.push({ ...t })
  }
  return out
}
/**
 * Stelle des Pinnamens, wenn er wie eine Rasternummer aussieht (A0, D1, IO2, P0): Steht in der Zeile eine reine Zahl und kein anderer Name,
 * ist er der Name und nicht eine zweite Nummer. −1: normale Zeile.
 */
function gridName(toks: Tok[], nameX: number): number {
  let e = 0; while (e < toks.length && (PIN_NUM.test(toks[e].s) || isDash(toks[e].s))) e++
  const run = toks.slice(0, e), grid = run.map((t, i) => GRID.test(t.s) ? i : -1).filter(i => i >= 0)
  if (!grid.length || !run.some(t => /^\d/.test(t.s))) return -1
  // Lage unter der Spalte NAME entscheidet, sofern sie bekannt ist
  if (nameX) { const k = grid.find(i => Math.abs(run[i].x - nameX) < 14); if (k !== undefined) return k }
  const nx = toks[e]?.s, after = toks[e + 1]?.s
  const isName = !!nx && PIN_NAME.test(nx) && /[A-Za-z]/.test(nx) && !(nx.length > 2 && /^[A-Z][a-z]/.test(nx)) && !(PIN_TYPE.test(nx) && !(after && PIN_TYPE.test(after))) && !(/^(?:I2C|SPI|UART|GPIO|ADC|PWM|USB|CAN|JTAG|SWD)$/.test(nx) && !!after && /^[a-z]/.test(after))
  return isName || grid.length > 1 ? -1 : grid[0]
}

function readPins(sec: Ln[]): DsPin[] {
  const out: DsPin[] = []
  let started = false, descX = 0, typeX = 0, nameX = 0
  for (const { line: l, page } of sec) {
    const ws = wordsOf(l)
    const heads = ws.filter(w => PIN_HEAD.test(w.replace(/[.:]$/, ''))).length
    if (heads >= 2 && heads >= ws.length * 0.5) {
      started = true
      const toks = l.toks
      const d = toks.find(t => /^(?:DESCRIPTION|FUNCTION|DESCRIPTIONS)$/i.test(t.s)); if (d) descX = d.x
      const ty = toks.find(t => /^(?:TYPE|I\/O)$/i.test(t.s)); if (ty) typeX = ty.x
      const nm = toks.find(t => /^(?:NAME|SYMBOL)$/i.test(t.s)); if (nm) nameX = nm.x
      continue
    }
    if (/^(?:PIN|NAME|NO\.?|TYPE|DESCRIPTION)$/i.test(ws[0] ?? '') && ws.length <= 3) { started = true; const nm = l.toks.find(t => /^NAME$/i.test(t.s)); if (nm) nameX = nm.x; continue }
    const toks = pinToks(l)
    if (toks.length < 2) continue
    // Zeile: Name und Nummer(n) in beliebiger Reihenfolge, dann Typ, dann Beschreibung
    let nameTok: Tok | undefined, nums: string[] = [], i = 0, noType = false
    const nameAt = gridName(toks, nameX)
    const take = (): boolean => {
      const t = toks[i]; if (!t) return false
      const s = t.s
      if (i === nameAt) { nameTok = t; i++; return true }
      if (nameAt >= 0 && !PIN_NUM.test(s) && !isDash(s)) return false
      if (!nameTok && PIN_NAME.test(s) && !PIN_NUM.test(s.replace(/,$/, '')) && /[A-Za-z]/.test(s) && /^[A-Z0-9]/.test(s) && !(s.length > 2 && /^[A-Z][a-z]/.test(s))) { nameTok = t; i++; return true }
      if (PIN_NUM.test(s) || (nums.length && /^[\d,\/]+$/.test(s))) { nums.push(s.replace(/,$/, '')); i++; return true }
      // Strich: Gehäuse ohne diesen Pin (bleibt als „–“ stehen, damit die Spalten stimmen) oder leere Typspalte
      if (isDash(s) && (nameTok || nums.length)) { if (typeX && Math.abs(center(t) - typeX) < 16) noType = true; else nums.push('–'); i++; return true }
      return false
    }
    // Reihenfolge Nummer-zuerst vs. Name-zuerst folgt der Kopfzeile, sonst der Zeile selbst
    const firstIsNum = PIN_NUM.test(toks[0].s.replace(/,$/, ''))
    if (!started && !firstIsNum) continue
    let guard = 0
    while (i < toks.length && guard++ < 12 && take()) { /* weiter */ }
    while (nums.length && nums[nums.length - 1] === '–' && !typeX) nums.pop()
    if (nums.every(n => n === '–')) nums = []
    if (!nameTok || !nums.length) {
      // Fortsetzung der Beschreibung der vorigen Zeile (weiter rechts eingerückt)
      const prev = out[out.length - 1]
      if (prev && started && descX && toks[0].x >= descX - 4 && toks.length >= 1 && !nameTok) prev.func = clip((prev.func ? prev.func + ' ' : '') + toks.map(t => t.s).join(' '), 200)
      continue
    }
    let type: string | undefined
    // „Ground“, „Analog“, „Power“ sind nur in der Typspalte ein Typ, sonst Anfang der Beschreibung („Analog Ground“)
    if (toks[i] && PIN_TYPE.test(toks[i].s) && !(typeX && toks[i].s.length > 3 && Math.abs(toks[i].x - typeX) > 25)) { type = toks[i].s; i++ }
    else if (typeX && !noType && toks[i] && !/^(?:No|Not|The|If)$/.test(toks[i].s) && Math.abs(toks[i].x - typeX) < 30 && toks[i].s.length <= 12 && !/^[a-z]/.test(toks[i].s)) { type = toks[i].s; i++ }
    const func = toks.slice(i).map(t => t.s).join(' ').trim()
    const name = (nameTok as Tok).s
    // Gehäusezeichnung mit zwei Pinreihen nebeneinander: „VDD 1  NC 1  5 NC“
    if (func && !/[a-z]/.test(func) && /(?:^|\s)\d{1,3}(?:\s|$)/.test(func)) continue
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
const REF_NOT = /current|accuracy|line\s|load\s|regulation|coefficient|threshold|UVLO|under-?voltage|over-?voltage|OVP|input|output\s+voltage\s+range|ripple|noise|drift|dropout|bias|tracking|power[- ]?good|\bPG\b|soft|comparator|reference\s+input/i
const OFF_ROW = /shut-?\s?down|stand-?by|\bsleep\b|disabled?|\bOFF\b|\bV\s?[IT][HL]\b|UVLO|lockout|\bEN(?:ABLE)?\w*\s*(?:=|≤|<)\s*(?:0\b|GND|low)/i
const SPEC: { key: DsSpec['key']; label: string; re: RegExp; not?: RegExp; kind: Art }[] = [
  { key: 'vin', label: 'Eingangsspannung', re: /(?:(?:input|supply|operating)\s+voltage(?:\s+range)?|supply\s+range|\bV(?:IN|CC|DD|S|I)\b)/i, not: /undervoltage|UVLO|overvoltage|ripple|threshold|current|rejection|differential|common|offset|low|high|logic|enable|hysteresis|output|rising|falling|\bV\s?[IT][HL]\b|\bEN\b|lockout|start/i, kind: 'spannung' },
  { key: 'vout', label: 'Ausgangsspannung', re: /output\s+voltage(?:\s+range)?|\bV(?:OUT|O)\b/i, not: /ripple|noise|accuracy|current|swing|high|low|saturation|offset|logic|dropout|clamp|short|input/i, kind: 'spannung' },
  { key: 'iq', label: 'Ruhestrom', re: /quiescent\s+current|(?:operating|supply)\s+current|\bI(?:Q|CC|DD)\b/i, not: /output|load|input\s+bias|limit|peak|shut-?\s?down|stand-?by|sleep|disabled?|\bOFF\b|power[- ]?down|\bEN\w*\s*(?:=|≤|<)\s*(?:0\b|GND|low)/i, kind: 'strom' },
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
  const table = (id: SecId, title: string): DsRow[] => {
    const rows: DsRow[] = [], unread: Ln[] = []
    for (const s of secs.filter(x => x.id === id)) rows.push(...readTable(s.lines, undefined, unread))
    // nicht gelesene Zeilen nennen – sonst sähe eine lückenhafte Liste vollständig aus
    const miss = [...new Map(unread.map(u => [`${u.page}|${u.line.text}`, u])).values()]
    if (rows.length && miss.length) notes.push(`${miss.length} Zeile${miss.length === 1 ? '' : 'n'} unter „${title}“ nicht sicher lesbar, im Datenblatt nachsehen: ${miss.slice(0, 3).map(u => `S. ${u.page} „${clip(u.line.text, 45)}“`).join(', ')}${miss.length > 3 ? ' …' : ''}`)
    // gleiche Zeile aus mehreren Überschriften (z. B. Kopfzeile wiederholt) nur einmal
    const seen = new Set<string>()
    return rows.filter(r => { const k = `${r.page}|${r.quote}`; if (seen.has(k)) return false; seen.add(k); return true }).slice(0, 80)
  }
  // Eine einzelne negative Zahl („Output voltage to ground –1 V“) ist auch in der Spalte MAX eine Untergrenze
  const abs = table('abs', 'Absolute Maximum Ratings').map(r => r.kind === 'spannung' && r.max !== undefined && r.max < 0 && r.min === undefined ? (({ max, ...o }) => ({ ...o, min: max }))(r) : r)
  const rec = table('rec', 'Recommended Operating Conditions')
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
        // Abschaltstrom, Einschaltschwelle: Das steht oft erst hinter dem Namen in der Bedingung
        if (r.kind !== sp.kind || !sp.re.test(t) || sp.not?.test(t) || ((sp.key === 'iq' || sp.key === 'vin') && OFF_ROW.test(r.quote))) continue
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
