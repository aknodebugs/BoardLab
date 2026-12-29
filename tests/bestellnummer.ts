// Bestellnummer gegen Bauteil, ohne Netz: „passt" nur, wenn Wert, Bauform und Spannung belegt sind. Alles andere ist „unbekannt" oder „falsch".
//   npx tsx tests/bestellnummer.ts
import { BLOCKS } from '../src/core/schematic/blocks'
import { IO_BLOCKS } from '../src/core/design/io'
import { MODULE_BLOCKS } from '../src/core/design/modules'
import { capOf, checkNumber, dielOfMpn, faradOfMpn, henryOfMpn, otherKind, sameMeaning, sameOrder } from '../src/core/export/partNumber'
import { positions } from '../src/core/export/jlc'

let failed = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const st = (ref: string, value: string, lib: string, lcsc: string) => checkNumber({ ref, value, lib, props: { LCSC: lcsc } })?.state
const R06 = 'Resistor_SMD:R_0603_1608Metric', R12 = 'Resistor_SMD:R_1206_3216Metric', C06 = 'Capacitor_SMD:C_0603_1608Metric', C08 = 'Capacitor_SMD:C_0805_2012Metric', C1210 = 'Capacitor_SMD:C_1210_3225Metric', EL = 'Capacitor_SMD:CP_Elec_10x10.5', DZ = 'Diode_SMD:D_SOD-123'

const bad = [...BLOCKS, ...IO_BLOCKS(), ...MODULE_BLOCKS()].flatMap(b => b.parts.filter(p => p.lcsc).map(p => ({ b: b.id, p, s: st(/\d/.test(p.key) ? p.key : p.key + '1', p.value, p.footprint ?? '', p.lcsc!) }))).filter(x => x.s !== 'passt')
ok(!bad.length, 'alle Teile der Bausteine: Nummer passt' + bad.slice(0, 6).map(x => ` ${x.b}.${x.p.key} ${x.s}`).join())
for (const [want, ref, value, lib, code, why] of [
  ['falsch', 'C1', '2,2µF/100V', C1210, 'C23630', '16 V und 0603 statt 100 V und 1210'], ['falsch', 'R16', '2k2', R12, 'C4190', '0603 im 1206-Platz'], ['falsch', 'C7', '1µF/50V', C08, 'C15849', '0603 im 0805-Platz'],
  ['falsch', 'D4', 'BZT52C12', DZ, 'C19077408', '10-V-Z-Diode statt 12 V'], ['falsch', 'D2', 'BZT52C10', DZ, 'C43490', '18 V statt 10 V'], ['falsch', 'C11', '470µF/25V', EL, 'C2836439', '100 µF statt 470 µF'], ['falsch', 'C11', '470µF/35V', EL, 'C2895277', '25 V statt 35 V'],
  ['falsch', 'R5', '33k', R06, 'C22809', '15 k statt 33 k'], ['falsch', 'C3', '10k', C06, 'C25804', 'Widerstand auf Kondensatorplatz'], ['falsch', 'R1', '100n', R06, 'C14663', 'Kondensator auf Widerstandsplatz'],
  ['passt', 'D3', 'SBR8U60P5', 'Diode_SMD:D_PowerDI-5', 'C460954', 'nur das Gurtkürzel -7 fehlt'], ['passt', 'Q1', 'AO3401A_C15127', 'SOT-23', 'C15127', 'Wert aus EasyEDA'], ['passt', 'LED1', 'KT-0603R', 'LED0603', 'C2286', 'Herstellernummer als Wert'], ['unbekannt', 'K1', 'G5V-1', 'Relay_THT:Relay_SPDT_Omron_G5V-1', 'C28694', 'Spulenspannung steht nicht im Wert'],
  ['passt', 'C11', '470µF/25V', EL, 'C2895277', 'richtiger Elko'], ['passt', 'D4', 'BZT52C12', DZ, 'C173429', 'richtige Z-Diode'], ['passt', 'C2', '100n', C06, 'C14663', 'Wert ohne Spannung'], ['unbekannt', 'R1', '10k', R06, 'C999999999', 'Nummer nicht in der Liste']
] as const) ok(st(ref, value, lib, code) === want, `${ref} ${value} mit ${code}: ${want} (${why}) – ist ${st(ref, value, lib, code)}`)
for (const [ref, value, lib, code] of [['D1', 'rot', 'LED_SMD:LED_0603_1608Metric', 'C2481'], ['J1', 'USB-C', 'Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12', 'C2913198'], ['SW1', 'RESET', 'Button_Switch_SMD:SW_SPST_B3U-1000P', 'C7519'], ['Y1', '8MHz', 'Crystal:Crystal_SMD_3225-4Pin_3.2x2.5mm', 'C14877']] as const)
  ok(st(ref, value, lib, code) !== 'passt', `${ref} ${value} mit der Nummer eines ganz anderen Teils: nie „passt"`)
for (const [ref, a, b, want] of [['R1', '15k', '15 kΩ', true], ['R1', '1k', '1k 1%', true], ['R1', '15k', '33k', false], ['C1', '1µF/25V', '1µF/50V', false], ['D1', 'rot', 'red', true], ['D1', 'rot', 'grün', false], ['SW1', 'RESET', 'Start', true], ['U1', 'AP63200WU', 'AP63205WU', false]] as const)
  ok(sameMeaning(ref, a, b) === want, `${ref}: „${a}" und „${b}" ${want ? 'sind dasselbe Teil' : 'sind verschiedene Teile'}`)
ok(!sameOrder('C1', '1n 100MV', '1n 100mV') && sameOrder('C1', '1n 2kV', '1n 2KV') && !sameOrder('C1', '1n 1kV', '1n 1V'), 'Spannung: MV ist nicht mV, kV und KV sind gleich')
ok(sameMeaning('U1', 'AMS1117-3.3', 'AMS1117-3.3V') && sameOrder('U1', 'LDO 3.3V', 'LDO 3,3'), 'Ausgangsspannung mit und ohne V ist dasselbe Teil')
ok(!otherKind('L1', '0R', 'R1', '0') && !otherKind('C1', '0R', 'R1', '0R') && otherKind('R1', '10k', 'C1', '100n'), '0-Ω-Brücke auf einem Spulen- oder Kondensatorplatz ist kein Widerspruch')
ok(otherKind('L1', '10u', 'C1', '10u') && otherKind('L1', '100', 'C1', '100') && otherKind('L1', '4u7', 'C1', '4u7') && !otherKind('C1', '10k', 'R1', '10k') && !otherKind('L1', '0', 'C1', '0R'), 'gleicher Text an Spule und Kondensator ist nicht dasselbe Teil')
{
  const zero = ['0', '0R', '0r', '0r0', '0R0', '0E', '0ohm', '0OHM', '0 Ohms', '0 Ω', 'Jumper 0R', 'DNP 0R', '0R 1%'], res = ['100ohm', '100 ohm', '100 ohms', '10kohm', '10KOHM', '100r', '100R', 'R10', '.1R', '4R7', '10k', '1M']
  ok(zero.every(z => !otherKind('L1', z, 'C1', z) && !otherKind('L1', z, 'R1', z)), 'Nullbrücken in jeder Schreibweise: ' + zero.filter(z => otherKind('L1', z, 'C1', z)))
  ok(res.every(z => !otherKind('L1', z, 'R1', z)), 'Widerstand auf einem Spulenplatz: ' + res.filter(z => otherKind('L1', z, 'R1', z)))
  ok(['4R7', '2R2', '1R0', '10u', '100', '100n'].every(z => otherKind('L1', z, 'C1', z)) && ['10u', '100n', '100'].every(z => otherKind('C1', z, 'R1', z)) && otherKind('C1', '10k', 'R1', '4k7'), 'Spule und Kondensator bleiben verschiedene Teile')
}
// Zusätze und Gehäuse, die ein anderes Teil verlangen (zweite Gegenprüfung)
const SMA = 'Diode_SMD:D_SMA', S223 = 'Package_TO_SOT_SMD:SOT-223-3_TabPin2', LED = 'LED_SMD:LED_0603_1608Metric'
for (const [want, ref, value, lib, code] of [['falsch', 'R1', '10k 0,1%', R06, 'C25804'], ['passt', 'R1', '10k 1%', R06, 'C25804'], ['falsch', 'R1', '100 0,5W', R06, 'C22775'], ['falsch', 'C1', '100n C0G', C06, 'C14663'], ['passt', 'C1', '100n X7R', C06, 'C14663'], ['falsch', 'C1', '10µF/25V X7R', C08, 'C15850'],
  ['falsch', 'D1', 'SMAJ50CA', SMA, 'C19077524'], ['passt', 'D1', 'SMAJ5.0CA', SMA, 'C19077524'], ['unbekannt', 'D1', 'SMAJ15', SMA, 'C19077536'], ['unbekannt', 'D1', 'SS14', 'Diode_SMD:D_SMB', 'C2480'], ['passt', 'D1', 'SS14', SMA, 'C2480'], ['unbekannt', 'D1', '1N4148W', 'Diode_SMD:D_SOD-323', 'C81598'], ['unbekannt', 'Q1', 'AO3400A', 'Package_TO_SOT_SMD:TO-252-2', 'C20917'],
  ['passt', 'U1', 'AP63203WU-7', 'EasyEDA:TSOT-26_L2.9-W1.6-P0.95-LS2.8-BL', 'C780769'], ['falsch', 'U1', 'AP63205WU-7', 'EasyEDA:TSOT-26_L2.9-W1.6-P0.95-LS2.8-BL', 'C780769'],
  ['passt', 'U1', 'AMS1117 3.3V', S223, 'C6186'], ['unbekannt', 'U1', 'AMS1117', S223, 'C6186'], ['falsch', 'U1', 'AMS1117-5.0', S223, 'C6186'], ['unbekannt', 'L1', '6,8µH 5A', 'Inductor_SMD:L_Cenker_CKCS5040', 'C354608'], ['unbekannt', 'C5', '470µF/25V', 'Capacitor_SMD:CP_Elec_8x10.5', 'C2895277'], ['unbekannt', 'D1', 'rot/grün', LED, 'C2286']
] as const) ok(st(ref, value, lib, code) === want, `${ref} ${value} mit ${code}: ${want} – ist ${st(ref, value, lib, code)}`)
for (const [ref, a, b, want] of [['R1', '10k', '10k 0,1%', false], ['R1', '1M', '1m', false], ['C1', '100n X7R', '100n C0G', false], ['L1', '10µH 3A', '10µH 1A', false], ['D1', 'SMAJ5.0A', 'SMAJ50A', false], ['J1', 'JST 4-pol', 'JST 5-pol', false], ['J1', 'USB-C', 'Micro-USB', false], ['R1', '100', '100 0603', true], ['C1', '10µF/25V', '10µF 25 V', true]] as const)
  ok(sameMeaning(ref, a, b) === want, `${ref}: „${a}" und „${b}" ${want ? 'sind dasselbe Teil' : 'sind verschiedene Teile'}`)
// Herstellernummer als Wert: Der Typ stimmt, der Platz muss trotzdem passen
const R08 = 'Resistor_SMD:R_0805_2012Metric', SOT = 'Package_TO_SOT_SMD:SOT-23', MM = '0603WAF1002T5E'
for (const [want, ref, value, lib, code] of [['falsch', 'R1', MM, R08, 'C25804'], ['passt', 'R1', MM, R06, 'C25804'], ['passt', 'R1', MM, 'EasyEDA:R0603', 'C25804'], ['falsch', 'R1', MM, 'EasyEDA:R0805', 'C25804'], ['falsch', 'R1', '10k', 'EasyEDA:R0805', 'C25804'], ['unbekannt', 'R1', MM, 'Eigene:Widerstand', 'C25804'],
  ['falsch', 'C1', 'CC0603KRX7R9BB104', C08, 'C14663'], ['passt', 'C1', 'CC0603KRX7R9BB104', C06, 'C14663'], ['unbekannt', 'L1', 'FNR4030S2R2MT', 'Inductor_SMD:L_0603_1608Metric', 'C167869'], ['passt', 'L1', 'FNR4030S2R2MT', 'Inductor_SMD:L_Changjiang_FNR4030S', 'C167869'], ['unbekannt', 'F1', '1812L050PR', 'Fuse:Fuse_1206_3216Metric', 'C151169'],
  ['unbekannt', 'C1', '22µF/16V', 'Capacitor_Tantalum_SMD:CP_EIA-7343-31_Kemet-D', 'C8020'], ['passt', 'C1', '22µF/16V', 'Capacitor_Tantalum_SMD:CP_EIA-3528-21_Kemet-B', 'C8020'], ['falsch', 'C1', '100n 1kV', C06, 'C14663'], ['falsch', 'FB1', '120R', 'Inductor_SMD:L_0603_1608Metric', 'C22787'],
  ['unbekannt', 'D1', 'BAT54', SOT, 'C47546'], ['falsch', 'D1', 'BAT54C', SOT, 'C47546'], ['passt', 'D1', 'BAT54S', SOT, 'C47546'], ['unbekannt', 'U1', 'CH340', 'Package_SO:SOIC-16_3.9x9.9mm_P1.27mm', 'C84681'], ['unbekannt', 'U1', 'MAX809', SOT, 'C9965'], ['passt', 'U1', 'MAX809S', SOT, 'C9965'],
  ['unbekannt', 'U1', 'ATmega328P', 'Package_DIP:DIP-28_W7.62mm', 'C14877'], ['unbekannt', 'U1', 'SN65HVD230', 'Package_DIP:DIP-8_W7.62mm', 'C12084'], ['unbekannt', 'U1', 'SN65HVD230', 'Package_SO:TSSOP-8_3x3mm_P0.65mm', 'C12084'], ['passt', 'U1', 'SN65HVD230', 'EasyEDA:SOP-8_L4.9-W3.9-P1.27-LS6.0-BL', 'C12084']
] as const) ok(st(ref, value, lib, code) === want, `${ref} ${value} auf ${lib} mit ${code}: ${want} – ist ${st(ref, value, lib, code)}`)
const near = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) < 1e-3 * b
ok(['AMS1117-3R3', 'ESP32-S3R8'].every(m => henryOfMpn(m) === undefined) && near(henryOfMpn('FNR4030S2R2MT'), 2.2e-6) && near(henryOfMpn('FXL0630-8R2-M'), 8.2e-6), 'Regler und Controller sind keine Drosseln')
ok(near(faradOfMpn('C0603C104K5RAC7867'), 100e-9) && near(faradOfMpn('CC0603KRX7R9BB104'), 100e-9) && near(faradOfMpn('CC0603JRNPO9BN390'), 39e-12), 'Kemet: 104 = 100 nF, nicht die Gurtnummer am Ende')
for (const [ref, a, b, want] of [['R1', '10k 10%', '10k 1%', false], ['R1', '10k 5%', '10k 1%', false], ['R1', '10k 5%', '10k', true], ['R1', '10k 1%', '10k 1 %', true], ['C1', '100n 1kV', '100n', false], ['J1', 'UART', 'SPI', true]] as const)
  ok(sameMeaning(ref, a, b) === want, `${ref}: „${a}" und „${b}" ${want ? 'sind dasselbe Teil' : 'sind verschiedene Teile'}`)
// Baugrößen: auch 01005, 1008 und 1806 und Namen wie „R-0603"
for (const [want, ref, value, lib, code] of [['passt', 'R1', MM, 'EasyEDA:R-0603_X', 'C25804'], ['falsch', 'R1', MM, 'Resistor_SMD:R_01005_0402Metric', 'C25804'], ['falsch', 'R1', MM, 'EasyEDA:R-0402', 'C25804'], ['falsch', 'R1', MM, 'Lib:R_1806_4516Metric', 'C25804']] as const)
  ok(st(ref, value, lib, code) === want, `${lib} mit ${code}: ${want} – ist ${st(ref, value, lib, code)}`)
// Bauteilart vor der Nummer: dieselbe Nummer im Wert macht aus dem Kondensator keinen Widerstand
for (const [want, ref, value, lib, code] of [['falsch', 'R1', 'CL10C180JB8NNNC', R06, 'C1647'], ['falsch', 'C1', MM, C06, 'C25804'], ['falsch', 'R1', 'SS14', R06, 'C2480'], ['falsch', 'D1', MM, 'Diode_SMD:D_0603_1608Metric', 'C25804'], ['passt', 'C1', 'CL10C180JB8NNNC', C06, 'C1647']] as const)
  ok(st(ref, value, lib, code) === want, `${ref} mit dem Wert ${value} und ${code}: ${want} – ist ${st(ref, value, lib, code)}`)
for (const [ref, a, b, want] of [['R1', '10k 250mW', '10k 100mW', false], ['R1', '10k 250mW', '10k 1/4W', true], ['R1', '10k 0,25 W', '10k 250mW', true], ['R1', '10k 100mW', '10k', false], ['C1', '100n 1kV', '100n 1000V', true], ['C1', '1µF 500mV', '1µF 50V', false]] as const)
  ok(sameMeaning(ref, a, b) === want, `${ref}: „${a}" und „${b}" ${want ? 'sind dasselbe Teil' : 'sind verschiedene Teile'}`)
for (const [a, b, n] of [['100p 1kV', '100p 1000V X7R', 1], ['100n 50V', '100n 25V', 2], ['100n 0.5kV', '100n 500V X7R', 1]] as const)
  ok(positions([a, b].map((value, i) => ({ ref: 'C' + (i + 1), value, fp: 'C', lcsc: 'C1', mpn: '' }))).length === n, `„${a}" und „${b}" unter einer Nummer: ${n === 1 ? 'eine Zeile' : 'zwei Zeilen'}`)
// Kemet: Ziffer hinter der Toleranz = Spannung (4 = 16 V, 5 = 50 V), Buchstabe danach = Dielektrikum (R = X7R, G = C0G), nach dem Bestellschlüssel des Herstellers
ok(capOf('C0603C104K5RAC7867').volts === 50 && capOf('C0805C106K8PACTU').volts === 10 && dielOfMpn('C0603C104K5RAC7867') === 'X7R' && dielOfMpn('C0603C101J5GACTU') === 'C0G' && dielOfMpn('C0805C106K8PACTU') === 'X5R', 'Kemet: Spannung und Dielektrikum aus der Nummer')
console.log(failed ? `\n${failed} FEHLER` : '\nBestellnummern: alles in Ordnung'); process.exit(failed ? 1 : 0)
