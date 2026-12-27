// Klemme am Ausgang eines Reglers: Sie speist nach außen, ein fehlender Verpolschutz dort ist kein Mangel. Dazu ULN2003 mit „E" als Masse und die
// Grenzen der Zusatzregeln (wann nichts behauptet wird).  npx tsx tests/reglerAusgang.ts
// Sollwerte: Pinbelegung, 1,8 bis 5,5 V, 2 A und 500 mV an FB aus TI TPS63020/21 (SLVS916I); 0,5 V · (1 + 56/10) = 3,3 V
import './fixtures/heim'
import { placeMetrics } from '../src/core/quality/placeMetrics'
import { limitCtx } from '../src/core/review/derating'
import { powerChecks, powerEntries, regList, madeHere } from '../src/core/review/power'
import { designReview } from '../src/core/review/review'
import { netVoltages, regulatorNets } from '../src/core/review/voltages'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const T = 'TerminalBlock:TerminalBlock_1x02', R = 'R:R_0603', C = 'C:C_0805', SON = 'EasyEDA:VSON-14_L4.0-W3.0-P0.50-BL-EP_TI_DSJ'
const role = (p: P[], ref: string) => { const c = limitCtx(schaltung(p)); return powerEntries(c).find(e => e.f.ref === ref)?.role }
const reverse = (p: P[], ref: string) => powerChecks(schaltung(p)).some(l => l.rule === 'reverse-polarity' && l.ref === ref && (l.state === 'warn' || l.state === 'error'))

console.log('Auf-/Abwärtsregler')
{
  // mit Pinnamen, wie sie aus dem Schaltplan kommen
  const named = '1/VINA:+5V 2/GND:GND 3/FB:FB 4/VOUT:3V3 5/VOUT:3V3 6/L2:SWB 7/L2:SWB 8/L1:SWA 9/L1:SWA 10/VIN:+5V 11/VIN:+5V 12/EN:+5V 13/PS/SYNC:GND 14/PG: 15/PGND:GND', bare = named.replace(/\/[^:]+:/g, ':')
  const p = (value: string, pads: string, more: P[] = []): P[] => [['J1', 'Akku', T, '1:+5V 2:GND'], ['U2', value, SON, pads], ['L1', '1.5uH', 'L:L_4x4', '1:SWA 2:SWB'], ['R1', '56k', R, '1:3V3 2:FB'], ['R2', '10k', R, '1:FB 2:GND'], ['C1', '10uF/25V', C, '1:+5V 2:GND'], ['C2', '22uF/10V', C, '1:3V3 2:GND'], ['C3', '22uF/10V', C, '1:3V3 2:GND'], ['C4', '22uF/10V', C, '1:3V3 2:GND'], ['J3', 'Klemme', T, '1:3V3 2:GND'], ...more]
  for (const [name, pads, val] of [['TPS63020 mit Pinnamen', named, 'TPS63020DSJR'], ['TPS63020 nur mit Pinnummern', bare, 'TPS63020DSJR'], ['unbekannter Typ mit Pinnamen', named, 'XYZ4711'], ['unbekannter Typ ohne Pinnamen', bare, 'XYZ4711']] as const) {
    ok(role(p(val, pads), 'J3') === 'aus' && role(p(val, pads), 'J1') === 'ein', `${name}: J3 gibt ab, J1 speist ein (${role(p(val, pads), 'J3')}, ${role(p(val, pads), 'J1')})`)
    ok(!reverse(p(val, pads), 'J3') && reverse(p(val, pads), 'J1'), `${name}: kein Verpolschutz am Ausgang verlangt, am Eingang weiter`)
  }
  // Kritik: „Das erste Teil liegt … entfernt" gilt nur für Eingänge
  const far = placeMetrics(schaltung(p('TPS63020DSJR', named))).powerIn; ok(!far.worst.some(s => s.refs[0] === 'J3') && far.n > 0, 'Abstand zum ersten Teil wird nur am Eingang bemängelt')
  const b = schaltung(p('TPS63020DSJR', named)), g = regulatorNets(b, b.footprints.find(f => f.ref === 'U2')!), n = (i?: number) => b.nets[i ?? 0]
  ok(n(g?.inp) === '+5V' && n(g?.out) === '3V3' && Math.abs((g?.v ?? 0) - 3.3) < 0.02, `Ein- und Ausgang erkannt, Teiler ergibt ${g?.v?.toFixed(2)} V`)
  const five = schaltung(p('TPS63020DSJR', named).map((x): P => x[0] === 'J1' ? ['J1', 'Netzteil', T, '1:+12V 2:GND'] : [x[0], x[1], x[2], x[3].replaceAll('+5V', '+12V')]))
  ok(designReview(five).some(f => f.severity === 'error' && f.refs?.includes('U2') && /5,5 V/.test(`${f.title} ${f.detail}`)), '12 V am Eingang: über den 5,5 V des Datenblatts')
}

console.log('Wann nichts behauptet wird')
{
  const buck = (div: string, more: P[] = []): P[] => [['J1', 'Netzteil', T, '1:VX 2:GND'], ['U1', 'XYZ1', 'x:SOT-23-6', '1:VX 2:GND 3:FB 4:SW 5:ENX'], ['L1', '10uH', 'L:L_4x4', '1:SW 2:VY'], ['R1', '56k', R, `1:${div} 2:FB`], ['R2', '10k', R, '1:FB 2:GND'], ['J3', 'Klemme', T, '1:VY 2:GND'], ...more]
  const made = (p: P[]) => { const c = limitCtx(schaltung(p)); return madeHere(c, regList(c)).map(c.name).join() }
  ok(made(buck('VY')) === 'VY', 'Abwärtsregler ohne Pinnamen: Ausgang hinter der Drossel mit Teiler'); ok(made(buck('VX')) === '', 'Teiler nur am Eingang (Einschaltschwelle): nichts behauptet')
  ok(made([['J1', 'Klemme', T, '1:VX 2:GND'], ['U1', 'STM32', 'x:QFN', '1:VX 2:GND 3:MESS'], ['R1', '56k', R, '1:VX 2:MESS'], ['R2', '10k', R, '1:MESS 2:GND']]) === '', 'Messteiler am Controller ohne Drossel: kein Regler')
  ok(role([['J1', 'Netzteil', T, '1:+5V 2:GND'], ['U1', 'STM32F103', 'x:QFP', '1/VDD:+5V 2/GND:GND']], 'J1') === 'ein', 'gewöhnlicher Eingang bleibt Einspeisung')
  ok((netVoltages(schaltung(buck('VY'))).size ?? 0) > 0, 'Spannungen weiter herleitbar')
}

console.log('ULN2003 aus EasyEDA')
{
  const u = (gnd: string, com = 'COM', lib = 'EasyEDA:SOIC-16_L9.9-W3.9'): P[] => [['U1', 'ULN2003ADR', lib, `1/1B:A 2/2B: 3/3B: 4/4B: 5/5B: 6/6B: 7/7B: 8/${gnd}:GND 9/${com}:+12V 10/7C: 11/6C: 12/5C: 13/4C: 14/3C: 15/2C: 16/1C:L1`], ['K1', 'Relais 12V', 'x:Relay', '1:+12V 2:L1 3:X 4:Y'], ['J1', 'Netzteil', T, '1:+12V 2:GND']]
  const pin = (p: P[]) => designReview(schaltung(p)).filter(f => f.rule === 'pinout' && f.refs?.includes('U1'))
  ok(!pin(u('E')).some(f => f.severity === 'error'), '„E" als Masseanschluss: kein Fehler'); ok(!pin(u('GND')).some(f => f.severity === 'error'), '„GND" weiter in Ordnung')
  ok(pin(u('E', 'GND')).some(f => f.severity === 'error'), 'Masse an Pin 9 (COM): Fehler')
}
console.log(failed ? `\n${failed} Fehler` : '\nRegler am Ausgang: alles in Ordnung'); process.exit(failed ? 1 : 0)
