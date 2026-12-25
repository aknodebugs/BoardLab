// Gemeinsamer Unterbau für Oberfläche und MCP-Werkzeuge: Platine → Simulationsnetz, Verläufe rechnen, Berichte kürzen.
import type { Board } from '../model'
import { translateBoard, type SimLoad, type SimSource, type Translation } from './translate'
import { compile } from './netlist'
import { packOptions } from './engine'
import { metricOf, periodOf, runCompiled, signalOf, statusText, unitOf, windowOf, type Probe } from './analysis'
import { METHOD_DC, METHOD_TRAN, simBasis } from './origin'
import type { Basis } from '../calc/basis'

// Alles, was Oberfläche und Werkzeuge brauchen, an einer Stelle
export { evaluate, faultAnalysis, monteCarlo } from './analysis'
export type { FaultOptions, FaultResult, McOptions, McResult, Metric, Probe, Spec } from './analysis'
export { acSweep, loopGains } from './ac'
export type { AcPoint, AcResult, AcSpan, LoopReport, LoopResult } from './ac'
export { operatingPoint, powerByPart, probesOf, startup, sweep } from './studies'
export type { NetState, OperatingPoint, PartPower, PowerResult, StartupRail, StartupResult, SweepResult } from './studies'

export interface SimSetup {
  sources?: SimSource[]
  loads?: SimLoad[]
  /** Kennungen geschlossener Taster/Schalter */
  closed?: string[]
  /** Stellung der Potentiometer (Kennung → 0 … 1), ohne Angabe Mittelstellung */
  pots?: Record<string, number>
  /** Bausteine ohne Modell nicht als Stromverbraucher rechnen */
  icLoads?: boolean
  /** Einspeisung aus Netznamen/Steckern ableiten (Standard: nur wenn keine eigene Einspeisung angegeben ist) */
  auto?: boolean
}

export interface Prepared { tr: Translation; values: Record<string, string> }
export function prepare(board: Board, s: SimSetup = {}): Prepared {
  const tr = translateBoard(board, { sources: s.sources?.length ? s.sources : undefined, loads: s.loads, closed: Object.fromEntries((s.closed ?? []).map(r => [r, true])), auto: s.auto, pots: s.pots, icLoads: s.icLoads })
  const values: Record<string, string> = {}
  for (const f of board.footprints) if (f.ref) values[f.ref] = f.value
  return { tr, values }
}

/** Kurzfassung der Übersetzung für Berichte: was simuliert wird, was nicht, was geschätzt ist */
export function describe(tr: Translation) {
  const by = (st: string) => tr.parts.filter(p => p.status === st)
  // nachgeschlagene Datenblattwerte getrennt von Richtwerten und Annahmen
  const split = (est?: Record<string, string>) => {
    const v = Object.values(est ?? {}), ds = v.filter(x => /^Datenblatt/.test(x)), rest = v.filter(x => !/^Datenblatt/.test(x))
    return { ...(rest.length ? { estimated: rest } : {}), ...(ds.length ? { from_datasheet: ds } : {}) }
  }
  return {
    simulated: tr.parts.filter(p => p.status === 'simuliert' || p.status === 'angenommen').map(p => ({ ref: p.ref, value: p.value, model: p.model, ...split(p.est) })),
    not_simulated: by('nicht simuliert').map(p => ({ ref: p.ref, value: p.value, reason: p.model })),
    not_populated: by('nicht bestückt').map(p => p.ref),
    no_effect: by('ohne Wirkung').map(p => p.ref),
    sources: tr.sources.map(s => ({ net: s.net, volts: Number.isFinite(s.v) ? s.v : null, basis: s.how, assumed: s.assumed })),
    warnings: tr.warnings,
    nodes: tr.netlist.nodes.length - 1, elements: tr.netlist.elems.length
  }
}

export interface Trace { label: string; unit: 'V' | 'A'; y: Float64Array }
export interface TraceResult {
  t: Float64Array; traces: Trace[]
  /** Kennwerte über die zweite Hälfte des Zeitbereichs (ganze Perioden), damit das Einschwingen draußen bleibt; peakLo/peakHi über alles */
  stats: { label: string; unit: string; min: number; max: number; mean: number; rms: number; final: number; peakLo: number; peakHi: number }[]
  status: number; engine: 'rust' | 'ts'; ms: number
  conv: { steps: number; rejected: number; newtonFailures: number; forced: number; newtonIterations: number; dcMethod: string; switchOscillation: number }
  /** Klartext zur Konvergenz (leer = in Ordnung) */
  notes: string[]
  basis?: Basis
}
const DC_METHOD = ['direkt', 'Quellenfahren', 'Gmin-Fahren', 'nicht konvergiert', 'nicht lösbar']

/** Verläufe (oder Arbeitspunkt bei tstop = 0) für mehrere Messorte */
export function runTraces(nl: Translation['netlist'], probes: Probe[], o: { tstop: number; zero?: boolean; method?: 1 | 2; dtMax?: number; maxSteps?: number }): TraceResult {
  const sigs = probes.map(p => ({ p, s: signalOf(nl, p) })).filter(x => x.s) as { p: Probe; s: NonNullable<ReturnType<typeof signalOf>> }[]
  if (!sigs.length) throw new Error('Keiner der Messorte kommt im Simulationsnetz vor.')
  const t0 = Date.now()
  const c = compile(nl)
  const r = runCompiled(c, packOptions({ tstop: o.tstop, uic: o.zero, method: o.method, dtMax: o.dtMax, maxSteps: o.maxSteps }, c, sigs.length), Int32Array.from(sigs.map(x => x.s.idx)))
  const np = sigs.length
  const traces: Trace[] = sigs.map((x, j) => ({ label: x.s.label, unit: unitOf(x.p), y: Float64Array.from({ length: r.t.length }, (_, k) => x.s.sign * r.data[k * np + j]) }))
  const win = r.status === 0 ? windowOf(nl, o.tstop, 0.5) : 1
  const stats = sigs.map((x, j) => {
    const m = (metric: Parameters<typeof metricOf>[4], w = win) => metricOf(r.t, r.data, np, j, metric, w, x.s.sign)
    return { label: x.s.label, unit: unitOf(x.p), min: m('min'), max: m('max'), mean: m('mean'), rms: m('rms'), final: m('final'), peakLo: m('min', 1), peakHi: m('max', 1) }
  })
  const st = r.stats, notes: string[] = []
  if (!nl.elems.some(e => (e.t === 'V' || e.t === 'I') && !(e.wave.kind === 'dc' && e.wave.v === 0))) notes.push('Keine Einspeisung im Simulationsnetz: Alle Werte sind nur deshalb 0 und kein Ergebnis.')
  const why = statusText(r, nl)
  if (why) notes.push(why)
  const ac = nl.elems.filter(e => (e.t === 'V' || e.t === 'I') && e.wave.kind !== 'dc').map(e => e.ref)
  if (!(o.tstop > 0) && ac.length) notes.push(`${ac.join(', ')}: Wechselspannung oder Takt. Der Arbeitspunkt rechnet nur mit dem Augenblickswert beim Start (Sinus: 0 V) – dafür den Zeitverlauf rechnen.`)
  // Spule und Diode eines Aufwärtswandlers tragen im Mittelwertmodell nicht ihren wirklichen Strom
  for (const p of probes) if (p.kind === 'i') { const s = nl.elems.find(e => e.ref === p.ref && e.meta?.inside)?.meta?.inside; if (s) notes.push(`I(${p.ref}): ${s}.`) }
  if (st[7] > 0 && st[3] > 0) notes.push(`Gesteuerte Schalter fanden in ${st[7]} Schritt(en) keinen eindeutigen Zustand (pendeln um ihre Schwelle).`)
  // Bricht eine Einspeisung ein, stimmt meist das Modell nicht (Polung, Kurzschluss) – sonst sähen die Folgewerte wie echte Ergebnisse aus
  if (r.status === 0) for (let i = 0; i < nl.elems.length; i++) {
    const e = nl.elems[i]
    if (e.t !== 'V' || e.wave.kind !== 'dc' || !(e.rs > 0) || !(Math.abs(r.cur[i]) * e.rs > 0.1 * Math.abs(e.wave.v))) continue
    const at = e.a, top = nl.elems.map((x, k) => ({ x, i: Math.abs(r.cur[k]) })).filter(q => q.x !== e && 'a' in q.x && (q.x.a === at || ('b' in q.x ? q.x.b : q.x.k) === at)).sort((p, q) => q.i - p.i)[0]
    const num = (v: number) => v.toPrecision(3).replace('.', ',')
    notes.push(`${e.ref.startsWith('Quelle ') ? 'Einspeisung ' + e.ref.slice(7) : e.ref} bricht am Ende um mehr als 10 % ein (${num(Math.abs(r.cur[i]))} A${top ? `, der größte Teil fließt über ${top.x.ref}` : ''}). Meist liegt das am Modell: Polung, Kurzschluss oder Innenwiderstand prüfen.`)
  }
  for (const s of stats) {
    const abs = Math.max(Math.abs(s.min), Math.abs(s.max)), pk = Math.abs(s.peakLo) > Math.abs(s.peakHi) ? s.peakLo : s.peakHi
    if (o.tstop > 0 && r.status === 0 && Math.abs(pk) > 1.1 * abs + 1e-3) notes.push(`${s.label} erreicht beim Einschwingen ${pk.toPrecision(3).replace('.', ',')} ${s.unit}, danach höchstens ${abs.toPrecision(3).replace('.', ',')} ${s.unit}.`)
  }
  const T = periodOf(nl)
  if (o.tstop > 0 && T !== undefined && o.tstop < T) notes.push(`Der Zeitbereich ist kürzer als eine Periode (${(T * 1000).toPrecision(3).replace('.', ',')} ms): Mittel- und Effektivwert gelten nur für diesen Ausschnitt.`)
  const method = !(o.tstop > 0) ? METHOD_DC : METHOD_TRAN + (T !== undefined && o.tstop >= T ? ` Kennwerte über die letzten ${Math.round(win * o.tstop / T)} ganzen Perioden.` : ' Kennwerte über die zweite Hälfte des Zeitbereichs.')
  return {
    t: r.t, traces, stats, status: r.status, engine: r.engine, ms: Date.now() - t0, notes, basis: simBasis(nl, method),
    conv: { steps: st[0], rejected: st[1], newtonFailures: st[2], forced: st[3], newtonIterations: st[4], dcMethod: DC_METHOD[st[5]] ?? '?', switchOscillation: st[7] }
  }
}

/** höchstens n Punkte (gleichmäßig, Anfang und Ende bleiben) */
export function decimate(t: ArrayLike<number>, y: ArrayLike<number>, n: number): [number, number][] {
  const len = t.length, out: [number, number][] = []
  if (len <= n) { for (let i = 0; i < len; i++) out.push([t[i], y[i]]); return out }
  for (let k = 0; k < n; k++) { const i = Math.round(k * (len - 1) / (n - 1)); out.push([t[i], y[i]]) }
  return out
}
