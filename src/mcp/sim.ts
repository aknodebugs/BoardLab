// Schaltungssimulation für den MCP-Server und den Assistenten (Logik in src/core/sim). Lesen nur; das Projekt bleibt unverändert.
// Modell, kein Ersatz für Messung oder SPICE: Der Bericht nennt immer, was nicht simuliert wurde und welche Werte geschätzt sind.
import type { Board } from '../core/model'
import { prepare, describe, runTraces, decimate, type SimSetup } from '../core/sim/service'
import { faultAnalysis, monteCarlo, METRIC_TEXT, type Metric, type Probe, type Spec } from '../core/sim/analysis'
import { toSpice } from '../core/sim/netlist'

const r = (v: number, d = 6) => Number.isFinite(v) ? +v.toPrecision(d) : null
export interface SimCommon {
  sources?: { net: string; volts: number; series_ohm?: number }[]
  loads?: { net: string; ohm?: number; amp?: number }[]
  closed?: string[]
  auto_sources?: boolean
}
const setup = (a: SimCommon): SimSetup => ({
  sources: a.sources?.map(s => ({ net: s.net, v: s.volts, rs: s.series_ohm })), loads: a.loads?.map(l => ({ net: l.net, r: l.ohm, i: l.amp })), closed: a.closed, auto: a.auto_sources
})
const probeOf = (a: { net?: string; ref?: string }): Probe => {
  if (a.net && a.ref) throw new Error('Entweder net (Spannung) oder ref (Strom durch ein Bauteil) angeben, nicht beides.')
  if (a.net) return { kind: 'v', net: a.net }
  if (a.ref) return { kind: 'i', ref: a.ref }
  throw new Error('net (Spannung an einem Netz) oder ref (Strom durch ein Bauteil) angeben.')
}
const HONEST = 'Modell mit idealisierten Bauteilen (geschätzte Werte sind gekennzeichnet) – kein Ersatz für Messung oder SPICE.'

export interface SimRunArgs extends SimCommon { nets?: string[]; currents?: string[]; tstop_ms?: number; start_from_zero?: boolean; method?: 'euler' | 'trapez'; points?: number }
export function simRun(board: Board, a: SimRunArgs) {
  const { tr } = prepare(board, setup(a))
  const probes: Probe[] = [...(a.nets ?? []).map(n => ({ kind: 'v', net: n }) as Probe), ...(a.currents ?? []).map(c => ({ kind: 'i', ref: c }) as Probe)]
  if (!probes.length) throw new Error('nets (Netznamen) und/oder currents (Bauteilkennungen) angeben, die gemessen werden sollen.')
  const missing = probes.filter(p => p.kind === 'v' ? !tr.netlist.nodes.includes(p.net) && !/^(GND|0V)/i.test(p.net) : !tr.netlist.elems.some(e => e.ref === p.ref && !e.meta?.aux)).map(p => p.kind === 'v' ? p.net : p.ref)
  const tstop = (a.tstop_ms ?? 0) / 1000
  const res = runTraces(tr.netlist, probes, { tstop, zero: a.start_from_zero, method: a.method === 'euler' ? 1 : 2 })
  return {
    note: HONEST,
    mode: tstop > 0 ? `Zeitverlauf bis ${a.tstop_ms} ms (${a.method === 'euler' ? 'Backward-Euler' : 'Trapez'}, ${a.start_from_zero ? 'Start bei 0' : 'Start aus dem Arbeitspunkt'})` : 'Gleichstrom-Arbeitspunkt',
    results: res.stats.map(s => ({ signal: s.label, unit: s.unit, final: r(s.final), min: r(s.min), max: r(s.max), mean: r(s.mean), rms: r(s.rms) })),
    ...(tstop > 0 ? { waveforms: res.traces.map(t => ({ signal: t.label, unit: t.unit, points_t_s_value: decimate(res.t, t.y, Math.min(400, a.points ?? 100)).map(([x, y]) => [r(x, 6), r(y, 6)]) })) } : {}),
    convergence: { ok: res.status === 0, engine: res.engine === 'rust' ? 'Rust-Kern' : 'TypeScript', ms: res.ms, ...res.conv, notes: res.notes },
    ...(missing.length ? { not_found: missing } : {}),
    model: describe(tr)
  }
}

export interface SimMcArgs extends SimCommon {
  net?: string; ref?: string; metric?: Metric; tstop_ms?: number; runs?: number; seed?: number; distribution?: 'gauss' | 'uniform'; sigma_divisor?: number
  tolerances_percent?: Record<string, number>; only?: string[]; start_from_zero?: boolean
}
export function simMonteCarlo(board: Board, a: SimMcArgs) {
  const probe = probeOf(a)
  const { tr, values } = prepare(board, setup(a))
  const metric: Metric = a.metric ?? ((a.tstop_ms ?? 0) > 0 ? 'mean' : 'dc')
  const spec: Spec = { probe, metric, tstop: (a.tstop_ms ?? 0) / 1000, opts: a.start_from_zero ? { uic: true } : undefined }
  const runs = Math.max(10, Math.min(5000, Math.round(a.runs ?? 500)))
  const mc = monteCarlo(tr.netlist, spec, { runs, seed: a.seed ?? 1, dist: a.distribution, sigmaDiv: a.sigma_divisor, values, tol: a.tolerances_percent ? Object.fromEntries(Object.entries(a.tolerances_percent).map(([k, v]) => [k, v / 100])) : undefined, only: a.only })
  const u = mc.unit
  return {
    note: HONEST,
    quantity: `${mc.label} – ${METRIC_TEXT[metric]}`, unit: u,
    nominal: r(mc.nominal), runs: mc.runs, failed_runs: mc.failed, seed: mc.seed, distribution: mc.dist === 'gauss' ? `Normalverteilung, Toleranzband = ±${mc.sigmaDiv}σ` : 'gleichverteilt im Toleranzband',
    statistics: { mean: r(mc.stats.mean), std: r(mc.stats.std), min: r(mc.stats.min), max: r(mc.stats.max), percentiles: Object.fromEntries(Object.entries(mc.stats.p).map(([k, v]) => [k, r(v)])) },
    histogram: { from: r(mc.hist.lo), to: r(mc.hist.hi), counts: mc.hist.counts },
    influence: mc.influence.slice(0, 8).map(i => ({ ref: i.ref, tolerance_percent: +(i.tol * 100).toPrecision(3), tolerance_basis: i.why, correlation: r(i.corr, 3), variance_share: r(i.share, 3) })),
    assumptions: mc.assumptions,
    engine: mc.engine === 'rust' ? 'Rust-Kern' : 'TypeScript',
    model: describe(tr)
  }
}

export interface SimFaultArgs extends SimCommon {
  net?: string; ref?: string; metric?: Metric; tstop_ms?: number; band_percent?: number; min?: number; max?: number; only?: string[]; limit?: number; start_from_zero?: boolean
  tolerances_percent?: Record<string, number>
}
export function simFaults(board: Board, a: SimFaultArgs) {
  const probe = probeOf(a)
  const { tr, values } = prepare(board, setup(a))
  const metric: Metric = a.metric ?? ((a.tstop_ms ?? 0) > 0 ? 'mean' : 'dc')
  const spec: Spec = { probe, metric, tstop: (a.tstop_ms ?? 0) / 1000, opts: a.start_from_zero ? { uic: true } : undefined }
  const fa = faultAnalysis(tr.netlist, spec, { rel: a.band_percent !== undefined ? a.band_percent / 100 : undefined, min: a.min, max: a.max, only: a.only, values, tol: a.tolerances_percent ? Object.fromEntries(Object.entries(a.tolerances_percent).map(([k, v]) => [k, v / 100])) : undefined })
  const lim = Math.max(1, Math.min(200, a.limit ?? 40))
  const out = fa.rows.filter(x => x.outside)
  return {
    note: HONEST,
    quantity: `${fa.label} – ${METRIC_TEXT[metric]}`, unit: fa.unit, nominal: r(fa.nominal), allowed_range: { min: r(fa.lo), max: r(fa.hi) },
    faults_checked: fa.checked, faults_outside_range: out.length,
    outside_range: out.slice(0, lim).map(x => ({ ref: x.ref, fault: x.text, value: r(x.value), change: r(x.delta), change_percent: r(x.deltaRel * 100, 4), ...(x.note ? { note: x.note } : {}) })),
    within_range: fa.rows.length - out.length,
    not_faultable: fa.skipped,
    engine: fa.engine === 'rust' ? 'Rust-Kern' : 'TypeScript',
    model: describe(tr)
  }
}

export interface SimSpiceArgs extends SimCommon { tstop_ms?: number; nets?: string[] }
export function simSpice(board: Board, a: SimSpiceArgs) {
  const { tr } = prepare(board, setup(a))
  return { note: 'Netzliste im SPICE-Format (.cir). Nur Text; mit ngspice nicht geprüft. Nicht simulierte Bauteile fehlen darin.', spice: toSpice(tr.netlist, { title: board.name, tstop: a.tstop_ms ? a.tstop_ms / 1000 : undefined, probes: a.nets }), model: describe(tr) }
}
