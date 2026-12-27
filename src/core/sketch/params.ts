// Parameter und Formeln wie in Fusion: benannte Benutzerparameter („breite = 72", „rand = 3") auf der Platine,
// jede Bemaßung darf eine Formel sein („breite/2 - rand"). Maße einer Skizze heißen d<Nummer> und lassen sich
// ebenfalls verwenden („d12 * 2"). Ändert sich ein Parameter, rechnet BoardLab alle betroffenen Maße nach und
// löst die Skizzen neu.
import type { Board } from '../model'
import { crossings } from './build'
import { isDim, measure, moveDimension, type SkConstraint, type Sketch } from './sketch'

export interface Param { name: string; expr: string; note?: string }
type Dim = Extract<SkConstraint, { v: number }>

const D2R = Math.PI / 180
const FUNCS: Record<string, (...a: number[]) => number> = {
  sqrt: Math.sqrt, abs: Math.abs, min: Math.min, max: Math.max, round: Math.round, floor: Math.floor, ceil: Math.ceil,
  sin: (a: number) => Math.sin(a * D2R), cos: (a: number) => Math.cos(a * D2R), tan: (a: number) => Math.tan(a * D2R),
  asin: (a: number) => Math.asin(a) / D2R, acos: (a: number) => Math.acos(a) / D2R, atan: (a: number) => Math.atan(a) / D2R
}
const CONSTS: Record<string, number> = { pi: Math.PI }
const ID = /[A-Za-z_äöüÄÖÜß][\wäöüÄÖÜß]*/y
export const dimName = (c: { id: number }) => 'd' + c.id

export type Lookup = (name: string) => number | undefined
export type EvalResult = { v: number; refs: string[] } | { error: string }

/**
 * Formel ausrechnen: + − * / ^, Klammern, Zahlen mit Komma oder Punkt, Einheiten mm und ° werden überlesen,
 * Funktionen sqrt abs min max round floor ceil sin cos tan asin acos atan (Winkel in Grad), Konstante pi.
 * Argumente mehrerer Funktionswerte mit „;" trennen (Komma ist das Dezimalzeichen). In min/max ohne „;" trennt ein Komma,
 * wenn es nur so gemeint sein kann: „min(1,2)" = 1. „max(1,2,3)" ist mehrdeutig und wird abgelehnt statt geraten.
 */
export function evalExpr(text: string, lookup: Lookup): EvalResult {
  // Einheiten werden zu Leerzeichen: „min(5mm,2)" darf nicht zu „5,2" zusammenrücken
  const t = text.replace(/(\d)\s*mm\b/g, '$1 ').replace(/°/g, ' ')
  let i = 0
  /** Komma zwischen Ziffern ist Dezimalzeichen (sonst trennt es Argumente) */
  let decimal = true
  const refs: string[] = []
  const ws = () => { while (t[i] === ' ' || t[i] === '\t') i++ }
  class E extends Error {}
  /** Trennt das Komma zwischen Ziffern in der Argumentliste ab `from` die Werte? Betrachtet nur diese Klammerebene. */
  const commaSplits = (from: number): boolean => {
    let depth = 0, tight = 0, loose = 0, point = false
    for (let k = from; k < t.length; k++) {
      const c = t[k]
      if (c === '(') depth++
      else if (c === ')') { if (!depth--) break }
      else if (depth) continue
      else if (c === ';') return false
      else if (c === '.') point = true
      else if (c === ',') { if (/\d/.test(t[k - 1] ?? '') && /\d/.test(t[k + 1] ?? '')) tight++; else loose++ }
    }
    // mit Dezimalpunkt geschrieben oder genau ein Komma: eindeutig Trennzeichen
    if (!tight || point || tight + loose === 1) return true
    throw new E('Komma ist hier mehrdeutig (Dezimalzeichen oder Trennung) – Werte mit „;" trennen.')
  }
  const atom = (): number => {
    ws()
    if (t[i] === '(') { i++; const outer = decimal; decimal = true; const v = expr(); decimal = outer; ws(); if (t[i] !== ')') throw new E('Klammer „)" fehlt.'); i++; return v }
    const m = decimal ? /\d+(\.\d*|,\d+)?|\.\d+/y : /\d+(\.\d*)?|\.\d+/y; m.lastIndex = i
    const n = m.exec(t); if (n) { i += n[0].length; return parseFloat(n[0].replace(',', '.')) }
    ID.lastIndex = i
    const id = ID.exec(t)
    if (!id) throw new E(i < t.length ? `Unerwartetes Zeichen „${t[i]}".` : 'Die Formel ist unvollständig.')
    i += id[0].length; ws()
    const name = id[0]
    if (t[i] === '(') {
      const f = FUNCS[name.toLowerCase()]; if (!f) throw new E(`Funktion „${name}" gibt es nicht.`)
      i++; const args: number[] = [], outer = decimal, many = f.length !== 1
      decimal = !many || !commaSplits(i)
      ws(); if (t[i] !== ')') for (;;) { args.push(expr()); ws(); if (t[i] === ';' || t[i] === ',') { i++; continue } break }
      decimal = outer
      if (t[i] !== ')') throw new E('Klammer „)" fehlt.'); i++
      if (many ? !args.length : args.length !== 1) throw new E(many ? `„${name}" braucht mindestens einen Wert.` : `„${name}" nimmt genau einen Wert.`)
      return f(...args)
    }
    if (name.toLowerCase() in CONSTS) return CONSTS[name.toLowerCase()]
    const v = lookup(name)
    if (v === undefined) throw new E(`„${name}" ist kein Parameter.`)
    if (!refs.includes(name)) refs.push(name)
    return v
  }
  const pow = (): number => { const b = atom(); ws(); if (t[i] === '^') { i++; return Math.pow(b, unary()) } return b }
  const unary = (): number => { ws(); if (t[i] === '-') { i++; return -unary() } if (t[i] === '+') { i++; return unary() } return pow() }
  const term = (): number => { let v = unary(); for (;;) { ws(); if (t[i] === '*') { i++; v *= unary() } else if (t[i] === '/') { i++; const d = unary(); if (d === 0) throw new E('Teilung durch 0.'); v /= d } else return v } }
  const expr = (): number => { let v = term(); for (;;) { ws(); if (t[i] === '+') { i++; v += term() } else if (t[i] === '-') { i++; v -= term() } else return v } }
  try {
    if (!t.trim()) return { error: 'Leer.' }
    const v = expr(); ws()
    if (i !== t.length) return { error: `Unerwartetes Zeichen „${t[i]}".` }
    if (!Number.isFinite(v)) return { error: 'Kein gültiges Ergebnis.' }
    return { v, refs }
  } catch (e) { return { error: e instanceof E ? e.message : 'Die Formel lässt sich nicht lesen.' } }
}

/** Namen, auf die sich eine Formel bezieht (ohne Funktionen und Konstanten) */
export function refsOf(text: string): string[] {
  const out: string[] = []
  const t = text.replace(/(\d),(\d)/g, '$1.$2')
  const re = /[A-Za-z_äöüÄÖÜß][\wäöüÄÖÜß]*/g
  let m: RegExpExecArray | null
  while ((m = re.exec(t))) {
    const prev = t[m.index - 1]
    if (prev && /[\d.]/.test(prev)) continue           // „5mm"
    const after = t.slice(m.index + m[0].length).trimStart()
    if (after[0] === '(' && FUNCS[m[0].toLowerCase()]) continue
    if (m[0].toLowerCase() in CONSTS || m[0] === 'mm') continue
    if (!out.includes(m[0])) out.push(m[0])
  }
  return out
}

/**
 * Eingabe in ein Maßfeld: „12,5", „Ø6", „R3", „45°" oder eine Formel „breite/2 - rand". Vorangestelltes Ø (oder
 * „D" vor einer Zahl) heißt Durchmesser, „R" vor einer Zahl Radius. Heißt ein Parameter selbst R, r, D oder R3, gewinnt er
 * dort, wo er als Name stehen kann („R + 1"). expr nur bei Formeln mit Namen.
 */
export function parseDimInput(text: string, lookup: Lookup): { v: number; show?: 'r' | 'd'; expr?: string } | { error: string } {
  let t = text.trim(), show: 'r' | 'd' | undefined
  // Vorsatz ist der Buchstabe nur vor einem Wert (Zahl, Klammer, Name, „="), nicht vor einem Rechenzeichen
  const word = /^[A-Za-z_äöüÄÖÜß][\wäöüÄÖÜß]*(?![.,]\d)/.exec(t)?.[0], named = word !== undefined && word.length > 1 && lookup(word) !== undefined
  const pre = named ? undefined : /^([DRr])(?=[\d.(]|\s+[\w.(=äöüÄÖÜß]|\s*=)/.exec(t)?.[1]
  if (/^[Ø⌀ø]/.test(t)) { show = 'd'; t = t.slice(1).trim() }
  else if (pre) { show = pre === 'D' ? 'd' : 'r'; t = t.slice(1).trim() }
  if (/^=/.test(t)) t = t.slice(1).trim()
  const r = evalExpr(t, lookup)
  if ('error' in r) return r
  return r.refs.length ? { v: r.v, show, expr: t } : { v: r.v, show }
}

export const RESERVED = new Set([...Object.keys(FUNCS), ...Object.keys(CONSTS), 'mm'])
export function nameProblem(name: string, params: Param[], self?: number): string | null {
  if (!/^[A-Za-z_äöüÄÖÜß][\wäöüÄÖÜß]*$/.test(name)) return 'Name: Buchstaben, Ziffern und _ – mit einem Buchstaben vorn.'
  if (/^d\d+$/.test(name)) return `„${name}" ist für Maße reserviert (d + Nummer).`
  if (RESERVED.has(name.toLowerCase())) return `„${name}" ist eine Funktion oder Konstante.`
  if (params.some((p, i) => i !== self && p.name === name)) return `„${name}" gibt es schon.`
  return null
}

/** Werte aller Benutzerparameter (Parameter dürfen aufeinander verweisen; Zirkelbezüge werden gemeldet). */
export function paramValues(params: Param[]): { values: Map<string, number>; errors: Map<string, string> } {
  const values = new Map<string, number>(), errors = new Map<string, string>(), busy = new Set<string>()
  const byName = new Map(params.map(p => [p.name, p]))
  const get = (name: string): number | undefined => {
    if (values.has(name)) return values.get(name)
    const p = byName.get(name); if (!p) return undefined
    if (errors.has(name)) return undefined
    if (busy.has(name)) { errors.set(name, `Zirkelbezug über „${name}".`); return undefined }
    busy.add(name)
    const r = evalExpr(p.expr, n => { const v = get(n); if (v === undefined && byName.has(n) && !errors.has(name)) errors.set(name, errors.get(n) ?? `„${n}" hat keinen Wert.`); return v })
    busy.delete(name)
    if ('error' in r) { if (!errors.has(name)) errors.set(name, r.error); return undefined }
    values.set(name, r.v); return r.v
  }
  for (const p of params) get(p.name)
  return { values, errors }
}

/** Nachschlagen für Formeln einer Skizze: Benutzerparameter, dann Maße d<Nummer> derselben Skizze. */
export function lookupFor(board: Board, s: Sketch, skip?: number): Lookup {
  const pv = paramValues(board.params ?? []).values
  const busy = new Set<number>()
  const dimVal = (c: Dim): number | undefined => {
    if (c.id === skip || busy.has(c.id)) return undefined
    if (c.expr && !c.driven) {
      busy.add(c.id)
      const r = evalExpr(c.expr, look)
      busy.delete(c.id)
      if (!('error' in r)) return r.v
    }
    const v = c.driven ? measure(s, c) : c.v
    return c.t === 'radius' && c.show === 'd' ? 2 * v : v
  }
  const look: Lookup = name => {
    if (pv.has(name)) return pv.get(name)
    const m = /^d(\d+)$/.exec(name)
    if (m) { const c = s.constraints.find(k => k.id === +m[1]); if (c && isDim(c)) return dimVal(c) }
    return undefined
  }
  return look
}

/** Angezeigter Wert → Sollwert (Ø-Maße speichern den Radius) */
const toV = (c: Dim, shown: number) => c.t === 'radius' && c.show === 'd' ? shown / 2 : shown

export interface ParamResult { board: Board; ok: boolean; why?: string; changed?: number }

/** Alle Formeln aller Skizzen neu ausrechnen und die Skizzen lösen. */
export function applyParams(board: Board): ParamResult {
  const sketches = { ...(board.sketches ?? {}) }
  let changed = 0
  for (const [layer, s0] of Object.entries(sketches)) {
    let s = s0
    // mehrere Durchgänge: Maße, die auf andere Maße verweisen, folgen nach
    for (let pass = 0; pass < 6; pass++) {
      let moved = false
      for (const c0 of s.constraints) {
        if (!isDim(c0) || !c0.expr || c0.driven) continue
        const c = s.constraints.find(k => k.id === c0.id) as Dim
        const r = evalExpr(c.expr!, lookupFor({ ...board, sketches }, s, c.id))
        if ('error' in r) return { board, ok: false, why: `Maß ${dimName(c)} (${c.expr}): ${r.error}` }
        const v = toV(c, r.v)
        if (!(v > 0) && c.t !== 'angle') return { board, ok: false, why: `Maß ${dimName(c)} = ${c.expr} ergibt ${fmt(r.v)} – ein Maß muss größer als 0 sein.` }
        if (Math.abs(v - c.v) < 1e-9) continue
        const res = moveDimension(s, c.id, v)
        if (!res.ok) return { board, ok: false, why: `Maß ${dimName(c)} = ${c.expr} = ${fmt(r.v)}: ${res.why ?? 'lässt sich nicht lösen.'}` }
        s = res.sketch; moved = true; changed++
      }
      if (!moved) break
    }
    // Mehrere Maße können nacheinander wandern: Erst das fertige Ergebnis muss stimmen
    if (s !== s0 && crossings(s) > crossings(s0)) return { board, ok: false, why: 'Mit diesen Werten würde sich die Kontur selbst kreuzen. Maße oder Radien anpassen.' }
    sketches[layer] = s
  }
  return { board: { ...board, sketches }, ok: true, changed }
}
const fmt = (v: number) => String(Math.round(v * 1000) / 1000).replace('.', ',')

/** Eingabe in ein Maß übernehmen: Zahl oder Formel. */
export function setDimInput(board: Board, layer: string, id: number, text: string): ParamResult {
  const s = board.sketches?.[layer]; if (!s) return { board, ok: false, why: 'Keine Skizze.' }
  const c = s.constraints.find(k => k.id === id)
  if (!c || !isDim(c)) return { board, ok: false, why: 'Keine Bemaßung.' }
  const look = lookupFor(board, s, id)
  const p = parseDimInput(text, look)
  if ('error' in p) {
    // Selbstbezug verständlich melden
    if (refsOf(text).includes(dimName(c))) return { board, ok: false, why: `Ein Maß kann sich nicht auf sich selbst beziehen (${dimName(c)}).` }
    return { board, ok: false, why: p.error }
  }
  const show = c.t === 'radius' ? (p.show ?? c.show) : undefined
  const nc = { ...c, ...(show ? { show } : {}) } as Dim
  const v = toV(nc, p.v)
  const res = moveDimension(s, id, v, show)
  if (!res.ok) return { board, ok: false, why: res.why }
  const withExpr = { ...res.sketch, constraints: res.sketch.constraints.map(k => { if (k.id !== id) return k; const n = { ...k } as Dim; if (p.expr) n.expr = p.expr; else delete n.expr; return n }) }
  // Maße, die auf dieses Maß verweisen, folgen
  const r = applyParams({ ...board, sketches: { ...board.sketches, [layer]: withExpr } })
  return r.ok && crossings(r.board.sketches![layer]) > crossings(s) ? { board, ok: false, why: `Mit ${fmt(p.v)} würde sich die Kontur selbst kreuzen. Maß oder Radien anpassen.` } : r
}

/** Wo wird ein Name verwendet? (Parameter und Maße aller Skizzen) */
export function usages(board: Board, name: string): string[] {
  const out: string[] = []
  for (const p of board.params ?? []) if (refsOf(p.expr).includes(name)) out.push(p.name)
  for (const [, s] of Object.entries(board.sketches ?? {})) for (const c of s.constraints) if (isDim(c) && c.expr && refsOf(c.expr).includes(name)) out.push(dimName(c))
  return out
}
const renameIn = (expr: string, from: string, to: string) => expr.replace(new RegExp(`(?<![\\wäöüÄÖÜß.])${from}(?![\\wäöüÄÖÜß(])`, 'g'), to)

/**
 * Parameter anlegen (index = -1) oder ändern. Umbenennen zieht alle Formeln mit. Danach werden alle Maße neu
 * gerechnet – geht das nicht, bleibt alles beim Alten.
 */
export function setParam(board: Board, index: number, p: Param): ParamResult {
  const params = [...(board.params ?? [])]
  const name = p.name.trim(), expr = p.expr.trim()
  const np = nameProblem(name, params, index >= 0 ? index : undefined); if (np) return { board, ok: false, why: np }
  if (!expr) return { board, ok: false, why: 'Wert oder Formel eintragen.' }
  let b = board
  if (index >= 0) {
    const old = params[index].name
    params[index] = { ...params[index], name, expr, ...(p.note !== undefined ? { note: p.note } : {}) }
    if (old !== name) {
      for (let k = 0; k < params.length; k++) params[k] = { ...params[k], expr: renameIn(params[k].expr, old, name) }
      const sketches: Record<string, Sketch> = {}
      for (const [l, s] of Object.entries(board.sketches ?? {})) sketches[l] = { ...s, constraints: s.constraints.map(c => isDim(c) && c.expr ? { ...c, expr: renameIn(c.expr, old, name) } as SkConstraint : c) }
      b = { ...b, sketches }
    }
  } else params.push({ name, expr, ...(p.note ? { note: p.note } : {}) })
  const { errors } = paramValues(params)
  const err = errors.get(name) ?? [...errors.values()][0]
  if (err) return { board, ok: false, why: `${name}: ${err}` }
  const r = applyParams({ ...b, params })
  return r.ok ? r : { board, ok: false, why: r.why }
}

export function deleteParam(board: Board, index: number): ParamResult {
  const p = board.params?.[index]; if (!p) return { board, ok: false }
  const u = usages(board, p.name)
  if (u.length) return { board, ok: false, why: `„${p.name}" wird noch verwendet: ${u.join(', ')}.` }
  return { board: { ...board, params: board.params!.filter((_, i) => i !== index) }, ok: true }
}

/** R ↔ Ø umschalten; eine Formel wird passend halbiert/verdoppelt */
export function toggleShowExpr(c: Dim): Dim {
  if (c.t !== 'radius') return c
  const show = c.show === 'd' ? 'r' : 'd'
  const expr = c.expr ? (show === 'r' ? `(${c.expr})/2` : `(${c.expr})*2`) : undefined
  return { ...c, show, ...(expr ? { expr } : {}) }
}
