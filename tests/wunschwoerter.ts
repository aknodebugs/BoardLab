// Ein Wort, mehrere Bedeutungen: „Thread" als Funknetz, Gewinde oder Programmfaden, „Pico" als Steckmodul, Vorsatz oder Bauform.
//   npx tsx tests/wunschwoerter.ts
import { checkRequirements, openQuestions, parseRequirements } from '../src/core/design/requirements'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

/** Controller, den der Entwurf für jeden Satz wählen muss */
const TABELLE: [was: string, mcu: string | undefined, saetze: string[]][] = [
  ['Thread als Funknetz', 'esp32c6', [
    'WLAN-Schalter mit Thread und Relais, 12 V', 'Schalter mit Thread, 12 V', 'Sensor mit WLAN, Relais und Thread, 12 V', 'Fenstersensor über Thread, Akku', 'Smart-Home-Taster mit Thread und 2 LEDs, USB-C',
    'Zwischenstecker mit Thread, 12 V', 'Lampe mit Thread statt Zigbee, 12 V', 'Sensor mit Thread oder WLAN, USB-C', 'Thermostat mit Thread für Home Assistant, 12 V', 'Schalter mit Bluetooth, Thread und Klemme, 12 V',
    'Switch with Thread and relay, 12 V', 'WLAN-Schalter mit Relais und Thread, 12 V', 'Ventilsteuerung mit Thread, 12 V', 'Schalter mit Thread-Funk und Gewindebuchse, 12 V', 'Schalter mit Thread, Gehäuse mit M3 Thread, 12 V', 'Schalter im Gehäuse, Funk über Thread, 12 V',
    'Garagentor-Steuerung, Thread statt WLAN, 12 V', 'Thread anstelle von Bluetooth, Schalter, 12 V', 'Gate controller, Thread instead of WiFi, 12 V', 'Smart plug using Thread, 12 V', 'Sensorplatine mit Einsatz im Garten, Funk über Thread, 12 V',
    'Türsensor, Funk: Thread, 12 V', 'Kein WLAN sondern Thread, 12 V', 'Schalter Thread-fähig, 12 V', 'Schalter, der Thread kann, 12 V', 'Bitte ohne WLAN, aber mit Thread, 12 V']],
  ['Thread als Gewinde', undefined, [
    'Buchse mit Thread, 12 V', 'Relaisplatine mit Buchse mit Thread, 12 V', 'Gewindebuchse mit Thread und 2 LEDs, 12 V', 'Kabelverschraubung mit Thread, 12 V', 'Platine mit 2 LEDs, Abstandsbolzen mit Thread, 12 V', 'Connector with thread, 12 V', 'Standoffs with thread, 2 LEDs, 12 V', 'Klemme mit M4 Thread, 12 V', 'Schraubklemmen aus Messing mit Thread, 12 V']],
  ['Thread als Gewinde neben WLAN', 'esp32s3', [
    'Messingeinsätze mit Thread für WLAN-Gerät, 12 V', 'Messingeinsatz mit Thread für WLAN-Gerät, 12 V', 'WLAN-Sensor, Gewindeeinsätzen mit Thread, 12 V', 'WLAN-Gerät mit Rohren mit Thread, 12 V', 'WLAN-Gerät, Stifte mit Thread, 12 V', 'WiFi device, brass inserts with thread, 12 V', 'WLAN-Gerät, Muffe mit Thread, 12 V',
    'WLAN-Sensor mit Buchse mit Thread, 12 V', 'WLAN-Schalter im Gehäuse mit Thread, 12 V', 'ESP32 mit WLAN, Steckverbinder mit Thread, 12 V', 'WLAN-Sensor, Gehäuse mit Thread und Relais, 12 V', 'Bluetooth sensor, housing with thread, USB-C', 'WLAN-Sensor mit Thread M12, USB-C']],
  ['Thread als Programmfaden', 'esp32s3', [
    'ESP32 mit WLAN und Thread mit hoher Priorität, 12 V', 'ESP32 mit WLAN, eigener Thread und Queue, 12 V', 'ESP32 mit WLAN, Thread und Mutex in FreeRTOS, 12 V', 'ESP32 mit Bluetooth, ein Thread pro Kanal, 12 V']],
  ['Thread verneint', 'esp32s3', [
    'WLAN-Schalter ohne Thread und Zigbee, 12 V', 'WLAN-Schalter ohne ein Thread, 12 V', 'WLAN-Schalter, kein Thread, 12 V', 'WLAN-Schalter ohne Zigbee und Thread, 12 V', 'WLAN-Schalter ohne Zigbee, Thread und Matter, 12 V', 'WLAN-Schalter, weder Zigbee noch Thread, 12 V', 'WLAN-Schalter, Thread nicht nötig, 12 V', 'WLAN switch without Thread, 12 V', 'WLAN-Schalter statt Thread, 12 V', 'WLAN-Schalter ohne das Thread-Netz, 12 V']],
  ['Verneinte Aufzählung ohne anderen Hinweis: offen', '-', [
    'ohne WLAN, Thread und Relais, 12 V', 'Schalter ohne WLAN, Bluetooth und Thread, 12 V', 'ohne Relais, Thread und WLAN, 12 V', 'Schalter, kein WLAN, Zigbee oder Thread, 12 V', 'switch without WiFi, Thread and relay, 12 V', 'Schalter ohne WLAN und Thread, 12 V']],
  ['Nicht eindeutig: offen', '-', ['Schalter ohne WLAN, Thread, 12 V', 'WLAN-Schalter ohne Relais, Thread, 12 V', 'Schalter ohne Display, Zigbee, 12 V', 'Schalter ohne Akku, Thread und 2 Relais, 12 V']],
  ['Verneinung endet', 'esp32c6', [
    'ohne WLAN, aber Thread und Relais, 12 V', 'ohne WLAN, mit Thread und Relais, 12 V', 'Schalter ohne Display. Thread und WLAN, 12 V', 'ohne Relais, dafür Thread und WLAN, 12 V', 'Schalter ohne Display, soll Thread und WLAN können, 12 V', 'Schalter mit Thread, ohne Relais und Display, 12 V']],
  ['Verneinte Aufzählung neben einem Controller', 'esp32s3', ['ESP32 ohne Zigbee, Thread und Relais, 12 V', 'WLAN-Schalter ohne Display, Thread und Relais, 12 V', 'ESP32 ohne Display, WLAN, 12 V', 'ESP32-S3 ohne Relais, Thread und Display, 12 V']],
  ['Pico verneint', 'rp2040', [
    'ohne einen Pico mit RP2040, 2 LEDs, USB-C', 'ohne Pico mit RP2040, 2 LEDs, USB-C', 'RP2040 ohne einen Pico, 2 LEDs, USB-C', 'RP2040 ohne den Raspberry Pi Pico, 2 LEDs, USB-C', 'RP2040, aber nicht als ein Pico, USB-C', 'RP2040 statt einem Pico, USB-C', 'RP2040 statt eines Pico, USB-C', 'kein Pico, sondern RP2040, USB-C', 'keinen Raspberry Pi Pico, sondern RP2040, USB-C', 'RP2040 without a Pico, 2 LEDs, USB-C', 'RP2040 instead of the Pico, USB-C', 'nicht den fertigen Pico, sondern den RP2040, USB-C', 'RP2040 anstelle des Pico, USB-C']],
  ['Pico wird ersetzt', 'rp2040', [
    'Ersatz für den Pico: RP2040 mit 16 MB Flash, USB-C', 'RP2040 als Ersatz für den Pico, USB-C', 'Alternative zum Pico mit RP2040, USB-C', 'RP2040 ersetzt den Pico, USB-C', 'Pico ersetzen durch RP2040, USB-C', 'Replacement for the Pico: RP2040 with 16 MB flash, USB-C', 'Ersatz für einen Raspberry Pi Pico: RP2040, USB-C']],
  ['Pico als Vorsatz oder Bauform', 'rp2040', [
    'Platine mit RP2040 und Pico-EZmate Stecker, USB-C', 'RP2040 mit Pico EZmate, USB-C', 'RP2040 mit Pico-Flex Kabel, USB-C', 'RP2040 mit Pico-Neuheit-Stecker, USB-C', 'RP2040 with Pico-Xyz connector, USB-C',
    'RP2040 mit Pico-Blade-Stecker, USB-C', 'RP2040 mit PicoBlade, USB-C', 'RP2040 mit Pico-SPOX, USB-C', 'RP2040 mit Pico-Sicherung, USB-C', 'RP2040 mit 100 pico Farad, USB-C', 'RP2040 und Pico-Lock Buchse, USB-C',
    'RP2040 im Pico-Format, USB-C', 'RP2040 in Pico-Größe, USB-C', 'RP2040 in der Größe eines Pico, USB-C', 'RP2040 so groß wie ein Pico, USB-C', 'in der Größe eines Pico mit RP2040, USB-C', 'RP2040 the size of a Pico, USB-C']],
  ['Pico als Steckmodul', 'pico', [
    'RP2040 noch als Pico, 2 LEDs, USB-C', 'Raspberry Pi Pico mit 2 LEDs, USB', 'Pico mit RP2040, 2 LEDs, USB-C', 'RP2040 als Pico, 2 LEDs', 'einen Pico mit RP2040, USB-C', 'ohne WLAN, Pico mit RP2040, USB-C', 'Raspberry Pi Pico mit Pico-Sicherung, USB', 'RP2040 auf einem Pico, ohne Relais, USB-C', 'RP2040 Pico mit Stecker, USB-C', 'RP2040 als Pico und Buchse, USB-C', 'RP2040 als Pico, Ersatz für den Arduino, USB-C']],
  ['Pico W und Pico 2', 'picow', ['Pico W mit 2 LEDs, USB', 'Raspberry Pi Pico W mit Thread M3 im Gehäuse, USB']],
  ['SAM ohne Baustein', 'samd', ['ATSAME51 mit 2 LEDs, 12 V', 'ATSAMD21G18A mit WLAN, 12 V', 'SAMD21 mit 2 LEDs, USB-C', 'Steuerung mit ATSAME51J19A, 12 V']],
  ['Anderer Controller ohne Baustein', 'andere', ['LPC1768 Controller mit 2 LEDs, 12 V', 'Steuerung mit GD32F303, 12 V', 'EFM32 mit WLAN, 12 V']],
  ['Pico 2', 'rp2350', ['Pico 2 mit 2 LEDs, USB', 'Raspberry Pi Pico 2 mit Pico-Blade-Stecker, USB']]
]
let n = 0
for (const [was, soll, saetze] of TABELLE) for (const s of saetze) { n++; const r = parseRequirements(s), ist = r.known.includes('mcu') ? r.req.mcu : undefined; ok(ist === (soll === '-' ? undefined : soll) && (soll !== '-' || openQuestions(r.req, r.known).some(q => q.field === 'mcu')) || (soll === undefined && ist !== 'esp32c6'), `${was}: ${s} → ${ist}${ist === soll ? '' : ` statt ${soll ?? 'offen'}`}`) }
// Ein festgelegter Controller ohne diesen Funk wird nur gesperrt, wenn wirklich das Funknetz gemeint ist
for (const [s, sperrt] of [['ESP32-S3 mit Thread und Relais, 12 V', true], ['ESP32-S3 mit Buchse mit Thread, 12 V', false], ['STM32F103 im Gehäuse mit Thread, 12 V', false], ['ESP32-S3 ohne Zigbee und Thread, 12 V', false]] as const) ok(checkRequirements(parseRequirements(s).req).some(i => /Zigbee\/Thread/.test(i.text)) === sperrt, `${s}: ${sperrt ? 'gesperrt' : 'frei'}`)
for (const s of ['ATSAME51 mit 2 LEDs, 12 V', 'LPC1768 Controller mit 2 LEDs, 12 V']) { const r = parseRequirements(s); ok(openQuestions(r.req, r.known).some(q => q.field === 'mcuAlt'), `${s}: fragt nach einem Ersatz`) }
console.log(`${n} Sätze`); console.log(failed ? `\n${failed} FEHLER` : '\nalles in Ordnung')
process.exit(failed ? 1 : 0)
