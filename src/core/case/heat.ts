// Wärme im Gehäuse: Knoten-/Widerstandsmodell (kein CFD), jede Zahl mit Herkunft und Bereich.
//
//   Bauteile ─► Platine ─(Konvektion)─► Innenluft ─(Konvektion innen)─► Wand innen ─(Leitung)─► Wand außen ─(Konvektion + Strahlung)─► Umgebung
//                  │ └─(Strahlung, enger Spalt: Leitung)────────────────► Deckel/Boden innen
//                  └─(Dome, Leitung im Kunststoff)──────────────────────► Boden innen
//   Bauteil mit kleinem Luftspalt zu Deckel/Boden/Wand ─(Spalt: Leitung + Strahlung, Ausbreitung in der Wand)─► Wand innen
//   Innenluft ─(Luftwechsel durch Schlitze: Kamineffekt, oder Lüfter: Arbeitspunkt)─► Umgebung
//
// Die Physik des Netzes steht in heatModel.ts, die Wärmeübergänge in thermal/film.ts. Die Platine selbst rechnet die
// Platinen-Thermik (thermal/solver.ts) einmal je Kühlart mit der geschätzten Innenluft als Umgebung. Daraus kommen nur die
// Abweichungen vom Platinenmittel (heiße Stellen); das Mittel bestimmt das Netz mit den Temperaturen im Gehäuse.
// Abgleich mit gemessenen Kunststoffgehäusen: tests/caseHeatRef.ts.
import type { Board } from '../model'
import type { Basis, Input } from '../calc/basis'
import { simulateThermal, defaultThermalSettings, type PartPower, type ThermalResult } from '../thermal/solver'
import { hConv, hRad, type PlateSize } from '../thermal/film'
import type { CaseFace, CaseFan, CaseHeat, CaseMaterial, CaseSettings, CaseVent, FanSize, FanSpeed } from './types'
import { FACE_LABEL, normalizeHeat } from './types'
import { FOOT, fanBodyBox } from './tables'
import { EPS, GAP_MAX, fanAgainst, slotFriction, solveNet, type Adjust, type Cover, type Gap, type NetBoard, type NetPart, type Strip, type Tilt, type Vent, type WallFace } from './heatModel'
import type { DomeInfo, FaceFrame } from './build'
import type { Levels, PartBox } from './derive'
export { CP_AIR, EPS, GRAV, RHO_AIR, SIGMA, chimneyFlow, fanPoint, orificeK, singleFlow } from './heatModel'

/** Schlitz 1,6 × 14 mm (Standardreihe) – für Flächenangaben in Schlitzen */
const SLOT_W = 1.6, SLOT_L = 14, SLOT_AREA = SLOT_W * SLOT_L - (4 - Math.PI) * 0.8 * 0.8

// ---------------------------------------------------------------- Materialien
export interface MaterialHeat {
  id: CaseMaterial
  /** Wärmeleitfähigkeit W/(m·K) bei 100 % Füllung */
  k: number; kSrc: string; kEstimate?: boolean
  /** Glasübergang (DSC) und Formbeständigkeit HDT (ISO 75, 0,45 MPa), °C */
  tg?: number; hdt?: number; tSrc: string
}
export const CASE_MATERIALS: Record<CaseMaterial, MaterialHeat> = {
  PLA: { id: 'PLA', k: 0.18, kSrc: 'Tychanicz-Kwiecień u. a., Materials 18 (2025) 3950, gedruckt, 100 % Füllung, 22 °C: 0,182 W/(m·K)', tg: 61, hdt: 55, tSrc: 'HDT 55 °C (ISO 75, 0,45 und 1,80 MPa): Prusament PLA, Datenblatt V1.1; Tg 61 °C (DSC): Polymaker PolyLite PLA V5.4 (dort HDT 60 °C – der niedrigere Wert gilt)' },
  PETG: { id: 'PETG', k: 0.20, kSrc: 'Tychanicz-Kwiecień u. a., Materials 18 (2025) 3950, gedruckt, 100 % Füllung, 22 °C: 0,198 W/(m·K)', tg: 81, hdt: 68, tSrc: 'Tg 81 °C: Polymaker PolyLite PETG, Datenblatt V5.4; HDT 68 °C (ISO 75, 0,45 MPa): Prusament PETG, Datenblatt (PolyLite PETG: 78 °C – der niedrigere Wert gilt)' },
  ABS: { id: 'ABS', k: 0.17, kSrc: 'Tychanicz-Kwiecień u. a., Materials 18 (2025) 3950, gedruckt, 100 % Füllung, 22 °C: 0,172 W/(m·K)', tg: 101, hdt: 100, tSrc: 'Polymaker PolyLite ABS, Datenblatt V5.4/V5.6: Tg 101 °C (DSC), HDT 100 °C (ISO 75, 0,45 MPa)' },
  ASA: { id: 'ASA', k: 0.17, kEstimate: true, kSrc: 'Schätzung: wie ABS (verwandtes Styrol-Copolymer) – kein gemessener Wert gefunden', tg: 98, hdt: 103, tSrc: 'Polymaker PolyLite ASA, Datenblatt V5.1: Tg 97,8 °C (DSC), HDT 102,6 °C (ISO 75, 0,45 MPa)' },
  PC: { id: 'PC', k: 0.20, kSrc: 'Covestro Makrolon 2405, Datenblatt: 0,20 W/(m·K) (ISO 8302, Spritzguss)', hdt: 111, tSrc: 'Polymaker PolyLite PC, Datenblatt V5.4: HDT 111 °C (ISO 75, 0,45 MPa), Vicat 120 °C; Tg nicht angegeben' },
}
/** Temperatur, ab der das Material weich wird: kleinerer Wert aus Glasübergang und HDT (0,45 MPa) */
export const softenOf = (m: MaterialHeat) => Math.min(m.tg ?? Infinity, m.hdt ?? Infinity)
/** λ bei Gitterfüllung 40/60/80 % gegen massiv, gemessen bei 22 °C (Tychanicz-Kwiecień u. a., Materials 18 (2025) 3950, Tab. 2–5);
 *  ASA wie ABS, PC wie PETG (Schätzung). Darunter geradlinig bis zur ruhenden Luft (sichere Seite). */
const INFILL: Record<CaseMaterial, [number, number, number]> = { PLA: [0.129 / 0.182, 0.140 / 0.182, 0.155 / 0.182], PETG: [0.131 / 0.198, 0.145 / 0.198, 0.157 / 0.198], ABS: [0.118 / 0.172, 0.128 / 0.172, 0.140 / 0.172], ASA: [0.118 / 0.172, 0.128 / 0.172, 0.140 / 0.172], PC: [0.131 / 0.198, 0.145 / 0.198, 0.157 / 0.198] }
const INFILL_SRC = 'gemessene Gitterfüllungen, Materials 18 (2025) 3950'
export function infillFactor(m: CaseMaterial, percent: number): number {
  const pts: [number, number][] = [[0, 0.026 / CASE_MATERIALS[m].k], ...INFILL[m].map((v, i): [number, number] => [40 + 20 * i, v]), [100, 1]], x = Math.min(100, Math.max(0, percent))
  const i = Math.max(1, pts.findIndex(p => p[0] >= x)), [a, b] = [pts[i - 1], pts[i]]
  return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])
}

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

// ---------------------------------------------------------------- Aufstellung
/** Wie das Gehäuse steht: bestimmt oben/unten für die Luft und welche Fläche verdeckt ist */
export type Lage = 'tisch' | 'wand' | 'schiene' | 'frei'
export const LAGE_LABEL: Record<Lage, string> = {
  tisch: 'steht auf dem Tisch, Deckel oben', wand: 'an die Wand geschraubt, hintere Kante oben', schiene: 'auf der Hutschiene, hintere Kante oben', frei: 'frei in der Luft, Deckel oben',
}
/** Aus den Merkmalen des Gehäuses: Hutschienen-Clip → Schiene, Laschen → Wand, sonst Tisch */
export const lageOf = (s: Pick<CaseSettings, 'din' | 'tabs'>): Lage => s.din?.on ? 'schiene' : s.tabs?.on ? 'wand' : 'tisch'

// ---------------------------------------------------------------- Geometrie
export interface CaseGeo {
  size: { w: number; d: number; h: number }
  bounds: { min: [number, number, number]; max: [number, number, number] }
  faces: Record<CaseFace, FaceFrame>
  levels: Levels
  domes: DomeInfo[]
  boxes: PartBox[]
  ventSuggest: CaseVent[]
  /** offene Teile der gebauten Schlitze; ohne Angabe gilt jeder Schlitz als ganz offen */
  ventOpen?: Record<string, { area: number; u: number; v: number; du: number; dv: number }[]>
}
type V3 = [number, number, number]
/** z = Höhe der Mitte über dem Bezug, dz = senkrechte Ausdehnung (mm); w, l, t = Schlitzbreite, -länge und Wanddicke (Reibung) */
export interface VentOpening { id: string; face: CaseFace; area: number; z: number; dz: number; c: V3; w?: number; l?: number; t?: number }
const at = (f: FaceFrame, u: number, v: number): V3 => [0, 1, 2].map(i => f.o[i] + u * f.u[i] + v * f.v[i]) as V3
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
/** Schlitzreihen → Öffnungen mit Fläche (mm², Schlitze mit runden Enden), Höhe der Mitte und senkrechter Ausdehnung (mm); up = oben */
export function ventOpenings(vents: CaseVent[], faces: Record<CaseFace, FaceFrame>, up: V3 = [0, 0, 1], thick?: (f: CaseFace) => number, open?: CaseGeo['ventOpen']): VentOpening[] {
  return vents.filter(v => v.n >= 1 && v.w > 0 && v.l > v.w).flatMap((v): VentOpening[] => {
    const f = faces[v.face], cut = open?.[v.id]
    // an Trennfuge, Domen und Wänden enden Schlitze: nur die wirklich offenen Teile zählen
    if (cut) return cut.map((g, i) => { const c = at(f, g.u, g.v); return { id: cut.length > 1 ? `${v.id}:${i + 1}` : v.id, face: v.face, area: g.area, z: dot(c, up), dz: Math.abs(dot(f.u, up)) * g.du + Math.abs(dot(f.v, up)) * g.dv, c, w: v.w, l: Math.min(v.l, v.along === 'u' ? g.du : g.dv), ...(thick ? { t: thick(v.face) } : {}) } })
    const [len, stack] = v.along === 'u' ? [f.u, f.v] : [f.v, f.u]
    const dz = Math.abs(dot(stack, up)) * ((v.n - 1) * v.pitch + v.w) + Math.abs(dot(len, up)) * v.l, c = at(f, v.u, v.v)
    return [{ id: v.id, face: v.face, area: v.n * (v.w * v.l - (4 - Math.PI) * (v.w / 2) ** 2), z: dot(c, up), dz, c, w: v.w, l: v.l, ...(thick ? { t: thick(v.face) } : {}) }]
  })
}
/** Öffnung in waagrechte Streifen zerlegen (hohe Öffnungen haben unten und oben verschiedenen Druck) */
function stripsOf(o: VentOpening): Strip[] {
  const m = Math.max(1, Math.min(16, Math.ceil(o.dz / 1.5))), s = o.w && o.l ? slotFriction(o.w * 1e-3, o.l * 1e-3, (o.t ?? 2) * 1e-3) : 0
  return Array.from({ length: m }, (_, i) => ({ a: o.area * 1e-6 / m, z: (o.z + o.dz * ((i + 0.5) / m - 0.5)) * 1e-3, s }))
}
const fanArea = (size: number) => Math.PI * ((size / 2 - 1) ** 2 - (size * 0.18) ** 2)   // Ring ohne Nabe (Nabe ≈ 36 % des Durchmessers, Schätzung)

// ---------------------------------------------------------------- Ein- und Ausgaben
export interface HeatPart {
  ref: string; power: number; rb?: number; ra?: number; tMax?: number; tMaxSrc?: string
  /** Unsicherheit von rb und Bereich der Leistung in W, siehe PartPower */
  uRb?: number; pLo?: number; pHi?: number
}
export interface HeatOpts { maxCells?: number; linear?: boolean; /** nur die Mittelwerte der eingestellten Ausführung (Grenzfälle der Leistung) */ plain?: boolean; /** Aufstellung; ohne Angabe aus den Merkmalen (lageOf) */ lage?: Lage }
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
/** direct: engster Weg zur Wand; q = Wärme über diesen einen Spalt (nicht die Summe aller nahen Wände) */
export interface PartTemp { ref: string; power: number; t: number; tMax: number; tMaxSrc: string; direct?: { face: CaseFace; gap: number; q: number }; basis?: Basis }
export interface HeatSpot { x: number; y: number; z: number; r: number; t: number; what: string; /** obere Grenze des Bereichs */ hi?: number }
/** unknown: das konnte nicht (vollständig) geprüft werden – Stufe „warn", nie „ok" */
export interface HeatCheck { level: 'ok' | 'warn' | 'error'; title: string; detail: string; unknown?: boolean }
export interface CaseHeatResult {
  ambient: number; material: MaterialHeat; soften: number; reserve: number; target: number; kEff: number
  load: CaseHeat['load']
  totalPower: number
  variants: VariantResult[]
  current: VariantKey
  /** Einzelheiten zur aktuellen Ausführung */
  air: number
  /** Verfahren, Bereich, Eingaben und Grenzen zur Innenluft */
  basis: Basis
  /** heißeste Kunststoffstelle mit Bereich */
  plastic?: { what: string; t: number; basis: Basis }
  lage: Lage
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
  /** Lüfter-Vorschlag (wenn kein Lüfter eingeschaltet ist): Lage innen frei von Platine und Bauteilen, sonst außen; fehlt, wenn keiner passt */
  fanSuggestion?: CaseFan
  ms: number
}

const de = (v: number, d = 1) => v.toLocaleString('de-DE', { minimumFractionDigits: 0, maximumFractionDigits: d })
const FACES: CaseFace[] = ['top', 'bottom', 'front', 'back', 'left', 'right']
const SIZES: FanSize[] = [60, 50, 40, 30, 25]

// ---------------------------------------------------------------- Unsicherheit
/** Stellschrauben mit ihrer Spanne: Konvektion (film.ts 3–16 %, im Gehäuse mehr), Emissionsgrad, Wand (Druckqualität, Temperatur),
 *  Aufstellung (Unterseite bzw. Rückwand dicht … frei), Luftwechsel. */
const SPANS: { name: string; a: Adjust; b: Adjust; flow?: boolean }[] = [
  { name: 'Konvektion −20/+25 %', a: { conv: 0.8 }, b: { conv: 1.25 } }, { name: 'Emissionsgrad 0,85–0,95', a: { eps: 0.85 }, b: { eps: 0.95 } },
  { name: 'Wärmeleitung der Wand −15/+20 %', a: { k: 0.85 }, b: { k: 1.2 } }, { name: 'verdeckte Fläche dicht … frei', a: { cover: 'dicht' }, b: { cover: 'frei' } },
  { name: 'Luftwechsel ±20 %', a: { flow: 0.8 }, b: { flow: 1.2 }, flow: true },
]
/** Örtliche Innenluft gegen das gerechnete Mittel (Schichtung, Nähe zum warmen Bauteil), Anteil der Erwärmung: in vier gemessenen
 *  Fällen lag die Luft 1 cm neben dem Gerät zwischen 16 % unter und 46 % über der Rechnung (tests/caseHeatRef.ts). */
const MIX_LO = 0.2, MIX_HI = 0.45

// ---------------------------------------------------------------- Platine
interface BoardSolve {
  res?: ThermalResult
  /** Umgebung der Rechnung, °C; mittlerer und höchster Anstieg der Platine darüber, K */
  ref: number; dMean: number; dMax: number
  rise: Map<string, number>
  P: number
  /** einseitige Fläche m², Abmessungen, Abgleich Netz ↔ Platinenrechnung (Rand, Luftpfad der Bauteile) */
  a: number; plate: PlateSize; eff: number
  /** Unsicherheit des Anstiegs (Anteil) nach unten/oben, für die Platine und je Bauteil */
  u: [number, number]; uPart: Map<string, [number, number]>
}
const relOf = (b: Basis | undefined, t: number, ref: number): [number, number] => b?.lo !== undefined && b.hi !== undefined && t > ref + 0.1 ? [Math.max(0, (t - b.lo) / (t - ref)), Math.max(0, (b.hi - t) / (t - ref))] : [0.25, 0.25]
function plateOf(board: Board, area: number, upright: boolean): PlateSize {
  const bw = Math.max(1, board.bbox.maxX - board.bbox.minX) * 1e-3, bh = Math.max(1, board.bbox.maxY - board.bbox.minY) * 1e-3
  return { areaPerPerimeter: area / (2 * (bw + bh)), short: Math.min(bw, bh), flow: upright ? bh : Math.max(bw, bh) }
}
function solveBoard(board: Board, parts: PartPower[], forced: number, maxCells: number, ref: number, upright: boolean): BoardSolve {
  const P = parts.reduce((a, p) => a + p.power, 0)
  const res = simulateThermal(board, parts, {
    ...defaultThermalSettings, ambient: ref, cooling: forced > 0 ? 'forced' : 'natural', airSpeed: Math.max(0.05, forced),
    orientation: upright ? 'vertical' : 'horizontal', ...(upright ? { flowAxis: 'y' as const } : {}), enclosure: false, emissivity: EPS, duration: 1, frames: 1, maxCells
  })
  let s = 0, n = 0, mx = 0
  for (let i = 0; i < res.steady.length; i++) if (res.inside[i]) { const d = res.steady[i] - ref; s += d; n++; if (d > mx) mx = d }
  const dMean = n ? Math.max(1e-6, s / n) : 0, a = n * (res.dx * 1e-3) ** 2, plate = plateOf(board, a, upright)
  const free = a * (hConv(upright ? 'vertical' : 'up', plate, dMean, ref, forced) + hConv(upright ? 'vertical' : 'down', plate, dMean, ref, forced) + 2 * hRad(EPS, ref + dMean, ref))
  return {
    res, ref, dMean, dMax: mx, rise: new Map(res.parts.map(p => [p.ref, p.steadyJunction - ref])), P, a, plate, eff: n ? P / dMean / free : 1,
    u: relOf(res.basis, res.steadyMax, ref), uPart: new Map(res.parts.map(p => [p.ref, relOf(p.basis, p.steadyJunction, ref)]))
  }
}

// ---------------------------------------------------------------- Hauptrechnung
/** Rechnet Innenluft, Bauteile, Platine und Wände für die aktuelle Ausführung und den Vergleich
 *  geschlossen / mit Schlitzen / mit Lüfter. parts: Leistung je Bauteil (Volllast, aus der Thermik). */
export function caseHeat(board: Board, s: CaseSettings, geo: CaseGeo, partsIn: HeatPart[], opts: HeatOpts = {}): CaseHeatResult {
  const t0 = Date.now()
  const h = normalizeHeat(s.heat)
  const mat = CASE_MATERIALS[s.material] ?? CASE_MATERIALS.PETG
  const soften = softenOf(mat)
  const kEff = mat.k * infillFactor(mat.id, h.infill)
  const ta = h.ambient, target = h.target ?? ta + 15
  const L = geo.levels, T = L.T
  const lage = opts.lage ?? lageOf(s), upright = lage === 'wand' || lage === 'schiene', up: V3 = upright ? [0, 1, 0] : [0, 0, 1]
  const missing: CaseHeatResult['missing'] = []
  const assumptions: string[] = []

  // ---------- Leistungen je Betriebsfall
  const withPower = partsIn.filter(p => p.power > 0)
  const noTyp: string[] = []
  const parts: HeatPart[] = withPower.map(p => {
    if (h.load !== 'typical') return p
    const v = h.typical[p.ref]
    if (v === undefined) { noTyp.push(p.ref); return p }
    return { ...p, power: v, pLo: undefined, pHi: undefined }   // eigener Wert gilt als genau
  }).filter(p => p.power > 0)
  if (!withPower.length) missing.push({ kind: 'power', refs: [], text: 'Es sind keine Verlustleistungen eingetragen. Bitte für die warmen Bauteile (Regler, Transistoren, Widerstände mit Last) die Leistung in W angeben – hier oder im Schritt Thermik.' })
  if (noTyp.length) missing.push({ kind: 'typical', refs: noTyp, text: `Für den typischen Betrieb fehlt die Leistung von ${noTyp.join(', ')} – bis dahin mit Volllast gerechnet.` })
  const P = parts.reduce((a, p) => a + p.power, 0)
  // Bauteile, die üblicherweise warm werden, ohne eingetragene Leistung: zählen mit 0 W und werden erfragt
  const noPower = powerCandidates(geo.boxes).filter(r => !partsIn.some(p => p.ref === r))   // wer mit 0 W in partsIn steht, ist beantwortet

  // ---------- Geometrie
  const { w, d: dd } = geo.size
  const wi = w - 2 * s.wall, di = dd - 2 * s.wall, hi = L.lidInner - L.floorTop, ho = geo.size.h
  const rC = Math.min(s.cornerR, w / 2, dd / 2)
  const thick = (f: CaseFace) => f === 'top' ? s.top : f === 'bottom' ? s.floor : s.wall
  const cover: Cover = lage === 'tisch' ? { kind: 'tisch', gap: s.feet?.on ? (FOOT.h - 0.6) * 1e-3 : 2e-4 } : lage === 'frei' ? { kind: 'frei' } : { kind: 'wand' }
  /** Kanten der Fläche, senkrechte Kante zuletzt */
  const dims = (f: CaseFace, a: number, b: number, c: number): [number, number] => f === 'top' || f === 'bottom' ? [a, b] : [f === 'front' || f === 'back' ? a : b, c]
  const plate = ([a, b]: [number, number]): PlateSize => ({ areaPerPerimeter: a * b / (2 * (a + b)) * 1e-3, short: Math.min(a, b) * 1e-3, flow: b * 1e-3 })
  const areaIn = (f: CaseFace) => { const [a, b] = dims(f, wi, di, hi); return a * b }
  const areaOut = (f: CaseFace) => { const [a, b] = dims(f, w, dd, ho); return a * b - (f === 'top' || f === 'bottom' ? (4 - Math.PI) * rC * rC : 0) }
  const wallsFor = (open: VentOpening[], fan?: CaseFan): WallFace[] => FACES.map(f => {
    const cut = open.filter(o => o.face === f).reduce((a, o) => a + o.area, 0) + (fan && fan.face === f ? Math.PI * (fan.size / 2 - 1) ** 2 : 0)
    const k = (a: number) => Math.max(0.2 * a, a - cut), nu = dot(geo.faces[f].n, up), tilt: Tilt = nu > 0.5 ? 'up' : nu < -0.5 ? 'down' : 'side'
    return { face: f, aIn: k(areaIn(f)), aOut: k(areaOut(f)), t: thick(f), tilt, pIn: plate(dims(f, wi, di, hi)), pOut: plate(dims(f, w, dd, ho)), cover: f === 'bottom' ? cover : { kind: 'frei' } }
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
  const pp: PartPower[] = parts.map(p => ({ ref: p.ref, power: p.power, ...(p.rb ? { rb: p.rb } : {}), ...(p.uRb !== undefined ? { uRb: p.uRb } : {}), ...(p.ra && Number.isFinite(p.ra) ? { ra: p.ra } : {}), ...(p.tMax ? { tMax: p.tMax } : {}) }))
  const none: BoardSolve = { ref: ta, dMean: 0, dMax: 0, rise: new Map(), P: 0, a: 0, plate: { areaPerPerimeter: 0.01, short: 0.01, flow: 0.01 }, eff: 1, u: [0, 0], uPart: new Map() }
  const cache = new Map<string, { v: number; bs: BoardSolve }>()
  /** Platinenrechnung je Kühlart; ref = geschätzte Innenluft (Strahlung und Stoffwerte hängen von ihr ab) */
  const boardFor = (v: number, ref: () => number): BoardSolve => {
    if (!(P > 0)) return none
    const key = v > 0 ? 'fan' : 'frei', c = cache.get(key)
    if (c && Math.abs(c.v - v) <= 0.3 * v) return c.bs
    const bs = solveBoard(board, pp, v, maxCells, opts.linear ? ta : ref(), upright)
    cache.set(key, { v, bs })
    return bs
  }
  const aCross = Math.max(1e-5, wi * hi * 1e-6), lFlow = Math.max(wi, di)
  const fanOf = (f: CaseFan) => ({ ...fanCurve(f), size: f.size, face: f.face, dir: f.dir ?? 'out', volt: f.volt ?? 12 })

  /** Eine Ausführung rechnen: Öffnungen, Lüfter → Netz → Temperaturen */
  const run = (open: VentOpening[], fan: CaseFan | undefined, adj?: Adjust) => {
    const aTot = open.reduce((a, o) => a + o.area, 0), strips = open.flatMap(stripsOf)
    let flow: FlowInfo = { kind: 'none', q: 0, aIn: 0, aOut: 0, H: 0 }
    let vent: Vent = { kind: 'none' }, vIn = 0, pAir = 0
    if (fan) {
      const fc = fanOf(fan), op = fanAgainst(fc.qMax, fc.pMax, strips, ta, h.cd), outside = fan.mount === 'outside'
      vent = { kind: 'fan', q: op.q, out: fc.dir === 'out' }
      // Motorwärme: innen eingebaut ganz in die Innenluft (sichere Seite); außen aufgesetzt nur, wenn die Luft über den Motor hineinströmt
      pAir = !outside ? fc.pel : fc.dir === 'in' && op.q > 0 ? fc.pel : 0
      // innen rührt der Lüfter die Luft auch ohne Luftwechsel um: grob mit 30 % des freien Volumenstroms (Schätzung)
      vIn = Math.max(op.q, outside ? 0 : 0.3 * fc.qMax / 3600) / aCross
      flow = { kind: 'fan', q: op.q * 3600, aIn: aTot, aOut: fanArea(fan.size), H: 0, fan: { ...fc, dp: op.dp } }
    } else if (open.length) vent = { kind: 'open', strips }
    const base = { ta, kEff, walls: wallsFor(open, fan), gDome, pAir, vent, cd: h.cd, vIn, lFlow, ...(adj ? { adj } : {}), ...(opts.linear ? { linear: true } : {}) }
    const nb = (Pb: number, a: number, pl: PlateSize, eff: number): NetBoard => ({ P: Pb, a, plate: pl, upright, gapTop: L.lidInner * 1e-3, gapBottom: (-T - L.floorTop) * 1e-3, eff })
    const bs = boardFor(vIn, () => { const a = 0.9 * (board.bbox.maxX - board.bbox.minX) * (board.bbox.maxY - board.bbox.minY) * 1e-6; return solveNet({ ...base, adj: undefined, board: nb(P, a, plateOf(board, a, upright), 1), parts: [] }).air })
    // Bauteile dicht an einer Wand bekommen einen eigenen Knoten; er hängt am Platinenmittel über den Rest ihres Anstiegs. Ohne
    // Wärme zur Wand kommt damit genau die Platinenrechnung heraus. Bauteile, die kühler als das Mittel sind, bleiben bei der Platine.
    const direct = parts.filter(p => (bs.rise.get(p.ref) ?? 0) > bs.dMean).map(p => ({ p, gaps: gapsOf(p.ref) })).filter(x => x.gaps.length)
    const netParts: NetPart[] = direct.map(x => ({ ref: x.p.ref, P: x.p.power, rSelf: Math.max(0.05, (bs.rise.get(x.p.ref)! - bs.dMean) / x.p.power), gaps: x.gaps }))
    const net = solveNet({ ...base, parts: netParts, ...(bs.P > 0 ? { board: nb(bs.P - direct.reduce((a, x) => a + x.p.power, 0), bs.a, bs.plate, bs.eff) } : {}) })
    if (vent.kind === 'open') {
      const zs = open.map(o => o.z), one = Math.max(...zs) - Math.min(...zs) < 3
      const ins = strips.filter(x => x.z < net.zn), outs = strips.filter(x => x.z >= net.zn), sum = (x: Strip[]) => x.reduce((a, o) => a + o.a, 0), mid = (x: Strip[]) => x.reduce((a, o) => a + o.a * o.z, 0) / (sum(x) || 1)
      flow = { kind: one ? 'single' : 'chimney', q: net.q * 3600, aIn: sum(ins) * 1e6, aOut: sum(outs) * 1e6, H: one ? Math.max(...open.map(o => o.dz)) : ins.length && outs.length ? (mid(outs) - mid(ins)) * 1e3 : 0 }
    }
    // Anstieg über der Innenluft: Das Netz verschiebt das Platinenmittel (Wärme zu Wänden und Domen). Heiße Stellen verschieben sich mit,
    // Stellen unter dem Mittel im Verhältnis – so bleibt nichts kälter als die Innenluft.
    const mean = net.board - net.air
    const above = (x: number) => x >= bs.dMean ? x - bs.dMean + mean : bs.dMean > 0 ? x * mean / bs.dMean : 0
    const partT = (ref: string) => net.parts.get(ref)?.t ?? net.air + above(bs.rise.get(ref) ?? 0)
    const boardT = (x: number, yCase: number) => {
      const res = bs.res
      if (!res) return net.air
      const i = Math.min(res.nx - 1, Math.max(0, Math.floor((x - res.ox) / res.dx))), j = Math.min(res.ny - 1, Math.max(0, Math.floor((-yCase - res.oy) / res.dx)))
      return net.air + above(res.steady[j * res.nx + i] - bs.ref)
    }
    /** Heiße Stellen im Kunststoff: Wand vor nahen Bauteilen (je Wand mit der Wärme über diesen Spalt), Dome an der Platine */
    const spots: HeatSpot[] = []
    for (const x of direct) {
      const np = net.parts.get(x.p.ref)!, b = boxOf.get(x.p.ref)!
      x.gaps.forEach((g, i) => {
        if (!(np.q[i] > 0)) return
        const f = g.face, z = f === 'top' ? L.lidInner : f === 'bottom' ? L.floorTop : (b.z0 + b.z1) / 2
        spots.push({ x: f === 'left' ? inner.x0 : f === 'right' ? inner.x1 : b.c.x, y: f === 'front' ? inner.y0 : f === 'back' ? inner.y1 : b.c.y, z, r: np.r[i] * 1e3, t: np.spot[i], what: `${FACE_LABEL[f]} ${f === 'top' ? 'über' : f === 'bottom' ? 'unter' : 'neben'} ${x.p.ref}` })
      })
    }
    geo.domes.forEach((dm, i) => spots.push({ x: dm.at.x, y: dm.at.y, z: dm.z1, r: dm.r, t: boardT(dm.at.x, dm.at.y), what: `Dom ${dm.ref ?? i + 1}` }))
    return { net, bs, flow, above, partT, direct, spots }
  }
  type Run = ReturnType<typeof run>

  // ---------- Ausführungen
  const curOpen = s.ventsOn ? ventOpenings(s.vents, geo.faces, up, thick, geo.ventOpen) : []
  const curFan = s.fan?.on ? s.fan : undefined
  const current: VariantKey = curFan ? 'fan' : curOpen.length ? 'vents' : 'closed'
  const sugOpen = ventOpenings(geo.ventSuggest, geo.faces, up, thick)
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
  /** Innen einbauen: erste freie Lage – hinten, sonst im Deckel, sonst an einer anderen Seite; bläst nach außen.
   *  Seitenwand: über der Platine (sonst darunter); Deckel: möglichst weit weg von den Zuluftschlitzen. */
  const fanBase = { on: true, volt: 12, speed: 'normal', dir: 'out' } as const
  const far = ventOpen.length ? ventOpen.reduce((a, o) => a + o.c[0] * o.area, 0) / ventOpen.reduce((a, o) => a + o.area, 0) : geo.faces.top.o[0]
  const placeInside = (sizes: FanSize[]): CaseFan | undefined => {
    const cz = geo.faces.front.o[2]
    for (const face of ['back', 'top', 'left', 'right', 'front'] as CaseFace[]) for (const size of sizes) {
      const span = face === 'left' || face === 'right' ? inner.y1 - inner.y0 : inner.x1 - inner.x0
      const um = Math.max(0, span / 2 - size / 2 - 1)
      const us = face === 'top' ? (far > geo.faces.top.o[0] ? [-um, um, 0] : [um, -um, 0]) : [0, um, -um]
      const vs = face === 'top' ? [0, (inner.y1 - inner.y0) / 2 - size / 2 - 1, -((inner.y1 - inner.y0) / 2 - size / 2 - 1)]
        : [(0.5 + L.lidInner) / 2 - cz, (L.floorTop - T - 0.5) / 2 - cz, 0]
      for (const v of vs) for (const u of us) {
        const f: CaseFan = { ...fanBase, mount: 'inside', size, face, u: Math.round(u), v: Math.round(v * 10) / 10 }
        if (fanInsideFree(f)) return f
      }
    }
    return undefined
  }
  /** Außen aufsetzen: Rahmen mit 3 mm Rand auf der Rückwand, sonst auf dem Deckel; undefined, wenn er nirgends passt */
  const placeOutside = (sizes: FanSize[]): CaseFan | undefined => {
    const fits = (sz: number, f: 'back' | 'top') => sz + 6 <= (f === 'top' ? Math.min(w, dd) : Math.min(w, ho))
    const side = sizes.find(sz => fits(sz, 'back')), top = sizes.find(sz => fits(sz, 'top'))
    if (side) return { ...fanBase, mount: 'outside', size: side, face: 'back', u: 0, v: 0 }
    if (!top) return undefined
    const um = Math.max(0, w / 2 - top / 2 - 4), u = far > geo.faces.top.o[0] ? -um : um
    return { ...fanBase, mount: 'outside', size: top, face: 'top', u: Math.round(u), v: 0 }
  }
  const place = (sizes: FanSize[]) => placeInside(sizes) ?? placeOutside(sizes)
  const fanV = curFan ?? place(SIZES)
  const fanAt = (f: CaseFan) => `${f.face === 'top' ? 'im Deckel' : `an der Wand ${FACE_LABEL[f.face]}`}${f.mount === 'outside' ? ' (außen aufgesetzt – innen ist kein Platz für den Lüfterkörper)' : ''}`
  const runs: { key: VariantKey; label: string; suggested: boolean; note: string; open: VentOpening[]; fan?: CaseFan; r: Run }[] = []
  const add = (x: Omit<typeof runs[number], 'r'>) => runs.push({ ...x, r: run(x.open, x.fan) })
  const areaSum = (o: VentOpening[]) => de(o.reduce((a, x) => a + x.area, 0), 0)
  // Die eingestellte Ausführung zuerst: mit ihrer Innenluft wird die Platine gerechnet
  const list: Omit<typeof runs[number], 'r'>[] = [{ key: 'closed', label: 'geschlossen', suggested: false, note: 'ohne Schlitze und Lüfter', open: [] }]
  if (ventOpen.length) list.push({ key: 'vents', label: 'mit Schlitzen', suggested: !curOpen.length, note: curOpen.length ? `${curOpen.length} Reihe(n), ${areaSum(curOpen)} mm²` : `Vorschlag: ${sugOpen.length} Reihe(n), ${areaSum(sugOpen)} mm²`, open: ventOpen })
  // Ist der Lüfter die aktuelle Ausführung, zählen nur die vorhandenen Öffnungen – sonst wäre z. B. ein Lüfter ohne jede
  // Öffnung mit den Vorschlagsschlitzen gerechnet und viel zu kühl
  if (fanV) {
    const fanOpen = curFan ? curOpen : ventOpen, where = fanV.mount === 'outside' ? `, außen aufgesetzt${curFan ? '' : ' (innen kein Platz)'}` : ''
    list.push({ key: 'fan', label: 'mit Lüfter', suggested: !curFan, note: `${curFan ? '' : 'Vorschlag: '}${fanV.size} mm, ${FACE_LABEL[fanV.face]}${where}${fanOpen.length ? `, Zuluft ${areaSum(fanOpen)} mm²${curOpen.length ? '' : ' (Schlitz-Vorschlag)'}` : ', ohne weitere Öffnung'}`, open: fanOpen, fan: fanV })
  }
  for (const x of [...list].sort((a, b) => +(b.key === current) - +(a.key === current))) if (!opts.plain || x.key === current) add(x)
  runs.sort((a, b) => list.findIndex(x => x.key === a.key) - list.findIndex(x => x.key === b.key))
  const cur = runs.find(x => x.key === current) ?? runs[0]

  const tMaxOf = (ref: string) => parts.find(p => p.ref === ref)?.tMax ?? 125
  const variantOf = (x: typeof runs[number]): VariantResult => {
    const r = x.r
    let hottest: VariantResult['hottest']
    for (const p of parts) { const t = r.partT(p.ref); if (!hottest || t - tMaxOf(p.ref) > hottest.t - hottest.tMax) hottest = { ref: p.ref, t, tMax: tMaxOf(p.ref) } }
    const wm = FACES.reduce((m, f) => r.net.wallIn[f] > m.t ? { face: f, t: r.net.wallIn[f], what: FACE_LABEL[f] } : m, { face: 'top' as CaseFace, t: -Infinity, what: '' })
    return { key: x.key, label: x.label, current: x.key === current, suggested: x.suggested, note: x.note, air: r.net.air, boardMax: r.net.air + r.above(r.bs.dMax), hottest, wallMax: wm, flow: r.flow }
  }
  const variants = runs.map(variantOf)

  // ---------- Bereiche: jede Stellschraube einzeln verstellen, Wirkungen quadratisch zusammenzählen
  const r = cur.r, spots = r.spots
  /** Innenluft, Kunststoffstellen, Bauteile – immer in derselben Reihenfolge */
  const values = (x: Run) => [x.net.air, ...FACES.map(f => x.net.wallIn[f]), ...x.spots.map(sp => sp.t), ...parts.map(p => x.partT(p.ref))]
  const v0 = values(r), lo2 = v0.map(() => 0), hi2 = v0.map(() => 0)
  if (P > 0 && !opts.plain) for (const sp of SPANS) {
    if (sp.flow && r.flow.kind === 'none') continue
    const a = values(run(cur.open, cur.fan, sp.a)), b = values(run(cur.open, cur.fan, sp.b))
    v0.forEach((v, i) => { lo2[i] += Math.max(0, v - Math.min(a[i] ?? v, b[i] ?? v)) ** 2; hi2[i] += Math.max(0, Math.max(a[i] ?? v, b[i] ?? v) - v) ** 2 })
  }
  // Bereich der Leistungen: alle Bauteile zugleich an der unteren bzw. oberen Grenze, von der Platine bis zur Wand neu gerechnet
  const ranged = P > 0 && !opts.plain && parts.some(p => p.pLo !== undefined || p.pHi !== undefined)
  if (ranged) for (const up of [false, true]) {
    const at = parts.map(({ pLo, pHi, ...p }): HeatPart => ({ ...p, power: up ? Math.max(p.power, pHi ?? p.power) : Math.max(1e-9, Math.min(p.power, pLo ?? p.power)) }))
    const e = caseHeat(board, { ...s, heat: { ...h, load: 'full' } }, geo, at, { ...opts, lage, plain: true }), by = new Map(e.parts.map(p => [p.ref, p.t]))
    const v = [e.air, ...FACES.map(f => e.faces[f].in), ...spots.map((sp, i) => e.spots[i]?.what === sp.what ? e.spots[i].t : sp.t), ...parts.map(p => by.get(p.ref)!)]
    v0.forEach((x, i) => { if (up) hi2[i] += Math.max(0, v[i] - x) ** 2; else lo2[i] += Math.max(0, x - v[i]) ** 2 })
  }
  const air = r.net.air, i0 = 1 + FACES.length
  /** Bereich des i-ten Werts; own = Unsicherheit des Anstiegs über der Innenluft (Platinenrechnung) */
  const range = (i: number, own: [number, number]) => {
    const dA = air - ta, dO = Math.max(0, v0[i] - air)
    return { lo: Math.max(ta, v0[i] - Math.sqrt(lo2[i] + (MIX_LO * dA) ** 2 + (own[0] * dO) ** 2)), hi: v0[i] + Math.sqrt(hi2[i] + (MIX_HI * dA) ** 2 + (own[1] * dO) ** 2) }
  }

  // ---------- Einzelheiten der aktuellen Ausführung
  const partTemps: PartTemp[] = parts.map((p, i) => {
    const dp = r.direct.find(x => x.p.ref === p.ref), np = r.net.parts.get(p.ref)
    let direct: PartTemp['direct']
    if (dp && np) { const k = np.q.indexOf(Math.max(...np.q)); direct = { face: dp.gaps[k].face, gap: dp.gaps[k].g * 1e3, q: np.q[k] } }
    return {
      ref: p.ref, power: p.power, t: r.partT(p.ref), tMax: p.tMax ?? 125, tMaxSrc: p.tMaxSrc ?? 'Standardwert 125 °C (kein Datenblattwert)', ...(direct ? { direct } : {}),
      basis: { method: 'Platinen-Thermik über der Innenluft des Gehäuses', ...range(i0 + spots.length + i, r.bs.uPart.get(p.ref) ?? r.bs.u) },
    }
  }).sort((a, b) => (b.t - b.tMax) - (a.t - a.tMax))
  const faces = {} as CaseHeatResult['faces']
  for (const f of FACES) faces[f] = { in: r.net.wallIn[f], out: r.net.wallOut[f], q: r.net.wallQ[f] }

  // Platinenfeld (absolut) für die Wärmekarte
  let boardOut: CaseHeatResult['board']
  const res = r.bs.res
  if (res) {
    const field = new Float32Array(res.steady.length)
    let mx = -Infinity, s0 = 0, n0 = 0
    for (let i = 0; i < field.length; i++) { field[i] = air + r.above(res.steady[i] - r.bs.ref); if (res.inside[i]) { mx = Math.max(mx, field[i]); s0 += field[i]; n0++ } }
    boardOut = { nx: res.nx, ny: res.ny, dx: res.dx, ox: res.ox, oy: res.oy, inside: res.inside, field, max: mx, mean: n0 ? s0 / n0 : air }
  }

  // ---------- Prüfungen
  const checks: HeatCheck[] = []
  const lim = soften - h.reserve
  const plastic = [
    ...FACES.map((f, i) => ({ what: FACE_LABEL[f] + ' (innen)', t: faces[f].in, ...range(1 + i, [0, 0]) })),
    ...spots.map((sp, i) => ({ what: sp.what, t: sp.t, ...range(i0 + i, r.bs.u) }))
  ]
  spots.forEach((sp, i) => { sp.hi = plastic[FACES.length + i].hi })
  const worst = [...plastic].sort((a, b) => b.t - a.t)[0], worstHi = Math.max(...plastic.map(p => p.hi))
  if (!(P > 0)) checks.push({ level: 'warn', unknown: true, title: 'Wärme nicht geprüft', detail: 'Ohne eingetragene Verlustleistungen gibt es keine Aussage zu Bauteilen und Kunststoff.' })
  else {
    const other = `Anderes Material (z. B. ${soften < 90 ? 'ASA oder PC' : 'PC'}), mehr Abstand oder Lüftung.`
    if (worst.t >= soften) checks.push({ level: 'error', title: `${mat.id} wird weich`, detail: `${worst.what} erreicht ca. ${de(worst.t, 0)} °C; ${mat.id} wird ab ca. ${de(soften, 0)} °C weich. ${other}` })
    else if (worst.t > lim) checks.push({ level: 'warn', title: `${mat.id}: wenig Abstand zur Erweichung`, detail: `${worst.what} erreicht ca. ${de(worst.t, 0)} °C – weniger als ${de(h.reserve, 0)} K unter ${de(soften, 0)} °C.` })
    else if (worstHi >= soften) checks.push({ level: 'warn', title: `${mat.id}: Erweichung nicht ausgeschlossen`, detail: `Heißeste Kunststoffstelle (${worst.what}) ca. ${de(worst.t, 0)} °C, im ungünstigen Fall bis ${de(worstHi, 0)} °C; ${mat.id} wird ab ca. ${de(soften, 0)} °C weich. Am Aufbau nachmessen oder mehr Reserve vorsehen.` })
    // Fehlt die Leistung warmer Bauteile, ist „hält" nur eine Aussage über die eingetragenen
    else if (noPower.length) checks.push({ level: 'warn', unknown: true, title: `${mat.id}: nur mit den eingetragenen Leistungen geprüft`, detail: `Heißeste Kunststoffstelle (${worst.what}) ca. ${de(worst.t, 0)} °C (ungünstig bis ${de(worstHi, 0)} °C) bei ${de(P, 2)} W. Ohne Leistung und deshalb nicht enthalten: ${noPower.join(', ')} – dort wird es wärmer als gerechnet.` })
    else checks.push({ level: 'ok', title: `${mat.id} hält`, detail: `Heißeste Kunststoffstelle (${worst.what}) ca. ${de(worst.t, 0)} °C (ungünstig bis ${de(worstHi, 0)} °C), ${de(soften - worst.t, 0)} K unter der Erweichung (${de(soften, 0)} °C).` })
  }
  for (const pt of partTemps) {
    const hiP = pt.basis!.hi!
    if (pt.t >= pt.tMax) checks.push({ level: 'error', title: `${pt.ref} zu heiß`, detail: `ca. ${de(pt.t, 0)} °C bei ${de(pt.power, 2)} W, Grenze ${de(pt.tMax, 0)} °C (${pt.tMaxSrc}).` })
    else if (pt.t > pt.tMax - 10) checks.push({ level: 'warn', title: `${pt.ref} knapp`, detail: `ca. ${de(pt.t, 0)} °C, weniger als 10 K unter der Grenze ${de(pt.tMax, 0)} °C (${pt.tMaxSrc}).` })
    else if (hiP >= pt.tMax) checks.push({ level: 'warn', title: `${pt.ref}: Grenze nicht sicher eingehalten`, detail: `ca. ${de(pt.t, 0)} °C, im ungünstigen Fall bis ${de(hiP, 0)} °C; Grenze ${de(pt.tMax, 0)} °C (${pt.tMaxSrc}).` })
  }
  const guessed = partTemps.filter(p => /schätz|standardwert/i.test(p.tMaxSrc)).map(p => p.ref)
  if (guessed.length) checks.push({ level: 'warn', unknown: true, title: 'Bauteilgrenze nicht belegt', detail: `${guessed.join(', ')}: Höchsttemperatur ist nur geschätzt. Wert aus dem Datenblatt eintragen, dann gilt die Prüfung.` })
  // Lüftung
  const fanCur = curFan ? r.flow.fan : undefined
  if (curFan && fanCur) {
    const fpos = at(geo.faces[curFan.face], curFan.u, curFan.v)
    if (!curOpen.length) checks.push({ level: 'warn', title: 'Lüfter ohne Zu-/Abluft', detail: 'Ohne weitere Öffnung kann der Lüfter keine Luft austauschen, er rührt nur um. Schlitze unten auf der gegenüberliegenden Seite vorsehen.' })
    else {
      const near = curOpen.filter(o => Math.hypot(o.c[0] - fpos[0], o.c[1] - fpos[1], o.c[2] - fpos[2]) < curFan.size / 2 + 15)
      if (near.length) checks.push({ level: 'warn', title: 'Kurzschluss-Strömung', detail: `Schlitze direkt neben dem Lüfter (${near.map(o => FACE_LABEL[o.face]).join(', ')}): die Luft nimmt den kurzen Weg außen herum und durchströmt das Gehäuse kaum – die gerechnete Kühlung wird so nicht erreicht. Zuluft auf die gegenüberliegende Seite, möglichst unten.` })
      const aV = curOpen.reduce((a, o) => a + o.area, 0), aF = fanArea(curFan.size)
      if (aV < 0.5 * aF || r.flow.q < 0.5 * fanCur.qMax) checks.push({ level: 'warn', title: 'Öffnungen zu klein für den Lüfter', detail: `Zuluftfläche ${de(aV, 0)} mm² gegen ${de(aF, 0)} mm² Lüfterfläche: der Lüfter erreicht nur ${de(r.flow.q, 1)} von ${de(fanCur.qMax, 1)} m³/h (${de(100 * r.flow.q / fanCur.qMax, 0)} %). Mehr Schlitze (≥ Lüfterfläche).` })
    }
  }
  const lowSide = upright ? 'an der unteren Kante (Vorne)' : 'unten an einer Seitenwand', highSide = upright ? 'an der oberen Kante (Hinten)' : 'im Deckel'
  if (!curFan && curOpen.length) {
    const zs = curOpen.map(o => o.z)
    if (Math.max(...zs) - Math.min(...zs) < 3) checks.push({ level: 'warn', title: 'Schlitze nur auf einer Höhe', detail: `Ohne Höhenunterschied zwischen Zu- und Abluft gibt es kaum Kaminwirkung (${LAGE_LABEL[lage]}). Zuluft ${lowSide} ergänzen, Abluft ${highSide}.` })
    else {
      const ins = curOpen.filter(o => o.z <= (Math.max(...zs) + Math.min(...zs)) / 2), outs = curOpen.filter(o => !ins.includes(o))
      const close = ins.some(a => outs.some(b => Math.hypot(a.c[0] - b.c[0], a.c[1] - b.c[1]) < 12 && Math.abs(a.c[2] - b.c[2]) < 8))
      if (close) checks.push({ level: 'warn', title: 'Zu- und Abluft dicht beieinander', detail: 'Ein- und Auslass liegen nah beieinander: die warme Luft kann direkt wieder angesaugt werden. Zuluft auf die andere Seite.' })
    }
  }

  // ---------- Vorschläge
  const suggestions: string[] = []
  const closed = variants.find(v => v.key === 'closed')!, vv = variants.find(v => v.key === 'vents'), fv = variants.find(v => v.key === 'fan')
  const hotRef = partTemps[0]?.ref
  // für den Bereich der Leistungen (plain) läuft nur die eingestellte Ausführung, einen Vergleich mit „geschlossen" gibt es dann nicht
  if (P > 0 && !opts.plain) {
    if (closed.air <= target) suggestions.push(`Geschlossen bleibt die Innenluft mit ca. ${de(closed.air, 0)} °C schon unter dem Ziel von ${de(target, 0)} °C.`)
    else {
      // nötige Schlitzfläche: Zuluft unten, Abluft oben, gleiche Fläche, Schlitze der Standardreihe
      const [fIn, fOut]: CaseFace[] = upright ? ['front', 'back'] : ['front', 'top'], cIn = [...geo.faces[fIn].o] as V3, cOut = [...geo.faces[fOut].o] as V3
      if (!upright) cIn[2] = L.floorTop + 4
      const hChim = dot(cOut, up) - dot(cIn, up)
      const mk = (a: number): VentOpening[] => [[fIn, cIn], [fOut, cOut]].map(([f, c]) => ({ id: f as string, face: f as CaseFace, area: a, z: dot(c as V3, up), dz: 0, c: c as V3, w: SLOT_W, l: SLOT_L, t: thick(f as CaseFace) }))
      const airAt = (a: number) => run(mk(a), undefined).net.air
      const aMax = 0.4 * Math.min(areaOut(fOut), areaOut(fIn) * (upright ? 1 : 2)), best = airAt(aMax)
      if (best > target) suggestions.push(`Mit Schlitzen allein (Zuluft unten, Abluft ${highSide}, ${de(hChim, 0)} mm Höhenunterschied) ist ${de(target, 0)} °C nicht erreichbar – selbst mit ${de(aMax, 0)} mm² bleibt die Innenluft bei ca. ${de(best, 0)} °C. Ein Lüfter ist nötig.`)
      else {
        let lo = 0, hi3 = aMax
        for (let i = 0; i < 24; i++) { const m = (lo + hi3) / 2; if (airAt(m) > target) lo = m; else hi3 = m }
        const n = Math.ceil(hi3 / SLOT_AREA)
        suggestions.push(`Für Innenluft ≤ ${de(target, 0)} °C: je ca. ${de(Math.ceil(hi3 / 10) * 10, 0)} mm² Zuluft ${lowSide} und Abluft ${highSide}${hotRef && !upright ? ` über ${hotRef}` : ''} – das sind je etwa ${n} Schlitze 1,6 × 14 mm (Kamineffekt mit Reibung im Schlitz, ${de(hChim, 0)} mm Höhenunterschied, Ausflusszahl ${de(h.cd, 2)}).`)
      }
      // kleinster Lüfter, der das Ziel schafft und an seinem Platz ins Gehäuse passt
      if (!fanV || !fv) suggestions.push('Für einen Lüfter ist an diesem Gehäuse kein Platz (weder innen noch außen auf Rückwand oder Deckel).')
      else if (fv.air > target) suggestions.push(`Auch der Lüfter-Vorschlag (${fanV.size} mm) erreicht ${de(target, 0)} °C nicht (ca. ${de(fv.air, 0)} °C) – größere Öffnungen, einen stärkeren Lüfter oder weniger Leistung im Gehäuse vorsehen.`)
      else {
        const open = ventOpen.length ? ventOpen : mk(400)
        for (const sz of [...SIZES].reverse()) {
          const f = place([sz])
          if (!f) continue
          const t = run(open, f).net.air
          if (t <= target) { suggestions.push(`Ein Lüfter ${sz} mm (Klasse „normal", geschätzte Kennlinie) reicht für ≤ ${de(target, 0)} °C (ca. ${de(t, 0)} °C), blasend nach außen ${fanAt(f)}, Zuluft gegenüber unten – nicht direkt neben dem Lüfter.`); break }
        }
      }
    }
    if (vv && fv) {
      const gainV = closed.air - vv.air, gainF = closed.air - fv.air
      if (gainV < 0.5) suggestions.push(`Schlitze ${curOpen.length ? 'an diesen Stellen' : 'am vorgeschlagenen Ort'} kühlen praktisch nicht (${vv.flow.kind === 'single' ? 'kein Höhenunterschied zwischen Zu- und Abluft' : 'zu wenig Querschnitt oder Höhe'}); ein Lüfter senkt die Innenluft um ${de(gainF, 0)} K.`)
      else suggestions.push(`Wirkung auf die Innenluft: Schlitze ${de(gainV, 0)} K, Lüfter ${de(gainF, 0)} K kühler als geschlossen. ${gainF > gainV * 1.5 ? 'Der Lüfter bringt deutlich mehr.' : gainV >= gainF * 0.7 ? 'Schlitze reichen fast so weit wie der Lüfter – ohne Geräusch und Verschleiß.' : ''}`.trim())
    }
    if (hotRef && sugOpen.length && !upright) suggestions.push(`Abluft am meisten wirksam direkt über dem heißesten Bauteil ${hotRef} im Deckel, Zuluft möglichst tief an der nächsten Seitenwand (großer Höhenunterschied = mehr Kaminwirkung).`)
  }

  // ---------- Annahmen
  const f1 = (v: number) => de(v, 1), rA = range(0, [0, 0])
  assumptions.push(
    `Stationärer Endzustand, ${LAGE_LABEL[lage]}, ruhige Umgebungsluft ${f1(ta)} °C; Umgebungsflächen haben Umgebungstemperatur. ${lage === 'tisch' ? `Unterseite: Luftspalt ${s.feet?.on ? `der Füße ${f1(FOOT.h - 0.6)} mm` : 'der aufliegenden Fläche 0,2 mm'} und Tischplatte aus Holz (λ 0,15 W/(m·K)).` : upright ? 'Rückwand an der Montagefläche: gibt 0,5/0,9 der freien Fläche ab (Flächenfaktoren nach IEC TR 60890).' : 'Alle sechs Flächen frei.'}`,
    `Innenluft gut durchmischt (ein Knoten); Austrittsluft hat Innenlufttemperatur. Vergleich mit vier gemessenen Kunststoffgehäusen (110 × 180 × 165 mm und 180 × 180 × 165 mm, 5,4–12,1 W): Rechnung zwischen 32 % unter und 19 % über der gemessenen Erwärmung. Bereich hier: ${de(rA.lo, 0)}–${de(rA.hi, 0)} °C.`,
    `Platine: Platinen-Thermik mit der geschätzten Innenluft als Umgebung für die heißen Stellen; ihr Mittel folgt aus dem Netz. Konvektion an die Innenluft, Strahlung an Deckel und Boden; ist der Abstand zu Deckel oder Boden so klein, dass die Leitung durch den Luftspalt mehr trägt, zählt die Leitung.`,
    `Konvektion innen und außen: freie Konvektion an ebenen Platten je nach Lage (Jaffer, Thermo 3 (2023) 148–175), mit Lüfter ebene Platte laminar (Incropera 7.2), Strahlung mit ε = ${de(EPS, 2)} für Kunststoff und Lötstopplack (Richtwert, Spanne 0,85–0,95).`,
    `Wand: Wärmeleitung ${mat.id} λ = ${de(mat.k, 3)} W/(m·K)${mat.kEstimate ? ' (Schätzung)' : ''}, Füllgrad ${de(h.infill, 0)} % → ${de(kEff, 3)} W/(m·K) (${INFILL_SRC}). Stärke Wand ${de(s.wall, 2)} mm, Boden ${de(s.floor, 2)} mm, Deckel ${de(s.top, 2)} mm; Ecken, Rippen, Säulen und Steckeröffnungen vernachlässigt.`,
    `Dome: Wärmeleitung durch den Kunststoffring (Außen- minus Aufnahmedurchmesser) von der Platine zum Boden${geo.domes.length ? ` (${geo.domes.length} Dome, ${de(gDome * 1000, 1)} mW/K)` : ' – keine Dome'}; Messingeinsatz und Schraube vernachlässigt. Domkopf ≈ Platinentemperatur an der Stelle (obere Grenze).`,
    `Direkter Weg Bauteil → Wand nur bei Luftspalt ≤ ${GAP_MAX} mm: Leitung durch die ruhende Luft plus Strahlung zwischen parallelen Flächen; Bauteiloberseite ≈ Sperrschicht (eher zu warm für die Wand). Heiße Stelle in der Wand je Fläche mit der Wärme über diesen Spalt: exakte Lösung der Ausbreitung in einer dünnen Platte (Kreis gleicher Fläche) plus Gefälle durch die Wanddicke.`,
    `Schlitze: Auftrieb zwischen Zu- und Abluft über die neutrale Ebene (ohne Reibung gleich Q = Cd·A*·√(2·g·H·ΔT/Ti), ASHRAE Fundamentals; einzelne hohe Öffnung Q = Cd·A/3·√(g·h·ΔT/Ti), CIBSE AM10), Ausflusszahl Cd = ${de(h.cd, 2)}, dazu die Reibung im Schlitz (enge gedruckte Schlitze lassen bei kleinen Temperaturunterschieden deutlich weniger durch). Öffnungen nur im Deckel: kein gerichteter Luftwechsel, mit 0 gerechnet. Gehäuse sonst dicht.`,
    `Lüfter: Kennlinie linear zwischen freiblasend (Q_max) und abgesperrt (p_max) – echte Kennlinien haben einen Sattel und liegen in der Mitte meist darunter. Gegendruck: übrige Öffnungen (Blende mit Cd, Reibung); Schutzgitter, Filter und Auftrieb nicht enthalten. Motorwärme: innen eingebaut ganz in die Innenluft; außen aufgesetzt nur, wenn er hineinbläst.`,
    `Betriebsfall: ${h.load === 'typical' ? 'typisch (eigene Werte je Bauteil)' : 'Volllast (Leistungen aus der Thermik)'}; Bauteilgrenzen aus Datenblatt/Bauteilbibliothek, sonst Schätzwert der Bauform. Bauteile gelten als „knapp" unter 10 K Abstand.`,
    `Bereiche: ${SPANS.filter(x => !x.flow || r.flow.kind !== 'none').map(x => x.name).join(', ')}; örtliche Luft gegen das Mittel −${de(MIX_LO * 100, 0)}/+${de(MIX_HI * 100, 0)} % der Erwärmung; einzeln gerechnet und quadratisch zusammengezählt.`
  )
  if (r.flow.fan) assumptions.push(`Lüfter ${r.flow.fan.size} mm: Q_max ${de(r.flow.fan.qMax, 1)} m³/h, p_max ${de(r.flow.fan.pMax, 1)} Pa, ${de(r.flow.fan.pel, 2)} W – ${r.flow.fan.src}.`)

  const inputs: Input[] = [
    { name: 'Umgebungstemperatur', value: `${f1(ta)} °C`, trust: 'eingabe' },
    P > 0 ? { name: 'Verlustleistung im Gehäuse', value: `${de(P, 2)} W (${parts.length} Bauteil${parts.length > 1 ? 'e' : ''})`, trust: ranged ? 'gerechnet' : 'eingabe', source: (h.load === 'typical' ? 'typischer Betrieb, eigene Werte' : 'Volllast aus Strom & Wärme') + (ranged ? `; Bereich ${de(parts.reduce((a, p) => a + Math.min(p.power, p.pLo ?? p.power), 0), 2)} … ${de(parts.reduce((a, p) => a + Math.max(p.power, p.pHi ?? p.power), 0), 2)} W eingerechnet` : '') } : { name: 'Verlustleistung im Gehäuse', value: '', trust: 'fehlt', ask: 'Welche Leistung geben die warmen Bauteile ab (W)?' },
    ...noPower.map((ref): Input => ({ name: `Verlustleistung ${ref}`, value: '', trust: 'fehlt', ref, ask: `Welche Verlustleistung hat ${ref}? Ohne Angabe zählt es mit 0 W.` })),
    { name: 'Aufstellung', value: LAGE_LABEL[lage], trust: opts.lage ? 'eingabe' : 'geschaetzt', source: opts.lage ? undefined : 'aus den Merkmalen Füße, Laschen, Hutschiene', ...(opts.lage ? {} : { ask: 'Wie steht oder hängt das Gehäuse: auf dem Tisch, an der Wand, auf der Hutschiene oder frei?' }) },
    { name: `Wärmeleitfähigkeit ${mat.id}`, value: `${de(kEff, 3)} W/(m·K) bei ${de(h.infill, 0)} % Füllung`, trust: mat.kEstimate ? 'geschaetzt' : 'datenblatt', source: mat.kSrc },
    { name: 'Emissionsgrad', value: de(EPS, 2), trust: 'richtwert', source: 'Kunststoff und Lötstopplack 0,85–0,95' },
    ...(r.flow.kind === 'none' ? [] : [{ name: 'Ausflusszahl der Öffnungen', value: de(h.cd, 2), trust: 'richtwert' as const, source: 'scharfkantige Öffnung' }]),
    ...(r.flow.fan ? [{ name: 'Lüfterkennlinie', value: `${de(r.flow.fan.qMax, 1)} m³/h, ${de(r.flow.fan.pMax, 1)} Pa`, trust: r.flow.fan.estimate ? 'geschaetzt' as const : 'datenblatt' as const, source: r.flow.fan.src, ...(r.flow.fan.estimate ? { ask: 'Welche Datenblattwerte hat der Lüfter (max. Volumenstrom, max. Druck, Leistung)?' } : {}) }] : []),
    ...guessed.map((ref): Input => ({ name: `Höchsttemperatur ${ref}`, value: `${de(partTemps.find(p => p.ref === ref)!.tMax, 0)} °C`, trust: 'geschaetzt', ref, ask: `Welche höchste Sperrschichttemperatur nennt das Datenblatt von ${ref}?` })),
  ]
  const basis: Basis = {
    method: 'Knotennetz Platine → Innenluft → Wand → Umgebung mit einer mittleren Innenluft, stationär', ...(P > 0 ? rA : {}), inputs,
    limits: ['Stromwärme der Leiterbahnen nur, wenn sie als Leistung eingetragen ist', 'keine Sonneneinstrahlung, keine warmen Nachbargeräte, kein Einbau in ein weiteres Gehäuse', 'Undichtheiten an Steckern und Deckelfuge nicht gezählt (sichere Seite)', 'Temperaturverteilung in der Innenluft nur als Spanne', 'Erweichung nach HDT und Glasübergang; unter dauernder Schraubenkraft gibt der Kunststoff schon darunter langsam nach – dafür ist der eingestellte Abstand zur Erweichung da'],
  }

  // ---------- Satz
  const vLabel = current === 'closed' ? 'Mit Deckel und ohne Öffnungen' : current === 'vents' ? 'Mit den Lüftungsschlitzen' : 'Mit Lüfter'
  const hot = partTemps[0]
  const sentence = P > 0
    ? `${vLabel} erreicht die Innenluft ${de(air, 0)} °C (Bereich ${de(rA.lo, 0)}–${de(rA.hi, 0)} °C); ${mat.id} wird ab ca. ${de(soften, 0)} °C weich.${hot ? ` Am knappsten: ${hot.ref} mit ${de(hot.t, 0)} °C (Grenze ${de(hot.tMax, 0)} °C).` : ''}${worst ? ` Heißeste Kunststoffstelle: ${worst.what} ${de(worst.t, 0)} °C.` : ''}`
    : `Ohne Verlustleistung keine Aussage: Es wurde nichts gerechnet, alles steht auf Umgebungstemperatur (${de(ta, 0)} °C).`

  const hiT = Math.max(ta + 10, air, ...partTemps.map(p => p.t), ...spots.map(sp => sp.t), boardOut?.max ?? -Infinity)
  return {
    ambient: ta, material: mat, soften, reserve: h.reserve, target, kEff, load: h.load, totalPower: P,
    variants, current, air, basis, ...(P > 0 ? { plastic: { what: worst.what, t: worst.t, basis: { method: 'Wand, heiße Stellen vor nahen Bauteilen und Domköpfe', lo: plastic.find(p => p.what === worst.what)!.lo, hi: worstHi } } } : {}), lage, parts: partTemps, faces, spots,
    paths: { vent: r.net.qVent, walls: FACES.reduce((a, f) => a + faces[f].q, 0), direct: r.net.qDirect, domes: r.net.qDomes },
    ...(boardOut ? { board: boardOut } : {}),
    scale: { lo: Math.floor(ta), hi: Math.ceil(hiT / 5) * 5 },
    sentence, checks, suggestions, assumptions, missing, ...(curFan || !fanV ? {} : { fanSuggestion: fanV }), ms: Date.now() - t0
  }
}

/** Bauteile, nach deren Leistung gefragt wird, wenn noch keine eingetragen ist */
export function powerCandidates(boxes: PartBox[]): string[] {
  const kinds = new Set(['to220', 'dpak', 'relay', 'module', 'qfn', 'gullwing', 'to92', 'axial'])
  return boxes.filter(b => kinds.has(b.kind) || /^(U|Q|IC|VR|T|K|D)\d/i.test(b.ref) || /SOT-?223|DPAK|TO-?2/i.test(b.label))
    .map(b => b.ref).filter((r, i, a) => a.indexOf(r) === i).slice(0, 10)
}
