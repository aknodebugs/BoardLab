// Eigenschaften des Controllers, auf dem der Sketch laufen würde. Sie ändern Rechenergebnisse: Auf dem ATmega ist int
// nur 16 Bit breit (1000 * 60 läuft über), analogRead() liefert 0…1023 statt 0…4095 und char hat ein Vorzeichen.
//
// Quellen: Arduino-Referenz (int, analogRead: „about 100 microseconds" je Messung auf ATmega-Boards; analogWrite: 490 Hz,
// Pins 5 und 6 980 Hz), Arduino-Kerne für ESP32, ESP8266 und RP2040 (Voreinstellungen von analogWrite/analogRead).
// Die Rechenzeit je Anweisung (opNs) ist ein Richtwert: Taktfrequenz und grob 8 Takte (AVR: 10) je einfacher Anweisung.
export interface Target {
  id: 'esp32' | 'esp8266' | 'avr' | 'rp2040' | 'arm'
  name: string
  int: 16 | 32
  dbl: 32 | 64
  charU: boolean               // char ohne Vorzeichen
  adc: number                  // Bits von analogRead()
  pwmF: number                 // Voreinstellung von analogWrite() in Hz
  opNs: number; readNs: number; adcNs: number
  led: number
  analog: Record<number, number> // A0, A1 … → Pin-Nummer
  defines: Record<string, string>
}
const range = (from: number, n: number) => Object.fromEntries(Array.from({ length: n }, (_, k) => [k, from + k]))
const esp = (name: string, analog: Record<number, number>, led: number, more: Record<string, string>): Target => ({
  id: 'esp32', name, int: 32, dbl: 64, charU: true, adc: 12, pwmF: 1000, opNs: 33, readNs: 2000, adcNs: 10000, led, analog,
  defines: { ARDUINO: '10819', ARDUINO_BOARD: '"ESP32"', ARDUINO_VARIANT: '"esp32"', ESP32: '1', ESP_PLATFORM: '1', ARDUINO_ARCH_ESP32: '1', ESP_ARDUINO_VERSION_MAJOR: '3', ESP_ARDUINO_VERSION_MINOR: '0', ESP_ARDUINO_VERSION_PATCH: '0', ESP_ARDUINO_VERSION: '196608', F_CPU: '240000000L', ...more }
})
export const TARGETS = {
  esp32: esp('ESP32', { 0: 36, 3: 39, 4: 32, 5: 33, 6: 34, 7: 35, 10: 4, 11: 0, 12: 2, 13: 15, 14: 13, 15: 12, 16: 14, 17: 27, 18: 25, 19: 26 }, 2, { CONFIG_IDF_TARGET_ESP32: '1' }),
  esp32s3: esp('ESP32-S3', range(1, 20), 48, { CONFIG_IDF_TARGET_ESP32S3: '1' }),
  esp32c3: esp('ESP32-C3', range(0, 6), 8, { CONFIG_IDF_TARGET_ESP32C3: '1' }),
  esp8266: { id: 'esp8266', name: 'ESP8266', int: 32, dbl: 64, charU: true, adc: 10, pwmF: 1000, opNs: 100, readNs: 2000, adcNs: 100000, led: 2, analog: { 0: 17 }, defines: { ARDUINO: '10819', ARDUINO_BOARD: '"ESP8266"', ARDUINO_VARIANT: '"esp8266"', ESP8266: '1', ARDUINO_ARCH_ESP8266: '1', F_CPU: '80000000L' } },
  avr: { id: 'avr', name: 'ATmega (AVR)', int: 16, dbl: 32, charU: false, adc: 10, pwmF: 490, opNs: 625, readNs: 4000, adcNs: 104000, led: 13, analog: range(14, 8), defines: { ARDUINO: '10819', __AVR__: '1', ARDUINO_ARCH_AVR: '1', __AVR_ATmega328P__: '1', ARDUINO_AVR_UNO: '1', F_CPU: '16000000L' } },
  rp2040: { id: 'rp2040', name: 'RP2040', int: 32, dbl: 64, charU: true, adc: 10, pwmF: 1000, opNs: 64, readNs: 1000, adcNs: 2000, led: 25, analog: range(26, 4), defines: { ARDUINO: '10819', ARDUINO_ARCH_RP2040: '1', PICO_RP2040: '1', F_CPU: '125000000L' } },
  arm: { id: 'arm', name: 'ARM-Controller', int: 32, dbl: 64, charU: true, adc: 10, pwmF: 1000, opNs: 120, readNs: 1000, adcNs: 10000, led: 13, analog: {}, defines: { ARDUINO: '10819', F_CPU: '72000000L' } }
} satisfies Record<string, Target>

/** Controller aus Bauteilnamen; ohne Hinweis gilt der ESP32. */
export function targetOf(text: string): Target {
  const s = text.toUpperCase()
  if (/ESP32-?S[23]/.test(s)) return TARGETS.esp32s3
  if (/ESP32-?[CH]\d|SUPERMINI/.test(s)) return TARGETS.esp32c3
  if (/ESP8266|ESP-?12|ESP-?0[17]|ESP-?07|D1_?MINI|NODEMCU(?!.*32)/.test(s)) return TARGETS.esp8266
  if (/ESP32|WROOM|WROVER|DEVKIT/.test(s)) return TARGETS.esp32
  if (/ATMEGA|ATTINY|ARDUINO[ _-]?(UNO|NANO|MEGA|PRO|MICRO|LEONARDO)/.test(s) && !/NANO[ _-]?(33|EVERY|ESP|RP)/.test(s)) return TARGETS.avr
  if (/RP2040|RP2350|\bPICO\b/.test(s)) return TARGETS.rp2040
  if (/STM32|GD32|SAMD|NRF5\d|CH32/.test(s)) return TARGETS.arm
  return TARGETS.esp32
}
