// Eigenschaften des Controllers, auf dem der Sketch laufen würde. Sie ändern Rechenergebnisse: Auf dem ATmega ist int
// nur 16 Bit breit (1000 * 60 läuft über), analogRead() liefert 0…1023 statt 0…4095 und char hat ein Vorzeichen.
//
// Quellen: Arduino-Referenz (int, analogRead: „about 100 microseconds" je Messung auf ATmega-Boards; analogWrite: 490 Hz,
// Pins 5 und 6 980 Hz), Arduino-Kerne für ESP32, ESP8266 und RP2040 (Voreinstellungen von analogWrite/analogRead).
// Die Rechenzeit je Anweisung (opNs) ist ein Richtwert: Taktfrequenz und grob 8 Takte (AVR: 10) je einfacher Anweisung.
import { AVR_CHIPS, avrChipOf, type AvrChip } from './avrChips'

export interface Target {
  id: 'esp32' | 'esp8266' | 'avr' | 'rp2040' | 'arm'
  name: string
  int: 16 | 32
  dbl: 32 | 64
  charU: boolean               // char ohne Vorzeichen
  adc: number                  // Bits von analogRead()
  /**
   * Messbereich des Analogeingangs in V, wo er nicht der Versorgung entspricht. full: Spannung für den Höchstwert (sonst die Versorgung);
   * ok: bis hierher ist die Kennlinie zugesichert; top: ab hier steht der Wert am Anschlag.
   */
  ain?: { full?: number; ok: number; top?: number }
  ram?: number                 // Arbeitsspeicher (SRAM) für Variablen und Stapel in Byte
  pwmF: number                 // Voreinstellung von analogWrite() in Hz
  opNs: number; readNs: number; adcNs: number
  led: number
  analog: Record<number, number> // A0, A1 … → Pin-Nummer
  /** GPIO von UART0 (TX, RX): Module beschriften diese Pins mit TXD0 und RXD0 statt mit der Nummer */
  uart?: [number, number]
  /** AVR: genauer Chip. Er bestimmt Pin-Nummern, PWM-Pins und welche fertigen Programme laufen */
  chip?: AvrChip
  /** AVR: Pins mit analogWrite() und ihre Grundfrequenz */
  pwm?: Record<number, number>
  /** Ports mit Buchstaben (PA0) oder Ziffern (P0.13) und wie viele Pins sie haben. Einzige Quelle dafür: Sketch, Platine, Eingabe und Meldungen fragen portPin() und gpioName() */
  ports?: Record<string, number>
  /** Kein Eintrag für diesen Controller: Gerechnet wird mit allgemeinen Werten, Pins bleiben ohne Zuordnung */
  fremd?: true
  /** Anschlüsse zum Programmieren (SWDIO, SWCLK), die auch als GPIO gelten */
  swd?: string[]
  defines: Record<string, string>
}
// Messbereiche: ESP8266EX-Datenblatt, Kapitel ADC (TOUT 0 … 1,0 V); NodeMCU und D1 mini haben davor einen Teiler für 3,3 V.
// Takt (Datenblätter von Espressif): ESP32 und S3 240 MHz, C3 und C6 160 MHz. UART0: 1/3, 43/44, 21/20 und 16/17.
// ESP32, S3, C3: ESP-IDF, Kapitel ADC, größte Dämpfung (2,45 / 3,1 / 2,5 V); der Anschlag bei 3,1 V ist ein Richtwert.
// Arbeitsspeicher: Datenblätter von Microchip (ATmega328P 2 KB, 168 1 KB, 32U4 2,5 KB, 2560 8 KB, ATtiny85 512 Byte), ST (STM32F103x8/xB 20 KB, STM32G431 32 KB) und
// Raspberry Pi (RP2040 264 KB, davon nutzt der Arduino-Kern 256 KB); ESP32 und ESP8266: die Grenze, die die Arduino-Umgebung nennt.
// Ports: Datenblätter von ST (Pins PA0 bis PH15, je Gehäuse weniger), Microchip (SAM D21: PA00 bis PB31; SAM D5x/E5x: bis PD), WCH (CH32V003: PA, PC und PD
// mit höchstens 8 Pins) und Nordic (nRF52840: P0.00 bis P0.31 und P1.00 bis P1.15, nRF52833 bis P1.09, die übrigen nur P0).
const ports = (names: string, n: number) => Object.fromEntries([...names].map(p => [p, n]))
const range = (from: number, n: number) => Object.fromEntries(Array.from({ length: n }, (_, k) => [k, from + k]))
const esp = (name: string, analog: Record<number, number>, led: number, uart: [number, number], more: Record<string, string>, mhz = 240): Target => ({
  id: 'esp32', name, int: 32, dbl: 64, charU: true, adc: 12, ain: { ok: 2.45, top: 3.1 }, ram: 327680, pwmF: 1000, opNs: Math.round(8000 / mhz), readNs: 2000, adcNs: 10000, led, uart, analog,
  defines: { ARDUINO: '10819', ARDUINO_BOARD: '"ESP32"', ARDUINO_VARIANT: '"esp32"', ESP32: '1', ESP_PLATFORM: '1', ARDUINO_ARCH_ESP32: '1', ESP_ARDUINO_VERSION_MAJOR: '3', ESP_ARDUINO_VERSION_MINOR: '0', ESP_ARDUINO_VERSION_PATCH: '0', ESP_ARDUINO_VERSION: '196608', F_CPU: `${mhz}000000L`, ...more }
})
export const TARGETS = {
  esp32: esp('ESP32', { 0: 36, 3: 39, 4: 32, 5: 33, 6: 34, 7: 35, 10: 4, 11: 0, 12: 2, 13: 15, 14: 13, 15: 12, 16: 14, 17: 27, 18: 25, 19: 26 }, 2, [1, 3], { CONFIG_IDF_TARGET_ESP32: '1' }),
  esp32s3: { ...esp('ESP32-S3', range(1, 20), 48, [43, 44], { CONFIG_IDF_TARGET_ESP32S3: '1' }), ain: { ok: 3.1, top: 3.1 } },
  esp32c3: { ...esp('ESP32-C3', range(0, 6), 8, [21, 20], { CONFIG_IDF_TARGET_ESP32C3: '1' }, 160), ain: { ok: 2.5 } },
  // Datenblatt ESP32-C6 v1.6: ADC1 an IO0 bis IO6, größte Dämpfung bis 3,3 V
  esp32c6: { ...esp('ESP32-C6', range(0, 7), 8, [16, 17], { CONFIG_IDF_TARGET_ESP32C6: '1' }, 160), ain: { ok: 3.3, top: 3.3 } },
  esp8266: { id: 'esp8266', name: 'ESP8266', int: 32, dbl: 64, charU: true, adc: 10, ain: { full: 1, ok: 1 }, ram: 81920, pwmF: 1000, opNs: 100, readNs: 2000, adcNs: 100000, led: 2, uart: [1, 3], analog: { 0: 17 }, defines: { ARDUINO: '10819', ARDUINO_BOARD: '"ESP8266"', ARDUINO_VARIANT: '"esp8266"', ESP8266: '1', ARDUINO_ARCH_ESP8266: '1', F_CPU: '80000000L' } },
  avr: { id: 'avr', name: 'ATmega (AVR)', int: 16, dbl: 32, charU: false, adc: 10, ram: 2048, pwmF: 490, opNs: 625, readNs: 4000, adcNs: 104000, led: 13, analog: range(14, 8), uart: [1, 0], chip: 'atmega328p', pwm: AVR_CHIPS.atmega328p.pwm, defines: { ARDUINO: '10819', __AVR__: '1', ARDUINO_ARCH_AVR: '1', __AVR_ATmega328P__: '1', ARDUINO_AVR_UNO: '1', F_CPU: '16000000L' } },
  rp2040: { id: 'rp2040', name: 'RP2040', int: 32, dbl: 64, charU: true, adc: 10, ram: 262144, pwmF: 1000, opNs: 64, readNs: 1000, adcNs: 2000, led: 25, analog: range(26, 4), defines: { ARDUINO: '10819', ARDUINO_ARCH_RP2040: '1', PICO_RP2040: '1', F_CPU: '125000000L' } },
  arm: { id: 'arm', name: 'ARM-Controller', int: 32, dbl: 64, charU: true, adc: 10, pwmF: 1000, opNs: 120, readNs: 1000, adcNs: 10000, led: 13, analog: {}, ports: ports('ABCDEFGH', 16), swd: ['PA13', 'PA14'], defines: { ARDUINO: '10819', F_CPU: '72000000L' } }
} satisfies Record<string, Target> as Record<'esp32' | 'esp32s3' | 'esp32c3' | 'esp32c6' | 'esp8266' | 'avr' | 'rp2040' | 'arm', Target>

/** Controller, die BoardLab erkennt, aber nicht nachbildet. Sie dürfen nicht als ESP32 durchgehen */
const FREMD = /\bAT?SAM[A-Z0-9]*\d|\bSAM[A-Z]\d\d|PIC(?:1[0268]|24|32)|DSPIC|STM8|MSP43|MSPM0|\bLPC\d|TEENSY|EF[MR]32|\bR7F|\bXMC\d|\bMK(?:[LEV]\d|\d\d)|APM32|AT32[FLA]|HC32|MM32|PY32|N76E|BL60\d|RTL87|ATMEGA|ATTINY|ARDUINO/
const AVR_DEF: Record<AvrChip, string[]> = { atmega328p: [], atmega2560: ['__AVR_ATmega2560__', 'ARDUINO_AVR_MEGA2560'], atmega32u4: ['__AVR_ATmega32U4__', 'ARDUINO_AVR_LEONARDO'], attiny85: ['__AVR_ATtiny85__'] }
/** AVR mit eigener Tabelle: Pins, Speicher und Kennungen des Chips statt der des Uno */
function avrTarget(chip: AvrChip): Target {
  if (chip === 'atmega328p') return TARGETS.avr
  const c = AVR_CHIPS[chip], tiny = chip === 'attiny85', { __AVR_ATmega328P__: _, ARDUINO_AVR_UNO: _u, ...d } = TARGETS.avr.defines
  return { ...TARGETS.avr, name: c.name, chip, ram: c.ram, led: c.led ?? 1, analog: Object.fromEntries(c.analog.map((n, i) => [i, n])), pwm: c.pwm, uart: tiny ? undefined : [1, 0], ...(tiny ? { opNs: 1250, adcNs: 208000 } : {}), defines: { ...d, ...Object.fromEntries(AVR_DEF[chip].map(k => [k, '1'])), ...(tiny ? { F_CPU: '8000000L' } : {}) } }
}

/** Controller aus Bauteilnamen; ohne jeden Hinweis (Modul ohne Typ) gilt der ESP32, ein anderer Controller bleibt unbekannt */
export function targetOf(text: string): Target {
  const s = text.toUpperCase()
  if (/ESP32-?S[23]/.test(s)) return TARGETS.esp32s3
  if (/ESP32-?C6(?!\d)/.test(s)) return TARGETS.esp32c6
  if (/ESP32-?C3|SUPERMINI/.test(s)) return TARGETS.esp32c3
  // C2, H2 …: verwandter Kern, aber UART0 liegt an anderen Pins
  if (/ESP32-?[CH]\d/.test(s)) return { ...TARGETS.esp32c3, uart: undefined }
  if (/D1[ _-]?MINI|NODEMCU(?!.*32)/.test(s)) return { ...TARGETS.esp8266, ain: { full: 3.3, ok: 3.3 } }
  if (/ESP8266|ESP-?12|ESP-?0[17]/.test(s)) return TARGETS.esp8266
  if (/ESP32|WROOM|WROVER|DEVKIT/.test(s)) return TARGETS.esp32
  if (/ATMEGA|ATTINY|ARDUINO[ _-]?(UNO|NANO|MEGA|PRO|MICRO|LEONARDO)/.test(s) && !/NANO[ _-]?(33|EVERY|ESP|RP)/.test(s)) {
    const chip = avrChipOf(s); if (chip) return avrTarget(chip)
    const ram = /2560|1280|MEGA(?!\d|.*328)/.test(s.replace(/ATMEGA/g, 'AT')) ? 8192 : /32U4|LEONARDO|MICRO/.test(s) ? 2560 : /ATMEGA168|ATMEGA8/.test(s) ? 1024 : /TINY85/.test(s) ? 512 : /328|UNO|NANO|ARDUINO/.test(s) ? 2048 : undefined
    // Verwandte Chips ohne eigene Tabelle: rechnen wie der Uno, fertige Programme laufen darauf nicht
    return { ...TARGETS.avr, ram, chip: undefined }
  }
  if (/RP2040|RP2350|\bPICO\b/.test(s)) return TARGETS.rp2040
  // SAM D, C und L zählen PA und PB, D5x und E5x bis PD (Datenblätter von Microchip, „I/O Multiplexing")
  if (/SAM(?:[DCL]\d|E5)/.test(s)) return { ...TARGETS.arm, ports: ports(/SAM[DE]5/.test(s) ? 'ABCD' : 'AB', 32), swd: ['PA30', 'PA31'] }
  if (/NRF5\d/.test(s)) return { ...TARGETS.arm, ports: { 0: 32, ...(/NRF52833/.test(s) ? { 1: 10 } : /NRF52840|NRF53/.test(s) ? { 1: 16 } : {}) }, swd: undefined }
  if (/CH32V00/.test(s)) return { ...TARGETS.arm, ports: ports('ACD', 8), swd: ['PD1'] }
  if (/STM32|GD32|CH32/.test(s)) return /STM32G431/.test(s) ? { ...TARGETS.arm, ram: 32768, defines: { ...TARGETS.arm.defines, F_CPU: '170000000L' } } : /STM32F103.[8B]/.test(s) ? { ...TARGETS.arm, ram: 20480 } : TARGETS.arm
  if (FREMD.test(s)) return { ...TARGETS.arm, name: 'unbekannter Controller', fremd: true, ports: undefined, swd: undefined }
  return TARGETS.esp32
}
/** Gibt es GPIO n? Nur beim nRF52 zu entscheiden: Dort steht die Nummer für Port und Pin (32 = P1.00) */
export const pinDa = (t: Pick<Target, 'ports'>, n: number) => !t.ports || !('0' in t.ports) || portPin(t, String(n >> 5), n & 31) !== undefined

/** Funk- und Zusatzmodule: haben Pins, führen aber keinen eigenen Code des Nutzers aus */
export const istZusatz = (text: string) => /NRF24|HC-0[56]|SIM800/i.test(text)
/** Fertige Controllerplatine zum Aufstecken ohne Eintrag in der Bauteildatenbank: Spannung ihrer Ein- und Ausgänge in V.
 *  Pico: 3,3 V aus dem eigenen Wandler; klassische Arduino-Platinen: 5 V, der Pro Mini auch in einer Fassung mit 3,3 V */
export function steckplatine(text: string): { vio: number } | undefined {
  const s = text.toUpperCase().replace(/_/g, ' ')
  if (/\bPICO\b/.test(s)) return { vio: 3.3 }
  if (/ARDUINO[ -]?(UNO|NANO|MEGA|LEONARDO|MICRO|PRO ?MICRO|PRO ?MINI)/.test(s) && !/(NANO[ -]?(33|EVERY|ESP|RP|MATTER|R4)|UNO[ -]?(R4|Q))/.test(s)) return { vio: /3[.,V]3/.test(s) ? 3.3 : 5 }
  return undefined
}

/** Nummer eines Pins PB14 oder P0.13; undefined, wenn der Controller ihn nicht hat. Buchstabenports liegen ab 128, über allen Arduino-Nummern: Eine bloße
 *  Zahl im Sketch meint je nach Platine einen anderen Pin und trifft darum keinen. Alle bleiben unter 256, denn Sketche halten Pins oft in einem Byte.
 *  Pin 16 bis 31 eines Ports (SAMD) liegen ab 192. Nordic zählt durch, 32 je Port */
export function portPin(t: Pick<Target, 'ports'>, port: string, bit: number): number | undefined {
  if (!(bit >= 0 && bit < (t.ports?.[port] ?? 0))) return undefined
  if (/\d/.test(port)) return 32 * +port + bit
  return (bit < 16 ? 128 : 176) + 16 * (port.charCodeAt(0) - 65) + bit
}
/** Alle Namen mit Buchstabenport und ihre Nummern, wie sie im Sketch stehen */
export const portNames = (t: Pick<Target, 'ports'>): [name: string, nr: number][] => Object.entries(t.ports ?? {}).flatMap(([p, n]) => /\d/.test(p) ? [] : Array.from({ length: n }, (_, b): [string, number] => [`P${p}${b}`, portPin(t, p, b)!]))
/** Name eines GPIO in Sketch und Meldung: STM32 „PB14", sonst die Nummer. t: Controller des Sketches, ohne Angabe ein STM32; beim ESP32 ist 200 nur eine falsche Zahl */
export function gpioName(n: number, t: Pick<Target, 'id' | 'ports'> = TARGETS.arm): string {
  if (n < 128) return String(n)
  if (t.id === 'avr') return `P${String.fromCharCode(65 + ((n - 128) >> 4))}${(n - 128) & 15}`
  // Umkehrung von portPin: Nur Ports mit mehr als 16 Pins nutzen die obere Hälfte
  for (const [o, ab] of [[n - 128, 0], [n - 192, 16]]) { const p = String.fromCharCode(65 + (o >> 4)), bit = (o & 15) + ab; if (o >= 0 && portPin(t, p, bit) === n) return `P${p}${bit}` }
  return String(n)
}
/** „GPIO 5" oder „PB14" */
export const gpioLabel = (n: number, t?: Pick<Target, 'id' | 'ports'>) => gpioName(n, t).startsWith('P') ? gpioName(n, t) : `GPIO ${n}`
