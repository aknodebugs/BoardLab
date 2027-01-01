// Bauteil-Physik in der Entwurfsprüfung:  npx tsx tests/physics.ts
// Je Regel mindestens ein Treffer und ein Nicht-Treffer.
import { designReview } from '../src/core/review/review'
import { mlccRetention, dielectricOf, caseSize, inputFamily, isTantalMpn } from '../src/core/review/physics'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { rulesOf } from '../src/core/rules'
import type { Board, Footprint, Pad } from '../src/core/model'
import type { LibSymbol } from '../src/core/library/kicadLib'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
let y = 0
type Opt = { lib?: string; props?: Record<string, string>; pins?: Record<string, [name: string, type: string]> }
type PartDef = [ref: string, value: string, pads: Record<string, string>, opt?: Opt]
function build(nets: string[], parts: PartDef[]): Board {
  const b = emptyBoard('t', 80, 60); b.nets = ['', ...nets]
  for (const [ref, value, pads, opt] of parts) {
    y += 2
    const ps: Pad[] = Object.entries(pads).map(([num, net], i) => ({ num, type: 'smd', shape: 'rect', at: { x: 5 + i, y }, local: { x: i, y: 0 }, rot: 0, size: { x: 0.6, y: 0.6 }, rratio: 0, layers: ['F.Cu', 'F.Mask'], net: net ? b.nets.indexOf(net) : 0 }))
    const f: Footprint = { ref, value, lib: opt?.lib ?? '', at: { x: 5, y }, rot: 0, side: 'top', pads: ps, graphics: [], localGraphics: [], texts: [], models: [], props: opt?.props ?? {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false }
    b.footprints.push(f)
    if (opt?.pins) {
      b.schematic ??= { defs: {}, symbols: [], wires: [], labels: [], nc: [] }
      const def: LibSymbol = { name: ref, extends: '', props: {}, shapes: [], units: 1, pins: Object.entries(opt.pins).map(([num, [name, type]]) => ({ num, name, type, at: { x: 0, y: 0 }, rot: 0, len: 2.54, unit: 0, hidden: false })) }
      b.schematic.defs[ref] = def
      b.schematic.symbols.push({ def: ref, ref, value, footprint: '', at: { x: 0, y: 0 }, rot: 0, mirror: false, unit: 1 })
    }
  }
  return b
}
const find = (b: Board, rule: string) => designReview(b).filter(f => f.rule === rule)
const has = (b: Board, sev: string, rule: string) => find(b, rule).some(f => f.severity === sev)

const C0603 = 'Capacitor_SMD:C_0603_1608Metric', C1206 = 'Capacitor_SMD:C_1206_3216Metric'
const R0603 = 'Resistor_SMD:R_0603_1608Metric', R0805 = 'Resistor_SMD:R_0805_2012Metric'

console.log('MLCC: Kapazität unter Gleichspannung')
{
  // Gegenprobe des Modells mit den Murata-Medianen (switchmode.io): 4,7 µF X7R bei 12 V – 0805 0,47
  const r = mlccRetention(4.7e-6, '0805', 'X7R', 12)!
  ok(Math.abs(r - 0.47) < 0.05, `4,7 µF X7R 0805 bei 12 V ≈ 47 % (Modell ${Math.round(r * 100)} %)`)
  const fp = (props: Record<string, string>, value = '10u') => ({ ref: 'C1', value, lib: '', props } as unknown as Footprint)
  ok(dielectricOf(fp({ MPN: 'GRM188R61A106KE69D' })) === 'X5R' && dielectricOf(fp({ MPN: 'CL21B106KOQNNNE' })) === 'X7R' && dielectricOf(fp({}, '100n C0G')) === 'C0G', 'Dielektrikum aus Murata-/Samsung-Teilenummer und Wert')
  ok(caseSize({ ...fp({ MPN: 'GRM31CR61E106KA12L' }), lib: '' }) === '1206' && caseSize({ ...fp({}), lib: C0603 }) === '0603', 'Baugröße aus Teilenummer und Footprint')
  const mk = (lib: string, value = '10u') => build(['+5V', '+3V3', 'GND'], [['U1', 'AMS1117-3.3', { 1: 'GND', 2: '+3V3', 3: '+5V' }], ['C1', value, { 1: '+5V', 2: 'GND' }, { lib }], ['C2', '10u', { 1: '+3V3', 2: 'GND' }, { lib: C1206 }]])
  const hit = find(mk(C0603), 'mlcc-dc-bias')
  ok(hit.length === 1 && hit[0].severity === 'warn' && /C1/.test(hit[0].title) && /X5R angenommen/.test(hit[0].detail) && /U1/.test(hit[0].detail), '10 µF 0603 an 5 V am Regler: Warnung, X5R angenommen')
  ok(find(mk(C1206), 'mlcc-dc-bias').length === 0, '10 µF 1206 an 5 V: kein Befund')
  ok(find(mk(C0603, '10u C0G'), 'mlcc-dc-bias').length === 0, 'C0G: kein Befund')
}

console.log('Rückspeisung über Schutzdioden')
{
  const mk = (sensVdd: string) => build(['+5V', '+3V3', 'GND', 'EN_SENS', '3V3_SENS', 'SDA'], [
    ['U1', 'MCU', { 1: '+3V3', 2: 'GND', 3: 'EN_SENS', 4: 'SDA' }, { pins: { 1: ['VDD', 'power_in'], 2: ['GND', 'power_in'], 3: ['PA1', 'bidirectional'], 4: ['PA2', 'bidirectional'] } }],
    ['U2', 'AP2112K-3.3', { 1: '+5V', 2: 'GND', 3: 'EN_SENS', 5: '3V3_SENS' }, { pins: { 1: ['VIN', 'power_in'], 2: ['GND', 'power_in'], 3: ['EN', 'input'], 5: ['VOUT', 'power_out'] } }],
    ['U3', 'BME280', { 1: sensVdd, 2: 'GND', 3: 'SDA' }, { pins: { 1: ['VDD', 'power_in'], 2: ['GND', 'power_in'], 3: ['SDA', 'bidirectional'] } }],
    ['R1', '4k7', { 1: 'SDA', 2: '+3V3' }]])
  const f = find(mk('3V3_SENS'), 'backfeed')
  ok(f.length === 1 && f[0].severity === 'warn' && /U3/.test(f[0].title) && /U1/.test(f[0].detail) && /R1/.test(f[0].detail) && /U2/.test(f[0].detail), 'Sensor an per EN geschaltetem Regler, SDA vom Controller und Pull-up an Dauerversorgung: Warnung')
  ok(find(mk('+3V3'), 'backfeed').length === 0, 'Sensor an Dauerversorgung: kein Befund')
}

console.log('Logikpegel')
{
  const mk = (rx: string, rxVcc: string, drvVcc = '+3V3') => build(['+5V', '+3V3', 'GND', 'SIG'], [
    ['U1', 'MCU', { 1: drvVcc, 2: 'GND', 3: 'SIG' }, { pins: { 1: ['VDD', 'power_in'], 2: ['GND', 'power_in'], 3: ['PA0', 'output'] } }],
    ['U2', rx, { 1: rxVcc, 2: 'GND', 3: 'SIG' }, { pins: { 1: ['VCC', 'power_in'], 2: ['GND', 'power_in'], 3: ['SER', 'input'] } }]])
  ok(has(mk('74HC595', '+5V'), 'warn', 'logic-level'), '3,3-V-Ausgang an 74HC an 5 V (VIH 3,5 V): Warnung')
  ok(find(mk('74HCT595', '+5V'), 'logic-level').length === 0, '3,3-V-Ausgang an 74HCT an 5 V (VIH 2,0 V): kein Befund')
  ok(find(mk('TOTALLY_UNKNOWN', '+5V'), 'logic-level').length === 0, 'unbekannter Baustein: übersprungen')
  ok(find(mk('ATmega328P-AU', '+3V3', '+5V'), 'logic-level').some(x => /VCC \+ 0,5 V/.test(x.title)), '5-V-Ausgang an ATmega328P an 3,3 V: Eingang über VCC + 0,5 V')
  ok(inputFamily('CD4011B', 5)?.vih === 3.5 && inputFamily('74HC00', 3.3) === undefined, 'CMOS 4000B 3,5 V bei 5 V; 74HC bei 3,3 V ohne Tabellenwert übersprungen')
}

console.log('ESP32: ADC-Fenster und Strapping')
{
  const adc = (rb: string) => build(['+12V', '+3V3', 'GND', 'VBAT_ADC'], [
    ['U1', 'ESP32-C3-WROOM-02', { 1: '+3V3', 3: 'VBAT_ADC', 9: 'GND' }], ['R1', '100k', { 1: '+12V', 2: 'VBAT_ADC' }], ['R2', rb, { 1: 'VBAT_ADC', 2: 'GND' }]])
  const w = find(adc('33k'), 'esp32-adc')
  ok(w.length === 1 && w[0].severity === 'warn' && /2,5 V|2,50 V/.test(w[0].title) && /R2 auf etwa/.test(w[0].detail) && /ESP-IDF/.test(w[0].source), '12 V über 100k/33k ≈ 2,98 V an ESP32-C3: über 2,5 V, mit Vorschlag')
  ok(find(adc('22k'), 'esp32-adc').every(x => x.severity === 'ok'), '100k/22k ≈ 2,16 V: im Bereich')
  const strap = (bleed: string) => build(['+3V3', 'GND', 'IO8', 'GATE', 'OUT'], [
    ['U1', 'ESP32-C3-WROOM-02', { 1: '+3V3', 7: 'IO8', 9: 'GND' }], ['R1', '100R', { 1: 'IO8', 2: 'GATE' }], ['R2', bleed, { 1: 'GATE', 2: 'GND' }], ['Q1', 'AO3400', { 1: 'GATE', 2: 'GND', 3: 'OUT' }]])
  ok(find(strap('10k'), 'esp32-strap').some(x => x.severity === 'error' && /über R1/.test(x.title)), 'GPIO8 über Gate-Vorwiderstand und 10-kΩ-Ableitwiderstand nach GND: Fehler')
  ok(!find(strap('1M'), 'esp32-strap').some(x => x.severity === 'error'), 'mit 1 MΩ: kein Fehler')
  const div = (rd: string) => build(['+3V3', 'GND', 'IO9'], [['U1', 'ESP32-C3-WROOM-02', { 1: '+3V3', 8: 'IO9', 9: 'GND' }], ['R3', '10k', { 1: 'IO9', 2: '+3V3' }], ['R4', rd, { 1: 'IO9', 2: 'GND' }]])
  ok(find(div('10k'), 'esp32-strap').some(x => x.severity === 'warn' && /undefiniert/.test(x.title)), 'GPIO9 mit 10k hoch und 10k runter (1,65 V): undefiniert')
  ok(!find(div('100k'), 'esp32-strap').some(x => x.severity === 'error' || x.severity === 'warn'), '10k hoch, 100k runter (3,0 V): sicher High')
}

console.log('0-Ω-Brücken und Widerstandslast')
{
  const mk = (lib: string) => { const b = build(['+5V', '+5V_OUT', 'GND'], [['R1', '0R', { 1: '+5V', 2: '+5V_OUT' }, { lib }]]); b.rules = { ...rulesOf(b), netCurrent: { '+5V': 2, '+5V_OUT': 1.5 } }; return b }
  ok(has(mk(R0603), 'warn', 'jumper-current'), '0603-Brücke mit 1,5 A (Nennstrom 1 A): Warnung')
  ok(find(mk(R0805), 'jumper-current').length === 0, '0805-Brücke mit 1,5 A (Nennstrom 2 A): kein Befund')
  const pr = (value: string) => build(['+5V', 'GND'], [['R2', value, { 1: '+5V', 2: 'GND' }, { lib: R0603 }]])
  ok(has(pr('100R'), 'error', 'resistor-power'), '100 Ω 0603 an 5 V (250 mW bei 100 mW): Fehler')
  ok(has(pr('390R'), 'warn', 'resistor-power'), '390 Ω 0603 an 5 V (64 mW): über 50 %, Warnung')
  ok(find(pr('10k'), 'resistor-power').length === 0, '10 kΩ an 5 V: kein Befund')
}

console.log('Schottky-Sperrstrom')
{
  const latch = (d: string) => build(['+BAT', 'GND', 'LATCH', 'BTN', 'OUT'], [['Q1', 'AO3401', { 1: 'LATCH', 2: '+BAT', 3: 'OUT' }], ['R1', '1M', { 1: 'LATCH', 2: '+BAT' }], ['D1', d, { 1: 'LATCH', 2: 'BTN' }], ['SW1', 'Taster', { 1: 'BTN', 2: 'GND' }]])
  ok(find(latch('BAT54'), 'schottky-leak').some(x => x.severity === 'warn' && /Richtwert/.test(x.detail) && /Nexperia/.test(x.detail)), 'BAT54 am 1-MΩ-Gate-Knoten: Warnung mit Richtwert und Datenblattwert')
  ok(find(latch('1N4148'), 'schottky-leak').length === 0, '1N4148 (Silizium): kein Befund')
  const solar = build(['VBAT', 'SOLAR', 'GND'], [['BT1', 'LiPo', { 1: 'VBAT', 2: 'GND' }], ['D2', 'SS14', { 1: 'VBAT', 2: 'SOLAR' }]])
  ok(find(solar, 'schottky-leak').some(x => x.severity === 'info' && /entlädt/.test(x.title)), 'Schottky mit Kathode am Akku: Hinweis')
}

console.log('Tantal an Steckereingängen')
{
  const mk = (value: string) => build(['+12V', 'GND'], [['J1', 'Conn_01x02', { 1: '+12V', 2: 'GND' }], ['C1', value, { 1: '+12V', 2: 'GND' }, { lib: 'Capacitor_Tantalum_SMD:CP_EIA-3528-21_Kemet-B' }]])
  ok(has(mk('22u 16V'), 'warn', 'tantal-hotplug'), '16-V-Tantal an 12-V-Steckereingang (75 %): Warnung')
  ok(find(mk('22u 35V'), 'tantal-hotplug').length === 0, '35-V-Tantal an 12 V (34 %): kein Befund')
  ok(find(mk('22u 16V Polymer'), 'tantal-hotplug').length === 0, 'Polymer-Tantal: kein Befund')
}

console.log('Leistung nur mit bekanntem Strom')
{
  const mk = (value: string, i: number, nets = ['VSCHIENE', 'SIGNAL']) => { const b = build([...nets, 'GND'], [['R1', value, { 1: nets[0], 2: nets[1] }, { lib: R0603 }]]); b.rules = { ...rulesOf(b), netCurrent: { [nets[0]]: i, [nets[1]]: i } }; return b }
  ok(find(mk('10k', 5), 'resistor-power').length === 0, '10 kΩ zwischen zwei 5-A-Netzen: keine 250 kW')
  ok(find(mk('1R', 5), 'resistor-power').length === 0, '1 Ω bei 5 A wären 5 V Abfall: kein Messwiderstand, keine Zahl')
  const s = find(mk('0.1R', 2), 'resistor-power')
  ok(s.length === 1 && s[0].severity === 'warn' && /400 mW/.test(s[0].title), '0,1 Ω mit 2 A (0,2 V Abfall): bis 400 mW als Warnung')
}
console.log('Regler am Kondensator')
{
  const b = build(['+12V', '+5V', '+3V3', 'GND'], [['U1', 'AMS1117-3.3', { 1: 'GND', 2: '+3V3', 3: '+5V' }], ['C1', '2.2u', { 1: '+12V', 2: 'GND' }, { lib: C0603 }]])
  const f = find(b, 'mlcc-dc-bias')
  ok(f.length === 1 && f[0].severity === 'info' && !/U1/.test(f[0].detail), 'Kondensator an 12 V hängt nicht am Regler, nur weil beide an GND liegen')
}
{
  // Zwei Regler gleicher Bauart an zwei Netzen mit derselben Spannung: C1 allein reicht nicht, neben C2 steht ein großer Elko
  const b = build(['+5V', '+5VA', '+3V3', '+3V3A', 'GND'], [['U1', 'TPS62130', { 1: 'GND' }], ['C1', '10u', { 1: '+5V', 2: 'GND' }, { lib: C0603 }], ['C2', '10u', { 1: '+5VA', 2: 'GND' }, { lib: C0603 }], ['C3', '10u', { 1: '+5V', 2: 'GND' }, { lib: C0603 }]])
  const f = find(b, 'mlcc-dc-bias'), all = f.map(x => x.detail).join(' '); ok(/\+5VA?–GND/.test(all) && /\+5V–GND/.test(all) && /\+5VA–GND/.test(all), `gleiche Kondensatoren an zwei Schienen: beide werden genannt (${f.map(x => x.title).join(' | ')})`)
}
console.log('Kathode, Versorgungspins, Tantal-Teilenummern')
{
  const solar = (pins: Record<string, [string, string]>, nets: Record<string, string>) => build(['VBAT', 'SOLAR', 'GND'], [['BT1', 'LiPo', { 1: 'VBAT', 2: 'GND' }], ['D2', 'SS14', nets, { pins }]])
  ok(find(solar({ 1: ['A', 'passive'], 2: ['C', 'passive'] }, { 1: 'SOLAR', 2: 'VBAT' }), 'schottky-leak').length === 1, 'Kathode heißt C und liegt an Pad 2: erkannt')
  ok(find(solar({ 1: ['A', 'passive'], 2: ['C', 'passive'] }, { 1: 'VBAT', 2: 'SOLAR' }), 'schottky-leak').length === 0, 'Anode am Akku: kein Befund')
  const back = (pin: string, numbered = false) => build(['+5V', '+3V3', 'GND', 'EN_S', 'V_SENS', 'SDA'], [
    ['U1', 'MCU', { 1: '+3V3', 2: 'GND', 3: 'EN_S', 4: 'SDA' }, { pins: { 1: ['VDD', 'power_in'], 2: ['GND', 'power_in'], 3: ['PA1', 'bidirectional'], 4: ['PA2', 'bidirectional'] } }],
    ['Q1', 'AO3401', { 1: 'EN_S', 2: '+3V3', 3: 'V_SENS' }, { lib: 'SOT-23', ...(numbered ? { pins: { 1: ['1', 'passive'], 2: ['2', 'passive'], 3: ['3', 'passive'] } } : { pins: { 1: ['G', 'input'], 2: ['S', 'passive'], 3: ['D', 'passive'] } }) }],
    ['U3', 'Sensor', { 1: 'V_SENS', 2: 'GND', 3: 'SDA', 4: '+3V3' }, { pins: { 1: [pin, 'passive'], 2: ['GND', 'power_in'], 3: ['SDA', 'bidirectional'], 4: ['CFG', 'passive'] } }]])
  ok(['VSYS', 'VBAT', 'VBUS', 'VIN', 'PVIN', '5V', '1V8', 'VDD'].every(p => find(back(p), 'backfeed').length === 1), 'Rückspeisung auch bei VSYS, VBAT, VBUS, VIN, PVIN, 5V, 1V8')
  ok(find(back('VDD', true), 'backfeed').length === 1, 'P-Kanal-MOSFET, dessen Symbol die Pins nur 1/2/3 nennt: Belegung aus der Datenbank')
  ok(['TPS61088RHLR', 'TPS2121RUXR', 'TPS2553DBVR', 'TPS54360DDAR', 'TCM809'].every(x => !isTantalMpn(x)) && ['TPSD107K010R0050', 'TAJB106K016RNJ', 'TAP106K016SCS', 'T491B106K016AT'].every(isTantalMpn), 'TPS-Bausteine von TI sind kein Tantal, TPSD107K010R0050 schon')
}

console.log(failed ? `\n${failed} Fehler` : '\nAlle Tests der Bauteil-Physik bestanden')
process.exit(failed ? 1 : 0)
