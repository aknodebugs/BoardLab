// Bauteilart für beide Schaltungssimulationen (core/circuit/kinds, review/voltages regulatorSeed): Prüfstand (sim/translate) und Firmware-Seite
// (circuit/build) erkennen dieselben Teile und rechnen dieselben Spannungen. Sollwerte von Hand gerechnet.   npx tsx tests/bauteilart.ts
import { emptyConfig, simulateBoard, type CircuitConfig } from '../src/core/circuit/build'
import { isEsdArray, passiveOf } from '../src/core/circuit/kinds'
import { simPartOf, translateBoard } from '../src/core/sim/translate'
import { monteCarlo, operatingPoint } from '../src/core/sim/service'
import { autoPowers } from '../src/core/thermal/autoPower'
import { regulatorOut, regulatorSeed } from '../src/core/review/voltages'
import { shuntRef } from '../src/core/sim/models'
import { classify } from '../src/core/packages'
import { schaltung, type P } from './fixtures/schaltung'

let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }
const J = (net: string): P => ['J1', 'Klemme', 'TerminalBlock:TB_1x02', `1:${net} 2:GND`], R = (ref: string, v: string, a: string, b: string): P => [ref, v, 'Resistor_SMD:R_0603_1608Metric', `1:${a} 2:${b}`]
/** beide Simulationen derselben Platine: Spannung an einem Netz */
function both(parts: P[], src: Record<string, number>, closed: string[] = []) {
  const b = schaltung(parts), pkgs = new Map(b.footprints.map(f => [f.ref, classify(f)])), on = Object.fromEntries(closed.map(r => [r, true]))
  const cfg: CircuitConfig = { ...emptyConfig(), closed: on, ext: Object.fromEntries(Object.entries(src).map(([n, v]) => [n, { role: 'source' as const, value: v }])) }
  const s = simulateBoard(b, pkgs, {}, cfg, 1e-3), t = translateBoard(b, { closed: on, ...(Object.keys(src).length ? { sources: Object.entries(src).map(([net, v]) => ({ net, v })) } : {}) }), op = operatingPoint(t.netlist, t.open)
  return { s, t, fw: (n: string) => { const y = s.result.v[s.built.netNode.get(n) ?? -1]; return y ? y[y.length - 1] : NaN }, bench: (n: string) => op.nets.find(x => x.net === n)?.volts ?? NaN, state: (n: string) => op.nets.find(x => x.net === n)?.state }
}
/** gleiches Ergebnis in beiden und richtig: 1 % vom Sollwert, dazu 10 mV */
const same = (name: string, parts: P[], src: Record<string, number>, net: string, soll: number, closed: string[] = []) => {
  const x = both(parts, src, closed), a = x.fw(net), b = x.bench(net), tol = 0.01 * soll + 0.01
  ok(Math.abs(a - soll) <= tol && Math.abs(b - soll) <= tol, `${name}: ${net} = ${a.toFixed(3)} V und ${b.toFixed(3)} V (soll ${soll.toFixed(3)})`)
  return x
}
const V5 = { '+5V': 5 }

// ---------- Kennung ist nur ein Hinweis ----------
for (const r of ['R1', 'RS1', 'RSENSE1', 'RL1', 'RP1', 'RG1', 'RFB1', 'RF1']) same(`Teiler 100 Ω/100 Ω mit ${r}`, [J('+5V'), R(r, '100', '+5V', 'A'), R('R99', '100', 'A', 'GND')], V5, 'A', 2.5)
for (const [r, v, lib] of [['F1', '1A', 'Fuse:Fuse_1206'], ['FU1', '1A', 'Fuse:Fuse_1206'], ['FUSE1', '1A', 'Fuse:Fuse_1206']]) same(`Sicherung ${r}`, [J('+5V'), [r, v, lib, '1:+5V 2:A'], R('R1', '10', 'A', 'GND')], V5, 'A', 5 * 10 / 10.05)
const kind = (ref: string, value: string, lib = '') => passiveOf(simPartOf(schaltung([[ref, value, lib, '1:A 2:B']]), schaltung([[ref, value, lib, '1:A 2:B']]).footprints[0]))
ok(['CIN1', 'COUT1', 'CP1', 'EC1', 'CE1', 'CB1', 'CAP1'].every(r => kind(r, '10uF', 'Capacitor_SMD:C_0805_2012Metric') === 'C'), 'CIN1, COUT1, CP1, EC1, CE1, CB1, CAP1 mit 10 µF sind Kondensatoren')
ok(kind('IND1', '10uH') === 'L' && kind('LB1', '600R@100MHz') === 'FB' && kind('CH1', '4.7uH') === 'L', 'IND1 und CH1 mit µH sind Spulen, LB1 mit Ω bei 100 MHz ein Ferrit')
ok(['CN1', 'CON1', 'J1', 'RLY1', 'RJ1', 'CR1', 'Q1', 'U1', 'LED1'].every(r => kind(r, '100') === undefined), 'CN1, CON1, J1, RLY1, RJ1, CR1, Q1, U1, LED1 bleiben, was sie sind')
{
  const x = both([J('+5V'), ['XY1', 'Sonderteil', '', '1:+5V 2:A'], R('R1', '100', 'A', 'GND')], V5)
  ok(x.t.warnings.some(w => /XY1 \(Sonderteil\).*fehlt in der Rechnung/.test(w)), 'ein weggelassenes Teil steht als Warnung am Ergebnis')
}
// Last über RL1 = 10 Ω: 0,33 A, Verlust (5 − 3,3) · 0,33 + 5 V · 5 mA = 0,586 W
{
  const x = same('AMS1117-3.3 mit Last RL1', [J('+5V'), ['U1', 'AMS1117-3.3', 'Package_TO_SOT_SMD:SOT-223-3_TabPin2', '1/GND:GND 2/VO:+3V3 3/VI:+5V'], R('RL1', '10', '+3V3', 'GND')], V5, '+3V3', 3.3)
  ok(Math.abs(x.s.power.U1 - 0.586) < 0.01, `Verlust im Regler ${x.s.power.U1.toFixed(3)} W (soll 0,586)`)
}
// ---------- gleiche Reglerdaten ----------
same('LM317 an 12 V: 1,25 · (1 + 1500/240) + 50 µA · 1500', [J('VIN'), ['U1', 'LM317T', 'Package_TO_SOT_THT:TO-220-3_Vertical', '1/ADJ:ADJ 2/VO:VO 3/VI:VIN'], R('R1', '240', 'VO', 'ADJ'), R('R2', '1k5', 'ADJ', 'GND'), R('R3', '100', 'VO', 'GND')], { VIN: 12 }, 'VO', 9.1375)
{
  // TPS63020: FB 0,5 V, 1 MΩ/180 kΩ → 3,278 V; steht nicht in der Teileliste
  const x = same('TPS63020 in beiden Rechnungen', [J('VSYS'), ['U2', 'TPS63020DSJR', 'Package_SON:VSON-14', '1/VINA:VSYS 2/GND:GND 3/FB:FB 4/VOUT:3V3 5/VOUT:3V3 6/L2:SWB 7/L2:SWB 8/L1:SWA 9/L1:SWA 10/VIN:VSYS 11/VIN:VSYS 12/EN:VSYS'], ['L1', '1uH', 'Inductor_SMD:L_1210', '1:SWA 2:SWB'], R('R9', '1M', '3V3', 'FB'), R('R10', '180k', 'FB', 'GND'), R('R3', '100', '3V3', 'GND')], { VSYS: 3.7 }, '3V3', 0.5 * (1 + 1000 / 180))
  ok(/^Auf-\/Abwärtswandler/.test(x.s.built.parts.find(p => p.ref === 'U2')!.model), 'als Auf-/Abwärtswandler benannt')
}
// ---------- Regler, die nicht in der Teileliste stehen ----------
for (const v of ['LP5907MFX-3.3', 'AP2114H-3.3', 'SGM2036-3.3', 'HT7533-1', 'RT9193-33GB', 'TPS73633', 'XC6220B331MR', 'LF33CV', 'AP7361C-33E', 'XYZ1234-3.3'])
  same(v, [J('+5V'), ['U1', v, 'Package_TO_SOT_SMD:SOT-23-5', '1/VIN:+5V 2/GND:GND 3/EN:+5V 5/VOUT:VAUS'], R('R1', '100', 'VAUS', 'GND')], V5, 'VAUS', 3.3)
same('unbekannter Typ, Spannung aus dem Netznamen', [J('+12V'), ['U1', 'ABC99', '', '1/VIN:+12V 2/GND:GND 3/VOUT:+5V'], R('R1', '100', '+5V', 'GND')], { '+12V': 12 }, '+5V', 5)
const reg = (value: string, pads: string) => { const b = schaltung([['U1', value, '', pads]]); return regulatorSeed(simPartOf(b, b.footprints[0])) }
ok(!reg('TPS22918DBVR', '1/VIN:+3V3 2/GND:GND 3/ON:EN 6/VOUT:3V3_SD') && !reg('ABC99', '1/VIN:VBAT 2/GND:GND 3/VOUT:3V3_SD') && !reg('CN3791', '1/VIN:+12V 2/GND:GND 3/VOUT:+4V2'), 'Lastschalter, unbekannte Eingangsspannung und Ladebaustein sind keine Regler')
ok(regulatorOut('TPS73601') === undefined && regulatorOut('LF353') === undefined && regulatorOut('TPS79533DCQR') === 3.3, 'TPS73601 (einstellbar) und LF353 (Verstärker) nennen keine Ausgangsspannung, TPS79533 schon')
// ---------- Einstellbare Z-Diode ----------
{
  const tl = (pads: string, ...more: P[]) => [J('+12V'), R('R1', '1k', '+12V', 'K'), ['U1', 'TL431', 'Package_TO_SOT_SMD:SOT-23', pads] as P, ...more]
  same('TL431, REF an der Kathode', tl('1/REF:K 2/K:K 3/A:GND'), { '+12V': 12 }, 'K', 2.495)
  same('TL431 mit 10 kΩ/10 kΩ: 2 · 2,495 V + 2 µA · 10 kΩ', tl('1/REF:REF 2/K:K 3/A:GND', R('R2', '10k', 'K', 'REF'), R('R3', '10k', 'REF', 'GND')), { '+12V': 12 }, 'K', 5.01)
  const x = both(tl('1/REF:FB 2/K:K 3/A:GND', R('R2', '10k', 'VOUT', 'FB'), R('R3', '10k', 'FB', 'GND')), { '+12V': 12 })
  ok(x.t.parts.find(p => p.ref === 'U1')!.status === 'nicht simuliert' && x.s.built.parts.find(p => p.ref === 'U1')!.status === 'none' && x.t.warnings.some(w => /U1/.test(w)), 'REF an einem fremden Ausgang: kein Modell, mit Grund und Warnung')
  // REF an der Versorgung statt an der eigenen Kathode: ein Komparator, keine Z-Diode. 10 kΩ/1 kΩ an 2,495 V ergibt 27,4 V
  const cmp = (vin: number, typ = 'TL431') => both([J('VIN'), R('R1', '10k', 'VIN', 'K'), ['U1', typ, 'Package_TO_SOT_SMD:SOT-23', '1/REF:REF 2/K:K 3/A:GND'], R('R2', '10k', 'VIN', 'REF'), R('R3', '1k', 'REF', 'GND')], { VIN: vin })
  const lo = cmp(24), hi = cmp(36), tlv = cmp(20, 'TLV431'); ok(lo.bench('K') > 23.5 && hi.bench('K') < 2.6 && hi.bench('K') > 1.4 && tlv.bench('K') < 1.4, `REF an der Versorgung: Kathode ${lo.bench('K').toFixed(2)} V bei 24 V, ${hi.bench('K').toFixed(2)} V bei 36 V, TLV431 ${tlv.bench('K').toFixed(2)} V`)
  ok(/Komparator: schaltet.*bei 27,4 V an VIN/.test(hi.t.parts.find(p => p.ref === 'U1')!.model) && hi.s.built.parts.find(p => p.ref === 'U1')!.status === 'none', 'Schwelle steht im Bericht; die einfache Rechnung sagt „nicht geprüft" statt eines falschen Werts')
  // Überspannungsabschaltung: Referenz sperrt über einen PNP den P-Kanal-MOSFET in der Leitung
  const ovp = (vin: number) => both([J('VIN'), ['Q1', 'AO3401A', 'Package_TO_SOT_SMD:SOT-23', '1/G:G 2/S:VIN 3/D:LAST'], ['Q2', 'MMBT3906', 'Package_TO_SOT_SMD:SOT-23', '1/B:B 2/E:VIN 3/C:G'], R('R1', '10k', 'VIN', 'B'), R('R4', '4k7', 'B', 'K'), R('R5', '100k', 'G', 'GND'), R('R6', '1k', 'LAST', 'GND'),
    ['U1', 'TL431', 'Package_TO_SOT_SMD:SOT-23', '1/REF:REF 2/K:K 3/A:GND'], R('R2', '10k', 'VIN', 'REF'), R('R3', '1k', 'REF', 'GND')], { VIN: vin })
  const on = ovp(12), off = ovp(36); ok(on.bench('LAST') > 11.5 && off.bench('LAST') < 1, `Überspannungsabschaltung: Last ${on.bench('LAST').toFixed(2)} V bei 12 V, ${off.bench('LAST').toFixed(2)} V bei 36 V`)
  ok(shuntRef('TLV431')?.vref === 1.24 && !shuntRef('TL4310'), 'TLV431 hat 1,24 V')
}
// ---------- Taster, Umschalter, Brücken ----------
{
  const tact: P[] = [J('+5V'), R('R1', '10k', '+5V', 'KEY')]
  for (const ref of ['SW1', 'KEY1', 'S1']) {
    same(`${ref} mit vier Pads gedrückt`, [...tact, [ref, 'TS-1187A', 'Button_Switch_SMD:SW-SMD_4P', '1:KEY 2:KEY 3:GND 4:GND']], V5, 'KEY', 0, [ref])
    same(`${ref} losgelassen`, [...tact, [ref, 'TS-1187A', 'Button_Switch_SMD:SW-SMD_4P', '1/A:KEY 2/B: 3/C: 4/D:GND']], V5, 'KEY', 5)
  }
  const slide: P = ['SW2', 'MSK12C02', 'Button_Switch_SMD:SW-TH_MSK12C02', '1:+5V 2:SEL 3:GND 4:GND 4:GND'], load = [R('R1', '10k', 'SEL', 'M'), R('R2', '10k', 'M', 'GND')]
  const a = same('Umschalter Stellung 1', [J('+5V'), slide, ...load], V5, 'M', 2.5)
  same('Umschalter Stellung 2', [J('+5V'), slide, ...load], V5, 'M', 0, ['SW2'])
  ok(/^Umschalter in Stellung 1/.test(a.t.parts.find(p => p.ref === 'SW2')!.model) && a.s.built.switches.includes('SW2') && !!a.t.parts.find(p => p.ref === 'SW2')!.est?.Belegung, 'Belegung des Umschalters steht als geschätzt dabei')
  const jp = (kindOf: string): P[] => [J('+5V'), ['JP1', kindOf, `Jumper:SolderJumper-2_P1.3mm_${kindOf}_RoundedPad1.0x1.5mm`, '1:+5V 2:VB'], R('R2', '1k', 'VB', 'GND')]
  same('Lötbrücke laut Bauform geschlossen', jp('Bridged'), V5, 'VB', 5); same('Lötbrücke offen', jp('Open'), V5, 'VB', 0); same('offene Lötbrücke geschlossen', jp('Open'), V5, 'VB', 5, ['JP1'])
}
// ---------- ESD-Arrays ----------
{
  const x = both([J('+5V'), ['U3', 'TPD4E05U06DQAR', 'X:USON-10', '1:A 2:B 3:GND 4:C 5:D'], ['D1', 'NUP2105LT1G', 'Package_TO_SOT_SMD:SOT-23', '1:A 2:B 3:GND'], ['D2', 'SM712', 'Package_TO_SOT_SMD:SOT-23', '1:C 2:D 3:GND'], R('R1', '1k', '+5V', 'A'), R('R2', '1k', 'A', 'GND')], V5)
  ok(['U3', 'D1', 'D2'].every(r => x.t.parts.find(p => p.ref === r)!.status === 'ohne Wirkung' && /Schutzdiode/.test(x.s.built.parts.find(p => p.ref === r)!.model)) && !x.t.warnings.some(w => /U3|D1|D2/.test(w)), 'ESD-Schutzarrays: ohne Wirkung, keine Warnung')
  ok(!isEsdArray({ value: 'SN65HVD230', props: { Description: 'CAN-Treiber mit ESD-Schutz' } }) && !isEsdArray({ value: 'TPD12S016' }), 'ein Treiber mit „ESD“ in der Beschreibung ist kein Schutzarray')
}
// ---------- Einspeisung hinter einer Diode ----------
{
  const x = both([['J1', 'Buchse A', 'Connector:Conn_1x02', '1:A_5V 2:GND'], ['J2', 'Buchse B', 'Connector:Conn_1x02', '1:+5V 2:GND'], ['D1', 'SS14', 'Diode_SMD:D_SMA', '1/K:+5V 2/A:A_5V'], R('R1', '100', '+5V', 'GND')], {})
  ok(x.t.sources.length === 1 && x.t.sources[0].net === 'A_5V' && x.bench('+5V') < 4.85 && x.bench('+5V') > 4.5 && Math.abs(x.fw('+5V') - x.bench('+5V')) < 0.03, `hinter der Diode keine zweite Quelle: ${x.bench('+5V').toFixed(2)} V und ${x.fw('+5V').toFixed(2)} V`)
}
// ---------- Verlustleistung der Schutzarrays ----------
{
  const b = schaltung([J('+5V'), ['U3', 'TPD4E05U06DQAR', 'X:USON-10', '1:A 2:B 3:GND 4:C 5:D'], ['U5', 'USBLC6-2SC6', 'Package_TO_SOT_SMD:SOT-23-6', '1:A 2:GND 3:B 4:B 5:+5V 6:A'], ['D1', 'NUP2105LT1G', 'Package_TO_SOT_SMD:SOT-23', '1:C 2:D 3:GND'], ['D2', 'SM712', 'Package_TO_SOT_SMD:SOT-23', '1:C 2:D 3:GND']])
  const l = autoPowers({ board: b, pkgs: new Map(b.footprints.map(f => [f.ref, classify(f)])) }), by = (r: string) => l.find(x => x.ref === r)
  ok(['U3', 'U5', 'D1', 'D2'].every(r => by(r)?.how === 'typisch' && by(r)?.w === 0), 'ESD-Schutzarrays: 0 W statt „Leistung eintragen“')
}
// ---------- Streuung nach Bauteilart ----------
{
  const b = schaltung([J('+5V'), R('R1', '10k', '+5V', 'M'), R('R2', '10k', 'M', 'GND'), ['F1', '500mA', 'Fuse:Fuse_1206', '1:+5V 2:A'], ['FB1', '600R@100MHz', 'Inductor_SMD:L_0603_1608Metric', '1:A 2:B'], ['TH1', '10k NTC', 'Resistor_SMD:R_0603_1608Metric', '1:B 2:GND']])
  const t = translateBoard(b, { sources: [{ net: '+5V', v: 5 }], loads: [{ net: 'M', r: 10000 }] }), l = monteCarlo(t.netlist, { probe: { kind: 'v', net: 'M' }, metric: 'dc' }, { runs: 50, seed: 1 }).influence, by = (r: string) => l.find(x => x.ref === r)
  ok(!l.some(x => /^Last/.test(x.ref)) && by('R1')?.tol === 0.01 && by('F1')?.tol === 0.5 && /geschätzt.*Sicherung/.test(by('F1')!.why) && /Ferrit/.test(by('FB1')?.why ?? '') && /NTC/.test(by('TH1')?.why ?? ''), `vorgegebene Last ohne Streuung, Sicherung und Ferrit mit großer Unsicherheit (${l.map(x => `${x.ref} ${x.tol * 100} %`).join(', ')})`)
}
// ---------- Referenzspannung weiterer Regler ----------
for (const [v, ref, rt, soll] of [['LMR16030SDDAR', 0.75, '56.2k', 4.965], ['LMR14030SDDAR', 0.75, '56.2k', 4.965], ['TPS54202DDCR', 0.596, '73.2k', 4.959]] as const) {
  const x = translateBoard(schaltung([J('+24V'), ['U1', v, 'Package_SO:SOIC-8-1EP', '1/BOOT:BST 2/VIN:+24V 3/EN:EN 5/FB:FB 7/GND:GND 8/SW:SW'], ['L1', '10uH', 'Inductor_SMD:L_1210_3225Metric', '1:SW 2:VOUT'], ['D1', 'B560C', 'Diode_SMD:D_SMC', '1/K:SW 2/A:GND'], R('R1', rt, 'VOUT', 'FB'), R('R2', '10k', 'FB', 'GND')]), { sources: [{ net: '+24V', v: 24 }] })
  const u = operatingPoint(x.netlist, x.open).nets.find(n => n.net === 'VOUT')?.volts ?? NaN
  ok(Math.abs(u - soll) < 0.03 && /Richtwert/.test(x.parts.find(p => p.ref === 'U1')?.est?.vset ?? '') === /^LMR/.test(v), `${v}: ${u.toFixed(2)} V aus ${rt}/10k und ${ref} V Referenz (${/^LMR/.test(v) ? 'Richtwert' : 'aus dem Datenblatt'})`)
}
console.log(fails ? `${fails} FEHLER` : 'Alle Tests bestanden'); process.exit(fails ? 1 : 0)
