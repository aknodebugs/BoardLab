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

// ---------------------------------------------------------------- mehrere Quellen, Akku, Dioden, Umschalter, Teiler
const R = 'Resistor_SMD:R_0402_1005Metric', SMA = 'Diode_SMD:D_SMA'
type P = [string, string, string, [string, string][]]
const two = (ref: string, value: string, a: string, b: string, lib = R): P => [ref, value, lib, [['1', a], ['2', b]]]
/** Netz → Spannung; pins setzt Pinnamen, wie sie die Importe aus der Platinendatei übernehmen („U1.3": 'VIN') */
const run = (parts: P[], pins: Record<string, string> = {}, dnp: string[] = []) => {
  const x = make(parts)
  for (const f of x.footprints) { if (dnp.includes(f.ref)) f.dnp = true; for (const p of f.pads) { const n = pins[`${f.ref}.${p.num}`]; if (n) p.pin = n } }
  const m = netVoltages(x); return { b: x, m, of: (n: string) => m.get(x.nets.indexOf(n)), v: (n: string) => m.get(x.nets.indexOf(n))?.v }
}
const near = (a: number | undefined, b: number, e = 1e-6) => a !== undefined && Math.abs(a - b) < e
const usb: P = ['J1', 'USB_C_Receptacle', 'Connector_USB:USB_C_Receptacle_GCT_USB4105', usbC]

console.log('Mehrere Quellen an einem Netz')
{
  // USB und Akku speisen dasselbe Netz über je eine Diode; der Akku steht zuerst in der Liste
  const x = run([['BT1', 'LiPo 3.7V', 'Battery:BatteryHolder_1x18650', [['1', 'VBAT'], ['2', 'GND']]], two('D1', 'SS14', 'SYS', 'VBAT', SMA), usb, two('D2', 'SS14', 'SYS', 'VBUS', SMA)])
  const s = x.of('SYS')
  ok(near(s?.v, 4.7) && /D2/.test(s!.how), `Diodenweiche USB/Akku: es zählt die höhere Quelle, 4,7 V (${s?.how})`)
  ok(s?.sources.length === 2 && s.sources.some(q => near(q.v, 3.9) && /D1/.test(q.how)), 'beide Quellen stehen mit Herkunft in der Liste')
  const rev = run([usb, two('D2', 'SS14', 'SYS', 'VBUS', SMA), ['BT1', 'LiPo 3.7V', 'Battery:BatteryHolder_1x18650', [['1', 'VBAT'], ['2', 'GND']]], two('D1', 'SS14', 'SYS', 'VBAT', SMA)])
  ok(near(rev.v('SYS'), 4.7), 'das Ergebnis hängt nicht von der Reihenfolge der Bauteile ab')
  const n = run([['BT1', 'LiPo 3.7V', 'Battery:BatteryHolder_1x18650', [['1', 'VBAT_3V7'], ['2', 'GND']]], two('F1', '1A', 'VBAT_3V7', 'VF', 'Fuse:Fuse_1206_3216Metric')])
  ok(near(n.v('VBAT_3V7'), 4.2) && n.of('VBAT_3V7')!.nom === 3.7 && near(n.v('VF'), 4.2), 'Netz VBAT_3V7 am Akku: 4,2 V für Grenzwerte, 3,7 V als Nennspannung, auch hinter der Sicherung')
  const o = run([two('R1', '0R', '+5V', 'VIO'), two('R2', '0R', '+3V3', 'VIO')], {}, ['R1'])
  ok(near(o.v('VIO'), 3.3) && near(o.v('+3V3'), 3.3), 'nicht bestückte 0-Ω-Brücke verbindet nichts')
  const w = run([usb, two('F1', '1A', 'VBUS', 'VF', 'Fuse:Fuse_1206_3216Metric'), two('R1', '0R', '+5V', '+3V3')])
  ok(designReview(w.b).some(f => f.rule === 'voltages' && /\+3V3: 5 V über R1/.test(f.detail)), 'die Entwurfsprüfung nennt den Widerspruch')
  ok(near(w.v('+3V3'), 3.3) && w.of('+3V3')!.sources.some(q => q.doubt && near(q.v, 5)), '0-Ω-Brücke zwischen +5V und +3V3: Der Name gilt, der Widerspruch steht in der Liste')
}
console.log('Regler: Typbezeichnung, Ein- und Ausgang')
{
  ok(regulatorOut('AP1117E33G-13') === 3.3 && regulatorOut('AP63205WU-7') === 5 && regulatorOut('AP63203WU-7') === 3.3 && regulatorOut('AP2112K-1.8TRG1') === 1.8, 'Gurt- und Verpackungscode (-13, -7) ist keine Spannung')
  ok(regulatorOut('TLV75733PDBVR') === 3.3 && regulatorOut('TPS7A0518PDBVR') === 1.8 && regulatorOut('RT9013-33GB') === 3.3 && regulatorOut('TLV1117LV33') === 3.3 && regulatorOut('LM2596S-5.0') === 5, 'TLV75733, TPS7A0518, RT9013-33, TLV1117LV33, LM2596S-5.0')
  ok(regulatorOut('IRM-10-12') === 12 && regulatorOut('HLK-PM01') === 5 && regulatorOut('IRM-03-3.3') === 3.3, 'Printnetzteile IRM-10-12, HLK-PM01, IRM-03-3.3')
  ok(regulatorOut('TPS54331-Q1') === undefined && regulatorOut('SY8089A-2') === undefined, 'unbekannte Endziffer: keine Spannung statt einer falschen')
  // Abwärtswandler mit Drossel: Ausgang hinter der Drossel, am Schaltknoten liegt bis zur Eingangsspannung
  const x = run([['U1', 'LM2596S-5.0', 'Package_TO_SOT_SMD:TO-263-5_TabPin3', [['1', '+24V'], ['2', 'SWN'], ['3', 'GND'], ['4', 'VO'], ['5', 'GND']]], two('L1', '33uH', 'SWN', 'VO', 'Inductor_SMD:L_12x12mm'), two('D1', 'SS34', 'SWN', 'GND', SMA)])
  ok(near(x.v('VO'), 5) && near(x.v('SWN'), 24) && x.of('SWN')!.nom === 5, 'LM2596: 5 V hinter der Drossel, Schaltknoten bis 24 V (im Mittel 5 V)')
  const neg = run([['U1', 'LM7905', 'Package_TO_SOT_THT:TO-220-3_Vertical', [['1', 'GND'], ['2', '-12V'], ['3', 'VNEG']]]])
  ok(near(neg.v('VNEG'), -5), 'LM7905: Ausgang −5 V')
}
console.log('Akku')
{
  const bat = (value: string, pads: [string, string][] = [['1', 'P'], ['2', 'GND']], lib = 'Battery:Holder') => run([['BT1', value, lib, pads]])
  ok(near(bat('LiFePO4 3.2V').v('P'), 3.65) && near(bat('LiFePO4 4S').v('P'), 14.6), 'LiFePO4: 3,65 V je Zelle statt 4,2 V')
  ok(near(bat('LiPo 7.4V').v('P'), 8.4) && near(bat('Li-Ion 3S').v('P'), 12.6), 'Zellenzahl aus 7,4 V bzw. 3S')
  ok(near(bat('9V', undefined, 'Battery:Battery_Clip_PP3').v('P'), 9), '„Clip" ist kein Lithium-Akku: 9 V bleiben 9 V')
  ok(/1 Zelle angenommen/.test(bat('18650').of('P')?.how ?? ''), 'ohne Angabe: eine Zelle – und das steht dabei')
  const m = bat('BH-18650', [['1', 'BAT-'], ['2', 'VBAT+']])
  ok(near(m.v('VBAT+'), 4.2) && m.v('BAT-') === undefined, 'Pluspol nach dem Netznamen, nicht nach Pad 1')
}
console.log('Dioden, Umschalter, Steuerleitungen')
{
  const lib = 'easyeda2kicad:SOD-123_L2.7-W1.6'
  ok(run([two('D1', 'B5817W', '+5V', 'OUT', lib)], { 'D1.1': 'A', 'D1.2': 'K' }).v('OUT') === 4.7, 'Pinnamen gehen vor: Pad 1 = Anode')
  const blind = run([two('D1', 'B5817W', '+5V', 'OUT', lib), two('D2', 'B5817W', 'OUT2', '+5V', lib)])
  ok(blind.v('OUT') === undefined && blind.v('OUT2') === undefined, 'ohne Pinnamen in fremder Bibliothek: Richtung unbekannt, keine Spannung')
  const c = run([usb, ['D1', 'BAT54C', 'Package_TO_SOT_SMD:SOT-23', [['1', 'VBUS'], ['2', '+3V3'], ['3', 'OR']]]], { 'D1.1': 'A1', 'D1.2': 'A2', 'D1.3': 'K' })
  ok(near(c.v('OR'), 4.7) && c.of('OR')!.sources.length === 2, 'Doppeldiode BAT54C: 4,7 V aus der höheren Anode')
  const mux = run([usb, ['BT1', 'LiPo 3.7V', 'Battery:Holder', [['1', 'VBAT'], ['2', 'GND']]], ['U1', 'TPS2117DRLR', 'Package_TO_SOT_SMD:SOT-583-8', [['1', 'GND'], ['2', 'SYS'], ['3', 'VBAT'], ['4', 'PR'], ['5', 'VBAT'], ['6', 'VBUS'], ['7', 'SYS'], ['8', 'ST']]]], { 'U1.2': 'VOUT', 'U1.3': 'VIN1', 'U1.6': 'VIN2', 'U1.7': 'VOUT', 'U1.1': 'GND' })
  ok(near(mux.v('SYS'), 4.95), 'Umschalter TPS2117: höhere Eingangsspannung minus Abfall')
  const s = run([two('R1', '10k', '5V_PG', 'GND'), two('R2', '10k', 'EN1V8', 'GND'), two('R3', '10k', '+3,3V', 'GND'), two('R4', '10k', '+5,0V', 'GND')])
  ok(s.v('5V_PG') === undefined && s.v('EN1V8') === undefined, '5V_PG und EN1V8 sind Steuerleitungen, keine Schienen')
  ok(s.v('+3,3V') === 3.3 && s.v('+5,0V') === 5, 'Dezimalkomma im Netznamen: +3,3V und +5,0V')
}
console.log('Spannungsteiler')
{
  // von Hand: 12 V über 30 kΩ + 10 kΩ + 10 kΩ → 12·20/50 = 4,8 V und 12·10/50 = 2,4 V
  const k = run([two('R1', '30k', '+12V', 'A'), two('R2', '10k', 'A', 'B'), two('R3', '10k', 'B', 'GND')])
  ok(near(k.v('A'), 4.8) && near(k.v('B'), 2.4), 'Kette aus drei Widerständen: 4,8 V und 2,4 V')
  const p = run([two('R1', '10k', '+5V', 'A'), two('R2', '20k', 'A', 'GND'), two('R3', '20k', 'A', 'GND')])
  ok(near(p.v('A'), 2.5), 'zwei Widerstände parallel nach Masse: 2,5 V')
  const f = run([two('R1', '10k', '+5V', 'A'), two('R2', '10k', 'A', 'GND'), two('R3', '1k', 'A', 'PIN'), two('C1', '100n', 'PIN', 'GND', 'Capacitor_SMD:C_0402_1005Metric')])
  ok(near(f.v('PIN'), 2.5) && /^Teiler R1\/R2 an 5 V, über R3$/.test(f.of('PIN')!.how), 'Teiler mit RC-Filter: auch der Pin hinter R3 hat 2,5 V')
  const z = run([two('R1', '10k', '+12V', 'A'), two('R2', '10k', 'A', 'GND'), two('D1', 'BZX84 3V3 Zener', 'A', 'GND', SMA)])
  ok(near(z.v('A'), 3.3) && /begrenzt durch D1/.test(z.of('A')!.how), 'Teiler mit Z-Diode: 6 V auf 3,3 V begrenzt')
  const t = run([two('R1', '10k', '+5V', 'A'), two('R2', '10k', 'A', 'GND'), two('D1', 'ESD9B5.0 TVS', 'A', 'GND', SMA)])
  ok(near(t.v('A'), 2.5), 'Teiler mit ESD-Schutzdiode: 2,5 V')
  const u = run([two('R1', '10k', '+5V', 'A'), two('R2', '10k', 'A', 'GND'), two('R3', '10k', 'A', 'EXT'), ['J5', 'Conn', 'Connector:Conn_01x01', [['1', 'EXT']]]])
  ok(u.v('A') === undefined, 'dritter Widerstand zu einem Stecker mit unbekannter Spannung: bleibt unbekannt')
}
console.log('ESP32: Module, Pegel, ADC')
{
  const cap = (ref: string, a: string): P => two(ref, '1uF', a, 'GND', 'Capacitor_SMD:C_0402_1005Metric')
  const mod = (value: string, lib: string, pads: [string, string][], more: P[], pins: Record<string, string> = {}) => { const x = run([['U1', value, lib, pads], two('R90', '10k', 'EN', '+3V3'), cap('C90', 'EN'), ...more], pins); return esp32Rules(x.b, x.m) }
  // ESP32-C3-MINI-1: Pad 5 = GPIO2 (Strapping und ADC), Pad 3 = 3V3, Pad 8 = EN
  const c3 = mod('ESP32-C3-MINI-1-N4', 'RF_Module:ESP32-C3-MINI-1', [['1', 'GND'], ['3', '+3V3'], ['8', 'EN'], ['5', 'MESS']], [two('R1', '10k', '+5V', 'MESS'), two('R2', '15k', 'MESS', 'GND')])
  ok(c3.some(f => f.rule === 'esp32-adc' && f.severity === 'warn' && /IO2/.test(f.title)), 'ESP32-C3-MINI-1: 3,0 V am Strapping- und Messpin GPIO2 liegt über dem ADC-Bereich')
  ok(mod('ESP32-S3-MINI-1-N8', 'RF_Module:ESP32-S3-MINI-1', [['1', 'GND'], ['3', '+3V3'], ['45', 'EN'], ['41', 'X45']], [two('R1', '10k', 'X45', '+3V3')]).some(f => f.rule === 'esp32-strap' && f.severity === 'error' && /IO45/.test(f.title)), 'ESP32-S3-MINI-1: Pad 41 = GPIO45 mit Pull-up: Fehler')
  ok(mod('ESP32-C6-WROOM-1-N8', 'RF_Module:ESP32-C6-WROOM-1', [['1', 'GND'], ['2', '+3V3'], ['3', 'EN'], ['15', 'B9']], [two('R1', '10k', 'B9', 'GND')]).some(f => f.severity === 'error' && /IO9/.test(f.title)), 'ESP32-C6-WROOM-1: Pad 15 = GPIO9 mit Pull-down: Fehler')
  const lvl = (rail: string, sig: string) => { const x = run([['U1', 'ESP32-C3-MINI-1', 'RF_Module:ESP32-C3-MINI-1', [['1', 'GND'], ['3', rail], ['8', 'EN'], ['18', sig]]]]); return esp32Rules(x.b, x.m).some(f => f.rule === 'esp32-level' && /IO4/.test(f.title)) }
  ok(lvl('+3V0', '3V5') && !lvl('+3V3', '3V5'), 'Pegelgrenze ist VDD + 0,3 V: 3,5 V sind bei 3,0 V Versorgung zu viel, bei 3,3 V nicht')
  const oct = (value: string, props: Record<string, string>) => { const x = run([['U1', value, 'RF_Module:ESP32-S3-WROOM-1', [['1', 'GND'], ['2', '+3V3'], ['3', 'EN'], ['28', 'LED_X']]]]); Object.assign(x.b.footprints[0].props, props); return esp32Rules(x.b, x.m).some(f => /Octal/.test(f.title)) }
  ok(oct('ESP32-S3-WROOM-1', { MPN: 'ESP32-S3-WROOM-1-N16R8' }) && !oct('ESP32-S3-WROOM-1-N16R2', {}), 'Octal-PSRAM auch aus der Bestellnummer; N16R2 (Quad) lässt GPIO35 frei')
  ok(gpioOf('D+', 'esp32') === undefined && gpioOf('USB_D+', 'esp32c3') === 19 && gpioOf('D-', 'esp32s3') === 19 && gpioOf('RXD0', 'esp32c2') === 19, 'D+/D− nur bei Chips mit USB; UART0 des ESP32-C2')
  const c5 = run([['U1', 'ESP32-C5-WROOM-1', 'RF_Module:ESP32-C5-WROOM-1', Array.from({ length: 12 }, (_, i) => [String(i + 1), i ? `N${i}` : 'GND'] as [string, string])]])
  ok(esp32Rules(c5.b, c5.m).some(f => f.severity === 'info' && /nicht geprüft/.test(f.title)), 'ESP32-C5 ohne Regeln: „nicht geprüft" statt nichts')
  const din = run([['U1', 'ESP32-WROOM-32E', 'RF_Module:ESP32-WROOM-32E', [['1', 'GND'], ['2', '+3V3'], ['6', 'DATA']]], ['U2', '74HC595', 'Package_SO:SOIC-16', [['14', 'DATA'], ['8', 'GND'], ['16', '+3V3']]]], { 'U2.14': 'SER' })
  ok(esp32Rules(din.b, din.m).some(f => f.severity === 'error' && /IO34 kann nicht treiben/.test(f.title)), 'GPIO34 am Eingang SER eines 74HC595: Fehler')
}
console.log(failed ? `\n${failed} FEHLER` : '\nSpannungen und ESP32: alles in Ordnung')
process.exit(failed ? 1 : 0)
