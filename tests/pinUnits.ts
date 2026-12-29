// Zusammengehörige Signale (TX/RX, SDA/SCL, SPI, CAN, Motorbrücke) liegen auf einer Einheit des Controllers – im Plan, beim
// Pintausch nach der Lage und auf der fertigen Platine:  npx tsx tests/pinUnits.ts
import { swapPins } from '../src/core/design/layout/pinswap'
import { signalGroups, swapRules, unitOf, unitProblems } from '../src/core/design/pinUnits'
import { planDesign } from '../src/core/design/plan'
import { parseRequirements } from '../src/core/design/requirements'
import type { Board } from '../src/core/model'
import { Session } from '../src/mcp/session'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
type Gpio = { signal: string; pin: string; need?: string; allowed?: string[] }[]
/** Erlaubte Paare, von Hand aus den Datenblättern (unabhängig von pinUnits.ts): je Einheit alle Pins */
const SHEET: Record<string, Record<string, string[]>> = {
  stm32f103: { USART3: ['PB10', 'PB11'], USART2: ['PA2', 'PA3'], I2C1: ['PB6', 'PB7'], CAN: ['PB8', 'PB9'], SPI1: ['PA5', 'PA6', 'PA7'], SPI2: ['PB13', 'PB14', 'PB15'], TIM1: ['PA8', 'PA9', 'PA10'], TIM3: ['PA6', 'PA7', 'PB0', 'PB1'] },
  pico: { UART0: ['GPIO0', 'GPIO1'], I2C0: ['GPIO4', 'GPIO5'], SPI0: ['GPIO16', 'GPIO20', 'GPIO2', 'GPIO6', 'GPIO18', 'GPIO22', 'GPIO3', 'GPIO7', 'GPIO19'], SPI1: ['GPIO8', 'GPIO12', 'GPIO28_ADC2', 'GPIO10', 'GPIO14', 'GPIO26_ADC0', 'GPIO11', 'GPIO15', 'GPIO27_ADC1'], ...Object.fromEntries(Array.from({ length: 8 }, (_, k) => ['PWM' + k, [2 * k, 2 * k + 1, 2 * k + 16, 2 * k + 17].filter(n => n < 23).map(n => 'GPIO' + n)])) },
  stm32g431: { USART3: ['PB10', 'PB11'], USART2: ['PA2', 'PA3'], I2C2: ['PA8', 'PA9'], FDCAN1: ['PA11', 'PA12'], SPI1: ['PA5', 'PA6', 'PA7'], SPI2: ['PB13', 'PB14', 'PB15'], TIM1: ['PA8', 'PA9', 'PA10'], TIM3: ['PA6', 'PA7', 'PB0', 'PB1'], TIM4: ['PB7', 'PB9'], TIM15: ['PB14', 'PB15'] },
  atmega328: { USART0: ['PD0', 'PD1'], TWI: ['PC4', 'PC5'], Timer0: ['PD5', 'PD6'], Timer1: ['PB1', 'PB2'] }
}
SHEET.picow = SHEET.pico
SHEET.rp2040 = Object.fromEntries(Object.entries(SHEET.pico).map(([k, v]) => [k, v.map(p => p.replace('_ADC', '/ADC'))]))
SHEET.rp2040.SPI0.push('GPIO23'); SHEET.rp2040.SPI1.push('GPIO24')
const pairs = (gpio: Gpio) => signalGroups(gpio.map(g => g.signal)).map(gr => ({ name: [...gr.roles.keys()].join('/'), pins: [...gr.roles.keys()].map(s => gpio.find(g => g.signal === s)!.pin) }))
const split = (mcu: string, gpio: Gpio) => !SHEET[mcu] ? [] : pairs(gpio).filter(p => !Object.values(SHEET[mcu]).some(u => p.pins.every(x => u.includes(x))))
const plan = (t: string) => { const r = parseRequirements(t).req; return { mcu: r.mcu, p: planDesign(r) } }

console.log('Gruppen und Regeln')
ok(signalGroups(['RS485_TX', 'RS485_RX', 'RS485_DE', 'SDA', 'SCL', 'CAN_TX', 'CAN_RX', 'SD_SCK', 'SD_MOSI', 'SD_MISO', 'SD_CS', 'M1_IN1', 'M1_IN2', 'LED1']).map(g => g.kind + g.roles.size).join() === 'UART2,I²C2,CAN2,SPI3,PWM2', 'TX/RX, SDA/SCL, CAN, SPI und Motorbrücke als Gruppen erkannt, DE und CS sind frei')
const u = (o: Record<string, string>, need?: string) => Object.entries(o).map(([signal, pin]) => ({ signal, pin, need }))
ok(unitProblems('stm32f103', u({ RS485_TX: 'PB10', RS485_RX: 'PA3' })).some(p => p.strict) && !unitProblems('stm32f103', u({ RS485_TX: 'PA2', RS485_RX: 'PA3' })).length && !unitProblems('esp32s3', u({ RS485_TX: 'IO4', RS485_RX: 'IO40' })).length, 'STM32: TX an USART3 und RX an USART2 beanstandet, ESP32 frei')
ok(unitProblems('pico', u({ LOAD1: 'GPIO2', LOAD2: 'GPIO18' }, 'pwm')).length === 1 && unitProblems('pico', u({ LOAD1: 'GPIO2', LOAD2: 'GPIO19' }, 'pwm')).length === 0, 'Pico: GPIO2 und GPIO18 sind derselbe PWM-Kanal')

console.log('Pläne')
for (const mc of ['STM32F103', 'STM32G431', 'RP2040', 'Raspberry Pi Pico', 'ATmega328P', 'ESP32-S3']) for (const t of ['RS485, I2C und 4 LEDs an 12 V', '2 DC-Motoren 9 V je 0,8 A und 2 LEDs, 12 V', 'SD-Karte, RFID-Leser und I2C an 12 V']) {
  const { mcu, p } = plan(`${mc} mit ${t}`); if (p.blocking.length) continue
  const s = split(mcu, p.gpio); ok(!s.length && new Set(p.gpio.map(g => g.pin)).size === p.gpio.length, `${mc} mit ${t}: ${pairs(p.gpio).map(x => `${x.name} an ${x.pins.join('/')}`).join(', ')}${s.length ? ' – getrennt: ' + s.map(x => x.name).join() : ''}`)
}
{
  const { p } = plan('ATmega328P mit 4 Lastausgängen je 1 A mit PWM und Frequenzmessung, 12 V')
  ok(p.warnings.some(w => /zählt mit Timer1/.test(w)), 'ATmega328P: Zähler und PWM am selben Zeitgeber wird gemeldet')
}

console.log('Pintausch nach der Lage')
{
  // Controller mit USART3 links, USART2 rechts; die Gegenstelle sitzt rechts, RX etwas näher an PA3 als TX an PA2
  const { mcu, p } = plan('STM32F103 mit RS485 und 2 LEDs an 12 V'), names = [...new Set(p.gpio.flatMap(g => g.allowed!))], right = ['PA2', 'PA3']
  const nets = ['', ...p.gpio.map(g => g.signal)], pad = (num: string, x: number, y: number, net: number) => ({ num, pin: num, at: { x, y }, net, type: 'smd', size: { x: 1, y: 0.3 }, layers: ['F.Cu'], rot: 0 })
  let l = 0
  const mk = (at: (s: string) => [number, number]) => ({ nets, footprints: [
    { ref: 'U1', at: { x: 0, y: 0 }, pads: names.map(n => { const i = p.gpio.findIndex(g => g.pin === n) + 1; return right.includes(n) ? pad(n, 5, right.indexOf(n), i) : pad(n, -5, (l++ % 40) * 0.5 - 8, i) }) },
    ...p.gpio.map((g, i) => ({ ref: 'X' + i, at: { x: 0, y: 0 }, pads: [pad('1', ...at(g.signal), i + 1)] }))
  ] }) as unknown as Board
  const b = mk(s => /_TX/.test(s) ? [40, 0] : /_RX/.test(s) ? [40, 1] : [-40, 0]), sig = p.gpio.map(g => ({ signal: g.signal, pin: g.pin, can: (x: string) => g.allowed!.includes(x) }))
  const r = swapPins(b, 0, sig, names, swapRules(mcu, p.gpio)), at = r?.pins ?? {}
  ok(at.RS485_TX === 'PA2' && at.RS485_RX === 'PA3', `USART3 → USART2 als Paar (${at.RS485_TX}/${at.RS485_RX})`)
  const one = swapPins(mk(s => /_RX/.test(s) ? [40, 1] : [-40, 0]), 0, sig, names, swapRules(mcu, p.gpio)), g2 = p.gpio.map(g => ({ ...g, pin: one?.pins[g.signal] ?? g.pin }))
  ok(!split(mcu, g2).length && !unitProblems(mcu, g2).length, 'zieht nur RX nach rechts, bleiben beide zusammen')
  ok(unitOf(mcu, signalGroups(['RS485_TX', 'RS485_RX'])[0], s => at[s]) === 'USART2', 'Einheit benannt')
}

console.log('Fertige Platine je Controller')
for (const t of ['STM32F103 mit RS485, I2C, CAN und 4 Lastausgängen je 1 A an 24 V', 'STM32F103 mit 2 DC-Motoren 9 V je 0,8 A, RS485 und 2 LEDs, 12 V', 'Raspberry Pi Pico mit RS485, SD-Karte, I2C und 3 LEDs an 12 V', 'Raspberry Pi Pico mit 3 DC-Motoren 6 V je 0,8 A und I2C, 12 V', 'ATmega328P mit RS485, I2C und 4 LEDs an 12 V']) {
  const s = new Session(), req = parseRequirements(t).req, out = s.buildDesign({ requirements: req, text: '', route: false }) as unknown as { gpio: Gpio; pins_swapped?: string }
  const nl = s.schematicNetlist(), on = (g: Gpio[number]) => nl.nets.some(n => n.name === g.signal && n.pins.some(q => q.endsWith(`(${g.pin})`))), s1 = split(req.mcu, out.gpio)
  ok(out.gpio.length > 0 && out.gpio.every(on) && !s1.length, `${t}: ${pairs(out.gpio).map(x => `${x.name} an ${x.pins.join('/')}`).join(', ')}${out.pins_swapped ? ' (getauscht)' : ''}${s1.length ? ' – getrennt: ' + s1.map(x => x.name).join() : ''}`)
}
console.log(failed ? `\n${failed} Fehler` : '\nPin-Einheiten: alles in Ordnung')
process.exit(failed ? 1 : 0)
