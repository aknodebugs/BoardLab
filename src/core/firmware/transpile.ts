// Übersetzt einen Arduino-Sketch (C++-Teilmenge) in ausführbares JavaScript.
//
// Unterstützt: globale Variablen und Arrays, #define, enum, Funktionen, Kontrollstrukturen, die üblichen
// Arduino-Aufrufe. Funktionen werden zu Generatoren, damit delay() und Pin-Abfragen die Simulation
// weiterlaufen lassen können. Nicht unterstützt: Klassen, Structs, Zeiger-Arithmetik, Templates.
// Ganzzahl-Variablen werden bei Zuweisungen abgeschnitten (wie in C), 8-Bit-Typen laufen über.

export interface Transpiled { js: string; errors: string[]; warnings: string[]; functions: string[]; libs: string[] }

const TYPE = String.raw`(?:(?:unsigned|signed)\s+)?(?:long\s+long|long\s+int|long|int|short|char|float|double|bool|boolean|byte|word|u?int(?:8|16|32|64)_t|size_t|String|auto)|unsigned`
const QUAL = String.raw`(?:(?:const|static|volatile|register|constexpr|inline|IRAM_ATTR|PROGMEM)\s+)*`
const KEYWORDS = new Set(['if', 'else', 'while', 'for', 'do', 'switch', 'case', 'return', 'break', 'continue', 'new', 'delete', 'sizeof', 'typedef', 'goto', 'default', 'function', 'let', 'const', 'yield'])
const BLOCKING = ['delay', 'delayMicroseconds', 'digitalRead', 'analogRead', 'yield_', 'pulseIn']
const INT_RE = /^(?:(?:unsigned|signed)\s+)?(?:long\s+long|long\s+int|long|int|short|char|byte|word|u?int(?:8|16|32|64)_t|size_t)$|^unsigned$/
const U8_RE = /^(?:byte|uint8_t|unsigned\s+char)$/

/** Position der schließenden Klammer zu der öffnenden bei `open`. */
function matchParen(s: string, open: number, o = '(', c = ')'): number {
  let d = 0
  for (let i = open; i < s.length; i++) { if (s[i] === o) d++; else if (s[i] === c) { d--; if (d === 0) return i } }
  return -1
}

export function transpile(source: string): Transpiled {
  const errors: string[] = [], warnings: string[] = [], libs: string[] = []
  let src = source.replace(/\r\n?/g, '\n')

  // ---------- 1. Kommentare entfernen, Zeichenketten sichern ----------
  const strings: string[] = []
  {
    let out = '', i = 0
    while (i < src.length) {
      const ch = src[i], nx = src[i + 1]
      if (ch === '/' && nx === '/') { while (i < src.length && src[i] !== '\n') i++; continue }
      if (ch === '/' && nx === '*') { const e = src.indexOf('*/', i + 2); const seg = src.slice(i, e < 0 ? src.length : e + 2); out += seg.replace(/[^\n]/g, ''); i += seg.length; continue }
      if (ch === '"' || ch === "'") {
        let j = i + 1
        while (j < src.length && src[j] !== ch) { if (src[j] === '\\') j++; j++ }
        // F("text") und R-Strings sind hier schon einfache Literale
        strings.push(src.slice(i, j + 1)); out += `__STR${strings.length - 1}__`; i = j + 1; continue
      }
      out += ch; i++
    }
    src = out
  }

  // ---------- 2. Präprozessor ----------
  {
    const defined = new Set(['ESP32', 'ARDUINO', 'ARDUINO_ARCH_ESP32', 'ESP_ARDUINO_VERSION'])
    const stack: boolean[] = []
    const lines = src.split('\n')
    // Fortsetzungszeilen zusammenziehen
    for (let i = 0; i < lines.length; i++) while (/\\\s*$/.test(lines[i]) && i + 1 < lines.length) { lines[i] = lines[i].replace(/\\\s*$/, ' ') + lines[i + 1]; lines.splice(i + 1, 1); lines.splice(i + 1, 0, '') ; break }
    const out: string[] = []
    for (const line of lines) {
      const m = line.match(/^\s*#\s*(\w+)\s*(.*)$/)
      const active = stack.every(Boolean)
      if (!m) { out.push(active ? line : ''); continue }
      const [, dir, rest] = m
      if (dir === 'ifdef') stack.push(defined.has(rest.trim()))
      else if (dir === 'ifndef') stack.push(!defined.has(rest.trim()))
      else if (dir === 'if') { const d = rest.match(/^\s*!?\s*defined\s*\(?\s*(\w+)\s*\)?\s*$/); stack.push(d ? defined.has(d[1]) !== rest.trim().startsWith('!') : !/^\s*0\s*$/.test(rest)) }
      else if (dir === 'elif') { if (stack.length) stack[stack.length - 1] = false }
      else if (dir === 'else') { if (stack.length) stack[stack.length - 1] = !stack[stack.length - 1] }
      else if (dir === 'endif') stack.pop()
      else if (!active) { /* übersprungen */ }
      else if (dir === 'include') { const l = rest.match(/[<"_]*(?:__STR(\d+)__|<([^>]+)>)/); const name = l ? (l[2] ?? strings[+l[1]].slice(1, -1)) : rest.trim(); libs.push(name.replace(/\.h$/, '')); out.push(''); continue }
      else if (dir === 'define') {
        const f = rest.match(/^(\w+)\(([^)]*)\)\s*(.+)$/), v = rest.match(/^(\w+)\s*(.*)$/)
        if (f) { defined.add(f[1]); out.push(`const ${f[1]} = (${f[2]}) => (${f[3].trim()});`); continue }
        if (v) { defined.add(v[1]); out.push(`const ${v[1]} = ${v[2].trim() || 'true'};`); continue }
      }
      out.push('')
    }
    src = out.join('\n')
  }

  // ---------- 3. Kleinigkeiten der Syntax ----------
  src = src.replace(/\b(\d+\.?\d*(?:[eE][+-]?\d+)?)(?:UL|LU|ul|lu|ULL|LL|L|l|U|u|f|F)\b/g, '$1')
    .replace(/\bnullptr\b|\bNULL\b/g, 'null').replace(/->/g, '.').replace(/::/g, '.')
    .replace(/\bF\s*\(\s*(__STR\d+__)\s*\)/g, '$1')
    .replace(/\byield\s*\(\s*\)/g, 'yield_()')
  for (const m of src.matchAll(/^[ \t]*(struct|class|union|template|namespace|typedef)\b.*$/gm)) {
    const line = src.slice(0, m.index).split('\n').length
    errors.push(`Zeile ${line}: „${m[1]}" wird noch nicht unterstützt (${m[0].trim().slice(0, 60)}).`)
  }

  // enum → Konstanten
  src = src.replace(/\benum\s*(?:class\s+)?\w*\s*(?::\s*\w+\s*)?\{([^}]*)\}\s*\w*\s*;/g, (_, body: string) => {
    let next = 0
    return body.split(',').map(s => s.trim()).filter(Boolean).map(item => {
      const [n, v] = item.split('=').map(x => x.trim())
      const val = v !== undefined ? v : String(next)
      next = (Number.isFinite(+val) ? +val : next) + 1
      return `const ${n} = ${val};`
    }).join(' ')
  })

  // ---------- 4. Funktionen ----------
  const functions: string[] = []
  const fnRe = new RegExp(String.raw`(^|[;}\n])([ \t]*)${QUAL}(?:void|${TYPE}|[A-Za-z_]\w*)(?:\s*[*&])?\s+(?:IRAM_ATTR\s+)?([A-Za-z_]\w*)\s*\(([^()]*)\)\s*(\{|;)`, 'g')
  src = src.replace(fnRe, (all, pre: string, ind: string, name: string, params: string, end: string) => {
    if (KEYWORDS.has(name)) return all
    const head = all.slice(pre.length).trimStart()
    if (/^(return|else|new|case|let|const)\b/.test(head)) return all
    if (end === ';') {
      // Prototyp – oder ein Objekt mit Konstruktor (z. B. „WebServer server(80);")
      if (/^[A-Z]/.test(head) && !new RegExp(`^${QUAL}(?:void|${TYPE})\\b`).test(head)) return `${pre}${ind}let ${name} = __stub(${JSON.stringify(head.split(/\s+/)[0])});`
      return pre
    }
    const ps = params.trim() === '' || params.trim() === 'void' ? '' : params.split(',').map(p => {
      const m = p.trim().match(/([A-Za-z_]\w*)\s*(?:\[\s*\d*\s*\])?\s*(=\s*.+)?$/)
      return m ? m[1] + (m[2] ? ' ' + m[2] : '') : p.trim()
    }).join(', ')
    functions.push(name)
    return `${pre}${ind}function* ${name}(${ps}) {`
  })
  if (!functions.includes('setup') && !functions.includes('loop')) errors.push('Weder setup() noch loop() gefunden – ist das ein Arduino-Sketch?')

  // ---------- 5. Objekte ohne Konstruktorargumente („Preferences prefs;") ----------
  src = src.replace(/(^|[;{}\n])([ \t]*)([A-Z]\w*)\s+([A-Za-z_]\w*)\s*;/g, (all, pre: string, ind: string, type: string, name: string) =>
    type === 'String' ? `${pre}${ind}let ${name} = __STRE__;` : `${pre}${ind}let ${name} = __stub(${JSON.stringify(type)});`)

  // ---------- 6. Variablen ----------
  const intVars = new Set<string>(), u8Vars = new Set<string>()
  const declRe = new RegExp(String.raw`\b(${QUAL})(${TYPE})\b((?:\s*[*&])?)\s+(?=[A-Za-z_])`, 'g')
  // Namen und Typen einsammeln, bevor die Typen verschwinden
  for (const m of src.matchAll(new RegExp(String.raw`\b${QUAL}(${TYPE})\b(?:\s*[*&])?\s+([^;(){}]+)`, 'g'))) {
    const type = m[1].replace(/\s+/g, ' ')
    for (const part of m[2].split(',')) {
      const n = part.trim().match(/^([A-Za-z_]\w*)\s*(\[)?/)
      if (!n || n[2]) continue
      if (INT_RE.test(type)) intVars.add(n[1])
      if (U8_RE.test(type)) u8Vars.add(n[1])
    }
  }
  // „static" bleibt als Markierung stehen, damit die Variable weiter unten nach oben gezogen werden kann
  src = src.replace(declRe, (_m, qual: string) => /\bstatic\b/.test(qual) ? 'static let ' : 'let ')
  // Arrays: „let a[] = {1,2}" → „let a = [1,2]",  „let a[4];" → „let a = new Array(4).fill(0);"
  for (;;) {
    const m = src.match(/\blet\s+([A-Za-z_]\w*)\s*((?:\[\s*[^\]]*\s*\]\s*)+)(=\s*)?/)
    if (!m || m.index === undefined) break
    const at = m.index, after = at + m[0].length
    if (m[3]) {
      const open = src.indexOf('{', after - 1)
      if (open >= 0 && src.slice(after, open).trim() === '') {
        const close = matchParen(src, open, '{', '}')
        const init = src.slice(open, close + 1).replace(/\{/g, '[').replace(/\}/g, ']')
        src = src.slice(0, at) + `let ${m[1]} = ${init}` + src.slice(close + 1)
      } else src = src.slice(0, at) + `let ${m[1]} = ` + src.slice(after) // z. B. char-Array aus Zeichenkette
    } else {
      const dims = [...m[2].matchAll(/\[\s*([^\]]*)\s*\]/g)].map(d => d[1].trim() || '0')
      const mk = (k: number): string => k === dims.length - 1 ? `new Array(${dims[k]}).fill(0)` : `Array.from({ length: ${dims[k]} }, () => ${mk(k + 1)})`
      src = src.slice(0, at) + `let ${m[1]} = ${mk(0)}` + src.slice(after)
    }
  }
  // Casts
  src = src.replace(new RegExp(String.raw`\(\s*(?:${TYPE})\s*\)\s*\(`, 'g'), (c) => /float|double|String|bool/.test(c) ? '(' : 'Math.trunc(')
    .replace(new RegExp(String.raw`\(\s*(?:${TYPE})\s*\*?\s*\)`, 'g'), '')

  // static-Variablen in Funktionen behalten ihren Wert: nach oben ziehen
  {
    const hoisted: string[] = []
    src = src.replace(/(function\* \w+\([^)]*\) \{)/g, '\u0001$1')
    const parts = src.split('\u0001')
    for (let k = 1; k < parts.length; k++) {
      const open = parts[k].indexOf('{'), close = matchParen(parts[k], open, '{', '}')
      if (close < 0) continue
      let body = parts[k].slice(open, close + 1)
      body = body.replace(/\bstatic\s+(let\s+[^;]+;)/g, (_, d: string) => { hoisted.push(d); return '' })
      parts[k] = parts[k].slice(0, open) + body + parts[k].slice(close + 1)
    }
    src = hoisted.join('\n') + (hoisted.length ? '\n' : '') + parts.join('')
    src = src.replace(/\bstatic\s+(?=let\b)/g, '')
  }

  // ---------- 7. Ganzzahl-Semantik ----------
  const wrapOf = (n: string) => u8Vars.has(n) ? '__u8' : '__i'
  if (intVars.size) {
    const names = [...intVars].map(n => n.replace(/\$/g, '\\$')).join('|')
    // Deklaration mit einem Initialwert und einfache Zuweisungen am Anweisungsanfang
    src = src.replace(new RegExp(String.raw`\blet\s+(${names})\s*=\s*([^;,{}\[\]]+);`, 'g'), (_, n: string, e: string) => `let ${n} = ${wrapOf(n)}(${e.trim()});`)
    src = src.replace(new RegExp(String.raw`(^|[;{}\n)]\s*)(${names})\s*(\+|-|\*|/|%)?=(?!=)\s*([^;{}]+);`, 'g'), (_, pre: string, n: string, op: string | undefined, e: string) =>
      `${pre}${n} = ${wrapOf(n)}(${op ? `${n} ${op} (${e.trim()})` : e.trim()});`)
  }
  if (u8Vars.size) {
    const names = [...u8Vars].join('|')
    src = src.replace(new RegExp(String.raw`(^|[;{}\n)]\s*)(?:(${names})\s*(\+\+|--)|(\+\+|--)\s*(${names}))\s*;`, 'g'), (_, pre: string, a: string, opA: string, opB: string, b: string) => {
      const n = a ?? b, op = (opA ?? opB) === '++' ? '+' : '-'
      return `${pre}${n} = __u8(${n} ${op} 1);`
    })
  }

  // ---------- 8. Blockierende Aufrufe und eigene Funktionen: yield* ----------
  for (const name of [...new Set([...BLOCKING, ...functions])]) {
    const re = new RegExp(String.raw`(?<![.\w$])${name}\s*\(`, 'g')
    const sites: number[] = []
    for (const m of src.matchAll(re)) {
      const before = src.slice(Math.max(0, m.index! - 10), m.index!)
      if (/function\*\s$/.test(before)) continue
      sites.push(m.index!)
    }
    for (const at of sites.reverse()) {
      const open = src.indexOf('(', at), close = matchParen(src, open)
      if (close < 0) continue
      src = src.slice(0, at) + '(yield* ' + src.slice(at, close + 1) + ')' + src.slice(close + 1)
    }
  }

  // ---------- 9. Zeichenketten zurück ----------
  src = src.replace(/__STRE__/g, '""').replace(/__STR(\d+)__/g, (_, k: string) => {
    const s = strings[+k]
    return s[0] === "'" && s.length <= 4 ? s : s // Zeichen bleiben einstellige Zeichenketten
  })

  if (libs.length) {
    const known = /^(Arduino|WiFi|WebServer|ESPAsyncWebServer|AsyncTCP|ESPmDNS|ArduinoOTA|Preferences|EEPROM|Wire|SPI|FastLED|Adafruit_NeoPixel|PubSubClient|HTTPClient|WiFiClient|esp_wifi|driver\/ledc|ArduinoJson|DNSServer|Update|time|Ticker)$/i
    const stubbed = libs.filter(l => !/^Arduino$/i.test(l))
    if (stubbed.length) warnings.push(`Bibliotheken ohne Funktion in der Simulation: ${stubbed.join(', ')}. Ihre Aufrufe werden übersprungen (WLAN gilt als verbunden).${stubbed.some(l => !known.test(l)) ? ' Unbekannte Bibliotheken können Folgefehler auslösen.' : ''}`)
  }
  const js = `with (__api) {\n${src}\nreturn { setup: typeof setup === 'function' ? setup : null, loop: typeof loop === 'function' ? loop : null };\n}`
  if (!errors.length) try { new Function('__api', '__i', '__u8', '__stub', js) } catch (e) { errors.push(`Der Sketch ließ sich nicht übersetzen: ${(e as Error).message}. Vermutlich nutzt er ein C++-Sprachmittel, das noch nicht unterstützt wird.`) }
  return { js, errors, warnings, functions, libs }
}
