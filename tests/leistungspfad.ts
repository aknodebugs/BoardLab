// Leistungspfad und Ausgänge (review/stageRules.ts, wiring.ts, physics.ts): Dämpfungsglied, Bootstrap-Diode, Ladungspumpe, Schalter in der Versorgung,
// Ausgang an Ausgang, Netzsicherung, wirksame Kapazität. Je Regel ein Fund und ein knapper Fall ohne.   npx tsx tests/leistungspfad.ts
import { setNetVoltageTool } from '../src/core/design/netVolts'
import type { Board } from '../src/core/model'
import { designReview } from '../src/core/review/review'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const R = 'Resistor_SMD:R_0805_2012Metric', C = 'Capacitor_SMD:C_0805_2012Metric', SOT = 'Package_TO_SOT_SMD:SOT-23', J = (net: string): P => ['J1', 'Klemme', 'TerminalBlock', `1:${net} 2:GND`]
const alle = (b: Board, rule: string) => designReview(b).filter(f => f.rule === rule)
const offen = (b: Board, re: RegExp) => designReview(b).some(f => f.rule === 'review-offen' && re.test(f.detail))
const is = (b: Board, rule: string, want: string | undefined, m: string) => { const f = alle(b, rule)[0]; ok(f?.severity === want, `${m} → ${f ? `${f.severity}: ${f.title}` : 'still'}`) }
const FET = (ref: string, g: string, d: string, s: string, v = 'AO3400A'): P => [ref, v, SOT, `1/G:${g} 2/S:${s} 3/D:${d}`]
const half = (bus: string): P[] => [J(bus), FET('Q1', 'GH', bus, 'MITTE'), FET('Q2', 'GL', 'MITTE', 'GND'), ['U1', 'Treiber', 'SOIC-8', '1/VCC:+12V 2/GND:GND 3/HO:GH 4/LO:GL 5/VS:MITTE 6/VB:VB'], ['J3', 'Klemme', 'TB', '1:+12V 2:GND']]

console.log('Dämpfungsglied am Schaltknoten')
{
  const b = (c: string, bus = '+48V', r: P[] = [['R1', '10', R, '1:MITTE 2:SN']]) => schaltung([...half(bus), ...r, ['C1', c, C, '1:SN 2:GND']])
  is(b('4.7nF 100V'), 'snubber-power', undefined, '4,7 nF an 48 V: 108 mW bei 10 kHz im 0805'); is(b('10nF 100V'), 'snubber-power', 'warn', '10 nF: 230 mW, 125 mW erlaubt')
  is(b('10nF 100V', '+48V', [['R1', '20', R, '1:MITTE 2:SN'], ['R2', '20', R, '1:MITTE 2:SN']]), 'snubber-power', undefined, 'zwei parallel: je 115 mW')
  ok(offen(b('1nF 100V'), /Verlust im Dämpfungsglied – Schaltfrequenz nicht bekannt/), 'reicht bei 10 kHz: Frequenz als offene Angabe genannt'); ok(offen(b('10nF 100V', 'BUS'), /Verlust im Dämpfungsglied – Spannung/), 'Spannung unbekannt: nicht geprüft')
}
console.log('Bootstrap-Diode')
{
  const b = (d: string, bus: string) => schaltung([...half(bus), ['D1', d, 'Diode_SMD:D_SMA', '1/K:VB 2/A:+12V'], ['C1', '1uF 25V', C, '1:VB 2:MITTE']])
  is(b('SS14', '+24V'), 'boot-diode', undefined, '40-V-Diode an 24 V'); is(b('SS14', '+36V'), 'boot-diode', 'warn', '36 V: unter 20 % Reserve'); is(b('SS14', '+48V'), 'boot-diode', 'error', '48 V an der 40-V-Diode')
  ok(offen(b('XY1', '+48V'), /Sperrspannung des Typs nicht bekannt/), 'unbekannter Typ: nicht geprüft')
  let s = schaltung([J('VP'), ['J3', 'Klemme', 'TB', '1:VN 2:VC'], FET('Q1', 'GH', 'VP', 'MITTE'), FET('Q2', 'GL', 'MITTE', 'VN'), ['D1', 'SS16', 'Diode_SMD:D_SMA', '1/K:VB 2/A:VC'], ['C1', '1uF 25V', C, '1:VB 2:MITTE']])
  for (const [n, v] of [['VP', 35], ['VN', -35], ['VC', -23]] as const) s = setNetVoltageTool(s, { net: n, volts: v }).board
  is(s, 'boot-diode', 'error', '±35 V: 70 V an der 60-V-Diode, obwohl kein Netz über 35 V führt')
}
console.log('Umladekondensator der Ladungspumpe')
{
  const b = (c: string, vm = '+24V') => schaltung([J(vm), ['U1', 'Treiber', 'QFN', `1/CPL:CPL 2/CPH:CPH 3/VM:${vm} 4/GND:GND 5/VCP:VCP`], ['C1', c, C, '1:CPL 2:CPH'], ['C2', '1uF 16V', C, `1:VCP 2:${vm}`]])
  is(b('47nF 50V'), 'pump-cap', undefined, '50 V an 24 V'); is(b('47nF 25V'), 'pump-cap', undefined, '25 V: knapp genug'); is(b('47nF 16V'), 'pump-cap', 'error', '16 V an 24 V')
  ok(offen(b('47nF'), /Umladekondensator – Nennspannung fehlt/) && offen(b('47nF 16V', 'VMOT'), /Umladekondensator – Versorgung/), 'fehlt eine Angabe: nicht geprüft')
}
console.log('Schalter in der Versorgung')
{
  const G: P[] = [['R9', '100k', R, '1:G 2:GND'], ['U9', 'STM32G030K6', 'LQFP-32', '1/VDD:+3V3 2/VSS:GND 3/PA0:G'], ['U8', 'Verbraucher', 'SOIC-8', '1/VCC:LAST 2/GND:GND']]
  const n = (d: string, s: string, more: P[] = []) => schaltung([J('+12V'), ...G, FET('Q1', 'G', d, s), ...more])
  is(n('+12V', 'LAST'), 'fet-direction', undefined, 'N-Kanal, Drain an der Quelle'); is(n('LAST', '+12V'), 'fet-direction', 'warn', 'N-Kanal verkehrt: Body-Diode überbrückt')
  is(n('MITTE', '+12V', [FET('Q2', 'G', 'MITTE', 'LAST')]), 'fet-direction', undefined, 'zwei gegensinnig: Rückstromsperre')
  is(schaltung([J('+12V'), FET('Q1', 'G', 'LAST', '+12V'), ['U9', 'LM74700', 'SOT-23-6', '1/VCAP:VC 2/GND:GND 3/EN:+12V 4/CATHODE:LAST 5/GATE:G 6/ANODE:+12V'], G[2]]), 'fet-direction', undefined, 'ideale Diode: Source gehört an den Eingang')
  const p = (d: string, s: string) => schaltung([J('+12V'), ...G, FET('Q1', 'G', d, s, 'AO3401A')])
  is(p('LAST', '+12V'), 'fet-direction', undefined, 'P-Kanal, Source an der Quelle'); is(p('+12V', 'LAST'), 'fet-direction', 'warn', 'P-Kanal verkehrt')
}
console.log('Ausgang an Ausgang')
{
  const g = (ref: string, typ: string, y: string): P => [ref, typ, 'SOT-23-5', `1/A:A${ref} 2/B:B${ref} 3/GND:GND 4/Y:${y} 5/VCC:+5V`]
  is(schaltung([J('+5V'), g('U1', '74LVC1G08', 'X'), g('U2', '74LVC1G08', 'X')]), 'output-conflict', 'error', 'zwei Gatter treiben X'); is(schaltung([J('+5V'), g('U1', '74LVC1G08', 'X'), g('U2', '74LVC1G08', 'Y')]), 'output-conflict', undefined, 'getrennte Netze')
  is(schaltung([J('+5V'), g('U1', '74LVC1G38', 'X'), g('U2', '74LVC1G38', 'X')]), 'output-conflict', undefined, 'offener Drain'); is(schaltung([J('+5V'), g('U1', '74LVC1G125', 'X'), g('U2', '74LVC1G125', 'X')]), 'output-conflict', undefined, 'abschaltbare Treiber')
  const o = (b2: string) => schaltung([J('+12V'), ['U1', 'LM358', 'SOIC-8', `1/OUTA:A 2/INA-:A 3/INA+:I 4/V-:GND 5/INB+:${b2} 6/INB-:A 7/OUTB:A 8/V+:+12V`]])
  is(o('K'), 'output-conflict', 'error', 'zwei Verstärker eines Bausteins mit verschiedenen Eingängen'); is(o('I'), 'output-conflict', undefined, 'dieselben Eingänge: parallel gewollt')
  is(schaltung([J('+5V'), g('U1', '74LVC1G08', 'X'), ['U3', 'Unbekannt', 'SOIC-8', '1/DOUT:X 2/GND:GND']]), 'output-conflict', undefined, 'zweiter Baustein nicht eindeutig: still')
}
console.log('Netzspannung: Sicherung und Widerstandskette durch einen Wandler')
{
  const N = (fuse: boolean) => schaltung([['J1', '230VAC', 'TB', '1:AC_L 2:AC_N'], ...(fuse ? [['F1', 'T1A 250V', 'Fuse', '1:AC_L 2:AC_LF'] as P] : []), ['PS1', 'IRM-05-5', 'PSU', `1/ACL:${fuse ? 'AC_LF' : 'AC_L'} 2/ACN:AC_N 3/-VO:GND 4/+VO:+5V`]])
  is(N(true), 'mains-fuse', undefined, 'Sicherung vor dem Netzteil'); is(N(false), 'mains-fuse', 'warn', 'Netzteil direkt an der Klemme')
  const T = (r: number) => schaltung([['J1', '230VAC', 'TB', '1:AC_L 2:AC_N'], ...Array.from({ length: r }, (_, i): P => [`R${i + 1}`, `${200 / r}k`, R, `1:${i ? `K${i}` : 'AC_L'} 2:K${i + 1}`]), ['T1', 'Spannungswandler', 'T', `1/P1:AC_N 2/P2:K${r} 3/S1:A 4/S2:B`]])
  is(T(1), 'derate-rvolt', 'error', 'ein 0805 vor dem Wandler an 230 V'); is(T(4), 'derate-rvolt', undefined, 'vier in Reihe: je 63 V')
}
console.log('Wirksame Kapazität gegen den Bedarf des Reglers')
{
  const b = (out: string, lib = C, more: P[] = [], u = 'AMS1117-5.0') => schaltung([J('+12V'), ['U1', u, 'SOT-223', '1/GND:GND 2/VO:+5V 3/VI:+12V'], ['C1', '100uF 25V', 'Capacitor_SMD:CP_Elec_6.3x7.7', '1:+12V 2:GND'], ['C2', out, lib, '1:+5V 2:GND'], ...more])
  is(b('10uF 10V X5R', 'Capacitor_SMD:C_0603_1608Metric'), 'mlcc-dc-bias', 'warn', '10 µF 0603 an 5 V: weniger als die Hälfte der nötigen 10 µF wirksam')
  is(b('10uF 10V X5R', 'Capacitor_SMD:C_0603_1608Metric', [['C3', '100uF 10V', 'Capacitor_SMD:CP_Elec_6.3x7.7', '1:+5V 2:GND']]), 'mlcc-dc-bias', 'info', 'mit Elko daneben: nur ein Hinweis')
  is(b('10uF 10V X5R', 'Capacitor_SMD:C_0603_1608Metric', [], 'XYZ-5.0'), 'mlcc-dc-bias', 'info', 'Bedarf des Reglers unbekannt: Hinweis, als nicht geprüft benannt'); is(b('470nF 10V X5R', 'Capacitor_SMD:C_0402_1005Metric', [['C3', '100uF 10V', 'Capacitor_SMD:CP_Elec_6.3x7.7', '1:+5V 2:GND']]), 'mlcc-dc-bias', undefined, 'unter 1 µF: still')
}
console.log(failed ? `\n${failed} FEHLER` : '\nLeistungspfad: alles in Ordnung'); process.exit(failed ? 1 : 0)
