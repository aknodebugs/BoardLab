// Grenzfälle der Chip- und Schaltungsprüfung: Je Fall steht die richtige Schaltung neben der falschen, und was sich nicht lesen lässt, muss als
// „nicht geprüft" erscheinen statt still durchzugehen.  npx tsx tests/reviewGrenzen.ts
// Sollwerte: Raspberry Pi Pico 3V3(OUT) 300 mA; Teiler U·R2/(R1+R2); LiFePO4 3,65 V, Li-Ion 4,2 V je Zelle; RP2350 Datasheet: Messeingänge GPIO26–29
// (QFN-60) bzw. GPIO40–47 (QFN-80).
import './fixtures/heim'
import type { Board } from '../src/core/model'
import { chipReview } from '../src/core/review/chipReview'
import { relayCoils } from '../src/core/review/coil'
import { deratingChecks, limitCtx, VGS_MAX } from '../src/core/review/derating'
import { REV_FETS } from '../src/core/design/entry'
import { NFETS } from '../src/core/design/loads'
import { BAT_FETS } from '../src/core/design/modules'
import { findSeed, seedTypes } from '../src/core/parts/db'
import { strapChecks } from '../src/core/review/strapping'
import { diodeEnds } from '../src/core/review/diodes'
import { feedCurrents } from '../src/core/review/feedCurrent'
import { ntcOhm } from '../src/core/review/plugRules'
import { designReview, designReviewSplit } from '../src/core/review/review'
import { netVoltages } from '../src/core/review/voltages'
import { emptySchematic } from '../src/core/schematic/schematic'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const board = (p: P[] | Board) => Array.isArray(p) ? schaltung(p) : p
const finds = (p: P[] | Board, rule: string) => designReview(board(p)).filter(f => f.rule === rule && f.severity !== 'ok' && f.severity !== 'info')
const offen = (p: P[] | Board, re: RegExp) => designReviewSplit(board(p)).open.some(f => f.rule === 'review-offen' && re.test(f.detail))
const kurz = (l: { severity: string; title: string }[]) => l.map(f => `${f.severity}: ${f.title}`).join(' | ') || 'nichts'
const still = (p: P[] | Board, rule: string, msg: string) => { const l = finds(p, rule); ok(!l.length, `${msg}: ${l.length ? kurz(l) : 'still'}`) }
const rot = (p: P[] | Board, rule: string, msg: string, re = /./) => { const l = finds(p, rule); ok(l.length === 1 && re.test(`${l[0].title} ${l[0].detail}`), `${msg}: ${kurz(l)}`); return l[0] }
const T = 'TerminalBlock:TerminalBlock_1x02', R = 'R:R_0603', S23 = 'Package_TO_SOT_SMD:SOT-23', NT = (n: string): P => ['J1', 'Netzteil', T, `1:${n} 2:GND`]

console.log('3,3-V-Ausgang des Pico')
{
  const p = (a: number, cls = false) => { const b = schaltung([['A1', 'Raspberry Pi Pico', 'Module:RaspberryPi_Pico_Common_THT', '3/GND:GND 36/3V3:+3V3 39/VSYS:+5V'], ['J2', 'Sensoren', 'x:PinHeader_1x02', '1:+3V3 2:GND']], cls ? {} : { '+3V3': a }); if (cls) b.rules = { ...b.rules!, classes: [{ name: 'Strom 0,5 A', nets: ['+3V3', '+5V'], current: a }] }; return b }
  rot(p(0.4), 'module-output', '0,4 A eingetragen', /300 mA/); still(p(0.3), 'module-output', '0,3 A eingetragen')
  still(p(0.5, true), 'module-output', 'Stromklasse bis 0,5 A nennt nur eine Obergrenze'); ok(offen(p(0.5, true), /3,3-V-Ausgang des Pico/), 'die Stromklasse steht als nicht geprüft da')
}

console.log('I²C-Pull-ups an verschiedenen Schienen')
{
  const i2c = (sda: string, scl: string, v = '+5V'): P[] => [['U1', 'ESP32-C3', 'x:QFN', `1/VDD:+3V3 2/GND:GND 3/IO4:${sda} 4/IO5:${scl}`], ['R1', '4k7', R, `1:+3V3 2:${sda}`], ['R2', '4k7', R, `1:${v} 2:${scl}`], NT('+5V')]
  for (const [a, b] of [['SDA', 'SCL'], ['/SDA_BUS/SDA', '/SDA_BUS/SCL'], ['I2C_SDA_SDA1', 'I2C_SCL_SCL1'], ['SDA_ESDA', 'SDA_ESCL'], ['I2C1_SDA_3V3', 'I2C1_SCL_5V']]) { rot(i2c(a, b), 'i2c-rail', `${a} an 3,3 V, ${b} an 5 V`); still(i2c(a, b, '+3V3'), 'i2c-rail', `${a} und ${b} an 3,3 V`) }
  // Pegelwandler: beide Seiten tragen ihre Spannung im Namen, die Partner gehören je Seite zusammen
  still([...i2c('SDA_3V3', 'SCL_3V3', '+3V3'), ['R3', '4k7', R, '1:+5V 2:SDA_5V'], ['R4', '4k7', R, '1:+5V 2:SCL_5V']], 'i2c-rail', 'beide Seiten eines Pegelwandlers')
  still([['U1', 'ESP32-C3', 'x:QFN', '1/VDD:+3V3 2/GND:GND 3/IO4:SDA 4/IO5:SCL'], ['R1', '4k7', R, '1:+3V3 2:SDA'], ['R2', '4k7', R, '1:+3V3 2:SCL'], ['R3', '4k7', R, '1:+5V 2:SDA_5V'], NT('+5V')], 'i2c-rail', 'Pegelwandler, dessen zweite Leitung anders heißt')
}

console.log('Rückspeisung in VBUS über das Schutz-Array')
{
  const u = (r: string, more: P[] = [], drain = '5k1'): P[] => [['J1', 'USB_C', 'Connector_USB:USB_C_Receptacle', 'A4/VBUS:VBUS A6/D+:DP A7/D-:DM A12/GND:GND A5/CC1:CC1'], ['J2', 'Netzteil', T, '1:+5V_EXT 2:GND'], ['U2', 'AMS1117-3.3', 'SOT-223', '1/GND:GND 2/VO:+3V3 3/VI:+5V_EXT'],
    ['U5', 'USBLC6-2SC6', 'Package_TO_SOT_SMD:SOT-23-6', '1/I/O1:DP 2/GND:GND 3/I/O2:DM 4/I/O2:DM 5/VBUS:VBUS 6/I/O1:DP'], ['R9', drain, R, '1:VBUS 2:GND'], ...(r ? [['R1', r, R, '1:+3V3 2:DP'] as P] : []), ...more]
  const vb = (p: P[]) => designReview(schaltung(p)).filter(f => f.rule === 'vbus-backfeed')
  const a = vb(u('1k5')); ok(a.length === 1 && a[0].severity === 'warn' && /2(,\d+)? V/.test(a[0].title), `1,5 kΩ gegen 5,1 kΩ: ${kurz(a)}`)
  const b = vb(u('DNF?')); ok(!b.some(f => f.severity === 'warn') && b.some(f => f.severity === 'info'), `Pull-up ohne lesbaren Wert: ${kurz(b)}`)
  // 0 Ω ist ein lesbarer Wert: 3,3 V − 0,7 V stehen voll an VBUS. Zwei mal 20 kΩ ziehen gemeinsam: 2,6 V · 5,1 / (10 + 5,1) = 0,88 V, einzeln nur 0,53 V
  const n = vb(u('0')); ok(n.length === 1 && n[0].severity === 'warn' && /2,6 V/.test(n[0].title), `0 Ω: ${kurz(n)}`)
  const zwei = vb(u('20k', [['R2', '20k', R, '1:+3V3 2:DP']])); ok(zwei.some(f => f.severity === 'warn' && /87\d mV|0,88 V|0,87\d? V/.test(f.title) && /R1/.test(f.detail) && /R2/.test(f.detail)), `zweimal 20 kΩ nebeneinander: ${kurz(zwei)}`); ok(!vb(u('20k')).length, 'einmal 20 kΩ bleibt unter 0,8 V')
  ok(vb(u('20k', [['R2', '20k', R, '1:+3V3 2:DM']])).some(f => f.severity === 'warn'), 'je 20 kΩ an beiden Datenleitungen: ebenso')
  const z = vb(u('100k', [['R2', '1k', R, '1:+5V_EXT 2:DP']])); ok(z.some(f => f.severity === 'warn' && /R2/.test(f.detail)), `zweiter Pull-up an der höheren Schiene zählt: ${kurz(z)}`)
}

console.log('Versorgung bei vollem Akku')
{
  const f = (bat: string, chip: string): P[] => [['BT1', bat, 'Battery:BatteryHolder', '1/+:VBAT 2/-:GND'], ['U1', chip, 'SO:SOIC-8', '1/VCC:VBAT 2/GND:GND 3/SCL:SCL 4/SDA:SDA'], ['C1', '100n', 'C:C_0603', '1:VBAT 2:GND']]
  rot(f('LiFePO4 18650', '74LVC245'), 'chip-supply', 'LiFePO4 (voll 3,65 V) an einem 3,6-V-Baustein', /3,65 V/)
  still(f('LiFePO4 18650', '74HC125'), 'chip-supply', 'LiFePO4 an einem 5,5-V-Baustein'); still(f('LiPo 1S', '74HC125'), 'chip-supply', 'Li-Ion an einem 5,5-V-Baustein')
  const v = schaltung([NT('VSUP'), ['U1', 'LM358', 'SO:SOIC-8', '8/VCC:VSUP 4/GND:GND 1/OUT1:A 2/IN1-:A 3/IN1+:B']]); v.netVolts = { VSUP: { min: 20, nom: 28, max: 36, source: 'nutzer' } }
  rot(v, 'chip-supply', 'LM358 (30 V) an 20 bis 36 V', /36 V/)
}

console.log('Spulenspannung')
{
  const k = (v: string) => { const c = limitCtx(schaltung([NT('+5V'), ['K1', v, 'Relay_THT:Relay_SPDT', '1:COM 2:+5V 3:NO 4:NC 5:COIL'], ['Q2', 'AO3400A', S23, '1/G:G 2/S:GND 3/D:COIL'], ['D1', '1N4148W', 'Diode_SMD:D_SOD-123', '1/K:+5V 2/A:COIL']])); return relayCoils(c)[0] }
  for (const v of ['Relay 10A 30V', 'Relais 10A 24VDC / 5VDC', 'Relay 10A 24VDC', 'Relay 250V 10A']) ok(k(v)?.rated === (/5VDC/.test(v) ? 5 : undefined), `„${v}": Kontaktspannung ist nicht die Spule (${k(v)?.rated ?? 'offen'})`)
  for (const [v, u] of [['Relay 5V 10A', 5], ['SRD-12VDC-SL-C', 12], ['G5V-1 DC24', 24], ['Relais 12V', 12], ['HF3FF 10A 30VDC Spule 5V', 5], ['HF46F/005-HS1', 5], ['G5RL-1A 5V', 5], ['G5RL-1A 24V', 24]] as const) ok(k(v)?.rated === u, `„${v}": Spule ${k(v)?.rated} V`)
  ok(k('Relay 5V 12V')?.rated === undefined && !!k('Relay 5V 12V')?.open, 'zwei mögliche Spulenspannungen: offen')
  ok(!k('SSR 30V 2A') && !k('PhotoMOS Relay 60V') && !k('G3MB-202P 5VDC'), 'Halbleiterrelais haben keine Spule')
}

console.log('Optokoppler')
{
  const o = (k: string, j: string, more: P[] = [], r1 = '1k', opt = 'PC817'): P[] => [['U1', opt, 'Package_DIP:SMDIP-4', `1/A:A1 2/K:${k} 3/E:GND 4/C:OUT`], ['R1', r1, R, '1:+24V 2:A1'], ['R2', '10k', R, '1:+3V3 2:OUT'], ['J1', 'Eingang', 'TerminalBlock:TerminalBlock_1x03', j], ...more]
  rot(o('GND', '1:+24V 2:GND', [], '330'), 'opto-current', 'Kathode an Masse, 24 V über 330 Ω')
  still(o('+12V', '1:+24V 2:GND 3:+12V', [], '330'), 'opto-current', 'Kathode an der 12-V-Schiene des Steckers, 24 V über 330 Ω (33 mA)')
  rot(o('IN_COM', '1:+24V 2:GND 3:IN_COM', [], '330'), 'opto-current', 'Kathode frei an der Klemme: ungünstigster Fall, und die Meldung sagt es', /IN_COM.*0 V angenommen/)
  // 24 V über 10 kΩ sind 2,28 mA; 680 Ω parallel zur LED nehmen 1,2 V / 680 Ω = 1,76 mA davon weg
  const s = finds(o('GND', '1:+24V 2:GND', [['R3', '680', R, '1:A1 2:GND']], '10k').map((p): P => p[0] === 'R2' ? ['R2', '1k', R, p[3]] : p), 'opto-pull'); ok(s.length === 1 && /515 µA|0,5\d? mA|52\d µA|51\d µA/.test(s[0].title) && !/2,3 mA|2,28 mA/.test(s[0].title), `LED-Strom ohne den Anteil des Nebenwiderstands: ${kurz(s)}`)
  // ganz ohne Widerstand: 24 V an einer LED mit 1,2 V
  const d = (a: string, k: string, more: P[] = []): P[] => [NT('+24V'), ['U1', 'PC817', 'Package_DIP:SMDIP-4', `1/A:${a} 2/K:${k} 3/E:GND 4/C:OUT`], ['R2', '10k', R, '1:+3V3 2:OUT'], ...more]
  const e = rot(d('+24V', 'GND'), 'opto-current', 'LED direkt zwischen 24 V und Masse', /ohne Vorwiderstand/); ok(e?.severity === 'error', 'das ist ein Fehler, keine Warnung')
  rot(d('+24V', 'KS', [['Q1', 'AO3400A', S23, '1/G:TOR 2/S:GND 3/D:KS'], ['R4', '10k', R, '1:TOR 2:GND']]), 'opto-current', 'LED an 24 V, nur ein Transistor in Reihe', /ohne Vorwiderstand/)
  still(d('SIG', 'GND', [['J5', 'Eingang', T, '1:SIG 2:GND']]), 'opto-current', 'Signal unbekannter Spannung von einer Klemme'); ok(offen(d('SIG', 'GND', [['J5', 'Eingang', T, '1:SIG 2:GND']]), /kein Vorwiderstand im Kreis/), 'und als nicht geprüft genannt')
  ok(offen(d('+24V', 'KS', [['D4', 'LED gruen', 'LED_SMD:LED_0603', '1/K:X 2/A:KS'], ['R5', '4k7', R, '1:X 2:GND']]), /in Reihe/), 'zweite LED in Reihe: nicht beurteilt statt behauptet')
  ok(offen([['U1', 'LTV-827', 'Package_DIP:DIP-8', '1/A1:A1 2/K1:GND 3/A2:A2 4/K2:GND 5/E2:GND 6/C2:O2 7/E1:GND 8/C1:O1'], ['R1', '100', R, '1:+24V 2:A1'], NT('+24V')].map(p => p as P), /Strom durch die LED des Optokopplers/) , 'mehrkanaliger Optokoppler: nicht geprüft statt still')
}

console.log('Messeingänge und 5-V-feste Pins')
{
  const m = (v: string, pads: string, lib = 'Module:Pico'): P[] => [NT('+5V'), ['A1', v, lib, `1/GND:GND 2/3V3:+3V3 ${pads}`]]
  rot(m('RP2350B Modul', '50/GPIO41:+5V'), 'pin-voltage', 'RP2350B: GPIO41 ist ein Messeingang'); ok(offen(m('RP2350B Modul', '31/GPIO26:+5V'), /GPIO26.*5 V/), 'RP2350B: 5 V an GPIO26 sind nicht geprüft, weil nicht belegt'); still(m('RP2350B Modul', '31/GPIO26:+5V'), 'pin-voltage', 'und kein behaupteter Fehler')
  // Der Wert nennt nur RP2350, die Pinnamen stehen im Schaltplan statt in der Platinendatei
  const sch = (num: string, name: string) => { const b = schaltung(m('RP2350 Modul', `${num}:+5V 60:GND`).map((p): P => p[0] === 'A1' ? [p[0], p[1], p[2], p[3].replace(/\/[^:]+/g, '')] : p)), pin = (num: string, name: string) => ({ num, name, unit: 0 }); return { ...b, schematic: { ...emptySchematic(), symbols: [{ ref: 'A1', def: 'M', unit: 1 }], defs: { M: { name: 'M', pins: [pin('1', 'GND'), pin('2', '3V3'), pin(num, name), pin('60', 'GPIO47')] } } } } as unknown as Board }
  rot(sch('50', 'GPIO41'), 'pin-voltage', 'B-Typ an seinen Pinnamen im Schaltplan erkannt'); still(sch('31', 'GPIO26'), 'pin-voltage', 'GPIO26 dort kein behaupteter Fehler'); ok(offen(sch('31', 'GPIO26'), /GPIO26.*5 V/), '… sondern nicht geprüft')
  rot(m('Raspberry Pi Pico 2', '31/GPIO26:+5V'), 'pin-voltage', 'Pico 2: GPIO26 ist ein Messeingang')
  rot(m('Arduino Nano RP2040 Connect', '5/D2:+5V', 'Module:Arduino_Nano'), 'pin-voltage', 'Nano RP2040 Connect an 5 V'); rot(m('Arduino Nano Connect', '5/D2:+5V', 'Module:Arduino_Nano'), 'pin-voltage', 'Nano Connect ohne „RP2040" im Wert'); still(m('Arduino Nano', '5/D2:+5V', 'Module:Arduino_Nano'), 'pin-voltage', 'Arduino Nano (5 V)')
}

console.log('Gate-Grenzen und Versorgung hinter einer Z-Diode')
{
  const fets = seedTypes.filter(s => s.cls === 'mosfet').map(s => s.mpn).filter(m => !VGS_MAX[m]); ok(!fets.length, `jeder MOSFET der Bauteildaten hat eine Gate-Grenze${fets.length ? ': ' + fets.join(', ') : ''}`)
  const bau = [...REV_FETS, ...BAT_FETS, ...Object.values(NFETS)].filter(f => { const d = findSeed(f.type); return !d || !VGS_MAX[d.mpn] || 'vgs' in f && f.vgs !== VGS_MAX[d.mpn] }).map(f => f.type); ok(!bau.length, `auch jeder MOSFET des Baukastens, mit demselben Wert${bau.length ? ': ' + bau.join(', ') : ''}`)
  const rev = (z: string): P[] => [['J1', 'Netzteil', T, '1:VRAW 2:GND'], ['Q1', 'SQD50P08-25L', 'Package_TO_SOT_SMD:TO-252-2', '1/G:TOR 2/D:VRAW 3/S:+24V'], ['D2', z, 'Diode_SMD:D_SOD-123', '1/K:+24V 2/A:TOR'], ['R1', '100k', R, '1:TOR 2:GND']], vgs = (p: P[]) => deratingChecks(schaltung(p)).find(x => x.rule === 'derate-vgs')
  ok(vgs(rev('BZT52C10'))?.state === 'ok', 'Z-Diode 10 V am Gate: in Ordnung'); ok(vgs(rev('BZT52C43'))?.state === 'error', `Z-Diode 43 V am Gate, 24 V Eingang: ${vgs(rev('BZT52C43'))?.state}, erlaubt sind ±20 V`)
  const low = (z: string): P[] => [NT('+24V'), ['U4', 'MCP1416', 'Package_TO_SOT_SMD:SOT-23-5', '1/NC: 2/VDD:LV 3/IN:PWM 4/GND:GND 5/OUT:TG'], ['R3', '2k2', R, '1:+24V 2:LV'], ['D4', z, 'Diode_SMD:D_SOD-123', '1/K:LV 2/A:GND'], ['C4', '1uF/50V', 'C:C_0603', '1:LV 2:GND'], ['Q2', 'IRLR3636', 'Package_TO_SOT_SMD:TO-252-2', '1/G:TG 2/D:AUS 3/S:GND'], ['J2', 'Heizung', T, '1:+24V 2:AUS']]
  still(low('BZT52C12'), 'chip-supply', 'Gate-Treiber hinter einer Z-Diode 12 V'); rot(low('BZT52C33'), 'chip-supply', 'Gate-Treiber hinter einer Z-Diode 33 V (24 V kommen an)', /24 V.*18 V/)
  ok(vgs(low('BZT52C12'))?.state === 'ok' && vgs(low('BZT52C33'))?.state === 'error', `und das Gate dahinter: ${vgs(low('BZT52C12'))?.value} V in Ordnung, ${vgs(low('BZT52C33'))?.value} V über ±16 V`)
}

console.log('LED am Statusausgang')
{
  const l = (r: string, pin: string, plus = '+5V', chip = 'BQ24074RGTR'): P[] => [NT('+5V'), ['J7', 'Akku', T, '1:+3V3 2:GND'], ['U1', chip, 'x:QFN-16', `13/IN:+5V 8/VSS:GND 1/VDD:+3V3 9/${pin}:STATUS`], ['D1', 'LED rot', 'LED_SMD:LED_0603', '1/K:MITTE 2/A:' + plus], ['R6', r, R, '1:MITTE 2:STATUS']]
  rot(l('10', 'CHG#'), 'led-resistor', '10 Ω am Ladeausgang', /300 mA/); still(l('1k', 'CHG#'), 'led-resistor', '1 kΩ am Ladeausgang'); rot(l('22', '~{PG}'), 'led-resistor', '22 Ω an PG'); still(l('10', 'ISET'), 'led-resistor', 'anderer Pin: nichts behauptet')
  const g = (r: string): P[] => [NT('+3V3'), ['U1', 'STM32F103C8T6', 'x:QFP', '1/VDD:+3V3 2/VSS:GND 3/PA5:LED'], ['R6', r, R, '1:LED 2:MITTE'], ['D1', 'LED rot', 'LED_SMD:LED_0603', '1/K:GND 2/A:MITTE']]
  rot(g('10'), 'led-resistor', 'LED vom Portpin nach Masse über 10 Ω', /130 mA/); still(g('330'), 'led-resistor', 'über 330 Ω')
}

console.log('Ableitwiderstand am Gate')
{
  const q = (rs: P[], drv = '3/IO4:X'): P[] => [NT('+3V3'), ['U5', 'ESP32-C3', 'x:QFN', `1/VDD:+3V3 2/GND:GND ${drv}`], ['Q1', 'AO3401A', S23, '1/G:BAT_GATE 2/S:+3V3 3/D:BATT'], ...rs]
  const hin = (p: P[]) => designReview(schaltung(p)).filter(f => f.rule === 'gate-bleed')
  ok(!hin(q([['R8', '1k', R, '1:BAT_GATE 2:GND']])).length, '1 kΩ fest nach Masse, Controller nicht angeschlossen: kein Hinweis'); ok(!hin(q([['R8', '470', R, '1:BAT_GATE 2:GND'], ['R9', '100', R, '1:TREIB 2:BAT_GATE']], '3/IO4:TREIB')).length, '470 Ω nach Masse zählen als Ableitung')
  ok(hin(q([['R9', '100', R, '1:TREIB 2:BAT_GATE']], '3/IO4:TREIB')).length === 1, 'nur Reihenwiderstand zum Controller: Hinweis bleibt')
}

console.log('Werte, die um Größenordnungen danebenliegen')
{
  const reg = (l: string, v = 'TPS63001DRC'): P[] => [NT('+5V'), ['U2', v, 'x:SON-10', '1/VOUT:+3V3 2/L2:SWB 3/PGND:GND 4/L1:SWA 5/VIN:+5V 6/EN:+5V 9/GND:GND 10/FB:+3V3'], ['L1', l, 'L:L_4x4', '1:SWA 2:SWB']]
  rot(reg('220uH'), 'coil-value', '220 µH am TPS63001', /zu groß/); still(reg('2.2uH'), 'coil-value', '2,2 µH am TPS63001'); rot(reg('0.22uH'), 'coil-value', '0,22 µH am TPS63001', /zu klein/); still(reg('1.5uH', 'TPS63021DSJ'), 'coil-value', '1,5 µH am TPS63021'); rot(reg('10uH', 'TPS63021DSJ'), 'coil-value', '10 µH am TPS63021'); ok(offen(reg('L?'), /Drossel am Auf-/), 'Drosselwert nicht lesbar: nicht geprüft')
  const en = (r: string, c: string): P[] => [NT('+3V3'), ['U1', 'ESP32-WROOM-32E', 'RF_Module:ESP32-WROOM-32E', '1/GND:GND 2/3V3:+3V3 3/EN:EN'], ['R1', r, R, '1:+3V3 2:EN'], ['C1', c, 'C:C_0603', '1:EN 2:GND']]
  still(en('10k', '1uF'), 'enable-delay', '10 kΩ und 1 µF an EN'); rot(en('10M', '1uF'), 'enable-delay', '10 MΩ und 1 µF', /14 s/); rot(en('10k', '100uF'), 'enable-delay', '10 kΩ und 100 µF', /1,4 s/); rot(en('10M', '10nF'), 'enable-delay', '10 MΩ und 10 nF', /hochohmig/); ok(offen(en('DNF?', '1uF'), /Einschaltzeit/), 'Pull-up nicht lesbar: nicht geprüft')
  const vnh = (up: P[]): P[] => [NT('+12V'), ['J8', 'Logik', T, '1:+3V3 2:GND'], ['U3', 'VNH5019A-E', 'x:SO-30', '1/VCC:+12V 2/GNDA:GND 3/EN/DIAGA:FAULT 4/EN/DIAGB:FAULT 5/OUTA:M1 6/OUTB:M2'], ['U1', 'STM32F103C8T6', 'x:QFP', '1/VDD:+3V3 2/VSS:GND 3/PA5:FAULT'], ...up]
  rot(vnh([]), 'mode-pin', 'VNH5019 ohne Pull-up an EN/DIAG', /ohne Pull-up/); still(vnh([['R1', '3k3', R, '1:+3V3 2:FAULT']]), 'mode-pin', 'VNH5019 mit 3,3 kΩ')
  const drv = (rv: string, rg: string, net = 'PWM'): P[] => [NT('+24V'), ['U4', 'MCP1416', 'Package_TO_SOT_SMD:SOT-23-5', `1/NC: 2/VDD:LV 3/IN:${net} 4/GND:GND 5/OUT:${net}_T`], ['R3', rv, R, '1:+24V 2:LV'], ['D4', 'BZT52C12', 'Diode_SMD:D_SOD-123', '1/K:LV 2/A:GND'], ['Q2', 'IRLR3636', 'Package_TO_SOT_SMD:TO-252-2', '1/G:TG 2/D:AUS 3/S:GND'], ['R5', rg, R, `1:${net}_T 2:TG`], ['J2', 'Heizung', T, '1:+24V 2:AUS']]
  rot(drv('220k', '10'), 'zener-feed', '220 kΩ vor der Versorgung des Gate-Treibers', /µA/); still(drv('2k2', '10'), 'zener-feed', '2,2 kΩ')
  rot(drv('2k2', '100k'), 'gate-series', '100 kΩ vor dem Gate, PWM', /230 µs/); still(drv('2k2', '10'), 'gate-series', '10 Ω vor dem Gate'); still(drv('2k2', '100k', 'SCHALT'), 'gate-series', '100 kΩ ohne PWM'); ok(offen(drv('2k2', '100k', 'SCHALT'), /Schaltzeit/), 'und als nicht geprüft genannt')
}

console.log('Taster nach Plus und Pegel an EN')
{
  const e = (more: P[], en: P[] = [['R1', '10k', R, '1:+3V3 2:EN'], ['C1', '1uF', 'C:C_0603', '1:EN 2:GND']]): P[] => [NT('+5V'), ['U2', 'ESP32-S3-WROOM-1-N8', 'RF_Module:ESP32-S3-WROOM-1', '1/GND:GND 2/3V3:+3V3 3/EN:EN 4/IO4:TASTE'], ...en, ...more], SW = 'Button_Switch_SMD:SW_SPST'
  const a = rot(e([['SW1', 'Taster', SW, '1:+5V 2:TASTE'], ['R5', '10k', R, '1:TASTE 2:GND']]), 'esp32-level', 'Taster von 5 V auf IO4', /SW1.*5,0 V/); ok(a?.severity === 'error', 'das ist ein Fehler')
  still(e([['SW1', 'Taster', SW, '1:+3V3 2:TASTE'], ['R5', '10k', R, '1:TASTE 2:GND']]), 'esp32-level', 'Taster von 3,3 V'); still(e([['SW1', 'Taster', SW, '1:GND 2:TASTE']]), 'esp32-level', 'Taster nach Masse')
  still(e([['SW1', 'Taster', SW, '1:+5V 2:TT'], ['R5', '10k', R, '1:TT 2:TASTE'], ['R6', '15k', R, '1:TASTE 2:GND']]), 'esp32-level', 'Taster von 5 V über einen Teiler (3 V)')
  const w = rot(e([['SW1', 'Taster', SW, '1:+5V 2:TT'], ['R5', '10k', R, '1:TT 2:TASTE']]), 'esp32-level', 'Taster von 5 V nur über 10 kΩ'); ok(w?.severity === 'warn', 'Strom begrenzt: Warnung')
  const en = (l: P[], more: P[] = []) => finds(e(more, l), 'esp32-en')
  const x = en([['R1', '100k', R, '1:+3V3 2:EN'], ['R9', '10k', R, '1:EN 2:GND'], ['C1', '1uF', 'C:C_0603', '1:EN 2:GND']]); ok(x.length === 1 && x[0].severity === 'error' && /0,30 V/.test(x[0].title), `EN über Teiler bei 0,3 V: ${kurz(x)}`)
  const y = en([['R1', '10k', R, '1:+3V3 2:EN'], ['R9', '10k', R, '1:EN 2:GND'], ['C1', '1uF', 'C:C_0603', '1:EN 2:GND']]); ok(y.length === 1 && y[0].severity === 'warn', `EN bei 1,65 V: ${kurz(y)}`)
  const z = en([]); ok(z.length === 1 && z[0].severity === 'error', `EN mit eigenem Netz, aber ohne Gegenstelle: eine Meldung (${kurz(z)})`); const q = en([['TP1', 'TP', 'x:TestPoint', '1:EN']]); ok(q.length === 1 && /Pull-up und ohne/.test(q[0].title), `EN ohne Pull-up und Kondensator: eine Meldung (${kurz(q)})`); ok(!en([['R1', '10k', R, '1:+3V3 2:EN'], ['C1', '1uF', 'C:C_0603', '1:EN 2:GND']]).length, 'EN richtig beschaltet: still')
  const d = schaltung(e([], [])); d.footprints.find(f => f.ref === 'U2')!.dnp = true; ok(!finds(d, 'esp32-en').length, 'nicht bestücktes Modul wird nicht geprüft')
  // andere Controller: dieselbe Regel in der Pegelprüfung, und ein Reset zwischen den Schwellen
  const st = (more: P[], rst = '7/NRST:RST') => schaltung([NT('+3V3'), ['J3', 'Netzteil', T, '1:+12V 2:GND'], ['U1', 'STM32F103C8T6', 'Package_QFP:LQFP-48_7x7mm_P0.5mm', `1/VBAT:+3V3 8/VSSA:GND 9/VDDA:+3V3 23/VSS:GND 24/VDD:+3V3 35/VSS:GND 36/VDD:+3V3 47/VSS:GND 48/VDD:+3V3 44/BOOT0:B0 10/PA0:TASTE ${rst}`], ['R1', '10k', R, '1:B0 2:GND'], ...more])
  const lv = strapChecks(st([['SW1', 'Taster', SW, '1:+12V 2:TASTE']])).filter(l => l.rule === 'mcu-io-level' && l.state !== 'ok'); ok(lv.length === 1 && lv[0].state === 'error' && /SW1/.test(lv[0].detail), `Taster von 12 V am STM32: ${lv.map(l => l.title).join()}`)
  const rs = strapChecks(st([['R7', '100k', R, '1:+3V3 2:RST'], ['R8', '20k', R, '1:RST 2:GND']])).filter(l => l.rule === 'mcu-reset'); ok(rs[0]?.state === 'error', `NRST auf 0,55 V: ${rs[0]?.state}, ${rs[0]?.title}`)
}

console.log('Lasten ohne Treiber am Controller')
{
  const e = (last: P, more: P[] = []): P[] => [NT('+5V'), ['U2', 'ESP32-S3-WROOM-1-N8', 'RF_Module:ESP32-S3-WROOM-1', '1/GND:GND 2/3V3:+3V3 3/EN:EN 4/IO4:AUS 5/IO5:AUS2'], ['R1', '10k', R, '1:+3V3 2:EN'], ['C1', '1uF', 'C:C_0603', '1:EN 2:GND'], last, ...more], K = 'Relay_THT:Relay_SPDT_SANYOU_SRD_Series_Form_C'
  const a = rot(e(['K1', 'SRD-05VDC-SL-C', K, '1:COM 2:AUS 3:NO 4:NC 5:GND']), 'pin-load', 'Relais SRD 5 V am Pin', /47,\d mA/); ok(a?.severity === 'error', 'Fehler, keine Warnung')
  rot(e(['M1', 'Motor 3V', 'x:PinHeader_1x02', '1:AUS 2:AUS2']), 'pin-load', 'Motor zwischen zwei Pins'); rot(e(['BZ1', 'Magnetsummer 5V 16Ohm', 'Buzzer_Beeper:Buzzer_12x9.5RM7.6', '1:AUS 2:GND']), 'pin-load', 'Summer mit 16 Ω', /206 mA/)
  const b = rot(e(['BZ1', 'Summer', 'Buzzer_Beeper:Buzzer_12x9.5RM7.6', '1:AUS 2:GND']), 'pin-load', 'Summer ohne Angabe'); ok(b?.severity === 'warn', 'Strom nicht bekannt: Warnung')
  still(e(['BZ1', 'Piezo-Summer', 'x:Buzzer', '1:AUS 2:GND']), 'pin-load', 'Piezo'); still(e(['LS1', 'Lautsprecher 8Ohm', 'x:Speaker', '1:NF 2:GND'], [['R5', '220', R, '1:AUS 2:NF']]), 'pin-load', 'Lautsprecher hinter 220 Ω (14 mA)')
  still(e(['K1', 'SRD-05VDC-SL-C', K, '1:COM 2:+5V 3:NO 4:NC 5:SP'], [['Q1', 'AO3400A', S23, '1/G:AUS 2/S:GND 3/D:SP'], ['D1', '1N4148W', 'Diode_SMD:D_SOD-123', '1/K:+5V 2/A:SP']]), 'pin-load', 'Relais über einen MOSFET')
  still(e(['K1', 'SRD-05VDC-SL-C', K, '1:GND 2:+5V 3:AUS 4:NC 5:SP'], [['Q1', 'AO3400A', S23, '1/G:AUS2 2/S:GND 3/D:SP'], ['D1', '1N4148W', 'Diode_SMD:D_SOD-123', '1/K:+5V 2/A:SP']]), 'pin-load', 'Kontakt des Relais an einem Eingang')
}

console.log('Servos, ULN2003, Zeitgrenze des Laders')
{
  const s = (v: string): P[] => [NT(v), ['J90', 'Servo', 'x:PinHeader_1x03', `1:SERVO1 2:${v} 3:GND`]]
  rot(s('+12V'), 'servo-supply', 'Servo an 12 V', /8,4 V/); still(s('+5V'), 'servo-supply', 'Servo an 5 V')
  const s2 = (a: string, b: string): P[] => [NT(b), ['J90', 'Servo', 'x:PinHeader_1x04', `1:${a} 2:${b} 3:SERVO1 4:GND`]]
  rot(s2('+3V3', '+12V'), 'servo-supply', 'erster Stift 3,3 V, zweiter 12 V', /12 V.*8,4 V/); still(s2('+3V3', '+5V'), 'servo-supply', 'erster Stift 3,3 V, zweiter 5 V')
  still([NT('+3V3'), ['J91', 'Leiste', 'x:PinHeader_1x06', '1:SERVO1 2:SERVO2 3:SERVO3 4:SERVO4 5:+3V3 6:GND']], 'servo-supply', 'Leiste zum eigenen Servotreiber mit 3,3-V-Logik')
  const u = (n: number, a: number, lib = 'Package_SO:SOIC-16_3.9x9.9mm_P1.27mm') => schaltung([NT('+12V'), ['U2', 'ULN2003A', lib, [...Array.from({ length: n }, (_, i) => `${16 - i}/${i + 1}C:L${i + 1}`), '8/E:GND', '9/COM:+12V'].join(' ')], ...Array.from({ length: n }, (_, i): P => [`J${i + 10}`, 'Last', T, `1:+12V 2:L${i + 1}`])], Object.fromEntries(Array.from({ length: n }, (_, i) => ['L' + (i + 1), a])))
  // Gerechnet wird mit der eingestellten Umgebung, ohne Angabe 40 °C (vorher fest 25 °C). Von Hand: 7 · 0,2 A · 1,0 V = 1,4 W; 40 + 1,4 · 88,6 = 164 °C;
  // 7 · 0,07 A · 0,9 V = 0,44 W, 79 °C; im DIP 40 + 1,4 · 66,7 = 133 °C; 7 · 0,15 A · 0,95 V = 1,0 W, im DIP 107 °C, im SOIC bei 60 °C Umgebung 148 °C
  const DIP = 'Package_DIP:DIP-16_W7.62mm', heiss = (b: Board, t: number): Board => ({ ...b, design: { wish: '', open: [], assumptions: [], want: [{ key: 'ambient', v: t }] } as unknown as Board['design'] })
  rot(u(7, 0.2), 'driver-sum', '7 × 200 mA im SOIC', /164 °C/); still(u(7, 0.07), 'driver-sum', '7 Relais mit 70 mA'); rot(u(7, 0.2, DIP), 'driver-sum', '7 × 200 mA im DIP', /133 °C/); still(u(7, 0.15, DIP), 'driver-sum', '7 × 150 mA im DIP')
  rot(heiss(u(7, 0.15), 60), 'driver-sum', '7 × 150 mA im SOIC bei 60 °C', /60 °C Umgebung bei etwa 148 °C/)
  // ein Ausgang fest überlastet, ein zweiter nur als Netzklasse: Die Klasse darf die feststehende Überlast nicht verdecken
  const gemischt = (fest: number) => { const b = u(2, fest); return { ...b, rules: { ...b.rules!, netCurrent: { L1: fest }, classes: [{ name: 'Last', nets: ['L2'], current: 0.4 }] } } as Board }
  rot(gemischt(0.8), 'driver-sum', '0,8 A fest, daneben eine Netzklasse', /0,5 A/); still(gemischt(0.1), 'driver-sum', '0,1 A fest, daneben eine Netzklasse')
  const acht = (n: number, a: number) => schaltung([NT('+12V'), ['U2', 'ULN2803A', 'Package_SO:SOIC-18W_7.5x11.6mm_P1.27mm', [...Array.from({ length: n }, (_, i) => `${18 - i}/${i + 1}C:L${i + 1}`), '9/GND:GND', '10/COM:+12V'].join(' ')], ...Array.from({ length: n }, (_, i): P => [`J${i + 10}`, 'Last', T, `1:+12V 2:L${i + 1}`])], Object.fromEntries(Array.from({ length: n }, (_, i) => ['L' + (i + 1), a])))
  rot(acht(1, 0.8), 'driver-sum', 'ULN2803: 0,8 A an einem Ausgang', /0,5 A/); rot(acht(8, 0.4), 'driver-sum', 'ULN2803: 8 × 0,4 A', /3,2 A/); still(acht(8, 0.05), 'driver-sum', 'ULN2803: 8 Relais mit 50 mA')
  rot(u(1, 0.8), 'driver-sum', '0,8 A an einem Ausgang', /0,5 A/); ok(offen(u(7, 0), /Summe der Lasten/), 'Ströme unbekannt: nicht geprüft')
  // Freilaufdioden im Baustein: COM muss an die Versorgung der Spulen
  const com = (c9: string, more: P[] = [], last: P = ['K1', 'SRD-05VDC-SL-C', 'Relay_THT:Relay_SPDT', '1:A1 2:+5V 3:A3 4:A4 5:L1'], nr = '9'): P[] => [NT('+5V'), ['U3', 'ULN2003A', 'Package_SO:SOIC-16_3.9x9.9mm_P1.27mm', `1/I1:IN 8/GND:GND ${nr}/COM:${c9} 16/O1:L1`], last, ...more]
  rot(com(''), 'relay-diode', 'COM offen, Relais am Ausgang', /COM ist offen.*Pin 9/); rot(com('LOSE'), 'relay-diode', 'COM an einem Netz ohne Gegenstelle', /offen/); rot(com('GND'), 'relay-diode', 'COM an Masse', /Masse/); rot(com('+3V3', [['J2', 'x', T, '1:+3V3 2:GND']]), 'relay-diode', 'COM an 3,3 V, Spule an 5 V', /3,3 V/)
  still(com('+5V'), 'relay-diode', 'COM an der Versorgung der Spule'); still(com('', [['D1', '1N4148W', 'Diode_SMD:D_SOD-123', '1/K:+5V 2/A:L1']]), 'relay-diode', 'COM offen, aber eigene Freilaufdiode')
  still(com('', [], ['R9', '1k', R, '1:+5V 2:L1']), 'relay-diode', 'COM offen, nur ein Widerstand am Ausgang'); ok(offen(com('', [], ['J5', 'Ausgang', T, '1:+5V 2:L1']), /Freilaufdioden im ULN2003/), 'COM offen, unbekannte Last an der Klemme: nicht geprüft')
  const t = (r: string, to = 'GND') => [['U1', 'BQ24074RGTR', 'x:QFN-16', '14/TMR:TM 8/VSS:GND 13/IN:+5V'], ['R5', r, R, `1:TM 2:${to}`]] as P[]
  rot(t('100k'), 'charge-timer', 'TMR mit 100 kΩ', /18 bis 72 kΩ/); still(t('68k'), 'charge-timer', 'TMR mit 68 kΩ')
  still(t('0'), 'charge-timer', 'TMR mit 0 Ω nach Masse: Zeitgrenze abgeschaltet'); ok(!offen(t('0'), /Zeitgrenze/), 'und nichts offen'); rot(t('100'), 'charge-timer', 'TMR mit 100 Ω'); ok(offen(t('47k', '+5V'), /Zeitgrenze.*nicht nach Masse/), 'Widerstand von TMR nach Plus: nicht geprüft')
  ok(offen([['U1', 'BQ24074RGTR', 'x:QFN-16', '12/ILIM:IL 8/VSS:GND 13/IN:+5V'], ['R5', 'DNF?', R, '1:IL 2:GND']], /ILIM/), 'Widerstand an ILIM nicht lesbar: nicht geprüft')
}

console.log('NTC')
{
  const o = (r: string) => [NT('+3V3'), ['TH1', 'NTC 10k', R, '1:+3V3 2:T1'], ['R8', r, R, '1:T1 2:GND']] as P[]
  rot(o('470'), 'ntc-pull', 'Fühler oben, 470 Ω nach Masse', /0,15 V|148/); still(o('10k'), 'ntc-pull', 'Fühler oben, 10 kΩ nach Masse'); still(o('1k'), 'ntc-pull', 'Fühler oben, 1 kΩ nach Masse')
  const p = (r: string, to = '+3V3') => [...o('470'), ['R7', r, R, `1:${to} 2:T1`]] as P[]
  ok(offen(p('DNF?'), /Widerstand zum NTC.*parallel/) && !finds(p('DNF?'), 'ntc-pull').length, 'Fühler oben, Widerstand daneben nicht lesbar: nicht geprüft'); still(p('1k'), 'ntc-pull', 'Fühler oben mit 1 kΩ daneben: 909 Ω gegen 470 Ω'); rot(p('100k'), 'ntc-pull', 'Fühler oben mit 100 kΩ daneben, 470 Ω nach Masse'); ok(offen(p('10k', '+5V'), /andere/), 'Widerstand daneben an einer anderen Schiene: nicht geprüft')
  const w: [string, number | undefined][] = [['NTC 10k', 10e3], ['10kΩ', 10e3], ['100 kOhm', 100e3], ['4k7', 4700], ['10k3950', 10e3], ['NTC 10k B3950K', 10e3], ['NTC B3950K 100k', 100e3], ['1kW', undefined], ['NTC 1kW 5k', 5000], ['MF52', undefined]]
  for (const [v, x] of w) ok(ntcOhm(v) === x, `Fühler „${v}": ${ntcOhm(v) ?? 'nicht lesbar'}`)
}
{
  const n = (r: string, w: string, more: P[] = []) => schaltung([['J4', 'NTC1_X/GND', T, '1:NTC1_X 2:GND'], ['R9', r, R, '1:+3V3 2:NTC1_X'], ...more], {}, w)
  const f = finds(n('2k', 'Heizbett mit NTC 100k'), 'ntc-pull'); ok(f.length === 1 && /96 %/.test(f[0].detail + f[0].source) && !/88 %/.test(f[0].source), `100-kΩ-Fühler: Die Meldung nennt die angewandte Grenze (${f[0]?.source ?? 'nichts'})`)
  const x = n('10k', 'Fühler NTC 10k', [['R3', 'DNF?', R, '1:NTC1_X 2:GND']]); ok(offen(x, /Vorwiderstand des NTC/), 'Widerstand parallel zum Fühler nicht lesbar: nicht geprüft')
}

console.log('Verpolschutz, Doppeldioden, Pad 1')
{
  const v = (p: P[], n: string) => { const b = schaltung(p); return netVoltages(b).get(b.nets.indexOf(n))?.v }
  const q = (t: string) => v([['J1', 'Netzteil', T, '1:+12V 2:GND'], ['Q1', t, S23, '1/G:G1 2/S:VSYS 3/D:+12V'], ['R1', '100k', R, '1:G1 2:GND']], 'VSYS')
  ok(q('AO3401A') === 12 && q('DMP9999X') === 12 && q('XYZ P-FET') === 12, 'P-Kanal nach Typenreihe reicht die Spannung weiter'); ok(q('AO3400A') === undefined && q('XYZ123') === undefined, 'N-Kanal und unbekannter Typ: nichts hergeleitet')
  const d = (t: string, pads: string, n: string) => v([NT('+5V'), ['D1', t, S23, pads], ['J2', 'Ausgang', 'x:PinHeader_1x02', '1:X1 2:X2']], n)
  ok(Math.abs((d('BAT54A', '1/K1:X1 2/K2:X2 3/COM:+5V', 'X1') ?? 0) - 4.7) < 0.01 && Math.abs((d('BAT54A', '1/K1:X1 2/K2:X2 3/COM:+5V', 'X2') ?? 0) - 4.7) < 0.01, 'BAT54A, gemeinsame Anode: beide Kathoden 4,7 V')
  ok(Math.abs((d('BAT54C', '1/A1:+5V 2/A2:X2 3/COM:X1', 'X1') ?? 0) - 4.7) < 0.01, 'BAT54C, gemeinsame Kathode: 4,7 V'); ok(d('BAT54A', '1/K1:+5V 2/K2:X2 3/COM:X1', 'X1') === undefined, 'von der Kathode zur gemeinsamen Anode fließt nichts')
  const e = (lib: string) => { const b = schaltung([['LED1', 'rot', lib, '1:P 2:Q']]); return diodeEnds(limitCtx(b), b.footprints[0])?.how }
  ok(e('LED_SMD:LED_0603_1608Metric') === 'Bibliothek' && e('EasyEDA:LED_0603') === undefined && e('easyeda2kicad:LED_0805') === undefined, 'Pad 1 = Kathode gilt nur in der KiCad-Bibliothek')
}

console.log('Motorstrom auf der Zuleitung')
{
  const D: P = ['U2', 'DRV8833', 'Package_SO:HTSSOP-16', '1/NSLEEP:EN 2/AOUT1:MA1 4/AOUT2:MA2 5/BOUT2:MB2 7/BOUT1:MB1 12/VM:+9V 13/GND:GND']
  const m = (conn: P[], a: number, run?: number) => { const b = schaltung([NT('+9V'), D, ...conn], { '+9V': 1, MA1: a, MA2: a, MB1: a, MB2: a }, 'Motor'); if (run) b.design!.want = [{ key: 'motorAmps', v: run }]; else delete b.design; const r = feedCurrents(limitCtx(b)); return { amps: r.need.get(b.nets.indexOf('+9V'))?.amps ?? 0, open: r.open.length } }
  const vier: P[] = [['J6', 'Motoren', 'TerminalBlock:TerminalBlock_1x04', '1:MA1 2:MA2 3:MB1 4:MB2']], zwei: P[] = [['J6', 'Motor 1', T, '1:MA1 2:MA2'], ['J7', 'Motor 2', T, '1:MB1 2:MB2']]
  ok(m(zwei, 1.2, 1.2).amps === 2.4 && m(vier, 1.2, 1.2).amps === 2.4, `zwei Motoren je 1,2 A: an zwei Klemmen ${m(zwei, 1.2, 1.2).amps} A, an einer vierpoligen ${m(vier, 1.2, 1.2).amps} A`)
  ok(m(zwei, 1.5).amps === 0 && m(zwei, 1.5).open === 2, 'fremde Platine ohne Auftrag: Motorstrom offen statt still')
  const par = schaltung([NT('+9V'), ['U2', 'DRV8833', 'x:SO', '2/AOUT1:M1 4/AOUT2:M1 5/BOUT2:M2 7/BOUT1:M2 12/VM:+9V 13/GND:GND'], ['J6', 'Motor', T, '1:M1 2:M2']], { '+9V': 3, M1: 2, M2: 2 }, 'Motor'); par.design!.want = [{ key: 'motorAmps', v: 2 }]
  ok(feedCurrents(limitCtx(par)).need.get(par.nets.indexOf('+9V'))?.amps === 2, 'beide Halbbrücken parallel an einem Motor: ein Strom')
}

console.log('Kühlfläche mit eigener Nummer')
{
  const w = (name: string, ep: number) => { const b = schaltung([['U1', name, 'Package_DFN_QFN:QFN-48-1EP_7x7mm', [...Array.from({ length: 48 }, (_, i) => `${i + 1}:N${i + 1}`), '49/GND:GND'].join(' ')], ['J1', 'Leiste', 'x:PinHeader_1x02', '1:N20 2:N22']]); Object.assign(b.footprints[0].pads[48], { size: { x: ep, y: ep } }); return b }
  const l = finds(w('W5500', 5), 'pin-cap'); ok(l.length === 2, `W5500 mit Pad 49 als Kühlfläche: fehlende Kondensatoren an TOCAP und 1V2O gemeldet (${kurz(l)})`)
  const t = schaltung([['U1', 'SN74HC00', 'Package_DFN_QFN:VQFN-14-1EP', [...Array.from({ length: 14 }, (_, i) => i === 6 ? '7/GND:GND' : i === 13 ? '14/VCC:+5V' : i === 0 ? '1:' : `${i + 1}:N${i + 1}`), '15/GND:GND'].join(' ')], ['J1', 'Leiste', 'x:PinHeader_1x12', [2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13].map((n, i) => `${i + 1}:N${n}`).join(' ')]]); Object.assign(t.footprints[0].pads[14], { size: { x: 3, y: 3 } })
  ok(chipReview(t).findings.some(f => f.rule === 'input-open' && /U1/.test(f.title)), '74HC00 im QFN-14 mit Pad 15: offener Eingang erkannt')
}

console.log('Pull-up hinter ungleichen Widerständen, Gate-Spannung unbekannter Typen')
{
  // 1 MΩ an 12 V, 10 Ω zum Pin: ohne Gegenlast stehen dort die vollen 12 V
  rot([NT('+12V'), ['U1', 'ESP32-C3', 'x:QFN', '1/VDD:+3V3 2/GND:GND 3/IO4:SIG'], ['R1', '1M', R, '1:+12V 2:X'], ['R2', '10', R, '1:X 2:SIG']], 'pin-voltage', '1 MΩ und 10 Ω in Reihe', /12 V/)
  const g = (q: string): P[] => [NT('+12V'), ['U3', 'MCP1416', 'Package_TO_SOT_SMD:SOT-23-5', '2/VDD:+5V 3/IN:PWM 4/GND:GND 5/OUT:G1'], ['Q1', q, 'Package_TO_SOT_THT:TO-220-3', '1/G:G1 2/D:OUT 3/S:GND'], ['J2', 'Last', T, '1:+12V 2:OUT']]
  ok(offen(g('XYZ100N N-MOS'), /nötige Gate-Spannung/), 'unbekannter MOSFET an 5 V: nicht geprüft statt still'); ok(!offen(g('AO3400A'), /nötige Gate-Spannung/), 'bekannter Logiktyp an 5 V: geprüft')
}
console.log(failed ? `\n${failed} FEHLER` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
