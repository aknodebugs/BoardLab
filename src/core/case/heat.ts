// Wärme im Gehäuse: einfaches Knoten-/Widerstandsmodell (kein CFD), jede Zahl mit Herkunft.
//
//   Bauteile ─► Platine ─(Konvektion)─► Innenluft ─(Konvektion innen)─► Wand innen ─(Leitung)─► Wand außen ─(Konvektion + Strahlung)─► Umgebung
//                  │ └─(Strahlung)──────────────────────────────────────► Deckel/Boden innen
//                  └─(Dome, Leitung im Kunststoff)──────────────────────► Boden innen
//   Bauteil mit kleinem Luftspalt zu Deckel/Boden/Wand ─(Spalt: Leitung + Strahlung)─► Wand innen
//   Innenluft ─(Luftwechsel durch Schlitze: Kamineffekt, oder Lüfter: Arbeitspunkt)─► Umgebung
//
// Die Platine selbst rechnet die vorhandene Platinen-Thermik (thermal/solver.ts) mit der Innenluft als Umgebung.
// Weil deren Anstieg über der Umgebung fast nicht von der absoluten Temperatur abhängt, rechnet sie einmal je Kühlart
// (frei / Lüfter) mit 25 °C und wird dann um die Innenluft verschoben. Alle Formeln und Annahmen stehen in ASSUMPTIONS
// bzw. im Ergebnis (assumptions), damit die Oberfläche sie zeigen kann.
import type { Board } from '../model'
import { simulateThermal, defaultThermalSettings, type PartPower, type ThermalResult } from '../thermal/solver'
import type { CaseFace, CaseFan, CaseHeat, CaseMaterial, CaseSettings, CaseVent, FanSize, FanSpeed } from './types'
import { FACE_LABEL, normalizeHeat } from './types'
import { fanBodyBox } from './tables'
import type { DomeInfo, FaceFrame } from './build'
import type { Levels, PartBox } from './derive'

// ---------------------------------------------------------------- Konstanten (mit Quelle)
export const SIGMA = 5.670374e-8          // W/(m²K⁴), Stefan-Boltzmann-Konstante (CODATA 2018)
export const GRAV = 9.81                   // m/s²
export const CP_AIR = 1006                 // J/(kg·K), Luft bei 25 °C (VDI-Wärmeatlas, Stoffwerte trockener Luft)
export const K_AIR = 0.026                 // W/(m·K), Luft bei 25 °C (VDI-Wärmeatlas: 0,0262)
const R_AIR = 287.05, P0 = 101325          // J/(kg·K), Pa – ideales Gas, Normdruck
export const RHO_AIR = (tC: number) => P0 / (R_AIR * (tC + 273.15))
/** Emissionsgrad der Kunststoffoberfläche und der Platine (Lötstopplack) – Annahme, übliche Spanne 0,85–0,95 */
export const EPS = 0.9
/** Bezugsumgebung der Platinenrechnung (wird danach auf die Innenluft verschoben) */
const REF = 25
/** Faktor auf die freie Konvektion der Platine in eingeschlossener Luft (wie im Schritt Thermik mit Gehäuse) – Schätzung */
const CONV_INSIDE = 0.7
/** Bauteile mit höchstens diesem Luftspalt bekommen einen direkten Wärmeweg zur Wand (mm) – Annahme */
const GAP_MAX = 5
/** Schlitz 1,6 × 14 mm (Standardreihe) – für Flächenangaben in Schlitzen */
const SLOT_AREA = 1.6 * 14 - (4 - Math.PI) * 0.8 * 0.8

// ---------------------------------------------------------------- Materialien
export interface MaterialHeat {
  id: CaseMaterial
  /** Wärmeleitfähigkeit W/(m·K) bei 100 % Füllung */
  k: number; kSrc: string; kEstimate?: boolean
  /** Glasübergang (DSC) und Formbeständigkeit HDT (ISO 75, 0,45 MPa), °C */
  tg?: number; hdt?: number; tSrc: string
}
export const CASE_MATERIALS: Record<CaseMaterial, MaterialHeat> = {
  PLA: { id: 'PLA', k: 0.18, kSrc: 'Tychanicz-Kwiecień u. a., Materials 18 (2025) 3950, gedruckt, 100 % Füllung, 22 °C: 0,182 W/(m·K)', tg: 61, hdt: 60, tSrc: 'Polymaker PolyLite PLA, Datenblatt V5.4: Tg 61 °C (DSC 10 K/min), HDT 60 °C (ISO 75, 0,45 MPa)' },
  PETG: { id: 'PETG', k: 0.20, kSrc: 'Tychanicz-Kwiecień u. a., Materials 18 (2025) 3950, gedruckt, 100 % Füllung, 22 °C: 0,198 W/(m·K)', tg: 81, hdt: 68, tSrc: 'Tg 81 °C: Polymaker PolyLite PETG, Datenblatt V5.4; HDT 68 °C (ISO 75, 0,45 MPa): Prusament PETG, Datenblatt (PolyLite PETG: 78 °C – der niedrigere Wert gilt)' },
  ABS: { id: 'ABS', k: 0.17, kSrc: 'Tychanicz-Kwiecień u. a., Materials 18 (2025) 3950, gedruckt, 100 % Füllung, 22 °C: 0,172 W/(m·K)', tg: 101, hdt: 100, tSrc: 'Polymaker PolyLite ABS, Datenblatt V5.4/V5.6: Tg 101 °C (DSC), HDT 100 °C (ISO 75, 0,45 MPa)' },
  ASA: { id: 'ASA', k: 0.17, kEstimate: true, kSrc: 'Schätzung: wie ABS (verwandtes Styrol-Copolymer) – kein gemessener Wert gefunden', tg: 98, hdt: 103, tSrc: 'Polymaker PolyLite ASA, Datenblatt V5.1: Tg 97,8 °C (DSC), HDT 102,6 °C (ISO 75, 0,45 MPa)' },
  PC: { id: 'PC', k: 0.20, kSrc: 'Covestro Makrolon 2405, Datenblatt: 0,20 W/(m·K) (ISO 8302, Spritzguss)', hdt: 111, tSrc: 'Polymaker PolyLite PC, Datenblatt V5.4: HDT 111 °C (ISO 75, 0,45 MPa), Vicat 120 °C; Tg nicht angegeben' },
}
/** Temperatur, ab der das Material weich wird: kleinerer Wert aus Glasübergang und HDT (0,45 MPa) */
export const softenOf = (m: MaterialHeat) => Math.min(m.tg ?? Infinity, m.hdt ?? Infinity)

// ---------------------------------------------------------------- Lüfter
export interface FanCurve { qMax: number; pMax: number; pel: number; rpm?: number; src: string; estimate: boolean }
const CFM = 1.699, MMH2O = 9.80665, INH2O = 249.09
/** Je Baugröße ein belegter Lüfter (Datenblatt bzw. Händlerangabe) und seine Drehzahlklasse */
export const FAN_ANCHOR: Record<FanSize, { q: number; p: number; pel: number; pelEstimate?: boolean; rpm?: number; cls: FanSpeed; src: string }> = {
  25: { q: 3.5 * CFM, p: 0.25 * INH2O, pel: 0.53, rpm: 13000, cls: 'normal', src: 'Sunon MF25100V1-1000U-A99 (5 V): 3,5 CFM, 0,25 inH₂O, 0,53 W, 13 000 min⁻¹ (Händlerangabe DigiKey/Future)' },
  30: { q: 4.6 * CFM, p: 34.9, pel: 0.5, pelEstimate: true, cls: 'normal', src: 'Sunon MF30101V2-1000U-G99 (12 V): 4,6 CFM, 0,140 inH₂O = 34,9 Pa (Händlerangabe DigiKey); Leistung 0,5 W geschätzt' },
  40: { q: 8.2, p: 1.78 * MMH2O, pel: 0.22, rpm: 4500, cls: 'low', src: 'Noctua NF-A4x10 5V, Datenblatt: 8,2 m³/h, 1,78 mmH₂O, 0,22 W, 4500 min⁻¹' },
  50: { q: 11.0 * CFM, p: 27.4, pel: 0.6, cls: 'normal', src: 'Sunon MF50101V2-1000U-A99 (12 V): 11,0 CFM, 0,110 inH₂O = 27,4 Pa, 0,6 W (Händlerangabe DigiKey)' },
  60: { q: 29.2, p: 2.18 * MMH2O, pel: 0.935, rpm: 3000, cls: 'low', src: 'Noctua NF-A6x25 5V, Datenblatt: 29,2 m³/h, 2,18 mmH₂O, 0,935 W typ., 3000 min⁻¹' },
}
/** Drehzahl der Klassen relativ zu „normal" – Schätzung */
export const SPEED_FACTOR: Record<FanSpeed, number> = { low: 0.7, normal: 1, high: 1.35 }
export const SPEED_LABEL: Record<FanSpeed, string> = { low: 'leise', normal: 'normal', high: 'schnell' }
/** Kennlinie eines Lüfters: eigene Datenblattwerte oder aus der Tabelle; andere Drehzahlklasse über die
 *  Lüfter-Ähnlichkeitsgesetze (Volumenstrom ~ n, Druck ~ n², Leistung ~ n³). Die Spannung ändert die Kennlinie nicht. */
export function fanCurve(f: Pick<CaseFan, 'size' | 'speed' | 'own'>): FanCurve {
  const a = FAN_ANCHOR[f.size] ?? FAN_ANCHOR[30]
  if (f.own && f.own.q > 0 && f.own.p > 0) return { qMax: f.own.q, pMax: f.own.p, pel: f.own.pel ?? a.pel, src: `eigene Datenblattwerte${f.own.pel === undefined ? `; Leistung ${de(a.pel, 2)} W aus der Tabelle` : ''}`, estimate: false }
  const sp = f.speed ?? 'normal', r = SPEED_FACTOR[sp] / SPEED_FACTOR[a.cls]
  if (Math.abs(r - 1) < 1e-9) return { qMax: a.q, pMax: a.p, pel: a.pel, rpm: a.rpm, src: a.src, estimate: !!a.pelEstimate }
  return { qMax: a.q * r, pMax: a.p * r * r, pel: a.pel * r ** 3, rpm: a.rpm ? Math.round(a.rpm * r) : undefined, estimate: true,
    src: `Schätzung: ${a.src.split(':')[0]} (Klasse „${SPEED_LABEL[a.cls]}") auf „${SPEED_LABEL[sp]}" umgerechnet (Faktor ${de(r, 2)} auf die Drehzahl; Volumenstrom ~ n, Druck ~ n², Leistung ~ n³)` }
}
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

// ---------------------------------------------------------------- Kamineffekt
/** Volumenstrom (m³/s) durch Zu- und Abluftöffnung mit Höhenunterschied H (m): Q = Cd·A*·√(2·g·H·ΔT/Ti),
 *  A* = (1/A_ein² + 1/A_aus²)^−½ (ASHRAE Handbook Fundamentals, Kap. „Ventilation and Infiltration", Auftrieb/stack effect). */
export function chimneyFlow(aIn: number, aOut: number, H: number, ti: number, ta: number, cd: number): number {
  if (!(aIn > 0) || !(aOut > 0) || !(H > 0) || !(ti > ta)) return 0
  const aStar = 1 / Math.sqrt(1 / (aIn * aIn) + 1 / (aOut * aOut))
  return cd * aStar * Math.sqrt(2 * GRAV * H * (ti - ta) / (ti + 273.15))
}
/** Öffnungen nur auf einer Höhe (Austausch in beide Richtungen durch dieselbe Öffnung): Q = Cd·A/3·√(g·h·ΔT/Ti),
 *  h = senkrechte Ausdehnung (CIBSE AM10, einseitige Lüftung) – grob */
export function singleFlow(a: number, h: number, ti: number, ta: number, cd: number): number {
  if (!(a > 0) || !(h > 0) || !(ti > ta)) return 0
  return cd * a / 3 * Math.sqrt(GRAV * h * (ti - ta) / (ti + 273.15))
}

// ---------------------------------------------------------------- Geometrie
export interface CaseGeo {
  size: { w: number; d: number; h: number }
  bounds: { min: [number, number, number]; max: [number, number, number] }
  faces: Record<CaseFace, FaceFrame>
  levels: Levels
  domes: DomeInfo[]
  boxes: PartBox[]
  ventSuggest: CaseVent[]
}
export interface VentOpening { id: string; face: CaseFace; area: number; z: number; dz: number; c: [number, number, number] }
const at = (f: FaceFrame, u: number, v: number): [number, number, number] => [0, 1, 2].map(i => f.o[i] + u * f.u[i] + v * f.v[i]) as [number, number, number]
/** Schlitzreihen → Öffnungen mit Fläche (mm², Schlitze mit runden Enden), Höhe der Mitte und senkrechter Ausdehnung (mm) */
export function ventOpenings(vents: CaseVent[], faces: Record<CaseFace, FaceFrame>): VentOpening[] {
  return vents.filter(v => v.n >= 1 && v.w > 0 && v.l > v.w).map(v => {
    const slot = v.w * v.l - (4 - Math.PI) * (v.w / 2) ** 2
    const side = v.face !== 'top' && v.face !== 'bottom'
    const dz = !side ? 0 : v.along === 'u' ? (v.n - 1) * v.pitch + v.w : v.l
    const c = at(faces[v.face], v.u, v.v)
    return { id: v.id, face: v.face, area: v.n * slot, z: c[2], dz, c }
  })
}
const fanArea = (size: number) => Math.PI * ((size / 2 - 1) ** 2 - (size * 0.18) ** 2)   // Ring ohne Nabe (Nabe ≈ 36 % des Durchmessers, Schätzung)

// ---------------------------------------------------------------- Ein- und Ausgaben
export interface HeatPart { ref: string; power: number; rb?: number; ra?: number; tMax?: number; tMaxSrc?: string }
export interface HeatOpts { maxCells?: number; linear?: boolean }
export type VariantKey = 'closed' | 'vents' | 'fan'
export interface FlowInfo {
  kind: 'none' | 'chimney' | 'single' | 'fan'
  /** Volumenstrom m³/h */
  q: number
  aIn: number; aOut: number; H: number
  fan?: FanCurve & { dp: number; size: FanSize; face: CaseFace; dir: 'out' | 'in'; volt: number }
}
export interface VariantResult {
  key: VariantKey; label: string; current: boolean; suggested: boolean; note: string
  air: number; boardMax: number
  hottest?: { ref: string; t: number; tMax: number }
  wallMax: { face: CaseFace; t: number; what: string }
  flow: FlowInfo
}
export interface PartTemp { ref: string; power: number; t: number; tMax: number; tMaxSrc: string; direct?: { face: CaseFace; gap: number; q: number } }
export interface HeatSpot { x: number; y: number; z: number; r: number; t: number; what: string }
export interface HeatCheck { level: 'ok' | 'warn' | 'error'; title: string; detail: string }
export interface CaseHeatResult {
  ambient: number; material: MaterialHeat; soften: number; reserve: number; target: number; kEff: number
  load: CaseHeat['load']
  totalPower: number
  variants: VariantResult[]
  current: VariantKey
  /** Einzelheiten zur aktuellen Ausführung */
  air: number
  parts: PartTemp[]
  faces: Record<CaseFace, { in: number; out: number; q: number }>
  spots: HeatSpot[]
  paths: { vent: number; walls: number; direct: number; domes: number }
  board?: { nx: number; ny: number; dx: number; ox: number; oy: number; inside: Uint8Array; field: Float32Array; max: number; mean: number }
  scale: { lo: number; hi: number }
  sentence: string
  checks: HeatCheck[]
  suggestions: string[]
  assumptions: string[]
  /** fehlende Werte, nach denen die Oberfläche fragt */
  missing: { kind: 'power' | 'typical'; refs: string[]; text: string }[]
  /** Lüfter-Vorschlag (wenn kein Lüfter eingeschaltet ist): Lage innen frei von Platine und Bauteilen, sonst außen */
  fanSuggestion?: CaseFan
  ms: number
}

const de = (v: number, d = 1) => v.toLocaleString('de-DE', { minimumFractionDigits: 0, maximumFractionDigits: d })
const FACES: CaseFace[] = ['top', 'bottom', 'front', 'back', 'left', 'right']

// ---------------------------------------------------------------- Platine
interface BoardSolve {
  res?: ThermalResult
  /** mittlerer und höchster Anstieg der Platine über der Bezugsluft, K */
  dMean: number; dMax: number
  rise: Map<string, number>
  fRad: number
  P: number
}
function solveBoard(board: Board, parts: PartPower[], forced: number, maxCells: number): BoardSolve {
  const P = parts.reduce((a, p) => a + p.power, 0)
  if (!(P > 0)) return { dMean: 0, dMax: 0, rise: new Map(), fRad: 0.5, P: 0 }
  const res = simulateThermal(board, parts, {
    ...defaultThermalSettings, ambient: REF, cooling: forced > 0 ? 'forced' : 'natural', airSpeed: Math.max(0.05, forced),
    orientation: 'horizontal', enclosure: false, emissivity: EPS, duration: 1, frames: 1, maxCells, convScale: forced > 0 ? 1 : CONV_INSIDE
  })
  let s = 0, n = 0, mx = 0
  for (let i = 0; i < res.steady.length; i++) if (res.inside[i]) { const d = res.steady[i] - REF; s += d; n++; if (d > mx) mx = d }
  const dMean = n ? s / n : 0
  // Anteil der Strahlung an der Wärmeabgabe der Platine (gleiche Beziehungen wie der Platinen-Löser)
  const L = Math.max(0.01, Math.min(board.bbox.maxX - board.bbox.minX, board.bbox.maxY - board.bbox.minY) * 1e-3)
  const nat = (1.32 + 0.59) / 2 * Math.pow(Math.max(0.5, dMean) / L, 0.25)
  const hc = forced > 0 ? Math.max(nat, 3.86 * Math.sqrt(forced / L)) : nat * CONV_INSIDE
  const T = REF + dMean + 273.15, Ta = REF + 273.15
  const hr = EPS * SIGMA * (T * T + Ta * Ta) * (T + Ta)
  return { res, dMean, dMax: mx, rise: new Map(res.parts.map(p => [p.ref, p.steadyJunction - REF])), fRad: hr / (hr + hc), P }
}

// ---------------------------------------------------------------- Knotennetz
interface Gap { face: CaseFace; a: number; g: number }
interface NetPart { ref: string; P: number; rSelf: number; gaps: Gap[] }
type Vent = { kind: 'none' } |{ kind: 'chimney'; aIn: number; aOut: number; H: number } | { kind: 'single'; a: number; h: number } | { kind: 'fan'; q: number }
interface WallFace { face: CaseFace; aIn: number; aOut: number; t: number; lIn: number; lOut: number }
interface NetIn {
  ta: number; kEff: number; walls: WallFace[]
  pBoard: number; gBoard: number; fRad: number; gDome: number
  parts: NetPart[]
  pAir: number; vent: Vent; cd: number
  /** Luftgeschwindigkeit innen (Lüfter), m/s; 0 = frei; Lauflänge der Strömung in mm */
  vIn: number; lFlow: number
  linear?: boolean
}
interface NetOut {
  air: number; board: number; parts: Map<string, { t: number; q: number[] }>
  wallIn: Record<CaseFace, number>; wallOut: Record<CaseFace, number>; wallQ: Record<CaseFace, number>
  q: number; qVent: number; qDirect: number; qDomes: number
}
/** Koeffizient C der vereinfachten Beziehung h = C·(ΔT/L)^¼ für Luft (Holman, Heat Transfer, vereinfachte Gleichungen
 *  für Luft bei Atmosphärendruck, laminar): senkrechte Platte 1,42; waagrecht, warme Seite oben 1,32; warme Seite unten 0,59 */
function cNat(face: CaseFace, hotBelow: boolean): number {
  if (face === 'top' || face === 'bottom') return hotBelow ? 1.32 : 0.59
  return 1.42
}
/** Erzwungene Konvektion, laminare Plattenströmung: h = 3,86·√(v/L), v in m/s, Lauflänge lMm in mm (wird in m umgerechnet) */
export function forcedH(v: number, lMm: number): number {
  return v > 0 ? 3.86 * Math.sqrt(v / Math.max(0.01, lMm * 1e-3)) : 0
}
function solveNet(n: NetIn): NetOut {
  const hasBoard = n.pBoard > 0 && n.gBoard > 0
  const iB = hasBoard ? 1 : -1, p0 = hasBoard ? 2 : 1
  const iP = (j: number) => p0 + j, w0 = p0 + n.parts.length
  const iWi = (k: number) => w0 + 2 * k, iWo = (k: number) => w0 + 2 * k + 1
  const N = w0 + 2 * n.walls.length
  const fi = (f: CaseFace) => n.walls.findIndex(w => w.face === f)
  let T: Float64Array = new Float64Array(N).fill(n.ta + 1)
  const taK = n.ta + 273.15
  let q = 0
  const out = (): NetOut => {
    const wallIn = {} as Record<CaseFace, number>, wallOut = {} as Record<CaseFace, number>, wallQ = {} as Record<CaseFace, number>
    n.walls.forEach((w, k) => { wallIn[w.face] = T[iWi(k)]; wallOut[w.face] = T[iWo(k)]; wallQ[w.face] = n.kEff * (w.aIn + w.aOut) / 2 * 1e-6 / (w.t * 1e-3) * (T[iWi(k)] - T[iWo(k)]) })
    const parts = new Map<string, { t: number; q: number[] }>()
    let qDirect = 0
    n.parts.forEach((p, j) => { const qs = p.gaps.map(g => gapG(g, T[iP(j)], T[iWi(fi(g.face))]) * (T[iP(j)] - T[iWi(fi(g.face))])); qDirect += qs.reduce((a, b) => a + b, 0); parts.set(p.ref, { t: T[iP(j)], q: qs }) })
    const qDomes = hasBoard ? n.gDome * (T[iB] - T[iWi(fi('bottom'))]) : 0
    return { air: T[0], board: hasBoard ? T[iB] : T[0], parts, wallIn, wallOut, wallQ, q, qVent: RHO_AIR(n.ta) * CP_AIR * q * (T[0] - n.ta), qDirect, qDomes }
  }
  const gapG = (g: Gap, tp: number, tw: number) => {
    const tm = (n.linear ? n.ta + 10 : (tp + tw) / 2) + 273.15, eEff = 1 / (2 / EPS - 1)
    return g.a * (K_AIR / g.g + 4 * eEff * SIGMA * tm ** 3)
  }
  for (let it = 0; it < 400; it++) {
    const A = Array.from({ length: N }, () => new Float64Array(N)), b = new Float64Array(N)
    const link = (i: number, j: number, g: number) => { if (!(g > 0)) return; A[i][i] += g; A[j][j] += g; A[i][j] -= g; A[j][i] -= g }
    const toAmb = (i: number, g: number) => { if (!(g > 0)) return; A[i][i] += g; b[i] += g * n.ta }
    // Luftwechsel
    const ti = n.linear ? n.ta + 10 : T[0]
    const rhoIn = RHO_AIR(n.ta)
    q = n.vent.kind === 'fan' ? n.vent.q
      : n.vent.kind === 'chimney' ? chimneyFlow(n.vent.aIn, n.vent.aOut, n.vent.H, Math.max(ti, n.ta + 0.01), n.ta, n.cd)
        : n.vent.kind === 'single' ? singleFlow(n.vent.a, n.vent.h, Math.max(ti, n.ta + 0.01), n.ta, n.cd) : 0
    toAmb(0, rhoIn * CP_AIR * q)
    b[0] += n.pAir
    // Platine
    if (hasBoard) {
      b[iB] += n.pBoard
      link(iB, 0, n.gBoard * (1 - n.fRad))
      const top = fi('top'), bot = fi('bottom')
      link(iB, iWi(top), n.gBoard * n.fRad / 2)
      link(iB, iWi(bot), n.gBoard * n.fRad / 2 + n.gDome)
    }
    // Bauteile mit direktem Weg
    n.parts.forEach((p, j) => {
      b[iP(j)] += p.P
      link(iP(j), 0, 1 / p.rSelf)
      for (const g of p.gaps) { const k = fi(g.face); link(iP(j), iWi(k), gapG(g, T[iP(j)], T[iWi(k)])) }
    })
    // Wände
    const hForced = forcedH(n.vIn, n.lFlow)
    n.walls.forEach((w, k) => {
      const twi = T[iWi(k)], two = T[iWo(k)]
      const dIn = n.linear ? 10 : Math.max(0.1, Math.abs(T[0] - twi)), dOut = n.linear ? 10 : Math.max(0.1, Math.abs(two - n.ta))
      // innen: Luft wärmer als die Wand → am Deckel „warme Seite unten" wie eine von unten beheizte Platte (C = 1,32)
      const hIn = Math.max(cNat(w.face === 'top' ? 'top' : w.face === 'bottom' ? 'bottom' : w.face, w.face === 'top' ? T[0] >= twi : T[0] < twi) * Math.pow(dIn / (w.lIn * 1e-3), 0.25), hForced)
      const hOutC = cNat(w.face, w.face === 'top' ? two >= n.ta : two < n.ta) * Math.pow(dOut / (w.lOut * 1e-3), 0.25)
      const tsK = (n.linear ? n.ta + 5 : two) + 273.15
      const hR = EPS * SIGMA * (tsK * tsK + taK * taK) * (tsK + taK)
      link(0, iWi(k), hIn * w.aIn * 1e-6)
      link(iWi(k), iWo(k), n.kEff * (w.aIn + w.aOut) / 2 * 1e-6 / (w.t * 1e-3))
      toAmb(iWo(k), (hOutC + hR) * w.aOut * 1e-6)
    })
    const x = gauss(A, b)
    let d = 0
    for (let i = 0; i < N; i++) { const v = it < 3 ? x[i] : 0.5 * T[i] + 0.5 * x[i]; d = Math.max(d, Math.abs(v - T[i])); x[i] = v }
    T = x
    if (n.linear || (it > 3 && d < 1e-5)) break
  }
  return out()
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

// ---------------------------------------------------------------- Hauptrechnung
/** Rechnet Innenluft, Bauteile, Platine und Wände für die aktuelle Ausführung und den Vergleich
 *  geschlossen / mit Schlitzen / mit Lüfter. parts: Leistung je Bauteil (Volllast, aus der Thermik). */
export function caseHeat(board: Board, s: CaseSettings, geo: CaseGeo, partsIn: HeatPart[], opts: HeatOpts = {}): CaseHeatResult {
  const t0 = Date.now()
  const h = normalizeHeat(s.heat)
  const mat = CASE_MATERIALS[s.material] ?? CASE_MATERIALS.PETG
  const soften = softenOf(mat)
  const kEff = K_AIR + (mat.k - K_AIR) * h.infill / 100
  const ta = h.ambient, target = h.target ?? ta + 15
  const L = geo.levels, T = L.T
  const missing: CaseHeatResult['missing'] = []
  const assumptions: string[] = []

  // ---------- Leistungen je Betriebsfall
  const withPower = partsIn.filter(p => p.power > 0)
  const noTyp: string[] = []
  const parts: HeatPart[] = withPower.map(p => {
    if (h.load !== 'typical') return p
    const v = h.typical[p.ref]
    if (v === undefined) { noTyp.push(p.ref); return p }
    return { ...p, power: v }
  }).filter(p => p.power > 0)
  if (!withPower.length) missing.push({ kind: 'power', refs: [], text: 'Es sind keine Verlustleistungen eingetragen. Bitte für die warmen Bauteile (Regler, Transistoren, Widerstände mit Last) die Leistung in W angeben – hier oder im Schritt Thermik.' })
  if (noTyp.length) missing.push({ kind: 'typical', refs: noTyp, text: `Für den typischen Betrieb fehlt die Leistung von ${noTyp.join(', ')} – bis dahin mit Volllast gerechnet.` })
  const P = parts.reduce((a, p) => a + p.power, 0)

  // ---------- Geometrie
  const { w, d: dd } = geo.size
  const wi = w - 2 * s.wall, di = dd - 2 * s.wall, hi = L.lidInner - L.floorTop, ho = geo.size.h
  const rC = Math.min(s.cornerR, w / 2, dd / 2)
  const thick = (f: CaseFace) => f === 'top' ? s.top : f === 'bottom' ? s.floor : s.wall
  const baseWalls: Record<CaseFace, { aIn: number; aOut: number; lIn: number; lOut: number }> = {
    top: { aIn: wi * di, aOut: w * dd - (4 - Math.PI) * rC * rC, lIn: Math.min(wi, di), lOut: Math.min(w, dd) },
    bottom: { aIn: wi * di, aOut: w * dd - (4 - Math.PI) * rC * rC, lIn: Math.min(wi, di), lOut: Math.min(w, dd) },
    front: { aIn: wi * hi, aOut: w * ho, lIn: hi, lOut: ho }, back: { aIn: wi * hi, aOut: w * ho, lIn: hi, lOut: ho },
    left: { aIn: di * hi, aOut: dd * ho, lIn: hi, lOut: ho }, right: { aIn: di * hi, aOut: dd * ho, lIn: hi, lOut: ho },
  }
  const wallsFor = (open: VentOpening[], fan?: CaseFan): WallFace[] => FACES.map(f => {
    const cut = open.filter(o => o.face === f).reduce((a, o) => a + o.area, 0) + (fan && fan.face === f ? Math.PI * (fan.size / 2 - 1) ** 2 : 0)
    const b = baseWalls[f], k = (a: number) => Math.max(0.2 * a, a - cut)
    return { face: f, aIn: k(b.aIn), aOut: k(b.aOut), t: thick(f), lIn: b.lIn, lOut: b.lOut }
  })

  // Dome: Leitung durch den Kunststoffring vom Platinenauflager zum Boden
  const gDome = geo.domes.reduce((a, dm) => {
    const len = Math.max(0.5, dm.z1 - dm.z0) * 1e-3, ring = Math.PI * (dm.r ** 2 - (dm.hole / 2) ** 2) * 1e-6
    return a + kEff * Math.max(0, ring) / len
  }, 0)

  // Direkter Weg: Luftspalt Bauteil → Deckel, Boden oder Seitenwand
  const inner = { x0: geo.bounds.min[0] + s.wall, x1: geo.bounds.max[0] - s.wall, y0: geo.bounds.min[1] + s.wall, y1: geo.bounds.max[1] - s.wall }
  const boxOf = new Map(geo.boxes.map(b => [b.ref, b]))
  const gapsOf = (ref: string): Gap[] => {
    const b = boxOf.get(ref)
    if (!b) return []
    const cs = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => { const a = b.rot * Math.PI / 180; const x = sx * b.hl, y = sy * b.hw; return { x: b.c.x + x * Math.cos(a) - y * Math.sin(a), y: b.c.y + x * Math.sin(a) + y * Math.cos(a) } })
    const x0 = Math.min(...cs.map(p => p.x)), x1 = Math.max(...cs.map(p => p.x)), y0 = Math.min(...cs.map(p => p.y)), y1 = Math.max(...cs.map(p => p.y))
    const top = 4 * b.hl * b.hw, hgt = b.z1 - b.z0
    const out: Gap[] = []
    const add = (face: CaseFace, g: number, a: number) => { if (g <= GAP_MAX && a > 0) out.push({ face, g: Math.max(0.3, g) * 1e-3, a: a * 1e-6 }) }
    if (b.side === 'top') add('top', L.lidInner - b.z1, top)
    else add('bottom', b.z0 - L.floorTop, top)
    add('left', x0 - inner.x0, (y1 - y0) * hgt); add('right', inner.x1 - x1, (y1 - y0) * hgt)
    add('front', y0 - inner.y0, (x1 - x0) * hgt); add('back', inner.y1 - y1, (x1 - x0) * hgt)
    return out
  }

  // ---------- Platine (vorhandene Platinen-Thermik)
  const maxCells = opts.maxCells ?? 12000
  const pp: PartPower[] = parts.map(p => ({ ref: p.ref, power: p.power, ...(p.rb ? { rb: p.rb } : {}), ...(p.ra && Number.isFinite(p.ra) ? { ra: p.ra } : {}), ...(p.tMax ? { tMax: p.tMax } : {}) }))
  const nat = solveBoard(board, pp, 0, maxCells)
  let forcedCache: { v: number; bs: BoardSolve } | undefined
  const forcedBoard = (v: number) => {
    if (!forcedCache || Math.abs(forcedCache.v - v) / Math.max(v, 1e-6) > 0.3) forcedCache = { v, bs: solveBoard(board, pp, v, maxCells) }
    return forcedCache.bs
  }
  const aCross = Math.max(1e-5, wi * hi * 1e-6), lFlow = Math.max(wi, di)

  const fanOf = (f: CaseFan) => ({ ...fanCurve(f), size: f.size, face: f.face, dir: f.dir ?? 'out', volt: f.volt ?? 12 })
  const rhoA = RHO_AIR(ta)

  /** Eine Ausführung rechnen: Öffnungen, Lüfter → Netz → Temperaturen */
  const run = (open: VentOpening[], fan: CaseFan | undefined, bsOverride?: BoardSolve) => {
    let flow: FlowInfo = { kind: 'none', q: 0, aIn: 0, aOut: 0, H: 0 }
    let vent: Vent = { kind: 'none' }, vIn = 0, pAir = 0
    const aTot = open.reduce((a, o) => a + o.area, 0)
    if (fan) {
      const fc = fanOf(fan)
      const k = orificeK(aTot * 1e-6, h.cd, rhoA)
      const op = fanPoint(fc.qMax, fc.pMax, k)
      vent = { kind: 'fan', q: op.q }
      pAir = fc.pel
      // ohne Öffnungen rührt der Lüfter nur um: Innenströmung grob mit 30 % des freien Volumenstroms (Schätzung)
      vIn = Math.max(op.q, 0.3 * fc.qMax / 3600) / aCross
      flow = { kind: 'fan', q: op.q * 3600, aIn: aTot, aOut: fanArea(fan.size), H: 0, fan: { ...fc, dp: op.dp } }
    } else if (open.length) {
      const zs = open.map(o => o.z), lo = Math.min(...zs), hiZ = Math.max(...zs)
      if (hiZ - lo < 3) {
        const a = aTot * 1e-6, hh = Math.max(2, ...open.map(o => o.dz)) * 1e-3
        vent = { kind: 'single', a, h: hh }
        flow = { kind: 'single', q: 0, aIn: aTot / 2, aOut: aTot / 2, H: hh * 1e3 }
      } else {
        const mid = (lo + hiZ) / 2, ins = open.filter(o => o.z <= mid), outs = open.filter(o => o.z > mid)
        const aIn = ins.reduce((a, o) => a + o.area, 0), aOut = outs.reduce((a, o) => a + o.area, 0)
        const zIn = ins.reduce((a, o) => a + o.z * o.area, 0) / aIn, zOut = outs.reduce((a, o) => a + o.z * o.area, 0) / aOut
        vent = { kind: 'chimney', aIn: aIn * 1e-6, aOut: aOut * 1e-6, H: (zOut - zIn) * 1e-3 }
        flow = { kind: 'chimney', q: 0, aIn, aOut, H: zOut - zIn }
      }
    }
    const bs = bsOverride ?? (fan ? forcedBoard(vIn) : nat)
    const direct = parts.filter(p => (bs.rise.get(p.ref) ?? 0) > 0).map(p => ({ p, gaps: gapsOf(p.ref) })).filter(x => x.gaps.length)
    const pDirect = direct.reduce((a, x) => a + x.p.power, 0)
    const pRest = bs.P - pDirect
    const netParts: NetPart[] = direct.map(x => ({ ref: x.p.ref, P: x.p.power, rSelf: Math.max(0.05, bs.rise.get(x.p.ref)! / x.p.power), gaps: x.gaps }))
    const net = solveNet({
      ta, kEff, walls: wallsFor(open, fan), pBoard: Math.max(0, pRest), gBoard: pRest > 0 && bs.dMean > 0 ? pRest / bs.dMean : 0, fRad: bs.fRad, gDome,
      parts: netParts, pAir, vent, cd: h.cd, vIn, lFlow, linear: opts.linear
    })
    if (flow.kind !== 'fan') flow.q = net.q * 3600
    // Verschiebung des Platinenfelds: Wärmeabgabe über Dome/Strahlung zur Wand ändert den mittleren Anstieg
    const shift = pRest > 0 ? (net.board - net.air) - bs.dMean : 0
    const partT = (ref: string) => net.parts.get(ref)?.t ?? net.air + (bs.rise.get(ref) ?? 0) + shift
    return { net, bs, flow, shift, partT, direct, open }
  }

  // ---------- Ausführungen
  const curOpen = s.ventsOn ? ventOpenings(s.vents, geo.faces) : []
  const curFan = s.fan?.on ? s.fan : undefined
  const current: VariantKey = curFan ? 'fan' : curOpen.length ? 'vents' : 'closed'
  const sugOpen = ventOpenings(geo.ventSuggest, geo.faces)
  // Die aktuelle Ausführung rechnet nur mit den tatsächlich vorhandenen Öffnungen (curOpen); Vorschlagsschlitze nur in den
  // Vergleichszeilen, die selbst Vorschläge sind.
  const ventOpen = curOpen.length ? curOpen : sugOpen
  /** Lüfterkörper innen frei: im Innenraum, nicht in der Platinenebene, nicht in Bauteilquadern oder Domen (0,5 mm Luft) */
  const fanInsideFree = (fan: CaseFan): boolean => {
    const bx = fanBodyBox(fan, geo.faces[fan.face], thick(fan.face)), e = 1e-6, m = 0.5
    if (bx.min[0] < inner.x0 - e || bx.max[0] > inner.x1 + e || bx.min[1] < inner.y0 - e || bx.max[1] > inner.y1 + e || bx.min[2] < L.floorTop - e || bx.max[2] > L.lidInner + e) return false
    const hit = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => bx.min[0] < x1 + m && bx.max[0] > x0 - m && bx.min[1] < y1 + m && bx.max[1] > y0 - m && bx.min[2] < z1 + m && bx.max[2] > z0 - m
    if (hit(inner.x0, inner.x1, inner.y0, inner.y1, -T, 0)) return false   // Platine füllt den Innenraum bis aufs Spiel
    for (const b of geo.boxes) {
      const a = b.rot * Math.PI / 180, ex = Math.abs(b.hl * Math.cos(a)) + Math.abs(b.hw * Math.sin(a)), ey = Math.abs(b.hl * Math.sin(a)) + Math.abs(b.hw * Math.cos(a))
      if (hit(b.c.x - ex, b.c.x + ex, b.c.y - ey, b.c.y + ey, b.z0, b.z1)) return false
    }
    for (const dm of geo.domes) if (hit(dm.at.x - dm.r, dm.at.x + dm.r, dm.at.y - dm.r, dm.at.y + dm.r, dm.z0, dm.z1)) return false
    return true
  }
  const fanFor = (): CaseFan => {
    if (curFan) return curFan
    // Vorschlag: größter Lüfter, der innen Platz hat – hinten, sonst im Deckel, sonst an einer anderen Seite; bläst nach außen.
    // Seitenwand: über der Platine (sonst darunter); Deckel: möglichst weit weg von den Zuluftschlitzen.
    const sizes: FanSize[] = [60, 50, 40, 30, 25]
    const far = ventOpen.length ? ventOpen.reduce((a, o) => a + o.c[0] * o.area, 0) / ventOpen.reduce((a, o) => a + o.area, 0) : geo.faces.top.o[0]
    const cz = geo.faces.front.o[2]
    const base = { on: true, volt: 12, speed: 'normal', dir: 'out', mount: 'inside' } as const
    for (const face of ['back', 'top', 'left', 'right', 'front'] as CaseFace[]) for (const size of sizes) {
      const span = face === 'left' || face === 'right' ? inner.y1 - inner.y0 : inner.x1 - inner.x0
      const um = Math.max(0, span / 2 - size / 2 - 1)
      const us = face === 'top' ? (far > geo.faces.top.o[0] ? [-um, um, 0] : [um, -um, 0]) : [0, um, -um]
      const vs = face === 'top' ? [0, (inner.y1 - inner.y0) / 2 - size / 2 - 1, -((inner.y1 - inner.y0) / 2 - size / 2 - 1)]
        : [(0.5 + L.lidInner) / 2 - cz, (L.floorTop - T - 0.5) / 2 - cz, 0]
      for (const v of vs) for (const u of us) {
        const f: CaseFan = { ...base, size, face, u: Math.round(u), v: Math.round(v * 10) / 10 }
        if (fanInsideFree(f)) return f
      }
    }
    // innen nirgends Platz: außen aufsetzen (größter Lüfter, der auf die Rückwand bzw. den Deckel passt)
    const fits = (sz: number, f: CaseFace) => f === 'top' ? sz + 6 <= Math.min(w, dd) : sz + 6 <= Math.min(f === 'front' || f === 'back' ? w : dd, ho)
    const side = sizes.find(sz => fits(sz, 'back'))
    if (side) return { ...base, mount: 'outside', size: side, face: 'back', u: 0, v: 0 }
    const top = sizes.find(sz => fits(sz, 'top')) ?? 25
    const um = Math.max(0, w / 2 - top / 2 - 4), u = far > geo.faces.top.o[0] ? -um : um
    return { ...base, mount: 'outside', size: top, face: 'top', u: Math.round(u), v: 0 }
  }
  const fanV = fanFor()
  const runs: { key: VariantKey; label: string; suggested: boolean; note: string; r: ReturnType<typeof run> }[] = []
  runs.push({ key: 'closed', label: 'geschlossen', suggested: false, note: 'ohne Schlitze und Lüfter', r: run([], undefined) })
  if (ventOpen.length) runs.push({ key: 'vents', label: 'mit Schlitzen', suggested: !curOpen.length, note: curOpen.length ? `${curOpen.length} Reihe(n), ${de(curOpen.reduce((a, o) => a + o.area, 0), 0)} mm²` : `Vorschlag: ${sugOpen.length} Reihe(n), ${de(sugOpen.reduce((a, o) => a + o.area, 0), 0)} mm²`, r: run(ventOpen, undefined) })
  // Ist der Lüfter die aktuelle Ausführung, zählen nur die vorhandenen Öffnungen – sonst wäre z. B. ein Lüfter ohne jede
  // Öffnung mit den Vorschlagsschlitzen gerechnet und viel zu kühl
  const fanOpen = curFan ? curOpen : ventOpen
  const fanWhere = fanV.mount === 'outside' ? `, außen aufgesetzt${curFan ? '' : ' (innen kein Platz)'}` : ''
  runs.push({ key: 'fan', label: 'mit Lüfter', suggested: !curFan, note: `${curFan ? '' : 'Vorschlag: '}${fanV.size} mm, ${FACE_LABEL[fanV.face]}${fanWhere}${fanOpen.length ? `, Zuluft ${de(fanOpen.reduce((a, o) => a + o.area, 0), 0)} mm²${curOpen.length ? '' : ' (Schlitz-Vorschlag)'}` : ', ohne weitere Öffnung'}`, r: run(fanOpen, fanV) })
  const cur = runs.find(x => x.key === current) ?? runs[0]

  const tMaxOf = (ref: string) => parts.find(p => p.ref === ref)?.tMax ?? 125
  const variantOf = (x: typeof runs[number]): VariantResult => {
    const r = x.r
    let hottest: VariantResult['hottest']
    for (const p of parts) { const t = r.partT(p.ref); if (!hottest || t - tMaxOf(p.ref) > hottest.t - hottest.tMax) hottest = { ref: p.ref, t, tMax: tMaxOf(p.ref) } }
    const wm = FACES.reduce((m, f) => r.net.wallIn[f] > m.t ? { face: f, t: r.net.wallIn[f], what: FACE_LABEL[f] } : m, { face: 'top' as CaseFace, t: -Infinity, what: '' })
    return { key: x.key, label: x.label, current: x.key === current, suggested: x.suggested, note: x.note, air: r.net.air, boardMax: r.net.air + r.bs.dMax + r.shift, hottest, wallMax: wm, flow: r.flow }
  }
  const variants = runs.map(variantOf)

  // ---------- Einzelheiten der aktuellen Ausführung
  const r = cur.r
  const partTemps: PartTemp[] = parts.map(p => {
    const dp = r.direct.find(x => x.p.ref === p.ref)
    const np = r.net.parts.get(p.ref)
    let direct: PartTemp['direct']
    if (dp && np) { const k = np.q.indexOf(Math.max(...np.q)); direct = { face: dp.gaps[k].face, gap: dp.gaps[k].g * 1e3, q: np.q.reduce((a, b) => a + b, 0) } }
    return { ref: p.ref, power: p.power, t: r.partT(p.ref), tMax: p.tMax ?? 125, tMaxSrc: p.tMaxSrc ?? 'Standardwert 125 °C (kein Datenblattwert)', ...(direct ? { direct } : {}) }
  }).sort((a, b) => (b.t - b.tMax) - (a.t - a.tMax))
  const faces = {} as CaseHeatResult['faces']
  for (const f of FACES) faces[f] = { in: r.net.wallIn[f], out: r.net.wallOut[f], q: r.net.wallQ[f] }

  // Platinenfeld (absolut) für die Wärmekarte
  let boardOut: CaseHeatResult['board']
  const res = r.bs.res
  if (res) {
    const field = new Float32Array(res.steady.length)
    let mx = -Infinity, s0 = 0, n0 = 0
    for (let i = 0; i < field.length; i++) { field[i] = r.net.air + (res.steady[i] - REF) + r.shift; if (res.inside[i]) { mx = Math.max(mx, field[i]); s0 += field[i]; n0++ } }
    boardOut = { nx: res.nx, ny: res.ny, dx: res.dx, ox: res.ox, oy: res.oy, inside: res.inside, field, max: mx, mean: n0 ? s0 / n0 : r.net.air }
  }
  const boardAt = (x: number, yCase: number) => {
    if (!boardOut) return r.net.air
    const i = Math.min(boardOut.nx - 1, Math.max(0, Math.floor((x - boardOut.ox) / boardOut.dx))), j = Math.min(boardOut.ny - 1, Math.max(0, Math.floor((-yCase - boardOut.oy) / boardOut.dx)))
    return boardOut.field[j * boardOut.nx + i]
  }

  // Heiße Stellen: Wand über Bauteilen mit direktem Weg, Dome an der Platine
  const spots: HeatSpot[] = []
  for (const pt of partTemps) {
    if (!pt.direct || pt.direct.q <= 0) continue
    const b = boxOf.get(pt.ref)!, f = pt.direct.face
    const t = thick(f) * 1e-3
    const hBoth = 8 + EPS * SIGMA * 4 * (ta + 273.15) ** 3 + 5   // innen ≈ 5, außen ≈ 8 W/(m²K) Konvektion + Strahlung – Schätzung
    const lam = Math.sqrt(kEff * t / hBoth)
    const a = Math.sqrt((f === 'top' || f === 'bottom' ? 4 * b.hl * b.hw : 2 * Math.max(b.hl, b.hw) * (b.z1 - b.z0)) * 1e-6 / Math.PI)
    const dT = pt.direct.q / (hBoth * Math.PI * (a + lam) ** 2)
    const z = f === 'top' ? L.lidInner : f === 'bottom' ? L.floorTop : (b.z0 + b.z1) / 2
    const x = f === 'left' ? inner.x0 : f === 'right' ? inner.x1 : b.c.x, y = f === 'front' ? inner.y0 : f === 'back' ? inner.y1 : b.c.y
    spots.push({ x, y, z, r: (a + lam) * 1e3, t: faces[f].in + dT, what: `${FACE_LABEL[f]} über ${pt.ref}` })
  }
  geo.domes.forEach((dm, i) => spots.push({ x: dm.at.x, y: dm.at.y, z: dm.z1, r: dm.r, t: boardAt(dm.at.x, dm.at.y), what: `Dom ${dm.ref ?? i + 1}` }))

  // ---------- Prüfungen
  const checks: HeatCheck[] = []
  const lim = soften - h.reserve
  const plastic: { what: string; t: number }[] = [
    ...FACES.map(f => ({ what: FACE_LABEL[f] + ' (innen)', t: faces[f].in })),
    ...spots.map(sp => ({ what: sp.what, t: sp.t }))
  ].sort((a, b) => b.t - a.t)
  const worst = plastic[0]
  if (P > 0 && worst) {
    if (worst.t >= soften) checks.push({ level: 'error', title: `${mat.id} wird weich`, detail: `${worst.what} erreicht ca. ${de(worst.t, 0)} °C; ${mat.id} wird ab ca. ${de(soften, 0)} °C weich. Anderes Material (z. B. ${soften < 90 ? 'ASA oder PC' : 'PC'}), mehr Abstand oder Lüftung.` })
    else if (worst.t > lim) checks.push({ level: 'warn', title: `${mat.id}: wenig Abstand zur Erweichung`, detail: `${worst.what} erreicht ca. ${de(worst.t, 0)} °C – weniger als ${de(h.reserve, 0)} K unter ${de(soften, 0)} °C.` })
    else checks.push({ level: 'ok', title: `${mat.id} hält`, detail: `Heißeste Kunststoffstelle (${worst.what}) ca. ${de(worst.t, 0)} °C, ${de(soften - worst.t, 0)} K unter der Erweichung (${de(soften, 0)} °C).` })
  }
  for (const pt of partTemps) {
    if (pt.t >= pt.tMax) checks.push({ level: 'error', title: `${pt.ref} zu heiß`, detail: `ca. ${de(pt.t, 0)} °C bei ${de(pt.power, 2)} W, Grenze ${de(pt.tMax, 0)} °C (${pt.tMaxSrc}).` })
    else if (pt.t > pt.tMax - 10) checks.push({ level: 'warn', title: `${pt.ref} knapp`, detail: `ca. ${de(pt.t, 0)} °C, weniger als 10 K unter der Grenze ${de(pt.tMax, 0)} °C (${pt.tMaxSrc}).` })
  }
  // Lüftung
  const fanCur = curFan ? r.flow.fan : undefined
  if (curFan && fanCur) {
    const fpos = at(geo.faces[curFan.face], curFan.u, curFan.v)
    if (!curOpen.length) checks.push({ level: 'warn', title: 'Lüfter ohne Zu-/Abluft', detail: 'Ohne weitere Öffnung kann der Lüfter keine Luft austauschen, er rührt nur um. Schlitze unten auf der gegenüberliegenden Seite vorsehen.' })
    else {
      const near = curOpen.filter(o => Math.hypot(o.c[0] - fpos[0], o.c[1] - fpos[1], o.c[2] - fpos[2]) < curFan.size / 2 + 15)
      if (near.length) checks.push({ level: 'warn', title: 'Kurzschluss-Strömung', detail: `Schlitze direkt neben dem Lüfter (${near.map(o => FACE_LABEL[o.face]).join(', ')}): die Luft nimmt den kurzen Weg außen herum und durchströmt das Gehäuse kaum. Zuluft auf die gegenüberliegende Seite, möglichst unten.` })
      const aV = curOpen.reduce((a, o) => a + o.area, 0), aF = fanArea(curFan.size)
      if (aV < 0.5 * aF || r.flow.q < 0.5 * fanCur.qMax) checks.push({ level: 'warn', title: 'Öffnungen zu klein für den Lüfter', detail: `Zuluftfläche ${de(aV, 0)} mm² gegen ${de(aF, 0)} mm² Lüfterfläche: der Lüfter erreicht nur ${de(r.flow.q, 1)} von ${de(fanCur.qMax, 1)} m³/h (${de(100 * r.flow.q / fanCur.qMax, 0)} %). Mehr Schlitze (≥ Lüfterfläche).` })
    }
  }
  if (!curFan && curOpen.length) {
    const zs = curOpen.map(o => o.z)
    if (Math.max(...zs) - Math.min(...zs) < 3) checks.push({ level: 'warn', title: 'Schlitze nur auf einer Höhe', detail: 'Ohne Höhenunterschied zwischen Zu- und Abluft gibt es kaum Kaminwirkung. Zuluft unten an einer Seitenwand ergänzen, Abluft oben bzw. im Deckel.' })
    else {
      const ins = curOpen.filter(o => o.z <= (Math.max(...zs) + Math.min(...zs)) / 2), outs = curOpen.filter(o => !ins.includes(o))
      const close = ins.some(a => outs.some(b => Math.hypot(a.c[0] - b.c[0], a.c[1] - b.c[1]) < 12 && Math.abs(a.c[2] - b.c[2]) < 8))
      if (close) checks.push({ level: 'warn', title: 'Zu- und Abluft dicht beieinander', detail: 'Ein- und Auslass liegen nah beieinander: die warme Luft kann direkt wieder angesaugt werden. Zuluft auf die andere Seite.' })
    }
  }

  // ---------- Vorschläge
  const suggestions: string[] = []
  const closed = variants.find(v => v.key === 'closed')!, vv = variants.find(v => v.key === 'vents'), fv = variants.find(v => v.key === 'fan')!
  const hotRef = partTemps[0]?.ref
  if (P > 0) {
    if (closed.air <= target) suggestions.push(`Geschlossen bleibt die Innenluft mit ca. ${de(closed.air, 0)} °C schon unter dem Ziel von ${de(target, 0)} °C.`)
    else {
      // nötige Schlitzfläche: Zuluft unten an der Seite, Abluft im Deckel, gleiche Fläche
      const hChim = (L.zTop - (L.floorTop + 4)) * 1e-3
      const zIn = L.floorTop + 4
      const mk = (a: number): VentOpening[] => [{ id: 'in', face: 'front', area: a, z: zIn, dz: 3, c: [geo.faces.front.o[0], geo.faces.front.o[1], zIn] }, { id: 'out', face: 'top', area: a, z: L.zTop, dz: 0, c: [geo.faces.top.o[0], geo.faces.top.o[1], L.zTop] }]
      const airAt = (a: number) => run(mk(a), undefined, nat).net.air
      const aMax = 0.4 * Math.min(baseWalls.top.aOut, baseWalls.front.aOut * 2)
      if (airAt(aMax) > target) suggestions.push(`Mit Schlitzen allein (Zuluft unten, Abluft im Deckel, ${de(hChim * 1e3, 0)} mm Höhenunterschied) ist ${de(target, 0)} °C nicht erreichbar – selbst mit ${de(aMax, 0)} mm² bleibt die Innenluft bei ca. ${de(airAt(aMax), 0)} °C. Ein Lüfter ist nötig.`)
      else {
        let lo = 0, hi2 = aMax
        for (let i = 0; i < 40; i++) { const m = (lo + hi2) / 2; if (airAt(m) > target) lo = m; else hi2 = m }
        const n = Math.ceil(hi2 / SLOT_AREA)
        suggestions.push(`Für Innenluft ≤ ${de(target, 0)} °C: je ca. ${de(Math.ceil(hi2 / 10) * 10, 0)} mm² Zuluft unten an einer Seitenwand und Abluft im Deckel${hotRef ? ` über ${hotRef}` : ''} – das sind je etwa ${n} Schlitze 1,6 × 14 mm (Kamineffekt, ${de(hChim * 1e3, 0)} mm Höhenunterschied, Ausflusszahl ${de(h.cd, 2)}).`)
      }
      // kleinster Lüfter, der das Ziel schafft
      if (fv.air > target) suggestions.push(`Auch der Lüfter-Vorschlag (${fanV.size} mm) erreicht ${de(target, 0)} °C nicht (ca. ${de(fv.air, 0)} °C) – größere Öffnungen, einen stärkeren Lüfter oder weniger Leistung im Gehäuse vorsehen.`)
      else {
        const open = ventOpen.length ? ventOpen : mk(400)
        const sizes: FanSize[] = [25, 30, 40, 50, 60]
        const ok = sizes.map(sz => ({ sz, air: run(open, { ...fanV, size: sz, own: undefined, speed: 'normal' }).net.air })).find(x => x.air <= target)
        if (ok) suggestions.push(`Ein Lüfter ${ok.sz} mm (Klasse „normal", geschätzte Kennlinie) reicht für ≤ ${de(target, 0)} °C (ca. ${de(ok.air, 0)} °C), blasend nach außen ${fanV.face === 'top' ? 'im Deckel' : `an der Wand ${FACE_LABEL[fanV.face]}`}${fanV.mount === 'outside' ? ' (außen aufgesetzt – innen ist kein Platz für den Lüfterkörper)' : ''}, Zuluft gegenüber unten – nicht direkt neben dem Lüfter.`)
      }
    }
    if (vv) {
      const gainV = closed.air - vv.air, gainF = closed.air - fv.air
      suggestions.push(`Wirkung auf die Innenluft: Schlitze ${de(gainV, 0)} K, Lüfter ${de(gainF, 0)} K kühler als geschlossen. ${gainF > gainV * 1.5 ? 'Der Lüfter bringt deutlich mehr.' : gainV >= gainF * 0.7 ? 'Schlitze reichen fast so weit wie der Lüfter – ohne Geräusch und Verschleiß.' : ''}`.trim())
    }
    if (hotRef && sugOpen.length) suggestions.push(`Abluft am meisten wirksam direkt über dem heißesten Bauteil ${hotRef} im Deckel, Zuluft möglichst tief an der nächsten Seitenwand (großer Höhenunterschied = mehr Kaminwirkung).`)
  }

  // ---------- Annahmen
  const f1 = (v: number) => de(v, 1)
  assumptions.push(
    `Stationärer Endzustand, Gehäuse frei stehend mit dem Deckel oben, ruhige Umgebungsluft ${f1(ta)} °C; Umgebungsflächen (Raum, Tisch) haben Umgebungstemperatur.`,
    `Innenluft gut durchmischt (ein Knoten); Austrittsluft hat Innenlufttemperatur. Genauigkeit grob (Größenordnung ±20–30 % auf die Erwärmung), kein CFD.`,
    `Platine: vorhandene Platinen-Thermik, Umgebung = Innenluft; freie Konvektion in eingeschlossener Luft mit Faktor ${de(CONV_INSIDE, 1)} (Schätzung), mit Lüfter erzwungene Strömung h = 3,86·√(v/L). Gerechnet einmal je Kühlart bei 25 °C und um die Innenluft verschoben (Anstieg nahezu unabhängig von der absoluten Temperatur).`,
    `Wärmeabgabe der Platine: Strahlungsanteil (${de(r.bs.fRad * 100, 0)} %) geht je zur Hälfte an Deckel und Boden, der Rest durch Konvektion an die Innenluft. Emissionsgrad Kunststoff und Lötstopplack ε = ${de(EPS, 2)} (Annahme, übliche Spanne 0,85–0,95).`,
    `Konvektion an den Wänden innen und außen: h = C·(ΔT/L)^¼ (Holman, vereinfachte Gleichungen für Luft): senkrecht C = 1,42, waagrecht warme Seite oben 1,32, unten 0,59; L = Höhe bzw. kürzere Seite. Strahlung außen h_r = ε·σ·(T²+Tu²)·(T+Tu).`,
    `Wand: Wärmeleitung ${mat.id} λ = ${de(mat.k, 3)} W/(m·K)${mat.kEstimate ? ' (Schätzung)' : ''}, Füllgrad ${de(h.infill, 0)} % → λ_eff = λ_Luft + (λ − λ_Luft)·Füllgrad = ${de(kEff, 3)} W/(m·K) (grobe Mischregel; Wände aus Umfangslinien und Boden/Deckel aus geschlossenen Schichten sind in der Regel massiv). Stärke Wand ${de(s.wall, 2)} mm, Boden ${de(s.floor, 2)} mm, Deckel ${de(s.top, 2)} mm; Ecken, Rippen und Säulen vernachlässigt.`,
    `Dome: Wärmeleitung durch den Kunststoffring (Außen- minus Aufnahmedurchmesser) von der Platine zum Boden${geo.domes.length ? ` (${geo.domes.length} Dome, ${de(gDome * 1000, 1)} mW/K)` : ' – keine Dome'}; Messingeinsatz und Schraube vernachlässigt. Domkopf ≈ Platinentemperatur an der Stelle.`,
    `Direkter Weg Bauteil → Wand nur bei Luftspalt ≤ ${GAP_MAX} mm: Leitung durch die ruhende Luft (λ_Luft ${de(K_AIR, 3)} W/(m·K)) plus Strahlung zwischen parallelen Flächen; Bauteiloberseite ≈ Sperrschicht (eher zu warm gerechnet für die Wand). Heiße Stelle in der Wand: Wärmespreizung in der Platte mit h ≈ 13 W/(m²K) beidseitig (Schätzung).`,
    `Schlitze: Kamineffekt Q = Cd·A*·√(2·g·H·ΔT/Ti), A* = (1/A_ein² + 1/A_aus²)^−½ (ASHRAE Fundamentals, Auftrieb), Ausflusszahl Cd = ${de(h.cd, 2)} (Annahme, scharfkantige Öffnung ≈ 0,6). Öffnungen unterhalb der Mitte ihres Höhenbereichs zählen als Zuluft. Alle Öffnungen auf einer Höhe: Q = Cd·A/3·√(g·h·ΔT/Ti) (CIBSE AM10, einseitig). Gehäuse sonst dicht (Fugen am Deckel vernachlässigt).`,
    `Lüfter: Kennlinie linear zwischen freiblasend (Q_max) und abgesperrt (p_max) – echte Kennlinien haben einen Sattel und liegen in der Mitte meist darunter. Anlage: Δp = ρ/2·(Q/(Cd·A))² der übrigen Öffnungen; Auftrieb dann vernachlässigt. Die elektrische Leistung des Lüfters wird zur Wärme in der Innenluft.`,
    `Betriebsfall: ${h.load === 'typical' ? 'typisch (eigene Werte je Bauteil)' : 'Volllast (Leistungen aus der Thermik)'}; Bauteilgrenzen aus Datenblatt/Bauteilbibliothek, sonst Schätzwert der Bauform. Bauteile gelten als „knapp" unter 10 K Abstand.`
  )
  if (r.flow.fan) assumptions.push(`Lüfter ${r.flow.fan.size} mm: Q_max ${de(r.flow.fan.qMax, 1)} m³/h, p_max ${de(r.flow.fan.pMax, 1)} Pa, ${de(r.flow.fan.pel, 2)} W – ${r.flow.fan.src}.`)

  // ---------- Satz
  const vLabel = current === 'closed' ? 'Mit Deckel und ohne Öffnungen' : current === 'vents' ? 'Mit den Lüftungsschlitzen' : 'Mit Lüfter'
  const hot = partTemps[0]
  const sentence = P > 0
    ? `${vLabel} erreicht die Innenluft ${de(r.net.air, 0)} °C; ${mat.id} wird ab ca. ${de(soften, 0)} °C weich.${hot ? ` Am knappsten: ${hot.ref} mit ${de(hot.t, 0)} °C (Grenze ${de(hot.tMax, 0)} °C).` : ''}${worst ? ` Heißeste Kunststoffstelle: ${worst.what} ${de(worst.t, 0)} °C.` : ''}`
    : `Ohne Verlustleistung bleibt alles auf Umgebungstemperatur (${de(ta, 0)} °C).`

  const hiT = Math.max(ta + 10, r.net.air, ...partTemps.map(p => p.t), ...spots.map(sp => sp.t), boardOut?.max ?? -Infinity)
  return {
    ambient: ta, material: mat, soften, reserve: h.reserve, target, kEff, load: h.load, totalPower: P,
    variants, current, air: r.net.air, parts: partTemps, faces, spots,
    paths: { vent: r.net.qVent, walls: FACES.reduce((a, f) => a + faces[f].q, 0), direct: r.net.qDirect, domes: r.net.qDomes },
    ...(boardOut ? { board: boardOut } : {}),
    scale: { lo: Math.floor(ta), hi: Math.ceil(hiT / 5) * 5 },
    sentence, checks, suggestions, assumptions, missing, ...(curFan ? {} : { fanSuggestion: fanV }), ms: Date.now() - t0
  }
}

/** Bauteile, nach deren Leistung gefragt wird, wenn noch keine eingetragen ist */
export function powerCandidates(boxes: PartBox[]): string[] {
  const kinds = new Set(['to220', 'dpak', 'relay', 'module', 'qfn', 'gullwing', 'to92', 'axial'])
  return boxes.filter(b => kinds.has(b.kind) || /^(U|Q|IC|VR|T|K|D)\d/i.test(b.ref) || /SOT-?223|DPAK|TO-?2/i.test(b.label))
    .map(b => b.ref).filter((r, i, a) => a.indexOf(r) === i).slice(0, 10)
}
