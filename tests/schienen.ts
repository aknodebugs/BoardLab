// Negative Schienen und eingetragene Spannungen: Der Eintrag geht dem Netznamen vor, auch an VSS; ± Schienen erzeugen keine falschen Meldungen.
//   npx tsx tests/schienen.ts
import { setNetVoltageTool } from '../src/core/design/netVolts'
import type { Board } from '../src/core/model'
import { designReview } from '../src/core/review/review'
import { netIndex, netVoltages } from '../src/core/review/voltages'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const v = (b: Board, n: string) => netVoltages(b).get(netIndex(b, n))?.v
const near = (a: number | undefined, x: number, d = 0.05) => a !== undefined && Math.abs(a - x) <= d
const set = (b: Board, net: string, volts: number) => setNetVoltageTool(b, { net, volts }).board
const bad = (b: Board, rule: RegExp) => designReview(b).filter(f => (f.severity === 'error' || f.severity === 'warn') && rule.test(f.rule)).map(f => `${f.rule} ${f.title}`)
const throws = (f: () => unknown) => { try { f(); return false } catch { return true } }
const J: P = ['J1', 'Klemme', 'TerminalBlock', '1:VP 2:GND 3:VN'], E = 'Capacitor_SMD:CP_Elec_10x10', C = 'Capacitor_SMD:C_0805_2012Metric', R = 'Resistor_SMD:R_0805_2012Metric'

console.log('Eintrag vor Name')
{
  const b = schaltung([J, ['U1', 'Treiber', 'SOIC-8', '1/VDD:VP 2/GND:GND 3/VSS:VSS 4/IN:X'], ['C1', '10u 25V', C, '1:VSS 2:GND']])
  ok(v(b, 'VSS') === 0, 'VSS ohne Eintrag: Masse, wie bisher')
  ok(near(v(set(b, 'VSS', -5.6), 'VSS'), -5.6), 'VSS mit Eintrag −5,6 V: gilt')
  ok(throws(() => set(b, 'GND', 3)), 'GND bleibt 0 V, ein anderer Wert wird abgelehnt')
  const n = schaltung([['J1', 'Klemme', 'TB', '1:PHASE_X 2:N'], ['R1', '10k', R, '1:PHASE_X 2:N']])
  ok(v(set(n, 'N', 0), 'N') === 0, '0 V an einem Bezugsleiter, der nicht GND heißt')
  const p = schaltung([J, ['C1', '10u 25V', C, '1:+5V 2:GND']])
  ok(v(set(p, '+5V', 12), '+5V') === 12, 'Eintrag 12 V schlägt den Namen +5V')
}
console.log('Negative Schienen am Namen und aus der Schaltung')
{
  const pair = (cap: string) => schaltung([['C1', `${cap} 25V`, C, '1:P12 2:GND'], ['C2', `${cap} 25V`, C, '1:N12 2:GND'], ['U1', 'TL072', 'SOIC-8', '1:A 2:B 3:D 4/V-:N12 5:E 6:F 7:G 8/V+:P12']])
  ok(v(pair('1u'), 'N12') === -12 && v(pair('1u'), 'P12') === 12, 'P12 und N12 mit Stützkondensatoren: ±12 V')
  ok(v(pair('100p'), 'N12') === undefined, 'dieselben Namen ohne Stützkondensator: kein Wert (Pinnamen eines FPGA)')
  ok(v(schaltung([['C2', '1u 25V', C, '1:N12 2:GND']]), 'N12') === undefined, 'N12 ohne P12: kein Wert')
  const z = (k: string, a: string) => schaltung([J, ['D1', 'BZT52C5V6', 'SOD-123', `1/K:${k} 2/A:${a}`], ['R1', '1k', R, '1:VSS 2:VN'], ['C1', '10u 25V', C, '1:VSS 2:GND']])
  ok(near(v(z('GND', 'VSS'), 'VSS'), -5.6, 0.3), 'VSS neben GND, Z-Diode 5,6 V dazwischen: −5,6 V')
  ok(v(z('VSS', 'GND'), 'VSS') === 0, 'Z-Diode anders herum: VSS bleibt Masse')
  const f = set(schaltung([J, ['D1', 'BZT52C12', 'SOD-123', '1/K:GND 2/A:HILF'], ['R1', '10k', R, '1:HILF 2:VN'], ['U1', 'X', 'SOIC-8', '1/IN:HILF 2/GND:GND']]), 'VN', -37)
  ok(near(v(f, 'HILF'), -12, 0.6), 'Z-Diode nach Masse an der negativen Schiene begrenzt auf −12 V')
}
console.log('Keine falschen Meldungen an ± Schienen')
{
  const el = (plus: string, minus: string): P => ['C3', '1000u 50V', E, `1:${plus} 2:${minus}`]
  const b = (x: P) => schaltung([J, x, ['C1', '1000u 50V', E, '1:VP 2:GND']])
  ok(!bad(b(el('GND', 'VN')), /polarity/).length, 'Elko mit Plus an GND und Minus an VN: nicht verpolt')
  ok(bad(b(el('GND', 'VP')), /polarity/).length === 1, 'Elko mit Plus an GND und Minus an VP: verpolt')
  ok(bad(set(b(el('VN', 'GND')), 'VN', -30), /polarity/).length === 1, 'Elko mit Plus an −30 V: verpolt')
  const d = (k: string, a: string) => schaltung([J, ['D1', 'BZT52C12', 'Diode_SMD:D_SOD-123', `1/K:${k} 2/A:${a}`], ['R1', '10k', R, '1:Z 2:VN']])
  ok(!bad(d('GND', 'Z'), /diode/).length, 'Z-Diode mit Kathode an GND neben VN: nicht verkehrt')
  ok(bad(schaltung([['J1', 'Klemme', 'TB', '1:VIN 2:GND'], ['D1', 'BZT52C12', 'Diode_SMD:D_SOD-123', '1/K:GND 2/A:VIN']]), /diode/).length === 1, 'dieselbe Diode ohne negative Schiene: verkehrt')
}
console.log('Einstellbarer Linearregler gegen eine negative Schiene')
{
  const b = (foot: string) => schaltung([J, ['U1', 'LM317', 'TO-263', '1/ADJ:ADJ 2/OUT:VCCB 3/IN:VH'], ['R1', '240', R, '1:VCCB 2:ADJ'], ['R2', '2.4k', R, `1:ADJ 2:${foot}`], ['C1', '10u 50V', C, `1:VCCB 2:${foot}`], ['C2', '10u 50V', C, `1:VH 2:${foot}`], ['R3', '1k', R, '1:VP 2:VH'],
    ...Array.from({ length: 9 }, (_, i): P => [`R${10 + i}`, '100k', R, `1:${foot} 2:${i % 2 ? 'VCCB' : 'GND'}`])])
  const m = set(set(b('VN'), 'VP', 37), 'VN', -37)
  ok(near(v(m, 'VCCB'), -23.2, 0.4), `Ausgang 13,8 V über −37 V, also −23,2 V (${v(m, 'VCCB')})`)
  ok(!bad(m, /derate-keramik|resistor-power|reg-caps/).length, `keine Folgefehler (${bad(m, /derate-keramik|resistor-power|reg-caps/).join('; ')})`)
  ok(near(v(b('GND'), 'VCCB'), 13.8, 0.3), 'gegen GND unverändert 13,8 V')
  ok(v(b('VN'), 'VCCB') === undefined, 'Fuß an einer Schiene unbekannter Spannung: kein Wert statt eines falschen')
}
console.log(failed ? `\n${failed} FEHLER` : '\nSchienen: alles in Ordnung'); process.exit(failed ? 1 : 0)
