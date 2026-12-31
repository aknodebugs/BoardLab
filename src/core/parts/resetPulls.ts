// Was ein Controller an seinen Anschlüssen tut, solange keine Firmware läuft: hochohmig, oder ein eigener Widerstand zieht nach oben oder unten. Gegen ihn muss sich ein
// Ableitwiderstand am Gate durchsetzen. Hier steht nur, was im Datenblatt nachgelesen ist; jeder andere Anschluss gilt als unbekannt und damit als „nicht geprüft".
import type { Footprint } from '../model'
import { espChip, espText, type EspChip } from './mcuPins'
import { gelesen, UNREAD } from './origin'

/** to fehlt: hochohmig, nur der Leckstrom zählt. ohm: kleinster und größter Wert des eigenen Widerstands (Ω) */
export interface PinRest { to?: 'L' | 'H'; ohm: [number, number]; src: string }
const les = (doc: string, place: string) => gelesen(doc, place, '2026-12-31')
/** Leckstrom eines hochohmigen Eingangs (A, Richtwert; RP2040 nennt höchstens 1 µA), als Widerstand an 3,3 V gerechnet */
export const LEAK_OHM: [number, number] = [3.3e6, 3.3e6]
/** Kleinster interner Pull-up, mit dem an einem unbekannten Anschluss zu rechnen ist (Ω): 25 kΩ sind der kleinste Wert in den gelesenen Datenblättern */
export const WORST_OHM = 25e3

// ---------------------------------------------------------------- STM32: Portpins hochohmig, nur die Anschlüsse der Programmierschnittstelle ziehen
const SWD = 'im Reset PA13 mit Pull-up, PA14 mit Pull-down', JTAG = 'im Reset PA13, PA15 und PB4 mit Pull-up, PA14 mit Pull-down', FREE = 'übrige Portpins hochohmig'
interface StmRow { re: RegExp; jtag: boolean; ohm: [number, number]; src: string }
const STM: StmRow[] = [
  { re: /STM32G431/, jtag: true, ohm: [25e3, 55e3], src: les('ST DS12589 Rev 6', `S. 50, 60 und 111: ${JTAG} (25 bis 55 kΩ), ${FREE}`) }, { re: /STM32L432/, jtag: true, ohm: [25e3, 55e3], src: les('ST DS11451 Rev 4', `S. 51, 54 und 107: ${JTAG} (25 bis 55 kΩ), ${FREE}`) },
  { re: /STM32F10[1235]/, jtag: true, ohm: [30e3, 50e3], src: les('ST RM0008 Rev 21, DS5319 Rev 20', `Kap. 9.1.1 und S. 61: ${JTAG} (30 bis 50 kΩ), ${FREE}`) }, { re: /STM32G031/, jtag: false, ohm: [25e3, 55e3], src: les('ST DS12992 Rev 4', `S. 35, 39 und 71: ${SWD} (25 bis 55 kΩ), ${FREE}`) },
  { re: /STM32F030/, jtag: false, ohm: [25e3, 55e3], src: les('ST DS9773 Rev 5', `S. 28, 33 und 62: ${SWD} (25 bis 55 kΩ), ${FREE}`) }
]
/** Nur „alle Anschlüsse hochohmig, wenn nichts anderes dasteht" ist gelesen, die Programmieranschlüsse nicht */
const STM_FREE: [RegExp, string][] = [[/STM32F411/, les('ST DS10314 Rev 8', `S. 39: ${FREE}`)], [/STM32F40[57]/, les('ST DS8626 Rev 12', `S. 50: ${FREE}`)], [/STM32H74[23]/, les('ST DS12110 Rev 11', `S. 63: ${FREE}`)]]

// ---------------------------------------------------------------- Espressif: Spalten „At Reset" und „After Reset", zusammengefasst. Genannt sind 45 kΩ ohne Grenzen, gerechnet wird mit ±1/3 (Richtwert)
const ESP_OHM: [number, number] = [30e3, 60e3]
interface EspRow { up: number[]; down: number[]; /** Pull-up der USB-Schnittstelle, Wert nicht genannt */ usb?: number[]; names: Record<string, number>; last: number; src: string }
const span = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i), PLACE = 'Spalten „At Reset" und „After Reset"; interner Widerstand 45 kΩ'
const ESP: Partial<Record<EspChip, EspRow>> = {
  esp32: { up: [0, 1, 3, ...span(5, 11), 14, 15], down: [2, 4, 12, 13], names: { MTMS: 14, MTDI: 12, MTCK: 13, MTDO: 15, TXD: 1, RXD: 3 }, last: 39, src: les('Espressif ESP32 Datasheet v5.3', `S. 69, Tab. „IO_MUX", ${PLACE} (S. 52)`) },
  esp32s3: { up: [0, ...span(26, 32), 43, 44], down: [45, 46], usb: [20], names: { TXD: 43, RXD: 44, MTCK: 39, MTDO: 40, MTDI: 41, MTMS: 42 }, last: 48, src: les('Espressif ESP32-S3 Datasheet v2.2', `S. 16/17, ${PLACE} (S. 65)`) },
  esp32s2: { up: [0, ...span(26, 32), 43, 44], down: [45, 46], names: { TXD: 43, RXD: 44, MTCK: 39, MTDO: 40, MTDI: 41, MTMS: 42 }, last: 46, src: les('Espressif ESP32-S2 Datasheet v1.9', `S. 13/14, ${PLACE} (S. 49)`) },
  esp32c3: { up: [9, ...span(12, 17), 20, 21], down: [], usb: [19], names: { TXD: 21, RXD: 20, MTMS: 4, MTDI: 5, MTCK: 6, MTDO: 7 }, last: 21, src: les('Espressif ESP32-C3 Datasheet v2.5', `S. 16/17, ${PLACE} (S. 56)`) },
  esp32c6: { up: [6, 9, 16, 17, ...span(18, 23), ...span(24, 30)], down: [], usb: [13], names: { TXD: 16, RXD: 17, MTMS: 4, MTDI: 5, MTCK: 6, MTDO: 7 }, last: 30, src: les('Espressif ESP32-C6 Datasheet v1.6', `S. 16 bis 18, ${PLACE} (S. 65)`) }
}
const portNo = (pin: string, names: Record<string, number> = {}): number | undefined => { for (const t of pin.toUpperCase().split(/[^A-Z0-9]+/)) { const m = /^(?:GPIO|GP|IO)(\d+)$/.exec(t), k = /^U?0?(TXD|RXD)0?$/.exec(t)?.[1] ?? t; if (m) return +m[1]; if (k in names) return names[k] } return undefined }

const RP = les('Raspberry Pi RP2040 Datasheet', 'Tab. 346 „GPIO0… GPIO29 Registers": PDE im Reset gesetzt; Tab. 646: 50 bis 80 kΩ')
const AVR = les('Microchip ATmega48A…328P (DS40002061B)', 'S. 4 und 59: Portpins im Reset hochohmig')
/** Ruhezustand eines Portpins ohne laufende Firmware; undefined = nicht hinterlegt */
export function pinRest(f: Footprint, pin: string): PinRest | undefined {
  const t = espText(f), chip = espChip(f), r = pin.toUpperCase()
  if (chip) { const row = ESP[chip], n = row && portNo(r, row.names); if (!row || n === undefined || n > row.last || row.usb?.includes(n)) return undefined; return { ...(row.up.includes(n) ? { to: 'H' as const, ohm: ESP_OHM } : row.down.includes(n) ? { to: 'L' as const, ohm: ESP_OHM } : { ohm: LEAK_OHM }), src: row.src } }
  if (/STM32/.test(t)) {
    const port = /(?:^|[^A-Z])(P[A-K]\d{1,2})(?!\d)/.exec(r)?.[1], row = STM.find(q => q.re.test(t)), free = STM_FREE.find(([re]) => re.test(t)), debug = port && /^(PA1[345]|PB4)$/.test(port); if (!port) return undefined
    if (row) return port === 'PA14' ? { to: 'L', ohm: row.ohm, src: row.src } : port === 'PA13' || row.jtag && debug ? { to: 'H', ohm: row.ohm, src: row.src } : { ohm: LEAK_OHM, src: row.src }
    if (debug) return port === 'PB4' && /STM32[CGFLU]0/.test(t) || port === 'PA15' && /STM32[CGFLU]0/.test(t) ? undefined : { to: port === 'PA14' ? 'L' : 'H', ohm: [WORST_OHM, 55e3], src: `Pull-up oder Pull-down der Programmierschnittstelle an ${port}: ${UNREAD}` }
    return free ? { ohm: LEAK_OHM, src: free[1] } : undefined
  }
  if (/RP2040|(?<!ESP32-?)PICO(?!.?2)/.test(t)) return portNo(r) !== undefined ? { to: 'L', ohm: [50e3, 80e3], src: RP } : undefined
  return /ATMEGA(48|88|168|328)/.test(t) && /(?:^|[^A-Z])P[BCD]\d(?!\d)/.test(r) ? { ohm: LEAK_OHM, src: AVR } : undefined
}
