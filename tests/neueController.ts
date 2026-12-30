// RP2040, STM32G431 und ESP32-C6 in Erkennung, Plan, Simulation und Firmware-Prüfung:  npx tsx tests/neueController.ts
import { gpioOfPin, stmPin } from '../src/core/circuit/gpio'
import { controllerSpec } from '../src/core/design/controllers'
import { planDesign } from '../src/core/design/plan'
import { checkRequirements, parseRequirements } from '../src/core/design/requirements'
import { constants } from '../src/core/firmware/api'
import { gpioLabel, gpioName, TARGETS, targetOf } from '../src/core/firmware/target'
import type { Board } from '../src/core/model'
import { coreNets } from '../src/core/parts/corePins'
import { Session } from '../src/mcp/session'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const mcu = (t: string) => parseRequirements(t).req.mcu
const plan = (t: string) => planDesign(parseRequirements(t).req)

console.log('Erkennung')
for (const [t, id] of [['RP2040 statt Pico, 2 LEDs, USB-C', 'rp2040'], ['RP2040-Chip wie auf dem Pico, USB-C', 'rp2040'], ['kein Pico, sondern RP2040, USB', 'rp2040'], ['Pico (RP2040) mit LED, USB', 'pico'], ['Raspberry Pi Pico mit RP2040, USB', 'pico'], ['Pico statt RP2040, USB', 'pico'], ['RP2040 ohne Pico, 2 LEDs, USB-C', 'rp2040'], ['RP2040 nicht als Pico, 2 LEDs, USB-C', 'rp2040'], ['RP2040, keinen Pico, USB', 'rp2040'], ['ohne Pico mit RP2040, USB', 'rp2040'], ['RP2040 als Pico mit LED, USB', 'pico'], ['Pico mit RP2040 ohne Relais, USB', 'pico'], ['Pico W mit LED, USB', 'picow'], ['ESP32-C6-WROOM-1 mit LED, USB-C', 'esp32c6'], ['ESP32-C61 mit 2 LEDs, USB-C', 'esp32other']] as const) ok(mcu(t) === id, `${t}: ${mcu(t)}`)
for (const t of ['Raspberry Pi RP2040 mit 2 LEDs, USB-C', 'Mikrocontroller von Raspberry Pi (RP2040), USB-C']) ok(mcu(t) === 'rp2040' && !checkRequirements(parseRequirements(t).req).length, `${t}: kein Einplatinenrechner`)

console.log('Plan')
for (const m of ['RP2040', 'STM32G431', 'ESP32-C6']) for (const x of ['SD-Karte und I2C', 'RFID-Leser und 2 LEDs']) {
  const p = plan(`${m} mit ${x}, 12 V`), pins = p.gpio.map(g => g.pin)
  ok(!p.blocking.length && p.gpio.some(g => /MISO/.test(g.signal)) && new Set(pins).size === pins.length, `${m} mit ${x}: ${p.blocking.join(' ') || p.gpio.map(g => g.signal + ' an ' + g.pin).join(', ')}`)
}
{
  const t = JSON.stringify(plan('STM32G431 mit CAN und 2 LEDs, USB-C'))
  ok(/STM32G431 hat USB, es ist hier aber nicht beschaltet/.test(t) && !/STM32G431 hat kein USB/.test(t), 'STM32G431: Der Plan behauptet nicht, der Chip habe kein USB')
  ok(controllerSpec('stm32g431')!.fixed.filter(p => p.role === 'strap').map(p => p.pin).join() === 'PB8', 'STM32G431: Nur PB8 legt die Startart fest')
  ok(/ESP32-C6 hat nur zwei RMT-Sendekanäle/.test(JSON.stringify(plan('ESP32-C6 mit 3 LED-Streifen WS2812B je 20 LEDs, 5 V'))), 'ESP32-C6: Hinweis ab dem dritten LED-Streifen')
}

console.log('Firmware')
ok(targetOf('ESP32-C6-MINI-1-N4').name === 'ESP32-C6' && targetOf('ESP32-C3').name === 'ESP32-C3' && TARGETS.esp32c6.analog[6] === 6 && 'CONFIG_IDF_TARGET_ESP32C6' in TARGETS.esp32c6.defines, 'ESP32-C6: eigenes Ziel mit A0 bis A6')
{
  ok(gpioName(stmPin('B', 14)) === 'PB14' && gpioLabel(stmPin('A', 0)) === 'PA0' && gpioLabel(5) === 'GPIO 5', 'STM32: Meldungen nennen PB14, keine Nummer')
  const g4 = targetOf('STM32G431CBT6'), c = constants(g4)
  ok(gpioOfPin('PB14', g4) === stmPin('B', 14) && c.PB14[1] === stmPin('B', 14) && gpioOfPin('PA0', g4) === c.PA0[1] && gpioOfPin('PB16', g4) === undefined && !('PB14' in constants(TARGETS.esp32)), 'STM32: PA0 und PB14 heißen im Sketch und auf der Platine gleich')
}

console.log('Platine')
{
  const s = new Session(), req = parseRequirements('RP2040 mit 2 Relais, 12 V').req
  s.buildDesign({ requirements: req, text: '' } as never)
  const b = (s as unknown as { need(): Board }).need(), u = b.footprints.find(f => /RP2040/.test(f.value))!
  ok([...coreNets(b, u)].map(n => b.nets[n]).join() === 'RP_1V1', 'RP2040: 1,1 V gilt als Kernspannung, nicht als Pegel der Pins')
  const fw = s.checkFirmware({ sketch: 'void setup(){pinMode(6,OUTPUT);digitalWrite(6,HIGH);}\nvoid loop(){delay(10);}', run_ms: 20 } as never), all = JSON.stringify([s.runChecks({}), s.designReview({} as never)])
  ok(!/schaltet nicht ein|1,1 V am Gate|an 1,1 V/.test(all), 'RP2040 mit Relais: kein Alarm wegen 1,1 V am Gate')
  ok((fw as { compiles?: boolean }).compiles === true, 'Sketch läuft gegen die Platine')
  const at = (r: RegExp) => b.footprints.find(f => r.test(f.value))!.at, d = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.hypot(p.x - q.x, p.y - q.y)
  const net = (n: string) => b.nets.indexOf(n), r = b.footprints.find(f => /^R\d/.test(f.ref) && f.pads.some(p => p.net === net('RP_BOOT')))!
  ok(d(at(/^12MHz/), u.at) < 10.5, `Quarz ${d(at(/^12MHz/), u.at).toFixed(1)} mm neben der Chipmitte`)
  ok(d(r.at, at(/W25Q/)) < 8, `Widerstand am BOOTSEL-Taster ${d(r.at, at(/W25Q/)).toFixed(1)} mm neben dem Flash`)
}

console.log(failed ? `\n${failed} FEHLER` : '\nalles in Ordnung')
process.exit(failed ? 1 : 0)
