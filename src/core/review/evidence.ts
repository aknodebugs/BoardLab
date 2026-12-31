// Belege prüfen: Was eine KI über die Platine schreibt, wird gegen das Projekt gehalten, bevor es als Fund zählt. Geprüft werden genannte Bauteile, Pins,
// Netze, Zahlen und Meldungen von BoardLab. Schwache Modelle erfinden all das; ein erfundener Beleg liest sich wie ein echter.
// Grenzwerte aus dem Datenblatt kann das nicht bestätigen: Sie bleiben als „laut KI" gekennzeichnet.
import type { Board, Footprint } from '../model'
import { isPin } from '../model'
import { mpnOf } from '../export/jlc'
import { netLeaf } from '../netNames'
import { faradOf, ohmOf } from '../parts/resolve'
import { show, type LimitCtx } from './derating'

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
  nets: Map<string, number>
  /** Wörter aus Typen, Pin- und Netznamen: sehen aus wie Bezeichner, sind aber keine */
  words: Set<string>
  most: number
}
const flat = (t: string) => t.toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim()
export function factsOf(c: LimitCtx): Facts {
  const refs = new Map<string, Footprint>(), nets = new Map<string, number>(), words = new Set<string>(), add = (t: string) => { for (const w of t.toUpperCase().split(/[^A-Z\d_]+/)) { if (w) words.add(w); for (const x of w.split('_')) if (x) words.add(x) } }
  for (const f of c.board.footprints) { if (!f.ref) continue; refs.set(f.ref.toUpperCase(), f); add(`${f.value} ${mpnOf(f.props)} ${f.lib} ${f.props.Description ?? ''}`); for (const r of c.roles(f).values()) add(r) }
  c.board.nets.forEach((n, i) => { if (!i || !n) return; nets.set(n.replace(/^\//, '').toUpperCase(), i); const l = netLeaf(n).toUpperCase(); if (!nets.has(l)) nets.set(l, i); add(n) })
  return { c, refs, nets, words, most: Math.max(99, ...[...refs.keys()].map(r => +(/\d+$/.exec(r)?.[0] ?? 0))) }
}
export const netOf = (x: Facts, name: string): number | undefined => x.nets.get(name.trim().replace(/^\//, '').toUpperCase())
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

// ---------------------------------------------------------------- Fund prüfen
export type FaultKind = 'Grenzwert' | 'Wert' | 'Anschluss' | 'fehlt' | 'Typ' | 'Lage'
export const KINDS: FaultKind[] = ['Grenzwert', 'Wert', 'Anschluss', 'fehlt', 'Typ', 'Lage']
export interface Claim { kind?: FaultKind; place?: string; is?: string; should?: string; calc?: string; why: string; source?: string }
export interface Checked { /** Grund der Zurückweisung */ no?: string; /** nachgerechnet */ calc?: string; /** Die Vorgabe steht in den Daten von BoardLab, nicht nur beim Modell */ backed?: boolean; /** Zahlen, die nur vom Modell kommen */ own: string[] }

const known = (l: Quantity[], q: Quantity) => l.some(k => k.unit === q.unit && near(Math.abs(k.v), Math.abs(q.v)))
const text2 = (q: Quantity) => show(q.v, q.unit)
/** Zahlen im Text, die weder in den Daten stehen noch gerechnet sind */
const foreign = (text: string, have: Quantity[]) => [...new Set(quantities(text).filter(q => q.v !== 0 && !known(have, q)).map(text2))]
const partQty = (f: Footprint): Quantity[] => { const o = /^(R|RN|RS|FB)/i.test(f.ref) ? ohmOf(f) : undefined, c = /^C/i.test(f.ref) ? faradOf(f) : undefined; return [...quantities(f.value), ...(o !== undefined ? [{ v: o, unit: 'Ω' }] : []), ...(c !== undefined ? [{ v: c, unit: 'F' }] : [])] }

/** Rechnung prüfen: Ergebnis und Zahlen, die in den Daten nicht vorkommen */
function sums(calc: string | undefined, have: Quantity[]): { value?: number; error?: string; loose: string[]; /** eingesetzte Zahlen */ used: number[] } {
  if (!calc?.trim()) return { loose: [], used: [] }
  const r = evaluate(calc); if ('error' in r) return { error: r.error, loose: [], used: [] }
  const ok = (v: number) => [1, 2, 3, 4, 100].includes(v) || have.some(k => [1, 1e3, 1e6, 1e9, 1e12, 1e-3, 1e-6].some(s => near(Math.abs(k.v), v * s)))
  return { value: r.value, used: r.used, loose: [...new Set(r.used.filter(v => !ok(v)).map(v => String(+v.toPrecision(4)).replace('.', ',')))] }
}
/** Bauart hinter einem „fehlt …" */
const CLASS: [RegExp, RegExp, string][] = [[/kondens|elko|entkopp|abblock|stütz|\d\s*[µunp]F/i, /^C/, 'ein Kondensator'], [/widerst|pull|abschluss|terminier|\d\s*(?:k|Ω|Ohm)/i, /^R/, 'ein Widerstand'], [/diode|TVS|ESD|schutz/i, /^(D|ZD|TVS|U)/, 'ein Schutzbauteil oder eine Diode'], [/spule|drossel|ferrit/i, /^(L|FB)/, 'eine Drossel'], [/sicherung/i, /^F\d/, 'eine Sicherung']]

/** Gemeinsame Prüfung jeder Aussage: Namen und Zitate */
function talk(x: Facts, text: string, seen: string, said: string): string | undefined {
  const names = unknownNames(x, text, seen); if (names.length) return `${names.slice(0, 3).join('; ')}.`
  const q = falseQuote(text, said); return q ? `BoardLab hat das nicht gemeldet: „${q.slice(0, 80)}". Nur zitieren, was in den Daten steht.` : undefined
}
/** Aussage „in Ordnung": Namen müssen stimmen, Rechnungen aufgehen; Zahlen aus dem Wissen des Modells werden nur vermerkt */
export function checkOk(x: Facts, a: Claim, seen: string, said: string): Checked {
  const have = quantities(seen), no = talk(x, `${a.why} ${a.source ?? ''}`, seen, said), s = sums(a.calc, have)
  if (no) return { no, own: [] }
  if (s.error) return { no: `calc lässt sich nicht rechnen: ${s.error}.`, own: [] }
  if (gapAsFault(a.why)) return { no: 'Was nicht geprüft oder nicht bekannt ist, ist nicht „ok". Nimm state "unklar".', own: [] }
  return { own: [...foreign(a.why, s.value !== undefined ? [...have, ...quantities(a.why).filter(q => near(Math.abs(q.v), Math.abs(s.value!)))] : have), ...s.loose], ...(s.value !== undefined ? { calc: `${a.calc!.split('=')[0].trim()} = ${+s.value.toPrecision(4)}`.replace(/(\d)\.(\d)/g, '$1,$2') } : {}) }
}
/** Aussage „Fehler" oder „Risiko": Stelle, Ist-Zustand und Rechnung müssen am Projekt nachweisbar sein */
export function checkFault(x: Facts, a: Claim, seen: string, said: string): Checked {
  const own: string[] = [], fail = (no: string): Checked => ({ no, own: [] }), { c } = x
  if (!a.kind || !KINDS.includes(a.kind)) return fail(`kind fehlt: ${KINDS.join(', ')}.`)
  if (!a.place?.trim()) return fail('place fehlt: das Bauteil, der Pin (U2.5) oder das Netz.')
  if (!a.should?.trim()) return fail('should fehlt: was dort stehen müsste.')
  if (gapAsFault(`${a.is ?? ''} ${a.should} ${a.why}`)) return fail('„Nicht geprüft" oder eine fehlende Angabe ist kein Mangel. Nimm state "unklar".')
  const spots = a.place.split(/[,;]|\s(?:und|and)\s/).map(t => t.trim()).filter(Boolean).map(t => placeOf(x, t)), lost = spots.find((s): s is string => typeof s === 'string'); if (lost) return fail(`${lost}.`)
  const at = spots as Place[], p0 = at[0], no = talk(x, `${a.is ?? ''} ${a.why} ${a.source ?? ''}`, seen + ` ${a.should}`, said); if (no) return fail(no)
  const have = [...quantities(seen), ...at.flatMap(s => s.f ? partQty(s.f) : [])], s = sums(a.calc, have); if (s.error) return fail(`calc lässt sich nicht rechnen: ${s.error}.`)
  const is = quantities(a.is ?? ''), want = quantities(a.should), calcd = (q: Quantity) => s.value !== undefined && near(Math.abs(q.v), Math.abs(s.value), 0.05)
  const calc = s.value !== undefined ? `${a.calc!.split('=')[0].trim()} = ${+s.value.toPrecision(4)}`.replace(/(\d)\.(\d)/g, '$1,$2') : undefined
  const wrong = is.find(q => !known(have, q) && !calcd(q) && !s.used.some(v => near(Math.abs(q.v), v))); if (wrong) return fail(s.value !== undefined ? `${text2(wrong)} stimmt nicht: ${calc}.` : `${text2(wrong)} steht nicht in den Daten. Die Rechnung mit calc mitschicken (nur Zahlen und + − × ÷) oder den Wert aus den Daten nehmen.`)
  const stray = foreign(a.why, [...have, ...is, ...want]).filter(t => !quantities(t).some(q => calcd(q) || s.used.some(v => near(Math.abs(q.v), v)))); if (stray.length) return fail(`${stray.slice(0, 3).join(', ')} ist nicht belegt: weder in den Daten noch in calc. Weglassen oder mit calc rechnen.`)
  if (s.loose.length) own.push(...s.loose)
  let backed = want.length > 0 && want.every(q => known(quantities(seen), q))
  if (a.kind === 'Grenzwert') {
    const v = is[0], l = want.filter(q => q.unit === v?.unit); if (!v || !l.length) return fail('Bei Grenzwert gehören zu is und should je eine Zahl mit derselben Einheit, z. B. is "24 V", should "höchstens 18 V".')
    const max = /höchst|max|unter|kleiner|bis|≤|</i.test(a.should), min = /mindest|min\b|minimal|über|größer|\bab\b|≥|>/i.test(a.should); if (l.length < 2 && max === min) return fail('should muss sagen, ob es eine Obergrenze oder Untergrenze ist: „höchstens …" oder „mindestens …".')
    const lo = l.length > 1 ? Math.min(l[0].v, l[1].v) : min ? l[0].v : -Infinity, hi = l.length > 1 ? Math.max(l[0].v, l[1].v) : max ? l[0].v : Infinity
    if (is.filter(q => q.unit === v.unit).every(q => q.v <= hi && q.v >= lo)) return fail(`${text2(v)} verletzt „${a.should.trim().slice(0, 60)}" nicht.`)
  } else if (a.kind === 'Wert') {
    if (!p0.f) return fail('Bei Wert ist place ein Bauteil, z. B. R7.')
    const real = partQty(p0.f); if (is.length && real.length && !is.some(q => known(real, q) || calcd(q))) return fail(`${p0.ref} hat den Wert ${p0.f.value || 'ohne Angabe'}, nicht ${a.is}.`)
    const same = want.filter(q => real.some(k => k.unit === q.unit)); if (same.length && same.every(q => known(real, q))) return fail(`${p0.ref} hat genau diesen Wert (${p0.f.value}). Geht es um das Netz, nimm kind "Anschluss" und als place den Pin.`)
  } else if (a.kind === 'Anschluss') {
    if (!p0.pin) return fail('Bei Anschluss ist place ein Pin, z. B. U2.5.')
    const real = p0.net ? c.name(p0.net) : 'offen', told = a.is?.trim() ? netOf(x, a.is.trim().replace(/^(?:an|auf|Netz)\s+/i, '').split(/[\s,(]/)[0]) : undefined
    if (told !== undefined && told !== p0.net) return fail(`${p0.text} liegt an ${real}, nicht an ${a.is}.`)
    const to = netOf(x, a.should.trim().replace(/^(?:an|auf|nach|Netz)\s+/i, '').split(/[\s,(]/)[0]); if (to !== undefined && to === p0.net) return fail(`${p0.text} liegt schon an ${real}.`)
    if (!p0.net && p0.f && /^(N\/?C|DNC|NIC)/i.test(c.roles(p0.f).get(p0.pin) ?? '')) return fail(`${p0.text} ist laut Pinname nicht belegt und darf offen sein.`)
  } else if (a.kind === 'fehlt') {
    const k = CLASS.find(([re]) => re.test(a.should!)), nets = [...new Set(at.flatMap(s => s.net ? [s.net] : s.f ? c.nets(s.f).filter(n => !c.gnd(n)) : []))]
    if (!k) backed = false
    else { const there = nets.flatMap(n => c.on(n)).map(q => q.f).filter((f, i, l) => k[1].test(f.ref) && !at.some(s => s.ref === f.ref) && l.indexOf(f) === i); if (there.length) return fail(`${k[2]} ist dort vorhanden: ${there.slice(0, 5).map(f => `${f.ref} ${f.value}`).join(', ')}${there.length > 5 ? ' …' : ''}. Ist der Wert falsch, nimm kind "Wert".`) }
  }
  for (const q of want) if (!known(have, q)) own.push(text2(q))
  return { own: [...new Set(own)], backed, ...(calc ? { calc } : {}) }
}
/** Alles, was BoardLab zu dieser Platine gemeldet hat, als ein Text für den Zitatvergleich */
export const saidText = (l: readonly { title: string; detail?: string }[], more: readonly string[] = []): string => [...l.map(f => `${f.title} ${f.detail ?? ''}`), ...more].join('\n')
export type { Board }
