// Auswertung auf dem Löser: Messgrößen, Monte-Carlo über Bauteiltoleranzen und Einzelfehler (Unterbrechung, Kurzschluss, Wert ± Toleranz).
// Zufall nur aus dem Seed (xoshiro in math.ts) – gleicher Seed, gleiches Ergebnis.
import { Rng } from './math'
import { checkNetlist, compile, faultsFor, FAULT_TEXT, injectFault, PW, toleranceOf, valueOf, type Compiled, type FaultKind, type SimElem, type SimNetlist } from './netlist'
import { packOptions, type SimOptions, type SimRun } from './engine'
import { simNative } from '../native/kernels'
import type { Basis } from '../calc/basis'
import { LIMITS, METHOD_DC, METHOD_TRAN, simBasis } from './origin'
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

/**
 * Messgröße aus der Aufzeichnung. window: Anteil der Zeit vom Ende; der Anfang des Fensters wird zwischen zwei Zeitpunkten interpoliert,
 * Werte davor zählen nicht. Mittel- und Effektivwert über die Zeit (die Schritte sind verschieden lang).
 */
export function metricOf(t: ArrayLike<number>, y: ArrayLike<number>, stride: number, col: number, metric: Metric, window = 0.5, sign = 1): number {
  const n = t.length
  const at = (k: number) => sign * y[k * stride + col]
  if (n === 0) return NaN
  if (metric === 'dc' || metric === 'final' || n === 1) return at(n - 1)
  const tEnd = t[n - 1], t0 = Math.max(t[0], tEnd - (tEnd - t[0]) * window)
  let k0 = 0
  while (k0 < n - 2 && t[k0 + 1] <= t0) k0++
  const v0 = at(k0) + (at(k0 + 1) - at(k0)) * (t[k0 + 1] > t[k0] ? Math.min(1, Math.max(0, (t0 - t[k0]) / (t[k0 + 1] - t[k0]))) : 0)
  if (metric === 'min' || metric === 'max' || metric === 'pp') {
    let lo = v0, hi = v0
    for (let k = k0 + 1; k < n; k++) { const v = at(k); if (v < lo) lo = v; if (v > hi) hi = v }
    return metric === 'min' ? lo : metric === 'max' ? hi : hi - lo
  }
  let acc = 0, span = 0, va = v0, a = t0
  for (let k = k0 + 1; k < n; k++) {
    const b = t[k], vb = at(k)
    if (b > a) { acc += metric === 'mean' ? (va + vb) / 2 * (b - a) : (va * va + va * vb + vb * vb) / 3 * (b - a); span += b - a }
    va = vb; a = b
  }
  if (!(span > 0)) return at(n - 1)
  return metric === 'mean' ? acc / span : Math.sqrt(acc / span)
}

/** gemeinsame Periode aller Wechselquellen und Taktschalter in s (undefined: keine, oder kein ganzzahliges Verhältnis) */
export function periodOf(nl: SimNetlist): number | undefined {
  const ps: number[] = []
  for (const e of nl.elems) {
    if (e.t === 'SW' && e.mode === 'pwm' && e.f > 0) ps.push(1 / e.f)
    if (e.t !== 'V' && e.t !== 'I') continue
    if (e.wave.kind === 'sin' && e.wave.f > 0 && e.wave.va !== 0) ps.push(1 / e.wave.f)
    if (e.wave.kind === 'pulse' && e.wave.per > 0 && e.wave.v1 !== e.wave.v2) ps.push(e.wave.per)
  }
  if (!ps.length) return undefined
  const T = Math.max(...ps)
  return ps.every(p => Math.abs(T / p - Math.round(T / p)) < 1e-6 * (T / p)) ? T : undefined
}
/** Auswertefenster (Anteil vom Ende) auf ganze Perioden abrunden, mindestens eine: sonst hängen Mittel- und Effektivwert davon ab, wo die Rechnung aufhört */
export function windowOf(nl: SimNetlist, tstop: number, window = 0.5): number {
  const T = periodOf(nl)
  if (!T || !(tstop >= T * (1 - 1e-9))) return window
  return Math.min(1, Math.max(1, Math.floor(window * tstop / T + 1e-6)) * T / tstop)
}

/** Warum ein Lauf keinen verlässlichen Wert liefert (undefined = in Ordnung) */
export function statusText(r: Pick<SimRun, 'status' | 'stats'>, nl?: SimNetlist): string | undefined {
  const st = r.stats
  switch (r.status) {
    case 0: return undefined
    case 1: return st[5] === 4 ? 'Das Netz ist nicht lösbar: ideale Quellen oder Spulen ohne Widerstand liegen parallel (Kurzschlussschleife).' : 'Der Gleichstrom-Arbeitspunkt hat nicht konvergiert.'
    case 2: return st[3] > 0 ? !(st[9] > 0) ? 'Schon für den ersten Zeitschritt fand der Löser keine Lösung.' : `Ab ${(st[9] * 1000).toPrecision(4).replace('.', ',')} ms fand der Löser keine Lösung mehr; der Verlauf endet dort.` : `Gesteuerte Schalter fanden in ${st[7]} Schritt(en) keinen eindeutigen Zustand (pendeln um ihre Schwelle).`
    case 3: return `Die Schrittgrenze wurde bei ${(st[9] * 1000).toPrecision(4).replace('.', ',')} ms erreicht (${Math.round(st[0])} Schritte), vor der Endzeit. Bis dahin ist der Verlauf richtig gerechnet, Mittelwerte und Endwerte gelten nur für diesen Teil. Abhilfe: Zeitbereich verkürzen; bei getakteten Schaltungen genügen meist 20 bis 50 Takte.`
    default: { const c = nl ? checkNetlist(nl) : []; return `Eingaben unbrauchbar, nicht gerechnet${c.length ? ': ' + c.slice(0, 5).join('; ') + (c.length > 5 ? ` und ${c.length - 5} weitere` : '') : ''}.` }
  }
}

/** value ist NaN, wenn der Lauf nicht sauber durchging (ok = false, why nennt den Grund) */
export interface Eval { value: number; ok: boolean; status: number; why?: string; run?: SimRun }
/** Optionen aus der Spezifikation */
export function optionsOf(s: Spec): SimOptions { return { tstop: s.metric === 'dc' ? 0 : s.tstop ?? 0, ...s.opts } }

export function runCompiled(c: Compiled, opts: Float64Array, probes: Int32Array, ts = false): SimRun & { engine: 'rust' | 'ts' } {
  if (!ts) { const r = simNative(c, opts, probes); if (r) return { ...r, engine: 'rust' } }
  return { ...runSimTs(c, opts, probes), engine: 'ts' }
}

/** Eine Auswertung rechnen */
export function evaluate(nl: SimNetlist, s: Spec, c = compile(nl)): Eval {
  const sig = signalOf(nl, s.probe)
  if (!sig) return { value: NaN, ok: false, status: -1, why: 'Messort kommt im Simulationsnetz nicht vor.' }
  const r = runCompiled(c, packOptions(optionsOf(s), c), Int32Array.of(sig.idx), !!s.ts)
  const value = r.status === 0 ? metricOf(r.t, r.data, 1, 0, s.metric, windowOf(nl, s.tstop ?? 0, s.window), sig.sign) : NaN
  const ok = r.status === 0 && Number.isFinite(value)
  return { value, ok, status: r.status, run: r, ...(ok ? {} : { why: statusText(r, nl) ?? 'Das Ergebnis ist keine Zahl.' }) }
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
    const off = e.t === 'V' ? 1 : e.t === 'REG' && e.vref ? 11 : 0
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
  /** lo/hi: 1- und 99-%-Punkt der Verteilung */
  basis?: Basis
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
  const opts = packOptions(optionsOf(spec), c), probes = Int32Array.of(sig.idx)
  const nomRun = runCompiled(c, opts, probes, !!spec.ts)
  if (nomRun.status !== 0) throw new Error(`Der Nennfall lässt sich nicht rechnen, Monte-Carlo daher nicht möglich. ${statusText(nomRun, nl)}`)
  const win = windowOf(nl, spec.tstop ?? 0, spec.window)
  const nominal = metricOf(nomRun.t, nomRun.data, 1, 0, spec.metric, win, sig.sign)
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
    const v = rr.status === 0 ? metricOf(rr.t, rr.data, 1, 0, spec.metric, win, sig.sign) : NaN
    if (!Number.isFinite(v)) { failed++; continue }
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
    ...(failed ? [`${failed} von ${o.runs} Läufen ohne Lösung: Sie fehlen in der Statistik, die Verteilung ist deshalb unvollständig.`] : []),
    dist === 'gauss' ? `Normalverteilt: das Toleranzband eines Bauteils gilt als ±${sigmaDiv}σ (Annahme; echte Fertigungsverteilungen sind meist enger oder abgeschnitten).` : 'Gleichverteilt über das ganze Toleranzband (pessimistisch).',
    'Bauteile streuen unabhängig voneinander; Temperatur, Alterung, Gleichspannungsabhängigkeit und Gehäusestörungen sind nicht enthalten.',
    ...[...new Set(slots.map(s => s.why))].filter(w => w.startsWith('geschätzt')).map(w => 'Toleranz ' + w)
  ]
  return { spec, unit: unitOf(spec.probe), label: sig.label, nominal, runs: o.runs, failed, seed: o.seed, dist, sigmaDiv, stats, hist: { lo, hi, counts }, influence: infl, assumptions, engine: nomRun.engine,
    basis: simBasis(nl, `Monte-Carlo mit ${values.length} Läufen über die Bauteiltoleranzen; je Lauf: ${spec.metric === 'dc' ? METHOD_DC : METHOD_TRAN}`, { lo: stats.p.p1, hi: stats.p.p99 }) }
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
  /** außerhalb des Sollbereichs; auch wahr, wenn der Fall nicht berechenbar ist (unknown) – er gilt nie als „in Ordnung“ */
  outside: boolean
  /** kein Ergebnis (value ist NaN), Grund in note */
  unknown?: boolean
  note?: string
}
export interface FaultResult {
  label: string; unit: string; nominal: number; lo: number; hi: number; rows: FaultRow[]
  /** gerechnete Fälle insgesamt, davon ohne Ergebnis */
  checked: number; unknown: number
  skipped: string[]; engine: 'rust' | 'ts'; basis?: Basis
}

export function faultAnalysis(nl: SimNetlist, spec: Spec, o: FaultOptions = {}): FaultResult {
  const sig = signalOf(nl, spec.probe)
  if (!sig) throw new Error(spec.probe.kind === 'v' ? `Netz „${spec.probe.net}“ gibt es im Simulationsnetz nicht.` : `Bauteil „${spec.probe.ref}“ gibt es im Simulationsnetz nicht.`)
  const base = evaluate(nl, spec)
  if (!base.ok) throw new Error(`Der Normalfall ohne Fehler lässt sich nicht rechnen, Fehlerliste daher nicht möglich. ${base.why}`)
  const nominal = base.value
  const rel = o.rel ?? 0.05
  // Bei einem Sollwert um 0 wäre das Band null breit und schon Rundungsrauschen ein Fehler: mindestens ±1 mV bzw. ±1 µA
  const band = Math.max(Math.abs(nominal) * rel, unitOf(spec.probe) === 'V' ? 1e-3 : 1e-6)
  const lo = o.min ?? nominal - band, hi = o.max ?? nominal + band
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
      const out = !ev.ok || v < lo || v > hi
      rows.push({
        ref, fault: kind, text: FAULT_TEXT[kind] + (kind === 'low' || kind === 'high' ? ` (${kind === 'low' ? '−' : '+'}${+(tol * 100).toPrecision(2)} %)` : ''),
        value: v, delta, deltaRel: nominal !== 0 ? delta / Math.abs(nominal) : NaN, outside: out,
        ...(!ev.ok ? { unknown: true, note: `nicht berechenbar: ${ev.why}` } : {})
      })
    }
    o.onProgress?.(++k / refs.length)
  }
  // größte Abweichung zuerst, Fälle ohne Ergebnis ganz oben
  const key = (r: FaultRow) => r.unknown ? Infinity : Math.abs(r.delta)
  rows.sort((a, b) => key(a) === key(b) ? 0 : key(b) - key(a))
  return { label: sig.label, unit: unitOf(spec.probe), nominal, lo, hi, rows, checked: rows.length, unknown: rows.filter(r => r.unknown).length, skipped, basis: simBasis(nl, `Einzelfehler nacheinander eingebaut und neu gerechnet; je Fall: ${spec.metric === 'dc' ? METHOD_DC : METHOD_TRAN}`, { lo, hi, limits: ['Je Bauteil werden Unterbrechung, Kurzschluss der Hauptanschlüsse (Drain–Source, Kollektor–Emitter, Eingang–Ausgang) und die Toleranzgrenzen geprüft. Kurzschlüsse zwischen benachbarten Pins, Mehrfachfehler und Folgeschäden durch Überlast sind nicht enthalten.', ...LIMITS] }), engine: base.run ? (base.run as SimRun & { engine: 'rust' | 'ts' }).engine : 'ts' }
}

