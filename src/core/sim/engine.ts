// Schaltungslöser (Referenzfassung in TypeScript): modifizierte Knotenanalyse mit dichter LU (Spaltenpivotisierung),
// Newton mit Dämpfung und Sperrschichtbegrenzung, Gleichstrom-Arbeitspunkt (Newton → Quellenfahren → Gmin-Fahren),
// transiente Analyse mit Backward-Euler oder Trapez, Haltepunkten an Quellflanken und Schrittweitensteuerung über die
// Abweichung vom linearen Vorhersagewert.
//
// Der Rust-Kern (native/kernels/src/sim.rs) rechnet dieselben Schritte in derselben Reihenfolge – das Ergebnis ist bitgleich
// (Vergleichstest in tests/sim.ts und tests/kernels.ts). Darum steht hier alles auf flachen Zahlenfeldern, ohne Klassen
// der Netzliste, und nur mit den Funktionen aus math.ts. Änderungen an der Reihenfolge der Rechnung immer in beiden Fassungen.
import { expl, lnd, sinTurn, frac } from './math'
import { PW, TY, type Compiled } from './netlist'

/** Einstellungen (Reihenfolge = Feld `opts` im Kern) */
export interface SimOptions {
  /** Endzeit in s; 0 = nur Gleichstrom-Arbeitspunkt */
  tstop: number
  /** erste/größte/kleinste Schrittweite in s (0 = automatisch aus tstop) */
  dtInit?: number; dtMax?: number; dtMin?: number
  /** 1 = Backward-Euler, 2 = Trapez */
  method?: 1 | 2
  /** Newton: relative und absolute Spannungs-/Stromgrenze */
  reltol?: number; vntol?: number; abstol?: number
  /** Schrittweitensteuerung: relative/absolute Grenze für den Vorhersagefehler; ltetol 0 = feste Schrittweite dtMax */
  lteRel?: number; lteAbs?: number; adaptive?: boolean
  maxSteps?: number; maxIter?: number
  /** Start ohne Arbeitspunkt: alle Zustände 0 (SPICE „UIC“) */
  uic?: boolean
  gmin?: number
}
export const OPT_N = 16

/** Signale, die aufgezeichnet werden: Index < nn = Knotenspannung, sonst Strom des Elements (Index − nn); Strom in Richtung a → b */
export interface SimRun {
  /** 0 = in Ordnung, 1 = Arbeitspunkt ohne Konvergenz, 2 = Schritte ohne Konvergenz erzwungen, 3 = Schrittgrenze erreicht */
  status: number
  t: Float64Array
  /** Aufzeichnung, Zeilen je Zeitpunkt, Spalten je Signal */
  data: Float64Array
  /** Lösungsvektor am Ende: Knotenspannungen (1 …), dann Zweigströme */
  x: Float64Array
  /** Elementströme am Ende */
  cur: Float64Array
  /** [Schritte, abgelehnt (Fehler), Newton-Ausfälle, erzwungene Schritte, Newton-Durchläufe, Arbeitspunkt-Verfahren (0 direkt, 1 Quellenfahren, 2 Gmin, 3 gescheitert), Durchläufe im Arbeitspunkt, Schalter-Pendeln, Zeilen, Endzeit] */
  stats: Float64Array
}
export const STAT_N = 10

const GDEV = 1e-12, ROFF = 1e12, SQRT2 = 1.4142135623730951

interface Eng {
  ne: number; nn: number; n1: number; size: number
  ty: Int32Array; nd: Int32Array; par: Float64Array
  branch: Int32Array
  A: Float64Array; z: Float64Array; x: Float64Array
  prevV: Float64Array; prevI: Float64Array; prevVL: Float64Array; ic: Float64Array
  junc: Float64Array; sws: Uint8Array; cur: Float64Array; lteMask: Uint8Array
  limited: boolean; hasNonlin: boolean; hasVSw: boolean
  gmin: number; reltol: number; vntol: number; abstol: number
  iters: number; swOsc: number
}

function makeEng(c: Compiled, o: Float64Array): Eng {
  const { ne, nn } = c
  const branch = new Int32Array(ne).fill(-1)
  let k = nn - 1
  let hasNonlin = false, hasVSw = false
  for (let i = 0; i < ne; i++) {
    const t = c.ty[i]
    if (t === TY.V || t === TY.L || t === TY.REG) branch[i] = k++
    if (t === TY.D || t === TY.REG) hasNonlin = true
    if (t === TY.SW && c.par[i * PW + 3] === 0) hasVSw = true
  }
  // Größen, deren Verlauf die Schrittweite bestimmt: Knotenspannungen und Spulenströme
  const lteMask = new Uint8Array(k)
  for (let i = 0; i < nn - 1; i++) lteMask[i] = 1
  for (let i = 0; i < ne; i++) if (c.ty[i] === TY.L) lteMask[branch[i]] = 1
  return {
    ne, nn, n1: nn - 1, size: k, ty: c.ty, nd: c.nd, par: c.par, branch, lteMask,
    A: new Float64Array(k * k), z: new Float64Array(k), x: new Float64Array(k),
    prevV: new Float64Array(nn), prevI: new Float64Array(ne), prevVL: new Float64Array(ne), ic: new Float64Array(ne),
    junc: new Float64Array(ne), sws: new Uint8Array(ne), cur: new Float64Array(ne),
    limited: false, hasNonlin, hasVSw, gmin: o[11], reltol: o[5], vntol: o[6], abstol: o[7], iters: 0, swOsc: 0
  }
}

/** Optionen als Feld (Standardwerte eingesetzt) */
export function packOptions(o: SimOptions): Float64Array {
  const f = new Float64Array(OPT_N)
  const tstop = o.tstop
  f[0] = tstop
  f[3] = o.dtMax ?? (tstop > 0 ? tstop / 200 : 0)
  f[1] = o.dtInit ?? f[3] / 20
  f[2] = o.dtMin ?? tstop * 1e-9
  f[4] = o.method ?? 2
  f[5] = o.reltol ?? 1e-6; f[6] = o.vntol ?? 1e-9; f[7] = o.abstol ?? 1e-12
  f[8] = o.maxSteps ?? 50000; f[9] = o.maxIter ?? 100
  f[10] = o.uic ? 1 : 0
  f[11] = o.gmin ?? 1e-12
  f[12] = o.lteRel ?? 1e-3; f[13] = o.lteAbs ?? 1e-6
  f[14] = o.adaptive === false ? 0 : 1
  return f
}

const V = (e: Eng, n: number) => n > 0 ? e.x[n - 1] : 0

function waveAt(par: Float64Array, o: number, t: number): number {
  const kind = par[o]
  if (kind === 0) return par[o + 1]
  if (kind === 2) {
    const vo = par[o + 1], va = par[o + 2], f = par[o + 3], td = par[o + 4]
    if (t < td) return vo
    return vo + va * sinTurn(frac((t - td) * f))
  }
  const v1 = par[o + 1], v2 = par[o + 2], td = par[o + 3], tr = par[o + 4], tf = par[o + 5], pw = par[o + 6], per = par[o + 7]
  if (t < td) return v1
  let tt = t - td
  if (per > 0) tt = tt - Math.floor(tt / per) * per
  if (tt < tr) return v1 + (v2 - v1) * tt / tr
  if (tt < tr + pw) return v2
  if (tt < tr + pw + tf) return v2 + (v1 - v2) * (tt - tr - pw) / tf
  return v1
}

/** nächster Zeitpunkt nach t, an dem eine Quelle oder ein Taktschalter einen Knick hat (Infinity = keiner) */
function nextBreak(e: Eng, t: number, eps: number): number {
  let best = Infinity
  const { par } = e
  for (let i = 0; i < e.ne; i++) {
    const o = i * PW, ty = e.ty[i]
    if (ty === TY.V || ty === TY.I) {
      const kind = par[o]
      if (kind === 1) {
        const td = par[o + 3], tr = par[o + 4], tf = par[o + 5], pw = par[o + 6], per = par[o + 7]
        let k0 = 0
        if (per > 0 && t > td) k0 = Math.floor((t - td) / per)
        const k1 = per > 0 ? k0 + 1 : 0
        for (let k = k0; k <= k1; k++) {
          const b = td + k * per
          let c = b; if (c > t + eps && c < best) best = c
          c = b + tr; if (c > t + eps && c < best) best = c
          c = b + tr + pw; if (c > t + eps && c < best) best = c
          c = b + tr + pw + tf; if (c > t + eps && c < best) best = c
        }
      } else if (kind === 2) {
        const td = par[o + 4]; if (td > t + eps && td < best) best = td
      }
    } else if (ty === TY.SW && par[o + 3] === 3) {
      const f = par[o + 4], duty = par[o + 5], delay = par[o + 6]
      const T = 1 / f
      let k0 = 0
      if (t > delay) k0 = Math.floor((t - delay) / T)
      for (let k = k0; k <= k0 + 1; k++) {
        const b = delay + k * T
        let c = b; if (c > t + eps && c < best) best = c
        c = b + duty * T; if (c > t + eps && c < best) best = c
      }
    }
  }
  return best
}

/** Sperrschichtspannung begrenzen (wie pnjlim in SPICE) */
function limitJ(e: Eng, vnew: number, vold: number, nvt: number, vcrit: number): number {
  if (vnew > vcrit && Math.abs(vnew - vold) > 2 * nvt) {
    e.limited = true
    if (vold > 0) { const arg = 1 + (vnew - vold) / nvt; return arg > 0 ? vold + nvt * lnd(arg) : vcrit }
    return nvt * lnd(vnew / nvt)
  }
  return vnew
}

/** Schalterzustände setzen: feste und Taktschalter aus der Zeit, gesteuerte aus der aktuellen Lösung */
function setSwitches(e: Eng, tmid: number) {
  for (let i = 0; i < e.ne; i++) {
    if (e.ty[i] !== TY.SW) continue
    const o = i * PW, mode = e.par[o + 3]
    if (mode === 1) e.sws[i] = 1
    else if (mode === 2) e.sws[i] = 0
    else if (mode === 3) {
      const f = e.par[o + 4], duty = e.par[o + 5], delay = e.par[o + 6]
      e.sws[i] = tmid >= delay && frac((tmid - delay) * f) < duty ? 1 : 0
    } else e.sws[i] = ctrlClosed(e, i) ? 1 : 0
  }
}
function ctrlClosed(e: Eng, i: number): boolean {
  const o = i * PW, q = i * 4
  return e.par[o + 7] * (V(e, e.nd[q + 2]) - V(e, e.nd[q + 3])) > e.par[o + 2]
}
/** gesteuerte Schalter neu aus der Lösung bestimmen; true = mindestens einer hat gewechselt */
function updateVSwitches(e: Eng): boolean {
  let changed = false
  for (let i = 0; i < e.ne; i++) {
    if (e.ty[i] !== TY.SW || e.par[i * PW + 3] !== 0) continue
    const s = ctrlClosed(e, i) ? 1 : 0
    if (s !== e.sws[i]) { e.sws[i] = s; changed = true }
  }
  return changed
}

function stampG(e: Eng, a: number, b: number, g: number) {
  const A = e.A, size = e.size
  if (a > 0) A[(a - 1) * size + a - 1] += g
  if (b > 0) A[(b - 1) * size + b - 1] += g
  if (a > 0 && b > 0) { A[(a - 1) * size + b - 1] -= g; A[(b - 1) * size + a - 1] -= g }
}
/** Strom i fließt im Element von a nach b */
function stampI(e: Eng, a: number, b: number, i: number) { if (a > 0) e.z[a - 1] -= i; if (b > 0) e.z[b - 1] += i }
function addA(e: Eng, row: number, col: number, v: number) { e.A[row * e.size + col] += v }

/** Matrix und rechte Seite aus der aktuellen Näherung x aufbauen. dt = 0: Gleichstrom (C offen, L kurz). */
function assemble(e: Eng, t: number, dt: number, alpha: number, scale: number, gmin: number) {
  const { A, z, size, n1, par } = e
  A.fill(0); z.fill(0); e.limited = false
  for (let i = 0; i < n1; i++) A[i * size + i] += gmin
  for (let ei = 0; ei < e.ne; ei++) {
    const o = ei * PW, q = ei * 4
    const a = e.nd[q], b = e.nd[q + 1]
    switch (e.ty[ei]) {
      case TY.R: stampG(e, a, b, 1 / Math.max(par[o], 1e-9)); break
      case TY.C:
        if (dt > 0) { const g = alpha * par[o] / dt; stampG(e, a, b, g); stampI(e, a, b, -g * (e.prevV[a] - e.prevV[b]) - (alpha - 1) * e.ic[ei]) }
        break
      case TY.L: {
        const k = e.branch[ei], rs = par[o + 1]
        if (a > 0) { addA(e, a - 1, k, 1); addA(e, k, a - 1, 1) }
        if (b > 0) { addA(e, b - 1, k, -1); addA(e, k, b - 1, -1) }
        if (dt > 0) { const gl = alpha * par[o] / dt; A[k * size + k] -= gl + rs; z[k] = -gl * e.prevI[ei] - (alpha - 1) * e.prevVL[ei] }
        else { A[k * size + k] -= rs; z[k] = 0 }
        break
      }
      case TY.V: {
        const k = e.branch[ei]
        if (a > 0) { addA(e, a - 1, k, 1); addA(e, k, a - 1, 1) }
        if (b > 0) { addA(e, b - 1, k, -1); addA(e, k, b - 1, -1) }
        A[k * size + k] -= par[o + 8]; z[k] = waveAt(par, o, t) * scale
        break
      }
      case TY.I: stampI(e, a, b, waveAt(par, o, t) * scale); break
      case TY.D: {
        const is = par[o], nvt = par[o + 1] * par[o + 2]
        const vcrit = nvt * lnd(nvt / (SQRT2 * is))
        let v = V(e, a) - V(e, b)
        v = limitJ(e, v, e.junc[ei], nvt, vcrit); e.junc[ei] = v
        const ex = expl(v / nvt)
        const id = is * (ex - 1), g = is * ex / nvt + GDEV
        stampG(e, a, b, g); stampI(e, a, b, id - (g - GDEV) * v)
        break
      }
      case TY.SW: stampG(e, a, b, 1 / (e.sws[ei] ? par[o] : par[o + 1])); break
      case TY.REG: {
        const k = e.branch[ei], inn = a, out = b, gnd = e.nd[q + 2]
        const vset = par[o], drop = par[o + 1], iq = par[o + 2], eff = par[o + 3], rout = par[o + 5], kind = par[o + 6]
        const vin = V(e, inn) - V(e, gnd)
        let mode = 0 // 0 aus, 1 fest, 2 Durchlass (Ausgang = Eingang − Abfall)
        if (vin > 0.3) mode = kind !== 2 && vin - drop < vset ? 2 : 1
        if (mode === 2 && vin - drop <= 0) mode = 0
        if (out > 0) { addA(e, out - 1, k, 1); addA(e, k, out - 1, 1) }
        if (gnd > 0) { addA(e, gnd - 1, k, -1); addA(e, k, gnd - 1, -1) }
        A[k * size + k] -= rout
        let vt = 0
        if (mode === 1) { vt = vset * scale; z[k] = vt }
        else if (mode === 2) {
          if (inn > 0) addA(e, k, inn - 1, -1)
          if (gnd > 0) addA(e, k, gnd - 1, 1)
          z[k] = -drop; vt = vin - drop
        } else z[k] = 0
        if (mode !== 0) {
          let c = 1
          if (kind !== 0) c = vt / (eff * vin)
          if (e.x[k] > 0) c = 0 // Strom fließt in den Ausgang hinein: der Regler gibt nichts zurück
          if (inn > 0) addA(e, inn - 1, k, -c)
          if (gnd > 0) addA(e, gnd - 1, k, c)
          stampI(e, inn, gnd, iq)
        }
        break
      }
    }
  }
}

/** Gauß-Elimination mit Spaltenpivotisierung in A, z; Lösung steht danach in z. false = singulär */
function lu(e: Eng): boolean {
  const { A, z, size: n } = e
  for (let c = 0; c < n; c++) {
    let p = c, m = Math.abs(A[c * n + c])
    for (let r = c + 1; r < n; r++) { const v = Math.abs(A[r * n + c]); if (v > m) { m = v; p = r } }
    if (m < 1e-18) return false
    if (p !== c) {
      for (let k = c; k < n; k++) { const t = A[c * n + k]; A[c * n + k] = A[p * n + k]; A[p * n + k] = t }
      const t = z[c]; z[c] = z[p]; z[p] = t
    }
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
  return true
}

/** Newton-Iteration für einen Zeitpunkt; x enthält Startwert und am Ende die Lösung */
function newton(e: Eng, t: number, dt: number, alpha: number, scale: number, gmin: number, maxIt: number): boolean {
  const { x, z, size, n1 } = e
  if (size === 0) return true
  for (let it = 0; it < maxIt; it++) {
    e.iters++
    assemble(e, t, dt, alpha, scale, gmin)
    if (!lu(e)) return false
    let maxD = 0
    for (let i = 0; i < n1; i++) { const d = Math.abs(z[i] - x[i]); if (d > maxD) maxD = d }
    const f = e.hasNonlin && maxD > 5 ? 5 / maxD : 1
    let conv = (maxD < 1e-9 || f === 1) && !e.limited
    for (let i = 0; i < size; i++) {
      const d = (z[i] - x[i]) * f
      const tol = i < n1 ? e.vntol + e.reltol * Math.abs(z[i]) : e.abstol + e.reltol * Math.abs(z[i])
      if (Math.abs(d) > tol) conv = false
      x[i] += d
      if (!Number.isFinite(x[i])) return false
    }
    if (!e.hasNonlin) return true // lineares Netz: die erste Lösung ist exakt (der Schalterzustand ist vorher festgelegt)
    if (conv && it > 0) return true
  }
  return false
}

/** Newton samt Schalterzuständen: Schalter aus Zeit/Lösung setzen, lösen, gesteuerte Schalter prüfen, ggf. wiederholen */
function solveStep(e: Eng, t: number, dt: number, alpha: number, scale: number, gmin: number, maxIt: number): boolean {
  setSwitches(e, dt > 0 ? t - dt / 2 : t)
  for (let pass = 0; pass < 6; pass++) {
    if (!newton(e, t, dt, alpha, scale, gmin, maxIt)) return false
    if (!e.hasVSw) return true
    if (!updateVSwitches(e)) return true
  }
  e.swOsc++
  return true
}

/** Gleichstrom-Arbeitspunkt bei t = 0. Rückgabe: Verfahren 0 direkt, 1 Quellenfahren, 2 Gmin-Fahren, 3 gescheitert */
function dcOp(e: Eng, maxIt: number): number {
  e.x.fill(0); e.junc.fill(0)
  if (solveStep(e, 0, 0, 1, 1, e.gmin, maxIt)) return 0
  e.x.fill(0); e.junc.fill(0)
  let ok = true
  for (let s = 1; s <= 10 && ok; s++) ok = solveStep(e, 0, 0, 1, s / 10, e.gmin, maxIt)
  if (ok) return 1
  e.x.fill(0); e.junc.fill(0)
  ok = true
  let g = 1e-2
  for (let s = 0; s < 11 && ok; s++) { ok = solveStep(e, 0, 0, 1, 1, g > e.gmin ? g : e.gmin, maxIt); g *= 0.1 }
  if (ok && solveStep(e, 0, 0, 1, 1, e.gmin, maxIt)) return 2
  return 3
}

/** Elementströme aus der Lösung (Richtung a → b) */
function evalCur(e: Eng, t: number) {
  const { par } = e
  for (let i = 0; i < e.ne; i++) {
    const o = i * PW, q = i * 4, a = e.nd[q], b = e.nd[q + 1]
    switch (e.ty[i]) {
      case TY.R: e.cur[i] = (V(e, a) - V(e, b)) / Math.max(par[o], 1e-9); break
      case TY.C: e.cur[i] = e.ic[i]; break
      case TY.L: case TY.V: e.cur[i] = e.x[e.branch[i]]; break
      case TY.I: e.cur[i] = waveAt(par, o, t); break
      case TY.D: { const is = par[o], nvt = par[o + 1] * par[o + 2]; e.cur[i] = is * (expl((V(e, a) - V(e, b)) / nvt) - 1); break }
      case TY.SW: e.cur[i] = (V(e, a) - V(e, b)) / (e.sws[i] ? par[o] : par[o + 1]); break
      case TY.REG: e.cur[i] = -e.x[e.branch[i]]; break
    }
  }
}

/** Zustände nach einem angenommenen Schritt fortschreiben (Kondensatorströme vor prevV!) */
function commit(e: Eng, dt: number, alpha: number) {
  const { par } = e
  for (let i = 0; i < e.ne; i++) {
    const o = i * PW, q = i * 4, a = e.nd[q], b = e.nd[q + 1]
    if (e.ty[i] === TY.C) {
      if (dt > 0) { const g = alpha * par[o] / dt; e.ic[i] = g * ((V(e, a) - V(e, b)) - (e.prevV[a] - e.prevV[b])) - (alpha - 1) * e.ic[i] } else e.ic[i] = 0
    } else if (e.ty[i] === TY.L) {
      const il = e.x[e.branch[i]]
      e.prevVL[i] = (V(e, a) - V(e, b)) - par[o + 1] * il
      e.prevI[i] = il
    }
  }
  for (let i = 1; i < e.nn; i++) e.prevV[i] = e.x[i - 1]
}

/**
 * Rechnet Arbeitspunkt (tstop = 0) oder Zeitverlauf. probes: Signalnummern (siehe SimRun). maxRows: Obergrenze der Aufzeichnung.
 */
export function runSimTs(c: Compiled, opts: Float64Array, probes: Int32Array): SimRun {
  const e = makeEng(c, opts)
  const tstop = opts[0], dtMaxIn = opts[3], dtInit = opts[1], dtMin = opts[2], method = opts[4]
  const maxSteps = opts[8], maxIt = opts[9], uic = opts[10] !== 0
  const lteRel = opts[12], lteAbs = opts[13], adaptive = opts[14] !== 0
  const np = probes.length
  const maxRows = maxSteps + 2
  const t = new Float64Array(maxRows), data = new Float64Array(maxRows * np)
  const stats = new Float64Array(STAT_N)
  let rows = 0, status = 0
  const record = (tt: number) => {
    evalCur(e, tt)
    t[rows] = tt
    for (let j = 0; j < np; j++) { const p = probes[j]; data[rows * np + j] = p < c.nn ? V(e, p) : e.cur[p - c.nn] }
    rows++
  }
  // ---- Arbeitspunkt
  let dcMethod = 0
  if (uic) { e.x.fill(0); e.junc.fill(0) }
  else {
    dcMethod = dcOp(e, maxIt)
    if (dcMethod === 3) status = 1
    for (let i = 1; i < e.nn; i++) e.prevV[i] = e.x[i - 1]
    for (let i = 0; i < e.ne; i++) if (c.ty[i] === TY.L) { e.prevI[i] = e.x[e.branch[i]]; e.prevVL[i] = (V(e, c.nd[i * 4]) - V(e, c.nd[i * 4 + 1])) - c.par[i * PW + 1] * e.prevI[i] }
  }
  stats[5] = dcMethod; stats[6] = e.iters
  record(0)
  if (tstop > 0) {
    let time = 0
    let dtWant = dtInit > 0 ? dtInit : tstop / 1000
    if (dtWant > dtMaxIn) dtWant = dtMaxIn
    const xOld = new Float64Array(e.size), xPrev = new Float64Array(e.size)
    let nhist = 0, dtPrev = 0, justBroke = true
    let steps = 0, rejected = 0, nfail = 0, forced = 0
    const eps = dtMin * 0.5
    while (time < tstop - eps) {
      if (steps >= maxSteps) { status = 3; break }
      let dt = dtWant
      if (dt > dtMaxIn) dt = dtMaxIn
      let tEnd = time + dt
      let hit = false
      if (tEnd >= tstop - eps) { tEnd = tstop; hit = true }
      const tb = nextBreak(e, time, eps)
      if (tb < tEnd) { tEnd = tb; hit = true }
      dt = tEnd - time
      if (dt < dtMin) { dt = dtMin; tEnd = time + dt; hit = false }
      xOld.set(e.x)
      let alpha = method === 1 || justBroke ? 1 : 2
      const ok = solveStep(e, tEnd, dt, alpha, 1, e.gmin, maxIt)
      if (!ok) {
        nfail++
        e.x.set(xOld)
        if (dt <= dtMin * 1.0000001) {
          // Auch der Mindestschritt scheitert: mit größerem Iterationsvorrat erzwingen und die Lösung annehmen
          alpha = 1
          solveStep(e, tEnd, dt, alpha, 1, e.gmin, maxIt * 4)
          forced++
        } else { dtWant = dt * 0.25; continue }
      }
      let ratio = 0
      if (ok && adaptive && nhist >= 1) {
        const f = dt / dtPrev
        for (let i = 0; i < e.size; i++) {
          if (e.lteMask[i] === 0) continue
          const pred = xOld[i] + (xOld[i] - xPrev[i]) * f
          const err = Math.abs(e.x[i] - pred) * dt / (dt + dtPrev)
          const m = Math.max(Math.abs(e.x[i]), Math.abs(xOld[i]))
          const r = err / (lteRel * m + lteAbs)
          if (r > ratio) ratio = r
        }
        if (ratio > 1 && dt > dtMin * 1.0000001) {
          rejected++
          e.x.set(xOld)
          let fct = 0.9 / Math.sqrt(ratio); if (fct < 0.25) fct = 0.25
          dtWant = dt * fct
          continue
        }
      }
      // angenommen
      commit(e, dt, alpha)
      xPrev.set(xOld); dtPrev = dt
      time = hit ? tEnd : time + dt
      steps++
      record(time)
      if (hit) {
        nhist = 0; justBroke = true
        const small = dtMaxIn * 0.02
        if (dtWant > small) dtWant = small
        if (dtWant < dtMin) dtWant = dtMin
      } else {
        nhist++; justBroke = false
        if (adaptive) { let g = ratio < 0.01 ? 0.01 : ratio; g = 0.9 / Math.sqrt(g); if (g > 2) g = 2; const w = dt * g; dtWant = dtMaxIn < w ? dtMaxIn : w }
        else dtWant = dtMaxIn
      }
    }
    stats[0] = steps; stats[1] = rejected; stats[2] = nfail; stats[3] = forced
    if (forced > 0 && status === 0) status = 2
  }
  stats[4] = e.iters; stats[7] = e.swOsc; stats[8] = rows; stats[9] = rows ? t[rows - 1] : 0
  evalCur(e, rows ? t[rows - 1] : 0)
  return { status, t: t.slice(0, rows), data: data.slice(0, rows * np), x: e.x.slice(), cur: e.cur.slice(), stats }
}
