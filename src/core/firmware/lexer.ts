// Zerlegt einen Arduino-Sketch in Wörter (Token) und führt den Präprozessor aus: #define mit und ohne Parameter,
// #if/#elif/#else mit echter Rechnung, #include (nur der Name wird gemerkt). Jedes Wort behält seine Zeile für Fehlermeldungen.
import type { Target } from './target'

/** Fehler im Sketch, immer mit Zeile. */
export class SketchError extends Error {
  constructor(public line: number, public text: string) { super(`Zeile ${line}: ${text}`) }
}
export interface Tok {
  k: 'id' | 'int' | 'flt' | 'chr' | 'str' | 'op' | 'eof' | 'err'
  s: string                    // Text; bei 'str' die Bytes (UTF-8) als Zeichenkette
  line: number
  bol?: boolean                // erstes Wort einer Zeile
  tight?: boolean              // „(" ohne Leerraum direkt am Wort davor: #define F(x) gegen #define F (x)
  v?: number | bigint          // Zahlenwert
  suf?: string                 // Zahlenendung in Kleinbuchstaben: u, l, ul, f …
  hide?: ReadonlySet<string>   // Makros, die hier nicht noch einmal entfaltet werden
}
interface Macro { params?: string[]; va?: boolean; body: Tok[] }

const MAX_TOKENS = 200_000 // schützt vor Makros, die sich gegenseitig vervielfachen
const OPS = /<<=|>>=|\.\.\.|->|\+\+|--|<<|>>|<=|>=|==|!=|&&|\|\||\+=|-=|\*=|\/=|%=|&=|\|=|\^=|::|##|[-+*/%=<>!&|^~?:;,.(){}[\]#\\@$`]/y
const NUM = /0[xX][0-9a-fA-F']+[uUlL]*|0[bB][01']+[uUlL]*|(?:\d[\d']*\.?[\d']*|\.\d+)(?:[eE][+-]?\d+)?[uUlLfF]*/y
const ESC: Record<string, number> = { n: 10, t: 9, r: 13, '0': 0, a: 7, b: 8, f: 12, v: 11, e: 27, '\\': 92, "'": 39, '"': 34, '?': 63 }

/** Text → Bytes als Zeichenkette (je Zeichen ein Byte), so wie der Controller ihn speichert. */
export function toBytes(s: string): string {
  if (/^[\0-\x7f]*$/.test(s)) return s
  let out = ''
  for (const b of new TextEncoder().encode(s)) out += String.fromCharCode(b)
  return out
}
/** Bytes → lesbarer Text; ungültige Folgen werden als Ersatzzeichen gezeigt. */
export function fromBytes(s: string): string {
  return /^[\0-\x7f]*$/.test(s) ? s : new TextDecoder().decode(Uint8Array.from(s, c => c.charCodeAt(0) & 255))
}

export function tokenize(src: string): Tok[] {
  const out: Tok[] = [], word = /[\w\u0080-\uffff]+/y
  let i = 0, line = 1, bol = true, gap = true // gap: seit dem letzten Wort kam Leerraum oder ein Kommentar
  const push = (t: Tok) => { if (bol) t.bol = true; else if (!gap && t.s === '(') t.tight = true; bol = gap = false; out.push(t); if (out.length > MAX_TOKENS) throw new SketchError(line, 'Der Sketch ist zu groß.') }
  while (i < src.length) {
    const c = src[i]
    if (c === '\n') { line++; bol = true; i++; continue }
    if (c === '\\' && /^\\[ \t]*\n/.test(src.slice(i, i + 80))) { i = src.indexOf('\n', i) + 1; line++; continue } // Fortsetzungszeile
    if (c === ' ' || c === '\t' || c === '\f' || c === '\v' || c === '\ufeff' || c === '\u00a0') { gap = true; i++; continue }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue }
    if (c === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2), stop = e < 0 ? src.length : e + 2
      for (; i < stop; i++) if (src[i] === '\n') line++
      gap = true
      continue
    }
    if (c === '#' && bol) { // Text hinter #error/#pragma ist kein C++ und wird nicht zerlegt
      const m = /^#[ \t]*(error|warning|pragma)\b[ \t]*([^\n]*)/.exec(src.slice(i, i + 400))
      if (m) { push({ k: 'op', s: '#', line }); push({ k: 'id', s: m[1], line }); push({ k: 'str', s: m[2].trim(), line }); while (i < src.length && src[i] !== '\n') i++; continue }
    }
    if (c === 'R' && src[i + 1] === '"') { // Rohtext R"xyz( … )xyz"
      const m = /^R"([^()\\\s]{0,16})\(/.exec(src.slice(i, i + 20))
      if (m) {
        const a = i + m[0].length, e = src.indexOf(`)${m[1]}"`, a), body = src.slice(a, e < 0 ? src.length : e)
        push(e < 0 ? { k: 'err', s: 'Zeichenkette ohne Ende.', line } : { k: 'str', s: toBytes(body), line })
        line += body.split('\n').length - 1; i = e < 0 ? src.length : e + m[1].length + 2; continue
      }
    }
    if (c === '"' || c === "'") {
      let j = i + 1, s = '', run = ''
      const flush = () => { s += toBytes(run); run = '' }
      while (j < src.length && src[j] !== c && src[j] !== '\n') {
        if (src[j] !== '\\') { run += src[j++]; continue }
        const e = src[j + 1]
        if (e === '\n') { line++; j += 2; continue }
        flush()
        const hex = /^\\x([0-9a-fA-F]{1,2})/.exec(src.slice(j, j + 4)), oct = /^\\([0-7]{1,3})/.exec(src.slice(j, j + 4)), uni = /^\\u([0-9a-fA-F]{4})/.exec(src.slice(j, j + 6))
        if (hex) { s += String.fromCharCode(parseInt(hex[1], 16)); j += hex[0].length }
        else if (uni) { s += toBytes(String.fromCharCode(parseInt(uni[1], 16))); j += 6 }
        else if (oct) { s += String.fromCharCode(parseInt(oct[1], 8) & 255); j += oct[0].length }
        else { s += String.fromCharCode(ESC[e] ?? (e ?? ' ').charCodeAt(0)); j += 2 }
      }
      flush()
      if (src[j] !== c) { push({ k: 'err', s: c === '"' ? 'Zeichenkette ohne schließendes Anführungszeichen.' : 'Zeichen ohne schließendes Hochkomma.', line }); i = j; continue }
      if (c === '"') push({ k: 'str', s, line })
      else push(s.length ? { k: 'chr', s, line, v: [...s].reduce((v, ch) => v * 256 + ch.charCodeAt(0), 0) } : { k: 'err', s: 'Leeres Zeichen \'\'.', line })
      i = j + 1; continue
    }
    if (/[0-9]/.test(c) || c === '.' && /[0-9]/.test(src[i + 1] ?? '')) {
      NUM.lastIndex = i
      const raw = NUM.exec(src)![0]; i += raw.length
      const hexbin = /^0[xXbB]/.test(raw), suf = (hexbin && /^0[xX]/.test(raw) ? /[uUlL]*$/ : /[uUlLfF]*$/).exec(raw)![0].toLowerCase()
      const body = raw.slice(0, raw.length - suf.length).replace(/'/g, '')
      const bad = /[A-Za-z_0-9]/.test(src[i] ?? '')
      if (bad) { const w = /^\w+/.exec(src.slice(i))![0]; i += w.length; push({ k: 'err', s: `„${raw}${w}" ist keine gültige Zahl.`, line }); continue }
      if (!hexbin && (/[.eE]/.test(body) || suf.includes('f'))) push({ k: 'flt', s: raw, line, v: Number(body), suf })
      else {
        if (!hexbin && /^0\d/.test(body) && /[89]/.test(body)) { push({ k: 'err', s: `„${raw}" beginnt mit 0 und wäre damit eine Oktalzahl – dort gibt es die Ziffern 8 und 9 nicht.`, line }); continue }
        const big = BigInt(!hexbin && /^0\d/.test(body) ? '0o' + body.slice(1) : body)
        push({ k: 'int', s: raw, line, v: big <= 9007199254740991n ? Number(big) : BigInt.asUintN(64, big), suf })
      }
      continue
    }
    if (/[A-Za-z_\u0080-\uffff]/.test(c)) { word.lastIndex = i; const w = word.exec(src)![0]; push({ k: 'id', s: w, line }); i += w.length; continue }
    OPS.lastIndex = i
    const m = OPS.exec(src)
    if (m) { push({ k: 'op', s: m[0], line }); i += m[0].length } else { push({ k: 'err', s: `Unerwartetes Zeichen „${c}".`, line }); i++ }
  }
  return out
}

export interface Pre { toks: Tok[]; libs: string[] }

export function preprocess(source: string, target: Target): Pre {
  const all = tokenize(source.replace(/\r\n?/g, '\n')), out: Tok[] = [], libs: string[] = []
  const macros = new Map<string, Macro>()
  macros.set('PGM_P', { body: tokenize('const char *') })
  for (const [n, v] of Object.entries(target.defines)) macros.set(n, { body: tokenize(v) })
  macros.set('ESP_ARDUINO_VERSION_VAL', { params: ['a', 'b', 'c'], body: tokenize('((a)*65536+(b)*256+(c))') })
  let made = 0

  const expand = (list: Tok[], depth = 0): Tok[] => {
    if (depth > 40) throw new SketchError(list[0]?.line ?? 1, 'Makros sind zu tief verschachtelt.')
    const st = list.slice().reverse(), res: Tok[] = []
    while (st.length) {
      const t = st.pop()!
      if (++made > MAX_TOKENS * 3) throw new SketchError(t.line, 'Die Makros entfalten sich zu stark.')
      const m = t.k === 'id' && !t.hide?.has(t.s) ? macros.get(t.s) : undefined
      if (!m) { res.push(t); continue }
      let body = m.body
      if (m.params) {
        if (st[st.length - 1]?.s !== '(' || st[st.length - 1].k !== 'op') { res.push(t); continue }
        st.pop()
        const args: Tok[][] = [[]]
        for (let d = 1; ;) {
          const a = st.pop()
          if (!a) throw new SketchError(t.line, `Beim Makro „${t.s}" fehlt die schließende Klammer.`)
          if (a.k === 'op') {
            if (/^[([{]$/.test(a.s)) d++
            else if (/^[)\]}]$/.test(a.s) && --d === 0) break
            else if (a.s === ',' && d === 1 && !(m.va && args.length > m.params.length)) { args.push([]); continue }
          }
          args[args.length - 1].push(a)
        }
        if (args.length === 1 && !args[0].length && !m.params.length) args.pop()
        if (args.length < m.params.length || !m.va && args.length > m.params.length) throw new SketchError(t.line, `Makro „${t.s}" braucht ${m.params.length} Angabe(n), hier stehen ${args.length}.`)
        const idx = new Map(m.params.map((p, k) => [p, k])); if (m.va) idx.set('__VA_ARGS__', m.params.length)
        const done: (Tok[] | undefined)[] = [], sub: Tok[] = []
        for (let k = 0; k < body.length; k++) {
          const b = body[k], at = b.k === 'id' ? idx.get(b.s) : undefined
          if (b.s === '#' && b.k === 'op' && body[k + 1]?.k === 'id' && idx.has(body[k + 1].s)) { sub.push({ k: 'str', s: (args[idx.get(body[++k].s)!] ?? []).map(x => x.k === 'str' ? `"${x.s}"` : x.s).join(' '), line: t.line }); continue }
          if (at === undefined) { sub.push(b); continue }
          const raw = args[at] ?? [], glue = body[k + 1]?.s === '##' || body[k - 1]?.s === '##'
          if (glue && !raw.length && sub[sub.length - 1]?.s === '##') { sub.pop(); if (sub[sub.length - 1]?.s === ',' && b.s === '__VA_ARGS__') sub.pop(); continue }
          sub.push(...(glue ? raw : done[at] ??= expand(raw, depth + 1)))
        }
        body = sub
      }
      // a ## b wird zu einem Wort
      const joined: Tok[] = []
      for (let k = 0; k < body.length; k++) {
        if (body[k].s === '##' && body[k].k === 'op' && joined.length && body[k + 1]) { const l = joined.pop()!, w = tokenize(l.s + body[++k].s); joined.push(...w) } else joined.push(body[k])
      }
      const hide = new Set([...(t.hide ?? []), t.s])
      for (let k = joined.length - 1; k >= 0; k--) { const b = joined[k]; st.push({ ...b, line: t.line, bol: false, hide: b.hide ? new Set([...hide, ...b.hide]) : hide }) }
    }
    return res
  }

  /** Bedingung hinter #if rechnen; unbekannte Namen zählen wie im echten Präprozessor als 0. */
  const condition = (list: Tok[], line: number): boolean => {
    const pre: Tok[] = []
    for (let k = 0; k < list.length; k++) {
      const t = list[k]
      if (t.k === 'id' && t.s === 'defined') {
        const par = list[k + 1]?.s === '(', n = list[k + (par ? 2 : 1)]
        if (n?.k !== 'id') throw new SketchError(line, 'Nach „defined" fehlt ein Name.')
        pre.push({ k: 'int', s: '', line, v: macros.has(n.s) ? 1 : 0 }); k += par ? 3 : 1
      } else if (t.k === 'id' && t.s === '__has_include') { while (k < list.length && list[k].s !== ')') k++; pre.push({ k: 'int', s: '', line, v: 0 }) }
      else pre.push(t)
    }
    const e = expand(pre)
    let p = 0
    const eat = (s: string) => e[p]?.k === 'op' && e[p].s === s ? (p++, true) : false
    // Gerechnet wird wie im echten Präprozessor mit 64-Bit-Ganzzahlen (intmax_t, mit u-Endung uintmax_t)
    type N = { v: bigint; u: boolean }
    const num = (v: bigint, u: boolean): N => ({ v: u ? BigInt.asUintN(64, v) : BigInt.asIntN(64, v), u }), flag = (b: boolean): N => ({ v: b ? 1n : 0n, u: false })
    let skip = 0 // > 0: Der Teil zählt nicht (0 && …), eine Division durch null darin ist erlaubt
    const prim = (): N => {
      const t = e[p++]
      if (!t) throw new SketchError(line, 'Die Bedingung hinter #if ist unvollständig.')
      if (t.k === 'int' || t.k === 'chr') { const v = BigInt(t.v!); return num(v, !!t.suf?.includes('u') || v > 9223372036854775807n) }
      if (t.k === 'id') return flag(t.s === 'true')
      if (t.s === '(' && t.k === 'op') { const v = tern(); if (!eat(')')) throw new SketchError(line, 'In der Bedingung hinter #if fehlt eine schließende Klammer.'); return v }
      if (t.k === 'op') switch (t.s) {
        case '!': return flag(!prim().v)
        case '-': { const a = prim(); return num(-a.v, a.u) }
        case '+': return prim()
        case '~': { const a = prim(); return num(~a.v, a.u) }
      }
      throw new SketchError(line, `„${t.s}" ist in einer Bedingung hinter #if nicht erlaubt.`)
    }
    /** Verschieben: eine negative Weite schiebt in die andere Richtung (so rechnet gcc), ab 64 Bit bleibt nichts übrig */
    const shift = (a: N, n: bigint): N => n >= 0n ? num(n > 63n ? 0n : a.v << n, a.u) : num(a.v >> (n < -64n ? 64n : -n), a.u)
    const L = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<=', '>=', '<', '>'], ['<<', '>>'], ['+', '-'], ['*', '/', '%']]
    const calc = (op: string, a: N, b: N): N => {
      if (op === '<<' || op === '>>') return shift(a, op === '<<' ? b.v : -b.v)
      const u = a.u || b.u, x = num(a.v, u).v, y = num(b.v, u).v
      switch (op) {
        case '||': return flag(!!(x || y)); case '&&': return flag(!!(x && y))
        case '|': return num(x | y, u); case '^': return num(x ^ y, u); case '&': return num(x & y, u)
        case '==': return flag(x === y); case '!=': return flag(x !== y); case '<=': return flag(x <= y); case '>=': return flag(x >= y); case '<': return flag(x < y); case '>': return flag(x > y)
        case '+': return num(x + y, u); case '-': return num(x - y, u); case '*': return num(x * y, u)
      }
      if (!y) { if (skip) return num(0n, u); throw new SketchError(line, 'Division durch null hinter #if.') }
      return num(op === '/' ? x / y : x % y, u)
    }
    /** g auswerten; dead: Das Ergebnis zählt nicht */
    const part = (dead: boolean, g: () => N): N => { if (dead) skip++; const v = g(); if (dead) skip--; return v }
    const bin = (l: number): N => {
      if (l === L.length) return prim()
      let v = bin(l + 1)
      for (;;) { const o = L[l].find(eat); if (!o) return v; const a = v; v = calc(o, a, part(o === '&&' ? !a.v : o === '||' && !!a.v, () => bin(l + 1))) }
    }
    const tern = (): N => {
      const c = bin(0); if (!eat('?')) return c
      const a = part(!c.v, tern); if (!eat(':')) throw new SketchError(line, 'In der Bedingung hinter #if fehlt „:".')
      const b = part(!!c.v, tern); return num((c.v ? a : b).v, a.u || b.u)
    }
    const v = tern()
    if (p < e.length) throw new SketchError(line, `Die Bedingung hinter #if endet nicht richtig (bei „${e[p].s}").`)
    return !!v.v
  }

  const cond: { on: boolean; taken: boolean; outer: boolean; line: number; els?: boolean }[] = []
  let seg: Tok[] = []
  const flush = () => { if (seg.length) for (const t of expand(seg)) out.push(t); seg = [] } // einzeln: große Bildtabellen haben mehr Wörter, als push(...) auf einmal nimmt
  for (let i = 0; i < all.length;) {
    const t = all[i], on = !cond.length || cond[cond.length - 1].on
    if (!(t.bol && t.k === 'op' && t.s === '#')) { if (on) { if (t.k === 'err') throw new SketchError(t.line, t.s); seg.push(t) } i++; continue }
    let j = i + 1
    while (j < all.length && !all[j].bol) j++
    const dir = all[i + 1], rest = all.slice(i + 2, j), top = cond[cond.length - 1]
    i = j
    if (!dir || dir.bol) continue
    const name = rest[0]
    if (dir.s === 'ifdef' || dir.s === 'ifndef' || dir.s === 'if') {
      flush()
      const v = on && (dir.s === 'if' ? condition(rest, t.line) : macros.has(name?.s) === (dir.s === 'ifdef'))
      cond.push({ on: v, taken: v, outer: on, line: t.line })
    } else if (dir.s === 'elif' || dir.s === 'else') {
      if (!top || top.els) throw new SketchError(t.line, `#${dir.s} ohne passendes #if.`)
      flush()
      top.on = top.outer && !top.taken && (dir.s === 'else' || condition(rest, t.line)); top.taken ||= top.on; top.els = dir.s === 'else'
    } else if (dir.s === 'endif') { if (!top) throw new SketchError(t.line, '#endif ohne passendes #if.'); flush(); cond.pop() }
    else if (!on) continue
    else if (dir.s === 'include') {
      const n = name?.k === 'str' ? name.s : rest.map(x => x.s).join('').replace(/^<|>$/g, '')
      if (!n) throw new SketchError(t.line, 'Hinter #include fehlt der Dateiname.')
      libs.push(n.replace(/\.h(pp)?$/, ''))
    } else if (dir.s === 'define') {
      if (name?.k !== 'id') throw new SketchError(t.line, 'Hinter #define fehlt ein Name.')
      flush()
      // Parameter nur, wenn die Klammer direkt am Namen steht: „#define X (a)" ist ein Wert
      const m: Macro = { body: rest.slice(1) }
      if (rest[1]?.tight && rest[1].k === 'op') {
        let k = 2; m.params = []
        for (; k < rest.length && rest[k].s !== ')'; k++) { if (rest[k].s === '...') m.va = true; else if (rest[k].k === 'id') m.params.push(rest[k].s) }
        if (k >= rest.length) throw new SketchError(t.line, `Beim Makro „${name.s}" fehlt die schließende Klammer.`)
        m.body = rest.slice(k + 1)
      }
      const bad = m.body.find(x => x.k === 'err'); if (bad) throw new SketchError(bad.line, bad.s)
      macros.set(name.s, m)
    } else if (dir.s === 'undef') { flush(); macros.delete(name?.s) }
    else if (dir.s === 'error') throw new SketchError(t.line, `Der Sketch bricht hier selbst ab: ${name?.s ?? '#error'}`)
    else if (dir.s === 'pragma' || dir.s === 'warning' || dir.s === 'line') { /* ohne Bedeutung für die Simulation */ }
    else throw new SketchError(t.line, `„#${dir.s}" ist nicht bekannt.`)
  }
  if (cond.length) throw new SketchError(cond[cond.length - 1].line, 'Zu diesem #if fehlt das #endif.')
  flush()
  out.push({ k: 'eof', s: 'Ende des Sketches', line: all[all.length - 1]?.line ?? 1 })
  return { toks: out, libs }
}
