// Auswertungen über dem Löser: Arbeitspunkt als Tabelle, Kennlinie über einen Wert (Bauteil, Einspeisung, Last), Anlauf mit Einschaltstrom,
// Verlustleistung je Bauteil. Jedes Ergebnis nennt Verfahren, Eingaben und Grenzen; was sich nicht rechnen lässt, ist NaN mit Grund.
import { compile, scaled, valueOf, type Compiled, type SimElem, type SimNetlist, type Wave } from './netlist'
import { baseCurrent, optoLed, packOptions } from './engine'
import { evaluate, metricOf, periodOf, runCompiled, signalOf, statusText, unitOf, windowOf, type Metric, type Probe, type Spec } from './analysis'
import { linearAt, nodeInfluence } from './ac'
import type { Linear } from './engine'
import { METHOD_DC, METHOD_TRAN, simBasis } from './origin'
import type { Basis } from '../calc/basis'

const de = (v: number, d = 3) => Number.isFinite(v) ? String(+v.toPrecision(d)).replace('.', ',') : '–'
const isSource = (e: SimElem) => (e.t === 'V' || e.t === 'I') && !(e.wave.kind === 'dc' && e.wave.v === 0)
/** Quellen, deren Wert im Gleichstrom-Arbeitspunkt nur ein Augenblickswert ist (Sinus: 0 V) */
const moving = (e: SimElem): e is Extract<SimElem, { t: 'V' | 'I' }> => (e.t === 'V' || e.t === 'I') && e.wave.kind !== 'dc'
const NO_SOURCE = 'Keine Einspeisung im Simulationsnetz: Alle Spannungen und Ströme sind nur deshalb 0. Mindestens eine Einspeisung angeben.'

// ------------------------------------------------------------------ Arbeitspunkt als Tabelle
export interface NetState {
  net: string; volts: number
  /** Innenwiderstand des Knotens gegen Masse in Ω (Kleinsignal) */
  ohms: number
  /** 'schwebend' = kein Gleichstrompfad, die Zahl sagt nichts; 'unsicher' = ein Baustein ohne Modell hängt daran und kann das Netz treiben */
  state: 'bestimmt' | 'schwebend' | 'unsicher'
  why?: string
}
export interface OperatingPoint { nets: NetState[]; currents: { ref: string; amps: number }[]; notes: string[]; basis: Basis }
/** ab hier gilt ein Knoten als nicht festgelegt: 10 MΩ, das ist mehr als übliche Pull-Widerstände und weniger als Leckströme echter Bauteile zulassen */
const FLOAT_OHMS = 1e7

/**
 * Netze, deren Zustand an einem Netz hängt, das ein Baustein ohne Modell treiben kann (oder das schwebt): hinter Widerständen über den
 * Spannungsanteil, sonst über Gate, Basis, Verstärker- und Freigabeeingang oder eine sperrende Diode. Ohne das stünde ein Transistor am
 * Pin eines Mikrocontrollers als „gesperrt, 0 A“ da, als wäre es ein Ergebnis.
 */
function dependents(nl: SimNetlist, l: Linear, inf: ReturnType<typeof nodeInfluence>, open: Record<string, string[]>, fixed: Set<number>): Map<number, string> {
  const why = new Map<number, string>(), seen = new Set<number>(), list: { i: number; from: string }[] = [], r = inf.ohms
  nl.nodes.forEach((net, i) => {
    if (i === 0 || net.startsWith('~') || fixed.has(i)) return
    const at = open[net], loose = !(r[i] < FLOAT_OHMS)
    if ((at && r[i] > 10) || loose) { seen.add(i); list.push({ i, from: at ? `vom Netz „${net}“ ab, das ${at.join(', ')} (ohne Modell) treiben kann` : `vom schwebenden Netz „${net}“ ab` }) }
  })
  for (const e of nl.elems) if (moving(e)) for (const i of [e.a, e.b]) if (i > 0 && !seen.has(i) && (i === e.a || !fixed.has(i))) {
    seen.add(i); why.set(i, `${e.ref} ist keine Gleichspannung: Der Arbeitspunkt kennt nur den Augenblickswert beim Start. Zeitverlauf rechnen`)
    list.push({ i, from: `von ${e.ref} ab, die keine Gleichspannung ist (Zeitverlauf rechnen)` })
  }
  const add = (j: number, from: string, min: number, reg = false) => {
    if (j <= 0 || seen.has(j) || (fixed.has(j) && !reg) || !(r[j] > min || reg)) return
    seen.add(j); why.set(j, `hängt ${from}`); list.push({ i: j, from })
  }
  for (let q = 0; q < list.length; q++) {
    const { i, from } = list[q]
    if (r[i] < FLOAT_OHMS) for (let j = 1; j <= l.n1; j++) if (Math.abs(inf.gain(i, j)) > 0.01) add(j, from, 0)
    nl.elems.forEach((e, k) => {
      // Ausgangsseite eines Transistors ab 0,2 Ω, die andere Seite und Dioden erst ab 10 Ω: Eine Versorgungsschiene zieht ein Bauteil nicht um
      if ((e.t === 'M' || e.t === 'Q') && e.g === i) { add(e.a, from, 0.2); add(e.b, from, 10) }
      else if (e.t === 'OP' && (e.cp === i || e.cn === i || e.vcc === i)) add(e.a, from, 0)
      else if (e.t === 'OC' && (e.cp === i || e.cn === i)) { add(e.a, from, 0.2); add(e.b, from, 0.2) }
      else if (e.t === 'SW' && e.mode === 'ctrl' && (e.cp === i || e.cn === i)) { add(e.a, from, 0.2); add(e.b, from, 0.2) }
      else if (e.t === 'REG' && (e.in === i || e.en === i || (e.vref && e.fb === i))) add(e.out, from, 0, true)
      else if (e.t === 'D' && (e.a === i || e.k === i) && Math.abs(l.cur[k]) < 1e-6) add(e.a === i ? e.k : e.a, from, 10)
    })
  }
  return why
}

export function operatingPoint(nl: SimNetlist, open: Record<string, string[]> = {}): OperatingPoint {
  const l = linearAt(nl), inf = nodeInfluence(l), r = inf.ohms, notes: string[] = [], live = nl.elems.some(isSource)
  if (!live) notes.push(NO_SOURCE)
  const fixed = new Set(nl.elems.flatMap(e => e.t === 'V' ? [e.a] : e.t === 'REG' ? [e.out] : []))
  const nets: NetState[] = [], dep = dependents(nl, l, inf, open, fixed)
  nl.nodes.forEach((net, i) => {
    if (i === 0 || net.startsWith('~')) return
    const at = open[net], ohms = r[i]
    // unter 10 Ω kann ein fehlender Baustein das Netz nicht umsteuern, höchstens belasten
    const state = !live || !(ohms < FLOAT_OHMS) ? 'schwebend' : (at && !fixed.has(i) && ohms > 10) || dep.has(i) ? 'unsicher' : 'bestimmt'
    nets.push({ net, volts: state === 'schwebend' ? NaN : l.x[i - 1], ohms, state, ...(state === 'schwebend' ? { why: live ? 'kein Gleichstrompfad: nur Kondensatoren, gesperrte Halbleiter oder Bausteine ohne Modell' : 'keine Einspeisung' }
      : dep.has(i) ? { why: dep.get(i)! } : at ? { why: state === 'unsicher' ? `${at.join(', ')} ohne Modell an diesem Netz: kann es treiben oder belasten` : `Strom von ${at.join(', ')} ist nicht oder nur als Verbraucher enthalten` } : {}) })
  })
  const currents: OperatingPoint['currents'] = []
  // Teile, die im Mittelwertmodell eines Schaltreglers mitarbeiten, haben hier keinen brauchbaren Strom
  nl.elems.forEach((e, i) => { if (!e.meta?.aux && !e.meta?.inside && e.t !== 'C') currents.push({ ref: e.ref, amps: (e.t === 'V' ? -1 : 1) * l.cur[i] }) })
  const n = nets.filter(x => x.state !== 'bestimmt').length
  const ac = nl.elems.filter(moving).map(e => e.ref)
  if (ac.length) notes.push(`${ac.join(', ')}: Wechselspannung oder Takt. Der Arbeitspunkt rechnet nur mit dem Augenblickswert beim Start (Sinus: 0 V) – für diese Schaltung den Zeitverlauf rechnen.`)
  if (live && n) notes.push(`${n} von ${nets.length} Netzen sind in dieser Rechnung nicht festgelegt (schwebend, an Bausteinen ohne Modell oder von solchen Netzen gesteuert).`)
  return { nets, currents, notes, basis: simBasis(nl, METHOD_DC) }
}

// ------------------------------------------------------------------ Kennlinie über einen Wert
/** ref = Bauteilkennung, „Quelle <Netz>“ oder „Last <Netz>“; der Hauptwert (Ω, F, H, V, A) wird auf x gesetzt */
export function withValue(nl: SimNetlist, ref: string, x: number): SimNetlist {
  const hit = nl.elems.filter(e => e.ref === ref && !e.meta?.aux && (valueOf(e) !== undefined || e.t === 'G'))
  if (!hit.length) throw new Error(`„${ref}“ hat keinen einstellbaren Wert im Simulationsnetz.`)
  if (!(Number.isFinite(x) && (x > 0 || (x === 0 && hit[0].t === 'V')))) throw new Error(`Wert ${de(x)} für ${ref} ist nicht möglich.`)
  if (hit.length > 1 && !hit.every(e => e.t === 'R')) throw new Error(`„${ref}“ besteht aus mehreren Teilen, ein einzelner Wert ist nicht eindeutig.`)
  // mehrere Widerstände eines Bauteils (Potentiometer): Gesamtwert ändern, Verhältnis behalten
  const sum = hit.reduce((s, e) => s + (e.t === 'G' ? e.lim : valueOf(e)!), 0)
  const set = (e: SimElem): SimElem => e.t === 'V' ? { ...e, wave: { kind: 'dc', v: x } } : e.t === 'G' ? { ...e, lim: x, gm: e.gm * x / e.lim } : scaled(e, x / sum)
  return { nodes: nl.nodes, elems: nl.elems.map(e => hit.includes(e) ? set(e) : e) }
}
export interface SweepResult {
  ref: string; label: string; unit: 'V' | 'A'; metric: Metric
  /** value ist NaN, wenn der Punkt keine Lösung hat (why) */
  points: { x: number; value: number; why?: string }[]
  /** heutiger Wert des Bauteils und Ergebnis dort */
  nominal: { x: number; value: number }
  failed: number; notes: string[]; basis: Basis
}
export function sweep(nl: SimNetlist, spec: Spec, o: { ref: string; from: number; to: number; steps?: number; log?: boolean; onProgress?: (f: number) => void }): SweepResult {
  const sig = signalOf(nl, spec.probe)
  if (!sig) throw new Error('Messort kommt im Simulationsnetz nicht vor.')
  if (!(o.to > o.from) || (o.log && !(o.from > 0))) throw new Error('Bereich: Ende größer als Anfang angeben (logarithmisch nur über 0).')
  const n = Math.min(1001, Math.max(2, Math.round(o.steps ?? 41))), points: SweepResult['points'] = []
  for (let i = 0; i < n; i++) {
    const x = i === n - 1 ? o.to : o.log ? o.from * Math.pow(o.to / o.from, i / (n - 1)) : o.from + (o.to - o.from) * i / (n - 1)
    const r = evaluate(withValue(nl, o.ref, x), spec)
    points.push({ x, value: r.value, ...(r.ok ? {} : { why: r.why }) })
    o.onProgress?.((i + 1) / n)
  }
  const els = nl.elems.filter(e => e.ref === o.ref && !e.meta?.aux && (valueOf(e) !== undefined || e.t === 'G')), at = els.reduce((s, e) => s + (e.t === 'G' ? e.lim : valueOf(e)!), 0)
  const failed = points.filter(p => p.why).length, notes = failed ? [`${failed} von ${n} Punkten ohne Lösung (${points.find(p => p.why)!.why}); dort steht kein Wert.`] : []
  return { ref: o.ref, label: sig.label, unit: unitOf(spec.probe), metric: spec.metric, points, nominal: { x: at, value: evaluate(nl, spec).value }, failed, notes,
    basis: simBasis(nl, `Kennlinie über ${o.ref}: ${n} einzelne Rechnungen, jede vom Ruhezustand aus (Schalthysterese beim Durchfahren ist nicht enthalten). Je Punkt: ${spec.metric === 'dc' ? METHOD_DC : METHOD_TRAN}`) }
}

// ------------------------------------------------------------------ Anlauf
export interface StartupRail {
  net: string
  /** Endwert laut Arbeitspunkt und Wert am Ende des Zeitbereichs */
  target: number; final: number
  /** Zeiten ab dem Einschalten (s): 90 % des Endwerts erreicht, ab dann innerhalb ±2 % */
  t90?: number; settled?: number
  /** Überschwingen in Prozent des Endwerts */
  overshoot: number
}
export interface StartupResult {
  rails: StartupRail[]
  /** größter Strom je Einspeisung beim Einschalten (A), Zeitpunkt (s), Betriebsstrom danach (A) */
  inrush: { source: string; peak: number; at: number; steady: number }[]
  t: Float64Array; traces: { label: string; unit: 'V' | 'A'; y: Float64Array }[]
  tstop: number; ramp: number; status: number; notes: string[]; basis: Basis
}
/** Einschalten: alle Gleichspannungsquellen steigen gemeinsam in der Zeit ramp von 0 auf ihren Wert, alle Speicher sind leer. */
export function startup(nl: SimNetlist, o: { nets?: string[]; ramp?: number; tstop?: number } = {}): StartupResult {
  const ramp = o.ramp && o.ramp > 0 ? o.ramp : 1e-3, notes: string[] = []
  if (!nl.elems.some(isSource)) throw new Error(NO_SOURCE)
  const rise = (w: Wave): Wave => w.kind === 'dc' ? { kind: 'pulse', v1: 0, v2: w.v, td: 0, tr: ramp, tf: ramp, pw: 1e9, per: 0 } : w
  const up: SimNetlist = { nodes: nl.nodes, elems: nl.elems.map(e => e.t === 'V' || e.t === 'I' ? { ...e, wave: rise(e.wave) } : e) }
  const railIdx = o.nets ? o.nets.map(n => nl.nodes.indexOf(n)).filter(i => i > 0) : [...new Set(nl.elems.flatMap(e => e.t === 'REG' ? [e.out] : e.t === 'V' ? [e.a] : []))].filter(i => i > 0)
  const src = nl.elems.map((e, i) => ({ e, i })).filter(x => x.e.t === 'V'), wave = nl.elems.some(e => (e.t === 'V' || e.t === 'I') && e.wave.kind !== 'dc')
  if (!railIdx.length) throw new Error('Keine Versorgungsnetze im Simulationsnetz gefunden.')
  const dc = runCompiled(compile(nl), packOptions({ tstop: 0 }), Int32Array.from([...railIdx, ...src.map(x => nl.nodes.length + x.i)]))
  if (dc.status !== 0) throw new Error(`Der Endzustand lässt sich nicht rechnen, Anlauf daher nicht bewertbar. ${statusText(dc, nl)}`)
  const probes = Int32Array.from([...railIdx, ...src.map(x => nl.nodes.length + x.i)]), np = probes.length, c = compile(up)
  let tstop = o.tstop && o.tstop > 0 ? o.tstop : Math.max(10 * ramp, 5e-3), run = runCompiled(c, packOptions({ tstop, uic: true }, c, probes.length), probes)
  const band = (v: number) => Math.max(0.02 * Math.abs(v), 1e-3), last = (r: typeof run, j: number) => r.data[(r.t.length - 1) * np + j]
  const calm = (r: typeof run) => r.status === 0 && railIdx.every((_, j) => { for (let k = r.t.length - 1; k >= 0 && r.t[k] > 0.8 * tstop; k--) if (Math.abs(r.data[k * np + j] - dc.data[j]) > band(dc.data[j])) return false; return true })
  // ohne Vorgabe den Zeitbereich verlängern, bis alles steht (höchstens etwa 20 s)
  if (!o.tstop && !wave) for (let i = 0; i < 6 && run.status === 0 && !calm(run); i++) { tstop *= 4; run = runCompiled(c, packOptions({ tstop, uic: true }, c, probes.length), probes) }
  const why = statusText(run, up)
  if (why) notes.push(why)
  const m = run.t.length
  const rails = railIdx.map((k, j): StartupRail => {
    const target = dc.data[j], sg = target < 0 ? -1 : 1, final = m ? last(run, j) : NaN
    let t90: number | undefined, out = -1, pk = 0
    for (let i = 0; i < m; i++) {
      const v = run.data[i * np + j]
      if (t90 === undefined && sg * v >= 0.9 * sg * target && Math.abs(target) > 1e-3) { const p = i ? run.data[(i - 1) * np + j] : 0, f = v === p ? 1 : (0.9 * target - p) / (v - p); t90 = i ? run.t[i - 1] + f * (run.t[i] - run.t[i - 1]) : run.t[0] }
      if (Math.abs(v - target) > band(target)) out = i
      if (sg * v > pk) pk = sg * v
    }
    // Eintritt in das Band ±2 % zwischen zwei Rechenpunkten interpoliert
    let settled: number | undefined
    if (m && out < 0) settled = run.t[0]
    else if (out < m - 1) { const p = run.data[out * np + j], v = run.data[(out + 1) * np + j], edge = target + Math.sign(p - target) * band(target), f = (edge - p) / (v - p); settled = run.t[out] + (f > 0 && f < 1 ? f : 1) * (run.t[out + 1] - run.t[out]) }
    return { net: nl.nodes[k], target, final, t90, settled: run.status === 0 && !wave ? settled : undefined, overshoot: Math.abs(target) > 1e-3 ? Math.max(0, (pk / Math.abs(target) - 1) * 100) : 0 }
  })
  if (!wave) for (const r of rails) if (r.settled === undefined && run.status === 0) notes.push(`${r.net} steht am Ende des Zeitbereichs (${de(tstop * 1000)} ms) bei ${de(r.final)} V statt ${de(r.target)} V: länger rechnen, oder die Schaltung bleibt beim Einschalten hängen.`)
  if (wave) notes.push('Eine Quelle ist keine Gleichspannung: Einschwingzeiten werden dafür nicht angegeben.')
  const inrush = src.map((x, q) => { let peak = 0, at = 0; for (let i = 0; i < m; i++) { const v = -run.data[i * np + railIdx.length + q]; if (Math.abs(v) > Math.abs(peak)) { peak = v; at = run.t[i] } } return { source: x.e.ref, peak: m ? peak : NaN, at, steady: -dc.data[railIdx.length + q] } })
  const col = (j: number, s = 1) => Float64Array.from({ length: m }, (_, i) => s * run.data[i * np + j])
  return {
    rails, inrush, t: run.t, traces: [...railIdx.map((k, j) => ({ label: `U(${nl.nodes[k]})`, unit: 'V' as const, y: col(j) })), ...src.map((x, q) => ({ label: `I(${x.e.ref})`, unit: 'A' as const, y: col(railIdx.length + q, -1) }))],
    tstop, ramp, status: run.status, notes,
    basis: simBasis(nl, `Einschalten aus dem spannungslosen Zustand, alle Einspeisungen steigen gemeinsam in ${de(ramp * 1000)} ms. ${METHOD_TRAN}`, { inputs: [{ name: 'Anstiegszeit der Einspeisung', value: `${de(ramp * 1000)} ms`, trust: o.ramp ? 'eingabe' : 'geschaetzt', ...(o.ramp ? {} : { ask: 'Wie schnell steigt die Eingangsspannung beim Einschalten (Netzteil einige ms, Stecken unter Spannung unter 0,1 ms)?' }) }, ...(simBasis(nl, '').inputs ?? [])] })
  }
}

// ------------------------------------------------------------------ Leistung je Bauteil
export interface PartPower { ref: string; /** mittlere Verlustwärme in W */ watts: number; /** größter Augenblickswert (nur im Zeitverlauf) */ peak?: number
  /** Der Wert ist kein sicheres Ergebnis: Das Bauteil hängt an einem Netz, das in dieser Rechnung nicht festliegt (z. B. Gate an einem Baustein ohne Modell) */
  doubt?: string }
export interface PowerResult {
  /** Bauteile der Platine, größte zuerst */
  parts: PartPower[]
  /** vorgegebene Lasten: Diese Leistung verlässt die Platine oder entsteht in Verbrauchern ohne eigenes Bauteil */
  loads: PartPower[]
  /** von den Einspeisungen geliefert (an den Klemmen), davon in Bauteilen und Lasten umgesetzt, in Kondensatoren und Spulen gespeichert (W) */
  delivered: number; used: number; stored: number
  /** Rest der Leistungsbilanz, bezogen auf die gelieferte Leistung (0 = geht genau auf) */
  residual: number
  mode: 'Arbeitspunkt' | 'Mittelwert'; notes: string[]; basis: Basis
}
/** [aufgenommene Leistung, davon Wärme] eines Elements aus Knotenspannungen v (v[0] = 0) und seinem Strom i */
function elemPower(c: Compiled, nl: SimNetlist, k: number, v: Float64Array, i: number): [number, number] {
  const e = nl.elems[k]
  switch (e.t) {
    case 'C': return [(v[e.a] - v[e.b]) * i, i * i * (e.esr ?? 0)]
    case 'L': return [(v[e.a] - v[e.b]) * i, i * i * e.rs]
    case 'V': return [(v[e.a] - v[e.b]) * i, i * i * e.rs]
    case 'D': { const p = (v[e.a] - v[e.k]) * i; return [p, p] }
    case 'Q': { const ib = baseCurrent(c, k, v), p = (v[e.a] - v[e.b]) * i + (v[e.g] - v[e.b]) * ib; return [p, p] }
    case 'OC': { const p = (v[e.a] - v[e.b]) * i + (v[e.cp] - v[e.cn]) * optoLed(c, k, v); return [p, p] }
    // der Ausgangsstrom kommt aus der positiven Versorgung oder fließt in die negative; Ruhestrom ist ein eigenes Element
    case 'OP': { const p = (v[e.a] - v[e.oc || i > 0 ? e.b : e.vcc]) * i; return [p, p] }
    case 'REG': {
      const vin = v[e.in] - v[e.gnd], vo = v[e.out] - v[e.gnd], on = i !== 0 || (vin > (e.uvlo ?? 0.3) && (e.en === undefined || v[e.en] - v[e.gnd] > (e.ven ?? 0)))
      const iin = (on ? e.iq : 0) + (e.kind === 'ldo' ? i : vin > 0.05 ? (vo + e.rout * i) * i / (e.eff * vin) : 0), p = vin * iin - vo * i
      return [p, p]
    }
    default: { const p = (v[e.a] - v[e.b]) * i; return [p, p] }
  }
}
/** Verlustleistung je Bauteil: im Arbeitspunkt oder (tstop) als Mittel über ganze Perioden bzw. die zweite Hälfte des Zeitbereichs */
export function powerByPart(nl: SimNetlist, o: { tstop?: number; window?: number; /** Netze mit Bausteinen ohne Modell (Translation.open) */ open?: Record<string, string[]> } = {}): PowerResult {
  if (!nl.elems.some(isSource)) throw new Error(NO_SOURCE)
  const c = compile(nl), nn = nl.nodes.length, ne = nl.elems.length, tstop = o.tstop && o.tstop > 0 ? o.tstop : 0
  const np = nn + ne, r = runCompiled(c, packOptions({ tstop }, c, np), Int32Array.from({ length: np }, (_, i) => i))
  if (r.status !== 0) throw new Error(`Leistungen nicht berechenbar. ${statusText(r, nl)}`)
  const m = r.t.length, abs = new Float64Array(m * ne), heat = new Float64Array(m * ne), v = new Float64Array(nn)
  for (let j = 0; j < m; j++) {
    for (let k = 1; k < nn; k++) v[k] = r.data[j * np + k]
    for (let k = 0; k < ne; k++) { const [a, h] = elemPower(c, nl, k, v, r.data[j * np + nn + k]); abs[j * ne + k] = a; heat[j * ne + k] = h }
  }
  const win = tstop ? windowOf(nl, tstop, o.window ?? 0.5) : 1, avg = (y: Float64Array, k: number) => tstop ? metricOf(r.t, y, ne, k, 'mean', win) : y[(m - 1) * ne + k]
  const sum = new Map<string, { w: number; idx: number[] }>()
  let delivered = 0, used = 0, stored = 0
  nl.elems.forEach((e, k) => {
    const pa = avg(abs, k), ph = avg(heat, k)
    if (e.t === 'V' || e.t === 'I') delivered -= pa; else { used += ph; stored += pa - ph }
    if (e.ref.startsWith('Quelle ') || e.ref.startsWith('Masse ') || (e.t === 'I' && !e.meta)) return
    const s = sum.get(e.ref) ?? { w: 0, idx: [] }
    s.w += ph; s.idx.push(k); sum.set(e.ref, s)
  })
  // Netze ohne festen Zustand: Leistungen dort gelten nur unter Vorbehalt („0 W“ hieße sonst: wird nicht warm)
  const loose = new Map(operatingPoint(nl, o.open).nets.filter(x => x.state !== 'bestimmt').map(x => [nl.nodes.indexOf(x.net), x]))
  const doubtOf = (idx: number[]) => { for (const k of idx) { const s = nl.elems[k].meta?.inside; if (s) return s } for (const k of idx) for (let q = 0; q < 4; q++) { const x = loose.get(c.nd[k * 4 + q]); if (x) return `${x.net} liegt nicht fest (${x.why})` } return undefined }
  const start = r.t[m - 1] - win * (r.t[m - 1] - r.t[0]), rows = [...sum].map(([ref, s]): PartPower => {
    let peak = 0
    if (tstop) for (let j = 0; j < m; j++) if (r.t[j] >= start) { const p = s.idx.reduce((a, k) => a + heat[j * ne + k], 0); if (p > peak) peak = p }
    const doubt = doubtOf(s.idx)
    return { ref, watts: s.w, ...(tstop ? { peak } : {}), ...(doubt ? { doubt } : {}) }
  }).sort((a, b) => b.watts - a.watts)
  // unter 1 µW zählt nur noch der Hilfsleitwert des Lösers: dort keine Verhältnisse von Rundungsresten bilden
  const residual = (delivered - used - stored) / Math.max(Math.abs(delivered), used, 1e-6), notes: string[] = []
  if (Math.abs(residual) > 1e-3) notes.push(`Die Leistungsbilanz geht nur auf ${de(Math.abs(residual) * 100, 2)} % auf.`)
  if (tstop && Math.abs(stored) > 0.02 * Math.max(Math.abs(delivered), used, 1e-6)) notes.push(`Im Mittelungsfenster ändert sich noch gespeicherte Energie (${de(stored)} W): Die Schaltung ist nicht eingeschwungen, länger rechnen.`)
  if (nl.elems.some(e => e.t === 'REG' && e.kind !== 'ldo')) notes.push('Bei Schaltreglern steht der ganze Wandlerverlust (Schalter, Diode, Drossel) beim Regler; ein Teil davon wird in Wirklichkeit in Drossel und Diode warm.')
  const T = periodOf(nl)
  return { parts: rows.filter(x => !x.ref.startsWith('Last ')), loads: rows.filter(x => x.ref.startsWith('Last ')), delivered, used, stored, residual, mode: tstop ? 'Mittelwert' : 'Arbeitspunkt', notes,
    basis: simBasis(nl, `Verlustleistung je Bauteil aus allen Klemmenspannungen und -strömen${tstop ? `, gemittelt über ${T !== undefined && tstop >= T ? `${Math.round(win * tstop / T)} ganze Perioden` : 'die zweite Hälfte des Zeitbereichs'}` : ' im Arbeitspunkt'}. ${tstop ? METHOD_TRAN : METHOD_DC}`) }
}
/** Messorte für Anzeige und Auswahl: benannte Netze, dann Bauteile mit Strom */
export const probesOf = (nl: SimNetlist): Probe[] => [...nl.nodes.slice(1).filter(n => !n.startsWith('~')).map((net): Probe => ({ kind: 'v', net })), ...[...new Set(nl.elems.filter(e => !e.meta?.aux).map(e => e.ref))].map((ref): Probe => ({ kind: 'i', ref }))]
