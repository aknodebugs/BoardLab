// Schaltungssimulation für den MCP-Server und den Assistenten (Logik in src/core/sim). Lesen nur; das Projekt bleibt unverändert.
// Modell, kein Ersatz für Messung oder SPICE: Der Bericht nennt immer, was nicht simuliert wurde und welche Werte geschätzt sind.
import type { Board } from '../core/model'
import { prepare, describe, runTraces, decimate, acSweep, loopGains, operatingPoint, powerByPart, startup, sweep, type SimSetup } from '../core/sim/service'
import type { Basis } from '../core/calc/basis'
import { netCurrents } from '../core/current/ampacity'
import { netLeaf } from '../core/netNames'
import { statedVolts } from '../core/parts/resolve'
import { givenOf, simNotes, type SimRun } from '../core/review/simNotes'
import { faultAnalysis, monteCarlo, METRIC_TEXT, type Metric, type Probe, type Spec } from '../core/sim/analysis'
import { toSpice } from '../core/sim/netlist'
import { AMBIENT, missingOf, snapshot, type BenchSim, type Snapshot } from '../core/review/benchState'
import { benchFindings, copperFindings, copperRows, firmwareFindings, loopFindings, sortFindings, verdict, type BenchFinding } from '../core/review/findings'

const r = (v: number, d = 6) => Number.isFinite(v) ? +v.toPrecision(d) : null
export interface SimCommon {
  sources?: { net: string; volts: number; series_ohm?: number }[]
  loads?: { net: string; ohm?: number; amp?: number }[]
  closed?: string[]
  auto_sources?: boolean
  /** Potentiometer: Kennung → Stellung in Prozent */
  pots_percent?: Record<string, number>
  /** false: Bausteine ohne Modell nicht mit ihrer typischen Stromaufnahme rechnen */
  ic_loads?: boolean
}
/** längster Zeitbereich (ms): darüber rechnet der Löser zu lange */
const TSTOP_MAX = 10_000
/** Angaben prüfen, bevor gerechnet wird: Netze und Bauteile, die es nicht gibt, sind ein Fehler und kein leeres Ergebnis */
function check(b: Board, a: SimCommon & { tstop_ms?: number; band_percent?: number; min?: number; max?: number; only?: string[]; tolerances_percent?: Record<string, number>; sigma_divisor?: number }) {
  const num = (v: number | undefined, lo: number, hi: number, what: string, atLo = false) => { if (v !== undefined && !((atLo ? v >= lo : v > lo) && v <= hi)) throw new Error(`${what} muss ${atLo ? 'mindestens' : 'größer als'} ${lo} und höchstens ${hi.toLocaleString('de-DE')} sein.`) }
  num(a.tstop_ms, 0, TSTOP_MAX, 'tstop_ms (ms)'); num(a.band_percent, 0, 1000, 'band_percent (%)'); num(a.sigma_divisor, 1, 6, 'sigma_divisor', true)
  if (a.min !== undefined && a.max !== undefined && !(a.min < a.max)) throw new Error('min muss kleiner als max sein.')
  a.sources?.forEach(s => { num(Math.abs(s.volts), 0, 1e5, `sources: Spannung an ${s.net} (V)`, true); num(s.series_ohm, 0, 1e9, `sources: series_ohm an ${s.net}`, true) })
  a.loads?.forEach(l => { if ((l.ohm === undefined) === (l.amp === undefined)) throw new Error(`loads: für ${l.net} entweder ohm oder amp angeben.`); num(l.ohm, 0, 1e12, `loads: ohm an ${l.net}`); num(l.amp, 0, 1e4, `loads: amp an ${l.net}`) })
  for (const [k, v] of Object.entries(a.tolerances_percent ?? {})) num(v, 0, 100, `tolerances_percent: ${k} (%)`, true)
  for (const [k, v] of Object.entries(a.pots_percent ?? {})) num(v, 0, 100, `pots_percent: ${k} (%)`, true)
  const refs = new Set([...b.footprints.map(f => f.ref), ...(b.schematic?.symbols ?? []).map(s => s.ref)]), bad = (a.closed ?? []).filter(x => !refs.has(x))
  if (bad.length) throw new Error(`closed: ${bad.join(', ')} gibt es nicht. Bezeichner liefert parts_table.`)
}
const setup = (a: SimCommon): SimSetup => ({
  sources: a.sources?.map(s => ({ net: s.net, v: s.volts, rs: s.series_ohm })), loads: a.loads?.map(l => ({ net: l.net, r: l.ohm, i: l.amp })), closed: a.closed, auto: a.auto_sources, icLoads: a.ic_loads,
  pots: a.pots_percent ? Object.fromEntries(Object.entries(a.pots_percent).map(([k, v]) => [k, v / 100])) : undefined
})
/** Herkunft kurz: Verfahren, geschätzte Eingaben mit Rückfrage, Grenzen */
const basisOf = (b: Basis | undefined) => b && { method: b.method, ...(b.lo !== undefined ? { low: r(b.lo) } : {}), ...(b.hi !== undefined ? { high: r(b.hi) } : {}), assumed: (b.inputs ?? []).filter(i => i.trust === 'geschaetzt' || i.trust === 'richtwert' || i.trust === 'fehlt').slice(0, 40).map(i => ({ name: i.name, value: i.value, origin: i.trust, ...(i.ask ? { ask: i.ask } : {}) })), limits: b.limits }
const probeOf = (a: { net?: string; ref?: string }): Probe => {
  if (a.net && a.ref) throw new Error('Entweder net (Spannung) oder ref (Strom durch ein Bauteil) angeben, nicht beides.')
  if (a.net) return { kind: 'v', net: a.net }
  if (a.ref) return { kind: 'i', ref: a.ref }
  throw new Error('net (Spannung an einem Netz) oder ref (Strom durch ein Bauteil) angeben.')
}
/** Befunde und Unbekanntes zur selben Schaltung im Gleichstrom-Arbeitspunkt; full = mit Kupfer, Regelschleifen und Firmware */
let put: ((r: SimRun) => void) | undefined
/** Rechnung ausführen und mitnehmen, was davon ins Gesamturteil gehört */
export function recorded<T>(run: () => T): { out: T; ran?: SimRun } { let got: SimRun | undefined; put = r => { got = r }; try { const out = run(); return { out, ...(got ? { ran: got } : {}) } } finally { put = undefined } }
/** Eine Quelle oder Last neben den Vorgaben des Projekts ist ein Versuch: Er zeigt etwas, sagt aber nichts über die Platine im Betrieb */
function ran(board: Board, a: SimCommon, p: Pick<BenchSim, 'tr'>, l: BenchFinding[]): SimRun {
  const volts = statedVolts(board), at = (n: string) => board.nets.findIndex(x => x && netLeaf(x) === netLeaf(n)), cur = netCurrents(board), de = (v: number) => String(+v.toFixed(3)).replace('.', ',')
  const off = (a.sources ?? []).flatMap(s => { const n = at(s.net), g = Object.entries(board.netVolts ?? {}).find(([k]) => netLeaf(k) === netLeaf(s.net))?.[1], v = volts(n), lo = g?.min ?? v, hi = g?.max ?? v; return v !== undefined && (Math.abs(s.volts) > Math.abs(hi!) * 1.05 + 0.01 || Math.abs(s.volts) < Math.abs(lo!) * 0.9) ? [`${s.net} mit ${de(s.volts)} V, im Projekt gelten ${de(v)} V`] : [] })
    .concat((a.loads ?? []).flatMap(x => { const c = cur.get(at(x.net))?.current; return c && x.amp && x.amp > c * 1.05 ? [`${x.net} mit ${de(x.amp)} A, im Projekt gelten ${de(c)} A`] : [] }))
  const given = givenOf({ sources: a.sources?.map(s => s.net), loads: a.loads?.map(x => x.net), closed: a.closed, auto: a.auto_sources, ics: a.ic_loads })
  return { found: simNotes(board, l, given), parts: [...new Set(p.tr.netlist.elems.filter(e => !e.meta?.aux).map(e => e.ref))], given, ...(off.length ? { trial: off.join('; ') } : {}) }
}
function judge(board: Board, a: SimCommon, p: Pick<BenchSim, 'tr' | 'values'>, full = false) {
  const sim: BenchSim = { ...p, noMax: [], missing: missingOf(p.tr, (a.loads ?? []).map(l => l.net)) }
  let s: Snapshot
  try { s = snapshot(board, sim, {}, AMBIENT) } catch (e) { return { unknown: [{ what: 'Befunde nicht gerechnet', why: (e as Error).message }], findings: [] } }
  const l: BenchFinding[] = benchFindings(s, { parts: p.tr.parts, noMax: [] }, 'typ')
  if (full && !s.error) {
    try { l.push(...copperFindings(copperRows(board, s), board, s)) } catch (e) { l.push({ id: 'copperfail', state: 'unknown', area: 'Kupfer', title: 'Kupfer nicht beurteilt', text: (e as Error).message }) }
    if (p.tr.netlist.elems.some(e => e.t === 'OP')) try { l.push(...loopFindings(loopGains(p.tr.netlist))) } catch (e) { l.push({ id: 'loopfail', state: 'unknown', area: 'Schaltung', title: 'Regelschleifen nicht beurteilt', text: (e as Error).message }) }
    l.push(...firmwareFindings(board))
  }
  if (!s.error) put?.(ran(board, a, p, l))
  const all = sortFindings(l), max = full ? 60 : 8, bad = all.filter(f => f.state === 'error' || f.state === 'warn')
  return {
    ...(full ? { verdict: verdict(all).text } : {}),
    findings: bad.slice(0, max).map(f => ({ state: f.state, area: f.area, title: f.title, ...(f.value ? { value: f.value, limit: f.limit ?? null, limit_from: f.from ?? null } : {}), text: f.text, ...(f.why ? { consequence: f.why } : {}), ...(f.todo ? { suggestion: f.todo } : {}), ...(f.refs?.length ? { refs: f.refs } : {}), ...(f.net ? { net: f.net } : {}) })),
    ...(bad.length > max ? { more_findings: bad.length - max } : {}),
    unknown: all.filter(f => f.state === 'unknown').map(f => ({ what: f.title, why: f.text, ...(f.todo ? { todo: f.todo } : {}), ...(f.refs?.length ? { refs: f.refs.slice(0, 20) } : {}) })),
    ...(full ? { ok: all.filter(f => f.state === 'ok').map(f => `${f.title}. ${f.text}`) } : {})
  }
}
const HONEST = 'Modell mit idealisierten Bauteilen (geschätzte Werte sind gekennzeichnet) – kein Ersatz für Messung oder SPICE.'

export interface SimRunArgs extends SimCommon { nets?: string[]; currents?: string[]; tstop_ms?: number; start_from_zero?: boolean; method?: 'euler' | 'trapez'; points?: number }
export function simRun(board: Board, a: SimRunArgs) {
  check(board, a)
  const prep = prepare(board, setup(a)), { tr } = prep
  const probes: Probe[] = [...(a.nets ?? []).map(n => ({ kind: 'v', net: n }) as Probe), ...(a.currents ?? []).map(c => ({ kind: 'i', ref: c }) as Probe)]
  if (!probes.length) throw new Error('nets (Netznamen) und/oder currents (Bauteilkennungen) angeben, die gemessen werden sollen.')
  const missing = probes.filter(p => p.kind === 'v' ? !tr.netlist.nodes.includes(p.net) && !/^(GND|0V)/i.test(p.net) : !tr.netlist.elems.some(e => e.ref === p.ref && !e.meta?.aux)).map(p => p.kind === 'v' ? p.net : p.ref)
  if (missing.length === probes.length) throw new Error(`${missing.join(', ')}: kommt in der Simulation nicht vor. Netze liefert schematic_netlist; ICs ohne Modell sind nicht dabei.`)
  const tstop = (a.tstop_ms ?? 0) / 1000
  const res = runTraces(tr.netlist, probes, { tstop, zero: a.start_from_zero, method: a.method === 'euler' ? 1 : 2 })
  return {
    note: HONEST,
    mode: tstop > 0 ? `Zeitverlauf bis ${a.tstop_ms} ms (${a.method === 'euler' ? 'Backward-Euler' : 'Trapez'}, ${a.start_from_zero ? 'Start bei 0' : 'Start aus dem Arbeitspunkt'})` : 'Gleichstrom-Arbeitspunkt',
    results: res.stats.map(s => ({ signal: s.label, unit: s.unit, final: r(s.final), min: r(s.min), max: r(s.max), mean: r(s.mean), rms: r(s.rms), ...(tstop > 0 ? { peak_low: r(s.peakLo), peak_high: r(s.peakHi) } : {}) })),
    ...(tstop > 0 ? { waveforms: res.traces.map(t => ({ signal: t.label, unit: t.unit, points_t_s_value: decimate(res.t, t.y, Math.max(10, Math.min(400, Math.round(a.points ?? 100)))).map(([x, y]) => [r(x, 6), r(y, 6)]) })) } : {}),
    basis: basisOf(res.basis),
    convergence: { ok: res.status === 0, engine: res.engine === 'rust' ? 'Rust-Kern' : 'TypeScript', ms: res.ms, ...res.conv, notes: res.notes },
    ...(missing.length ? { not_found: missing } : {}),
    ...judge(board, a, prep),
    model: describe(tr)
  }
}

export interface SimMcArgs extends SimCommon {
  net?: string; ref?: string; metric?: Metric; tstop_ms?: number; runs?: number; seed?: number; distribution?: 'gauss' | 'uniform'; sigma_divisor?: number
  tolerances_percent?: Record<string, number>; only?: string[]; start_from_zero?: boolean
}
export function simMonteCarlo(board: Board, a: SimMcArgs) {
  check(board, a)
  const probe = probeOf(a)
  const prep = prepare(board, setup(a)), { tr, values } = prep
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
    assumptions: mc.assumptions, basis: basisOf(mc.basis), peaks: { low: r(mc.stats.min), high: r(mc.stats.max) }, ...judge(board, a, prep),
    engine: mc.engine === 'rust' ? 'Rust-Kern' : 'TypeScript',
    model: describe(tr)
  }
}

export interface SimFaultArgs extends SimCommon {
  net?: string; ref?: string; metric?: Metric; tstop_ms?: number; band_percent?: number; min?: number; max?: number; only?: string[]; limit?: number; start_from_zero?: boolean
  tolerances_percent?: Record<string, number>
}
export function simFaults(board: Board, a: SimFaultArgs) {
  check(board, a)
  const probe = probeOf(a)
  const prep = prepare(board, setup(a)), { tr, values } = prep
  const metric: Metric = a.metric ?? ((a.tstop_ms ?? 0) > 0 ? 'mean' : 'dc')
  const spec: Spec = { probe, metric, tstop: (a.tstop_ms ?? 0) / 1000, opts: a.start_from_zero ? { uic: true } : undefined }
  const fa = faultAnalysis(tr.netlist, spec, { rel: a.band_percent !== undefined ? a.band_percent / 100 : undefined, min: a.min, max: a.max, only: a.only, values, tol: a.tolerances_percent ? Object.fromEntries(Object.entries(a.tolerances_percent).map(([k, v]) => [k, v / 100])) : undefined })
  const lim = Math.max(1, Math.min(200, a.limit ?? 40))
  // Fälle ohne Ergebnis sind weder in Ordnung noch ein gerechneter Fehler: eigene Liste
  const out = fa.rows.filter(x => x.outside && !x.unknown), open = fa.rows.filter(x => x.unknown)
  return {
    note: HONEST,
    quantity: `${fa.label} – ${METRIC_TEXT[metric]}`, unit: fa.unit, nominal: r(fa.nominal), allowed_range: { min: r(fa.lo), max: r(fa.hi) },
    faults_checked: fa.checked, faults_outside_range: out.length,
    outside_range: out.slice(0, lim).map(x => ({ ref: x.ref, fault: x.text, value: r(x.value), change: r(x.delta), change_percent: r(x.deltaRel * 100, 4), ...(x.note ? { note: x.note } : {}) })),
    not_solvable: open.length, not_solvable_cases: open.slice(0, lim).map(x => ({ ref: x.ref, fault: x.text, reason: x.note })),
    within_range: fa.rows.length - out.length - open.length, basis: basisOf(fa.basis),
    peaks: (() => { const v = fa.rows.filter(x => !x.unknown && Number.isFinite(x.value)).map(x => x.value); return v.length ? { low: r(Math.min(...v)), high: r(Math.max(...v)) } : null })(), ...judge(board, a, prep),
    not_faultable: fa.skipped,
    engine: fa.engine === 'rust' ? 'Rust-Kern' : 'TypeScript',
    model: describe(tr)
  }
}

export interface SimSpiceArgs extends SimCommon { tstop_ms?: number; nets?: string[] }
export function simSpice(board: Board, a: SimSpiceArgs) {
  check(board, a)
  const prep = prepare(board, setup(a)), { tr } = prep
  return { unknown: judge(board, a, prep).unknown, note: 'Netzliste im SPICE-Format (.cir). Nur Text; mit LTspice gegengerechnet, mit ngspice nicht ausgeführt. Nicht simulierte Bauteile fehlen darin.', spice: toSpice(tr.netlist, { title: board.name, tstop: a.tstop_ms ? a.tstop_ms / 1000 : undefined, probes: a.nets }), model: describe(tr) }
}

export interface SimAnalyzeArgs extends SimCommon {
  kind: 'findings' | 'operating_point' | 'startup' | 'sweep' | 'frequency' | 'loops' | 'power'
  net?: string; ref?: string; tstop_ms?: number; ramp_ms?: number; vary?: string; from?: number; to?: number; steps?: number; log?: boolean; source?: string
}
/** Weitere Untersuchungen an derselben Schaltung: Arbeitspunkt, Einschalten, Kennlinie, Frequenzgang, Regelschleifen, Leistung je Bauteil */
export function simAnalyze(board: Board, a: SimAnalyzeArgs) {
  check(board, a)
  const prep = prepare(board, setup(a)), { tr } = prep, nl = tr.netlist, tail = (b: Basis | undefined) => ({ basis: basisOf(b), ...judge(board, a, prep, a.kind === 'findings'), model: describe(tr) }), srcs = nl.elems.filter(e => (e.t === 'V' || e.t === 'I') && !e.meta?.aux).map(e => e.ref)
  switch (a.kind) {
    case 'findings': { const o = operatingPoint(nl, tr.open); return { note: HONEST, ...tail(o.basis) } }
    case 'operating_point': { const o = operatingPoint(nl, tr.open); return { note: HONEST, nets: o.nets.map(n => ({ net: n.net, volts: n.state === 'schwebend' ? null : r(n.volts), state: n.state, ...(n.why ? { why: n.why } : {}) })), currents: o.currents.map(c => ({ ref: c.ref, amps: r(c.amps) })), notes: o.notes, ...tail(o.basis) } }
    case 'startup': {
      const s = startup(nl, { ramp: a.ramp_ms ? a.ramp_ms / 1000 : undefined, tstop: a.tstop_ms ? a.tstop_ms / 1000 : undefined, nets: a.net ? [a.net] : undefined })
      return { note: HONEST, ok: s.status === 0, rails: s.rails.map(q => ({ net: q.net, target_v: r(q.target), final_v: r(q.final), t90_ms: q.t90 === undefined ? null : r(q.t90 * 1000), settled_ms: q.settled === undefined ? null : r(q.settled * 1000), overshoot_percent: r(q.overshoot, 3) })), peaks: s.traces.map(t => { let lo = Infinity, hi = -Infinity; for (const v of t.y) { if (v < lo) lo = v; if (v > hi) hi = v } return { signal: t.label, unit: t.unit, low: r(lo), high: r(hi) } }), inrush: s.inrush.map(q => ({ source: q.source, peak_a: r(q.peak), at_ms: r(q.at * 1000), steady_a: r(q.steady) })), simulated_ms: s.tstop * 1000, notes: s.notes, ...tail(s.basis) }
    }
    case 'sweep': {
      if (!a.vary || a.from === undefined || a.to === undefined) throw new Error('vary (Bauteil, „Quelle <Netz>“ oder „Last <Netz>“), from und to angeben.')
      const s = sweep(nl, { probe: probeOf(a), metric: 'dc', tstop: 0 }, { ref: a.vary, from: a.from, to: a.to, steps: Math.min(201, a.steps ?? 21), log: a.log })
      return { note: HONEST, varied: s.ref, measured: s.label, unit: s.unit, nominal: { at: r(s.nominal.x), value: r(s.nominal.value) }, points: s.points.map(q => q.why ? [r(q.x), null] : [r(q.x), r(q.value)]), points_without_solution: s.failed, notes: s.notes, ...tail(s.basis) }
    }
    case 'frequency': {
      const s = acSweep(nl, { source: a.source ? (srcs.includes(a.source) ? a.source : `Quelle ${a.source}`) : srcs[0] ?? '', probe: probeOf(a), from: a.from ?? 1, to: a.to ?? 1e6, perDecade: Math.min(50, a.steps ?? 10) })
      return { note: HONEST, source: s.source, measured: s.label, points_hz_db_degree: s.points.map(q => [r(q.f, 4), r(q.db, 4), r(q.phase, 4)]), corner_hz: s.f3dB.map(f => r(f, 4)), peak: { hz: r(s.peak.f, 4), db: r(s.peak.db, 4) }, ...tail(s.basis) }
    }
    case 'loops': { const l = loopGains(nl); return { note: HONEST, loops: l.loops.map(q => ({ ref: q.ref, channel: q.channel, state: q.state, crossover_hz: q.fc === undefined ? null : r(q.fc, 4), phase_margin_degree: q.pm === undefined ? null : r(q.pm, 4), gain_margin_db: q.gm === undefined ? null : r(q.gm, 4), note: q.note })), ...tail(l.basis) } }
    case 'power': { const p = powerByPart(nl, { open: tr.open, tstop: a.tstop_ms ? a.tstop_ms / 1000 : undefined }), row = (q: { ref: string; watts: number; peak?: number; doubt?: string }) => ({ ref: q.ref, watts: r(q.watts, 4), ...(q.peak !== undefined ? { peak_w: r(q.peak, 4) } : {}), ...(q.doubt ? { uncertain: q.doubt } : {}) }); return { note: HONEST, mode: p.mode, delivered_w: r(p.delivered, 5), parts: p.parts.map(row), loads: p.loads.map(row), notes: p.notes, ...tail(p.basis) } }
  }
}
