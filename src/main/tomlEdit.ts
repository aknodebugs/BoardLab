// TOML lesen und einen Servereintrag darin ändern, ohne die Datei neu zu schreiben (Codex und die ChatGPT-App: ~/.codex/config.toml).
// Kein Zusatzpaket: Gebraucht wird nur, die Stellen zu finden und das Ergebnis nachzulesen. Der Aufbau folgt TOML 1.0 (toml.io/de/v1.0.0).
//
// Grundsätze wie bei den JSON-Dateien (claudeConnect.ts):
//  – Alles außerhalb des eigenen Eintrags bleibt Zeichen für Zeichen stehen, auch Kommentare; im eigenen Eintrag nur, was sich nicht ändert.
//  – Nach jeder Änderung wird das Ergebnis neu gelesen und mit dem verglichen, was gemeint war. Stimmt es nicht, wird nichts geschrieben.
//  – Schreibweisen, die sich nicht sicher ändern lassen, werden abgelehnt statt umgebaut.

export type Raw = Record<string, unknown>
export const isObj = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof TomlRaw)
/** Wert ohne Gegenstück in JSON (Datum, Kommazahl, sehr große Zahl): bleibt in seiner Schreibweise */
export class TomlRaw { constructor(readonly toml: string) {} toString() { return this.toml } }
export class TomlError extends Error {
  constructor(readonly text: string, readonly pos: number, why: string) {
    const before = text.slice(0, pos).split('\n')
    super(`Die Datei ist kein gültiges TOML (Zeile ${before.length}, Zeichen ${before[before.length - 1].length + 1}: ${why}).`)
  }
}

/** Eine Zeile mit Bedeutung: Überschrift [a.b] oder Angabe a = … Der Weg ist immer der volle. */
interface Statement { head: boolean; path: string[]; /** Zeilenanfang */ start: number; /** hinter dem Zeilenende */ end: number; valStart: number; valEnd: number }
interface Doc { root: Raw; list: Statement[] }

const BARE = /[A-Za-z0-9_-]+/y
const CONT = /\\[ \t]*\r?\n(?:[ \t]|\r?\n)*/y
/** Einzelner Wert bis zum nächsten Trennzeichen; ein Datum darf vor der Uhrzeit ein Leerzeichen haben */
const WORD = /[^\s,\]}#]+(?: \d\d:\d\d[^\s,\]}#]*)?/y
const DATE = /^(\d{4})-(\d\d)-(\d\d)(?:[Tt ](.+))?$/, TIME = /^(\d\d):(\d\d)(?::(\d\d)(?:\.\d+)?)?([Zz]|[+-](\d\d):(\d\d))?$/
/** Datum, Uhrzeit oder beides, auch nach dem Kalender möglich */
function isTime(s: string): boolean {
  const d = DATE.exec(s), rest = d ? d[4] : s
  if (d) { const [y, m, day] = [+d[1], +d[2], +d[3]]; if (m < 1 || m > 12 || day < 1 || day > new Date(Date.UTC(2000 + y % 400, m, 0)).getUTCDate()) return false }
  if (rest === undefined) return true
  const t = TIME.exec(rest)
  // 60 Sekunden gibt es: Schaltsekunde. Einen Zeitversatz hat nur, was auch ein Datum hat
  return !!t && +t[1] < 24 && +t[2] < 60 && +(t[3] ?? 0) <= 60 && (!t[4] || !!d) && +(t[5] ?? 0) < 24 && +(t[6] ?? 0) < 60
}
const plain = (): Raw => Object.create(null) as Raw
const ESC: Record<string, string> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\' }

export function readToml(text: string): Doc {
  const root = plain(), list: Statement[] = [], n = text.length
  /** Tabellen, die schon eine Überschrift hatten, durch Punkte entstanden oder abgeschlossen sind (geschweifte Klammern) */
  const headed = new Set<Raw>(), dotted = new Set<Raw>(), closed = new Set<unknown>(), rows = new Set<unknown>()
  let i = 0
  const fail = (why: string, at = i): never => { throw new TomlError(text, at, why) }
  const blank = () => { while (text[i] === ' ' || text[i] === '\t') i++ }
  const comment = () => { if (text[i] === '#') while (i < n && text[i] !== '\n' && !text.startsWith('\r\n', i)) { if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(text[i])) fail('Steuerzeichen im Kommentar'); i++ } }
  const newline = () => { if (text[i] === '\n') { i++; return true } if (text[i] === '\r' && text[i + 1] === '\n') { i += 2; return true } return false }
  /** Rest der Zeile: nur Leerraum und Kommentar */
  const lineEnd = () => { blank(); comment(); if (i < n && !newline()) fail('hier endet die Zeile nicht wie erwartet') }
  /** Leerraum, Kommentare und Zeilenenden, wie sie in Listen erlaubt sind */
  const gap = () => { for (;;) { blank(); comment(); if (!newline()) return } }

  const str = (): string => {
    const q = text[i], long = text.startsWith(q.repeat(3), i), at = i
    let out = ''
    i += long ? 3 : 1
    if (long) newline()
    for (;;) {
      if (i >= n) fail('Text ohne schließendes Anführungszeichen', at)
      const c = text[i]
      if (long && text.startsWith(q.repeat(3), i)) {
        // bis zu zwei Anführungszeichen dürfen noch zum Text gehören
        i += 3
        for (let k = 0; k < 2 && text[i] === q; k++) { out += q; i++ }
        return out
      }
      if (!long && c === q) { i++; return out }
      if (!long && (c === '\n' || c === '\r')) fail('Text ohne schließendes Anführungszeichen', at)
      if (q === '"' && c === '\\') {
        const e = text[i + 1], size = e === 'u' ? 4 : e === 'U' ? 8 : 0
        if (size) {
          const hex = text.slice(i + 2, i + 2 + size), code = /^[\da-fA-F]+$/.test(hex) && hex.length === size ? parseInt(hex, 16) : -1
          if (code < 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) fail('unbekanntes Zeichen hinter \\')
          out += String.fromCodePoint(code); i += 2 + size
          continue
        }
        if (e in ESC) { out += ESC[e]; i += 2; continue }
        // Zeile endet mit \\: Leerraum bis zum nächsten Zeichen zählt nicht mit. Nur Leerzeichen, Tabulator und Zeilenende, kein anderer Leerraum
        CONT.lastIndex = i
        const m = long ? CONT.exec(text) : null
        if (!m) fail('unbekanntes Zeichen hinter \\')
        i += m![0].length
        continue
      }
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(c) || (c === '\r' && text[i + 1] !== '\n')) fail('Steuerzeichen im Text')
      out += c; i++
    }
  }
  const key = (): string[] => {
    const path: string[] = []
    for (;;) {
      blank()
      if (text[i] === '"' || text[i] === "'") { if (text.startsWith(text[i].repeat(3), i)) fail('so darf ein Name nicht geschrieben sein'); path.push(str()) } else {
        BARE.lastIndex = i
        const m = BARE.exec(text)
        if (!m) fail('hier fehlt ein Name')
        path.push(m![0]); i += m![0].length
      }
      blank()
      if (text[i] !== '.') return path
      i++
    }
  }
  const scalar = (): unknown => {
    WORD.lastIndex = i
    const m = WORD.exec(text)?.[0] ?? ''
    if (!m) fail('hier fehlt ein Wert')
    const at = i
    i += m.length
    if (m === 'true' || m === 'false') return m === 'true'
    if (/^[+-]?(?:0|[1-9](?:_?\d)*)$/.test(m)) { const v = Number(m.replace(/_/g, '')); return Number.isSafeInteger(v) ? v : new TomlRaw(m) }
    if (/^0x[\da-fA-F](?:_?[\da-fA-F])*$/.test(m) || /^0o[0-7](?:_?[0-7])*$/.test(m) || /^0b[01](?:_?[01])*$/.test(m) || /^[+-]?(?:inf|nan)$/.test(m) ||
      /^[+-]?(?:0|[1-9](?:_?\d)*)(?:\.\d(?:_?\d)*)?(?:[eE][+-]?\d(?:_?\d)*)?$/.test(m) || isTime(m)) return new TomlRaw(m)
    return fail('unbekannter Wert', at)
  }
  let depth = 0
  const value = (): unknown => {
    if (++depth > 100) fail('zu tief verschachtelt')
    try {
      const c = text[i]
      if (c === '"' || c === "'") return str()
      if (c === '[') {
        const a: unknown[] = []
        i++
        for (;;) {
          gap()
          if (text[i] === ']') { i++; closed.add(a); return a }
          a.push(value()); gap()
          if (text[i] === ',') i++
          else if (text[i] !== ']') fail('in der Liste fehlt ein Komma oder die Klammer')
        }
      }
      if (c === '{') {
        const t = plain()
        i++; blank()
        if (text[i] === '}') i++
        else for (;;) {
          const k = key()
          if (text[i] !== '=') fail('hier fehlt ein Gleichheitszeichen')
          i++; blank()
          put(t, k, value(), new Set()); blank()
          if (text[i] === '}') { i++; break }
          if (text[i] !== ',') fail('hier fehlt ein Komma oder die Klammer')
          i++; blank()
        }
        // abgeschlossen, mit allem, was darin steht
        const seal = (v: unknown) => { if (isObj(v)) { closed.add(v); Object.values(v).forEach(seal) } }
        seal(t)
        return t
      }
      return scalar()
    } finally { depth-- }
  }
  /** Angabe setzen; made sammelt die durch Punkte entstandenen Tabellen */
  const put = (t: Raw, path: string[], v: unknown, made: Set<Raw>) => {
    for (const k of path.slice(0, -1)) {
      if (t[k] === undefined) { const next = plain(); t[k] = next; made.add(next) } else if (!isObj(t[k]) || closed.has(t[k]) || (headed.has(t[k] as Raw) && !made.has(t[k] as Raw))) fail(`„${k}“ ist schon anders belegt`)
      t = t[k] as Raw
    }
    const last = path[path.length - 1]
    if (last in t) fail(`„${last}“ steht doppelt da`)
    t[last] = v
  }

  let table = root, at: string[] = []
  while (i < n) {
    const start = i
    blank()
    if (i >= n || text[i] === '#' || text[i] === '\n' || text[i] === '\r') { lineEnd(); continue }
    if (text[i] === '[') {
      const many = text[i + 1] === '['
      i += many ? 2 : 1
      const path = key()
      if (!text.startsWith(many ? ']]' : ']', i)) fail('die Überschrift endet nicht')
      i += many ? 2 : 1
      let t = root
      const full: string[] = []
      for (const [j, k] of path.entries()) {
        const last = j === path.length - 1, v = t[k]
        full.push(k)
        if (last && many) {
          if (v === undefined) { t[k] = []; rows.add(t[k]) } else if (!rows.has(v)) fail(`„${k}“ ist schon anders belegt`)
          const row = plain(), a = t[k] as Raw[]
          a.push(row); full.push('#' + a.length); headed.add(row); t = row
        } else if (v === undefined) { const next = plain(); t[k] = next; t = next; if (last) headed.add(t) } else if (rows.has(v)) {
          if (last) fail(`„${k}“ ist schon anders belegt`)
          const a = v as Raw[]
          full.push('#' + a.length); t = a[a.length - 1]
        } else {
          if (!isObj(v) || closed.has(v)) fail(`„${k}“ ist schon anders belegt`)
          t = v as Raw
          if (last) { if (headed.has(t) || dotted.has(t)) fail(`die Überschrift „${path.join('.')}“ steht doppelt da`); headed.add(t) }
        }
      }
      lineEnd()
      table = t; at = full
      list.push({ head: true, path: at, start, end: i, valStart: 0, valEnd: 0 })
    } else {
      const path = key()
      if (text[i] !== '=') fail('hier fehlt ein Gleichheitszeichen')
      i++; blank()
      const valStart = i, v = value(), valEnd = i
      put(table, path, v, dotted)
      lineEnd()
      list.push({ head: false, path: [...at, ...path], start, end: i, valStart, valEnd })
    }
  }
  return { root, list }
}

// ---------------------------------------------------------------- Schreiben

const name = (k: string) => /^[A-Za-z0-9_-]+$/.test(k) ? k : quoted(k)
const quoted = (s: string) => s.includes('\\') && !/['\u0000-\u001f\u007f]/.test(s) ? `'${s}'` : '"' + s.replace(/["\\]/g, '\\$&').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t').replace(/[\u0000-\u001f\u007f]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '"'
export function tomlValue(v: unknown): string {
  if (v instanceof TomlRaw) return v.toml
  if (typeof v === 'string') return quoted(v)
  if (typeof v === 'boolean') return String(v)
  if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  if (Array.isArray(v)) return `[${v.map(tomlValue).join(', ')}]`
  if (isObj(v)) { const e = Object.entries(v); return e.length ? `{ ${e.map(([k, x]) => `${name(k)} = ${tomlValue(x)}`).join(', ')} }` : '{}' }
  throw new Error('Dieser Wert lässt sich in TOML nicht schreiben.')
}
/** Abschnitt [oben.name] mit allen Angaben, so wie ihn die Dateien der Programme benutzen */
export const tomlBlock = (path: string[], v: Raw, eol = '\n') => `[${path.map(name).join('.')}]${eol}` + Object.entries(v).map(([k, x]) => `${name(k)} = ${tomlValue(x)}${eol}`).join('')

/** Vergleichbare Form: Reihenfolge der Namen zählt nicht, Schreibweise von Datum und Kommazahl schon */
const canon = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => x instanceof TomlRaw ? { toml: x.toml } : isObj(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)
const under = (path: string[], top: string[]) => top.every((k, i) => path[i] === k)
const same = (a: string[], b: string[]) => a.length === b.length && under(a, b)
export class TomlForm extends Error {}

/** Eintrag [section.key] setzen (entry) oder entfernen (undefined) */
export function editToml(text: string, section: string, key: string, entry: Raw | undefined): string {
  const top = [section, key], first = readToml(text), had = first.root[section]
  if (had !== undefined && !isObj(had)) throw new TomlForm(`Der Abschnitt „${section}“ in der Datei hat eine unbekannte Form.`)
  const old = (had as Raw | undefined)?.[key]
  if (entry === undefined && old === undefined) return text
  // „mcp_servers = { … }“ in einer Zeile lässt sich nicht ergänzen
  if (first.list.some(s => !s.head && s.path.length < 2 && under(top, s.path))) throw new TomlForm(`Der Abschnitt „${section}“ steht in einer Kurzform in der Datei, die BoardLab nicht sicher ändern kann.`)
  const eol = /\r\n/.test(text) ? '\r\n' : text.includes('\n') ? '\n' : process.platform === 'win32' ? '\r\n' : '\n'
  let out = text
  /** Zeilen eines Teils herausnehmen: Überschriften mit ihren Angaben, einzelne Angaben. Kommentare vor der nächsten Überschrift bleiben. */
  const cut = (path: string[]) => {
    for (;;) {
      const { list } = readToml(out), at = list.findIndex(s => under(s.path, path))
      if (at < 0) return
      let to = at
      if (list[at].head) while (list[to + 1] && !list[to + 1].head) to++
      let from = list[at].start, end = list[to].end
      // die Leerzeile davor gehört zum Abschnitt, sonst sammeln sie sich an
      if (list[at].head) { const m = /(?:^|\n)([ \t]*\r?\n)$/.exec(out.slice(0, from)); if (m && (end >= out.length || /^[ \t]*\r?\n/.test(out.slice(end)))) from -= m[1].length }
      out = out.slice(0, from) + out.slice(end)
    }
  }
  /** Angaben einer Tabelle mit eigener Überschrift auf den neuen Stand bringen, eine nach der anderen */
  const update = (path: string[], was: Raw, want: Raw) => {
    for (const k of new Set([...Object.keys(was), ...Object.keys(want)])) {
      if (canon(was[k]) === canon(want[k])) continue
      const p = [...path, k], { list } = readToml(out), own = list.find(s => !s.head && same(s.path, p))
      if (want[k] === undefined) { cut(p); continue }
      if (own) { out = out.slice(0, own.valStart) + tomlValue(want[k]) + out.slice(own.valEnd); continue }
      if (isObj(was[k]) && isObj(want[k]) && list.some(s => s.head && same(s.path, p))) { update(p, was[k] as Raw, want[k] as Raw); continue }
      cut(p)
      const now = readToml(out).list, head = now.findIndex(s => s.head && same(s.path, path))
      let last = head
      while (now[last + 1] && !now[last + 1].head) last++
      const at = now[last].end, open = at > 0 && out[at - 1] !== '\n'
      out = out.slice(0, at) + (open ? eol : '') + `${name(k)} = ${tomlValue(want[k])}${eol}` + out.slice(at)
    }
  }
  if (entry !== undefined && isObj(old) && first.list.some(s => s.head && same(s.path, top))) update(top, old, entry)
  else {
    cut(top)
    if (entry !== undefined) {
      const lead = !out ? '' : out.endsWith('\n') ? (/(?:^|\n)[ \t]*\r?\n$/.test(out) ? '' : eol) : eol + eol
      out += lead + tomlBlock(top, entry, eol)
    }
  }
  // Gegenprobe: gelesen muss genau das herauskommen, was gemeint war
  const tidy = (r: Raw) => { const s = r[section]; if (isObj(s) && !Object.keys(s).length) delete r[section]; return r }
  const want = readToml(text).root, list = isObj(want[section]) ? want[section] as Raw : (want[section] = plain()) as Raw
  if (entry === undefined) delete list[key]; else list[key] = entry
  if (canon(tidy(readToml(out).root)) !== canon(tidy(want))) throw new TomlForm('Die Änderung ließ sich nicht sicher einsetzen.')
  return out
}
