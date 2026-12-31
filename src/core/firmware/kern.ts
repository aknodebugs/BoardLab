// Gemeinsame Schnittstelle aller Controller-Kerne. cosim.ts kennt nur sie: Der Übersetzer für Arduino-Quelltext (runtime.ts), die
// AVR-Emulation (avr.ts) und die RP2040-Emulation (rp2040.ts) treiben und lesen dieselben Pins, mit derselben Uhr.
//
// Ablauf: Die Schaltung ruft resume(t) auf, sobald ihre Zeit due erreicht hat. Der Kern läuft dann voraus, bis er einen Pin ändert, eine
// Spannung lesen will oder sein Zeitstück zu Ende ist, und nennt in due den Zeitpunkt dafür. Eine Endlosschleife im Programm verbraucht
// deshalb nur simulierte Zeit; anhalten kann die Rechnung jederzeit zwischen zwei Zeitstücken.
import type { Wave } from '../circuit/sim'
import type { AvrChip } from './avrChips'
import { fromBytes } from './lexer'
import type { Target } from './target'

/** Was ein Kern von außen bekommt. Mehr Zugriff hat ein Programm nicht: keine Dateien, kein Netz, keine Oberfläche */
export interface FwIO {
  vio: number
  /** Controller, auf dem das Programm läuft (Breite von int, Auflösung von analogRead …); ohne Angabe ESP32. */
  target?: Target
  /** Pin treiben (wave) oder hochohmig schalten (null); pull: interner Pull-Widerstand. */
  drive(gpio: number, wave: Wave | null, pull?: 'up' | 'down'): void
  /** Spannung am Pin in Volt (aktueller Stand der Schaltung). */
  read(gpio: number): number
  log(text: string): void
  /** Führt der Pin auf der Platine irgendwohin? Ohne Angabe ja */
  da?(gpio: number): boolean
  /** Bausteine an den Bussen; fehlt ein Bus, antwortet dort niemand */
  busse?: Busse
}

/** Nachgebildete Bausteine hinter I²C, SPI und den seriellen Leitungen. Nummer = Schnittstelle des Controllers (0, 1 …) */
export interface Busse {
  i2c?(port: number): I2cBus | undefined
  /** Ein Byte in beide Richtungen; undefined = niemand antwortet */
  spi?(port: number, out: number): number | undefined
  /** Gesendetes Byte; t in Sekunden */
  uart?(port: number, byte: number, t: number): void
}
export interface I2cBus {
  /** Startbedingung mit Adresse (7 Bit); true = Baustein antwortet */
  start(adresse: number, lesen: boolean): boolean
  write(byte: number): boolean
  read(ack: boolean): number
  stop(): void
}

export type KernArt = 'quelltext' | 'avr' | 'rp2040'
export interface Kern {
  readonly art: KernArt
  /** Läuft nicht mehr: zu Ende, angehalten oder gar nicht erst gestartet (error sagt, warum) */
  dead: boolean
  error: string
  /** Pins, die das Programm benutzt hat, mit den Nummern der Platine */
  usedPins: Set<number>
  /** Eingänge, bei denen sich das nicht entscheiden lässt: Ein Binärprogramm liest acht Pins auf einmal */
  maybePins?: Set<number>
  /** Bis hierher ist das Programm gelaufen (s) */
  readonly time: number
  /** Nächster Zeitpunkt, an dem der Kern etwas zu tun hat (s) */
  readonly due: number
  /** Weiterlaufen lassen; simTime: Stand der Schaltung in s */
  resume(simTime?: number): void
  /** Nach jedem Rechenschritt der Schaltung: Flanken an Pins mit Interrupt */
  poll(simTime: number): void
  /** Zeichen an eine serielle Schnittstelle schicken (0 = die erste) */
  empfange?(port: number, bytes: Uint8Array): void
}

/** Fertig übersetztes Programm für einen AVR */
export interface AvrProgramm { art: 'avr'; chip: AvrChip; /** Takt in Hz */ takt: number; flash: Uint8Array; eeprom?: Uint8Array }
/** Fertig übersetztes Programm für den RP2040: Inhalt des Flash-Speichers ab 0x10000000 */
export interface RpProgramm { art: 'rp2040'; flash: Uint8Array; /** Programm für den Arbeitsspeicher statt für den Flash */ ram?: { adr: number; bytes: Uint8Array }[]; start?: number }
/** Was sich rechnen lässt: Quelltext (auch als bloßer Text) oder ein fertiges Programm */
export type Programm = string | AvrProgramm | RpProgramm

/** Womit das Programm läuft, in Worten für Oberfläche und Bericht */
export const kernName = (p: Programm) => typeof p === 'string' ? 'eingebauter Übersetzer' : p.art === 'avr' ? 'AVR-Emulation, taktgenau' : 'RP2040-Emulation'

/** Serielle Ausgabe zeilenweise weitergeben, wie sie der Serielle Monitor zeigt */
export class Zeilen {
  private text = new Map<string, string>()
  constructor(private readonly log: (s: string) => void) {}
  out(port: string, s: string): void {
    let t = (this.text.get(port) ?? '') + s, k: number
    while ((k = t.indexOf('\n')) >= 0) { this.line(port, t.slice(0, k)); t = t.slice(k + 1) }
    while (t.length > 1000) { this.line(port, t.slice(0, 1000)); t = t.slice(1000) }
    this.text.set(port, t)
  }
  private line(port: string, s: string) { this.log((port === 'Serial' ? '' : `[${port}] `) + fromBytes(s.replace(/\r$/, ''))) }
  /** Angefangene Zeilen ausgeben */
  ende(): void { for (const [p, t] of this.text) if (t) this.line(p, t); this.text.clear() }
}
/** Hinweise des Kerns: jeder nur einmal, höchstens 50 */
export class Hinweise {
  private seen = new Set<string>()
  constructor(private readonly log: (s: string) => void) {}
  note(s: string): void { if (this.seen.size < 50 && !this.seen.has(s)) { this.seen.add(s); this.log('[Simulation] ' + s) } }
}
