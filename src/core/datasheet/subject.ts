// Worüber ist dieses Blatt? Gegenstand sind nur Typen, die im Titel, in der laufenden Kopf- oder Fußzeile, in einer Bestell- oder Gehäusetabelle oder
// im Titel einer Kennwerttabelle stehen. Alles andere – Gegentyp, Nachfolger, Vergleichstabelle, Anwendungsschaltung – ist nur erwähnt und gibt keine
// Werte her: Im Blatt eines Transistors steht fast immer auch der Name seines Gegentyps.
import type { DsPageText } from './types'
import { partlike } from './variants'

/** Kennung eines Worts: Großbuchstaben und Ziffern, Platzhalter (kleines x) als „?“ */
export const wordKey = (t: string) => t.replace(/[^A-Za-z0-9]/g, '').replace(/x/g, '?').toUpperCase()
const NOT_A_PART = /^(?:SOT-?\d+.*|SC-?\d{2}(?:-\d+)?|SOD-?\d+.*|TO-?\d{2,3}(?:-?\d+)?[A-Z]{0,2}|D2?PAK.*|I2PAK|SM[ABC]|(?:[VMTSH]*SOI?[CP]|[A-Z]{0,3}QF[NP]|[A-Z]{0,2}DFN|[A-Z]{0,2}SON|[PC]?DIP|HSOF|HSOIC|[A-Z]{0,4}BGA|[A-Z]{0,2}LGA)-?\d{0,3}[A-Z]?|LCCC|CFP|WCSP.*|JESD.*|JEDEC.*|ISO-?(?:9\d{3}|1\d{4}|2\d{4}|14001|7637|16750).*|IEC.*|AEC.*|MIL-.*|UL-?\d+[A-Z-]*\d?|EN-?\d{5}.*|ROHS.*|REV.?\w?|DS-?\d{5}|DOC.*|USB[\d.]{0,3}(?:-?C)?|CAN|RS-?(?:232|422|485)|MSL-?\d?|LEVEL.*|ESD|TJ|TA|VGS|VDS|V(?:CC|DD)\d?|NC|PINS?|COVID.*|Q[12]\d\d|IP\d[\dX]|H?CMOS|LV?TTL|I2C|MP3|WIFI|IEEE.*|CORTEX.*)$/i
const words = (l: string): string[] => l.split(/[\s,;:()[\]{}"“”„'|\\®™]+/).flatMap(w => w.split('/').length > 1 && w.split('/').every(p => partlike(p.replace(/x/g, '0'))) ? w.split('/') : [w]).map(w => w.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, ''))
/** „8LINE“, „3000VDC“, „E60389“, „DSE-0014851“: Maße, Prüfzeichen und Dokumentnummern sind keine Typen */
const NOISE = /^(?:\d+[A-Z?]+|\d+[AVW]\d+[AVW]|20\d\d[A-Z]\d+|\d?(?:E|LR|R|J|S)\d{5,9}|[A-Z]{1,4}-?\d{7,}.*|(?:Q|[A-Z])\d)$/i
/** Normen, Prüfstellen und Zulassungen: „EN62368-1“, „BS EN 55032“, „GB4943.1“, „TPTC004“, „CISPR32“ – immer Kürzel einer Stelle und eine Nummer */
const NORM = /^(?:(?:BS|DIN|NF|UNE|C?UL|CSA)[-_]?)?(?:(?:EN(?=[ -]?\d{5})|GBT?(?=\d{4})|IEC|CISPR|ETSI|IEEE|ANSI|ASTM|CSA|VDE|TUV|EIAJ?|JEITA|JEDEC|JEP|JESD|J-?STD|JIS[- ]?[CKDZ]?|AEC-?Q?|MIL-?(?:STD|PRF|DTL|S|R|C|E)?|IPC|IPC-TM|ASNZS|TP-?TC|SJT|CQC|NFPA|NEMA|ROHS|REACH|FCC|C?UL|CAN\/CSA)-?\d{2,6}|(?:ISO|SAE|TIA|ITU|KN|KC|EMC|AS|ECE|DO)-\d{3,6})(?:[-_./:+]\w{1,5}){0,4}(?:[A-Z]\d{0,2}(?:-\d)?)?$/i
/** Datum, auch mit Ausgabe dahinter: „2026.09.04-A/7“, „20-Nov-2026“, „2023/05“, „V1.0“, „REV.2.3“ */
const DATE = /^(?:(?:19|20)\d\d[-./]?(?:0?[1-9]|1[0-2])(?:[-./]?(?:0?[1-9]|[12]\d|3[01]))?(?:[-_./ ]?(?:REV|VER|V|[A-Z])?[-_./]?\d{0,3})?|\d{1,2}[-./](?:JAN|FEB|MAR|M[AÄ]R|APR|MA[YI]|JUN|JUL|AUG|SEP|O[CK]T|NOV|DE[CZ])[A-Z]*[-./]\d{2,4}|\d{1,2}[-./]\d{1,2}[-./](?:19|20)?\d\d|(?:V|VER|REV|ISSUE)[-.]?\d{1,2}(?:\.\d+)*[A-Z]?)$/i
/** Norm oder Datum, auch mehrere mit Schrägstrich („EN/EN62368-1“, „UL/EN/IEC62368-1“) */
export const notAType = (w: string): boolean => NORM.test(w) || DATE.test(w) || (w.includes('/') && w.split('/').some(p => /\d/.test(p)) && w.split('/').every(p => NORM.test(p) || DATE.test(p) || /^[A-Za-z]{0,5}$/.test(p) || /^\d{1,2}$/.test(p)) && w.split('/').some(p => NORM.test(p) || DATE.test(p)))
const isType = (w0: string) => { if (notAType(w0)) return false; const w = w0.replace(/(\d)\.(?=\d)/g, '$1'); return !NOISE.test(w) && !NOISE.test(w.replace(/[^A-Za-z0-9]/g, '')) && shaped(w) }
const shaped = (w: string) => w.length >= 3 && w.length <= 32 && /[A-Za-z]/.test(w) && partlike(w.replace(/x/g, '0').replace(/^([A-Z]{2,5})([a-z]{1,3})(?=\d)/, (m) => m.toUpperCase())) && !NOT_A_PART.test(w) && (/\d/.test(w) || /^[A-Z]{2,}x{1,4}[A-Z0-9-]*$/.test(w))

/** Was hinter diesen Worten steht, ist ein anderer Typ: „Complementary PNP Type: …“, „USE … OR …“, „New products (… and …)“ */
const ELSE = /\b(?:complement(?:ary|s)?\b[^.:(]{0,40}(?:types?|part|device|version|available|to|is)\b|replace(?:s|d|ment)?\b(?:\s+(?:by|for|with|part))?|successor|alternatives?\b(?:\s+devices?)?|instead(?:\s+of)?|see\s+(?:also|the)\s|new\s+products?|(?:pin|drop)[- a-z]*compatible|compatible\s+(?:with|to)|compared\s+(?:to|with)|similar\s+to|equivalent\s+(?:to|of)|refer\s+to|upgrade|ersatz)\b/i
const USE = /\buse\s+(?:the\s+)?([A-Z][A-Z0-9-]*\d[\w-]*(?:\/\w+)?(?:\s*(?:,|\bor\b|\band\b)\s*[A-Z][A-Z0-9-]*\d[\w-]*(?:\/\w+)?)*)/gi
/** Zeile ohne die Teile, die auf andere Typen verweisen */
export const without = (l: string): string => { const t = l.replace(USE, ' '), i = t.search(ELSE); return i < 0 ? t : t.slice(0, i) }

/** Typen einer Titelzeile, auch abgekürzte: „BC557A, B, C“, „SX1261/2“, „BAT54 /A /C“, „STM32G031x4/x6“ */
function typesIn(line: string): string[] {
  const out: string[] = []; let last = ''
  // „19-217/G7C-AN1P2/6T“: Schrägstriche können zur Nummer gehören
  for (const w of without(line).split(/[\s,;:()]+/)) if (w.includes('/') && !notAType(w) && /^[A-Z0-9/.-]+$/.test(w) && isType(w.replace(/\//g, ''))) out.push(w)
  for (const m of without(line).matchAll(/([\s,;:()[\]{}"“”„'|\\/®™]*)([^\s,;:()[\]{}"“”„'|\\/®™]+)/g)) {
    const w = m[2].replace(/^[^A-Za-z0-9]+|(?:\.{2,}|…).*$/g, '').replace(/[^A-Za-z0-9]+$/, ''); if (!w) continue
    // Abgekürzt wird nur nach Komma oder Schrägstrich: In „TLV757P 1A“ ist 1A der Strom
    if (!/[,/]/.test(m[1]) && !isType(w)) { last = ''; continue }
    if (isType(w)) { out.push(w); last = w; continue }
    if (last && /^[A-Z]{1,2}$/.test(w)) out.push(/\d$/.test(last) ? last + w : last.replace(/[A-Z]{1,2}$/, '') + w)
    else if (last && /^\d{1,3}$/.test(w) && w.length < (last.match(/\d+$/)?.[0].length ?? 0)) out.push(last.slice(0, -w.length) + w)
    else if (last && /^\d{1,4}[A-Z]{1,2}$/.test(w) && w.length < last.length && last.slice(-w.length).replace(/\d/g, '0').replace(/[A-Z]/g, 'A') === w.replace(/\d/g, '0').replace(/[A-Z]/g, 'A')) out.push(last.slice(0, -w.length) + w)
    else if (last && /^x\w{1,2}$/.test(w)) out.push(last.replace(/x\w{1,2}$/, w))
    else if (!/^(?:and|or|thru|to|bis)$/i.test(w)) last = ''
  }
  return out
}
/** „BZT52C2V0 - BZT52C75“, „SS32 THRU SS3200“, „US1A - US1M“, „B5817W-5819W“: Der Titel nennt nur die Enden einer Reihe */
export interface Span { pre: string; lo: number; hi: number }
const NUM = /(\d+)(?:[V.](\d+))?(?=[A-Z]{0,3}$)/
const cut = (t: string): { pre: string; n: number } | undefined => {
  const l = t.match(/^(.*\d)([A-Z])$/), m = t.match(NUM)
  return m && m.index! > 0 ? { pre: t.slice(0, m.index), n: Number(`${m[1]}.${m[2] ?? 0}`) } : l ? { pre: l[1], n: l[2].charCodeAt(0) } : undefined
}
function spansIn(line: string): Span[] {
  const out: Span[] = []
  for (const m of line.replace(/\([A-Z]{1,2}\)/g, '').matchAll(/(?<![A-Za-z0-9])([A-Z0-9]*[A-Z][A-Z0-9]*\d[A-Z0-9.]*)\s*(?:\b(?:thru|through|to)\b|[-–−~]|\.{2,3})\s*([A-Z0-9]*\d[A-Z0-9.]*)(?![A-Za-z0-9])/gi)) {
    const a = m[1].toUpperCase(), b0 = m[2].toUpperCase(), shape = (s: string) => s.replace(/\d/g, '0').replace(/[A-Z]/g, 'A')
    const b = /^\d/.test(b0) && !/^\d/.test(a) && shape(a).endsWith(shape(b0)) ? a.slice(0, -b0.length) + b0 : b0
    // Nur der letzte Buchstabe zählt („US1A - US1M“) oder die letzte Zahl
    const la = a.match(/^(.*\d)([A-Z])$/), lb = b.match(/^(.*\d)([A-Z])$/)
    if (la && lb && la[1] === lb[1] && la[2] < lb[2]) { out.push({ pre: la[1], lo: la[2].charCodeAt(0), hi: lb[2].charCodeAt(0) }); continue }
    const x = cut(a), y = cut(b); if (x && y && x.pre === y.pre && x.pre.length >= 1 && /[A-Z]/.test(x.pre) && x.n < y.n) out.push({ pre: x.pre, lo: x.n, hi: y.n })
  }
  return out
}
export const inSpan = (key: string, s: Span): boolean => {
  if (!key.startsWith(s.pre)) return false
  const r = key.slice(s.pre.length), m = r.match(/^(\d+)(?:V(\d+))?/), n = m ? Number(`${m[1]}.${m[2] ?? 0}`) : /^[A-Z](?![A-Z]{2})/.test(r) ? r.charCodeAt(0) : NaN
  return n >= s.lo && n <= s.hi
}
const STOP = /^\W*(?:\d(?:\.\d)?\s+)?(?:features|description|general\s+(?:description|features)|applications?|product\s+summary|key\s+features|benefits|overview|main\s+product)\b/i
const ORDERS = /order(?:ing|able)?\s+(?:info|code|part|number|guide|device)|orderable|device\s+(?:summary|information|marking|package)|package\s+(?:option|information|materials|marking)|packag(?:e|ing)\s+type|part\s+number(?:ing)?|part\s+no|marking\s+(?:info|diagram|code)|tape\s+and\s+reel|shipping|\bpacking\b/i
const VERSUS = /compar(?:ison|ed)|alternativ|related|similar|cross[- ]reference|competit|replacement|recommended\s+(?:components|parts|mosfet|diode|inductor)|bill\s+of\s+material|typical\s+application|evaluation|companion/i
/** So sieht eine Zeile einer Bestelltabelle aus: Gehäuse, Stückzahl oder Verpackung neben der Nummer */
const ROW = /\b(?:tape|reel|rails?|tubes?|bulk|tray|ammo|units|active|nrnd|obsolete|lifebuy|pb-?\s?free|level-\d)\b|\d[\d,]*\s*\/|(?:SOT|SOIC|SOP|TSSOP|VSSOP|MSOP|SSOP|[PC]DIP|QFN|SON|DFN|QFP|TO|SOD|SM[ABC]|DSBGA|BGA|LGA|SC|D2?PAK|DIP)[- ]?\d{1,3}\b|\((?:SOT|SOIC|SO|TSSOP|VSSOP|PDIP|[A-Z]*QFN|[A-Z]*SON)/i
/** Zeile einer Kennwerttabelle, die mit den Typen beginnt, für die der Wert gilt: „BC858, NSVBC858, BC859 Series −30“ */
const FOR = /^((?:[A-Z][A-Z0-9-]*\d[A-Z0-9-]*(?:\s*[,/]\s*|\s+(?:and\s+|or\s+)?|\s*$))+)(?:(?:series|devices?|types?|only)\s+)?(?:[-−–±<>≤]?\s*\d|[-−–]\s)/i
const TABLE = /characteristics|ratings|operating\s+conditions|thermal\s+(?:information|data|resistance)/i

export interface Subject {
  /** Typen aus Titel und laufender Kopfzeile (Kennungen, mit „?“ für Platzhalter); leer = nicht zu erkennen */
  title: string[]
  /** Nummern aus Bestell- und Gehäusetabellen */
  rows: Set<string>
  /** Nummern aus Titeln von Kennwerttabellen und Köpfen von Bestelltabellen */
  tables: Set<string>
  spans: Span[]
  /** Nennt der Titel einen richtigen Typ und nicht nur Kürzel („X7R“)? Nur dann lässt sich sagen, dass ein anderer nebenbei erwähnt ist */
  clear: boolean
  /** so steht der erste Titel da */
  name: string
  /** Dokumenttitel ohne Typen, die das Blatt selbst nicht als seine nennt */
  doc: string
}
/** Ein Blatt wird oft gegen viele Bauteile gehalten: einmal bestimmen genügt */
const known = new WeakMap<DsPageText[], { title: string; s: Subject }>()
export function subjectOf(pages: DsPageText[], title = ''): Subject {
  const old = known.get(pages); if (old?.title === title) return old.s
  const s = find(pages, title); known.set(pages, { title, s }); return s
}
function find(pages: DsPageText[], title: string): Subject {
  const heads: string[] = [], spans: Span[] = [], rows = new Set<string>(), tables = new Set<string>(), L = pages.map(p => p.text.replace(/□+/g, m => 'x'.repeat(m.length)).split('\n'))
  const first = pages.findIndex(p => p.page === 1), top = first < 0 ? [] : L[first]
  for (let i = 0; i < Math.min(top.length, 40); i++) {
    if (top[i].length > 300) continue
    if (STOP.test(top[i]) && heads.length) break
    // Aufzählung und chinesische oder japanische Merkmale: Hier beginnt der Text
    if (/^\W{0,2}[●•■▪※◆]/.test(top[i]) && heads.length) break
    // „I R M - 0 5系列“ ist gesperrt gesetzt
    const line = top[i].replace(/(?:(?<=^|\s)[A-Za-z0-9-] ){3,}[A-Za-z0-9](?![A-Za-z0-9])/g, m => m.replace(/ /g, '').replace(/series$/i, ' series')).replace(/[^\x20-\x7e–−…]+/g, ' ')
    // Fließtext nennt auch andere Typen; ein Titel ist kurz oder besteht fast nur aus Typen
    const n = line.trim().split(/\s+/).length, t = typesIn(line), sp = spansIn(without(line)); if (!/\b(?:is|are|has|have|provides?|offers?|includes?)\s+\w/.test(line) && (t.length || sp.length) && i < 25 && (n <= 8 || (t.length + sp.length) * 2 >= n)) { heads.push(...t); spans.push(...sp) }
    if (STOP.test(top[i])) break
  }
  // Laufende Kopf- und Fußzeilen: dieselbe Nummer am Rand vieler Seiten
  const edge = new Map<string, number>()
  if (pages.length >= 4) {
    for (const l of L) for (const t of new Set([...l.slice(0, 3), ...l.slice(-3)].filter(x => x.length < 300).flatMap(typesIn))) edge.set(t, (edge.get(t) ?? 0) + 1)
    for (const [t, n] of edge) if (n >= Math.max(3, pages.length * 0.4)) heads.push(t)
  }
  for (const l of L) {
    let near = -99, list = false, versus = false, rate = -99
    l.forEach((t, i) => {
      // Inhaltsverzeichnis
      if (t.length > 1000 || /\.{6,}/.test(t)) return
      if (VERSUS.test(t) && t.split(/\s+/).length < 14) versus = true
      if (ORDERS.test(t)) { near = i; list ||= /order(?:ing|able)|package\s+option|device\s+summary/i.test(t) && t.split(/\s+/).length <= 6; if (!VERSUS.test(t)) versus = false }
      const ws = words(without(t))
      if (TABLE.test(t) && t.length < 160 && !/\.\s/.test(t)) rate = i
      const own = !versus && i - rate < 60 && t.match(FOR)?.[1]; if (own) for (const w of words(own)) if (isType(w)) rows.add(wordKey(w))
      if (TABLE.test(t) && t.length < 160 && !versus) for (const w of ws) if (isType(w)) tables.add(wordKey(w))
      if (!versus && near >= 0) { const row = ROW.test(t) || (list && t.split(/\s+/).length <= 5); if (row || i - near < 3) for (const w of ws.slice(0, 14)) if (isType(w)) (row ? rows : tables).add(wordKey(w)) }
    })
  }
  // Der Titel in den Dokumenteigenschaften ist manchmal von einem anderen Blatt übrig geblieben. Nennt das Blatt oben selbst einen Typ, zählen daraus
  // nur Typen, die dazugehören: Fassungen desselben Typs und Nummern aus der Bestelltabelle, nicht der Gegentyp aus dem Text
  const real = (k: string) => (k.length >= 5 && /[A-Z]/.test(k) && (k.match(/[\d?]/g)?.length ?? 0) >= 2) || /^[A-Z]{2,4}\d{1,2}[A-Z]{1,2}$/.test(k)
  const all = L.map(l => l.join('\n')).join('\n'), flat = wordKey(all), own = [...new Set(heads.map(wordKey))].filter(real), told = typesIn(title)
  const meta = told.filter(t => {
    const k = wordKey(t).replace(/(?:DB?|T\d?)$/, ''), base = k.replace(/\?.*$/, '')
    // „TPS543x“ steht für TPS5430 und TPS5431, nicht für den TPS54331
    const under = (h: string) => { const q = new RegExp('^' + h.replace(/\?/g, '[A-Z0-9]') + (/[\d?]$/.test(h) ? '(?!\\d)' : '')); return h.replace(/\?/g, '').length >= 4 && q.test(k) }
    if (own.length || spans.length) return own.some(h => h.startsWith(base) || under(h)) || rows.has(wordKey(t)) || spans.some(s => inSpan(k, s))
    return !heads.length || heads.some(h => wordKey(h).slice(0, 4) === k.slice(0, 4)) || flat.split(k.replace(/\?/g, '')).length > 3
  })
  const doc = told.length && told.some(t => !meta.includes(t)) ? meta.join(', ') : title
  heads.push(...meta); if (meta.length || !heads.length) spans.push(...spansIn(title))
  const names = [...new Set(heads.map(wordKey))]
  return { doc, title: names, rows, tables, spans, clear: names.some(real) || spans.length > 0, name: heads.find(h => real(wordKey(h))) ?? heads[0] ?? '' }
}
