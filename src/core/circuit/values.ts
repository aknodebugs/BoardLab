// Werte aus Bauteil-Texten lesen: Widerstand (Ω), Kapazität (F), Induktivität (H), Ferrit (Ω bei Messfrequenz), dazu
// Toleranz, Spannung, Strom, Leistung. EINE Stelle für alle Rechnungen: Schaltung, Prüfungen, Wärme, Stückliste.
// Grundsatz: lieber kein Wert als ein falscher. Mehrdeutiges („1,000 µF", „10MOHM", „103") liefert keinen Wert, sondern den Grund.
//
// Schreibweisen: IEC 60062 (Buchstabe als Komma: 4K7, 2R2, R10, 4u7, n47; dreistelliger Zahlencode 104 = 10·10⁴ pF),
// SI-Vorsätze mit Einheit in jeder Groß-/Kleinschreibung, µ in beiden Unicode-Fassungen (U+00B5, U+03BC), Ω als U+03A9 und
// U+2126, „ohm", „E" statt „R", Dezimalkomma, kyrillische Einheiten (кОм, мкФ, мкГн), Bibliotheksnamen (R_10k_0402).
import type { Footprint } from '../model'

export type ValueUnit = 'Ω' | 'F' | 'H'
export interface PartValue {
  /** Grundeinheit: Ω, F oder H. Ferrit: Scheinwiderstand bei `hz`, kein Gleichstromwiderstand */
  v: number
  unit: ValueUnit
  /** Messfrequenz, wenn genannt („600Ω@100MHz") */
  hz?: number
  /** relative Toleranz (0,01 = ±1 %) */
  tol?: number
  /** absolute Toleranz in der Grundeinheit („±0,25pF") */
  tolAbs?: number
  volts?: number; amps?: number; watts?: number
  /** Gleichstromwiderstand einer Spule oder eines Ferrits, wenn er dabeisteht */
  dcr?: number
  /** Dielektrikum („X7R", „C0G") */
  diel?: string
  /** Heißleiter/Kaltleiter: Wert gilt bei 25 °C */
  ntc?: boolean
  /** gelesene Stelle im Text */
  text: string
  /** wie gelesen: als Wert, als Zahlencode (104) oder aus der Bestellnummer des Herstellers */
  how: 'wert' | 'code' | 'bestellnummer'
}
/** Ergebnis: Wert oder Grund, warum keiner gelesen wurde. */
export interface ValueRead { value?: PartValue; why?: string }

const PREFIX: Record<string, number> = { '': 1, p: 1e-12, n: 1e-9, u: 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9 }
const NUM = '(?:\\d+(?:[.,]\\d+)?|\\.\\d+)'
const num = (s: string) => parseFloat(s.replace(',', '.'))
/** Ergebnis ohne Rundungsreste der Vorsatz-Multiplikation (4,7·10⁻⁶ statt 4.699999e-6) */
const clean = (v: number) => +v.toPrecision(12)
const de = (v: number) => String(+v.toPrecision(4)).replace('.', ',')

/** Zahl mit SI-Vorsatz und deutschem Komma („4,7 kΩ"). */
export function fmtValue(v: number, unit: string): string {
  const a = Math.abs(+v.toPrecision(4)) // gerundet, damit aus 999,96 Ω nicht „1000 Ω" wird
  if (!a) return `0 ${unit}`
  const [f, p] = a >= 1e9 ? [1e9, 'G'] : a >= 1e6 ? [1e6, 'M'] : a >= 1e3 ? [1e3, 'k'] : a >= 1 ? [1, ''] : a >= 1e-3 ? [1e-3, 'm'] : a >= 1e-6 ? [1e-6, 'µ'] : a >= 1e-9 ? [1e-9, 'n'] : [1e-12, 'p']
  return `${de(v / (f as number))} ${p}${unit}`
}

/** Imperiale und metrische Baugrößen, die in Wertfeldern stehen („0603", „R1206_10K") – nie ein Wert. */
const SIZES = '01005|0201|0402|0603|0612|0805|0508|1008|1206|1210|1218|1806|1808|1812|1825|2010|2220|2225|2512|2728|2816|4527'
const SEP = '[\\s_\\-/,;:()\\[\\]|=@~+±"\'#*&]'
const DIEL = /(?<![A-Za-z0-9])(X[4-8][FPRSTUV]|Y5[VU]|Z5U|C0G|COG|C0H|NP0|NPO|U2J)(?![A-Za-z0-9])/i

/** Kyrillische Einheiten (GOST-Schreibweise) in lateinische; nur in Texten mit kyrillischen Zeichen. */
const CYR: [RegExp, string][] = [[/Ом/gi, 'Ω'], [/мк/g, 'u'], [/Гн/g, 'H'], [/Вт/g, 'W'], [/Г(?![а-я])/g, 'H'], [/[кК]/g, 'k'], [/М/g, 'M'], [/м/g, 'm'], [/н/g, 'n'], [/п/g, 'p'], [/Ф/g, 'F'], [/В/g, 'V'], [/А/g, 'A']]

function normalize(text: string): string {
  let s = text.normalize('NFKC').replace(/[μµ]/g, 'u').replace(/[‐-―−]/g, '-').replace(/\+\s*\/\s*-/g, '±').replace(/\s+/g, ' ').trim()
  if (/[Ѐ-ӿ]/.test(s)) for (const [re, to] of CYR) s = s.replace(re, to)
  // unlesbares Zeichen vor F/H kann nur µ gewesen sein: kein anderer SI-Vorsatz liegt außerhalb von ASCII
  s = s.replace(/(\d ?)�(?=[FH](?![A-Za-z]))/g, '$1u')
  // ausgeschriebene Einheiten, nur direkt hinter Zahl und Vorsatz („ROHM" bleibt stehen)
  s = s.replace(/(\d\s*)(milli|kilo|mega?|micro|nano|pico)?\s*([mkKMGu]?)\s*ohms?(?![a-z])/gi, (_, d: string, w: string | undefined, p: string) => d + word(w) + p + 'Ω')
    .replace(/(\d\s*)meg(?![a-z])/gi, '$1M')
    .replace(/(\d\s*)(micro|nano|pico|milli)?\s*farads?(?![a-z])/gi, (_, d: string, w?: string) => d + word(w) + 'F')
    .replace(/(\d\s*)(micro|nano|milli)?\s*henr(?:y|ys|ies)(?![a-z])/gi, (_, d: string, w?: string) => d + word(w) + 'H')
    .replace(/(\d\s*)mfd(?![a-z])/gi, '$1uF')
  // „1K00,1%": das Komma nach einem fertigen Wert trennt; „10u16v": Spannung ohne Trennzeichen
  return s.replace(/(?<=\d[RKMkrpnu]\d+),(?=\d)/g, '; ').replace(/(\d[uUnNpP][fF]?)((?:\d{2,3}|6[.,]3)[vV](?![A-Za-z0-9]))/g, '$1 $2')
}
const word = (w: string | undefined) => !w ? '' : ({ milli: 'm', kilo: 'k', meg: 'M', mega: 'M', micro: 'u', nano: 'n', pico: 'p' } as Record<string, string>)[w.toLowerCase()]

/** Vor- und Nachbedingung eines Werts: kein Buchstabe und keine Ziffer daneben */
const L0 = `(?<=^|${SEP}|\\))`, R0 = `(?=$|${SEP}|%|\\.(?!\\d))`
const FREQ = `(?:\\s*(?:@|/|bei|at)?\\s*(${NUM})\\s*([kKM]|G)?[Hh][Zz])?`

interface Extras { s: string; tol?: number; tolAbs?: number; volts?: number; amps?: number; watts?: number; diel?: string }
/** Nebenangaben herauslesen und aus dem Text nehmen, damit sie nicht als Wert gelten. */
function strip(text: string): Extras {
  const x: Extras = { s: text }
  const take = (re: RegExp, f: (m: RegExpExecArray) => number | undefined): number | undefined => {
    const seen = new Set<number>()
    x.s = x.s.replace(re, (...a) => { const v = f(a as unknown as RegExpExecArray); if (v !== undefined && Number.isFinite(v)) seen.add(clean(v)); return ' | ' })
    return seen.size === 1 ? [...seen][0] : undefined
  }
  const B = '(?<![A-Za-z0-9.]|\\d,)'
  x.s = x.s.replace(/-?\+?\d+ ?°C/g, ' | ').replace(new RegExp(`±?${B}${NUM}\\s*ppm(?:/ ?(?:°C|K))?`, 'gi'), ' | ')
  x.tolAbs = take(new RegExp(`±\\s*(${NUM})\\s*p[Ff]`, 'g'), m => num(m[1]) * 1e-12)
  x.tol = take(new RegExp(`[±+-]?\\s*${B}(${NUM})\\s*%`, 'g'), m => num(m[1]) / 100)
  const v2 = take(new RegExp(`${B}(\\d{1,2})[Vv](\\d)(?![A-Za-z0-9])`, 'g'), m => num(`${m[1]}.${m[2]}`))
  x.volts = take(new RegExp(`${B}(${NUM})\\s*([kK]?)[Vv](?:\\s*(?:AC|DC))?(?![A-Za-z0-9])`, 'g'), m => num(m[1]) * (m[2] ? 1e3 : 1)) ?? v2
  x.watts = take(new RegExp(`${B}(?:(\\d+)/(\\d+)|(${NUM}))\\s*(m?)W(?![A-Za-z0-9])`, 'g'), m => (m[1] ? +m[1] / +m[2] : num(m[3])) * (m[4] ? 1e-3 : 1))
  x.amps = take(new RegExp(`${B}(${NUM})\\s*([mu]?)A(?![A-Za-z0-9])`, 'g'), m => num(m[1]) * (m[2] === 'm' ? 1e-3 : m[2] === 'u' ? 1e-6 : 1))
  const d = DIEL.exec(x.s); if (d) { x.diel = d[1].toUpperCase().replace('COG', 'C0G').replace('NPO', 'NP0'); x.s = x.s.replace(DIEL, ' | ') }
  x.s = x.s.replace(new RegExp(`${B}${NUM}(?:\\s*[x*×]\\s*${NUM})*\\s*mm\\d?(?![A-Za-z0-9])`, 'gi'), ' | ')
    .replace(new RegExp(`(?<![A-Za-z0-9.,])[A-Za-z]{0,4}(?:${SIZES})(?:x\\d)?(?![A-Za-z0-9.,%]|\\s*Ω)`, 'g'), ' | ')
  return x
}

interface Tok { v: number; score: number; text: string; hz?: number }
/** Wertstellen im bereinigten Text. score 3 = mit Einheit, 2 = mit Vorsatz oder Buchstabe als Komma. */
function tokens(s: string, unit: ValueUnit, why: (t: string) => void): Tok[] {
  const out: Tok[] = []
  const push = (m: RegExpExecArray, v: number | undefined, score: number, f?: string, fp?: string) => {
    if (v === undefined || !Number.isFinite(v)) return
    out.push({ v: clean(v), score, text: m[0].trim(), ...(f ? { hz: num(f) * PREFIX[(fp ?? '') === 'k' ? 'k' : fp ?? ''] } : {}) })
  }
  const each = (re: string, f: (m: RegExpExecArray) => void) => { for (const m of s.matchAll(new RegExp(L0 + re, 'g'))) f(m as RegExpExecArray) }
  /** „1,000" kann eins oder tausend heißen, ebenso „4.700 µF" */
  const n = (t: string, p: string): number | undefined => {
    if (/^[1-9]\d{0,2},\d{3}$/.test(t) || (/^[1-9]\d{0,2}\.\d00$/.test(t) && /^[up]?$/.test(p))) { why(`„${t}" ist mehrdeutig: Dezimalkomma oder Tausendertrennung`); return undefined }
    return num(t)
  }
  const mul = (t: string, p: string) => { const v = n(t, p); return v === undefined ? undefined : v * PREFIX[p] }
  if (unit === 'Ω') {
    // 4K7, 4r7, 0R05, 1M5, 5m0 – Buchstabe an der Stelle des Kommas (IEC 60062)
    each(`(\\d+)([RrkKMGmE])(\\d+)\\s*Ω?${FREQ}${R0}`, m => {
      if (m[2] === 'E' && /^10?E[36]$/.test(m[1] + m[2] + m[3])) { why(`„${m[1]}E${m[3]}" ist mehrdeutig: ${m[1]},${m[3]} Ω oder ${m[1]}·10^${m[3]} Ω`); return }
      push(m, num(`${m[1]}.${m[3]}`) * PREFIX[/[RrE]/.test(m[2]) ? '' : m[2]], m[2] === 'm' ? 2 : 2.5, m[4], m[5])
    })
    // R10, R005; ein einzelner Buchstabe mit einer Ziffer ist eher ein Bauteilname als ein Wert
    each(`R(\\d{2,4})\\s*Ω?${R0}`, m => push(m, num(`0.${m[1]}`), 2))
    each(`(${NUM})e([+-]?\\d+)\\s*Ω?${R0}`, m => push(m, num(m[1]) * 10 ** +m[2], 2))
    each(`(${NUM})\\s*([umkKMG]?)\\s*(?:Ω|[RrE])${FREQ}${R0}`, m => push(m, mul(m[1], m[2]), 3, m[3], m[4]))
    each(`(${NUM})\\s*([mkKMG])${FREQ}${R0}`, m => push(m, mul(m[1], m[2]), 2, m[3], m[4]))
    each(`(${NUM})Z${R0}`, m => out.push({ v: num(m[1]), score: 2, text: m[0], hz: 1e8 }))   // „120Z": Ferrit, üblich bei 100 MHz angegeben
  } else {
    const pre = unit === 'F' ? 'pnumPNU' : 'pnumPNUM', U = unit
    // Vorsatz: „M" steht bei Induktivitäten in reiner Großschreibung für Milli; bei Kapazitäten ist „MF" Mikro ODER Milli
    const low = (p: string) => p === 'M' ? 'm' : p.toLowerCase()
    each(`(\\d+)([pnumPNU])(\\d+)\\s*[${U}${U.toLowerCase()}]?${R0}`, m => push(m, num(`${m[1]}.${m[3]}`) * PREFIX[low(m[2])], 2.5))
    each(`([pnu])(\\d+)\\s*${U}?${R0}`, m => push(m, num(`0.${m[2]}`) * PREFIX[m[1]], 2))
    if (unit === 'F') each(`(${NUM})\\s*MF${R0}`, m => why(`„${m[0].trim()}" ist mehrdeutig: µF oder mF`))
    each(`(${NUM})\\s*([${pre}])${unit === 'F' ? '[Ff]' : 'H'}(?:\\s*[@/]\\s*(${NUM})\\s*([kKMG])?[Hh][Zz])?${R0}`, m => push(m, mul(m[1], low(m[2])), 3, m[3], m[4]))
    each(`(${NUM})\\s*${U}${R0}`, m => push(m, mul(m[1], ''), 3))
    each(`(${NUM})\\s*([pnumPNU])${R0}`, m => push(m, mul(m[1], low(m[2])), 2))
  }
  return out
}

/** Reihe E192 (enthält E96, E48) und E24, je drei Stellen: nackte ganze Zahlen außerhalb sind eher ein Aufdruck als ein Wert. */
const E24 = [100, 110, 120, 130, 150, 160, 180, 200, 220, 240, 270, 300, 330, 360, 390, 430, 470, 510, 560, 620, 680, 750, 820, 910]
/** IEC 60063: E192 = 10^(i/192) auf drei Stellen gerundet, mit der einen genormten Ausnahme 9,20 statt 9,19 */
const E192 = new Set([...E24, ...Array.from({ length: 192 }, (_, i) => i === 185 ? 920 : Math.round(100 * 10 ** (i / 192)))])
const E96 = new Set(Array.from({ length: 96 }, (_, i) => Math.round(100 * 10 ** (i / 96))))
/**
 * Nackte ganze Zahl an einem Widerstand: Ohm, Aufdruck nach IEC 60062 (103 = 10·10³) oder beides möglich. Es zählt, welche Lesart ein Normwert ist:
 * Werte der Reihe E96 sind Ohm („475“, so schreiben sie Schaltpläne), sonst zählt der Aufdruck, wenn er in E24 liegt („103“). „104“ (nur E192, oder 100 kΩ)
 * und „285“ (keines von beiden) bleiben mehrdeutig.
 */
function bareOhm(t: string): 'ohm' | 'code' | undefined {
  if (!/^[1-9]\d{2,3}$/.test(t) || t.endsWith('0')) return 'ohm'
  if (t.length === 3 && E96.has(+t)) return 'ohm'
  const plain = t.length === 3 && E192.has(+t), code = t.length === 3 ? E24.includes(+t.slice(0, 2) * 10) && +t[2] <= 6 : E192.has(+t.slice(0, 3)) && +t[3] <= 5
  return plain === code ? undefined : plain ? 'ohm' : 'code'
}

const UNITNAME: Record<ValueUnit, string> = { 'Ω': 'Widerstandswert', F: 'Kapazität', H: 'Induktivität' }

// Dieselben Texte werden in Prüfungen tausendfach gelesen
const seenText = new Map<string, ValueRead>()
/** Wert mit allen Nebenangaben lesen. Ohne Wert steht in `why`, warum. */
export function readValue(text: string, unit: ValueUnit): ValueRead {
  const key = unit + text, old = seenText.get(key)
  if (old) return old
  if (seenText.size > 20000) seenText.clear()
  const r = readFresh(text, unit)
  seenText.set(key, r)
  return r
}
function readFresh(text: string, unit: ValueUnit): ValueRead {
  // Steuerzeichen und unsichtbare Zeichen aus alten Dateiformaten gehören nicht zum Wert
  const raw = text.replace(/[\u0000-\u001f\u007f\u200b-\u200f\ufeff]/g, ' ').trim()
  if (!raw) return { why: 'kein Wert eingetragen' }
  const notes: string[] = [], why = (t: string) => { if (!notes.includes(t)) notes.push(t) }
  const s0 = normalize(raw)
  const mpn = fromOrderCode(s0.replace(/^(?:[A-Z][A-Za-z.]+ )+(?=[A-Z0-9-]{6,}$)/, ''), unit)
  if (mpn) return { value: { ...mpn, unit, text: raw, how: 'bestellnummer' } }
  // „10MOHM" in reiner Großschreibung: Milliohm oder Megaohm? Beides kommt vor, der Unterschied ist 10⁹
  if (unit === 'Ω' && /\d\s*MOHMS?(?![A-Za-z])/.test(raw) && !/[a-z]/.test(raw)) return { why: `„${raw}" ist mehrdeutig: Milliohm oder Megaohm. Bitte „mΩ" oder „MΩ" schreiben` }
  const x = strip(s0)
  const extra = { ...(x.tol !== undefined ? { tol: x.tol } : {}), ...(x.tolAbs !== undefined ? { tolAbs: x.tolAbs } : {}), ...(x.volts !== undefined ? { volts: x.volts } : {}), ...(x.amps !== undefined ? { amps: x.amps } : {}), ...(x.watts !== undefined ? { watts: x.watts } : {}), ...(x.diel ? { diel: x.diel } : {}), ...(/(?<![A-Za-z])[NP]TC/i.test(s0) ? { ntc: true } : {}) }
  let toks = tokens(x.s, unit, why)
  let dcr: number | undefined
  if (unit === 'Ω' && toks.some(t => t.hz)) { const dc = toks.filter(t => !t.hz && t.score === 3); if (dc.length === 1) dcr = dc[0].v; toks = toks.filter(t => t.hz) }
  if (unit === 'H') { const dc = tokens(x.s, 'Ω', () => undefined).filter(t => t.score === 3 && !t.hz); if (dc.length === 1) dcr = dc[0].v }
  const best = Math.max(0, ...toks.map(t => Math.ceil(t.score))), top = toks.filter(t => Math.ceil(t.score) === best)
  const vals = [...new Set(top.map(t => t.v))]
  if (vals.length > 1) return { why: `„${raw}" enthält mehrere Werte (${vals.slice(0, 3).map(v => fmtValue(v, unit)).join(', ')})` }
  const done = (v: number, how: PartValue['how'], t: string, hz?: number): ValueRead => {
    if (unit !== 'Ω' && !(v > 0)) return { why: `„${raw}" ist keine ${UNITNAME[unit]}` }
    // Ab 1 F gibt es nur Doppelschichtkondensatoren bis etwa 5,5 V, ab 1 H keine Drossel für Leiterplatten: das „µ" ging verloren
    if (unit === 'F' && v >= 1 && !(x.volts !== undefined && x.volts <= 5.5 && !x.diel)) return { why: `„${raw}" wäre ${de(v)} Farad – vermutlich fehlt das „µ"` }
    if (unit === 'H' && v >= 1) return { why: `„${raw}" wäre ${de(v)} Henry – vermutlich fehlt das „µ"` }
    return { value: { v, unit, ...(hz ? { hz } : {}), ...extra, ...(dcr !== undefined ? { dcr } : {}), text: t, how } }
  }
  if (vals.length) { const t = top[0]; return done(vals[0], 'wert', t.text, t.hz) }
  if (notes.length) return { why: notes.join('; ') }
  // nackte Zahl: nur, wenn außer Nebenangaben nichts weiter dasteht
  const bare = new RegExp(`^[\\s|()/,;@-]*(${NUM})([JKMGZ]?)[\\s|()/,;@-]*$`).exec(x.s) ?? (unit === 'Ω' ? new RegExp(`^R[-_](?:${SIZES})[-_](${NUM})()(?=[-_])`).exec(s0) : null)
  if (bare && unit === 'Ω' && !bare[2]) {
    const t = bare[1]
    const as = bareOhm(t)
    if (as === 'code') return done(eia(t)!, 'code', t)
    if (!as) return { why: `„${t}" ist mehrdeutig: ${t} Ω oder Aufdruck für ${fmtValue(eia(t)!, 'Ω')}` }
    const v = mul1(t); return v === undefined ? { why: `„${t}" ist mehrdeutig: Dezimalkomma oder Tausendertrennung` } : done(v, 'wert', t)
  }
  if (bare && unit === 'F') {
    if (/^[1-9]\d[1-7]$/.test(bare[1])) return done(clean(eia(bare[1])! * 1e-12), 'code', bare[0].trim())
    return { why: `„${raw}" ohne Einheit (pF, nF oder µF?)` }
  }
  if (bare && unit === 'H' && !/^0+$/.test(bare[1])) return { why: `„${raw}" ohne Einheit (nH, µH oder mH?)` }
  if (new RegExp(`^[A-Za-z_-]*(?:${SIZES})[A-Za-z]?(?:$|[-_][A-Za-z]+$)`).test(s0)) return { why: `„${raw}" nennt nur die Baugröße` }
  if (isNotFitted(raw)) return { why: `„${raw}" heißt: nicht bestückt` }
  return { why: `„${raw}" nennt keine lesbare ${unit === 'Ω' ? 'Angabe in Ohm' : UNITNAME[unit]}` }
}
const mul1 = (t: string) => /^[1-9]\d{0,2}(?:,\d{3}|\.\d00)$/.test(t) ? undefined : num(t)

/** Zahlencode nach IEC 60062: letzte Ziffer = Zehnerpotenz (104 → 10·10⁴, 1002 → 100·10²); R/K/M als Komma. 9 = ·0,1. */
function eia(c: string): number | undefined {
  const m = /^(\d*)([RKMN])(\d*)$/.exec(c)
  if (m) return m[1] || m[3] ? clean(num(`${m[1] || 0}.${m[3] || 0}`) * ({ R: 1, K: 1e3, M: 1e6, N: 1e-3 } as Record<string, number>)[m[2]]) : undefined
  if (!/^\d{3,4}$/.test(c)) return undefined
  const e = +c.slice(-1)
  return clean(+c.slice(0, -1) * (e === 9 ? 0.1 : 10 ** e))
}
const TOL: Record<string, number> = { B: 0.001, D: 0.005, F: 0.01, G: 0.02, J: 0.05, K: 0.1, M: 0.2 }
/** Spannungscode nach EIA-198 / JIS C 5101 (0J = 6,3 V, 1H = 50 V …): Ziffer = Zehnerpotenz, Buchstabe = Mantisse */
const vJis = (c: string) => { const f = ({ G: 4, J: 6.3, A: 1, C: 1.6, D: 2, E: 2.5, V: 3.5, H: 5 } as Record<string, number>)[c[1]]; return f === undefined ? undefined : clean(f * 10 ** +c[0]) }

type Dec = { v: number | undefined; tol?: number; volts?: number; hz?: number }
/**
 * Bestellnummern gängiger Reihen, deren Schlüssel den Wert enthält (Quelle: Abschnitt „How to order"/„Part numbering" im Datenblatt
 * der jeweiligen Reihe). Nur Reihen, die gegen Beschreibungstexte echter Teile geprüft sind; alles andere bleibt unlesbar.
 */
const ORDER: { unit: ValueUnit; re: RegExp; f: (m: RegExpExecArray) => Dec }[] = [
  // --- Widerstände ---
  { unit: 'Ω', re: /^CR(?:0201|0402|0603|0805|1206|2010|2512)-([FJ])[XWA]?\/?-(\d{3,4}|\d*R\d+)E?LF$/, f: m => ({ v: eia(m[2]), tol: TOL[m[1]] }) },                       // Bourns CR
  { unit: 'Ω', re: /^(?:RC|AC|RT|RL)\d{4}([BDFJ])[A-Z]-(?:07|10|13)(\d+[RKM]\d*|R\d+)L?$/, f: m => ({ v: eia(m[2]), tol: TOL[m[1]] }) },                                  // Yageo RC/AC/RT/RL
  { unit: 'Ω', re: /^(?:0201|0402|0603|0805|1206|1210|1812|2010|2512)W[A-Z0-9]([DFJ])(\d{4}|\d{3}[JKL])T[A-Z0-9]{2}$/, f: m => ({ v: /[JKL]$/.test(m[2]) ? clean(+m[2].slice(0, 3) * ({ J: 0.1, K: 0.01, L: 0.001 } as Record<string, number>)[m[2][3]]) : eia(m[2]), tol: TOL[m[1]] }) }, // UNI-ROYAL
  { unit: 'Ω', re: /^MC[MW]R\d\d[XW]?(\d{4}|\d+R\d+)([FJ])T[A-Z]*$/, f: m => ({ v: eia(m[1]), tol: TOL[m[2]] }) },                                                       // Multicomp MCMR/MCWR
  { unit: 'Ω', re: /^ER[JA]-?[0-9][A-Z0-9]{2,4}([BDFJ])(\d{3,4}|\d*R\d+)[VXZU]$/, f: m => ({ v: eia(m[2]), tol: TOL[m[1]] }) },                                          // Panasonic ERJ/ERA
  { unit: 'Ω', re: /^CRCW\d{4}(\d+[RKM]\d*|R\d+)([FJ])[KN][A-Z]{2}$/, f: m => ({ v: eia(m[1]), tol: TOL[m[2]] }) },                                                      // Vishay CRCW
  // --- Kondensatoren (Code in pF) ---
  { unit: 'F', re: /^CL\d\d[ABCFXY](\d{3}|\dR\d)([BCDFGJKMZ])([RQPOALBCDEG])[A-Z0-9]{5}$/, f: m => ({ v: pF(m[1]), tol: TOL[m[2]], volts: ({ R: 4, Q: 6.3, P: 10, O: 16, A: 25, L: 35, B: 50, C: 100, D: 200, E: 250, G: 500 } as Record<string, number>)[m[3]] }) }, // Samsung CL
  { unit: 'F', re: /^(?:MC)?(?:0201|0402|0603|0805|1206|1210|1812)(?:B|X|N|F|CG)(\d{3}|\dR\d)([A-Z])(\d{3}|\dR\d)(?:NT|CT|C)?$/, f: m => ({ v: pF(m[1]), tol: TOL[m[2]], volts: eia(m[3]) }) }, // Fenghua, Multicomp MC
  { unit: 'F', re: /^GRM\d{2}[0-9A-Z](?:R6|R7|C7|C8|5C|D7|E7)([0-3Y][A-Z])(\d{3}|\dR\d)([A-Z])[A-Z0-9]{3,4}$/, f: m => ({ v: pF(m[2]), tol: TOL[m[3]], volts: vJis(m[1]) }) },             // Murata GRM
  { unit: 'F', re: /^C\d{4}[CXST](\d{3})([A-Z])([12345689])[A-Z]AC[A-Z0-9]*$/, f: m => ({ v: pF(m[1]), tol: TOL[m[2]], volts: ({ 9: 6.3, 8: 10, 4: 16, 3: 25, 6: 35, 5: 50, 1: 100, 2: 200 } as Record<string, number>)[m[3]] }) }, // Kemet C
  { unit: 'F', re: /^CC\d{4}([A-Z])[RKP](?:X7R|X5R|NPO|Y5V|X6S)[0-9][A-Z]{2}(\d{3}|\dR\d)$/, f: m => ({ v: pF(m[2]), tol: TOL[m[1]] }) },                              // Yageo CC
  { unit: 'F', re: /^C\d{4}(?:X7R|X5R|X7S|X6S|C0G|CH)([0-3][A-Z])(\d{3}|\dR\d)([A-Z])[A-Z0-9]*$/, f: m => ({ v: pF(m[2]), tol: TOL[m[3]], volts: vJis(m[1]) }) },       // TDK C
  { unit: 'F', re: /^[AJLETUHG]MK\d{3}(?:BJ|B7|C6|CG)(\d{3}|\dR\d)([A-Z])[A-Z]*(?:-T)?$/, f: m => ({ v: pF(m[1]), tol: TOL[m[2]] }) },                                  // Taiyo Yuden
  { unit: 'F', re: /^T(?:49\d|5[012]\d)[A-Z](\d{3})([KM])(\d{3}|\dR\d)[A-Z0-9]*$/, f: m => ({ v: pF(m[1]), tol: TOL[m[2]], volts: num(m[3].replace('R', '.')) }) },       // Kemet Tantal
  { unit: 'F', re: /^T[AP][JSMC][A-Z](\d{3})([KM])(\d{3})[A-Z]*$/, f: m => ({ v: pF(m[1]), tol: TOL[m[2]], volts: m[3] === '006' ? 6.3 : +m[3] }) },                       // AVX TAJ/TPS
  // Elkos: Code in µF
  { unit: 'F', re: /^U[A-Z]{2}([0-3][A-Z])(\d{3}|\dR\d|R\d{2})M[A-Z0-9]*$/, f: m => ({ v: uF(m[2]), tol: 0.2, volts: vJis(m[1]) }) },                                      // Nichicon
  { unit: 'F', re: /^EEE-?([0-3][A-Z])[A-Z](\d{3}|\dR\d|R\d{2})[A-Z]{1,3}$/, f: m => ({ v: uF(m[2]), tol: 0.2, volts: vJis(m[1]) }) },                                      // Panasonic EEE
  { unit: 'F', re: /^(6\.3|\d{2,3})Z[A-Z]{2}(\d{1,5})M[A-Z0-9]*$/, f: m => ({ v: +m[2] * 1e-6, tol: 0.2, volts: num(m[1]) }) },                                            // Rubycon ZL/ZLH
  // --- Ferrite: Ω bei 100 MHz ---
  { unit: 'Ω', re: /^(?:BLM\d\d[A-Z]{2}|MMZ\d{4}[A-Z]|MPZ\d{4}[A-Z]|GZ\d{4}[A-Z]|HCB\d{4}KF-|PBY\d{6}T-|CBG\d{6}[A-Z])(\d{3})[A-Z][A-Z0-9-]*$/, f: m => ({ v: eia(m[1]), hz: 1e8 }) },
  // --- Spulen: Code in µH, Coilcraft XGL/XAL/XEL in nH ---
  { unit: 'H', re: /^(?:SDFL\d{4}[A-Z]|CMI\d{6}[A-Z]|MLF\d{4}[A-Z]{1,2}|NR\d{4}T|CR\d\d(?:NP)?-|SPM\d{4}T-|YSMC\d{4}[A-Z]-|MCSDRH\d+B-|IMC\d{4}[A-Z]\d*-?)(\d{3}|\d*R\d+)([JKMN])[A-Z0-9]*$/, f: m => ({ v: scale(eia(m[1]), 1e-6), tol: m[2] === 'N' ? 0.3 : TOL[m[2]] }) },
  { unit: 'H', re: /^X[AGE]L\d{4}-(\d{3})M[A-Z]+$/, f: m => ({ v: scale(eia(m[1]), 1e-9), tol: 0.2 }) },
  { unit: 'H', re: /^SDCL\d{4}C(\d+N\d*|\d{1,2}N|R\d+)([A-Z])[A-Z0-9]*$/, f: m => ({ v: scale(eia(m[1]), 1e-6), tol: TOL[m[2]] }) },
]
function scale(v: number | undefined, f: number) { return v === undefined ? undefined : clean(v * f) }
function pF(c: string) { return scale(eia(c), 1e-12) }
function uF(c: string) { return scale(eia(c), 1e-6) }
function fromOrderCode(s: string, unit: ValueUnit): Omit<PartValue, 'unit' | 'text' | 'how'> | undefined {
  if (s.length < 8 || /\s/.test(s)) return undefined
  for (const o of ORDER) {
    if (o.unit !== unit) continue
    const m = o.re.exec(s); if (!m) continue
    const d = o.f(m); if (d.v === undefined || (unit !== 'Ω' && !(d.v > 0))) continue
    return { v: d.v, ...(d.tol !== undefined ? { tol: d.tol } : {}), ...(d.volts !== undefined ? { volts: d.volts } : {}), ...(d.hz ? { hz: d.hz } : {}) }
  }
  return undefined
}

/** Widerstand in Ω („10k", „4K7", „4r7", „R10", „10mohm", „0R", „2.2k 1%", „R_10k_0402"). Ferritangaben („600Ω@100MHz") zählen nicht.
 *  Ein Aufdruck („103") zählt hier nicht: Eingetippt sind 103 Ω gemeint. An einem Bauteil partOhm nehmen. */
export function parseOhm(text: string): number | undefined { const v = readValue(text, 'Ω').value; return v && !v.hz && v.how !== 'code' ? v.v : undefined }
/** Widerstand in Ω aus dem Wertfeld eines Bauteils: zusätzlich der Aufdruck („103" = 10 kΩ, „1002" = 10 kΩ) */
export function partOhm(text: string): number | undefined { const v = readValue(text, 'Ω').value; return v && !v.hz ? v.v : undefined }
/** Kapazität in F („100nF/50V", „4u7", „100NF", „10μF", „47pF NP0", „104"). */
export function parseFarad(text: string): number | undefined { return readValue(text, 'F').value?.v }
/** Induktivität in H („10uH", „4.7UH", „4u7", „10μH", „2MH@10KHZ"). */
export function parseHenry(text: string): number | undefined { return readValue(text, 'H').value?.v }

/** Steht im Wertfeld, dass das Bauteil nicht bestückt wird (DNP, DNF, DNS, NI/NM, „nicht bestückt")? */
export function isNotFitted(value: string): boolean {
  return /(?<![A-Za-z0-9])(?:DNP|DNF|DNS|DNI|DNM|NOPOP|NO[ _-]?POP|DO NOT (?:POPULATE|FIT|STUFF|MOUNT)|NOT (?:FITTED|MOUNTED|POPULATED)|NICHT BEST(?:Ü|UE)CKT|UNBEST(?:Ü|UE)CKT)(?![A-Za-z0-9])/i.test(value)
    || /(?:^|[\s_/,(-])N[IM]\)?$/.test(value.trim())   // „NP" ist ungepolt, „NF" Nanofarad
}

/** Felder, in denen Bibliotheken den Wert getrennt vom Namen führen, je Einheit; danach allgemeine Texte. */
const FIELDS: Record<ValueUnit, RegExp> = { 'Ω': /^(resistance|widerstand|impedance(?: @.*)?|impedanz)$/i, F: /^(capacitance|kapazit(?:ä|ae)t)$/i, H: /^(inductance|induktivit(?:ä|ae)t)$/i }
const TEXTS = /^(value|wert|comment|description|part description|code_description|beschreibung|manufacturer part number|mpn|part number|part type|text)$/i

export interface FieldValue extends ValueRead {
  /** Herkunft, wenn nicht aus dem Wertfeld: „Feld ‚Capacitance'" */
  from?: string
  /** Wertfeld und Datenfeld des Bauteils widersprechen sich um mehr als 5 % */
  conflict?: string
}
/**
 * Wert eines Bauteils: erst das Wertfeld, sonst die Datenfelder der Bibliothek (Resistance, Capacitance …), sonst die Beschreibung.
 * Aus Beschreibungen zählen nur Angaben mit Einheit oder Vorsatz, nie nackte Zahlen.
 */
export function partValue(f: Pick<Footprint, 'ref' | 'value' | 'props' | 'descr'>, unit: ValueUnit): FieldValue {
  const own = f.value.trim() && f.value.trim() !== f.ref ? readValue(f.value, unit) : { why: f.value.trim() ? 'im Wertfeld steht nur der Bauteilname' : 'kein Wert eingetragen' }
  const props = Object.entries(f.props ?? {})
  const field = props.filter(([k, v]) => v && FIELDS[unit].test(k.trim())).map(([k, v]) => ({ k, r: readValue(v, unit) })).find(x => x.r.value)
  if (own.value) {
    const d = field?.r.value
    return d && Math.abs(d.v - own.value.v) > 0.05 * Math.max(d.v, own.value.v) ? { ...own, conflict: `Wertfeld ${fmtValue(own.value.v, unit)}, Feld „${field!.k}" ${fmtValue(d.v, unit)}` } : own
  }
  if (field) return { value: field.r.value, from: `Feld „${field.k}"` }
  for (const [k, v] of [...props.filter(([k]) => TEXTS.test(k.trim())), ['Beschreibung', f.descr ?? ''] as [string, string]]) {
    if (!v || v === f.value) continue
    const r = readValue(v, unit).value
    if (r && !/^[\d.,]+$/.test(r.text) && r.how !== 'code') return { value: r, from: `Feld „${k}"` }
  }
  return own
}
