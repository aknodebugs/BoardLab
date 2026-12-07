// Entwurfsprüfung:  npx tsx tests/review.ts
import { designReview } from '../src/core/review/review'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board, Footprint, Pad } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
let y = 0
function build(nets: string[], parts: [ref: string, value: string, pads: Record<string, string>][]): Board {
  const b = emptyBoard('t', 80, 60); b.nets = ['', ...nets]
  for (const [ref, value, pads] of parts) {
    y += 2
    const ps: Pad[] = Object.entries(pads).map(([num, net], i) => ({ num, type: 'smd', shape: 'rect', at: { x: 5 + i, y }, local: { x: i, y: 0 }, rot: 0, size: { x: 0.6, y: 0.6 }, rratio: 0, layers: ['F.Cu', 'F.Mask'], net: net ? b.nets.indexOf(net) : 0 }))
    const f: Footprint = { ref, value, lib: '', at: { x: 5, y }, rot: 0, side: 'top', pads: ps, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false }
    b.footprints.push(f)
  }
  return b
}
const rules = (b: Board) => designReview(b).map(f => `${f.severity}:${f.rule}`)
const has = (b: Board, r: string) => rules(b).includes(r)

console.log('USB-C')
ok(has(build(['VBUS', 'GND'], [['J1', 'USB-C', { A4: 'VBUS', A1: 'GND', A5: '', B5: '' }]]), 'error:usbc-cc'), 'CC offen: Fehler')
ok(has(build(['VBUS', 'GND', 'CC'], [['J1', 'USB-C', { A4: 'VBUS', A1: 'GND', A5: 'CC', B5: 'CC' }], ['R1', '5k1', { 1: 'CC', 2: 'GND' }]]), 'error:usbc-cc'), 'CC1 und CC2 an einem Widerstand: Fehler')
{
  const good = build(['VBUS', 'GND', 'CC1', 'CC2'], [['J1', 'USB-C', { A4: 'VBUS', A1: 'GND', A5: 'CC1', B5: 'CC2' }], ['R1', '5.1k', { 1: 'CC1', 2: 'GND' }], ['R2', '5k1', { 1: 'CC2', 2: 'GND' }]])
  ok(!rules(good).some(r => r.includes('usbc')), 'zwei mal 5,1 kΩ: kein Befund')
  good.footprints[2].value = '10k'
  ok(has(good, 'warn:usbc-cc'), '10 kΩ statt 5,1 kΩ: Hinweis')
}
console.log('I²C')
ok(has(build(['+3V3', 'GND', 'SDA', 'SCL'], [['U1', 'MCU', { 1: 'SDA', 2: 'SCL', 3: '+3V3', 4: 'GND' }], ['U2', 'BME280', { 1: 'SDA', 2: 'SCL', 3: '+3V3', 4: 'GND' }]]), 'warn:i2c-pullup'), 'Bus ohne Pull-ups')
{
  const b = build(['+3V3', 'GND', 'SDA', 'SCL'], [['U1', 'MCU', { 1: 'SDA', 2: 'SCL', 3: '+3V3', 4: 'GND' }], ['U2', 'BME280', { 1: 'SDA', 2: 'SCL', 3: '+3V3', 4: 'GND' }], ['R1', '4k7', { 1: 'SDA', 2: '+3V3' }], ['R2', '470R', { 1: 'SCL', 2: '+3V3' }]])
  const f = designReview(b).filter(x => x.rule === 'i2c-pullup')
  ok(f.length === 1 && /R2.*zu klein/.test(f[0].title) && /UM10204/.test(f[0].source), '4,7 kΩ passt, 470 Ω ist zu klein – mit Quelle')
}
console.log('LEDs')
ok(has(build(['+5V', 'GND'], [['D1', 'LED rot', { 1: 'GND', 2: '+5V' }]]), 'error:led-resistor'), 'LED direkt an 5 V: Fehler')
{
  const b = build(['+12V', 'GND', 'N1'], [['D1', 'LED rot', { 1: 'GND', 2: 'N1' }], ['R1', '100R', { 1: 'N1', 2: '+12V' }]])
  const f = designReview(b).find(x => x.rule === 'led-resistor')
  ok(!!f && /100 mA/.test(f.title), '100 Ω an 12 V: rund 100 mA gemeldet')
  b.footprints[1].value = '2k2'
  ok(!rules(b).some(r => r.includes('led')), '2,2 kΩ an 12 V: kein Befund')
}
console.log('Adressierbare LEDs')
{
  const mk = (extra: [string, string, Record<string, string>][] = [], din = 'DATA') => build(['+5V', '+3V3', 'GND', 'DATA', 'D2', 'DSH'], [['U1', 'ESP32-WROOM', { 1: '+3V3', 2: 'GND', 3: 'DATA' }], ['LED1', 'WS2812B', { 1: '+5V', 2: 'D2', 3: 'GND', 4: din }], ['LED2', 'WS2812B', { 1: '+5V', 2: '', 3: 'GND', 4: 'D2' }], ...extra])
  const r1 = rules(mk())
  ok(r1.includes('warn:aled-level') && r1.includes('warn:aled-cap'), '3,3-V-Signal direkt an 5-V-LEDs und kein Stützkondensator')
  const r2 = rules(mk([['C1', '100n', { 1: '+5V', 2: 'GND' }], ['U2', 'SN74AHCT1G125', { 1: 'DATA', 2: 'DSH', 3: '+5V', 4: 'GND' }]], 'DSH'))
  ok(!r2.some(r => r.includes('aled')), 'mit Pegelwandler und Kondensator: kein Befund')
}
console.log('Quarz, Regler, Gate, lose Netze')
ok(has(build(['GND', 'X1', 'X2'], [['Y1', '16MHz', { 1: 'X1', 2: 'X2' }], ['U1', 'MCU', { 1: 'X1', 2: 'X2', 3: 'GND' }], ['C1', '22p', { 1: 'X1', 2: 'GND' }]]), 'warn:xtal-caps'), 'Quarz mit nur einem Lastkondensator')
ok(has(build(['+5V', '+3V3', 'GND'], [['U1', 'AMS1117-3.3', { 1: 'GND', 2: '+3V3', 3: '+5V' }], ['C1', '10u', { 1: '+5V', 2: 'GND' }]]), 'warn:reg-caps'), 'Regler ohne Ausgangskondensator')
ok(has(build(['+12V', 'GND', 'G', 'OUT'], [['Q1', 'IRLZ44N', { 1: 'G', 2: 'OUT', 3: 'GND' }], ['U1', 'ESP32', { 1: 'G', 2: 'GND' }]]), 'info:gate-bleed'), 'Gate direkt am Mikrocontroller: Hinweis')
ok(!has(build(['+12V', 'GND', 'G', 'OUT'], [['Q1', 'IRLZ44N', { 1: 'G', 2: 'OUT', 3: 'GND' }], ['U1', 'ESP32', { 1: 'G', 2: 'GND' }], ['R1', '10k', { 1: 'G', 2: 'GND' }]]), 'info:gate-bleed'), 'mit 10 kΩ nach GND: kein Hinweis')
ok(has(build(['GND', 'LED_EN'], [['U1', 'MCU', { 1: 'LED_EN', 2: 'GND' }], ['U2', 'X', { 1: 'GND' }]]), 'warn:single-pin'), 'benanntes Netz mit einem Anschluss')
ok(designReview(build(['GND'], [])).length === 0, 'leere Platine: kein Befund')

console.log(failed ? `\n${failed} Fehler` : '\nAlle Tests der Entwurfsprüfung bestanden')
process.exit(failed ? 1 : 0)
