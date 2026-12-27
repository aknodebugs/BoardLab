// Netznamen: Schiene, Signal oder Masse – eine Tabelle für alle Prüfungen:  npx tsx tests/netzrollen.ts
import { netStats } from '../src/core/checks'
import { guessPowerNet } from '../src/core/edit/layers'
import { supplyNets } from '../src/core/emc/decoupling'
import { carriesPower, netRole } from '../src/core/netNames'
import { railVoltage } from '../src/core/parts/resolve'
import { designReview } from '../src/core/review/review'
import { netVoltages } from '../src/core/review/voltages'
import { deratingChecks } from '../src/core/review/derating'
import { translateBoard } from '../src/core/sim/translate'
import { isGnd, isSupplyName } from '../src/core/schematic/powerNames'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { defaultFpSpec, genFootprint } from '../src/core/library/fpgen'
import type { Board, Footprint } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const wrong = (l: string[], f: (n: string) => boolean) => l.filter(n => !f(n)).join(' ')
const stat = (n: string) => !!netStats({ ...emptyBoard('x'), nets: ['', n] }).find(s => s.name === n)?.power
const emc = (n: string) => supplyNets({ ...emptyBoard('x'), nets: ['', n] }, new Set(), () => false).size > 0

console.log('Eine Tabelle, überall dieselbe Einordnung')
const RAIL = ('+3V3 3V3 3.3V +3,3V VCC VDD VDDA VDDIO VCC_3V3 VCC3V3 3V3_AON 5V_USB VBUS USB_VBUS VBUS_IN VIN VIN_12V VBAT +BATT VBAT+ BAT+ BATT+ VSYS VMOT VM PVDD AVDD DVDD VDD_CORE VDD33 VDD_3V3 VCORE VOUT VOUT_5V '
  + 'V_IN V_BAT V_USB V_SYS V_LOAD VPOE VS VPP 12V_FUSED 24V +24V V33 V5 V3P3 P3V3 P5V0 1V8 0V9 PWR_IN PWR DC_IN HV VLED LED_VCC SYS_3V3 USB_5V MAIN_5V AUX_12V A3V3 +VDC VAA VTT VDDQ 5VSB +5VA 5V0 +5V_ISO VCC1 3V3A V+ VSUP VDRV VCCA VRTC VCC_BAT VDD_SDIO /Netzteil/+5V').split(' ')
const SIGNAL = ('LED_3V3 LED3V3 SDA_3V3 SCL_3V3 UART_TX_3V3 EN_3V3 3V3_EN 3V3_PG EN3V3 5V_DET VBUS_DET VBUS_SENSE VIN_MON VBAT_ADC VBAT_MEAS PWM_12V RELAY_12V RELAIS_12V FAN_12V MOSI_1V8 BUZZER_5V VIN_OK 3V3_LED 5V_LED PWR_LED PWR_BTN PWR_EN '
  + 'PWR_GOOD PWR_ON VDD_EN VCC_EN USB_DP USB_D+ CAN+ D+ OUT+ SPK+ +IN IN+ HVSYNC VSYNC VS_SYNC VMOSI VMAIN_KEY 5V_TX 5V_DATA 12V_PWM DATA_5V WS2812_5V LED_5V LED_12V LED_VCC_K VOUT_FB VSENSE HV_EN BATT_LOW BAT_STAT BAT_LED VBUS_VALID 3V3_CS VSWITCH '
  + 'VCC_FAULT PWRKEY PWR_KEY BATTERY_LEVEL VMON 3V3_SDA 3V3_SCL 3V3_MOSI 3V3_IRQ GATE_VBUS GPIO4_3V3 0-10V SDA RESET Net-(R1-2)').split(' ')
const GND = 'GND AGND DGND PGND GNDA GND_ISO VSS VSSA AVSS 0V GNDPWR GND1 ISOGND GND_USB MASSE LGND SGND GND_LED GNDREF CHASSIS_GND GND-ISO USB_GND SIG_GND VSS_IO MGND HGND RFGND GND@1 5V_GND /x/USB_GND'.split(' ')
const MEASURE = 'GND_DET GND_SENSE GNDSENSE GNDSENSE_A PGND_SNS'.split(' ')
ok(!wrong(RAIL, n => isSupplyName(n) && stat(n) && emc(n) && !isGnd(n)), 'Schienen: Schaltplan, Strombreite und Entkopplung einig ' + wrong(RAIL, n => isSupplyName(n) && stat(n) && emc(n) && !isGnd(n)))
ok(!wrong(SIGNAL, n => !isSupplyName(n) && !stat(n) && !emc(n) && !isGnd(n) && railVoltage(n) === undefined), 'Signale sind nirgends eine Versorgung ' + wrong(SIGNAL, n => !isSupplyName(n) && !stat(n) && !emc(n) && !isGnd(n) && railVoltage(n) === undefined))
ok(!wrong(GND, n => isGnd(n) && stat(n) && railVoltage(n) === 0 && !isSupplyName(n)), 'Masse, auch mit Vorsatz ' + wrong(GND, n => isGnd(n) && stat(n) && railVoltage(n) === 0 && !isSupplyName(n)))
ok(!wrong(MEASURE, n => !isGnd(n) && railVoltage(n) === undefined), 'Messleitungen an der Masse sind keine Masse ' + wrong(MEASURE, n => !isGnd(n) && railVoltage(n) === undefined))
ok(netRole('SDA_3V3').volts === 3.3 && netRole('FAN_12V').load === true && netRole('EN_3V3').volts === undefined, 'Pegel eines Signals bleibt bekannt, ohne Schiene zu sein')
ok(railVoltage('V3P3') === 3.3 && railVoltage('N12V') === -12 && railVoltage('5V_VIN') === undefined && isSupplyName('5V_VIN') && railVoltage('24VAC') === undefined, 'Sonderformen: V3P3, N12V, Wandlereingang, Wechselspannung')
ok(['BAT-', 'V-', 'HV-', 'DC-'].every(n => carriesPower(n) && !isSupplyName(n)) && netRole('VREF').kind === 'ref' && !stat('VREF') && emc('VREF'), 'Rückleiter tragen Strom, sind aber keine Plusschiene; Bezugsspannung nur für den Kondensator')
ok(guessPowerNet({ ...emptyBoard('x'), nets: ['', '3V3_EN', '+24V', 'GND'] }) === '+24V', 'Vorschlag für die Versorgungslage')

console.log('Folgen auf der Platine')
type P = [ref: string, value: string, fp: string, nets: Record<string, string>, pins?: Record<string, string>]
const build = (parts: P[]): Board => {
  const nets = ['', ...new Set(parts.flatMap(p => Object.values(p[3])))], b = { ...emptyBoard('t'), nets }
  b.footprints = parts.map(([ref, value, lib, on, names], i): Footprint => {
    const n = Object.keys(on).length, f = genFootprint({ ...defaultFpSpec(n === 2 ? 'chip' : 'dual'), name: lib, n: n % 2 ? n + 1 : n })
    return { ...f, lib, ref, value, at: { x: i * 8, y: 0 }, pads: f.pads.map(p => ({ ...p, at: { x: p.at.x + i * 8, y: p.at.y }, net: on[p.num] ? nets.indexOf(on[p.num]) : 0, ...(names?.[p.num] ? { pin: names[p.num] } : {}) })) }
  })
  return b
}
const J: P = ['J1', 'Klemme', 'J:PinHeader_1x02', { 1: '+3V3', 2: 'GND' }], LED = 'LED:LED_0603_1608Metric', R = 'R:R_0603_1608Metric', C = 'C:C_0603_1608Metric'
const led = (net: string) => designReview(build([J, ['R1', '68', R, { 1: '+3V3', 2: net }], ['D1', 'rot', LED, { 1: 'GND', 2: net }, { 1: 'K', 2: 'A' }]])).filter(f => f.rule === 'led-resistor')
ok(['LED_A', 'LED_3V3', '3V3_LED', 'RELAIS_12V'].every(n => !led(n).length), 'LED hinter Vorwiderstand: keine Meldung, egal wie das Netz heißt')
ok(led('+5V').length === 1, 'LED direkt an einer Schiene: weiter ein Fehler')
const volt = (b: Board, n: string) => netVoltages(b).get(b.nets.indexOf(n))?.v
ok(volt(build([J, ['R1', '1k', R, { 1: '+24V', 2: 'RELAIS_12V' }]]), 'RELAIS_12V') === undefined, 'RELAIS_12V hinter 1 kΩ: Spannung unbekannt statt 12 V')
ok(deratingChecks(build([['R1', '1k', R, { 1: '+24V', 2: 'RELAIS_12V' }]])).every(x => x.rule !== 'derate-rpower' || x.state === 'unknown'), 'Verlust am Widerstand dorthin wird nicht aus dem Namen gerechnet')
ok(volt(build([J, ['C1', '10u', C, { 1: 'LED_5V', 2: 'GND' }]]), 'LED_5V') === 5, 'LED_5V mit Stützkondensator: Schiene')
ok(volt(build([['U1', 'XY', 'U:SOIC-4', { 1: 'FAN_12V', 2: 'GND', 3: 'A', 4: 'B' }, { 1: 'VCC', 2: 'GND', 3: 'IN', 4: 'OUT' }]]), 'FAN_12V') === 12, 'FAN_12V am Versorgungspin eines Bausteins: Schiene')
ok(volt(build([['C1', '10u', C, { 1: 'SDA_5V', 2: 'GND' }]]), 'SDA_5V') === undefined, 'Datenleitung bleibt auch mit Kondensator ein Signal')
const src = (net: string, cap = false) => translateBoard(build([J, ['R1', '1k', R, { 1: '+3V3', 2: net }], ['J2', 'extern', 'J:PinHeader_1x02', { 1: net, 2: 'GND' }], ...(cap ? [['C1', '10u', C, { 1: net, 2: 'GND' }] as P] : [])])).sources.map(s => s.net)
ok(['LED_3V3', 'FAN_12V', '5V_DATA'].every(n => src(n).join() === '+3V3') && src('FAN_12V', true).includes('FAN_12V'), 'Simulation: ein Signal am Stecker wird keine Einspeisung, eine belegte Schiene schon')

console.log(failed ? `\n${failed} FEHLER` : '\nNetznamen: alles in Ordnung')
process.exit(failed ? 1 : 0)
