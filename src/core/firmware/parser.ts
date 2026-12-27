// Liest die Wörter eines Arduino-Sketches in einen Syntaxbaum. Der Baum enthält nur Daten – ausgeführt wird er in compile.ts.
import { SketchError, type Tok } from './lexer'

/** Typ, wie er im Quelltext steht. */
export type TN =
  | { k: 'name'; n: string; line: number; c?: boolean }
  | { k: 'ptr'; of: TN; c?: boolean } | { k: 'ref'; of: TN } | { k: 'arr'; of: TN; n: Expr | null }
  | { k: 'fn'; ret: TN; ps: Param[] }
export interface Param { n: string; t: TN; def?: Expr }
export type Expr = { line: number } & (
  | { k: 'num'; v: number | bigint; t: 'int' | 'flt' | 'chr' | 'bool'; suf: string; dec?: boolean }
  | { k: 'str'; s: string } | { k: 'id'; n: string } | { k: 'scope'; q: string; n: string } | { k: 'this' } | { k: 'null' }
  | { k: 'un'; op: string; a: Expr } | { k: 'post'; op: string; a: Expr }
  | { k: 'bin'; op: string; a: Expr; b: Expr } | { k: 'asg'; op: string; a: Expr; b: Expr } | { k: 'cond'; c: Expr; a: Expr; b: Expr }
  | { k: 'call'; f: Expr; args: Expr[] } | { k: 'idx'; a: Expr; i: Expr } | { k: 'mem'; a: Expr; n: string }
  | { k: 'cast'; t: TN; a: Expr } | { k: 'make'; t: TN; args: Expr[] } | { k: 'szt'; t: TN } | { k: 'sze'; a: Expr }
  | { k: 'init'; items: { n?: string; v: Expr }[] } | { k: 'new'; t: TN; n?: Expr; args: Expr[] } | { k: 'lam'; fn: FnDecl })
/** q: Klasse davor bei „int Zaehler::anzahl = 7;" (statische Klassenvariable). */
export interface VarDecl { n: string; t: TN; init?: Expr; args?: Expr[]; stat?: boolean; q?: string; mut?: boolean; /** im Programmspeicher (PROGMEM), belegt keinen Arbeitsspeicher */ pm?: boolean; line: number }
export type Stmt = { line: number } & (
  | { k: 'expr'; e: Expr } | { k: 'decl'; ds: VarDecl[] } | { k: 'block'; b: Stmt[] } | { k: 'empty' }
  | { k: 'if'; c: Expr; a: Stmt; b?: Stmt } | { k: 'while'; c: Expr; b: Stmt } | { k: 'do'; c: Expr; b: Stmt }
  | { k: 'for'; i?: Stmt; c?: Expr; s?: Expr; b: Stmt } | { k: 'each'; d: VarDecl; a: Expr; b: Stmt }
  | { k: 'switch'; v: Expr; b: (Stmt | { k: 'case'; v: Expr | null; line: number })[] }
  | { k: 'break' } | { k: 'continue' } | { k: 'return'; v?: Expr })
export interface FnDecl { n: string; ret: TN; ps: Param[]; body?: Stmt[]; cls?: string; ctor?: { n: string; args: Expr[]; line: number }[]; line: number }
export type Top =
  | { k: 'fn'; f: FnDecl } | { k: 'var'; d: VarDecl }
  | { k: 'struct'; n: string; fields: VarDecl[]; fns: FnDecl[]; stats: VarDecl[]; line: number }
  | { k: 'enum'; n: string; cls: boolean; items: { n: string; v?: Expr; line: number }[]; base?: TN; line: number }
  | { k: 'typedef'; n: string; t: TN; line: number }

const NAMES: Record<string, string> = { __proto__: null as never,
  void: 'void', bool: 'bool', boolean: 'bool', float: 'float', double: 'double', byte: 'uint8', word: 'uint16', String: 'String', __FlashStringHelper: 'char', auto: 'auto', wchar_t: 'int32',
  int8_t: 'int8', uint8_t: 'uint8', int16_t: 'int16', uint16_t: 'uint16', int32_t: 'int32', uint32_t: 'uint32', int64_t: 'int64', uint64_t: 'uint64',
  uint_fast8_t: 'uint8', uint_least8_t: 'uint8', int_fast8_t: 'int8', uint_fast16_t: 'uint', int_fast16_t: 'int', uint_fast32_t: 'uint32', int_fast32_t: 'int32',
  size_t: 'uint', ssize_t: 'int', ptrdiff_t: 'int', uintptr_t: 'uint', prog_char: 'char', time_t: 'long', gpio_num_t: 'int', esp_err_t: 'int', BaseType_t: 'int', UBaseType_t: 'uint', TickType_t: 'uint32'
}
const WORDS = new Set(['unsigned', 'signed', 'long', 'short', 'int', 'char'])
const QUAL = new Set(['const', 'static', 'volatile', 'register', 'constexpr', 'inline', 'extern', 'mutable', 'explicit', 'typename', '__inline__', '__unused',
  'IRAM_ATTR', 'DRAM_ATTR', 'PROGMEM', 'RTC_DATA_ATTR', 'RTC_NOINIT_ATTR', 'ICACHE_RAM_ATTR', 'ICACHE_FLASH_ATTR', 'ARDUINO_ISR_ATTR', '__not_in_flash_func'])
const RESERVED = new Set(['if', 'else', 'while', 'for', 'do', 'switch', 'case', 'default', 'return', 'break', 'continue', 'new', 'delete', 'sizeof', 'typedef', 'goto', 'using', 'struct', 'class', 'enum', 'union', 'template', 'namespace', 'operator', 'try', 'catch', 'throw', 'this', 'true', 'false', 'nullptr', 'virtual', 'friend', 'public', 'private', 'protected', 'static_cast', 'reinterpret_cast', 'const_cast', 'dynamic_cast', 'asm', '__asm__', '__asm'])
/** Sprachmittel, die es in der Simulation nicht gibt – mit dem Grund in einfachen Worten. */
const NOT_YET: Record<string, string> = { __proto__: null as never,
  union: '„union" (mehrere Variablen auf demselben Speicherplatz)', template: 'Vorlagen („template")', namespace: 'eigene Namensräume („namespace")', operator: 'eigene Rechenzeichen („operator")',
  goto: 'Sprünge mit „goto"', try: 'Ausnahmen („try/catch")', throw: 'Ausnahmen („throw")', asm: 'Assembler-Befehle', __asm__: 'Assembler-Befehle', __asm: 'Assembler-Befehle', virtual: 'virtuelle Funktionen („virtual")', friend: '„friend"', dynamic_cast: '„dynamic_cast"'
}
const BIN: Record<string, number> = { __proto__: null as never, '||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6, '<': 7, '>': 7, '<=': 7, '>=': 7, '<<': 8, '>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10 }
const ASG = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>='])

export function parse(toks: Tok[]): Top[] {
  let p = 0, anon = 0
  const tops: Top[] = []
  const types = new Set<string>(), named = new Set<string>() // Namen von Variablen: „flags & MASKE" ist dann gerechnet, nicht deklariert
  // Namen von struct, class und enum gelten im ganzen Sketch (die Arduino-Umgebung sortiert Prototypen ebenso nach vorn)
  for (let i = 0; i < toks.length - 1; i++) if (toks[i].k === 'id' && /^(struct|class|enum)$/.test(toks[i].s)) { const n = toks[i + 1].s === 'class' ? toks[i + 2] : toks[i + 1]; if (n?.k === 'id') types.add(n.s) }

  const cur = () => toks[p]
  const at = (d: number) => toks[Math.min(p + d, toks.length - 1)]
  const is = (s: string, d = 0) => { const t = at(d); return t.s === s && (t.k === 'op' || t.k === 'id') }
  const show = (t: Tok) => t.k === 'eof' ? 'das Ende des Sketches' : t.k === 'str' ? `„"${t.s.slice(0, 20)}""` : `„${t.s}"`
  const fail = (msg: string, line = cur().line): never => { throw new SketchError(line, msg) }
  const eat = (s: string) => is(s) ? (p++, true) : false
  const need = (s: string, where: string) => {
    if (eat(s)) return
    // Ein fehlendes Semikolon gehört zur Zeile davor
    fail(`${where}: „${s}" erwartet, gefunden ${show(cur())}.`, s === ';' && p > 0 ? toks[p - 1].line : cur().line)
  }
  const notYet = (w: string, line = cur().line): never => fail(`${NOT_YET[w]} – das wird in der Simulation nicht unterstützt.`, line)
  const isId = (d = 0) => at(d).k === 'id' && !RESERVED.has(at(d).s)
  const ident = (what: string) => { if (!isId()) { if (cur().k === 'id' && NOT_YET[cur().s]) notYet(cur().s); fail(`${what} erwartet, gefunden ${show(cur())}.`) } return toks[p++].s }
  /** Stelle hinter der zu `d` gehörenden schließenden Klammer (relativ zu p). */
  const skipPar = (d: number, o = '(', c = ')') => { let n = 0; for (let i = d; p + i < toks.length; i++) { if (at(i).k !== 'op') continue; if (at(i).s === o) n++; else if (at(i).s === c && --n === 0) return i + 1 } return -1 }
  /** Vorlagen-Angaben „<…>" ab Stelle d überspringen; −1, wenn es keine sind. */
  const skipTmpl = (d: number) => {
    if (!is('<', d)) return -1
    for (let i = d + 1, n = 1; i < d + 40; i++) { const t = at(i); if (t.k === 'id' || t.k === 'int' || t.k === 'str' || t.s === ',' || t.s === '::' || t.s === '*' || t.s === '&') continue; if (t.s === '<') n++; else if (t.s === '>') { if (--n === 0) return i + 1 } else if (t.s === '>>') { n -= 2; if (n <= 0) return i + 1 } else return -1 }
    return -1
  }
  const isBuiltin = (d = 0) => at(d).k === 'id' && (WORDS.has(at(d).s) || at(d).s in NAMES && Object.hasOwn(NAMES, at(d).s))
  /** Beginnt hier eine Typangabe? Unbekannte Namen zählen nur, wenn danach ein weiterer Name folgt („WebServer server"). */
  const isType = (d = 0, inParams = false): boolean => {
    const t = at(d)
    if (t.k !== 'id') return false
    if (isBuiltin(d) || QUAL.has(t.s) || /^(struct|class|enum|union)$/.test(t.s)) return true
    if (types.has(t.s)) return !(is('(', d + 1) && !is('*', d + 2) || is('::', d + 1) || is('.', d + 1) || is('{', d + 1) && !inParams)
    if (RESERVED.has(t.s)) return false
    if (is('::', d + 1) && isId(d + 2)) return isType(d + 2, inParams)
    const tm = skipTmpl(d + 1); if (tm > 0 && isId(tm)) return true
    if (isId(d + 1) || QUAL.has(at(d + 1).s) && at(d + 1).k === 'id') return true
    if ((is('*', d + 1) || is('&', d + 1)) && !named.has(t.s)) { let e = d + 1; while (is('*', e) || is('&', e) || is('const', e)) e++; return isId(e) && (inParams || /^[=;,)(]$/.test(at(e + 1).s)) || (inParams && /^[,)]$/.test(at(e).s)) }
    return false
  }

  /** Variable in der Bedingung: if (int x = lies()). Ohne „=" hinter dem Namen ist es eine Rechnung wie if (flags & MASKE). */
  const declares = (d: number) => {
    let e = d
    while (at(e).k === 'id' && QUAL.has(at(e).s)) e++
    if (WORDS.has(at(e).s)) while (WORDS.has(at(e).s)) e++
    else { if (at(e).k !== 'id') return false; e++; while (is('::', e)) e += 2 }
    while (is('*', e) || is('&', e) || is('const', e)) e++
    return isId(e) && is('=', e + 1)
  }

  interface Spec { t: TN; stat: boolean; con: boolean; ext: boolean; mut: boolean; pm: boolean }
  const attrs = () => { for (;;) { if (is('__attribute__') || is('alignas')) { p++; p += skipPar(0) } else if (is('[') && is('[', 1)) p += skipPar(0, '[', ']'); else return } }
  function spec(): Spec {
    let stat = false, con = false, ext = false, mut = false, pm = false, name = '', uns = false, sig = false, lng = 0, shrt = false, chr = false, any = false
    const line = cur().line
    for (;;) {
      attrs()
      const t = cur()
      if (t.k !== 'id') break
      if (NOT_YET[t.s]) notYet(t.s)
      if (QUAL.has(t.s)) { p++; if (t.s === 'static') stat = true; if (t.s === 'const' || t.s === 'constexpr') con = true; if (t.s === 'extern') ext = true; if (t.s === 'mutable') mut = true; if (t.s === 'PROGMEM') pm = true; continue }
      if (name) break
      if (WORDS.has(t.s)) { p++; any = true; if (t.s === 'unsigned') uns = true; else if (t.s === 'signed') sig = true; else if (t.s === 'long') lng++; else if (t.s === 'short') shrt = true; else if (t.s === 'char') chr = true; continue }
      if (any) { if (t.s === 'double' && lng) { p++; name = 'double' } break }
      if (Object.hasOwn(NAMES, t.s)) { p++; name = NAMES[t.s]; continue }
      if (t.s === 'struct' || t.s === 'class') {
        while (is('__attribute__', 1)) toks.splice(p + 1, skipPar(2) - 1)
        if (is('{', 1) || isId(1) && (is('{', 2) || is(':', 2) || is('final', 2))) { name = structDef(); continue }
        p++; name = ident('Name des Typs'); continue
      }
      if (t.s === 'enum') { if (is('{', 1) || is('class', 1) || is('{', 2) || is(':', 2)) { name = enumDef(); continue } p++; name = ident('Name der Aufzählung'); continue }
      if (RESERVED.has(t.s)) break
      p++; name = t.s
      while (is('::')) { p++; const n = ident('Name'); if (name === 'std') { if (Object.hasOwn(NAMES, n)) { name = NAMES[n]; break } if (!/^(string)$/.test(n)) fail(`„std::${n}" wird in der Simulation nicht unterstützt – mit einem einfachen Feld geht es.`) } name = `${name}::${n}` }
      const tm = skipTmpl(0); if (tm > 0) p += tm
    }
    if (any && !name) name = chr ? (uns ? 'uint8' : sig ? 'int8' : 'char') : shrt ? (uns ? 'uint16' : 'int16') : lng ? (uns ? 'u' : '') + (lng > 1 ? 'llong' : 'long') : uns ? 'uint' : 'int'
    if (!name) fail(`Hier wird ein Typ erwartet (int, float, String …), gefunden ${show(cur())}.`)
    return { t: { k: 'name', n: name, line, c: con || undefined }, stat, con, ext, mut, pm }
  }
  interface D { n?: string; q?: string; pm?: boolean; line: number; wrap: (t: TN) => TN; fn?: Param[] }
  function params(): Param[] { // nach „(" bis einschließlich „)"
    const ps: Param[] = []
    if (is('void') && is(')', 1)) p++
    while (!is(')')) {
      if (is('...')) fail('Eigene Funktionen mit beliebig vielen Werten („...") werden in der Simulation nicht unterstützt.')
      const s = spec(), d = declr(false)
      let t = d.wrap(s.t)
      if (d.fn) t = { k: 'ptr', of: { k: 'fn', ret: t, ps: d.fn } }
      if (t.k === 'arr') t = { k: 'ptr', of: t.of }
      ps.push({ n: d.n ?? '', t, def: eat('=') ? assign() : undefined })
      if (!eat(',')) break
    }
    need(')', 'Parameterliste')
    return ps
  }
  /** Name mit *, &, [] und Parametern. ctor: „name(…)" kann auch ein Objekt mit Startwerten sein. */
  function declr(ctor: boolean): D {
    attrs()
    if (eat('*')) { let c = false; while (is('const') || is('volatile')) { c ||= is('const'); p++ } const d = declr(ctor); return { ...d, wrap: t => d.wrap({ k: 'ptr', of: t, c: c || undefined }) } }
    if (is('&') || is('&&')) { p++; const d = declr(ctor); return { ...d, wrap: t => d.wrap({ k: 'ref', of: t }) } }
    const line = cur().line
    let inner: D = { line, wrap: t => t }, pm = false
    if (is('(') && (is('*', 1) || is('&', 1))) { p++; inner = declr(false); need(')', 'Zeiger auf eine Funktion') }
    else {
      while (cur().k === 'id' && QUAL.has(cur().s)) pm = toks[p++].s === 'PROGMEM' || pm
      if (isId()) { let n = toks[p++].s, q: string | undefined; while (is('::')) { p++; if (is('~')) fail('Destruktoren werden in der Simulation nicht unterstützt.'); if (is('operator')) notYet('operator'); q = n; n = ident('Name') } named.add(n); inner = { n, q, line, wrap: t => t } }
      else if (is('operator')) notYet('operator')
    }
    const suf: ((t: TN) => TN)[] = []
    let fn: Param[] | undefined
    for (;;) {
      if (is('[') && !is('[', 1)) { p++; const n = is(']') ? null : assign(); need(']', 'Feldgröße'); suf.push(t => ({ k: 'arr', of: t, n })) }
      else if (is('(') && (!ctor || paramList())) { p++; const ps = params(); if (inner.n && !inner.fn && inner.wrap({ k: 'name', n: '', line }).k === 'name') fn = ps; else suf.push(t => ({ k: 'fn', ret: t, ps })); if (fn) break }
      else break
    }
    if (!fn) while (cur().k === 'id' && cur().s !== 'const' && QUAL.has(cur().s)) pm = toks[p++].s === 'PROGMEM' || pm // „tabelle[] PROGMEM = …“
    return { ...inner, line, pm: pm || inner.pm, fn: fn ?? inner.fn, wrap: t => inner.wrap(suf.reduceRight((a, f) => f(a), t)) }
  }
  const paramList = () => is(')', 1) || is('void', 1) && is(')', 2) || isType(1, true) && !(isBuiltin(1) && is('(', 2) && !is('*', 3))

  // Typen aus Funktionen landen ebenfalls ganz oben: Ihr Name gilt dann im ganzen Sketch, gerechnet wird gleich
  function structDef(): string {
    const line = cur().line; p++
    const n = isId() ? toks[p++].s : `(ohne Namen ${++anon})`
    types.add(n); eat('final')
    if (is(':')) fail(`„${n}" erbt von einer anderen Klasse – Vererbung wird in der Simulation nicht unterstützt.`)
    need('{', `struct „${n}"`)
    const top: Extract<Top, { k: 'struct' }> = { k: 'struct', n, fields: [], fns: [], stats: [], line }
    while (!is('}')) {
      if (cur().k === 'eof') fail(`Zu „${n}" fehlt die schließende Klammer „}".`, line)
      if (/^(public|private|protected)$/.test(cur().s) && is(':', 1)) { p += 2; continue }
      if (eat(';')) continue
      if (is('~')) fail('Destruktoren werden in der Simulation nicht unterstützt.')
      while (is('explicit') || is('inline')) p++
      if (is(n) && is('(', 1)) { const l = cur().line; p += 2; top.fns.push(fnRest(n, { k: 'name', n: 'void', line: l }, params(), l, n)); continue }
      const s = spec()
      if (eat(';')) continue
      for (;;) {
        const d = declr(false)
        if (d.fn && d.n) { if (s.stat) fail(`Statische Funktionen in „${n}" werden in der Simulation nicht unterstützt.`); top.fns.push(fnRest(d.n, d.wrap(s.t), d.fn, d.line, n)); break }
        if (is(':')) fail('Bitfelder (Felder mit „: Anzahl Bits") werden in der Simulation nicht unterstützt.')
        if (!d.n) fail(`In „${n}" wird ein Feldname erwartet, gefunden ${show(cur())}.`)
        const v: VarDecl = { n: d.n!, t: d.wrap(s.t), mut: s.mut || undefined, line: d.line }
        if (eat('=')) v.init = is('{') ? initList() : assign(); else if (is('{')) v.init = initList()
        ;(s.stat ? top.stats : top.fields).push(v)
        if (eat(',')) continue
        need(';', `Feld „${v.n}"`); break
      }
    }
    p++
    tops.push(top)
    return n
  }
  function enumDef(): string {
    const line = cur().line; p++
    const cls = eat('class') || eat('struct'), n = isId() ? toks[p++].s : `(ohne Namen ${++anon})`
    types.add(n)
    const base = eat(':') ? spec().t : undefined
    need('{', `enum „${n}"`)
    const items: { n: string; v?: Expr; line: number }[] = []
    while (!is('}')) { const l = cur().line; const name = ident('Name in der Aufzählung'); items.push({ n: name, v: eat('=') ? cond() : undefined, line: l }); if (!eat(',')) break }
    need('}', `enum „${n}"`)
    tops.push({ k: 'enum', n, cls, items, base, line })
    return n
  }
  function fnRest(n: string, ret: TN, ps: Param[], line: number, cls?: string): FnDecl {
    while (is('const') || is('override') || is('final') || is('noexcept') || cur().k === 'id' && QUAL.has(cur().s)) p++
    attrs()
    const f: FnDecl = { n, ret, ps, line, cls }
    if (is('->')) { p++; f.ret = spec().t }
    if (is('=')) fail(is('0', 1) ? NOT_YET.virtual + ' werden nicht unterstützt.' : `„= ${at(1).s}" hinter einer Funktion wird nicht unterstützt.`)
    if (eat(':')) {
      f.ctor = []
      for (;;) { const l = cur().line, m = ident('Feldname'); const c = is('{') ? '}' : ')'; if (!eat('(')) need('{', `Startwert von „${m}"`); f.ctor.push({ n: m, args: list(c), line: l }); if (!eat(',')) break }
    }
    if (is('{')) f.body = block()
    else need(';', `Funktion „${n}"`)
    return f
  }

  // ---------- Ausdrücke ----------
  function list(end: string): Expr[] { const a: Expr[] = []; while (!is(end)) { a.push(is('{') ? initList() : assign()); if (!eat(',')) break } need(end, 'Liste der Werte'); return a }
  function initList(): Expr {
    const line = cur().line, items: { n?: string; v: Expr }[] = []; need('{', 'Startwerte')
    while (!is('}')) { let n: string | undefined; if (is('.') && isId(1)) { p++; n = ident('Feldname'); if (!eat('=') && !is('{')) need('=', `Startwert von „${n}"`) } items.push({ n, v: is('{') ? initList() : assign() }); if (!eat(',')) break }
    need('}', 'Startwerte')
    return { k: 'init', items, line }
  }
  function expr(): Expr { let a = assign(); while (is(',')) { const line = cur().line; p++; a = { k: 'bin', op: ',', a, b: assign(), line } } return a }
  function assign(): Expr {
    const a = cond(), t = cur()
    if (t.k === 'op' && ASG.has(t.s)) { p++; return { k: 'asg', op: t.s.slice(0, -1), a, b: is('{') ? initList() : assign(), line: t.line } }
    return a
  }
  function cond(): Expr {
    const c = bin(1)
    if (!is('?')) return c
    const line = cur().line; p++
    const a = expr(); need(':', 'Auswahl mit „? :"')
    return { k: 'cond', c, a, b: assign(), line }
  }
  function bin(min: number): Expr {
    let a = unary()
    for (;;) { const t = cur(), l = t.k === 'op' ? BIN[t.s] : undefined; if (!l || l < min) return a; p++; a = { k: 'bin', op: t.s, a, b: bin(l + 1), line: t.line } }
  }
  const typeName = (): TN => { const s = spec(), d = declr(false); return d.fn ? { k: 'ptr', of: { k: 'fn', ret: d.wrap(s.t), ps: d.fn } } : d.wrap(s.t) }
  /** Steht ab „(" eine Umwandlung „(int)" und keine Klammer um einen Wert? */
  const isCast = () => { if (!is('(')) return false; if (isBuiltin(1) || QUAL.has(at(1).s) && at(1).k === 'id' || is('struct', 1)) { return !(isBuiltin(1) && is('(', 2) && !is('*', 3)) } if (!isId(1)) return false; let e = 2; while (is('*', e) || is('&', e)) e++; return is(')', e) && (types.has(at(1).s) || e > 2 || at(3).k !== 'op' && at(3).k !== 'eof') }
  function unary(): Expr {
    const t = cur(), line = t.line
    if (t.k === 'op') {
      if (/^(\+\+|--|[-+!~*&])$/.test(t.s)) { p++; return { k: 'un', op: t.s, a: unary(), line } }
      if (isCast()) { p++; const ty = typeName(); need(')', 'Umwandlung'); return { k: 'cast', t: ty, a: is('{') ? initList() : unary(), line } }
    }
    if (is('sizeof')) {
      p++
      if (is('(') && (isType(1, true) || types.has(at(1).s) && is(')', 2))) { p++; const ty = typeName(); need(')', 'sizeof'); return { k: 'szt', t: ty, line } }
      return { k: 'sze', a: unary(), line }
    }
    if (is('new')) {
      p++; const s = spec()
      let ty = s.t; while (eat('*')) ty = { k: 'ptr', of: ty }
      if (eat('[')) { const n = expr(); need(']', 'new'); if (eat('(')) need(')', 'new'); else if (is('{')) initList(); return { k: 'new', t: ty, n, args: [], line } }
      return { k: 'new', t: ty, args: eat('(') ? list(')') : is('{') ? (p++, list('}')) : [], line }
    }
    if (is('delete')) { p++; if (eat('[')) need(']', 'delete'); return { k: 'un', op: 'delete', a: unary(), line } }
    return postfix(primary())
  }
  function postfix(a: Expr): Expr {
    for (;;) {
      const line = cur().line
      if (eat('(')) a = { k: 'call', f: a, args: list(')'), line }
      else if (eat('[')) { const i = expr(); need(']', 'Feldzugriff'); a = { k: 'idx', a, i, line } }
      else if (is('.') || is('->')) {
        const arrow = is('->'); p++
        const n = ident('Name hinter dem Punkt'), tm = skipTmpl(0)
        if (tm > 0 && is('(', tm)) p += tm
        a = { k: 'mem', a: arrow ? { k: 'un', op: '*', a, line } : a, n, line }
      } else if (is('++') || is('--')) { a = { k: 'post', op: toks[p++].s, a, line } }
      else return a
    }
  }
  function primary(): Expr {
    const t = cur(), line = t.line
    if (t.k === 'int') { p++; return { k: 'num', v: t.v!, t: 'int', suf: t.suf!, dec: !/^0./.test(t.s), line } }
    if (t.k === 'flt') { p++; return { k: 'num', v: t.v!, t: 'flt', suf: t.suf!, line } }
    if (t.k === 'chr') { p++; return { k: 'num', v: t.v!, t: 'chr', suf: '', line } }
    if (t.k === 'str') { let s = ''; while (cur().k === 'str') s += toks[p++].s; return { k: 'str', s, line } }
    if (eat('(')) { const e = expr(); need(')', 'Klammer'); return e }
    if (is('[')) { // Funktion ohne Namen: [](int x) { … }
      const e = skipPar(0, '[', ']'); if (e < 0) fail('Klammer „]" fehlt.')
      p += e
      const ps = eat('(') ? params() : []
      return { k: 'lam', fn: fnRest('(Funktion ohne Namen)', { k: 'name', n: 'auto', line }, ps, line), line }
    }
    if (t.k === 'id') {
      if (NOT_YET[t.s]) notYet(t.s)
      if (t.s === 'true' || t.s === 'false') { p++; return { k: 'num', v: t.s === 'true' ? 1 : 0, t: 'bool', suf: '', line } }
      if (t.s === 'nullptr' || t.s === 'NULL') { p++; return { k: 'null', line } }
      if (t.s === 'this') { p++; return { k: 'this', line } }
      if (/^(static|const|reinterpret)_cast$/.test(t.s)) { p++; need('<', t.s); const ty = typeName(); need('>', t.s); need('(', t.s); const a = expr(); need(')', t.s); return { k: 'cast', t: ty, a, line } }
      if (isBuiltin() || types.has(t.s) && (is('(', 1) || is('{', 1))) {
        const s = isBuiltin() ? spec().t : (p++, { k: 'name' as const, n: t.s, line })
        if (eat('(')) return { k: 'make', t: s, args: list(')'), line }
        if (eat('{')) return { k: 'make', t: s, args: list('}'), line }
        fail(`Nach dem Typ „${t.s}" wird hier eine Klammer erwartet, gefunden ${show(cur())}.`)
      }
      if (RESERVED.has(t.s)) fail(`„${t.s}" passt hier nicht – fehlt davor ein Semikolon oder eine Klammer?`)
      p++
      let n = t.s, q = ''
      while (is('::')) { p++; q = q ? `${q}::${n}` : n; n = ident('Name hinter „::"') }
      return q && q !== 'std' ? { k: 'scope', q, n, line } : { k: 'id', n, line }
    }
    if (is('::')) { p++; return primary() }
    return fail(`Hier wird ein Wert erwartet, gefunden ${show(t)}.`)
  }

  // ---------- Anweisungen ----------
  function block(): Stmt[] {
    const line = cur().line; need('{', 'Block')
    const b: Stmt[] = []
    while (!is('}')) { if (cur().k === 'eof') fail('Zu dieser Klammer „{" fehlt die schließende Klammer „}".', line); b.push(stmt()) }
    p++
    return b
  }
  function vars(s: Spec): VarDecl[] {
    const ds: VarDecl[] = []
    for (;;) {
      const d = declr(true)
      if (!d.n) fail(`Nach dem Typ wird ein Name erwartet, gefunden ${show(cur())}.`)
      const v: VarDecl = { n: d.n!, t: d.wrap(s.t), stat: s.stat || undefined, pm: s.pm || d.pm, line: d.line }
      if (d.fn && is('{')) fail(`Die Funktion „${d.n}" steht innerhalb einer anderen Funktion – davor fehlt eine schließende Klammer „}".`, d.line)
      if (d.fn) { if (!eat(',')) return ds; continue } // Prototyp innerhalb einer Funktion
      if (eat('=')) v.init = is('{') ? initList() : assign()
      else if (is('{')) v.init = initList()
      else if (eat('(')) v.args = list(')')
      ds.push(v)
      if (!eat(',')) return ds
    }
  }
  function paren(what: string): Expr { need('(', what); const e = expr(); need(')', what); return e }
  function stmt(): Stmt {
    const t = cur(), line = t.line
    if (is('{')) return { k: 'block', b: block(), line }
    if (eat(';')) return { k: 'empty', line }
    if (t.k === 'id') {
      if (NOT_YET[t.s]) notYet(t.s)
      switch (t.s) {
        case 'if': {
          p++; eat('constexpr')
          let d: Stmt | undefined, c: Expr
          if (is('(') && declares(1)) { p++; const ds = vars(spec()); need(')', 'if'); d = { k: 'decl', ds, line }; c = { k: 'id', n: ds[0]?.n ?? '', line } } else c = paren('if') // if (int x = lies())
          const a = stmt(), s: Stmt = { k: 'if', c, a, b: eat('else') ? stmt() : undefined, line }
          return d ? { k: 'block', b: [d, s], line } : s
        }
        case 'while': { p++; const c = paren('while'); return { k: 'while', c, b: stmt(), line } }
        case 'do': { p++; const b = stmt(); if (!eat('while')) fail(`Nach „do { … }" fehlt „while (…)".`); const c = paren('while'); need(';', 'do … while'); return { k: 'do', c, b, line } }
        case 'for': {
          p++; need('(', 'for')
          let i: Stmt | undefined
          if (!eat(';')) {
            if (isType()) { const s = spec(), save = p, d = declr(true); if (d.n && eat(':')) { const a = expr(); need(')', 'for'); return { k: 'each', d: { n: d.n, t: d.wrap(s.t), line }, a, b: stmt(), line } } p = save; i = { k: 'decl', ds: vars(s), line } } else i = { k: 'expr', e: expr(), line }
            need(';', 'for')
          }
          const c = is(';') ? undefined : expr(); need(';', 'for')
          const s = is(')') ? undefined : expr(); need(')', 'for')
          return { k: 'for', i, c, s, b: stmt(), line }
        }
        case 'switch': {
          p++; const v = paren('switch'), b: Extract<Stmt, { k: 'switch' }>['b'] = []; need('{', 'switch')
          while (!is('}')) {
            if (cur().k === 'eof') fail('Zu diesem „switch" fehlt die schließende Klammer „}".', line)
            const l = cur().line
            if (eat('case')) { const c = cond(); if (is('...')) fail('Bereiche in „case" (case 1 ... 5) werden nicht unterstützt.'); need(':', 'case'); b.push({ k: 'case', v: c, line: l }) } else if (is('default') && is(':', 1)) { p += 2; b.push({ k: 'case', v: null, line: l }) } else b.push(stmt())
          }
          p++; return { k: 'switch', v, b, line }
        }
        case 'break': case 'continue': p++; need(';', t.s); return { k: t.s, line }
        case 'return': { p++; const v = is(';') ? undefined : is('{') ? initList() : expr(); need(';', 'return'); return { k: 'return', v, line } }
        case 'using': case 'typedef': alias(); return { k: 'empty', line }
        case 'else': fail('„else" ohne passendes „if" – oft ein Semikolon oder eine Klammer zu viel davor.')
      }
      if (isType()) {
        const s = spec()
        if (eat(';')) return { k: 'empty', line } // nur ein Typ
        const ds = vars(s); need(';', `Variable „${ds[ds.length - 1]?.n ?? ''}"`); return { k: 'decl', ds, line }
      }
    }
    const e = expr(); need(';', 'Anweisung'); return { k: 'expr', e, line }
  }
  function alias() {
    const line = cur().line
    if (eat('using')) {
      if (eat('namespace')) { ident('Name'); need(';', 'using'); return }
      const n = ident('Name'); while (eat('::')) ident('Name'); if (eat(';')) return
      need('=', 'using'); types.add(n); tops.push({ k: 'typedef', n, t: typeName(), line }); need(';', 'using'); return
    }
    p++; const s = spec()
    do { const d = declr(false); if (!d.n) fail('Bei „typedef" fehlt der neue Name.'); types.add(d.n!); const t = d.wrap(s.t); tops.push({ k: 'typedef', n: d.n!, t: d.fn ? { k: 'fn', ret: t, ps: d.fn } : t, line }) } while (eat(','))
    need(';', 'typedef')
  }

  // ---------- Oberste Ebene ----------
  while (cur().k !== 'eof') {
    if (eat(';')) continue
    if (is('}')) fail('Hier ist eine schließende Klammer „}" zu viel.')
    if (is('using') || is('typedef')) { alias(); continue }
    if (is('extern') && at(1).k === 'str') { p += 2; if (eat('{')) { let n = 1, q = p; for (; q < toks.length && n; q++) if (toks[q].k === 'op') n += toks[q].s === '{' ? 1 : toks[q].s === '}' ? -1 : 0; toks.splice(q - 1, 1) } continue }
    if (cur().k !== 'id') fail(`Hier wird eine Variable oder Funktion erwartet, gefunden ${show(cur())}.`)
    if (NOT_YET[cur().s]) notYet(cur().s)
    // Konstruktor außerhalb der Klasse: Name::Name(…)
    if (isId() && is('::', 1) && is('~', 2)) fail('Destruktoren werden in der Simulation nicht unterstützt.')
    if (isId() && is('::', 1) && at(2).s === cur().s && is('(', 3)) { const n = cur().s, l = cur().line; p += 4; tops.push({ k: 'fn', f: fnRest(n, { k: 'name', n: 'void', line: l }, params(), l, n) }); continue }
    if (/^(if|while|for|switch|return|do)$/.test(cur().s) || isId() && !isType() && (is('(', 1) || is('.', 1) || is('=', 1))) fail(`${show(cur())} steht außerhalb einer Funktion – Anweisungen gehören in setup(), loop() oder eine eigene Funktion. Oft ist davor eine Klammer „}" zu viel.`)
    const s = spec()
    if (eat(';')) continue
    for (;;) {
      const d = declr(true)
      if (!d.n) fail(`Nach dem Typ wird ein Name erwartet, gefunden ${show(cur())}.`)
      if (d.fn) { tops.push({ k: 'fn', f: fnRest(d.n!, d.wrap(s.t), d.fn, d.line, d.q) }); break }
      const v: VarDecl = { n: d.n!, t: d.wrap(s.t), q: d.q, pm: s.pm || d.pm, line: d.line }
      if (eat('=')) v.init = is('{') ? initList() : assign()
      else if (is('{')) v.init = initList()
      else if (eat('(')) v.args = list(')')
      if (!s.ext || v.init) tops.push({ k: 'var', d: v })
      if (eat(',')) continue
      need(';', `Variable „${d.n}"`); break
    }
  }
  return tops
}
