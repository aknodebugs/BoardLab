// Gehört dieses PDF zu diesem Bauteil? Es muss die Teilenummer oder ihre Baureihe wirklich nennen, sonst wird es verworfen: Ein falsches
// Datenblatt ist schlimmer als keines. Erwähnt ein Blatt das Teil nur nebenbei (Gegentyp, Nachfolger, Vergleichstabelle), zählt das nicht: subject.ts entscheidet, wovon es handelt.
import type { DsPageText } from './types'
import type { SheetPart } from './parts'
import { bare, stemOf } from './sources'
import { dskey } from './store'
import { inSpan, subjectOf } from './subject'

export type MatchLevel = 'genau' | 'familie' | 'reihe' | 'nutzer'
export const LEVEL_TEXT: Record<MatchLevel, string> = { genau: 'nennt die Teilenummer', familie: 'nennt den Typ, Ausführung oder Gehäuse steht im Bestellschlüssel', reihe: 'Datenblatt der Baureihe', nutzer: 'von dir zugeordnet' }
export interface SheetMatch {
  level: MatchLevel
  /** so steht der Name im Datenblatt */
  found: string
  page: number
  /** Teil der Teilenummer, den das Datenblatt so nicht nennt */
  rest?: string
  /** Dieser Teil der Nummer (Ausführung, Gehäuse) lässt sich mit dem Blatt nicht erklären: Es kann eine andere Ausführung beschreiben, darum werden keine Werte übernommen */
  open?: string
  /** Bauform des Projekts: nennt das Datenblatt sie? undefined = nicht zu erkennen */
  pkg?: { name: string; named: boolean }
}
export const OPEN_TEXT = 'Ausführung im Datenblatt nicht gefunden'
/** Wie gut passt ein Blatt? 0 = keines, 1 = Ausführung offen, 2 = Baureihe, 3 = Typ, 4 = genaue Nummer, 5 = vom Nutzer zugeordnet. Ein besseres ersetzt immer ein schlechteres */
export const matchRank = (m: SheetMatch | undefined): number => !m ? 0 : m.level === 'nutzer' ? 5 : m.open ? 1 : { reihe: 2, familie: 3, genau: 4 }[m.level]
export type MatchResult = { ok: true; match: SheetMatch } | { ok: false; why: string }

interface Word { raw: string; key: string; page: number; /** im Kopf der ersten Seite oder im Titel */ head: boolean; /** nur als Verwandter genannt („pin-to-pin compatible with …“) */ aside: boolean }
const ASIDE = /compatible|replace|successor|alternative|see\s+also|instead|ersatz\s/i
/** Wörter mit Ziffern, wie sie Teilenummern bilden; Platzhalter (kleines x) bleiben klein */
function wordsOf(pages: DsPageText[], title: string): Word[] {
  const out: Word[] = []
  const take = (text: string, page: number, head: boolean) => {
    for (const l of text.split('\n')) for (const raw of l.split(/[\s,;:()[\]{}"“”„'|/\\®™]+/)) {
      const t = raw.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '')
      // „LSM6DS3TR-“ am Zeilenende ist ein getrenntes Wort, keine Teilenummer
      if (t.length < 3 || t.length > 40 || !/[A-Za-z]/.test(t) || /[A-Za-z0-9][-‑–]$/.test(raw)) continue
      out.push({ raw: t, key: t.replace(/[^A-Za-z0-9]/g, '').replace(/x/g, '?').toUpperCase(), page, head, aside: ASIDE.test(l) })
    }
  }
  if (title) take(title, 1, true)
  for (const p of pages) {
    const lines = p.text.split('\n')
    if (p.page === 1) { const n = Math.max(12, Math.ceil(lines.length * 0.4)); take(lines.slice(0, n).join('\n'), 1, true); take(lines.slice(n).join('\n'), 1, false) } else take(p.text, p.page, false)
  }
  return out
}
const OTHER_TYPE = /^(?:LV|HV|LP|HS|MV|LN)(?![A-Z]{0,2}$)/
/** Wort mit Platzhaltern gegen den Anfang der Teilenummer */
const fits = (w: string, key: string): boolean => {
  if (w.length > key.length) return false
  for (let i = 0; i < w.length; i++) if (w[i] !== '?' && w[i] !== key[i]) return false
  return w.replace(/\?/g, '').length >= 3
}

/** Zerlegt eine Nummer in Buchstaben davor und Typzahl; bei „SN74HC132“ zählt die Logikfamilie zu den Buchstaben */
const typeOf = (s: string): { abc: string; num: string } => { const l = s.match(/^([A-Z]*)[57]4([A-Z]*)(\d+)/); return l ? { abc: l[1] + '74' + l[2], num: l[3] } : { abc: s.match(/^\d?[A-Z]+/)?.[0] ?? '', num: s.replace(/^\d?[A-Z]+/, '').match(/^\d+/)?.[0] ?? '' } }
/** Gehört eine Nummer aus einer Tabelle zum Gegenstand des Blatts? „SMMBT2222AL“ zu „MMBT2222LT1“ ja, eine Diode aus der Stückliste nicht */
function related(w: string, title: string[], same = false): boolean {
  const a = typeOf(w)
  return !title.length || title.some(t0 => {
    const t = t0.replace(/\?.*$/, ''), b = typeOf(t); if (t.length < 3) return false
    if ((w.startsWith(t) || t.startsWith(w)) && t.length >= 4 || (t.length >= 6 && w.includes(t))) return true
    if (!a.num || !b.num || !(a.abc === b.abc || (b.abc.length >= 2 && a.abc.endsWith(b.abc)))) return false
    return same ? a.num === b.num : a.num.length === b.num.length && a.num[0] === b.num[0]
  })
}

const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Reine Verpackungskürzel am Ende (Rolle, bleifrei): ändern am Bauteil nichts */
const PACKING = /(?:-?(?:T[13]G|T4G|R2G|TRPBF|TRLPBF|TRL|PBF|A[TKU]MA1|XUMA1|XKSA1|REEL7?|RL7?|RG4|G4|E4|TR|TP|7F|13F|NOPB))$/
/** Bestellzusätze, die es nur bei einem Hersteller gibt: Mit ihnen gehört das Blatt eines anderen nicht zum Teil, auch wenn der Typ gleich heißt */
const SOLD: [RegExp, RegExp][] = [[/-(?:7|13)-F$/i, /diodes\s+inc|diodes\.com|zetex/i], [/T[134]G$/i, /onsemi|on\s+semiconductor|semiconductor\s+components\s+industries|fairchild/i], [/(?:A[TKU]MA|XUMA|XKSA)1$/i, /infineon/i],
  [/\/NOPB$/i, /texas\s+instruments|national\s+semiconductor|\bti\.com/i], [/-GE3$/i, /vishay|siliconix/i]]
/** Ein einzelner Buchstabe ist nur ganz am Ende eine Verpackung („DDAR“). In „MMBT3904T-7“ steht das T vor der Rolle: eine andere Bauform */
const LAST = /[TRG]$/
/** Gehäusekürzel aus einem Buchstaben, wie sie üblich sind */
const LONE = /^[DPNJTKSWMU]$/
const PACK_WORD = String.raw`(?:SOIC|TSSOP|VSSOP|MSOP|SSOP|SOP|SOT|SO|PDIP|CDIP|DIP|QFN|WQFN|VQFN|SON|WSON|VSON|DFN|QFP|TO|BGA|DSBGA|LGA|LCCC|CFP)`
/**
 * Was von der Teilenummer hinter dem gefundenen Namen übrig ist, muss das Blatt kennen: Gehäusekürzel („DDA“), Ausführung, Zusatz am Ende. Sonst
 * könnte es ein Schwesterblatt sein – derselbe Messwiderstand mit und ohne Zusatz „18“ hat ein eigenes Blatt und die doppelte Leistung.
 * Rückgabe: der unerklärte Rest, leer = alles erklärt.
 */
function unexplained(rest: string, name: string, words: Word[], all: string): string {
  // Ein, zwei Buchstaben stehen überall; sie zählen nur neben einem Gehäuse oder als Endung, die das Blatt erklärt
  // „A“ oder „B“ allein ist nie ein Gehäuse, „(A)“ meist Ampere: Dafür braucht es das Wort „suffix“ oder „package“ daneben
  const word = (t: string) => `(?<![A-Za-z0-9-])${esc(t)}\\s+(?:[Pp]ackage|PACKAGE|[Ss]uffix|SUFFIX)|(?:[Pp]ackage|[Ss]uffix)[^\\n]{0,12}(?<![A-Za-z0-9-])${esc(t)}(?![A-Za-z0-9])`
  const token = (t: string) => new RegExp(t.length === 1 && !LONE.test(t) ? word(t) : t.length > 2 ? `(?:^|[^A-Za-z0-9])${esc(t)}(?![A-Za-z0-9])`
    : `\\(${esc(t)}\\)|(?<![A-Za-z0-9])${esc(t)}\\s*\\(\\s*[A-Z]{0,2}${PACK_WORD}|(?<![A-Za-z0-9-])${esc(t)}\\s+(?:[Pp]ackage|PACKAGE|[Ss]uffix|SUFFIX)|${PACK_WORD}[-0-9 ]{0,4}(?:\\s*[,(]\\s*|\\s+)${esc(t)}(?![A-Za-z0-9])${t.length > 1 ? `|(?<![A-Za-z0-9])${esc(t)}\\s*=\\s*[A-Za-z(]` : ''}|(?:[Pp]ackage|[Ss]uffix)[^\\n]{0,12}(?<![A-Za-z0-9-])${esc(t)}(?![A-Za-z0-9])`).test(all)
  // Bauteile mit Wert in der Nummer: Wert und Toleranz sind keine Ausführung, der Zusatz dahinter schon
  const val = rest.match(/^(?:R\d{2,4}|L\d{3}|\d{1,3}[RKML]\d{0,3}|\d{3,4})(?=[A-Z])/)
  if (val) {
    const tail = rest.slice(val[0].length), extra = tail.match(/[A-Z](\d{2})$/)?.[1]
    if (extra && !new RegExp(`\\b${esc(name)}[^A-Za-z0-9\\n]{0,6}[A-Z0-9]{0,12}${extra}(?![0-9A-Za-z])`, 'i').test(all)) return extra
    const code = extra ? tail.slice(0, -2) : tail
    return !code || token(code) || (code.length > 1 && token(code.slice(1))) || code.length === 1 ? '' : code
  }
  // „T = LQFP“, „6 = Industrial“: Bestellschlüssel, der jedes Zeichen einzeln erklärt
  const spelled = (t: string) => /^[A-Z]\d$/.test(t) && new RegExp(`(?<![A-Za-z0-9])${t[0]}\\s*=\\s*[A-Z]{0,5}${PACK_WORD}[\\s\\S]*(?<![A-Za-z0-9])${t[1]}\\s*=\\s*[A-Za-z]`).test(all)
  const known = (t: string) => !t || token(t) || spelled(t) || words.some(w => w.key.startsWith(dskey(name) + t))
  if (known(rest) || ((rest.length > 1 ? LAST : /^[RG]$/).test(rest) && known(rest.slice(0, -1)))) return ''
  let t = rest
  for (let n = 0; n < 3; n++) { const s = t.replace(PACKING, ''); if (s === t) break; if (known(t = s)) return '' }
  return t
}

/** Baureihen, deren Bestellnummer nur aus Kennbuchstaben, Baugröße und Wert besteht: Das Datenblatt nennt Kürzel und Hersteller, nie die ganze Nummer */
const SIZE = '(0100|0201|0402|0603|0805|1206|1210|1218|1808|1812|2010|2220|2512)'
const SERIES: { mpn: RegExp; says: (m: RegExpMatchArray) => RegExp[]; name: (m: RegExpMatchArray) => string; /** Nur ein Kürzel ohne Hersteller: Die Reihe muss im Kopf stehen */ head?: true }[] = [
  { mpn: new RegExp(`^${SIZE}([0-9W][0-9A-Z])[FJDBG][0-9A-Z]{3,4}T`, 'i'), name: m => m[1] + m[2], says: m => [/uni-?\s?royal|royal\s?ohm/i, /chip\s+(?:fixed\s+)?resistors?/i, new RegExp(m[1])] },
  { mpn: new RegExp(`^(RC|RT|RL|AC|PE|PA|SR)${SIZE}[BDFJW]`, 'i'), name: m => m[1] + m[2], says: m => [/yageo/i, new RegExp(`\\b${m[1]}(?:_|\\d{4}|\\s|\\b)`), new RegExp(m[2])] },
  { mpn: new RegExp(`^(CC|CQ|AC|CS|CL)${SIZE}[A-Z]{3,4}[A-Z0-9]*[789]B[NB]\\d`, 'i'), name: m => m[1] + m[2], says: m => [/multilayer/i, new RegExp(`\\b${m[1]}\\s*X{3,4}\\b`), new RegExp(m[2])] },
  { mpn: /^(CL)(03|05|10|21|31|32|43)[A-Z]\d{3}/i, name: m => m[1] + m[2], says: m => [/samsung/i, new RegExp(`CL\\s?${m[2]}|CL\\s*series|multilayer`, 'i')] },
  { mpn: /^(GRM|GCM|GRT|GCJ|GJM|GRJ|GXT)(\d{2})[A-Z0-9]/i, name: m => m[1] + m[2], says: m => [/murata/i, new RegExp(m[1], 'i')] },
  { mpn: /^(C)(0402|0603|1005|1608|2012|3216|3225|4532|5750)(?:C0G|X[567][RST]|JB|CH)/i, name: m => m[1] + m[2], says: m => [/multilayer\s+ceramic\s+chip/i, new RegExp(`\\bC${m[2]}\\b`)] },
  { mpn: new RegExp(`^(TCC)${SIZE}`, 'i'), name: m => m[1] + m[2], says: m => [/CCTC|three-circle/i, /multi-?layer/i, new RegExp(m[2])] },
  // Kürzel der Reihe im Kopf des Blatts: „YXJ SERIES“, „FRP Series“, „452/454 Series“
  { mpn: /^\d{0,3}([A-Z]{3,5})\d/i, name: m => m[1], says: m => [new RegExp(`^[^\\n]{0,40}\\b${m[1]}[- ]*(?:series|reihe)\\b`, 'im')], head: true },
  { mpn: /^0?(\d{3})\d{3}\.M/i, name: m => m[1], says: m => [new RegExp(`\\b(?:\\d{3}/)?${m[1]}(?:/\\d{3})?\\s+series\\b`, 'i'), /fuse/i] },
  { mpn: /^(?!C[CLQS]\d|AC\d|R[CTL]\d)([A-Z]{2,5})(\d{4})[A-Z]/, name: m => m[1] + m[2], says: m => [new RegExp(`\\b${m[1]}[- ]?(?:${m[2]}|series)\\b|\\b${m[1]}${m[2]}`, 'i'), /ordering|part\s*n(?:umber|o)|type\s*designation|how\s+to\s+order|part\s+numbering|product\s+code/i], head: true }
]

const PKG = /(SOT-?\d{2,3}(?:-\d+)?|SC-?70(?:-\d)?|SOD-?\d{3}|TO-?\d{3}(?:-\d+)?|D2?PAK|SM[ABC]F?\b|HSOF-?\d+|TOLL|[A-Z]{0,4}(?:SOIC|SOP|SO|QFN|QFP|DFN|SON|MSOP|TSSOP|LGA|BGA|DIP)[-_ ]?\d{1,3})/i
/** Bauform vergleichen, ohne auf Schreibweisen hereinzufallen: Nur wenn das Datenblatt überhaupt Bauformen nennt und unsere fehlt, heißt es „nicht genannt“ */
function packageOf(pkg: string | undefined, all: string): SheetMatch['pkg'] {
  const m = pkg?.replace(/_/g, ' ').match(PKG)
  if (!m) return undefined
  const k = m[1].toUpperCase().replace(/[^A-Z0-9]/g, ''), txt = all.toUpperCase().replace(/[-_ ]/g, '')
  const same: Record<string, string> = { SOT233: 'SOT23', D2PAK: 'TO263', DPAK: 'TO252', TO2633: 'TO263', TO2522: 'TO252', TO2203: 'TO220', SOT223: 'SOT223' }
  const alt = [k, same[k] ?? k, k.replace(/^(SOT\d{2})\d$/, '$1'), ...(/SO(IC|P)?\d/.test(k) ? [k.replace(/SOIC|SOP|SO/, 'SOIC'), k.replace(/SOIC|SOP|SO/, 'SO'), k.replace(/SOIC|SOP|SO/, 'SOP')] : [])]
  if (alt.some(a => txt.includes(a))) return { name: m[1], named: true }
  return PKG.test(all) ? { name: m[1], named: false } : undefined
}

/**
 * Vergleicht eine Teilenummer mit dem Text eines Datenblatts. title = Titel aus den Dokumenteigenschaften (zählt nur als Kopf, nie allein bei
 * einem Blatt ohne Text). Ein Scan ohne Text lässt sich nicht prüfen und wird nicht übernommen.
 */
export function matchSheet(part: Pick<SheetPart, 'mpn' | 'maker' | 'pkg'>, pages: DsPageText[], title = ''): MatchResult {
  const letters = pages.reduce((n, p) => n + p.text.length, 0)
  if (letters < 80) return { ok: false, why: 'Das gefundene PDF enthält nur Bilder. Ob es zum Teil passt, kann BoardLab nicht prüfen.' }
  const key = dskey(part.mpn), first = dskey(bare(part.mpn)), stem = dskey(stemOf(part.mpn))
  if (key.length < 3) return { ok: false, why: 'Das Bauteil hat keine Teilenummer, mit der sich das PDF vergleichen lässt.' }
  // Ein übrig gebliebener Dokumenttitel nennt manchmal einen anderen Typ: Der zählt nirgends
  const about = subjectOf(pages, title); title = about.doc
  const all = pages.map(p => p.text).join('\n'), words = wordsOf(pages, title), pkg = packageOf(part.pkg, all)
  const seller = SOLD.find(([mark, maker]) => mark.test(part.mpn.trim()) && !maker.test(all) && !words.some(w => w.key === key))
  const done = (level: MatchLevel, w: { raw: string; page: number }, rest = '', open0 = ''): MatchResult => { const open = open0 || (seller && level !== 'reihe' ? part.mpn.trim().match(seller[0])![0].replace(/^[-/]/, '') : ''); return ({ ok: true, match: { level, found: w.raw, page: w.page, ...(rest ? { rest } : {}), ...(open ? { open } : {}), ...(pkg ? { pkg } : {}) } }) }
  // Handelt das Blatt überhaupt von unserem Teil? Sonst reicht keine Erwähnung, auch nicht oben auf der ersten Seite
  const more = (w: string) => { const r = w.slice(key.length); return w.startsWith(key) && !/^\d|\d{3}/.test(r) && !/^(?:LV|HV|LP|MV)/.test(r) }
  const inRow = about.spans.some(s => inSpan(key, s) || inSpan(key.replace(PACKING, ''), s))
  // Der Titel sagt „LM324LV“: Dann ist der LM324 im Text der gewöhnliche Verwandte
  const cousin = !about.title.some(s => fits(s, key)) && about.title.some(s => s.startsWith(key) && /^(?:LV|HV|LP|MV)/.test(s.slice(key.length)))
    // „ESP32-C6-WROOM-1“ ist ein Modul: Der Chip darin (ESP32-C6, ESP32-C6FH4) hat ein eigenes Datenblatt mit anderen Grenzwerten
    || about.title.some(s => { const m = s.match(/^(.*?\d[A-Z]?\d?)([A-Z]{4,})\d/); return !!m && /[AEIOU]/.test(m[2]) && m[1].length >= 4 && (m[1].startsWith(key) || (key.startsWith(m[1]) && !key.startsWith(m[1] + m[2].slice(0, 4)))) })
    // „-EP“ ist die Ausführung für erweiterten Temperaturbereich mit eigenem Blatt
    || (/-EP$/i.test(part.mpn) && !about.title.some(s => /EP$/.test(s)))
  const mine = !cousin && (inRow || about.title.some(s => fits(s, key) || more(s) || (s.startsWith(stem) && s[stem.length] === '?')
    // „MC7900“, „MC78M00“: Bei Festspannungsreglern steht 00 für die Spannung
    || (/7[89][A-Z]?00/.test(s) && fits(s.replace(/(7[89][A-Z]?)00.*$/, '$1??'), key))) || [...about.rows, ...about.tables].some(w => related(w, about.title, !about.rows.has(w)) && (more(w) || (w.length >= stem.length && fits(w, key)) || (stem.length >= 6 && about.rows.has(w) && w.startsWith(stem) && !/^\d/.test(w.slice(stem.length))))))
  const aside = !mine && about.clear, titles = new Set(about.title)
  // „BC547A, B, C“ nennt auch den BC547C, nur nicht ausgeschrieben
  for (const t of titles) if (!t.includes('?') && !words.some(w => w.key.startsWith(t))) words.push({ raw: t, key: t, page: 1, head: true, aside: false })
  // Der Titel kennt nur eine spätere Fassung („SN74LVC245A“, wir haben „SN74LVC245“): Auch wenn der Text den kurzen Namen benutzt, beschreibt er die Fassung mit A
  // „1N4148W“ ist der 1N4148 in einer anderen Bauform: andere Wärmewerte, andere Ströme. Das gilt nur, wenn das Projekt genau diese Bauform hat
  const heads = about.title.filter(more), later = new Set(heads.map(t => t.slice(key.length))), own = about.title.some(t => fits(t, key)) || (!later.has('A') && (about.rows.has(key) || about.tables.has(key))) || inRow
  if (!aside && !own && later.size === 1 && /^[A-Z]$/.test([...later][0]) && (!LONE.test([...later][0]) || (!pkg?.named && !words.some(w => !w.aside && w.key === key))) && !/^[GTR]$/.test([...later][0])) return done('familie', words.find(w => w.key === heads[0]) ?? { raw: about.name, page: 1 }, '', part.mpn)
  // 1. die ganze Nummer, auch wenn das PDF sie mit Bindestrich oder Leerzeichen trennt
  const exact = words.filter(w => !w.aside && (w.key === key || (first.length >= 5 && w.key === first)))
  // … aber nie als Anfang eines längeren Namens: In „AO3400A“ steht nicht der AO3400
  const spaced = new RegExp(`(?<![A-Za-z0-9])${[...key].join('[^A-Za-z0-9\\n]{0,2}')}(?![-‑–]?[A-Za-z0-9])`, 'i')
  const loose = exact.length ? [] : pages.filter(p => key.length >= 6 && dskey(p.text).includes(key) && p.text.split('\n').some(l => !ASIDE.test(l) && spaced.test(l)))
  // Lässt sich nicht erkennen, wovon das Blatt handelt, muss die Nummer im Kopf, in einer Bestelltabelle, auf mindestens drei Seiten
  // oder neben Geschwistern stehen (F0505S-1WR3, F1205S-1WR3 …). Ein Kondensator aus der Beispielbeschaltung steht einmal da und allein
  const kinOf = (k: string) => new Set(words.filter(w => w.key !== k && (w.key.slice(0, 5) === k.slice(0, 5) || (/\d/.test(w.key) && k.replace(/\d/g, '').length >= 2 && w.key.replace(/\d/g, '') === k.replace(/\d/g, '')))).map(w => w.key)).size
  const enough = (l: Word[]) => !about.clear ? l.some(w => w.head || about.rows.has(w.key) || about.tables.has(w.key) || kinOf(w.key) >= 2) || new Set(l.map(w => w.page)).size >= 3 : l.some(w => w.head) || new Set(l.map(w => w.page)).size >= 2 || l.length >= 3 || pages.length <= 3
  if (!aside && exact.length && (enough(exact) || (about.clear && key.length >= 8))) return done('genau', exact.find(w => w.head) ?? exact[0], key.startsWith(exact[0].key) ? key.slice(exact[0].key.length) : '')
  if (!aside && (about.clear ? loose.length : loose.length >= 3 || loose.some(p => p.page === 1))) return done('genau', { raw: part.mpn, page: loose[0].page })
  // „QSL2512...18“: Reihe mit Zusatz am Ende. Es gilt nur für Teile, die so enden
  const both = words.flatMap(w => { const g = w.raw.match(/^([A-Za-z0-9-]{4,}?)(?:\.{2,}|…)([A-Z0-9]{1,4})$/), a = g ? dskey(g[1]) : ''; return g && a.length >= Math.min(stem.length, 5) && key.startsWith(a) && key.endsWith(g[2]) && key.length > a.length + g[2].length ? [{ w, a, name: g[1] }] : [] })
  if (!aside && both.length && enough(both.map(x => x.w))) { const x = both[0], rest = key.slice(x.a.length); return done('familie', x.w, rest, unexplained(rest, x.name, words, all)) }
  // 2. der Typ ohne Gehäuse und Verpackung, auch mit Platzhaltern (STM32G431xB)
  const begins = words.filter(w => !w.aside && w.key.length >= Math.min(stem.length, 5) && fits(w.key, key) && w.key.length >= stem.length)
  if (!aside && stem.length >= 4 && begins.length && enough(begins)) {
    // Steht nur ein Platzhalter für unseren Typ da („TPS6290x“), beschreiben die Werte vielleicht einen anderen der Reihe
    const exact = begins.filter(w => !w.key.slice(0, stem.length).includes('?')), wild = !exact.length && !words.some(w => w.key.startsWith(stem))
    const best = (exact.length ? exact : begins).reduce((a, b) => b.key.length > a.key.length || (b.key.length === a.key.length && b.head && !a.head) ? b : a)
    const rest = key.slice(best.key.length)
    // TLV1117LV33 ist nicht der TLV1117, 74LVC… nicht 74HC…: Solche Kürzel hinter der Zahl machen einen anderen Typ daraus
    // Der Platzhalter meint die Typen, die der Titel ausschreibt („LM3xxLV“ neben LM321LV, LM324LV, LM358LV)
    if (wild && about.clear && about.title.some(t => !t.includes('?') && fits(best.key, t)) && !about.title.some(t => fits(t, key))) return { ok: false, why: `Das PDF beschreibt ${about.name}, nicht ${part.mpn}.` }
    if (OTHER_TYPE.test(rest)) return { ok: false, why: `Das PDF nennt ${best.raw}, aber nicht ${part.mpn}.` }
    // Nennen Titel und Kopfzeilen unseren Typ nicht und das Blatt ihn auch sonst kaum („pin-to-pin compatible with TPS62140“, „PCM5100“ nur neben „PCM5100A“), beschreibt das Blatt einen anderen
    const top = wordsOf([{ page: 2, text: pages[0].text.split('\n').slice(0, 14).join('\n') }], title), named = top.some(w => !w.aside && w.key.length >= 3 && /\d/.test(w.key) && (fits(w.key, key) || w.key.startsWith(key))) || about.title.some(s => fits(s, key)) || (new Set(begins.map(w => w.page)).size >= 3 && !top.some(w => w.key.startsWith(stem) && /^[A-Z]/.test(w.key.slice(stem.length)))) || !top.some(w => /\d{2}/.test(w.key) && w.key.slice(0, 3) === key.slice(0, 3))
    if (rest.length <= 10) return done('familie', best, rest, wild || !named ? stem : unexplained(rest, best.raw, words, all))
  }
  // Das Blatt nennt eine längere Fassung desselben Typs (Bestellnummern LM358DR2G, wir haben LM358)
  const longer = words.filter(w => !w.aside && w.key.startsWith(key) && !/^\d/.test(w.key.slice(key.length)))
  if (!aside && key.length >= 5 && longer.length && enough(longer)) {
    // Dahinter darf nur Gehäuse oder Verpackung stehen: Der AO3400A ist nicht der AO3400
    const plain = longer.find(w => !unexplained(w.key.slice(key.length), part.mpn, [], all) || LONE.test(w.key.slice(key.length).replace(PACKING, '')))
    return done('familie', plain ?? longer.find(w => w.head) ?? longer[0], '', plain ? '' : part.mpn)
  }
  // 3. Baureihe: MMSZ5221B … MMSZ5259B, wenn Titel oder Bestelltabelle mindestens zwei Geschwister derselben Bauart nennen
  if (inRow) return done('reihe', words.find(w => w.head && about.spans.some(s => w.key.startsWith(s.pre))) ?? { raw: about.name, page: 1 })
  const m = stem.match(/^([A-Z]{2,}\d*?)(\d{2,3})$/)
  if (m && m[1].length >= 3) {
    const kin = words.filter(w => (!about.clear || titles.has(w.key) || about.title.some(t => t.includes('?') && fits(t, w.key)) || (about.rows.has(w.key) && related(w.key, about.title))) && new RegExp(`^${m[1]}[\\d?]{${m[2].length}}(?![\\d])`).test(w.key)), names = new Set(kin.map(w => w.key.slice(0, stem.length)))
    const nums = [...names].map(n => Number(n.slice(m[1].length))).filter(Number.isFinite), me = Number(m[2])
    if (names.size >= 2 && enough(kin) && (kin.some(w => w.key.includes('?') && fits(w.key.slice(0, stem.length), stem)) || nums.includes(me))) return done('reihe', kin.find(w => w.head) ?? kin[0])
  }
  const top = [title, ...(pages.find(p => p.page === 1) ?? pages[0]).text.split('\n').slice(0, 25)].filter(l => !ASIDE.test(l)).join('\n')
  for (const s of SERIES) {
    const hit = part.mpn.trim().match(s.mpn); if (!hit) continue
    // „MMBT2222A“ sieht aus wie Kürzel und Baugröße; nennt der Titel „MMBT2907A“, ist es ein anderer Typ
    if (hit[2] && about.title.some(t => new RegExp(`^${hit[1]}\\d{2,}`).test(t) && !t.startsWith(hit[1] + hit[2])) && !about.title.some(t => t.startsWith(hit[1] + hit[2]))) continue
    // „AVX TPS SERIES“ in der Stückliste eines Schaltreglers macht das Blatt nicht zu dem eines TPS54331: Der Kopf muss die Reihe nennen
    if (s.head && about.clear && !about.title.some(t => t.startsWith(hit[1])) && !new RegExp(`(?<![A-Za-z0-9])${hit[1]}[- ]*(?:series|reihe)`, 'i').test(top)) continue
    const says = s.says(hit)
    if (says.every(re => re.test(all))) { const pg = pages.find(p => says[says.length - 1].test(p.text)) ?? pages[0]; return done('reihe', { raw: s.name(hit), page: pg.page }) }
  }
  // Der Kopf nennt die Reihe mit Platzhalter („TPS6284x“): vielleicht eine Ausführung davon, sicher ist es nicht
  const wide = aside ? words.find(w => w.head && !w.aside && w.key.includes('?') && w.key.length >= stem.length && fits(w.key, key) && about.title.some(t => fits(w.key, t)) && !about.title.some(t => !t.includes('?') && fits(w.key, t))) : undefined
  if (wide) return done('familie', wide, '', stem)
  if ((aside || !about.clear) && (exact.length || loose.length || begins.length || words.some(w => w.key === key))) return { ok: false, why: `Das PDF erwähnt ${part.mpn} nur nebenbei${about.clear ? `, es beschreibt ${about.name}` : ''}.` }
  const says = words.find(w => w.head && /\d{2}/.test(w.raw) && /[A-Za-z]{2}/.test(w.raw) && !/^(\d{4}-\d\d|rev|ds|doc|rohs|iso|aec)/i.test(w.raw))
  return { ok: false, why: `Das PDF nennt ${part.mpn} nicht${says ? ` (oben steht „${says.raw.slice(0, 30)}“)` : ''}.` }
}
