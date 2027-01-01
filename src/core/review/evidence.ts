// Belege prüfen: Eine Behauptung über die Platine wird nicht im Text gesucht, sondern gebunden: Stelle (Teil, Pin oder Netz) und Größe nennt die KI, den
// Ist-Wert setzt BoardLab selbst aus dem Projekt ein. Eine Zahl der KI, die davon abweicht, weist die Antwort zurück; sie gelangt nie in den geprüften Teil.
// Was sich nicht binden lässt, bleibt „Aussage der KI, nicht geprüft". Eine Grenze gilt nur mit der Kennung eines BoardLab-Felds (G…), sonst „laut KI".
import type { Board, Footprint } from '../model'
import { isPin } from '../model'
import { mpnOf } from '../export/jlc'
import { netLeaf } from '../netNames'
import { faradOf, ohmOf } from '../parts/resolve'
import { show, type LimitCheck, type LimitCtx } from './derating'
import type { ReviewFinding } from './review'

export interface Quantity { v: number; unit: string }
const PRE: Record<string, number> = { p: 1e-12, n: 1e-9, µ: 1e-6, μ: 1e-6, u: 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9 }
const NUM = String.raw`[-+]?\d+(?:[.,]\d+)?`
const QTY = new RegExp(String.raw`(?<![\w.,/])(${NUM})\s*(?:(mm|°C|K/W|%)|([pnuµμmkKMG])?(Ohm|ohm|Ω|Ω|Hz|V|A|W|F|H|s))(?![\wäöüß])`, 'g')
const RKM = /(?<![\w.,/])(\d+(?:[.,]\d+)?)\s?([kM])(\d*)(?![\wäöüßΩΩ°/])/g
const num = (t: string) => Number(t.replace(',', '.'))
/** Größen mit Einheit aus einem Text, in Grundeinheiten; „10k" und „4k7" zählen als Widerstand */
export function quantities(text: string): Quantity[] {
  const out: Quantity[] = []
  for (const m of text.matchAll(QTY)) out.push(m[2] ? { v: num(m[1]), unit: m[2] } : { v: num(m[1]) * (m[3] ? PRE[m[3]] : 1), unit: /^(ohm|Ω|Ω)$/i.test(m[4]) ? 'Ω' : m[4] })
  for (const m of text.matchAll(RKM)) out.push({ v: (m[3] ? num(`${m[1]}.${m[3]}`) : num(m[1])) * PRE[m[2]], unit: 'Ω' })
  return out
}
/** gleich im Rahmen der Rundung */
export const near = (a: number, b: number, tol = 0.03): boolean => Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * tol + 1e-15

// ---------------------------------------------------------------- Rechnung nachrechnen
/** Grundrechenarten mit Klammern; Vorsätze wie 10k oder 4,7u und angehängte Einheiten sind erlaubt. Liefert das Ergebnis und die eingesetzten Zahlen */
export function evaluate(expr: string): { value: number; used: number[] } | { error: string } {
  const text = expr.split('=')[0].replace(/[×·]/g, '*').replace(/[÷:]/g, '/').replace(/−/g, '-').replace(/(\d),(\d)/g, '$1.$2'), tok: (number | string)[] = [], used: number[] = []
  if (text.length > 200) return { error: 'die Rechnung ist zu lang' }
  for (let i = 0; i < text.length;) {
    const rest = text.slice(i), sp = /^\s+/.exec(rest); if (sp) { i += sp[0].length; continue }
    const n = /^(\d+(?:\.\d+)?(?:e[-+]?\d+)?)\s*([pnuµμmkKMG]?)(?:Ohm|ohm|Ω|Ω|Hz|V|A|W|F|H|s)?(?![\w])/.exec(rest)
    if (n) { const v = Number(n[1]) * (n[2] ? PRE[n[2]] : 1); tok.push(v); used.push(v); i += n[0].length; continue }
    if ('+-*/()'.includes(rest[0])) { tok.push(rest[0]); i++; continue }
    return { error: `„${rest.slice(0, 12)}" ist keine Zahl und kein Rechenzeichen` }
  }
  let p = 0
  const bad = () => { throw new Error('die Rechnung ist unvollständig') }
  const atom = (): number => { const t = tok[p++]; if (typeof t === 'number') return t; if (t === '-') return -atom(); if (t === '(') { const v = sum(); if (tok[p++] !== ')') bad(); return v } return bad() }
  const prod = (): number => { let v = atom(); while (tok[p] === '*' || tok[p] === '/') v = tok[p++] === '*' ? v * atom() : v / atom(); return v }
  const sum = (): number => { let v = prod(); while (tok[p] === '+' || tok[p] === '-') v = tok[p++] === '+' ? v + prod() : v - prod(); return v }
  try { const value = sum(); if (p !== tok.length) bad(); return Number.isFinite(value) ? { value, used } : { error: 'die Rechnung teilt durch null' } } catch (e) { return { error: (e as Error).message } }
}

// ---------------------------------------------------------------- was es auf der Platine gibt
export interface Facts {
  c: LimitCtx
  refs: Map<string, Footprint>
  nets: Map<string, number>; /** genaue Schreibweise und Anzeigename, geht vor: /3V3 ist ein anderes Netz als 3V3 */ exact: Map<string, number>
  /** Wörter aus Typen, Pin- und Netznamen: sehen aus wie Bezeichner, sind aber keine */
  words: Set<string>
  most: number
  /** Grenzwerte mit Zahl: G1 ist der erste */ limits: LimitCheck[]
  /** Meldungen von BoardLab: M1 ist die erste */ found: ReviewFinding[]
}
const flat = (t: string) => t.toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim()
export function factsOf(c: LimitCtx, limits: LimitCheck[] = [], found: ReviewFinding[] = []): Facts {
  const refs = new Map<string, Footprint>(), nets = new Map<string, number>(), exact = new Map<string, number>(), words = new Set<string>(), add = (t: string) => { for (const w of t.toUpperCase().split(/[^A-Z\d_]+/)) { if (w) words.add(w); for (const x of w.split('_')) if (x) words.add(x) } }
  for (const f of c.board.footprints) { if (!f.ref) continue; refs.set(f.ref.toUpperCase(), f); add(`${f.value} ${mpnOf(f.props)} ${f.lib} ${f.props.Description ?? ''}`); for (const r of c.roles(f).values()) add(r) }
  c.board.nets.forEach((n, i) => { if (!i || !n) return; exact.set(n, i); exact.set(c.name(i), i); nets.set(n.replace(/^\//, '').toUpperCase(), i); const l = netLeaf(n).toUpperCase(); if (!nets.has(l)) nets.set(l, i); add(n) })
  return { c, limits, found, refs, nets, exact, words, most: Math.max(99, ...[...refs.keys()].map(r => +(/\d+$/.exec(r)?.[0] ?? 0))) }
}
export const netOf = (x: Facts, name: string): number | undefined => x.exact.get(name.trim()) ?? x.nets.get(name.trim().replace(/^\//, '').toUpperCase())
const pinHit = (x: Facts, f: Footprint, pin: string) => {
  const want = pin.toUpperCase().replace(/[^A-Z\d+\-]/g, ''), pads = f.pads.filter(isPin), role = (n: string) => (x.c.roles(f).get(n) ?? '').toUpperCase()
  return pads.find(p => p.num.toUpperCase() === want) ?? pads.find(p => role(p.num).replace(/[^A-Z\d+\-]/g, '') === want) ?? (want.length > 1 ? pads.find(p => role(p.num).split(/[^A-Z\d+\-]+/).includes(want)) : undefined)
}
export interface Place { ref?: string; f?: Footprint; pin?: string; net?: number; text: string }
/** Eine Stelle lesen: „U2.5", „U2 Pin 5", „R7" oder ein Netzname. Unbekanntes kommt als Text zurück, der sagt, was es nicht gibt */
export function placeOf(x: Facts, text: string): Place | string {
  const t = text.trim().replace(/^(?:Netz|Bauteil)\s+/i, ''), direct = netOf(x, t); if (x.refs.has(t.toUpperCase())) return { ref: x.refs.get(t.toUpperCase())!.ref, f: x.refs.get(t.toUpperCase()), text: t }
  const m = /^([A-Za-z]+\d+[A-Za-z]?)(?:\s*[.:]\s*|\s+(?:Pin|Pad|Anschluss)\s*)([^\s,;()]+)/i.exec(t), f = m && x.refs.get(m[1].toUpperCase())
  if (m && f) { const p = pinHit(x, f, m[2]); return p ? { ref: f.ref, f, pin: p.num, ...(p.net ? { net: p.net } : {}), text: `${f.ref}.${p.num}` } : `${f.ref} hat keinen Pin ${m[2]}` }
  if (direct !== undefined) return { net: direct, text: x.c.name(direct) }
  const first = /^([A-Za-z]+\d+[A-Za-z]?)\b/.exec(t), g = first && x.refs.get(first[1].toUpperCase()); if (g) return { ref: g.ref, f: g, text: g.ref }
  return `${t.slice(0, 40) || 'eine leere Stelle'} gibt es auf der Platine nicht`
}

const PARTS = /^(R|C|L|D|Q|U|J|F|FB|Y|T|K|SW|TP|RT|RV|RS|CN|ZD|LED|IC|JP|NTC|BT)$/
const NOT_PART = /^(C0G|C\d{4,}|X\dR|D[+-])$/
/** Namen im Text, die es auf der Platine nicht gibt */
export function unknownNames(x: Facts, text: string, seen = ''): string[] {
  const out = new Set<string>(), local = new Set(seen.toUpperCase().split(/[^A-Z\d_]+/)), free = (t: string) => x.words.has(t) || local.has(t)
  for (const m of text.matchAll(/(?<![\w.\-/])([A-Z]{1,3})(\d{1,4})(?![\w])(?:(?:\.|\s+(?:Pin|Pad)\s+)([A-Z\d][A-Z\d_+\-/]*)(?![a-zäöüß]))?/g)) {
    const ref = m[1] + m[2], f = x.refs.get(ref)
    if (f) { if (m[3] && !pinHit(x, f, m[3])) out.add(`${ref} hat keinen Pin ${m[3]}`); continue }
    if (PARTS.test(m[1]) && !NOT_PART.test(ref) && +m[2] <= x.most && !free(ref)) out.add(`${ref} gibt es auf der Platine nicht`)
  }
  for (const m of text.matchAll(/(?<![\w])([A-Z][A-Z\d]*(?:_[A-Z\d]+)+)(?![\w])/g)) if (netOf(x, m[1]) === undefined && !free(m[1])) out.add(`Ein Netz oder einen Pin ${m[1]} gibt es nicht`)
  for (const m of text.matchAll(/\bNetz\s+["„]?([A-Z$+][\w$+\-./]*[\w+\-])/g)) if (netOf(x, m[1]) === undefined && !free(m[1].toUpperCase())) out.add(`Ein Netz ${m[1]} gibt es nicht`)
  return [...out]
}
const BY_BL = /BoardLab|Meldung|\bmeldet|\bgemeldet|\bwarnt\b|Prüfprogramm/i
/** Zitat einer BoardLab-Meldung, das nirgends steht. said: alles, was BoardLab zu dieser Platine sagt */
export function falseQuote(text: string, said: string): string | undefined {
  if (!BY_BL.test(text)) return undefined
  const all = ` ${flat(said)} `
  for (const m of text.matchAll(/[„“"»]([^„“”"«»]{6,}?)[“”"«]/g)) for (const part of m[1].split(/…|\.\.\./)) { const q = flat(part); if (q.length > 5 && !all.includes(` ${q} `) && !all.includes(q)) return m[1].trim() }
  return undefined
}
/** Aus „nicht geprüft" oder einer fehlenden Angabe einen Mangel machen */
export const gapAsFault = (text: string): boolean => /nicht (?:von BoardLab )?(?:geprüft|hinterlegt|eingetragen|bekannt|angegeben)|ungeprüft|unbekannt|fehlende[rn]? (?:Angabe|Berechnung|Prüfung|Daten|Information)|keine (?:Angabe|Berechnung|Information|Daten)|(?:Angabe|Datenblatt|Berechnung|Prüfung) fehl(?:t|en)/i.test(text)

const FLAW = /\bKurzschluss(?![\wäöüß-])|\bfalsch(?:e[nmrs]?)?\b|\bvertauscht|\bverpolt|(?:grenz|maxim|zulässig|höchst|erlaubt|absolut)[^,;]*(?:überschritten|überschreitet)|überschreitet[^,;]*(?:grenz|maxim|zulässig|höchst|erlaubt)|überlastet|unterdimensioniert|\bzu (?:hoch|niedrig|klein|groß|gering|wenig|schwach|nah|weit)\b|\bfehl(?:t|en)\b|\bverletzt\b|\bunzulässig/i
/** „nicht korrekt" ist selbst ein Mangel, jede andere Verneinung hebt einen auf */
const NOTGOOD = /\bnicht (?:korrekt|richtig|zulässig|ausreichend|eingehalten)\b/i, DENY = /\b(?:kein\w*|nicht|nichts|nie|niemals|ohne|weder|noch|statt|ausgeschlossen|wäre\w*|würde\w*|falls|wenn|bevor|bei|gegen|vor)\b/i
/** Der Satz erklärt selbst, warum es kein Mangel ist, oder beginnt mit einer Bedingung („Falsch gepolt bleibt …") */
const NOTNEEDED = /\bnicht (?:vorgesehen|nötig|notwendig|erforderlich|gefordert)\b/i, SUPPOSE = /^\s*(?:falsch|verkehrt) \S+ (?:bleibt|sperrt|schützt|trennt)\b/i
/** Nennt die Begründung eines „ok" selbst einen Mangel? Satzteil für Satzteil, damit eine Verneinung nur ihren eigenen Teil deckt */
export function namesFlaw(why: string): string | undefined {
  for (const part of why.split(/[,;:!?]\s|\.\s|\s[–-]\s|\b(?:aber|sondern|obwohl|jedoch|allerdings|trotzdem)\b/i)) {
    if (NOTGOOD.test(part)) return part.trim()
    // „kein Kurzschluss und der Pull-up fehlt": „kein" gilt nur bis zum „und"
    for (const p of /\bkein\w*\b/i.test(part) ? part.split(/\bund\b/i) : [part]) if (FLAW.test(p) && !DENY.test(p) && !SUPPOSE.test(p) && !(/\bfehl(?:t|en)\b/i.test(p) && NOTNEEDED.test(why))) return p.trim()
  }
  return undefined
}

// ---------------------------------------------------------------- Meldungen nur mit Nummer
/** Mangel ab Warnung, den BoardLab wirklich meldet */
export const isReport = (f: ReviewFinding | undefined): f is ReviewFinding => !!f && (f.severity === 'error' || f.severity === 'warn') && !f.unknown
const CITES = /BoardLab[^.;]{0,30}?\b(?:meldet|meldete|gemeldet|warnt|bestätigt|Meldung|Befund|Fehler|Warnung)|(?:Meldung|Befund)\w* (?:von|aus|in) BoardLab|laut BoardLab/i
/** Beruft sich der Text auf BoardLab, muss die Meldung mit ihrer Nummer genannt sein, wirklich bestehen und zum Teil gehören */
export function citeError(x: Facts, text: string, ref?: string): string | undefined {
  const about = x.found.flatMap((f, i) => isReport(f) && (!ref || f.refs?.includes(ref)) ? [`M${i + 1}`] : []), have = about.length ? `${ref ? `Zu ${ref}` : 'Vorhanden'}: ${about.slice(0, 8).join(', ')}.` : ref ? `Zu ${ref} hat BoardLab nichts gemeldet.` : 'BoardLab hat nichts gemeldet.'
  const screw = /schraub|gewinde|bohrung|befestigungsloch/i.test(text) && !/BoardLab|Meldung/i.test(text), nums = screw ? [] : [...text.matchAll(/(?<![\w.\-])M(\d{1,4})(?![\w])/g)].filter(m => !x.words.has(`M${m[1]}`) && !x.refs.has(`M${m[1]}`))
  for (const m of nums) {
    const f = x.found[+m[1] - 1]; if (!isReport(f)) return `Eine Meldung M${m[1]} gibt es nicht. ${have}`
    if (ref && f.refs?.length && !f.refs.includes(ref)) return `M${m[1]} betrifft ${f.refs.slice(0, 4).join(', ')}, nicht ${ref}. ${have}`
  }
  return !nums.length && CITES.test(text) && !/(?<!\w)G\d+(?!\w)/.test(text) ? `Meldungen von BoardLab nur mit ihrer Nummer nennen (M…). ${have}` : undefined
}
/** Genannte Meldungen im Wortlaut von BoardLab */
export const cited = (x: Facts, text: string): string[] => [...new Set([...text.matchAll(/(?<![\w.\-])M(\d{1,4})(?![\w])/g)].map(m => +m[1]))].flatMap(n => isReport(x.found[n - 1]) ? [`M${n}: ${x.found[n - 1].title}`] : [])

// ---------------------------------------------------------------- Ist-Wert aus dem Projekt
interface Range { lo: number; hi: number; nom?: number; how: string }
const spread = (r: Range, unit: string) => near(r.lo, r.hi, 0.002) ? show(r.hi, unit) : `${show(r.lo, unit)} bis ${show(r.hi, unit)}`
/** Spannung eines Netzes, wie BoardLab sie kennt oder rechnet */
function netVolts(c: LimitCtx, n: number): Range | undefined {
  const v = c.volts.get(n); if (!v) return undefined
  if (v.v === 0 && !v.min) return { lo: 0, hi: 0, how: 'Masse' }
  // Teiler: kleinster Wert bei kleinster Versorgung, wenn genau eine Versorgung speist
  let low = v.min; if (low === undefined && v.sources.length && v.sources.every(s => s.kind === 'teiler')) { const up = [...new Set(c.on(n).filter(q => /^R/i.test(q.f.ref)).flatMap(q => c.far(q.f, n)))].filter(k => !c.gnd(k)).map(k => c.volts.get(k)); if (up.length === 1 && up[0]?.min !== undefined && up[0].v > 0) low = v.v * up[0].min / up[0].v }
  return { lo: Math.min(low ?? v.v, v.v), hi: Math.max(low ?? v.v, v.v), nom: v.nom, how: c.sw(n) ? 'Schaltknoten, höchster Wert' : v.how }
}
/** Hauptwert eines Widerstands, Kondensators oder einer Spule */
function partValue(f: Footprint): Quantity | undefined {
  const o = /^(R|RN|RS)\d/i.test(f.ref) ? ohmOf(f) : undefined, c = /^C\d/i.test(f.ref) ? faradOf(f) : undefined, l = /^L\d/i.test(f.ref) ? quantities(f.value).find(q => q.unit === 'H') : undefined
  return o !== undefined ? { v: o, unit: 'Ω' } : c !== undefined ? { v: c, unit: 'F' } : l
}
/** Vorgabe lesen: Ober- und Untergrenze oder ein einzelner Wert. Text = Grund, warum es nicht geht */
export function limitOf(should: string, unit: string): { lo: number; hi: number; exact?: number } | string {
  const text = should.replace(/(\d)\s*(?:–|—|-|\.\.\.?|…|bis(?: zu)?)\s*(\d+(?:[.,]\d+)?)(\s*(?:[pnuµμmkKMG]?(?:Ohm|ohm|Ω|Ω|V|A|F|H)))/g, '$1$3 bis $2$3'), l = quantities(text).filter(q => q.unit === unit)
  if (!l.length) return `should braucht eine Zahl in ${unit}, z. B. "höchstens 5 ${unit}".`
  if (l.length > 2) return 'should nennt mehr als zwei Zahlen. Eine Grenze oder ein Bereich genügt.'
  if (l.length === 2 && !/\d[^\d]*\b(?:bis|und)\b/i.test(text)) return 'should nennt zwei Zahlen. Nur die Vorgabe nennen, den Ist-Wert setzt BoardLab ein.'
  if (l.length === 2) return { lo: Math.min(l[0].v, l[1].v), hi: Math.max(l[0].v, l[1].v) }
  const t = text.replace(/nicht (?:über|mehr als|größer(?: als)?|höher(?: als)?)|kein(?:e|en)? höhere\w*/gi, 'höchstens').replace(/nicht (?:unter|weniger als|kleiner(?: als)?|niedriger(?: als)?)/gi, 'mindestens')
  const max = /höchst|max|unter|kleiner|weniger|bis|≤|</i.test(t), min = /mindest|min\b|minimal|über|größer|mehr|\bab\b|≥|>/i.test(t); if (max && min) return 'should ist nicht eindeutig: „höchstens …" oder „mindestens …" schreiben.'
  return max ? { lo: -Infinity, hi: l[0].v } : min ? { lo: l[0].v, hi: Infinity } : { lo: l[0].v, hi: l[0].v, exact: l[0].v }
}

// ---------------------------------------------------------------- Fund prüfen
/** Größe, um die es geht. „Sonstiges" lässt sich nicht nachsehen */
export type FaultKind = 'Spannung' | 'Wert' | 'Netz' | 'Strom' | 'fehlt' | 'Typ' | 'Sonstiges'
export const KINDS: FaultKind[] = ['Spannung', 'Wert', 'Netz', 'Strom', 'fehlt', 'Typ', 'Sonstiges']
export interface Claim { kind?: FaultKind; place?: string; is?: string; should?: string; calc?: string; why: string; source?: string }
export interface Checked {
  /** Grund der Zurückweisung */ no?: string; /** Es fehlt nur die Form, widerlegt ist nichts */ form?: boolean
  /** Stelle, wie sie auf der Platine heißt */ place?: string
  /** Ist-Zustand, von BoardLab eingesetzt; fehlt er, ist die Aussage nicht geprüft */ is?: string
  /** Grenze aus einem BoardLab-Feld, im Wortlaut von BoardLab */ limit?: string
  /** Rechnung der KI: nachgerechnet, die eingesetzten Zahlen nicht geprüft */ calc?: string
}
/** Bauart hinter einem „fehlt …" */
const GUARD = /ESD|TVS|USBLC|PRTR|TPD\d|SP0\d|SRV05|SM[ABCF]J|P6KE|BZX|ZENER/i
const CLASS: [RegExp, (f: Footprint) => boolean, string][] = [[/kondens|elko|entkopp|abblock|stütz|\d\s*[µunp]F/i, f => /^C\d/.test(f.ref), 'Kondensator'], [/widerst|pull|abschluss|terminier|\d\s*(?:k|Ω|Ohm)/i, f => /^R/.test(f.ref), 'Widerstand'], [/diode|TVS|ESD|schutz|ableiter|SM[ABCF]J/i, f => /^(D|ZD|TVS|RV)\d/.test(f.ref) || GUARD.test(f.value), 'Diode oder Schutzbauteil'], [/spule|drossel|ferrit/i, f => /^(L|FB)\d/.test(f.ref), 'Drossel oder Ferrit'], [/sicherung/i, f => /^F\d/.test(f.ref), 'Sicherung']]

const worked = (calc?: string): string | undefined => { if (!calc?.trim()) return undefined; const r = evaluate(calc); return 'error' in r ? undefined : `${calc.split('=')[0].trim()} = ${+r.value.toPrecision(4)}`.replace(/(\d)\.(\d)/g, '$1,$2') }
/** Aussage „in Ordnung": Sie bleibt immer die Aussage der KI. Zurück geht nur, was erfundene Teile, Pins oder Meldungen nennt */
export function checkOk(x: Facts, a: Claim, seen: string, said: string, ref?: string): Checked {
  const text = `${a.why} ${a.source ?? ''}`, names = unknownNames(x, text, seen).filter(n => !/^Ein Netz/.test(n)), q = falseQuote(text, said), cite = citeError(x, text, ref)
  if (names.length) return { no: `${names.slice(0, 3).join('; ')}.` }
  if (q) return { no: `BoardLab hat das nicht gemeldet: „${q.slice(0, 80)}".` }
  if (cite) return { no: cite }
  return gapAsFault(a.why) ? { no: 'Was nicht geprüft oder nicht bekannt ist, ist nicht „ok". Nimm state "unklar".' } : {}
}
/** Stelle der Behauptung. line = Pin, um den es in der Zeile geht: Er gilt, wenn place fehlt, und ein nackter Pinname meint dieses Bauteil */
function spotOf(x: Facts, a: Claim, line?: string): string {
  const t = (a.place ?? '').trim(), own = line ? placeOf(x, line) : undefined, of = /^(?:Pin|Pad)?\s*(\S+)\s+(?:von|an|of)\s+([A-Za-z]+\d+)\b/i.exec(t); if (of && x.refs.has(of[2].toUpperCase())) return `${of[2]}.${of[1]}`
  if (!own || typeof own === 'string' || !own.f) return t
  if (!t) return line!
  const bare = t.replace(/^(?:Pin|Pad)\s+/i, ''), p = placeOf(x, bare); if (typeof p !== 'string') return a.kind === 'Netz' && !p.f && p.net === own.net ? line! : bare
  return /^[\w+\-/#]+$/.test(bare) && pinHit(x, own.f, bare) ? `${own.f.ref}.${bare}` : t
}
/** Aussage „Fehler" oder „Risiko": an Stelle und Größe binden und den Ist-Wert selbst einsetzen */
export function checkFault(x: Facts, a: Claim, seen: string, said: string, line?: string): Checked {
  const { c } = x, no = (t: string): Checked => ({ no: t }), form = (t: string): Checked => ({ no: t, form: true }), told = a.is?.trim() ?? '', should = a.should?.trim() ?? ''
  const spot = spotOf(x, a, line); if (!spot) return form('place fehlt: ein Pin (U2.5), ein Bauteil (R7) oder ein Netz.')
  if (gapAsFault(`${told} ${should} ${a.why}`)) return no('„Nicht geprüft" oder eine fehlende Angabe ist kein Mangel. Nimm state "unklar".')
  const more = spot.split(/[,;]|\+\s|\s\+|\/(?=[A-Za-z]+\d+[.:])|\s(?:und|and)\s/).map(t => t.trim()).filter(Boolean), first = more.length > 1 ? placeOf(x, more[0]) : ''; if (more.length > 1 && (typeof placeOf(x, more[1]) !== 'string' || typeof first !== 'string' && first.f && pinHit(x, first.f, more[1]))) return form('Nur eine Stelle je Fund: place nennt mehrere. Die wichtigste nennen.')
  const p = placeOf(x, spot); if (typeof p === 'string') return no(`${p}.`)
  const text = `${told} ${a.why} ${a.source ?? ''}`, names = unknownNames(x, text, `${seen} ${should}`); if (names.length) return no(`${names.slice(0, 3).join('; ')}.`)
  const q = falseQuote(text, said); if (q) return no(`BoardLab hat das nicht gemeldet: „${q.slice(0, 80)}". Nur zitieren, was in den Daten steht.`)
  const cite = citeError(x, `${text} ${should}`, p.ref); if (cite) return no(cite)
  const role = p.f && p.pin ? c.roles(p.f).get(p.pin) : undefined, place = p.pin && role && role !== p.pin ? `${p.text} (${role})` : p.text, calc = worked(a.calc), done = (is: string): Checked => ({ place, is, ...(calc ? { calc } : {}) }), open: Checked = { place, ...(calc ? { calc } : {}) }

  // Grenze aus einem Feld von BoardLab: Dann kommen Ist und Soll beide von dort
  const field = /^\W*(?:(?:BoardLab|Grenze|Feld)\W*)*G(\d+)\b/i.exec(should) ?? /(?:^|BoardLab\W*|Grenze\W*|Feld\W*)G(\d+)\b/i.exec(a.source ?? '')
  if (field) {
    const l = x.limits[+field[1] - 1], id = `G${field[1]}`; if (!l) return no(`Ein Feld ${id} gibt es nicht. Kennungen stehen in den Daten hinter „Grenze".`)
    if (p.ref !== l.ref) return no(`${id} gehört zu ${l.ref} (${l.what}), nicht zu ${p.text}.`)
    const limit = `${l.dir === 'max' ? 'höchstens' : 'mindestens'} ${show(l.limit!, l.unit)}`, bad = (t: string) => quantities(t).some(k => k.unit !== l.unit || !near(k.v, l.limit!) && !near(k.v, l.value!))
    if (bad(should.replace(/G\d+/g, '')) || bad(told)) return no(`${id} heißt: ${l.what} ${show(l.value!, l.unit)}, ${limit}.`)
    if (l.state === 'ok') return no(`${id} ist eingehalten: ${l.what} ${show(l.value!, l.unit)}, ${limit}.`)
    return { place: l.ref, is: `${l.what} ${show(l.value!, l.unit)}`, limit: `${limit} (${id})` }
  }
  if (!a.kind || !KINDS.includes(a.kind)) return form(`kind fehlt: ${KINDS.join(', ')}.`)
  if (!should) return form('should fehlt: was dort stehen müsste.')

  if (a.kind === 'Spannung' || a.kind === 'Strom') {
    const unit = a.kind === 'Spannung' ? 'V' : 'A', two = p.f && !p.pin ? c.nets(p.f) : [], n = p.net ?? (unit === 'V' && two.length === 2 && two.some(c.gnd) ? two.find(k => !c.gnd(k)) ?? two[0] : undefined)
    if (p.pin && !p.net) return no(`${p.text} ist offen, dort liegt nichts an.`)
    if (n === undefined) return form(`Bei ${a.kind} ist place ein Pin oder ein Netz, z. B. U2.5.`)
    const lim = limitOf(should, unit); if (typeof lim === 'string') return form(lim); if (lim.exact !== undefined) return form('should muss sagen, ob es eine Obergrenze oder Untergrenze ist: „höchstens …" oder „mindestens …".')
    const amps = unit === 'A' ? c.amps(n) : undefined, r = unit === 'V' ? netVolts(c, n) : amps === undefined ? undefined : { lo: amps, hi: amps, how: 'eingetragener Strom' }; if (!r) return open
    const real = `${spread(r, unit)} an ${c.name(n)}`, l = quantities(told)
    if (told && (!l.length || l.some(k => k.unit !== unit || ![r.lo, r.hi, r.nom ?? r.hi].some(v => near(k.v, v))))) return no(`Dort sind es nach BoardLab ${real} (${r.how}), nicht „${told.slice(0, 60)}". is weglassen, BoardLab setzt den Wert ein.`)
    if (r.hi <= lim.hi && r.lo >= lim.lo) return no(`BoardLab kennt dort ${real}. Das verletzt „${should.slice(0, 60)}" nicht.`)
    return done(`${real} (${r.how})`)
  }
  if (a.kind === 'Wert') {
    if (!p.f || p.pin) return form('Bei Wert ist place ein Bauteil, z. B. R7.')
    const f = p.f, own = partValue(f), same = (t: string) => flat(t) === flat(f.value); if (!f.value && !own) return open
    if (!own) return told && !same(told) ? no(`${f.ref} hat den Wert ${f.value}, nicht „${told.slice(0, 60)}".`) : same(should) ? no(`${f.ref} hat genau diesen Wert (${f.value}).`) : done(f.value)
    const real = show(own.v, own.unit), l = quantities(told); if (told && !same(told) && (!l.length || l.some(k => k.unit !== own.unit || !near(k.v, own.v)))) return no(`${f.ref} hat den Wert ${real}, nicht „${told.slice(0, 60)}". is weglassen, BoardLab setzt den Wert ein.`)
    const lim = limitOf(should, own.unit); if (typeof lim === 'string') return form(lim)
    if (lim.exact !== undefined ? near(lim.exact, own.v) : own.v <= lim.hi && own.v >= lim.lo) return no(`${f.ref} hat ${real}. Das passt schon zu „${should.slice(0, 60)}". Geht es um das Netz, nimm kind "Netz" und als place den Pin.`)
    return done(real)
  }
  if (a.kind === 'Netz') {
    if (!p.pin) return form('Bei Netz ist place ein Pin, z. B. U2.5.')
    const n = p.net ?? 0, real = n ? c.gnd(n) ? `Masse (${c.name(n)})` : c.name(n) : 'offen', bare = (t: string) => t.replace(/^(?:(?:ist|liegt|hängt|geht|mit|an|auf|nach|am|dem|Netz)\s+)+/i, '').replace(/[.\s]+$/, ''), OPEN = /^(?:offen|unverbunden|nicht (?:verbunden|angeschlossen)|NC|N\/C)$/i, MASS = /^(?:Masse|GND)$/i
    const hits = (t: string) => OPEN.test(t) ? !n : MASS.test(t) ? !!n && (c.gnd(n) || netOf(x, t) === n) : !!n && netOf(x, t) === n
    if (told && !hits(bare(told))) return no(`${p.text} ist ${n ? `an ${real}` : 'offen'}, nicht „${told.slice(0, 60)}". is weglassen, BoardLab setzt das Netz ein.`)
    if (hits(bare(should).split(/[\s,(]/)[0]) || hits(bare(should))) return no(`${p.text} ist schon ${n ? `an ${real}` : 'offen'}.`)
    if (!n && /^(N\/?C|DNC|NIC)/i.test(role ?? '')) return no(`${p.text} ist laut Pinname nicht belegt und darf offen sein.`)
    return done(n ? `an ${real}` : 'offen')
  }
  if (a.kind === 'fehlt') {
    const k = CLASS.find(([re]) => re.test(should)), nets = p.net ? [p.net] : p.f && !p.pin ? c.nets(p.f).filter(n => !c.gnd(n)) : []; if (!k) return open
    if (!nets.length || nets.length > 3) return form('Bei fehlt ist place der Pin oder das Netz, an dem das Bauteil fehlt, z. B. U2.5.')
    const there = nets.flatMap(n => c.on(n)).map(q => q.f).filter((f, i, l) => k[1](f) && f.ref !== p.ref && l.indexOf(f) === i); if (there.length) return no(`${k[2]} ist dort vorhanden: ${there.slice(0, 5).map(f => `${f.ref} ${f.value}`).join(', ')}${there.length > 5 ? ' …' : ''}. Ist der Wert falsch, nimm kind "Wert".`)
    return done(`an ${nets.map(c.name).join(', ')} sitzt kein Bauteil der Art ${k[2]}`)
  }
  if (a.kind === 'Typ') {
    if (!p.f) return form('Bei Typ ist place ein Bauteil, z. B. U2.')
    const names = [p.f.value, mpnOf(p.f.props)].filter((t): t is string => !!t).map(flat); if (!names.length) return open
    if (told && !names.includes(flat(told))) return no(`${p.f.ref} ist ${p.f.value}, nicht „${told.slice(0, 60)}".`); if (names.includes(flat(should))) return no(`${p.f.ref} ist schon ${p.f.value}.`)
    return done(p.f.value || mpnOf(p.f.props)!)
  }
  return open
}
/** Alles, was BoardLab zu dieser Platine gemeldet hat, als ein Text für den Zitatvergleich */
export const saidText = (l: readonly { title: string; detail?: string }[], more: readonly string[] = []): string => [...l.map(f => `${f.title} ${f.detail ?? ''}`), ...more].join('\n')
export type { Board }
