// Entwurfsprüfung:  npx tsx tests/review.ts
import { designReview } from '../src/core/review/review'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board, Footprint, Pad } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
let y = 0
function build(nets: string[], parts: [ref: string, value: string, pads: Record<string, string>, opt?: { lib?: string; pins?: Record<string, string>; at?: Record<string, [number, number]> }][]): Board {
  const b = emptyBoard('t', 80, 60); b.nets = ['', ...nets]
  for (const [ref, value, pads, opt] of parts) {
    y += 2
    const ps: Pad[] = Object.entries(pads).map(([num, net], i) => ({ num, type: 'smd', shape: 'rect', at: { x: 5 + i, y }, local: opt?.at?.[num] ? { x: opt.at[num][0], y: opt.at[num][1] } : { x: i, y: 0 }, ...(opt?.pins?.[num] ? { pin: opt.pins[num] } : {}), rot: 0, size: { x: 0.6, y: 0.6 }, rratio: 0, layers: ['F.Cu', 'F.Mask'], net: net ? b.nets.indexOf(net) : 0 }))
    const f: Footprint = { ref, value, lib: opt?.lib ?? '', at: { x: 5, y }, rot: 0, side: 'top', pads: ps, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false }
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

const find = (b: Board, r: string) => designReview(b).filter(f => f.rule === r)
const bad = (b: Board, r: string) => find(b, r).some(f => f.severity === 'error' || f.severity === 'warn')
const openPoint = (b: Board, re: RegExp) => find(b, 'review-offen').some(f => f.unknown === true && re.test(f.detail))
console.log('USB-C: Bauteilerkennung, Quelle, unbekannter Abschluss')
{
  const many: Record<string, string> = {}; for (let i = 1; i <= 20; i++) many[`A${i}`] = i === 5 ? 'IO37' : 'GND'; many.B5 = 'IO38'
  ok(!bad(build(['GND', 'IO37', 'IO38'], [['J4', 'Breakout', many]]), 'usbc-cc'), 'vielpoliger Stecker mit Pads A5 und B5 ist keine USB-C-Buchse')
  const src = (r: string) => build(['VBUS', 'GND', 'CC1', 'CC2'], [['J1', 'USB-C', { A4B9: 'VBUS', A1B12: 'GND', A5: 'CC1', B5: 'CC2' }], ['R1', r, { 1: 'CC1', 2: 'VBUS' }], ['R2', r, { 1: 'CC2', 2: 'VBUS' }]])
  ok(!bad(src('56k'), 'usbc-cc') && !bad(src('10k'), 'usbc-cc'), 'Quelle mit Rp 56 kΩ bzw. 10 kΩ nach 5 V: kein Befund')
  ok(bad(src('5k1'), 'usbc-cc'), 'Rp 5,1 kΩ nach 5 V passt zu keiner Stromstufe: Warnung')
  const named = build(['VBUS', 'GND'], [['J1', 'USB-C', { 1: 'VBUS', 2: '', 3: '', 4: 'GND' }, { pins: { 1: 'VBUS', 2: 'CC1', 3: 'CC2', 4: 'GND' } }]])
  ok(has(named, 'error:usbc-cc'), 'CC-Pins am Pinnamen erkannt, wenn die Pads nur Nummern tragen')
  const esd = build(['VBUS', 'GND', 'C1', 'C2'], [['J1', 'USB-C', { A4: 'VBUS', A1: 'GND', A5: 'C1', B5: 'C2' }], ['U1', 'USBLC6-2', { 1: 'C1', 2: 'C2', 3: 'GND' }]])
  ok(has(esd, 'error:usbc-cc'), 'Schutzbaustein am CC-Pin ist kein Controller: Fehler bleibt')
  const jp = build(['VBUS', 'GND', 'C1', 'C2'], [['J1', 'USB-C', { A4: 'VBUS', A1: 'GND', A5: 'C1', B5: 'C2' }], ['J2', 'Header', { 1: 'C1', 2: 'C2' }]])
  ok(!bad(jp, 'usbc-cc') && openPoint(jp, /USB-C-Abschluss.*J2/), 'CC führt nur zu einem Stecker: nicht geprüft statt Fehler')
}
console.log('I²C: Namen, 0 Ω, Parallelschaltung, offene Leitungen')
{
  const ics = (n: string, o = n): [string, string, Record<string, string>][] => [['U1', 'MCU', { 1: n, 3: '+3V3', 4: 'GND' }], ['U2', 'BME280', { 1: o, 3: '+3V3', 4: 'GND' }]]
  ok(bad(build(['+3V3', 'GND', 'SDA_3V3'], ics('SDA_3V3')), 'i2c-pullup'), 'SDA_3V3 ohne Pull-up: erkannt, obwohl der Name weitergeht')
  ok(find(build(['+3V3', 'GND', 'I2S0_RX_SDA'], ics('I2S0_RX_SDA')), 'i2c-pullup').length === 0, 'I2S0_RX_SDA ist kein I²C')
  ok(!bad(build(['+3V3', 'GND', 'SDA', 'SDA_X'], [...ics('SDA', 'SDA_X'), ['R9', '0R', { 1: 'SDA', 2: 'SDA_X' }], ['R1', '4k7', { 1: 'SDA_X', 2: '+3V3' }]]), 'i2c-pullup'), 'Pull-up hinter einer 0-Ω-Brücke zählt')
  const par = find(build(['+3V3', 'GND', 'SDA'], [...ics('SDA'), ['R1', '1k5', { 1: 'SDA', 2: '+3V3' }], ['R2', '1k5', { 1: 'SDA', 2: '+3V3' }]]), 'i2c-pullup')
  ok(par.length === 1 && /750 Ω.*zu klein/.test(par[0].title), 'zweimal 1,5 kΩ parallel = 750 Ω: zu klein (Minimum 967 Ω)')
  const out = find(build(['+3V3', 'GND', 'SDA'], [ics('SDA')[0], ['J1', 'Header', { 1: 'SDA' }]]), 'i2c-pullup')
  ok(out.length === 1 && out[0].severity === 'info', 'Leitung geht nur zum Stecker: Hinweis, keine Warnung')
  const jp = build(['+3V3', 'GND', 'SDA', 'N12'], [...ics('SDA'), ['R1', '4k7', { 1: 'SDA', 2: 'N12' }], ['JP1', 'Lötbrücke', { 1: 'N12', 2: '+3V3' }]])
  ok(!bad(jp, 'i2c-pullup') && openPoint(jp, /Pull-up an SDA.*N12/), 'Pull-up an unbekannter Schiene: nicht geprüft')
}
console.log('LEDs: mehrfarbig, 0 Ω, kleine Spannung')
{
  const rgb = (r: string[]) => build(['+5V', 'GND', 'KR', 'KG', 'KB'], [['D1', 'LED RGB', { 1: '+5V', 2: 'KR', 3: 'KG', 4: 'KB' }], ...(['KR', 'KG', 'KB'] as const).filter((_, i) => r[i]).map((n, i) => [`R${i + 1}`, r[i], { 1: n, 2: 'GND' }] as [string, string, Record<string, string>])])
  ok(!bad(rgb(['1k', '1k', '1k']), 'led-resistor') && bad(rgb(['1k', '1k', '']), 'led-resistor'), 'RGB-LED: fehlender Widerstand an einer Farbe wird gemeldet')
  ok(bad(rgb(['22R', '1k', '1k']), 'led-resistor'), 'RGB-LED: 22 Ω an 5 V ergibt zu viel Strom')
  const j = build(['+5V', 'GND', 'A'], [['D1', 'LED rot', { 1: 'GND', 2: 'A' }], ['R1', '0R', { 1: 'A', 2: '+5V' }]])
  ok(has(j, 'error:led-resistor'), 'eine 0-Ω-Brücke ist kein Vorwiderstand')
  const low = find(build(['+1V8', 'GND'], [['D1', 'LED gelb', { 1: 'GND', 2: '+1V8' }]]), 'led-resistor')
  ok(low.length === 1 && low[0].severity === 'warn' && !/brennt/.test(low[0].detail), 'LED direkt an 1,8 V brennt nicht durch: Warnung')
}
console.log('Adressierbare LEDs: Logikbausteine sind nicht alle Pegelwandler')
{
  const mk = (buf: string, vcc: string) => build(['+5V', '+3V3', 'GND', 'DATA', 'D5'], [['U1', 'ESP32-WROOM', { 1: '+3V3', 2: 'GND', 3: 'DATA' }], ['U2', buf, { 1: 'DATA', 2: 'D5', 3: vcc, 4: 'GND' }], ['LED1', 'WS2812B', { 1: '+5V', 2: '', 3: 'GND', 4: 'D5' }], ['C1', '100n', { 1: '+5V', 2: 'GND' }]])
  ok(bad(mk('SN74HC125DR', '+5V'), 'aled-level') && bad(mk('SN74HC04N', '+5V'), 'aled-level'), 'SN74HC125 und SN74HC04 an 5 V hinter 3,3 V: Warnung')
  ok(bad(mk('SN74LVC1G17DBVR', '+3V3'), 'aled-level'), 'SN74LVC1G17 an 3,3 V: Warnung')
  ok(['SN74AHCT1G125', 'SN74HCT245', 'SN74LV1T34', 'SN74LVC1T45', 'TXS0102'].every(x => !bad(mk(x, '+5V'), 'aled-level')), 'AHCT, HCT, LV1T, LVC1T45, TXS0102: kein Befund')
}
console.log('Quarz oder nicht')
{
  ok(find(build(['VBUS', 'GND', 'DP', 'DM'], [['X1', 'USB-Buchse', { 1: 'VBUS', 2: 'DM', 3: 'DP', 4: 'GND' }], ['U1', 'MCU', { 1: 'DM', 2: 'DP', 3: 'GND' }]]), 'xtal-caps').length === 0, 'Buchse mit dem Kürzel X ist kein Quarz')
  ok(find(build(['+3V3', 'GND', 'CLK'], [['Y1', '32.768kHz', { 1: '+3V3', 2: 'GND', 3: 'CLK', 4: '+3V3' }], ['U1', 'MCU', { 1: 'CLK', 2: 'GND' }]]), 'xtal-caps').length === 0, 'Oszillator mit Versorgung braucht keine Lastkondensatoren')
  const ser = build(['GND', 'X1', 'X2'], [['X3', '4.43MHz', { 1: 'X1', 2: 'X2' }], ['U1', 'TDA8501', { 1: 'X1', 2: 'GND' }], ['CV1', '5/30pF', { 1: 'X2', 2: 'GND' }]])
  ok(find(ser, 'xtal-caps').length === 0, 'Oszillator mit einem Anschluss, Quarz in Reihe mit Trimmer: kein Befund')
  const wb = find(build(['GND', 'X1', 'X2'], [['Y1', '32MHz', { 1: 'X1', 2: 'X2' }], ['U1', 'STM32WB55CG', { 1: 'X1', 2: 'X2', 3: 'GND' }]]), 'xtal-caps')
  ok(wb.length === 1 && wb[0].severity === 'ok' && /AN5042/.test(wb[0].source), 'STM32WB mit 32 MHz: Lastkondensatoren eingebaut, mit Quelle')
}
console.log('Regler: Schaltregler und richtige Anschlüsse')
{
  const pins = (l: string[]) => Object.fromEntries(l.map((n, i) => [String(i + 1), n]))
  const buck = (v: string, caps: boolean, names = ['VIN', 'GND', 'SW', 'FB', 'EN']) => build(['+12V', '+3V3', 'GND', 'SW', 'FB'], [['U1', v, { 1: '+12V', 2: 'GND', 3: 'SW', 4: 'FB', 5: '+12V' }, { pins: pins(names) }], ['L1', '10uH', { 1: 'SW', 2: '+3V3' }], ['R1', '100k', { 1: '+3V3', 2: 'FB' }], ['R2', '22k', { 1: 'FB', 2: 'GND' }], ['C1', '10u', { 1: '+12V', 2: 'GND' }], ...(caps ? [['C2', '22u', { 1: '+3V3', 2: 'GND' }] as [string, string, Record<string, string>]] : [])])
  for (const v of ['TPS54360DDAR', 'MP1584EN', 'LM2596S-ADJ', 'TLV62568DBVR']) ok(bad(buck(v, false), 'reg-caps') && !bad(buck(v, true), 'reg-caps'), `${v}: fehlender Ausgangskondensator gemeldet, Schaltknoten und FB nicht`)
  const boost = (caps: boolean) => build(['VBAT_3V7', '+9V', 'GND', 'SW', 'FB'], [['U1', 'TPS61088RHLR', { 1: 'VBAT_3V7', 2: 'GND', 3: 'SW', 4: 'FB', 5: '+9V' }, { pins: pins(['VIN', 'GND', 'SW', 'FB', 'VOUT']) }], ['L1', '1uH', { 1: 'VBAT_3V7', 2: 'SW' }], ['C1', '10u', { 1: 'VBAT_3V7', 2: 'GND' }], ...(caps ? [['C2', '22u', { 1: '+9V', 2: 'GND' }] as [string, string, Record<string, string>]] : [])])
  ok(bad(boost(false), 'reg-caps') && !bad(boost(true), 'reg-caps'), 'TPS61088RHLR (Aufwärtswandler): ebenso')
}
console.log('Gate und Reset')
{
  const g = (u: string, q = 'IRFS7530') => build(['+12V', 'GND', 'G', 'GX', 'OUT'], [['Q1', q, { G: 'G', D: 'OUT', S: 'GND' }], ['R1', '4R7', { 1: 'G', 2: 'GX' }], ['U1', u, { 1: 'GX', 2: 'GND', 3: '+12V' }]])
  ok(find(g('LM5109BMA'), 'gate-bleed').length === 0 && has(g('STM32F103'), 'info:gate-bleed'), 'Gate-Treiber hält das Gate selbst, Mikrocontroller nicht')
  ok(find(g('STM32F103', 'MPSA42 NPN'), 'gate-bleed').length === 0, 'Bipolartransistor hat kein Gate')
  const rst = (u: string, more: [string, string, Record<string, string>][] = []) => build(['+3V3', 'GND', 'NRST'], [['U1', u, { 1: 'NRST', 2: 'GND' }], ['C1', '100n', { 1: 'NRST', 2: 'GND' }], ...more])
  ok(find(rst('STM32F405'), 'reset-pull').every(f => f.severity === 'ok' && /RPU/.test(f.source)), 'STM32: Pull-up am NRST eingebaut, kein Hinweis')
  ok(has(rst('XYZ123', [['U2', 'ABC', { 1: 'NRST' }], ['J1', 'Debug', { 1: 'NRST' }]]), 'info:reset-pull'), 'auch bei mehreren Bausteinen und Stecker wird der fehlende Widerstand genannt')
}
console.log('Belegung und Netznamen')
{
  const q = (at: Record<string, [number, number]>, pins: Record<string, string>) => build(['A', 'B', 'C'], [['Q1', 'BC847', { 1: 'A', 2: 'B', 3: 'C' }, { lib: 'x:SOT-23', pins, at }]])
  const std: Record<string, [number, number]> = { 1: [-1, -0.95], 2: [-1, 0.95], 3: [1, 0] }, swap: Record<string, [number, number]> = { 1: [-1, 0.95], 2: [-1, -0.95], 3: [1, 0] }
  ok(has(q(std, { 1: 'E', 2: 'B', 3: 'C' }), 'error:pinout'), 'Pinnamen aus der Platinendatei: E und B vertauscht = Fehler')
  ok(has(q(swap, { 1: 'E', 2: 'B', 3: 'C' }), 'ok:pinout'), 'eigener Footprint mit passend umnummerierten Pads: in Ordnung')
  const ep = build(['+5V', '+3V3', 'GND'], [['U1', 'AP2112K-3.3', { 1: '+5V', 2: 'GND', 3: '+5V', 5: '+3V3', 21: 'GND', A1: 'GND' }, { lib: 'x:SOT-23-5', pins: { 1: 'VIN', 2: 'GND', 3: 'EN', 5: 'VOUT', 21: 'EP', A1: 'NC' } }]])
  ok(has(ep, 'ok:pinout'), 'Pads A1 und EP stören die Belegungsprüfung nicht')
  const sp = build(['GND', 'IO11', 'MOTR'], [['U1', 'MCU', { 1: 'IO11', 2: 'GND', 3: 'MOTR' }, { pins: { 1: 'IO11', 3: 'PA3' } }], ['U2', 'X', { 1: 'GND' }]])
  const s = find(sp, 'single-pin')
  ok(s.some(f => f.severity === 'info' && /IO11/.test(f.detail)) && s.some(f => f.severity === 'warn' && /MOTR/.test(f.detail) && !/IO11/.test(f.detail)), 'freier Portpin ist ein Hinweis, das benannte Netz MOTR eine Warnung')
}
{
  const b = build(['+5V', '+3V3', 'GND', 'SDA', 'A', 'X1', 'X2', 'NRST', 'G', 'VAR'], [['U1', 'ESP32', { 1: 'SDA', 2: 'GND', 3: 'NRST', 4: 'G', 5: 'X1', 6: 'X2' }], ['U2', 'BME280', { 1: 'SDA', 2: '+3V3' }], ['D1', 'LED', { 1: 'GND', 2: '+5V' }], ['Y1', '16MHz', { 1: 'X1', 2: 'X2' }], ['J1', 'USB-C', { A5: '', B5: '' }], ['Q1', 'AO3400', { 1: 'G', 2: 'GND', 3: 'VAR' }], ['U3', 'AMS1117-3.3', { 1: 'GND', 2: '+3V3', 3: '+5V' }], ['R1', '10R', { 1: '+5V', 2: 'GND' }, { lib: 'R_0603_1608Metric' }]])
  const l = designReview(b)
  ok(l.length > 8 && l.every(f => f.source && f.checked && f.limit), `jeder der ${l.length} Befunde nennt Prüfung, Grenze und Quelle`)
}

console.log(failed ? `\n${failed} Fehler` : '\nAlle Tests der Entwurfsprüfung bestanden')
process.exit(failed ? 1 : 0)
