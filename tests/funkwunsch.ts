// Zigbee, Thread und Matter führen zum ESP32-C6, ein Controller ohne Baustein bekommt den ähnlichsten zuerst vorgeschlagen:
//   npx tsx tests/funkwunsch.ts
import { controllerById } from '../src/core/design/controllers'
import { checkRequirements, openQuestions, parseRequirements } from '../src/core/design/requirements'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const mcu = (t: string) => parseRequirements(t).req.mcu
const first = (t: string) => { const p = parseRequirements(t); return openQuestions(p.req, p.known).find(q => q.field === 'mcuAlt')?.options?.[0] ?? '' }
const blocks = (t: string) => checkRequirements(parseRequirements(t).req).map(i => i.text).join(' | ')

for (const t of ['Zigbee-Sensor mit I2C, USB-C', 'ESP32 mit Zigbee und Relais, 12 V', 'Matter-Schalter mit 2 Relais, 12 V', 'Steckdosenleiste über Matter, 12 V', 'Sensor im Thread-Netz, USB-C', 'ESP32 mit Matter over Thread, 12 V', 'ESP32 mit Thread und WLAN, 12 V', 'Smart-Home-Sensor mit Thread und Akku', 'WLAN-Schalter mit Thread, 12 V']) ok(mcu(t) === 'esp32c6' && parseRequirements(t).req.features.includes('wifi'), `${t}: ${mcu(t)}`)
for (const t of ['Lampe mit matter Oberfläche und ESP32, 12 V', 'WLAN-Schalter mit Relais, 12 V', 'Steuerung mit Bluetooth, ohne Zigbee, 12 V', 'ESP32 mit WLAN, die Messung läuft in einem Thread, 12 V', 'Steuerung mit WLAN ohne Thread, 12 V', 'Steuerung mit WLAN, Gehäuse mit thread M3, 12 V']) ok(mcu(t) === 'esp32s3', `${t}: ${mcu(t)}`)
ok(/^Zigbee\/Thread: Der ESP32-S3 hat nur .*: ESP32-C6\.$/.test(blocks('ESP32-S3 mit Zigbee und Relais, 12 V')) && /Zigbee\/Thread: Der STM32F103 hat keinen Funk/.test(blocks('STM32F103 mit Zigbee, 12 V')), 'Zigbee an einem Controller ohne diesen Funk wird gesperrt: ' + blocks('ESP32-S3 mit Zigbee und Relais, 12 V'))
for (const t of ['ESP32-S3 mit Matter over Thread, 12 V', 'ESP32-S3 mit Thread und WLAN, 12 V']) ok(/Zigbee\/Thread: Der ESP32-S3 hat nur/.test(blocks(t)), `${t}: gesperrt, weil der ESP32-S3 kein Thread kann`)
for (const t of ['STM32G431 mit Zigbee und Bluetooth, 12 V', 'STM32F103 mit Bluetooth, 12 V', 'Raspberry Pi Pico mit Zigbee und Bluetooth, USB']) { const b = blocks(t); ok(/keinen Funk/.test(b) && !/hat nur \./.test(b), `${t}: ${b}`) }
ok(/^Bluetooth: Der ESP8266 hat nur WLAN\./.test(blocks('ESP8266 mit Bluetooth, 12 V')), 'ESP8266 mit Bluetooth: ' + blocks('ESP8266 mit Bluetooth, 12 V').slice(0, 60))
ok(!/Zigbee/.test(blocks('ESP32-C6 mit Zigbee und Relais, 12 V')) && !/Zigbee\/Thread/.test(blocks('ESP32-S3 mit Zigbee-Modul am UART, 12 V')), 'ESP32-C6 und ein fertiges Zigbee-Modul bleiben frei')
for (const [t, id] of [['nRF52840 mit Bluetooth, USB-C', 'esp32c6'], ['STM32H743 mit CAN, 12 V', 'stm32g431'], ['Raspberry Pi Pico 2 mit 2 LEDs, USB', 'rp2040'], ['ATtiny85 mit 2 LEDs, 12 V', 'atmega328']] as const) ok(first(t) === `${controllerById(id)!.short} stattdessen`, `${t}: zuerst „${first(t)}"`)

console.log(failed ? `\n${failed} FEHLER` : '\nalles in Ordnung')
process.exit(failed ? 1 : 0)
