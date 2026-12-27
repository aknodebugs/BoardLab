// Macht aus dem Syntaxbaum eines Sketches ein ausführbares Programm – ohne eval und ohne new Function.
// Jede Anweisung wird zu einem Schritt (Op): einer fest eingebauten Rechenfunktion, die nur die Variablenplätze des
// Sketches kennt und die Nummer des nächsten Schritts liefert. Das Laufzeitsystem (runtime.ts) führt Schritt für Schritt
// aus und kann nach jedem Schritt anhalten: für delay(), Pin-Abfragen, Interrupts und als Bremse bei Endlosschleifen.
//
// Gerechnet wird mit den Ganzzahlregeln von C für den jeweiligen Controller: Breite von int, Überlauf, vorzeichenlose
// Zahlen, abgeschnittene Division. Aufrufe eigener Funktionen werden aus Ausdrücken herausgezogen und vorher ausgeführt.
import { preprocess, SketchError } from './lexer'
import { parse, type Expr, type FnDecl, type Param, type Stmt, type TN, type VarDecl } from './parser'
import type { Target } from './target'
import { API, constants, cstr, deref, div0, dtostrf, format, intText, join, libAnswer, litPtr, maxText, MISSING, nul, oob, poke, printFloat, Ptr, putStr, STR, STR_MOD, type Api, type PArg, type Rt } from './api'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Ev = (f: any[]) => any
export type Op = (f: any[]) => number
type Int = { k: 'int'; b: 8 | 16 | 32 | 64; u: boolean; ch?: boolean; bool?: boolean }
type Flt = { k: 'flt'; b: 32 | 64 }
export type Ty = Int | Flt | { k: 'void' } | { k: 'str' } | { k: 'ptr'; of: Ty; c?: boolean /* das Ziel ist const */ } | { k: 'arr'; of: Ty; n: number } | { k: 'st'; s: Struct } | { k: 'fn'; ret: Ty; ps: Ty[] } | { k: 'lib'; n: string } | { k: 'ref'; of: Ty; c: boolean } | { k: 'auto' }
interface Struct { n: string; fields: ({ n: string; t: Ty; init?: Expr; line: number; mut?: boolean } & Fixed)[]; fns: Map<string, Fn[]>; ctors: Fn[] }
export class Fn {
  code: Op[] = []; lines: number[] = []; tmpl: any[] = []
  constructor(public n: string, public ret: Ty, public ps: { n: string; t: Ty; def?: Expr }[], public decl: FnDecl, public cls?: Struct) {}
}
/** Ort eines veränderbaren Wertes. */
type Lv = { k: 'loc'; s: number } | { k: 'glo'; s: number } | { k: 'fld'; m: Ev; i: number } | { k: 'elt'; m: Ev; x: Ev } | { k: 'ptr'; p: Ev; x?: Ev } | { k: 'gs'; get: Ev; set: (f: any[], v: any) => void }
/** Schreibschutz (const): ro = der Wert selbst, pro = das, worauf der Zeiger zeigt */
interface Fixed { ro?: boolean; pro?: boolean }
/** Übersetzter Ausdruck: Typ, Rechenfunktion, bei Festwerten der Wert, bei Variablen der Ort. */
interface X extends Fixed { t: Ty; ev: Ev; c?: any; lv?: Lv; lit?: string; nul?: boolean; idle?: boolean /* Wirkung schon in eigenen Schritten erledigt */ }
type Sym = { k: 'var'; t: Ty; slot: number; glo: boolean; c?: any } & Fixed | { k: 'con'; t: Ty; c: any } | { k: 'fn'; fs: Fn[] }
interface Label { pc: number }
interface Ctx { fn: Fn; scopes: Map<string, Sym>[]; n: number; mk: ((next: number) => Op)[]; lines: number[]; brk: Label[]; cnt: Label[]; outer?: Ctx; auto?: Ty; /** Byte lokaler Variablen: gerade offen und am Höchststand */ mem: number; peak: number }
export interface Program { errors: string[]; warnings: string[]; functions: string[]; libs: string[]; init?: Fn; setup?: Fn; loop?: Fn }

const VOID: Ty = { k: 'void' }, STRING: Ty = { k: 'str' }, F32: Flt = { k: 'flt', b: 32 }, FN0: Ty = { k: 'fn', ret: VOID, ps: [] }
const int = (b: Int['b'], u = false): Int => ({ k: 'int', b, u })
const U8 = int(8, true), I32 = int(32), U32 = int(32, true), BOOL: Int = { k: 'int', b: 8, u: true, bool: true }
const lib = (n: string): Ty => ({ k: 'lib', n })
const MAX_CELLS = 300_000 // größter Speicher des Sketches in Werten, mehr hat kein unterstützter Controller

const same = (a: Ty, b: Ty): boolean => a.k === b.k && (a.k === 'int' ? a.b === (b as Int).b && a.u === (b as Int).u && !a.bool === !(b as Int).bool : a.k === 'flt' ? a.b === (b as Flt).b
  : a.k === 'ptr' ? same(a.of, (b as typeof a).of) : a.k === 'arr' ? a.n === (b as typeof a).n && same(a.of, (b as typeof a).of) : a.k === 'st' ? a.s === (b as typeof a).s
    : a.k === 'fn' ? a.ps.length === (b as typeof a).ps.length && same(a.ret, (b as typeof a).ret) && a.ps.every((p, i) => same(p, (b as typeof a).ps[i])) : a.k === 'ref' ? same(a.of, (b as typeof a).of) : true)
const show = (t: Ty): string => t.k === 'int' ? t.bool ? 'bool' : t.ch ? 'char' : `${t.u ? 'unsigned ' : ''}int (${t.b} Bit)` : t.k === 'flt' ? t.b === 32 ? 'float' : 'double' : t.k === 'str' ? 'String' : t.k === 'ptr' ? `${show(t.of)}*` : t.k === 'arr' ? `Feld aus ${show(t.of)}` : t.k === 'st' ? t.s.n : t.k === 'fn' ? 'Funktion' : t.k === 'lib' ? t.n || 'Bibliothekswert' : t.k === 'ref' ? show(t.of) : t.k
const frozen = (t: TN): boolean => t.k === 'name' || t.k === 'ptr' ? !!t.c : t.k === 'fn' ? false : frozen(t.of)
const behind = (t: TN): boolean => t.k === 'ptr' ? frozen(t.of) : t.k === 'arr' || t.k === 'ref' ? behind(t.of) : false
const isChar = (t: Ty): t is Int => t.k === 'int' && t.b === 8 && !t.bool

// ---------- Ganzzahlen ----------
const norm = (v: bigint): number | bigint => v >= -9007199254740991n && v <= 9007199254740991n ? Number(v) : v
const wrap64 = (u: boolean) => (v: number | bigint) => typeof v === 'number' && Number.isSafeInteger(v) && (!u || v >= 0) ? v : norm(u ? BigInt.asUintN(64, BigInt(v)) : BigInt.asIntN(64, BigInt(v)))
const low = (v: number | bigint): number => typeof v === 'bigint' ? Number(BigInt.asIntN(32, v)) : v
/** Auf den Wertebereich eines Ganzzahltyps bringen (Überlauf wie in C). */
function wrapper(t: Int): (v: any) => any {
  if (t.bool) return v => v ? 1 : 0
  if (t.b === 64) return wrap64(t.u)
  if (t.b === 32) return t.u ? v => low(v) >>> 0 : v => low(v) | 0
  return t.b === 16 ? t.u ? v => low(v) & 65535 : v => low(v) << 16 >> 16 : t.u ? v => low(v) & 255 : v => low(v) << 24 >> 24
}
const big = (op: string, u: boolean): (a: any, b: any) => any => {
  const w = wrap64(u), B = BigInt
  switch (op) {
    case '+': return (a, b) => { const r = typeof a === 'number' && typeof b === 'number' ? a + b : NaN; return w(Number.isSafeInteger(r) ? r : B(a) + B(b)) }
    case '-': return (a, b) => { const r = typeof a === 'number' && typeof b === 'number' ? a - b : NaN; return w(Number.isSafeInteger(r) ? r : B(a) - B(b)) }
    case '*': return (a, b) => { const r = typeof a === 'number' && typeof b === 'number' ? a * b : NaN; return w(Number.isSafeInteger(r) ? r : B(a) * B(b)) }
    case '/': return (a, b) => { if (b == 0) throw div0(); return w(typeof a === 'number' && typeof b === 'number' ? Math.trunc(a / b) || 0 : B(a) / B(b)) } // eslint-disable-line eqeqeq
    case '%': return (a, b) => { if (b == 0) throw div0(); return w(typeof a === 'number' && typeof b === 'number' ? a % b || 0 : B(a) % B(b)) } // eslint-disable-line eqeqeq
    case '&': return (a, b) => w(B(a) & B(b)); case '|': return (a, b) => w(B(a) | B(b)); case '^': return (a, b) => w(B(a) ^ B(b))
    case '<<': return (a, b) => w(B(a) << B(Number(b) & 63)); default: return (a, b) => w(B(a) >> B(Number(b) & 63))
  }
}
function intOp(op: string, t: Int, A: Ev, B: Ev, k?: any): Ev {
  if (t.b === 64) { const g = big(op, t.u); return f => g(A(f), B(f)) }
  if (t.b < 32) { const w = wrapper(t), g = intOp(op, I32, A, B, k); return f => w(g(f)) }
  const u = t.u
  if (k !== undefined) switch (op) {
    case '+': return u ? f => A(f) + k >>> 0 : f => A(f) + k | 0
    case '-': return u ? f => A(f) - k >>> 0 : f => A(f) - k | 0
    case '*': return u ? f => Math.imul(A(f), k) >>> 0 : f => Math.imul(A(f), k)
    case '/': if (k !== 0) return u ? f => A(f) / k >>> 0 : f => A(f) / k | 0; break
    case '%': if (k !== 0) return u ? f => A(f) % k : f => A(f) % k | 0; break
    case '&': return u ? f => (A(f) & k) >>> 0 : f => A(f) & k
    case '<<': return u ? f => A(f) << k >>> 0 : f => A(f) << k
    case '>>': return u ? f => A(f) >>> k : f => A(f) >> k
  }
  switch (op) {
    case '+': return u ? f => A(f) + B(f) >>> 0 : f => A(f) + B(f) | 0
    case '-': return u ? f => A(f) - B(f) >>> 0 : f => A(f) - B(f) | 0
    case '*': return u ? f => Math.imul(A(f), B(f)) >>> 0 : f => Math.imul(A(f), B(f))
    case '/': return u ? f => { const a = A(f), b = B(f); if (b === 0) throw div0(); return a / b >>> 0 } : f => { const a = A(f), b = B(f); if (b === 0) throw div0(); return a / b | 0 }
    case '%': return u ? f => { const a = A(f), b = B(f); if (b === 0) throw div0(); return a % b } : f => { const a = A(f), b = B(f); if (b === 0) throw div0(); return a % b | 0 }
    case '&': return u ? f => (A(f) & B(f)) >>> 0 : f => A(f) & B(f)
    case '|': return u ? f => (A(f) | B(f)) >>> 0 : f => A(f) | B(f)
    case '^': return u ? f => (A(f) ^ B(f)) >>> 0 : f => A(f) ^ B(f)
    case '<<': return u ? f => A(f) << B(f) >>> 0 : f => A(f) << B(f)
    default: return u ? f => A(f) >>> B(f) : f => A(f) >> B(f)
  }
}
function fltOp(op: string, t: Flt, A: Ev, B: Ev): Ev {
  const r = Math.fround
  switch (op) {
    case '+': return t.b === 32 ? f => r(A(f) + B(f)) : f => A(f) + B(f)
    case '-': return t.b === 32 ? f => r(A(f) - B(f)) : f => A(f) - B(f)
    case '*': return t.b === 32 ? f => r(A(f) * B(f)) : f => A(f) * B(f)
    default: return t.b === 32 ? f => r(A(f) / B(f)) : f => A(f) / B(f)
  }
}
function cmpOp(op: string, A: Ev, B: Ev, k?: any): Ev {
  if (typeof k === 'number') switch (op) {
    case '<': return f => A(f) < k ? 1 : 0; case '>': return f => A(f) > k ? 1 : 0; case '<=': return f => A(f) <= k ? 1 : 0
    case '>=': return f => A(f) >= k ? 1 : 0; case '==': return f => A(f) === k ? 1 : 0; default: return f => A(f) !== k ? 1 : 0
  }
  switch (op) {
    case '<': return f => A(f) < B(f) ? 1 : 0; case '>': return f => A(f) > B(f) ? 1 : 0; case '<=': return f => A(f) <= B(f) ? 1 : 0
    case '>=': return f => A(f) >= B(f) ? 1 : 0; case '==': return f => A(f) === B(f) ? 1 : 0; default: return f => A(f) !== B(f) ? 1 : 0
  }
}

/** Felder und Strukturen haben Wert-Semantik: beim Zuweisen kopieren, Zeiger auf das Ziel bleiben gültig. */
const clone = (v: any): any => Array.isArray(v) ? v.map(clone) : v
function copyInto(to: any[], from: any[]): any[] { for (let i = 0; i < to.length; i++) if (Array.isArray(from[i])) copyInto(to[i], from[i]); else to[i] = from[i]; return to }
const samePtr = (a: any, b: any) => a === b || a instanceof Ptr && b instanceof Ptr && (a.m === b.m && a.i === b.i || Array.isArray(a.m[a.i]) && a.m[a.i] === b.m[b.i]) ? 1 : 0

function load(l: Extract<Lv, { k: 'elt' | 'ptr' }>): Ev {
  switch (l.k) {
    case 'elt': { const { m, x } = l; return f => { const a = m(f), i = x(f); if (!(i >= 0 && i < a.length)) throw oob(i, a.length); return a[i] } }
    case 'ptr': { const { p, x } = l; return x ? f => deref(p(f), x(f)) : f => deref(p(f)) }
  }
}

export function compile(source: string, target: Target, rt: Rt): Program {
  const out: Program = { errors: [], warnings: [], functions: [], libs: [] }
  const err = (line: number, text: string) => { const s = `Zeile ${line}: ${text}`; if (out.errors.length < 8 && !out.errors.includes(s)) out.errors.push(s) }
  try { build() } catch (e) {
    if (e instanceof SketchError) err(e.line, e.text)
    else out.errors.push(e instanceof RangeError ? 'Der Sketch ist zu tief verschachtelt.' : `Der Sketch ließ sich nicht übersetzen (interner Fehler: ${(e as Error).message}).`)
  }
  return out

  function build() {
    const INT = int(target.int), UINT = int(target.int, true), F64: Flt = { k: 'flt', b: target.dbl }, CHAR: Int = { k: 'int', b: 8, u: target.charU, ch: true }
    const PCHAR: Ty = { k: 'ptr', of: CHAR }
    const BASE = new Map<string, Ty>(Object.entries({ void: VOID, bool: BOOL, char: CHAR, float: F32, double: F64, String: STRING, auto: { k: 'auto' } as Ty, int: INT, uint: UINT, long: I32, ulong: U32, llong: int(64), ullong: int(64, true),
      int8: int(8), uint8: U8, int16: int(16), uint16: int(16, true), int32: I32, uint32: U32, int64: int(64), uint64: int(64, true) }))
    const CODE = new Map<string, Ty>(Object.entries({ v: VOID, i: INT, u: UINT, l: I32, L: U32, q: int(64), w: int(16, true), b: BOOL, B: U8, c: CHAR, d: F64, f: F32, s: STRING, P: PCHAR }))
    const consts = new Map(Object.entries(constants(target)))
    const { toks, libs } = preprocess(source, target)
    out.libs = libs
    const quiet = /^(?:(?:Arduino|stdint|stdio|stdlib|string|math|cmath|cstdint|cstdio|cstring|stdbool|stddef|limits|float|ctype|inttypes|algorithm|HardwareSerial|Print|WString)$|avr\/|driver\/|esp_|esp32|soc\/|freertos\/|rom\/|pgmspace)/
    const stubs = libs.filter(l => !quiet.test(l)), lenient = stubs.length > 0
    if (stubs.length) out.warnings.push(`Bibliotheken ohne Funktion in der Simulation: ${stubs.join(', ')}. Ihre Aufrufe werden übersprungen, ihre Rückruf-Funktionen nie aufgerufen (WLAN gilt als verbunden).`)
    const tops = parse(toks)

    const G: any[] = []                                   // Speicher der globalen Variablen
    const zero: [number, () => any][] = []                // Startwerte vor den Initialisierungen
    const glob = new Map<string, Sym>(), types = new Map<string, Ty>()
    let unknown = new Set<string>(), hinted = new Set<string>()
    const methods = new Set<string>()
    let cells = 0, line = 1, ctx!: Ctx
    /** Byte im Arbeitsspeicher: globale Variablen, dazu die Funktion mit den meisten lokalen */
    let bytes = 0, deep = 0, deepIn = ''
    // Mit „new" belegter Speicher (in Werten), je Speicherstück für „delete"
    let used = 0
    const heap = new WeakMap<any[], number>()
    /** Mit typedef angelegte Namen, wie sie im Quelltext stehen: Ein const darin gilt auch dort, wo nur der Name steht */
    const named = new Map<string, TN>()
    const plainT = (t: TN): TN => {
      if (t.k !== 'name') return t.k === 'fn' ? t : { ...t, of: plainT(t.of) }
      const d = named.get(t.n); return !d ? t : t.c && (d.k === 'name' || d.k === 'ptr') ? { ...d, c: true } : d
    }
    /** Geht unterwegs ein const verloren? Auch weiter hinten: Zeiger auf Zeiger, Feld aus Zeigern. */
    const loses = (from: Ty, to: Ty | undefined, pro?: boolean): boolean => from.k === 'ptr' && ((pro ?? !!from.c) && !(to?.k === 'ptr' && to.c) || to?.k === 'ptr' && loses(from.of, to.of))
    const fixedOf = (t: TN, ty: Ty): Fixed => { if (ty.k === 'lib') return {}; const p = plainT(t); return { ro: frozen(p), pro: behind(p) } }
    /** Ein Zeiger auf Festes (const) darf nicht dorthin, wo durch ihn geschrieben werden kann. Beim ATmega übersetzt die Arduino-Umgebung das trotzdem (-fpermissive). */
    const noWrite = (x: X, what: string, to?: Ty) => {
      const y = decay(x), was = to?.k === 'ref' ? to.of : to
      if (y.t.k !== 'ptr' || was && was.k !== 'ptr' || !loses(y.t, was, y.pro)) return
      const t = `${what} könnte die Konstante (const) ändern, auf die der Zeiger zeigt.`
      if (target.id !== 'avr') fail(t + ' Hier muss eine veränderbare Variable stehen, oder der Zeiger wird als const angelegt.')
      const w = `Zeile ${line}: ${t}`; if (!out.warnings.includes(w)) out.warnings.push(w)
    }
    const fail = (text: string, at = line): never => { throw new SketchError(at, text) }
    const guard = (at: number, g: () => void) => { try { g() } catch (e) { if (!(e instanceof SketchError)) throw e; err(e.line || at, e.text) } }

    // ---------- Typen ----------
    /** Name ohne Gegenstück: aus Bibliothek oder Controller-Kern (dann Attrappe mit Hinweis) oder Tippfehler (dann Fehler). */
    function missing(n: string, what: string): Ty {
      const m = MISSING.find(([re]) => re.test(n))
      if (m?.[1].startsWith('!')) fail(`„${n}": ${m[1].slice(1)}`)
      if (m) { if (!hinted.has(m[1])) { hinted.add(m[1]); out.warnings.push(`„${n}" (Zeile ${line}): ${m[1]}`) } return lib(n) }
      if (!lenient) fail(`${what} „${n}" ist nicht bekannt – Tippfehler, oder fehlt ein #include?`)
      if (what !== 'Der Typ' && !/^(WiFi|Wire\d?|SPI|EEPROM|ArduinoOTA|MDNS|FastLED|Update|HTTP)/.test(n) && !libs.includes(n)) unknown.add(n)
      return lib(n)
    }
    function resolve(t: TN): Ty {
      switch (t.k) {
        case 'name': { const n = t.n, r = types.get(n) ?? BASE.get(n) ?? (n.includes('::') ? types.get(n.split('::').pop()!) : undefined); if (r) return r; line = t.line; return missing(n, 'Der Typ') }
        case 'ptr': { const of = resolve(t.of); return of.k === 'lib' || of.k === 'fn' ? of : { k: 'ptr', of, c: frozen(plainT(t.of)) } }
        case 'ref': { const of = resolve(t.of); return of.k === 'lib' || of.k === 'ref' ? of : { k: 'ref', of, c: frozen(t.of) } }
        case 'arr': {
          const of = resolve(t.of); if (of.k === 'void' || of.k === 'ref') fail('So ein Feld gibt es nicht.')
          if (!t.n) return { k: 'arr', of, n: -1 }
          const x = pure(() => expr(t.n!)); if (typeof x?.c !== 'number' || x.t.k !== 'int') return fail('Die Feldgröße muss schon beim Übersetzen feststehen (Zahl, const oder #define).', t.n.line)
          if (x.c < 0 || x.c > MAX_CELLS) fail(`Ein Feld mit ${x.c} Plätzen passt in keinen Controller.`, t.n.line)
          return { k: 'arr', of, n: x.c }
        }
        default: return { k: 'fn', ret: resolve(t.ret), ps: t.ps.map(p => resolve(p.t)) }
      }
    }
    const count = (t: Ty): number => t.k === 'arr' ? Math.max(1, t.n) * count(t.of) : t.k === 'st' ? t.s.fields.reduce((s, f) => s + count(f.t), 1) : 1
    /** Speicher für „new" anfordern, bevor er angelegt wird: Zusammen mit den globalen Variablen gilt die Grenze des Controllers. */
    const claim = (n: number) => { if (n > MAX_CELLS) throw new Error(`„new" mit ${n} Plätzen – so viel Speicher hat der Controller nicht.`); if (used + cells + n > MAX_CELLS) throw new Error(`Mit „new" ist zu viel Speicher belegt (über ${MAX_CELLS} Werte) – fehlt ein „delete"? So viel Speicher hat der Controller nicht.`) }
    const keep = (q: Ptr, n: number): Ptr => { used += n; heap.set(q.m, n); return q }
    const release = (q: any) => { const n = q instanceof Ptr ? heap.get(q.m) : undefined; if (n) { used -= n; heap.delete(q.m) } }
    /** Bytes wie auf dem Controller (Ausrichtung auf 4 Byte bei 32 Bit, dicht gepackt beim AVR). */
    function sizeOf(t: Ty): number {
      const P = target.int === 16 ? 2 : 4
      switch (t.k) {
        case 'int': return t.b / 8; case 'flt': return t.b / 8; case 'ptr': case 'fn': case 'ref': return P; case 'str': return P === 2 ? 6 : 16
        case 'arr': return Math.max(0, t.n) * sizeOf(t.of)
        case 'st': { let o = 0; const al = align(t); for (const f of t.s.fields) { const a = align(f.t); o = Math.ceil(o / a) * a + sizeOf(f.t) } return Math.max(1, Math.ceil(o / al) * al) }
        default: return 1
      }
    }
    const align = (t: Ty): number => target.int === 16 ? 1 : t.k === 'arr' ? align(t.of) : t.k === 'st' ? Math.max(1, ...t.s.fields.map(f => align(f.t))) : t.k === 'str' ? 4 : sizeOf(t)
    /** Frischer Wert eines Typs. */
    function fresh(t: Ty): () => any {
      if (t.k === 'arr') { const n = t.n, g = fresh(t.of); return t.of.k === 'arr' || t.of.k === 'st' ? () => Array.from({ length: n }, g) : () => new Array(n).fill(g()) }
      if (t.k === 'st') { const fs = t.s.fields.map(f => f.init ? pureVal(f.init, f.t, f.line) : fresh(f.t)); return () => fs.map(g => g([])) }
      if (t.k === 'ptr' || t.k === 'fn' || t.k === 'ref') return () => null
      return t.k === 'str' ? () => '' : () => 0
    }
    const pureVal = (e: Expr, t: Ty, at: number): Ev => { const n = ctx.mk.length, x = valueOf(e, t); if (ctx.mk.length > n) fail('Der Startwert eines Feldes darf keine eigene Funktion aufrufen.', at); return x.ev }
    const needsCtor = (t: Ty): boolean => t.k === 'arr' ? needsCtor(t.of) : t.k === 'st' && (t.s.ctors.length > 0 || t.s.fields.some(f => !f.init && needsCtor(f.t)))

    // ---------- Schritte ----------
    const emit = (mk: (next: number) => Op) => { ctx.mk.push(mk); ctx.lines.push(line) }
    const run = (ev: Ev) => emit(n => f => { ev(f); return n })
    const label = (): Label => ({ pc: -1 }), place = (l: Label) => { l.pc = ctx.mk.length }
    const jump = (l: Label) => emit(() => { const t = l.pc; return () => t })
    const branch = (c: Ev, yes: Label, no: Label) => emit(() => { const a = yes.pc, b = no.pc; return f => c(f) ? a : b })
    const tmp = () => ctx.n++
    const setLoc = (s: number, ev: Ev) => run(f => { f[s] = ev(f) })
    /** Ausdruck übersetzen, der keine eigenen Schritte erzeugen darf; sonst undefined. */
    function pure(g: () => X): X | undefined { const n = ctx.mk.length, x = g(); if (ctx.mk.length === n) return x; ctx.mk.length = n; ctx.lines.length = n; return undefined }

    // ---------- Umwandlungen ----------
    const con = (t: Ty, c: any): X => ({ t, ev: () => c, c })
    const fold = (x: X, ...from: X[]): X => { if (from.every(y => y.c !== undefined)) try { return con(x.t, x.ev([])) } catch { /* 1 / 0 in einem nie benutzten Zweig: erst beim Ausführen melden */ } return x }
    const decay = (x: X): X => { if (x.t.k !== 'arr') return x; const ev = x.ev; return { t: { k: 'ptr', of: x.t.of, c: !!x.ro }, pro: !!x.ro, ev: f => { const a = ev(f); return new Ptr(a, 0, 0, a.length) } } }
    const libNum = (v: any) => typeof v === 'number' ? v : 0
    /** Wert als Text, so wie String(x) oder „+" ihn schreibt. */
    function text(x: X): Ev {
      const { t, ev } = x
      if (x.lit !== undefined) { const s = x.lit; return () => s }
      if (t.k === 'str') return ev
      if (t.k === 'int') return t.ch ? f => String.fromCharCode(ev(f) & 255) : f => String(ev(f))
      if (t.k === 'flt') return f => dtostrf(ev(f), 4, 2, target)
      if (t.k === 'ptr' && isChar(t.of)) return f => cstr(ev(f))
      if (t.k === 'arr') return text(decay(x))
      if (t.k === 'lib') return f => { const v = ev(f); return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '' }
      return fail(`${show(t)} lässt sich nicht als Text verwenden.`)
    }
    function truth(x: X): X {
      const { t, ev } = x
      if (t.k === 'int' || t.k === 'flt') return t.k === 'int' && t.bool ? x : fold({ t: BOOL, ev: f => ev(f) ? 1 : 0 }, x) // NaN zählt in C als wahr, kommt hier praktisch nicht vor
      if (t.k === 'ptr' || t.k === 'fn') return { t: BOOL, ev: f => ev(f) !== null ? 1 : 0 }
      if (t.k === 'arr') return con(BOOL, 1)
      if (t.k === 'lib') return { t: BOOL, ev: f => ev(f) ? 1 : 0 }
      return fail(`${show(t)} ist keine Bedingung – hier wird wahr oder falsch gebraucht${t.k === 'str' ? ' (z. B. text.length() > 0)' : ''}.`)
    }
    function conv(x: X, to: Ty, cast = false): X {
      const { t, ev } = x
      if (to.k === 'ref') return conv(x, to.of, cast)
      if (to.k === 'auto') return decay(x)
      if (to.k === 'lib') return { t: to, ev: f => { const v = ev(f); return typeof v === 'string' || typeof v === 'number' ? v : 0 } }
      if (to.k === 'void') return { t: VOID, ev: f => { ev(f); return 0 } }
      if (t.k === 'void') return fail('Diese Funktion liefert keinen Wert (void).')
      if (to.k === 'int') {
        if (to.bool) return truth(x)
        if (t.k === 'int') {
          if (same(t, to)) return x.t === to ? x : { ...x, t: to }
          if (t.bool || t.b < to.b && (t.u || !to.u)) return x.c !== undefined ? con(to, x.c) : { t: to, ev }
          const w = wrapper(to); return fold({ t: to, ev: f => w(ev(f)) }, x)
        }
        if (t.k === 'flt') { // zu große Kommazahlen bleiben am Rand des Wertebereichs stehen, wie es die Übersetzer für ESP32 und ATmega rechnen
          const w = wrapper(to), wide = to.b === 64, hi = wide ? to.u ? 2 ** 64 : 2 ** 63 : to.u && to.b === 32 ? 4294967295 : 2147483647, lo = wide ? -(2 ** 63) : -2147483648
          const top = wide ? w(to.u ? 18446744073709551615n : 9223372036854775807n) : w(hi)
          return fold({ t: to, ev: f => { const v = ev(f); return v >= hi ? top : v <= lo ? w(lo) : v === v ? w(Math.trunc(v)) : 0 } }, x)
        }
        if (t.k === 'lib') { const w = wrapper(to); return { t: to, ev: f => w(Math.trunc(libNum(ev(f)))) } }
        if (cast && (t.k === 'ptr' || t.k === 'arr')) { const p = decay(x).ev, w = wrapper(to); return { t: to, ev: f => { const q = p(f); return q instanceof Ptr ? w(0x3ffb0000 + q.i) : 0 } } } // Adresse nur zum Anzeigen, frei gewählt
        if (t.k === 'ptr' || t.k === 'arr') return fail(`Ein ${isChar(t.of) ? 'Text' : 'Zeiger'} ist keine Zahl${isChar(t.of) ? ' – zum Umwandeln atoi() verwenden, für ein einzelnes Zeichen einfache Hochkommas' : ''}.`)
        return fail(`${show(t)} lässt sich nicht in eine Ganzzahl umwandeln${t.k === 'str' ? ' (dafür .toInt())' : ''}.`)
      }
      if (to.k === 'flt') {
        if (t.k === 'flt') return t.b === to.b ? x : to.b === 32 ? fold({ t: to, ev: f => Math.fround(ev(f)) }, x) : x.c !== undefined ? con(to, x.c) : { t: to, ev }
        if (t.k === 'int') return to.b === 32 ? fold({ t: to, ev: f => Math.fround(Number(ev(f))) }, x) : t.b === 64 ? fold({ t: to, ev: f => Number(ev(f)) }, x) : x.c !== undefined ? con(to, x.c) : { t: to, ev }
        if (t.k === 'lib') return { t: to, ev: f => libNum(ev(f)) }
        return fail(`${show(t)} lässt sich nicht in eine Kommazahl umwandeln${t.k === 'str' ? ' (dafür .toFloat())' : ''}.`)
      }
      if (to.k === 'str') return t.k === 'str' ? x : { t: STRING, ev: text(x) }
      if (to.k === 'ptr') {
        const y = decay(x)
        if (x.nul || x.t.k === 'int' && x.c === 0) return { t: to, ev: () => null, nul: true }
        if (y.t.k === 'lib') { const v = y.ev; return { t: to, ev: isChar(to.of) ? f => { const s = v(f); return litPtr(typeof s === 'string' ? s : '') } : () => null } }
        if (y.t.k === 'ptr') {
          const a = y.t.of, b = to.of
          if (same(a, b) || b.k === 'void' || a.k === 'void' || a.k === 'int' && b.k === 'int' && a.b === b.b) return { ...y, t: to, pro: y.pro ?? !!y.t.c }
          return fail(`Zeiger auf ${show(a)} als Zeiger auf ${show(b)} zu lesen wird in der Simulation nicht unterstützt.`)
        }
        return fail(`${show(t)} ist kein Zeiger${t.k === 'str' ? ' (dafür .c_str())' : ''}.`)
      }
      if (to.k === 'fn') {
        if (x.nul || t.k === 'lib' || t.k === 'int' && x.c === 0) return { t: to, ev: () => null }
        if (t.k === 'fn') { if (t.ps.length !== to.ps.length || !t.ps.every((p, i) => same(p, to.ps[i]))) fail('Die Funktion hat andere Parameter, als hier gebraucht werden.')
          // Über den Funktionszeiger käme sonst ein Zeiger auf const in eine Funktion, die ihn ohne const nimmt
          to.ps.forEach((p, i) => noWrite({ t: p, ev: x.ev }, `Der ${i + 1}. Parameter der Funktion`, t.ps[i])); noWrite({ t: t.ret, ev: x.ev }, 'Der Rückgabewert der Funktion', to.ret)
          return { ...x, t: to } }
        return fail('Hier wird der Name einer Funktion gebraucht (ohne Klammern dahinter).')
      }
      if (to.k === 'st') {
        if (t.k === 'st' && t.s === to.s) return x
        if (t.k !== 'lib' && to.s.ctors.some(c => c.ps.length >= 1 && c.ps.slice(1).every(p => p.def))) return make(to.s, [boxed(x)], false)
      }
      if (to.k === 'arr' && t.k === 'lib') return { t: to, ev: fresh(to) }
      return same(t, to) ? x : fail(`${show(t)} passt nicht zu ${show(to)}.`)
    }
    const boxed = (x: X): Expr => ({ k: 'x', x, line } as unknown as Expr) // fertig übersetzter Wert als Teil eines Ausdrucks
    /** Kopie für einen neuen Speicherplatz. */
    const own = (x: X): Ev => x.t.k === 'st' || x.t.k === 'arr' ? f => clone(x.ev(f)) : x.ev
    /** Ausdruck oder Startwerte { … } als Wert eines Typs. */
    function valueOf(e: Expr, t: Ty, what = 'Diese Zuweisung'): X {
      if (e.k !== 'init') { if (t.k === 'arr' && isChar(t.of) && e.k === 'str') return { t, ev: chars(e.s, t.n, e.line) } ; const x = expr(e); line = e.line; if (t.k === 'ptr') noWrite(x, what, t); return conv(x, t) }
      line = e.line
      if (t.k === 'st') return t.s.ctors.length ? make(t.s, e.items.map(i => i.v), true) : { t, ev: aggregate(t, e) }
      if (t.k === 'arr') return { t, ev: aggregate(t, e) }
      if (t.k === 'lib') { for (const i of e.items) run(valueOf(i.v, lib('')).ev); return con(t, 0) }
      if (e.items.length > 1) fail('Hier passt nur ein einzelner Wert.')
      return e.items.length ? valueOf(e.items[0].v, t, what) : { t, ev: fresh(t) }
    }
    const chars = (s: string, n: number, at: number): Ev => { if (s.length > n) fail(`Der Text braucht ${s.length + 1} Plätze (mit Nullbyte), das Feld hat ${n}.`, at); return () => { const a = new Array(n).fill(0); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 255; return a } }
    /** Startwerte { … } auf Felder und Strukturen verteilen, auch ohne innere Klammern. */
    function aggregate(t: Ty, e: Extract<Expr, { k: 'init' }>): Ev {
      const items = e.items.map(i => ({ ...i, x: undefined as X | undefined }))
      let p = 0
      const take = (t: Ty): Ev => {
        const it = items[p]
        if (!it) return fresh(t)
        if (it.v.k === 'init') { p++; return own(valueOf(it.v, t)) }
        if (t.k === 'arr' && !(isChar(t.of) && it.v.k === 'str') || t.k === 'st' && !t.s.ctors.length) {
          it.x ??= expr(it.v)
          if (!same(it.x.t, t)) return fill(t)
        }
        p++
        if (it.x && t.k === 'ptr') noWrite(it.x, 'Dieser Startwert', t)
        return it.x ? own(conv(it.x, t)) : own(valueOf(it.v, t, 'Dieser Startwert'))
      }
      const fill = (t: Ty): Ev => {
        if (t.k === 'arr') { const es: Ev[] = [], n = t.n; while (es.length < n && p < items.length) es.push(take(t.of)); const rest = fresh(t.of); return f => { const a = es.map(g => g(f)); while (a.length < n) a.push(rest()); return a } }
        if (t.k === 'st') {
          const s = t.s, es: (Ev | undefined)[] = []
          for (let i = 0; i < s.fields.length && p < items.length; i++) { const n = items[p].n; if (n) { i = s.fields.findIndex(f => f.n === n); if (i < 0) fail(`${s.n} hat kein Feld „${n}".`) } es[i] = take(s.fields[i].t) }
          const d = fresh(t); return f => { const a = d(); es.forEach((g, i) => { if (g) a[i] = g(f) }); return a }
        }
        return take(t)
      }
      const ev = fill(t)
      if (p < items.length) fail(`Zu viele Startwerte: ${items.length} angegeben, ${show(t)} hat weniger Plätze.`, e.line)
      return ev
    }
    /** Zahl der Plätze, wenn sie aus den Startwerten folgt: int a[] = {1, 2, 3}. */
    function sized(t: Ty, e?: Expr): Ty {
      if (t.k !== 'arr' || t.n >= 0) return t
      if (!e) return fail('Bei einem Feld ohne Startwerte muss die Größe in den eckigen Klammern stehen.')
      if (e.k === 'str') return { ...t, n: e.s.length + 1 }
      if (lenient && (e.k === 'id' || e.k === 'scope') && expr(e).t.k === 'lib') return { ...t, n: 1 } // Text aus einer Bibliothek: unbekannt, also leer
      if (e.k !== 'init') return fail('Das Feld braucht Startwerte in geschweiften Klammern.')
      if (e.items.length === 1 && e.items[0].v.k === 'str' && isChar(t.of)) return { ...t, n: e.items[0].v.s.length + 1 }
      const flat = e.items.some(i => i.v.k === 'init' || i.v.k === 'make' || i.v.k === 'str') || t.of.k !== 'arr' && t.of.k !== 'st' ? 1 : Math.max(1, count(t.of) - (t.of.k === 'st' ? 1 : 0))
      const viaCtor = t.of.k === 'st' && t.of.s.ctors.length > 0
      return { ...t, n: Math.ceil(e.items.length / (viaCtor ? 1 : flat)) }
    }

    // ---------- Aufrufe ----------
    /** Objekt einer eigenen Klasse anlegen; mit Konstruktor als Aufruf vorab. */
    function make(s: Struct, args: Expr[], list: boolean): X {
      const t: Ty = { k: 'st', s }
      if (args.length === 1 && !list && args[0].k !== 'init') { const x = expr(args[0]); if (x.t.k === 'st' && x.t.s === s) return x; args = [boxed(x)] }
      const slot = tmp(); setLoc(slot, fresh(t))
      if (s.ctors.length) callFn(s.ctors, args, f => f[slot])
      else if (args.length) setLoc(slot, aggregate(t, { k: 'init', items: args.map(v => ({ v })), line }))
      else construct(t, f => f[slot])
      return { t, ev: f => f[slot] }
    }
    /** Konstruktoren ohne Angaben für alle Teile eines neuen Wertes aufrufen. */
    function construct(t: Ty, self: Ev) {
      if (!needsCtor(t)) return
      if (t.k === 'arr') { if (t.n > 256) fail('Felder mit mehr als 256 Objekten werden nicht unterstützt.'); for (let i = 0; i < t.n; i++) construct(t.of, f => self(f)[i]) } else if (t.k === 'st') { if (t.s.ctors.length) callFn(t.s.ctors, [], self); else t.s.fields.forEach((q, i) => { if (!q.init) construct(q.t, f => self(f)[i]) }) }
    }
    const rank = (x: X, t: Ty): number => { const p = t.k === 'ref' ? t.of : t, a = decay(x).t; if (x.t.k === 'lib' || p.k === 'lib') return 2; if (same(x.t, p) || same(a, p)) return x.t.k === 'int' && p.k === 'int' && !x.t.ch !== !p.ch ? 1 : 0; const num = (k: Ty) => k.k === 'int' || k.k === 'flt'; if (num(a) && num(p)) return a.k === p.k ? 1 : 2; if (p.k === 'str') return 3; if (a.k === 'ptr' && p.k === 'ptr' || x.nul) return 2; return a.k === p.k ? 1 : 20 }
    function callFn(fs: Fn[], args: Expr[], self?: Ev): X {
      const at = line, xs = args.map(a => a.k === 'init' ? undefined : expr(a)); line = at
      const fits = fs.filter(f => args.length <= f.ps.length && f.ps.slice(args.length).every(p => p.def))
      if (!fits.length) fail(`„${fs[0].n}" braucht ${[...new Set(fs.map(f => { const min = f.ps.filter(p => !p.def).length; return min === f.ps.length ? String(min) : `${min} bis ${f.ps.length}` }))].join(' oder ')} Angabe(n) in der Klammer, hier stehen ${args.length}.`)
      const fn = fits.length === 1 ? fits[0] : fits.map(f => ({ f, c: xs.reduce((s, x, i) => s + (x ? rank(x, f.ps[i].t) : 0), 0) })).sort((a, b) => a.c - b.c)[0].f
      if (fn.ret.k === 'auto') fail(`Der Rückgabetyp „auto" von „${fn.n}" wird nicht unterstützt.`)
      const evs = fn.ps.map((p, i) => { const x = xs[i] ?? valueOf(i < args.length ? args[i] : p.def!, p.t.k === 'ref' ? p.t.of : p.t); return param(x, p.t, `„${p.n || i + 1}" von „${fn.n}"`) })
      if (self) evs.unshift(self)
      return emitCall(() => fn, evs, fn.ret, evs.length)
    }
    function param(x: X, t: Ty, name: string): Ev {
      noWrite(x, `Der Parameter ${name}`, t)
      if (t.k !== 'ref') return own(conv(x, t))
      if (x.ro && !t.c) fail(`Der Parameter ${name} könnte die übergebene Konstante (const) ändern: Hier muss eine veränderbare Variable stehen, oder der Parameter wird als const angelegt.`)
      if (x.lv && x.lv.k !== 'gs' && (same(x.t, t.of) || x.t.k === 'lib')) return addr(x)
      if (x.t.k === 'st' && t.of.k === 'st' && x.t.s === t.of.s) { const ev = x.ev; return f => new Ptr([ev(f)], 0, 0, 1) }
      if (!t.c && x.t.k !== 'lib') fail(`Der Parameter ${name} ändert die übergebene Variable: Hier muss eine Variable vom Typ ${show(t.of)} stehen.`)
      const ev = own(conv(x, t.of)); return f => new Ptr([ev(f)], 0, 0, 1)
    }
    function emitCall(fn: (f: any[]) => Fn | null, evs: Ev[], ret: Ty, n: number): X {
      const slot = ret.k === 'void' ? -1 : tmp(), [a, b, c] = evs
      emit(next => f => {
        const g = fn(f)
        if (!(g instanceof Fn)) throw nul()
        const nf = g.tmpl.slice()
        if (n > 0) { nf[0] = a(f); if (n > 1) { nf[1] = b(f); if (n > 2) { nf[2] = c(f); for (let i = 3; i < n; i++) nf[i] = evs[i](f) } } }
        rt.call(g, nf, f, slot, next); return -1
      })
      if (ret.k === 'ref') return deRef({ t: ret, ev: f => f[slot] })
      return slot < 0 ? { t: VOID, ev: () => 0, idle: true } : { t: ret, ev: f => f[slot], idle: true }
    }
    const deRef = (x: X): X => { const p = x.ev, lv = { k: 'ptr' as const, p }; return { t: (x.t as { of: Ty }).of, ev: load(lv), lv, ro: x.pro } }
    function addr(x: X): Ev {
      const l = x.lv
      if (!l || l.k === 'gs') return fail('Davon gibt es keine Adresse – hier muss eine Variable stehen.')
      switch (l.k) {
        case 'loc': { const s = l.s; return f => new Ptr(f, s, s, s + 1) }
        case 'glo': { const q = new Ptr(G, l.s, l.s, l.s + 1); return () => q }
        case 'fld': { const { m, i } = l; return f => new Ptr(m(f), i, i, i + 1) }
        case 'elt': { const { m, x: ix } = l; return f => { const a = m(f); return new Ptr(a, ix(f), 0, a.length) } }
        default: { const { p, x: ix } = l; return ix ? f => { const q = p(f); if (!(q instanceof Ptr)) throw nul(); return new Ptr(q.m, q.i + ix(f), q.lo, q.hi, q.s) } : p }
      }
    }
    /** Wert zum Kürzel aus der Funktionstabelle. */
    const toCode = (c: string, e: Expr, n: string): Ev => { if (c === '*') { const x = expr(e); return x.ev } const x = expr(e); if (c === 's' || c === 'a') return text(x); if (c === 'p') { const y = decay(x); if (y.t.k !== 'ptr') fail('Hier wird ein Feld oder Zeiger gebraucht.'); if (n === 'getBytes') noWrite(y, `„${n}()"`); return y.ev } if (c === 'P' && !/^str(chr|str)$/.test(n)) noWrite(decay(x), `„${n}()"`); return conv(x, CODE.get(c)!).ev }
    function apiCall(n: string, a: Api, args: Expr[], self?: Ev): X {
      const at = line, [must, opt = ''] = a.p.split('?'), codes = must + opt
      if (args.length < must.length || args.length > codes.length) fail(`„${n}" braucht ${opt ? `${must.length} bis ${codes.length}` : must.length} Angabe(n) in der Klammer, hier stehen ${args.length}.`)
      const evs = args.map((e, i) => toCode(codes[i], e, n)), g = a.f; line = at
      if (self) evs.unshift(self)
      const [p, q, r] = evs, t = a.r === 'x' ? lib(n) : CODE.get(a.r)!
      if (a.w) emit(next => () => rt.behind() ? ~next : next) // erst die Schaltung nachrücken lassen
      if (a.end) {
        const slot = tmp(), mem = tmp(), end = a.end
        emit(next => f => { const v = evs.map(e => e(f)); f[mem] = v; g(rt, ...v); return ~next })
        emit(next => f => { const v = end(rt, f[mem]); if (v === undefined) return ~(next - 1); f[slot] = v; return next })
        return { t, ev: f => f[slot], idle: true }
      }
      const ev: Ev = evs.length === 0 ? () => g(rt) : evs.length === 1 ? f => g(rt, p(f)) : evs.length === 2 ? f => g(rt, p(f), q(f)) : evs.length === 3 ? f => g(rt, p(f), q(f), r(f)) : f => g(rt, ...evs.map(e => e(f)))
      if (a.w) { if (t.k === 'void') { run(ev); return { t, ev: () => 0, idle: true } } const slot = tmp(); setLoc(slot, ev); return { t, ev: f => f[slot], idle: true } }
      return { t, ev: t.k === 'int' && (a.r === 'i' || a.r === 'l' || a.r === 'u') ? (w => f => w(ev(f)))(wrapper(t)) : t.k === 'flt' && t.b === 32 ? f => Math.fround(ev(f)) : ev }
    }
    /** Aufruf ins Leere: Angaben auswerten, feste Antwort liefern. */
    function libCall(obj: string, n: string, args: Expr[]): X {
      const xs = args.map(a => a.k === 'init' ? valueOf(a, lib('')) : expr(a)), def = xs[1], str = def && (def.t.k === 'ptr' || def.t.k === 'arr' || def.t.k === 'str') ? text(def) : def?.ev
      for (const x of xs) if (x.t.k !== 'fn') run(x.ev)
      if (/^get/.test(n) && def && str) return { t: lib(obj), ev: f => libAnswer(obj, n, str(f)) }
      const v = libAnswer(obj, n, undefined); return { t: lib(obj), ev: () => v }
    }
    const fmtArgs = (args: Expr[]): { types: PArg[]; evs: Ev[] } => { const xs = args.map(a => decay(expr(a))); return { evs: xs.map(x => x.ev), types: xs.map(x => x.t.k === 'lib' ? { k: 'l', b: 0 } : x.t.k === 'int' ? { k: 'i', b: Math.max(target.int, x.t.b) } : x.t.k === 'flt' ? { k: 'f', b: target.id === 'avr' ? 0 : 64 } : x.t.k === 'ptr' && isChar(x.t.of) ? { k: 's', b: 0 } : { k: 'p', b: 0 }) } }
    const formatter = (args: Expr[]): Ev => { if (!args.length) fail('Der Formattext fehlt.'); const f0 = text(expr(args[0])), { types: ts, evs } = fmtArgs(args.slice(1)), note = (s: string) => rt.note(s), b = target.int; return f => format(f0(f), ts, evs.map(e => e(f)), b, note) }

    function serial(port: string, n: string, args: Expr[]): X {
      const at = line
      if (n === 'print' || n === 'println') {
        if (args.length > 2 || n === 'print' && !args.length) fail(`${port}.${n} braucht einen Wert und höchstens eine zweite Angabe (Zahlenbasis oder Nachkommastellen).`)
        let ev: Ev = () => ''
        if (args.length) {
          const x = expr(args[0]), p = args[1] ? conv(expr(args[1]), INT).ev : undefined, v = x.ev, dbl = target.dbl; line = at
          if (x.t.k === 'flt') ev = p ? f => printFloat(v(f), p(f), dbl) : f => printFloat(v(f), 2, dbl)
          else if (x.t.k === 'int' && p) ev = f => { const b = p(f); return b === 0 ? String.fromCharCode(Number(v(f)) & 255) : intText(v(f), b) }
          else if (x.t.k === 'void') fail(`${port}.${n}: Diese Funktion liefert keinen Wert, den man ausgeben könnte.`)
          else if (x.t.k === 'ptr' && isChar(x.t.of) && x.lit === undefined) ev = f => { const q = v(f); return q === null ? '' : cstr(q) } // die Arduino-Kerne geben bei nullptr nichts aus
          else ev = text(x)
        }
        const nl = n === 'println' ? '\r\n' : ''
        return { t: UINT, ev: f => { const s = ev(f) + nl; rt.out(port, s); return s.length } }
      }
      if (n === 'printf' || n === 'printf_P') { const ev = formatter(args); return { t: UINT, ev: f => { const s = ev(f); rt.out(port, s); return s.length } } }
      if (n === 'write') {
        if (!args.length) fail(`${port}.write braucht einen Wert.`)
        const x = decay(expr(args[0])), len = args[1] ? conv(expr(args[1]), UINT).ev : undefined
        const ev: Ev = x.t.k === 'int' || x.t.k === 'flt' ? (v => f => String.fromCharCode(v(f)))(conv(x, U8).ev) : len ? f => { const q = x.ev(f), k = len(f); let s = ''; for (let i = 0; i < k; i++) s += String.fromCharCode(deref(q, i) & 255); return s } : text(x)
        return { t: UINT, ev: f => { const s = ev(f); rt.out(port, s); return s.length } }
      }
      const known = new Map<string, [Ty, any]>(Object.entries({ begin: [VOID, 0], end: [VOID, 0], flush: [VOID, 0], setTimeout: [VOID, 0], setDebugOutput: [VOID, 0], setRxBufferSize: [VOID, 0], setTxBufferSize: [VOID, 0], setPins: [VOID, 0], swap: [VOID, 0], onReceive: [VOID, 0],
        available: [INT, 0], availableForWrite: [INT, 128], read: [INT, -1], peek: [INT, -1], readBytes: [UINT, 0], readBytesUntil: [UINT, 0], readString: [STRING, ''], readStringUntil: [STRING, ''], parseInt: [I32, 0], parseFloat: [F32, 0], find: [BOOL, 0], findUntil: [BOOL, 0] }))
      const k = known.get(n); if (!k) return fail(`${port}.${n}() gibt es in der Simulation nicht.`)
      for (const a of args) { const x = expr(a); if (x.t.k !== 'fn') run(x.ev) }
      const v = k[1]; return { t: k[0], ev: () => v }
    }

    // ---------- Namen ----------
    function local(n: string): Sym | undefined {
      for (let i = ctx.scopes.length - 1; i >= 0; i--) { const s = ctx.scopes[i].get(n); if (s) return s }
      for (let o = ctx.outer; o; o = o.outer) for (const m of o.scopes) { const s = m.get(n); if (s) return s.k === 'var' && !s.glo && s.c === undefined ? fail(`Eine Funktion ohne Namen darf in der Simulation nicht auf die lokale Variable „${n}" zugreifen – die Variable global anlegen.`) : s }
      return undefined
    }
    const fnX = (fs: Fn[]): X => { const f = fs[0]; return { t: { k: 'fn', ret: f.ret, ps: f.ps.map(p => p.t) }, ev: () => f } }
    function symX(s: Sym): X {
      if (s.k === 'con') return con(s.t, s.c)
      if (s.k === 'fn') return fnX(s.fs)
      if (s.t.k === 'auto') return fail('Der Typ dieser Variable („auto") steht hier noch nicht fest.')
      const k = s.slot, c = s.c, { ro, pro } = s
      if (c !== undefined) return { t: s.t, ro, ev: () => c, c, lv: { k: s.glo ? 'glo' : 'loc', s: k } } // Festwert: braucht den Speicher nur für einen Zeiger darauf
      if (s.t.k === 'ref') return { ...deRef({ t: s.t, ev: s.glo ? () => G[k] : f => f[k] }), ro, pro }
      return s.glo ? { t: s.t, ro, pro, ev: () => G[k], lv: { k: 'glo', s: k } } : { t: s.t, ro, pro, ev: f => f[k], lv: { k: 'loc', s: k } }
    }
    const field = (s: Struct, m: Ev, n: string, whole = false): X | undefined => { const i = s.fields.findIndex(f => f.n === n); if (i < 0) return undefined; const q = s.fields[i], x: X = { t: q.t, ev: f => m(f)[i], lv: { k: 'fld', m, i }, ro: q.ro || whole && !q.mut, pro: q.pro }; return x.t.k === 'ref' ? { ...deRef(x), ro: q.ro, pro: q.pro } : x }
    const self: Ev = f => f[0]
    function name(n: string): X {
      const l = local(n); if (l) return symX(l)
      const c = ctx.fn.cls
      if (c) { const x = field(c, self, n); if (x) return x; const s = glob.get(`${c.n}::${n}`); if (s) return symX(s); const m = c.fns.get(n); if (m) return fail(`„${n}" gehört zu „${c.n}" und lässt sich nicht als einfache Funktion weitergeben.`) }
      const g = glob.get(n); if (g) return symX(g)
      const k = consts.get(n); if (k) return con(CODE.get(k[0])!, k[1])
      if (/^A\d+$/.test(n)) return fail(`Für „${n}" ist bei diesem Controller (${target.name}) keine Pin-Nummer hinterlegt – bitte die GPIO-Nummer eintragen.`)
      if (isSerial(n)) return { t: lib('Serial'), ev: () => 1 }
      if (Object.hasOwn(API, n)) return fail(`„${n}" ist eine Funktion – dahinter fehlt die Klammer ().`)
      return con0(missing(n, 'Der Name'))
    }
    const con0 = (t: Ty): X => ({ t, ev: () => 0 })
    const isSerial = (n: string) => /^(Serial\d?|SerialUSB|USBSerial|SerialBT)$/.test(n) && !glob.has(n)

    // ---------- Ausdrücke ----------
    /** Enthält der Ausdruck einen Aufruf, der eigene Schritte braucht? Im Zweifel ja – dann wird nur umständlicher gerechnet. */
    function steps(e: Expr | undefined): boolean {
      if (!e) return false
      switch (e.k) {
        case 'call': { const f = e.f; if (e.args.some(steps)) return true; if (f.k === 'id') return !(Object.hasOwn(API, f.n) && !glob.has(f.n) && !API[f.n].end && !API[f.n].w) && !/^(F|PSTR|min|max|abs|constrain|round|sq|bit\w*|sizeof|pgm_read_\w+)$/.test(f.n); return f.k !== 'mem' || methods.has(f.n) || steps(f.a) || !(isText(f.a)) }
        case 'make': case 'new': return e.t.k === 'name' && !BASE.has(e.t.n) || e.args.some(steps)
        case 'un': case 'post': case 'cast': case 'sze': return steps(e.a)
        case 'bin': case 'asg': return steps(e.a) || steps(e.b)
        case 'cond': return steps(e.c) || steps(e.a) || steps(e.b)
        case 'idx': return steps(e.a) || steps(e.i)
        case 'mem': return steps(e.a)
        case 'init': return e.items.some(i => steps(i.v))
        default: return false
      }
    }
    const isText = (e: Expr): boolean => e.k === 'id' ? isSerial(e.n) || (() => { const s = local(e.n) ?? glob.get(e.n); return s?.k === 'var' && s.t.k === 'str' })() : e.k === 'make' && e.t.k === 'name' && e.t.n === 'String'

    const promote = (t: Int): Int => t.b < target.int ? INT : t.bool || t.ch ? int(t.b, t.u) : t
    function common(a: Ty, b: Ty): Int | Flt {
      if (a.k === 'lib') a = INT; if (b.k === 'lib') b = INT
      if (a.k !== 'int' && a.k !== 'flt' || b.k !== 'int' && b.k !== 'flt') return fail(`Mit ${show(a.k === 'int' || a.k === 'flt' ? b : a)} lässt sich so nicht rechnen.`)
      if (a.k === 'flt' || b.k === 'flt') return a.k === 'flt' && b.k === 'flt' ? a.b > b.b ? a : b : a.k === 'flt' ? a : b as Flt
      const p = promote(a), q = promote(b)
      if (p.u === q.u) return p.b >= q.b ? p : q
      const [u, s] = p.u ? [p, q] : [q, p]
      return u.b >= s.b ? u : s
    }
    const cat = (a: Ev, b: Ev): Ev => { const max = maxText(target); return f => join(a(f), b(f), max) }
    function binary(op: string, a: X, b: X): X {
      if (a.t.k === 'void' || b.t.k === 'void') fail('Hier wird mit einer Funktion gerechnet, die keinen Wert liefert (void).')
      const cmp = /^([=!]=|[<>]=?)$/.test(op)
      if (b.t.k === 'lib' && (op === '/' || op === '%')) fail(`Hier wird durch einen Wert aus einer Bibliothek geteilt, den die Simulation nicht kennt. Zum Prüfen eine eigene Zahl einsetzen.`)
      if (a.t.k === 'lib' && op === '|') return b // ArduinoJson: Wert oder Vorgabe
      if (a.t.k === 'str' || b.t.k === 'str') {
        if (op === '+') return { t: STRING, ev: cat(text(a), text(b)) }
        if (cmp) return { t: BOOL, ev: cmpOp(op, text(a), text(b)) }
        fail(`„${op}" gibt es für String nicht.`)
      }
      if (a.t.k === 'lib' && b.t.k !== 'int' && b.t.k !== 'flt' && b.t.k !== 'lib' || b.t.k === 'lib' && a.t.k !== 'int' && a.t.k !== 'flt' && a.t.k !== 'lib') return op === '+' || cmp ? binary(op, { t: STRING, ev: text(a) }, b) : fail(`„${op}" passt hier nicht.`)
      a = decay(a); b = decay(b)
      if (a.t.k === 'ptr' || b.t.k === 'ptr' || a.t.k === 'fn' || b.t.k === 'fn') {
        const A = a.ev, B = b.ev
        if (op === '==' || op === '!=') { const no = op === '!=' ? 1 : 0; if (a.t.k === 'int') { a = conv(a, b.t); return binary(op, a, b) } if (b.t.k === 'int') { b = conv(b, a.t); return binary(op, a, b) } return { t: BOOL, ev: f => samePtr(A(f), B(f)) ^ no } }
        const step = (p: Ev, i: Ev, s: number): Ev => f => { const q = p(f), k = Number(i(f)); if (!(q instanceof Ptr)) throw nul(); return new Ptr(q.m, q.i + s * k, q.lo, q.hi, q.s) }
        if (a.t.k === 'ptr' && b.t.k === 'int' && (op === '+' || op === '-')) return { t: a.t, pro: a.pro, ev: step(A, B, op === '+' ? 1 : -1) }
        if (b.t.k === 'ptr' && a.t.k === 'int' && op === '+') return { t: b.t, pro: b.pro, ev: step(B, A, 1) }
        if (a.t.k === 'ptr' && b.t.k === 'ptr' && (op === '-' || cmp)) {
          if (op === '-') return { t: INT, ev: f => {
            const p = A(f), q = B(f)
            if (p === null && q === null) return 0
            if (!(p instanceof Ptr && q instanceof Ptr)) throw nul()
            // Gleicher fester Text zählt als dasselbe Feld: c_str() legt ihn bei jedem Aufruf neu an
            if (!(p.m === q.m && p.lo === q.lo && p.hi === q.hi) && !(p.s !== undefined && p.s === q.s)) throw new Error('Der Abstand zweier Zeiger ergibt nur innerhalb desselben Feldes einen Sinn – diese zeigen in verschiedene Felder oder Variablen.')
            return p.i - q.i
          } }
          const pos = (e: Ev): Ev => f => { const q = e(f); return q instanceof Ptr ? q.i : -Infinity } // nullptr liegt vor jedem Feld
          return { t: BOOL, ev: cmpOp(op, pos(A), pos(B)) }
        }
        fail(`„${op}" passt nicht zu ${show(a.t)} und ${show(b.t)}.`)
      }
      if (op === '<<' || op === '>>') {
        if (a.t.k === 'flt' || b.t.k === 'flt') fail(`„${op}" gibt es nur für Ganzzahlen.`)
        const t = a.t.k === 'int' ? promote(a.t) : INT, x = conv(a, t), y = conv(b, I32)
        if (y.c !== undefined && (y.c < 0 || y.c >= t.b)) { const w = `Zeile ${line}: Verschieben um ${y.c} Bit passt nicht zu einer ${t.b}-Bit-Zahl${op === '<<' ? ` – die 1 davor als 1UL${t.b === 32 ? 'L' : ''} schreiben` : ''}.`; if (!out.warnings.includes(w)) out.warnings.push(w) }
        return fold({ t, ev: intOp(op, t, x.ev, y.ev, y.c) }, x, y)
      }
      const t = common(a.t, b.t), x = conv(a, t), y = conv(b, t)
      if (cmp) return fold({ t: BOOL, ev: cmpOp(op, x.ev, y.ev, y.c) }, x, y)
      if (t.k === 'flt') { if (!/^[-+*/]$/.test(op)) fail(op === '%' ? 'Der Rest „%" gibt es nur für Ganzzahlen – für Kommazahlen fmod() verwenden.' : `„${op}" gibt es nur für Ganzzahlen.`); return fold({ t, ev: fltOp(op, t, x.ev, y.ev) }, x, y) }
      return fold({ t, ev: intOp(op, t, x.ev, y.ev, y.c) }, x, y)
    }
    /** Zuweisen; r liefert den bereits umgewandelten Wert. */
    function store(x: X, r: Ev): Ev {
      const l = x.lv
      if (!l) return fail('Links vom „=" muss eine Variable stehen.')
      if (x.t.k === 'str') r = cat(r, () => '') // prüft die Länge
      if (x.t.k === 'arr') return fail('Ein ganzes Feld lässt sich nicht zuweisen – Werte einzeln oder mit memcpy() kopieren.')
      if (x.t.k === 'st') { const d = x.ev; return f => { const v = r(f); return copyInto(d(f), v) } }
      switch (l.k) {
        case 'loc': { const s = l.s; return f => f[s] = r(f) }
        case 'glo': { const s = l.s; return f => G[s] = r(f) }
        case 'fld': { const { m, i } = l; return f => { const v = r(f); return m(f)[i] = v } }
        case 'elt': { const { m, x: ix } = l; return f => { const v = r(f), a = m(f), i = ix(f); if (!(i >= 0 && i < a.length)) throw oob(i, a.length); return a[i] = v } }
        case 'ptr': { const { p, x: ix } = l; return f => { const v = r(f); return poke(p(f), ix ? ix(f) : 0, v) } }
        default: { const set = l.set; return f => { const v = r(f); set(f, v); return v } }
      }
    }
    /** Lesen, rechnen, zurückschreiben – der Ort wird nur einmal bestimmt. post: alten Wert liefern. */
    function update(x: X, calc: (old: X) => X, post = false): Ev {
      const l = x.lv
      if (!l) return fail('Hier muss eine veränderbare Variable stehen.')
      if (l.k === 'loc' || l.k === 'glo') {
        const s = l.s, r = conv(calc({ t: x.t, ev: x.ev }), x.t).ev
        return l.k === 'loc' ? post ? f => { const o = f[s]; f[s] = r(f); return o } : f => f[s] = r(f) : post ? f => { const o = G[s]; G[s] = r(f); return o } : f => G[s] = r(f)
      }
      let old: any
      const r = conv(calc({ t: x.t, ev: () => old }), x.t).ev, a = l.k === 'gs' ? undefined : addr(x)
      if (l.k === 'gs') return f => { const o = old = l.get(f), v = r(f); l.set(f, v); return post ? o : v }
      if (l.k === 'fld') { const { m, i } = l; return f => { const c = m(f), o = old = c[i], v = r(f); c[i] = v; return post ? o : v } }
      if (l.k === 'elt') { const { m, x: ix } = l; return f => { const c = m(f), i = ix(f); if (!(i >= 0 && i < c.length)) throw oob(i, c.length); const o = old = c[i], v = r(f); c[i] = v; return post ? o : v } }
      return f => { const q = a!(f), o = old = deref(q), v = r(f); poke(q, 0, v); return post ? o : v }
    }
    const changeable = (e: Expr, x: X) => { if (x.c !== undefined || x.ro || e.k === 'id' && (() => { const s = local(e.n) ?? glob.get(e.n); return s?.k === 'var' && s.c !== undefined })()) fail(e.k === 'id' ? `„${e.n}" ist eine Konstante (const) und darf nicht geändert werden.` : 'Der Wert ist als Konstante (const) angelegt und darf nicht geändert werden.') }

    function expr(e: Expr): X {
      line = e.line
      if ((e.k as string) === 'x') return (e as unknown as { x: X }).x
      switch (e.k) {
        case 'num': {
          if (e.t === 'bool') return con(BOOL, e.v)
          if (e.t === 'chr') return Number(e.v) > 255 ? con(INT, wrapper(INT)(e.v)) : con(CHAR, wrapper(CHAR)(e.v))
          if (e.t === 'flt') return e.suf.includes('f') ? con(F32, Math.fround(Number(e.v))) : con(F64, target.dbl === 32 ? Math.fround(Number(e.v)) : e.v)
          const u = e.suf.includes('u'), l = e.suf.replace('u', '').length, v = e.v
          const fits = (t: Int) => t.u ? v < 2 ** t.b : v < 2 ** (t.b - 1)
          const t = [INT, UINT, I32, U32, int(64), int(64, true)].find(t => (!u || t.u) && (u || !t.u || !e.dec) && t.b >= (l > 1 ? 64 : l ? 32 : 0) && fits(t)) ?? int(64, true)
          return con(t, v)
        }
        case 'str': { const s = e.s, q = litPtr(s); return { t: PCHAR, ev: () => q, lit: s } }
        case 'null': return { t: { k: 'ptr', of: VOID }, ev: () => null, nul: true }
        case 'id': return name(e.n)
        case 'this': { if (!ctx.fn.cls) return fail('„this" gibt es nur innerhalb einer Klasse.'); return { t: { k: 'ptr', of: { k: 'st', s: ctx.fn.cls } }, ev: f => new Ptr([f[0]], 0, 0, 1) } }
        case 'scope': { const s = glob.get(`${e.q}::${e.n}`) ?? glob.get(`${e.q.split('::').pop()}::${e.n}`); if (s) return symX(s); if (types.has(e.q)) return fail(`„${e.q}" enthält kein „${e.n}".`); return con0(missing(`${e.q}::${e.n}`, 'Der Name')) }
        case 'init': return fail('Startwerte in geschweiften Klammern passen hier nicht.')
        case 'lam': return lambda(e.fn)
        case 'szt': return con(UINT, sizeOf(resolve(e.t)))
        case 'sze': { if (e.a.k === 'str') return con(UINT, e.a.s.length + 1); const n = ctx.mk.length, x = expr(e.a); ctx.mk.length = n; ctx.lines.length = n; return con(UINT, sizeOf(x.t)) }
        case 'cast': {
          const t = resolve(e.t)
          if (e.a.k === 'init') return valueOf(e.a, t)
          const x = expr(e.a); line = e.line; const y = conv(x, t, true); return { ...y, lv: undefined, ro: undefined, pro: behind(plainT(e.t)) }
        }
        case 'make': {
          const t = resolve(e.t)
          if (t.k === 'st') return make(t.s, e.args, false)
          if (t.k === 'lib') return libCall(t.n, 'new', e.args)
          if (!e.args.length) return { t, ev: fresh(t), c: t.k === 'int' || t.k === 'flt' ? 0 : undefined }
          if (t.k === 'str' && e.args.length === 2) { const x = expr(e.args[0]), p = conv(expr(e.args[1]), INT).ev, v = x.ev; const low = target.int === 16 && x.t.k === 'int' && x.t.b <= 16; return x.t.k === 'flt' ? { t, ev: f => { const n = p(f); return dtostrf(v(f), n + 2, n, rt.target) } } : x.t.k === 'int' ? { t, ev: f => { const n = v(f), b = p(f); return intText(low && b !== 10 && n < 0 ? n & 65535 : n, b).toLowerCase() } } : fail('String(Wert, Zahl) gibt es nur für Zahlen.') }
          if (e.args.length === 2 && t.k === 'int' && t.b === 16 && t.u) return apiCall('word', API.makeWord, e.args)
          if (e.args.length > 1) fail(`${show(t)}(…) nimmt nur einen Wert.`)
          const x = expr(e.args[0]); line = e.line; const y = conv(x, t, true); return { t: y.t, ev: y.ev, c: y.c }
        }
        case 'new': {
          const t = resolve(e.t)
          if (t.k === 'lib') return libCall(t.n, 'new', [...(e.n ? [e.n] : []), ...e.args])
          if (e.n) { const n = conv(expr(e.n), U32).ev, g = fresh(t), each = count(t); if (needsCtor(t)) fail('„new" für ein Feld aus Objekten mit Konstruktor wird nicht unterstützt.'); return { t: { k: 'ptr', of: t }, ev: f => { const k = n(f); claim(k * each); return keep(new Ptr(Array.from({ length: k }, g), 0, 0, k), k * each) } } }
          const x = t.k === 'st' ? make(t.s, e.args, false) : e.args.length ? conv(expr(e.args[0]), t) : { t, ev: fresh(t) }, slot = tmp(), v = x.ev, size = count(t)
          setLoc(slot, f => { claim(size); return keep(new Ptr([v(f)], 0, 0, 1), size) }); return { t: { k: 'ptr', of: t }, ev: f => f[slot] }
        }
        case 'un': return unary(e)
        case 'post': { const x = expr(e.a); changeable(e.a, x); if (x.t.k === 'lib') return x; if (x.t.k !== 'int' && x.t.k !== 'flt' && x.t.k !== 'ptr') fail(`„${e.op}" passt nicht zu ${show(x.t)}.`); return { t: x.t, pro: x.pro, ev: update(x, o => binary(e.op[0], o, con(INT, 1)), true) } }
        case 'asg': return assign(e)
        case 'cond': {
          if (!steps(e.a) && !steps(e.b)) {
            const c = truth(expr(e.c)), a = expr(e.a), b = expr(e.b), t = both(a, b), x = conv(a, t), y = conv(b, t), C = c.ev, A = x.ev, B = y.ev
            if (c.c !== undefined) return { ...(c.c ? x : y), lv: undefined, pro: t.k === 'ptr' ? !!t.c : undefined }
            return { t, ev: f => C(f) ? A(f) : B(f) }
          }
          // Nur der gewählte Zweig darf laufen. Der Typ steht erst nach beiden Zweigen fest.
          const yes = label(), no = label(), end = label(), slot = tmp()
          let g1: Ev = () => 0, g2: Ev = () => 0
          branch(truth(expr(e.c)).ev, yes, no)
          place(yes); const a = expr(e.a); emit(n => { const g = g1; return f => { f[slot] = g(f); return n } }); jump(end)
          place(no); const b = expr(e.b); const t = both(a, b); g1 = conv(a, t).ev; g2 = conv(b, t).ev; setLoc(slot, g2); place(end)
          return { t, ev: f => f[slot] }
        }
        case 'bin': {
          if (e.op === ',') { const x = expr(e.a); run(x.ev); return expr(e.b) }
          if (e.op === '&&' || e.op === '||') {
            const and = e.op === '&&'
            if (!steps(e.b)) { const a = truth(expr(e.a)), b = truth(expr(e.b)), A = a.ev, B = b.ev; return fold({ t: BOOL, ev: and ? f => A(f) && B(f) ? 1 : 0 : f => A(f) || B(f) ? 1 : 0 }, a, b) }
            const slot = tmp(), more = label(), end = label()
            setLoc(slot, truth(expr(e.a)).ev); branch(f => f[slot], and ? more : end, and ? end : more)
            place(more); setLoc(slot, truth(expr(e.b)).ev); place(end)
            return { t: BOOL, ev: f => f[slot] }
          }
          const a = expr(e.a), b = expr(e.b); line = e.line; return binary(e.op, a, b)
        }
        case 'idx': {
          const a = expr(e.a), i = expr(e.i); line = e.line
          if (a.t.k === 'lib') return con0(a.t)
          const t = i.t.k === 'int' && i.t.b === 32 ? i.t : I32, x = conv(i, t).ev
          if (a.t.k === 'arr') { const lv = { k: 'elt' as const, m: a.ev, x }; return { t: a.t.of, ev: load(lv), lv, ro: a.ro, pro: a.pro } }
          if (a.t.k === 'ptr') { if (a.t.of.k === 'void') fail('Ein void-Zeiger hat keine Elemente.'); const lv = { k: 'ptr' as const, p: a.ev, x }; return { t: a.t.of, ev: load(lv), lv, ro: a.pro } }
          if (a.t.k === 'str') { const s = a.ev, get: Ev = f => { const v = s(f), k = x(f); return k >= 0 && k < v.length ? v.charCodeAt(k) : 0 }, put = a.lv && storer(a); return { t: CHAR, ro: a.ro, ev: get, lv: put ? { k: 'gs', get, set: (f, v) => { const o = s(f), k = x(f); if (k >= 0 && k < o.length) put(f, o.slice(0, k) + String.fromCharCode(v & 255) + o.slice(k + 1)) } } : undefined } }
          return fail(`${show(a.t)} ist kein Feld – die eckige Klammer passt hier nicht.`)
        }
        case 'mem': {
          if (e.a.k === 'id' && isSerial(e.a.n) && !local(e.a.n)) return fail(`Hinter „${e.a.n}.${e.n}" fehlt die Klammer ().`)
          const a = expr(e.a); line = e.line
          if (a.t.k === 'lib') return con0(a.t)
          if (a.t.k !== 'st') return fail(`${show(a.t)} hat kein Feld „${e.n}"${a.t.k === 'ptr' ? ' – bei Zeigern „->" statt „."' : ''}.`)
          return field(a.t.s, a.ev, e.n, a.ro) ?? fail(`„${a.t.s.n}" hat kein Feld „${e.n}".`)
        }
        case 'call': return call(e)
      }
    }
    /** Schreibfunktion mit Wert als Angabe. */
    const storer = (x: X) => { let v: any; const s = store(x, () => v); return (f: any[], w: any) => { v = w; s(f) } }
    function both(a: X, b: X): Ty {
      const p = decay(a).t, q = decay(b).t
      if (p.k === 'void' && q.k === 'void') return VOID
      if (p.k === 'str' || q.k === 'str') return STRING
      if (a.nul) return q; if (b.nul) return p
      if (same(p, q) && p.k !== 'int') return q.k === 'ptr' && q.c ? q : p
      if (p.k === 'int' && q.k === 'int' && same(p, q) && !p.ch === !q.ch) return p
      if (p.k === 'lib') return q; if (q.k === 'lib') return p
      return p.k === 'ptr' && q.k === 'ptr' ? p : common(p, q)
    }
    function unary(e: Extract<Expr, { k: 'un' }>): X {
      if (e.op === 'delete') { const v = expr(e.a).ev; return { t: VOID, ev: f => { release(v(f)); return 0 } } }
      if (e.op === '&') {
        const x = expr(e.a); if (x.t.k === 'lib' || x.t.k === 'fn') return x
        return { t: { k: 'ptr', of: x.t, c: !!x.ro }, pro: !!x.ro, ev: addr(x) }
      }
      const x0 = expr(e.a); line = e.line
      if (e.op === '*') {
        const x = decay(x0); if (x.t.k === 'lib' || x.t.k === 'fn') return x
        if (x.t.k !== 'ptr' || x.t.of.k === 'void') return x.t.k === 'ptr' ? fail('Ein void-Zeiger lässt sich nicht direkt lesen – vorher umwandeln.') : fail(`${show(x.t)} ist kein Zeiger.`)
        return deRef(x)
      }
      if (e.op === '++' || e.op === '--') { changeable(e.a, x0); if (x0.t.k === 'lib') return x0; return { t: x0.t, pro: x0.pro, ev: update(x0, o => binary(e.op[0], o, con(INT, 1))), lv: x0.lv } }
      if (e.op === '!') { const x = truth(x0), v = x.ev; return fold({ t: BOOL, ev: f => v(f) ? 0 : 1 }, x) }
      const x = x0.t.k === 'lib' ? conv(x0, INT) : x0, t = x.t
      if (t.k === 'flt' && e.op !== '~') { const v = x.ev; return e.op === '-' ? fold({ t, ev: f => -v(f) }, x) : { t, ev: v, c: x.c } }
      if (t.k !== 'int') return fail(`„${e.op}" passt nicht zu ${show(t)}.`)
      const p = promote(t), y = conv(x, p), v = y.ev
      if (e.op === '+') return { t: p, ev: v, c: y.c }
      return e.op === '-' ? fold({ t: p, ev: intOp('-', p, () => 0, v) }, y) : fold({ t: p, ev: intOp('^', p, v, p.b === 64 && p.u ? () => 18446744073709551615n : () => -1) }, y)
    }
    function assign(e: Extract<Expr, { k: 'asg' }>): X {
      const x = expr(e.a); line = e.line; changeable(e.a, x)
      if (x.t.k === 'lib') { run((e.b.k === 'init' ? valueOf(e.b, x.t) : expr(e.b)).ev); if (x.lv) { return x } return x }
      if (!e.op) { const r = valueOf(e.b, x.t, e.a.k === 'id' || e.a.k === 'mem' ? `„${e.a.n}"` : undefined); line = e.line; return { t: x.t, ev: store(x, r.ev), lv: x.lv } }
      const b = expr(e.b); line = e.line
      return { t: x.t, ev: update(x, o => binary(e.op, o, b)), lv: x.lv }
    }
    const num = (v: number, suf = ''): Expr => ({ k: 'num', v, t: 'int', suf, dec: true, line })
    function call(e: Extract<Expr, { k: 'call' }>): X {
      const { f, args } = e, at = line
      if (f.k === 'mem') {
        if (f.a.k === 'id' && isSerial(f.a.n) && !local(f.a.n)) return serial(f.a.n, f.n, args)
        const o = expr(f.a); line = at
        if (o.t.k === 'lib') return f.n === 'toString' ? { t: STRING, ev: text(o) } : f.n === 'c_str' ? conv(o, PCHAR) : libCall(o.t.n, f.n, args)
        if (o.t.k === 'str') {
          if (Object.hasOwn(STR, f.n)) return apiCall(f.n, STR[f.n], args, o.ev)
          if (Object.hasOwn(STR_MOD, f.n)) { if (!o.lv) return fail(`„${f.n}()" verändert einen Text – davor muss eine Variable stehen.`); changeable(f.a, o); const put = storer(o), a = STR_MOD[f.n], x = apiCall(f.n, { ...a, r: 'x' }, args, o.ev), v = x.ev; return { t: CODE.get(a.r)!, ev: g => { const [s, r] = v(g); put(g, s); return r } } }
          return fail(`String hat keine Funktion „${f.n}()".`)
        }
        if (o.t.k !== 'st') return fail(`${show(o.t)} hat keine Funktion „${f.n}()"${o.t.k === 'ptr' ? ' – bei Zeigern „->" statt „."' : ''}.`)
        const m = o.t.s.fns.get(f.n)
        if (m) return callFn(m, args, o.ev)
        const cb = field(o.t.s, o.ev, f.n); if (cb?.t.k === 'fn') return callPtr(cb, args)
        return fail(`„${o.t.s.n}" hat keine Funktion „${f.n}()".`)
      }
      if (f.k === 'scope') { const s = glob.get(`${f.q}::${f.n}`); if (s) return s.k === 'fn' ? callFn(s.fs, args) : callPtr(symX(s), args); return libCall(missing(`${f.q}::${f.n}`, 'Die Funktion').k === 'lib' ? f.q : '', f.n, args) }
      if (f.k !== 'id') { const x = expr(f); line = at; return callPtr(x, args) }
      const n = !glob.has(f.n) && /^(str(l?cpy|cat|n?cmp|len|ncpy|ncat|casecmp|chr|str)|mem(cpy|cmp)|sn?printf)_P$/.test(f.n) ? f.n.slice(0, -2) : f.n, l = local(n), c = ctx.fn.cls // …_P: Text im Programmspeicher
      if (l) return callPtr(symX(l), args)
      if (c) { const m = c.fns.get(n); if (m) return callFn(m, args, self); const x = field(c, self, n); if (x) return callPtr(x, args) }
      const g = glob.get(n)
      if (g) return g.k === 'fn' ? callFn(g.fs, args) : callPtr(symX(g), args)
      const special = specials.get(n); if (special) return special(args)
      if (Object.hasOwn(API, n)) return apiCall(n, API[n], args)
      return libCall(missing(n, 'Die Funktion').k === 'lib' ? n : '', n, args)
    }
    function callPtr(x: X, args: Expr[]): X {
      if (x.t.k === 'lib') return libCall(x.t.n, '', args)
      if (x.t.k !== 'fn') return fail('Das ist keine Funktion – die runde Klammer passt hier nicht.')
      const t = x.t, ev = x.ev; if (args.length !== t.ps.length) fail(`Die Funktion braucht ${t.ps.length} Angabe(n), hier stehen ${args.length}.`)
      const evs = args.map((a, i) => param(expr(a), t.ps[i], String(i + 1)))
      return emitCall(ev, evs, t.ret, evs.length)
    }
    const need = (args: Expr[], n: number, name: string) => { if (args.length !== n) fail(`„${name}" braucht ${n} Angabe(n) in der Klammer, hier stehen ${args.length}.`) }
    const arith = (args: Expr[], n: number, nm: string): { t: Int | Flt; e: Ev[] } => { need(args, n, nm); const xs = args.map(expr), t = xs.slice(1).reduce((t, x) => common(t, x.t), common(xs[0].t, xs[0].t)); return { t, e: xs.map(x => conv(x, t).ev) } }
    const bitX = (b: Expr): Expr => ({ k: 'bin', op: '<<', a: num(1, 'ul'), b, line })
    /** Ziel und Elementgröße für memset/memcpy. */
    const block = (e: Expr, into = ''): { t: Ty; ev: Ev; size: number } => { const x = decay(expr(e)); if (x.t.k !== 'ptr') return fail('Hier wird ein Feld oder ein Zeiger gebraucht.'); if (into) noWrite(x, `„${into}()"`); return { t: x.t.of, ev: x.ev, size: sizeOf(x.t.of) } }
    const buffer = (e: Expr, n: string): Ev => { const x = decay(expr(e)); noWrite(x, `„${n}()"`); return conv(x, PCHAR).ev }
    const parts = (bytes: number, size: number) => { if (bytes % size) throw new Error(`${bytes} Byte sind kein ganzes Vielfaches der Elementgröße (${size} Byte) – das wird nicht unterstützt.`); return bytes / size }
    // min, max, abs (ATmega) sowie constrain und sq (überall) sind in der Arduino-Umgebung Makros: Was in der Klammer steht, wird
    // dort zwei- bis dreimal ausgerechnet. Bei constrain(regler.schritt(), 0, 255) läuft der Regler also mehrfach – hier genauso.
    const avr = target.id === 'avr', cond = (op: string, l: Expr, r: Expr, a: Expr, b: Expr): Expr => ({ k: 'cond', c: { k: 'bin', op, a: l, b: r, line }, a, b, line })
    const pick = (op: string, l: Expr, r: Expr, a: Expr, b: Expr): X => expr(cond(op, l, r, a, b))
    const effects = (e: Expr): boolean => {
      switch (e.k) {
        case 'asg': case 'post': return true
        case 'un': return e.op === '++' || e.op === '--' || effects(e.a)
        case 'call': return steps(e) || e.args.some(effects) || e.f.k === 'id' && /^random$/.test(e.f.n)
        case 'bin': return effects(e.a) || effects(e.b)
        case 'cond': return effects(e.c) || effects(e.a) || effects(e.b)
        case 'idx': return effects(e.a) || effects(e.i)
        case 'cast': case 'mem': return effects(e.a)
        case 'make': return steps(e) || e.args.some(effects)
        default: return false
      }
    }
    const twice = (a: Expr[], nm: string): boolean => {
      if (!a.some(effects)) return false
      const w = `Zeile ${line}: „${nm}()" rechnet auf dem Controller mehrfach aus, was in der Klammer steht – Funktionsaufrufe und ++ darin laufen zwei- bis dreimal. Besser das Ergebnis zuerst in eine Variable legen.`
      if (!out.warnings.includes(w)) out.warnings.push(w)
      return true
    }
    const specials = new Map<string, (a: Expr[]) => X>(Object.entries<(a: Expr[]) => X>({
      F: a => { need(a, 1, 'F'); return expr(a[0]) }, FPSTR: a => { need(a, 1, 'FPSTR'); return expr(a[0]) }, PSTR: a => { need(a, 1, 'PSTR'); return expr(a[0]) },
      min: a => { if (avr && twice(a, 'min')) return pick('<', a[0], a[1], a[0], a[1]); const { t, e: [p, q] } = arith(a, 2, 'min'); return { t, ev: f => { const x = p(f), y = q(f); return x < y ? x : y } } },
      max: a => { if (avr && twice(a, 'max')) return pick('>', a[0], a[1], a[0], a[1]); const { t, e: [p, q] } = arith(a, 2, 'max'); return { t, ev: f => { const x = p(f), y = q(f); return x > y ? x : y } } },
      constrain: a => { if (a.length === 3 && twice(a, 'constrain')) return pick('<', a[0], a[1], a[1], cond('>', a[0], a[2], a[2], a[0])); const { t, e: [p, q, r] } = arith(a, 3, 'constrain'); return { t, ev: f => { const x = p(f), lo = q(f), hi = r(f); return x < lo ? lo : x > hi ? hi : x } } },
      abs: a => { if (avr && a.length === 1 && twice(a, 'abs')) return pick('>', a[0], num(0), a[0], { k: 'un', op: '-', a: a[0], line }); const { t, e: [p] } = arith(a, 1, 'abs'); if (t.k === 'flt') return { t, ev: f => Math.abs(p(f)) }; const w = wrapper(t); return { t, ev: f => { const x = p(f); return x < 0 ? w(-x) : x } } },
      labs: a => { need(a, 1, 'labs'); const p = conv(expr(a[0]), I32).ev; return { t: I32, ev: f => Math.abs(p(f)) | 0 } },
      round: a => { need(a, 1, 'round'); const p = conv(expr(a[0]), F64).ev, r: Ev = f => { const x = p(f); return x < 0 ? -Math.floor(-x + 0.5) : Math.floor(x + 0.5) }; const x: X = { t: F64, ev: r }; return target.id === 'avr' ? conv(x, I32) : x },
      sq: a => { need(a, 1, 'sq'); twice(a, 'sq'); return expr({ k: 'bin', op: '*', a: a[0], b: a[0], line }) }, radians: a => { need(a, 1, 'radians'); return expr({ k: 'bin', op: '*', a: a[0], b: { k: 'id', n: 'DEG_TO_RAD', line }, line }) }, degrees: a => { need(a, 1, 'degrees'); return expr({ k: 'bin', op: '*', a: a[0], b: { k: 'id', n: 'RAD_TO_DEG', line }, line }) },
      bit: a => { need(a, 1, 'bit'); return expr(bitX(a[0])) }, _BV: a => { need(a, 1, '_BV'); return expr({ k: 'bin', op: '<<', a: num(1), b: a[0], line }) },
      bitRead: a => { need(a, 2, 'bitRead'); return expr({ k: 'bin', op: '&', a: { k: 'bin', op: '>>', a: a[0], b: a[1], line }, b: num(1), line }) },
      bitSet: a => { need(a, 2, 'bitSet'); return expr({ k: 'asg', op: '|', a: a[0], b: bitX(a[1]), line }) }, bitToggle: a => { need(a, 2, 'bitToggle'); return expr({ k: 'asg', op: '^', a: a[0], b: bitX(a[1]), line }) },
      bitClear: a => { need(a, 2, 'bitClear'); return expr({ k: 'asg', op: '&', a: a[0], b: { k: 'un', op: '~', a: bitX(a[1]), line }, line }) },
      bitWrite: a => { need(a, 3, 'bitWrite'); return expr({ k: 'cond', c: a[2], a: { k: 'asg', op: '|', a: a[0], b: bitX(a[1]), line }, b: { k: 'asg', op: '&', a: a[0], b: { k: 'un', op: '~', a: bitX(a[1]), line }, line }, line }) },
      word: a => a.length === 1 ? conv(expr(a[0]), int(16, true)) : apiCall('word', API.makeWord, a),
      random: a => { if (a.length < 1 || a.length > 2) fail('„random" braucht eine oder zwei Angaben: random(Ende) oder random(Anfang, Ende).'); const e = a.map(x => conv(expr(x), I32).ev); return { t: I32, ev: e.length === 1 ? f => { const n = e[0](f); return n ? rt.random() % n + (n < 0 ? n : 0) : 0 } : f => { const lo = e[0](f), hi = e[1](f); return lo >= hi ? lo : rt.random() % (hi - lo) + lo } } },
      digitalPinToInterrupt: a => { need(a, 1, 'digitalPinToInterrupt'); const p = conv(expr(a[0]), INT).ev; return { t: INT, ev: target.id === 'avr' ? f => { const v = p(f); return v === 2 ? 0 : v === 3 ? 1 : -1 } : p } },
      attachInterrupt: a => {
        need(a, 3, 'attachInterrupt'); const p = conv(expr(a[0]), INT).ev, g = conv(expr(a[1]), FN0).ev, m = conv(expr(a[2]), INT).ev
        return { t: VOID, ev: f => { let pin = p(f); if (target.id === 'avr') { if (pin !== 0 && pin !== 1) { rt.note(`attachInterrupt(${pin}): Diesen Interrupt gibt es am ATmega328P nicht. Nur Pin 2 und 3 können das – digitalPinToInterrupt(Pin) verwenden.`); return 0 } pin += 2 } rt.setIrq(pin, g(f), m(f)); return 0 } }
      },
      sprintf: a => { if (a.length < 2) fail('„sprintf" braucht Puffer und Formattext.'); const d = buffer(a[0], 'sprintf'), s = formatter(a.slice(1)); return { t: INT, ev: f => { const v = s(f); putStr(d(f), v); return v.length } } },
      snprintf: a => { if (a.length < 3) fail('„snprintf" braucht Puffer, Größe und Formattext.'); const d = buffer(a[0], 'snprintf'), n = conv(expr(a[1]), U32).ev, s = formatter(a.slice(2)); return { t: INT, ev: f => { const v = s(f), k = n(f); if (k) putStr(d(f), v.slice(0, k - 1)); return v.length } } },
      memset: a => {
        need(a, 3, 'memset'); const d = block(a[0], 'memset'), v = conv(expr(a[1]), U8), n = conv(expr(a[2]), U32).ev, z = fresh(d.t); let t = d.t; while (t.k === 'arr') t = t.of
        if (v.c !== 0 && t.k !== 'int') fail('memset mit einem anderen Wert als 0 gibt es nur für Ganzzahlen.')
        const w = t.k === 'int' ? wrapper(t) : undefined, rep: (b: number) => any = t.k === 'int' && t.b === 64 ? b => w!(BigInt(b) * 0x0101010101010101n) : b => w!(b * 0x01010101)
        return { t: VOID, ev: f => { const q = d.ev(f), k = parts(n(f), d.size), b = v.ev(f); for (let i = 0; i < k; i++) { if (w && b) { const o = deref(q, i), fill = (o: any[]) => { for (let j = 0; j < o.length; j++) if (Array.isArray(o[j])) fill(o[j]); else o[j] = rep(b) }; if (Array.isArray(o)) fill(o); else poke(q, i, rep(b)) } else { const o = deref(q, i); if (Array.isArray(o)) copyInto(o, z()); else poke(q, i, z()) } } return 0 } }
      },
      memcpy: a => copyMem(a), memmove: a => copyMem(a),
      memcmp: a => { need(a, 3, 'memcmp'); const p = block(a[0]), q = block(a[1]), n = conv(expr(a[2]), U32).ev; if (p.t.k !== 'int' || !same(p.t, q.t)) fail('memcmp gibt es nur für zwei Felder mit demselben Ganzzahltyp.'); return { t: INT, ev: f => { const x = p.ev(f), y = q.ev(f), k = parts(n(f), p.size); for (let i = 0; i < k; i++) { const u = deref(x, i), v = deref(y, i); if (u !== v) return u < v ? -1 : 1 } return 0 } } },
      free: a => { need(a, 1, 'free'); return conv(expr(a[0]), VOID) },
      // Liest immer ohne Vorzeichen und in der Breite des Namens: aus einem char-Feld kommt eine Zahl, kein Zeichen
      ...Object.fromEntries(([['byte', U8], ['word', int(16, true)], ['dword', U32], ['float', undefined], ['ptr', undefined]] as const).flatMap(([k, t]) => ['', '_near'].map(s => [`pgm_read_${k}${s}`, (a: Expr[]) => {
        need(a, 1, `pgm_read_${k}`); const x = expr({ k: 'un', op: '*', a: a[0], line })
        if (!t || x.t.k !== 'int') return x
        if (x.t.b < t.b) fail(`„pgm_read_${k}()" liest ${t.b / 8} Byte, das Feld hat aber nur ${x.t.b / 8} Byte je Platz.`)
        return conv(x, t)
      }]))),
      ...Object.fromEntries(['malloc', 'calloc', 'realloc', 'strtok', 'sscanf', 'strtol', 'strtoul', 'qsort', 'setjmp', 'attachInterruptArg'].map(k => [k, () => fail(`„${k}()" wird in der Simulation nicht unterstützt${/alloc/.test(k) ? ' – ein Feld mit fester Größe geht' : ''}.`)]))
    }))
    function copyMem(a: Expr[]): X {
      need(a, 3, 'memcpy'); const d = block(a[0], 'memcpy'), s = block(a[1]), n = conv(expr(a[2]), U32).ev
      if (!(same(d.t, s.t) || d.t.k === 'int' && s.t.k === 'int' && d.t.b === s.t.b)) fail(`memcpy zwischen ${show(s.t)} und ${show(d.t)} wird in der Simulation nicht unterstützt.`)
      const w = d.t.k === 'int' ? wrapper(d.t) : undefined
      return { t: VOID, ev: f => { const x = d.ev(f), y = s.ev(f), k = parts(n(f), d.size), v: any[] = []; for (let i = 0; i < k; i++) v.push(clone(deref(y, i))); for (let i = 0; i < k; i++) { const o = deref(x, i); if (Array.isArray(o)) copyInto(o, v[i]); else poke(x, i, w ? w(v[i]) : v[i]) } return 0 } }
    }

    // ---------- Anweisungen ----------
    function declare(d: VarDecl, glo: boolean) {
      line = d.line
      let t = resolve(d.t)
      const cst = d.t.k === 'name' && !!d.t.c, init = d.init ?? (d.args?.length === 1 && t.k !== 'st' && t.k !== 'lib' ? d.args[0] : undefined)
      if (t.k === 'void') fail(`„${d.n}" kann nicht vom Typ void sein.`)
      if (t.k === 'auto' && !init) fail(`Bei „auto ${d.n}" fehlt der Startwert.`)
      t = sized(t, init)
      const old = glo ? glob.get(d.n) : ctx.scopes[ctx.scopes.length - 1].get(d.n)
      if (old && !(glo && old.k === 'var' && old.slot < 0)) fail(`„${d.n}" gibt es hier schon.`)
      if ((cells += glo || d.stat ? count(t) : 0) > MAX_CELLS || count(t) > MAX_CELLS) fail(`„${d.n}" ist zu groß – so viel Speicher hat kein unterstützter Controller.`)
      const stat = glo || !!d.stat, n0 = ctx.mk.length
      // Startwert vor dem Eintragen des Namens übersetzen: int x = x + 1 meint das äußere x
      let guardAt: Label | undefined, flag = 0
      if (!glo && d.stat) { guardAt = label(); flag = G.push(0) - 1; zero.push([flag, () => 0]); const g = flag, l = guardAt; emit(n => { const e = l.pc; return () => { if (G[g]) return e; G[g] = 1; return n } }) }
      let x: X | undefined
      if (t.k === 'ref') { const y = expr(init ?? fail(`Der Verweis „${d.n}" braucht eine Variable als Startwert.`)); x = { t, ev: param(y, t, `„${d.n}"`) } } else if (t.k === 'st' && d.args) x = make(t.s, d.args, false)
      else if (t.k === 'lib') { if (d.args) libCall(t.n, 'new', d.args); else if (init) { const v = valueOf(init, t); x = v } } else if (init) { x = valueOf(init, t, `„${d.n}"`); if (t.k === 'auto') { t = x.t; if (t.k === 'void') fail('Diese Funktion liefert keinen Wert (void).') } }
      const fix = x && x.c !== undefined && (t.k === 'int' || t.k === 'flt') ? x.c : undefined, c = cst ? fix : undefined
      const slot = stat ? G.push(0) - 1 : tmp(), sym: Sym = { k: 'var', t, slot, glo: stat, c, ...fixedOf(d.t, t) }
      if (d.t.k === 'name' && d.t.n === 'auto' && t.k === 'ptr') sym.pro = x?.pro ?? !!t.c
      // Feste Werte setzt der Übersetzer ein; Konstanten liegen beim ATmega nur mit PROGMEM im Programmspeicher, sonst immer
      if (c === undefined) { if (stat) { if (!d.pm && (target.int === 16 || !frozen(plainT(d.t)))) bytes += sizeOf(t) } else ctx.peak = Math.max(ctx.peak, ctx.mem += sizeOf(t)) }
      if (stat) zero.push([slot, fix !== undefined ? () => fix : fresh(t)])
      if (glo) glob.set(d.n, sym); else ctx.scopes[ctx.scopes.length - 1].set(d.n, sym)
      const ev: Ev = x ? own(x) : fresh(t)
      if (stat) { if (x && fix === undefined) run(f => { G[slot] = ev(f) }) } else setLoc(slot, ev)
      if (!x) construct(t, stat ? () => G[slot] : f => f[slot])
      if (guardAt) { if (ctx.mk.length === n0 + 1) { ctx.mk.length = n0; ctx.lines.length = n0 } else place(guardAt) } // fester Startwert: Merker unnötig
    }
    const scoped = (g: () => void) => { const m = ctx.mem; ctx.scopes.push(new Map()); g(); ctx.scopes.pop(); ctx.mem = m }
    const body = (s: Stmt) => scoped(() => stmt(s))
    function test(e: Expr, yes: Label, no: Label) { const c = truth(expr(e)); line = e.line; if (c.c !== undefined) jump(c.c ? yes : no); else branch(c.ev, yes, no) }
    function loop(b: Stmt, brk: Label, cnt: Label) { ctx.brk.push(brk); ctx.cnt.push(cnt); body(b); ctx.brk.pop(); ctx.cnt.pop() }
    function stmt(s: Stmt): void {
      line = s.line
      switch (s.k) {
        case 'empty': return
        case 'expr': { const x = expr(s.e); line = s.line; if (x.t.k === 'fn' && s.e.k === 'id') fail(`Nach „${s.e.n}" fehlen die Klammern ().`); if (!x.idle) run(x.ev); return }
        case 'decl': for (const d of s.ds) declare(d, false); return
        case 'block': scoped(() => s.b.forEach(stmt)); return
        case 'if': { const a = label(), b = label(), end = label(); test(s.c, a, b); place(a); body(s.a); if (s.b) { jump(end); place(b); body(s.b); place(end) } else place(b); return }
        case 'while': stmt({ k: 'for', c: s.c, b: s.b, line: s.line }); return
        case 'do': { const top = label(), c = label(), end = label(); place(top); loop(s.b, end, c); place(c); test(s.c, top, end); place(end); return }
        case 'for': scoped(() => {
          if (s.i) stmt(s.i)
          const top = label(), a = label(), next = label(), end = label()
          line = s.line
          const cond = s.c && !steps(s.c) ? pure(() => truth(expr(s.c!))) : undefined
          place(top)
          if (cond) branch(cond.ev, a, end); else if (s.c) test(s.c, a, end)
          place(a); loop(s.b, end, next); place(next); line = s.line
          const inc = s.s && !steps(s.s) ? pure(() => expr(s.s!)) : undefined
          if (cond && !s.s) branch(cond.ev, a, end)
          else if (cond && inc) { const g = inc.ev, c = cond.ev; emit(() => { const y = a.pc, n = end.pc; return f => { g(f); return c(f) ? y : n } }) } else { if (s.s) stmt({ k: 'expr', e: s.s, line: s.line }); jump(top) }
          place(end)
        }); return
        case 'each': scoped(() => {
          const a = expr(s.a); if (a.t.k !== 'arr') return fail('Diese Schleife läuft nur über ein Feld mit bekannter Größe.')
          const i = tmp(), n = a.t.n, slot = tmp(), t0 = resolve(s.d.t), t = t0.k === 'auto' ? a.t.of : t0.k === 'ref' && t0.of.k === 'auto' ? { ...t0, of: a.t.of } : t0, m = a.ev, own = t0.k === 'auto' || t0.k === 'ref' && t0.of.k === 'auto', end = label(), next = label(), top = label(), go = label()
          setLoc(i, () => 0); place(top); branch(f => f[i] < n, go, end); place(go)
          const lv = { k: 'elt' as const, m, x: ((f: any[]) => f[i]) as Ev }; const fx = fixedOf(s.d.t, t)
          if (own && a.ro && t.k === 'ref') { t.c = true; fx.ro = true } // auto& übernimmt const vom Feld
          if (own && a.pro) fx.pro = true
          setLoc(slot, param({ t: a.t.of, ev: load(lv), lv, ro: a.ro }, t, `„${s.d.n}"`))
          ctx.scopes[ctx.scopes.length - 1].set(s.d.n, { k: 'var', t, slot, glo: false, ...fx })
          loop(s.b, end, next); place(next); run(f => { f[i]++ }); jump(top); place(end)
        }); return
        case 'switch': {
          const x = expr(s.v), v = x.t.k === 'lib' ? conv(x, INT) : x; line = s.line
          if (v.t.k !== 'int') return fail('„switch" geht nur mit Ganzzahlen, Zeichen und Aufzählungen.')
          const t = promote(v.t), ev = conv(v, t).ev, table = new Map<any, Label>(), end = label()
          let dflt = end
          emit(() => { const m = new Map([...table].map(([k, l]) => [k, l.pc])), d = dflt.pc; return f => m.get(ev(f)) ?? d })
          ctx.brk.push(end)
          scoped(() => { for (const b of s.b) if (b.k === 'case') { const l = label(); place(l); line = b.line; if (!b.v) { dflt = l; continue } let own = true; const c = pure(() => { const y = expr(b.v!); own = y.t.k !== 'lib'; return conv(y, t) }); if (!own) continue /* Wert der Bibliothek unbekannt: trifft nie zu */; if (c?.c === undefined) fail('Hinter „case" muss ein fester Wert stehen.'); if (table.has(c!.c)) fail(`Der Wert ${c!.c} kommt in „case" doppelt vor.`); table.set(c!.c, l) } else stmt(b) })
          ctx.brk.pop(); place(end); return
        }
        case 'break': case 'continue': { const l = (s.k === 'break' ? ctx.brk : ctx.cnt).at(-1); if (!l) return fail(`„${s.k}" steht außerhalb einer Schleife.`); jump(l); return }
        case 'return': {
          let t = ctx.fn.ret
          if (!s.v) { if (t.k !== 'void' && t.k !== 'auto') fail(`„${ctx.fn.n}" muss einen Wert zurückgeben (${show(t)}).`); emit(() => () => { rt.leave(0); return -1 }); return }
          if (t.k === 'void') { const x = expr(s.v); if (x.t.k !== 'void' && x.t.k !== 'lib') fail(`„${ctx.fn.n}" ist als void angelegt und kann keinen Wert zurückgeben.`); run(x.ev); emit(() => () => { rt.leave(0); return -1 }); return }
          let ev: Ev
          if (t.k === 'auto') { const x = decay(expr(s.v)); t = ctx.fn.ret = x.t.k === 'ptr' && x.pro ? { ...x.t, c: true } : x.t; ev = own(x) } else if (t.k === 'ref') { const x = expr(s.v); ev = param(x, t, 'der Rückgabe') } else ev = own(valueOf(s.v, t, `Der Rückgabewert von „${ctx.fn.n}"`))
          line = s.line; emit(() => f => { rt.leave(ev(f)); return -1 }); return
        }
      }
    }
    /** Rumpf einer Funktion übersetzen. */
    function compileFn(fn: Fn, before?: () => void) {
      const saved = ctx, savedLine = line, off = fn.cls ? 1 : 0
      ctx = { fn, scopes: [new Map()], n: off + fn.ps.length, mk: [], lines: [], brk: [], cnt: [], mem: 0, peak: 0, outer: fn.decl.n.startsWith('(') ? saved : undefined }
      line = fn.decl.line
      fn.ps.forEach((p, i) => { if (p.n) { if (ctx.scopes[0].has(p.n)) fail(`Der Parameter „${p.n}" kommt doppelt vor.`); ctx.scopes[0].set(p.n, { k: 'var', t: p.t, slot: off + i, glo: false, ...fixedOf(fn.decl.ps[i].t, p.t) }) } })
      try {
      before?.()
      fn.decl.body?.forEach(stmt)
      const n = fn.n, silent = fn.ret.k === 'void' || fn.ret.k === 'auto'
      emit(() => () => { if (!silent) rt.note(`„${n}" endet ohne return, obwohl die Funktion einen Wert liefern soll – es kommt ein Zufallswert heraus (hier 0).`); rt.leave(0); return -1 })
      if (fn.ret.k === 'auto') fn.ret = VOID
      fn.code = ctx.mk.map((m, i) => m(i + 1)); fn.lines = ctx.lines
      fn.tmpl = new Array(ctx.n).fill(0)
      if (ctx.peak > deep) { deep = ctx.peak; deepIn = fn.n }
      } finally { ctx = saved }
      line = savedLine
    }
    function lambda(d: FnDecl): X { const fn = signature(d); compileFn(fn); return fnX([fn]) }
    const signature = (d: FnDecl, cls?: Struct): Fn => { line = d.line; const ps = d.ps.map((p: Param) => ({ n: p.n, t: resolve(p.t), def: p.def })); return new Fn(d.n, resolve(d.ret), ps, d, cls) }

    // ---------- Aufbau in der Reihenfolge des Quelltexts ----------
    const init = new Fn('Start', VOID, [], { n: 'Start', ret: { k: 'name', n: 'void', line: 1 }, ps: [], line: 1 })
    ctx = { fn: init, scopes: [new Map()], n: 0, mk: [], lines: [], brk: [], cnt: [], mem: 0, peak: 0 }
    emit(n => () => { for (const [k, g] of zero) G[k] = g(); return n })
    const structs: Struct[] = [], bodies: { fn: Fn; line: number }[] = []
    for (const t of tops) if (t.k === 'struct') { const s: Struct = { n: t.n, fields: [], fns: new Map(), ctors: [] }; structs.push(s); types.set(t.n, { k: 'st', s }); for (const f of t.fns) if (f.n !== t.n) methods.add(f.n) }
    // 1. Typen und feste Werte – Feldgrößen dürfen beides benutzen
    const early = new Set<VarDecl>(), outside = new Map<string, VarDecl>()
    for (const t of tops) if (t.k === 'var' && t.d.q) outside.set(`${t.d.q}::${t.d.n}`, t.d)
    for (const t of tops) guard(1, () => {
      if (t.k === 'typedef') { line = t.line; types.set(t.n, resolve(t.t)); named.set(t.n, plainT(t.t)) }
      else if (t.k === 'enum') {
        const ty = t.base ? resolve(t.base) : INT; types.set(t.n, ty); let v = -1
        for (const i of t.items) { line = i.line; if (i.v) { const x = pure(() => conv(expr(i.v!), I32)); if (x?.c === undefined) fail(`Der Wert von „${i.n}" muss fest sein.`); v = x!.c } else v++; const s: Sym = { k: 'con', t: ty, c: v }; glob.set(`${t.n}::${i.n}`, s); if (!t.cls) { if (glob.has(i.n)) fail(`„${i.n}" gibt es schon.`); glob.set(i.n, s) } }
      } else if (t.k === 'struct') {
        const s = (types.get(t.n) as { s: Struct }).s
        for (const f of t.fields) { line = f.line; if (s.fields.some(q => q.n === f.n)) fail(`„${t.n}" hat das Feld „${f.n}" doppelt.`); const ty = sized(resolve(f.t), f.init); if (ty.k === 'st' && ty.s === s || ty.k === 'arr' && count(ty) > MAX_CELLS) fail(`Das Feld „${f.n}" ist so nicht möglich.`); s.fields.push({ n: f.n, t: ty, init: f.init, line: f.line, mut: f.mut, ...fixedOf(f.t, ty) }) }
        // Der Startwert einer statischen Variablen steht meist außerhalb der Klasse und folgt in Schritt 3 an seiner Stelle
        for (const v of t.stats) { const d = outside.get(`${t.n}::${v.n}`), open = v.t.k === 'arr' && !v.t.n; declare({ ...v, n: `${t.n}::${v.n}`, t: open && d ? d.t : v.t, init: open && d ? d.init : v.init, args: d?.args }, true) }
      } else if (t.k === 'var' && !t.d.q && t.d.t.k === 'name' && t.d.t.c && t.d.init && !steps(t.d.init) && t.d.init.k !== 'init') {
        // const-Zahlen sofort, damit sie als Feldgröße taugen; was hier noch nicht geht, folgt in Schritt 3
        const n = ctx.mk.length, w = out.warnings.slice(), h = [...hinted], u = [...unknown]
        try { const x = pure(() => conv(expr(t.d.init!), resolve(t.d.t))); if (x?.c !== undefined && x.t.k !== 'ptr') { declare(t.d, true); early.add(t.d) } } catch (err) { if (!(err instanceof SketchError)) throw err; ctx.mk.length = n; ctx.lines.length = n; out.warnings = w; hinted = new Set(h); unknown = new Set(u) }
      }
    })
    // 2. Köpfe aller Funktionen – ein Aufruf darf vor der Funktion stehen
    const heads: { fn: Fn; key: string }[] = []
    const addFn = (list: Fn[], fn: Fn) => { const twin = list.findIndex(o => o.ps.length === fn.ps.length && o.ps.every((p, i) => same(p.t, fn.ps[i].t))); if (twin < 0) list.push(fn); else { const o = list[twin]; if (o.decl.body && fn.decl.body) fail(`Die Funktion „${fn.n}" gibt es zweimal (auch in Zeile ${o.decl.line}).`); if (fn.decl.body) { fn.ps.forEach((p, i) => { p.def ??= o.ps[i].def }); list[twin] = fn } else fn.ps.forEach((p, i) => { o.ps[i].def ??= p.def }) } }
    const member = (s: Struct, d: FnDecl) => { const fn = signature(d, s); if (d.n === s.n) addFn(s.ctors, fn); else { const l = s.fns.get(d.n) ?? []; s.fns.set(d.n, l); addFn(l, fn); methods.add(d.n) } }
    for (const t of tops) guard(1, () => {
      if (t.k === 'struct') { const s = (types.get(t.n) as { s: Struct }).s; for (const f of t.fns) member(s, f) }
      if (t.k !== 'fn') return
      if (t.f.cls) { const c = types.get(t.f.cls); line = t.f.line; if (c?.k !== 'st') return fail(`Die Klasse „${t.f.cls}" gibt es nicht.`); member(c.s, t.f); return }
      const fn = signature(t.f), g = glob.get(t.f.n)
      if (g && g.k !== 'fn') fail(`„${t.f.n}" gibt es schon als Variable.`)
      const l = g?.k === 'fn' ? g.fs : []; if (!g) glob.set(t.f.n, { k: 'fn', fs: l })
      addFn(l, fn); heads.push({ fn, key: t.f.n })
    })
    // 3. Globale Variablen in der Reihenfolge ihrer Startwerte
    for (const t of tops) if (t.k === 'var' && !early.has(t.d)) guard(t.d.line, () => {
      if (!t.d.q) return declare(t.d, true)
      line = t.d.line
      const s = glob.get(`${t.d.q}::${t.d.n}`)
      if (s?.k !== 'var') return fail(`„${t.d.q}" hat keine statische Variable „${t.d.n}".`)
      if (t.d.init && s.t.k !== 'lib') { const ev = own(valueOf(t.d.init, s.t, `„${t.d.n}"`)), slot = s.slot; run(f => { G[slot] = ev(f) }) }
    })
    for (const s of glob.values()) if (s.k === 'fn') for (const fn of s.fs) { if (fn.decl.body) { if (!out.functions.includes(fn.n)) out.functions.push(fn.n); bodies.push({ fn, line: fn.decl.line }) } }
    // 4. Rümpfe
    for (const s of structs) {
      for (const fn of s.ctors) if (fn.decl.body) guard(fn.decl.line, () => compileFn(fn, () => {
        const done = new Set<string>()
        for (const c of fn.decl.ctor ?? []) {
          line = c.line; done.add(c.n)
          const i = s.fields.findIndex(f => f.n === c.n); if (i < 0) fail(`„${s.n}" hat kein Feld „${c.n}".`)
          const t = s.fields[i].t
          if (t.k === 'lib') { libCall(t.n, 'new', c.args); continue }
          if (t.k !== 'st' && t.k !== 'arr' && c.args.length !== 1) fail(`„${c.n}" braucht genau einen Startwert.`)
          const x = t.k === 'st' ? make(t.s, c.args, false) : valueOf(t.k === 'arr' ? { k: 'init', items: c.args.map(v => ({ v })), line } : c.args[0], t), ev = t.k === 'ref' ? param(x, t, `„${c.n}"`) : own(x)
          run(f => { f[0][i] = ev(f) })
        }
        s.fields.forEach((q, i) => { if (!q.init && !done.has(q.n)) construct(q.t, f => f[0][i]) })
      }))
      for (const l of s.fns.values()) for (const fn of l) if (fn.decl.body) guard(fn.decl.line, () => compileFn(fn))
    }
    for (const b of bodies) guard(b.line, () => compileFn(b.fn))
    // Funktion angekündigt, aber nirgends geschrieben: fällt erst beim Aufruf auf
    const open = [...heads.map(h => h.fn), ...structs.flatMap(s => [...s.ctors, ...[...s.fns.values()].flat()])].filter(f => !f.decl.body)
    for (const f of open) { const text = `Die Funktion „${f.n}" ist angekündigt (Zeile ${f.decl.line}), aber nirgends ausgeschrieben.`; f.code = [() => { throw new Error(text) }]; f.lines = [f.decl.line]; f.tmpl = new Array(f.ps.length + 1).fill(0) }
    for (const s of glob.values()) if (s.k === 'fn') for (const f of s.fs) if (!f.decl.body && !out.warnings.some(w => w.includes(`„${f.n}" ist angekündigt`))) out.warnings.push(`Die Funktion „${f.n}" ist angekündigt (Zeile ${f.decl.line}), aber nirgends ausgeschrieben.`)

    emit(() => () => { rt.leave(0); return -1 })
    init.code = ctx.mk.map((m, i) => m(i + 1)); init.lines = ctx.lines; init.tmpl = new Array(ctx.n).fill(0)
    const main = (n: string) => { const s = glob.get(n); if (s?.k !== 'fn') return undefined; const f = s.fs.find(x => x.decl.body && !x.ps.length); if (!f) out.errors.push(`Zeile ${s.fs[0].decl.line}: ${n}() muss ohne Angaben in der Klammer stehen.`); return f }
    out.init = init; out.setup = main('setup'); out.loop = main('loop')
    if (!out.setup && !out.loop && !out.errors.length) out.errors.push('Weder setup() noch loop() gefunden – ist das ein Arduino-Sketch?')
    else if (!out.setup || !out.loop) out.warnings.push(`${out.setup ? 'loop' : 'setup'}() fehlt – die Arduino-Umgebung würde den Sketch so nicht übersetzen.`)
    // Ab 75 % warnt auch die Arduino-Umgebung: Stapel, Bibliotheken und beim ATmega die Texte brauchen den Rest
    const all = bytes + deep, ram = target.ram
    if (ram && all >= 0.75 * ram) {
      const n = (v: number) => v.toLocaleString('de-DE'), what = `${target.name}: Die Variablen brauchen ${n(all)} von ${n(ram)} Byte Arbeitsspeicher${deep > 0.1 * all ? `, davon ${n(deep)} die lokalen in „${deepIn}"` : ''}.`
      out.warnings.push(all > ram ? `${what} Das passt nicht: Auf der Platine stürzt der Sketch ab oder lässt sich nicht übertragen. Die Simulation rechnet trotzdem weiter.` : `${what} Stapel und Bibliotheken brauchen auch Platz – es kann zu Abstürzen kommen.`)
    }
    if (unknown.size) out.warnings.push(`Aus den Bibliotheken nicht bekannt und deshalb ohne Wirkung (Wert 0): ${[...unknown].slice(0, 12).join(', ')}${unknown.size > 12 ? ` und ${unknown.size - 12} weitere` : ''}.`)
  }
}
