// Mitlaufende Schaltungssimulation (Oszilloskop, gemeinsame Rechnung mit der Firmware): modifizierte Knotenanalyse, nichtlineare
// Bauteile per Newton-Iteration mit Spannungsbegrenzung an den Sperrschichten.
//
// Warum nicht der Löser in core/sim/engine.ts: Der rechnet einen fertigen Lauf ab dem Arbeitspunkt durch und lässt sich nicht anhalten.
// Hier ändert die Firmware nach jedem Schritt Pins, und der Nutzer schaltet Taster, während die Aufnahme läuft. Bauteilgleichungen,
// Fehlergrenze und Umgang mit Knickstellen sind dieselben; tests/circuitRef.ts vergleicht beide Löser an den üblichen Schaltungen.
//
// Zeitschritt: step(dt) rechnet genau bis zum verlangten Zeitpunkt, teilt den Weg aber selbst auf. Trapezregel, Schrittweite aus der
// Abweichung vom linearen Vorhersagewert. An Knickstellen (PWM-Flanke, umgeschalteter Pin oder Taster) steht ein sehr kurzer Schritt
// mit Backward-Euler, der die Ableitungen direkt nach dem Knick liefert. Vorgänge, die schneller sind als 1/FINE des größten
// verlangten Schritts, werden nicht aufgelöst, sondern mit Backward-Euler überbrückt (Ladung stimmt, das Überschwingen fehlt).
//
// Knoten 0 ist Masse. Unbekannte: Knotenspannungen, dazu Zweigströme von Spannungsquellen, Induktivitäten und Reglerausgängen.
import { VT_DEFAULT } from '../sim/netlist'

export interface Wave { kind: 'dc' | 'pwm' | 'sine'; v0: number; v1: number; f: number; duty: number; tr: number; /** s: Zeitpunkt, zu dem eine Periode mit v1 beginnt; ohne Angabe 0. Erst damit stehen mehrere Signale richtig zueinander (Halbbrücke, Totzeit) */ t0?: number }
export const dc = (v: number): Wave => ({ kind: 'dc', v0: v, v1: v, f: 0, duty: 0.5, tr: 0 })
/** Lage in der Periode, 0 bis 1 */
const phaseAt = (w: Wave, t: number) => { const x = (t - (w.t0 ?? 0)) * w.f; return x - Math.floor(x) }
/** Dasselbe Signal, auch in der Phase? Ein Startzeitpunkt eine ganze Periode später ist kein Unterschied */
export function sameWave(a: Wave | null | undefined, b: Wave | null | undefined): boolean {
  if (!a || !b || a === b) return a === b || (!a && !b)
  if (a.kind !== b.kind || a.v0 !== b.v0 || a.v1 !== b.v1 || a.f !== b.f || a.duty !== b.duty || a.tr !== b.tr) return false
  if (a.kind === 'dc' || a.t0 === b.t0) return true
  const d = ((a.t0 ?? 0) - (b.t0 ?? 0)) * a.f; return Math.abs(d - Math.round(d)) < 1e-9 * a.f
}
export function waveAt(w: Wave, t: number): number {
  if (w.kind === 'dc' || !(w.f > 0)) return w.v1
  const ph = phaseAt(w, t)
  if (w.kind === 'sine') return (w.v0 + w.v1) / 2 + (w.v1 - w.v0) / 2 * Math.sin(2 * Math.PI * ph)
  const tr = Math.min(0.2, Math.max(1e-6, w.tr * w.f)), d = Math.min(1 - tr, Math.max(tr, w.duty))
  if (ph < tr) return w.v0 + (w.v1 - w.v0) * ph / tr
  if (ph < d) return w.v1
  if (ph < d + tr) return w.v1 + (w.v0 - w.v1) * (ph - d) / tr
  return w.v0
}

/** Nächster Zeitpunkt nach t, an dem ein PWM-Signal seine Steigung ändert (Flankenbeginn/-ende). */
export function nextEdge(w: Wave, t: number): number {
  if (w.kind !== 'pwm' || !(w.f > 0)) return Infinity
  const T = 1 / w.f, tr = Math.min(0.2, Math.max(1e-6, w.tr * w.f)), d = Math.min(1 - tr, Math.max(tr, w.duty))
  const t0 = w.t0 ?? 0, base = t0 + Math.floor((t - t0) / T + 1e-12) * T, ph = (t - base) / T
  for (const e of [tr, d, d + tr, 1]) if (e > ph + 1e-9) return base + e * T
  return base + T + tr * T
}

export type Elem =
  | { t: 'R'; ref: string; a: number; b: number; r: number }
  | { t: 'C'; ref: string; a: number; b: number; c: number }
  | { t: 'L'; ref: string; a: number; b: number; l: number; rs: number }
  | { t: 'V'; ref: string; a: number; b: number; wave: Wave; rs: number }
  | { t: 'I'; ref: string; a: number; b: number; i: number; vmin?: number } // Strom fließt im Bauteil von a nach b; mit vmin: unter dieser Spannung wie Widerstand vmin/i (Konstantstromlast)
  | { t: 'D'; ref: string; a: number; k: number; is: number; n: number; rs: number; bv?: number; ibv?: number; nvz?: number } // bv: Durchbruch, Strom ibv bei −bv, Zuwachs um den Faktor e je nvz Volt
  | { t: 'Q'; ref: string; c: number; b: number; e: number; pnp: boolean; bf: number; is: number; br?: number; vaf?: number; ikf?: number } // vaf: Early-Spannung, ikf: Kniestrom (0 = ohne)
  | { t: 'M'; ref: string; d: number; g: number; s: number; p: boolean; vth: number; kp: number; lambda?: number; nvt?: number } // I = kp·((Ugs−vth)·Uds − Uds²/2)·(1+λ·Uds), unter der Schwelle exponentiell mit nvt; Body-Diode eingebaut
  | { t: 'SW'; ref: string; a: number; b: number; closed: boolean; ron: number }
  | { t: 'REG'; ref: string; in: number; out: number; gnd: number; vset: number; dropout: number; /** Abfall je Ampere und Innenwiderstand am Ausgang */ rdrop?: number; rout?: number; iq: number; eff: number; switching: boolean; boost?: number; bb?: boolean } // boost: Aufwärtswandler, Mindest-Eingangsspannung in V; bb: Auf-/Abwärtswandler, regelt auch bei höherem Eingang

export interface Circuit { nodes: string[]; elems: Elem[] }

// GMIN: Leckleitwert jedes Knotens gegen Masse; GDEV: Leckleitwert gesperrter Halbleiter (kleiner, damit offene Ausgänge auf 0 V liegen)
const VT = VT_DEFAULT, GMIN = 1e-10, GDEV = 1e-13, ROFF = 1e13, RMIN = 1e-6
/** Innenwiderstand eines Reglerausgangs, wenn keiner genannt ist: 50 mΩ (geschätzt, wie in core/sim) */
const ROUT = 0.05
/** Eigenverbrauch eines Reglers: unter dieser Eingangsspannung wie ein Widerstand */
const IQ_V = 1.5
/** Body-Diode: 0,75 V bei 1 A, 1 pA Sperrstrom (geschätzt) */
const BODY_IS = 1e-12, BODY_NVT = 0.75 / Math.log(1e12)
/** Newton: Grenzen für die Änderung je Durchlauf */
const RELTOL = 1e-6, VNTOL = 1e-8, ABSTOL = 1e-10
/** Fehlergrenze je Zeitschritt (relativ, absolut in V bzw. A); kleinster Teilschritt = größter verlangter Schritt / FINE; Teilschritte je Flanke */
const LTE_REL = 2e-3, LTE_ABS = 2e-5, FINE = 128, RAMP_PTS = 16
const expl = (x: number) => x > 40 ? Math.exp(40) * (1 + x - 40) : Math.exp(x) // linear fortgesetzt gegen Überlauf

export class CircuitSim {
  time = 0
  x: Float64Array            // Lösung: Knotenspannungen (1..n-1), danach Zweigströme
  readonly n: number         // Anzahl Knoten inkl. Masse
  readonly size: number
  private branch: Int32Array // Index der Zweigstrom-Unbekannten je Element (−1 = keine)
  private A: Float64Array; private z: Float64Array
  // Elimination: Reihenfolge der Unbekannten (wenig verbundene zuerst, sonst füllt die Versorgungsschiene die Matrix auf), umsortierte Matrix, Lösung
  private order: Int32Array; private B: Float64Array; private y: Float64Array; private nz: Int32Array
  // Zustand am letzten gültigen Zeitpunkt: Knotenspannungen, Spulenstrom/-spannung, Kondensatorstrom
  private prevV: Float64Array; private prevI: Float64Array; private prevVL: Float64Array; private ic: Float64Array
  private junc: Float64Array; private on: Uint8Array // Sperrschichtspannungen (2 je Element), Reglerzustand (0 sperrt, 1 regelt, 2 Durchlass)
  private limited = false // in dieser Iteration begrenzt oder Zustand gewechselt: die Lösung ist noch nicht gültig
  /** Rundungsrauschen der Lösung (A bzw. V): Bei sehr kurzen Schritten ist C/h bzw. L/h riesig, feiner als eine Spannungsstufe mal diesem Leitwert lässt sich ein Strom nicht bestimmen */
  private noiseI = 0; private noiseV = 0; private gC = 0
  private q = new Float64Array(6) // Ergebnis der Bauteilfunktionen (Ströme und Ableitungen)
  private readonly nonlin: boolean; private readonly dyn: boolean; private readonly mask: Uint8Array
  private vlim = 5
  // Schrittweitensteuerung
  private xOld: Float64Array; private xPrev: Float64Array; private jOld: Float64Array; private onOld: Uint8Array
  private hTop = 0; private hWant = 0; private hPrev = 0; private hist = 0; private jump = true; private hold = 0
  private src: { wave?: Wave; rs: number; closed: boolean }[]
  private brk = 0; private ramp = 0
  private c0: Float64Array; private p0: Float64Array
  /** Strom je Element am Ende des letzten Schritts (Richtung a → b bzw. in Kollektor/Drain hinein, beim PNP/P-Kanal heraus). */
  cur: Float64Array
  /** Leistung je Element, zeitlicher Mittelwert über den letzten Schritt. */
  pow: Float64Array
  /** Zeitliche Mittelwerte über den letzten Schritt: Knotenspannungen, Elementströme */
  vAvg: Float64Array; iAvg: Float64Array
  lastIterations = 0
  /** Schritte ohne Lösung (auch der Arbeitspunkt zählt): Die Schaltung bleibt dort auf dem letzten gültigen Stand stehen, die Werte gelten nicht. */
  failed = 0
  /** angenommene Teilschritte und Newton-Durchläufe insgesamt */
  steps = 0; iters = 0

  constructor(public c: Circuit) {
    this.n = c.nodes.length
    const ne = c.elems.length
    this.branch = new Int32Array(ne).fill(-1)
    let k = this.n - 1
    c.elems.forEach((e, i) => { if (e.t === 'V' || e.t === 'L' || e.t === 'REG') this.branch[i] = k++ })
    this.size = k
    this.x = new Float64Array(k); this.A = new Float64Array(k * k); this.z = new Float64Array(k)
    this.B = new Float64Array(k * k); this.y = new Float64Array(k); this.nz = new Int32Array(k)
    const deg = new Float64Array(k).fill(2)
    for (let i = 0; i < this.n - 1; i++) deg[i] = 0
    for (const e of c.elems) for (const nd of e.t === 'D' ? [e.a, e.k] : e.t === 'Q' ? [e.c, e.b, e.e] : e.t === 'M' ? [e.d, e.g, e.s] : e.t === 'REG' ? [e.in, e.out, e.gnd] : [e.a, e.b]) if (nd > 0) deg[nd - 1]++
    this.order = Int32Array.from({ length: k }, (_, i) => i).sort((a, b) => deg[a] - deg[b] || a - b)
    this.prevV = new Float64Array(this.n); this.prevI = new Float64Array(ne); this.prevVL = new Float64Array(ne); this.ic = new Float64Array(ne)
    this.junc = new Float64Array(ne * 2); this.on = new Uint8Array(ne)
    this.xOld = new Float64Array(k); this.xPrev = new Float64Array(k); this.jOld = new Float64Array(ne * 2); this.onOld = new Uint8Array(ne)
    this.cur = new Float64Array(ne); this.pow = new Float64Array(ne); this.vAvg = new Float64Array(this.n); this.iAvg = new Float64Array(ne)
    this.c0 = new Float64Array(ne); this.p0 = new Float64Array(ne)
    this.nonlin = c.elems.some(e => e.t === 'D' || e.t === 'Q' || e.t === 'M' || e.t === 'REG' || (e.t === 'I' && !!e.vmin))
    this.dyn = c.elems.some(e => e.t === 'C' || e.t === 'L')
    // Größen, deren Verlauf die Schrittweite bestimmt: Knotenspannungen und Spulenströme
    this.mask = new Uint8Array(k)
    for (let i = 0; i < this.n - 1; i++) this.mask[i] = 1
    c.elems.forEach((e, i) => { if (e.t === 'L') this.mask[this.branch[i]] = 1 })
    this.src = c.elems.map(() => ({ rs: 0, closed: false }))
    this.changed()
  }
  v(node: number): number { return node > 0 ? this.x[node - 1] : 0 }

  /** Gleichstrom-Arbeitspunkt (Kondensatoren offen, Spulen kurz): direkt, sonst Quellen hochfahren, sonst mit abnehmendem Leckleitwert. Ohne Lösung beginnt der Lauf bei 0 V und zählt als nicht konvergiert. */
  operatingPoint(): boolean {
    const t = this.time
    const reset = () => { this.x.fill(0); this.junc.fill(0); this.on.fill(0) }
    reset()
    let ok = this.newton(t, 0, 1, 1, GMIN, 100)
    if (!ok) {
      reset()
      let s = 0, ds = 0.1
      this.save()
      for (let k = 0; k < 200 && !ok; k++) {
        const sn = Math.min(1, s + ds)
        if (this.newton(t, 0, 1, sn, GMIN, 100)) { s = sn; ds = Math.min(0.1, ds * 2); this.save(); ok = s >= 1 }
        else { this.restore(); ds *= 0.25; if (ds < 1e-5) break }
      }
    }
    if (!ok) { reset(); ok = true; for (let g = 1e-2; ok && g > GMIN; g *= 0.1) ok = this.newton(t, 0, 1, 1, g, 100); ok = ok && this.newton(t, 0, 1, 1, GMIN, 100) }
    if (!ok) { reset(); this.failed++ }
    this.commit(0, 1)
    this.evaluate(t)
    this.pow.set(this.p0); this.iAvg.set(this.cur)
    for (let i = 1; i < this.n; i++) this.vAvg[i] = this.x[i - 1]
    this.jump = true; this.hist = 0
    return ok
  }

  /** Bis time + dt rechnen. false: keine Lösung, die Schaltung steht auf dem letzten gültigen Stand (failed zählt mit). */
  step(dt: number): boolean {
    const t1 = this.time + dt, eps = dt * 1e-9
    if (this.changed()) { this.jump = true; this.hold = 0 }
    if (dt > this.hTop) { this.hTop = dt; this.hWant = dt }
    const hMin = this.hTop / FINE, hJump = this.hTop * 1e-4
    // nach vielen vergeblichen Schritten nicht weiter versuchen, bis sich etwas an der Schaltung ändert
    if (this.hold >= 20) { this.failed++; this.time = t1; return false }
    this.vAvg.fill(0); this.iAvg.fill(0); this.pow.fill(0)
    let t = this.time, ok = true, be = false, rej = 0, done = 0
    while (t1 - t > eps) {
      this.limits(t)
      let end = t1, atBrk = false
      if (this.brk <= t1 + eps) { end = Math.min(this.brk, t1); atBrk = true }
      let h = end - t, want = this.jump ? hJump : this.dyn ? this.hWant : Infinity
      if (this.ramp > 0 && !this.jump) want = Math.min(want, Math.max(this.ramp, hMin))
      let clipped = true
      if (want < h) { h = h < 2 * want ? h / 2 : want; atBrk = false; clipped = false; end = t + h }
      const atMin = h <= hMin * 1.000001, al = this.jump || be || atMin ? 1 : 2
      this.save()
      if (!this.newton(end, h, al, 1, GMIN, 60)) {
        this.restore()
        if (h > hMin / 1000 && !this.jump) { be = true; this.hWant = h / 4; continue }
        if (!this.newton(end, h, 1, 1, GMIN, 400)) { this.restore(); ok = false; break }
      }
      let ratio = 0
      if (this.dyn && !this.jump) {
        ratio = this.hist === 0 ? this.slopeErr(h) : this.predErr(h)
        if (ratio > 1 && !atMin) {
          this.restore()
          let f = 0.9 / Math.sqrt(ratio)
          if (f < 0.1) f = 0.1
          else if (this.hist > 0 && ++rej >= 2) be = true // zweimal hintereinander zu groß heißt: Trapez schwingt hinter einer Sperrdiode
          this.hWant = Math.max(h * f, hMin)
          continue
        }
      }
      // angenommen
      this.steps++; done += h
      this.commit(h, al)
      this.c0.set(this.cur); const p1 = this.pow
      for (let i = 1; i < this.n; i++) this.vAvg[i] += 0.5 * h * (this.xOld[i - 1] + this.x[i - 1])
      for (let i = 0; i < p1.length; i++) p1[i] += 0.5 * h * this.p0[i]
      this.evaluate(end)
      for (let i = 0; i < p1.length; i++) { p1[i] += 0.5 * h * this.p0[i]; this.iAvg[i] += 0.5 * h * (this.c0[i] + this.cur[i]) }
      let kink = atBrk || (atMin && ratio > 1)
      for (let i = 0; i < this.on.length; i++) if (this.on[i] !== this.onOld[i]) kink = true // Reglerzustand gewechselt
      this.xPrev.set(this.xOld); this.hPrev = h; t = end; be = false; rej = 0
      if (kink) { this.jump = true; this.hist = 0; this.hWant = this.hTop }
      else if (this.jump) { this.jump = false; this.hist = 0 }
      else {
        this.hist++
        const g = h * Math.min(2, 0.9 / Math.sqrt(Math.max(ratio, 0.01)))
        this.hWant = Math.min(2 * this.hTop, clipped ? Math.max(this.hWant, g) : g)
      }
    }
    if (done > 0) for (const a of [this.vAvg, this.iAvg, this.pow]) for (let i = 0; i < a.length; i++) a[i] /= done
    else { this.pow.set(this.p0); this.iAvg.set(this.cur); for (let i = 1; i < this.n; i++) this.vAvg[i] = this.x[i - 1] }
    this.time = t1
    if (ok) this.hold = 0
    else { this.failed++; this.hold++; this.jump = true; this.hist = 0 }
    return ok
  }

  private save() { this.xOld.set(this.x); this.jOld.set(this.junc); this.onOld.set(this.on) }
  private restore() { this.x.set(this.xOld); this.junc.set(this.jOld); this.on.set(this.onOld) }
  /** Hat jemand von außen eine Quelle oder einen Schalter umgestellt (Firmware, Taster)? */
  private changed(): boolean {
    let r = false, vm = 0
    this.c.elems.forEach((e, i) => {
      const s = this.src[i]
      if (e.t === 'V') {
        const a = s.wave, b = e.wave
        if (!a || s.rs !== e.rs || !sameWave(a, b)) r = true
        s.wave = b; s.rs = e.rs
        vm = Math.max(vm, Math.abs(b.v0), Math.abs(b.v1))
      } else if (e.t === 'SW') { if (s.closed !== e.closed) r = true; s.closed = e.closed }
    })
    this.vlim = Math.max(5, vm * 0.1)
    return r
  }
  /** nächste Knickstelle der Quellen (brk) und größter Teilschritt bei t (ramp, 0 = frei): Flanken und Sinus nicht überspringen */
  private limits(t: number) {
    this.brk = Infinity; this.ramp = 0
    for (const e of this.c.elems) {
      if (e.t !== 'V' || !(e.wave.f > 0) || e.wave.kind === 'dc') continue
      const w = e.wave, T = 1 / w.f
      let h = 0
      if (w.kind === 'sine') h = T / 40
      else {
        const b = nextEdge(w, t); if (b < this.brk) this.brk = b
        const ph = phaseAt(w, (t + b) / 2), tr = Math.min(0.2, Math.max(1e-6, w.tr * w.f)), d = Math.min(1 - tr, Math.max(tr, w.duty))
        if (this.nonlin && w.v0 !== w.v1 && (ph < tr || (ph >= d && ph < d + tr))) h = tr * T / RAMP_PTS
      }
      if (h > 0 && (this.ramp === 0 || h < this.ramp)) this.ramp = h
    }
  }

  // ------------------------------------------------------------------ Bauteilfunktionen (Ergebnis in q)
  /** Spannungsbegrenzung an einer Sperrschicht (wie pnjlim in SPICE) */
  private limitJ(vnew: number, vold: number, nvt: number, is: number): number {
    const vcrit = nvt * Math.log(nvt / (Math.SQRT2 * is))
    if (vnew > 0 && vnew > vcrit && Math.abs(vnew - vold) > 2 * nvt) {
      this.limited = true
      if (vold > 0) { const arg = 1 + (vnew - vold) / nvt; return arg > 0 ? vold + nvt * Math.log(arg) : vcrit }
      return nvt * Math.log(vnew / nvt)
    }
    return vnew
  }
  /** Diode: Strom q0 und Leitwert q1 bei der Sperrschichtspannung v */
  private dio(e: Extract<Elem, { t: 'D' }>, v: number) {
    const nvt = e.n * VT, ex = expl(v / nvt)
    this.q[0] = e.is * (ex - 1); this.q[1] = e.is * ex / nvt
    if (e.bv && e.ibv && e.nvz) { const eb = expl(-(v + e.bv) / e.nvz); this.q[0] -= e.ibv * (eb - expl(-e.bv / e.nvz)); this.q[1] += e.ibv * eb / e.nvz }
  }
  /** Sperrschichtspannung hinter dem Bahnwiderstand aus der Klemmenspannung (eine Newton-Stufe ab der letzten) */
  private dioInner(e: Extract<Elem, { t: 'D' }>, ei: number, u: number): number {
    if (!(e.rs > 0)) return u
    const v = this.junc[ei * 2]
    this.dio(e, v)
    return u - e.rs * (this.q[0] + this.q[1] * (u - v)) / (1 + this.q[1] * e.rs)
  }
  /** MOSFET-Kanal: q0 Strom Drain → Source, q1/q2/q3 Ableitung nach Gate, Drain, Source. Bei vertauschter Polung tauschen Drain und Source die Rolle. */
  private mos(e: Extract<Elem, { t: 'M' }>) {
    const pol = e.p ? -1 : 1, la = e.lambda ?? 0.01, nv = e.nvt ?? 1.5 * VT
    const vd = pol * this.v(e.d), vs = pol * this.v(e.s), vg = pol * this.v(e.g)
    const rev = vd < vs, vds = Math.abs(vd - vs), x = (vg - Math.min(vd, vs) - e.vth) / (2 * nv)
    let vgt = 2 * nv * x, sg = 1
    if (x <= 40) { const ex = Math.exp(x); vgt = 2 * nv * Math.log1p(ex); sg = ex / (1 + ex) }
    const m = 1 + la * vds
    let i = 0, gm = 0, gd = 0
    if (vds < vgt) { const f = e.kp * (vgt - 0.5 * vds) * vds; i = f * m; gm = e.kp * vds * m * sg; gd = e.kp * (vgt - vds) * m + f * la }
    else { const f = 0.5 * e.kp * vgt * vgt; i = f * m; gm = e.kp * vgt * m * sg; gd = f * la }
    const q = this.q
    if (rev) { q[0] = -pol * i; q[1] = -gm; q[2] = gm + gd; q[3] = -gd } else { q[0] = pol * i; q[1] = gm; q[2] = gd; q[3] = -gm - gd }
  }
  /** Bipolartransistor (Transportmodell mit Early-Spannung und Stromrückgang): q0 Kollektor-, q1 Basisstrom (Zählrichtung NPN), q2/q3 Ableitung von q0, q4/q5 von q1 nach Ube, Ubc */
  private bjt(e: Extract<Elem, { t: 'Q' }>, be: number, bc: number) {
    const br = e.br ?? 1, vaf = e.vaf ?? 0, ikf = e.ikf ?? 0
    const eb = expl(be / VT), ec = expl(bc / VT), ibe = e.is * (eb - 1), ibc = e.is * (ec - 1), gbe = e.is * eb / VT, gbc = e.is * ec / VT
    const kq = vaf > 0 ? 1 - bc / vaf : 1, sq = ikf > 0 ? Math.sqrt(1 + 4 * Math.max(ibe, -ikf / 5) / ikf) : 1, f = 2 / (1 + sq), di = ibe - ibc
    const q = this.q
    q[0] = di * kq * f - ibc / br; q[1] = ibe / e.bf + ibc / br
    q[2] = gbe * kq * f - (ikf > 0 ? di * kq * f / (1 + sq) * 2 * gbe / (ikf * sq) : 0)
    q[3] = -gbc * kq * f - (vaf > 0 ? di * f / vaf : 0) - gbc / br
    q[4] = gbe / e.bf; q[5] = gbc / br
  }
  /** Aufwärtswandler: Sollwert am Ausgang. Unter der Mindestspannung liegt dort nur der Eingang hinter Drossel und Diode (0,4 V, Schottky, Richtwert), der Übergang ist über 10 % verschliffen, damit die Iteration nicht springt. */
  private boostSet(e: Extract<Elem, { t: 'REG' }>, vin: number, vset: number): number {
    const direct = e.bb ? 0 : Math.max(0, vin - 0.4)
    return direct + this.boostOn(e, vin) * Math.max(0, vset - direct)
  }
  private boostOn(e: Extract<Elem, { t: 'REG' }>, vin: number): number { return Math.min(1, Math.max(0, (vin / e.boost! - 0.9) * 10)) }
  /** Eingangsstrom eines Schaltreglers ohne Eigenverbrauch: Leistungsbilanz Pein = (Uaus + Rout·I)·I/η; fließt der Strom beim Aufwärtswandler nur durch, ist er gleich dem Ausgangsstrom */
  private regIn(e: Extract<Elem, { t: 'REG' }>, vin: number, vo: number, io: number, vset: number): number {
    const p = (vo + (e.rout ?? ROUT) * io) * io / (e.eff * Math.max(vin, 0.05))
    if (e.boost === undefined || e.bb) return p
    const w = this.boostOn(e, vin) * Math.min(1, Math.max(0, (vset - (vin - 0.4)) * 10))
    return w * p + (1 - w) * io
  }

  // ------------------------------------------------------------------ Matrix
  private stG(a: number, b: number, g: number) {
    const { A, size } = this
    if (a > 0) A[(a - 1) * size + a - 1] += g
    if (b > 0) A[(b - 1) * size + b - 1] += g
    if (a > 0 && b > 0) { A[(a - 1) * size + b - 1] -= g; A[(b - 1) * size + a - 1] -= g }
  }
  /** Strom i fließt von a nach b durch das Element */
  private stI(a: number, b: number, i: number) { if (a > 0) this.z[a - 1] -= i; if (b > 0) this.z[b - 1] += i }
  /** Strom aus Knoten n heraus ins Bauteil hängt mit g an der Spannung von Knoten m */
  private dep(n: number, m: number, g: number) { if (n > 0 && m > 0) this.A[(n - 1) * this.size + m - 1] += g }
  private add(row: number, col: number, v: number) { if (row >= 0 && col >= 0) this.A[row * this.size + col] += v }

  /** Matrix und rechte Seite aus der aktuellen Näherung. h = 0: Gleichstrom. al: 1 = Backward-Euler, 2 = Trapez */
  private assemble(t: number, h: number, al: number, scale: number, gmin: number) {
    const { A, z, size, q, x } = this, E = this.c.elems
    A.fill(0); z.fill(0); this.limited = false; this.noiseI = 0; this.noiseV = 0; this.gC = 0
    const noise = (a: number, b: number, g: number) => { const d = 1e-15 * g * Math.max(Math.abs(this.v(a)), Math.abs(this.v(b))); if (d > this.noiseI) this.noiseI = d }
    for (let i = 0; i < this.n - 1; i++) A[i * size + i] += gmin
    for (let ei = 0; ei < E.length; ei++) {
      const e = E[ei]
      switch (e.t) {
        case 'R': case 'SW': { const g = 1 / (e.t === 'R' ? Math.max(e.r, RMIN) : e.closed ? Math.max(e.ron, RMIN) : ROFF); this.stG(e.a, e.b, g); noise(e.a, e.b, g); break }
        case 'C': {
          if (!(h > 0)) break
          const g = al * e.c / h, s = g * 1e-10 // winziger Nebenschluss auf die letzte Spannung: Knotengruppen, die nur an Kondensatoren hängen, blieben sonst ohne Bezug
          noise(e.a, e.b, g); if (g > this.gC) this.gC = g
          this.stG(e.a, e.b, g); this.stI(e.a, e.b, -g * (this.prevV[e.a] - this.prevV[e.b]) - (al - 1) * this.ic[ei])
          if (e.a > 0) { A[(e.a - 1) * size + e.a - 1] += s; z[e.a - 1] += s * this.prevV[e.a] }
          if (e.b > 0) { A[(e.b - 1) * size + e.b - 1] += s; z[e.b - 1] += s * this.prevV[e.b] }
          break
        }
        case 'I':
          // Konstantstromlast: unterhalb vmin linear wie ein Widerstand, sonst fester Strom – sonst zöge sie ein unversorgtes Netz beliebig negativ
          if (e.vmin && e.vmin > 0 && this.v(e.a) - this.v(e.b) < e.vmin) this.stG(e.a, e.b, e.i * scale / e.vmin)
          else this.stI(e.a, e.b, e.i * scale)
          break
        case 'V': case 'L': {
          const k = this.branch[ei]
          this.add(e.a - 1, k, 1); this.add(k, e.a - 1, 1); this.add(e.b - 1, k, -1); this.add(k, e.b - 1, -1)
          A[k * size + k] -= e.rs
          if (e.t === 'V') z[k] = waveAt(e.wave, t) * scale
          else if (h > 0) { const gl = al * e.l / h; this.noiseV = Math.max(this.noiseV, 1e-15 * gl * Math.abs(x[k])); A[k * size + k] -= gl; z[k] = -gl * this.prevI[ei] - (al - 1) * this.prevVL[ei] }
          break
        }
        case 'D': {
          const nvt = e.n * VT, old = this.junc[ei * 2]
          let v = this.limitJ(this.dioInner(e, ei, this.v(e.a) - this.v(e.k)), old, nvt, e.is)
          if (e.bv && e.ibv && e.nvz && v < -e.bv) v = -e.bv - this.limitJ(-(v + e.bv), -(old + e.bv), e.nvz, e.ibv)
          this.junc[ei * 2] = v
          this.dio(e, v)
          const d = 1 + q[1] * e.rs
          this.stG(e.a, e.k, q[1] / d + GDEV); this.stI(e.a, e.k, (q[0] - q[1] * v) / d)
          break
        }
        case 'Q': {
          const s = e.pnp ? -1 : 1, { c, b, e: em } = e
          const be = this.limitJ(s * (this.v(b) - this.v(em)), this.junc[ei * 2], VT, e.is), bc = this.limitJ(s * (this.v(b) - this.v(c)), this.junc[ei * 2 + 1], VT, e.is)
          this.junc[ei * 2] = be; this.junc[ei * 2 + 1] = bc
          this.bjt(e, be, bc)
          this.dep(c, b, q[2] + q[3]); this.dep(c, em, -q[2]); this.dep(c, c, -q[3])
          this.dep(b, b, q[4] + q[5]); this.dep(b, em, -q[4]); this.dep(b, c, -q[5])
          this.dep(em, b, -(q[2] + q[3] + q[4] + q[5])); this.dep(em, em, q[2] + q[4]); this.dep(em, c, q[3] + q[5])
          this.stI(c, em, s * (q[0] - q[2] * be - q[3] * bc)); this.stI(b, em, s * (q[1] - q[4] * be - q[5] * bc))
          this.stG(c, em, GDEV); this.stG(b, em, GDEV)
          break
        }
        case 'M': {
          this.mos(e)
          const { d, g, s } = e
          this.dep(d, g, q[1]); this.dep(d, d, q[2]); this.dep(d, s, q[3]); this.dep(s, g, -q[1]); this.dep(s, d, -q[2]); this.dep(s, s, -q[3])
          this.stI(d, s, q[0] - q[1] * this.v(g) - q[2] * this.v(d) - q[3] * this.v(s)); this.stG(d, s, GDEV)
          // Body-Diode: bei N-Kanal von Source nach Drain
          const a = e.p ? d : s, k = e.p ? s : d, vb = this.limitJ(this.v(a) - this.v(k), this.junc[ei * 2], BODY_NVT, BODY_IS)
          this.junc[ei * 2] = vb
          const ex = expl(vb / BODY_NVT), gb = BODY_IS * ex / BODY_NVT
          this.stG(a, k, gb); this.stI(a, k, BODY_IS * (ex - 1) - gb * vb)
          break
        }
        case 'REG': {
          // Ausgang: Spannungsquelle mit ROUT, liefert nur und sperrt, wenn der Ausgang von außen höher liegt
          const k = this.branch[ei], g0 = this.v(e.gnd), vin = this.v(e.in) - g0, vo = this.v(e.out) - g0, io = -x[k], old = this.on[ei]
          const boost = e.boost !== undefined, vset = e.vset * scale, ro = e.rout ?? ROUT, rd = ro + (e.rdrop ?? 0), tgt = boost ? this.boostSet(e, vin, vset) : vset
          const lack = tgt - vo - ro * io, room = boost ? 1 : vin - e.dropout - rd * io - vo // Fehlbetrag zum Sollwert, Reserve bis zum Durchlass
          let st = 0
          if (old === 0) st = lack > 0 && room > 0 ? (!boost && vin - e.dropout < vset ? 2 : 1) : 0
          else if (io < -ABSTOL) st = 0
          else if (boost) st = 1
          else st = old === 1 ? (room < -1e-7 ? 2 : 1) : (lack < -1e-7 ? 1 : 2)
          if (st !== old) { this.on[ei] = st; this.limited = true }
          this.add(e.out - 1, k, 1); this.add(e.gnd - 1, k, -1)
          if (st === 0) { A[k * size + k] += 1; z[k] = 0 }
          else {
            this.add(k, e.out - 1, 1); this.add(k, e.gnd - 1, -1); A[k * size + k] -= st === 2 ? rd : ro
            // Steigung des Sollwerts über der Eingangsspannung: 1 im Durchlass, 0 beim Regeln
            const s = st === 2 ? 1 : boost ? (this.boostSet(e, vin + 1e-5, vset) - tgt) / 1e-5 : 0
            this.add(k, e.in - 1, -s); this.add(k, e.gnd - 1, s)
            z[k] = st === 2 ? -e.dropout : tgt - s * vin
            if (!e.switching) { this.add(e.in - 1, k, -1); this.add(e.gnd - 1, k, 1) }
            else {
              const i0 = this.regIn(e, vin, vo, io, vset), D = 1e-6
              const gi = (this.regIn(e, vin, vo, io + D, vset) - i0) / D, go = (this.regIn(e, vin, vo + D, io, vset) - i0) / D, gv = (this.regIn(e, vin + D, vo, io, vset) - i0) / D
              this.add(e.in - 1, k, -gi); this.add(e.gnd - 1, k, gi)
              this.dep(e.in, e.out, go); this.dep(e.in, e.gnd, -go - gv); this.dep(e.in, e.in, gv)
              this.dep(e.gnd, e.out, -go); this.dep(e.gnd, e.gnd, go + gv); this.dep(e.gnd, e.in, -gv)
              this.stI(e.in, e.gnd, i0 - gi * io - go * vo - gv * vin)
            }
          }
          if (vin < IQ_V) this.stG(e.in, e.gnd, e.iq / IQ_V); else this.stI(e.in, e.gnd, e.iq)
          break
        }
      }
    }
  }

  private newton(t: number, h: number, al: number, scale: number, gmin: number, maxIt: number): boolean {
    const { x, size } = this, n1 = this.n - 1
    for (let it = 1; it <= maxIt; it++) {
      this.iters++; this.lastIterations = it
      this.assemble(t, h, al, scale, gmin)
      const xn = this.lu()
      if (!xn) return false
      // Änderung der Knotenspannungen je Durchlauf begrenzen
      let maxD = 0
      for (let i = 0; i < n1; i++) { const d = Math.abs(xn[i] - x[i]); if (d > maxD) maxD = d }
      const tolV = VNTOL + this.noiseV, tolI = ABSTOL + this.noiseI + this.gC * this.noiseV
      const f = this.nonlin && maxD > this.vlim ? this.vlim / maxD : 1
      let conv = f === 1 && !this.limited
      for (let i = 0; i < size; i++) {
        const d = (xn[i] - x[i]) * f
        if (Math.abs(d) > (i < n1 ? tolV : tolI) + RELTOL * Math.abs(xn[i])) conv = false
        x[i] += d
        if (!Number.isFinite(x[i])) return false
      }
      if (!this.nonlin) return true // lineares Netz: die erste Lösung ist exakt
      if (conv && it > 1) return true
    }
    return false
  }

  /** Gauß-Elimination mit Spaltenpivotisierung; gibt die Lösung zurück (in z) oder undefined bei singulärer Matrix. Die Pivotzeile ist fast leer: nur ihre besetzten Spalten anfassen. */
  private lu(): Float64Array | undefined {
    const { B: A, y: z, size: n, nz, order: o } = this
    for (let r = 0; r < n; r++) { const q = o[r] * n; z[r] = this.z[o[r]]; for (let c = 0; c < n; c++) A[r * n + c] = this.A[q + o[c]] }
    for (let c = 0; c < n; c++) {
      let p = c, m = Math.abs(A[c * n + c])
      for (let r = c + 1; r < n; r++) { const v = Math.abs(A[r * n + c]); if (v > m) { m = v; p = r } }
      if (!(m >= 1e-18)) return undefined
      if (p !== c) { for (let k = c; k < n; k++) { const t = A[c * n + k]; A[c * n + k] = A[p * n + k]; A[p * n + k] = t } const t = z[c]; z[c] = z[p]; z[p] = t }
      const piv = A[c * n + c]
      let m1 = 0
      for (let k = c + 1; k < n; k++) if (A[c * n + k] !== 0) nz[m1++] = k
      for (let r = c + 1; r < n; r++) {
        const f = A[r * n + c] / piv
        if (f === 0) continue
        for (let j = 0; j < m1; j++) { const k = nz[j]; A[r * n + k] -= f * A[c * n + k] }
        z[r] -= f * z[c]
      }
    }
    for (let r = n - 1; r >= 0; r--) {
      let s = z[r]
      for (let k = r + 1; k < n; k++) s -= A[r * n + k] * z[k]
      z[r] = s / A[r * n + r]
    }
    for (let r = 0; r < n; r++) this.z[o[r]] = z[r]
    return this.z
  }

  /** Zustände nach einem angenommenen Schritt fortschreiben (h = 0: Arbeitspunkt) */
  private commit(h: number, al: number) {
    this.c.elems.forEach((e, i) => {
      if (e.t === 'C') this.ic[i] = h > 0 ? al * e.c / h * ((this.v(e.a) - this.v(e.b)) - (this.prevV[e.a] - this.prevV[e.b])) - (al - 1) * this.ic[i] : 0
      else if (e.t === 'L') { const il = this.x[this.branch[i]]; this.prevI[i] = il; this.prevVL[i] = this.v(e.a) - this.v(e.b) - e.rs * il }
    })
    for (let i = 1; i < this.n; i++) this.prevV[i] = this.x[i - 1]
  }
  /** Größter Schrittfehler, bezogen auf die Grenze: Abweichung vom linearen Vorhersagewert aus den letzten beiden Punkten */
  private predErr(h: number): number {
    const f = h / this.hPrev
    let ratio = 0
    for (let i = 0; i < this.size; i++) {
      if (!this.mask[i]) continue
      const a = this.xOld[i], err = Math.abs(this.x[i] - a - (a - this.xPrev[i]) * f) * h / (h + this.hPrev)
      const r = err / (LTE_REL * Math.max(Math.abs(this.x[i]), Math.abs(a)) + LTE_ABS)
      if (r > ratio) ratio = r
    }
    return ratio
  }
  /** dasselbe für den ersten Schritt nach einer Knickstelle: Vorhersage aus den Ableitungen dort (Kondensator i/C, Spule u/L) */
  private slopeErr(h: number): number {
    let ratio = 0
    this.c.elems.forEach((e, i) => {
      let u = 0, u0 = 0, d = 0
      if (e.t === 'C' && e.c > 0) { u = this.v(e.a) - this.v(e.b); u0 = this.prevV[e.a] - this.prevV[e.b]; d = this.ic[i] / e.c }
      else if (e.t === 'L' && e.l > 0) { u = this.x[this.branch[i]]; u0 = this.prevI[i]; d = this.prevVL[i] / e.l }
      else return
      const r = Math.abs(u - u0 - d * h) / (LTE_REL * Math.max(Math.abs(u), Math.abs(u0)) + LTE_ABS)
      if (r > ratio) ratio = r
    })
    return ratio
  }

  /** Ströme (cur) und Leistungen (p0) aller Elemente aus der aktuellen Lösung. */
  private evaluate(t: number) {
    const q = this.q
    this.c.elems.forEach((e, i) => {
      let cur = 0, pw = 0
      switch (e.t) {
        case 'R': cur = (this.v(e.a) - this.v(e.b)) / Math.max(e.r, RMIN); pw = cur * (this.v(e.a) - this.v(e.b)); break
        case 'SW': cur = (this.v(e.a) - this.v(e.b)) / (e.closed ? Math.max(e.ron, RMIN) : ROFF); pw = cur * (this.v(e.a) - this.v(e.b)); break
        case 'C': cur = this.ic[i]; break
        case 'I': { const u = this.v(e.a) - this.v(e.b); cur = e.vmin && e.vmin > 0 && u < e.vmin ? e.i * u / e.vmin : e.i; pw = cur * u; break }
        case 'V': cur = this.x[this.branch[i]]; pw = -cur * waveAt(e.wave, t); break // abgegebene Leistung positiv
        case 'L': cur = this.x[this.branch[i]]; pw = cur * cur * e.rs; break
        case 'D': { const u = this.v(e.a) - this.v(e.k); this.dio(e, this.dioInner(e, i, u)); cur = q[0]; pw = Math.max(0, cur * u); break }
        case 'Q': {
          const s = e.pnp ? -1 : 1, be = s * (this.v(e.b) - this.v(e.e)), bc = s * (this.v(e.b) - this.v(e.c))
          this.bjt(e, be, bc)
          cur = q[0]; pw = Math.max(0, q[0] * (be - bc) + q[1] * be); break
        }
        case 'M': {
          this.mos(e)
          const u = this.v(e.d) - this.v(e.s), vb = e.p ? u : -u, ib = BODY_IS * (expl(vb / BODY_NVT) - 1)
          cur = (e.p ? -1 : 1) * q[0] - ib; pw = q[0] * u + ib * vb; break
        }
        case 'REG': {
          const io = this.on[i] ? Math.max(0, -this.x[this.branch[i]]) : 0, g0 = this.v(e.gnd), vin = this.v(e.in) - g0, vo = this.v(e.out) - g0
          const iin = (io > 0 ? e.switching ? this.regIn(e, vin, vo, io, e.vset) : io : 0) + e.iq * Math.min(1, vin / IQ_V)
          cur = io; pw = Math.max(0, vin * iin - vo * io); break
        }
      }
      this.cur[i] = cur; this.p0[i] = pw
    })
  }
}

export interface SimResult {
  t: Float32Array
  v: Float32Array[]      // je Knoten
  i: Float32Array[]      // je Element
  pAvg: Float64Array     // mittlere Leistung je Element
  failed: number         // Zeitschritte ohne Lösung (auch der Arbeitspunkt); > 0: Das Ergebnis taugt nicht als Beleg
  ms: number
}
export interface TransientOptions {
  duration: number; samples?: number
  /** größter Schritt; bestimmt nur, wie feine Vorgänge noch aufgelöst werden (1/128 davon) – die Genauigkeit regelt der Löser */
  maxStep?: number
  /** true: Mittelwerte je Abtastintervall statt Augenblickswerte (t = Mitte des Intervalls). Mittel über ganze PWM-Perioden sind damit exakt, auch wenn Flanken zwischen den Punkten liegen. */
  mean?: boolean
}

/** Arbeitspunkt + Zeitverlauf. samples = Anzahl gespeicherter Punkte. */
export function runTransient(c: Circuit, o: TransientOptions, onProgress?: (f: number) => void): SimResult {
  const t0 = Date.now()
  const sim = new CircuitSim(c)
  sim.operatingPoint()
  const N = Math.max(2, o.samples ?? 1500), nn = c.nodes.length, ne = c.elems.length
  const dtS = o.duration / (o.mean ? N : N - 1)
  const sub = Math.max(1, Math.ceil(dtS / (o.maxStep ?? dtS)))
  const t = new Float32Array(N), v = c.nodes.map(() => new Float32Array(N)), i = c.elems.map(() => new Float32Array(N))
  const pAvg = new Float64Array(ne), av = new Float64Array(nn), ai = new Float64Array(ne)
  if (!o.mean) { for (let n = 1; n < nn; n++) v[n][0] = sim.v(n); for (let e = 0; e < ne; e++) i[e][0] = sim.cur[e] }
  const steps = (o.mean ? N : N - 1) * sub
  for (let k = o.mean ? 0 : 1; k < N; k++) {
    av.fill(0); ai.fill(0)
    for (let s = 0; s < sub; s++) {
      sim.step(dtS / sub)
      for (let n = 1; n < nn; n++) av[n] += sim.vAvg[n] / sub
      for (let e = 0; e < ne; e++) { ai[e] += sim.iAvg[e] / sub; pAvg[e] += sim.pow[e] / steps }
    }
    t[k] = o.mean ? (k + 0.5) * dtS : sim.time
    for (let n = 1; n < nn; n++) v[n][k] = o.mean ? av[n] : sim.v(n)
    for (let e = 0; e < ne; e++) i[e][k] = o.mean ? ai[e] : sim.cur[e]
    if (k % 50 === 0) onProgress?.(k / N)
  }
  onProgress?.(1)
  return { t, v, i, pAvg, failed: sim.failed, ms: Date.now() - t0 }
}
