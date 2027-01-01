// „Was BoardLab noch wissen möchte": eine Frage je Bauteiltyp, nach Wirkung sortiert, und nur, was die Temperatur merklich ändert. Was die Schaltung hergibt
// (Gate-Ladung mal Takt, Verbraucher hinter einem Regler, Gleichrichter an einer Schiene), rechnet BoardLab selbst.   npx tsx tests/fragen.ts
import { classify } from '../src/core/packages'
import type { Board } from '../src/core/model'
import { setNetVoltageTool } from '../src/core/design/netVolts'
import { autoPowers, unproven, type AutoPower } from '../src/core/thermal/autoPower'
import { lossOf, partPowers, setLoss } from '../src/core/thermal/partPower'
import { learnCatalog, readCatalog } from '../src/core/parts/catalog'
import { stressTest } from '../src/core/quality/stress'
import { isNotAsked } from '../src/renderer/src/basisText'
import { askAll, netAsks, partQuestions } from '../src/renderer/src/partAsk'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const near = (a: number | undefined, b: number, tol = 0.02) => a !== undefined && Math.abs(a - b) <= tol * Math.abs(b)
const R6 = 'Resistor_SMD:R_0603_1608Metric', C8 = 'Capacitor_SMD:C_0805_2012Metric', SOT = 'Package_TO_SOT_SMD:SOT-23', SO8 = 'Package_SO:SOIC-8', SO14 = 'Package_SO:SOIC-14', TO = 'Package_TO_SOT_THT:TO-220-3_Vertical'
const volt = (b: Board, l: Record<string, number>) => Object.entries(l).reduce((s, [net, volts]) => setNetVoltageTool(s, { net, volts }).board, b)
const run = (b: Board) => { const a = autoPowers({ board: b, pkgs: new Map(b.footprints.map(f => [f.ref, classify(f)])), loss: lossOf(b) }); return { by: (r: string): AutoPower => a.find(x => x.ref === r)!, q: partQuestions(b.footprints, a, {}).filter(q => !isNotAsked(q)), nets: netAsks(a), all: a } }
/** Massefläche auf der Unterseite: Ohne jedes Kupfer wird auch ein kleiner Baustein heiß, und die Frage bleibt zu Recht */
const plane = (b: Board): Board => ({ ...b, zones: [{ layer: 'B.Cu', net: b.nets.indexOf('GND'), polys: [[{ x: 1, y: 1 }, { x: 79, y: 1 }, { x: 79, y: 59 }, { x: 1, y: 59 }]], filled: true }] })
const says = (a: AutoPower) => `${a.how} ${a.w === undefined ? '' : (a.w * 1000).toFixed(1) + ' mW'} – ${a.note}`.slice(0, 190)

console.log('Eine Frage je Typ')
{
  const amp = (n: number): P[] => Array.from({ length: n }, (_, i): P => [`U${i + 1}`, 'XYAMP7', 'QFN-32', `1/VCC:+24V 2/GND:GND 3/OUT:O${i} 4/IN:I${i}`])
  const r = run(schaltung([['J1', 'Klemme', 'TerminalBlock', '1:+24V 2:GND'], ...amp(6)])), q = r.q.filter(x => x.refs[0].startsWith('U'))
  ok(q.length === 1 && q[0].refs.length === 6 && /U1, U2, U3 und 3 weitere \(XYAMP7\)/.test(q[0].input.ask!), `sechs gleiche Verstärker: ${q.length} Frage – ${q[0]?.input.ask}`)
  const two = run(schaltung([['J1', 'Klemme', 'TerminalBlock', '1:+24V 2:GND'], ...amp(2), ['U9', 'XYAMP8', 'QFN-32', '1/VCC:+24V 2/GND:GND 3/OUT:X 4/IN:Y']])).q.filter(x => x.refs[0].startsWith('U')); ok(two.length === 2, 'anderer Typ: eigene Frage')
  ok(askAll('Welcher Strom fließt im Betrieb durch R1 (10Ω)?', 'R1', '10Ω', ['R1', 'R2']) === 'Welcher Strom fließt im Betrieb durch jeden von R1 und R2 (10Ω)?' && askAll('Welchen DCR nennt das Datenblatt der Spule L1 (10uH)?', 'L1', '10uH', ['L1', 'L2']) === 'Welchen DCR nennt das Datenblatt der Spulen L1 und L2 (10uH)?', 'die Frage nennt alle Bauteile')
  const A = (ref: string, w: number, k: number): AutoPower => ({ ref, how: 'berechnet', w, note: '', effectK: k, basis: { method: '', lo: 0, hi: 2 * w, inputs: [{ name: `Strom durch ${ref}`, value: '', trust: 'geschaetzt', ref, ask: `Welcher Strom fließt durch ${ref}?` }] } })
  const F = (ref: string, value: string) => ({ ref, value, pads: [], lib: '' }) as never, s = partQuestions([F('Q1', 'A'), F('Q2', 'B'), F('Q3', 'C')], [A('Q1', 1, 12), A('Q2', 0.5, 90), A('Q3', 3, 40)], {}); ok(s.map(x => x.refs[0]).join() === 'Q2,Q3,Q1' && s[0].effect === 90, `größte Wirkung zuerst: ${s.map(x => x.refs[0] + ' ' + x.effect).join()}`)
}
console.log('Aus der Schaltung gerechnet')
{
  // SG3525: RT 10 kΩ, CT 2,2 nF → 1/(2,2 nF · 7 kΩ) = 64,9 kHz, je Ausgang 32,5 kHz; Treiber: 2 · 60 nC · 12 V · 32,5 kHz = 47 mW + 0,7 mA · 12 V
  learnCatalog([{ code: 'C999001', category: 'MOSFETs', descr: '100V 50A 10mΩ@10V 100W 60nC@10V N-Channel TO-220 MOSFETs' }] as never)
  const Q = (ref: string, g: string, d: string): P => [ref, 'XFET100', TO, `1/G:${g} 2/D:${d} 3/S:GND`]
  let b = schaltung([['J1', 'Klemme', 'TerminalBlock', '1:+12V 2:GND'], ['U1', 'SG3525A', 'Package_SO:SOIC-16', '15/VCC:+12V 12/GND:GND 6/RT:RT 5/CT:CT 7/DISCHARGE:CT 11/OUTPUTA:PA 14/OUTPUTB:PB'], ['R1', '10k', R6, '1:RT 2:GND'], ['C1', '2.2nF', C8, '1:CT 2:GND'],
    ['U2', 'UCC27524AD', SO8, '6/VDD:+12V 3/GND:GND 2/INA:PA 4/INB:PB 7/OUTA:GA 5/OUTB:GB'], ['R2', '10', R6, '1:GA 2:G1'], ['R3', '10', R6, '1:GB 2:G2'], Q('Q1', 'G1', 'D1'), Q('Q2', 'G2', 'D2'), ['T1', 'Übertrager ETD39', 'X:T', '1:D1 2:+12V 3:D2 4:S1 5:GND']], { D1: 5, D2: 5 })
  for (const f of b.footprints) if (/^Q/.test(f.ref)) f.props = { ...f.props, LCSC: 'C999001' }
  const r = run(b), u = r.by('U2'); ok(u.how === 'grob' && near(u.w, 2 * 60e-9 * 12 * 32470 + 0.0007 * 12, 0.05) && /32 kHz/.test(u.note), `Gate-Treiber: Qg · U · f plus Eigenstrom: ${says(u)}`)
  ok(u.basis!.hi! > u.w! && u.basis!.inputs!.some(i => /Gate-Ladung/.test(i.name)) && !u.basis!.inputs!.some(i => i.ask), 'mit Bereich und Herkunft, ohne Frage'); ok(r.by('U1').how === 'grob' && near(r.by('U1').w, 0.014 * 12, 0.05), `PWM-Baustein aus dem Datenblatt: ${says(r.by('U1'))}`)
  ok(/32,5 kHz/.test(r.by('Q1').note) && !r.q.some(x => x.refs[0] === 'Q1' && x.loss.includes('fsw')), `Transistor kennt den Takt des Reglers: ${says(r.by('Q1'))}`); ok(r.q.some(x => x.refs.join() === 'T1' && /Verluste/.test(x.input.ask!)), 'Übertrager: nach seinen Verlusten gefragt, nicht nach Rds(on)')
  // Ohne den Taktgeber bleibt die Frequenz offen, gefragt wird am Transistor und nicht noch einmal am Treiber
  b = { ...b, footprints: b.footprints.map(f => f.ref === 'C1' ? { ...f, dnp: true } : f) }; const o = run(b); ok(o.q.some(x => x.refs.join() === 'Q1,Q2' && x.loss.includes('fsw')) && !o.q.some(x => x.refs[0] === 'U2'), `Takt nicht erkennbar: ${o.q.map(x => x.refs.join('+')).join(' ')}`)
  const t = run(setLoss(b, ['Q1', 'Q2'], { fsw: 100 })).by('U2'); ok(near(t.w, 2 * 60e-9 * 12 * 100e3 + 0.0084, 0.05), `die Antwort am Transistor gilt auch für den Treiber: ${says(t)}`)
}
{
  // Komparator: 5,1 mA · 12 V (Datenblatt); Regler: Summe der Verbraucher
  const b = schaltung([['J1', 'Klemme', 'TerminalBlock', '1:+12V 2:GND'], ['U1', '78L05', SOT, '1/OUT:+5V 2/GND:GND 3/IN:+12V'], ['U2', 'LM311D', SO8, '8/VCC+:+12V 4/VCC-:GND 1/GND:GND 7/OUT:X 2/IN+:Y 3/IN-:Z'], ['U3', '74HC14', SO14, '14/VCC:+5V 7/GND:GND 1/1A:A 2/1Y:B'], ['R1', '1k', R6, '1:+5V 2:GND']]), r = run(plane(b))
  ok(near(r.by('U2').w, 0.0051 * 12) && r.by('U2').basis!.inputs!.some(i => i.trust === 'datenblatt'), `Komparator: ${says(r.by('U2'))}`); ok(r.by('U1').how === 'grob' && r.by('U1').w! > 7 * 0.005 * 0.3 && r.by('U1').basis!.hi! < 0.25 && !r.q.some(x => x.refs[0] === 'U1'), `Regler aus der Summe der Verbraucher: ${says(r.by('U1'))}`)
  const j = run(schaltung([['J1', 'Klemme', 'TerminalBlock', '1:+12V 2:GND'], ['U1', '78L05', SOT, '1/OUT:+5V 2/GND:GND 3/IN:+12V'], ['J2', 'Klemme', 'TerminalBlock', '1:+5V 2:GND']])); ok(j.by('U1').how === 'offen' && j.q.some(x => x.refs[0] === 'U1'), 'Ausgang an einer Klemme: Strom nicht zu wissen, bleibt offen')
}
{
  // Gleichrichter: 10 A auf zwei gleiche Doppeldioden an +40V, Klemmdiode gegen einen Kondensator mit 1 kΩ führt fast nichts
  const D = (ref: string, n: string): P => [ref, 'STPS30150CT', TO, `1/A1:${n}1 2/K:VP 3/A2:${n}2`], b = volt(schaltung([D('D1', 'S'), D('D2', 'T'), ['C1', '1000uF 63V', 'CP', '1:VP 2:GND'], ['J1', 'Klemme', 'TerminalBlock', '1:VP 2:GND'], ['T1', 'Übertrager', 'X:T', '1:S1 2:S2 3:T1 4:T2 5:GND'], ['Q1', 'IRFB4115', TO, '1/G:G 2/D:SW 3/S:GND'], ['J2', 'Klemme', 'TerminalBlock', '1:SW 2:GND'], ['D3', 'FSV20150V', 'TO-277', '1/A:SW 3/K:CL'], ['C2', '100uF 100V', 'CP', '1:CL 2:GND'], ['R1', '1k 2W', 'R_2512', '1:CL 2:GND']], { VP: 10, SW: 15 }), { VP: 40 }), r = run(b)
  ok(r.by('D1').how === 'berechnet' && r.by('D1').current === 5 && r.by('D1').w! > 2 && r.by('D1').w! < 6, `Gleichrichter teilen sich den Schienenstrom: ${says(r.by('D1'))}`); ok(r.by('D3').w! < 0.1, `Klemmdiode führt nicht den Hauptstrom: ${says(r.by('D3'))}`)
}
console.log('Keine falsche Beruhigung')
{
  const b = schaltung([['J1', 'Klemme', 'TerminalBlock', '1:+24V 2:GND'], ['J2', 'Klemme', 'TerminalBlock', '1:OUT 2:GND'], ['Q1', 'BD139', 'Package_TO_SOT_THT:TO-126-3_Vertical', '1/E:OUT 2/C:+24V 3/B:B'], ['U1', 'LM358', SO8, '8/V+:+24V 4/V-:GND 1/OUT1:B 2/IN1-:OUT 3/IN1+:R']]), r = run(b), q = r.by('Q1')
  ok(unproven(q) && r.q.some(x => x.refs[0] === 'Q1'), `Längstransistor an einer Klemme: unbewiesen und gefragt – ${says(q)}`)
  const small = run(schaltung([['J1', 'Klemme', 'TerminalBlock', '1:+24V 2:GND'], ['J2', 'Klemme', 'TerminalBlock', '1:OUT 2:GND'], ['Q1', 'MMBT3904', SOT, '1/B:B 2/E:GND 3/C:OUT'], ['J3', 'Klemme', 'TerminalBlock', '1:EXT 2:GND'], ['R1', '100', R6, '1:EXT 2:+24V']])), s = small.by('R1'); ok(small.q.some(x => x.refs[0] === 'Q1') && unproven(small.by('Q1')), 'kleiner Transistor vor einer unbekannten Last: Frage bleibt'); ok(s.vague === 'klein' && unproven(s) && !small.q.some(x => x.refs[0] === 'R1'), `kleiner Widerstand an einer Klemme: keine Frage, aber auch kein Freispruch – ${says(s)}`)
  const pp = partPowers({ R1: s.w! }, {}, [s], new Map()); ok(near(pp[0].pHi, 2 * s.w!), 'die Nennleistung als Grenze geht nicht als Messbereich in die Temperatur ein')
  const over = run(schaltung([['J1', 'Klemme', 'TerminalBlock', '1:+12V 2:GND'], ['U1', '78L05', SOT, '1/OUT:+5V 2/GND:GND 3/IN:+12V'], ['J2', 'Klemme', 'TerminalBlock', '1:+5V 2:GND']], { '+5V': 2 })).by('U1'); ok(over.how === 'offen' && /Höchststrom/.test(over.note), `Vorgabe über dem Höchststrom: kein Schätzwert stattdessen – ${says(over)}`)
}
console.log('Nur eine belegte Obergrenze schließt die Frage')
{
  const K = (n: string, v = 'Klemme'): P => ['J2', v, 'TerminalBlock', `1:${n} 2:GND`], J1: P = ['J1', 'Klemme', 'TerminalBlock', '1:+24V 2:GND'], asks = (parts: P[], ref: string) => { const r = run(plane(schaltung([J1, ...parts]))), a = r.by(ref); return { q: r.q.some(x => x.refs.includes(ref)), a, s: `${says(a)}` } }
  const amp = (v: string, out: P[]) => asks([['U1', v, 'Package_TO_SOT_THT:TO-220-5', '1/IN+:A 2/IN-:B 3/V-:GND 5/V+:+24V 4/OUT:LS'], ...out], 'U1')
  for (const v of ['OPA548', 'OPA541AP', 'LM675', 'XYAMP1']) { const x = amp(v, [K('LS', 'Lautsprecher 4 Ohm')]); ok(x.q && unproven(x.a), `${v} an einer Lautsprecherklemme: Frage bleibt – ${x.s}`) }
  const buf = asks([['U1', 'OPA197', SO8, '3/IN+:A 2/IN-:B 4/V-:GND 7/V+:+24V 6/OUT:B'], ['R1', '10k', R6, '1:B 2:GND']], 'U1'); ok(!buf.q && !unproven(buf.a), `OPA197 mit 10 kΩ am Ausgang: belegt klein, keine Frage – ${buf.s}`)
  const br = (v: string, lib: string) => asks([['J3', 'AC', 'TerminalBlock', '1:AC1 2:AC2'], ['D1', v, lib, '1/+:+35V 2/AC1:AC1 3/AC2:AC2 4/-:GND'], ['C1', '4700uF 50V', 'CP', '1:+35V 2:GND'], K('+35V')], 'D1'); for (const [v, l] of [['GBU8K', 'Diode_THT:Diode_Bridge_GBU'], ['KBPC3510', 'KBPC'], ['MB10S', 'TO-269AA']]) { const x = br(v, l); ok(x.q && unproven(x.a), `Brückengleichrichter ${v} ohne Strom: Frage bleibt`) }
  for (const [v, l] of [['5m', 'R_2512'], ['0R05', 'R_0603_1608Metric'], ['47R 5W', 'R_Axial']]) { const x = asks([['R1', v, l, '1:+24V 2:LS'], K('LS')], 'R1'); ok(x.q && unproven(x.a), `Widerstand ${v} vor einer Klemme ohne Strom: Frage bleibt – ${x.s}`) }
  const sw = asks([['Q1', 'BD139', 'TO-126', '1/E:X 2/C:+24V 3/B:B'], ['U2', 'XYZ9', 'QFN', '1/VDD:X 2/GND:GND 3/OUT:Y'], ['C2', '10uF 50V', 'C_1210', '1:X 2:GND'], ['R2', '470', R6, '1:X 2:G'], ['Q2', 'AO3400A', SOT, '1/G:G 2/S:GND 3/D:Y']], 'Q1'); ok(sw.q && unproven(sw.a), `Transistor speist einen Baustein und nebenbei ein Gate: kein Gate-Treiber, Frage bleibt – ${sw.s}`)
  const led = (v: string) => asks([['LED1', v, 'LED_1206', '1/A:+24V 2/K:LS'], K('LS')], 'LED1'); ok(led('weiss 350mA').q && !led('rot').q, 'LED 350 mA im 1206: Frage bleibt, Anzeige-LED nicht')
  ok(asks([['R1', '47R 5W', 'R_Axial', '1:+24V 2:LS'], K('LS')], 'R1').a.basis!.hi === 5, 'aus „5W" wird die Grenze 5 W'); ok(!asks([['R1', '10k', R6, '1:+24V 2:LS'], K('LS')], 'R1').q, '10 kΩ 0603 an einer Klemme: keine Frage')
  const all = (parts: P[], v: Record<string, number> = {}) => stressTest(volt(schaltung([J1, ...parts]), v)).probes.filter(p => /Temperatur/.test(p.title))
  const o = all([['U1', 'OPA548', 'Package_TO_SOT_THT:TO-220-7', '1/IN+:A 2/IN-:B 3/V-:GND 5/V+:+24V 4/OUT:LS'], K('LS', 'Motor'), ['R1', '10k', R6, '1:+24V 2:GND']]); ok(o.some(p => p.state === 'nicht geprüft' && p.refs.includes('U1')) && !o.some(p => p.state === 'hält' && p.refs.includes('U1')), 'Belastungsprobe: Verstärker mit unbekannter Last steht als nicht geprüft da')
  const g = all([['U1', 'OPA197', SO8, '7/V+:+24V 4/V-:GND 6/OUT:X 2/IN-:X 3/IN+:Y'], ['R1', '100k', R6, '1:X 2:Y'], ['R2', '10k', R6, '1:+24V 2:GND']]); ok(g.some(p => p.state === 'nicht geprüft' && p.refs.includes('U1') && /geschätzt/.test(p.title)) && g.some(p => p.state === 'hält' && p.refs.includes('R2')), 'eine Schätzung bestätigt keine Temperatur, eine Rechnung schon')
}
console.log('Spannungsfrage')
{
  const r = run(schaltung([['J1', 'Klemme', 'TerminalBlock', '1:VX 2:GND'], ['U1', 'LM317', TO, '1/ADJ:AD 2/OUT:VY 3/IN:VX'], ['J2', 'Klemme', 'TerminalBlock', '1:VY 2:GND']])), q = r.q.find(x => x.refs[0] === 'U1')!
  ok(q?.volts?.join() === 'VX,VY' && !q.watts && /Welche Spannung liegt an VX und VY/.test(q.input.ask!), `Felder in Volt für die Netze, keine Watt: ${q?.input.ask}`); ok(!/\d+(,\d+)? V, Aus/.test(q.input.source ?? ''), 'nennt keine zwei gleichen Spannungen als bekannt')
}
console.log('Katalogtext')
{
  const c = (category: string, descr: string) => readCatalog({ code: 'C1', category, descr })
  const m = c('MOSFETs', '60V 100A 2.8mΩ@10V 4.2mΩ@4.5V 100W 37nC@10V N-Channel PDFN'); ok(m.qg === 37 && m.part?.rdsOn === 2.8 && m.part.vgsDrive === 10, `MOSFET: ${m.qg} nC, ${m.part?.rdsOn} mΩ bei ${m.part?.vgsDrive} V`); ok(c('Power Inductors', '10uH ±20% 4.5A 36mΩ SMD').dcr?.toFixed(3) === '36.000' && c('Ferrite Beads', '600Ω@100MHz 2A 0603').dcr === undefined, 'Spule mit Gleichstromwiderstand, Ferrit ohne')
  ok(c('Charge Pumps', '100mA 2.7V~5V 4.8V~5.2V 68uA').part?.vinMax === 5, 'Ladungspumpe: der enge Bereich ist der Ausgang')
}
console.log(failed ? `\n${failed} Prüfungen fehlgeschlagen` : '\nalle Prüfungen bestanden'); process.exit(failed ? 1 : 0)
