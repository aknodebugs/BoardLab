// Richtung von Dioden, LEDs und MOSFETs:  npx tsx tests/dioden.ts
// Je Fehler die richtige Schaltung ohne und die verdrehte mit Meldung; dazu Schaltungen, in denen die „falsche" Lage richtig ist.
import type { Board, Footprint, Pad } from '../src/core/model'
import { limitCtx } from '../src/core/review/derating'
import { diodeEnds, diodeRules, silkCathode } from '../src/core/review/diodes'
import { firstStage, powerChecks } from '../src/core/review/power'
import { designReview } from '../src/core/review/review'
import { emptyBoard } from '../src/core/schematic/toBoard'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
type P = [ref: string, value: string, lib: string, pads: string, bar?: 1 | 2]
/** pads: „Nummer/Name:Netz …"; bar = Balken im Bestückungsdruck neben diesem Pad */
function build(parts: P[]): Board {
  const b = emptyBoard('t', 80, 60); b.nets = ['']
  const net = (n: string) => { const i = b.nets.indexOf(n); return i >= 0 ? i : b.nets.push(n) - 1 }
  parts.forEach(([ref, value, lib, pads, bar], k) => {
    const y = 3 + 3 * k, l = pads.split(/ +/).map((t, i): Pad => { const [, num, pin, n] = /^([^/:]+)(?:\/([^:]+))?:(.*)$/.exec(t)!; return { num, ...(pin ? { pin } : {}), type: 'smd', shape: 'rect', at: { x: 5 + 3 * i, y }, local: { x: 3 * i, y: 0 }, rot: 0, size: { x: 0.5, y: 0.5 }, rratio: 0, layers: ['F.Cu'], net: net(n) } as unknown as Pad })
    const x = bar === 1 ? 5.6 : 7.4, graphics = bar ? [{ layer: 'F.SilkS', width: 0.15, shape: { t: 'line', a: { x, y: y - 0.6 }, b: { x, y: y + 0.6 } } }] : []
    b.footprints.push({ ref, value, lib, at: { x: 5, y }, rot: 0, side: 'top', pads: l, graphics, localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false } as unknown as Footprint)
  })
  return b
}
const found = (p: P[]) => designReview(build(p)).filter(f => /^(diode-polarity|series-diode|relay-diode|fet-direction)$/.test(f.rule)).map(f => `${f.severity}:${f.rule}:${f.title}`)
const pair = (id: string, re: RegExp, good: P[], bad: P[]) => { const g = found(good), b = found(bad); ok(!g.length && b.length === 1 && re.test(b[0]), `${id}: ${b.join(' | ') || 'nichts'}${g.length ? ` – richtige Schaltung meldet ${g.join(' | ')}` : ''}`) }
const none = (id: string, p: P[]) => { const g = found(p); ok(!g.length, `${id}: keine Meldung${g.length ? ', aber ' + g.join(' | ') : ''}`) }
const J: P = ['J1', 'Klemme', 'TerminalBlock', '1:VIN 2:GND 3:SIG'], U: P = ['U1', 'AMS1117-3.3', 'SOT-223', '1/GND:GND 2/VO:+3V3 3/VI:VIN'], M: P = ['U2', 'STM32G030', 'LQFP-32', '1/VDD:+3V3 2/VSS:GND 3/PA0:SIG 4/PA1:IO1']
const D = (ref: string, value: string, k: string, a: string): P => [ref, value, 'Diode_SMD:D_SMA', `1/K:${k} 2/A:${a}`]

console.log('Kathode erkennen')
{
  const e = (p: P) => { const b = build([p]), x = diodeEnds(limitCtx(b), b.footprints[0]); return x ? `${b.nets[x.k]} ${x.how}` : '-' }
  ok(e(['D1', 'SS14', 'x:SMA', '1/A:P 2/K:Q']) === 'Q Pinname' && e(['D1', 'SS14', 'x:SMA', '1/A:P 2/C:Q']) === 'Q Pinname', 'Pinname geht vor')
  ok(e(['D1', 'SS14', 'Diode_SMD:D_SMA', '1:P 2:Q', 2]) === 'P Bibliothek', 'ohne Pinnamen: Pad 1 in der Dioden-Bibliothek, vor dem Bestückungsdruck')
  ok(e(['D1', 'SS14', 'eigene:SMA', '1:P 2:Q', 2]) === 'Q Druck' && silkCathode(build([['D1', 'x', 'y', '1:P 2:Q', 1]]).footprints[0])?.num === '1', 'sonst der Balken im Bestückungsdruck')
  ok(e(['D1', 'SS14', 'eigene:SMA', '1:P 2:Q']) === '-' && e(['D1', 'TVS', 'x:y', '1/A1:P 2/A2:Q']) === '-', 'nichts davon oder zwei Anoden: nicht erkannt')
}
console.log('Verdreht eingebaut')
pair('Schutzdiode am Eingang', /^error:diode-polarity:D1/, [J, U, D('D1', 'SMAJ15A', 'VIN', 'GND')], [J, U, D('D1', 'SMAJ15A', 'GND', 'VIN')])
pair('Z-Diode an einer Signalleitung', /^error:diode-polarity:D1/, [J, U, M, D('D1', 'BZT52C3V3', 'SIG', 'GND')], [J, U, M, D('D1', 'BZT52C3V3', 'GND', 'SIG')])
pair('obere Diode eines Klemmpaars', /^error:diode-polarity:D1.*verkehrt/, [J, U, M, D('D1', 'BAT54', '+3V3', 'SIG'), D('D2', 'BAT54', 'SIG', 'GND')], [J, U, M, D('D1', 'BAT54', 'SIG', '+3V3'), D('D2', 'BAT54', 'SIG', 'GND')])
pair('nur nach Bibliotheksregel', /^warn:diode-polarity:D1: Diode liegt vermutlich/, [J, U, ['D1', 'SMAJ15A', 'Diode_SMD:D_SMA', '1:VIN 2:GND']], [J, U, ['D1', 'SMAJ15A', 'Diode_SMD:D_SMA', '1:GND 2:VIN']])
pair('nur nach Bestückungsdruck', /^warn:diode-polarity:D1: Diode liegt vermutlich/, [J, U, ['D1', 'SMAJ15A', 'eigene:SMA', '1:VIN 2:GND', 1]], [J, U, ['D1', 'SMAJ15A', 'eigene:SMA', '1:GND 2:VIN', 1]])
pair('LED ohne Pinnamen, Anode an Masse', /^warn:diode-polarity:D1: LED liegt vermutlich/, [J, U, M, ['R1', '1k', 'R', '1:IO1 2:N1'], ['D1', 'rot', 'LED_SMD:LED_0603', '1:GND 2:N1']], [J, U, M, ['R1', '1k', 'R', '1:IO1 2:N1'], ['D1', 'rot', 'LED_SMD:LED_0603', '1:N1 2:GND']])
const sw = (k: string, a: string): P[] => [J, U, M, ['Q1', 'AO3400A', 'SOT-23', '1/G:IO1 2/S:GND 3/D:NK'], ['R1', '1k', 'R', '1:+3V3 2:NA'], ['D1', 'rot', 'LED_SMD:LED_0603', `1/K:${k} 2/A:${a}`]]
pair('LED am Schalttransistor', /diode-polarity:D1/, sw('NK', 'NA'), sw('NA', 'NK'))
const low = (s: string, d: string): P[] => [J, U, M, ['Q1', 'AO3400A', 'SOT-23', `1/G:IO1 2/S:${s} 3/D:${d}`], ['J2', 'Last', 'TerminalBlock', '1:VIN 2:OUT_N']]
pair('N-MOSFET nach Masse', /fet-direction:Q1/, low('GND', 'OUT_N'), low('OUT_N', 'GND'))
const div = (s: string, d: string): P[] => [J, U, ['R1', '1k', 'R', '1:CTRL 2:G1'], ['R2', '10k', 'R', '1:G1 2:GND'], ['J3', 'Steuerung', 'PinHeader', '1:CTRL 2:GND'], ['Q1', 'AO3400A', 'SOT-23', `1/G:G1 2/S:${s} 3/D:${d}`], ['J2', 'Last', 'TerminalBlock', '1:VIN 2:OUT_N']]
pair('N-MOSFET, vom Stecker gesteuert', /fet-direction:Q1/, div('GND', 'OUT_N'), div('OUT_N', 'GND'))

console.log('Richtig, obwohl es verdreht aussieht')
none('Basisschutz mit Kleinsignaldiode', [J, U, M, D('D1', '1N4148', 'GND', 'SIG')])
none('Zweiweg-Schutzdiode', [J, U, D('D1', 'SMAJ15CA', 'GND', 'VIN')])
none('Varistor als TVS an der Signalleitung', [J, U, M, ['TVS1', 'GG0402', 'Diode_SMD:D_0402', '1:GND 2:SIG']])
none('negative Versorgung', [J, U, ['U3', 'ICL7660', 'SOIC-8', '3/GND:GND 5/VOUT:-5V 8/V+:+5V'], D('D1', 'SS14', 'GND', '-5V')])
none('Schottky parallel zum Umschalt-MOSFET an zwei 5-V-Schienen', [J, ['J2', 'Netzteil', 'Conn', '1:+5V_EXT 2:GND'], D('D1', 'SS34', '+5V', '+5V_EXT'), D('D2', 'SMBJ6.0A', '+5V', 'GND'), ['U1', 'AMS1117-3.3', 'SOT-223', '1/GND:GND 2/VO:+3V3 3/VI:+5V']])
none('N-MOSFET als Verpolschutz in der Masseleitung', [['J1', 'Klemme', 'TerminalBlock', '1:+12V 2:VIN_N'], ['Q1', 'AO3400A', 'SOT-23', '1/G:G1 2/S:VIN_N 3/D:GND'], ['R1', '100k', 'R', '1:+12V 2:G1']])

console.log('Nicht zu beurteilen heißt nicht „in Ordnung"')
{
  const d = diodeRules(limitCtx(build([J, U, M, ['D1', 'BAT43', 'eigene:x', '1:SIG 2:IO1'], D('D2', 'BAT43', 'SIG', 'IO1'), D('D3', 'SMAJ15A', 'VIN', 'GND')])))
  ok(!d.wrong.length && d.open.map(o => `${o.ref} ${o.why}`).join('; ') === 'D1 Kathode nicht erkennbar; D2 Lage in der Schaltung nicht zu beurteilen', d.open.map(o => `${o.ref}: ${o.why}`).join('; '))
  const o = designReview(build([J, U, M, ['D1', 'BAT43', 'eigene:x', '1:SIG 2:IO1']])).find(f => f.rule === 'review-offen')
  ok(/Richtung der Diode – Kathode nicht erkennbar: D1/.test(o?.detail ?? ''), 'steht unter „nicht geprüft"')
}

console.log('Energiepfad: Pad 1 ist nur in den KiCad-Bibliotheken sicher die Kathode')
{
  // Klemme – Diode in Reihe – Regler; der Regler hängt nur hinter der Diode
  const way = (lib: string, pads: string, bar?: 1 | 2): P[] => [['J1', 'Klemme', 'TerminalBlock', '1:VIN 2:GND'], ['D1', 'SS34', lib, pads, bar], ['C1', '10uF', 'C_1206', '1:VSYS 2:GND'], ['U1', 'AMS1117-3.3', 'SOT-223', '1/GND:GND 2/VO:+3V3 3/VI:VSYS']]
  const rev = (p: P[]) => { const x = powerChecks(build(p)).find(q => q.rule === 'reverse-polarity'); return `${x?.state} ${x?.missing ?? ''}` }
  const stage = (p: P[]) => { const b = build(p); return firstStage(limitCtx(b), b.nets.indexOf('VIN')).nets.map(n => b.nets[n]).join() }
  ok(rev(way('Diode_SMD:D_SMA', '1:VSYS 2:VIN')).startsWith('ok') && rev(way('eigene:SMA', '1/A:VIN 2/K:VSYS')).startsWith('ok'), 'Kathode nach Bibliothek oder Pinname an der Schaltung: Verpolschutz')
  const a = rev(way('eigene:SMA', '1:VIN 2:VSYS')), b = rev(way('eigene:SMA', '1:VSYS 2:VIN')), d = rev(way('eigene:SMA', '1:VSYS 2:VIN', 1))
  ok([a, b, d].every(x => /^unknown Richtung von D1 nicht erkennbar/.test(x)), `fremde Bibliothek ohne Pinnamen: nicht geprüft, gleich wie sie sitzt – ${a}`)
  ok(stage(way('eigene:SMA', '1:VIN 2:VSYS')) === 'VIN,VSYS' && stage(way('Diode_SMD:D_SMA', '1:VIN 2:VSYS')) === 'VIN', 'Einstecken: unbekannte Diode am Anschluss leitet, die sicher verkehrte nicht')
  // USB lädt den Akku über eine Diode: Fehler nur, wenn die Richtung feststeht
  const charge = (lib: string) => powerChecks(build([['J1', 'USB_C', 'USB_C_Receptacle', 'A4/VBUS:VBUS A1/GND:GND'], ['BT1', 'LiPo 3,7 V', 'BatteryHolder', '1/+:VBAT 2/-:GND'], ['D1', 'SS34', lib, '1:VBAT 2:VBUS'], ['U1', 'AMS1117-3.3', 'SOT-223', '1/GND:GND 2/VO:+3V3 3/VI:VBAT']])).filter(q => q.rule === 'supply-backfeed').map(q => q.state + (/lädt BT1 ungeregelt/.test(q.title ?? '') ? '!' : '')).join()
  ok(charge('Diode_SMD:D_SMA') === 'error!' && charge('eigene:SMA') === 'unknown!', `ungeregeltes Laden: ${charge('Diode_SMD:D_SMA')} / ${charge('eigene:SMA')}`)
}

if (failed) { console.log(`\n${failed} fehlgeschlagen`); process.exit(1) }
console.log('\nalles in Ordnung')
