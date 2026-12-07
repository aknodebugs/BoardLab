// Spannungen verfolgen und ESP32-Pinregeln:  npx tsx tests/voltages.ts
import { importBoard } from '../src/core/importBoard'
import { netVoltages, regulatorOut } from '../src/core/review/voltages'
import { esp32Rules, gpioOf, espChip } from '../src/core/review/esp32'
import { designReview } from '../src/core/review/review'
import { partChecks } from '../src/core/parts/partChecks'
import { classify } from '../src/core/packages'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

/** Platine aus Bauteilen: [Ref, Wert, Footprint, [[Pad, Netz], …]] – Pads in einer Reihe, keine Leiterbahnen nötig. */
function make(parts: [string, string, string, [string, string][]][]): Board {
  const nets = ['', ...new Set(parts.flatMap(p => p[3].map(x => x[1])))]
  const fps = parts.map(([ref, value, lib, pads], i) => `(footprint "${lib}" (layer "F.Cu") (at ${10 + (i % 8) * 12} ${10 + Math.floor(i / 8) * 12}) (property "Reference" "${ref}") (property "Value" "${value}") (attr smd)
    ${pads.map(([num, net], k) => `(pad "${num}" smd rect (at ${(k % 10) * 1.2} ${Math.floor(k / 10) * 1.2}) (size 0.8 0.8) (layers "F.Cu") (net ${nets.indexOf(net)} "${net}"))`).join(' ')})`)
  return importBoard('v.kicad_pcb', new TextEncoder().encode(`(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  ${nets.map((n, i) => `(net ${i} "${n}")`).join(' ')} ${fps.join('\n')}
  (gr_rect (start 0 0) (end 120 80) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`))
}

console.log('Reglerausgang aus der Typbezeichnung')
ok(regulatorOut('AMS1117-3.3') === 3.3 && regulatorOut('LM7805') === 5 && regulatorOut('HT7333-A') === 3.3 && regulatorOut('XC6206P332MR') === 3.3 && regulatorOut('ME6211C33M5G') === 3.3, 'AMS1117-3.3, LM7805, HT7333, XC6206P332, ME6211C33')
ok(regulatorOut('MCP1700-3302E') === 3.3 && regulatorOut('LM2596S-12') === 12 && regulatorOut('LM317') === undefined && regulatorOut('LM2596-ADJ') === undefined, 'MCP1700-3302, LM2596S-12; einstellbare Regler ohne Wert')

const usbC: [string, string][] = [['A1', 'GND'], ['A4', 'VBUS'], ['A5', 'CC1'], ['B5', 'CC2'], ['B4', 'VBUS'], ['B1', 'GND']]
const base: [string, string, string, [string, string][]][] = [
  ['J1', 'USB_C_Receptacle', 'Connector_USB:USB_C_Receptacle_GCT_USB4105', usbC],
  ['R10', '5.1k', 'Resistor_SMD:R_0402_1005Metric', [['1', 'CC1'], ['2', 'GND']]],
  ['R11', '5.1k', 'Resistor_SMD:R_0402_1005Metric', [['1', 'CC2'], ['2', 'GND']]],
  ['F1', '500mA', 'Fuse:Fuse_1206_3216Metric', [['1', 'VBUS'], ['2', 'VF']]],
  ['D1', 'SS14', 'Diode_SMD:D_SMA', [['1', 'SYS'], ['2', 'VF']]],
  ['U1', 'AMS1117-3.3', 'Package_TO_SOT_SMD:SOT-223-3_TabPin2', [['1', 'GND'], ['2', 'VDDIO'], ['3', 'SYS']]],
  ['R1', '10k', 'Resistor_SMD:R_0402_1005Metric', [['1', 'SYS'], ['2', 'ADC_DIV']]],
  ['R2', '10k', 'Resistor_SMD:R_0402_1005Metric', [['1', 'ADC_DIV'], ['2', 'GND']]],
  ['C9', '10uF 6.3V', 'Capacitor_SMD:C_0805_2012Metric', [['1', 'SYS'], ['2', 'GND']]]
]
const b = make(base)
const nv = netVoltages(b)
const V = (n: string) => nv.get(b.nets.indexOf(n))
console.log('Spannungen verfolgen')
ok(V('VBUS')?.v === 5 && /USB/.test(V('VBUS')!.how), 'VBUS = 5 V vom USB-Anschluss')
ok(V('VF')?.v === 5 && /F1/.test(V('VF')!.how), 'über die Sicherung F1 weitergegeben')
ok(Math.abs((V('SYS')?.v ?? 0) - 4.7) < 1e-9, `hinter der Schottky-Diode 4,7 V (${V('SYS')?.how})`)
ok(V('VDDIO')?.v === 3.3 && /U1/.test(V('VDDIO')!.how), 'Reglerausgang U1 (AMS1117-3.3) = 3,3 V – Pinbelegung aus der Datenbank')
ok(Math.abs((V('ADC_DIV')?.v ?? 0) - 2.35) < 1e-9, `Spannungsteiler R1/R2 → 2,35 V`)
ok(V('GND')?.v === 0 && !V('CC1'), 'GND = 0 V; CC-Leitung bleibt unbestimmt')
const rv = designReview(b).find(f => f.rule === 'voltages')
ok(!!rv && /VDDIO ≈ 3,3 V/.test(rv.detail), 'Entwurfsprüfung nennt die hergeleiteten Spannungen')
const pc = partChecks(b, new Map(b.footprints.map(f => [f.ref, classify(f)])), {}, {})
ok(!pc.some(f => /C9/.test(f.title) && f.severity === 'error'), 'C9 (6,3 V) an 4,7 V: kein Fehler')
const b16 = make(base.map(p => p[0] === 'C9' ? ['C9', '10uF 4V', p[2], p[3]] : p))
ok(partChecks(b16, new Map(b16.footprints.map(f => [f.ref, classify(f)])), {}, {}).some(f => /C9/.test(f.title) && f.severity === 'error'), 'C9 mit 4 V an hergeleiteten 4,7 V: Fehler (vorher unerkannt, Netz heißt nur „SYS")')

console.log('ESP32-Pinregeln')
ok(gpioOf('SENSOR_VP', 'esp32') === 36 && gpioOf('RXD0/IO3', 'esp32') === 3 && gpioOf('IO00', 'esp32s2') === 0 && gpioOf('TXD0', 'esp32s3') === 43 && gpioOf('SD2', 'esp32') === 'FLASH' && gpioOf('EN', 'esp32c3') === 'EN', 'Pinnamen → GPIO')
const wroom: [string, string][] = Array.from({ length: 39 }, (_, i) => [String(i + 1), ''] as [string, string])
const pin = (n: number, net: string) => { wroom[n - 1][1] = net }
pin(1, 'GND'); pin(2, 'VDDIO'); pin(3, 'EN'); pin(14, 'IO12'); pin(6, 'IO34'); pin(25, 'BOOT'); pin(10, 'SYS'); pin(17, 'SD2X'); pin(12, 'ADC_DIV'); pin(24, 'LED2')
const esp = make([...base,
  ['U2', 'ESP32-WROOM-32E', 'RF_Module:ESP32-WROOM-32', wroom.filter(x => x[1])],
  ['R3', '10k', 'Resistor_SMD:R_0402_1005Metric', [['1', 'IO12'], ['2', 'VDDIO']]],
  ['D2', 'LED', 'LED_SMD:LED_0603_1608Metric', [['1', 'GND'], ['2', 'IO34L']]],
  ['R5', '1k', 'Resistor_SMD:R_0402_1005Metric', [['1', 'IO34'], ['2', 'IO34L']]],
  ['SW1', 'BOOT', 'Button_Switch_SMD:SW_SPST', [['1', 'BOOT'], ['2', 'GND']]],
  ['R4', '10k', 'Resistor_SMD:R_0402_1005Metric', [['1', 'EN'], ['2', 'VDDIO']]],
  ['C1', '1uF', 'Capacitor_SMD:C_0402_1005Metric', [['1', 'EN'], ['2', 'GND']]],
  ['U3', 'W25Q32', 'Package_SO:SOIC-8', [['1', 'SD2X']]],
  ['D3', 'LED', 'LED_SMD:LED_0603_1608Metric', [['1', 'GND'], ['2', 'LED2']]]
])
ok(espChip(esp.footprints.find(f => f.ref === 'U2')!) === 'esp32', 'ESP32-WROOM-32E erkannt')
const er = esp32Rules(esp, netVoltages(esp))
const has = (sev: string, re: RegExp) => er.some(f => f.severity === sev && re.test(f.title))
ok(has('error', /Strapping-Pin IO12 nach Plus/), 'GPIO12 mit Pull-up: Fehler (Flash-Spannung 1,8 V)')
ok(has('error', /IO34 kann nicht treiben/), 'LED über Widerstand an GPIO34 (nur Eingang): Fehler')
ok(has('error', /IO25 an 4,7 V/), 'GPIO25 an der 4,7-V-Schiene: Fehler (über 3,6 V)')
ok(has('error', /Flash-Pin SD2/), 'Flash-Pin SD2 beschaltet: Fehler')
ok(has('warn', /IO27 \(ADC2\)/), 'GPIO27 (ADC2) am Spannungsteiler: Hinweis auf WLAN-Konflikt')
ok(!er.some(f => /IO0/.test(f.title) && f.severity !== 'ok'), 'GPIO0 mit BOOT-Taster nach GND: in Ordnung')
ok(!er.some(f => /EN/.test(f.title)), 'EN mit 10 kΩ und 1 µF: in Ordnung')
ok(!er.some(f => /Versorgung/.test(f.title)), 'Versorgung 3,3 V: in Ordnung')
ok(has('warn', /LED.*IO2|IO2/) || er.some(f => /IO2\b/.test(f.title)), 'GPIO2 mit LED wird erwähnt (Strapping)')
ok(designReview(esp).some(f => f.rule === 'esp32-strap'), 'Regeln laufen in der Entwurfsprüfung mit')

console.log(failed ? `\n${failed} FEHLER` : '\nSpannungen und ESP32: alles in Ordnung')
process.exit(failed ? 1 : 0)
