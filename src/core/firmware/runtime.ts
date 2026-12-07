// Laufzeit für übersetzte Arduino-Sketche: stellt die Arduino-Funktionen bereit und führt setup()/loop()
// als Koroutine aus. Die Firmware hat eine eigene Uhr; an jedem delay() und jeder Pin-Abfrage gibt sie
// die Kontrolle ab, damit die Schaltung bis zu diesem Zeitpunkt nachgerechnet werden kann.
import { dc, type Wave } from '../circuit/sim'

export interface FwIO {
  vio: number
  /** Pin treiben (wave) oder hochohmig schalten (null); pull: interner Pull-Widerstand. */
  drive(gpio: number, wave: Wave | null, pull?: 'up' | 'down'): void
  /** Spannung am Pin in Volt (aktueller Stand der Schaltung). */
  read(gpio: number): number
  log(text: string): void
}

const SYNC = Symbol('sync')
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Gen = Generator<typeof SYNC, any, unknown>

export class Firmware {
  time = 0                 // Sekunden seit Start
  dead = false
  error = ''
  usedPins = new Set<number>()
  private gen: Gen
  private line = ''

  constructor(js: string, private io: FwIO) {
    const self = this
    const mode = new Map<number, number>(), pwm = new Map<number, { f: number; res: number; duty: number }>()
    const chan = new Map<number, { f: number; res: number; pins: number[] }>()
    const INPUT = 0, OUTPUT = 1, INPUT_PULLUP = 2, INPUT_PULLDOWN = 3
    const out = (pin: number, wave: Wave) => { this.usedPins.add(pin); io.drive(pin, wave) }
    const pwmWave = (f: number, res: number, duty: number): Wave => {
      const max = (1 << res) - 1, d = Math.max(0, Math.min(max, Math.round(duty))) / max
      return d <= 0 ? dc(0) : d >= 1 ? dc(io.vio) : { kind: 'pwm', v0: 0, v1: io.vio, f, duty: d, tr: Math.min(50e-9, 0.02 / f) }
    }
    let seed = 12345
    const flush = () => { io.log(this.line); this.line = '' }
    const print = (v: unknown, base?: number) => { this.line += typeof v === 'number' && base ? Math.trunc(v).toString(base) : typeof v === 'number' && !Number.isInteger(v) ? v.toFixed(base ?? 2) : String(v) }
    const fmt = (f: string, a: unknown[]) => { let k = 0; return String(f).replace(/%(-?\d*)(?:\.(\d+))?(l{0,2})([dufsxXc%])/g, (_, w: string, p: string, _l: string, t: string) => {
      if (t === '%') return '%'
      const v = a[k++]
      const s = t === 'f' ? Number(v).toFixed(p ? +p : 2) : t === 'x' || t === 'X' ? Math.trunc(Number(v)).toString(16) : t === 's' || t === 'c' ? String(v) : String(Math.trunc(Number(v)))
      return w ? (w.startsWith('-') ? s.padEnd(-+w) : s.padStart(+w, w.startsWith('0') ? '0' : ' ')) : s }) }

    const api: Record<string, unknown> = {
      HIGH: 1, LOW: 0, INPUT, OUTPUT, INPUT_PULLUP, INPUT_PULLDOWN, LED_BUILTIN: 2, PI: Math.PI, WL_CONNECTED: 3, WIFI_STA: 1, WIFI_AP: 2,
      CHANGE: 1, RISING: 2, FALLING: 3, LSBFIRST: 0, MSBFIRST: 1,
      pinMode: (pin: number, m: number) => {
        mode.set(pin, m); this.usedPins.add(pin)
        if (m === OUTPUT) io.drive(pin, dc(0)); else io.drive(pin, null, m === INPUT_PULLUP ? 'up' : m === INPUT_PULLDOWN ? 'down' : undefined)
      },
      digitalWrite: (pin: number, v: number | boolean) => { if (mode.get(pin) === OUTPUT || !mode.has(pin)) out(pin, dc(v ? io.vio : 0)); else io.drive(pin, null, v ? 'up' : undefined) },
      analogWrite: (pin: number, v: number) => { const p = pwm.get(pin) ?? { f: 1000, res: 8, duty: 0 }; p.duty = v; pwm.set(pin, p); out(pin, pwmWave(p.f, p.res, v)) },
      analogWriteFrequency: (pin: number, f: number) => { const p = pwm.get(pin) ?? { f, res: 8, duty: 0 }; p.f = f; pwm.set(pin, p) },
      analogWriteResolution: (a: number, b?: number) => { if (b !== undefined) { const p = pwm.get(a) ?? { f: 1000, res: b, duty: 0 }; p.res = b; pwm.set(a, p) } },
      // LEDC, alte Schnittstelle (Kanäle) und neue (Pins, ab Arduino-ESP32 3.x)
      ledcSetup: (ch: number, f: number, res: number) => { chan.set(ch, { f, res, pins: chan.get(ch)?.pins ?? [] }); return f },
      ledcAttachPin: (pin: number, ch: number) => { const c = chan.get(ch) ?? { f: 5000, res: 8, pins: [] }; if (!c.pins.includes(pin)) c.pins.push(pin); chan.set(ch, c); out(pin, dc(0)) },
      ledcAttach: (pin: number, f: number, res: number) => { pwm.set(pin, { f, res, duty: 0 }); out(pin, dc(0)); return true },
      ledcAttachChannel: (pin: number, f: number, res: number) => { pwm.set(pin, { f, res, duty: 0 }); out(pin, dc(0)); return true },
      ledcWrite: (a: number, duty: number) => {
        const c = chan.get(a)
        if (c && c.pins.length) { for (const p of c.pins) out(p, pwmWave(c.f, c.res, duty)); return }
        const p = pwm.get(a) ?? { f: 5000, res: 8, duty: 0 }; p.duty = duty; pwm.set(a, p); out(a, pwmWave(p.f, p.res, duty))
      },
      ledcDetach: (pin: number) => io.drive(pin, null), ledcDetachPin: (pin: number) => io.drive(pin, null),
      ledcWriteTone: (a: number, f: number) => { const c = chan.get(a); for (const p of c?.pins.length ? c.pins : [a]) out(p, f > 0 ? { kind: 'pwm', v0: 0, v1: io.vio, f, duty: 0.5, tr: Math.min(50e-9, 0.02 / f) } : dc(0)) },
      delay: function* (ms: number): Gen { self.time += Math.max(0, ms) / 1000; yield SYNC },
      delayMicroseconds: function* (us: number): Gen { self.time += Math.max(0, us) / 1e6; yield SYNC },
      yield_: function* (): Gen { self.time += 1e-6; yield SYNC },
      digitalRead: function* (pin: number): Gen { self.usedPins.add(pin); self.time += 2e-6; yield SYNC; return io.read(pin) > io.vio / 2 ? 1 : 0 },
      analogRead: function* (pin: number): Gen { self.usedPins.add(pin); self.time += 10e-6; yield SYNC; return Math.max(0, Math.min(4095, Math.round(io.read(pin) / io.vio * 4095))) },
      pulseIn: function* (): Gen { self.time += 1e-3; yield SYNC; return 0 },
      millis: () => { this.time += 1e-6; return Math.floor(this.time * 1000) },
      micros: () => { this.time += 1e-6; return Math.floor(this.time * 1e6) },
      map: (x: number, a: number, b: number, c: number, d: number) => Math.trunc((x - a) * (d - c) / (b - a) + c),
      constrain: (x: number, a: number, b: number) => Math.min(b, Math.max(a, x)),
      min: Math.min, max: Math.max, abs: Math.abs, sq: (x: number) => x * x, sqrt: Math.sqrt, pow: Math.pow, sin: Math.sin, cos: Math.cos, tan: Math.tan,
      exp: Math.exp, log: Math.log, floor: Math.floor, ceil: Math.ceil, round: Math.round, fabs: Math.abs, fmod: (a: number, b: number) => a % b,
      random: (a: number, b?: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; const lo = b === undefined ? 0 : a, hi = b === undefined ? a : b; return lo + (hi > lo ? seed % (hi - lo) : 0) },
      randomSeed: (s: number) => { seed = s | 0 },
      bitRead: (v: number, b: number) => (v >> b) & 1, bit: (b: number) => 1 << b, lowByte: (v: number) => v & 0xff, highByte: (v: number) => (v >> 8) & 0xff,
      attachInterrupt: () => {}, detachInterrupt: () => {}, digitalPinToInterrupt: (p: number) => p, noInterrupts: () => {}, interrupts: () => {},
      isnan: Number.isNaN, int: Math.trunc, float: Number, byte: (v: number) => v & 0xff,
      Serial: {
        begin: () => {}, end: () => {}, flush: () => {}, setTimeout: () => {}, available: () => 0, read: () => -1, peek: () => -1,
        print: (v: unknown, b?: number) => print(v, b),
        println: (v: unknown = '', b?: number) => { print(v, b); flush() },
        printf: (f: string, ...a: unknown[]) => { const parts = fmt(f, a).split('\n'); parts.forEach((p, k) => { this.line += p; if (k < parts.length - 1) flush() }) },
        write: (v: unknown) => print(typeof v === 'number' ? String.fromCharCode(v) : v)
      }
    }
    // Unbekannte Bibliotheksobjekte: jede Methode lässt sich aufrufen und tut nichts
    const stub = (name: string): unknown => {
      const known: Record<string, Record<string, unknown>> = {
        WiFi: { status: () => 3, isConnected: () => true, localIP: () => '192.168.0.50', RSSI: () => -55, macAddress: () => '00:00:00:00:00:00', getMode: () => 1 },
        Preferences: { getInt: (_k: string, d = 0) => d, getUInt: (_k: string, d = 0) => d, getUChar: (_k: string, d = 0) => d, getBool: (_k: string, d = false) => d, getFloat: (_k: string, d = 0) => d, getString: (_k: string, d = '') => d, isKey: () => false },
        EEPROM: { read: () => 255, get: () => 0 }
      }
      const f = function () { return p }
      const p: unknown = new Proxy(f, {
        get: (_t, k) => k === Symbol.toPrimitive ? () => 0 : k === 'valueOf' ? () => 0 : k === 'toString' ? () => '' : known[name]?.[k as string] ?? p,
        apply: () => p, construct: () => p as object
      })
      return p
    }
    const warned = new Set<string>()
    const scope = new Proxy(api, {
      has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)) && k !== '__api' && k !== '__i' && k !== '__u8' && k !== '__stub',
      get: (t, k) => {
        if (k === Symbol.unscopables) return undefined
        if (typeof k !== 'string' || k in t) return t[k as string]
        if (!warned.has(k)) { warned.add(k); if (!/^(WiFi|Wire|SPI|EEPROM|ArduinoOTA|MDNS|ESP|server|client)$/.test(k)) io.log(`[Simulation] „${k}" ist nicht bekannt und wird ignoriert.`) }
        const v = /^[A-Z][A-Z0-9_]*$/.test(k) ? 0 : stub(k)
        t[k] = v
        return v
      },
      set: (t, k, v) => { t[k as string] = v; return true }
    })
    const i32 = (v: number) => { const n = Math.trunc(Number(v)); return Number.isFinite(n) ? n : 0 }
    const u8 = (v: number) => i32(v) & 0xff
    let entry: { setup: (() => Gen) | null; loop: (() => Gen) | null }
    try { entry = new Function('__api', '__i', '__u8', '__stub', js)(scope, i32, u8, stub) } catch (e) { this.dead = true; this.error = `Fehler beim Start: ${(e as Error).message}`; this.gen = (function* (): Gen {})(); return }
    this.gen = (function* (): Gen {
      if (entry.setup) yield* entry.setup()
      if (!entry.loop) return
      for (;;) { yield* entry.loop(); self.time += 20e-6; yield SYNC }
    })()
  }

  /** Firmware weiterlaufen lassen, bis sie die Kontrolle abgibt (delay, Pin-Abfrage, Ende von loop()). */
  resume(): void {
    if (this.dead) return
    try { if (this.gen.next().done) this.dead = true }
    catch (e) { this.dead = true; this.error = `Laufzeitfehler im Sketch: ${(e as Error).message}`; this.io.log('[Simulation] ' + this.error) }
  }
}
