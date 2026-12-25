// Typische Schaltplan- und Bestellfehler, an kleinen selbst gebauten Schaltungen eingebaut: Jeder muss gemeldet werden, die richtige
// Schaltung daneben nicht.  npx tsx tests/pruefung-fehlerbilder.ts
// Sollwerte aus Datenblättern: SHT4x VDD 1,08–3,6 V; W25Q128JW 1,7–1,95 V; SN74LVC125A 1,65–3,6 V; CH32V203 VDD bis 3,6 V;
// MAX485 4,75–5,25 V; RP2040 Kap. 5.5.3.1: IOVDD höchstens 3,63 V, Pin höchstens IOVDD + 0,5 V; STM32F401/F411/F446 LQFP64: VCAP_1 = Pin 30
import { designReview } from '../src/core/review/review'
import { usbSign } from '../src/core/review/esp32'
import { partChecks } from '../src/core/parts/partChecks'
import { findSeed } from '../src/core/parts/db'
import { espChip, MCU_SPECS, moduleTable } from '../src/core/parts/mcuPins'
import { classify } from '../src/core/packages'
import { checkOrderedPart, type CatalogPart } from '../src/core/export/orderedPart'
import { coverage, parseRequirements } from '../src/core/design/requirements'
import { planDesign } from '../src/core/design/plan'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board, Footprint, Pad } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
type P = [ref: string, value: string, lib: string, pads: string]
/** pads: „Nummer/Name:Netz …"; ohne Netz bleibt der Pad offen */
function build(parts: P[]): Board {
  const b = emptyBoard('t', 80, 60); b.nets = ['']
  const net = (n: string) => { if (!n) return 0; const i = b.nets.indexOf(n); return i >= 0 ? i : b.nets.push(n) - 1 }
  parts.forEach(([ref, value, lib, pads], k) => {
    const l = pads.split(' ').map((t, i): Pad => { const [, num, pin, n] = /^([^/:]+)(?:\/([^:]+))?:(.*)$/.exec(t)!; return { num, ...(pin ? { pin } : {}), type: 'smd', shape: 'rect', at: { x: 5 + i, y: 3 * k }, local: { x: i, y: 0 }, rot: 0, size: { x: 0.5, y: 0.5 }, layers: ['F.Cu'], net: net(n) } as unknown as Pad })
    b.footprints.push({ ref, value, lib, at: { x: 5, y: 3 * k }, rot: 0, side: 'top', pads: l, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false } as unknown as Footprint)
  })
  return b
}
const review = (p: P[]) => designReview(build(p)).map(f => `${f.severity}:${f.rule}:${f.title}`)
const parts = (p: P[]) => { const b = build(p); return partChecks(b, new Map(b.footprints.map(f => [f.ref, { ...classify(f), kind: 'gullwing' as const }])), {}, {}).map(f => `${f.severity}:${f.title}`) }
const hit = (l: string[], re: RegExp) => l.some(x => re.test(x))
const C3: P = ['C1', '100n', 'x:C_0603', '1:+3V3 2:GND'], C5: P = ['C2', '100n', 'x:C_0603', '1:+5V 2:GND']

console.log('Versorgungspins')
{
  const u = (pads: string): P[] => [['U1', 'XYZ', 'x:SOIC-8', pads], ['U2', 'ABC', 'x:SOIC-8', '1/A:SIG 2/B:GND 3/VCC:+3V3'], C3]
  ok(!hit(review(u('1/VCC:+3V3 2/GND:GND 3/OUT:SIG')), /power-pin|supply-cap/), 'richtig angeschlossen: keine Meldung')
  ok(hit(review(u('1/VCC:GND 2/GND:+3V3 3/OUT:SIG')), /error:power-pin:U1: GND/) && hit(review(u('1/VCC:GND 2/GND:+3V3 3/OUT:SIG')), /error:power-pin:U1: VCC .*Masse/), 'Plus und Masse vertauscht: beide Pins Fehler')
  ok(hit(review(u('1/VCC:+3V3 2/GND: 3/OUT:SIG 4/IN:X')), /error:power-pin:U1: Masse nicht/), 'Masse offen: Fehler')
  ok(hit(review(u('1/VCC: 2/GND:GND 3/OUT:SIG 4/IN:X')), /error:power-pin:U1: Versorgung nicht/), 'Versorgung offen: Fehler')
  ok(hit(review([u('1/VCC:+5V 2/GND:GND 3/OUT:SIG')[0], u('1:SIG')[1], C3]), /supply-cap:\+5V/), 'Versorgungsnetz ganz ohne Kondensator: Warnung')
  ok(hit(review([['U1', 'CH340', 'x:SOP-16', '1/GND:GND 2/D+:USB_DM 3/D-:USB_DP 4/VCC:+5V'], C5, ['J1', 'USB', 'x:USB', '1:USB_DP 2:USB_DM']]), /D\+ und D− vertauscht/), 'USB-Leitungen über Kreuz: Fehler')
  ok(['USB_D+', '/D_P', 'USB_DP', 'D+'].every(n => usbSign(n) === 1) && ['D-', 'USB_DM', '/USB/D_N'].every(n => usbSign(n) === -1) && ['LED_P', 'ADD', 'GND', 'SDA'].every(n => usbSign(n) === 0), 'USB-Namen richtig gelesen')
}
console.log('Regler')
{
  const r = (v: string, en = '+5V') => review([['U1', v, 'x:SOT-23-5', `1/VIN:+5V 2/GND:GND 3/EN:${en} 4/NC: 5/VOUT:+3V3`], C3, C5])
  ok(!hit(r('AP2112K-3.3'), /reg-type/) && hit(r('AP2112K-1.8'), /reg-type.*1,80 V/) && hit(r('AP2112K-5.0'), /reg-type.*5,00 V/), '1,8-V- und 5-V-Ausführung an +3V3: Warnung, 3,3 V nicht')
  ok(hit(r('AP2112K-3.3', 'GND'), /reg-type.*EN liegt an Masse/), 'EN fest an Masse: Warnung')
}
console.log('Polung')
{
  const led = (k: string, a: string): P[] => [['D1', 'LED rot', 'x:LED_0603', `1/K:${k} 2/A:${a}`], ['R1', '1k', 'x:R_0603', '1:N1 2:+3V3']]
  ok(!hit(review(led('GND', 'N1')), /polarity/) && hit(review(led('N1', 'GND')), /error:diode-polarity.*verpolt/), 'LED mit Vorwiderstand an Plus: verpolt = Fehler')
  const st = (k: string, a: string): P[] => [['D1', 'LED', 'x:LED_0603', `1/K:${k} 2/A:${a}`], ['R1', '1k', 'x:R_0603', '1:N1 2:STAT'], ['U1', 'LADER', 'x:SOT-23-5', '1/STAT:STAT 2/GND:GND 3/VCC:+5V'], C5]
  ok(!hit(review(st('N1', '+5V')), /polarity/) && hit(review(st('+5V', 'N1')), /diode-polarity/), 'LED am Open-Drain-Ausgang: Kathode an der Schiene = Fehler')
  const tvs = (v: string, k: string, a: string): P[] => [['D1', v, 'x:SMA', `1/K:${k} 2/A:${a}`], ['J1', 'IN', 'x:K', '1:+24V 2:GND']]
  ok(!hit(review(tvs('SMAJ26A', '+24V', 'GND')), /polarity/) && hit(review(tvs('SMAJ26A', 'GND', '+24V')), /Durchlassrichtung/), 'Schutzdiode verkehrt: Fehler')
  ok(!hit(review(tvs('SMAJ26CA', 'GND', '+24V')), /polarity/) && !hit(review(tvs('ESD5B5.0ST1G', 'GND', '+24V')), /polarity/), 'Schutzdiode für beide Richtungen: keine Meldung')
  const rel = (d?: string): P[] => [['K1', 'Relais 12V', 'x:Relay', '1/A1:+12V 2/A2:COIL 3/COM:X'], ['Q1', 'MMBT3904', 'x:SOT-23', '1/B:B 2/E:GND 3/C:COIL'], ...(d ? [['D1', '1N4148W', 'x:SOD-123', d] as P] : [])]
  ok(hit(review(rel()), /warn:relay-diode/) && !hit(review(rel('1/K:+12V 2/A:COIL')), /relay-diode/) && hit(review(rel('1/K:COIL 2/A:+12V')), /error:relay-diode/), 'Relaisspule: Diode fehlt, richtig, verkehrt')
  const x = (v: string): P[] => [['Y1', '12MHz', 'x:Crystal', '1:X1 2:X2'], ['U1', 'MCU', 'x:QFN', '1:X1 2:X2 3:GND'], ['C8', v, 'x:C_0402', '1:X1 2:GND'], ['C9', '12pF', 'x:C_0402', '1:X2 2:GND']]
  ok(!hit(review(x('12pF')), /xtal-caps/) && hit(review(x('12nF')), /error:xtal-caps/), 'Quarzkondensator 12 nF statt 12 pF: Fehler')
}
console.log('Grenzwerte je Ausführung')
{
  const vcc = (v: string) => findSeed(v)?.vccMax
  ok(vcc('SHT45-AD1F-R2') === 3.6 && vcc('SHT41I-AD1F') === 5.5 && vcc('SHT31-DIS') === 5.5, 'SHT4x 3,6 V, SHT4xI und SHT3x 5,5 V')
  ok(vcc('W25Q128JWSIQ')! <= 2 && vcc('W25Q128JVSIQ') === 3.6, 'W25Q…JW ist ein 1,8-V-Typ')
  ok(vcc('SN74LVC125APWR') === 3.6 && vcc('74HC125') === 5.5 && vcc('SN74LVC07APWR') !== 3.6 && vcc('SN74LVC4245APW') !== 3.6, 'LVC bis 3,6 V, HC bis 5,5 V, LVC07 und LVC4245 ausgenommen')
  ok(vcc('CH32V203C8T6') === 3.6 && vcc('CH32V003F4P6') === 5.5 && vcc('CH32V103C8T6') === 5.5 && vcc('STM8L051') === 3.6 && vcc('STM8S003') === 5.5, 'CH32V2xx und STM8L 3,6 V, CH32V003/V103 und STM8S 5,5 V')
  ok(vcc('LM2904DR') === 26 && vcc('LM2904VDR') === 30 && vcc('LM358DR') === 30 && vcc('LM358BIDR') === 36 && vcc('LM2904LVIDR') === 5.5, 'LM2904 26 V, LM2904V und LM358 30 V, LM358B 36 V (TI SLOS068AB, Kap. 5.3), LV 5,5 V')
  const at = (v: string, rail: string, name = 'VCC') => parts([['U1', v, 'x:SOIC-8', `1/${name}:${rail} 2/GND:GND 3/A:X 4/B:Y`]])
  ok(hit(at('MAX485', '+3V3'), /zu niedrig/) && !hit(at('MAX485', '+5V'), /niedrig|überschritten/) && hit(at('TJA1050', '+3V3'), /zu niedrig/), 'MAX485 und TJA1050 an 3,3 V: Warnung')
  ok(hit(at('RP2040', '+5V', 'IOVDD'), /error.*überschritten/), 'RP2040: IOVDD zählt als Versorgungspin')
  ok(hit(at('CP2102', '+5V', 'VDD'), /VDD-Pin überschritten/) && !hit(at('CP2102', '+5V', 'REGIN'), /überschritten/), 'CP2102: 5 V nur am REGIN')
  ok(hit(at('NRF24L01', '+5V'), /error.*überschritten/) && !hit(at('ESP32-DevKitC', '+5V', '5V'), /überschritten/), 'Funkmodul an 5 V: Fehler, Entwicklungsplatine nicht')
  const q = (e: string, c: string) => parts([['Q1', 'BC547', 'x:TO-92', `1:${c} 2:B 3:${e}`]])
  ok(hit(q('LAST', 'GND'), /Kollektor liegt an Masse/) && !hit(q('GND', 'LAST'), /Kollektor/), 'BC547 (C-B-E) auf einer E-B-C-Platine: Warnung')
}
console.log('Pinnummern der Controller')
{
  const tab = (chip: string, fp: RegExp) => MCU_SPECS.find(m => m.re.test(chip))!.pkgs!.find(p => p.re.source.match(fp) && (!p.chip || p.chip.test(chip)))?.pins
  ok(tab('STM32F405RGT6', /64/)?.[31] === 'VCAP_1' && tab('STM32F405RGT6', /64/)?.[64] === 'VDD', 'STM32F405 LQFP64: VCAP_1 an 31, VDD auch an 64')
  ok(['STM32F401RET6', 'STM32F411RET6', 'STM32F446RET6'].every(c => tab(c, /64/)?.[30] === 'VCAP_1' && tab(c, /64/)?.[31] === 'VSS' && tab(c, /64/)?.[47] === 'VSS'), 'STM32F401/F411/F446: VCAP_1 an 30, VSS an 31 und 47')
  ok(tab('ATMEGA328PB-AU', /32/) === undefined && tab('ATMEGA328P-AU', /32/)?.[6] === 'VCC', 'ATmega328PB hat an Pin 3 und 6 Portpins: Tabelle gilt nicht')
  const old = build([['U1', 'ESP-WROOM-32', 'x:MOD', '1:GND']]).footprints[0]
  ok(espChip(old) === 'esp32' && moduleTable(old)?.[24] === 'IO0', 'ESP-WROOM-32 (alter Name) bekommt die ESP32-Regeln')
  const rp = (v: string) => review([['U1', 'RP2040', 'x:QFN-56', `1/IOVDD:+3V3 2/GPIO0:${v} 3/GPIO1:A 4/GND:GND 5/SWDIO:B 6/SWCLK:C 7/RUN:D 8/XIN:E`], C3])
  ok(hit(rp('+5V'), /error:mcu-io-level/) && !hit(rp('+3V3'), /mcu-io-level.*höchstens/), 'RP2040: 5 V an einem GPIO ist ein Fehler')
}
console.log('Bestelltes Teil')
{
  const two = (ref: string, value: string, lib: string, d = 0.75): Footprint => { const f = build([[ref, value, lib, '1:+3V3 2:GND']]).footprints[0]; f.pads[0].local = { x: -d, y: 0 }; f.pads[1].local = { x: d, y: 0 }; return f }
  const b = build([['C1', '10uF', 'x:C_0603_1608Metric', '1:+3V3 2:GND']]), f = b.footprints[0]; f.pads[0].local = { x: -0.75, y: 0 }; f.pads[1].local = { x: 0.75, y: 0 }
  const k = (x: Footprint, p: CatalogPart) => checkOrderedPart(b, x, p).issues.map(i => `${i.kind}/${i.level}`).join(), cap = (d: string, pkg: string, c?: Footprint): CatalogPart => ({ category: 'Multilayer Ceramic Capacitors MLCC', descr: d, pkg, footprint: c })
  ok(k(f, cap('10uF 10V X5R 0603', '0603', two('C1', '', 'x'))) === '', 'passender Kondensator: keine Meldung')
  ok(k(f, cap('10uF 10V X5R 0805', '0805', two('C1', '', 'x', 0.95))) === 'package/stop', '0805 auf 0603 auch mit geladener Katalog-Bauform')
  ok(k(f, cap('10uF 2.5V X5R 0603', '0603')) === 'voltage/stop', '2,5-V-Kondensator an 3,3 V: Sperre, auch wenn der Wert keine Spannung nennt')
  const t = (ref: string, v: string, lib: string, p: CatalogPart) => k(two(ref, v, lib), p)
  ok(t('U1', 'AP2112K-3.3', 'x:SOT-23-5', { mpn: 'AP2112K-5.0TRG1', category: 'Voltage Regulators' }).includes('value/stop') && !t('U1', 'AP2112K-3.3', 'x:A', { mpn: 'AP2112K-3.3TRG1', category: 'LDO' }), 'Regler mit falscher Ausgangsspannung')
  ok(t('Q1', 'BSS84', 'x:SOT-23', { mpn: '2N7002', category: 'MOSFETs' }).includes('value/stop') && !/value|mpn/.test(t('Q1', 'BSS84', 'x:SOT-23', { mpn: 'BSS84-7-F', category: 'MOSFETs' })), 'N-Kanal statt P-Kanal')
  ok(t('Y1', '12MHz', 'x:Crystal', { category: 'Crystals', descr: '16MHz 10pF', mpn: 'X2520' }).includes('value/stop') && !t('Y1', '12MHz', 'x:Crystal', { category: 'Crystals', descr: '12MHz 10pF', mpn: 'X2520' }).includes('value'), 'Quarz mit falscher Frequenz')
  ok(t('U3', 'W25Q64JV', 'x:WSON', { mpn: 'W25Q64JWZPIQ', category: 'NOR FLASH' }).includes('mpn/warn') && !t('U3', 'W25Q64JV', 'x:WSON', { mpn: 'W25Q64JVZPIQ', category: 'NOR FLASH' }), '1,8-V-Flash statt 3,3 V')
  ok(t('D1', 'Schottky', 'x:D_SOD-323', { pkg: 'SMA(DO-214AC)', category: 'Schottky Diodes' }).includes('package/stop') && !t('D1', 'Schottky', 'x:D_SMA', { pkg: 'DO-214AC(SMA)', category: 'Schottky Diodes' }), 'Diode SMA auf SOD-323')
}
console.log('Entwurf aus einem Wunsch')
{
  const w = parseRequirements('LED Streifen WS2812 300 Stück mit ESP32 ansteuern, 5 V 15 A Netzteil').req
  ok(w.qty === 5 && w.counts.pixel === 300 && !w.counts.load && planDesign(w).warnings.some(x => /300 LEDs ziehen bei vollem Weiß rund 18 A/.test(x)), '300 LEDs sind keine 300 Platinen und keine Last; 18 A gehen nicht über die Platine, das steht im Plan')
  ok(parseRequirements('WLAN Temperaturregler für die Heizung mit einem Relais').req.counts.load === 1 && parseRequirements('ESP32 mit Relais und Pumpe').req.counts.load === 2, 'ein Relais für die Heizung ist ein Ausgang')
  const ds = parseRequirements('ESP32-S3 mit DS18B20 und I2C Stecker, USB').req
  ok(coverage(ds, planDesign(ds).blocks.map(b => b.block.id)).open.some(o => /DS18B20/.test(o)), 'DS18B20 gilt nicht als über I²C angeschlossen')
  const can = planDesign(parseRequirements('CAN Bus Knoten 12 V mit ATmega328P').req).decisions.find(d => d.topic === 'CAN-Bus')
  ok(!!can && /keinen CAN-Controller/.test(can.why) && !/eingebaut/.test(can.why), 'ATmega328P: Begründung behauptet keinen CAN-Controller')
}
console.log(failed ? `\n${failed} Fehler` : '\nFehlerbilder: alles in Ordnung')
process.exit(failed ? 1 : 0)
