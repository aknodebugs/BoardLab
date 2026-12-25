// Physik der Wärme im Gehäuse ohne Platinenbezug: Lüftungsöffnungen, Lüfter-Arbeitspunkt, Wärmeausbreitung in der Wand und
// das Knotennetz Platine → Innenluft → Wand → Umgebung. Wärmeübergänge (Konvektion, Strahlung, Stoffwerte der Luft) kommen aus
// thermal/film.ts, damit Platine und Gehäuse mit denselben Beziehungen rechnen.
import { SIGMA, air, hForced, hNatural, hRad, type Face, type PlateSize } from '../thermal/film'
import type { CaseFace } from './types'

export { SIGMA }
export const GRAV = 9.81                   // m/s²
export const CP_AIR = 1006                 // J/(kg·K), Luft bei 25 °C (VDI-Wärmeatlas, Stoffwerte trockener Luft)
const R_AIR = 287.05, P0 = 101325          // J/(kg·K), Pa – ideales Gas, Normdruck
export const RHO_AIR = (tC: number) => P0 / (R_AIR * (tC + 273.15))
/** Emissionsgrad der Kunststoffoberfläche und der Platine (Lötstopplack) – Richtwert, übliche Spanne 0,85–0,95 */
export const EPS = 0.9
/** Bauteile mit höchstens diesem Luftspalt bekommen einen direkten Wärmeweg zur Wand (mm) – darüber überwiegt der Weg über die Luft */
export const GAP_MAX = 5

// ---------------------------------------------------------------- Lüfter
/** Arbeitspunkt: lineare Kennlinie p = pMax·(1 − Q/Qmax) gegen Anlagenkennlinie Δp = k·Q² (Q in m³/s). */
export function fanPoint(qMaxM3h: number, pMax: number, kSys: number): { q: number; dp: number } {
  const qm = qMaxM3h / 3600
  if (!(qm > 0) || !(pMax > 0)) return { q: 0, dp: 0 }
  if (!Number.isFinite(kSys)) return { q: 0, dp: pMax }
  if (kSys <= 0) return { q: qm, dp: 0 }
  const b = pMax / qm
  const q = (-b + Math.sqrt(b * b + 4 * kSys * pMax)) / (2 * kSys)
  return { q, dp: kSys * q * q }
}
/** Strömungswiderstand von Öffnungen (Blende): Δp = ρ/2 · (Q / (Cd·A))², A in m² → k in Pa/(m³/s)² */
export const orificeK = (aM2: number, cd: number, rho: number) => aM2 > 0 ? rho / (2 * cd * cd * aM2 * aM2) : Infinity

// ---------------------------------------------------------------- Öffnungen, Kamineffekt
/** Volumenstrom (m³/s) durch Zu- und Abluftöffnung mit Höhenunterschied H (m), ohne Reibung: Q = Cd·A*·√(2·g·H·ΔT/Ti),
 *  A* = (1/A_ein² + 1/A_aus²)^−½ (ASHRAE Handbook Fundamentals, Kap. „Ventilation and Infiltration", Auftrieb/stack effect). */
export function chimneyFlow(aIn: number, aOut: number, H: number, ti: number, ta: number, cd: number): number {
  if (!(aIn > 0) || !(aOut > 0) || !(H > 0) || !(ti > ta)) return 0
  const aStar = 1 / Math.sqrt(1 / (aIn * aIn) + 1 / (aOut * aOut))
  return cd * aStar * Math.sqrt(2 * GRAV * H * (ti - ta) / (ti + 273.15))
}
/** Eine hohe Öffnung (Austausch in beide Richtungen), ohne Reibung: Q = Cd·A/3·√(g·h·ΔT/Ti), h = Höhe (CIBSE AM10, einseitige Lüftung) */
export function singleFlow(a: number, h: number, ti: number, ta: number, cd: number): number {
  if (!(a > 0) || !(h > 0) || !(ti > ta)) return 0
  return cd * a / 3 * Math.sqrt(GRAV * h * (ti - ta) / (ti + 273.15))
}
/**
 * Zähe Reibung in einem Schlitz w × l (m) in einer Wand der Dicke t (m): Δp = μ·v·s, s in 1/m.
 * Zwei exakte Lösungen der schleichenden Strömung zusammengezählt (Dagan, Weinbaum, Pfeffer 1982, für runde Löcher auf 1 % genau):
 * ebener Spalt 12·t/w² (Hagen-Poiseuille; endliche Länge: /(1 − 0,63·w/l)) und Ein-/Ausströmung eines Schlitzes in einer dünnen
 * Wand 32/(π·w) (Hasimoto 1958; folgt aus v = Δp/(4μ)·√(a² − x²), Mittel = π/4·a·Δp/(4μ), a = w/2).
 */
export const slotFriction = (w: number, l: number, t: number) => 12 * t / (w * w) / Math.max(0.37, 1 - 0.63 * w / l) + 32 / (Math.PI * w)
/**
 * Geschwindigkeit (m/s) in einer Öffnung bei Druckunterschied dp (Pa): der größere Widerstand gilt aus Blende ρ/2·(v/Cd)² und
 * ρ/2·v² + μ·v·s. Abgleich: gelochte Bleche bei freier Konvektion, Re 34–54, t/d = 0,5: K = 2,5 gemessen (Ishizuka/Hatakeyama,
 * HEFAT 2011), hier 2,8–3,1 – der Luftwechsel wird also eher zu klein gerechnet.
 */
export function openingSpeed(dp: number, rho: number, nu: number, cd: number, s: number): number {
  if (!(dp > 0)) return 0
  const v1 = cd * Math.sqrt(2 * dp / rho), v2 = -nu * s + Math.sqrt(nu * nu * s * s + 2 * dp / rho)
  return Math.min(v1, v2)
}
/** Teilfläche einer Öffnung: Fläche in m², Höhe in m, Reibung s (1/m) */
export interface Strip { a: number; z: number; s: number }
/**
 * Luftwechsel durch Auftrieb über beliebig viele Öffnungen: unterhalb der neutralen Ebene strömt kalte Luft ein, darüber warme aus;
 * ihre Höhe folgt aus der Massenbilanz. Enthält als Grenzfälle chimneyFlow (zwei Höhen) und singleFlow (eine hohe Öffnung).
 * Ergebnis q in m³/s Außenluft.
 */
export function ventExchange(strips: Strip[], ti: number, ta: number, cd: number): { q: number; zn: number } {
  const zs = strips.map(s => s.z), lo0 = Math.min(...zs), hi0 = Math.max(...zs)
  if (!strips.length || !(ti > ta) || hi0 - lo0 < 1e-6) return { q: 0, zn: (lo0 + hi0) / 2 }
  const ra = RHO_AIR(ta), ri = RHO_AIR(ti), na = air(ta).nu, ni = air(ti).nu, g = GRAV * (ra - ri)
  const flows = (zn: number) => {
    let i = 0, o = 0
    for (const s of strips) { const d = zn - s.z; if (d > 0) i += ra * s.a * openingSpeed(g * d, ra, na, cd, s.s); else o += ri * s.a * openingSpeed(-g * d, ri, ni, cd, s.s) }
    return { i, o }
  }
  let lo = lo0, hi = hi0
  for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2, f = flows(m); if (f.i > f.o) hi = m; else lo = m }
  const zn = (lo + hi) / 2
  return { q: flows(zn).i / ra, zn }
}
/** Arbeitspunkt des Lüfters (lineare Kennlinie) gegen die übrigen Öffnungen mit Blendenverlust und Reibung; q in m³/s */
export function fanAgainst(qMaxM3h: number, pMax: number, strips: Strip[], ta: number, cd: number): { q: number; dp: number } {
  const qm = qMaxM3h / 3600
  if (!(qm > 0) || !(pMax > 0)) return { q: 0, dp: 0 }
  if (!strips.length) return { q: 0, dp: pMax }
  const rho = RHO_AIR(ta), nu = air(ta).nu
  const sys = (dp: number) => strips.reduce((a, s) => a + s.a * openingSpeed(dp, rho, nu, cd, s.s), 0)
  let lo = 0, hi = pMax
  for (let k = 0; k < 100; k++) { const m = (lo + hi) / 2; if (sys(m) < qm * (1 - m / pMax)) lo = m; else hi = m }
  const dp = (lo + hi) / 2
  return { q: sys(dp), dp }
}

// ---------------------------------------------------------------- Wärmeausbreitung in der Wand
/** Zylinderfunktionen I0, I1, K0, K1 (Abramowitz/Stegun 9.8.1–9.8.8, Fehler < 3e-7 relativ zum Hauptglied) */
export function bessel(x: number): { i0: number; i1: number; k0: number; k1: number } {
  const poly = (t: number, c: number[]) => c.reduceRight((a, v) => a * t + v, 0)
  let i0: number, i1: number, k0: number, k1: number
  if (x < 3.75) {
    const t = (x / 3.75) ** 2
    i0 = poly(t, [1, 3.5156229, 3.0899424, 1.2067492, 0.2659732, 0.0360768, 0.0045813])
    i1 = x * poly(t, [0.5, 0.87890594, 0.51498869, 0.15084934, 0.02658733, 0.00301532, 0.00032411])
  } else {
    const t = 3.75 / x, e = Math.exp(x) / Math.sqrt(x)
    i0 = e * poly(t, [0.39894228, 0.01328592, 0.00225319, -0.00157565, 0.00916281, -0.02057706, 0.02635537, -0.01647633, 0.00392377])
    i1 = e * poly(t, [0.39894228, -0.03988024, -0.00362018, 0.00163801, -0.01031555, 0.02282967, -0.02895312, 0.01787654, -0.00420059])
  }
  if (x <= 2) {
    const t = x * x / 4, l = Math.log(x / 2)
    k0 = -l * i0 + poly(t, [-0.57721566, 0.42278420, 0.23069756, 0.03488590, 0.00262698, 0.00010750, 0.00000740])
    k1 = l * i1 + poly(t, [1, 0.15443144, -0.67278579, -0.18156897, -0.01919402, -0.00110404, -0.00004686]) / x
  } else {
    const t = 2 / x, e = Math.exp(-x) / Math.sqrt(x)
    k0 = e * poly(t, [1.25331414, -0.07832358, 0.02189568, -0.01062446, 0.00587872, -0.00251540, 0.00053208])
    k1 = e * poly(t, [1.25331414, 0.23498619, -0.03655620, 0.01504268, -0.00780353, 0.00325614, -0.00068245])
  }
  return { i0, i1, k0, k1 }
}
/**
 * Heiße Stelle in einer dünnen Wand: Wärme q tritt gleichmäßig über einen Kreis (Fläche a in m²) ein, breitet sich in der Wand
 * (Leitwert k·t in W/K) aus und geht unter dem Bauteil nur nach außen (h1), daneben nach beiden Seiten (h2) weg. Exakte Lösung der
 * Rippengleichung k·t·∇²θ = h·θ − q″: innen q″/h1 + A·I0(m1·r), außen B·K0(m2·r), an der Grenze stetig in Temperatur und Fluss.
 * Ergebnis: Übertemperatur je Watt in der Mitte und im Mittel über den Kreis (K/W).
 */
export function spotResistance(a: number, kt: number, h1: number, h2: number): { peak: number; mean: number } {
  const r = Math.sqrt(a / Math.PI), m1 = Math.sqrt(h1 / kt), m2 = Math.sqrt(h2 / kt), x1 = Math.min(600, m1 * r), x2 = Math.min(600, m2 * r)
  const b1 = bessel(x1), b2 = bessel(x2), D = b1.i0 + m1 * b1.i1 * b2.k0 / (m2 * b2.k1)
  return { peak: (1 - 1 / D) / (h1 * a), mean: (1 - 2 * b1.i1 / x1 / D) / (h1 * a) }
}

// ---------------------------------------------------------------- Knotennetz
/** Lage der Fläche: Außenseite zeigt nach oben, unten oder zur Seite */
export type Tilt = 'up' | 'down' | 'side'
/** Was außen an der Fläche ist: Raumluft, Tisch (mit Luftspalt der Füße in m) oder die Montagewand dahinter */
export type Cover = { kind: 'frei' } | { kind: 'tisch'; gap: number } | { kind: 'wand' }
export interface WallFace { face: CaseFace; /** Flächen innen/außen, mm² */ aIn: number; aOut: number; /** Dicke mm */ t: number; tilt: Tilt; pIn: PlateSize; pOut: PlateSize; cover: Cover }
export interface Gap { face: CaseFace; /** m² */ a: number; /** m */ g: number }
export interface NetPart { ref: string; P: number; /** K/W vom Bauteil zur mittleren Platinentemperatur */ rSelf: number; gaps: Gap[] }
export type Vent = { kind: 'none' } | { kind: 'open'; strips: Strip[] } | { kind: 'fan'; q: number; out: boolean }
/** Platine: einseitige Fläche m², Abmessungen, Abstände zu Deckel und Boden in m; eff = Abgleich mit der Platinenrechnung */
export interface NetBoard { P: number; a: number; plate: PlateSize; upright: boolean; gapTop: number; gapBottom: number; eff: number }
/** Stellschrauben für den Unsicherheitsbereich; ohne Angabe der Rechenwert */
export interface Adjust { conv?: number; eps?: number; k?: number; flow?: number; cover?: 'dicht' | 'frei' }
export interface NetIn {
  ta: number; kEff: number; walls: WallFace[]
  board?: NetBoard; gDome: number
  parts: NetPart[]
  pAir: number; vent: Vent; cd: number
  /** Luftgeschwindigkeit innen (Lüfter), m/s; 0 = frei; Lauflänge der Strömung in mm */
  vIn: number; lFlow: number
  adj?: Adjust
  /** Wärmeübergänge bei festen Temperaturen (10 K Unterschied): dann ist das Netz linear – nur für Prüfungen */
  linear?: boolean
}
export interface NetOut {
  air: number; board: number
  /** je Luftspalt: Wärmestrom q (W) und Temperatur der heißen Stelle an der Wandinnenseite */
  parts: Map<string, { t: number; q: number[]; spot: number[]; r: number[] }>
  wallIn: Record<CaseFace, number>; wallOut: Record<CaseFace, number>; wallQ: Record<CaseFace, number>
  q: number; zn: number; qVent: number; qDirect: number; qDomes: number
}
/** Lage für die freie Konvektion: eine kalte Fläche nach unten verhält sich wie eine warme nach oben (und umgekehrt) */
const faceOf = (tilt: Tilt, hotSideUp: boolean): Face => tilt === 'side' ? 'vertical' : hotSideUp ? 'up' : 'down'
/** Wärmeleitfähigkeit der Tischplatte (Holz, Spanplatte, MDF; Spanne 0,10–0,17 W/(m·K)) – Richtwert */
const K_TABLE = 0.15
/** Rückwand vor der Montagewand gibt 0,5/0,9 der freien Fläche ab (Flächenfaktoren b nach IEC TR 60890, Tab. „effektive Kühlfläche") */
const WALL_FACTOR = 0.5 / 0.9
/** Konvektion einer Fläche der Lage face: kalte Seite cold °C, Unterschied dT, Strömung v (m/s) über L (m) */
function hSurf(face: Face, p: PlateSize, dT: number, cold: number, v: number, L: number): number {
  const n = hNatural(face, face === 'up' ? p.areaPerPerimeter : face === 'down' ? p.short / 2 : p.flow, dT, cold)
  const f = hForced(v, L, cold + dT / 2)
  return f > 0 ? Math.cbrt(n ** 3 + f ** 3) : n
}
export function solveNet(n: NetIn): NetOut {
  const b = n.board && n.board.P >= 0 && n.board.a > 0 ? n.board : undefined, adj = n.adj ?? {}
  const eps = adj.eps ?? EPS, conv = adj.conv ?? 1, k = n.kEff * (adj.k ?? 1), L = Math.max(0.01, n.lFlow * 1e-3)
  const iB = b ? 1 : -1, p0 = b ? 2 : 1, w0 = p0 + n.parts.length, N = w0 + 2 * n.walls.length
  const iP = (j: number) => p0 + j, iWi = (j: number) => w0 + 2 * j, iWo = (j: number) => w0 + 2 * j + 1
  const fi = (f: CaseFace) => n.walls.findIndex(w => w.face === f)
  let T: Float64Array = new Float64Array(N).fill(n.ta + 1)
  const hI = n.walls.map(() => 5), hO = n.walls.map(() => 10)
  let q = 0, zn = 0, mdot = 0
  /** Unterschied und kalte Seite; linear: feste 10 K */
  const pair = (a: number, c: number) => n.linear ? { d: 10, cold: n.ta } : { d: Math.max(0.05, Math.abs(a - c)), cold: Math.min(a, c) }
  const gapG = (g: Gap, tp: number, tw: number) => { const m = n.linear ? n.ta + 10 : (tp + tw) / 2; return g.a * (air(m).k / g.g + hRad(1 / (2 / eps - 1), m, m)) }
  /** Heiße Stelle gegen die mittlere Wandtemperatur: mittlerer und höchster Widerstand, K/W */
  const spot = (g: Gap, j: number) => {
    const w = n.walls[j], r = spotResistance(g.a, k * w.t * 1e-3, hO[j], hO[j] + hI[j]), all = 1 / (hO[j] * w.aOut * 1e-6)
    return { mean: Math.max(0, r.mean - all), peak: Math.max(0, r.peak - all) + w.t * 1e-3 / (2 * k * g.a) }
  }
  const direct = (g: Gap, tp: number) => { const j = fi(g.face), s = spot(g, j), G = 1 / (1 / gapG(g, tp, T[iWi(j)]) + s.mean); return { j, G, peak: s.peak } }
  for (let it = 0; it < 400; it++) {
    const A = Array.from({ length: N }, () => new Float64Array(N)), y = new Float64Array(N)
    const link = (i: number, j: number, g: number) => { if (!(g > 0)) return; A[i][i] += g; A[j][j] += g; A[i][j] -= g; A[j][i] -= g }
    const toAmb = (i: number, g: number) => { if (!(g > 0)) return; A[i][i] += g; y[i] += g * n.ta }
    // Luftwechsel: Massenstrom, der mit Innentemperatur geht und mit Umgebungstemperatur kommt
    const ti = Math.max(n.linear ? n.ta + 10 : T[0], n.ta + 0.01)
    if (n.vent.kind === 'open') { const e = ventExchange(n.vent.strips, ti, n.ta, n.cd); q = e.q * (adj.flow ?? 1); zn = e.zn; mdot = q * RHO_AIR(n.ta) }
    else if (n.vent.kind === 'fan') { q = n.vent.q * (adj.flow ?? 1); mdot = q * RHO_AIR(n.vent.out && !n.linear ? T[0] : n.ta) }
    toAmb(0, mdot * CP_AIR)
    y[0] += n.pAir
    // Wände
    n.walls.forEach((w, j) => {
      const twi = T[iWi(j)], two = T[iWo(j)], inn = pair(T[0], twi), out = pair(two, n.ta), kA = k * (w.aIn + w.aOut) / 2 * 1e-6 / (w.t * 1e-3)
      // innen: am Deckel liegt die Luft unter der Wand – ist sie wärmer, steigt sie an die Fläche („warme Seite oben")
      hI[j] = conv * hSurf(faceOf(w.tilt, (w.tilt === 'up') === (n.linear || T[0] >= twi)), w.pIn, inn.d, inn.cold, n.vIn, L)
      const free = conv * hSurf(faceOf(w.tilt, (w.tilt === 'up') === (n.linear || two >= n.ta)), w.pOut, out.d, out.cold, 0, L) + hRad(eps, n.linear ? n.ta + 5 : two, n.ta)
      const c = adj.cover === 'frei' ? 'frei' : w.cover.kind
      hO[j] = c === 'frei' ? free : adj.cover === 'dicht' ? 0.02 : w.cover.kind === 'tisch'
        ? 1 / (1 / (air(two).k / w.cover.gap + hRad(1 / (1 / eps + 1 / 0.9 - 1), two, n.ta)) + Math.PI * Math.sqrt(w.aOut * 1e-6 / Math.PI) / (4 * K_TABLE))   // Kreisscheibe auf Halbraum: R = 1/(4·k·r)
        : WALL_FACTOR * free
      link(0, iWi(j), hI[j] * w.aIn * 1e-6)
      link(iWi(j), iWo(j), kA)
      toAmb(iWo(j), hO[j] * w.aOut * 1e-6)
    })
    // Platine: Konvektion an die Innenluft, Strahlung an Deckel und Boden; ist der Spalt so eng, dass reine Leitung mehr trägt
    // als der Weg über die Luft, zählt die Leitung (der Rest geht direkt an die Wand)
    if (b) {
      y[iB] += b.P
      for (const [f, gap, up] of [['top', b.gapTop, true], ['bottom', b.gapBottom, false]] as const) {
        const j = fi(f), w = n.walls[j], x = pair(T[iB], T[0]), tw = T[iWi(j)]
        const h = conv * hSurf(b.upright ? 'vertical' : up === (n.linear || T[iB] >= T[0]) ? 'up' : 'down', b.plate, x.d, x.cold, n.vIn, b.plate.flow) * b.eff
        const series = 1 / (1 / h + b.a / (hI[j] * w.aIn * 1e-6)), cond = air(n.linear ? n.ta : (T[iB] + tw) / 2).k / Math.max(3e-4, gap)
        const e = 1 / (1 / eps + Math.min(1, b.a / (w.aIn * 1e-6)) * (1 / eps - 1))
        link(iB, 0, h * b.a)
        link(iB, iWi(j), b.a * (hRad(e, n.linear ? n.ta + 10 : T[iB], n.linear ? n.ta : tw) * b.eff + Math.max(0, cond - series)) + (up ? 0 : n.gDome))
      }
    }
    // Bauteile dicht an der Wand
    n.parts.forEach((p, j) => {
      y[iP(j)] += p.P
      link(iP(j), b ? iB : 0, 1 / p.rSelf)
      for (const g of p.gaps) { const d = direct(g, T[iP(j)]); link(iP(j), iWi(d.j), d.G) }
    })
    const x = gauss(A, y)
    let d = 0
    for (let i = 0; i < N; i++) { const v = it < 3 || n.linear ? x[i] : 0.5 * T[i] + 0.5 * x[i]; d = Math.max(d, Math.abs(v - T[i])); x[i] = v }
    T = x
    if (it > 3 && d < 1e-5) break
  }
  const wallIn = {} as Record<CaseFace, number>, wallOut = {} as Record<CaseFace, number>, wallQ = {} as Record<CaseFace, number>
  n.walls.forEach((w, j) => { wallIn[w.face] = T[iWi(j)]; wallOut[w.face] = T[iWo(j)]; wallQ[w.face] = hO[j] * w.aOut * 1e-6 * (T[iWo(j)] - n.ta) })
  const parts: NetOut['parts'] = new Map()
  let qDirect = 0
  n.parts.forEach((p, j) => {
    const t = T[iP(j)], ds = p.gaps.map(g => direct(g, t)), qs = ds.map(d => d.G * (t - T[iWi(d.j)]))
    qDirect += qs.reduce((a, c) => a + c, 0)
    parts.set(p.ref, { t, q: qs, spot: ds.map((d, i) => Math.max(T[iWi(d.j)], (T[iWi(d.j)] + T[iWo(d.j)]) / 2 + qs[i] * d.peak)), r: p.gaps.map(g => Math.sqrt(g.a / Math.PI) + Math.sqrt(k * n.walls[fi(g.face)].t * 1e-3 / (hO[fi(g.face)] + hI[fi(g.face)]))) })
  })
  return { air: T[0], board: b ? T[iB] : T[0], parts, wallIn, wallOut, wallQ, q, zn, qVent: mdot * CP_AIR * (T[0] - n.ta), qDirect, qDomes: b ? n.gDome * (T[iB] - T[iWi(fi('bottom'))]) : 0 }
}
function gauss(A: Float64Array[], b: Float64Array): Float64Array {
  const n = b.length
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r
    if (p !== c) { [A[p], A[c]] = [A[c], A[p]]; [b[p], b[c]] = [b[c], b[p]] }
    const piv = A[c][c] || 1e-12
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / piv
      if (!f) continue
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k]
      b[r] -= f * b[c]
    }
  }
  const x = new Float64Array(n)
  for (let r = n - 1; r >= 0; r--) { let s = b[r]; for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k]; x[r] = s / (A[r][r] || 1e-12) }
  return x
}
/** Quader als Wandflächen (mm), z. B. für Vergleiche mit gemessenen Gehäusen: w × d × h, h senkrecht; Rückseite an der Wand oder frei */
export function boxWalls(w: number, d: number, h: number, t: number, cover: Partial<Record<CaseFace, Cover>> = {}): WallFace[] {
  const m = 1e-3, sz = (a: number, b: number, v: number): PlateSize => ({ areaPerPerimeter: a * b / (2 * (a + b)) * m, short: Math.min(a, b) * m, flow: v * m })
  const f = (face: CaseFace, a: number, b: number, tilt: Tilt, v: number): WallFace => ({ face, aIn: (a - 2 * t) * (b - 2 * t), aOut: a * b, t, tilt, pIn: sz(a - 2 * t, b - 2 * t, v), pOut: sz(a, b, v), cover: cover[face] ?? { kind: 'frei' } })
  return [f('top', w, d, 'up', d), f('bottom', w, d, 'down', d), f('front', w, h, 'side', h), f('back', w, h, 'side', h), f('left', d, h, 'side', h), f('right', d, h, 'side', h)]
}
