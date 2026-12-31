// RP2040-Kern: führt ein fertig übersetztes Programm (UF2, ELF oder BIN) aus. Prozessor und Peripherie kommen aus dem Paket rp2040js (MIT,
// Uri Shaked), das Bootrom ersetzt rpBootrom.ts. Hier liegt, was die Schaltung braucht: Pins und PWM aus den Registern, Spannungen zum
// richtigen Zeitpunkt, PIO mit eigenem Takt und Neustart. Der zweite Prozessorkern ist nicht nachgebildet.
import { RP2040, USBCDC } from 'rp2040js'
import { dc, sameWave, type Wave } from '../circuit/sim'
import { Hinweise, Zeilen, type FwIO, type Kern, type RpProgramm } from './kern'
import { baueBootrom, RomHalt, startFehler, type RomWelt } from './rpBootrom'

/** ns: So weit läuft der Kern höchstens voraus; kurz, wenn ein Eingang sofort wirken kann (Interrupt, PIO) */
const STUECK = 2_000_000, STUECK_IRQ = 20_000
/** ns: Älter darf der Stand der Schaltung nicht sein, wenn das Programm die Eingänge liest; so lange rechnet sie nach einem Pinwechsel mindestens */
const FRISCH = 5_000, EINSCHWINGEN = 100
/** Schaltschwellen bei 3,3 V laut Datenblatt (Tabelle 646): 2,0 V und 0,8 V, dazwischen bleibt der alte Pegel */
const HOCH = 2 / 3.3, TIEF = 0.8 / 3.3
/** Temperaturfühler (Kanal 4) bei 25 °C laut Datenblatt: 0,706 V bei 27 °C, −1,721 mV je Grad */
const FUEHLER = 0.706 + 2 * 0.001721
/** ns: vom Reset bis zum ersten Befehl des Programms; Richtwert für das Laden der Startstufe */
const ANLAUF = 1_000_000
const NULL = 31, F_SPI = 1, F_UART = 2, F_I2C = 3, F_PWM = 4
const VERALTET = Symbol('Eingang veraltet')

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Zustandsmaschine der PIO: nächster Befehl (ns), zuletzt gesehene Takte; ruht = wartet auf ein Ereignis */
interface Sm { m: any; an: boolean; t: number; takte: number; ruht: boolean }

export class RpKern implements Kern {
  readonly art = 'rp2040' as const
  dead = false; error = ''
  usedPins = new Set<number>()
  private rp!: any; private core!: any; private uhr!: any; private cdc!: USBCDC; private welt!: RomWelt
  private rom = new Map<number, { f(w: RomWelt): number | { takte: number; ns: number } }>()
  private sm: Sm[] = []; private pioAn = false
  private readonly zeilen: Zeilen; private readonly hinweis: Hinweise
  private vorher = 0; private gelaufen = 0; private stand = 0; private frueh = 0
  private halt = false; private register = true; private neustart = false; private grund = ''; private imBefehl = false
  private wandle?: number
  private aus = new Map<number, { w: Wave | null; pull?: 'up' | 'down' }>(); private offen: { nr: number; w: Wave | null; pull?: 'up' | 'down' }[] = []

  constructor(private readonly prog: RpProgramm, private readonly io: FwIO) {
    this.zeilen = new Zeilen(io.log); this.hinweis = new Hinweise(io.log)
    const f = prog.ram ? '' : startFehler(prog.flash)
    if (f) { this.dead = true; this.error = f; return }
    this.start()
  }

  // ---------- Aufbau ----------
  /** Zustand nach einem Reset; alt: Controller vor einem Neustart durch den Watchdog */
  private start(alt?: any): void {
    const rp: any = this.rp = new RP2040(), core = this.core = rp.core
    this.uhr = rp.clock
    rp.logger = { debug() {}, info: (_: string, t: string) => { if (t === 'SEV') core.eventRegistered = true }, warn: (wer: string, t: string) => this.gemeldet(wer, t), error: (wer: string, t: string) => this.gemeldet(wer, t) }
    const { bild, rom } = baueBootrom(); rp.bootrom.set(bild); this.rom = rom
    if (alt) { rp.flash.set(alt.flash); rp.sram.set(alt.sram) } else rp.flash.set(this.prog.flash.subarray(0, rp.flash.length))
    this.welt = { r: core.registers, lies8: a => rp.readUint8(a >>> 0), schreib8: (a, v) => rp.writeUint8(a >>> 0, v), lies16: a => rp.readUint16(a >>> 0), lies32: a => rp.readUint32(a >>> 0), flash: rp.flash }
    rp.onBreak = (n: number) => this.stoppe(`Das Programm hält an einem Haltepunkt an (Nr. ${n}). Ohne Debugger bleibt der Controller dort stehen; meist ist es ein Abbruch nach einem Laufzeitfehler.`)
    // Nach einem Reset sind die Eingänge laut Datenblatt freigegeben, im Paket nicht
    for (const g of rp.gpio) { g.padValue = 0x56; g.addListener(() => { if (g.functionSelect !== F_PWM) this.register = this.halt = true }) }
    this.prozessor(); this.speicher(); this.pwm(); this.pio(); this.seriell(); this.busse()
    rp.adc.onADCRead = (k: number) => { this.wandle = k; this.halt = true }
    // Im Paket verrutscht der Kanal beim Durchlauf mehrerer Kanäle
    Object.defineProperty(rp.adc, 'activeChannel', { get: () => rp.adc.cs >> 12 & 7, set: (k: number) => { rp.adc.cs = rp.adc.cs & ~0x7000 | (k & 7) << 12 } })
    const osz = rp.peripherals[0x40024], stell = osz.writeUint32.bind(osz); osz.writeUint32 = (a: number, v: number) => { if (a === 8 && v === 0x636f6d61) this.schlafend(); stell(a, v) }
    rp.addClockListener(() => { this.register = this.halt = true })
    const hund = rp.peripherals[0x40058]; hund.onWatchdogTrigger = () => { hund.alarm.enable = hund.timer.enable = false; this.neustart = this.halt = true }
    core.registers.fill(0); core.LR = 0xffffffff
    if (alt) {
      // Das echte Bootrom sieht hier nach, ob das Programm einen eigenen Einsprung hinterlegt hat (Datenblatt 2.8.1.1)
      const h = alt.peripherals[0x40058], s = h.scratchData as Uint32Array; hund.scratchData.set(s); hund.reason = h.reason
      if (s[4] === 0xb007c0d3 && (s[5] ^ s[7]) >>> 0 === 0x4ff83f2d) { hund.scratchData[4] = 0; core.SP = s[6]; core.PC = s[7] & ~1; this.register = true; return }
    }
    if (this.prog.ram) {
      for (const x of this.prog.ram) if (x.adr >= 0x20000000 && x.adr + x.bytes.length <= 0x20042000) rp.sram.set(x.bytes, x.adr - 0x20000000)
      core.SP = 0x20042000; core.PC = (this.prog.start ?? this.prog.ram.reduce((a, x) => Math.min(a, x.adr), Infinity)) & ~1
    } else { core.VTOR = 0x10000100; core.SP = rp.readUint32(0x10000100); core.PC = rp.readUint32(0x10000104) & ~1 }
    this.register = true
  }
  private stoppe(text: string) { this.grund ||= text; this.halt = true }
  /** Meldungen des Pakets: Das meiste ist belanglos, ein Zugriff ins Leere hält den echten Controller an */
  private gemeldet(wer: string, t: string) {
    let m: RegExpExecArray | null
    if (wer === 'CortexM0Core' && /not implemented/.test(t)) this.stoppe(`Das Programm ist entgleist: An Adresse 0x${/at ([0-9a-f]+)/.exec(t)?.[1] ?? '?'} steht kein gültiger Befehl.`)
    else if (wer === 'RP2040' && (m = /(?:invalid memory|undefined) address: ([0-9a-f]+)/.exec(t))) {
      const a = parseInt(m[1], 16); if (a >= 0x14000000 && a < 0x15004000) return // Steuerung und Speicher des Flash-Zwischenspeichers
      this.stoppe(`Das Programm greift auf die Adresse 0x${m[1]} zu, die es im RP2040 nicht gibt. Der echte Controller hält dort mit einem HardFault an; meist ist ein Zeiger falsch.`)
    } else if (wer === 'RP2040' && (m = /from address ([0-9a-f]+), which is not 32 bit/.exec(t))) this.stoppe(`Das Programm liest vier Byte ab der krummen Adresse 0x${m[1]}. Der RP2040 hält dort mit einem HardFault an.`)
    else if ((m = /^Unimplemented peripheral write to 0x([0-9a-f]+): 0x(-?[0-9a-f]+)/.exec(t))) this.luecke(wer, parseInt(m[1], 16), parseInt(m[2], 16) >>> 0)
    else if (/Timer Pause/.test(t)) this.hinweis.note('Nicht nachgebildet: Anhalten des Timers (TIMER_PAUSE). Er läuft hier weiter.')
  }
  /** Das Programm beschreibt ein Register ohne Modell. Still bleibt nur, was an der Schaltung nichts ändert */
  private luecke(wer: string, a: number, v: number) {
    const fehlt = (was: string, folge: string) => this.hinweis.note(`Nicht nachgebildet: ${was}. ${folge}`)
    if (wer === 'IO_QSPI_BASE') return // Pins des Flash-Speichers; auch der BOOTSEL-Taster wird darüber gelesen
    if (wer === 'ROSC_BASE') {
      if (a === 0x0c) this.schlafend()
      else if (a === 4 || a === 8 || a === 0x10) fehlt('Verstellen des Ringoszillators (ROSC)', 'Hängt der Takt daran, stimmen die Zeiten nicht.')
    } else if (wer === 'VREG_AND_CHIP_RESET_BASE') {
      if (a === 0 && (v & 0xf1) !== 0xb1) fehlt('Spannungsregler für den Kern (VREG)', 'Eine geänderte Kernspannung wirkt sich hier nicht aus, auch nicht auf Verbrauch und Wärme.')
      else if (a === 4 && v & 1) fehlt('Unterspannungserkennung (BOD)', 'Bei einbrechender Versorgung startet der Controller hier nicht neu.')
    } else fehlt(`Register 0x${a.toString(16)} im Block ${wer.replace(/_BASE$/, '')} des RP2040`, 'Was das Programm damit bewirkt, fehlt in der Rechnung.')
  }
  private schlafend() { this.hinweis.note('Nicht nachgebildet: Tiefschlaf mit angehaltenem Takt (DORMANT). Der Controller läuft hier weiter, statt auf einen Pin zu warten.') }
  private prozessor() {
    const { rp, core } = this, sio = rp.sio, lies = sio.readUint32.bind(sio), schreib = sio.writeUint32.bind(sio), pruefe = core.checkForInterrupts.bind(core)
    sio.readUint32 = (a: number) => {
      if (a === 4) this.eingang()
      else if (a === 0x50) return 2 // Briefkasten zum zweiten Kern: nichts da, Platz frei
      else if (a === 0x58) return 0
      return lies(a)
    }
    sio.writeUint32 = (a: number, v: number) => {
      if (a === 0x54) return this.stoppe('Das Programm startet den zweiten Prozessorkern des RP2040. Er ist nicht nachgebildet; gerechnet wird nur Programm für den ersten Kern.')
      if (a !== 0x50) schreib(a, v)
    }
    // Gesperrte Interrupts wecken aus dem Schlaf, laufen aber erst nach der Freigabe
    core.checkForInterrupts = () => {
      if (core.waiting && core.PM && !core.pendingNMI) return !!(core.pendingInterrupts & core.enabledInterrupts) || core.pendingSystick || core.pendingPendSV
      return pruefe()
    }
  }
  /** DMA braucht wie im echten Chip Zeit: sonst liefe eine Kette ohne Ende in einem einzigen Augenblick. Auch jeder andere Wecker, der sich immer
   *  wieder auf „jetzt" stellt, bekommt nach vielen Runden einen Takt Abstand */
  private speicher() {
    const uhr = this.uhr, link = uhr.linkAlarm.bind(uhr); let zuletzt = -1, n = 0
    uhr.linkAlarm = (ns: number, a: any) => { if (uhr.nanos !== zuletzt) { zuletzt = uhr.nanos; n = 0 } return link(++n > 1000 ? Math.max(ns, 8) : ns, a) }
    for (const k of this.rp.dma.channels) { const a = k.transferAlarm, plane = a.schedule.bind(a); a.schedule = (ns: number) => plane(Math.max(ns, 1e9 / this.rp.clkSys)) }
  }

  // ---------- Uhr ----------
  private now(): number { return this.vorher + this.uhr.nanos }
  get time(): number { return this.dead ? this.gelaufen / 1e9 : this.now() / 1e9 }
  get due(): number { return this.dead ? this.time : Math.max(this.now(), this.frueh) / 1e9 }
  private nach(ns: number, f: () => void) { this.uhr.createAlarm(f).schedule(ns) }

  // ---------- Ablauf ----------
  resume(simTime = this.due): void {
    if (this.dead || Math.max(this.now(), this.frueh) > simTime * 1e9 + 1e-3) return
    const neu = this.offen.length > 0
    for (const p of this.offen) this.io.drive(p.nr, p.w, p.pull)
    this.offen.length = 0
    try {
      if (this.neustart) { this.neustart = false; this.vorher = this.now() + ANLAUF; this.zeilen.ende(); this.hinweis.note('Der Watchdog hat den Controller neu gestartet.'); this.wandle = undefined; this.start(this.rp); this.pegel(); return }
      this.stand = neu ? -Infinity : this.now()
      this.eingaenge()
      if (this.wandle !== undefined) this.messen()
      this.laufe()
      if (this.grund) return this.stop(this.grund)
      this.pegel()
    } catch (e) { this.stop(e instanceof RomHalt ? e.message : `Die Emulation ist gescheitert: ${(e as Error).message}`) }
  }
  private stop(text: string) { this.gelaufen = this.now(); this.zeilen.ende(); this.dead = true; this.error = text; this.io.log('[Simulation] ' + text) }
  private laufe() {
    const { core, uhr, rp } = this, ziel = uhr.nanos + (this.wach() ? STUECK_IRQ : STUECK)
    this.halt = false
    while (uhr.nanos < ziel && !this.halt) {
      if (core.waiting) {
        if (core.pendingInterrupts & core.enabledInterrupts || core.pendingSystick || core.pendingPendSV) { core.waiting = false; core.interruptsUpdated = true; continue }
        let bis = Math.min(ziel, uhr.nextAlarm ? uhr.nextAlarm.nanos : Infinity)
        if (this.pioAn) for (const s of this.sm) if (s.an && !s.ruht && s.t < bis) bis = s.t
        uhr.tick(Math.max(0, bis - uhr.nanos))
      } else {
        const pc: number = core.PC
        if (pc < 0x4000) this.bootrom(pc)
        else {
          let takte = 1
          this.imBefehl = true
          // Eingang war veraltet: Befehl zurücknehmen, die Schaltung aufholen lassen, dann wiederholen
          try { takte = core.executeInstruction() } catch (e) { this.imBefehl = false; if (e !== VERALTET) throw e; core.PC -= 2; return }
          this.imBefehl = false
          uhr.tick(takte * 1e9 / rp.clkSys)
        }
      }
      if (this.pioAn) this.pioLauf()
    }
  }
  /** Sprung ins Bootrom: Funktion hier ausrechnen und zurückkehren */
  private bootrom(pc: number) {
    const { core, uhr } = this, f = this.rom.get(pc & ~1)
    if (!f) throw new RomHalt(`Das Programm springt an die Adresse 0x${pc.toString(16)} im Bootrom. Dort liegt keine Funktion, die BoardLab nachbildet; oft ist das ein leerer Funktionszeiger.`)
    const d = f.f(this.welt), [takte, ns] = typeof d === 'number' ? [d, 0] : [d.takte, d.ns]
    core.PC = core.LR & ~1
    uhr.tick(takte * 1e9 / this.rp.clkSys + ns)
  }

  // ---------- Pins ----------
  private wach(): boolean { return this.pioAn || this.rp.gpio.some((g: any) => g.irqEnableMask) }
  poll(): void { if (!this.dead && this.wach()) this.eingaenge() }
  private eingaenge() {
    const vio = this.io.vio
    for (const g of this.rp.gpio) { const u = this.io.read(g.index) / vio, neu = u > HOCH ? true : u < TIEF ? false : g.rawInputValue; if (neu !== g.rawInputValue) g.setInputValue(neu) }
  }
  private eingang() {
    if (!this.imBefehl || this.now() - this.stand <= FRISCH) return
    if (this.stand === -Infinity) this.frueh = this.now() + EINSCHWINGEN
    throw VERALTET
  }
  private pegel() {
    if (!this.register) return
    this.register = false
    const vio = this.io.vio, rp = this.rp
    for (const g of rp.gpio) {
      const nr: number = g.index, fn: number = g.functionSelect, k = nr & 3
      let w: Wave | null = null
      if (fn === F_PWM) w = this.welle(nr, g)
      else if (fn === F_UART) w = k === 0 ? dc(vio) : null // Ruhepegel; die einzelnen Bits rechnet die Schaltung nicht mit
      else if (fn === F_SPI) w = k === 1 ? dc(vio) : k === 2 ? dc(rp.spi[nr >> 3 & 1].control0 & 0x40 ? vio : 0) : k === 3 ? dc(0) : null
      else if (fn !== F_I2C && fn !== NULL && g.outputEnable) w = dc(g.outputValue ? vio : 0)
      if (g.outputDisable) w = null
      const pull = w ? undefined : g.pullupEnabled ? g.pulldownEnabled ? undefined : 'up' as const : g.pulldownEnabled ? 'down' as const : undefined
      // Unbenutzte Pins und die serielle Schnittstelle ohne Anschluss auf der Platine sind keine Meldung wert
      if ((fn === NULL || fn === F_UART) && this.io.da && !this.io.da(nr)) continue
      if (fn !== NULL) this.usedPins.add(nr)
      const alt = this.aus.get(nr)
      if (alt ? alt.pull === pull && sameWave(alt.w, w) : !w && !pull) continue
      this.aus.set(nr, { w, pull }); this.offen.push({ nr, w, pull })
    }
  }

  // ---------- PWM ----------
  /** Das Signal entsteht aus den Registern, nicht aus einzelnen Flanken. Der Zähler läuft nur noch für Überlauf und Interrupts */
  private pwm() {
    const { pwm, dma } = this.rp
    for (const c of pwm.channels) {
      c.alarmA.enable = c.alarmB.enable = false; c.setA = c.setB = () => {}
      const schreib = c.writeRegister.bind(c), um = c.wrap.bind(c)
      c.writeRegister = (a: number, v: number) => {
        schreib(a, v)
        if (a === 4) c.updateEnable() // Im Paket läuft der Zähler sonst nach dem Setzen des Teilers von selbst los
        this.schnell(c); this.register = this.halt = true
      }
      c.wrap = () => { const neu = c.ccUpdated || c.topUpdated; um(); if (neu) this.register = this.halt = true }
      // Das Paket kann das gemeinsame Einschaltregister nur schreiben
      Object.defineProperty(c, 'en', { get: () => c.csr & 1, set: (an: unknown) => { c.writeRegister(0, an ? c.csr | 1 : c.csr & ~1) } })
    }
    const lies = pwm.readUint32.bind(pwm), schreib = pwm.writeUint32.bind(pwm)
    pwm.readUint32 = (a: number) => a === 0xa0 ? pwm.channels.reduce((s: number, c: any) => s | (c.csr & 1) << c.index, 0) : lies(a)
    pwm.writeUint32 = (a: number, v: number) => { schreib(a, v); if (a === 0xa8) for (const c of pwm.channels) this.schnell(c) }
    // Der Überlauf fordert genau eine DMA-Übertragung an, im Paket bleibt die Anforderung stehen
    const irq = pwm.channelInterrupt.bind(pwm); pwm.channelInterrupt = (i: number) => { irq(i); dma.clearDREQ(24 + i) }
  }
  private static teiler(c: any) { return (c.div >> 4 & 0xff || 256) + (c.div & 15) / 16 }
  /** Sehr schnelle Zähler ohne Interrupt nicht mitzählen: Neue Werte gelten dann sofort statt nach dem Überlauf */
  private schnell(c: any) {
    const kurz = (c.timer.top + 1) * RpKern.teiler(c) < 200 && !(this.rp.pwm.intEnable & 1 << c.index)
    c.alarmBottom.enable = !kurz; if (kurz) c.updateDoubleBuffered()
  }
  private welle(nr: number, g: any): Wave | null {
    const c = this.rp.pwm.channels[nr >> 1 & 7], b = !!(nr & 1), vio = this.io.vio, ov = g.outputOverride as number, oe = g.outputEnableOverride as number
    if (b && c.divMode) this.hinweis.note(`Der PWM-Block ${c.index} zählt Impulse an seinem Eingang. Das ist nur grob nachgebildet.`)
    if (oe === 2 || (oe === 0 && b && c.divMode) || (oe === 1 && !(b && c.divMode))) return null
    if (ov > 1) return dc(ov === 3 ? vio : 0)
    const top = c.timer.top as number, cc = (b ? c.alarmB : c.alarmA).target as number, um = !!(c.csr & (b ? 8 : 4)) !== (ov === 1)
    // Angehalten bleibt der Vergleich zwischen Zählerstand und Vergleichswert stehen
    if (!(c.csr & 1) || c.divMode) return dc((c.timer.counter < cc) !== um ? vio : 0)
    // Datenblatt 4.5.2.6: Periode = (TOP + 1) · (1 oder 2) · Teiler
    const mitte = !!(c.csr & 2), fk = this.rp.clkSys / RpKern.teiler(c), runde = (top + 1) * (mitte ? 2 : 1), f = fk / runde, hoch = Math.min(1, cc / (top + 1)), duty = um ? 1 - hoch : hoch
    if (duty <= 0 || duty >= 1) return dc(duty > 0 ? vio : 0)
    // An ist der Ausgang vom Zählerstand 0 bis zum Vergleichswert, phasenrichtig mittig um die 0. Der Zeitpunkt der 0 kommt aus dem letzten Eingriff
    // in den Zähler: Zugleich gestartete Blöcke stehen so genau zueinander, ein gesetzter Zählerstand (CTR, PH_ADV) verschiebt sie
    const z = c.timer, stand: number = z.baseValue, t0 = (this.vorher + z.baseNanos) / 1e9 - (mitte && stand > top ? stand + 1 : stand) / fk
    return { kind: 'pwm', v0: 0, v1: vio, f, duty, tr: Math.min(5e-9, 0.02 / f), t0: t0 + (um ? cc : mitte ? -cc : 0) / fk }
  }

  // ---------- PIO ----------
  /** Das Paket lässt die Zustandsmaschinen frei neben der simulierten Zeit laufen; hier folgen sie ihrem Teiler */
  private pio() {
    this.sm = []; this.pioAn = false
    for (const p of this.rp.pio) {
      const schreib = p.writeUint32.bind(p)
      p.run = () => {}
      // Nach einem Reset ist das Ausgaberegister leer, im Paket enthielte es 32 Nullen
      p.writeUint32 = (a: number, v: number) => { schreib(a, v); p.checkChangedPins(); if (a === 0) { this.pioAn = this.rp.pio.some((x: any) => !x.stopped); this.halt = true } }
      for (const m of p.machines) m.outputShiftCount = 32, this.sm.push({ m, an: false, t: 0, takte: 0, ruht: false })
    }
  }
  private pioLauf() {
    const jetzt = this.uhr.nanos, takt = 1e9 / this.rp.clkSys
    for (const s of this.sm) {
      const { m } = s
      if (!m.enabled) { s.an = false; continue }
      const zyklus = takt * ((m.clockDivInt || 65536) + m.clockDivFrac / 256)
      if (!s.an) { s.an = true; s.ruht = false; s.t = jetzt; s.takte = m.cycles }
      if (s.ruht) { if (m.waiting) continue; s.ruht = false; s.t = jetzt }
      // Höchstens so viele Befehle am Stück: Nach einer langen Pause (Flash löschen) holt die Maschine nicht alles auf einmal nach
      for (let n = 0; s.t <= jetzt + 1e-6 && n < 10_000 && !(this.halt && n > 64); n++) {
        if (m.cycles !== s.takte) { s.t += (m.cycles - s.takte) * zyklus; s.takte = m.cycles; continue } // Wartezeit aus einem Ereignis von außen
        if (m.waiting) { m.checkWait(); s.t += zyklus; if (m.waiting) { s.ruht = true; break } continue }
        m.step(); m.pio.checkChangedPins()
        s.t += Math.max(1, m.cycles - s.takte) * zyklus; s.takte = m.cycles
      }
    }
  }

  // ---------- Analogwandler ----------
  private messen() {
    const k = this.wandle!; this.wandle = undefined
    let u = 0
    if (k < 4) { this.usedPins.add(26 + k); u = this.io.read(26 + k) } else if (k === 4) u = FUEHLER
    const wert = Math.max(0, Math.min(4095, Math.floor(u / this.io.vio * 4096)))
    this.nach(2000, () => this.rp.adc.completeADCRead(wert, false)) // 96 Takte bei 48 MHz
  }

  // ---------- Serielle Schnittstellen und USB ----------
  private empfang: number[][] = []
  private seriell() {
    const { rp, uhr } = this
    rp.uart.forEach((u: any, i: number) => {
      let ende = 0
      const dauer = () => { const l = u.lineCtrlRegister; return (1 + u.wordLength + (l & 2 ? 1 : 0) + (l & 8 ? 2 : 1)) * 1e9 / (u.baudRate > 0 && Number.isFinite(u.baudRate) ? u.baudRate : 115200) }
      u.onByte = (b: number) => { this.zeilen.out(`Serial${i + 1}`, String.fromCharCode(b)); this.io.busse?.uart?.(i, b, this.time); ende = Math.max(ende, uhr.nanos) + dauer() }
      // Das Paket sendet ohne Zeitverbrauch; hier füllt sich der Puffer wie im Chip
      Object.defineProperty(u, 'flags', { get: () => { const n = Math.ceil(Math.max(0, ende - uhr.nanos) / dauer() - 1e-6), voll = u.fifosEnabled ? 32 : 1; return (u.rxFIFO.full ? 0x40 : 0) | (u.rxFIFO.empty ? 0x10 : 0) | (n <= 1 ? 0x80 : 0) | (n > 0 ? 8 : 0) | (n > voll ? 0x20 : 0) } })
      if (this.empfang[i]?.length) this.nachschub(i)
    })
    this.cdc = new USBCDC(rp.usbCtrl)
    this.cdc.onDeviceConnected = () => this.hinweis.note('Die USB-Schnittstelle verhält sich so, als wäre ein Rechner angesteckt, der mitliest.')
    this.cdc.onSerialData = (b: Uint8Array) => this.zeilen.out('Serial', String.fromCharCode(...b))
  }
  empfange(port: number, bytes: Uint8Array): void {
    if (port === 0 && (this.cdc as any)?.initialized) { for (const b of bytes.subarray(0, 512)) this.cdc.sendSerialByte(b); return }
    const l = this.empfang[port] ??= [], leer = !l.length; l.push(...bytes.subarray(0, 4096)); if (leer) this.nachschub(port)
  }
  private nachschub(port: number) {
    const u = this.rp.uart[port], baud = u?.baudRate; if (!u) return
    this.nach(10e9 / (baud > 0 && Number.isFinite(baud) ? baud : 115200), () => { const l = this.empfang[port]; if (!l?.length) return; if (u.enabled && u.rxEnabled && !u.rxFIFO.full) u.feedByte(l.shift()!); if (l.length) this.nachschub(port) })
  }

  // ---------- SPI und I²C ----------
  private busse() {
    const { rp } = this
    rp.spi.forEach((s: any, i: number) => {
      s.onTransmit = (v: number) => {
        const zwei = s.dataBits > 8, a = zwei ? this.io.busse?.spi?.(i, v >> 8) : undefined, b = this.io.busse?.spi?.(i, v & 0xff)
        if (b === undefined) this.hinweis.note('Über SPI sendet das Programm, aber der Baustein dahinter ist nicht nachgebildet: Es liest dort immer 255.')
        const zurueck = zwei ? (a ?? 0xff) << 8 | (b ?? 0xff) : b ?? 0xff
        this.nach(Math.max(8, s.dataBits * 1e9 / (s.clockFrequency || 1e6)), () => s.completeTransmit(zurueck & (1 << s.dataBits) - 1))
      }
    })
    rp.i2c.forEach((c: any, i: number) => {
      const nach = (n: number, f: () => void) => this.nach(n * Math.max(16, c.sclLowPeriod + c.sclHighPeriod) * 1e9 / rp.clkSys, f)
      let ziel: ReturnType<NonNullable<NonNullable<FwIO['busse']>['i2c']>>
      c.onStart = () => nach(1, () => c.completeStart())
      c.onStop = () => { ziel?.stop(); ziel = undefined; nach(1, () => c.completeStop()) }
      c.onConnect = (adr: number, lesen: number) => {
        const bus = this.io.busse?.i2c?.(i), ack = bus?.start(adr, !!lesen) ?? false
        ziel = ack ? bus : undefined
        if (!ack) this.hinweis.note(`Unter der I²C-Adresse 0x${adr.toString(16).padStart(2, '0')} antwortet niemand: Der Baustein ist nicht nachgebildet oder nicht auf der Platine.`)
        nach(9, () => c.completeConnect(ack))
      }
      c.onWriteByte = (b: number) => { const ack = ziel?.write(b) ?? false; nach(9, () => c.completeWrite(ack)) }
      c.onReadByte = (ack: boolean) => { const b = ziel?.read(ack) ?? 0xff; nach(9, () => c.completeRead(b)) }
    })
  }
}
