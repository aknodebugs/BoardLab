// RP2040, STM32G431 und ESP32-C6 in Erkennung, Plan, Simulation und Firmware-Prüfung:  npx tsx tests/neueController.ts
import { gpioOfPin, stmPin } from '../src/core/circuit/gpio'
import { controllerSpec } from '../src/core/design/controllers'
import { fpArea, planDesign } from '../src/core/design/plan'
import { fixedAssumptions } from '../src/core/design/questions'
import { checkRequirements, parseRequirements } from '../src/core/design/requirements'
import { constants } from '../src/core/firmware/api'
import { gpioLabel, gpioName, TARGETS, targetOf } from '../src/core/firmware/target'
import { baueKern } from '../src/core/firmware/kerne'
import { transpile } from '../src/core/firmware/transpile'
import type { Board } from '../src/core/model'
import type { BuiltCircuit } from '../src/core/circuit/build'
import { exampleSketch, parseGpio } from '../src/renderer/src/bench/input'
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

{
  ok(fpArea('Resistor_SMD:R_0402_1005Metric') < 4 && fpArea('Capacitor_SMD:C_0402_1005Metric') < 4, 'Startgröße: Ein 0402-Teil zählt mit rund 2 mm², nicht mit 16')
  const says = (t: string) => { const p = parseRequirements(t); return fixedAssumptions(p.req, [...p.known], planDesign(p.req)).map(a => a.text).filter(x => /Antennenbuchse/.test(x)) }
  for (const t of ['ESP32-C6-MINI-1U mit LED, USB-C', 'ESP32-S3-WROOM-1U mit LED, USB-C', 'ESP32-C3 mit externer Antenne, USB-C']) ok(says(t).length === 1, `${t}: Die Annahmen nennen die Antenne auf dem Modul`)
  for (const t of ['ESP32-C6 mit LED, ohne externe Antenne, USB-C', 'ESP32-C6 mit LED, keine externe Antenne, USB-C', 'ESP32-C6 mit LED, externe Antenne nicht nötig, USB-C', 'ESP32-C6 mit LED, kein u.FL, USB-C', 'ESP32-C6 mit LED, ohne u.FL oder Antennenbuchse, USB-C', 'ESP32-C6 mit LED, keine Antennenbuchse, USB-C', 'ESP32-C6 with LED, no u.FL, USB-C']) ok(!says(t).length, `${t}: kein Hinweis`)
  ok(says('ESP32-C6 mit LED, ohne Display, externe Antenne, USB-C').length === 1, 'eine Verneinung vor etwas anderem zählt nicht')
  ok(!says('ESP32-C6-MINI-1 mit LED, USB-C').length && !says('ESP32-WROOM-32E mit LED, 12 V').length, 'ohne diesen Wunsch steht nichts dazu da')
}

console.log('Firmware')
ok(targetOf('ESP32-C6-MINI-1-N4').name === 'ESP32-C6' && targetOf('ESP32-C3').name === 'ESP32-C3' && TARGETS.esp32c6.analog[6] === 6 && 'CONFIG_IDF_TARGET_ESP32C6' in TARGETS.esp32c6.defines, 'ESP32-C6: eigenes Ziel mit A0 bis A6')
{
  ok(gpioName(stmPin('B', 14)) === 'PB14' && gpioLabel(stmPin('A', 0)) === 'PA0' && gpioLabel(5) === 'GPIO 5', 'STM32: Meldungen nennen PB14, keine Nummer')
  const g4 = targetOf('STM32G431CBT6'), c = constants(g4)
  ok(gpioOfPin('PB14', g4) === stmPin('B', 14) && c.PB14[1] === stmPin('B', 14) && gpioOfPin('PA0', g4) === c.PA0[1] && gpioOfPin('PB16', g4) === undefined && !('PB14' in constants(TARGETS.esp32)), 'STM32: PA0 und PB14 heißen im Sketch und auf der Platine gleich')
}

{
  const c6 = targetOf('ESP32-C6-MINI-1-N4'), pin = (n: string, v: string) => gpioOfPin(n, targetOf(v))
  ok(pin('TXD0', 'ESP32-C6-MINI-1-N4') === 16 && pin('RXD0', 'ESP32-C6-MINI-1-N4') === 17 && pin('TXD0', 'ESP32-S3-WROOM-1') === 43 && pin('U0RXD', 'ESP32-C3') === 20 && pin('TXD0', 'ESP32-WROOM-32E') === 1, 'TXD0 und RXD0 am Modul haben ihre GPIO-Nummer')
  ok(pin('TXD0', 'ESP32-H2-MINI-1') === undefined && pin('TXD', 'STM32G431CBT6') === undefined && pin('TX_EN', 'ESP32-C6') === undefined, 'UART0 eines anderen Chips wird nicht geraten')
  ok(c6.defines.F_CPU === '160000000L' && TARGETS.esp32c3.defines.F_CPU === '160000000L' && TARGETS.esp32s3.defines.F_CPU === '240000000L' && c6.opNs > TARGETS.esp32.opNs, 'C3 und C6 rechnen mit 160 MHz, ESP32 und S3 mit 240 MHz')
  ok(gpioLabel(200, c6) === 'GPIO 200' && gpioName(200, c6) === '200' && gpioLabel(200, targetOf('STM32G431CBT6')) === 'PE8', 'GPIO 200 heißt nur beim STM32 PE8')
  const g4 = targetOf('STM32G431CBT6'); ok(parseGpio('PB14', g4) === stmPin('B', 14) && parseGpio(' pa0 ', g4) === stmPin('A', 0) && parseGpio('14', g4) === 14 && parseGpio('PA16', g4) === undefined && parseGpio('IO7', c6) === 7 && parseGpio('12', c6) === 12 && parseGpio('', c6) === null && parseGpio('x', c6) === undefined, 'GPIO-Tabelle: PB14 beim STM32, Nummern beim ESP32')
  const nrf = targetOf('nRF52840'), sam = targetOf('ATSAMD21G18A')
  ok(parseGpio('13', nrf) === 13 && parseGpio('P0.13', nrf) === 13 && parseGpio('p1.05', nrf) === 37 && parseGpio('P0.40', nrf) === undefined, 'GPIO-Tabelle beim nRF52: P0.13, P1.05 und Nummern')
  ok(gpioName(parseGpio('PB23', sam)!, sam) === 'PB23' && gpioName(parseGpio('PA15', sam)!, sam) === 'PA15' && parseGpio('48', sam) === 48 && parseGpio('PB40', sam) === undefined && gpioOfPin('PA17', sam) === parseGpio('PA17', sam), 'GPIO-Tabelle beim SAMD21: PB23 und Nummern')
}
{ // Welche Ports und wie viele Pins ein Controller hat, steht an einer Stelle: Sketch, Platine, Eingabe und Meldung müssen dasselbe verstehen
  const FAELLE: [chip: string, da: string[], fehlt: string[]][] = [
    ['ATSAMD21G18A', ['PA0', 'PA15', 'PA16', 'PA31', 'PB0', 'PB15', 'PB16', 'PB23', 'PB31'], ['PA32', 'PC0', 'PB40']],
    ['ATSAMD51J19A', ['PA31', 'PB31', 'PC16', 'PD21'], ['PE0', 'PD32']],
    ['ATSAME51J19A', ['PA31', 'PB31', 'PC16'], ['PE0']],
    ['ATSAMC21G18A', ['PA31', 'PB23'], ['PC0']],
    ['STM32G431CBT6', ['PA0', 'PB14', 'PG10', 'PC13'], ['PA16', 'PB23', 'PJ0']],
    ['STM32F407VGT6', ['PH0', 'PH1', 'PE15'], ['PB16']],
    ['CH32V003F4P6', ['PA1', 'PC7', 'PD4'], ['PB0', 'PC8', 'PD15']],
    ['nRF52840', [], ['PA0', 'PB14']]
  ]
  for (const [chip, da, fehlt] of FAELLE) {
    const t = targetOf(chip), c = constants(t), nr = da.map(n => gpioOfPin(n, t)), pins = (n: string) => { const l: number[] = [], k = baueKern(`const uint8_t LED = ${n};\nvoid setup() { pinMode(LED, OUTPUT); digitalWrite(LED, HIGH); }\nvoid loop() { delay(1); }`, { vio: 3.3, target: t, log: () => {}, read: () => 0, drive: p => { l.push(p) } }); k.resume(0); return { l, err: k.error } }
    const schlecht = da.filter((n, i) => { const { l, err } = pins(n); return nr[i] === undefined || c[n]?.[1] !== nr[i] || parseGpio(n, t) !== nr[i] || gpioName(nr[i]!, t) !== n || gpioLabel(nr[i]!, t) !== n || !!err || l.at(-1) !== nr[i] })
    ok(!schlecht.length && new Set(nr).size === nr.length, `${chip}: ${da.join(', ') || 'keine Buchstabenports'} im Sketch, auf der Platine, in der Eingabe und in Meldungen gleich ${schlecht.join(' ')}`)
    const zuviel = fehlt.filter(n => gpioOfPin(n, t) !== undefined || n in c || parseGpio(n, t) !== undefined || transpile(`void setup(){ pinMode(${n}, OUTPUT); } void loop(){}`, t).errors.length === 0); ok(!zuviel.length, `${chip}: ${fehlt.join(', ')} gibt es nicht ${zuviel.join(' ')}`)
  }
  const alle = Array.from({ length: 64 }, (_, i) => gpioOfPin(`P${"AB"[i >> 5]}${i & 31}`, targetOf("ATSAMD21G18A"))); ok(new Set(alle).size === 64 && alle.every(n => n !== undefined && n >= 128 && n < 256), 'SAMD21: 64 Pins, 64 Nummern, alle passen in ein Byte wie in „const uint8_t LED = PB23"')
  const g4 = targetOf('STM32G431CBT6'), esp = TARGETS.esp32, nrf = targetOf('nRF52840'), n832 = targetOf('nRF52832')
  ok(['P0.13', 'P1.05', 'P0_13'].every(n => parseGpio(n, g4) === undefined && parseGpio(n, targetOf('ATSAMD21G18A')) === undefined && gpioOfPin(n, g4) === undefined), 'P0.13 gibt es nur beim nRF52, nicht beim STM32 oder SAMD')
  ok(gpioOfPin('P0.13', nrf) === 13 && gpioOfPin('P1.05/AIN', nrf) === 37 && parseGpio('P1.16', nrf) === undefined && parseGpio('P1.05', n832) === undefined && parseGpio('P0.31', n832) === 31, 'nRF52840: P0.13 auf der Platine erkannt, P1 endet bei 15; der nRF52832 hat nur P0')
  const nein = ['foo IO7 bar', 'IO7 bar', 'x IO7', 'IO7,', 'IO7/8', 'GPIO 5 6', 'IO 7 oder 8', '7 V', '-7', '7.5', 'IO100', 'FOO_IO7'], ja: [string, number][] = [['IO7', 7], ['io7', 7], ['GPIO7', 7], ['GPIO 7', 7], ['GPIO_7', 7], ['GP7', 7], ['7', 7], ['TXD0', 1], ['SENSOR_VP', 36]]
  ok(nein.every(x => parseGpio(x, esp) === undefined) && ja.every(([x, n]) => parseGpio(x, esp) === n), `GPIO-Tabelle: nur ein ganzer Pinname zählt ${nein.filter(x => parseGpio(x, esp) !== undefined).join(' | ')} ${ja.filter(([x, n]) => parseGpio(x, esp) !== n).join(' | ')}`)
  ok(gpioOfPin('IO7/ADC1_6', esp) === 7 && parseGpio('PB14 (LED)', g4) === undefined, 'Pinnamen der Platine dürfen Zusätze tragen, die Eingabe nicht')
}
{
  // Ein Controller, den BoardLab nicht kennt, ist kein ESP32: keine geratenen Pins, und es steht dabei
  for (const v of ['ATSAME70Q21', 'PIC18F4550', 'LPC1768', 'MSP430G2553', 'STM8S003F3', 'Teensy 4.0', 'Arduino Nano Every', 'EFM32GG11']) { const t = targetOf(v); ok(t.id !== 'esp32' && t.fremd === true && gpioOfPin('PA5', t) === undefined && gpioOfPin('TXD0', t) === undefined && parseGpio('SENSOR_VP', t) === undefined && !('PA0' in constants(t)) && !('ESP32' in t.defines) && gpioLabel(5, t) === 'GPIO 5', `${v}: nicht als ESP32 gelesen (${t.name})`) }
  ok(['', 'DOIT DEVKIT V1', 'ESP32-P4', 'ESP32-WROOM-32E', 'Arduino Nano ESP32'].every(v => targetOf(v).id === 'esp32' && !targetOf(v).fremd) && !targetOf('ATSAMD21').fremd && targetOf('Arduino Uno').id === 'avr', 'ESP32 und bekannte Controller bleiben, was sie sind')
  const nrf = [targetOf('nRF52832'), targetOf('nRF52833'), targetOf('nRF52840'), targetOf('nRF5340')]
  ok(JSON.stringify(nrf.map(t => ['31', '32', '41', '42', '47', '48'].map(x => parseGpio(x, t) !== undefined ? 1 : 0).join(''))) === JSON.stringify(['100000', '111000', '111110', '111110']), 'nRF52: Auch als bloße Zahl gibt es nur vorhandene Pins')
}
console.log('Beispiel-Sketch')
{
  const sketch = (v: string, nets: [string, number][], b?: Board) => { const s = exampleSketch({ pins: nets.map(([net, gpio], i) => ({ key: 'U1.' + i, ref: 'U1', pad: String(i), net, gpio })) } as unknown as BuiltCircuit, targetOf(v), b); return { outs: /outPins\[\] = \{(.*)\}/.exec(s)![1], btn: /BTN_PIN = (\w+)/.exec(s)?.[1], led: /LED_PIN = (\w+)/.exec(s)?.[1], s } }
  const A = (n: number) => stmPin('A', n), B = (n: number) => stmPin('B', n), F = (n: number) => stmPin('F', n)
  const g = sketch('STM32G431CBT6', [['STM_OSC_IN', F(0)], ['STM_OSC_OUT', F(1)], ['MCU_RST', stmPin('G', 10)], ['CAN_RX', A(11)], ['CAN_TX', A(12)], ['SWDIO', A(13)], ['SWCLK', A(14)], ['LED1', B(5)], ['STM_BOOT0', B(8)], ['LED2', B(9)]])
  ok(g.outs === 'PB9' && g.btn === undefined && g.led === 'PB5', `STM32G431: dimmt LED2, fasst SWD, Quarz und Startpin nicht an (${g.outs}, Taster ${g.btn})`)
  const one = sketch('STM32G431CBT6', [['N1', A(13)], ['N2', A(14)], ['LED1', B(5)], ['CAN_RX', A(11)]]); ok(one.outs === 'PB5' && !one.led, 'nur eine LED: Sie wird gedimmt, keine Busleitung und kein SWD-Pin')
  const c6 = sketch('ESP32-C6-MINI-1-N4', [['LED1', 0], ['USB_DM', 12], ['USB_DP', 13], ['ESP_IO8', 8], ['ESP_BOOT', 9], ['SDA', 19], ['SCL', 23]]); ok(c6.outs === '0', `ESP32-C6: USB, Startpins und I²C bleiben unberührt (${c6.outs})`)
  const sam = targetOf('ATSAMD21G18A'), P = (n: string) => gpioOfPin(n, sam)!, sm = sketch('ATSAMD21G18A', [['N1', P('PA30')], ['N2', P('PA31')], ['LED1', P('PB23')], ['LED2', P('PA13')]]); ok(sm.outs === 'PA13' && sm.led === 'PB23' && !transpile(sm.s, sam).errors.length, `SAMD21: SWD liegt an PA30 und PA31, PA13 ist frei (${sm.outs}, ${sm.led})`)
  ok(transpile(sketch('nRF52840', [['CAN_RX', 5]]).s, targetOf('nRF52840')).errors.length === 0, 'nRF52: Der Beispiel-Sketch nennt keinen Pin, den es dort nicht gibt')
  const no = sketch('STM32G431CBT6', [['CAN_RX', A(11)], ['CAN_TX', A(12)]]); ok(/kein freier Ausgang erkannt/.test(no.s), 'kein freier Ausgang: Der Sketch sagt es')
  ok(sketch('RP2040', [['BTN1', 8], ['PWM_A', 9], ['SW1', 10]]).btn === '8' && sketch('RP2040', [['SW1', 10], ['PWM_A', 9]]).btn === '10', 'Taster werden weiter erkannt')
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
  { const ep = u.pads.find(p => p.num === '57')!, n = b.vias.filter(v => v.net === ep.net && Math.abs(v.at.x - ep.at.x) < ep.size.x / 2 && Math.abs(v.at.y - ep.at.y) < ep.size.y / 2).length; ok(n >= 4, `RP2040: ${n} Masse-Vias im Kühlpad, dem einzigen Masseanschluss des Chips`) }
  const at = (r: RegExp) => b.footprints.find(f => r.test(f.value))!.at, d = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.hypot(p.x - q.x, p.y - q.y)
  const net = (n: string) => b.nets.indexOf(n), r = b.footprints.find(f => /^R\d/.test(f.ref) && f.pads.some(p => p.net === net('RP_BOOT')))!
  ok(d(at(/^12MHz/), u.at) < 10.5, `Quarz ${d(at(/^12MHz/), u.at).toFixed(1)} mm neben der Chipmitte`)
  ok(d(r.at, at(/W25Q/)) < 8, `Widerstand am BOOTSEL-Taster ${d(r.at, at(/W25Q/)).toFixed(1)} mm neben dem Flash`)
}

console.log(failed ? `\n${failed} FEHLER` : '\nalles in Ordnung')
process.exit(failed ? 1 : 0)
