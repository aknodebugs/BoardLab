// MCP-Werkzeug sim_analyze und die Zusätze der übrigen Simulationswerkzeuge an einer selbst gebauten Schaltung mit Handrechnung.
//   npx tsx tests/simTools.ts
import type { Board, Footprint } from '../src/core/model'
import { simAnalyze, simFaults, simRun } from '../src/mcp/sim'
let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const near = (a: unknown, b: number, tol: number) => typeof a === 'number' && Math.abs(a - b) <= tol
const nets = ['', 'GND']
const f = (ref: string, value: string, pads: string): Footprint => ({ ref, value, lib: '', at: { x: 0, y: 0 }, rot: 0, side: 'top', graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false,
  pads: pads.split(' ').map((net, i) => { let n = nets.indexOf(net); if (n < 0) { nets.push(net); n = nets.length - 1 } return { num: String(i + 1), type: 'smd', shape: 'rect', at: { x: i, y: 0 }, local: { x: i, y: 0 }, size: { x: 1, y: 1 }, rot: 0, layers: ['F.Cu'], net: n } }) } as unknown as Footprint)
// Tiefpass 1 kΩ / 1 µF an 10 V, dahinter 1 kΩ gegen Masse: 5 V, Grenzfrequenz 1/(2π · 500 Ω · 1 µF) = 318 Hz, 25 mW je Widerstand
const footprints = [f('J1', 'Klemme', 'VIN GND'), f('R1', '1k', 'VIN OUT'), f('R2', '1k', 'OUT GND'), f('C1', '1u', 'OUT GND'), f('U1', 'XYZ999', 'SIG GND')]
const b = { name: 't', source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: {}, outline: [], bbox: { minX: 0, minY: 0, maxX: 1, maxY: 1 }, graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints, nets, warnings: [] } as unknown as Board
const src = { sources: [{ net: 'VIN', volts: 10, series_ohm: 0 }] }
type Any = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const op = simAnalyze(b, { kind: 'operating_point', ...src }) as Any
ok(near(op.nets.find((n: Any) => n.net === 'OUT')?.volts, 5, 1e-3) && op.basis?.method, `Arbeitspunkt 5 V (${op.nets.find((n: Any) => n.net === 'OUT')?.volts})`)
const p = simAnalyze(b, { kind: 'power', ...src }) as Any
ok(near(p.parts.find((x: Any) => x.ref === 'R1')?.watts, 0.025, 1e-4), 'Leistung 25 mW je Widerstand')
const fr = simAnalyze(b, { kind: 'frequency', net: 'OUT', source: 'VIN', from: 10, to: 1e4, steps: 20, ...src }) as Any
ok(near(fr.corner_hz[0], 318.3, 8), `Grenzfrequenz ${fr.corner_hz[0]} Hz (soll 318; die Kapazität darf unter Spannung etwas sinken)`)
const sw = simAnalyze(b, { kind: 'sweep', vary: 'R2', from: 1000, to: 3000, steps: 3, net: 'OUT', ...src }) as Any
ok(near(sw.points[2][1], 7.5, 1e-3) && near(sw.points[0][1], 5, 1e-3), 'Kennlinie: 3 kΩ gibt 7,5 V')
const st = simAnalyze(b, { kind: 'startup', net: 'OUT', ramp_ms: 0.001, ...src }) as Any
ok(st.ok && near(st.rails[0].t90_ms, 500e-6 * Math.log(10) * 1000, 0.06), `Einschalten: 90 % nach ${st.rails[0].t90_ms} ms (soll 1,15)`)
ok((() => { try { simAnalyze(b, { kind: 'sweep', net: 'OUT', ...src }); return false } catch (e) { return /vary/.test((e as Error).message) } })(), 'fehlende Angabe wird benannt')
ok((() => { try { simAnalyze(b, { kind: 'power' }); return false } catch (e) { return /Einspeisung/.test((e as Error).message) } })(), 'ohne Einspeisung ein Fehler statt lauter Nullen')
const run = simRun(b, { nets: ['OUT'], tstop_ms: 1, start_from_zero: true, ...src }) as Any
ok(typeof run.results[0].peak_high === 'number' && !!run.basis?.limits?.length, 'sim_run nennt Spitzen und Grenzen des Modells')
const fl = simFaults(b, { net: 'OUT', ...src }) as Any
ok(fl.faults_checked === fl.faults_outside_range + fl.not_solvable + fl.within_range, `Fehlerfälle gehen auf: ${fl.faults_checked} = ${fl.faults_outside_range} + ${fl.not_solvable} + ${fl.within_range}`)
{ // C1 ohne Nennspannung und U1 ohne Modell sind nicht beurteilt; R1/R2 mit 25 mW sind kein Befund
  const fi = simAnalyze(b, { kind: 'findings', ...src }) as Any
  ok(Array.isArray(fi.findings) && fi.unknown.some((x: Any) => /Nennspannung von C1/.test(x.what)) && /nicht beurteilt/.test(fi.verdict) && fi.unknown.some((x: Any) => /Leiterbahnen/.test(x.what)) && !!fi.basis, `Befunde und Unbekanntes: ${fi.verdict}`)
  const hot = simAnalyze({ ...b, footprints: [f('J1', 'Klemme', 'VIN GND'), f('C1', '10uF 6.3V', 'VIN GND'), f('R1', '1k', 'VIN GND')] } as Board, { kind: 'operating_point', ...src }) as Any, h = hot.findings.find((x: Any) => x.refs?.[0] === 'C1')
  ok(h?.state === 'error' && h.value === '10 V' && h.limit === 'höchstens 6,3 V' && h.limit_from === 'Nennspannung', `Befund mit Wert, Grenze und Herkunft: ${h?.title}`)
  ok(st.peaks?.length > 0 && near(st.peaks.find((x: Any) => /OUT/.test(x.signal))?.high, 5, 0.05) && fl.peaks.high >= 9.9 && Array.isArray(run.unknown) && Array.isArray(run.findings), 'Spitzenwerte beim Einschalten und über alle Einzelfehler (R1 kurz: 10 V)')
}
console.log(failed ? `\n${failed} Tests fehlgeschlagen` : '\nAlle Tests bestanden'); process.exit(failed ? 1 : 0)
