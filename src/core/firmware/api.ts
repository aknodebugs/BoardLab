// Alles, was ein Sketch von außen benutzen darf: Arduino-Funktionen, Textfunktionen, Konstanten. Mehr gibt es in der
// Simulation nicht – was hier fehlt, wird gemeldet. Ein Sketch-Wert ist immer eine Zahl, ein Text, ein Feld, ein Zeiger
// (Ptr) oder eine Sketch-Funktion; an Objekte des Programms selbst kommt der Sketch nicht heran.
import type { Target } from './target'

/** Zeiger: Speicher (Feld oder Variablenplätze) und Stelle darin. Außerhalb von lo…hi meldet jeder Zugriff einen Fehler. */
export class Ptr {
  constructor(public m: any[], public i: number, public lo: number, public hi: number, public s?: string) {} // eslint-disable-line @typescript-eslint/no-explicit-any
}
/* eslint-disable @typescript-eslint/no-explicit-any */
export interface Rt {
  target: Target
  now(): number                                   // Nanosekunden seit Start
  adv(ns: number): void
  behind(): boolean                               // Die Schaltung hinkt der Firmware nach und muss erst aufholen
  call(fn: any, nf: any[], f: any[], ret: number, next: number): void
  leave(v: any): void
  out(port: string, text: string): void
  note(text: string): void
  pinMode(pin: number, m: number): void
  write(pin: number, v: number): void
  read(pin: number): number
  analog(pin: number): number
  volts(pin: number): number
  pwm(pin: number, v: number): void
  pwmSet(what: 'f' | 'res' | 'range', pin: number | undefined, v: number): void
  adcRes(bits: number): void
  ledc(what: 'setup' | 'pin' | 'attach' | 'write' | 'tone' | 'invert' | 'detach', a: number, b?: number, c?: number): number
  tone(pin: number, f: number, ms: number): void
  setIrq(pin: number, fn: any, mode: number): void
  irqOn(on: boolean): void
  random(): number
  seed(s: number): void
}

export const nul = () => new Error('Zugriff über einen Zeiger, der auf nichts zeigt (nullptr).')
export const oob = (i: number, n: number) => new Error(`Zugriff neben das Feld: Platz ${i} gibt es nicht, das Feld hat ${n} ${n === 1 ? 'Platz (nur 0)' : `Plätze (0 bis ${n - 1})`}.`)
/** Längster Text: So viel Speicher hat der Controller höchstens (ATmega 2 kB, ein ESP32 rund 200 kB am Stück). */
export const maxText = (t: Target) => t.int === 16 ? 2000 : 200_000
const tooLong = (max: number) => new Error(`Der Text ist länger als ${max} Zeichen – so viel Speicher hat der Controller nicht.`)
export function join(a: string, b: string, max: number): string { if (a.length + b.length > max) throw tooLong(max); return a + b }
/** Wie String.replace(): alle Fundstellen. Die Länge steht vor dem Ersetzen fest, der lange Text entsteht gar nicht erst. */
function replaceAll(s: string, a: string, b: string, max: number): string {
  if (!a) return s
  const p = s.split(a)
  if (s.length + (p.length - 1) * (b.length - a.length) > max) throw tooLong(max)
  return p.join(b)
}
export const div0 = () => new Error('Division durch null.')
export function deref(q: Ptr | null, d = 0): any {
  if (!(q instanceof Ptr)) throw nul()
  const i = q.i + d
  if (!(i >= q.lo && i < q.hi)) throw oob(i - q.lo, q.hi - q.lo)
  return q.m[i]
}
export function poke(q: Ptr | null, d: number, v: any): any {
  if (!(q instanceof Ptr)) throw nul()
  const i = q.i + d
  if (!(i >= q.lo && i < q.hi)) throw oob(i - q.lo, q.hi - q.lo)
  if (q.s !== undefined) throw new Error('Eine feste Zeichenkette ("…") darf nicht verändert werden.')
  return q.m[i] = v
}
export const litPtr = (s: string) => { const m: number[] = []; for (let i = 0; i < s.length; i++) m.push(s.charCodeAt(i) & 255); m.push(0); return new Ptr(m, 0, 0, m.length, s) }
/** Text ab einem char-Zeiger bis zum Nullbyte. */
export function cstr(q: Ptr | null): string {
  if (!(q instanceof Ptr)) throw nul()
  if (q.s !== undefined && q.i >= 0 && q.i <= q.s.length) return q.i ? q.s.slice(q.i) : q.s
  let s = ''
  for (let i = q.i; ; i++) {
    if (!(i >= q.lo && i < q.hi)) throw new Error('Der Text hat kein Ende: Im Zeichenfeld fehlt das abschließende Nullbyte oder der Zeiger liegt daneben.')
    const c = q.m[i] & 255
    if (!c) return s
    s += String.fromCharCode(c)
  }
}
/** Text mit Nullbyte in einen Zeichenpuffer schreiben. */
export function putStr(q: Ptr | null, s: string, end = true): void {
  if (!(q instanceof Ptr)) throw nul()
  if (q.i < q.lo || q.i + s.length + (end ? 1 : 0) > q.hi) throw new Error(`Der Zeichenpuffer ist zu klein: Platz für ${Math.max(0, q.hi - q.i)} Zeichen, gebraucht werden ${s.length + (end ? 1 : 0)} (mit Nullbyte).`)
  for (let i = 0; i < s.length; i++) poke(q, i, s.charCodeAt(i) & 255)
  if (end) poke(q, s.length, 0)
}

const numText = (v: number | bigint, base: number) => v.toString(base < 2 || base > 36 ? 10 : base).toUpperCase()
/** Ganzzahl wie Serial.print(v, Basis): negative Zahlen in anderer Basis als vorzeichenlose 32-Bit-Zahl. */
export const intText = (v: number | bigint, base = 10): string => base === 10 || v >= 0 ? numText(v, base) : typeof v === 'bigint' || v < -2147483648 ? numText(BigInt.asUintN(64, BigInt(v)), base) : numText(v >>> 0, base)
/** Kommazahl wie Print::printFloat der Arduino-Kerne: runden durch Aufschlag, dann Ziffer für Ziffer. */
export function printFloat(v: number, digits: number, dbl: 32 | 64): string {
  if (Number.isNaN(v)) return 'nan'
  if (!Number.isFinite(v)) return 'inf'
  if (v > 4294967040 || v < -4294967040) return 'ovf'
  const r = dbl === 32 ? Math.fround : (x: number) => x, n = Math.max(0, Math.min(60, digits))
  let out = '', round = 0.5
  if (v < 0) { out = '-'; v = -v }
  for (let i = 0; i < n; i++) round = r(round / 10)
  v = r(v + round)
  let ip = Math.floor(v), rest = r(v - ip)
  if (ip > 4294967295) ip = 4294967295
  out += String(ip)
  if (n) { out += '.'; for (let i = 0; i < n; i++) { rest = r(rest * 10); const d = Math.floor(rest); out += d; rest = r(rest - d) } }
  return out
}
/** Kommazahl mit fester Stellenzahl (String(x, n), dtostrf, %f). */
export const fixed = (v: number, digits: number) => Number.isNaN(v) ? 'nan' : !Number.isFinite(v) ? (v < 0 ? '-inf' : 'inf') : Math.abs(v) < 1e21 ? v.toFixed(Math.max(0, Math.min(60, digits))) : BigInt(v).toString() + (digits > 0 ? '.' + '0'.repeat(digits) : '')

/** dtostrf() und String(Kommazahl, Stellen) des jeweiligen Arduino-Kerns. Auf 32-Bit-Controllern rundet er durch Aufschlag und zieht
 *  Ziffer für Ziffer ab; genau in der Mitte (0,145) kommt deshalb mal die obere, mal die untere Ziffer heraus. */
export function dtostrf(v: number, width: number, digits: number, t: Target): string {
  if (t.id === 'avr' || !Number.isFinite(v) || Math.abs(v) >= 1e21) { const s = t.id !== 'avr' && Math.abs(v) === Infinity ? 'inf' : fixed(v, digits); return width < 0 ? s.padEnd(-width) : Number.isFinite(v) || t.id === 'avr' ? s.padStart(width) : s }
  const neg = v < 0, n = Math.max(0, Math.min(60, digits))
  let r = 2, ten = 1, left = 1, out = ''
  for (let i = 0; i < n; i++) r *= 10
  v = Math.abs(v) + 1 / r
  while (v >= 10 * ten) { ten *= 10; left++ }
  v /= ten
  for (let k = left + n; k-- > 0;) { const d = Math.min(9, Math.trunc(v)); out += d; if (k === n && n > 0) out += '.'; v = (v - d) * 10 }
  out = (neg ? '-' : '') + out
  return width < 0 ? out.padEnd(-width) : out.padStart(width)
}

/** Wie printf: Liegt der Wert genau in der Mitte, entscheidet die gerade Ziffer (2,5 → 2), nicht das Aufrunden. */
function fixedEven(a: number, digits: number): string {
  if (a >= 1e21) return fixed(a, digits)
  const t = a.toFixed(100), k = t.indexOf('.') + 1 + digits, down = t.slice(0, digits ? k : k - 1)
  return /^50*$/.test(t.slice(k)) && +down[down.length - 1] % 2 === 0 ? down : fixed(a, digits)
}

/** Art eines printf-Wertes, wie ihn der Übersetzer kennt. */
export interface PArg { k: 'i' | 'f' | 's' | 'p' | 'l'; b: number } // l: Wert einer Bibliothek, Art erst beim Ausführen bekannt
const MAX_FORMAT = 200_000
/** printf-Formatierung nach dem C-Standard. Passt die Angabe nicht zum Wert, steht dort „?" und es gibt eine Meldung – auf dem Controller käme Unsinn heraus. */
export function format(f: string, types: PArg[], vals: any[], intBits: number, note: (t: string) => void): string {
  let k = 0, size = 0
  const add = (s: string) => { if ((size += s.length) > MAX_FORMAT) throw tooLong(MAX_FORMAT); return s }
  const star = () => { const t = types[k]; return t?.k === 'i' ? Number(vals[k++]) : (k++, 0) }
  return f.replace(/%([-+ #0]*)(\*|\d+)?(?:\.(\*|\d+)?)?(hh|h|ll|l|z|j|t|q)?([a-zA-Z%])?/g, (all, flags: string, w: string | undefined, pr: string | undefined, len: string | undefined, c: string | undefined) => {
    if (c === '%') return '%'
    if (!c) { note(`printf: „${all}" ist unvollständig.`); return all }
    let width = w === '*' ? star() : w ? +w : 0
    if (width < 0) { flags += '-'; width = -width }
    let prec = pr === '*' ? star() : pr !== undefined ? +pr : all.includes('.') ? 0 : undefined
    if (prec !== undefined && prec < 0) prec = undefined // C-Standard: eine negative Angabe zu „.*" gilt als weggelassen
    let t = types[k], v = vals[k++]
    const bad = (why: string) => { note(`printf: ${why}`); return '?' }
    let sign = '', body: string, zero = flags.includes('0') && !flags.includes('-')
    if (!t) return bad(`Zu „${all}" fehlt der Wert.`)
    if (t.k === 'l') { const n = typeof v === 'number'; if (c === 's') { t = { k: 's', b: 0 }; v = litPtr(n ? '' : v) } else t = n ? { k: /[eEfFgG]/.test(c) || !Number.isInteger(v) ? 'f' : 'i', b: 32 } : { k: 's', b: 0 } }
    if (/[diuxXob]/.test(c)) {
      const frac = typeof v === 'number' && !Number.isInteger(v)
      if (t.k !== 'i' || frac) return bad(`„${all}" erwartet eine Ganzzahl, bekommt aber ${t.k === 'f' || frac ? 'eine Kommazahl (dafür %f oder (int) davor)' : 'einen Text (dafür %s)'}.`)
      const bits = len === 'll' || len === 'j' || len === 'q' ? 64 : len === 'l' ? 32 : len === 'h' ? 16 : len === 'hh' ? 8 : intBits
      if (t.b > bits && bits >= intBits) note(`printf: Der Wert zu „${all}" ist ${t.b} Bit breit, „${all}" liest nur ${bits} Bit (dafür ${bits === 16 ? '%ld' : '%lld'}).`)
      const big = BigInt(v), n = c === 'd' || c === 'i' ? BigInt.asIntN(bits, big) : BigInt.asUintN(bits, big)
      if (n < 0n) sign = '-'; else if (c === 'd' || c === 'i') sign = flags.includes('+') ? '+' : flags.includes(' ') ? ' ' : ''
      body = (n < 0n ? -n : n).toString(c === 'x' || c === 'X' ? 16 : c === 'o' ? 8 : c === 'b' ? 2 : 10)
      if (c === 'X') body = body.toUpperCase()
      if (prec !== undefined) { body = prec === 0 && n === 0n ? '' : body.padStart(Math.min(prec, 200), '0'); zero = false }
      if (flags.includes('#') && n !== 0n) sign += c === 'x' ? '0x' : c === 'X' ? '0X' : c === 'o' ? '0' : c === 'b' ? '0b' : ''
    } else if (/[fFeEgG]/.test(c)) {
      if (t.k !== 'f') return bad(`„${all}" erwartet eine Kommazahl, bekommt aber ${t.k === 'i' ? 'eine Ganzzahl (dafür %d oder (float) davor)' : 'einen Text (dafür %s)'}.`)
      if (!t.b) return bad(`„${all}" gibt die Arduino-Umgebung auf dem ATmega nicht aus – dafür dtostrf() oder String(Wert, Stellen) verwenden.`)
      const n = Number(v), a = Math.abs(n), p = Math.min(prec ?? 6, 60)
      sign = n < 0 || Object.is(n, -0) ? '-' : flags.includes('+') ? '+' : flags.includes(' ') ? ' ' : ''
      const expo = (d: number) => a.toExponential(d).replace(/e([+-])(\d)$/, 'e$10$2')
      if (!Number.isFinite(n)) { body = Number.isNaN(n) ? 'nan' : 'inf'; zero = false }
      else if (c === 'f' || c === 'F') body = fixedEven(a, p)
      else if (c === 'e' || c === 'E') body = expo(p)
      else { const P = p || 1, x = a === 0 ? 0 : +a.toExponential(P - 1).split('e')[1]; body = x < -4 || x >= P ? expo(P - 1) : fixed(a, P - 1 - x); if (!flags.includes('#')) body = body.replace(/(\.\d*?)0+(?=e|$)/, '$1').replace(/\.(?=e|$)/, '') }
      if (c === 'E' || c === 'G') body = body.toUpperCase()
    } else if (c === 'c') { if (t.k !== 'i') return bad(`„${all}" erwartet ein Zeichen.`); body = String.fromCharCode(Number(v) & 255); zero = false }
    else if (c === 's') {
      if (t.k !== 's') return bad(`„${all}" erwartet einen Text${t.k === 'p' ? ' vom Typ char* – bei String fehlt .c_str()' : ', bekommt aber eine Zahl'}.`)
      body = v === null ? '(null)' : cstr(v); if (prec !== undefined) body = body.slice(0, prec); zero = false
    } else if (c === 'p') { body = '0x3ffb0000'; zero = false }
    else return bad(`„${all}" ist keine gültige Angabe.`)
    width = Math.min(width, 1000)
    const n = sign.length + body.length
    return add(n >= width ? sign + body : flags.includes('-') ? sign + body + ' '.repeat(width - n) : zero ? sign + '0'.repeat(width - n) + body : ' '.repeat(width - n) + sign + body)
  })
}

/** Zahl am Textanfang wie atoi/toInt; ohne Zahl 0. */
const lead = (s: string) => { const m = /^\s*([+-]?\d+)/.exec(s); return m ? Number(m[1]) : 0 }
const leadF = (s: string) => { const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(s); return m ? Number(m[1]) : 0 }
const cmp = (a: string, b: string) => { const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a.charCodeAt(i) - b.charCodeAt(i); return a.length - b.length }
const lower = (s: string) => s.replace(/[A-Z]/g, c => c.toLowerCase()), upper = (s: string) => s.replace(/[a-z]/g, c => c.toUpperCase())
const ch = (re: RegExp) => ({ r: 'b', p: 'i', f: (_: Rt, c: number) => c >= 0 && c < 128 && re.test(String.fromCharCode(c)) ? 1 : 0 })
const m1 = (g: (x: number) => number) => ({ r: 'd', p: 'd', f: (_: Rt, x: number) => g(x) })
const m2 = (g: (x: number, y: number) => number) => ({ r: 'd', p: 'dd', f: (_: Rt, x: number, y: number) => g(x, y) })
const none = (p = ''): Api => ({ r: 'v', p, f: () => 0 })
const clampNs = (x: number) => Math.min(x, 9e15)

/** Kürzel: i int, u unsigned int, l int32, L uint32, b bool, B uint8, c char, d double, s Text, p Zeiger wie übergeben, P char-Zeiger (Ziel), v nichts.
 *  Hinter „?" stehen Angaben, die fehlen dürfen. w: Die Schaltung muss vorher auf den Zeitpunkt der Firmware nachrücken.
 *  end: Der Aufruf gibt die Kontrolle an die Schaltung ab und liefert danach den Wert (undefined = noch warten). */
export interface Api { r: string; p: string; f: (r: Rt, ...a: any[]) => any; w?: boolean; end?: (r: Rt, a: any[]) => any }

export const API: Record<string, Api> = {
  pinMode: { r: 'v', p: 'BB', w: true, f: (r, p, m) => r.pinMode(p, m) },
  digitalWrite: { r: 'v', p: 'BB', w: true, f: (r, p, v) => r.write(p, v) },
  digitalRead: { r: 'i', p: 'B', f: r => r.adv(r.target.readNs), end: (r, a) => r.read(a[0]) },
  digitalToggle: { r: 'v', p: 'B', w: true, f: (r, p) => r.write(p, r.read(p) ? 0 : 1) },
  analogRead: { r: 'i', p: 'B', f: r => r.adv(r.target.adcNs), end: (r, a) => r.analog(a[0]) },
  analogReadResolution: { r: 'v', p: 'B', f: (r, b) => r.adcRes(b) },
  analogReadMilliVolts: { r: 'L', p: 'B', f: r => r.adv(r.target.adcNs), end: (r, a) => Math.round(r.volts(a[0]) * 1000) },
  analogReference: none('i'), analogSetAttenuation: none('i'), analogSetPinAttenuation: none('ii'), analogSetWidth: none('i'),
  analogWrite: { r: 'v', p: 'Bi', w: true, f: (r, p, v) => r.pwm(p, v) },
  analogWriteFrequency: { r: 'v', p: 'L?L', f: (r, a, b) => b === undefined ? r.pwmSet('f', undefined, a) : r.pwmSet('f', a, b) },
  analogWriteFreq: { r: 'v', p: 'L', f: (r, a) => r.pwmSet('f', undefined, a) },
  analogWriteRange: { r: 'v', p: 'L', f: (r, a) => r.pwmSet('range', undefined, a) },
  analogWriteResolution: { r: 'v', p: 'L?L', f: (r, a, b) => b === undefined ? r.pwmSet('res', undefined, a) : r.pwmSet('res', a, b) },
  ledcSetup: { r: 'd', p: 'BLB', f: (r, c, f, b) => r.ledc('setup', c, f, b) },
  ledcAttachPin: { r: 'v', p: 'BB', w: true, f: (r, p, c) => { r.ledc('pin', p, c) } },
  ledcAttach: { r: 'b', p: 'BLB', w: true, f: (r, p, f, b) => r.ledc('attach', p, f, b) },
  ledcAttachChannel: { r: 'b', p: 'BLB?B', w: true, f: (r, p, f, b) => r.ledc('attach', p, f, b) },
  ledcWrite: { r: 'b', p: 'BL', w: true, f: (r, a, d) => r.ledc('write', a, d) },
  ledcWriteTone: { r: 'L', p: 'BL', w: true, f: (r, a, f) => r.ledc('tone', a, f) },
  ledcOutputInvert: { r: 'b', p: 'BB', w: true, f: (r, p, an) => r.ledc('invert', p, an) },
  ledcDetach: { r: 'b', p: 'B', w: true, f: (r, p) => r.ledc('detach', p) }, ledcDetachPin: { r: 'v', p: 'B', w: true, f: (r, p) => { r.ledc('detach', p) } },
  tone: { r: 'v', p: 'BL?L', w: true, f: (r, p, f, ms) => r.tone(p, f, ms ?? 0) }, noTone: { r: 'v', p: 'B', w: true, f: (r, p) => r.tone(p, 0, 0) },
  delay: { r: 'v', p: 'L', f: (r, ms) => r.adv(clampNs(ms * 1e6)), end: () => 0 },
  delayMicroseconds: { r: 'v', p: 'L', f: (r, us) => r.adv(clampNs(us * 1e3)), end: () => 0 },
  vTaskDelay: { r: 'v', p: 'L', f: (r, ms) => r.adv(clampNs(ms * 1e6)), end: () => 0 }, pdMS_TO_TICKS: { r: 'L', p: 'L', f: (_, ms) => ms },
  yield: { r: 'v', p: '', f: r => r.adv(1000), end: () => 0 },
  millis: { r: 'L', p: '', f: r => { r.adv(1000); return Math.floor(r.now() / 1e6) % 4294967296 } },
  micros: { r: 'L', p: '', f: r => { r.adv(1000); return Math.floor(r.now() / 1e3) % 4294967296 } },
  esp_timer_get_time: { r: 'q', p: '', f: r => { r.adv(1000); return Math.floor(r.now() / 1e3) } },
  // Pulslänge messen: warten bis Pegel, Dauer bis zum Wechsel. Abgetastet wird fein genug für rund 0,5 % Fehler.
  pulseIn: { r: 'L', p: 'BB?L', f: r => r.adv(1000), end: pulse }, pulseInLong: { r: 'L', p: 'BB?L', f: r => r.adv(1000), end: pulse },
  // Je Bit drei Pin-Befehle nacheinander, dazwischen rechnet die Schaltung
  shiftOut: { r: 'v', p: 'BBBB', w: true, f: r => r.adv(1000), end: (r, a) => { const k = a[4] = (a[4] ?? -1) + 1, b = Math.floor(k / 3); if (b > 7) return 0; if (k % 3 === 0) r.write(a[0], a[3] >> (a[2] ? 7 - b : b) & 1); else r.write(a[1], k % 3 === 1 ? 1 : 0); r.adv(r.target.readNs); return undefined } },
  shiftIn: { r: 'B', p: 'BBB', w: true, f: r => r.adv(1000), end: (r, a) => { const k = a[4] = (a[4] ?? -1) + 1, b = Math.floor(k / 3); a[5] ??= 0; if (b > 7) return a[5]; if (k % 3 === 1) a[5] |= r.read(a[0]) << (a[2] ? 7 - b : b); else r.write(a[1], k % 3 ? 0 : 1); r.adv(r.target.readNs); return undefined } },
  noInterrupts: { r: 'v', p: '', f: r => r.irqOn(false) }, interrupts: { r: 'v', p: '', f: r => r.irqOn(true) }, cli: { r: 'v', p: '', f: r => r.irqOn(false) }, sei: { r: 'v', p: '', f: r => r.irqOn(true) },
  portENTER_CRITICAL: none('*'), portEXIT_CRITICAL: none('*'), portENTER_CRITICAL_ISR: none('*'), portEXIT_CRITICAL_ISR: none('*'),
  detachInterrupt: { r: 'v', p: 'B', f: (r, p) => r.setIrq(p, null, 0) },
  rand: { r: 'i', p: '', f: r => r.random() & (r.target.int === 16 ? 0x7fff : 0x7fffffff) }, srand: { r: 'v', p: 'u', f: (r, s) => r.seed(s) }, randomSeed: { r: 'v', p: 'L', f: (r, s) => r.seed(s) }, esp_random: { r: 'L', p: '', f: r => r.random() * 2 + (r.random() & 1) },
  map: { r: 'l', p: 'lllll', f: (r, x, a, b, c, d) => {
    const run = b - a | 0, rise = d - c | 0, dx = x - a | 0
    if (!run) { if (r.target.id !== 'esp32') throw div0(); r.note('map(): Anfang und Ende des Eingangsbereichs sind gleich – Ergebnis −1.'); return -1 }
    const p = dx * rise
    if (p > 2147483647 || p < -2147483648) r.note(`map(): Zwischenergebnis ${p} passt nicht in 32 Bit und läuft über – kleinere Bereiche wählen.`)
    return ((Math.imul(dx, rise) / run | 0) + c) | 0
  } },
  sqrt: m1(Math.sqrt), sqrtf: m1(Math.sqrt), cbrt: m1(Math.cbrt), sin: m1(Math.sin), cos: m1(Math.cos), tan: m1(Math.tan), sinf: m1(Math.sin), cosf: m1(Math.cos), tanf: m1(Math.tan), asin: m1(Math.asin), acos: m1(Math.acos), atan: m1(Math.atan),
  sinh: m1(Math.sinh), cosh: m1(Math.cosh), tanh: m1(Math.tanh), exp: m1(Math.exp), expf: m1(Math.exp), log: m1(Math.log), logf: m1(Math.log), log10: m1(Math.log10), log10f: m1(Math.log10), log2: m1(Math.log2), floor: m1(Math.floor), floorf: m1(Math.floor), ceil: m1(Math.ceil), ceilf: m1(Math.ceil), trunc: m1(Math.trunc), rint: m1(x => { const f = Math.floor(x), d = x - f; return d < 0.5 || d === 0.5 && f % 2 === 0 ? f : f + 1 }),
  fabs: m1(Math.abs), fabsf: m1(Math.abs), pow: m2(Math.pow), powf: m2(Math.pow), fmod: m2((a, b) => a % b), fmodf: m2((a, b) => a % b), atan2: m2(Math.atan2), atan2f: m2(Math.atan2), hypot: m2(Math.hypot), fmin: m2(Math.min), fmax: m2(Math.max), fminf: m2(Math.min), fmaxf: m2(Math.max),
  lround: { r: 'l', p: 'd', f: (_, x) => Math.sign(x) * Math.floor(Math.abs(x) + 0.5) }, isnan: { r: 'b', p: 'd', f: (_, x) => Number.isNaN(x) ? 1 : 0 }, isinf: { r: 'b', p: 'd', f: (_, x) => Math.abs(x) === Infinity ? 1 : 0 }, isfinite: { r: 'b', p: 'd', f: (_, x) => Number.isFinite(x) ? 1 : 0 },
  lowByte: { r: 'B', p: 'L', f: (_, v) => v & 255 }, highByte: { r: 'B', p: 'L', f: (_, v) => v >>> 8 & 255 }, makeWord: { r: 'w', p: 'BB', f: (_, h, l) => h << 8 | l },
  strlen: { r: 'u', p: 's', f: (_, s) => s.length }, strcmp: { r: 'i', p: 'ss', f: (_, a, b) => cmp(a, b) }, strncmp: { r: 'i', p: 'ssu', f: (_, a, b, n) => cmp(a.slice(0, n), b.slice(0, n)) }, strcasecmp: { r: 'i', p: 'ss', f: (_, a, b) => cmp(lower(a), lower(b)) },
  strcpy: { r: 'P', p: 'Ps', f: (_, d, s) => (putStr(d, s), d) }, strcat: { r: 'P', p: 'Ps', f: (_, d, s) => (putStr(d, cstr(d) + s), d) },
  strncpy: { r: 'P', p: 'Psu', f: (_, d, s, n) => { putStr(d, s.slice(0, n), false); for (let i = s.length; i < n; i++) poke(d, i, 0); return d } }, strlcpy: { r: 'u', p: 'Psu', f: (_, d, s, n) => { if (n) putStr(d, s.slice(0, n - 1)); return s.length } },
  strncat: { r: 'P', p: 'Psu', f: (_, d, s, n) => (putStr(d, cstr(d) + s.slice(0, n)), d) },
  strchr: { r: 'P', p: 'Pi', f: (_, d, c) => { const k = c ? cstr(d).indexOf(String.fromCharCode(c & 255)) : cstr(d).length; return k < 0 ? null : new Ptr(d.m, d.i + k, d.lo, d.hi, d.s) } },
  strstr: { r: 'P', p: 'Ps', f: (_, d, s) => { const k = cstr(d).indexOf(s); return k < 0 ? null : new Ptr(d.m, d.i + k, d.lo, d.hi, d.s) } },
  atoi: { r: 'i', p: 's', f: (_, s) => lead(s) }, atol: { r: 'l', p: 's', f: (_, s) => lead(s) }, atof: { r: 'd', p: 's', f: (_, s) => leadF(s) },
  itoa: { r: 'P', p: 'iPi', f: (r, v, d, b) => (putStr(d, lower(intText(r.target.int === 16 && b !== 10 && v < 0 ? v & 65535 : v, b))), d) }, ltoa: { r: 'P', p: 'lPi', f: (_, v, d, b) => (putStr(d, lower(intText(v, b))), d) }, utoa: { r: 'P', p: 'uPi', f: (_, v, d, b) => (putStr(d, lower(intText(v, b))), d) }, ultoa: { r: 'P', p: 'LPi', f: (_, v, d, b) => (putStr(d, lower(intText(v, b))), d) },
  dtostrf: { r: 'P', p: 'diBP', f: (r, v, w, n, d) => { putStr(d, dtostrf(v, Math.max(-1e4, Math.min(1e4, w)), n, r.target)); return d } },
  toupper: { r: 'i', p: 'i', f: (_, c) => c >= 97 && c <= 122 ? c - 32 : c }, tolower: { r: 'i', p: 'i', f: (_, c) => c >= 65 && c <= 90 ? c + 32 : c },
  isdigit: ch(/\d/), isDigit: ch(/\d/), isalpha: ch(/[A-Za-z]/), isAlpha: ch(/[A-Za-z]/), isalnum: ch(/[A-Za-z0-9]/), isAlphaNumeric: ch(/[A-Za-z0-9]/), isspace: ch(/\s/), isSpace: ch(/\s/), isWhitespace: ch(/[ \t]/), isupper: ch(/[A-Z]/), isUpperCase: ch(/[A-Z]/), islower: ch(/[a-z]/), isLowerCase: ch(/[a-z]/), isxdigit: ch(/[0-9A-Fa-f]/), isHexadecimalDigit: ch(/[0-9A-Fa-f]/), ispunct: ch(/[!-/:-@[-`{-~]/), isPunct: ch(/[!-/:-@[-`{-~]/), isPrintable: ch(/[ -~]/)
}
/** Zustand einer laufenden Pulsmessung: a = [Pin, Pegel, Zeitgrenze, Beginn, Phase, Phasenbeginn]. */
function pulse(r: Rt, a: any[]): number | undefined {
  const t = r.now(), lvl = r.read(a[0]) === (a[1] ? 1 : 0)
  a[3] ??= t; a[4] ??= 0; a[5] ??= t
  if (t - a[3] > (a[2] ?? 1_000_000) * 1000) return 0
  if (a[4] === 0 && !lvl || a[4] === 1 && lvl) { a[4]++; a[5] = t } // erst einen laufenden Puls abwarten, dann den Beginn
  else if (a[4] === 2 && !lvl) return Math.round((t - a[5]) / 1000)
  r.adv(Math.min(100_000, Math.max(2000, (t - a[5]) / 200)))
  return undefined
}

/** Methoden von String. Erstes Zeichen „!" = verändert den Text; f liefert dann [neuer Text, Rückgabe]. */
export const STR: Record<string, Api> = {
  length: { r: 'u', p: '', f: (_, s) => s.length }, isEmpty: { r: 'b', p: '', f: (_, s) => s.length ? 0 : 1 }, charAt: { r: 'c', p: 'u', f: (_, s, i) => i < s.length ? s.charCodeAt(i) : 0 }, c_str: { r: 'P', p: '', f: (_, s) => litPtr(s) }, toString: { r: 's', p: '', f: (_: Rt, s: string) => s },
  toInt: { r: 'l', p: '', f: (_, s) => lead(s) }, toFloat: { r: 'f', p: '', f: (_, s) => leadF(s) }, toDouble: { r: 'd', p: '', f: (_, s) => leadF(s) },
  equals: { r: 'b', p: 's', f: (_, s, t) => s === t ? 1 : 0 }, equalsIgnoreCase: { r: 'b', p: 's', f: (_, s, t) => lower(s) === lower(t) ? 1 : 0 }, compareTo: { r: 'i', p: 's', f: (_, s, t) => cmp(s, t) },
  startsWith: { r: 'b', p: 's?u', f: (_, s, t, o = 0) => s.startsWith(t, o) ? 1 : 0 }, endsWith: { r: 'b', p: 's', f: (_, s, t) => s.endsWith(t) ? 1 : 0 },
  indexOf: { r: 'i', p: 'a?u', f: (_, s, t, o = 0) => o >= s.length ? -1 : s.indexOf(t, o) }, lastIndexOf: { r: 'i', p: 'a?u', f: (_, s, t, o) => s.lastIndexOf(t, o ?? Infinity) },
  substring: { r: 's', p: 'u?u', f: (_, s, a, b = s.length) => { if (a > b) [a, b] = [b, a]; return a >= s.length ? '' : s.slice(a, b) } },
  toCharArray: { r: 'v', p: 'Pu', f: (_, s, d, n) => { if (n) putStr(d, s.slice(0, n - 1)) } }, getBytes: { r: 'v', p: 'pu', f: (_, s, d, n) => { if (n) putStr(d, s.slice(0, n - 1)) } }
}
export const STR_MOD: Record<string, Api> = {
  concat: { r: 'b', p: 'a', f: (r, s, t) => [join(s, t, maxText(r.target)), 1] }, reserve: { r: 'b', p: 'u', f: (_, s) => [s, 1] }, clear: { r: 'v', p: '', f: () => ['', 0] }, trim: { r: 'v', p: '', f: (_, s) => [s.replace(/^[\s\0]+|[\s\0]+$/g, ''), 0] }, toUpperCase: { r: 'v', p: '', f: (_, s) => [upper(s), 0] }, toLowerCase: { r: 'v', p: '', f: (_, s) => [lower(s), 0] },
  replace: { r: 'v', p: 'aa', f: (r, s, a, b) => [replaceAll(s, a, b, maxText(r.target)), 0] }, remove: { r: 'v', p: 'u?u', f: (_, s, i, n = Infinity) => [i < s.length ? s.slice(0, i) + s.slice(i + n) : s, 0] }, setCharAt: { r: 'v', p: 'uc', f: (_, s, i, c) => [i < s.length ? s.slice(0, i) + String.fromCharCode(c & 255) + s.slice(i + 1) : s, 0] }
}

/** Konstanten: [Kürzel des Typs, Wert]. */
export function constants(t: Target): Record<string, [string, number]> {
  const c: Record<string, [string, number]> = {
    HIGH: ['i', 1], LOW: ['i', 0], INPUT: ['i', 0], OUTPUT: ['i', 1], INPUT_PULLUP: ['i', 2], INPUT_PULLDOWN: ['i', 3], INPUT_PULLDOWN_16: ['i', 3], OUTPUT_OPEN_DRAIN: ['i', 4], LED_BUILTIN: ['i', t.led],
    PI: ['d', Math.PI], M_PI: ['d', Math.PI], HALF_PI: ['d', Math.PI / 2], TWO_PI: ['d', Math.PI * 2], DEG_TO_RAD: ['d', Math.PI / 180], RAD_TO_DEG: ['d', 180 / Math.PI], EULER: ['d', Math.E], NAN: ['f', NaN], INFINITY: ['f', Infinity], FLT_MAX: ['f', 3.4028234663852886e38], FLT_MIN: ['f', 1.1754943508222875e-38],
    DEC: ['i', 10], HEX: ['i', 16], OCT: ['i', 8], BIN: ['i', 2], LSBFIRST: ['i', 0], MSBFIRST: ['i', 1], RISING: ['i', t.id === 'esp32' ? 1 : 3], FALLING: ['i', 2], CHANGE: ['i', t.id === 'esp32' ? 3 : 1], SERIAL_8N1: ['L', 0x800001c],
    INT8_MAX: ['i', 127], INT8_MIN: ['i', -128], UINT8_MAX: ['i', 255], INT16_MAX: ['i', 32767], INT16_MIN: ['i', -32768], UINT16_MAX: ['u', 65535], INT32_MAX: ['l', 2147483647], INT32_MIN: ['l', -2147483648], UINT32_MAX: ['L', 4294967295], LONG_MAX: ['l', 2147483647], LONG_MIN: ['l', -2147483648], ULONG_MAX: ['L', 4294967295],
    INT_MAX: ['i', t.int === 16 ? 32767 : 2147483647], INT_MIN: ['i', t.int === 16 ? -32768 : -2147483648], UINT_MAX: ['u', t.int === 16 ? 65535 : 4294967295], portTICK_PERIOD_MS: ['L', 1], portTICK_RATE_MS: ['L', 1], portMAX_DELAY: ['L', 4294967295],
    WL_IDLE_STATUS: ['i', 0], WL_NO_SSID_AVAIL: ['i', 1], WL_SCAN_COMPLETED: ['i', 2], WL_CONNECTED: ['i', 3], WL_CONNECT_FAILED: ['i', 4], WL_CONNECTION_LOST: ['i', 5], WL_DISCONNECTED: ['i', 6], WIFI_OFF: ['i', 0], WIFI_STA: ['i', 1], WIFI_AP: ['i', 2], WIFI_AP_STA: ['i', 3]
  }
  for (const [k, p] of Object.entries(t.analog)) c[`A${k}`] = ['B', p]
  // STM32: PA0 … PG15, dieselben Nummern wie circuit/gpio.ts
  if (t.id === 'arm') for (let p = 0; p < 7; p++) for (let b = 0; b < 16; b++) c[`P${String.fromCharCode(65 + p)}${b}`] = ['B', 128 + 16 * p + b]
  for (let n = 1; n <= 8; n++) for (let v = 0; v < 1 << n; v++) c['B' + v.toString(2).padStart(n, '0')] = ['i', v] // binary.h: B00111111
  if (t.id === 'esp8266') [16, 5, 4, 0, 2, 14, 12, 13, 15].forEach((p, k) => { c[`D${k}`] = ['B', p] })
  return c
}

/** Bibliotheksobjekte sind Attrappen: Welche Antwort ein Aufruf gibt. WLAN gilt als verbunden, Startbefehle als gelungen, gespeicherte Werte als leer. */
export function libAnswer(obj: string, name: string, def: any): any {
  if (/^WiFi/i.test(obj)) { const w: Record<string, any> = { status: 3, localIP: '192.168.0.50', softAPIP: '192.168.4.1', gatewayIP: '192.168.0.1', RSSI: -55, macAddress: '00:00:00:00:00:00', SSID: 'Simulation', getMode: 1, waitForConnectResult: 3 }; if (Object.hasOwn(w, name)) return w[name] }
  if (/^Preferences$/i.test(obj) && /^get/.test(name)) return def ?? 0
  if (/^EEPROM$/i.test(obj) && name === 'read') return 255
  return /^(begin|init|start|setup|connect|connected|isConnected|open|mount|ready|ok|success)$/.test(name) ? 1 : 0
}
/** Teile der Controller-Kerne ohne Gegenstück in der Simulation: Name → was dadurch fehlt. */
export const MISSING: [RegExp, string][] = [
  [/^xTask|^TaskHandle_t$|^eTask/, '!Eigene Tasks (FreeRTOS) laufen in der Simulation nicht. Den Inhalt des Tasks zum Prüfen in loop() aufrufen.'],
  [/^(PORT|DDR|PIN)[A-L]$|^(TCCR|OCR|TIMSK|ICR|TCNT|ADMUX|ADCSR|EICRA|EIMSK|PCICR|PCMSK|SREG)\w*$|^(GPIO|REG_WRITE|REG_READ|REG_SET_BIT)$|^ISR$/, '!Direkter Zugriff auf Register des Controllers wird nicht nachgebildet. Zum Prüfen pinMode(), digitalWrite() und analogWrite() verwenden.'],
  [/^timer(Begin|Attach|Alarm|Start|Stop|Write|Restart|End|Detach)|^hw_timer_t$|^esp_timer/, 'Hardware-Timer laufen in der Simulation nicht: Was im Timer-Interrupt passiert, fehlt im Ergebnis.'],
  [/^(portMUX|x?Semaphore|xQueue|vTask|vSemaphore|QueueHandle_t|SemaphoreHandle_t|portYIELD)/, 'FreeRTOS-Funktionen haben in der Simulation keine Wirkung.'],
  [/^(ESP|esp_|gpio_|adc|dac|rtc_|uart_|i2c_|spi_|touch|hallRead|psram|heap_|log_|ets_|wdt_|set_sleep_mode|sleep_|setCpuFrequencyMhz|getCpuFrequencyMhz|btStop|configTime|getLocalTime|neopixelWrite|rgbLedWrite|sigmaDelta|btStart|power_|disableCore|enableLoop)/, 'Diese Controller-Funktion hat in der Simulation keine Wirkung.']
]
