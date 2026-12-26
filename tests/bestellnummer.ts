// Bestellnummer gegen Bauteil, ohne Netz: „passt" nur, wenn Wert, Bauform und Spannung belegt sind. Alles andere ist „unbekannt" oder „falsch".
//   npx tsx tests/bestellnummer.ts
import { BLOCKS } from '../src/core/schematic/blocks'
import { IO_BLOCKS } from '../src/core/design/io'
import { MODULE_BLOCKS } from '../src/core/design/modules'
import { checkNumber, sameMeaning } from '../src/core/export/partNumber'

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
// Zusätze und Gehäuse, die ein anderes Teil verlangen (zweite Gegenprüfung)
const SMA = 'Diode_SMD:D_SMA', S223 = 'Package_TO_SOT_SMD:SOT-223-3_TabPin2', LED = 'LED_SMD:LED_0603_1608Metric'
for (const [want, ref, value, lib, code] of [['falsch', 'R1', '10k 0,1%', R06, 'C25804'], ['passt', 'R1', '10k 1%', R06, 'C25804'], ['falsch', 'R1', '100 0,5W', R06, 'C22775'], ['falsch', 'C1', '100n C0G', C06, 'C14663'], ['passt', 'C1', '100n X7R', C06, 'C14663'], ['falsch', 'C1', '10µF/25V X7R', C08, 'C15850'],
  ['falsch', 'D1', 'SMAJ50CA', SMA, 'C19077524'], ['passt', 'D1', 'SMAJ5.0CA', SMA, 'C19077524'], ['unbekannt', 'D1', 'SMAJ15', SMA, 'C19077536'], ['unbekannt', 'D1', 'SS14', 'Diode_SMD:D_SMB', 'C2480'], ['passt', 'D1', 'SS14', SMA, 'C2480'], ['unbekannt', 'D1', '1N4148W', 'Diode_SMD:D_SOD-323', 'C81598'], ['unbekannt', 'Q1', 'AO3400A', 'Package_TO_SOT_SMD:TO-252-2', 'C20917'],
  ['passt', 'U1', 'AMS1117 3.3V', S223, 'C6186'], ['unbekannt', 'U1', 'AMS1117', S223, 'C6186'], ['falsch', 'U1', 'AMS1117-5.0', S223, 'C6186'], ['unbekannt', 'L1', '6,8µH 5A', 'Inductor_SMD:L_Cenker_CKCS5040', 'C354608'], ['unbekannt', 'C5', '470µF/25V', 'Capacitor_SMD:CP_Elec_8x10.5', 'C2895277'], ['unbekannt', 'D1', 'rot/grün', LED, 'C2286']
] as const) ok(st(ref, value, lib, code) === want, `${ref} ${value} mit ${code}: ${want} – ist ${st(ref, value, lib, code)}`)
for (const [ref, a, b, want] of [['R1', '10k', '10k 0,1%', false], ['R1', '1M', '1m', false], ['C1', '100n X7R', '100n C0G', false], ['L1', '10µH 3A', '10µH 1A', false], ['D1', 'SMAJ5.0A', 'SMAJ50A', false], ['J1', 'JST 4-pol', 'JST 5-pol', false], ['J1', 'USB-C', 'Micro-USB', false], ['R1', '100', '100 0603', true], ['C1', '10µF/25V', '10µF 25 V', true]] as const)
  ok(sameMeaning(ref, a, b) === want, `${ref}: „${a}" und „${b}" ${want ? 'sind dasselbe Teil' : 'sind verschiedene Teile'}`)
console.log(failed ? `\n${failed} FEHLER` : '\nBestellnummern: alles in Ordnung'); process.exit(failed ? 1 : 0)
