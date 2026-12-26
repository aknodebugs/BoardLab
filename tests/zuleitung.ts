// Strom der Zuleitung: Sicherung, Verpolschutz und Klemme tragen die Summe der Lasten dahinter; Freilaufdiode zum Laststrom.  npx tsx tests/zuleitung.ts
// Sollwerte: Knotenregel; Abwärtswandler 12 V auf 5 V mit 3 A und 95 % Wirkungsgrad nimmt 5·3/(12·0,95) = 1,32 A auf; SS14 und SS34 (Dauerstrom 1 A und 3 A).
import './fixtures/heim'
import { designReview } from '../src/core/review/review'
import { limitCtx } from '../src/core/review/derating'
import { feedCurrents, shortFeeds } from '../src/core/review/feedCurrent'
import type { Board } from '../src/core/model'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const finds = (b: Board, rule: string) => designReview(b).filter(f => f.rule === rule && f.severity !== 'ok' && f.severity !== 'info')
const kurz = (l: { title: string }[]) => l.map(f => f.title).join(' | ') || 'nichts'
const need = (b: Board) => { const c = limitCtx(b), r = feedCurrents(c); return { of: (n: string) => +(r.need.get(b.nets.indexOf(n))?.amps ?? 0).toFixed(2), open: r.open, short: shortFeeds(c, r).map(x => b.nets[x.net]) } }

const EIN: P[] = [['J1', 'Netzteil', 'TerminalBlock:TerminalBlock_1x02', '1:+12V_IN 2:GND'], ['F1', '3A', 'Fuse:Fuse_1812', '1:+12V_IN 2:+12V_F'], ['Q9', 'AO3401A', 'Package_TO_SOT_SMD:SOT-23', '1/G:RPG 2/S:+12V 3/D:+12V_F'], ['R9', '100k', 'R:R_0603', '1:RPG 2:GND']]
const last = (i: number, d = 'SS14'): P[] => [[`J${10 + i}`, `Last ${i}`, 'TerminalBlock:TerminalBlock_1x02', `1:+12V 2:LOAD${i}_N`], [`Q${10 + i}`, 'IRLR3636', 'Package_TO_SOT_SMD:TO-252-2', `1/G:GATE${i} 2/D:LOAD${i}_N 3/S:GND`], ...(d ? [[`D${10 + i}`, d, 'Diode_SMD:D_SMA', `1/K:+12V 2/A:LOAD${i}_N`] as P] : []), [`R${10 + i}`, '10k', 'R:R_0603', `1:GATE${i} 2:GND`]]
const VIN = (a: number) => ({ '+12V_IN': a, '+12V_F': a, '+12V': a })

console.log('Summe der Lasten')
{
  const zwei = [...EIN, ...last(1, 'SS34'), ...last(2, 'SS34')]
  const schlecht = schaltung(zwei, { ...VIN(1), LOAD1_N: 3, LOAD2_N: 2 }), n = need(schlecht)
  ok(n.of('+12V') === 5 && n.of('+12V_F') === 5 && n.of('+12V_IN') === 5, `3 A und 2 A hinter Sicherung und Verpolschutz: ${n.of('+12V_IN')} A an der Klemme`)
  const f = finds(schlecht, 'feed-current'); ok(f.length === 1 && ['J1', 'F1', 'Q9'].every(r => f[0].refs?.includes(r)), `1 A eingetragen: ${kurz(f)} (${f[0]?.refs?.join(', ')})`)
  ok(!finds(schaltung(zwei, { ...VIN(5), LOAD1_N: 3, LOAD2_N: 2 }), 'feed-current').length, '5 A eingetragen: still')
  // Stromklasse vom Bau: 0,3 A und 0,5 A stehen beide in „Strom 0,5 A"
  const k = schaltung(zwei, VIN(0.8)); k.rules = { ...k.rules!, classes: [{ name: 'Strom 0,5 A', nets: ['LOAD1_N', 'LOAD2_N'], current: 0.5 }] }
  const vier = schaltung([...EIN, ...[1, 2, 3, 4].flatMap(i => last(i))], VIN(1.5)); vier.rules = { ...vier.rules!, classes: [{ name: 'Strom 0,5 A', nets: [1, 2, 3, 4].map(i => `LOAD${i}_N`), current: 0.5 }] }; vier.design = { wish: '', assumptions: [], open: [], want: [{ key: 'loadAmps', v: 0.5 }] }
  ok(finds(vier, 'feed-current').length === 1 && !finds({ ...vier, rules: { ...vier.rules, netCurrent: VIN(2.1) } }, 'feed-current').length, 'vier Ventile je 0,5 A laut Auftrag: 1,5 A zu wenig, 2,1 A genug')
  const breit = schaltung(zwei); breit.rules = { ...breit.rules!, classes: [{ name: 'Leistung', nets: ['LOAD1_N', 'LOAD2_N', ...Object.keys(VIN(1))], current: 5 }] }
  ok(!finds(breit, 'feed-current').length, 'eigene Klasse über Zuleitung und Ausgänge: legt die Breite fest, keine Summe')
  ok(!finds(k, 'feed-current').length, `zwei Lasten in einer Stromklasse bis 0,5 A an 0,8 A: ${kurz(finds(k, 'feed-current'))}`)
  ok(!finds(schaltung(zwei, { ...VIN(6.4), LOAD1_N: 3, LOAD2_N: 2 }), 'feed-current').length, 'mehr als nötig eingetragen: still')
  ok(!finds(schaltung(zwei, { LOAD1_N: 3, LOAD2_N: 2 }), 'feed-current').length, 'ohne Angabe an der Zuleitung: nichts behauptet')
  ok(!finds(schaltung(zwei, VIN(1)), 'feed-current').length, 'Lasten ohne Strom: nichts behauptet')
  const vor = schaltung([...EIN, ...last(1, 'SS34'), ['J30', 'Hupe', 'TerminalBlock:TerminalBlock_1x02', '1:+12V_IN 2:LOAD3_N'], ['Q30', 'IRLR3636', 'Package_TO_SOT_SMD:TO-252-2', '1/G:GATE3 2/D:LOAD3_N 3/S:GND']], { LOAD1_N: 2, LOAD3_N: 4, '+12V_IN': 6, '+12V_F': 2, '+12V': 2 })
  ok(!finds(vor, 'feed-current').length && need(vor).of('+12V_F') === 2 && need(vor).of('+12V_IN') === 6, 'Last vor der Sicherung zählt nur an der Klemme')
}
console.log('Regler, Motortreiber, Ausgang nach Plus')
{
  const buck: P[] = [...EIN, ['U1', 'AP63205WU', 'Package_TO_SOT_SMD:TSOT-23-6', '1/FB:+5V 2/EN:+12V 3/VIN:+12V 4/GND:GND 5/SW:SW 6/BST:BST'], ['L1', '10u', 'Inductor_SMD:L_1210', '1:SW 2:+5V'], ['J5', 'USB Ausgang', 'TerminalBlock:TerminalBlock_1x02', '1:+5V 2:GND']]
  const n = need(schaltung(buck, { ...VIN(0.5), '+5V': 3 })); ok(Math.abs(n.of('+12V') - 1.32) < 0.02, `Abwärtswandler 3 A an 5 V: ${n.of('+12V')} A aus 12 V`)
  ok(!finds(schaltung(buck, { ...VIN(1.5), '+5V': 3 }), 'feed-current').length, '1,5 A eingetragen: still')
  const mot: P[] = [...EIN, ['U2', 'DRV8871', 'Package_SO:SOIC-8', '1/GND:GND 2/IN2:M2 3/IN1:M1 4/ILIM:ILIM 5/VM:+12V 6/OUT1:MOT_A 7/PGND:GND 8/OUT2:MOT_B'], ['J6', 'Motor', 'TerminalBlock:TerminalBlock_1x02', '1:MOT_A 2:MOT_B']]
  const mb = (a: number, run?: number) => { const b = schaltung(mot, { ...VIN(1), MOT_A: a, MOT_B: a }, 'Motor'); if (run) b.design!.want = [{ key: 'motorAmps', v: run }]; return b }
  ok(need(mb(2.2, 1.5)).of('+12V') === 1.5, 'H-Brücke: Dauerstrom aus dem Auftrag, hin und zurück ein Strom')
  ok(!finds(mb(2.2, 1), 'feed-current').length && !need(mb(2.2, 1)).open.length, 'Ausgang mit der Strombegrenzung des Treibers eingetragen: still')
  ok(!finds(mb(5), 'feed-current').length && need(mb(5)).open.length === 1, '5 A am Motor ohne Dauerstrom: offener Punkt statt Behauptung')
  const high: P[] = [...EIN, ['Q5', 'AO3401A', 'Package_TO_SOT_SMD:SOT-23', '1/G:HG 2/S:+12V 3/D:OUT1'], ['R5', '10k', 'R:R_0603', '1:HG 2:+12V'], ['J7', 'Lampe', 'TerminalBlock:TerminalBlock_1x02', '1:OUT1 2:GND']]
  ok(need(schaltung(high, { ...VIN(1), OUT1: 2.5 })).of('+12V_IN') === 2.5, 'Ausgang nach Plus zählt mit')
  const fremd = schaltung([...EIN, ['J8', 'Fremdlast', 'TerminalBlock:TerminalBlock_1x02', '1:EXT_PLUS 2:LOAD9_N'], ['Q8', 'IRLR3636', 'Package_TO_SOT_SMD:TO-252-2', '1/G:G8 2/D:LOAD9_N 3/S:GND']], { ...VIN(1), LOAD9_N: 4 })
  ok(!finds(fremd, 'feed-current').length && need(fremd).open.length === 1, 'Last aus fremder Quelle: offener Punkt statt Behauptung')
  const relais = schaltung([...EIN, ['K1', 'G5V-1 DC12', 'Relay_THT:Relay', '1:+12V 2:COIL 5:COM 6:NO 7:NC'], ['Q7', 'AO3400A', 'Package_TO_SOT_SMD:SOT-23', '1/G:G7 2/S:GND 3/D:COIL'], ['J9', 'Kontakt', 'TerminalBlock:TerminalBlock_1x03', '1:COM 2:NO 3:NC']], { ...VIN(1), COM: 5, NO: 5, NC: 5 })
  ok(!finds(relais, 'feed-current').length && need(relais).of('+12V') === 0, 'potentialfreier Kontakt belastet die Zuleitung nicht')
}
console.log('Freilaufdiode zum Laststrom')
{
  const b = (d: string, a: number, w: string) => finds(schaltung([...EIN, ...last(1, d), ['U20', 'MCP1416', 'Package_TO_SOT_SMD:SOT-23-5', '2/VDD:+12V 3/IN:PWM 4/GND:GND 5/OUT:GATE1']], { ...VIN(a), LOAD1_N: a }, w), 'flyback-current')
  const f = b('SS14', 3, 'Pumpe 12 V schalten'); ok(f.length === 1 && !!f[0].refs?.includes('D11'), `SS14 an 3 A Pumpe: ${kurz(f)}`)
  ok(!b('SS14', 1, 'Pumpe 12 V schalten').length, 'SS14 an 1 A: still'); ok(!b('SS34', 3, 'Pumpe 12 V schalten').length, 'SS34 an 3 A: still')
  ok(!b('SS14', 3, 'LED-Streifen 12 V schalten').length, 'ohmsche Last: Die Diode führt nichts, still')
}
console.log(failed ? `\n${failed} FEHLER` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
