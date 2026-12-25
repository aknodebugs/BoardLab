// Schaltungslöser (Referenzfassung in TypeScript): modifizierte Knotenanalyse mit dichter LU (Spaltenpivotisierung),
// Newton mit Dämpfung und Sperrschichtbegrenzung, Gleichstrom-Arbeitspunkt (Newton → Quellenfahren → Gmin-Fahren),
// transiente Analyse mit Backward-Euler oder Trapez, Haltepunkten an Quellflanken und Schrittweitensteuerung über die
// Abweichung vom linearen Vorhersagewert.
//
// Knickstellen (Quellflanke, Takt, gesteuerter Schalter): Dort springen Kondensatorströme und Spulenspannungen, die die
// Trapezregel aus dem letzten Schritt übernimmt. Darum folgt auf jede Knickstelle ein sehr kurzer Schritt mit Backward-Euler
// (Sprungschritt); er liefert die Ableitungen direkt nach dem Knick, danach geht es mit Trapez weiter. Der erste volle Schritt
// wird an diesen Ableitungen gemessen, alle weiteren am linearen Vorhersagewert.
//
// Was nicht konvergiert, wird nicht angenommen: Der Lauf endet am letzten gültigen Zeitpunkt (Status 2), ein gescheiterter
// Arbeitspunkt liefert NaN (Status 1), unbrauchbare Eingaben rechnen gar nicht erst (Status 4).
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
  /** erste/größte/kleinste Schrittweite in s (0 oder ohne Angabe = automatisch aus tstop) */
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
  /**
   * 0 = in Ordnung, 1 = Arbeitspunkt ohne Konvergenz (Werte NaN), 2 = vor der Endzeit abgebrochen, weil ein Zeitschritt keine Lösung hat,
   * oder gesteuerte Schalter ohne eindeutigen Zustand (stats[7]), 3 = Schrittgrenze vor der Endzeit erreicht, 4 = Eingabe unbrauchbar (nichts gerechnet)
   */
  status: number
  t: Float64Array
  /** Aufzeichnung, Zeilen je Zeitpunkt, Spalten je Signal */
  data: Float64Array
  /** Lösungsvektor am Ende: Knotenspannungen (1 …), dann Zweigströme */
  x: Float64Array
  /** Elementströme am Ende */
  cur: Float64Array
  /** [Schritte, abgelehnt (Fehler), Newton-Ausfälle, Abbruch (1 = Zeitschritt ohne Lösung), Newton-Durchläufe, Arbeitspunkt-Verfahren (0 direkt, 1 Quellenfahren, 2 Gmin, 3 gescheitert, 4 Netz nicht lösbar/singulär), Durchläufe im Arbeitspunkt, Schritte mit pendelnden Schaltern, Zeilen, erreichte Zeit] */
  stats: Float64Array
}
export const STAT_N = 10

const GDEV = 1e-12, SQRT2 = 1.4142135623730951
/** kleinster Widerstand (0-Ω-Teile): darunter gingen in der Matrix die übrigen Leitwerte in der Rundung unter */
const RMIN = 1e-6
/** ab diesem Leitwert (1 mΩ) braucht ein Widerstand den Nebenschluss aus stampShunt */
const GSHUNT = 1000
/** Leitwert eines abgeschalteten Reglers am Eingang (0,1 µA bei 5 V): Ohne ihn hebt der Leckstrom eines gesperrten Schalters den Eingang an, der Regler schaltet ein, zieht seinen Ruhestrom, der Eingang fällt … und es gibt keinen Arbeitspunkt */
const GOFF = 2e-8
/** Stützpunkte je Periode einer Sinusquelle, mindestens (sonst könnte ein Schritt genau eine Periode treffen und nichts sehen) */
const SIN_PTS = 40
/** Stützpunkte je Takt (Puls, Taktschalter), mindestens: Die Welligkeit ist ein Bogen zwischen den Flanken, sein Scheitel soll auf 1 % getroffen werden */
const PWM_PTS = 20

interface Eng {
  ne: number; nn: number; n1: number; size: number
  ty: Int32Array; nd: Int32Array; par: Float64Array
  branch: Int32Array
  A: Float64Array; z: Float64Array; x: Float64Array; /** Kehrwert des größten Eintrags je Zeile (Pivotwahl) */ rs: Float64Array
  prevV: Float64Array; prevI: Float64Array; prevVL: Float64Array; ic: Float64Array
  junc: Float64Array; sws: Uint8Array; on: Uint8Array; cur: Float64Array; lteMask: Uint8Array
  /** zweite Sperrschicht (Transistor), Regler: freigegeben und seit wann, Verstärker: versorgt (nur nach angenommenen Schritten geändert) */
  junc2: Float64Array; run: Uint8Array; ton: Float64Array
  /** im letzten angenommenen Schritt hat ein Regler ein- oder ausgeschaltet: Knickstelle */
  kink: boolean
  /** Ergebnisfelder der Bauteilfunktionen (Strom und Ableitungen), damit nichts angelegt werden muss */
  q0: number; q1: number; q2: number; q3: number; q4: number; q5: number
  limited: boolean; hasNonlin: boolean; hasVSw: boolean
  /** letzte Lösung: Schalter fanden keinen eindeutigen Zustand / Matrix singulär */
  osc: boolean; sing: boolean
  /** größte Knotenänderung je Newton-Durchlauf in V (aus der Höhe der Quellen) */
  vlim: number
  gmin: number; reltol: number; vntol: number; abstol: number
  iters: number; swOsc: number
  /** Knotenänderungen des vorigen Newton-Durchlaufs (erkennt das Pendeln) */
  dOld: Float64Array
}

function makeEng(c: Compiled, o: Float64Array): Eng {
  const { ne, nn } = c
  const branch = new Int32Array(ne).fill(-1)
  let k = nn - 1
  let hasNonlin = false, hasVSw = false, vmax = 0
  for (let i = 0; i < ne; i++) {
    const t = c.ty[i], o = i * PW
    if (t === TY.V) { const v = c.par[o] === 0 ? Math.abs(c.par[o + 1]) : c.par[o] === 1 ? Math.max(Math.abs(c.par[o + 1]), Math.abs(c.par[o + 2])) : Math.abs(c.par[o + 1]) + Math.abs(c.par[o + 2]); if (v > vmax) vmax = v }
    if (t === TY.V || t === TY.L || t === TY.REG || t === TY.OP) branch[i] = k++
    if (t >= TY.M || t === TY.D || t === TY.REG || ((t === TY.C || t === TY.L) && c.par[o + 2] > 0)) hasNonlin = true
    if (t === TY.SW && c.par[o + 3] === 0) hasVSw = true
  }
  // Größen, deren Verlauf die Schrittweite bestimmt: Knotenspannungen und Spulenströme
  const lteMask = new Uint8Array(k)
  for (let i = 0; i < nn - 1; i++) lteMask[i] = 1
  for (let i = 0; i < ne; i++) if (c.ty[i] === TY.L) lteMask[branch[i]] = 1
  return {
    ne, nn, n1: nn - 1, size: k, ty: c.ty, nd: c.nd, par: c.par, branch, lteMask,
    A: new Float64Array(k * k), z: new Float64Array(k), x: new Float64Array(k), rs: new Float64Array(k),
    prevV: new Float64Array(nn), prevI: new Float64Array(ne), prevVL: new Float64Array(ne), ic: new Float64Array(ne),
    junc: new Float64Array(ne), sws: new Uint8Array(ne), on: new Uint8Array(ne), cur: new Float64Array(ne),
    junc2: new Float64Array(ne), run: new Uint8Array(ne), ton: new Float64Array(ne), kink: false, q0: 0, q1: 0, q2: 0, q3: 0, q4: 0, q5: 0,
    limited: false, osc: false, sing: false, vlim: vmax * 0.1 > 5 ? vmax * 0.1 : 5, hasNonlin, hasVSw, gmin: o[11], reltol: o[5], vntol: o[6], abstol: o[7], iters: 0, swOsc: 0, dOld: new Float64Array(k)
  }
}

/** Optionen als Feld (Standardwerte eingesetzt; 0, negativ oder keine Zahl = Standardwert) */
/**
 * Schrittgrenze ohne Vorgabe. Ein Takt mit Gate-Kapazitäten braucht etwa 600 bis 800 Schritte, 50000 Schritte sind da nach 60 bis 80 Takten verbraucht.
 * Kleine Netze rechnen einen Schritt in wenigen µs und bekommen darum bis zu 400000; der Zeitaufwand je Schritt wächst mit der Netzgröße, der
 * Speicher mit der Zahl der Messorte (höchstens 8 Millionen Werte). Der Verlauf selbst ändert sich durch die Grenze nicht.
 */
export const stepLimit = (size: number, probes: number): number => Math.max(50000, Math.floor(Math.min(400000, 1.6e8 / (size * size), 8e6 / Math.max(1, probes))))
export function packOptions(o: SimOptions, c?: Pick<Compiled, 'nn' | 'ne'>, probes = 1): Float64Array {
  const f = new Float64Array(OPT_N)
  const pos = (v: number | undefined, d: number) => v !== undefined && Number.isFinite(v) && v > 0 ? v : d
  const tstop = o.tstop
  f[0] = tstop
  f[3] = pos(o.dtMax, tstop > 0 ? tstop / 200 : 0)
  f[1] = pos(o.dtInit, f[3] / 20)
  f[2] = Math.min(pos(o.dtMin, tstop * 1e-9), f[3])
  f[4] = o.method ?? 2
  f[5] = pos(o.reltol, 1e-6); f[6] = pos(o.vntol, 1e-9); f[7] = pos(o.abstol, 1e-12)
  f[8] = Math.min(Math.ceil(pos(o.maxSteps, c ? stepLimit(c.nn, probes) : 50000)), MAX_STEPS); f[9] = Math.min(Math.ceil(pos(o.maxIter, 100)), MAX_ITER)
  f[10] = o.uic ? 1 : 0
  f[11] = pos(o.gmin, 1e-12)
  f[12] = pos(o.lteRel, 1e-3); f[13] = pos(o.lteAbs, 1e-6)
  f[14] = o.adaptive === false ? 0 : 1
  return f
}
const MAX_STEPS = 1e7, MAX_ITER = 1e5

/** Parameter eines Elements brauchbar? (endlich, Vorzeichen, Bereich) */
function parOk(ty: number, p: Float64Array, o: number): boolean {
  for (let j = 0; j < PW; j++) if (!Number.isFinite(p[o + j])) return false
  switch (ty) {
    case TY.R: return p[o] >= 0
    case TY.C: return p[o] >= 0 && p[o + 1] >= 0 && p[o + 2] >= 0 && p[o + 3] >= 0
    case TY.L: return p[o] >= 0 && p[o + 1] >= 0 && p[o + 2] >= 0
    case TY.V: case TY.I:
      if (ty === TY.V && !(p[o + 8] >= 0)) return false
      return p[o] === 0 || (p[o] === 1 && p[o + 4] > 0 && p[o + 5] > 0 && p[o + 6] >= 0 && p[o + 7] >= 0) || (p[o] === 2 && p[o + 3] >= 0)
    case TY.D: return p[o] > 0 && p[o + 1] * p[o + 2] > 0 && p[o + 3] >= 0 && p[o + 4] >= 0 && (p[o + 4] === 0 || (p[o + 5] > 0 && p[o + 6] > 0))
    case TY.M: return p[o] > 0 && p[o + 2] >= 0 && p[o + 3] > 0 && (p[o + 4] === 1 || p[o + 4] === -1)
    case TY.Q: return p[o] > 0 && p[o + 1] > 0 && p[o + 2] > 0 && p[o + 3] >= 0 && p[o + 4] >= 0 && (p[o + 5] === 1 || p[o + 5] === -1) && p[o + 6] > 0
    case TY.G: return p[o] > 0 && p[o + 1] > 0
    case TY.OP: return p[o + 1] > 0 && p[o + 2] > 0 && p[o + 3] > 0 && p[o + 4] >= 0 && p[o + 5] >= 0 && p[o + 6] >= 0 && p[o + 7] > 0 && p[o + 8] > 0 && (p[o + 9] === 0 || (p[o + 9] === 1 && p[o + 10] > 0)) && p[o + 11] >= 0 && (p[o + 11] === 0 || p[o + 12] >= 0 && p[o + 13] > 0)
    case TY.OC: return p[o] > 0 && p[o + 1] * p[o + 2] > 0 && p[o + 3] >= 0 && p[o + 4] > 0
    case TY.SW: return p[o + 8] >= 0 && p[o] >= 0 && p[o + 1] > 0 && (p[o + 3] === 0 || p[o + 3] === 1 || p[o + 3] === 2 || (p[o + 3] === 3 && p[o + 4] > 0 && p[o + 5] >= 0 && p[o + 5] <= 1))
    case TY.REG: return p[o] >= 0 && p[o + 1] >= 0 && p[o + 3] > 0 && p[o + 5] >= 0 && (p[o + 6] === 0 || p[o + 6] === 1 || p[o + 6] === 2) && p[o + 4] >= 0 && p[o + 7] >= 0 && p[o + 8] >= 0 && p[o + 9] >= 0 && p[o + 10] >= 0 && p[o + 11] >= 0 && p[o + 15] >= 0 && (p[o + 15] === 0 || (p[o + 7] > p[o + 15] && p[o] > 0))
  }
  return false
}
/** Knotennummern, die im Parameterfeld stehen (Regler: Rückführung und Freigabe, Operationsverstärker: positive Versorgung) */
function parNodesOk(ty: number, p: Float64Array, o: number, nn: number): boolean {
  const good = (v: number) => v >= 0 && v < nn && v === Math.floor(v)
  if (ty === TY.REG) return good(p[o + 12]) && (p[o + 13] === -1 || good(p[o + 13]))
  if (ty === TY.OP) return good(p[o])
  return true
}
/** Eingaben prüfen, bevor gerechnet wird (Knoten- und Signalnummern, Parameter, Optionen) */
export function inputOk(c: Compiled, f: Float64Array, probes: Int32Array): boolean {
  const { ne, nn } = c
  if (nn < 1 || c.ty.length < ne || c.nd.length < ne * 4 || c.par.length < ne * PW) return false
  for (let i = 0; i < ne; i++) if (!parOk(c.ty[i], c.par, i * PW) || !parNodesOk(c.ty[i], c.par, i * PW, nn)) return false
  for (let i = 0; i < ne * 4; i++) if (c.nd[i] < 0 || c.nd[i] >= nn) return false
  for (let i = 0; i < probes.length; i++) if (probes[i] < 0 || probes[i] >= nn + ne) return false
  for (let i = 0; i < OPT_N; i++) if (!Number.isFinite(f[i])) return false
  if (f[0] < 0 || !(f[4] === 1 || f[4] === 2) || !(f[5] > 0) || !(f[6] > 0) || !(f[7] > 0) || !(f[8] >= 1) || f[8] > MAX_STEPS || !(f[9] >= 1) || f[9] > MAX_ITER || !(f[11] > 0) || !(f[12] > 0) || !(f[13] > 0)) return false
  return !(f[0] > 0) || (f[1] >= 0 && f[2] > 0 && f[3] >= f[2])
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
        let k0 = 0, near = Infinity
        if (per > 0 && t > td) k0 = Math.floor((t - td) / per)
        const nk = per > 0 ? 2 : 1
        for (let j = 0; j < nk; j++) {
          const b = td + (k0 + j) * per
          let c = b; if (c > t + eps && c < near) near = c
          c = b + tr; if (c > t + eps && c < near) near = c
          c = b + tr + pw; if (c > t + eps && c < near) near = c
          c = b + tr + pw + tf; if (c > t + eps && c < near) near = c
        }
        // Periode kürzer als der kleinste Schritt: nicht darüber hinwegspringen, sondern in die Schrittgrenze laufen
        if (per > 0 && near === Infinity) near = t + 2 * eps
        if (near < best) best = near
      } else if (kind === 2) {
        const td = par[o + 4]; if (td > t + eps && td < best) best = td
      }
    } else if (ty === TY.SW && par[o + 3] === 3) {
      const f = par[o + 4], duty = par[o + 5], delay = par[o + 6]
      const T = 1 / f
      let k0 = 0, near = Infinity
      if (t > delay) k0 = Math.floor((t - delay) / T)
      for (let j = 0; j < 2; j++) {
        const b = delay + (k0 + j) * T
        let c = b; if (c > t + eps && c < near) near = c
        c = b + duty * T; if (c > t + eps && c < near) near = c
      }
      if (near === Infinity) near = t + 2 * eps
      if (near < best) best = near
    } else if (ty === TY.REG && par[o + 8] > 0 && e.run[i] !== 0) { const c = e.ton[i] + par[o + 8]; if (c > t + eps && c < best) best = c } // Ende des Sanftanlaufs
  }
  return best
}

/** Sperrschichtspannung begrenzen (wie pnjlim in SPICE) */
function limitJ(e: Eng, vnew: number, vold: number, nvt: number, vcrit: number): number {
  if (vnew > 0 && vnew > vcrit && Math.abs(vnew - vold) > 2 * nvt) {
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
  // Schalthysterese (Relais): geschlossen erst unter der Schwelle minus Hysterese wieder öffnen
  return e.par[o + 7] * (V(e, e.nd[q + 2]) - V(e, e.nd[q + 3])) > e.par[o + 2] - (e.sws[i] !== 0 ? e.par[o + 8] : 0)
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
/**
 * Winziger Nebenschluss für ein Bauteil mit dem Leitwert g: Hängt eine Knotengruppe nur über große Leitwerte zusammen und sonst an nichts
 * (Pins nicht simulierter Bausteine), verschwände ihr Bezug zu Masse (gmin) in der Rundung, die Matrix wäre singulär. Der Nebenschluss
 * hält die Gruppe auf ihrer letzten Spannung (vp, Gleichstrom: 0 V).
 */
function stampShunt(e: Eng, a: number, b: number, g: number, dc: boolean) {
  if (a > 0) { e.A[(a - 1) * e.size + a - 1] += g; if (!dc) e.z[a - 1] += g * e.prevV[a] }
  if (b > 0) { e.A[(b - 1) * e.size + b - 1] += g; if (!dc) e.z[b - 1] += g * e.prevV[b] }
}
/** Strom i fließt im Element von a nach b */
function stampI(e: Eng, a: number, b: number, i: number) { if (a > 0) e.z[a - 1] -= i; if (b > 0) e.z[b - 1] += i }
function addA(e: Eng, row: number, col: number, v: number) { e.A[row * e.size + col] += v }
/** Strom, der aus Knoten n heraus ins Bauteil fließt, hängt mit g an der Spannung von Knoten m */
function dep(e: Eng, n: number, m: number, g: number) { if (n > 0 && m > 0) e.A[(n - 1) * e.size + m - 1] += g }

// ------------------------------------------------------------------ Bauteilfunktionen (Ergebnis in q0 … q5)
/** Kapazität bei der Gleichspannung v: C(v) = C0 / (1 + (|v|/u0)^n) (Kapazitätsverlust keramischer Kondensatoren) */
function capAt(c: number, u0: number, n: number, v: number): number {
  const x = Math.abs(v) / u0
  return x < 1e-9 ? c : c / (1 + expl(n * lnd(x)))
}
/** Kondensator mit Serienwiderstand und/oder Spannungsabhängigkeit: q0 Strom, q1 Leitwert (Klemmen), q2 innere Spannung. Die Ladung wird über Gauß-Legendre (5 Punkte) integriert, sie bleibt damit erhalten. */
function capExt(e: Eng, ei: number, u: number, dt: number, alpha: number, upd: boolean) {
  const o = ei * PW, c = e.par[o], esr = e.par[o + 1], u0 = e.par[o + 2], n = e.par[o + 3], v0 = e.prevI[ei], h = alpha / dt
  if (u0 === 0) {
    const g = h * c, d = 1 + g * esr
    e.q0 = (g * (u - v0) - (alpha - 1) * e.ic[ei]) / d; e.q1 = g / d; e.q2 = u - esr * e.q0
    return
  }
  let v = e.junc[ei], ik = 0, gk = 0
  for (let p = 0; p < 2; p++) {
    const m = 0.5 * (v + v0), w = 0.5 * (v - v0)
    const dq = w * (0.5688888888888889 * capAt(c, u0, n, m) + 0.47862867049936647 * (capAt(c, u0, n, m - 0.5384693101056831 * w) + capAt(c, u0, n, m + 0.5384693101056831 * w)) + 0.23692688505618908 * (capAt(c, u0, n, m - 0.906179845938664 * w) + capAt(c, u0, n, m + 0.906179845938664 * w)))
    ik = h * dq - (alpha - 1) * e.ic[ei]; gk = h * capAt(c, u0, n, v)
    if (p === 1 || !upd) break
    v = u - esr * (ik + gk * (u - v)) / (1 + gk * esr)
  }
  if (upd) e.junc[ei] = v
  const d = 1 + gk * esr
  e.q0 = (ik + gk * (u - v)) / d; e.q1 = gk / d; e.q2 = u - esr * e.q0
}
/** Spule mit Sättigung: q0 verketteter Fluss, q1 differentielle Induktivität. λ = L·(0,99·i/√(1+(i/is)²) + 0,01·i); 1 % bleibt als Luftspule. */
function indAt(e: Eng, o: number, i: number) {
  const l = e.par[o], x = i / e.par[o + 2], r = 1 + x * x, s = Math.sqrt(r)
  e.q0 = l * (0.99 * i / s + 0.01 * i); e.q1 = l * (0.99 / (r * s) + 0.01)
}
/** Diode: Strom q0 und Leitwert q1 bei der Sperrschichtspannung v, mit Durchbruch (ibv bei −bv, Steilheit nvz) */
function dioAt(e: Eng, o: number, v: number) {
  const p = e.par, is = p[o], nvt = p[o + 1] * p[o + 2], bv = p[o + 4]
  const ex = expl(v / nvt)
  e.q0 = is * (ex - 1); e.q1 = is * ex / nvt
  if (bv > 0) { const nz = p[o + 5], iz = p[o + 6], eb = expl(-(v + bv) / nz); e.q0 -= iz * (eb - expl(-bv / nz)); e.q1 += iz * eb / nz }
}
/** Sperrschichtspannung einer Diode mit Bahnwiderstand aus der Klemmenspannung u (eine Newton-Stufe ab der letzten Sperrschichtspannung) */
function dioInner(e: Eng, ei: number, u: number): number {
  const rs = e.par[ei * PW + 3]
  if (rs === 0) return u
  const v = e.junc[ei]
  dioAt(e, ei * PW, v)
  return u - rs * (e.q0 + e.q1 * (u - v)) / (1 + e.q1 * rs)
}
/** tanh über die gemeinsame Exponentialfunktion */
function tanhd(x: number): number { if (x > 40) return 1; if (x < -40) return -1; const ex = expl(2 * x); return (ex - 1) / (ex + 1) }
/**
 * MOSFET (quadratische Kennlinie, unterhalb der Schwelle exponentiell auslaufend): q0 Strom Drain → Source,
 * q1/q2/q3 Ableitung nach Gate, Drain, Source. Bei vertauschter Polung tauschen Drain und Source die Rolle.
 */
function mosAt(e: Eng, ei: number) {
  const o = ei * PW, q = ei * 4, p = e.par, k = p[o], vt0 = p[o + 1], la = p[o + 2], nv = p[o + 3], pol = p[o + 4]
  const vd = pol * V(e, e.nd[q]), vs = pol * V(e, e.nd[q + 1]), vg = pol * V(e, e.nd[q + 2])
  const rev = vd < vs, vds = rev ? vs - vd : vd - vs, x = (vg - (rev ? vd : vs) - vt0) / (2 * nv)
  let vgt = 0, sg = 1
  if (x > 40) vgt = 2 * nv * x; else { const ex = expl(x); vgt = 2 * nv * lnd(1 + ex); sg = ex / (1 + ex) }
  const m = 1 + la * vds
  let i = 0, gm = 0, gd = 0
  if (vds < vgt) { const f = k * (vgt - 0.5 * vds) * vds; i = f * m; gm = k * vds * m * sg; gd = k * (vgt - vds) * m + f * la }
  else { const f = 0.5 * k * vgt * vgt; i = f * m; gm = k * vgt * m * sg; gd = f * la }
  if (rev) { e.q0 = -pol * i; e.q1 = -gm; e.q2 = gm + gd; e.q3 = -gd } else { e.q0 = pol * i; e.q1 = gm; e.q2 = gd; e.q3 = -gm - gd }
}
/** Bipolartransistor (Transportmodell mit Early-Spannung und Stromrückgang): q0 Kollektor-, q1 Basisstrom (in Zählrichtung NPN), q2/q3 Ableitung von q0, q4/q5 von q1 nach Ube, Ubc */
function bjtAt(e: Eng, o: number, be: number, bc: number) {
  const p = e.par, is = p[o], bf = p[o + 1], br = p[o + 2], vaf = p[o + 3], ikf = p[o + 4], vt = p[o + 6]
  const eb = expl(be / vt), ec = expl(bc / vt)
  const ibe = is * (eb - 1), ibc = is * (ec - 1), gbe = is * eb / vt, gbc = is * ec / vt
  const kq = vaf > 0 ? 1 - bc / vaf : 1, sq = ikf > 0 ? Math.sqrt(1 + 4 * ibe / ikf) : 1, f = 2 / (1 + sq), di = ibe - ibc
  e.q0 = di * kq * f - ibc / br; e.q1 = ibe / bf + ibc / br
  e.q2 = gbe * kq * f - (ikf > 0 ? di * kq * f / (1 + sq) * 2 * gbe / (ikf * sq) : 0)
  e.q3 = -gbc * kq * f - (vaf > 0 ? di * f / vaf : 0) - gbc / br
  e.q4 = gbe / bf; e.q5 = gbc / br
}
/** Operationsverstärker/Komparator, innere Stufe: q0 Zielspannung über der negativen Versorgung (Komparator: 0 … 1), q1 Ableitung nach der Eingangsdifferenz, q2 Bereich (0 aktiv, 1 oben, 2 unten), q3 ungebremste Änderung in V/s */
function opAt(e: Eng, ei: number, vd: number, dt: number, alpha: number) {
  const o = ei * PW, p = e.par, a0 = p[o + 1], w = p[o + 2], sr = p[o + 3], comp = p[o + 9] === 1, yr = comp ? 0.5 : 0
  const t = tanhd(w * vd / sr), up = comp ? 1 : V(e, p[o]) - V(e, e.nd[ei * 4 + 1]) - p[o + 5], lo = comp ? 0 : p[o + 6]
  let y = 0, dy = 0
  if (dt > 0) { const den = alpha / dt + w / a0; y = yr + (sr * t + alpha * (e.prevI[ei] - yr) / dt + (alpha - 1) * e.prevVL[ei]) / den; dy = w * (1 - t * t) / den }
  else { y = yr + a0 * sr / w * t; dy = a0 * (1 - t * t) }
  e.q3 = sr * t - (y - yr) * w / a0
  if (y > up) { e.q0 = up; e.q1 = 0; e.q2 = 1; e.q3 = 0 } else if (y < lo) { e.q0 = lo; e.q1 = 0; e.q2 = 2; e.q3 = 0 } else { e.q0 = y; e.q1 = dy; e.q2 = 0 }
}
/** Versorgung reicht für den Betrieb */
function opPowered(e: Eng, ei: number): boolean { const o = ei * PW; return V(e, e.par[o]) - V(e, e.nd[ei * 4 + 1]) > (e.par[o + 9] === 1 ? 1 : e.par[o + 5] + e.par[o + 6] + 0.1) }
/** Regler freigegeben? Unterspannungsschwelle mit Hysterese und Freigabepin */
function regEnabled(e: Eng, ei: number): boolean {
  const o = ei * PW, q = ei * 4, p = e.par, g = V(e, e.nd[q + 2]), en = p[o + 13]
  if (!(V(e, e.nd[q]) - g > p[o + 9] - (e.run[ei] !== 0 ? p[o + 10] : 0))) return false
  return en < 0 || V(e, en) - g > p[o + 14]
}

/** Matrix und rechte Seite aus der aktuellen Näherung x aufbauen. dt = 0: Gleichstrom (C offen, L kurz). */
function assemble(e: Eng, t: number, dt: number, alpha: number, scale: number, gmin: number) {
  const { A, z, size, n1, par } = e
  A.fill(0); z.fill(0); e.limited = false
  for (let i = 0; i < n1; i++) A[i * size + i] += gmin
  for (let ei = 0; ei < e.ne; ei++) {
    const o = ei * PW, q = ei * 4
    const a = e.nd[q], b = e.nd[q + 1]
    switch (e.ty[ei]) {
      case TY.R: { const g = 1 / Math.max(par[o], RMIN); stampG(e, a, b, g); if (g > GSHUNT) stampShunt(e, a, b, g * 1e-14, true); break }
      case TY.C:
        if (dt > 0 && par[o + 1] + par[o + 2] > 0) {
          const u = V(e, a) - V(e, b)
          capExt(e, ei, u, dt, alpha, true)
          stampG(e, a, b, e.q1); stampShunt(e, a, b, e.q1 * 1e-10, false); stampI(e, a, b, e.q0 - e.q1 * u)
        } else if (dt > 0) { const g = alpha * par[o] / dt; stampG(e, a, b, g); stampShunt(e, a, b, g * 1e-10, false); stampI(e, a, b, -g * (e.prevV[a] - e.prevV[b]) - (alpha - 1) * e.ic[ei]) }
        break
      case TY.L: {
        const k = e.branch[ei], rs = par[o + 1]
        if (a > 0) { addA(e, a - 1, k, 1); addA(e, k, a - 1, 1) }
        if (b > 0) { addA(e, b - 1, k, -1); addA(e, k, b - 1, -1) }
        if (dt > 0 && par[o + 2] > 0) { // Sättigung: verketteter Fluss λ(i), differentielle Induktivität
          const i = e.x[k]
          indAt(e, o, e.prevI[ei]); const f0 = e.q0
          indAt(e, o, i); const gl = alpha * e.q1 / dt
          A[k * size + k] -= gl + rs; z[k] = alpha * (e.q0 - f0) / dt - gl * i - (alpha - 1) * e.prevVL[ei]
        } else if (dt > 0) { const gl = alpha * par[o] / dt; A[k * size + k] -= gl + rs; z[k] = -gl * e.prevI[ei] - (alpha - 1) * e.prevVL[ei] }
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
        const is = par[o], nvt = par[o + 1] * par[o + 2], u = V(e, a) - V(e, b), rs = par[o + 3], bv = par[o + 4]
        const vcrit = nvt * lnd(nvt / (SQRT2 * is))
        let v = dioInner(e, ei, u)
        v = limitJ(e, v, e.junc[ei], nvt, vcrit)
        if (bv > 0 && v < -bv) v = -bv - limitJ(e, -(v + bv), -(e.junc[ei] + bv), par[o + 5], par[o + 5] * lnd(par[o + 5] / (SQRT2 * par[o + 6])))
        e.junc[ei] = v
        dioAt(e, o, v)
        const d = 1 + e.q1 * rs, g = e.q1 / d + GDEV
        stampG(e, a, b, g); stampI(e, a, b, (e.q0 - e.q1 * v) / d)
        break
      }
      case TY.M: {
        const g = e.nd[q + 2]
        mosAt(e, ei)
        const ie = e.q0 - e.q1 * V(e, g) - e.q2 * V(e, a) - e.q3 * V(e, b)
        dep(e, a, g, e.q1); dep(e, a, a, e.q2); dep(e, a, b, e.q3)
        dep(e, b, g, -e.q1); dep(e, b, a, -e.q2); dep(e, b, b, -e.q3)
        stampI(e, a, b, ie); stampG(e, a, b, GDEV)
        break
      }
      case TY.Q: {
        const n = e.nd[q + 2], pol = par[o + 5], vt = par[o + 6], vcrit = vt * lnd(vt / (SQRT2 * par[o]))
        const be = limitJ(e, pol * (V(e, n) - V(e, b)), e.junc[ei], vt, vcrit), bc = limitJ(e, pol * (V(e, n) - V(e, a)), e.junc2[ei], vt, vcrit)
        e.junc[ei] = be; e.junc2[ei] = bc
        bjtAt(e, o, be, bc)
        const ic = pol * (e.q0 - e.q2 * be - e.q3 * bc), ib = pol * (e.q1 - e.q4 * be - e.q5 * bc)
        dep(e, a, n, e.q2 + e.q3); dep(e, a, b, -e.q2); dep(e, a, a, -e.q3)
        dep(e, n, n, e.q4 + e.q5); dep(e, n, b, -e.q4); dep(e, n, a, -e.q5)
        dep(e, b, n, -(e.q2 + e.q3 + e.q4 + e.q5)); dep(e, b, b, e.q2 + e.q4); dep(e, b, a, e.q3 + e.q5)
        stampI(e, a, b, ic); stampI(e, n, b, ib); stampG(e, n, b, GDEV); stampG(e, n, a, GDEV)
        break
      }
      case TY.G: {
        const c = e.nd[q + 2], d = e.nd[q + 3], v = V(e, c) - V(e, d), t1 = tanhd(par[o] * v / par[o + 1]), g = par[o] * (1 - t1 * t1)
        dep(e, a, c, g); dep(e, a, d, -g); dep(e, b, c, -g); dep(e, b, d, g)
        stampI(e, a, b, par[o + 1] * t1 - g * v)
        break
      }
      case TY.OC: {
        const c = e.nd[q + 2], d = e.nd[q + 3], nvt = par[o + 1] * par[o + 2]
        const v = limitJ(e, V(e, c) - V(e, d), e.junc[ei], nvt, nvt * lnd(nvt / (SQRT2 * par[o]))); e.junc[ei] = v
        const ex = expl(v / nvt), il = par[o] * (ex - 1), gl = par[o] * ex / nvt
        stampG(e, c, d, gl + GDEV); stampI(e, c, d, il - gl * v)
        const ce = V(e, a) - V(e, b), t1 = ce > 0 ? tanhd(ce / par[o + 4]) : 0
        const g1 = par[o + 3] * gl * t1, g2 = ce > 0 && il > 0 ? par[o + 3] * il * (1 - t1 * t1) / par[o + 4] : 0
        dep(e, a, c, g1); dep(e, a, d, -g1); dep(e, b, c, -g1); dep(e, b, d, g1)
        stampG(e, a, b, g2 + GDEV); stampI(e, a, b, par[o + 3] * il * t1 - g1 * v - g2 * ce)
        break
      }
      case TY.OP: {
        const k = e.branch[ei], c = e.nd[q + 2], d = e.nd[q + 3], vcc = par[o], comp = par[o + 9] === 1
        // Im Zeitverlauf gilt die Versorgung des letzten angenommenen Schritts: Beim Hochlaufen kippte der Zustand sonst innerhalb des Newton hin und her
        if (dt > 0 ? e.run[ei] === 0 : !opPowered(e, ei)) { addA(e, k, k, 1); break }
        let vd = V(e, c) - V(e, d)
        opAt(e, ei, vd, dt, alpha)
        let reg = e.q2, y = e.q0, dy = e.q1
        const old = e.on[ei] % 4, up = comp ? 1 : V(e, vcc) - V(e, b) - par[o + 5], lo = comp ? 0 : par[o + 6]
        if ((old === 1 && reg === 2) || (old === 2 && reg === 1)) { // nicht von einer Grenze zur anderen springen: in der Mitte des aktiven Bereichs linearisieren
          reg = 0; e.limited = true
          opAt(e, ei, 0, dt, alpha)
          const s = dt > 0 ? par[o + 2] / (alpha / dt + par[o + 2] / par[o + 1]) : par[o + 1], y0 = e.q2 === 0 ? e.q0 : e.q2 === 1 ? up : lo
          y = 0.5 * (up + lo); dy = s; vd = (y - y0) / s
        }
        if (comp) {
          e.on[ei] = reg
          addA(e, k, k, 1)
          const vo = V(e, a) - V(e, b), t1 = tanhd(vo / par[o + 10]), is = par[o + 8], g1 = -dy * is * t1, g2 = (1 - y) * is * (1 - t1 * t1) / par[o + 10]
          dep(e, a, c, g1); dep(e, a, d, -g1); dep(e, b, c, -g1); dep(e, b, d, g1)
          stampG(e, a, b, g2 + GDEV); stampI(e, a, b, (1 - y) * is * t1 - g1 * vd - g2 * vo)
          break
        }
        const x = e.x[k], ol = (e.on[ei] - old) / 4, vo = V(e, a) - V(e, b)
        let lim = ol
        // Schwache Senke nahe der negativen Versorgung (LM358): bis zur Spannung par[12] nur der Strom par[11], darüber steigt er mit dem Leitwert par[13]
        // bis zum vollen Strom. Eigener Zustand 3 dafür, sonst spränge die Näherung zwischen „voller Strom“ und „fast keiner“ hin und her
        const isl = par[o + 11], vk = par[o + 12], gs = par[o + 13], low = vo > vk ? isl + gs * (vo - vk) : isl
        if (ol === 0) lim = -x > par[o + 7] ? 1 : x > par[o + 8] ? 2 : isl > 0 && x > low ? 3 : 0
        else if (ol === 1 ? vo > y : vo < y) lim = 0
        else if (ol === 2 && isl > 0 && low < par[o + 8]) lim = 3
        else if (ol === 3 && x > par[o + 8]) lim = 2
        if (lim !== ol) e.limited = true
        e.on[ei] = reg + 4 * lim
        const ret = x < 0 ? vcc : b // liefert aus der positiven, nimmt auf in die negative Versorgung
        if (a > 0) addA(e, a - 1, k, 1)
        if (ret > 0) addA(e, ret - 1, k, -1)
        if (lim === 3) {
          const gl = vo > vk ? gs : 0
          addA(e, k, k, 1); z[k] = isl - gl * vk
          if (a > 0) addA(e, k, a - 1, -gl)
          if (b > 0) addA(e, k, b - 1, gl)
          break
        }
        if (lim !== 0) { addA(e, k, k, 1); z[k] = lim === 1 ? -par[o + 7] : par[o + 8]; break }
        if (a > 0) addA(e, k, a - 1, 1)
        if (b > 0) addA(e, k, b - 1, -1)
        addA(e, k, k, -par[o + 4])
        if (reg === 1) { if (vcc > 0) addA(e, k, vcc - 1, -1); if (b > 0) addA(e, k, b - 1, 1); z[k] = -par[o + 5] }
        else { if (c > 0) addA(e, k, c - 1, -dy); if (d > 0) addA(e, k, d - 1, dy); z[k] = y - dy * vd }
        break
      }
      case TY.SW: { const g = 1 / Math.max(e.sws[ei] ? par[o] : par[o + 1], RMIN); stampG(e, a, b, g); if (g > GSHUNT) stampShunt(e, a, b, g * 1e-14, true); break }
      case TY.REG: {
        const k = e.branch[ei], inn = a, out = b, gnd = e.nd[q + 2]
        const vset = par[o], drop = par[o + 1], iq = par[o + 2], eff = par[o + 3], rdrop = par[o + 4], rout = par[o + 5], kind = par[o + 6], ilim = par[o + 7], vref = par[o + 11], fb = par[o + 12]
        const g0 = V(e, gnd), vin = V(e, inn) - g0, vo = V(e, out) - g0
        // Im Zeitverlauf gilt die Freigabe des letzten angenommenen Schritts: Zöge der Einschaltstrom den Eingang unter die Schwelle, gäbe es sonst keine Lösung
        const enabled = dt > 0 ? e.run[ei] !== 0 && vin > 0.05 : regEnabled(e, ei)
        // Sanftanlauf: die Vorgabe steigt nach der Freigabe in der Anlaufzeit von 0 auf den Sollwert
        let ss = scale
        if (dt > 0 && par[o + 8] > 0) { ss = e.run[ei] !== 0 ? (t - e.ton[ei]) / par[o + 8] : 0; if (ss > 1) ss = 1 }
        // Regeln über den echten Rückführteiler (vref am Pin fb) oder auf die feste Ausgangsspannung; rr = Ausgangswiderstand, auf die Regelgröße bezogen
        const tgt = (vref > 0 ? vref : vset) * ss, sn = vref > 0 ? V(e, fb) - g0 : vo, rr = vref > 0 ? rout * vref / vset : rout
        const io = -e.x[k], rd = rout + rdrop
        // Zustand: 0 sperrt, 1 regelt, 2 Durchlass (Ausgang = Eingang − Abfall), 3 Strombegrenzung
        const old = e.on[ei]
        let st = 0
        if (enabled) {
          const lack = tgt - sn - rr * io, room = kind === 2 ? 1 : vin - drop - rd * io - vo // Fehlbetrag zur Vorgabe, Reserve bis zum Durchlass
          // Aufwärtswandler auf einen leeren Ausgangskondensator: gleich mit der Strombegrenzung anfangen, sonst risse der erste Schätzwert den Eingang ins Negative
          if (old === 0) st = lack > 0 && room > 0 ? (kind === 2 && dt > 0 && ilim > 0 && lack > rr * ilim ? 3 : kind !== 2 && vin - drop < vset * scale && vref === 0 ? 2 : 1) : 0
          // negative Spannung im Arbeitspunkt mit rückgeregeltem Strom: Diese Last ist leicht genug zum Regeln, die Gerade der Rückregelung schneidet sie nicht
          else if (old === 3) st = lack < 0 || (dt === 0 && par[o + 15] > 0 && vo < -1e-9) ? 1 : room < 0 ? 2 : 3
          else if (io < -e.abstol) st = 0
          else if (ilim > 0 && io > ilim) st = 3
          else if (old === 1) st = room < -1e-9 ? 2 : 1
          else st = lack < -1e-9 ? 1 : 2
        }
        if (st !== old) { e.on[ei] = st; e.limited = true }
        if (out > 0) addA(e, out - 1, k, 1)
        if (gnd > 0) addA(e, gnd - 1, k, -1)
        if (st === 0) { A[k * size + k] += 1; z[k] = 0 }
        else {
          if (st === 3) {
            // Rückregelung (Foldback): Die Grenze fällt mit der Ausgangsspannung geradlinig auf den Kurzschlussstrom par[15]
            const isc = par[o + 15], sl = isc > 0 && vo > 0 && vo < vset ? (ilim - isc) / vset : 0
            A[k * size + k] += 1; z[k] = isc > 0 && vo < vset ? -isc : -ilim
            if (sl > 0) { if (out > 0) addA(e, k, out - 1, sl); if (gnd > 0) addA(e, k, gnd - 1, -sl) }
          }
          else if (st === 1 && vref > 0) {
            if (fb > 0) addA(e, k, fb - 1, 1)
            if (gnd > 0) addA(e, k, gnd - 1, -1)
            A[k * size + k] -= rr; z[k] = tgt
          } else {
            if (out > 0) addA(e, k, out - 1, 1)
            if (gnd > 0) addA(e, k, gnd - 1, -1)
            if (st === 1) { A[k * size + k] -= rout; z[k] = tgt }
            else {
              A[k * size + k] -= rd
              if (inn > 0) addA(e, k, inn - 1, -1)
              if (gnd > 0) addA(e, k, gnd - 1, 1)
              z[k] = -drop
            }
          }
          if (kind === 0) { if (inn > 0) addA(e, inn - 1, k, -1); if (gnd > 0) addA(e, gnd - 1, k, 1) }
          else {
            // Schaltregler: Leistungsbilanz Pein = (Uaus + Rout·I)·I/η, vollständig linearisiert (Strom, Aus- und Eingangsspannung)
            const pe = (vo + rout * io) * io, iin = pe / (eff * vin), gi = (vo + 2 * rout * io) / (eff * vin), go = io / (eff * vin), gv = -iin / vin
            if (inn > 0) addA(e, inn - 1, k, -gi)
            if (gnd > 0) addA(e, gnd - 1, k, gi)
            dep(e, inn, out, go); dep(e, inn, gnd, -go - gv); dep(e, inn, inn, gv)
            dep(e, gnd, out, -go); dep(e, gnd, gnd, go + gv); dep(e, gnd, inn, -gv)
            stampI(e, inn, gnd, iin - gi * io - go * vo - gv * vin)
          }
        }
        if (enabled) stampI(e, inn, gnd, iq); else stampG(e, inn, gnd, GOFF)
        break
      }
    }
  }
}

/**
 * Gauß-Elimination mit Spaltenpivotisierung in A, z; Lösung steht danach in z. false = singulär.
 * Die Pivotwahl misst jede Zeile an ihrem größten Eintrag: Sonst mischt sich in die Zeile eines hochohmigen Knotens (1 pS) eine Zeile mit
 * Ampere-Strömen, deren Rundung dort Zehntelmillivolt ausmacht – der Newton kommt dann nie zur Ruhe.
 */
function lu(e: Eng): boolean {
  const { A, z, size: n, rs } = e
  for (let r = 0; r < n; r++) { let m = 0; for (let k = 0; k < n; k++) { const v = Math.abs(A[r * n + k]); if (v > m) m = v } if (!(m > 0)) return false; rs[r] = 1 / m }
  for (let c = 0; c < n; c++) {
    let p = c, m = Math.abs(A[c * n + c]) * rs[c]
    for (let r = c + 1; r < n; r++) { const v = Math.abs(A[r * n + c]) * rs[r]; if (v > m) { m = v; p = r } }
    if (Math.abs(A[p * n + c]) < 1e-18) return false
    if (p !== c) {
      for (let k = c; k < n; k++) { const t = A[c * n + k]; A[c * n + k] = A[p * n + k]; A[p * n + k] = t }
      const t = z[c]; z[c] = z[p]; z[p] = t; rs[p] = rs[c]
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
  let damp = 1
  for (let it = 0; it < maxIt; it++) {
    e.iters++
    assemble(e, t, dt, alpha, scale, gmin)
    if (!lu(e)) { e.sing = true; return false }
    let maxD = 0
    for (let i = 0; i < n1; i++) { const d = Math.abs(z[i] - x[i]); if (d > maxD) maxD = d }
    let f = e.hasNonlin && maxD > e.vlim ? e.vlim / maxD : 1
    // Pendeln zwischen zwei Näherungen (S-förmige Kennlinie: MOSFET um Uds = 0, Verstärker): Kehrt die Änderung um, den Schritt halbieren, sonst wieder verdoppeln
    if (e.hasNonlin && it >= 10) {
      let s = 0
      for (let i = 0; i < n1; i++) s += (z[i] - x[i]) * e.dOld[i]
      if (s < 0) { if (damp > 0.02) damp *= 0.5 } else if (damp < 1) damp *= 2
      f *= damp
    }
    if (it >= 9) for (let i = 0; i < n1; i++) e.dOld[i] = z[i] - x[i]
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
  e.osc = false; e.sing = false
  setSwitches(e, dt > 0 ? t - dt / 2 : t)
  for (let pass = 0; pass < 6; pass++) {
    if (!newton(e, t, dt, alpha, scale, gmin, maxIt)) return false
    if (!e.hasVSw) return true
    if (!updateVSwitches(e)) return true
  }
  e.osc = true
  return true
}

const zero = (e: Eng) => { e.x.fill(0); e.junc.fill(0); e.junc2.fill(0); e.on.fill(0); e.sws.fill(0) }

/** Gleichstrom-Arbeitspunkt bei t = 0. Rückgabe: Verfahren 0 direkt, 1 Quellenfahren, 2 Gmin-Fahren, 3 gescheitert, 4 Netz nicht lösbar (singulär) */
function dcOp(e: Eng, maxIt: number): number {
  zero(e)
  if (solveStep(e, 0, 0, 1, 1, e.gmin, maxIt)) return 0
  const sing = e.sing
  // Quellenfahren: von 0 auf 100 %, bei Ausfall mit einem Viertel der Weite vom letzten gültigen Stand weiter
  zero(e)
  const x0 = new Float64Array(e.size), j0 = new Float64Array(e.ne), k0 = new Float64Array(e.ne), on0 = new Uint8Array(e.ne), sw0 = new Uint8Array(e.ne)
  let s = 0, ds = 0.1
  for (let n = 0; n < 200; n++) {
    let sn = s + ds; if (sn > 1 - 1e-9) sn = 1
    if (solveStep(e, 0, 0, 1, sn, e.gmin, maxIt)) {
      if (sn === 1) return 1
      s = sn; x0.set(e.x); j0.set(e.junc); k0.set(e.junc2); on0.set(e.on); sw0.set(e.sws)
      ds = ds * 2 < 0.1 ? ds * 2 : 0.1
    } else {
      e.x.set(x0); e.junc.set(j0); e.junc2.set(k0); e.on.set(on0); e.sws.set(sw0)
      ds *= 0.25
      if (ds < 1e-5) break
    }
  }
  zero(e)
  let ok = true
  let g = 1e-2
  for (let n = 0; n < 11 && ok; n++) { ok = solveStep(e, 0, 0, 1, 1, g > e.gmin ? g : e.gmin, maxIt); g *= 0.1 }
  if (ok && solveStep(e, 0, 0, 1, 1, e.gmin, maxIt)) return 2
  return sing ? 4 : 3
}

/** Elementströme aus der Lösung (Richtung a → b) */
function evalCur(e: Eng, t: number) {
  const { par } = e
  for (let i = 0; i < e.ne; i++) {
    const o = i * PW, q = i * 4, a = e.nd[q], b = e.nd[q + 1]
    switch (e.ty[i]) {
      case TY.R: e.cur[i] = (V(e, a) - V(e, b)) / Math.max(par[o], RMIN); break
      case TY.C: e.cur[i] = e.ic[i]; break
      case TY.L: case TY.V: e.cur[i] = e.x[e.branch[i]]; break
      case TY.I: e.cur[i] = waveAt(par, o, t); break
      case TY.D: dioAt(e, o, dioInner(e, i, V(e, a) - V(e, b))); e.cur[i] = e.q0; break
      case TY.M: mosAt(e, i); e.cur[i] = e.q0; break
      case TY.Q: { const n = e.nd[q + 2], pol = par[o + 5]; bjtAt(e, o, pol * (V(e, n) - V(e, b)), pol * (V(e, n) - V(e, a))); e.cur[i] = pol * e.q0; break }
      case TY.G: e.cur[i] = par[o + 1] * tanhd(par[o] * (V(e, e.nd[q + 2]) - V(e, e.nd[q + 3])) / par[o + 1]); break
      case TY.OC: { const ce = V(e, a) - V(e, b); e.cur[i] = ce > 0 ? par[o + 3] * par[o] * (expl((V(e, e.nd[q + 2]) - V(e, e.nd[q + 3])) / (par[o + 1] * par[o + 2])) - 1) * tanhd(ce / par[o + 4]) : 0; break }
      case TY.OP: e.cur[i] = par[o + 9] === 0 ? e.x[e.branch[i]] : opPowered(e, i) ? (1 - e.prevI[i]) * par[o + 8] * tanhd((V(e, a) - V(e, b)) / par[o + 10]) : 0; break
      case TY.SW: e.cur[i] = (V(e, a) - V(e, b)) / Math.max(e.sws[i] ? par[o] : par[o + 1], RMIN); break
      case TY.REG: e.cur[i] = -e.x[e.branch[i]]; break
    }
  }
}

/** Zustände nach einem angenommenen Schritt fortschreiben (Kondensatorströme vor prevV!) */
function commit(e: Eng, t: number, dt: number, alpha: number) {
  const { par } = e
  for (let i = 0; i < e.ne; i++) {
    const o = i * PW, q = i * 4, a = e.nd[q], b = e.nd[q + 1]
    if (e.ty[i] === TY.C) {
      if (dt > 0 && par[o + 1] + par[o + 2] > 0) { capExt(e, i, V(e, a) - V(e, b), dt, alpha, false); e.ic[i] = e.q0; e.prevI[i] = e.q2 }
      else if (dt > 0) { const g = alpha * par[o] / dt; e.ic[i] = g * ((V(e, a) - V(e, b)) - (e.prevV[a] - e.prevV[b])) - (alpha - 1) * e.ic[i] } else e.ic[i] = 0
    } else if (e.ty[i] === TY.L) {
      const il = e.x[e.branch[i]]
      e.prevVL[i] = (V(e, a) - V(e, b)) - par[o + 1] * il
      e.prevI[i] = il
    } else if (e.ty[i] === TY.OP) { opState(e, i, dt, alpha); const en = opPowered(e, i) ? 1 : 0; if (en !== e.run[i]) { e.run[i] = en; e.kink = true } }
    else if (e.ty[i] === TY.REG) { const en = regEnabled(e, i) ? 1 : 0; if (en !== e.run[i]) { e.run[i] = en; e.ton[i] = t; e.kink = true } }
  }
  for (let i = 1; i < e.nn; i++) e.prevV[i] = e.x[i - 1]
}
/** innere Spannung und Änderung eines Operationsverstärkers festhalten; ohne Versorgung fällt sie auf den unteren Wert */
function opState(e: Eng, i: number, dt: number, alpha: number) {
  if (!opPowered(e, i)) { e.prevI[i] = e.par[i * PW + 9] === 1 ? 1 : e.par[i * PW + 6]; e.prevVL[i] = 0; return }
  opAt(e, i, V(e, e.nd[i * 4 + 2]) - V(e, e.nd[i * 4 + 3]), dt, alpha)
  e.prevI[i] = e.q0; e.prevVL[i] = dt > 0 ? e.q3 : 0
}

/** Größter Schrittfehler, bezogen auf die Grenze: Abweichung vom linearen Vorhersagewert aus den letzten beiden Punkten (Knotenspannungen, Spulenströme) */
function predErr(e: Eng, xOld: Float64Array, xPrev: Float64Array, dt: number, dtPrev: number, rel: number, abs: number): number {
  const f = dt / dtPrev
  let ratio = 0
  for (let i = 0; i < e.size; i++) {
    if (e.lteMask[i] === 0) continue
    const pred = xOld[i] + (xOld[i] - xPrev[i]) * f
    const err = Math.abs(e.x[i] - pred) * dt / (dt + dtPrev)
    const m = Math.max(Math.abs(e.x[i]), Math.abs(xOld[i]))
    const r = err / (rel * m + abs)
    if (r > ratio) ratio = r
  }
  return ratio
}
/** wie predErr für den ersten Schritt nach einer Knickstelle: Vorhersage aus den Ableitungen dort (Kondensator i/C, Spule u/L) */
function slopeErr(e: Eng, dt: number, alpha: number, rel: number, abs: number): number {
  let ratio = 0
  for (let i = 0; i < e.ne; i++) {
    const c = e.par[i * PW]
    if (!(c > 0)) continue
    let u = 0, u0 = 0, d = 0
    if (e.ty[i] === TY.C && e.par[i * PW + 1] + e.par[i * PW + 2] > 0) { capExt(e, i, V(e, e.nd[i * 4]) - V(e, e.nd[i * 4 + 1]), dt, alpha, false); u = e.q2; u0 = e.prevI[i]; d = e.ic[i] / (e.par[i * PW + 2] > 0 ? capAt(c, e.par[i * PW + 2], e.par[i * PW + 3], u0) : c) }
    else if (e.ty[i] === TY.L && e.par[i * PW + 2] > 0) { u = e.x[e.branch[i]]; u0 = e.prevI[i]; indAt(e, i * PW, u0); d = e.prevVL[i] / e.q1 }
    else if (e.ty[i] === TY.C) { const a = e.nd[i * 4], b = e.nd[i * 4 + 1]; u = V(e, a) - V(e, b); u0 = e.prevV[a] - e.prevV[b]; d = e.ic[i] / c }
    else if (e.ty[i] === TY.L) { u = e.x[e.branch[i]]; u0 = e.prevI[i]; d = e.prevVL[i] / c }
    else continue
    const err = Math.abs(u - (u0 + d * dt)), m = Math.max(Math.abs(u), Math.abs(u0))
    const r = err / (rel * m + abs)
    if (r > ratio) ratio = r
  }
  return ratio
}

/**
 * Rechnet Arbeitspunkt (tstop = 0) oder Zeitverlauf. probes: Signalnummern (siehe SimRun). Die Schrittgrenze maxSteps begrenzt auch die Aufzeichnung.
 */
export function runSimTs(c: Compiled, opts: Float64Array, probes: Int32Array): SimRun {
  const stats = new Float64Array(STAT_N)
  if (!inputOk(c, opts, probes)) return { status: 4, t: new Float64Array(0), data: new Float64Array(0), x: new Float64Array(0), cur: new Float64Array(c.ne), stats }
  const e = makeEng(c, opts)
  const tstop = opts[0], dtMin = opts[2], method = opts[4]
  const maxSteps = opts[8], maxIt = opts[9], uic = opts[10] !== 0
  const lteRel = opts[12], lteAbs = opts[13], adaptive = opts[14] !== 0
  const np = probes.length
  let cap = 1024
  let t = new Float64Array(cap), data = new Float64Array(cap * np)
  let rows = 0, status = 0
  const record = (tt: number) => {
    evalCur(e, tt)
    if (rows === cap) { cap *= 2; const t2 = new Float64Array(cap), d2 = new Float64Array(cap * np); t2.set(t); d2.set(data); t = t2; data = d2 }
    t[rows] = tt
    for (let j = 0; j < np; j++) { const p = probes[j]; data[rows * np + j] = p < c.nn ? V(e, p) : e.cur[p - c.nn] }
    rows++
  }
  // ---- Arbeitspunkt
  let dcMethod = 0
  if (!uic) {
    dcMethod = dcOp(e, maxIt)
    if (dcMethod >= 3) { status = 1; e.x.fill(NaN) }
    if (e.osc) e.swOsc++
    for (let i = 1; i < e.nn; i++) e.prevV[i] = e.x[i - 1]
    for (let i = 0; i < e.ne; i++) if (c.ty[i] === TY.L) { e.prevI[i] = e.x[e.branch[i]]; e.prevVL[i] = (V(e, c.nd[i * 4]) - V(e, c.nd[i * 4 + 1])) - c.par[i * PW + 1] * e.prevI[i] }
    for (let i = 0; i < e.ne; i++) {
      if (c.ty[i] === TY.C) { e.prevI[i] = V(e, c.nd[i * 4]) - V(e, c.nd[i * 4 + 1]); e.junc[i] = e.prevI[i] }
      else if (c.ty[i] === TY.OP) { opState(e, i, 0, 1); e.run[i] = opPowered(e, i) ? 1 : 0 }
      else if (c.ty[i] === TY.REG && regEnabled(e, i)) { e.run[i] = 1; e.ton[i] = -1e30 } // im Arbeitspunkt ist der Anlauf vorbei
    }
  } else for (let i = 0; i < e.ne; i++) if (c.ty[i] === TY.OP) opState(e, i, 0, 1)
  stats[5] = dcMethod; stats[6] = e.iters
  record(0)
  if (tstop > 0 && status === 0) {
    let time = 0
    let dtCap = opts[3]
    for (let i = 0; i < e.ne; i++) {
      const o = i * PW
      let d = 0
      if (c.ty[i] === TY.V || c.ty[i] === TY.I) { if (c.par[o] === 2 && c.par[o + 3] > 0) d = 1 / (c.par[o + 3] * SIN_PTS); else if (c.par[o] === 1 && c.par[o + 1] !== c.par[o + 2]) d = c.par[o + 7] / PWM_PTS }
      else if (c.ty[i] === TY.SW && c.par[o + 3] === 3) d = 1 / (c.par[o + 4] * PWM_PTS)
      if (d > 0 && d < dtCap) dtCap = d
    }
    let dtWant = opts[1] > 0 ? opts[1] : dtCap / 20
    // Sprungschritt nach einer Knickstelle, Fangweite für den Umschaltpunkt gesteuerter Schalter
    const dtJump = dtCap * 1e-5 > dtMin * 2 ? dtCap * 1e-5 : dtMin * 2, dtFlip = dtCap * 1e-4 > dtMin ? dtCap * 1e-4 : dtMin
    const xOld = new Float64Array(e.size), xPrev = new Float64Array(e.size), juncOld = new Float64Array(e.ne), junc2Old = new Float64Array(e.ne), swsOld = new Uint8Array(e.ne), onOld = new Uint8Array(e.ne)
    const restore = () => { e.x.set(xOld); e.junc.set(juncOld); e.junc2.set(junc2Old); e.sws.set(swsOld); e.on.set(onOld) }
    let nhist = 0, dtPrev = 0, jump = true, be = false, rej = 0
    let steps = 0, rejected = 0, nfail = 0, stuck = 0
    const eps = dtMin * 0.5
    while (time < tstop - eps) {
      if (steps >= maxSteps) { status = 3; break }
      let dt = dtWant < dtCap ? dtWant : dtCap
      if (jump && dt > dtJump) dt = dtJump
      let tEnd = time + dt
      let brk = false
      if (tEnd >= tstop - eps) tEnd = tstop
      const tb = nextBreak(e, time, eps)
      if (tb < tEnd) { tEnd = tb; brk = true }
      dt = tEnd - time
      if (dt < dtMin) { dt = dtMin; tEnd = time + dt; brk = tb <= tEnd }
      const atMin = dt <= dtMin * 1.0000001
      xOld.set(e.x); juncOld.set(e.junc); junc2Old.set(e.junc2); swsOld.set(e.sws); onOld.set(e.on)
      const alpha = method === 1 || jump || be || atMin ? 1 : 2
      if (!solveStep(e, tEnd, dt, alpha, 1, e.gmin, maxIt)) {
        nfail++
        restore()
        // kein Ergebnis: mit kleinerem Schritt und Backward-Euler; beim Mindestschritt ein letzter Versuch mit mehr Durchläufen
        if (!atMin) { be = true; dtWant = dt * 0.25; continue }
        if (!solveStep(e, tEnd, dt, alpha, 1, e.gmin, maxIt * 4)) { restore(); stuck = 1; break }
      }
      let ratio = 0, flip = false
      if (e.hasVSw) for (let i = 0; i < e.ne; i++) if (e.sws[i] !== swsOld[i] && c.ty[i] === TY.SW && c.par[i * PW + 3] === 0) flip = true
      if (adaptive && !jump) {
        if (flip) { if (dt > dtFlip && !atMin) { rejected++; restore(); dtWant = dt * 0.25; continue } }
        else {
          ratio = nhist === 0 ? slopeErr(e, dt, alpha, lteRel, lteAbs) : predErr(e, xOld, xPrev, dt, dtPrev, lteRel, lteAbs)
          if (ratio > 1 && !atMin) {
            rejected++
            restore()
            // Bei glattem Verlauf trifft die Verkleinerung sofort. Zweimal hintereinander zu groß heißt: Trapez schwingt hinter einer
            // Sperrdiode – dann ein Schritt Backward-Euler (sonst nicht: er ist ungenauer, und der Fehler summiert sich über die Takte)
            let fct = 0.9 / Math.sqrt(ratio)
            if (fct < 0.1) fct = 0.1
            else if (nhist > 0) { rej++; if (rej >= 2) be = true }
            dtWant = dt * fct
            continue
          }
        }
      }
      // angenommen
      if (e.osc) e.swOsc++
      e.kink = false
      commit(e, tEnd, dt, alpha)
      // Zustandswechsel eines Reglers (regelt, Durchlass, begrenzt, sperrt) knickt den Strom: danach neu ansetzen, sonst schwingt die Trapezregel am Ausgangskondensator
      for (let i = 0; i < e.ne; i++) if (c.ty[i] === TY.REG && e.on[i] !== onOld[i]) e.kink = true
      xPrev.set(xOld); dtPrev = dt
      time = tEnd
      steps++; rej = 0; be = false
      record(time)
      if (brk || flip || e.kink || (atMin && ratio > 1)) {
        nhist = 0; jump = true
        dtWant = dtCap * 0.1
      } else if (jump) {
        nhist = 0; jump = false
      } else {
        nhist++
        if (adaptive) { let g = ratio < 0.01 ? 0.01 : ratio; g = 0.9 / Math.sqrt(g); if (g > 2) g = 2; dtWant = dt * g }
        else dtWant = dtCap
      }
    }
    stats[0] = steps; stats[1] = rejected; stats[2] = nfail; stats[3] = stuck
    if (stuck > 0 && status === 0) status = 2
  }
  if (e.swOsc > 0 && status === 0) status = 2
  stats[4] = e.iters; stats[7] = e.swOsc; stats[8] = rows; stats[9] = rows ? t[rows - 1] : 0
  evalCur(e, rows ? t[rows - 1] : 0)
  return { status, t: t.slice(0, rows), data: data.slice(0, rows * np), x: e.x.slice(), cur: e.cur.slice(), stats }
}

// ------------------------------------------------------------------ Kleinsignal: Ersatznetz im Arbeitspunkt (nur TypeScript, kein Gegenstück im Kern)
/** Frequenzabhängiger Eintrag: A[row][col] += g·(H(jω) − 1) mit H = 1/(1 + jω·tau); der Gleichstromanteil g steht schon in A */
export interface AcDep { row: number; col: number; g: number }
export interface Linear {
  status: number; size: number; n1: number
  /** Matrix des Newton-Verfahrens im Arbeitspunkt (Zeilen: Knoten 1 …, dann Zweige) */
  A: Float64Array
  /** Zweigzeile je Element (−1 = keine) */
  branch: Int32Array
  x: Float64Array; cur: Float64Array; stats: Float64Array
  caps: { ei: number; a: number; b: number; c: number; esr: number }[]
  coils: { ei: number; row: number; l: number }[]
  /** Verstärker und Komparatoren; aktiv = weder an der Aussteuer- noch an der Stromgrenze */
  amps: { ei: number; cp: number; cn: number; dy: number; tau: number; comp: boolean; active: boolean; dep: AcDep[] }[]
}
/** Arbeitspunkt rechnen und das Netz dort linearisieren (für Frequenzgang, Schleifenverstärkung und Knotenwiderstände) */
export function linearize(c: Compiled, opts: Float64Array): Linear {
  const stats = new Float64Array(STAT_N), out: Linear = { status: 4, size: 0, n1: 0, A: new Float64Array(0), branch: new Int32Array(0), x: new Float64Array(0), cur: new Float64Array(0), stats, caps: [], coils: [], amps: [] }
  if (!inputOk(c, opts, new Int32Array(0))) return out
  const e = makeEng(c, opts), m = dcOp(e, opts[9])
  stats[5] = m
  if (m >= 3 || e.osc) { stats[7] = e.osc ? 1 : 0; return { ...out, status: m >= 3 ? 1 : 2 } }
  for (let i = 0; i < e.ne; i++) if (c.ty[i] === TY.OP) opState(e, i, 0, 1)
  evalCur(e, 0)
  assemble(e, 0, 0, 1, 1, e.gmin)
  for (let i = 0; i < e.ne; i++) {
    const o = i * PW, q = i * 4, a = c.nd[q], b = c.nd[q + 1], k = e.branch[i]
    if (c.ty[i] === TY.C) out.caps.push({ ei: i, a, b, c: c.par[o + 2] > 0 ? capAt(c.par[o], c.par[o + 2], c.par[o + 3], V(e, a) - V(e, b)) : c.par[o], esr: c.par[o + 1] })
    else if (c.ty[i] === TY.L) { let l = c.par[o]; if (c.par[o + 2] > 0) { indAt(e, o, e.x[k]); l = e.q1 } out.coils.push({ ei: i, row: k, l }) }
    else if (c.ty[i] === TY.OP) {
      const cp = c.nd[q + 2], cn = c.nd[q + 3], comp = c.par[o + 9] === 1, on = opPowered(e, i), tau = c.par[o + 1] / c.par[o + 2], dep: AcDep[] = []
      opAt(e, i, V(e, cp) - V(e, cn), 0, 1)
      const active = on && e.q2 === 0 && e.on[i] < 4, dy = active ? e.q1 : 0, put = (row: number, col: number, g: number) => { if (row >= 0 && col > 0 && g !== 0) dep.push({ row, col: col - 1, g }) }
      if (active && !comp) { put(k, cp, -dy); put(k, cn, dy) }
      if (active && comp) { const g = -dy * c.par[o + 8] * tanhd((V(e, a) - V(e, b)) / c.par[o + 10]); put(a - 1, cp, g); put(a - 1, cn, -g); put(b - 1, cp, -g); put(b - 1, cn, g) }
      out.amps.push({ ei: i, cp, cn, dy, tau, comp, active, dep })
    }
  }
  return { ...out, status: 0, size: e.size, n1: e.n1, A: e.A, branch: e.branch, x: e.x, cur: e.cur }
}
/** Basisstrom eines Bipolartransistors aus den Knotenspannungen (v[0] = Masse), Richtung in die Basis hinein */
export function baseCurrent(c: Compiled, i: number, v: ArrayLike<number>): number {
  const q = i * 4, o = i * PW, pol = c.par[o + 5], n = c.nd[q + 2], e = { par: c.par, q0: 0, q1: 0, q2: 0, q3: 0, q4: 0, q5: 0 } as unknown as Eng
  bjtAt(e, o, pol * (v[n] - v[c.nd[q + 1]]), pol * (v[n] - v[c.nd[q]]))
  return pol * e.q1
}
/** LED-Strom eines Optokopplers aus den Knotenspannungen */
export function optoLed(c: Compiled, i: number, v: ArrayLike<number>): number {
  const q = i * 4, o = i * PW
  return c.par[o] * (expl((v[c.nd[q + 2]] - v[c.nd[q + 3]]) / (c.par[o + 1] * c.par[o + 2])) - 1)
}
