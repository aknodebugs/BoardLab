// Schwellen mit Toleranz (review/thresholds.ts): Reglerausgang aus dem Teiler, Freigabe-Teiler, Komparator, Z-Diode. Je Regel ein Fund und ein knapper Fall ohne.
//   npx tsx tests/schwellen.ts
import { setNetVoltageTool } from '../src/core/design/netVolts'
import type { Board } from '../src/core/model'
import { designReview } from '../src/core/review/review'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const R = 'Resistor_SMD:R_0603_1608Metric', C = 'Capacitor_SMD:C_0805_2012Metric', J = (net: string): P => ['J1', 'Klemme', 'TerminalBlock', `1:${net} 2:GND`]
const of = (b: Board, rule: string) => designReview(b).find(f => f.rule === rule)
const offen = (b: Board, re: RegExp) => designReview(b).some(f => f.rule === 'review-offen' && re.test(f.detail))
const is = (b: Board, rule: string, want: string | undefined, m: string) => { const f = of(b, rule); ok(f?.severity === want, `${m} → ${f ? `${f.severity}: ${f.title}` : 'still'}`) }

console.log('Reglerausgang aus dem Teiler gegen den Verbraucher')
{
  // Referenz 0,581 bis 0,611 V, STM32 höchstens 3,6 V
  const b = (top: string, chip = 'TPS54202DDCR', rail = 'VLOGIK'): Board => schaltung([J('+12V'), ['U1', chip, 'SOT-23-6', '1/GND:GND 2/SW:SW 3/VIN:+12V 4/FB:FB 5/EN:+12V 6/BOOT:BST'], ['L1', '10uH', 'L', `1:SW 2:${rail}`], ['C1', '22uF 10V', C, `1:${rail} 2:GND`],
    ['R1', top, R, `1:${rail} 2:FB`], ['R2', '10k', R, '1:FB 2:GND'], ['U2', 'STM32G030K6T6', 'LQFP-32', `4/VDD:${rail} 5/VSS:GND 7/PA0:X`]])
  is(b('45.3k'), 'fb-range', undefined, '3,30 V nominal, höchstens 3,43 V')
  is(b('49.9k'), 'fb-range', 'warn', '3,57 V nominal, bis 3,72 V an 3,6 V'); is(b('47.5k'), 'fb-range', undefined, '3,43 V, bis 3,57 V: knapp darunter')
  is(b('68k'), 'fb-range', 'error', '4,65 V: schon der Nennwert ist zu hoch'); is(b('48.7k'), 'fb-range', 'info', 'bis 3,65 V: unter 3 % darüber nur ein Hinweis')
  ok(offen(b('68k', 'XYZ1234'), /Referenzspannung von XYZ1234/) && !of(b('68k', 'XYZ1234'), 'fb-range'), 'unbekannter Regler: nicht geprüft, mit Grund')
}
console.log('Teiler am Freigabe-Eingang')
{
  const b = (top: string, volts: string, v?: [number, number, number]): Board => { const x = schaltung([J(volts), ['U1', 'TPS54202DDCR', 'SOT-23-6', `1/GND:GND 2/SW:SW 3/VIN:${volts} 4/FB:FB 5/EN:EN 6/BOOT:BST`], ['L1', '10uH', 'L', '1:SW 2:+3V3'], ['R1', '45.3k', R, '1:+3V3 2:FB'], ['R2', '10k', R, '1:FB 2:GND'], ['R3', top, R, `1:${volts} 2:EN`], ['R4', '10k', R, '1:EN 2:GND']])
    return v ? setNetVoltageTool(x, { net: volts, min: v[0], volts: v[1], max: v[2] }).board : x }
  is(b('68k', '+12V'), 'enable-divider', undefined, 'Start ab 9,4 V an 12 V'); is(b('100k', '+12V'), 'enable-divider', 'error', 'Start ab 13,3 V an 12 V: nie')
  is(b('68k', '+12V', [9, 12, 16]), 'enable-divider', 'warn', 'Start bis 10,2 V, Versorgung ab 9 V'); is(b('68k', '+12V', [10.5, 12, 16]), 'enable-divider', undefined, 'Versorgung ab 10,5 V: knapp darüber')
  ok(offen(b('68k', 'VX'), /Spannung an VX nicht bekannt/), 'Versorgung unbekannt: nicht geprüft')
}
console.log('Ansprechschwelle eines Komparators')
{
  const b = (top: string, cap: string, ref = '+5V', bus = '+24V'): Board => schaltung([J(bus), ['J2', 'Klemme', 'TB', '1:+5V 2:GND'], ['U1', 'LM393', 'SOIC-8', '1/OUT1:AUS 2/IN1-:MESS 3/IN1+:REF 4/GND:GND 5/IN2+:GND 6/IN2-:+5V 7/OUT2: 8/VCC:+5V'], ['R1', top, R, `1:${bus} 2:MESS`], ['R2', '10k', R, '1:MESS 2:GND'],
    ['R3', '10k', R, `1:${ref} 2:REF`], ['R4', '10k', R, '1:REF 2:GND'], ['C1', cap, 'Capacitor_SMD:CP_Elec_10x10', `1:${bus} 2:GND`]])
  is(b('110k', '470u 35V'), 'trip-level', undefined, 'Schwelle 30 V, Elko 35 V, Betrieb 24 V'); is(b('150k', '470u 35V'), 'trip-level', 'warn', 'Schwelle 40 V über den 35 V des Elkos')
  is(b('86.6k', '470u 35V'), 'trip-level', 'warn', 'Schwelle 24,2 V an der Betriebsspannung'); is(b('150k', '470u 50V'), 'trip-level', undefined, 'mit 50-V-Elko: still')
  is(b('150k', '470u 35V', '+24V'), 'trip-level', undefined, 'beide Seiten aus derselben Schiene: keine Schwelle'); ok(offen(b('150k', '470u 35V', 'VQ'), /Vergleichsspannung an REF nicht bekannt/), 'Vergleichsspannung unbekannt: nicht geprüft')
  is(b('150k', '470u 35V', '+5V', 'BUS'), 'trip-level', 'warn', 'Schiene unbekannt, Schwelle trotzdem über dem Grenzwert')
}
console.log('Z-Diode: Grenzwert dahinter und eigene Leistung')
{
  const g = (z: string, q = 'AO3400A'): Board => schaltung([J('+24V'), ['Q1', q, 'Package_TO_SOT_SMD:SOT-23', '1/G:G 2/S:GND 3/D:OUT'], ['D1', z, 'Diode_SMD:D_SOD-123', '1/K:G 2/A:GND'], ['R1', '100k', R, '1:+24V 2:G'], ['R2', '1k', R, '1:OUT 2:+24V']])
  is(g('BZT52C10'), 'zener-clamp', undefined, '10 V ± 5 % an ±12 V Gate-Grenze'); is(g('BZT52C15'), 'zener-clamp', 'warn', '15 V an ±12 V'); is(g('BZT52C12'), 'zener-clamp', 'warn', '12 V ± 5 % = 12,6 V'); is(g('BZT52B12'), 'zener-clamp', 'info', 'B-Typ: 12,24 V, nur ein Hinweis')
  const p = (r: string, rail: string, k: string, a: string): Board => schaltung([J(rail), ['D1', 'BZT52C12', 'Diode_SMD:D_SOD-123', `1/K:${k} 2/A:${a}`], ['R1', r, 'Resistor_SMD:R_2512_6332Metric', `1:${rail} 2:HILF`], ['C1', '10u 50V', C, '1:HILF 2:GND'], ['Q1', 'BCP56', 'SOT-223', '1/B:HILF 2/C:+24V 3/E:X']])
  is(p('1k', '+36V', 'HILF', 'GND'), 'zener-power', undefined, '24 mA · 12 V = 0,29 W'); is(p('470', '+36V', 'HILF', 'GND'), 'zener-power', 'warn', '51 mA · 12 V = 0,61 W')
  is(p('470', '-36V', 'GND', 'HILF'), 'zener-power', 'warn', 'dasselbe an der negativen Schiene')
}
console.log(failed ? `\n${failed} FEHLER` : '\nSchwellen: alles in Ordnung'); process.exit(failed ? 1 : 0)
