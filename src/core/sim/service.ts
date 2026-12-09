// Gemeinsamer Unterbau für Oberfläche und MCP-Werkzeuge: Platine → Simulationsnetz, Verläufe rechnen, Berichte kürzen.
import type { Board } from '../model'
import { translateBoard, type SimLoad, type SimSource, type Translation } from './translate'
import { compile } from './netlist'
import { packOptions } from './engine'
import { metricOf, runCompiled, signalOf, unitOf, type Probe } from './analysis'

export interface SimSetup {
  sources?: SimSource[]
  loads?: SimLoad[]
  /** Kennungen geschlossener Taster/Schalter */
  closed?: string[]
  /** Einspeisung aus Netznamen/Steckern ableiten (Standard: nur wenn keine eigene Einspeisung angegeben ist) */
  auto?: boolean
}

export interface Prepared { tr: Translation; values: Record<string, string> }
export function prepare(board: Board, s: SimSetup = {}): Prepared {
  const tr = translateBoard(board, { sources: s.sources?.length ? s.sources : undefined, loads: s.loads, closed: Object.fromEntries((s.closed ?? []).map(r => [r, true])), auto: s.auto })
  const values: Record<string, string> = {}
  for (const f of board.footprints) if (f.ref) values[f.ref] = f.value
  return { tr, values }
}

/** Kurzfassung der Übersetzung für Berichte: was simuliert wird, was nicht, was geschätzt ist */
export function describe(tr: Translation) {
  const by = (st: string) => tr.parts.filter(p => p.status === st)
  return {
    simulated: tr.parts.filter(p => p.status === 'simuliert' || p.status === 'angenommen').map(p => ({ ref: p.ref, value: p.value, model: p.model, ...(p.est ? { estimated: Object.values(p.est) } : {}) })),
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
  stats: { label: string; unit: string; min: number; max: number; mean: number; rms: number; final: number }[]
  status: number; engine: 'rust' | 'ts'; ms: number
  conv: { steps: number; rejected: number; newtonFailures: number; forced: number; newtonIterations: number; dcMethod: string; switchOscillation: number }
  /** Klartext zur Konvergenz (leer = in Ordnung) */
  notes: string[]
}
const DC_METHOD = ['direkt', 'Quellenfahren', 'Gmin-Fahren', 'nicht konvergiert']

/** Verläufe (oder Arbeitspunkt bei tstop = 0) für mehrere Messorte */
export function runTraces(nl: Translation['netlist'], probes: Probe[], o: { tstop: number; zero?: boolean; method?: 1 | 2; dtMax?: number; maxSteps?: number }): TraceResult {
  const sigs = probes.map(p => ({ p, s: signalOf(nl, p) })).filter(x => x.s) as { p: Probe; s: NonNullable<ReturnType<typeof signalOf>> }[]
  if (!sigs.length) throw new Error('Keiner der Messorte kommt im Simulationsnetz vor.')
  const t0 = Date.now()
  const c = compile(nl)
  const r = runCompiled(c, packOptions({ tstop: o.tstop, uic: o.zero, method: o.method, dtMax: o.dtMax, maxSteps: o.maxSteps }), Int32Array.from(sigs.map(x => x.s.idx)))
  const np = sigs.length
  const traces: Trace[] = sigs.map((x, j) => ({ label: x.s.label, unit: unitOf(x.p), y: Float64Array.from({ length: r.t.length }, (_, k) => x.s.sign * r.data[k * np + j]) }))
  const stats = sigs.map((x, j) => {
    const m = (metric: Parameters<typeof metricOf>[4]) => metricOf(r.t, r.data, np, j, metric, 1, x.s.sign)
    return { label: x.s.label, unit: unitOf(x.p), min: m('min'), max: m('max'), mean: m('mean'), rms: m('rms'), final: m('final') }
  })
  const st = r.stats, notes: string[] = []
  if (r.status === 1) notes.push('Der Gleichstrom-Arbeitspunkt hat nicht konvergiert – die Werte sind unzuverlässig.')
  if (r.status === 2) notes.push(`${st[3]} Zeitschritt(e) ohne Konvergenz mussten erzwungen werden – die Werte dort sind unzuverlässig.`)
  if (r.status === 3) notes.push('Die Schrittgrenze wurde erreicht, bevor die Endzeit erreicht war – kürzeren Zeitbereich wählen.')
  if (st[7] > 0) notes.push(`Gesteuerte Schalter pendelten in ${st[7]} Schritt(en) zwischen zwei Zuständen.`)
  return {
    t: r.t, traces, stats, status: r.status, engine: r.engine, ms: Date.now() - t0, notes,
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
