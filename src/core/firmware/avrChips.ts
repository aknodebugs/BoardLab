// Tabellen der AVR-Controller: Speichergrößen, Register, Interruptnummern, PWM-Ausgänge und die Pin-Nummern der Arduino-Umgebung.
// Daraus baut avr.ts den Rechenkern; gpio.ts und target.ts lesen hier nach, welche Arduino-Nummer ein Anschluss wie „PB7" trägt.
//
// Quellen: Datenblätter von Microchip (ATmega48A/PA/88A/PA/168A/PA/328/P, ATmega640/1280/1281/2560/2561, ATmega16U4/32U4,
// ATtiny25/45/85), jeweils Kapitel „Register Summary", „Interrupts", „I/O-Ports", „ADC"; Pin-Nummern: Arduino-Referenz
// „PinMapping" für Uno/Nano, Mega 2560 und Leonardo. Adressen im Datenspeicher (I/O-Adresse + 0x20).

export type AvrChip = 'atmega328p' | 'atmega2560' | 'atmega32u4' | 'attiny85'

/** Ausgang eines Timers: Port und Bit, z. B. „D6" */
export interface AvrTimerTab {
  /** Nummer des Timers */
  n: number
  bits: 8 | 16
  /** Adressen; OCRC und ICR fehlen bei 8 Bit */
  a: number; b: number; c?: number; tcnt: number; ocra: number; ocrb: number; ocrc?: number; icr?: number; tifr: number; timsk: number
  /** Interruptnummern: Überlauf, Vergleich A, B, C */
  irq: [ovf: number, a: number, b: number, c?: number]
  /** Bits in TIFR und TIMSK: Überlauf, A, B, C */
  bit: [number, number, number, number]
  /** Vorteiler nach Art von Timer 2 (mit 32 und 128) */
  t2?: boolean
  out: [a?: string, b?: string, c?: string]
  /** Zählereingang T0, T1 … */
  ext?: string
}
export interface AvrExtInt { pin: string; index: number; eicr: number; isc: number; eimsk: number; eifr: number; irq: number }
export interface AvrPinChange { port: string; pcie: number; pcicr: number; pcifr: number; pcmsk: number; irq: number; mask: number; offset: number }
/** Eingang des Analogwandlers: Pin, feste Spannung oder der Temperaturfühler im Chip */
export type AvrMux = string | number | 'temp'
export type AvrRef = 'avcc' | 'aref' | 1.1 | 2.56

export interface AvrChipTab {
  id: AvrChip; name: string
  flash: number; ram: number; /** erste RAM-Adresse */ ramAb: number; eeprom: number
  /** Wörter je Eintrag der Interrupttabelle, Zahl der Einträge */
  vek: 1 | 2; vektoren: number
  /** Adresse von PINx; DDRx und PORTx folgen darauf */
  ports: Record<string, number>
  ext: AvrExtInt[]; pcint: AvrPinChange[]
  timer: AvrTimerTab[]
  /** UCSRnA; die übrigen Register folgen im festen Abstand. irq: Empfang, Datenregister leer, Senden fertig */
  uart: { name: string; reg: number; irq: [number, number, number]; tx: string; rx: string }[]
  spi?: { irq: number; pins: [sck: string, mosi: string, miso: string] }
  twi?: { irq: number; pins: [sda: string, scl: string] }
  adc: { mux: number; adcsra: number; adcsrb: number; adcl: number; didr: number; irq: number; /** Bit in ADCSRB für die oberen Kanäle */ mux5?: number; maske: number; kanal: Record<number, AvrMux>; ref: (admux: number) => AvrRef | undefined }
  ee: { eecr: number; eedr: number; eearl: number; eearh: number; irq: number }
  wdt: { csr: number; irq: number }
  clkpr: number; smcr: { adr: number; se: number; sm: (v: number) => 'idle' | 'aus' }
  pll?: number
  /** Arduino-Nummer → Pin. Ein Pin kann zweimal vorkommen (Leonardo: A6 = D4), dann gilt die erste Nummer */
  nr: string[]
  /** A0, A1 … → Arduino-Nummer */
  analog: number[]
  /** Pins mit analogWrite() und die Grundfrequenz der Arduino-Umgebung bei 16 MHz (tiny85: 8 MHz) */
  pwm: Record<number, number>
  led?: number
  /** Anzeige-LEDs der Arduino-Platine, die ihr Kern von sich aus schaltet */
  neben?: string[]
  /** Takt, wenn weder Quarz noch Modul ihn verraten: interner Oszillator laut Datenblatt */
  intern: number
}

const NORM: [number, number, number, number] = [1, 2, 4, 8]
const t8 = (n: number, basis: number, irq: [number, number, number], out: [string?, string?], ext?: string): AvrTimerTab => ({ n, bits: 8, a: basis, b: basis + 1, tcnt: basis + 2, ocra: basis + 3, ocrb: basis + 4, tifr: 0x35 + n, timsk: 0x6e + n, irq, bit: NORM, out, ...(n === 2 ? { t2: true } : {}), ...(ext ? { ext } : {}) })
const t16 = (n: number, basis: number, irq: [number, number, number, number?], out: [string?, string?, string?], ext?: string): AvrTimerTab => ({ n, bits: 16, a: basis, b: basis + 1, c: basis + 2, tcnt: basis + 4, icr: basis + 6, ocra: basis + 8, ocrb: basis + 10, ...(irq[3] !== undefined ? { ocrc: basis + 12 } : {}), tifr: 0x35 + n, timsk: 0x6e + n, irq, bit: NORM, out, ...(ext ? { ext } : {}) })
const int = (pin: string, index: number, irq: number): AvrExtInt => ({ pin, index, eicr: index < 4 ? 0x69 : 0x6a, isc: (index % 4) * 2, eimsk: 0x3d, eifr: 0x3c, irq })
const pc = (port: string, pcie: number, irq: number, mask = 0xff, offset = 0): AvrPinChange => ({ port, pcie, pcicr: 0x68, pcifr: 0x3b, pcmsk: 0x6b + pcie, irq, mask, offset })
const einzeln = (von: number, pins: string[]): Record<number, AvrMux> => Object.fromEntries(pins.map((p, i) => [von + i, p]))
const p8 = (port: string) => Array.from({ length: 8 }, (_, i) => port + i)
const range = (from: number, n: number) => Array.from({ length: n }, (_, k) => from + k)
const MEGA_ADC = { mux: 0x7c, adcsra: 0x7a, adcsrb: 0x7b, adcl: 0x78, didr: 0x7e }
const MEGA_EE = { eecr: 0x3f, eedr: 0x40, eearl: 0x41, eearh: 0x42 }
/** Ruhezustand: SM2:0 = 000 Leerlauf, 001 ADC-Pause; alles andere hält den Haupttakt an */
const MEGA_SM = { adr: 0x53, se: 1, sm: (v: number) => (v >> 1 & 7) < 2 ? 'idle' as const : 'aus' as const }

export const AVR_CHIPS: Record<AvrChip, AvrChipTab> = {
  atmega328p: {
    id: 'atmega328p', name: 'ATmega328P', flash: 32768, ram: 2048, ramAb: 0x100, eeprom: 1024, vek: 2, vektoren: 26,
    ports: { B: 0x23, C: 0x26, D: 0x29 },
    ext: [int('D2', 0, 1), int('D3', 1, 2)], pcint: [pc('B', 0, 3), pc('C', 1, 4), pc('D', 2, 5)],
    timer: [t8(0, 0x44, [16, 14, 15], ['D6', 'D5'], 'D4'), t16(1, 0x80, [13, 11, 12], ['B1', 'B2'], 'D5'), t8(2, 0xb0, [9, 7, 8], ['B3', 'D3'])],
    uart: [{ name: 'Serial', reg: 0xc0, irq: [18, 19, 20], tx: 'D1', rx: 'D0' }],
    spi: { irq: 17, pins: ['B5', 'B3', 'B4'] }, twi: { irq: 24, pins: ['C4', 'C5'] },
    adc: { ...MEGA_ADC, irq: 21, maske: 0x0f, kanal: { ...einzeln(0, ['C0', 'C1', 'C2', 'C3', 'C4', 'C5', 'ADC6', 'ADC7']), 8: 'temp', 14: 1.1, 15: 0 }, ref: m => (['aref', 'avcc', undefined, 1.1] as const)[m >> 6 & 3] },
    ee: { ...MEGA_EE, irq: 22 }, wdt: { csr: 0x60, irq: 6 }, clkpr: 0x61, smcr: MEGA_SM,
    nr: [...p8('D'), 'B0', 'B1', 'B2', 'B3', 'B4', 'B5', 'C0', 'C1', 'C2', 'C3', 'C4', 'C5', 'ADC6', 'ADC7'], analog: range(14, 8),
    pwm: { 3: 490, 5: 980, 6: 980, 9: 490, 10: 490, 11: 490 }, led: 13, intern: 8e6
  },
  atmega2560: {
    id: 'atmega2560', name: 'ATmega2560', flash: 262144, ram: 8192, ramAb: 0x200, eeprom: 4096, vek: 2, vektoren: 57,
    ports: { A: 0x20, B: 0x23, C: 0x26, D: 0x29, E: 0x2c, F: 0x2f, G: 0x32, H: 0x100, J: 0x103, K: 0x106, L: 0x109 },
    ext: [int('D0', 0, 1), int('D1', 1, 2), int('D2', 2, 3), int('D3', 3, 4), int('E4', 4, 5), int('E5', 5, 6), int('E6', 6, 7), int('E7', 7, 8)],
    pcint: [pc('B', 0, 9), pc('E', 1, 10, 0x01), pc('J', 1, 10, 0x7f, 1), pc('K', 2, 11)],
    timer: [t8(0, 0x44, [23, 21, 22], ['B7', 'G5'], 'D7'), t16(1, 0x80, [20, 17, 18, 19], ['B5', 'B6', 'B7'], 'D6'), t8(2, 0xb0, [15, 13, 14], ['B4', 'H6']),
      t16(3, 0x90, [35, 32, 33, 34], ['E3', 'E4', 'E5'], 'E6'), t16(4, 0xa0, [45, 42, 43, 44], ['H3', 'H4', 'H5'], 'H7'), t16(5, 0x120, [50, 47, 48, 49], ['L3', 'L4', 'L5'], 'L2')],
    uart: [{ name: 'Serial', reg: 0xc0, irq: [25, 26, 27], tx: 'E1', rx: 'E0' }, { name: 'Serial1', reg: 0xc8, irq: [36, 37, 38], tx: 'D3', rx: 'D2' }, { name: 'Serial2', reg: 0xd0, irq: [51, 52, 53], tx: 'H1', rx: 'H0' }, { name: 'Serial3', reg: 0x130, irq: [54, 55, 56], tx: 'J1', rx: 'J0' }],
    spi: { irq: 24, pins: ['B1', 'B2', 'B3'] }, twi: { irq: 39, pins: ['D1', 'D0'] },
    adc: { ...MEGA_ADC, irq: 29, mux5: 0x08, maske: 0x3f, kanal: { ...einzeln(0, p8('F')), ...einzeln(0x20, p8('K')), 0x1e: 1.1, 0x1f: 0 }, ref: m => (['aref', 'avcc', 1.1, 2.56] as const)[m >> 6 & 3] },
    ee: { ...MEGA_EE, irq: 30 }, wdt: { csr: 0x60, irq: 12 }, clkpr: 0x61, smcr: MEGA_SM,
    nr: ['E0', 'E1', 'E4', 'E5', 'G5', 'E3', 'H3', 'H4', 'H5', 'H6', 'B4', 'B5', 'B6', 'B7', 'J1', 'J0', 'H1', 'H0', 'D3', 'D2', 'D1', 'D0', ...p8('A'), ...p8('C').reverse(), 'D7', 'G2', 'G1', 'G0', ...p8('L').reverse(), 'B3', 'B2', 'B1', 'B0', ...p8('F'), ...p8('K')],
    analog: range(54, 16), pwm: { 2: 490, 3: 490, 4: 980, 5: 490, 6: 490, 7: 490, 8: 490, 9: 490, 10: 490, 11: 490, 12: 490, 13: 980, 44: 490, 45: 490, 46: 490 }, led: 13, intern: 8e6
  },
  atmega32u4: {
    id: 'atmega32u4', name: 'ATmega32U4', flash: 32768, ram: 2560, ramAb: 0x100, eeprom: 1024, vek: 2, vektoren: 43,
    ports: { B: 0x23, C: 0x26, D: 0x29, E: 0x2c, F: 0x2f },
    ext: [int('D0', 0, 1), int('D1', 1, 2), int('D2', 2, 3), int('D3', 3, 4), int('E6', 6, 7)], pcint: [pc('B', 0, 9)],
    timer: [t8(0, 0x44, [23, 21, 22], ['B7', 'D0'], 'D7'), t16(1, 0x80, [20, 17, 18, 19], ['B5', 'B6', 'B7'], 'D6'), t16(3, 0x90, [35, 32, 33, 34], ['C6'])],
    uart: [{ name: 'Serial1', reg: 0xc8, irq: [25, 26, 27], tx: 'D3', rx: 'D2' }],
    spi: { irq: 24, pins: ['B1', 'B2', 'B3'] }, twi: { irq: 36, pins: ['D1', 'D0'] },
    adc: { ...MEGA_ADC, irq: 29, mux5: 0x20, maske: 0x3f, kanal: { 0: 'F0', 1: 'F1', 4: 'F4', 5: 'F5', 6: 'F6', 7: 'F7', 0x1e: 1.1, 0x1f: 0, 0x20: 'D4', 0x21: 'D6', 0x22: 'D7', 0x23: 'B4', 0x24: 'B5', 0x25: 'B6', 0x27: 'temp' }, ref: m => (['aref', 'avcc', undefined, 2.56] as const)[m >> 6 & 3] },
    ee: { ...MEGA_EE, irq: 30 }, wdt: { csr: 0x60, irq: 12 }, clkpr: 0x61, smcr: MEGA_SM, pll: 0x49,
    nr: ['D2', 'D3', 'D1', 'D0', 'D4', 'C6', 'D7', 'E6', 'B4', 'B5', 'B6', 'B7', 'D6', 'C7', 'B3', 'B1', 'B2', 'B0', 'F7', 'F6', 'F5', 'F4', 'F1', 'F0', 'D4', 'D7', 'B4', 'B5', 'B6', 'D6', 'D5'],
    analog: range(18, 12), pwm: { 3: 980, 5: 490, 6: 490, 9: 490, 10: 490, 11: 980, 13: 490 }, led: 13, neben: ['D5', 'B0'], intern: 8e6
  },
  attiny85: {
    id: 'attiny85', name: 'ATtiny85', flash: 8192, ram: 512, ramAb: 0x60, eeprom: 512, vek: 1, vektoren: 15,
    ports: { B: 0x36 },
    ext: [{ pin: 'B2', index: 6, eicr: 0x55, isc: 0, eimsk: 0x5b, eifr: 0x5a, irq: 1 }],
    pcint: [{ port: 'B', pcie: 5, pcicr: 0x5b, pcifr: 0x5a, pcmsk: 0x35, irq: 2, mask: 0x3f, offset: 0 }],
    timer: [{ n: 0, bits: 8, a: 0x4a, b: 0x53, tcnt: 0x52, ocra: 0x49, ocrb: 0x48, tifr: 0x58, timsk: 0x59, irq: [5, 10, 11], bit: [2, 16, 8, 0], out: ['B0', 'B1'], ext: 'B2' }],
    uart: [],
    adc: { mux: 0x27, adcsra: 0x26, adcsrb: 0x23, adcl: 0x24, didr: 0x34, irq: 8, maske: 0x0f, kanal: { 0: 'B5', 1: 'B2', 2: 'B4', 3: 'B3', 12: 1.1, 13: 0, 15: 'temp' }, ref: m => (['avcc', 'aref', 1.1, undefined, 'avcc', 'aref', 2.56, 2.56] as const)[(m >> 6 & 3) | (m & 0x10 ? 4 : 0)] },
    ee: { eecr: 0x3c, eedr: 0x3d, eearl: 0x3e, eearh: 0x3f, irq: 6 }, wdt: { csr: 0x41, irq: 12 }, clkpr: 0x46,
    smcr: { adr: 0x55, se: 0x20, sm: v => (v >> 3 & 3) < 2 ? 'idle' : 'aus' }, pll: 0x47,
    nr: ['B0', 'B1', 'B2', 'B3', 'B4', 'B5'], analog: [5, 2, 4, 3], pwm: { 0: 490, 1: 490, 4: 490 }, intern: 8e6
  }
}

/** Nummer eines Anschlusses wie „PB7" auf diesem Chip: die der Arduino-Umgebung; hat sie keine vergeben, eine eigene ab 128 (Name „PE2") */
export function avrNr(chip: AvrChip, port: string, bit: number): number | undefined {
  const c = AVR_CHIPS[chip]; if (!(port in c.ports) || bit > 7) return undefined
  const n = c.nr.indexOf(port + bit)
  return n >= 0 ? n : 128 + 16 * (port.charCodeAt(0) - 65) + bit
}
/** Port und Bit zu einer Nummer (Umkehrung von avrNr) */
export function avrPin(chip: AvrChip, nr: number): string | undefined {
  return nr >= 128 ? String.fromCharCode(65 + (nr - 128 >> 4)) + (nr - 128 & 15) : AVR_CHIPS[chip].nr[nr]
}
/** Chip aus Bauteilname oder Modulbezeichnung; nur, was der Rechenkern wirklich kennt */
export function avrChipOf(text: string): AvrChip | undefined {
  const s = text.toUpperCase()
  if (/ATMEGA2560|MEGA[ _-]?2560|ARDUINO[ _-]?MEGA/.test(s)) return 'atmega2560'
  if (/ATMEGA32U4|LEONARDO|PRO[ _-]?MICRO|ARDUINO[ _-]?MICRO/.test(s)) return 'atmega32u4'
  if (/ATTINY85/.test(s)) return 'attiny85'
  if (/ATMEGA328(?!PB)|ARDUINO[ _-]?(UNO|NANO|PRO)(?!.*(EVERY|33|ESP|RP|R4|WIFI))/.test(s)) return 'atmega328p'
  return undefined
}
