// Auswertung auf dem Löser: Messgrößen, Monte-Carlo über Bauteiltoleranzen und Einzelfehler (Unterbrechung, Kurzschluss, Wert ± Toleranz).
// Zufall nur aus dem Seed (xoshiro in math.ts) – gleicher Seed, gleiches Ergebnis.
import { Rng } from './math'
import { compile, faultsFor, FAULT_TEXT, injectFault, PW, toleranceOf, valueOf, type Compiled, type FaultKind, type SimElem, type SimNetlist } from './netlist'
import { packOptions, type SimOptions, type SimRun } from './engine'
import { simNative } from '../native/kernels'
import { runSimTs } from './engine'

/** Messort: Netzspannung (gegen Masse) oder Strom durch ein Bauteil (a → b; bei Quellen der abgegebene Strom) */
export type Probe = { kind: 'v'; net: string } | { kind: 'i'; ref: string }
export type Metric = 'dc' | 'final' | 'mean' | 'rms' | 'min' | 'max' | 'pp'
export const METRIC_TEXT: Record<Metric, string> = { dc: 'Arbeitspunkt (Gleichstrom)', final: 'Endwert', mean: 'Mittelwert', rms: 'Effektivwert', min: 'Minimum', max: 'Maximum', pp: 'Spitze-Spitze' }

export interface Spec {
  probe: Probe
  metric: Metric
  /** Endzeit in s; bei metric 'dc' ohne Bedeutung */
  tstop?: number
  /** Anteil der Zeit vom Ende, über den gemittelt wird (Standard 0,5 = zweite Hälfte; Einschwingen bleibt draußen) */
  window?: number
  opts?: Partial<SimOptions>
  /** TypeScript erzwingen (Vergleichstests) */
  ts?: boolean
}
export const unitOf = (p: Probe) => p.kind === 'v' ? 'V' : 'A'

/** Signalnummer und Vorzeichen einer Messgröße */
export function signalOf(nl: SimNetlist, p: Probe): { idx: number; sign: number; label: string } | undefined {
  if (p.kind === 'v') { const i = nl.nodes.indexOf(p.net); return i >= 0 ? { idx: i, sign: 1, label: `U(${p.net})` } : undefined }
  const i = nl.elems.findIndex(e => e.ref === p.ref && !e.meta?.aux)
  if (i < 0) return undefined
  return { idx: nl.nodes.length + i, sign: nl.elems[i].t === 'V' ? -1 : 1, label: `I(${p.ref})` }
}

/** Kennwert aus einem aufgezeichneten Verlauf (zeitgewichtet, trapezförmig) */
export function metricOf(t: Float64Array, y: Float64Array, stride: number, col: number, metric: Metric, window = 0.5, sign = 1): number {
  const n = t.length
  const at = (k: number) => sign * y[k * stride + col]
  if (n === 0) return NaN
  if (metric === 'dc' || metric === 'final' || n === 1) return at(n - 1)
  const tEnd = t[n - 1], t0 = tEnd - (tEnd - t[0]) * window
  let k0 = 0
  while (k0 < n - 1 && t[k0 + 1] <= t0) k0++
  if (metric === 'min' || metric === 'max' || metric === 'pp') {
    let lo = Infinity, hi = -Infinity
    for (let k = k0; k < n; k++) { const v = at(k); if (v < lo) lo = v; if (v > hi) hi = v }
    return metric === 'min' ? lo : metric === 'max' ? hi : hi - lo
  }
  let acc = 0, span = 0
  for (let k = k0; k < n - 1; k++) {
    const a = Math.max(t[k], t0), b = t[k + 1]
    if (b <= a) continue
    const va = at(k), vb = at(k + 1)
    acc += metric === 'mean' ? (va + vb) / 2 * (b - a) : (va * va + va * vb + vb * vb) / 3 * (b - a)
    span += b - a
  }
  if (!(span > 0)) return at(n - 1)
  return metric === 'mean' ? acc / span : Math.sqrt(acc / span)
}

export interface Eval { value: number; ok: boolean; status: number; run?: SimRun }
/** Optionen aus der Spezifikation */
export function optionsOf(s: Spec): SimOptions { return { tstop: s.metric === 'dc' ? 0 : s.tstop ?? 0, ...s.opts } }

export function runCompiled(c: Compiled, opts: Float64Array, probes: Int32Array, ts = false): SimRun & { engine: 'rust' | 'ts' } {
  if (!ts) { const r = simNative(c, opts, probes); if (r) return { ...r, engine: 'rust' } }
  return { ...runSimTs(c, opts, probes), engine: 'ts' }
}

/** Eine Auswertung rechnen */
export function evaluate(nl: SimNetlist, s: Spec, c = compile(nl)): Eval {
  const sig = signalOf(nl, s.probe)
  if (!sig) return { value: NaN, ok: false, status: -1 }
  const r = runCompiled(c, packOptions(optionsOf(s)), Int32Array.of(sig.idx), !!s.ts)
  const value = metricOf(r.t, r.data, 1, 0, s.metric, s.window, sig.sign)
  return { value, ok: Number.isFinite(value) && r.status !== 1 && r.status !== 3, status: r.status, run: r }
}

// ------------------------------------------------------------------ Monte-Carlo
export interface McSlot { ref: string; idx: number; off: number; base: number; tol: number; why: string }
/** Stellen im Parameterfeld, die je Bauteil verändert werden, mit Toleranz (Wert-Text je Bauteilkennung für „1 %“-Angaben) */
export function mcSlots(nl: SimNetlist, c: Compiled, values: Record<string, string> = {}, tolOverride: Record<string, number> = {}, only?: string[]): McSlot[] {
  const res: McSlot[] = []
  nl.elems.forEach((e: SimElem, i: number) => {
    if (e.meta?.aux || (only && !only.includes(e.ref)) || valueOf(e) === undefined) return
    const t = toleranceOf(e, values[e.ref] ?? '')
    const tol = tolOverride[e.ref] ?? t?.tol
    if (!tol || !(tol > 0)) return
    const off = e.t === 'V' ? 1 : 0
    if (e.t === 'V' && e.wave.kind !== 'dc') return
    res.push({ ref: e.ref, idx: i, off, base: c.par[i * PW + off], tol, why: tolOverride[e.ref] !== undefined ? 'vorgegeben' : t!.why })
  })
  return res
}

export interface McOptions {
  runs: number; seed: number
  /** gauss: Toleranzband = ±sigmaDiv·σ (Annahme, Standard 3); uniform: gleichverteilt im Band */
  dist?: 'gauss' | 'uniform'; sigmaDiv?: number
  values?: Record<string, string>; tol?: Record<string, number>; only?: string[]
  onProgress?: (f: number) => void
}
export interface Stats { n: number; mean: number; std: number; min: number; max: number; p: Record<string, number> }
export interface McResult {
  spec: Spec; unit: string; label: string
  nominal: number
  runs: number; failed: number; seed: number; dist: 'gauss' | 'uniform'; sigmaDiv: number
  stats: Stats
  hist: { lo: number; hi: number; counts: number[] }
  /** Einfluss je Bauteil: Korrelation seines Faktors mit dem Ergebnis (−1 … 1) und Anteil an der Varianz (r², Summe ≈ 1 bei linearem Verhalten) */
  influence: { ref: string; tol: number; why: string; corr: number; share: number }[]
  assumptions: string[]
  engine: 'rust' | 'ts'
}

const PCT = [1, 5, 25, 50, 75, 95, 99]
export function statsOf(v: number[]): Stats {
  const n = v.length
  if (!n) return { n: 0, mean: NaN, std: NaN, min: NaN, max: NaN, p: {} }
  const s = Float64Array.from(v).sort()
  let sum = 0; for (const x of s) sum += x
  const mean = sum / n
  let q = 0; for (const x of s) q += (x - mean) * (x - mean)
  const std = n > 1 ? Math.sqrt(q / (n - 1)) : 0
  const pc = (p: number) => { const h = (n - 1) * p / 100, a = Math.floor(h), b = Math.min(n - 1, a + 1); return s[a] + (s[b] - s[a]) * (h - a) }
  return { n, mean, std, min: s[0], max: s[n - 1], p: Object.fromEntries(PCT.map(p => ['p' + p, pc(p)])) }
}

export function monteCarlo(nl: SimNetlist, spec: Spec, o: McOptions): McResult {
  const c = compile(nl)
  const sig = signalOf(nl, spec.probe)
  if (!sig) throw new Error(spec.probe.kind === 'v' ? `Netz „${spec.probe.net}“ gibt es im Simulationsnetz nicht.` : `Bauteil „${spec.probe.ref}“ gibt es im Simulationsnetz nicht.`)
  const dist = o.dist ?? 'gauss', sigmaDiv = o.sigmaDiv ?? 3
  const slots = mcSlots(nl, c, o.values, o.tol, o.only)
  const opts = packOptions(optionsOf(spec)), probes = Int32Array.of(sig.idx)
  const nomRun = runCompiled(c, opts, probes, !!spec.ts)
  const nominal = metricOf(nomRun.t, nomRun.data, 1, 0, spec.metric, spec.window, sig.sign)
  const rng = new Rng(o.seed)
  const par0 = c.par
  const values: number[] = []
  const factors: number[][] = slots.map(() => [])
  let failed = 0
  const cc: Compiled = { ...c, par: new Float64Array(par0) }
  for (let r = 0; r < o.runs; r++) {
    cc.par.set(par0)
    const f: number[] = new Array(slots.length)
    // gleiche Bauteilkennung → ein Faktor (ein Bauteil mit mehreren Elementen)
    const byRef = new Map<string, number>()
    slots.forEach((s, k) => {
      let x = byRef.get(s.ref)
      if (x === undefined) { x = dist === 'gauss' ? rng.gauss() * s.tol / sigmaDiv : (rng.uniform() * 2 - 1) * s.tol; byRef.set(s.ref, x) }
      f[k] = x
      cc.par[s.idx * PW + s.off] = s.base * (1 + x)
    })
    const rr = runCompiled(cc, opts, probes, !!spec.ts)
    const v = metricOf(rr.t, rr.data, 1, 0, spec.metric, spec.window, sig.sign)
    if (!Number.isFinite(v) || rr.status === 1 || rr.status === 3) { failed++; continue }
    values.push(v); slots.forEach((_, k) => factors[k].push(f[k]))
    if (o.onProgress && r % 50 === 0) o.onProgress(r / o.runs)
  }
  o.onProgress?.(1)
  const stats = statsOf(values)
  const bins = 24
  const lo = stats.min, hi = stats.max > stats.min ? stats.max : stats.min + Math.max(Math.abs(stats.min) * 1e-6, 1e-12)
  const counts = new Array(bins).fill(0)
  for (const v of values) counts[Math.min(bins - 1, Math.floor((v - lo) / (hi - lo) * bins))]++
  // Einfluss: Pearson-Korrelation je Bauteil; Anteil = r² normiert (gemeinsame Kennung nur einmal)
  const seen = new Set<string>()
  const infl: McResult['influence'] = []
  slots.forEach((s, k) => {
    if (seen.has(s.ref)) return; seen.add(s.ref)
    const x = factors[k], n = x.length
    if (n < 3 || stats.std === 0) return
    let mx = 0; for (const a of x) mx += a; mx /= n
    let sxx = 0, sxy = 0
    values.forEach((v, j) => { sxx += (x[j] - mx) ** 2; sxy += (x[j] - mx) * (v - stats.mean) })
    const corr = sxx > 0 ? sxy / Math.sqrt(sxx * (stats.std * stats.std * (n - 1))) : 0
    infl.push({ ref: s.ref, tol: s.tol, why: s.why, corr, share: corr * corr })
  })
  const tot = infl.reduce((a, b) => a + b.share, 0)
  for (const i of infl) i.share = tot > 0 ? i.share / tot : 0
  infl.sort((a, b) => b.share - a.share)
  const assumptions = [
    dist === 'gauss' ? `Normalverteilt: das Toleranzband eines Bauteils gilt als ±${sigmaDiv}σ (Annahme; echte Fertigungsverteilungen sind meist enger oder abgeschnitten).` : 'Gleichverteilt über das ganze Toleranzband (pessimistisch).',
    'Bauteile streuen unabhängig voneinander; Temperatur, Alterung, Gleichspannungsabhängigkeit und Gehäusestörungen sind nicht enthalten.',
    ...[...new Set(slots.map(s => s.why))].filter(w => w.startsWith('geschätzt')).map(w => 'Toleranz ' + w)
  ]
  return { spec, unit: unitOf(spec.probe), label: sig.label, nominal, runs: o.runs, failed, seed: o.seed, dist, sigmaDiv, stats, hist: { lo, hi, counts }, influence: infl, assumptions, engine: nomRun.engine }
}

// ------------------------------------------------------------------ Einzelfehler
export interface FaultOptions {
  /** Sollbereich der Messgröße: absolut (min/max) oder relativ zum Nennwert (±rel, Standard 5 %) */
  min?: number; max?: number; rel?: number
  values?: Record<string, string>; tol?: Record<string, number>
  /** nur diese Bauteile */
  only?: string[]
  onProgress?: (f: number) => void
}
export interface FaultRow {
  ref: string; fault: FaultKind; text: string
  value: number; delta: number; deltaRel: number
  outside: boolean
  /** Simulation lief nicht sauber durch (Konvergenz) – Wert mit Vorsicht */
  note?: string
}
export interface FaultResult { label: string; unit: string; nominal: number; lo: number; hi: number; rows: FaultRow[]; checked: number; skipped: string[]; engine: 'rust' | 'ts' }

export function faultAnalysis(nl: SimNetlist, spec: Spec, o: FaultOptions = {}): FaultResult {
  const sig = signalOf(nl, spec.probe)
  if (!sig) throw new Error(spec.probe.kind === 'v' ? `Netz „${spec.probe.net}“ gibt es im Simulationsnetz nicht.` : `Bauteil „${spec.probe.ref}“ gibt es im Simulationsnetz nicht.`)
  const base = evaluate(nl, spec)
  if (!base.ok) throw new Error('Der Normalfall ohne Fehler lässt sich nicht rechnen (keine Konvergenz) – Fehlerliste daher nicht möglich.')
  const nominal = base.value
  const rel = o.rel ?? 0.05
  const lo = o.min ?? (nominal - Math.abs(nominal) * rel), hi = o.max ?? (nominal + Math.abs(nominal) * rel)
  const refs = [...new Set(nl.elems.filter(e => !e.meta?.aux && !e.ref.startsWith('Quelle ') && !e.ref.startsWith('Last ')).map(e => e.ref))].filter(r => !o.only || o.only.includes(r))
  const rows: FaultRow[] = [], skipped: string[] = []
  let k = 0
  for (const ref of refs) {
    const els = nl.elems.filter(e => e.ref === ref && !e.meta?.aux)
    const tol = o.tol?.[ref] ?? Math.max(0, ...els.map(e => toleranceOf(e, o.values?.[ref] ?? '')?.tol ?? 0))
    const kinds = faultsFor(nl, ref, tol)
    if (!kinds.length) skipped.push(ref)
    for (const kind of kinds) {
      const m = injectFault(nl, ref, kind, tol)
      if (!m) continue
      const ev = evaluate(m, spec)
      const v = ev.value
      const delta = v - nominal
      const out = !Number.isFinite(v) || v < lo || v > hi
      rows.push({
        ref, fault: kind, text: FAULT_TEXT[kind] + (kind === 'low' || kind === 'high' ? ` (${kind === 'low' ? '−' : '+'}${+(tol * 100).toPrecision(2)} %)` : ''),
        value: v, delta, deltaRel: nominal !== 0 ? delta / Math.abs(nominal) : NaN, outside: out,
        ...(!ev.ok ? { note: 'keine saubere Konvergenz – Wert unsicher' } : {})
      })
    }
    o.onProgress?.(++k / refs.length)
  }
  rows.sort((a, b) => Math.abs(b.delta || 0) - Math.abs(a.delta || 0))
  return { label: sig.label, unit: unitOf(spec.probe), nominal, lo, hi, rows, checked: rows.length, skipped, engine: base.run ? (base.run as SimRun & { engine: 'rust' | 'ts' }).engine : 'ts' }
}

