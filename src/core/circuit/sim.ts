// Schaltungssimulator: modifizierte Knotenanalyse, zeitdiskret (implizites Euler-Verfahren),
// nichtlineare Bauteile per Newton-Iteration mit Spannungsbegrenzung an den Sperrschichten.
//
// Knoten 0 ist Masse. Unbekannte: Knotenspannungen, dazu Zweigströme von Spannungsquellen,
// Induktivitäten und Reglerausgängen.

export interface Wave { kind: 'dc' | 'pwm' | 'sine'; v0: number; v1: number; f: number; duty: number; tr: number }
export const dc = (v: number): Wave => ({ kind: 'dc', v0: v, v1: v, f: 0, duty: 0.5, tr: 0 })
export function waveAt(w: Wave, t: number): number {
  if (w.kind === 'dc' || !(w.f > 0)) return w.v1
  const ph = (t * w.f) % 1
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
  const base = Math.floor(t / T + 1e-12) * T, ph = (t - base) / T
  for (const e of [tr, d, d + tr, 1]) if (e > ph + 1e-9) return base + e * T
  return base + T + tr * T
}

export type Elem =
  | { t: 'R'; ref: string; a: number; b: number; r: number }
  | { t: 'C'; ref: string; a: number; b: number; c: number }
  | { t: 'L'; ref: string; a: number; b: number; l: number; rs: number }
  | { t: 'V'; ref: string; a: number; b: number; wave: Wave; rs: number }
  | { t: 'I'; ref: string; a: number; b: number; i: number; vmin?: number } // Strom fließt im Bauteil von a nach b; mit vmin: unter dieser Spannung wie Widerstand vmin/i (Konstantstromlast)
  | { t: 'D'; ref: string; a: number; k: number; is: number; n: number; rs: number }
  | { t: 'Q'; ref: string; c: number; b: number; e: number; pnp: boolean; bf: number; is: number }
  | { t: 'M'; ref: string; d: number; g: number; s: number; p: boolean; vth: number; kp: number; vovMax?: number }
  | { t: 'SW'; ref: string; a: number; b: number; closed: boolean; ron: number }
  | { t: 'REG'; ref: string; in: number; out: number; gnd: number; vset: number; dropout: number; iq: number; eff: number; switching: boolean }

export interface Circuit { nodes: string[]; elems: Elem[] }

// GMIN: Leckleitwert jedes Knotens gegen Masse; GDEV: Leckleitwert gesperrter Halbleiter (kleiner, damit offene Ausgänge auf 0 V liegen)
const VT = 0.025852, GMIN = 1e-9, GDEV = 1e-12, ROFF = 1e12
const expl = (x: number) => x > 40 ? Math.exp(40) * (1 + x - 40) : Math.exp(x) // linear fortgesetzt gegen Überlauf

/** Spannungsbegrenzung an einer Sperrschicht (wie pnjlim in SPICE). */
let limited = false // wurde in dieser Iteration eine Sperrschichtspannung begrenzt? Dann ist die Lösung noch nicht gültig.
function limitJ(vnew: number, vold: number, nvt: number, vcrit: number): number {
  if (vnew > vcrit && Math.abs(vnew - vold) > 2 * nvt) {
    limited = true
    if (vold > 0) { const arg = 1 + (vnew - vold) / nvt; return arg > 0 ? vold + nvt * Math.log(arg) : vcrit }
    return nvt * Math.log(vnew / nvt)
  }
  return vnew
}

export class CircuitSim {
  time = 0
  x: Float64Array            // Lösung: Knotenspannungen (1..n-1), danach Zweigströme
  readonly n: number         // Anzahl Knoten inkl. Masse
  readonly size: number
  private branch: Int32Array // Index der Zweigstrom-Unbekannten je Element (−1 = keine)
  private A: Float64Array; private z: Float64Array
  private prevV: Float64Array; private prevI: Float64Array
  private junc: Float64Array // zuletzt verwendete Sperrschichtspannungen (2 je Element)
  private regI: Float64Array // Reglereingangsstrom aus der letzten Iteration
  /** Momentanwerte je Element: Strom (Richtung a→b bzw. in Kollektor/Drain hinein) und Leistung. */
  cur: Float64Array; pow: Float64Array
  lastIterations = 0; failed = 0

  constructor(public c: Circuit) {
    this.n = c.nodes.length
    this.branch = new Int32Array(c.elems.length).fill(-1)
    let k = this.n - 1
    c.elems.forEach((e, i) => { if (e.t === 'V' || e.t === 'L' || e.t === 'REG') this.branch[i] = k++ })
    this.size = k
    this.x = new Float64Array(k); this.A = new Float64Array(k * k); this.z = new Float64Array(k)
    this.prevV = new Float64Array(this.n); this.prevI = new Float64Array(c.elems.length)
    this.junc = new Float64Array(c.elems.length * 2); this.regI = new Float64Array(c.elems.length)
    this.cur = new Float64Array(c.elems.length); this.pow = new Float64Array(c.elems.length)
  }
  v(node: number): number { return node > 0 ? this.x[node - 1] : 0 }

  /** Gleichstrom-Arbeitspunkt: Quellen werden stufenweise hochgefahren, Kondensatoren sind offen. */
  operatingPoint(): boolean {
    let ok = true
    for (const s of [0.1, 0.3, 0.6, 0.85, 1]) ok = this.solve(0, 1e12, s, 200) && ok
    // Kondensatoren auf ihre Arbeitspunktspannung laden
    for (let i = 1; i < this.n; i++) this.prevV[i] = this.x[i - 1]
    this.c.elems.forEach((e, i) => { if (e.t === 'L') this.prevI[i] = this.x[this.branch[i]] })
    this.evaluate(0)
    return ok
  }

  /** Einen Zeitschritt rechnen; halbiert bei Nichtkonvergenz. */
  step(dt: number): boolean {
    const t1 = this.time + dt
    let ok = this.solve(t1, dt, 1, 60)
    if (!ok) {
      // in kleineren Teilschritten erneut versuchen
      const save = this.x.slice()
      let sub = 4, done = false
      while (sub <= 64 && !done) {
        this.x.set(save)
        const pv = this.prevV.slice(), pi = this.prevI.slice()
        done = true
        for (let k = 1; k <= sub; k++) {
          if (!this.solve(this.time + dt * k / sub, dt / sub, 1, 60)) { done = false; break }
          this.commit()
        }
        if (!done) { this.prevV.set(pv); this.prevI.set(pi); sub *= 4 }
      }
      ok = done
      if (!ok) { this.failed++; this.solve(t1, dt, 1, 200) }
    }
    this.commit()
    this.time = t1
    this.evaluate(t1)
    return ok
  }
  private commit() {
    for (let i = 1; i < this.n; i++) this.prevV[i] = this.x[i - 1]
    this.c.elems.forEach((e, i) => { if (e.t === 'L') this.prevI[i] = this.x[this.branch[i]] })
  }

  private solve(t: number, dt: number, srcScale: number, maxIt: number): boolean {
    const { A, z, size, x } = this
    const n1 = this.n - 1
    const E = this.c.elems
    const stampG = (a: number, b: number, g: number) => {
      if (a > 0) A[(a - 1) * size + a - 1] += g
      if (b > 0) A[(b - 1) * size + b - 1] += g
      if (a > 0 && b > 0) { A[(a - 1) * size + b - 1] -= g; A[(b - 1) * size + a - 1] -= g }
    }
    const stampI = (a: number, b: number, i: number) => { if (a > 0) z[a - 1] -= i; if (b > 0) z[b - 1] += i } // Strom i fließt von a nach b durch das Element
    // gesteuerte Leitwerte: Strom von p nach q abhängig von Spannung (c − d)
    const stampGm = (p: number, q: number, c: number, d: number, g: number) => {
      if (p > 0 && c > 0) A[(p - 1) * size + c - 1] += g
      if (p > 0 && d > 0) A[(p - 1) * size + d - 1] -= g
      if (q > 0 && c > 0) A[(q - 1) * size + c - 1] -= g
      if (q > 0 && d > 0) A[(q - 1) * size + d - 1] += g
    }
    const V = (nd: number) => nd > 0 ? x[nd - 1] : 0
    let it = 0
    for (; it < maxIt; it++) {
      A.fill(0); z.fill(0); limited = false
      for (let i = 0; i < n1; i++) A[i * size + i] += GMIN
      for (let ei = 0; ei < E.length; ei++) {
        const e = E[ei]
        switch (e.t) {
          case 'R': stampG(e.a, e.b, 1 / Math.max(e.r, 1e-6)); break
          case 'SW': stampG(e.a, e.b, 1 / (e.closed ? e.ron : ROFF)); break
          case 'C': { const g = e.c / dt; stampG(e.a, e.b, g); stampI(e.a, e.b, -g * (this.prevV[e.a] - this.prevV[e.b])); break }
          case 'I': {
            // Konstantstromlast: unterhalb vmin linear wie ein Widerstand, sonst fester Strom – sonst zöge sie ein unversorgtes Netz beliebig negativ
            if (e.vmin && e.vmin > 0 && V(e.a) - V(e.b) < e.vmin) stampG(e.a, e.b, e.i * srcScale / e.vmin)
            else stampI(e.a, e.b, e.i * srcScale)
            break
          }
          case 'V': case 'L': {
            const k = this.branch[ei]
            if (e.a > 0) { A[(e.a - 1) * size + k] += 1; A[k * size + e.a - 1] += 1 }
            if (e.b > 0) { A[(e.b - 1) * size + k] -= 1; A[k * size + e.b - 1] -= 1 }
            if (e.t === 'V') { A[k * size + k] -= e.rs; z[k] = waveAt(e.wave, t) * srcScale }
            else { const r = e.l / dt + e.rs; A[k * size + k] -= r; z[k] = -(e.l / dt) * this.prevI[ei] }
            break
          }
          case 'D': {
            const nvt = e.n * VT, vcrit = nvt * Math.log(nvt / (Math.SQRT2 * e.is))
            let v = V(e.a) - V(e.k)
            v = limitJ(v, this.junc[ei * 2], nvt, vcrit); this.junc[ei * 2] = v
            const ex = expl(v / nvt)
            const id = e.is * (ex - 1), g = e.is * ex / nvt + GDEV
            stampG(e.a, e.k, g); stampI(e.a, e.k, id - (g - GDEV) * v)
            break
          }
          case 'Q': {
            const s = e.pnp ? -1 : 1, vcrit = VT * Math.log(VT / (Math.SQRT2 * e.is)), br = 4
            let vbe = s * (V(e.b) - V(e.e)), vbc = s * (V(e.b) - V(e.c))
            vbe = limitJ(vbe, this.junc[ei * 2], VT, vcrit); vbc = limitJ(vbc, this.junc[ei * 2 + 1], VT, vcrit)
            this.junc[ei * 2] = vbe; this.junc[ei * 2 + 1] = vbc
            const ef = expl(vbe / VT), er = expl(vbc / VT)
            const If = e.is * (ef - 1), Ir = e.is * (er - 1), gf = e.is * ef / VT, gr = e.is * er / VT
            // Ic = If − Ir·(1 + 1/βr),  Ib = If/βf + Ir/βr
            const ic = If - Ir * (1 + 1 / br), ib = If / e.bf + Ir / br
            const gcf = gf, gcr = -gr * (1 + 1 / br), gbf = gf / e.bf, gbr = gr / br
            // Kollektorstrom (c → e), Basisstrom (b → e), jeweils abhängig von vbe und vbc
            stampGm(e.c, e.e, e.b, e.e, gcf); stampGm(e.c, e.e, e.b, e.c, gcr)
            stampGm(e.b, e.e, e.b, e.e, gbf); stampGm(e.b, e.e, e.b, e.c, gbr)
            stampI(e.c, e.e, s * (ic - gcf * vbe - gcr * vbc)); stampI(e.b, e.e, s * (ib - gbf * vbe - gbr * vbc))
            stampG(e.c, e.e, GDEV)
            break
          }
          case 'M': {
            const s = e.p ? -1 : 1
            let d = e.d, src = e.s
            let vds = s * (V(d) - V(src))
            if (vds < 0) { const tmp = d; d = src; src = tmp; vds = -vds } // symmetrisch: Rollen tauschen
            // Übersteuerung auf den Datenblattpunkt begrenzen: Rds(on) wird nie kleiner als angegeben
            const vgs = s * (V(e.g) - V(src)), vovRaw = vgs - e.vth, capped = e.vovMax !== undefined && vovRaw > e.vovMax, vov = capped ? e.vovMax! : vovRaw
            let id = 0, gm = 0, gds = 0
            if (vov > 0) {
              if (vds < vov) { id = e.kp * (vov * vds - vds * vds / 2); gm = e.kp * vds; gds = e.kp * (vov - vds) }
              else { const lam = 0.01; id = e.kp / 2 * vov * vov * (1 + lam * vds); gm = e.kp * vov * (1 + lam * vds); gds = e.kp / 2 * vov * vov * lam }
            }
            if (capped) gm = 0
            gds += GDEV
            stampGm(d, src, e.g, src, gm); stampG(d, src, gds)
            stampI(d, src, s * (id - gm * vgs - gds * vds + GDEV * vds))
            // Body-Diode: bei N-Kanal von Source nach Drain
            const a = e.p ? e.d : e.s, k = e.p ? e.s : e.d, nvt = VT, is = 1e-12, vcrit = nvt * Math.log(nvt / (Math.SQRT2 * is))
            let vb = V(a) - V(k); vb = limitJ(vb, this.junc[ei * 2], nvt, vcrit); this.junc[ei * 2] = vb
            const ex = expl(vb / nvt), gb = is * ex / nvt + GDEV
            stampG(a, k, gb); stampI(a, k, is * (ex - 1) - (gb - GDEV) * vb)
            break
          }
          case 'REG': {
            // Ausgang: Spannungsquelle mit kleinem Innenwiderstand, Sollwert durch Eingang begrenzt.
            // Eingang: zieht den Ausgangsstrom (Linearregler) bzw. die Ausgangsleistung / Wirkungsgrad (Schaltregler).
            const k = this.branch[ei]
            const vin = V(e.in) - V(e.gnd)
            const vt = Math.max(0, Math.min(e.vset, vin - e.dropout)) * srcScale
            if (e.out > 0) { A[(e.out - 1) * size + k] += 1; A[k * size + e.out - 1] += 1 }
            if (e.gnd > 0) { A[(e.gnd - 1) * size + k] -= 1; A[k * size + e.gnd - 1] -= 1 }
            A[k * size + k] -= 0.05; z[k] = vt
            const iout = Math.max(0, -x[k]) // Zweigstrom ist negativ, wenn die Quelle liefert
            const vout = V(e.out) - V(e.gnd)
            let iin = e.switching ? (vin > 0.5 ? iout * Math.max(0, vout) / (vin * e.eff) : 0) : iout
            iin += vin > 1 ? e.iq : 0
            // gedämpft nachführen, damit die Rückwirkung auf den Eingang nicht schwingt
            this.regI[ei] += 0.6 * (iin - this.regI[ei])
            stampI(e.in, e.gnd, this.regI[ei])
            break
          }
        }
      }
      const xn = this.lu()
      if (!xn) return false
      // Schrittweite der Knotenspannungen begrenzen
      let maxD = 0
      for (let i = 0; i < n1; i++) { const d = Math.abs(xn[i] - x[i]); if (d > maxD) maxD = d }
      const f = maxD > 5 ? 5 / maxD : 1
      let conv = (maxD < 1e-9 || f === 1) && !limited
      for (let i = 0; i < size; i++) {
        const d = (xn[i] - x[i]) * f
        if (i < n1 ? Math.abs(d) > 1e-5 + 1e-4 * Math.abs(xn[i]) : Math.abs(d) > 1e-8 + 1e-4 * Math.abs(xn[i])) conv = false
        x[i] += d
        if (!Number.isFinite(x[i])) return false
      }
      if (conv && it > 0) { it++; break }
    }
    this.lastIterations = it
    return it < maxIt
  }

  /** Gauß-Elimination mit Spaltenpivotisierung; gibt die Lösung zurück (in z) oder undefined bei singulärer Matrix. */
  private lu(): Float64Array | undefined {
    const { A, z, size: n } = this
    for (let c = 0; c < n; c++) {
      let p = c, m = Math.abs(A[c * n + c])
      for (let r = c + 1; r < n; r++) { const v = Math.abs(A[r * n + c]); if (v > m) { m = v; p = r } }
      if (m < 1e-18) return undefined
      if (p !== c) { for (let k = c; k < n; k++) { const t = A[c * n + k]; A[c * n + k] = A[p * n + k]; A[p * n + k] = t } const t = z[c]; z[c] = z[p]; z[p] = t }
      const piv = A[c * n + c]
      for (let r = c + 1; r < n; r++) {
        const f = A[r * n + c] / piv
        if (f === 0) continue
        for (let k = c + 1; k < n; k++) A[r * n + k] -= f * A[c * n + k]
        z[r] -= f * z[c]
      }
    }
    for (let r = n - 1; r >= 0; r--) {
      let s = z[r]
      for (let k = r + 1; k < n; k++) s -= A[r * n + k] * z[k]
      z[r] = s / A[r * n + r]
    }
    return z
  }

  /** Ströme und Leistungen aller Elemente aus der aktuellen Lösung. */
  private evaluate(t: number) {
    const V = (nd: number) => this.v(nd)
    this.c.elems.forEach((e, i) => {
      let cur = 0, pw = 0
      switch (e.t) {
        case 'R': cur = (V(e.a) - V(e.b)) / Math.max(e.r, 1e-6); pw = cur * (V(e.a) - V(e.b)); break
        case 'SW': cur = (V(e.a) - V(e.b)) / (e.closed ? e.ron : ROFF); pw = cur * (V(e.a) - V(e.b)); break
        case 'C': cur = 0; break
        case 'I': { const u = V(e.a) - V(e.b); cur = e.vmin && e.vmin > 0 && u < e.vmin ? e.i * u / e.vmin : e.i; pw = cur * u; break }
        case 'V': cur = this.x[this.branch[i]]; pw = -cur * waveAt(e.wave, t); break // abgegebene Leistung positiv
        case 'L': cur = this.x[this.branch[i]]; pw = cur * cur * e.rs; break
        case 'D': {
          const v = V(e.a) - V(e.k)
          const id = e.is * (expl(v / (e.n * VT)) - 1)
          cur = id; pw = Math.max(0, id * v); break
        }
        case 'Q': {
          const s = e.pnp ? -1 : 1, vbe = s * (V(e.b) - V(e.e)), vbc = s * (V(e.b) - V(e.c))
          const If = e.is * (expl(vbe / VT) - 1), Ir = e.is * (expl(vbc / VT) - 1)
          const ic = If - Ir * 1.25, ib = If / e.bf + Ir / 4
          cur = ic; pw = Math.max(0, ic * s * (V(e.c) - V(e.e)) + ib * vbe); break
        }
        case 'M': {
          const s = e.p ? -1 : 1
          let vds = s * (V(e.d) - V(e.s)), vgs = s * (V(e.g) - V(e.s)), sign = 1
          if (vds < 0) { vgs = s * (V(e.g) - V(e.d)); vds = -vds; sign = -1 }
          const vov = Math.min(vgs - e.vth, e.vovMax ?? Infinity)
          let id = vov > 0 ? (vds < vov ? e.kp * (vov * vds - vds * vds / 2) : e.kp / 2 * vov * vov * (1 + 0.01 * vds)) : 0
          const vb = -sign * vds // Spannung an der Body-Diode in Flussrichtung
          const ib = 1e-12 * (expl(vb / VT) - 1)
          id = sign * id - (ib > 0 ? ib : 0)
          cur = id; pw = Math.abs(id * vds); break
        }
        case 'REG': {
          const iout = Math.max(0, -this.x[this.branch[i]]), vin = V(e.in) - V(e.gnd), vout = V(e.out) - V(e.gnd)
          cur = iout; pw = Math.max(0, vin * this.regI[i] - vout * iout); break
        }
      }
      this.cur[i] = cur; this.pow[i] = pw
    })
  }
}

export interface SimResult {
  t: Float32Array
  v: Float32Array[]      // je Knoten
  i: Float32Array[]      // je Element
  pAvg: Float64Array     // mittlere Leistung je Element
  failed: number         // Zeitschritte ohne Konvergenz
  ms: number
}
export interface TransientOptions { duration: number; samples?: number; maxStep?: number }

/** Arbeitspunkt + Zeitverlauf. samples = Anzahl gespeicherter Punkte; intern wird feiner gerechnet, wenn maxStep es verlangt. */
export function runTransient(c: Circuit, o: TransientOptions, onProgress?: (f: number) => void): SimResult {
  const t0 = Date.now()
  const sim = new CircuitSim(c)
  sim.operatingPoint()
  const N = Math.max(2, o.samples ?? 1500)
  const dtS = o.duration / (N - 1)
  const sub = Math.max(1, Math.ceil(dtS / (o.maxStep ?? dtS)))
  const t = new Float32Array(N), v = c.nodes.map(() => new Float32Array(N)), i = c.elems.map(() => new Float32Array(N))
  const pSum = new Float64Array(c.elems.length)
  const rec = (k: number) => {
    t[k] = sim.time
    for (let n = 1; n < c.nodes.length; n++) v[n][k] = sim.v(n)
    for (let e = 0; e < c.elems.length; e++) i[e][k] = sim.cur[e]
  }
  rec(0)
  let cnt = 0
  for (let k = 1; k < N; k++) {
    for (let s = 0; s < sub; s++) { sim.step(dtS / sub); for (let e = 0; e < c.elems.length; e++) pSum[e] += sim.pow[e]; cnt++ }
    rec(k)
    if (k % 50 === 0) onProgress?.(k / N)
  }
  const pAvg = new Float64Array(c.elems.length)
  for (let e = 0; e < c.elems.length; e++) pAvg[e] = pSum[e] / Math.max(1, cnt)
  onProgress?.(1)
  return { t, v, i, pAvg, failed: sim.failed, ms: Date.now() - t0 }
}
