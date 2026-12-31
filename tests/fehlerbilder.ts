// Fehlerbilder aus echten Platinen, klein nachgebaut: je Fall die heile und die fehlerhafte Schaltung. Gezählt wird, was die Entwurfsprüfung von selbst
// findet; die heile Fassung darf bei derselben Regel nicht warnen. Was sie noch nicht findet, steht als Lücke da und wird ebenso gezählt: Findet sie es
// später, schlägt der Test an, und der Fall wandert zu den Treffern.
// Nachgebaut statt als Platinendatei, weil die Vorlagen Bibliotheksdaten und Katalogtexte Dritter enthalten.   npx tsx tests/fehlerbilder.ts
import { setNetVoltageTool } from '../src/core/design/netVolts'
import type { Board } from '../src/core/model'
import { designReview } from '../src/core/review/review'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const R = 'Resistor_SMD:R_0805_2012Metric', C = 'Capacitor_SMD:C_0805_2012Metric', EL = 'Capacitor_SMD:CP_Elec_8x10', SOT = 'Package_TO_SOT_SMD:SOT-23', L = 'Inductor_SMD:L_7.3x7.3', J = (net: string, ref = 'J1'): P => [ref, 'Klemme', 'TerminalBlock', `1:${net} 2:GND`]
type V = [string, number, number?, number?]
const mk = (parts: P[], v: V[] = [], amps: Record<string, number> = {}): Board => v.reduce((b, [net, volts, min, max]) => setNetVoltageTool(b, { net, volts, ...(min !== undefined ? { min, max } : {}) }).board, schaltung(parts, amps))
const buck = (o: { fb?: string; out?: string; en?: string; coil?: string; boot?: string } = {}): P[] => [J('+24V'), ['U1', 'TPS54202DDCR', 'SOT-23-6', '1/GND:GND 2/SW:SW 3/VIN:+24V 4/FB:FB 5/EN:EN 6/BOOT:BST'], ['L1', o.coil ?? '15uH 4A', L, '1:SW 2:3V3'], ['C1', o.boot ?? '100nF', C, '1:BST 2:SW'], ['R1', o.fb ?? '45.3k', R, '1:3V3 2:FB'], ['R2', '10k', R, '1:FB 2:GND'],
  ['R3', '510k', R, '1:+24V 2:EN'], ['R4', o.en ?? '105k', R, '1:EN 2:GND'], ['C2', o.out ?? '22uF 25V', o.out ? 'Capacitor_SMD:C_0603_1608Metric' : 'Capacitor_SMD:C_1206_3216Metric', '1:3V3 2:GND'], ['C3', o.out ?? '22uF 25V', o.out ? 'Capacitor_SMD:C_0603_1608Metric' : 'Capacitor_SMD:C_1206_3216Metric', '1:3V3 2:GND'], ['U2', 'STM32G431CBU6', 'QFN-48', '1/VDD:3V3 2/VSS:GND']]
const FET = (ref: string, g: string, d: string, s: string, v = 'AO3400A'): P => [ref, v, SOT, `1/G:${g} 2/S:${s} 3/D:${d}`]
const bridge = (bus: string, low = 'GND'): P[] => [['J1', 'Klemme', 'TB', `1:${bus} 2:GND 3:${low}`], FET('Q1', 'GH', bus, 'MITTE'), FET('Q2', 'GL', 'MITTE', low), ['U1', 'Treiber', 'SOIC-8', '1/VCC:+12V 2/GND:GND 3/HO:GH 4/LO:GL 5/VS:MITTE 6/VB:VB'], ['J3', 'Klemme', 'TB', '1:+12V 2:GND']]

const amp = (boot: string, coil: string) => mk([J('PVCC'), ['U1', 'TPA3118D2', 'HTSSOP-32', '1/PVCC:PVCC 2/GND:GND 3/OUTPL:SW 4/BSPL:BS'], ['C9', boot, C, '1:BS 2:SW'], ['L1', coil, L, '1:SW 2:SPK'], ['C1', '680nF 50V', C, '1:SPK 2:GND'], ['J2', 'Lautsprecher', 'TB', '1:SPK 2:GND']], [['PVCC', 24, 20, 25]], { SW: 2.7, SPK: 2.7 })

/** [Name, erwartete Regel oder undefined für eine bekannte Lücke, heil, fehlerhaft] */
const FAELLE: [string, string | undefined, Board, Board][] = [
  ['Elko 16 V an 24 V', 'derate-elko', mk([J('+24V'), ['C1', '100uF 50V', EL, '1:+24V 2:GND']]), mk([J('+24V'), ['C1', '100uF 16V', EL, '1:+24V 2:GND']])],
  ['Elko 35 V an der negativen Schiene mit −37 V', 'derate-elko', mk([['J1', 'Klemme', 'TB', '1:VN 2:GND'], ['C1', '100uF 63V', EL, '1/+:GND 2/-:VN']], [['VN', -37]]), mk([['J1', 'Klemme', 'TB', '1:VN 2:GND'], ['C1', '100uF 35V', EL, '1/+:GND 2/-:VN']], [['VN', -37]])],
  ['Rückführteiler stellt den Regler zu hoch', 'fb-range', mk(buck()), mk(buck({ fb: '56k' }))],
  ['Freigabeteiler: Regler läuft nicht an', 'enable-divider', mk(buck()), mk(buck({ en: '18k' }))],
  ['Ausgangskondensatoren verlieren ihre Kapazität', 'mlcc-dc-bias', ...(['Capacitor_SMD:C_1210_3225Metric', 'Capacitor_SMD:C_0603_1608Metric'].map(l => mk([J('+24V'), ['U1', 'TPS54202DDCR', 'SOT-23-6', '1/GND:GND 2/SW:SW 3/VIN:+24V 4/FB:FB 5/EN:EN 6/BOOT:BST'], ['L1', '10uH 4A', L, '1:SW 2:+5V'], ['C1', '100nF', C, '1:BST 2:SW'], ['R1', '73.2k', R, '1:+5V 2:FB'], ['R2', '10k', R, '1:FB 2:GND'], ['C2', '10uF 10V X5R', l, '1:+5V 2:GND'], ['C3', '10uF 10V X5R', l, '1:+5V 2:GND']])) as [Board, Board])],
  ['Kondensator der Ladungspumpe zu schwach', 'pump-cap', ...(['50V', '16V'].map(v => mk([J('+24V'), ['U1', 'Treiber', 'QFN', '1/CPL:CPL 2/CPH:CPH 3/VM:+24V 4/GND:GND 5/VCP:VCP'], ['C1', `47nF ${v}`, C, '1:CPL 2:CPH'], ['C2', '1uF 16V', C, '1:VCP 2:+24V']])) as [Board, Board])],
  ['Bootstrap-Diode sperrt zu wenig', 'boot-diode', ...(['US1M', '1N5819'].map(d => mk([...bridge('VP', 'VN'), ['D1', d, 'Diode_SMD:D_SMA', '1/K:VB 2/A:+12V'], ['C1', '1uF 25V', C, '1:VB 2:MITTE']], [['VP', 35], ['VN', -35]])) as [Board, Board])],
  ['Netzsicherung überbrückt', 'mains-fuse', ...(['L_F', 'L'].map(n => mk([['J1', 'Klemme 230V', 'TerminalBlock', '1:L 2:N'], ['F1', 'T1A 250V', 'Fuse', `1:L 2:${n}`], ['PS1', 'HLK-PM01', 'Converter_ACDC:HLK-PM01', `1/AC:${n} 2/AC:N 3/-Vo:GND 4/+Vo:+5V`]])) as [Board, Board])],
  ['Ein einzelner Widerstand am Netz statt vier in Reihe', 'derate-rvolt', ...([4, 1].map(n => mk([['J1', '230VAC', 'TB', '1:AC_L 2:AC_N'], ...Array.from({ length: n }, (_, i): P => [`R${i + 1}`, `${200 / n}k`, R, `1:${i ? `K${i}` : 'AC_L'} 2:K${i + 1}`]), ['T1', 'Spannungswandler', 'T', `1/P1:AC_N 2/P2:K${n} 3/S1:A 4/S2:B`]])) as [Board, Board])],
  ['CAN am Treiber vertauscht', 'pin-function', ...([['CAN_TX', 'CAN_RX'], ['CAN_RX', 'CAN_TX']].map(([d, r]) => mk([J('+3V3'), ['U1', 'STM32G431CBU6', 'QFN-48', '1/VDD:+3V3 2/VSS:GND 33/PA11:CAN_RX 34/PA12:CAN_TX'], ['U2', 'SN65HVD230', 'SOIC-8', `1/D:${d} 2/GND:GND 3/VCC:+3V3 4/R:${r} 6/CANL:CANL 7/CANH:CANH 8/RS:GND`], ['J2', 'Klemme', 'TB', '1:CANH 2:CANL']])) as [Board, Board])],
  ['Dämpfungsglied mit zu großem Kondensator', 'snubber-power', ...(['330pF', '3.3nF'].map(c => mk([J('PVCC'), ['U1', 'TPA3118D2', 'HTSSOP-32', '1/PVCC:PVCC 2/GND:GND 3/OUTPL:SW 4/BSPL:BS'], ['C9', '220nF', C, '1:BS 2:SW'], ['L1', '10uH', L, '1:SW 2:SPK'], ['R1', '18', R, '1:SW 2:SN'], ['C1', `${c} 50V`, C, '1:SN 2:GND']], [['PVCC', 24, 20, 25]])) as [Board, Board])],
  ['Logikfamilie verträgt den Pull-up nicht', 'logic-input', ...(['SN74LVC3G17', 'SN74AUP3G17'].map(t => mk([J('+5V'), J('+3V3', 'J2'), ['U1', t, 'VSSOP-8', '1/1A:EIN 4/GND:GND 8/VCC:+3V3 7/1Y:Y'], ['R1', '1k', R, '1:EIN 2:HALL'], ['R2', '10k', R, '1:HALL 2:+5V']])) as [Board, Board])],
  ['Festspannungsregler mit fremder Pinfolge', 'pinout', ...(['1/IN:+5V 2/GND:GND 3/OUT:+3V3', '1/GND:GND 2/OUT:+3V3 3/IN:+5V'].map(p => mk([J('+5V'), ['U1', 'MCP1703T-3302E/DB', 'Package_TO_SOT_SMD:SOT-223-3', p], ['C1', '10uF', C, '1:+3V3 2:GND']])) as [Board, Board])],
  ['Fühler mit falschem Widerstand am Lader', 'charge-ts', ...(['10K', '100K'].map(o => mk([J('+5V'), ['U1', 'BQ24074', 'QFN-16', '1/TS:NTC 2/BAT:VBAT 8/VSS:GND 13/IN:+5V'], ['RT1', `NTC0603/${o}F3950`, R, '1:NTC 2:GND']])) as [Board, Board])],
  ['Schalter am Zellenschutz vertauscht', 'cell-guard', ...([['OD', 'OC'], ['OC', 'OD']].map(([a, b]) => mk([['U1', 'DW01A', SOT, '1/OD:OD 2/CS:CS 3/OC:OC 5/VCC:VC 6/GND:BAT_N'], ['Q1', 'FS8205A', 'TSSOP-8', `1/D:MID 2/S1:BAT_N 4/G1:${a} 5/G2:${b} 6/S2:GND`], ['BT1', '18650', 'BatteryHolder', '1/+:VBAT 2/-:BAT_N'], ['R1', '100', R, '1:VBAT 2:VC'], ['R2', '1k', R, '1:CS 2:GND']])) as [Board, Board])],
  ['Kondensator am Reset gegen die Programmierautomatik', 'en-delay', ...(['1uF', '100uF'].map(c => mk([J('+3V3'), ['U1', 'ESP32-WROOM-32', 'RF_Module:ESP32-WROOM-32', '1/GND:GND 2/3V3:+3V3 3/EN:EN 25/IO0:BOOT'], ['R1', '10k', R, '1:EN 2:+3V3'], ['C1', c, C, '1:EN 2:GND'], ['Q1', 'MMBT3904', SOT, '1/B:DTR 2/E:RTS 3/C:EN']])) as [Board, Board])],
  ['Gleichrichter sperrt nur eine Schiene', 'rectifier-reverse', ...(['STPS30150CT', 'STPS30H60CT'].map(t => mk([['D1', t, 'TO-220', '1/A1:W1 2/K:VP 3/A2:W2'], ['D2', t, 'TO-220', '1/A1:VN 2/K:W1 3/A2:VN'], ['T1', 'Trafo', 'Trafo', '1:W1 2:GND 3:W2'], ['J1', 'Klemme', 'TB', '1:VP 2:GND 3:VN']], [['VP', 35, 27, 40], ['VN', -35, -40, -27]])) as [Board, Board])],
  ['Vorwiderstand der Z-Diode an der negativen Schiene', 'zener-feed', ...(['4.7k', '1k'].map(r => mk([['J1', 'Klemme', 'TB', '1:VN 2:GND'], ['R1', r, 'Resistor_SMD:R_1206_3216Metric', '1:VN 2:ZN'], ['D1', 'BZT52C13', 'Diode_SMD:D_SOD-123', '1/K:GND 2/A:ZN']], [['VN', -35, -40, -27]])) as [Board, Board])],
  ['Bootstrap-Kondensator des Reglers tausendfach zu klein', 'boot-cap', mk(buck()), mk(buck({ boot: '22pF' }))],
  ['Speicherdrossel des Reglers für zu wenig Strom', 'derate-isat', mk(buck(), [], { '3V3': 2 }), mk(buck({ coil: '15uH 1A' }), [], { '3V3': 2 })],
  ['Drossel am Verstärkerausgang für zu wenig Strom', 'derate-current', amp('220nF 50V', '10uH 5A'), amp('220nF 50V', '10uH 1A')],
  ['Bootstrap-Kondensator des Verstärkers tausendfach zu klein', 'boot-cap', amp('220nF 50V', '10uH 5A'), amp('22pF 50V', '10uH 5A')],
  ['Messeingänge für Plus und Minus vertauscht', 'sense-swap', ...([['SHUNT', 'GND'], ['GND', 'SHUNT']].map(([p, n]) => mk([J('+24V'), ['U1', 'DRV8323RS', 'QFN-48', `11/SPA:${p} 12/SNA:${n} 2/GND:GND 6/VM:+24V`], ['RS1', '1m', 'Resistor_SMD:R_2512_6332Metric', '1:SHUNT 2:GND']])) as [Board, Board])],
  // ---- noch nicht gefunden: Dafür fehlt eine Regel, zuständig ist bis dahin der geführte Prüfdurchgang
  ['Bürde am einzigen Stromwandler fehlt (nur Hinweis: Wandler mit Spannungsausgang haben sie eingebaut)', undefined, ...([true, false].map(b => mk([['J1', 'CT', 'TB', '1:CT1 2:BIAS'], ['U1', 'STM32G431CBU6', 'QFN-48', '1/VDD:+3V3 2/VSS:GND 8/PA0:CT1'], ...(b ? [['R1', '10', R, '1:CT1 2:BIAS'] as P] : []), ['R2', '10k', R, '1:+3V3 2:BIAS'], ['R3', '10k', R, '1:BIAS 2:GND']])) as [Board, Board])],
  ['Pull-up am Fehlerausgang fehlt (nur Hinweis: der Controller kann einen eigenen einschalten)', undefined, ...([true, false].map(b => mk([J('+3V3'), ['U1', 'DRV8323RS', 'QFN-48', '1/NFAULT:NFAULT 2/GND:GND'], ['U2', 'STM32G431CBU6', 'QFN-48', '1/VDD:+3V3 2/VSS:GND 25/PB12:NFAULT'], ...(b ? [['R1', '10k', R, '1:NFAULT 2:+3V3'] as P] : [])])) as [Board, Board])]
]

const LEVEL = { error: 2, warn: 1, info: 0, ok: 0 } as Record<string, number>, bad = (b: Board) => designReview(b).filter(f => LEVEL[f.severity] > 0)
let hits = 0, gaps = 0, noise = 0
for (const [name, rule, fine, broken] of FAELLE) {
  const a = bad(fine), b = bad(broken), fresh = b.filter(f => !a.some(x => x.rule === f.rule && x.title === f.title))
  if (rule) { const hit = b.find(f => f.rule === rule); if (hit) hits++; const same = a.filter(f => f.rule === rule); noise += same.length; ok(hit && !same.length, `${name}: ${hit ? hit.title : `nicht gefunden (${rule}); stattdessen ${fresh.map(f => f.rule).join() || 'nichts'}`}${same.length ? ' – auch an der heilen Schaltung' : ''}`) }
  else { gaps++; ok(!fresh.length, `Lücke, ${name}: ${fresh.length ? `wird jetzt gefunden (${fresh.map(f => f.rule).join()}), Fall zu den Treffern nehmen` : 'noch nicht gefunden'}`) }
}
const HITS = 23, NOISE = 0
ok(hits >= HITS && noise <= NOISE, `${hits} von ${FAELLE.length} Fehlerbildern gefunden, ${gaps} bekannte Lücken, ${noise} Fehlalarme an den heilen Schaltungen`)
if (failed) { console.error(`\n${failed} Prüfungen fehlgeschlagen`); process.exit(1) }
console.log('\nalle Prüfungen bestanden')
