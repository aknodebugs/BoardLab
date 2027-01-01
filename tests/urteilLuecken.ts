// Lücken im Gesamturteil: einzelne große Schalter und Endstufen ohne Angaben, belegt kleine Lasten, Befunde der Simulation, Stromschiene über nur einem Teil der Strecke.
//   npx tsx tests/urteilLuecken.ts
import { copperKey } from '../src/core/quality/kelvin'
import { measuredState } from '../src/core/current/measured'
import { setNetVoltageTool } from '../src/core/design/netVolts'
import { loadProject, saveProject } from '../src/core/edit/project'
import type { Board } from '../src/core/model'
import { valueCoverage } from '../src/core/quality/coverage'
import { boardRelease } from '../src/core/quality/verdict'
import { rulesOf } from '../src/core/rules'
import { Session } from '../src/mcp/session'
import { registerSimTools } from '../src/mcp/simTools'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, t: string) => { if (c) console.log('  ok  ' + t); else { failed++; console.log('  FEHLER  ' + t) } }
const volts = (b: Board, l: Record<string, number>) => Object.entries(l).reduce((s, [net, v]) => setNetVoltageTool(s, { net, volts: v }).board, b), amps = (b: Board, l: Record<string, number>): Board => ({ ...b, rules: { ...rulesOf(b), netCurrent: { ...rulesOf(b).netCurrent, ...l } } })
const SOT = 'Package_TO_SOT_SMD:SOT-23', R = 'Resistor_SMD:R_0603_1608Metric', TO = 'Package_TO_SOT_THT:TO-220-3_Vertical', J = (r: string, ...n: string[]): P => [r, 'Klemme', 'TB', n.map((x, i) => `${i + 1}:${x}`).join(' ')]
const open = (p: P[], v: Record<string, number> = {}, a: Record<string, number> = {}) => valueCoverage(amps(volts(schaltung(p), v), a)).unjudged, say = (x?: string[]) => x?.join(' und ') ?? 'kein Einwand'
const must = (t: string, p: P[], v?: Record<string, number>, a?: Record<string, number>) => { const x = open(p, v, a); ok(x?.length, `${t}: ${say(x)}`) }, calm = (t: string, p: P[], v?: Record<string, number>, a?: Record<string, number>) => { const x = open(p, v, a); ok(!x, `${t}: ${say(x)}`) }

console.log('Große Leistungsteile ohne Angaben')
{
  const one = (value: string, lib: string, pins = '1/G:G 2/D:OUT 3/S:GND'): P[] => [J('J1', 'VIN', 'GND'), ['Q1', value, lib, pins], J('J2', 'VIN', 'OUT')]
  must('ein Lastschalter IRLB8721', one('IRLB8721', TO)); must('Spannung bekannt, Strom nicht', one('IRLB8721', TO), { VIN: 12, OUT: 12 }); calm('mit Spannung und Strom', one('IRLB8721', TO), { VIN: 12, OUT: 12 }, { VIN: 5, OUT: 5 })
  must('unbekannter Typ im TO-263', one('ZZ90N04', 'Package_TO_SOT_SMD:TO-263-2')); must('ein IGBT', [J('J1', 'DC', 'GND'), ['Q1', 'FGH40N60', 'Package_TO_SOT_THT:TO-247-3_Vertical', '1/G:G1 2/C:OUT 3/E:GND'], J('J2', 'DC', 'OUT')]); must('ein Triac', [J('J1', 'L', 'N'), ['Q1', 'BTA41-600B', TO, '1/MT1:N 2/MT2:LAST 3/G:G'], J('J2', 'L', 'LAST')])
  const amp = (value: string, pins: string, n = 2): P[] => [J('J1', 'PVCC', 'GND'), ['U1', value, 'HTSSOP-32', pins], J('J2', ...['OUTA', 'OUTB'].slice(0, n))]
  must('eine Endstufe', amp('TPA3118D2', '1/PVCC:PVCC 2/GND:GND 3/OUTPL:OUTA 4/OUTNL:OUTB')); must('ein unbekannter Motortreiber', amp('ABC8871', '1/VM:PVCC 2/GND:GND 3/OUT1:OUTA 4/OUT2:OUTB')); calm('dieselbe Endstufe mit Strom und Spannung', amp('TPA3118D2', '1/PVCC:PVCC 2/GND:GND 3/OUTPL:OUTA 4/OUTNL:OUTB'), { PVCC: 24, OUTA: 24, OUTB: 24 }, { PVCC: 4, OUTA: 4, OUTB: 4 })
  calm('Operationsverstärker an einer Klemme', [J('J1', '+5V', 'GND'), ['U1', 'LM358', 'SOIC-8', '8/VCC:+5V 4/GND:GND 1/OUT1:A 7/OUT2:B 2/IN1-:A 6/IN2-:B'], J('J2', 'A', 'B')]); calm('Bustreiber an einer Klemme', [J('J1', '+5V', 'GND'), ['U1', 'MAX3485', 'SOIC-8', '8/VCC:+5V 5/GND:GND 6/A:A 7/B:B 1/RO:RX'], J('J2', 'A', 'B')]); calm('ein unbekannter Transistor im SOT-23', one('XYZ', SOT))
}
console.log('Kleine Schalter mit belegt kleiner Last')
{
  const relay = (n: number, contact = false, diode = true, pins = 'A1/A1:+5V A2/A2:K'): P[] => [J('J1', '+5V', 'GND'), ...Array.from({ length: n }, (_, i) => i + 1).flatMap((i): P[] => [[`Q${i}`, 'AO3400A', SOT, `1/G:G${i} 2/S:GND 3/D:${contact ? `C${i}` : `K${i}`}`], [`K${i}`, 'SRD-05VDC-SL-C', 'Relay', `${pins.replace(/:K$/, `:K${i}`)} 11/COM:C${i} 14/NO:N${i}`], ...(diode ? [[`D${i}`, '1N4148W', 'SOD-123', `1/K:+5V 2/A:K${i}`] as P] : []), J(`J${i + 1}`, `N${i}`, 'GND')])]
  calm('acht Relaisspulen an 5 V', relay(8)); calm('Anschlüsse der Spule ohne Namen, Freilaufdiode darüber', relay(4, false, true, '1:+5V 2:K')); must('ohne Namen und ohne Diode: Spule nicht erkennbar', relay(4, false, false, '1:+5V 2:K')); must('Schalter am Kontakt statt an der Spule', relay(4, true))
  const sens = (src: P[], type = 'AO3401A'): P[] => [...src, ...Array.from({ length: 8 }, (_, i) => i + 1).flatMap((i): P[] => [[`Q${i}`, type, SOT, `1/G:G${i} 2/S:+3V3 3/D:S${i}`], J(`J${i + 1}`, `S${i}`, 'GND')])], ldo: P[] = [J('J1', '+5V', 'GND'), ['U1', 'AP2112K-3.3', 'SOT-23-5', '1/VIN:+5V 2/GND:GND 3/EN:+5V 5/VOUT:+3V3']]
  calm('acht AO3401A hinter einem Regler mit 0,6 A', sens(ldo)); must('acht AO3401A an einer Klemme, Strom offen', sens([J('J1', '+3V3', 'GND')])); calm('dort 0,8 A eingetragen', sens([J('J1', '+3V3', 'GND')]), { '+3V3': 3.3 }, { '+3V3': 0.8 }); must('dort 3,5 A eingetragen: zu viel für einen SOT-23', sens([J('J1', '+3V3', 'GND')]), {}, { '+3V3': 3.5 })
}
console.log('Simulation im Gesamturteil')
{
  const s = new Session(), tools = new Map<string, (a: never) => unknown>(); registerSimTools(((name: string, _d: string, _s: object, run: (a: never) => unknown) => { tools.set(name, run) }) as never, s)
  const sim = (a: object, name = 'sim_analyze') => tools.get(name)!({ ...(name === 'sim_analyze' ? { kind: 'findings' } : {}), ...a } as never) as Record<string, unknown>
  const b0 = volts(schaltung([J('J1', '+5V', 'GND'), ['Q1', '2N7002', SOT, '1/G:+5V 2/S:GND 3/D:OUT'], ['R1', '5', 'Resistor_THT:R_Axial_Power_L20.0mm_W6.4mm', '1:+5V 2:OUT'], ['R9', '10k', R, '1:+5V 2:GND']]), { '+5V': 5 }), src = { sources: [{ net: '+5V', volts: 5 }] }
  const lines = (b = s.board!) => { const r = boardRelease(b); return { r, all: [...r.blockers.map(g => `${g.title}: ${g.detail}`), ...r.todo] } }, hot = (x: string[]) => x.find(t => /^Simulation: Q1/.test(t)), stale = (x: string[]) => x.find(t => /Simulation nach der Änderung nicht neu gerechnet/.test(t))
  s.board = b0; const f = sim(src) as { findings: { title: string; state: string }[] }; ok(f.findings.some(x => /Q1.*überlastet|Q1: etwa/.test(x.title)), `Simulation: ${f.findings.map(x => x.title).join(' | ')}`)
  const was = lines(); ok(hot(was.all) && was.r.verdict !== 'bestellfertig', `im Urteil: ${hot(was.all)}`); const b1 = s.board!
  const part = (ref: string, value: string): Board => ({ ...b1, footprints: b1.footprints.map(x => x.ref === ref ? { ...x, value } : x) }), less = lines(part('R1', '1k')); ok(stale(less.all) && !hot(less.all), `Lastwiderstand geändert: ${stale(less.all)}`)
  ok(stale(lines(part('Q1', 'AO3400A')).all), 'anderer Transistor: nicht neu gerechnet'); ok(hot(lines({ ...b1, footprints: b1.footprints.map(x => ({ ...x, at: { x: x.at.x + 1, y: x.at.y } })) }).all), 'nur verschoben: gilt weiter'); ok(hot(lines(part('R9', '10k')).all), 'nichts am Teil geändert: gilt weiter')
  ok(!lines({ ...b1, footprints: b1.footprints.filter(x => x.ref !== 'Q1') }).all.some(t => /Simulation/.test(t) && /Q1/.test(t)), 'Teil entfernt: erledigt')
  s.board = part('R1', '1k'); sim(src); ok(!lines().all.some(t => /Simulation.*Q1/.test(t)), 'mit 1 kΩ neu gerechnet: erledigt')
  s.board = b1; sim({ ...src, auto_sources: false, sources: [] }); ok(hot(lines().all), 'ohne die Quelle gerechnet: bleibt stehen')
  s.board = b1; sim({ nets: ['OUT'], ...src }, 'sim_run'); ok(hot(lines().all), 'sim_run mit denselben Angaben: bleibt zu heiß')
  s.board = b0; const t = sim({ sources: [{ net: '+5V', volts: 12 }] }); ok(/Versuch/.test(String(t.in_verdict)) && !hot(lines().all), `Versuch mit 12 V am 5-V-Netz zählt nicht, und die Antwort sagt es: ${t.in_verdict}`)
  const back = loadProject(saveProject(b1)) as unknown as { board?: Board }; ok(hot(lines(back.board ?? back as unknown as Board).all), 'nach Speichern und Öffnen noch da')
}
console.log('Stromschiene über nur einem Teil der Strecke')
{
  /** 65 mm Bahn mit 4 mm, Schiene 12 × 3 mm von a bis z */
  const state = (a: number, z: number, w = 4) => {
    const b = schaltung([['X1', 'M5', 'TH-4', '1:PGND 2:PGND'], ['X2', 'M5', 'TH-4', '1:PGND 2:PGND'], ['CU1', 'Stromschiene PGND Cu 12 × 3 × 70 mm', 'Schiene', '1:PGND 2:PGND']]), n = b.nets.indexOf('PGND'), put = (ref: string, l: number[]) => b.footprints.find(f => f.ref === ref)!.pads.forEach((p, i) => { p.type = 'thru'; p.drill = { d: 1.5 } as never; p.layers = ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask']; p.size = { x: 4, y: 4 }; p.at = { x: l[i], y: 20 } })
    put('X1', [5, 5]); put('X2', [70, 70]); put('CU1', [a, z]); for (let x = 5; x < 70; x += 5) b.tracks.push({ layer: 'F.Cu', a: { x, y: 20 }, b: { x: x + 5, y: 20 }, w, net: n })
    const y = amps(b, { PGND: 80 }); return measuredState({ ...y, measured: { copper: [{ net: 'PGND', amps: 80, j: 320, layer: 'F.Cu', x: 50, y: 20, key: copperKey(y, n) }], parts: [] } })
  }
  const part = state(5, 30), all = state(5, 70), mid = state(30, 70); ok(part.gates.length === 1 && !part.open.some(t => /Stromschiene/.test(t)), `Schiene von 5 bis 30 mm: ${part.gates[0]?.detail.slice(0, 80) ?? 'entschuldigt'}`); ok(mid.gates.length === 1, 'Schiene von 30 bis 70 mm: sperrt'); ok(!all.gates.length && all.open.some(t => /CU1/.test(t)), 'Schiene über die ganze Strecke: nicht geprüft, sperrt nicht')
}
console.log(failed ? `${failed} Prüfungen fehlgeschlagen` : 'alle Prüfungen bestanden'); process.exit(failed ? 1 : 0)
