// Kernspannung und Pegel der Pins: Was speist den Kern, was die Ein- und Ausgänge? (parts/corePins.ts)   npx tsx tests/kernspannung.ts
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board, Footprint, Pad } from '../src/core/model'
import { buildCircuit, emptyConfig } from '../src/core/circuit/build'
import { classify } from '../src/core/packages'
import { coreNets, ioNets } from '../src/core/parts/corePins'
import { designReview } from '../src/core/review/review'
import { supplyNet, type SimPart } from '../src/core/sim/translate'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
/** [Ref, Wert, Gehäuse, „Nummer/Name:Netz …"] */
type P = [string, string, string, string]
function build(parts: P[]): Board {
  const b = emptyBoard('t', 120, 90); b.nets = ['']
  const net = (n: string) => { if (!n) return 0; const i = b.nets.indexOf(n); if (i >= 0) return i; b.nets.push(n); return b.nets.length - 1 }
  parts.forEach(([ref, value, lib, pads], k) => {
    const l = pads.trim().split(/\s+/).map((t, i): Pad => { const [, num, name, n] = /^([^/:]+)(?:\/([^:]*))?:(.*)$/.exec(t)!; return { num, type: 'smd', shape: 'rect', at: { x: 5 + 1.27 * i, y: 4 * k + 3 }, local: { x: 1.27 * i, y: 0 }, rot: 0, size: { x: 0.6, y: 1 }, layers: ['F.Cu'], net: net(n), ...(name ? { pin: name } : {}) } as Pad })
    b.footprints.push({ ref, value, lib, at: { x: 5, y: 4 * k + 3 }, rot: 0, side: 'top', pads: l, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false } as unknown as Footprint)
  })
  return b
}
const names = (b: Board, s: Set<number>) => [...s].map(n => b.nets[n]).sort().join()
const part = (b: Board, r = 'U1') => b.footprints.find(f => f.ref === r)!
const list = (b: Board) => designReview(b).map(f => `${f.severity}:${f.rule}:${f.title} ${f.detail}`)
const C = (r: string, n: string): P => [r, '100nF', 'C:C_0603', `1:${n} 2:GND`], R = (r: string, v: string, a: string, b: string): P => [r, v, 'R:R_0603', `1:${a} 2:${b}`]
const rp = (gpio = 'IO', dvdd = '+1V1'): P => ['U1', 'RP2040', 'QFN-56', `1/IOVDD:+3V3 10/IOVDD:+3V3 48/USB_VDD:+3V3 43/ADC_AVDD:+3V3 44/VREG_VIN:+3V3 45/VREG_VOUT:+1V1 23/DVDD:${dvdd} 50/DVDD:${dvdd} 2/GPIO0:${gpio} 56/~{QSPI_SS}:SS 57/GND:GND`]
const adc = (dvdd: string, avdd: string, io = ''): P => ['U1', 'ADS9999', 'TSSOP-16', `1/AVDD:${avdd} 2/DVDD:${dvdd} 3/DOUT:SIG 4/GND:GND 5/SCLK: 6/DIN: 7/AIN0: 8/AIN1:${io ? ` 9/IOVDD:${io}` : ''}`]
const hc = (v: string): P => ['U2', '74HC04', 'SOIC-14', `1/1A:SIG 2/1Y:OUT 3/2A:GND 4/2Y: 5/3A:GND 6/3Y: 7/GND:GND 8/4Y: 9/4A:GND 10/5Y: 11/5A:GND 12/6Y: 13/6A:GND 14/VCC:${v}`]
const rails: P[] = [C('C1', '+3V3'), C('C2', '+5V'), C('C3', '+1V1'), ['J1', 'Klemme', 'Conn', '1:+5V 2:+3V3 3:GND 4:OUT']]

console.log('Was ist Kernspannung?')
{
  const of = (p: P) => { const b = build([p]); return names(b, coreNets(b, part(b))) + '|' + names(b, ioNets(b, part(b))) }
  ok(of(rp()) === '+1V1|+3V3', `RP2040: DVDD am eigenen Regler ist der Kern (${of(rp())})`)
  ok(of(adc('+3V3', '+5V')) === '|+3V3', `Wandler mit AVDD 5 V und DVDD 3,3 V: DVDD speist seine Digitalpins (${of(adc('+3V3', '+5V'))})`)
  ok(of(adc('+1V8', '+3V3', '+3V3')) === '+1V8|+3V3', `Codec mit eigener IO-Versorgung: DVDD ist der Kern (${of(adc('+1V8', '+3V3', '+3V3'))})`)
  ok(of(adc('+3V3', '+5V', '+3V3')) === '|+3V3', 'DVDD und IOVDD am selben Netz: keine Kernspannung')
  ok(of(rp('IO', '+3V3')) === '+1V1|+3V3', 'DVDD falsch an 3,3 V: Die Schiene bleibt Versorgung der Pins')
  ok(of(['U1', 'STM32F405RGT6', 'LQFP-64', '1/VDD:+3V3 2/VCAP_1:VC 3/VDDIO2:+1V8 4/VSS:GND']) === 'VC|', 'STM32: VCAP ist der Kern, VDDIO2 gilt nicht als Versorgung aller Pins')
  ok(of(adc('+3V3', '+5V').map((t, i) => i === 3 ? t + ' 20/VCAP1:CA 21/VCAP2:CB' : t) as P) === 'CA,CB|+3V3', 'Wandler mit eigenen VCAP-Pins: DVDD 3,3 V speist trotzdem seine Digitalpins')
  ok(of(['U1', 'ATMEGA32U4', 'TQFP-44', '14/VCC:+5V 2/UVCC:+5V 6/UCAP:UC 15/GND:GND']) === 'UC|', 'ATmega32U4: Am USB-Regler hängen keine Ein- und Ausgänge')
  ok(of(['U1', 'ATMEGA32U4', 'TQFP-44', '14/VCC:+3V3 2/UVCC:+3V3 6/UCAP:+3V3 15/GND:GND']) === '|', 'ATmega32U4 an 3,3 V mit UCAP an VCC: Die Schiene bleibt Versorgung')
  ok(of(['U1', 'NRF52840', 'QFN-73', '1/DEC4/DEC6:DA 2/DEC3_DEC5:DB 3/VDD:+3V3 4/GND:GND']) === 'DA,DB|', 'zusammengezogene Pinnamen: DEC4/DEC6')
  ok(of(['U1', 'WM9999', 'QFN-32', '1/DCVDD:+1V8 2/DBVDD:+3V3 3/AVDD:+3V3 4/GND:GND']) === '+1V8|+3V3', 'Codec mit DCVDD und DBVDD'); ok(of(['U1', 'WM9999', 'QFN-32', '1/DCVDD:+3V3 2/DBVDD:+3V3 3/AVDD:+3V3 4/GND:GND']) === '|+3V3', 'DCVDD und DBVDD am selben Netz: keine Kernspannung')
  ok(of(['U1', 'XC6SLX9', 'TQG144', '1/VCCINT:+1V2 2/VCCO_0:+3V3 3/VCCAUX:+3V3 4/GND:GND']) === '+1V2|+3V3', 'FPGA: VCCINT ist der Kern, VCCO_0 speist die Pins'); ok(of(['U1', 'CY8C4245', 'TQFP-44', '1/VDDD:+5V 2/VDDA:+5V 3/VCCD:VK 4/VSS:GND']) === 'VK|+5V', 'VCCD ist der Kern, VDDD die Versorgung')
  ok(of(['U1', 'TAS9999', 'TSSOP-28', '1/PVDD:+24V 2/DVDD:+3V3 3/GND:GND']) === '|+3V3', 'Endstufe mit PVDD 24 V: DVDD speist die Digitalpins')
  // AVDD am selben Netz widerlegt eine Kernspannung nicht: Bei diesem Codec laufen Analogteil und Kern an 1,8 V, die Pins an 3,3 V
  ok(of(adc('+1V8', '+1V8', '+3V3')) === '+1V8|+3V3', 'Codec mit AVDD und DVDD an 1,8 V: DVDD bleibt der Kern')
}
console.log('Weitere Pinnamen')
{
  const of = (value: string, pads: string) => { const b = build([['U1', value, 'QFN-48', pads + ' 48/GND:GND']]); return names(b, coreNets(b, part(b))) + '|' + names(b, ioNets(b, part(b))) }
  const l: [string, string, string][] = [
    ['ICE40UP5K', '5/VCC:+1V2 33/VCCIO_0:+3V3 22/SPI_VCCIO1:+3V3', '|+3V3'], ['AD7606', '1/AVCC:+5V 23/VDRIVE:+3V3', '|+3V3'], ['LAN8720A', '9/VDDIO:+3V3 6/VDDCR:VK 1/VDD2A:+3V3', 'VK|+3V3'], ['LAN8720A', '9/VDDIO:+1V8 6/VDDCR:VK 1/VDD2A:+3V3', 'VK|+1V8'],
    ['ES8311', '3/PVDD:+3V3 4/DVDD:+1V8 11/AVDD:+3V3', '+1V8|+3V3'], ['ES8311', '3/PVDD:+3V3 4/DVDD:+3V3 11/AVDD:+3V3', '|+3V3'], ['AK4493EQ', '1/TVDD:+3V3 2/DVDD:+1V8 3/AVDD:+3V3', '+1V8|+3V3'], ['TAS5805M', '1/PVDD:+24V 2/DVDD:+3V3 3/AVDD:VA', '|+3V3'], ['DP83848', '1/IOVDD33:+3V3 2/AVDD33:+3V3', '|+3V3']
  ]
  for (const [v, p, want] of l) ok(of(v, p) === want, `${v}: ${want} (${of(v, p)})`)
}
console.log('Pegel')
{
  const lv = (p: P, v = '+5V') => list(build([p, hc(v), ...rails])).filter(x => /logic-level/.test(x))
  ok(lv(rp('SIG')).some(x => /U1 \(3,3 V\)/.test(x)), 'RP2040 treibt 74HC04 an 5 V: Pegel zu niedrig, gerechnet mit 3,3 V')
  ok(!lv(rp('SIG'), '+3V3').length, 'RP2040 treibt 74HC04 an 3,3 V: in Ordnung')
  ok(lv(adc('+3V3', '+5V')).some(x => /U1 \(3,3 V\)/.test(x)), 'Wandler mit DVDD 3,3 V treibt 74HC04 an 5 V: Pegel zu niedrig')
  ok(!lv(adc('+5V', '+5V')).length, 'Wandler ganz an 5 V: in Ordnung')
  const vcap = adc('+3V3', '+5V').map((t, i) => i === 3 ? t + ' 20/VCAP1:CA 21/VCAP2:CB' : t) as P
  ok(lv(vcap).some(x => /U1 \(3,3 V\)/.test(x)), 'Wandler mit VCAP-Pins und DVDD 3,3 V treibt 74HC04 an 5 V: Pegel zu niedrig'); ok(!lv(vcap, '+3V3').length, 'derselbe an 3,3 V: in Ordnung')
  // Empfänger mit eigener Versorgung der Pins: Es zählt VCCIO, nicht VCC
  const rx = (io: string): P => hc('+5V').map((t, i) => i === 3 ? t.replace('12/6Y:', `12/VCCIO:${io}`) : t) as P, to = (io: string) => list(build([rp('SIG'), rx(io), ...rails])).filter(x => /logic-level/.test(x))
  ok(to('+5V').length === 1, `Empfänger ganz an 5 V: Pegel zu niedrig (${to('+5V').length})`); ok(!to('+3V3').length, 'Empfänger mit VCCIO 3,3 V: in Ordnung')
}
console.log('Ströme und Spannungen am Controllerpin')
{
  const opt = (r: string): P[] => [rp('IO'), R('R1', r, 'IO', 'LED'), ['U3', 'LTV-817S', 'SMD-4', '1/A:LED 2/K:GND 3/E:GND 4/C:OUT'], R('R2', '10k', 'OUT', '+3V3'), ...rails]
  const l = list(build(opt('22'))); ok(l.some(x => /opto-current/.test(x) && /an 3,3 V/.test(x)) && !l.some(x => /an 1,1 V/.test(x)), 'Optokoppler über 22 Ω am RP2040: Überstrom, gerechnet mit 3,3 V')
  ok(!list(build(opt('330'))).some(x => /opto-current/.test(x)), 'mit 330 Ω: still')
  const samd = (v: string): P => ['U1', 'ATSAMD21G18A', 'TQFP-48', `1/VDDIO:+3V3 2/VDDIN:+3V3 3/VDDANA:+3V3 4/VDDCORE:${v} 5/GND:GND 6/PA02:SIG 7/PA30:SWCLK 8/PA31:SWDIO 9/~{RESET}:RST`]
  const up = list(build([samd('+1V2'), R('R1', '10k', 'P', '+3V3'), R('R2', '1k', 'P', 'SIG'), C('C9', '+1V2'), ...rails])).filter(x => /pin-voltage/.test(x))
  ok(!up.length, `SAMD21: Pull-up an 3,3 V ist für seine Pins richtig, die 1,2 V des Kerns zählen nicht${up.length ? ': ' + up[0].slice(0, 160) : ''}`)
}
console.log('Simulation')
{
  const v: Record<string, number> = { '+3V3': 3.3, '+1V1': 1.1, GND: 0 }, sp = (seed?: object): SimPart => ({ ref: 'U1', value: 'RP2040', pads: [{ num: '23', net: '+1V1' }, { num: '45', net: '+1V1' }, { num: '1', net: '+3V3' }, { num: '57', net: 'GND' }], roles: { 23: 'DVDD', 45: 'VREG_VOUT', 1: 'IOVDD', 57: 'GND' }, ...(seed ? { seed } : {}) }) as SimPart
  ok(supplyNet(sp(), n => n === 'GND', n => v[n])?.net === '+3V3', 'Der Baustein zieht seinen Strom aus 3,3 V, auch wenn der Kernpin zuerst kommt')
  const b = build([rp('IO', 'KERN'), ...rails]); part(b).pads.find(p => p.num === '45')!.net = b.nets.indexOf('KERN')
  const pins = buildCircuit(b, new Map(b.footprints.map(f => [f.ref, classify(f)])), {}, emptyConfig()).pins.filter(p => p.ref === 'U1').map(p => p.net)
  ok(pins.includes('IO') && !pins.includes('KERN'), `Prüfstand: Der Kernanschluss ist kein GPIO (${pins.join(', ')})`)
}
console.log(failed ? `\n${failed} FEHLER` : '\nKernspannung: alles in Ordnung')
process.exit(failed ? 1 : 0)
