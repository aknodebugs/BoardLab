// Regeln, die ein ganzes Zusammenspiel nachrechnen: Ruhepegel am Gate, Schaltzeit gegen Totzeit, Anlaufstrom, Stromgrenze, Bauteile im HF-Weg, Quarz,
// Messeingänge, Stromwandler, offener Drain, gleiche Kanäle. Je Regel ein Fund, ein Fall knapp daneben und gute Schaltungen anderer Bauart.
//   npx tsx tests/stufe2Schaltung.ts
import { setNetVoltageTool } from '../src/core/design/netVolts'
import type { Board } from '../src/core/model'
import { forgetCatalog, learnCatalog } from '../src/core/parts/catalog'
import { gelesen } from '../src/core/parts/origin'
import { DEAD } from '../src/core/parts/stageParts'
import { channels } from '../src/core/review/channels'
import { critical, crystalStart } from '../src/core/review/crystalStart'
import { limitCtx } from '../src/core/review/derating'
import { driveRules } from '../src/core/review/driveRules'
import { pairRules } from '../src/core/review/pairRules'
import { merged } from '../src/core/review/merged'
import { judged } from '../src/core/review/outcome'
import { designReview, reviewedRules } from '../src/core/review/review'
import { rfPath } from '../src/core/review/rfPath'
import { timing } from '../src/core/review/timing'
import { tripCurrent } from '../src/core/review/tripCurrent'
import type { ValueCtx } from '../src/core/review/valueRules'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const R = 'Resistor_SMD:R_0805_2012Metric', C = 'Capacitor_SMD:C_0805_2012Metric', SOT = 'Package_TO_SOT_SMD:SOT-23', T220 = 'Package_TO_SOT_THT:TO-220-3_Vertical', L = 'Inductor_SMD:L_7.3x7.3', L4 = 'Inductor_SMD:L_0402_1005Metric', C4 = 'Capacitor_SMD:C_0402_1005Metric'
type Rule = (x: ValueCtx) => unknown
/** Bauteil mit LCSC-Nummer für den Katalogtext */
const run = (rule: Rule, parts: P[], volts: Record<string, number> = {}, lcsc: Record<string, string> = {}, props: Record<string, Record<string, string>> = {}, amps: Record<string, number> = {}) => {
  let b: Board = Object.entries(volts).filter(([k]) => parts.some(p => p[3].split(' ').some(t => t.endsWith(`:${k}`)))).reduce((q, [net, v]) => setNetVoltageTool(q, { net, volts: v }).board, schaltung(parts, amps))
  b = { ...b, footprints: b.footprints.map(f => ({ ...f, props: { ...f.props, ...(lcsc[f.ref] ? { LCSC: lcsc[f.ref] } : {}), ...props[f.ref] } })) }
  const hits: string[] = [], open: ValueCtx['open'] = []; rule({ limits: limitCtx(b), open, isEsd: f => /ESD/.test(f.value), add: (s, r, t) => { hits.push(`${s} ${r} ${t}`) } } as ValueCtx)
  return { hits, open: open.map(o => `${o.what}: ${o.why}`), loud: hits.filter(h => !h.startsWith('info') && !h.startsWith('ok')) }
}
type Out = ReturnType<typeof run>
const found = (o: Out, re: RegExp, m: string) => ok(o.hits.some(h => re.test(h)), `${m}: ${o.hits.find(h => re.test(h)) ?? `nichts (${o.hits.join(' | ') || o.open.join(' | ')})`}`)
const quiet = (o: Out, m: string) => ok(!o.hits.length, `still, ${m}${o.hits.length ? `: ${o.hits.join(' | ')}` : ''}`)
/** Dritter Ausgang: kein Befund, aber mit Grund unter „nicht geprüft" */
const dark = (o: Out, re: RegExp, m: string) => ok(!o.loud.length && o.open.some(h => re.test(h)), `offen, ${m}: ${o.hits.join(' | ') || (o.open.find(h => re.test(h)) ?? (o.open.length ? `anderer Grund: ${o.open.join(' | ')}` : 'nichts, auch nicht offen')).slice(0, 170)}`)
/** geprüft und in Ordnung: weder Befund noch offener Punkt */
const clean = (o: Out, m: string) => ok(!o.hits.length && !o.open.length, `in Ordnung, ${m}${o.hits.length + o.open.length ? `: ${[...o.hits, ...o.open].join(' | ')}` : ''}`)
/** In Ordnung, soweit es die Schaltung hergibt: Offen bleibt nur die Leitung, die noch niemand verlegt hat */
const values = (o: Out, m: string) => ok(!o.hits.length && o.open.length > 0 && o.open.every(h => /^Wellenwiderstand der HF-Leitung: .*noch nicht verlegt/.test(h)), `Werte in Ordnung, ${m}${o.hits.length || o.open.some(h => !/noch nicht verlegt/.test(h)) ? `: ${[...o.hits, ...o.open].join(' | ')}` : ''}`)
const FET = (ref: string, g: string, d: string, s: string, v = 'IRF540N'): P => [ref, v, T220, `1/G:${g} 2/D:${d} 3/S:${s}`]
learnCatalog([
  { code: 'C900001', descr: '100V 80A 170nC@10V 4V@250uA 7.5nF 1 N-channel MOSFETs', category: 'MOSFETs' }, { code: 'C900002', descr: '100V 20A 12nC@10V 4V@250uA 800pF 1 N-channel MOSFETs', category: 'MOSFETs' },
  { code: 'C900003', descr: '35pF 5V SOD-323 ESD Protection Devices', category: 'ESD Protection' }, { code: 'C900004', descr: '0.3pF 24V SOD-882 ESD Protection Devices', category: 'ESD Protection' },
  { code: 'C900005', descr: '1mΩ 3W 2512 Current Sense Resistors', category: 'Current Sense Resistors / Shunt Resistors' }, { code: 'C900010', descr: '100mΩ 2W 2512 Current Sense Resistors', category: 'Current Sense Resistors / Shunt Resistors' }, { code: 'C900011', descr: '220mΩ 250mW 1206 Current Sense Resistors', category: 'Current Sense Resistors / Shunt Resistors' }, { code: 'C900012', descr: '100mΩ 6W 2512 Current Sense Resistors', category: 'Current Sense Resistors / Shunt Resistors' }, { code: 'C900006', descr: '12pF 400Ω 8MHz SMD crystal ±20ppm Crystals', category: 'Crystals' }, { code: 'C900007', descr: '12pF 180Ω 8MHz SMD crystal ±20ppm Crystals', category: 'Crystals' },
  { code: 'C900008', descr: '12.5pF 70kΩ 32.768kHz Crystals', category: 'Crystals' }, { code: 'C900009', descr: '6pF 50kΩ 32.768kHz Crystals', category: 'Crystals' }
])

console.log('--- Ruhepegel am Gate')
const push = (ctl: string, drv: string): P[] => [['U1', ctl, 'SOIC-16', '11/OUTPUTA:PA 14/OUTPUTB:PB 12/GND:GND 15/VCC:+12V'], ['U2', drv, 'SOIC-8', '2/INA:PA 4/INB:PB 3/GND:GND 6/VDD:+12V 7/OUTA:GA 5/OUTB:GB'], ['R1', '10', R, '1:GA 2:G1'], ['R2', '10', R, '1:GB 2:G2'], FET('Q1', 'G1', 'D1', 'GND'), FET('Q2', 'G2', 'D2', 'GND'), ['T1', 'Übertrager', 'Transformer', '1:D1 2:+12V 3:D2 4:S1 5:S2']]
found(run(driveRules, push('SG3525A', 'UCC27523D'), { '+12V': 12 }), /^error gate-rest .*Q1, Q2/, 'invertierender Treiber am SG3525')
quiet(run(driveRules, push('SG3525A', 'UCC27524D'), { '+12V': 12 }), 'nicht invertierender Treiber am SG3525')
quiet(run(driveRules, push('SG3527A', 'UCC27523D'), { '+12V': 12 }), 'SG3527 ruht high, invertierender Treiber gehört dazu')
const un = run(driveRules, push('SG3525A', 'XYZ4711'), { '+12V': 12 }); ok(!un.hits.length && un.open.some(o => /Wirkungsrichtung/.test(o)), 'unbekannter Treiber: nicht geprüft statt still')
const load = (r: P): P[] => [['U1', 'STM32G431CBU6', 'QFN-48', '1/VDD:+3V3 2/VSS:GND 29/PA8:PWM'], ['R1', '100', R, '1:PWM 2:G'], r, FET('Q1', 'G', 'LAST', 'GND', 'IRLZ44N'), ['J1', 'Klemme', 'TB', '1:+12V 2:LAST']]
quiet(run(driveRules, load(['R2', '10k', R, '1:G 2:GND']), { '+3V3': 3.3, '+12V': 12 }), 'Pull-down am Gate')
found(run(driveRules, load(['R2', '10k', R, '1:G 2:+3V3']), { '+3V3': 3.3, '+12V': 12 }), /^info gate-rest .*im Reset/, 'Pull-up am Gate, Last im Reset an (Hinweis)')
const hiSide = (pull: string): P[] => [['U1', 'STM32G431CBU6', 'QFN-48', '1/VDD:+3V3 2/VSS:GND 29/PA8:EIN'], ['R1', '1k', R, '1:EIN 2:B'], ['R3', '100k', R, `1:EIN 2:${pull}`], ['Q2', 'MMBT3904', SOT, '1/B:B 2/E:GND 3/C:K'], ['R2', '10k', R, '1:K 2:+12V'], ['Q1', 'AO3401A', SOT, '1/G:K 2/S:+12V 3/D:AUS'], ['J1', 'Klemme', 'TB', '1:AUS 2:GND']]
quiet(run(driveRules, hiSide('GND'), { '+3V3': 3.3, '+12V': 12 }), 'P-Kanal über NPN, im Reset aus')
const half = (a: string, b: string): P[] => [['U1', 'STM32G431CBU6', 'QFN-48', '1/VDD:+3V3 2/VSS:GND 29/PA8:H 30/PA9:NL'], ['R1', '10k', R, `1:H 2:${a}`], ['R2', '10k', R, `1:NL 2:${b}`], FET('Q1', 'H', '+12V', 'MITTE', 'IRLZ44N'), FET('Q2', 'NL', 'MITTE', 'GND', 'IRLZ44N'), ['L1', '10uH', L, '1:MITTE 2:AUS']]
found(run(driveRules, half('+3V3', '+3V3'), { '+3V3': 3.3, '+12V': 12 }), /^error gate-rest Q1 und Q2/, 'beide Brückenhälften im Reset an')
quiet(run(driveRules, half('GND', 'GND'), { '+3V3': 3.3, '+12V': 12 }), 'beide Gates im Reset low')

// Ein Treiber, den niemand kennt, ist nie „low": Der Ableitwiderstand entscheidet dann nichts
const one = (v: string, i: string, o: string, pd = true, ctl = 'SG3525A'): P[] => [['U1', ctl, 'SOIC-16', '11/OUTPUTA:PA 12/GND:GND 15/VCC:+12V'], ['U2', v, 'SOIC-8', `2/${i}:PA 3/GND:GND 6/VDD:+12V 7/${o}:GA`], ['R1', '10', R, '1:GA 2:G1'], FET('Q1', 'G1', 'D1', 'GND'), ...(pd ? [['R3', '10k', R, '1:G1 2:GND']] as P[] : []), ['T1', 'Übertrager', 'Transformer', '1:D1 2:+12V 4:S1 5:S2']], P12 = { '+12V': 12 }
for (const [v, i, o] of [['XYZ4711', 'IN', 'VO'], ['SI8233', 'VIA', 'VOA'], ['HCPL-3120', 'ANODE', 'VO'], ['XYZ4711', 'CTL', 'GATE'], ['XYZ4711', '2', '7']]) dark(run(driveRules, one(v, i, o), P12), /Wirkungsrichtung von U2/, `${v} (${i} → ${o}) mit Ableitwiderstand`)
clean(run(driveRules, one('UCC27524A', 'INA', 'OUTA'), P12), 'bekannter Treiber mit Ableitwiderstand'); dark(run(driveRules, one('MIC4420', 'INA', 'OUTA'), P12), /aus Erfahrung, nicht nachgelesen/, 'gleiche Bauart anderer Hersteller, Blatt nicht gelesen')
// Controller ohne Treiber dazwischen
const direct = (ctl: string): P[] => [['U1', ctl, 'SOIC-16', '11/OUTPUTA:PA 14/OUTPUTB:PB 12/GND:GND 15/VCC:+12V'], ['R1', '10', R, '1:PA 2:G1'], ['R2', '10', R, '1:PB 2:G2'], FET('Q1', 'G1', 'D1', 'GND'), FET('Q2', 'G2', 'D2', 'GND'), ['T1', 'Übertrager', 'Transformer', '1:D1 2:+12V 3:D2 4:S1 5:S2']]
found(run(driveRules, direct('SG3527A'), P12), /^error gate-rest U1: Q1, Q2/, 'SG3527 direkt an zwei N-Kanal'); clean(run(driveRules, direct('SG3525A'), P12), 'SG3525 direkt an zwei N-Kanal')
const PF = (ref: string, g: string, d: string, s: string): P => [ref, 'IRF9540N', T220, `1/G:${g} 2/D:${d} 3/S:${s}`]
found(run(driveRules, [['U1', 'UC3843', 'SOIC-8', '3/ISENSE:CS 5/GND:GND 6/OUTPUT:O 7/VCC:+12V'], ['R1', '10', R, '1:O 2:G1'], PF('Q1', 'G1', 'SW', '+12V'), ['D1', 'SS34', 'D_SMA', '1/K:SW 2/A:GND'], ['L1', '47uH', L, '1:SW 2:AUS']], P12), /^error gate-rest U1: Q1 leitet/, 'UC3843 direkt an P-Kanal in der Zuleitung')
dark(run(driveRules, [['U1', 'TL494', 'SOIC-16', '9/E1:PA 8/C1:+12V 7/GND:GND 12/VCC:+12V'], ['R9', '1k', R, '1:PA 2:GND'], ...one('UCC27523', 'INA', 'OUTA').slice(1)], P12), /TL494/, 'TL494 mit Emitterausgang, 1 kΩ nach Masse')
// Optokoppler: gesperrt entscheidet der Widerstand am Gate, hier der nach 12 V
const oc = (cg: string, eg: string, pull: string): P[] => [['U1', 'ATmega328P', 'TQFP-32', '4/VCC:+3V3 3/GND:GND 9/PD5:A'], ['R1', '330', R, '1:A 2:LE'], ['U2', 'PC817', 'DIP-4', `1/A:LE 2/K:GND 4/C:${cg} 3/E:${eg}`], ['R2', '10k', R, `1:G 2:${pull}`], FET('Q1', 'G', 'LX', 'GND', 'IRLZ44N'), ['L1', '10uH', L, '1:+12V 2:LX']], P123 = { '+12V': 12, '+3V3': 3.3 }
found(run(driveRules, oc('G', 'GND', '+12V'), P123), /^warn gate-rest Q1: L1/, 'Optokoppler zieht das Gate herunter, 10 kΩ nach 12 V, Spule am Drain'); clean(run(driveRules, oc('+12V', 'G', 'GND'), P123), 'Optokoppler speist das Gate, 10 kΩ nach Masse')
// P-Kanal oben, N-Kanal unten
const pn = (a: string, b: string): P[] => [['U1', 'STM32G431CBU6', 'QFN-48', '1/VDD:+3V3 2/VSS:GND 29/PA8:H 30/PA9:NL'], ['R3', '1k', R, '1:H 2:BB'], ['R4', '10k', R, `1:BB 2:${a}`], ['Q3', 'MMBT3904', SOT, '1/B:BB 2/E:GND 3/C:GP'], ['R5', '1k', R, '1:GP 2:+12V'], PF('Q1', 'GP', 'MITTE', '+12V'), FET('Q2', 'NL', 'MITTE', 'GND', 'IRLZ44N'), ['R2', '10k', R, `1:NL 2:${b}`], ['L1', '10uH', L, '1:MITTE 2:AUS']]
found(run(driveRules, pn('+3V3', '+3V3'), P123), /^error gate-rest Q1 und Q2/, 'P-Kanal oben, N-Kanal unten, im Reset beide an'); clean(run(driveRules, pn('GND', 'GND'), P123), 'dieselbe Brücke, im Reset beide aus')
dark(run(timing, pn('GND', 'GND'), P123), /P-Kanal/, 'Schaltzeit der Brücke mit P-Kanal'); dark(run(timing, [['U1', 'STM32G431CBU6', 'QFN-48', '1/VDD:+3V3 2/VSS:GND 29/PA8:PWM'], PF('Q1', 'PWM', 'M', '+12V'), FET('Q2', 'PWM', 'M', 'GND'), ['L1', '10uH', L, '1:M 2:AUS']], P123), /P-Kanal/, 'beide an einem gemeinsamen Gate')
// Zwei Schalter in Reihe unter einer Last schließen nichts kurz
const row = run(driveRules, [['U1', 'STM32G431CBU6', 'QFN-48', '1/VDD:+3V3 2/VSS:GND 29/PA8:A 30/PA9:B'], ['R1', '10k', R, '1:A 2:+3V3'], ['R2', '10k', R, '1:B 2:+3V3'], FET('Q1', 'A', 'LAST', 'X', 'IRLZ44N'), FET('Q2', 'B', 'X', 'GND', 'IRLZ44N'), ['J1', 'Lüfter', 'TB', '1:+12V 2:LAST']], P123); ok(!row.loud.length && row.hits.some(h => /^info gate-rest Q1, Q2/.test(h)), `zwei N-Kanal in Reihe: nur der Hinweis (${row.hits.join(' | ')})`)
found(run(driveRules, [['U1', 'STM32G431CBU6', 'QFN-48', '1/VDD:+3V3 2/VSS:GND 29/PB4:A'], ['R1', '100', R, '1:A 2:G'], FET('Q1', 'G', 'LX', 'GND', 'IRLZ44N'), ['L1', '10uH', L, '1:+12V 2:LX']], P123), /^warn gate-rest Q1/, 'PB4 am STM32 hat im Reset einen Pull-up')

// P-Kanal: „high" sperrt nur, wenn es an die Source heranreicht
const pk = (src: string, up: string, v = 'AO3401A'): P[] => [['U1', 'STM32G431CBU6', 'QFN-48', '1/VDD:+3V3 2/VSS:GND 29/PA8:G'], ['R1', '10k', R, `1:G 2:${up}`], ['Q1', v, SOT, `1/G:G 2/S:${src} 3/D:AUS`], ['L1', '10uH', L, '1:AUS 2:LAST']], P5 = { '+5V': 5, '+3V3': 3.3 }
found(run(driveRules, pk('+12V', '+3V3'), P123), /^warn gate-rest Q1 .*sperrt nicht, Gate bei 3,3 V, Source bei 12 V/, 'P-Kanal an 12 V, Gate an 3,3 V'); clean(run(driveRules, pk('+3V3', '+3V3'), P123), 'P-Kanal an 3,3 V, Gate an 3,3 V')
dark(run(driveRules, pk('VQUELLE', '+3V3'), P123), /Spannung an der Source \(VQUELLE\) nicht bekannt/, 'Spannung an der Source unbekannt'); dark(run(driveRules, pk('+5V', '+3V3', 'IRF9540N'), P5), /hängt an der Schwelle/, '1,7 V Abstand, Schwelle bis 4 V'); dark(run(driveRules, pk('+12V', '+12V'), P123), /Open-Drain/, 'Pull-up an 12 V, der Controller treibt nur 3,3 V')
dark(run(driveRules, one('MIC4427', 'INA', 'OUTA'), P12), /nicht nachgelesen/, 'Wirkungsrichtung nur aus Erfahrung bekannt: rechnerisch gut, aber offen'); dark(run(driveRules, pk('+3V3', '+3V3').map(p => p.map(q => q.replace('10k', '10M')) as P).filter(p => p[0] !== 'R1'), P123), /Ruhepegel nicht festgelegt/, 'ohne Pull-up')

{ const V = { '+3V3': 3.3, '+12V': 12 }, mcu = (ic: string, pin: string, r: string, q = 'AO3400A'): P[] => [['U1', ic, 'QFN-48', `1/VDD:+3V3 2/VSS:GND 5/${pin}:G`], ['R2', r, R, '1:G 2:GND'], ['Q1', q, SOT, '1/G:G 2/S:GND 3/D:LAST'], ['J1', 'Klemme', 'TB', '1:+12V 2:LAST']]
  found(run(driveRules, mcu('ESP32-WROOM-32E', 'IO15', '100k'), V), /^warn gate-rest Q1: schaltet im Reset ein/, '100 kΩ gegen den Pull-up an IO15'); found(run(driveRules, mcu('STM32G431CBU6', 'PB4', '100k'), V), /^warn gate-rest Q1: schaltet im Reset ein/, '100 kΩ gegen den Pull-up an PB4')
  clean(run(driveRules, mcu('ESP32-WROOM-32E', 'IO15', '4.7k'), V), '4,7 kΩ setzen sich durch'); dark(run(driveRules, mcu('ESP32-WROOM-32E', 'IO5', '22k'), V), /kann AO3400A leiten/, '22 kΩ liegen zwischen kleinster und größter Schwelle')
  for (const pin of ['IO4', 'IO25', 'IO2']) clean(run(driveRules, mcu('ESP32-WROOM-32E', pin, '100k'), V), `100 kΩ an ${pin}: im Reset kein Pull-up`); clean(run(driveRules, mcu('STM32G431CBU6', 'PA8', '100k'), V), '100 kΩ an einem hochohmigen Portpin'); clean(run(driveRules, mcu('RP2040', 'GPIO15', '100k'), V), '100 kΩ am RP2040, der selbst nach unten zieht')
  dark(run(driveRules, mcu('ESP32-P4', 'GPIO15', '100k'), V), /nicht hinterlegt/, 'Controller ohne Tabelle: 100 kΩ offen'); clean(run(driveRules, mcu('ESP32-P4', 'GPIO15', '2.2k'), V), 'Controller ohne Tabelle: 2,2 kΩ schaffen auch 25 kΩ')
  dark(run(driveRules, [['U1', 'STM32G431CBU6', 'QFN-48', '1/VDD:+3V3 2/VSS:AGND 5/PA8:G'], ['R2', '10k', R, '1:G 2:AGND'], ['Q1', 'AO3400A', SOT, '1/G:G 2/S:PGND 3/D:LAST'], ['J1', 'Klemme', 'TB', '1:+12V 2:LAST 3:PGND']], V), /zwischen beiden Massen ist keine Verbindung/, 'Gate an einer anderen Masse als die Source')
  clean(run(driveRules, [['U1', 'STM32G431CBU6', 'QFN-48', '1/VDD:+3V3 2/VSS:AGND 5/PA8:G'], ['R2', '10k', R, '1:G 2:AGND'], ['NT1', 'NetTie', 'NetTie-2', '1:AGND 2:PGND'], ['Q1', 'AO3400A', SOT, '1/G:G 2/S:PGND 3/D:LAST'], ['J1', 'Klemme', 'TB', '1:+12V 2:LAST 3:PGND']], V), '… mit Netzbrücke dazwischen') }

console.log('--- Schaltzeit gegen Totzeit')
const hb = (rg: string, drv = 'IRS20957S'): P[] => [['U1', drv, 'SOIC-16', '1/VDD:+5V 3/COM:GND 12/VCC:+12V 11/LO:LO 15/HO:HO 13/VS:MITTE 14/VB:VB'], ['R1', rg, R, '1:HO 2:G1'], ['R2', rg, R, '1:LO 2:G2'], FET('Q1', 'G1', 'VP', 'MITTE'), FET('Q2', 'G2', 'MITTE', 'GND'), ['L1', '10uH', L, '1:MITTE 2:AUS']], V12 = { '+12V': 12, VP: 40, '+5V': 5 }
found(run(timing, hb('10'), V12, { Q1: 'C900001', Q2: 'C900001' }), /^error gate-time/, '10 Ω an 170 nC, Totzeit 110 ns')
const pm = setNetVoltageTool(schaltung(hb('10').map(p => p.map(t => t.replace('GND 2/D', 'VN 2/D').replace('S:GND', 'S:VN')) as P)), { net: 'MITTE', volts: 0, min: -40, max: 40 }).board, pc = limitCtx(pm), mid = pm.nets.indexOf('MITTE')
ok(!pc.gnd(mid) && pc.v(mid) === 40, 'Schaltknoten mit 0 V und Bereich ±40 V gilt nicht als Masse')
quiet(run(timing, hb('4.7'), V12, { Q1: 'C900002', Q2: 'C900002' }), '4,7 Ω an 12 nC')
quiet(run(timing, hb('10', 'IR2104'), V12, { Q1: 'C900001', Q2: 'C900001' }), 'dieselben Transistoren am IR2104 mit 520 ns Totzeit')
const nt = run(timing, hb('22', 'LM5109'), V12, { Q1: 'C900001', Q2: 'C900001' }); ok(!nt.hits.length && nt.open.some(o => /Totzeit .*nicht bekannt.*mindestens \d/.test(o)), 'Treiber ohne eigene Totzeit: nicht geprüft, mit Zahl')
const nq = run(timing, [...hb('10').slice(0, 3), FET('Q1', 'G1', 'VP', 'MITTE', 'XYZ123'), FET('Q2', 'G2', 'MITTE', 'GND', 'XYZ123'), ['L1', '10uH', L, '1:MITTE 2:AUS']], V12); ok(!nq.hits.length && nq.open.length, `unbekannter Transistor: ${nq.open.join(' | ')}`)

// Diode am Gate: Kathode am Treiber macht das Abschalten schnell, andersherum das Einschalten
const Q12 = { Q1: 'C900002', Q2: 'C900002' }, dio = (off: boolean, ic = 'IR2104'): P[] => { const e = (h: string, g: string) => off ? `1/K:${h} 2/A:${g}` : `1/K:${g} 2/A:${h}`; return [...hb('47', ic), ['D1', '1N4148W', 'SOD-123', e('HO', 'G1')], ['D2', '1N4148W', 'SOD-123', e('LO', 'G2')]] }, Q170 = { Q1: 'C900001', Q2: 'C900001' }
found(run(timing, dio(false), V12, Q170), /^warn gate-time/, '47 Ω mit verkehrter Diode: schnell ein, langsam aus'); dark(run(timing, dio(true), V12, Q170), /sperrt in \d.* ns, U1 hält 400 ns Totzeit ein; .*nicht hinterlegt/, '47 Ω mit Diode am IR2104, 170 nC: Treiberstrom nicht hinterlegt'); dark(run(timing, dio(true), V12, Q12), /sperrt in \d.* ns, U1 hält 400 ns Totzeit ein; .*nicht hinterlegt/, 'dasselbe mit 12 nC')
// „In Ordnung" braucht den kleinsten Treiberstrom. Dafür steht hier ein erdachter Treiber, seine Werte gelten nur im Test
DEAD.push({ re: /TESTDRV1/, min: 400e-9, max: 650e-9, sink: 0.27, how: 'höchstens', src: gelesen('Prüfbaustein', 'erdacht') }, { re: /TESTDRV2/, min: 400e-9, max: 650e-9, sink: 0.27, how: 'höchstens', src: 'Prüfbaustein: aus Erfahrung, nicht nachgelesen' })
clean(run(timing, dio(true, 'TESTDRV1'), V12, Q12), 'Treiber mit bekanntem Strom, 47 Ω mit Diode, 12 nC'); dark(run(timing, dio(true, 'TESTDRV1'), V12, Q170), /kleinsten Treiberstrom von 270 mA dauert das Abschalten bis zu \d+ ns/, 'derselbe Treiber mit 170 nC: Er selbst ist zu schwach'); dark(run(timing, dio(true, 'TESTDRV2'), V12, Q12), /aus Erfahrung, nicht nachgelesen/, 'dieselben Werte ohne Beleg')
found(run(timing, hb('27', 'IR2104'), V12, Q170), /^info gate-time .*sichert nur 400 ns/, 'zwischen kleinster und größter Totzeit: Hinweis'); found(run(timing, hb('2.2'), V12, Q170), /^info gate-time .*kleinsten Stufe nur 8 ns/, 'Treiber mit Stufen: nötige Stufe als Hinweis'); clean(run(timing, hb('4.7', 'DRV8323RS'), V12, Q170), 'Treiber misst die Gate-Spannung und wartet selbst'); dark(run(timing, hb('4.7', 'IR2108'), V12, Q170), /IR2108 ist aber aus Erfahrung, nicht nachgelesen/, 'nicht nachgelesene Totzeit setzt nichts auf in Ordnung')

console.log('--- Anlaufstrom')
const soft = (ss: string, out: string): P[] => [['U1', 'TPS54331D', 'SOIC-8', '1/BOOT:BST 2/VIN:+24V 3/EN:EN 4/SS:SS 5/VSENSE:FB 6/COMP:CP 7/GND:GND 8/PH:SW'], ['L1', '10uH', L, '1:SW 2:+5V'], ['C1', ss, C, '1:SS 2:GND'], ['C2', out, C, '1:+5V 2:GND'], ['R1', '10k', R, '1:+5V 2:FB'], ['R2', '1.9k', R, '1:FB 2:GND']], V5 = { '+24V': 24, '+5V': 5 }
found(run(timing, soft('1nF', '1000uF'), V5), /^warn soft-start/, '1000 µF in 0,4 ms')
quiet(run(timing, soft('10nF', '100uF'), V5), '100 µF in 4 ms')
clean(run(timing, soft('15nF', '47uF'), V5), 'übliche Werte aus dem Datenblatt')
dark(run(timing, soft('10nF', '100uF').map(p => p.map(t => t.replace('TPS54331D', 'TPS54560')) as P), V5), /Ladestrom .*TPS54560/, 'Regler außerhalb der Liste mit Anlaufkondensator')

console.log('--- Stromgrenze')
/** wertet den Ausgang des Komparators aus */
const STOP: P = ['U9', 'STM32G431CBU6', 'QFN-48', '7/PA0:AUS']
const trip = (ref2: string, amp = 'INA240A1'): P[] => [['U1', amp, 'SOIC-8', '1/IN-:GND 8/IN+:SH 2/GND:GND 6/VS:+5V 5/OUT:MESS 3/REF1:GND 7/REF2:GND'], ['RS1', '1mΩ', 'Resistor_SMD:R_2512_6332Metric', '1:SH 2:GND'], FET('Q1', 'G', 'VM', 'SH'), ['U2', 'LM393', 'SOIC-8', '1/OUT1:AUS 2/IN1-:GRENZE 3/IN1+:MESS 4/GND:GND 5/IN2+:GND 6/IN2-:GND 7/OUT2: 8/VCC:+5V'], ['R1', '10k', R, '1:+5V 2:GRENZE'], ['R2', ref2, R, '1:GRENZE 2:GND'], STOP]
found(run(tripCurrent, trip('10k'), { '+5V': 5, GRENZE: 2.5 }, { RS1: 'C900005' }), /^warn trip-current/, 'Grenze 125 A an 3 W')
quiet(run(tripCurrent, trip('1.5k'), { '+5V': 5, GRENZE: 0.65 }, { RS1: 'C900005' }), 'Grenze 33 A an 3 W')
const tn = run(tripCurrent, trip('10k', 'XYZ240'), { '+5V': 5 }); dark(tn, /XYZ240 nicht hinterlegt/, 'unbekannter Verstärker')
// Abschaltung je Puls: Für die Wärme zählt der Effektivwert, nicht der Scheitel
const peak = (o: string, ctl = 'UC3844'): P[] => [['U1', ctl, 'SOIC-8', '3/ISENSE:CS 5/GND:GND 6/OUTPUT:G 7/VCC:+12V'], ['RS1', o, 'Resistor_SMD:R_2512_6332Metric', '1:SRC 2:GND'], ['R1', '1k', R, '1:SRC 2:CS'], ['C1', '470pF', C, '1:CS 2:GND'], FET('Q1', 'G', 'D', 'SRC'), ['T1', 'Sperrwandler', 'Transformer', '1:D 2:+12V 4:S1 5:S2']]
dark(run(tripCurrent, peak('0.1'), P12, { RS1: 'C900010' }), /1,67 W bis 5 W/, 'UC3844, 0,1 Ω 2 W: je nach Stromform, kein Fehlalarm'); clean(run(tripCurrent, peak('0.1'), P12, { RS1: 'C900012' }, {}, { SRC: 3 }), '0,1 Ω 6 W reicht bei jeder Stromform, Betriebsstrom 3 A'); dark(run(tripCurrent, peak('0.1').map((p): P => [p[0], p[1].replace('UC3844', 'KA3844'), p[2], p[3]]), P12, { RS1: 'C900012' }, {}, { SRC: 3 }), /KA3844 ist aber aus Erfahrung/, 'dasselbe mit dem Nachbau, Blatt nicht gelesen'); dark(run(tripCurrent, peak('0.1'), P12, { RS1: 'C900012' }), /10 A gerechnet, Betriebsstrom an SRC nicht eingetragen/, 'dasselbe ohne eingetragenen Strom')
found(run(tripCurrent, peak('0.22'), P12, { RS1: 'C900011' }), /^warn trip-current U1: .*RS1 verträgt weniger/, 'UC3844, 0,22 Ω 250 mW'); dark(run(tripCurrent, peak('0.1', 'UC3843'), P12), /Nennleistung/, 'UC3843 an 0,1 Ω ohne Nennleistung: 10 A gerechnet')
// Komparator am Messwiderstand: Eine große Hysterese ändert die Schwelle kaum, eine kleine schon
const comp = (o: string, hyst?: string): P[] => [['RS1', o, 'Resistor_SMD:R_2512_6332Metric', '1:SH 2:GND'], FET('Q1', 'G', 'VM', 'SH'), ['R5', '1k', R, '1:SH 2:P'], ['U2', 'LM393', 'SOIC-8', '1/OUT1:AUS 2/IN1-:GRENZE 3/IN1+:P 4/GND:GND 5/IN2+:GND 6/IN2-:GND 7/OUT2: 8/VCC:+5V'], ['R1', '10k', R, '1:+5V 2:GRENZE'], ['R2', '10k', R, '1:GRENZE 2:GND'], STOP, ...(hyst ? [['R6', hyst, R, '1:P 2:AUS']] as P[] : [])], C5 = { '+5V': 5 }
found(run(tripCurrent, comp('10mΩ', '1M'), C5, { RS1: 'C900005' }), /^warn trip-current U2: Abschaltung erst bei 250 A/, 'LM393 mit 1 MΩ Hysterese'); dark(run(tripCurrent, comp('10mΩ', '2k'), C5, { RS1: 'C900005' }), /nicht aufgelöst \(R6\)/, 'Rückkopplung mit 2 kΩ')
{ const cut = (p: P[]) => p.filter(q => q[0] !== 'U9'), C1M = { RS1: 'C900005' }
  found(run(tripCurrent, cut(comp('10mΩ')), C5, C1M), /^warn trip-current U2: Ausgang des Überstrom-Komparators ist nicht angeschlossen/, 'Komparatorausgang offen'); found(run(tripCurrent, [...cut(comp('10mΩ')), ['R7', '10k', R, '1:AUS 2:+5V']], C5, C1M), /führt nur an einen Widerstand/, 'nur ein Pull-up am Ausgang')
  ok(!run(tripCurrent, [...cut(comp('10mΩ')), ['R7', '1k', R, '1:AUS 2:B'], ['Q5', 'MMBT3904', SOT, '1/B:B 2/E:GND 3/C:SPERRE']], C5, C1M).hits.some(h => /Ausgang des/.test(h)), 'Ausgang sperrt über einen Transistor: angeschlossen') }
found(run(tripCurrent, comp('0.15'), C5, { RS1: 'C900010' }), /^warn trip-current/, 'LM393 an 0,15 Ω: Der Messeingang macht ihn zum Messwiderstand')

console.log('--- Bauteile im HF-Weg')
const rf = (o: { coil?: string; esd?: string; band?: string; c?: string } = {}): P[] => [['U1', 'SX1262', 'QFN-24', '1/RFO:PA 2/VR_PA:VRPA 3/GND:GND'], ['L1', '47nH', L4, '1:VRPA 2:PA'], ['C1', '47pF', C4, '1:VRPA 2:GND'], ['L2', o.coil ?? '4.7nH', L4, '1:PA 2:F1'], ['C2', '3.3pF', C4, '1:F1 2:GND'], ['C3', o.c ?? '39pF', C4, '1:F1 2:ANT'], ['D1', 'ESD-Diode', 'D_SOD-882', '1/K:ANT 2/A:GND'], ['J1', o.band ? `U.FL ${o.band}` : 'U.FL', 'U.FL', '1/SIG:ANT 2/GND:GND']], E3 = { D1: 'C900004' }
found(run(rfPath, rf({ coil: '47nH', band: '868MHz' }), {}, E3), /^warn rf-value L2: 47 nH/, 'Spule zehnmal zu groß')
found(run(rfPath, rf(), {}, { D1: 'C900003' }), /^warn rf-value D1.*35 pF/, 'Schutzdiode mit 35 pF')
found(run(rfPath, rf({ c: '1pF', band: '868MHz' }), {}, E3), /^warn rf-value C3: 1 pF/, 'Koppelkondensator zu klein')
quiet(run(rfPath, rf(), {}, E3), 'Anpassung am SX1262, Versorgungsdrossel 47 nH an VR_PA')
quiet(run(rfPath, rf({ coil: '22nH', band: '868MHz' }), {}, E3), 'knapp darunter: 22 nH sind 120 Ω')
const gnss = (l: string): P[] => [['U3', 'MAX-M10S', 'LCC-18', '11/RF_IN:HF 12/GND:GND 14/LNA_EN:EN'], ['J2', 'SMA', 'SMA', '1/SIG:HF 2/GND:GND'], ['L7', l, L4, '1:HF 2:VBIAS'], ['C7', '10nF', C4, '1:VBIAS 2:GND']]
quiet(run(rfPath, gnss('27nH')), 'GNSS mit Speisung der Antenne über eine Drossel')
quiet(run(rfPath, [['U1', 'nRF52832', 'QFN-48', '30/ANT:A 31/VSS:GND'], ['L1', '3.9nH', L4, '1:A 2:B'], ['C1', '0.8pF', C4, '1:A 2:GND'], ['ANT1', 'Chipantenne', 'ANT', '1:B']]), 'Pi-Glied an 2,4 GHz')
const dk = run(rfPath, rf()); ok(dk.open.some(o => /Kapazität des Schutzbauteils/.test(o)), 'Diode ohne Kapazität im Katalogtext: nicht geprüft')

const sx = (ic: string, pin: string, coil: string, plug = 'U.FL'): P[] => [['U1', ic, 'QFN-24', `1/${pin}:PA 2/VDD:+3V3 3/GND:GND`], ['L2', coil, L4, '1:PA 2:ANT'], ['J1', plug, 'U.FL', '1/SIG:ANT 2/GND:GND']], V33 = { '+3V3': 3.3 }
for (const [ic, pin] of [['LR1121', 'RFO_HP_LF'], ['CC1352R', 'RF_P'], ['XYZ868', 'ANT']]) dark(run(rfPath, sx(ic, pin, '47nH'), V33), new RegExp(`${ic} an J1 nicht hinterlegt`), `unbekannter Funkbaustein ${ic} an einer Antenne`)
dark(run(rfPath, sx('SX1262', 'RFO', '39nH'), V33), /434 MHz 106 Ω, 868 MHz 213 Ω.*Band angeben/, '39 nH passen nur bei 433 MHz'); found(run(rfPath, sx('SX1262', 'RFO', '39nH', 'U.FL 868MHz'), V33), /^warn rf-value L2/, 'mit Bandangabe entschieden'); values(run(rfPath, sx('SX1262', 'RFO', '4.7nH'), V33), '4,7 nH in jedem Band in Ordnung'); dark(run(rfPath, sx('SX1276', 'RFO_HF', '4.7nH'), V33), /SX1276 sind aber aus Erfahrung, nicht nachgelesen/, 'Funkbaustein ohne Beleg'); values(run(rfPath, sx('STM32WB55', 'RF1', '2.7nH'), V33), 'STM32WB55, 2,7 nH bei 2,44 GHz')

{ const V = { '+3V3': 3.3 }, way = (...m: P[]): P[] => [['U1', 'SX1262', 'QFN-24', '1/RFO:N1 2/VDD:+3V3 3/GND:GND'], ...m, ['J1', 'U.FL 868MHz', 'U.FL', '1/SIG:ANT 2/GND:GND']], ser = (ref: string, v: string, a: string, b: string): P => [ref, v, /^C/.test(ref) ? C4 : L4, `1:${a} 2:${b}`]
  found(run(rfPath, way(ser('L1', '15nH', 'N1', 'N2'), ser('L2', '15nH', 'N2', 'ANT')), V), /^warn rf-value L1 \+ L2/, 'zwei Spulen zu je 82 Ω hintereinander')
  values(run(rfPath, way(ser('L1', '8.2nH', 'N1', 'N2'), ser('L2', '8.2nH', 'N2', 'ANT')), V), 'zwei Spulen zu je 45 Ω bleiben zusammen darunter')
  values(run(rfPath, way(ser('L1', '15nH', 'N1', 'N2'), ser('C1', '3.3pF', 'N2', 'GND'), ser('L2', '15nH', 'N2', 'ANT')), V), 'Tiefpass mit Kondensator dazwischen')
  values(run(rfPath, way(ser('L1', '33nH', 'N1', 'N2'), ser('C1', '1.2pF', 'N2', 'ANT')), V), 'Reihenschwingkreis: Spule und Kondensator heben sich auf')
  const bare = (ref: string[], parts: P[]) => { const b = schaltung(parts), hits: string[] = [], open: ValueCtx['open'] = []; b.footprints = b.footprints.map(f => ({ ...f, dnp: ref.includes(f.ref) })); rfPath({ limits: limitCtx(b), open, isEsd: () => false, add: (l, r, t) => { hits.push(`${l} ${r} ${t}`) } } as ValueCtx); return { hits, open: open.map(o => `${o.what}: ${o.why}`), loud: hits } }
  found(bare(['R1'], way(ser('L1', '3.9nH', 'N1', 'N2'), ['R1', '0', R, '1:N2 2:ANT'])), /^warn rf-value R1: nicht bestückt/, 'einziger Weg zur Antenne nicht bestückt')
  ok(!bare(['R2'], [...way(ser('L1', '3.9nH', 'N1', 'N2'), ['R1', '0', R, '1:N2 2:ANT'], ['R2', '0', R, '1:N2 2:ANT2']), ['ANT2', 'Chipantenne', 'ANT', '1:ANT2']]).hits.length, 'Wahl zwischen zwei Antennen: das leere Teil ist Absicht') }

console.log('--- Quarz')
const xt = (ic: string, y: string, cl: string, slow = false): P[] => [['U1', ic, 'QFN-48', slow ? '3/PC14:X1 4/PC15:X2 1/VDD:+3V3 2/VSS:GND' : `5/${/F1/.test(ic) ? 'PD0' : /F4|H7/.test(ic) ? 'PH0' : 'PF0'}:X1 6/${/F1/.test(ic) ? 'PD1' : /F4|H7/.test(ic) ? 'PH1' : 'PF1'}:X2 1/VDD:+3V3 2/VSS:GND`], ['Y1', y, 'Crystal_SMD_3225', '1:X1 2:X2'], ['C1', cl, C4, '1:X1 2:GND'], ['C2', cl, C4, '1:X2 2:GND']], V3 = { '+3V3': 3.3 }
ok(Math.abs(critical(8e6, 180, 3e-12, 12e-12) * 1e3 - 0.409) < 0.005, 'kritische Steilheit 8 MHz, 180 Ω, 15 pF: 0,41 mA/V')
found(run(crystalStart, xt('STM32G431CBU6', '8MHz', '16pF'), V3, { Y1: 'C900006' }), /^info xtal-gm .*knapp/, '400 Ω am STM32G431')
const g180 = run(crystalStart, xt('STM32G431CBU6', '8MHz', '16pF'), V3, { Y1: 'C900007' }); ok(!g180.hits.length && g180.open.some(o => /C0 nicht bekannt.*reicht/.test(o)), `180 Ω am STM32G431: ${g180.open.join(' | ')}`)
quiet(run(crystalStart, xt('STM32G431CBU6', '8MHz', '16pF'), V3, { Y1: 'C900007' }, { Y1: { C0: '3pF' } }), '180 Ω, C0 angegeben')
ok(!run(crystalStart, xt('STM32G431CBU6', '8MHz', '16pF'), V3, { Y1: 'C900007' }, { Y1: { C0: '3pF' } }).open.length, '… dann auch nichts offen')
found(run(crystalStart, xt('STM32F411CEU6', '8MHz 800Ω 12pF', '16pF'), V3), /^warn xtal-gm/, '800 Ω am STM32F411')
quiet(run(crystalStart, xt('STM32F103C8T6', '8MHz 60Ω 20pF', '33pF'), V3), 'HC-49 am STM32F103 (Steilheit 25 mA/V, Sicherheit 5 selbst gerechnet)')
found(run(crystalStart, xt('STM32F103C8T6', '32.768kHz', '18pF', true), V3, { Y1: 'C900008' }), /^warn xtal-gm/, 'Uhrenquarz mit 12,5 pF am STM32F103')
found(run(crystalStart, xt('STM32G431CBU6', '32.768kHz', '8pF', true), V3, { Y1: 'C900009' }), /^info xtal-gm .*Treiberstufe/, 'Uhrenquarz mit 6 pF am STM32G431: höhere Treiberstufe nötig')
const rp = run(crystalStart, [['U1', 'RP2040', 'QFN-56', '20/XIN:X1 21/XOUT:XO 1/IOVDD:+3V3 57/GND:GND'], ['R1', '1k', R, '1:XO 2:X2'], ['Y1', '12MHz 50Ω 10pF', 'Crystal_SMD_3225', '1:X1 2:X2'], ['C1', '15pF', C4, '1:X1 2:GND'], ['C2', '15pF', C4, '1:X2 2:GND']], V3); ok(!rp.hits.length && rp.open.some(o => /Steilheit des Oszillators in RP2040/.test(o)), 'RP2040 nennt keine Steilheit: nicht geprüft')
const ne = run(crystalStart, xt('STM32G431CBU6', '8MHz 12pF', '16pF'), V3); ok(ne.open.some(o => /ESR des Quarzes nicht bekannt/.test(o)), 'ohne ESR: nicht geprüft')
found(run(crystalStart, xt('STM32G431CBU6', '8MHz 50Ω 8pF', '33pF'), V3), /^(warn|info) xtal-load/, '2 × 33 pF an einem Quarz für 8 pF')
quiet(run(crystalStart, xt('STM32G431CBU6', '16MHz 50Ω 9pF', '10pF'), V3, {}, { Y1: { C0: '2pF' } }), '2 × 10 pF an einem Quarz für 9 pF')

found(run(crystalStart, xt('STM32F411CEU6', '8MHz 800Ω 12pF', '16pF').map(p => p.map(t => t === 'Y1' ? 'Q1' : t) as P), V3), /^warn xtal-gm Q1/, 'Quarz mit dem Bezeichner Q1'); found(run(crystalStart, xt('STM32F103C8T6', '8MHz 60Ω 20pF', '2.2pF'), V3), /^warn xtal-load/, 'viel zu kleine Lastkondensatoren')

{ const pins = (ic: string, y: string, a: string, b: string): P[] => [['U1', ic, 'QFN-48', `5${a && '/'}${a}:X1 6${b && '/'}${b}:X2 1/VDD:+3V3 2/VSS:GND`], ['Y1', y, 'Crystal_SMD_3225', '1:X1 2:X2'], ['C1', '16pF', C4, '1:X1 2:GND'], ['C2', '16pF', C4, '1:X2 2:GND']], go = (ic: string, y: string, a: string, b: string) => run(crystalStart, pins(ic, y, a, b), V3), good = '8MHz 60Ω 12pF'
  found(go('STM32G431CBU6', good, 'PC14-OSC32_IN', 'PC15-OSC32_OUT'), /^warn xtal-pin .*Uhrenquarz/, 'schneller Quarz am Uhrenoszillator'); found(go('STM32G431CBU6', '32.768kHz 50kΩ 7pF', 'PF0-OSC_IN', 'PF1-OSC_OUT'), /^warn xtal-pin .*schnellen Quarz/, 'Uhrenquarz am schnellen Oszillator'); found(go('STM32F103C8T6', good, 'PA0', 'PA1'), /^warn xtal-pin .*kein Oszillator/, 'Quarz an gewöhnlichen Portpins')
  found(go('XYZ32', good, 'OSC32_IN', 'OSC32_OUT'), /^warn xtal-pin/, 'unbekannter Controller, der Pinname sagt es'); quiet(go('ATmega328P', '32.768kHz 50kΩ 12.5pF', 'XTAL1', 'XTAL2'), 'Uhrenquarz am einzigen Oszillator eines AVR')
  found(go('STM32F411CEU6', '32MHz 40Ω 12pF', 'PH0', 'PH1'), /^warn xtal-range .*32 MHz/, '32 MHz am STM32F411'); quiet(go('STM32F411CEU6', '25MHz 20Ω 10pF', 'PH0-OSC_IN', 'PH1-OSC_OUT'), '25 MHz am STM32F411'); found(go('RP2040', '25MHz 40Ω 10pF', 'XIN', 'XOUT'), /^warn xtal-range/, '25 MHz am RP2040'); quiet(go('RP2040', '12MHz 50Ω 12pF', 'XIN', 'XOUT'), '12 MHz am RP2040')
  for (const [a, b] of [['PB6(XTAL1/TOSC1)', 'PB7(XTAL2/TOSC2)'], ['PB6(PCINT6/XTAL1/TOSC1)', 'PB7(PCINT7/XTAL2/TOSC2)'], ['PB6/XTAL1/TOSC1', 'PB7/XTAL2/TOSC2'], ['PB6_XTAL1_TOSC1', 'PB7_XTAL2_TOSC2']]) for (const y of ['16MHz 40Ω 12pF', '32.768kHz 50kΩ 12.5pF']) quiet(go('ATmega328P', y, a, b), `${y.split(' ')[0]} an ${a}`)
  for (const [a, b] of [['GPIO15/XTAL_32K_P', 'GPIO16/XTAL_32K_N'], ['PC14/OSC32_IN/GPIO', 'PC15/OSC32_OUT'], ['RTC_XTAL1', 'RTC_XTAL2'], ['XIN32', 'XOUT32'], ['PG4/TOSC2', 'PG3/TOSC1']]) { found(go('XYZ32', good, a, b), /^warn xtal-pin/, `8 MHz an ${a}`); ok(!go('XYZ32', '32.768kHz 50kΩ 12.5pF', a, b).loud.length, `Uhrenquarz an ${a}`) }
  dark(run(crystalStart, pins('STM32G431CBU6', good, '', ''), V3, {}, { Y1: { C0: '3pF' } }), /nicht hinterlegt/, 'Symbol ohne Pinnamen') }

console.log('--- Messeingänge, Bürde, offener Drain, Bootstrap')
const sw = (p: string, n: string, ic = 'DRV8323RS', ref = ''): P[] => [['U1', ic, 'QFN-48', ic.startsWith('INA') ? `1/IN-:${n} 8/IN+:${p} 2/GND:GND 6/VS:+3V3 5/OUT:MESS${ref}` : `11/SPA:${p} 12/SNA:${n} 14/SPB:SH2 13/SNB:GND 2/GND:GND 6/VM:+24V`], ['RS1', '1mΩ', 'Resistor_SMD:R_2512_6332Metric', '1:SH1 2:GND'], ['RS2', '1mΩ', 'Resistor_SMD:R_2512_6332Metric', '1:SH2 2:GND']]
found(run(pairRules, sw('GND', 'SH1')), /^warn sense-swap U1: SPA/, 'SPA und SNA vertauscht, SPB richtig')
quiet(run(pairRules, sw('SH1', 'GND')), 'beide Kanäle richtig')
quiet(run(pairRules, sw('SH1', 'GND', 'INA180A1')), 'INA180 richtig herum')
found(run(pairRules, sw('GND', 'SH1', 'INA180A1')), /^warn sense-swap/, 'INA180 vertauscht')
ok(!run(pairRules, sw('GND', 'SH1', 'INA240A1', ' 3/REF1:REF')).loud.length, 'INA240 mit Referenz in der Mitte: nur Hinweis, das Vorzeichen dreht die Firmware')
const ct = (b: boolean[]): P[] => [['U1', 'ATM90E32AS', 'TQFP-48', b.map((_, i) => `${3 + 2 * i}/I${i + 1}P:P${i} ${4 + 2 * i}/I${i + 1}N:N${i}`).join(' ') + ' 1/AVDD:+3V3 2/AGND:GND'], ...b.flatMap((q, i): P[] => [[`J${i + 1}`, 'PJ-320', 'Klinke', `1:A${i} 2:B${i}`], [`R${i}1`, '1k', R, `1:A${i} 2:P${i}`], [`R${i}2`, '1k', R, `1:B${i} 2:N${i}`], ...(q ? [[`R${i}3`, '2.4', R, `1:A${i} 2:GND`], [`R${i}4`, '2.4', R, `1:B${i} 2:GND`]] as P[] : [])])]
found(run(pairRules, ct([true, false, true])), /^warn ct-burden J2/, 'Bürde an einem von drei Kanälen fehlt')
quiet(run(pairRules, ct([true, true, true])), 'alle Kanäle mit Bürde')
quiet(run(pairRules, [['J1', 'CT', 'TB', '1:CT1 2:BIAS'], ['R1', '33', R, '1:CT1 2:BIAS'], ['U1', 'STM32G431CBU6', 'QFN-48', '8/PA0:CT1 1/VDD:+3V3 2/VSS:GND'], ['R2', '10k', R, '1:+3V3 2:BIAS'], ['R3', '10k', R, '1:BIAS 2:GND']]), 'Wandler an halber Versorgung, Bürde 33 Ω')
const od = (r: boolean, to: P): P[] => [['U1', 'DRV8323RS', 'QFN-48', '28/nFAULT:NF 2/GND:GND 6/VM:+24V'], to, ...(r ? [['R1', '10k', R, '1:NF 2:+3V3']] as P[] : [])], mcu: P = ['U2', 'STM32G431CBU6', 'QFN-48', '1/VDD:+3V3 2/VSS:GND 25/PB12:NF'], gate: P = ['U2', 'SN74LVC1G08', 'SOT-23-5', '1/A:NF 2/B:EIN 3/GND:GND 5/VCC:+3V3 4/Y:AUS']
found(run(pairRules, od(false, mcu), V3), /^info open-drain/, 'ohne Pull-up am Controller: Hinweis')
found(run(pairRules, od(false, ['U2', 'ESP32-S3-WROOM-1', 'ESP32-S3-WROOM-1', '2/3V3:+3V3 1/GND:GND 4/IO4:NF']), V3), /^info open-drain/, 'am ESP32 ebenso nur Hinweis')
found(run(pairRules, od(false, gate), V3), /^warn open-drain/, 'ohne Pull-up an einem Gatter: Warnung')
quiet(run(pairRules, od(true, gate), V3), 'mit Pull-up')
quiet(run(pairRules, [['U1', 'TPS54331D', 'SOIC-8', '4/PG:EN2 7/GND:GND'], ['U2', 'AP2112K-3.3', 'SOT-23-5', '3/EN:EN2 2/GND:GND 1/VIN:+5V 5/VOUT:+3V3']], { '+5V': 5 }), 'Power-Good an einem Freigabe-Eingang: nur offen')
const bs = (v: string): P[] => [['U1', 'TPA3118D2', 'HTSSOP-32', '1/PVCC:+24V 2/GND:GND 3/OUTPL:SW 4/BSPL:BS'], ['C9', v, C, '1:BS 2:SW']]
found(run(pairRules, bs('22pF'), { '+24V': 24 }), /^warn boot-cap/, 'Bootstrap 22 pF am Verstärker'); found(run(pairRules, bs('10nF'), { '+24V': 24 }), /^warn boot-cap/, '10 nF, vorgesehen sind 220 nF'); quiet(run(pairRules, bs('220nF'), { '+24V': 24 }), '220 nF')

const drv = (c: string, d: P[] = [['D9', 'ES1D', 'D_SMA', '1/K:VB 2/A:+12V']], ic = 'IR2104'): P[] => [...d, ['U1', ic, 'SOIC-8', '1/VCC:+12V 2/IN:PWM 3/SD:SD 4/COM:GND 5/LO:LO 6/VS:M 7/HO:HO 8/VB:VB'], ['C9', c, C, '1:VB 2:M'], ['R1', '10', R, '1:HO 2:G1'], ['R2', '10', R, '1:LO 2:G2'], FET('Q1', 'G1', '+24V', 'M'), FET('Q2', 'G2', 'M', 'GND')], V24 = { '+24V': 24, '+12V': 12 }
found(run(pairRules, drv('10nF'), V24, Q170), /^warn boot-cap C9: .*170 nC/, '10 nF für 170 nC'); clean(run(pairRules, drv('1uF'), V24, Q170), '1 µF für 170 nC'); found(run(pairRules, [['U1', 'TPA3118D2', 'HTSSOP-32', '1/PVCC:+24V 2/GND:GND 3/OUTPL:SW 4/BSPL:BS'], ['C9', '220nF', C, '1:BS 2:GND']], { '+24V': 24 }), /^warn boot-cap .*Masse/, 'Bootstrap-Kondensator nach Masse')
const csa = (ic: string, plus: string, minus: string): P[] => [['U1', ic, 'SOIC-8', `1/${minus}:SH1 8/${plus}:GND 2/GND:GND 6/VS:+3V3 5/OUT:MESS`], ['RS1', '1mΩ', 'Resistor_SMD:R_2512_6332Metric', '1:SH1 2:GND']]
for (const [ic, a, b] of [['MAX4080', 'RS+', 'RS-'], ['LMP8640', '+IN', '-IN'], ['AD8418', '+IN', '-IN']]) found(run(pairRules, csa(ic, a, b), V3), /^warn sense-swap/, `${ic} vertauscht`)
found(run(pairRules, csa('INA226', 'VIN+', 'VIN-'), V3), /^info sense-swap/, 'INA226 misst in beide Richtungen: Hinweis')
const hs = (p: string, m: string): P[] => [['U1', 'INA180A1', 'SOT-23-5', `1/OUT:MESS 2/GND:GND 3/IN+:${p} 4/IN-:${m} 5/VS:+3V3`], ['RS1', '10mΩ', 'R_2512', '1:+12V 2:LAST'], ['J1', 'Klemme', 'TB', '1:LAST 2:GND']]
found(run(pairRules, hs('LAST', '+12V'), P123), /^warn sense-swap .*Versorgung/, 'INA180 in der Zuleitung vertauscht'); clean(run(pairRules, hs('+12V', 'LAST'), P123), 'INA180 in der Zuleitung richtig')
const pull = (v: string, pin: string, r = false): P[] => [['U1', v, 'SOIC-8', `1/${pin}:NF 4/GND:GND 8/VCC:+12V`], gate, ...(r ? [['R1', '10k', R, '1:NF 2:+3V3']] as P[] : [])]
for (const [v, pin] of [['XYZ1', 'FAULTB'], ['XYZ1', 'PWR_GOOD'], ['XYZ1', 'ALRT'], ['LM393', 'OUT1']]) { found(run(pairRules, pull(v, pin), P123), /^warn open-drain/, `${v} ${pin} ohne Pull-up`); clean(run(pairRules, pull(v, pin, true), P123), `${v} ${pin} mit Pull-up`) }
dark(run(pairRules, pull('XYZ1', 'DIAG'), P123), /Ausgangsart von DIAG/, 'DIAG kann beides sein')
const burden = (v: string, ct = 'Stromwandler 100A/50mA'): P[] => [['J1', ct, 'Klinke', '1:CT1 2:BIAS'], ['R1', v, R, '1:CT1 2:BIAS'], ['U1', 'STM32G431CBU6', 'QFN-48', '8/PA0:CT1 1/VDD:+3V3 2/VSS:GND'], ['R2', '10k', R, '1:+3V3 2:BIAS'], ['R3', '10k', R, '1:BIAS 2:GND']]
found(run(pairRules, burden('1k'), V3), /^warn ct-burden .*70,7 V/, 'Bürde 1 kΩ am Wandler mit 50 mA'); clean(run(pairRules, burden('22'), V3), 'Bürde 22 Ω'); dark(run(pairRules, burden('22', 'SCT-013-000'), V3), /nicht nachgelesen/, 'Sekundärstrom nur aus Erfahrung bekannt')

found(run(pairRules, drv('1uF', []), V24, Q170), /^warn boot-cap U1: keine Bootstrap-Diode/, 'IR2104 ohne Diode'); found(run(pairRules, drv('1uF', [['D9', 'ES1D', 'D_SMA', '1/K:+12V 2/A:VB']]), V24, Q170), /^warn boot-cap D9: .*falsch herum/, 'Diode verdreht'); clean(run(pairRules, drv('1uF', [['D9', 'ES1D', 'D_SMA', '1/K:VX 2/A:+12V'], ['R9', '2.2', R, '1:VX 2:VB']]), V24, Q170), 'Diode mit 2,2 Ω in Reihe')
for (const ic of ['UCC27211', 'LM5101A', 'LM5102', 'LM5104', 'LM5105', 'LM5107']) clean(run(pairRules, drv('1uF', [], ic), V24, Q170), `${ic}: Diode eingebaut`); for (const ic of ['LM5106', 'LM5109B', 'LM5113']) found(run(pairRules, drv('1uF', [], ic), V24, Q170), /^warn boot-cap U1: keine Bootstrap-Diode/, `${ic} ohne Diode`); for (const ic of ['LM5109', 'IR2184', 'EG2104', 'FD6288', 'DRV8301']) dark(run(pairRules, drv('1uF', [], ic), V24, Q170), /eine eingebaute hat, ist nicht hinterlegt/, `${ic}: nicht nachgelesen, also offen`)
{ const hip = (d: P[]): P[] => [['U1', 'HIP4081A', 'SOIC-20', '10/AHB:VB 11/AHO:HO 12/AHS:M 13/ALO:LO 15/VCC:+12V 4/VSS:GND 16/VDD:+12V'], ['R1', '10', R, '1:HO 2:G1'], ['R2', '10', R, '1:LO 2:G2'], FET('Q1', 'G1', '+24V', 'M'), FET('Q2', 'G2', 'M', 'GND'), ['C9', '1uF', C, '1:VB 2:M'], ...d]
  found(run(pairRules, hip([]), V24, Q170), /^warn boot-cap U1: keine Bootstrap-Diode an AHB/, 'HIP4081A ohne Diode'); clean(run(pairRules, hip([['D9', 'ES1D', 'D_SMA', '1/K:VB 2/A:+12V']]), V24, Q170), 'HIP4081A mit Diode') } dark(run(pairRules, drv('1uF', [], 'XYZ2104'), V24, Q170), /ob XYZ2104 eine eingebaute hat/, 'unbekannter Treiber ohne Diode')
ok(run(pairRules, csa('MAX4080', 'IN+', 'IN-'), V3).hits.length === 1, 'vertauschte Eingänge werden einmal gemeldet')
{ /** vierpoliger Messwiderstand: große Pads 1 und 4 für den Strom, kleine 2 und 3 zum Messen */
  const four = (a: string, b: string, big = 3): ReturnType<typeof run> => {
    const b0 = schaltung([['U1', 'INA180A1', 'SOT-23-5', `1/OUT:MESS 2/GND:GND 3/IN+:${a} 4/IN-:${b} 5/VS:+3V3`], ['RS1', '1mΩ', 'R_Shunt_4T', '1:+12V 2:S1 3:S2 4:LAST'], ['J1', 'Klemme', 'TB', '1:LAST 2:GND']]), rs = b0.footprints.find(f => f.ref === 'RS1')!, xs = [0, 2, 6, 8]; rs.pads = rs.pads.map((p, i) => ({ ...p, at: { x: xs[i], y: 0 }, local: { x: xs[i], y: 0 }, size: i === 0 || i === 3 ? { x: big, y: big } : { x: 1, y: 1 } }))
    const q = setNetVoltageTool(setNetVoltageTool(b0, { net: '+12V', volts: 12 }).board, { net: '+3V3', volts: 3.3 }).board, hits: string[] = [], open: ValueCtx['open'] = []; pairRules({ limits: limitCtx(q), open, isEsd: () => false, add: (l, r, t) => { hits.push(`${l} ${r} ${t}`) } } as ValueCtx); return { hits, open: open.map(o => `${o.what}: ${o.why}`), loud: hits } }
  found(four('S2', 'S1'), /^warn sense-swap/, 'vierpoliger Messwiderstand vertauscht'); clean(four('S1', 'S2'), 'vierpoliger Messwiderstand richtig'); found(run(pairRules, [['U1', 'INA180A1', 'SOT-23-5', '1/OUT:MESS 2/GND:GND 3/VINP:FA 4/VINN:FB 5/VS:+3V3'], ['RS1', '10mΩ', 'R_2512', '1:SH 2:GND'], ['R7', '100', R, '1:GND 2:NB'], ['FB9', '600R@100MHz', 'L_0603', '1:NB 2:FA'], ['R8', '100', R, '1:SH 2:FB']], V3), /^warn sense-swap/, 'vertauscht, mit Ferrit vor VINP'); dark(four('S1', 'S2', 1), /nicht eindeutig/, 'vier gleich große Pads: Zuordnung offen') }

console.log('--- Brücken in Signalleitungen')
{ const join = (ref: string, v: string, lib = R, a = 'SIG_A', b = 'SIG_B') => { const c = limitCtx(schaltung([['U1', 'XYZ1', 'SOIC-8', `1/IN:${a} 2/GND:GND`], [ref, v, lib, `1:${a} 2:${b}`], ['U2', 'XYZ2', 'SOIC-8', `1/OUT:${b} 2/GND:GND`]])), m = merged(c), n = (r: string) => m.parts.find(f => f.ref === r)!.pads[0].net; return n('U1') === n('U2') }
  for (const [r, v, lib] of [['R9', '0'], ['R9', '0R'], ['FB1', '600R@100MHz'], ['L1', 'BLM18 Ferrit 600R@100MHz'], ['NT1', 'NetTie'], ['JP1', 'Jumper', 'Jumper:SolderJumper-2_P1.3mm_Bridged']]) ok(join(r, v, lib), `verbindet: ${r} ${v}`)
  for (const [r, v, lib] of [['L1', '10uH@1MHz'], ['FB1', '10uH@1MHz'], ['R9', '0R NC'], ['R9', '0R/NM'], ['R9', '0 DNP'], ['R9', '1mΩ'], ['JP1', 'Jumper', 'Jumper:SolderJumper-2_Unbridged'], ['JP1', 'Jumper', 'Jumper:SolderJumper-2_P1.3mm_Open']]) ok(!join(r, v, lib), `bleibt getrennt: ${r} ${v} ${lib ?? ''}`)
  ok(!join('FB1', '600R@100MHz', R, 'VIN_ROH', 'VIN_FILT'), 'Ferrit zwischen zwei Versorgungen ohne bekannte Spannung bleibt getrennt') }

console.log('--- Drei Ausgänge')
const told: string[] = [], point: ValueCtx['open'] = [], lone = limitCtx(schaltung([['U1', 'X', 'SO-8', '1:A'], ['U2', 'X', 'SO-8', '1:A'], ['U3', 'X', 'SO-8', '1:A'], ['U4', 'X', 'SO-8', '1:A']])), res = judged([{ what: 'Thema', rules: ['r'], of: x => x.limits.parts }], x => { x.add('warn', 'r', 't', 'd', 's', ['U1']); x.prove('U2', [[true, 'a']]); x.prove('U4', [[true, 'a'], [false, 'b'], [false, 'c']]) })({ limits: lone, open: point, isEsd: () => false, add: (_s, _r, _t, _d, _q, refs) => { told.push(...refs) } })
ok(told.join() === 'U1' && res.fine.join() === 'U2' && point.map(o => o.ref).sort().join() === 'U3,U4' && point[0].what === 'Thema' && /b \(U4\)/.test(point[0].why) && !/c/.test(point[0].why.replace(/[^bc]\w+/g, '')), 'Wozu eine Regel schweigt, steht von selbst unter „nicht geprüft"')
const many: ValueCtx['open'] = []; judged([{ what: 'Thema', rules: [], of: () => [] }], x => { x.open.push({ what: 'Thema', why: 'a', ref: 'U1' }, { what: 'Thema', why: 'b', ref: 'U2' }) })({ limits: lone, open: many, isEsd: () => false, add: () => undefined }); ok(new Set(many.map(o => o.why)).size === 1 && /a \(U1\); b \(U2\)/.test(many[0].why), 'mehrere Gründe zu einem Thema ergeben einen Punkt')
{ const b = schaltung([['U1', 'STM32G431CBU6', 'QFN-48', '1/VDD:+3V3 2/VSS:GND'], ['C1', '100nF', C, '1:+3V3 2:GND']]); designReview(b); const l = reviewedRules(b); ok(!l.includes('Bauteile und Leitung im HF-Weg') && !l.includes('Stromgrenze aus dem Messwiderstand') && l.includes('Spannungen'), 'Regeln, die nichts vorfanden, stehen nicht unter „geprüft"') }

console.log('--- Gleiche Kanäle')
const rtd = (r: string[], cap = r.map(() => true)): P[] => r.flatMap((v, i): P[] => [[`U${i + 1}`, 'MAX31865', 'SSOP-20', `1/REFIN+:P${i} 2/REFIN-:M${i} 3/VDD:+3V3 4/GND:GND 5/CS:CS${i} 6/BIAS:P${i}`], [`R${i + 1}`, v, R, `1:P${i} 2:M${i}`], ...(cap[i] ? [[`C${i + 1}`, '100nF', C, `1:M${i} 2:GND`]] as P[] : [])])
found(run(channels, rtd(['430', '430', '4.3k', '430'])), /^info channel-diff U3/, 'ein Widerstand von vier abweichend')
quiet(run(channels, rtd(['430', '430', '430', '430'])), 'vier gleiche Kanäle, verschiedene CS-Leitungen')
quiet(run(channels, [['U1', 'AP63203', 'TSOT-26', '1/FB:F1 2/EN:E1 3/IN:+24V 4/GND:GND 5/SW:S1 6/BST:B1'], ['U2', 'AP63203', 'TSOT-26', '1/FB:F2 2/EN:E2 3/IN:+24V 4/GND:GND 5/SW:S2 6/BST:B2'], ['R1', '45k', R, '1:F1 2:+3V3'], ['R2', '100k', R, '1:F2 2:+5V'], ...[1, 2].flatMap((i): P[] => [[`C${i}`, '100nF', C, `1:B${i} 2:S${i}`], [`L${i}`, '10uH', L, `1:S${i} 2:${i > 1 ? '+5V' : '+3V3'}`]])]), 'zwei gleiche Regler mit verschiedenem Teiler: Rückführung und Freigabe zählen nicht')
ok(run(channels, rtd(['430', '4.3k'])).loud.length === 0, 'ein Unterschied ist nie mehr als ein Hinweis')

console.log('--- Ohne vollständigen Nachweis nie „in Ordnung"')
{ const V = { '+3V3': 3.3, '+5V': 5, '+12V': 12, '+24V': 24 }, coil: P = ['L1', '47uH', L, '1:SW 2:AUS'], free: P = ['D1', 'SS34', 'D_SMA', '1/K:SW 2/A:GND'], hi = (g: string): P => ['Q1', 'IRF9540N', T220, `1/G:${g} 2/D:SW 3/S:+24V`]
  const told = (o: Out, re: RegExp, m: string) => ok([...o.loud, ...o.open].some(h => re.test(h)), `Befund oder offen, ${m}: ${([...o.loud, ...o.open].find(h => re.test(h)) ?? 'nichts').slice(0, 170)}`)
  for (const pin of ['PGATE', 'VSW', 'CSOUT', 'ENOUT', 'VGATE']) dark(run(driveRules, [['U2', 'XYZ25085', 'SOIC-8', `1/VIN:+24V 2/GND:GND 5/${pin}:G`], ['R1', '10k', R, '1:G 2:+24V'], hi('G'), coil, free], V), /^Pegel am Gate/, `unbekannter Regler treibt über ${pin}`)
  dark(run(driveRules, [['MOD1', 'PWM-Modul', 'Module:XY', '1/PWM:G 2/GND:GND 3/VCC:+12V'], ['R1', '10k', R, '1:G 2:GND'], FET('Q1', 'G', 'SW', 'GND'), ['L1', '47uH', L, '1:+12V 2:SW']], V), /^Pegel am Gate/, 'Modul am Gate')
  found(run(driveRules, [['R2', '10k', R, '1:G 2:+12V'], ['SW1', 'Taster', 'SW', '1:G 2:GND'], FET('Q1', 'G', 'D', 'GND'), ['L1', '47uH', L, '1:+12V 2:D']], V), /^(error|warn) gate-rest .*Q1/, 'nur ein Pull-up am Gate, Spule liegt dauernd an')
  const pn = (top: string): P[] => [['U1', 'STM32G431CBU6', 'QFN-48', '1/VDD:+3V3 2/VSS:GND 29/PA8:A 30/PA9:B'], ['R1', '10k', R, '1:A 2:+3V3'], ['R2', '10k', R, '1:B 2:+3V3'], ['Q3', '2N7002', SOT, '1/G:A 2/S:GND 3/D:GP'], ['R3', '1k', R, `1:GP 2:${top}`], ['Q1', 'IRF9540N', T220, `1/G:GP 2/D:M 3/S:${top}`], FET('Q2', 'B', 'M', 'SRC'), ['RS1', '0.05', 'R_2512', '1:SRC 2:GND'], ['J2', 'Motor', 'TB', '1:M 2:M2']]
  found(run(driveRules, pn('+24V'), V), /^error gate-rest .*Q1 und Q2|^error gate-rest .*Q2 und Q1/, 'P oben, N unten hinter einem Messwiderstand, im Reset beide an'); told(run(driveRules, pn('$1N88'), V), /gate-rest|^Pegel am Gate/, 'dieselbe Brücke an einer Versorgung ohne bekannte Spannung')
  told(run(driveRules, [['U1', 'SG3525A', 'SOIC-16', '11/OUTPUTA:PA 14/OUTPUTB:PB 12/GND:GND 15/VCC:+12V'], ['U2', 'UCC27523', 'SOIC-8', '2/INA:PA 4/INB:PB 3/GND:GND 6/VDD:+12V 7/OUTA:G1 5/OUTB:G2'], ['Q1', 'IRF7341', 'SOIC-8', '1/S1:GND 2/G1:G1 3/S2:GND 4/G2:G2 5/D2:D2 7/D1:D1'], ['T1', 'Übertrager', 'Trafo', '1:D1 2:+12V 3:D2 4:S1 5:S2']], V), /gate-rest .*Q1/, 'zwei Transistoren in einem Gehäuse, beide an')

  const hb = (ex: P[]): P[] => [['U1', 'IR2104', 'SOIC-8', '1/VCC:+12V 2/IN:PWM 4/COM:GND 5/LO:LO 6/VS:M 7/HO:HO 8/VB:VB'], ['R1', '47', R, '1:HO 2:G1'], ['R2', '47', R, '1:LO 2:G2'], FET('Q1', 'G1', '+24V', 'M'), FET('Q2', 'G2', 'M', 'GND'), ['L1', '10uH', L, '1:M 2:AUS'], ...ex], Q = { Q1: 'C900001', Q2: 'C900001' }
  dark(run(timing, hb([['Q3', 'MMBT3906', SOT, '1/B:HO 2/E:G1 3/C:M'], ['Q4', 'MMBT3906', SOT, '1/B:LO 2/E:G2 3/C:GND']]), V, Q), /^Schaltzeit/, 'PNP entlädt das Gate: Die Rechnung mit 47 Ω gilt nicht, ein Befund wäre falsch')
  dark(run(timing, hb([['D1', '1N4148W', 'SOD-123', '1:HO 2:G1'], ['D2', '1N4148W', 'SOD-123', '1:LO 2:G2']]), V, Q), /^Schaltzeit/, 'Diode am Gate ohne Polangabe')
  told(run(pairRules, hb([['C1', '100nF', C, '1:VB 2:HO']]), V, Q), /bootstrap|Bootstrap/i, 'Bootstrap-Kondensator an HO statt am Schaltausgang')

  told(run(tripCurrent, [['U1', 'A4988', 'QFN-28', '23/SENSE1:SE 24/OUT1A:A1 21/OUT1B:B1 28/VBB1:+12V 5/GND:GND 17/REF:VR'], ['RS1', '0.33', 'R_1206', '1:SE 2:GND']], V), /^Stromgrenze/, '0,33 Ω am Schrittmotortreiber')
  told(run(tripCurrent, [['U1', 'TMC2209', 'QFN-28', '23/BRA:SE 24/OA1:A1 21/OA2:B1 28/VS:+12V 5/GND:GND'], ['RS1', '0.2', 'R_1206', '1:SE 2:GND']], V), /^Stromgrenze/, '0,2 Ω am Fußpunkt BRA')
  told(run(tripCurrent, [['RS1', '0.22', 'R_2512', '1:SH 2:GND'], ['J1', 'Klemme', 'TB', '1:+12V 2:SH'], ['R5', '1k', R, '1:SH 2:P'], ['U2', 'LM393', 'SOIC-8', '1/OUT1:AUS 2/IN1-:REF 3/IN1+:P 4/GND:GND 8/VCC:+5V'], ['R1', '10k', R, '1:+5V 2:REF'], ['R2', '1k', R, '1:REF 2:GND']], V), /shunt|trip|Stromgrenze/, '0,22 Ω hinter einer Klemme')

  const xt = (ref: string, lib: string): P[] => [['U1', 'STM32F411CEU6', 'QFN-48', '5/PF0:X1 6/PF1:X2 1/VDD:+3V3 2/VSS:GND'], [ref, '8MHz 800Ω 12pF', lib, '1/OSC1:X1 2/OSC2:X2'], ['C1', '16pF', C4, '1:X1 2:GND'], ['C2', '16pF', C4, '1:X2 2:GND']]
  for (const [ref, lib] of [['Y1', 'EasyEDA:OSC-TH_L10.0-W4.5-P5.00'], ['Y1', 'EasyEDA:OSC-SMD_4P-L3.2-W2.5-BL'], ['XT1', 'HC-49'], ['CR1', 'Crystal_3225']]) told(run(crystalStart, xt(ref, lib), V), /xtal|crystal|quartz|Anschwingen/, `800-Ω-Quarz als ${ref}, Bauform ${lib}`)

  told(run(rfPath, [['U1', 'SX1262', 'QFN-24', '1/TXRF:PA 20/VDD:+3V3 3/GND:GND'], ['L2', '47nH', L4, '1:PA 2:ANT'], ['J1', 'U.FL', 'U.FL', '1/SIG:ANT 2/GND:GND']], V), /rf-|^HF-Weg/, '47 nH an einem HF-Anschluss mit fremdem Namen')
  const od = (v: string, pin: string, ex: P[] = []): P[] => [['U1', v, 'QFN-16', `1/${pin}:NF 2/GND:GND 3/VIN:+12V`], ['U2', 'SN74LVC1G08', 'SOT-23-5', '1/A:NF 2/B:EIN 3/GND:GND 5/VCC:+3V3 4/Y:AUS'], ...ex]
  for (const [v, pin] of [['SN74LVC07A', '1Y'], ['TP4056', 'STAT'], ['MCP121', 'RESET']]) told(run(pairRules, od(v, pin), V), /pull|Pull-up/i, `${v} ${pin} ohne Pull-up`)
  dark(run(pairRules, od('DRV8871', 'nFAULT', [['R1', '10k', R, '1:NF 2:+12V']]), V), /12 V/, 'Pull-up nach 12 V an einem 3,3-V-Eingang') }

forgetCatalog()
if (failed) { console.error(`\n${failed} Prüfungen fehlgeschlagen`); process.exit(1) }
console.log('\nalle Prüfungen bestanden')
