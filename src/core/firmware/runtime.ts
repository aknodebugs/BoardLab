// Laufzeit für Arduino-Sketche: führt das übersetzte Programm Schritt für Schritt aus, mit eigener Uhr.
// An jedem delay(), jeder Pin-Abfrage und spätestens alle 50 µs gibt die Firmware die Kontrolle ab, damit die Schaltung bis
// zu diesem Zeitpunkt nachgerechnet werden kann. Eine Endlosschleife hält deshalb nichts auf: Sie verbraucht nur simulierte Zeit.
// Der Sketch kennt nur seine eigenen Variablen und die Funktionen aus api.ts.
import { dc, type Wave } from '../circuit/sim'
import type { Rt } from './api'
import { AVR_CHIPS } from './avrChips'
import { compile, Fn, type Op } from './compile'
import { Hinweise, Zeilen, type FwIO, type Kern } from './kern'
import { gpioName, TARGETS, type Target } from './target'

export type { FwIO } from './kern'

const SLICE = 50_000          // ns: spätestens dann darf die Schaltung wieder rechnen
const FIRST = 20_000_000      // ns: Anlauf bis zur ersten Pause am Stück, damit die Pins ihre Startzustände haben
const BEHIND = 1_000          // ns: Pinwechsel in engerem Abstand gelten als gleichzeitig
const LOOP = 20_000           // ns: Aufschlag je loop()-Durchlauf (Richtwert)
const DEPTH = 200             // Aufrufe ineinander; ein ESP32 hat 8 kB Stapel, ein ATmega328P 2 kB insgesamt

interface Frame { code: Op[]; lines: number[]; f: unknown[]; pc: number; ret: number; irq?: number }

interface Irq { fn: Fn; mode: number; last: number; pin: number }

export class Firmware implements Rt, Kern {
  readonly art = 'quelltext' as const
  dead = false
  error = ''
  usedPins = new Set<number>()
  target: Target
  private base = 0; private steps = 0; private limit = 0; private synced = 0
  private stack: Frame[] = []
  private code: Op[] | null = null; private lines: number[] = []; private f: unknown[] = []; private pc = 0; private sw = false; private irq?: number; private retSlot = -1
  private queue: Fn[] = []; private loopFn?: Fn; private started = false
  private readonly zeilen: Zeilen; private readonly hinweis: Hinweise
  // Pins
  private mode = new Map<number, number>(); private latch = new Map<number, number>()
  private pwms = new Map<number, { f: number; res: number }>(); private chan = new Map<number, { f: number; res: number; pins: number[] }>()
  private def = { f: 0, max: 255 }; private bits: number
  private tones = new Map<number, number>()
  private irqs = new Map<number, Irq>(); private pending: Fn[] = []; private irqEnabled = true
  private rnd = 0x1f123bb5

  constructor(js: string, private io: FwIO) {
    this.target = io.target ?? TARGETS.esp32
    this.zeilen = new Zeilen(io.log); this.hinweis = new Hinweise(io.log)
    this.def.f = this.target.pwmF; this.bits = this.target.adc
    const p = compile(js, this.target, this)
    if (p.errors.length || !p.init) { this.dead = true; this.error = `Der Sketch läuft auf diesem Controller (${this.target.name}) nicht: ${p.errors[0] ?? 'leer'}`; return }
    this.queue = [p.init, ...(p.setup ? [p.setup] : [])]; this.loopFn = p.loop
  }

  // ---------- Uhr ----------
  /** Sekunden seit Start: bis hierher ist der Sketch gelaufen. */
  get time(): number { return this.now() / 1e9 }
  now(): number { return this.base + this.steps * this.target.opNs }
  adv(ns: number): void { this.base += ns }
  behind(): boolean { return this.now() - this.synced > BEHIND }
  /** Nächster Zeitpunkt, an dem die Firmware etwas zu tun hat (auch das Ende eines Tons). */
  get due(): number { let t = this.now(); for (const e of this.tones.values()) if (e < t) t = e; return t / 1e9 }

  // ---------- Ablauf ----------
  call(fn: Fn, nf: unknown[], f: unknown[], ret: number, next: number): void {
    if (this.stack.length >= DEPTH) throw new Error(`Zu viele Funktionsaufrufe ineinander (über ${DEPTH}) – ruft sich „${fn.n}" endlos selbst auf?`)
    this.stack.push({ code: this.code!, lines: this.lines, f, pc: next, ret: this.retSlot, irq: this.irq })
    this.code = fn.code; this.lines = fn.lines; this.f = nf; this.pc = 0; this.retSlot = ret; this.irq = undefined; this.sw = true
  }
  leave(v: unknown): void {
    const back = this.stack.pop(), slot = this.retSlot, until = this.irq
    this.sw = true
    if (!back) { this.code = null; return }
    if (slot >= 0) back.f[slot] = v
    this.code = back.code; this.lines = back.lines; this.f = back.f; this.pc = back.pc; this.retSlot = back.ret; this.irq = back.irq
    // Nach einem Interrupt läuft die unterbrochene Wartezeit weiter
    if (until !== undefined && until > this.now()) { this.base += until - this.now(); this.limit = 0 }
  }
  private enter(fn: Fn) { this.code = fn.code; this.lines = fn.lines; this.f = fn.tmpl.slice(); this.pc = 0; this.retSlot = -1; this.irq = undefined }

  /** Firmware weiterlaufen lassen, bis sie die Kontrolle abgibt (delay, Pin-Abfrage, 50 µs Rechenzeit). simTime: Stand der Schaltung in s. */
  resume(simTime = this.time): void {
    if (this.dead) return
    const at = simTime * 1e9 + 1e-3
    for (const [pin, end] of this.tones) if (end <= at) { this.tones.delete(pin); this.io.drive(pin, dc(0)) }
    if (this.now() > at) return
    this.synced = this.now()
    let pc = 0
    try {
      this.startIrq()
      this.limit = this.steps + Math.ceil((this.started ? SLICE : FIRST) / this.target.opNs)
      this.started = true
      for (;;) {
        if (!this.code) { // nichts mehr offen: nächste Funktion
          const fn = this.queue.shift()
          if (fn) this.enter(fn)
          else if (!this.loopFn) { this.flushAll(); if (!this.irqs.size && !this.tones.size) this.dead = true; this.adv(1e6); return }
          else { this.enter(this.loopFn); this.adv(LOOP); if (this.now() - this.synced >= SLICE) return }
        }
        let code = this.code!, f = this.f
        pc = this.pc
        for (;;) {
          if (++this.steps >= this.limit) { this.pc = pc; return }
          pc = code[pc](f)
          if (pc >= 0) continue
          if (!this.sw) { this.pc = ~pc; return }
          this.sw = false
          if (!this.code) break
          code = this.code; f = this.f; pc = this.pc
        }
      }
    } catch (e) {
      const line = this.lines[pc], m = e instanceof RangeError ? 'Der Speicher reicht nicht.' : (e as Error).message
      this.flushAll(); this.dead = true; this.error = `Laufzeitfehler im Sketch${line ? `, Zeile ${line}` : ''}: ${m}`; this.io.log('[Simulation] ' + this.error)
    }
  }
  /** Nach jedem Rechenschritt der Schaltung: Pins mit Interrupt auf Flanken prüfen. */
  poll(simTime: number): void {
    if (!this.irqs.size || this.dead) return
    for (const q of this.irqs.values()) q.last = this.edge(q)
    if (this.pending.length && this.irqEnabled && this.irq === undefined && !this.stack.some(s => s.irq !== undefined) && this.now() > simTime * 1e9) {
      const until = this.now(); this.base -= until - simTime * 1e9; this.wake = until
    }
  }
  private wake = 0
  private edge(q: Irq): number {
    const v = this.io.read(q.pin) > this.io.vio / 2 ? 1 : 0
    if (v !== q.last) { const esp = this.target.id === 'esp32', rising = esp ? 1 : 3, change = esp ? 3 : 1; if (q.mode === change || (q.mode === rising || q.mode === 5) === (v === 1)) if (this.pending.length < 8) this.pending.push(q.fn) }
    return v
  }
  private startIrq() {
    if (!this.pending.length || !this.irqEnabled || !this.code || this.irq !== undefined || this.stack.some(s => s.irq !== undefined)) return
    const fn = this.pending.shift()!, until = Math.max(this.wake, this.now()); this.wake = 0
    this.call(fn, fn.tmpl.slice(), this.f, -1, this.pc); this.irq = until; this.sw = false
  }

  // ---------- Serielle Ausgabe ----------
  out(port: string, s: string): void { this.zeilen.out(port, s) }
  private flushAll() { this.zeilen.ende() }
  note(s: string): void { this.hinweis.note(s) }

  // ---------- Pins ----------
  private drive(pin: number, w: Wave) { this.usedPins.add(pin); this.tones.delete(pin); this.io.drive(pin, w) }
  /** t0: Beginn der High-Phase in s. Ohne Angabe beginnen alle Perioden zugleich, wie bei Kanälen am selben Timer */
  private wave(f: number, duty: number, t0 = 0): Wave {
    const v = this.io.vio
    return !(duty > 0) || !(f > 0) ? dc(0) : duty >= 1 ? dc(v) : { kind: 'pwm', v0: 0, v1: v, f, duty, tr: Math.min(50e-9, 0.02 / f), ...(t0 ? { t0 } : {}) }
  }
  /** Pins mit umgekehrtem LEDC-Ausgang und was zuletzt an jedem LEDC-Pin eingestellt war */
  private invers = new Set<number>(); private zuletzt = new Map<number, { f: number; duty: number }>()
  private led(pin: number, f: number, duty: number) {
    this.zuletzt.set(pin, { f, duty })
    this.drive(pin, !this.invers.has(pin) ? this.wave(f, duty) : duty > 0 && f > 0 ? this.wave(f, 1 - duty, Math.min(1, duty) / f) : dc(this.io.vio))
  }
  private drop(pin: number) { this.pwms.delete(pin); this.invers.delete(pin); this.zuletzt.delete(pin); for (const c of this.chan.values()) c.pins = c.pins.filter(p => p !== pin) }
  pinMode(pin: number, m: number): void {
    this.usedPins.add(pin); this.drop(pin); this.mode.set(pin, m); this.tones.delete(pin)
    if (this.target.id === 'avr' && m !== 1) this.latch.set(pin, m === 2 ? 1 : 0) // Pull-up und Ausgangspegel sind dort dasselbe Bit (wiring_digital.c)
    if (m === 1 || m === 4) this.level(pin); else this.io.drive(pin, null, m === 2 ? 'up' : m === 3 ? 'down' : undefined)
  }
  private level(pin: number) { const v = this.latch.get(pin) ?? 0; if (this.mode.get(pin) === 4 && v) this.io.drive(pin, null); else this.drive(pin, dc(v ? this.io.vio : 0)) }
  write(pin: number, v: number): void {
    this.latch.set(pin, v ? 1 : 0)
    const m = this.mode.get(pin)
    if (m === 1 || m === 4) { this.drop(pin); this.level(pin); return }
    if (this.target.id === 'avr') { this.io.drive(pin, null, v ? 'up' : undefined); if (m === undefined) this.note(`digitalWrite(${pin}, …) ohne pinMode(${pin}, OUTPUT): Der Pin ist ein Eingang und schaltet nur den schwachen Pull-up.`); return }
    this.note(`digitalWrite(${gpioName(pin, this.target)}, …) wirkt nicht: Der Pin ist kein Ausgang. Es fehlt pinMode(${gpioName(pin, this.target)}, OUTPUT).`)
  }
  read(pin: number): number { this.usedPins.add(pin); return this.io.read(pin) > this.io.vio / 2 ? 1 : 0 }
  /** Spannung, wie der Analogeingang sie sieht: begrenzt auf seinen Messbereich */
  volts(pin: number): number {
    this.usedPins.add(pin)
    const v = this.io.read(pin), a = this.target.ain, top = a?.full ?? this.io.vio, de = (x: number) => String(+x.toFixed(2)).replace('.', ',')
    if (a && v > a.ok * 1.01) this.note(a.full ? `Am Analogeingang ${pin} liegen ${de(v)} V an, der ${this.target.name} misst dort nur bis ${de(top)} V. Es fehlt ein Spannungsteiler; zu viel Spannung kann den Eingang beschädigen.`
      : `Am Analogeingang ${pin} liegen ${de(v)} V an. Der ${this.target.name} misst nur bis ${de(a.ok)} V genau, darüber weicht der echte Wert ab${a.top ? ` und bleibt ab rund ${de(a.top)} V am Anschlag` : ''}.`)
    return Math.max(0, Math.min(top, v))
  }
  analog(pin: number): number {
    if (this.target.id === 'avr' && pin < 16) pin = this.target.analog[pin] ?? pin // analogRead(0) meint A0
    const n = 2 ** this.bits, a = this.target.ain, v = this.volts(pin)
    return a?.top && v >= a.top ? n - 1 : Math.min(n - 1, Math.floor(v / (a?.full ?? this.io.vio) * n))
  }
  adcRes(b: number): void { if (b >= 1 && b <= 16) this.bits = b; else this.note(`analogReadResolution(${b}) gibt es nicht.`) }
  pwm(pin: number, v: number): void {
    this.mode.set(pin, 1); this.latch.set(pin, v > 0 ? 1 : 0)
    const max = this.def.max, own = this.pwms.get(pin), f = own?.f ?? this.def.f
    if (this.target.id === 'esp32') { const res = own?.res ?? 8; if (!own) this.pwms.set(pin, { f, res }); this.led(pin, f, this.ledcDuty(v, res)); return }
    if (this.target.id === 'avr') { // Timer 0 (Uno: Pins 5 und 6) schaltet einen Takt später ab; Pins ohne Timer kennen nur an und aus
      const f0 = this.target.pwm?.[pin], t0 = f0 === 980 || (this.target.chip === 'attiny85' && pin < 2), d = v <= 0 ? 0 : v >= 255 ? 1 : t0 ? (v + 1) / 256 : v / 255
      if (!f0) { this.note(`analogWrite(${pin}, …): Dieser Pin kann am ${this.target.chip ? AVR_CHIPS[this.target.chip].name : this.target.name} kein PWM. Ab 128 schaltet er ein, darunter aus.`); this.drive(pin, dc(v >= 128 ? this.io.vio : 0)); return }
      // Timer 0 zählt nur aufwärts, die übrigen auf und ab: Dort liegt High mittig um den Umkehrpunkt
      const fp = f * f0 / 490; this.drive(pin, this.wave(fp, d, t0 ? 0 : -d / 2 / fp)); return
    }
    this.drive(pin, this.wave(f, v / max))
  }
  /** Tastgrad der LEDC-Einheit: Wert / 2^Auflösung; der Höchstwert schaltet laut Arduino-Kern ganz ein. */
  private ledcDuty(v: number, res: number) { const n = 2 ** res; return v >= n - 1 && n > 2 ? 1 : Math.min(1, Math.max(0, v) / n) }
  pwmSet(what: 'f' | 'res' | 'range', pin: number | undefined, v: number): void {
    if (what === 'f') { if (!(v > 0)) { this.note('Eine PWM-Frequenz von 0 Hz gibt es nicht.'); return } if (pin === undefined) this.def.f = v; else this.pwms.set(pin, { f: v, res: this.pwms.get(pin)?.res ?? 8 }) }
    else if (what === 'range') { if (v > 0) this.def.max = v } else if (!(v >= 1 && v <= 20)) this.note(`Eine PWM-Auflösung von ${v} Bit gibt es nicht.`)
    else if (pin === undefined) this.def.max = 2 ** v - 1; else this.pwms.set(pin, { f: this.pwms.get(pin)?.f ?? this.def.f, res: v })
  }
  /** Frequenz und Auflösung müssen zusammen in den 80-MHz-Takt der LEDC-Einheit passen (ESP-IDF, LEDC: „requested frequency and duty resolution can not be achieved"). */
  private ledcOk(f: number, res: number): boolean {
    if (!(res >= 1 && res <= 20) || !(f > 0)) { this.note(`LEDC: ${f} Hz mit ${res} Bit gibt es nicht (1 bis 14 Bit, beim klassischen ESP32 bis 20 Bit). Der Pin gibt kein PWM aus.`); return false }
    if (f * 2 ** res > 80e6) { this.note(`LEDC: ${f} Hz mit ${res} Bit schafft der ESP32 nicht, er bräuchte dafür ${Math.round(f * 2 ** res / 1e6)} MHz statt 80 MHz Takt. Der Pin gibt kein PWM aus – weniger Bit oder weniger Hertz wählen.`); return false }
    return true
  }
  ledc(what: 'setup' | 'pin' | 'attach' | 'write' | 'tone' | 'invert' | 'detach', a: number, b = 0, c = 0): number {
    if (this.target.id !== 'esp32') this.note(`Die ledc-Funktionen gibt es nur beim ESP32. Auf diesem Controller (${this.target.name}) analogWrite() verwenden.`)
    switch (what) {
      case 'setup': if (!this.ledcOk(b, c)) return 0; this.chan.set(a, { f: b, res: c, pins: this.chan.get(a)?.pins ?? [] }); return b
      case 'pin': { const q = this.chan.get(b); if (!q) { this.note(`ledcAttachPin(${a}, ${b}): Kanal ${b} ist nicht eingerichtet (ledcSetup fehlt oder schlug fehl).`); return 0 } this.drop(a); q.pins.push(a); this.mode.set(a, 1); this.led(a, q.f, 0); return 1 }
      case 'attach': if (!this.ledcOk(b, c)) return 0; this.drop(a); this.pwms.set(a, { f: b, res: c }); this.mode.set(a, 1); this.led(a, b, 0); return 1
      case 'write': {
        const q = this.chan.get(a); if (q?.pins.length) { for (const p of q.pins) this.led(p, q.f, this.ledcDuty(b, q.res)); return 1 }
        const p = this.pwms.get(a); if (!p) { this.note(`ledcWrite(${a}, …) wirkt nicht: Pin oder Kanal ${a} ist nicht eingerichtet (ledcAttach fehlt oder schlug fehl).`); return 0 }
        this.led(a, p.f, this.ledcDuty(b, p.res)); return 1
      }
      case 'tone': { const q = this.chan.get(a), pins = q?.pins.length ? q.pins : this.pwms.has(a) ? [a] : []; if (!pins.length) this.note(`ledcWriteTone(${a}, …) wirkt nicht: Pin oder Kanal ${a} ist nicht eingerichtet.`); for (const p of pins) this.led(p, b, b > 0 ? 0.5 : 0); return pins.length ? b : 0 }
      case 'invert': { const l = this.zuletzt.get(a); if (!l) { this.note(`ledcOutputInvert(${a}, …) wirkt nicht: Der Pin ist nicht eingerichtet (ledcAttach fehlt oder schlug fehl).`); return 0 } if (b) this.invers.add(a); else this.invers.delete(a); this.led(a, l.f, l.duty); return 1 }
      default: this.drop(a); this.mode.delete(a); this.io.drive(a, null); return 1
    }
  }
  tone(pin: number, f: number, ms: number): void { this.mode.set(pin, 1); this.latch.set(pin, 0); this.drive(pin, this.wave(f, f > 0 ? 0.5 : 0)); if (f > 0 && ms > 0) this.tones.set(pin, this.now() + ms * 1e6) }

  // ---------- Interrupts und Zufall ----------
  irqOn(on: boolean): void { this.irqEnabled = on }
  setIrq(pin: number, fn: Fn | null, mode: number): void {
    if (!fn) { this.irqs.delete(pin); return }
    this.usedPins.add(pin); this.irqs.set(pin, { fn, mode, last: this.io.read(pin) > this.io.vio / 2 ? 1 : 0, pin })
  }
  /** Gleiche Folge bei jedem Lauf, damit sich Ergebnisse vergleichen lassen (xorshift32, 31 Bit). */
  random(): number { let x = this.rnd; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; this.rnd = x; return x >>> 1 }
  seed(s: number): void { this.rnd = (s ^ 0x5bd1e995) | 0 || 1; for (let i = 0; i < 4; i++) this.random() }
}
