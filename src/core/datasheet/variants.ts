// Für welche Ausführung gilt eine Zeile? Viele Datenblätter beschreiben mehrere Typen, Gehäuse und Spannungen auf einmal: „V devices“, „LM386N-4“,
// „SMA Flat Notch“, „All others“, „Adjustable Voltage Version“. Nennt eine Stelle eine Ausführung, muss es nachweislich unsere sein; was sich nicht
// zuordnen lässt, gilt als fremd. Hier steht kein einziger Bauteilname: Entschieden wird nur aus der Bestellnummer und dem Text des Blatts.
import type { Page } from './text'
import { isUnit, numTok } from './units'
import { bare, stemOf } from './sources'
import { dskey } from './store'

/** none = die Stelle nennt keine Ausführung · mine = unsere · weak = nur durch Ausschluss unsere („non-V devices“) · other = eine andere oder nicht zuzuordnen */
export type Whose = { s: 'none' | 'mine' | 'weak' | 'other'; what: string }

const PARTLIKE = /^[A-Z0-9][A-Za-z0-9\-/]{2,24}$/
/** Sieht aus wie eine Teilenummer: Buchstaben und Ziffern, keine Einheit, keine Zahl */
export const partlike = (s: string): boolean => { const t = s.replace(/[,;:()]/g, ''); return PARTLIKE.test(t) && /\d/.test(t) && /[A-Z]/.test(t) && !isUnit(t) && !numTok(t) }

/** Bauformen, wie sie in Tabellen stehen */
const CASE = String.raw`(?:SOT-?\d{2,3}(?:-\d+)?|SC-?\d{2}|SOD-?\d{3}|TO-?\d{2,3}(?:-\d+)?(?:AB|F)?|D2-?PAK|D-?PAK|I2?PAK|SM[ABC](?:F|\sFlat(?:\sNotch)?)?|(?:[VMTSH]|HV|HT|Thin\s?)*S(?:OIC|OP|O|SOP)-?\d{0,2}|[PC]?DIP-?\d*|[WVUX]{0,2}QFN-?\d*|[UX]?D?DFN-?\d*|[WV]SON-?\d*|[LT]QFP-?\d*|LCCC|CFP|DSBGA|WCSP|BGA-?\d*|LGA-?\d*|PowerPAK)`
export const CASES = new RegExp(String.raw`\b${CASE}(?![A-Za-z0-9])`, 'g')
const flat = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^D2PAK.*/, 'TO263').replace(/^DPAK.*/, 'TO252').replace(/^[PC]?DIP/, 'DIP').replace(/^SO(?:IC|P)?(?=\d|$)/, 'SO').replace(/^(TO\d{3})(?:AB|F|\d+)$/, '$1').replace(/^(SOT\d{2})\d$/, '$1')

export interface Family {
  key: string
  stem: string
  /** Bezeichnung unserer Ausführung, so genau das Blatt sie nennt („LM393B“ für LM393BIDR) */
  own: string
  /** ebenso, aber nur aus Überschriften: Haben nur einzelne Zeilen „INA180A1“, gilt eine Tabelle zu „INA180“ trotzdem für uns */
  ownTitle: string
  /** Stellen, an denen die Nummer einen Trennstrich hat: Was für „BD140“ gilt, gilt auch für „BD140-16“, aber „TPS54360“ nicht für „TPS54360B“ */
  breaks: Set<number>
  /** Gehäusekürzel aus der Bestellnummer („DDA“) */
  code: string
  /** Bauformen, die unsere sind (aus dem Projekt oder über das Kürzel im Blatt) */
  cases: Set<string>
  codes: Set<string>
  /** Das Blatt trennt nach Güte („TLV431A“, „TLV431B“, „TLV431T“) und unsere Nummer nennt keine: Dann gilt keine dieser Zeilen, auch wenn ein T sonst ein Gehäuse sein kann */
  graded: boolean
  /** Eine Größe hat je Ausgangsspannung eine eigene Zeile: „1.5 V (Vin = 11.5 V) … 10“ */
  outRows: boolean
  /** Das Blatt beschreibt einstellbare und feste Ausgangsspannungen */
  fixed: boolean
  /** Ausgangsspannungen, nach denen das Blatt seine Tabellen trennt */
  outs: Set<string>
  /** Typen, die Titel und Kopf des Blatts nennen: auch solche, die ganz anders heißen als unserer („2N7000“ neben „NDS7002A“) */
  types: Set<string>
}
const PACKING = /(?:TRPBF|TRLPBF|TRL|PBF|NOPB|RG4|T4G|T[13]G|R2G|G4|E4|TR|TP|7F|13F|R|T|G)$/
const unpack = (rest: string) => rest.replace(PACKING, '')
/** Gehäusekürzel, die aus einem Buchstaben bestehen dürfen; A, B, C, V … sind Ausführungen */
const LONE = /^[DPNJTKSWMU]$/

export function familyOf(mpn: string, pkg: string | undefined, pages: Page[], title = ''): Family {
  const key = dskey(mpn), stem = dskey(stemOf(mpn)), codes = new Set<string>(), pairs: [string, string][] = []
  const lines = pages.slice(0, 60).flatMap(p => p.lines)
  const A = new RegExp(String.raw`(?<![A-Za-z0-9])([A-Z]{1,4})\s*\((${CASE})`, 'g'), B = new RegExp(String.raw`(${CASE})(?:\s*,?\s*\d+)?\s*\(([A-Z]{1,4})\)`, 'g')
  for (const l of lines) {
    for (const m of l.text.matchAll(A)) pairs.push([m[1], m[2]])
    for (const m of l.text.matchAll(B)) pairs.push([m[2], m[1]])
    // „DGR package“, „D and PW packages“
    for (const m of l.text.matchAll(/((?:[A-Z]{1,4}(?:,\s*|\s+and\s+|\s+or\s+|\s*\/\s*))*[A-Z]{1,4})\s+[Pp]ackages?\b/g)) for (const c of m[1].split(/[^A-Z]+/)) if (c.length > 1 || LONE.test(c)) codes.add(c)
  }
  for (const [c] of pairs) if (c.length > 1 || LONE.test(c)) codes.add(c)
  const isCode = (r: string) => !r || codes.has(r) || LONE.test(r)
  const rest = unpack(key.slice(stem.length)), code = key.startsWith(stem) ? [...codes].filter(c => rest.endsWith(c) && (c.length > 1 || !/\d.$/.test(rest))).sort((a, b) => b.length - a.length)[0] ?? (LONE.test(rest.slice(-1)) && !/\d.$/.test(rest) ? rest.slice(-1) : '') : ''
  // Unsere Ausführung: der längste Typname des Blatts, mit dem unsere Nummer beginnt, ohne Gehäuse und Verpackung
  // Gezählt wird nur, wo das Blatt Ausführungen unterscheidet: neben einem anderen Typ oder in einer Überschrift, nicht in Bestelllisten
  let own = stem, ownTitle = stem
  const named = (w: string): string => {
    if (!partlike(w) || /x/.test(w)) return ''
    const k = dskey(w); if (k.length < 4 || !key.startsWith(k) || (k === key && unpack(k.slice(stem.length)) !== k.slice(stem.length))) return ''
    // „TPS795“ im Titel meint auch TPS79533: Die Ziffern dahinter sind die Spannung
    if (k.length <= stem.length) return k
    let r = unpack(k.slice(stem.length)); const c = [...codes].filter(c => r.endsWith(c)).sort((a, b) => b.length - a.length)[0]
    if (c) r = r.slice(0, -c.length); else if (r.length > 1 && LONE.test(r.slice(-1))) r = r.slice(0, -1)
    return isCode(r) || r.length > 3 ? '' : stem + r
  }
  const split = (t: string) => t.split(/[\s,;:()/®™"“”]+/)
  {
    const heads = [title, ...(pages[0]?.lines ?? []).slice(0, 5).map(l => l.text), ...lines.filter(l => l.toks.length < 20 && /characteristics|ratings|conditions|thermal\s+information/i.test(l.text)).map(l => l.text)].flatMap(split).map(named).filter(Boolean).sort((a, b) => b.length - a.length)
    if (heads[0]) ownTitle = heads[0]
  }
  for (const l of lines) {
    const ws = split(l.text), l2 = ws.map(named).filter(k => k.length > own.length); if (!l2.length) continue
    if (/version|device|characteristics|ratings|conditions/i.test(l.text) || ws.some(o => partlike(o) && !key.startsWith(dskey(o)) && isKin(dskey(o), { stem, key }))) own = l2.sort((a, b) => b.length - a.length)[0]
  }
  if (ownTitle.length > own.length) own = ownTitle
  const cases = new Set<string>()
  for (const m of (pkg ?? '').replace(/_/g, ' ').matchAll(CASES)) cases.add(flat(m[0]))
  for (const [c, p] of pairs) if (c === code) cases.add(flat(p))
  const breaks = new Set<number>(); { let n = 0; for (const ch of bare(mpn)) if (/[A-Za-z0-9]/.test(ch)) n++; else breaks.add(n) }
  const types = new Set<string>([title, ...(pages[0]?.lines ?? []).slice(0, 6).filter(l => l.toks.length < 24).map(l => l.text)].flatMap(split).filter(w => partlike(w) && !/x/.test(w) && w.length >= 4 && /\d{2}/.test(w) && !new RegExp(`^${CASE}`).test(w) && !/^(?:JESD|JEDEC|ISO|IEC|AEC|MIL|EN|UL|RoHS|REV|DS)/i.test(w)).map(dskey))
  const all = lines.map(l => l.text).join('\n'), outs = new Set<string>()
  const fixed = /\bfixed\b[^\n]{0,40}(?:output|voltage|version|option)|\d(?:\.\d)?[- ]?V\s+version/i.test(all)
  lines.forEach((l, i) => { const next = lines[i + 1], v = l.toks.length < 24 ? outOf(l.text) || (fixed && next && next.toks.length < 24 && /characteristics\W*$/i.test(l.text) ? outOf(`${l.text} ${next.text}`) : '') : ''; if (v) outs.add(v) })
  // Gezählt werden nur kurze Tabellenzellen neben Zahlen, nicht Bestelllisten
  const grades = new Set<string>()
  for (const l of lines) if (l.toks.length < 14 && l.toks.some(t => numTok(t.s))) for (const t of l.toks) { const k = dskey(t.s); if (partlike(t.s) && k.length === key.length + 1 && k.startsWith(key)) grades.add(k.slice(-1)) }
  const outRows = new Set(lines.flatMap(l => l.text.match(OUT_ROW)?.[1] ?? [])).size > 2
  return { key, graded: grades.size > 1, outRows, stem, own, ownTitle, breaks, code, cases, codes, fixed, outs, types }
}
const OUT_ROW = /^\s*(\d+(?:\.\d+)?)\s?V\s*\(\s*V\s?(?:in|I)\b/i
/** „LM7812, VO = 12 V“, „3.3-V version“: Ausgangsspannung im Titel einer Tabelle */
function outOf(text: string): string {
  if (!/characteristics|version|option|electrical/i.test(text)) return ''
  return text.match(/\bV\s?O(?:UT)?\s?=\s?(\d+(?:\.\d+)?)\s?V\b/)?.[1] ?? text.match(/\b(\d+(?:\.\d+)?)[- ]?V\s+(?:version|option|output)\b/i)?.[1] ?? text.match(/(?<![A-Za-z0-9])[A-Z]{2,}\d+[A-Z]*-(\d{1,2}\.\d{1,2})(?![\d.A-Za-z])/)?.[1] ?? ''
}
/** Steht die Ausgangsspannung in der Bestellnummer? 12 → „12“, 3.3 → „33“ oder „3V3“, 5 → „05“, „5V0“, „50“ */
function hasOut(f: Family, v: string): boolean {
  const n = Number(v), tail = f.key.slice(f.stem.length), last = f.stem.slice(-2), w = [n.toFixed(1).replace('.', ''), n.toFixed(1).replace('.', 'V'), ...(Number.isInteger(n) ? [String(n).padStart(2, '0'), String(n)] : [n.toFixed(2).replace('.', '')])]
  return (/7[89][A-Z]?\d\d$/.test(f.stem) && last === (Number.isInteger(n) ? String(n).padStart(2, '0') : n.toFixed(1).replace('.', ''))) || w.some(x => new RegExp(`(?<!\\d)${x}(?!\\d)`).test(tail))
}

/** Verwandter Typ: gleiche Buchstaben vorn, gleicher Anfang oder dieselbe Typzahl („NE555“ und „SE555“) */
export function isKin(k: string, f: Pick<Family, 'stem' | 'key'> & { types?: Set<string> }): boolean {
  if (k.length < 4) return false
  if (f.types) for (const t of f.types) if (k === t || (t.length >= 5 && k.startsWith(t))) return true
  const letters = f.stem.match(/^[A-Z]{2,}/)?.[0], num = f.stem.match(/\d{3,}/)?.[0]
  return k.startsWith(f.stem.slice(0, Math.max(3, f.stem.length - 3))) || (!!letters && /^[A-Z]+(?=\d{2})/.exec(k)?.[0] === letters && /\d{2}/.test(k)) || (!!num && /\d{3,}/.exec(k)?.[0] === num && /^[A-Z]{1,5}\d/.test(k))
}
/** Wörter vor „version“, „device“, die keine Ausführung bezeichnen */
const PLAIN = /^(?:ALL|THE|THIS|EACH|ANY|PER|NO|ONE|TWO|BOTH|ESD|DUT|LDO|MOS|FET|MCU|SMD|JEDEC|TI|ST|ON|OFF|IC|IN|AC|DC|EN|PIN|RMS|IO|CAN|USB|LED|TJ|TA|TC|MIN|MAX|TYP|OF|OR|AND|IS|TO|BY|FOR|PCB|IEC|AEC|HBM|CDM|V|A|W|S)$/
const LOOSE = /\ball\s+others?\b(?!\s*(?:pins?|than|inputs?|outputs?|terminals?|leads?|parameters?|conditions?))|^\s*others?\b(?!\s+\w+\s+\w)|\bother\s+(?:versions?|devices?|packages?|types?)|\b(?:legacy|new|old|previous|standard|automotive|military|commercial|industrial|extended|H\/W|SPI|hardware|high[- ]?grade|low[- ]?power|NPN|PNP|N-?ch(?:annel)?|P-?ch(?:annel)?)\s+(?:chip|silicon|versions?|devices?|grades?|parts?|types?|options?|only)\b|\bonly\s+(?:for|in|on)\b|\b(?:versions?|devices?|parts?|types?|packages?|suffix(?:es)?)\s+only\b|\bexcept\s+(?:for\s+)?(?:the\s+)?[A-Z"“][\w"”-]*\s+(?:versions?|devices?|types?|packages?)\b|\b[NP]-?channel\s*:|\bQ[12]\s*:/i

/** Welche Ausführung nennt dieser Text? strict = Bauform auch dann prüfen, wenn wir unsere nicht kennen (dann gilt die Zeile als fremd) */
export function whose(raw: string, f: Family, heading = false): Whose {
  // „All Output Voltage Versions“ gilt für alle
  const text = raw.replace(/\ball\b(?!\s+others?)[^,;.()=]{0,40}?\b(?:versions?|devices?|types?|options?|packages?|grades?)\b/gi, ' '), own = heading ? f.ownTitle : f.own
  let best: Whose = { s: 'none', what: '' }
  const hit = (s: 'mine' | 'weak' | 'other', what: string) => { if (best.s === 'other' || (best.s === 'weak' && s === 'mine')) { /* bleibt */ } else if (s === 'other' || best.s === 'none' || s === 'weak') best = { s, what: what.trim().slice(0, 60) } }
  // 1. Typnamen: Einer davon muss unserer sein. „ES1A thru ES1D“ meint auch die dazwischen
  for (const m of text.matchAll(/([A-Z][A-Z0-9-]{2,})\s*(?:thru|through|to|bis|[-–−…]|\.{2,3})\s*([A-Z][A-Z0-9-]{2,})/g)) {
    const a = dskey(m[1]), b = dskey(m[2]), me = f.key.slice(0, a.length); if (a.length !== b.length || !isKin(a, f) || !isKin(b, f)) continue
    let same = 0; while (same < a.length && a[same] === b[same]) same++
    if (me.startsWith(a.slice(0, same)) && me >= a && me <= b) { hit('mine', m[0]); return best }
  }
  const names: string[] = [], state: ('mine' | 'other')[] = []
  for (const w of text.split(/[\s,;:()/®™"“”&]+/)) {
    let t = w.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '').replace(/[−–]/g, '-')
    if (t.length >= 4 && /[A-Z]/.test(t) && /\d/.test(t) && (/^[A-Z0-9-]*x+[A-Z0-9x-]*$/.test(t) || (/\d{2}X{1,3}$/.test(t) && !f.key.startsWith(t)))) {
      const t0 = t; if (!/x/.test(t)) t = t.replace(/X+$/, m => 'x'.repeat(m.length))
      const re = new RegExp('^' + t.replace(/-/g, '').replace(/x+(?=[A-Z])/g, m => '[A-Z0-9]{' + m.length + '}').replace(/x+/g, m => '[A-Z0-9]{1,' + Math.max(1, m.length) + '}')), m = f.key.match(re)
      if (m) { names.push(t0); state.push(m[0].length >= own.length || f.breaks.has(m[0].length) ? 'mine' : 'other') } else if (isKin(dskey(t.replace(/x/g, '0')), f)) { names.push(t0); state.push('other') }
      continue
    }
    if (!partlike(t)) continue
    const k = dskey(t); if (!isKin(k, f)) continue
    names.push(t)
    const r = k.startsWith(f.key) ? unpack(k.slice(f.key.length)) : ''
    state.push(k === f.key || (f.key.startsWith(k) && (k.length >= own.length || f.breaks.has(k.length))) || (k.startsWith(f.key) && !(f.graded && k.length === f.key.length + 1) && (!r || f.codes.has(r) || LONE.test(r))) ? 'mine' : 'other')
  }
  // „(7327-A)“: In Überschriften steht der Typ manchmal ohne seine Buchstaben
  const digits = f.stem.match(/\d{3,}/)?.[0]
  if (heading && digits && !state.includes('mine')) for (const m of text.matchAll(/(?<![A-Za-z0-9.])(\d{3,6})(?:-?[A-Z]{1,2})?(?![A-Za-z0-9.]|\s*(?:V|A|W|Hz|kHz|MHz|mA|mV|°)(?![A-Za-z]))/g)) if (m[1].length === digits.length && m[1].slice(0, 2) === digits.slice(0, 2)) { names.push(m[0]); state.push(m[1] === digits ? 'mine' : 'other') }
  if (names.length) hit(state.includes('mine') ? 'mine' : 'other', names.join(', '))
  // 2. „V devices“, „non-V devices“, „"B" version“
  const tail = f.own.slice(f.stem.length)
  for (const m of text.matchAll(/\b(non[- ]?)?["“”']?\b([A-Z]{1,2}\d?|\d{1,2}[A-Z])["“”']?[- ]*(versions?|devices?|grades?|suffix(?:es)?|options?|types?|models?|parts?)\b/gi)) {
    if (m[2] !== m[2].toUpperCase() || (PLAIN.test(m[2]) && !(m[2].length === 1 && /version|device|grade|suffix/i.test(m[3])))) continue
    if (m[1]) hit(f.key.slice(f.stem.length).includes(m[2]) ? 'other' : 'weak', m[0]); else hit(tail === m[2] || (m[2].length === 1 && tail.length === 2 && tail.includes(m[2])) ? 'mine' : 'other', m[0])
  }
  // 3. Worte, die sich keiner Bestellnummer zuordnen lassen
  const loose = text.match(LOOSE); if (loose) hit('other', loose[0])
  // 4. feste und einstellbare Ausgangsspannung
  const line = f.outRows ? text.match(OUT_ROW)?.[1] : undefined; if (line) hit(hasOut(f, line) ? 'mine' : 'other', line + ' V')
  const adj = text.match(/\badjustable\b|\bADJ\b/i), v = f.outs.size > 1 ? outOf(text) : '', isAdj = /ADJ/.test(f.key.slice(f.stem.length))
  const vs = /version|option/i.test(text) ? [...text.matchAll(/\b(\d+(?:\.\d+)?)[- ]?V\b(?=[^.;=]*\b(?:versions?|options?)\b)/g)].map(m => m[1]) : v ? [v] : []
  if (vs.some(v => hasOut(f, v))) hit('mine', vs.join(', ') + ' V')
  else if (adj && isAdj) hit('mine', adj[0])
  else if (adj && f.fixed) hit('other', adj[0])
  else if (vs.length && f.outs.size > 1) hit('other', vs.join(', ') + ' V')
  const fix = text.match(/\bfixed\s+(?:output|voltage|version|option)/i); if (fix && !adj) hit(isAdj ? 'other' : 'weak', fix[0])
  // 5. Bauformen und Gehäusekürzel: Kennen wir unsere nicht, gilt die Zeile nicht
  const cs = [...text.matchAll(CASES)].map(m => m[0]); if (cs.length) hit(cs.some(c => { const x = flat(c); return [...f.cases].some(o => o === x || (/\d$/.test(x) ? false : o.startsWith(x))) }) ? 'mine' : 'other', cs.join(', '))
  for (const m of text.matchAll(/((?:[A-Z][A-Z0-9]{0,3}(?:,\s*|\s+and\s+|\s+or\s+|\s*\/\s*))*[A-Z][A-Z0-9]{0,3})[ -]+(?:Package|package|PACKAGE|Suffix|suffix)s?\b/g)) {
    const l = m[1].split(/[^A-Z0-9]+/).filter(c => c && !/^(?:JEDEC|SMD|THE|THIS|EACH|IC|AND|OR|PER|TI)$/.test(c)); if (l.length) hit(l.some(c => c === f.code || (c.length > 1 && unpack(f.key.slice(f.stem.length)).endsWith(c))) ? 'mine' : 'other', m[0])
  }
  // „’72, ’73“: abgekürzte Typen
  const short = [...text.matchAll(/['’‘`](\d{2,4})\b/g)].map(m => m[1]); if (short.length) hit(short.some(n => f.stem.endsWith(n)) ? 'mine' : 'other', short.map(n => '’' + n).join(', '))
  return best
}

/** Bleibt nach Abzug aller Ausführungsnamen nichts übrig? Dann ist der „Name“ einer Zeile nur ihre Ausführung */
export function onlyVariant(text: string, f: Family): boolean {
  if (!text.trim() || whose(text, f).s === 'none') return false
  const left = text.replace(CASES, ' ').split(/[\s,;:()/®™"“”&]+/).filter(w => w && !(partlike(w.replace(/[−–]/g, '-')) && isKin(dskey(w), f)) && !/x/.test(w) && !/^(?:non-?\w*|versions?|devices?|grades?|suffix|options?|types?|parts?|packages?|only|for|all|others?|and|or|to|thru|[-–−]|[A-Z]{1,4}\d?|legacy|new|chip|standard|adjustable|fixed)$/i.test(w))
  return !left.length
}
