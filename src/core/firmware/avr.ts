// AVR-Kern: führt ein fertig übersetztes Programm (HEX oder ELF) taktgenau aus. Befehlssatz, Timer, Wandler, serielle Schnittstellen,
// SPI, I²C, EEPROM und Watchdog kommen aus dem Paket avr8js (MIT, Uri Shaked); welche Register, Interrupts und Pins ein Chip hat, steht
// in avrChips.ts. Hier liegt, was die Schaltung braucht: PWM aus den Timerregistern, Spannungen an Eingängen und Wandler zum richtigen
// Zeitpunkt, Schlafen, Neustart durch den Watchdog.
//
// PWM: Läuft ein Timer mit festem Takt, entsteht das Signal aus seinen Registern (Frequenz und Tastgrad nach Datenblatt) statt aus
// einzelnen Flanken. Wo in der Periode es beginnt, sagt der Zählerstand: So liegen die Ausgänge eines Timers und die Totzeit einer
// Halbbrücke auf den Takt richtig zueinander. Pins, die das Programm selbst schaltet, wechseln genau in dem Takt, in dem der Befehl läuft.
//
// Was hier fehlt, steht in avrLuecken.ts und meldet sich, sobald ein Programm es anspricht.
import { AVRADC, AVRClock, AVREEPROM, AVRIOPort, AVRSPI, AVRTimer, AVRTWI, AVRUSART, AVRUSI, AVRWatchdog, ATtinyTimer1, attinyTimer1Config, avrInstruction, CPU, ADCReference, timer0Config, timer2Config } from 'avr8js'
import { dc, sameWave, type Wave } from '../circuit/sim'
import { AVR_CHIPS, avrNr, type AvrChipTab, type AvrTimerTab } from './avrChips'
import { meldeLuecken } from './avrLuecken'
import { Hinweise, Zeilen, type AvrProgramm, type FwIO, type Kern } from './kern'

/** ns: So weit läuft der Kern höchstens voraus. Kurz, wenn ein Pin einen Interrupt auslösen kann: Dessen Flanke käme sonst zu spät */
const STUECK = 2_000_000, STUECK_IRQ = 20_000
/** ns: Älter darf der Stand der Schaltung nicht sein, wenn das Programm einen Eingang liest */
const FRISCH = 5_000
/** ns: So lange rechnet die Schaltung mindestens nach einem Pinwechsel, bevor ein Eingang gelesen wird */
const EINSCHWINGEN = 100
/** Temperaturfühler im Chip bei 25 °C laut Datenblatt (ATmega328P: 314 mV gegen 1,1 V) */
const FUEHLER = 0.314
const BAUD = [300, 1200, 2400, 4800, 9600, 14400, 19200, 28800, 31250, 38400, 57600, 74880, 115200, 230400, 250000, 500000, 1000000, 2000000]

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Zähltakte eines Timers bis zum nächsten Ereignis: Vergleich, Umkehr oder Überlauf. Dazwischen muss niemand mitzählen */
function bis(t: any): number {
  const n: number = t.tcnt, top: number = t.TOP, ocr: number[] = [t.ocrA, t.ocrB, ...(t.hasOCRC ? [t.ocrC] : [])]
  if (t.tcntUpdated || n > top) return 1
  let d: number
  if (t.timerMode === 1 || t.timerMode === 4) { // zählt auf und ab
    if (!top) return 1
    if (t.countingUp) { d = Math.max(1, top - n); for (const o of ocr) if (o > n && o - n < d) d = o - n }
    else { d = Math.max(1, n); for (const o of ocr) if (o < n && n - o < d) d = n - o }
  } else { d = top + 1 - n; for (const o of ocr) if (o > n && o - n < d) d = o - n }
  return d
}
interface TimerLauf { t: AVRTimer; tab: AvrTimerTab }
interface Pin { nr: number; port: string; bit: number }

export class AvrKern implements Kern {
  readonly art = 'avr' as const
  dead = false; error = ''
  usedPins = new Set<number>(); maybePins = new Set<number>()
  private readonly chip: AvrChipTab
  private flash = new Uint16Array(0)
  private cpu!: CPU; private uhr!: AVRClock; private adc!: AVRADC; private wdt!: AVRWatchdog
  private ports = new Map<string, AVRIOPort>(); private timer: TimerLauf[] = []; private tiny1?: ATtinyTimer1; private uarts: AVRUSART[] = []
  private readonly eeprom: Uint8Array
  private readonly zeilen: Zeilen; private readonly hinweis: Hinweise
  /** ns vor dem letzten Neustart */
  private vorher = 0
  private gelaufen = 0; private stand = 0
  /** Grund, die Kontrolle abzugeben */
  private halt = false; private neustart = false; private nochmal?: Uint8Array; private lies?: string; private register = false
  private wandle?: { zyklen: number }
  private aus = new Map<number, { w: Wave | null; pull?: 'up' }>(); private offen: { nr: number; w: Wave | null; pull?: 'up' }[] = []
  private empfang: number[][] = []
  /** je Port: Bits, die ein Timer als PWM treibt, und die zuletzt gesehene Richtung */
  private welle = new Map<string, number>(); private ddr = new Map<string, number>()
  private readonly pins: Pin[] = []; private readonly nrVon = new Map<string, number[]>()
  private sleep = false

  constructor(private readonly prog: AvrProgramm, private readonly io: FwIO) {
    this.chip = AVR_CHIPS[prog.chip]
    this.zeilen = new Zeilen(io.log); this.hinweis = new Hinweise(io.log)
    this.eeprom = new Uint8Array(this.chip.eeprom).fill(0xff); if (prog.eeprom) this.eeprom.set(prog.eeprom.subarray(0, this.chip.eeprom))
    for (const port of Object.keys(this.chip.ports)) {
      this.nrVon.set(port, Array.from({ length: 8 }, (_, bit) => avrNr(prog.chip, port, bit)!))
      for (let bit = 0; bit < 8; bit++) this.pins.push({ nr: this.nrVon.get(port)![bit], port, bit })
    }
    if (prog.flash.length > this.chip.flash) { this.dead = true; this.error = `Das Programm ist mit ${prog.flash.length} Byte zu groß für den ${this.chip.name} (${this.chip.flash} Byte).`; return }
    if (!(prog.takt >= 1000 && prog.takt <= 40e6)) { this.dead = true; this.error = 'Der Takt des Controllers ist nicht angegeben.'; return }
    const bytes = new Uint8Array(this.chip.flash).fill(0xff); bytes.set(prog.flash)
    this.flash = new Uint16Array(bytes.buffer)
    this.start(0)
  }

  // ---------- Aufbau ----------
  /** Zustand nach einem Reset; mcusr: Grund, wie ihn das Programm dort liest */
  private start(mcusr: number): void {
    const { chip: c, flash } = this, takt = this.prog.takt, v = c.vek
    const cpu = this.cpu = new CPU(flash, c.ramAb + c.ram - 0x100)
    cpu.reset = () => { this.neustart = this.halt = true }
    this.uhr = new AVRClock(cpu, takt, { CLKPR: c.clkpr })
    const teile = cpu.writeHooks[c.clkpr]; cpu.writeHooks[c.clkpr] = (w, o, adr, m) => { this.register = this.halt = true; return teile(w, o, adr, m) }
    this.ports.clear(); this.timer = []; this.uarts = []; this.sleep = false; this.wandle = undefined; this.lies = undefined
    for (const [port, a] of Object.entries(c.ports)) {
      const pcs = c.pcint.find(p => p.port === port), ext = Array.from({ length: 8 }, (_, bit) => { const e = c.ext.find(x => x.pin === port + bit); return e ? { EICR: e.eicr, EIMSK: e.eimsk, EIFR: e.eifr, index: e.index, iscOffset: e.isc, interrupt: e.irq * v } : null })
      const p = new AVRIOPort(cpu, { PIN: a, DDR: a + 1, PORT: a + 2, externalInterrupts: ext.some(Boolean) ? ext : [], ...(pcs ? { pinChange: { PCIE: pcs.pcie, PCICR: pcs.pcicr, PCIFR: pcs.pcifr, PCMSK: pcs.pcmsk, pinChangeInterrupt: pcs.irq * v, mask: pcs.mask, offset: pcs.offset } } : {}) } as any)
      this.welle.set(port, 0); this.ddr.set(port, 0)
      // Flanken eines Timers zählen nicht: Dessen PWM steht schon als Ganzes in der Schaltung
      p.addListener((neu, alt) => { if (cpu.data[a + 1] !== this.ddr.get(port) || (neu ^ alt) & ~this.welle.get(port)!) { this.ddr.set(port, cpu.data[a + 1]); this.register = this.halt = true } })
      cpu.readHooks[a] = adr => { this.eingang(port); return cpu.data[adr] }
      this.ports.set(port, p)
    }
    for (const tab of c.timer) this.timer.push({ tab, t: this.baueTimer(tab) })
    if (c.id === 'attiny85') this.tiny1 = new ATtinyTimer1(cpu, attinyTimer1Config)
    this.termine()
    c.uart.forEach((u, i) => {
      const s = new AVRUSART(cpu, { rxCompleteInterrupt: u.irq[0] * v, dataRegisterEmptyInterrupt: u.irq[1] * v, txCompleteInterrupt: u.irq[2] * v, UCSRA: u.reg, UCSRB: u.reg + 1, UCSRC: u.reg + 2, UBRRL: u.reg + 4, UBRRH: u.reg + 5, UDR: u.reg + 6 }, takt)
      s.onConfigurationChange = () => { this.register = this.halt = true }
      s.onByteTransmit = b => { this.baud(u.name, s); this.zeilen.out(u.name, String.fromCharCode(b)); this.io.busse?.uart?.(i, b, this.time) }
      s.onRxComplete = () => this.nachschub(i)
      this.uarts.push(s)
    })
    if (c.spi) {
      const spi = new AVRSPI(cpu, { spiInterrupt: c.spi.irq * v, SPCR: 0x4c, SPSR: 0x4d, SPDR: 0x4e }, takt)
      spi.onByte = out => {
        const back = this.io.busse?.spi?.(0, out)
        if (back === undefined) this.hinweis.note('Über SPI sendet das Programm, aber der Baustein dahinter ist nicht nachgebildet: Es liest dort immer 255.')
        cpu.addClockEvent(() => spi.completeTransfer(back ?? 0xff), spi.transferCycles)
      }
    }
    if (c.twi) this.i2c(new AVRTWI(cpu, { twiInterrupt: c.twi.irq * v, TWBR: 0xb8, TWSR: 0xb9, TWAR: 0xba, TWDR: 0xbb, TWCR: 0xbc, TWAMR: 0xbd }, takt))
    if (c.id === 'attiny85') new AVRUSI(cpu, this.ports.get('B')!, c.ports.B, 0, 2)
    new AVREEPROM(cpu, { readMemory: a => this.eeprom[a % c.eeprom], writeMemory: (a, x) => { this.eeprom[a % c.eeprom] &= x }, eraseMemory: a => { this.eeprom[a % c.eeprom] = 0xff } },
      { eepromReadyInterrupt: c.ee.irq * v, EECR: c.ee.eecr, EEDR: c.ee.eedr, EEARL: c.ee.eearl, EEARH: c.ee.eearh, eraseCycles: Math.round(1.8e-3 * takt), writeCycles: Math.round(1.8e-3 * takt) })
    this.wdt = new AVRWatchdog(cpu, { watchdogInterrupt: c.wdt.irq * v, MCUSR: 0x54, WDTCSR: c.wdt.csr }, this.uhr)
    // Wandler: Kanal, Bezugsspannung und Messwert rechnet dieser Kern selbst, die Spannung kommt zum Zeitpunkt der Messung aus der Schaltung
    this.adc = new AVRADC(cpu, { ADMUX: c.adc.mux, ADCSRA: c.adc.adcsra, ADCSRB: c.adc.adcsrb, ADCL: c.adc.adcl, ADCH: c.adc.adcl + 1, DIDR0: c.adc.didr, adcInterrupt: c.adc.irq * v, numChannels: 0, muxInputMask: 0, muxChannels: {}, adcReferences: [ADCReference.AVCC, ADCReference.AVCC, ADCReference.AVCC, ADCReference.AVCC] })
    this.adc.onADCRead = () => { this.wandle = { zyklen: this.adc.sampleCycles }; this.halt = true }
    // PLL (USB, schneller Timertakt): rastet nach dem Einschalten ein
    if (c.pll) cpu.readHooks[c.pll] = a => cpu.data[a] & 2 ? cpu.data[a] | 1 : cpu.data[a] & ~1
    if (c.id === 'atmega32u4') { this.timer4(); this.usb() }
    // Nach einem übergelaufenen Stapel schreibt das Programm wahllos in Register, das sagt nichts mehr aus
    this.ueber = false; meldeLuecken(cpu, c, s => { if (!this.ueber) this.hinweis.note(s) })
    cpu.data[0x54] = mcusr
    this.register = true
  }
  private baueTimer(x: AvrTimerTab): AVRTimer {
    const v = this.chip.vek, pin = (s?: string) => s ? [this.chip.ports[s[0]] + 2, +s[1]] : [0, 0], [pa, ba] = pin(x.out[0]), [pb, bb] = pin(x.out[1]), [pc, bc] = pin(x.out[2]), [pe, be] = pin(x.ext)
    const cfg = {
      bits: x.bits, captureInterrupt: 0, compAInterrupt: x.irq[1] * v, compBInterrupt: x.irq[2] * v, compCInterrupt: (x.irq[3] ?? 0) * v, ovfInterrupt: x.irq[0] * v,
      TIFR: x.tifr, OCRA: x.ocra, OCRB: x.ocrb, OCRC: x.ocrc ?? 0, ICR: x.icr ?? 0, TCNT: x.tcnt, TCCRA: x.a, TCCRB: x.b, TCCRC: x.c ?? 0, TIMSK: x.timsk,
      TOV: x.bit[0], OCFA: x.bit[1], OCFB: x.bit[2], OCFC: x.ocrc ? x.bit[3] : 0, TOIE: x.bit[0], OCIEA: x.bit[1], OCIEB: x.bit[2], OCIEC: x.ocrc ? x.bit[3] : 0,
      dividers: (x.t2 ? timer2Config : timer0Config).dividers, compPortA: pa, compPinA: ba, compPortB: pb, compPinB: bb, compPortC: pc, compPinC: bc, externalClockPort: pe, externalClockPin: be
    }
    const t = new AVRTimer(this.cpu, cfg as any), hooks = this.cpu.writeHooks, cpu = this.cpu, any = t as any
    // Die Kurven am Pin gelten für die Werte, mit denen der Zähler gerade vergleicht: Neue übernimmt er in PWM-Betriebsarten erst am Umkehrpunkt
    for (const k of ['ocrA', 'ocrB', 'ocrC']) { let v: number = any[k]; Object.defineProperty(any, k, { get: () => v, set: (x: number) => { if (x !== v) { v = x; this.register = this.halt = true } } }) }
    // Ein gesetzter Zählerstand oder ein neuer Vorteiler verschiebt sie
    const zaehle = any.count
    any.count = (weiter = true, aussen = false) => {
      const neu = any.updateDivider || any.tcntUpdated, bisEnde = any.TOP - any.tcnt
      // Kommt der Aufruf ein paar Takte zu spät, weil der Befehl davor länger dauerte, läge Vergleich und Überlauf in einem Schritt, und bei einer
      // ganzen Runde fiele der Vergleich aus: erst bis zum Ende zählen, dann den Rest
      if (any.divider && !neu && bisEnde > 0 && any.timerMode !== 1 && any.timerMode !== 4 && cpu.cycles - any.lastCycle > bisEnde * any.divider) { const jetzt = cpu.cycles; cpu.cycles = any.lastCycle + bisEnde * any.divider; zaehle(false); cpu.cycles = jetzt }
      zaehle(weiter, aussen); if (neu) this.register = this.halt = true
    }
    // Vor einem Schreibzugriff gilt noch der alte Vergleichswert: erst nachzählen, dann schreiben, dann den nächsten Termin neu bestimmen
    for (const a of [x.a, x.b, x.ocra, x.ocrb, x.ocrc, x.icr]) if (a) {
      const alt = hooks[a]
      hooks[a] = (w, old, adr, mask) => {
        const zaehlt = !any.updateDivider && any.divider
        if (zaehlt) t.count(false)
        const r = alt(w, old, adr, mask)
        // Mit dem Ende 0 kommt der Zähler nie an den Umkehrpunkt, der den ersten Wert übernimmt
        if (any.timerMode === 4 && any.TOP === 0) { any.ocrA = any.nextOcrA; any.ocrB = any.nextOcrB; any.ocrC = any.nextOcrC }
        if (zaehlt && !any.updateDivider) { cpu.clearClockEvent(any.count); cpu.addClockEvent(any.count, any.lastCycle + any.divider - cpu.cycles) }
        this.register = this.halt = true
        return r
      }
    }
    if (x.ocrc) {
      // Kanal C fehlt im Paket an drei Stellen: Anfang der Periode bei Schnell-PWM, TIFR und TIMSK
      const auf = any.timerUpdated
      any.timerUpdated = (v: number, prev: number) => { auf.call(any, v, prev); if (any.timerMode === 3 && prev > v && any.compC) any.updateCompPin(any.compC, 'C', true) }
      const f = hooks[x.tifr], m = hooks[x.timsk]
      hooks[x.tifr] = (w, o, a, k) => { const r = f(w, o, a, k); cpu.clearInterruptByFlag(any.OCFC, w); return r }
      hooks[x.timsk] = (w, o, a, k) => { const r = m(w, o, a, k); cpu.updateInterruptEnable(any.OCFC, w); return r }
    }
    return t
  }
  /** Zähler melden sich im Paket bei jedem Zähltakt. Ohne Vorteiler wäre das nach jedem Befehl; hier nur, wenn sich etwas ändert */
  private termine() {
    const cpu = this.cpu, von = new Map<unknown, any>(this.timer.map(x => [(x.t as any).count, x.t])), add = CPU.prototype.addClockEvent
    cpu.addClockEvent = (cb, n) => { const t = von.get(cb), d = t && t.divider; return add.call(cpu, cb, d && n > 0 && !t.updateDivider ? n + (bis(t) - 1) * d : n) }
  }

  // ---------- Uhr ----------
  private now(): number { return this.vorher + this.uhr.timeNanos }
  private zyklen(ns: number) { return Math.ceil(ns * this.uhr.frequency / 1e9) }
  get time(): number { return this.dead ? this.gelaufen / 1e9 : this.now() / 1e9 }
  /** ns: nicht vor diesem Zeitpunkt weiter, damit die Schaltung einen Pinwechsel erst rechnen kann */
  private frueh = 0
  get due(): number { return this.dead ? this.time : Math.max(this.now(), this.frueh) / 1e9 }

  // ---------- Ablauf ----------
  resume(simTime = this.due): void {
    if (this.dead) return
    const at = simTime * 1e9 + 1e-3
    if (Math.max(this.now(), this.frueh) > at) return
    // Was der letzte Befehl an den Pins geändert hat, gilt ab jetzt
    const neu = this.offen.length > 0
    for (const p of this.offen) this.io.drive(p.nr, p.w, p.pull)
    this.offen.length = 0
    try {
      if (this.neustart) { this.neustart = false; this.vorher = this.now(); this.zeilen.ende(); this.hinweis.note('Der Watchdog hat den Controller neu gestartet.'); this.start(8) }
      // Nach einer Änderung hat die Schaltung noch keinen Schritt gerechnet: Wer jetzt einen Eingang liest, bekäme den Stand davor
      this.stand = neu ? -Infinity : this.now()
      this.eingaenge()
      if (this.wandle) this.messen()
      this.laufe()
      this.pegel()
      this.pruefe()
    } catch (e) { this.stop(`Die Emulation ist gescheitert: ${(e as Error).message}`) }
  }
  private laufe() {
    const cpu = this.cpu, sph = this.chip.ramAb >> 8, ziel = cpu.cycles + this.zyklen(this.wach() ? STUECK_IRQ : STUECK), smcr = this.chip.smcr.adr, se = this.chip.smcr.se, prog = this.flash
    this.halt = false
    while (cpu.cycles < ziel) {
      if (this.sleep) { if (!this.schlafe(ziel)) return }
      const pc = cpu.pc, op = prog[pc]
      if (op === 0x9588 && cpu.data[smcr] & se) this.sleep = true
      const z = cpu.cycles
      avrInstruction(cpu)
      if (this.nochmal) { // Eingang war veraltet: Befehl zurücknehmen, Schaltung aufholen lassen, dann wiederholen
        // Auch die Zeiger: X, Y und Z zählen beim Lesen weiter
        cpu.data.set(this.nochmal); this.nochmal = undefined; this.lies = undefined; cpu.pc = pc; cpu.cycles = z; return
      }
      if (this.lies) this.gelesen(this.lies, op)
      cpu.tick()
      if (cpu.data[0x5e] < sph) this.stapel()
      if (this.halt) return
    }
  }
  private ueber = false
  private stapel() { this.ueber = true; this.hinweis.note('Der Stapel ist aus dem Arbeitsspeicher gelaufen: zu viele Aufrufe ineinander oder zu große lokale Felder. Auf dem echten Controller überschreibt das Register.') }
  private stop(text: string) { this.gelaufen = this.now(); this.zeilen.ende(); this.dead = true; this.error = text; this.io.log('[Simulation] ' + text) }
  /** Nach jedem Zeitstück: ist das Programm entgleist? */
  private pruefe() {
    const { cpu, chip } = this
    if (cpu.pc >= this.flash.length || (this.flash[cpu.pc] === 0xffff && this.flash[cpu.pc + 1] === 0xffff)) return this.stop('Das Programm läuft in leeren Programmspeicher. Meist passt die Datei nicht zu diesem Controller, oder ihr fehlt ein Teil.')
    if (cpu.SP < chip.ramAb && cpu.SP > 0x5f && chip.ramAb > 0x60) this.stapel()
  }

  // ---------- Schlafen ----------
  /** Ruhezustand bis zum nächsten Interrupt; false = das Zeitstück ist um, der Controller schläft weiter */
  private schlafe(ziel: number): boolean {
    const cpu = this.cpu, any = cpu as any, wdt = (this.wdt as any).checkWatchdog as () => void
    const tief = this.chip.smcr.sm(cpu.data[this.chip.smcr.adr]) === 'aus', pc = cpu.pc
    if (!cpu.interruptsEnabled) this.hinweis.note('Der Controller schläft bei gesperrten Interrupts: Nur ein Reset weckt ihn noch.')
    while (cpu.cycles < ziel && !this.halt) {
      if (cpu.nextInterrupt >= 0 && cpu.interruptsEnabled) cpu.tick()
      else if (tief) {
        // Der Haupttakt steht: Timer und Wandler warten, nur der Watchdog läuft. Alle anderen Termine rücken um die Schlafzeit nach hinten
        let wd: number | undefined; for (let e = any.nextClockEvent; e; e = e.next) if (e.callback === wdt) wd = e.cycles
        if (wd !== undefined) cpu.clearClockEvent(wdt)
        const d = Math.max(0, Math.min(ziel, wd ?? ziel) - cpu.cycles)
        cpu.cycles += d
        for (let e = any.nextClockEvent; e; e = e.next) e.cycles += d
        for (const t of [...this.timer.map(x => x.t), this.tiny1] as any[]) if (t?.divider) t.lastCycle += d
        if (wd !== undefined) { if (wd <= cpu.cycles) wdt(); else cpu.addClockEvent(wdt, wd - cpu.cycles) }
      } else {
        const e = any.nextClockEvent
        cpu.cycles = Math.max(cpu.cycles, Math.min(ziel, e ? e.cycles : ziel)); cpu.tick()
      }
      // Ein Interrupt hat angesprungen: wach, danach geht es hinter dem SLEEP-Befehl weiter
      if (cpu.pc !== pc) { this.sleep = false; return !this.halt }
    }
    return false
  }

  // ---------- Pins ----------
  /** Kann ein Pin einen Interrupt auslösen oder einen Zähler takten? */
  private wach(): boolean {
    const d = this.cpu.data
    return this.chip.ext.some(e => d[e.eimsk] & 1 << e.index) || this.chip.pcint.some(p => d[p.pcicr] & 1 << p.pcie && d[p.pcmsk]) || this.timer.some(({ tab }) => tab.ext && (d[tab.b] & 7) > 5)
  }
  poll(): void { if (!this.dead && this.wach()) this.eingaenge() }
  /** Spannungen der Schaltung in die Eingänge übernehmen. Zwischen den Schwellen (0,3 und 0,6 der Versorgung laut Datenblatt) bleibt der alte Pegel */
  private eingaenge() {
    const d = this.cpu.data
    for (const [name, p] of this.ports) {
      const ddr = d[this.chip.ports[name] + 1], nr = this.nrVon.get(name)!; if (ddr === 0xff) continue
      for (let bit = 0; bit < 8; bit++) if (!(ddr & 1 << bit)) {
        const u = this.io.read(nr[bit]) / this.io.vio, alt = (p as any).pinValue & 1 << bit ? 1 : 0, neu = u > 0.6 ? 1 : u < 0.3 ? 0 : alt
        if (neu !== alt) p.setPin(bit, !!neu)
      }
    }
  }
  /** Das Programm liest einen Port. Ist die Schaltung zu weit zurück, wird der Befehl gleich wiederholt */
  private eingang(port: string) {
    const cpu = this.cpu, op = this.flash[cpu.pc]
    // SBI und CBI lesen nur, um zu schreiben
    if ((op & 0xfd00) === 0x9800) return
    this.lies = port
    if (this.now() - this.stand > FRISCH && cpu.data[this.chip.ports[port] + 1] !== 0xff && !this.nochmal) { this.nochmal = cpu.data.slice(0, 32); if (this.stand === -Infinity) this.frueh = this.now() + EINSCHWINGEN }
  }
  /** Welche Bits des Ports wertet das Programm aus? Der Befehl danach verrät es meist (Maske oder Sprung nach Bit) */
  private gelesen(port: string, op: number) {
    this.lies = undefined
    const d = this.cpu.data, next = this.flash[this.cpu.pc], ddr = d[this.chip.ports[port] + 1]
    let maske = -1
    if ((op & 0xfd00) === 0x9900) maske = 1 << (op & 7)
    else {
      const rd = op >> 4 & 31
      if ((next & 0xf000) === 0x7000 && 16 + (next >> 4 & 15) === rd) maske = (next >> 4 & 0xf0) | (next & 15) // ANDI
      else if ((next & 0xfc00) === 0xfc00 && (next >> 4 & 31) === rd) maske = 1 << (next & 7) // SBRC, SBRS
      else if ((next & 0xfe08) === 0xfa00 && (next >> 4 & 31) === rd) maske = 1 << (next & 7) // BST
      else if ((next & 0xfc00) === 0x2000) { const a = next >> 4 & 31, b = (next & 15) | (next >> 5 & 16); if (a === rd && b !== rd) maske = d[b]; else if (b === rd && a !== rd) maske = d[a] } // AND
    }
    for (let bit = 0; bit < 8; bit++) if (!(ddr & 1 << bit) && maske & 1 << bit) { const nr = this.nrVon.get(port)![bit]; if (maske === -1 || maske === 255) { if (!this.usedPins.has(nr)) this.maybePins.add(nr) } else { this.usedPins.add(nr); this.maybePins.delete(nr) } }
  }
  /** Zustand aller Ausgänge bestimmen und Änderungen vormerken; sie gelten, sobald die Schaltung hier ankommt */
  private pegel() {
    if (!this.register) return
    this.register = false
    const d = this.cpu.data, vio = this.io.vio, wellen = this.wellen(), tx = new Set(this.uarts.flatMap((u, i) => u.txEnable ? [this.chip.uart[i].tx] : [])), rx = new Set(this.uarts.flatMap((u, i) => u.rxEnable ? [this.chip.uart[i].rx] : []))
    for (const port of this.ports.keys()) { let m = 0; for (const n of wellen.keys()) if (n[0] === port) m |= 1 << +n[1]; this.welle.set(port, m) }
    for (const { nr, port, bit } of this.pins) {
      const a = this.chip.ports[port], m = 1 << bit, name = port + bit
      let w: Wave | null = null, pull: 'up' | undefined
      if (tx.has(name)) w = dc(vio) // Ruhepegel; die einzelnen Bits rechnet die Schaltung nicht mit
      else if (d[a + 1] & m && !rx.has(name)) { const p = this.ports.get(port)!; w = wellen.get(name) ?? (p.openCollector & m && d[a + 2] & m ? null : dc((p as any).lastValue & m ? vio : 0)) }
      else if (d[a + 2] & m && !(d[0x55] & (this.chip.vek === 1 ? 0x40 : 0x10))) pull = 'up' // PUD schaltet alle Pull-ups ab
      // Serielle Schnittstelle und Anzeige-LEDs schaltet der Arduino-Kern nebenbei: Ohne Anschluss auf der Platine ist das keine Meldung wert
      if ((tx.has(name) || rx.has(name) || this.chip.neben?.includes(name)) && this.io.da && !this.io.da(nr)) continue
      if (w || pull || rx.has(name)) { this.usedPins.add(nr); this.maybePins.delete(nr) }
      const alt = this.aus.get(nr)
      if (alt ? alt.pull === pull && sameWave(alt.w, w) : !w && !pull) continue
      this.aus.set(nr, { w, pull }); this.offen.push({ nr, w, pull })
    }
  }

  // ---------- PWM aus den Timerregistern ----------
  /** High von „von" bis „bis", umgekehrt der Rest der Periode; alles in Zähltakten (fk) ab dem Zeitpunkt t0, zu dem der Zähler auf 0 stand */
  private pwm(fk: number, periode: number, von: number, bis: number, umgekehrt: boolean, t0: number): Wave {
    const v = this.io.vio, ab = umgekehrt ? bis : von, duty = (umgekehrt ? periode - bis + von : bis - von) / periode, f = fk / periode
    return duty <= 0 ? dc(0) : duty >= 1 ? dc(v) : { kind: 'pwm', v0: 0, v1: v, f, duty, tr: Math.min(10e-9, 0.02 / f), t0: t0 + ab / fk }
  }
  /** Ausgang und sein Gegenstück; die Totzeit verzögert bei beiden das Einschalten */
  private gegen(out: Map<string, Wave>, pins: [string, string], fk: number, periode: number, von: number, bis: number, tot: [number, number], t0: number) {
    const an = bis - von
    // Ganz an oder ganz aus gibt es keine Flanke, die die Totzeit verschieben könnte
    if (an <= 0 || an >= periode) { out.set(pins[0], dc(an > 0 ? this.io.vio : 0)); out.set(pins[1], dc(an > 0 ? 0 : this.io.vio)); return }
    out.set(pins[0], this.pwm(fk, periode, Math.min(bis, von + tot[0]), bis, false, t0)); out.set(pins[1], this.pwm(fk, periode, Math.min(von + periode, bis + tot[1]), von + periode, false, t0))
  }
  private wellen(): Map<string, Wave> {
    const out = new Map<string, Wave>(), d = this.cpu.data, takt = this.uhr.frequency, jetzt = this.now() / 1e9
    for (const { t, tab } of this.timer) {
      const x = t as any, cs = d[tab.b] & 7, teiler = (x.config.dividers as Record<number, number>)[cs]; if (!teiler) continue
      const wgm = tab.bits === 16 ? (d[tab.b] & 0x18) >> 1 | d[tab.a] & 3 : (d[tab.b] & 8) >> 1 | d[tab.a] & 3
      const mode: number = x.timerMode, fk = takt / teiler, ocr = [x.ocrA, x.ocrB, x.ocrC] as number[]
      const top = x.topValue === 1 ? ocr[0] : x.topValue === 2 ? x.icr as number : x.topValue as number, com = d[tab.a], topA = x.topValue === 1
      const schnell = mode === 3, phase = mode === 1 || mode === 4, runde = phase ? 2 * top : top + 1
      // Wo in seiner Runde steht der Zähler, und wann stand er zuletzt auf 0?
      const n: number = x.tcntUpdated ? x.tcntNext : x.tcnt, pos = phase && !x.tcntUpdated && !x.countingUp ? 2 * top - n : n
      const t0 = jetzt - (x.updateDivider ? 0 : this.cpu.cycles - x.lastCycle) / takt - pos / fk
      for (let k = 0; k < 3; k++) {
        const pin = tab.out[k], c = com >> (6 - 2 * k) & 3; if (!pin || !c || (k === 2 && !tab.ocrc)) continue
        // Der Ausgang ändert sich einen Takt nach der Gleichheit von Zähler und Vergleichswert (Datenblatt, „Timer/Counter Timing Diagrams")
        if (c === 1) {
          // Umschalten beim Vergleich: halbe Frequenz, Tastgrad 50 %. In PWM-Betriebsarten nur Kanal A mit umschaltbarem Ende
          const um = mode === 2 ? ocr[k] <= top : k === 0 && top > 0 && (tab.bits === 16 ? wgm === 9 || wgm === 11 || wgm === 14 || wgm === 15 : wgm === 5 || wgm === 7)
          if (!um) continue
          const an = (this.ports.get(pin[0]) as any).overrideValue >> +pin[1] & 1, letzter = pos >= ocr[k] ? ocr[k] : ocr[k] - runde, ab = letzter + 1 + (an ? 0 : runde)
          out.set(pin, this.pwm(fk, 2 * runde, ab, ab + runde, false, t0))
        } else if (schnell) out.set(pin, this.pwm(fk, runde, 0, k === 0 && topA ? runde : Math.min(runde, ocr[k] + 1), c === 3, t0))
        // Auf und ab: an vom Vergleich beim Abwärtszählen bis zum Vergleich beim Aufwärtszählen, also mittig um die 0
        else if (phase && top > 0) { const o = Math.min(top, ocr[k]); out.set(pin, this.pwm(fk, runde, 1 - o, 1 + o, c === 3, t0)) }
      }
    }
    // Von den beiden folgenden Timern ist der Zählerstand nicht nachgebildet: Untereinander stehen ihre Ausgänge richtig, zu anderen Timern beliebig
    const null0 = this.vorher / 1e9
    if (this.tiny1) { // Timer 1 des ATtiny85: Ende in OCR1C, eigener schneller Takt aus der PLL möglich, Totzeit aus DT1A/DT1B mit Vorteiler DTPS1
      const cr = d[0x50], gt = d[0x4c], cs = cr & 15, pll = d[0x47], ck = pll & 4 ? pll & 0x80 ? 32e6 : 64e6 : takt, fk = cs ? ck / 2 ** (cs - 1) : 0, top = d[0x4d], dt = (1 << (d[0x43] & 3)) * fk / ck
      const ch = (an: number, c: number, ocr: number, pin: string, gegen: string, tot: number) => {
        if (!an || !c || !fk || !top) return
        const high = ocr >= top ? top + 1 : ocr
        if (c === 1) this.gegen(out, [pin, gegen], fk, top + 1, 0, high, [(tot >> 4) * dt, (tot & 15) * dt], null0); else out.set(pin, this.pwm(fk, top + 1, 0, high, c === 3, null0))
      }
      ch(cr & 0x40, cr >> 4 & 3, d[0x4e], 'B1', 'B0', d[0x45]); ch(gt & 0x40, gt >> 4 & 3, d[0x4b], 'B4', 'B3', d[0x44])
    }
    if (this.t4) this.welle4(out, takt, null0)
    return out
  }

  // ---------- ATmega32U4: Timer 4 und USB ----------
  private t4?: { ocr: number[] }
  /** Timer 4 kennt das Paket nicht: Sein PWM kommt aus den Registern, Zähler und Interrupts fehlen */
  private timer4() {
    const { cpu } = this, h = cpu.writeHooks, t = this.t4 = { ocr: [0, 0, 0xff, 0] };
    [0xcf, 0xd0, 0xd1, 0xd2].forEach((a, i) => { h[a] = x => { t.ocr[i] = (cpu.data[0xbf] & 3) << 8 | x; this.register = this.halt = true } })
    cpu.data[0xd1] = 0xff
    for (const a of [0xc0, 0xc1, 0xc2, 0xc3, 0xd4]) h[a] = () => { this.register = this.halt = true }
    h[0x72] = x => { if (x) this.hinweis.note('Das Programm nutzt Interrupts von Timer 4 des ATmega32U4. Sie sind nicht nachgebildet und kommen nie.') }
  }
  private welle4(out: Map<string, Wave>, takt: number, t0: number) {
    const d = this.cpu.data, cs = d[0xc1] & 15, wgm = d[0xc3] & 3, [a, b, top, dd] = this.t4!.ocr; if (!cs || top < 1) return
    if (wgm > 1) { this.hinweis.note('Die PWM6-Betriebsart von Timer 4 ist nicht nachgebildet: Seine Ausgänge bleiben stehen.'); return }
    const frq = d[0x52], tm = frq >> 4 & 3, pll = tm && d[0x49] & 2 ? ({ 4: 48e6, 10: 96e6 } as Record<number, number>)[frq & 15] / [1, 1, 1.5, 2][tm] : takt, fk = pll / 2 ** (cs - 1); if (!(fk > 0)) return
    // Totzeit: DT4, oben für den Ausgang, unten für das Gegenstück, mit Vorteiler DTPS4 aus TCCR4B
    const runde = wgm ? 2 * top : top + 1, dt = (1 << (d[0xc1] >> 4 & 3)) * fk / pll, tot: [number, number] = [(d[0xd4] >> 4) * dt, (d[0xd4] & 15) * dt]
    const ch = (an: number, c: number, o: number, pin: string, gegen: string) => {
      if (!an || !c) return
      const [von, bis] = o >= top ? [0, runde] : wgm ? [-o, o] : [0, o + 1]
      if (c === 1) this.gegen(out, [pin, gegen], fk, runde, von, bis, tot, t0); else out.set(pin, this.pwm(fk, runde, von, bis, c === 3, t0))
    }
    ch(d[0xc0] & 2, d[0xc0] >> 6 & 3, a, 'C7', 'C6'); ch(d[0xc0] & 1, d[0xc0] >> 4 & 3, b, 'B6', 'B5'); ch(d[0xc2] & 1, d[0xc2] >> 2 & 3, dd, 'D7', 'D6')
  }
  /** USB fehlt: Der Chip verhält sich wie ohne angestecktes Kabel */
  private usb() { this.cpu.writeHooks[0xd8] = x => { if (x & 0x80) this.hinweis.note('USB des ATmega32U4 ist nicht nachgebildet, der Controller läuft wie ohne USB-Kabel. Ausgaben mit „Serial" erscheinen darum nicht, solche mit „Serial1" schon.') } }

  // ---------- Analogwandler ----------
  private messen() {
    const { zyklen } = this.wandle!, c = this.chip.adc, d = this.cpu.data, cpu = this.cpu
    this.wandle = undefined
    const mux = d[c.mux] & (c.maske > 0x1f ? 0x1f : c.maske) | (c.mux5 && d[c.adcsrb] & c.mux5 ? 0x20 : 0), k = c.kanal[mux], ref = c.ref(d[c.mux]), vio = this.io.vio
    if (ref === 'aref') this.hinweis.note('Der Analogwandler misst gegen den Anschluss AREF. Gerechnet wird mit der Versorgungsspannung.')
    let u = 0
    if (typeof k === 'number') u = k
    else if (k === 'temp') u = FUEHLER
    else if (k === undefined) this.hinweis.note(`Der Analogwandler steht auf Kanal ${mux}. Diese Betriebsart (Differenz oder reserviert) ist nicht nachgebildet, gelesen wird 0.`)
    else { const nr = k.startsWith('ADC') ? this.chip.nr.indexOf(k) : this.nrVon.get(k[0])![+k[1]]; this.usedPins.add(nr); this.maybePins.delete(nr); u = this.io.read(nr) }
    const voll = typeof ref === 'number' ? ref : vio, wert = Math.max(0, Math.min(1023, Math.floor(u / voll * 1024)))
    cpu.addClockEvent(() => {
      const adc = this.adc; adc.completeADCRead(wert)
      // Selbstlauf: Die nächste Messung beginnt sofort
      if (d[c.adcsra] & 0x20 && d[c.adcsra] & 0x80) { if (!(d[c.adcsrb] & 7)) cpu.writeHooks[c.adcsra](d[c.adcsra] | 0x40, d[c.adcsra], c.adcsra, 0xff), d[c.adcsra] |= 0x40 }
    }, zyklen)
  }

  // ---------- Busse ----------
  private i2c(twi: AVRTWI) {
    const cpu = this.cpu, bit = () => Math.max(16, Math.round(this.prog.takt / twi.sclFrequency)), nach = (n: number, f: () => void) => { cpu.addClockEvent(f, n * bit()) }
    let ziel: ReturnType<NonNullable<NonNullable<FwIO['busse']>['i2c']>>
    twi.eventHandler = {
      start: () => nach(1, () => twi.completeStart()),
      stop: () => { ziel?.stop(); ziel = undefined; nach(1, () => twi.completeStop()) },
      connectToSlave: (adr, schreiben) => {
        const bus = this.io.busse?.i2c?.(0), ack = bus?.start(adr, !schreiben) ?? false
        ziel = ack ? bus : undefined
        if (!ack) this.hinweis.note(`Unter der I²C-Adresse 0x${adr.toString(16).padStart(2, '0')} antwortet niemand: Der Baustein ist nicht nachgebildet oder nicht auf der Platine.`)
        nach(9, () => twi.completeConnect(ack))
      },
      writeByte: b => { const ack = ziel?.write(b) ?? false; nach(9, () => twi.completeWrite(ack)) },
      readByte: ack => { const b = ziel?.read(ack) ?? 0xff; nach(9, () => twi.completeRead(b)) }
    }
  }
  private geprueft = new Set<string>()
  /** Eine krumme Baudrate heißt fast immer: Das Programm ist für einen anderen Takt übersetzt */
  private baud(name: string, s: AVRUSART) {
    if (this.geprueft.has(name)) return
    this.geprueft.add(name)
    const b = this.prog.takt / ((s as any).multiplier * (1 + (s as any).UBRR)), nah = BAUD.reduce((a, x) => Math.abs(x / b - 1) < Math.abs(a / b - 1) ? x : a), mhz = String(+(this.prog.takt / 1e6).toFixed(3)).replace('.', ',')
    if (Math.abs(nah / b - 1) > 0.04) this.hinweis.note(`${name} sendet mit ${Math.round(b)} Baud, das ist keine übliche Rate. Vermutlich ist das Programm für einen anderen Takt als ${mhz} MHz übersetzt; dann stimmen auch alle Zeiten nicht.`)
  }
  empfange(port: number, bytes: Uint8Array): void { (this.empfang[port] ??= []).push(...bytes.subarray(0, 4096)); this.nachschub(port) }
  private nachschub(port: number) { const l = this.empfang[port]; if (l?.length && this.uarts[port]?.rxEnable && !this.uarts[port].rxBusy) this.uarts[port].writeByte(l.shift()!) }
}
