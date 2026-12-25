// Wärmerechnung der Platine: Erwärmung über die Zeit und Endzustand.
//
// Modell „lagen" (Standard): je Kupferlage ein Temperaturfeld (bei einer Lage je Außenseite eins), dicke FR4-Schichten
// unter den Außenlagen zusätzlich geteilt. In der Ebene leitet jedes Feld über sein Kupfer (Leiterbahnen, Flächen, Pads) und
// seinen Anteil am FR4 – je Zellgrenze Spalte für Spalte in Reihe gerechnet, damit Abstände zwischen Kupferflächen nicht
// verschmieren. Zwischen den Feldern leiten das FR4 und die Hülsen der Vias (Sacklöcher nur zwischen ihren Lagen) und
// Durchsteck-Pads (mit Lot und Stift). Bauteilwärme tritt an den Pads der Bestückungsseite ein, bei Wärmeflächen dort.
// Konvektion und Strahlung wirken je Seite und am Rand (film.ts), Zeitverlauf in adi.ts,
// Endzustand in steady.ts.
// Modell „2d": eine Temperatur über die ganze Dicke, Kupfer aller Lagen in einem Feld.
//
// Quellen der Stoffwerte
//  Kupfer   385 W/(m·K), 8960 kg/m³ · 385 J/(kg·K) (J. E. Graebner, Thermal Conductivity of Printed Wiring Boards,
//           Electronics Cooling 10/1995: Leiterplattenkupfer 385 ± 15 W/(m·K))
//  FR4      in der Ebene 0,6 W/(m·K), je nach Laminat 0,45 … 0,8: Messplatten der IPC-2152 0,488 (zitiert bei Csapody u. a., ISSE 2025),
//           „typisch 0,4 … 0,7" (D. Brooks, Signal Integrity Journal, Artikel 1406), 0,81 (Graebner, eine Probe). Die Mischungsregel
//           begrenzt nach oben: Glasanteil v (Volumen) 0,38 … 0,42 bei 43 … 47 % Harz, E-Glas 1,0 … 1,3, Harz 0,2 … 0,3 → höchstens
//           v·λGlas + (1 − v)·λHarz ≈ 0,5 … 0,7; mehr nur mit viel Glas (G-10CR 0,86, NIST) oder gefülltem Harz. Vorher stand hier 0,8:
//           Einzelne Bahnen kamen dadurch gegen die IPC-2152 rund 20 % zu kühl heraus (tests/thermalTracks.ts).
//           Quer 0,3 (TB379: 0,31; Isola 370HR: 0,4; Graebner 0,59 – die Angaben streuen, der kleinere Wert ist die sichere Seite)
//           Dichte 1850 kg/m³, Wärmekapazität 1100 J/(kg·K) (Richtwert; nur für den Zeitverlauf, nicht für den Endzustand)
//  Lot      SnAgCu 58 W/(m·K); Stifte von Durchsteck-Bauteilen als Messing 120 W/(m·K) angenommen
import { isPin, viaLayers, type Board, type Footprint, type Pad, type Vec2 } from '../model'
import { Raster, rasterCopper } from '../raster'
import { classify, type PkgInfo } from '../packages'
import { add, circlePoints, drillOutline, drillPos, padOutline, pointInPoly, polyArea, rotate } from '../geom'
import { viaPlatingOf } from '../rules'
import { barrelCopper, holeArea, soldered } from '../current/barrel'
import { stackupOf } from '../stackup'
import { INNER_CU, OUTER_CU, isInner } from '../edit/layers'
import type { Basis, Input } from '../calc/basis'
import { TAB_N, TAB_STEP, enclosureAir, filmTable, hConv, hRad, solveUp, type PlateSize } from './film'
import { MAX_M, film, stepperOf, toSteady, type ThermalSystem } from './adi'

const K_CU = 385
/** FR4 in der Ebene in W/(m·K), wenn der Wert des Laminats nicht bekannt ist */
export const K_FR4 = 0.6
/** FR4 quer zur Platine in W/(m·K) */
export const K_FR4_Z = 0.3
const K_SOLDER = 58, K_LEAD = 120
/** Kalibrierwert thtFactor, bei dem Durchsteck-Pads wie gerechnet leiten (so steht er auch in gespeicherten Projekten) */
export const THT_NORM = 4
const RC_CU = 8960 * 385, RC_FR4 = 1850 * 1100 // J/(m³·K)
/** FR4-Schichten unter einer Außenlage bekommen ab dieser Dicke (mm) zwei Zwischenebenen */
const Z_SPLIT = 0.6
/** Unsicherheiten (±, relativ) für den Bereich lo/hi: Konvektionsbeziehungen (film.ts: bis 16 % gegen Messreihen), Emissionsgrad
 *  0,85 … 0,95, Kupferdicke nach dem Ätzen und Galvanisieren, FR4 in der Ebene (0,45 … 0,8), FR4 quer (0,3 … 0,4, einzelne Messungen höher).
 *  Modell nach unten/oben aus dem Vergleich mit 53 veröffentlichten RθJA (tests/thermalJedec.ts, -v zeigt die Anteile für andere
 *  Werte): 87 % liegen im Bereich, von den gemessenen Platinen ohne den Sonderfall TPS7B82 im TO-252 97 %. Mehr Breite bringt nichts –
 *  die übrigen Fälle weichen im Inneren des Bauteils ab (welcher Anschluss die Wärme führt, wahrer Weg vom Chip zur Fahne). Größte
 *  verbliebene Abweichung der Platine selbst: 12 … 16 % zu kühl bei großen Innenflächen mit 36 Hülsen. Wärmewiderstand der Bauteile:
 *  Datenblattwert ±25 %, aus der Gehäuseform doppelt so unsicher */
const U_CONV = 0.15, U_RAD = 0.055, U_CU = 0.15, U_FR4 = 0.3, U_FR4Z = 0.3, U_RTH = 0.25
export const U_DOWN = 0.25, U_UP = 0.3

export interface ThermalSettings {
  ambient: number                 // °C
  cooling: 'natural' | 'forced'
  airSpeed: number                // m/s (bei forced)
  orientation: 'horizontal' | 'vertical'
  enclosure: boolean              // geschlossenes Gehäuse
  enclosureMargin: number         // mm Abstand Platine → Gehäusewand
  enclosureHeight: number         // mm Innenhöhe
  emissivity: number
  duration: number                // s
  frames: number
  maxCells: number
  outerCopperOz?: number          // überschreibt die Kupferdicke der Außenlagen
  /** Faktor auf die Konvektion; ohne Angabe 1 */
  convScale?: number
  /** Wärmemodell: 'lagen' (Standard) = ein Feld je Kupferlage; '2d' = Temperatur über die Dicke konstant */
  model?: 'lagen' | '2d'
  /** nur für Vergleiche: Faktor auf die Kopplung zwischen den Feldern (FR4 und Hülsen) */
  zCouple?: number
  /** längster Zeitschritt der Bilder in s; Standard 2, am Anfang kürzer */
  maxStep?: number
  /** Kalibrierung an Messungen (core/thermal/measure): FR4 quer in W/(m·K) statt K_FR4_Z */
  kFr4Z?: number
  /** FR4 in der Ebene in W/(m·K) statt K_FR4, wenn der Laminatwert bekannt ist */
  kFr4?: number
  /** Kalibrierung: Leitwert der Durchsteck-Pads im Verhältnis zum gerechneten (Hülse, Lot, Stift); THT_NORM = unverändert */
  thtFactor?: number
  /** Kalibrierung: Faktor auf den Wärmeübergang durch Konvektion (zusätzlich zu convScale) */
  convCal?: number
  /** Achse der Platine, längs der die Luft strömt bzw. die bei stehender Platine nach oben zeigt; ohne Angabe die längere Seite (sichere Seite) */
  flowAxis?: 'x' | 'y'
  /** feste Wärmeübergänge in W/(m²·K) statt der Beziehungen aus film.ts (eigene Messwerte, Prüffälle) */
  film?: { top: number; bottom: number; edge: number }
  /** false: ohne Vergleichsrechnung auf dem doppelt so groben Raster (dann kein Rasterfehler in basis) */
  gridCheck?: boolean
  /** kleinste Zellgröße in mm, Standard 0,25 */
  minCell?: number
}
export const defaultThermalSettings: ThermalSettings = {
  ambient: 25, cooling: 'natural', airSpeed: 1, orientation: 'horizontal',
  enclosure: false, enclosureMargin: 5, enclosureHeight: 25, emissivity: 0.9,
  duration: 600, frames: 80, maxCells: 45000
}

/** rb: Sperrschicht → Platine, ra: Sperrschicht → Umgebungsluft (fehlt/Infinity = kein Luftpfad). */
export interface PartPower {
  ref: string; power: number; theta?: number; tMax?: number; rb?: number; ra?: number
  /** Unsicherheit von rb (±, relativ), siehe ResolvedPart.uRb; ohne Angabe 0,25 (Datenblatt) bzw. 0,5 (rb aus der Gehäuseform geschätzt) */
  uRb?: number
  /** Bereich der Verlustleistung in W (AutoPower.basis lo/hi); ohne Angabe gilt power als genau */
  pLo?: number; pHi?: number
}

export interface PartResult {
  ref: string; power: number; theta: number; tMax: number
  ra: number              // K/W zum Luftpfad (Infinity = keiner)
  toBoard: number         // W, die im Endzustand in die Platine fließen
  board: Float32Array     // Platinentemperatur unter dem Bauteil je Frame
  junction: Float32Array  // Sperrschicht/Hotspot je Frame
  steadyBoard: number; steadyJunction: number
  /** Bestückungsseite; Platinentemperatur (board, steadyBoard) = Mittel an den Pads dieser Seite, wo die Wärme eintritt */
  side: 'top' | 'bottom'
  /** stationäre Temperatur der gegenüberliegenden Außenseite unter dem Bauteil (im Modell „2d" = steadyBoard) */
  steadyOther: number
  /** Vias und Durchsteck-Pads unter dem Bauteilkörper (thermische Verbindung durch die Platine) */
  viasUnder: number
  /** Bereich der Sperrschichttemperatur im Endzustand */
  basis?: Basis
}
/** Temperaturfeld des Modells: eine Außenseite, eine Innenlage oder (Modell „2d") die ganze Platine */
export interface ThermalField { name: string; side: 'top' | 'inner' | 'bottom' | 'all'; layers: string[] }
export interface ThermalResult {
  nx: number; ny: number; dx: number; ox: number; oy: number   // mm
  inside: Uint8Array
  coverage: Float32Array       // mittlere Kupferbelegung (0..1) der Außenlagen, zur Anzeige
  times: Float32Array
  frames: Float32Array[]       // °C je Zelle (höchster Wert über alle Felder)
  steady: Float32Array
  model: 'lagen' | '2d'
  fields: ThermalField[]
  /** je Feld: Bilder und Endzustand (Index wie fields) */
  layerFrames: Float32Array[][]
  layerSteady: Float32Array[]
  /** Hülsendicke (mm) und Abstände zwischen den Feldern (mm) der Rechnung */
  plating: number; gaps: number[]
  parts: PartResult[]
  ambientEff: number           // effektive Umgebungstemperatur (im Gehäuse höher)
  totalPower: number
  copperPower: number          // davon Stromwärme der Leiterbahnen
  tMin: number; tMax: number   // über alle Frames + stationär
  steadyMax: number
  hAvg: number                 // mittlerer Wärmeübergang W/(m²K) im Endzustand, beide Seiten zusammen
  /** abgegebene minus zugeführte Leistung im Endzustand, bezogen auf die zugeführte */
  balance: number
  /** Unterschied der Höchsttemperatur zum doppelt so groben Raster in K (Schätzung des Rasterfehlers); fehlt ohne gridCheck */
  gridErr?: number
  /** Verfahren, Eingaben und Bereich für steadyMax */
  basis?: Basis
  ms: number
}

/** Zusätzliche Wärmequelle als Raster (z. B. Stromwärme der Leiterbahnen), data in W je Zelle. */
export interface HeatMap { ox: number; oy: number; dx: number; nx: number; ny: number; data: Float32Array; /** Kupferlage der Wärme; fehlt sie, verteilt sie sich gleich auf alle Felder */ layer?: string }

// ------------------------------------------------------------------ Ebenen
interface Node { /** Tiefe im FR4 unter der Oberseite, mm */ s: number; layers: string[] }
/** Rechenebenen durch die Dicke: Kupferlagen (höchstens MAX_M) und mit fine Zwischenebenen in dicken Außenschichten */
function nodesOf(board: Board, fine: boolean): Node[] {
  const L = board.copperLayers, NL = L.length
  let nodes: Node[]
  if (NL < 2) {
    const S = Math.max(0.05, board.thickness - (L[0] ? cuThick(board, L[0]) : 0)), bot = L[0] === 'B.Cu'
    nodes = [{ s: 0, layers: bot ? [] : [...L] }, { s: S, layers: bot ? [...L] : [] }]
  } else {
    let diel = stackupOf(board).diel.map(d => d.h)
    if (diel.length !== NL - 1 || !diel.every(h => h > 0)) diel = Array.from({ length: NL - 1 }, () => board.thickness / (NL - 1))
    let s = 0
    nodes = L.map((l, i) => { if (i) s += diel[i - 1]; return { s, layers: [l] } })
    // zu viele Lagen: die am dichtesten beieinander liegenden Innenlagen teilen sich eine Ebene
    while (nodes.length > MAX_M) {
      let k = 1
      for (let i = 1; i < nodes.length - 2; i++) if (nodes[i + 1].s - nodes[i].s < nodes[k + 1].s - nodes[k].s) k = i
      nodes.splice(k, 2, { s: (nodes[k].s + nodes[k + 1].s) / 2, layers: [...nodes[k].layers, ...nodes[k + 1].layers] })
    }
  }
  // Unter einem Bauteil fällt die Temperatur dicht unter der Oberfläche am stärksten: dicke Schichten dort feiner teilen
  // (ohne das käme eine 4-mm-Quelle auf blankem FR4 12 % zu kühl heraus, so 2 %; tests/thermalRef.ts). Ein- und zweilagige Platinen
  // bekommen je Seite zwei Ebenen, die erste bei 6 % der Dicke: Mit nur einer bei 25 % kämen schmale Bahnen auf blankem FR4 gegen eine
  // räumliche Rechnung 9 % (0,5 mm breit) bzw. 6 % (1 mm) zu kühl heraus, so 5 % und 3 % (tests/thermalRef.ts)
  if (fine) for (const i of nodes.length > 2 ? [nodes.length - 2, 0] : [0]) {
    const a = nodes[i].s, d = nodes[i + 1].s - a
    const at = NL <= 2 ? [0.06, 0.25, 0.75, 0.94] : [0.25, 0.75]
    if (d > Z_SPLIT && nodes.length + at.length <= MAX_M) nodes.splice(i + 1, 0, ...at.map(q => ({ s: a + q * d, layers: [] })))
  }
  return nodes
}
/** Zahl der Rechenebenen durch die Dicke, für die Schätzung der Rechenzeit */
export const planesOf = (board: Board, model?: ThermalSettings['model']): number => model === '2d' ? 1 : nodesOf(board, true).length
const cuThick = (b: Board, l: string) => b.copperThickness[l] ?? (isInner(l) ? INNER_CU : OUTER_CU)

/** Felder des Lagenmodells (Kupferlagen von oben nach unten) mit FR4-Anteil und Abstand zum nächsten Feld in mm. */
export function thermalFields(board: Board): { fields: ThermalField[]; fieldOf: (layer: string) => number; share: number[]; gaps: number[] } {
  const nodes = nodesOf(board, false), last = nodes.length - 1, S = nodes[last].s
  const num = (l: string) => l.match(/\d+/)?.[0] ?? l
  const fields = nodes.map((n, i): ThermalField => i === 0 ? { name: 'Oberseite', side: 'top', layers: n.layers } : i === last ? { name: 'Unterseite', side: 'bottom', layers: n.layers }
    : { name: n.layers.length > 1 ? `Innenlagen ${n.layers.map(num).join(', ')}` : `Innenlage ${num(n.layers[0])}`, side: 'inner', layers: n.layers })
  return {
    fields, fieldOf: l => Math.max(0, fields.findIndex(f => f.layers.includes(l))),
    share: nodes.map((n, i) => ((i ? n.s - nodes[i - 1].s : 0) + (i < last ? nodes[i + 1].s - n.s : 0)) / 2 / S),
    gaps: nodes.slice(1).map((n, i) => n.s - nodes[i].s)
  }
}

// ------------------------------------------------------------------ Bauteile und Löcher
interface Grid { nx: number; ny: number; dx: number; ox: number; oy: number; inside: Uint8Array }

/** Zellen unter dem Bauteilkörper. */
function partCells(f: Footprint, pk: PkgInfo, g: Grid): number[] {
  const cells: number[] = []
  const c = add(rotate({ x: pk.cx, y: pk.cy }, f.rot), f.at)
  const hl = Math.max(pk.l, g.dx) / 2, hw = Math.max(pk.w, g.dx) / 2
  const R = Math.hypot(hl, hw)
  const i0 = Math.max(0, Math.floor((c.x - R - g.ox) / g.dx)), i1 = Math.min(g.nx - 1, Math.ceil((c.x + R - g.ox) / g.dx))
  const j0 = Math.max(0, Math.floor((c.y - R - g.oy) / g.dx)), j1 = Math.min(g.ny - 1, Math.ceil((c.y + R - g.oy) / g.dx))
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const p = rotate({ x: g.ox + (i + 0.5) * g.dx - c.x, y: g.oy + (j + 0.5) * g.dx - c.y }, -f.rot)
    if (Math.abs(p.x) <= hl && Math.abs(p.y) <= hw && g.inside[j * g.nx + i]) cells.push(j * g.nx + i)
  }
  if (!cells.length) {
    const i = Math.min(g.nx - 1, Math.max(0, Math.floor((c.x - g.ox) / g.dx))), j = Math.min(g.ny - 1, Math.max(0, Math.floor((c.y - g.oy) / g.dx)))
    if (g.inside[j * g.nx + i]) cells.push(j * g.nx + i)
  }
  return cells
}

/** Zellen der Platine unter einem Vieleck, jede so oft, wie Stützpunkte des Vielecks (gleich verteilt) in ihr liegen */
function cellsIn(o: Vec2[], g: Grid): number[] {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  for (const q of o) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y) }
  const h = Math.max(Math.min(g.dx / 3, Math.min(x1 - x0, y1 - y0) / 4), Math.max(x1 - x0, y1 - y0) / 80), hits: number[] = []
  if (!(h > 0)) return hits
  const kx = Math.max(1, Math.round((x1 - x0) / h)), ky = Math.max(1, Math.round((y1 - y0) / h))
  for (let j = 0; j < ky; j++) for (let i = 0; i < kx; i++) {
    const x = x0 + (i + 0.5) * (x1 - x0) / kx, y = y0 + (j + 0.5) * (y1 - y0) / ky
    if (!pointInPoly(x, y, o)) continue
    const ci = Math.floor((x - g.ox) / g.dx), cj = Math.floor((y - g.oy) / g.dx)
    if (ci >= 0 && cj >= 0 && ci < g.nx && cj < g.ny && g.inside[cj * g.nx + ci]) hits.push(cj * g.nx + ci)
  }
  return hits
}

/** Wo die Wärme eines Bauteils in die Platine geht: seine Pads nach Fläche, bei einer Wärmefläche (Pad mindestens doppelt so groß
 *  wie die mittlere) nur diese und was am selben Netz hängt. Ohne Pads die Fläche unter dem Körper. Anteile je Zelle, Summe 1. */
function heatEntry(f: Footprint, pk: PkgInfo, g: Grid): { c: number; w: number }[] {
  let pads = f.pads.filter(p => isPin(p)).map(p => { const o = padOutline(p); return { p, o, a: Math.abs(polyArea(o)) } }).filter(x => x.a > 0)
  // Vias in der Wärmefläche (als Pads gezeichnet) zählen nicht als eigene Anschlüsse
  pads = pads.filter(x => !inBigPad(f, x.p))
  if (pads.length > 2) {
    const a = pads.map(x => x.a).sort((x, y) => x - y), mid = a[a.length >> 1]
    const big = pads.filter(x => x.a >= 2 * mid)
    // Anschlüsse am Netz der Wärmefläche hängen am selben Leitblech (SOT-223: Pin 2 und Fahne, Leistungs-SO-8: alle Drains)
    if (big.length && big.length <= pads.length / 3) pads = pads.filter(x => big.includes(x) || x.p.net > 0 && big.some(y => y.p.net === x.p.net))
  }
  const m = new Map<number, number>()
  let sum = 0
  for (const { o, a } of pads) {
    const hits = cellsIn(o, g)
    for (const c of hits) m.set(c, (m.get(c) ?? 0) + a / hits.length)
    if (hits.length) sum += a
  }
  if (sum > 0) return [...m].map(([c, w]) => ({ c, w: w / sum }))
  const cells = partCells(f, pk, g)
  return cells.map(c => ({ c, w: 1 / cells.length }))
}
/** Kleines Durchsteck-Pad in einer größeren Lötfläche desselben Bauteils = Via der Wärmefläche, kein Anschluss mit Stift */
function inBigPad(f: Footprint, p: Pad): boolean {
  return p.type === 'thru' && !!p.drill && p.drill.d <= 0.6 && f.pads.some(q => q !== p && q.type !== 'thru' && q.net === p.net && isPin(q) && pointInPoly(p.at.x, p.at.y, padOutline(q)))
}

/** Durchsteck-Pad mit eingelötetem Stift: k·A in W·mm/K. Das Lochmaß ist das fertige Loch, die Kupferwand liegt außen herum
 *  (current/barrel.ts). Der Stift füllt das Loch bis auf 0,3 mm Spiel (geschätzt), das Lot den Rest. */
function leadKA(d: number, w: number, t: number): number {
  const a = Math.min(d, w), hole = holeArea(d, w)
  const pin = Math.min(hole, Math.PI / 4 * Math.max(0.4 * a, a - 0.3) ** 2 + Math.abs(d - w) * Math.max(0.4 * a, a - 0.3))
  return K_CU * barrelCopper(d, t, w) + K_LEAD * pin + K_SOLDER * (hole - pin)
}

// ------------------------------------------------------------------ Wärmeabgabe
interface Air {
  tab: Float64Array
  /** Bezug der Tabellen (dort gibt die Platine nichts ab), Luft an den Bauteilen, °C */
  ref: number; air: number
  /** bei 30 K Übertemperatur: gesamter Übergang; Anteil einer senkrechten Bauteilwand (sieht nur zur Hälfte ins Freie) */
  h30: number; wall: number
  /** Anteile von Konvektion und Strahlung bei 30 K, Mittel beider Seiten */
  hc: number; hr: number
}
function airOf(board: Board, s: ThermalSettings, P: number, plate: PlateSize): Air {
  const v = s.cooling === 'forced' ? Math.max(0, s.airSpeed) : 0, conv = (s.convScale ?? 1) * (s.convCal ?? 1)
  if (s.film) {
    const f = s.film, tab = new Float64Array(3 * TAB_N)
    tab.fill(f.top, 0, TAB_N); tab.fill(f.bottom, TAB_N, 2 * TAB_N); tab.fill(f.edge, 2 * TAB_N)
    return { tab, ref: s.ambient, air: s.ambient, h30: (f.top + f.bottom) / 2, wall: 1, hc: (f.top + f.bottom) / 2, hr: 0 }
  }
  const up = s.orientation === 'vertical' ? 'vertical' as const : 'up' as const, down = s.orientation === 'vertical' ? 'vertical' as const : 'down' as const
  let ta = s.ambient, ref = ta, wall = ta, eps = s.emissivity
  if (s.enclosure) {
    const m = 2e-3 * Math.max(0, s.enclosureMargin), h = Math.max(1, s.enclosureHeight) * 1e-3
    const w = (board.bbox.maxX - board.bbox.minX) * 1e-3 + m, l = (board.bbox.maxY - board.bbox.minY) * 1e-3 + m
    const e = enclosureAir(P, s.ambient, { w, l, h }, 2 * plate.areaPerPerimeter * plate.perimeter!, plate, Math.max(1e-3, (h - board.thickness * 1e-3) / 2), s.emissivity, v, conv)
    ta = e.air; wall = e.wall; eps = e.eps
  }
  /** Wärmestrom in W/m² einer Seite bei t °C */
  const c = (face: 'up' | 'down' | 'vertical', t: number) => conv * hConv(face, plate, Math.abs(t - ta), ta, v) * (t - ta)
  const r = (t: number) => hRad(eps, t, wall) * (t - wall)
  if (s.enclosure && ta > wall) ref = solveUp(t => c(up, t) + c(down, t) + 2 * r(t), wall, ta)
  // im Gehäuse haben Luft und Wand verschiedene Temperaturen: nahe am Bezug wäre q/ΔT nicht sinnvoll, dort Wert bei 5 K
  const near = s.enclosure ? 5 : 0
  const side = (q: (t: number) => number) => filmTable(d => { const x = Math.max(near, d); return q(ref + x) / x })
  const tab = new Float64Array(3 * TAB_N)
  tab.set(side(t => c(up, t) + r(t)), 0); tab.set(side(t => c(down, t) + r(t)), TAB_N)
  // Rand: gehört zum selben Körper, daher mit dem Mittel beider Seiten (für sich allein gäbe der schmale Streifen mehr ab)
  tab.set(side(t => (c(up, t) + c(down, t)) / 2 + r(t)), 2 * TAB_N)
  const i30 = 30 / TAB_STEP, h30 = (tab[i30] + tab[TAB_N + i30]) / 2, hr = r(ref + 30) / 30, hc = h30 - hr
  return { tab, ref, air: ta, h30, wall: (hc + 0.5 * hr) / h30, hc, hr }
}

// ------------------------------------------------------------------ Aufbau des Gleichungssystems
interface PartSetup { p: PartPower; rb: number; ra: number; side: 'top' | 'bottom'; node: number; at: { c: number; w: number }[]; vias: number }
interface Setup {
  sys: ThermalSystem; g: Grid; nodes: Node[]; coverage: Float32Array; parts: PartSetup[]
  /** Ebene jedes Felds der Anzeige */
  fieldNode: number[]
  total: number; copper: number; air: Air; ta: number
  /** Anteil des FR4 am Leiten in der Ebene, Mittel über die Platine */
  fr4: number
}

/** Umriss für die Rechnung: Außenkontur und Ausschnitte; ohne Umriss das umgebende Rechteck */
function loopsOf(b: Board): Vec2[][] {
  const { minX, minY, maxX, maxY } = b.bbox
  if (!(maxX > minX && maxY > minY) || !Number.isFinite(maxX - minX + maxY - minY)) throw new Error('Wärmerechnung: Die Platine hat keine Ausdehnung.')
  return b.outline[0]?.length >= 3 ? b.outline.filter(o => o.length >= 3) : [[{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }]]
}
const loopLen = (o: Vec2[]) => o.reduce((a, p, i) => a + Math.hypot(p.x - o[(i + 1) % o.length].x, p.y - o[(i + 1) % o.length].y), 0)

function setup(board: Board, powers: PartPower[], s: ThermalSettings, heatMaps: HeatMap[], dx: number): Setup {
  const pad = 0.5, SS = 4
  const W = board.bbox.maxX - board.bbox.minX + 2 * pad, H = board.bbox.maxY - board.bbox.minY + 2 * pad
  const nx = Math.ceil(W / dx), ny = Math.ceil(H / dx), n = nx * ny
  const ox = board.bbox.minX - pad, oy = board.bbox.minY - pad
  const mk = () => new Raster(nx * SS, ny * SS, ox, oy, SS / dx)
  const loops = loopsOf(board)

  // --- Umriss ---
  const ro = mk()
  loops.forEach((o, i) => ro.fillPoly(o, i ? 0 : 1))
  const inside = new Uint8Array(n)
  let cells = 0
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let k = 0
    for (let b = 0; b < SS; b++) for (let a = 0; a < SS; a++) k += ro.data[(j * SS + b) * ro.w + i * SS + a]
    if (2 * k >= SS * SS) { inside[j * nx + i] = 1; cells++ }
  }
  if (!cells) throw new Error('Wärmerechnung: Der Platinenumriss ist leer.')
  const g: Grid = { nx, ny, dx, ox, oy, inside }
  const dxm = dx * 1e-3, A = dxm * dxm
  // Treppen am Rand: Fläche und Randlänge auf die wirklichen Maße bringen
  const area = loops.reduce((a, o, i) => a + (i ? -1 : 1) * Math.abs(polyArea(o)), 0), perim = loops.reduce((a, o) => a + loopLen(o), 0)
  const kA = Math.min(1.25, Math.max(0.8, area / (cells * dx * dx)))
  let stair = 0
  const open = new Uint8Array(n)
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const c = j * nx + i
    if (!inside[c]) continue
    open[c] = (i > 0 && inside[c - 1] ? 0 : 1) + (i + 1 < nx && inside[c + 1] ? 0 : 1) + (j > 0 && inside[c - nx] ? 0 : 1) + (j + 1 < ny && inside[c + nx] ? 0 : 1)
    stair += open[c]
  }

  // --- Ebenen ---
  const flat = s.model === '2d'
  let nodes = nodesOf(board, !flat)
  const S = nodes[nodes.length - 1].s
  const fr4 = flat ? [S] : nodes.map((k, i) => ((i ? k.s - nodes[i - 1].s : 0) + (i + 1 < nodes.length ? nodes[i + 1].s - k.s : 0)) / 2)
  if (flat) nodes = [{ s: 0, layers: [...board.copperLayers] }]
  const m = nodes.length, nodeOf = (l: string) => nodes.findIndex(k => k.layers.includes(l))
  const fieldNode = flat ? [0] : nodes.flatMap((k, i) => k.layers.length || i === 0 || i === m - 1 ? [i] : [])

  // --- Leiten in der Ebene, Wärmekapazität ---
  const gx = new Float64Array(m * n), gy = new Float64Array(m * n), C = new Float64Array(m * n), thick = new Float64Array(m)
  const coverage = new Float32Array(n), L = board.copperLayers
  let cuKt = 0
  const colX = new Float64Array(n * SS), rowY = new Float64Array(n * SS)
  nodes.forEach((node, f) => {
    colX.fill((s.kFr4 ?? K_FR4) * fr4[f] * 1e-3); rowY.fill((s.kFr4 ?? K_FR4) * fr4[f] * 1e-3)
    const o = f * n
    for (let c = 0; c < n; c++) C[o + c] = RC_FR4 * fr4[f] * 1e-3 * A * kA
    thick[f] = fr4[f]
    for (const layer of node.layers) {
      const outer = layer === 'F.Cu' || layer === 'B.Cu', t = outer && s.outerCopperOz ? s.outerCopperOz * 0.035 : cuThick(board, layer)
      thick[f] += t
      const r = mk(), kt = K_CU * t * 1e-3 / SS
      rasterCopper(board, layer, r)
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const c = j * nx + i
        let k = 0
        for (let b = 0; b < SS; b++) { const row = (j * SS + b) * r.w + i * SS; for (let a = 0; a < SS; a++) if (r.data[row + a]) { colX[c * SS + a] += kt; rowY[c * SS + b] += kt; k++ } }
        C[o + c] += k / (SS * SS) * RC_CU * t * 1e-3 * A * kA
        if (inside[c]) cuKt += k / (SS * SS) * K_CU * t / cells
        if (outer) coverage[c] += k / (SS * SS) / Math.max(1, L.filter(l => l === 'F.Cu' || l === 'B.Cu').length)
      }
    }
    // Von Zellmitte zu Zellmitte: Spalten (Breite dx/SS) in Reihe, in jeder Spalte Kupfer und FR4 nebeneinander
    const half = (a: Float64Array, c: number, from: number) => { let r = 0; for (let k = from; k < from + SS / 2; k++) r += 1 / (SS * a[c * SS + k]); return r }
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const c = j * nx + i
      if (!inside[c]) continue
      if (i + 1 < nx && inside[c + 1]) gx[o + c] = 1 / (half(colX, c, SS / 2) + half(colX, c + 1, 0))
      if (j + 1 < ny && inside[c + nx]) gy[o + c] = 1 / (half(rowY, c, SS / 2) + half(rowY, c + nx, 0))
    }
  })

  // --- Leiten durch die Platine: FR4 und Hülsen ---
  const gz = new Float64Array((m - 1) * n), zc = s.zCouple ?? 1, plating = viaPlatingOf(board).mm
  const cellAt = (x: number, y: number) => { const i = Math.floor((x - ox) / dx), j = Math.floor((y - oy) / dx); return i >= 0 && j >= 0 && i < nx && j < ny && inside[j * nx + i] ? j * nx + i : -1 }
  const holes = new Uint16Array(n)
  const len = nodes.slice(1).map((k, i) => (k.s - nodes[i].s) * 1e-3)
  for (let f = 0; f < m - 1; f++) for (let c = 0; c < n; c++) if (inside[c]) gz[f * n + c] = (s.kFr4Z ?? K_FR4_Z) * A / len[f] * zc
  /** Leitwert kA (W·mm/K) von Ebene a bis b auf die Zellen des Lochs verteilen */
  const barrel = (hole: Vec2[], at: Vec2, a: number, b: number, kA: number) => {
    const hits = cellsIn(hole, g), c = cellAt(at.x, at.y)
    for (const h of hits) for (let f = a; f < b; f++) gz[f * n + h] += kA / hits.length * 1e-6 / len[f] * zc
    if (c >= 0 && a <= 0 && b >= m - 1) holes[c]++
  }
  for (const v of board.vias) if (v.drill > 0) {
    const l = viaLayers(v, L).map(nodeOf), a = v.span && !flat ? l[0] : 0, b = v.span && !flat ? l[l.length - 1] : m - 1
    barrel(circlePoints(v.at, v.drill / 2, 12), v.at, a, b, K_CU * barrelCopper(v.drill, plating))
  }
  const tht = (s.thtFactor ?? THT_NORM) / THT_NORM
  for (const f of board.footprints) for (const p of f.pads) if (p.type === 'thru' && p.drill && p.drill.d > 0) {
    const w = p.drill.w && p.drill.w > 0 ? p.drill.w : p.drill.d
    // ohne Bauteil („nicht bestücken", Befestigungsloch) fehlen Stift und Lot, dann leitet nur die Kupferwand
    barrel(drillOutline(p), drillPos(p), 0, m - 1, inBigPad(f, p) || !soldered(f) ? K_CU * barrelCopper(p.drill.d, plating, w) : tht * leadKA(p.drill.d, w, plating))
  }

  // --- Quellen ---
  const Q = new Float64Array(m * n), Gx = new Float64Array(m * n)
  let copper = 0
  const cuNodes = fieldNode.filter(f => nodes[f].layers.length)
  for (const hm of heatMaps) {
    const k = hm.layer !== undefined ? nodeOf(hm.layer) : -1, to = k >= 0 ? [k] : cuNodes
    for (let j = 0; j < hm.ny; j++) for (let i = 0; i < hm.nx; i++) {
      const w = hm.data[j * hm.nx + i]
      if (!(w > 0)) continue
      const c = cellAt(hm.ox + (i + 0.5) * hm.dx, hm.oy + (j + 0.5) * hm.dx)
      if (c < 0) continue
      for (const f of to) Q[f * n + c] += w / to.length
      copper += w
    }
  }
  const byRef = new Map(board.footprints.map(f => [f.ref, f]))
  const found = powers.flatMap(p => { const f = byRef.get(p.ref); return f && p.power > 0 ? [{ p, f, pk: classify(f) }] : [] })
  const total = copper + found.reduce((a, x) => a + x.p.power, 0)

  // --- Wärmeabgabe ---
  const bw = (board.bbox.maxX - board.bbox.minX) * 1e-3, bh = (board.bbox.maxY - board.bbox.minY) * 1e-3, outer = loopLen(loops[0]) * 1e-3
  const plate = { areaPerPerimeter: Math.max(1e-3, area * 1e-6 / outer), perimeter: outer, short: Math.max(2e-3, Math.min(bw, bh)), flow: Math.max(2e-3, s.flowAxis === 'x' ? bw : s.flowAxis === 'y' ? bh : Math.max(bw, bh)) }
  const air = airOf(board, s, total, plate)
  const aTop = new Float64Array(n), aBot = new Float64Array(n), aEdge = new Float64Array(m * n)
  for (let c = 0; c < n; c++) if (inside[c]) {
    aTop[c] = aBot[c] = A * kA
    if (open[c]) for (let f = 0; f < m; f++) aEdge[f * n + c] = open[c] * dx * thick[f] * 1e-6 * perim / (stair * dx)
  }
  // Bauteilkörper: geben über Deckfläche und Wände ab, gebremst vom Wärmewiderstand zur Platine (Reihenschaltung). Eine Wand
  // strahlt nur zur Hälfte ins Freie (Sichtfaktor 0,5). Bauteile mit eigenem Weg zur Luft (ra) tun das über ra.
  const own = new Map(found.filter(x => x.p.ra !== undefined && x.p.ra > 0 && Number.isFinite(x.p.ra)).map(x => [x.p.ref, x]))
  const mul = [new Float64Array(n).fill(1), new Float64Array(n).fill(1)]
  for (const f of board.footprints) {
    if (f.dnp) continue   // nicht bestückt: kein Gehäuse, das kühlt
    const pk = classify(f)
    if (pk.kind === 'none' || !(pk.h > 0)) continue
    const lw = pk.l * pk.w, cs = partCells(f, pk, g)
    if (!cs.length || !(lw > 0)) continue
    const as = lw + air.wall * 2 * (pk.l + pk.w) * pk.h, rf = 1 / (air.h30 * as * 1e-6), eta = rf / (rf + Math.max(0, pk.theta))
    const fac = own.has(f.ref) ? (f.pads.some(p => p.type === 'thru') ? 1 : 0) : eta * as / lw
    const k = Math.max(0, 1 + (fac - 1) * lw / Math.max(lw, cs.length * dx * dx)), u = mul[f.side === 'bottom' ? 1 : 0]
    for (const c of cs) u[c] = fac < 1 ? Math.min(u[c], k) : Math.max(u[c], k)
  }
  for (let c = 0; c < n; c++) { aTop[c] *= mul[0][c]; aBot[c] *= mul[1][c] }

  // --- Bauteilwärme: Knotengleichung der Sperrschicht eliminiert, in die Platine fließt
  //     Qb = P·ra/(ra+rb) + (Tluft − Tb)/(ra+rb)  → feste Quelle und linearer Verlust (implizit gelöst)
  const parts: PartSetup[] = []
  for (const { p, f, pk } of found) {
    const at = heatEntry(f, pk, g)
    if (!at.length) continue
    const rb = Math.max(0.05, p.rb ?? p.theta ?? pk.theta), ra = p.ra !== undefined && p.ra > 0 ? p.ra : Infinity
    const side = f.side === 'bottom' ? 'bottom' : 'top', node = side === 'bottom' ? m - 1 : 0, free = Number.isFinite(ra)
    for (const { c, w } of at) {
      Q[node * n + c] += w * (free ? (p.power * ra + air.air - air.ref) / (ra + rb) : p.power)
      if (free) Gx[node * n + c] += w / (ra + rb)
    }
    parts.push({ p, rb, ra, side, node, at, vias: partCells(f, pk, g).reduce((a, c) => a + holes[c], 0) })
  }
  const sys: ThermalSystem = { nx, ny, m, inside, gx, gy, gz, C, Q, Gx, T: new Float64Array(m * n).fill(air.ref), aTop, aBot, aEdge, tab: air.tab, Ta: air.ref }
  const fr4Kt = (s.kFr4 ?? K_FR4) * S
  return { sys, g, nodes, coverage, parts, fieldNode, fr4: fr4Kt / (fr4Kt + cuKt), total: copper + parts.reduce((a, x) => a + x.p.power, 0), copper, air, ta: air.air }
}

const partT = (T: Float64Array, pt: PartSetup, n: number) => pt.at.reduce((a, x) => a + x.w * T[pt.node * n + x.c], 0)
/** Wärmestrom in die Platine und Sperrschichttemperatur bei Platinentemperatur tb */
const junctionOf = (pt: PartSetup, tb: number, ta: number) => { const qb = Number.isFinite(pt.ra) ? (pt.p.power * pt.ra + ta - tb) / (pt.ra + pt.rb) : pt.p.power; return { qb, tj: tb + qb * pt.rb } }

// ------------------------------------------------------------------ Rechnung
export function simulateThermal(
  board: Board, powers: PartPower[], settings: ThermalSettings,
  onProgress?: (f: number) => void,
  heatMaps: HeatMap[] = []
): ThermalResult {
  const t0 = Date.now(), s = settings
  const W = board.bbox.maxX - board.bbox.minX + 1, H = board.bbox.maxY - board.bbox.minY + 1
  const dx = Math.max(s.minCell ?? 0.25, Math.sqrt(W * H / Math.max(1, s.maxCells)))
  const u = setup(board, powers, s, heatMaps, dx)
  const { sys, g, parts, fieldNode, ta } = u, { nx, ny, m, inside } = sys, n = nx * ny
  const st = stepperOf(sys)
  const flat = s.model === '2d'
  const fields: ThermalField[] = flat ? [{ name: 'Platine', side: 'all', layers: [...board.copperLayers] }] : thermalFields(board).fields

  // --- Zeitverlauf ---
  const nf = Math.max(1, Math.round(s.frames) || 1), frameDt = Math.max(0, s.duration) / nf
  const times = new Float32Array(nf + 1), frames: Float32Array[] = [], layerFrames: Float32Array[][] = fields.map(() => [])
  const partRes: PartResult[] = parts.map(pt => ({
    ref: pt.p.ref, power: pt.p.power, theta: pt.rb, tMax: pt.p.tMax ?? 125, ra: pt.ra, toBoard: pt.p.power,
    board: new Float32Array(nf + 1), junction: new Float32Array(nf + 1), steadyBoard: 0, steadyJunction: 0, side: pt.side, steadyOther: 0, viasUnder: pt.vias
  }))
  const layer = (T: Float64Array, f: number) => Float32Array.from(T.subarray(f * n, (f + 1) * n))
  const maxField = (T: Float64Array) => {
    const o = new Float32Array(n)
    for (let c = 0; c < n; c++) { let v = T[c]; for (const f of fieldNode) if (T[f * n + c] > v) v = T[f * n + c]; o[c] = v }
    return o
  }
  const record = (k: number, t: number) => {
    const T = st.T()
    times[k] = t
    frames.push(maxField(T))
    fieldNode.forEach((f, i) => layerFrames[i].push(layer(T, f)))
    parts.forEach((pt, i) => { const tb = partT(T, pt, n); partRes[i].board[k] = tb; partRes[i].junction[k] = junctionOf(pt, tb, ta).tj })
  }
  record(0, 0)
  for (let k = 1; k <= nf; k++) {
    // gestaffelter Zeitschritt: am Anfang (Einschalten der Quellen) kurz, später bis maxStep – bei 2 s weicht jede Zelle der
    // Demo-Platine um höchstens 0,5 K von einem Lauf mit 0,5 s ab, die Bauteile um 0,13 K (bei 110 K Erwärmung)
    const hk = Math.min(s.maxStep ?? 2, Math.max(0.125, (k - 1) * frameDt / 16)), sub = Math.max(1, Math.ceil(frameDt / hk))
    st.steps(sub, frameDt / sub)
    record(k, k * frameDt)
    onProgress?.(k / nf * 0.8)
  }

  // --- Endzustand ---
  let done = 0.8
  toSteady(st, u.total, 1e-4, r => { done = Math.min(0.92, done + 0.03); if (r > 1e-4) onProgress?.(done) })
  const T = st.T().slice(), steady = maxField(T), layerSteady = fieldNode.map(f => layer(T, f))
  let tMin = Infinity, tMax = -Infinity, steadyMax = -Infinity, hot = 0, sum = 0, cnt = 0, hSum = 0, heat = 0, fed = 0
  for (let c = 0; c < n; c++) if (inside[c]) {
    if (steady[c] > steadyMax) { steadyMax = steady[c]; hot = c }
    const last = (m - 1) * n + c, ht = film(sys.tab, 0, T[c] - sys.Ta), hb = film(sys.tab, 1, T[last] - sys.Ta)
    hSum += ht + hb
    heat += ht * sys.aTop[c] * (T[c] - sys.Ta) + hb * sys.aBot[c] * (T[last] - sys.Ta)
    for (let f = 0; f < m; f++) { const fc = f * n + c; heat += (film(sys.tab, 2, T[fc] - sys.Ta) * sys.aEdge[fc] + sys.Gx[fc]) * (T[fc] - sys.Ta); fed += sys.Q[fc] }
    for (const f of fieldNode) { sum += T[f * n + c]; cnt++ }
  }
  for (const fr of [...layerFrames.flat(), ...layerSteady]) for (let i = 0; i < n; i++) if (inside[i]) { if (fr[i] < tMin) tMin = fr[i]; if (fr[i] > tMax) tMax = fr[i] }
  parts.forEach((pt, i) => {
    const tb = partT(T, pt, n), j = junctionOf(pt, tb, ta), r = partRes[i]
    r.steadyBoard = tb; r.steadyJunction = j.tj; r.toBoard = j.qb
    r.steadyOther = partT(T, { ...pt, node: m - 1 - pt.node }, n)
  })

  // --- Vergleichsrechnungen, nur Endzustand ---
  const endOf = (ps: PartPower[], h: number, tol: number) => {
    const c = setup(board, ps, s, heatMaps, h), cs = stepperOf(c.sys), cn = c.sys.nx * c.sys.ny
    toSteady(cs, c.total, tol)
    const ct = cs.T()
    let max = -Infinity
    for (const f of c.fieldNode) for (let k = 0; k < cn; k++) if (c.sys.inside[k] && ct[f * cn + k] > max) max = ct[f * cn + k]
    return { max, parts: new Map(c.parts.map(p => { const tb = partT(ct, p, cn); return [p.p.ref, { tb, tj: junctionOf(p, tb, c.ta).tj }] })) }
  }
  // Rasterfehler: gleiche Rechnung mit doppelt so großen Zellen
  const rough = s.gridCheck !== false && u.total > 0 ? endOf(powers, 2 * dx, 1e-3) : undefined
  const gridErr = rough && Math.abs(rough.max - steadyMax), partErr = partRes.map(r => rough ? Math.abs((rough.parts.get(r.ref)?.tb ?? r.steadyBoard) - r.steadyBoard) : 0)
  // Bereich der Leistungen: alle Bauteile zugleich an der unteren bzw. oberen Grenze, die Stromwärme bleibt. So schlägt nur der Anteil
  // der Bauteile durch – auch wenn dadurch eine andere Stelle die heißeste wird.
  const ranged = !flat && parts.some(x => x.p.pLo !== undefined || x.p.pHi !== undefined)
  const ends = ranged ? ([-1, 1] as const).map(k => endOf(powers.map(p => p.power > 0 ? { ...p, power: k < 0 ? Math.max(1e-9, Math.min(p.power, p.pLo ?? p.power)) : Math.max(p.power, p.pHi ?? p.power) } : p), dx, 1e-4)) : []
  const byPower = (now: number, t: (e: ReturnType<typeof endOf>) => number | undefined): number[] => ranged ? ends.map(e => Math.abs((t(e) ?? now) - now)) : [0, 0]

  // --- Bereich und Herkunft ---
  const mean = cnt ? sum / cnt - ta : 0
  // ± in K: mittlere Erwärmung folgt fast umgekehrt dem Wärmeübergang (Exponent 0,9), die örtliche Überhöhung der Wurzel aus
  // Wärmeübergang und Kupferdicke (Rippe: θ ∝ 1/√(h·k·t)); dz = Unterschied zur Gegenseite. Geprüft in tests/thermalRef.ts.
  // Im Modell „2d" fehlt der Unterschied durch die Dicke ganz – dafür lässt sich kein Bereich angeben.
  const span = (t: number, [dn, up]: number[]) => flat ? {} : { lo: Math.max(ta, t - dn), hi: t + up }
  const range = (rise: number, dz: number, grid: number, extra = 0) => {
    const uh = Math.hypot(U_CONV * u.air.hc, U_RAD * u.air.hr) / (u.air.hc + u.air.hr), local = Math.max(0, rise - mean)
    const known = Math.hypot(0.9 * uh * Math.min(mean, rise), 0.5 * local * Math.hypot(uh, U_CU * (1 - u.fr4), U_FR4 * u.fr4), U_FR4Z * dz, grid, extra)
    return [Math.hypot(known, U_DOWN * rise), Math.hypot(known, U_UP * rise)]
  }
  const wider = (d: number[], e: number[]) => d.map((x, k) => Math.hypot(x, e[k]))
  partRes.forEach((r, i) => {
    const d = range(r.steadyBoard - ta, Math.abs(r.steadyBoard - r.steadyOther), partErr[i] ?? 0, (parts[i].p.uRb ?? (parts[i].p.rb === undefined ? 2 : 1) * U_RTH) * Math.abs(r.steadyJunction - r.steadyBoard))
    r.basis = { method: 'Temperatur an den Pads plus Leistung zur Platine mal Wärmewiderstand', ...span(r.steadyJunction, wider(d, byPower(r.steadyJunction, e => e.parts.get(r.ref)?.tj))) }
  })
  const d = range(steadyMax - ta, Math.abs(T[hot] - T[(m - 1) * n + hot]), gridErr ?? 0)
  const basis = u.total > 0 ? { ...basisOf(board, powers, s, u), ...span(steadyMax, wider(d, byPower(steadyMax, e => e.max))) } : undefined
  onProgress?.(1)
  const pos = fieldNode.map(f => u.nodes[f].s)
  return {
    nx, ny, dx, ox: g.ox, oy: g.oy, inside, coverage: u.coverage, times, frames, steady, parts: partRes,
    model: flat ? '2d' : 'lagen', fields, layerFrames, layerSteady, plating: viaPlatingOf(board).mm, gaps: pos.slice(1).map((z, i) => z - pos[i]),
    ambientEff: ta, totalPower: u.total, copperPower: u.copper, tMin, tMax, steadyMax, hAvg: hSum / Math.max(1, cnt / fieldNode.length),
    balance: fed > 0 ? heat / fed - 1 : 0, gridErr, basis, ms: Date.now() - t0
  }
}

const de = (v: number, k = 2) => v.toLocaleString('de-DE', { maximumFractionDigits: k })
/** Verfahren, Eingaben mit Herkunft und Grenzen der Rechnung */
function basisOf(board: Board, powers: PartPower[], s: ThermalSettings, u: Setup): Basis {
  const inputs: Input[] = [{ name: 'Umgebungstemperatur', value: `${de(s.ambient, 1)} °C`, trust: 'eingabe' }]
  const w = board.bbox.maxX - board.bbox.minX, h = board.bbox.maxY - board.bbox.minY, uneven = Math.max(w, h) > 1.2 * Math.min(w, h)
  if (s.film) inputs.push({ name: 'Wärmeübergang', value: `oben ${de(s.film.top, 1)}, unten ${de(s.film.bottom, 1)} W/(m²·K)`, trust: 'eingabe' })
  else {
    const forced = s.cooling === 'forced', axis = forced || s.orientation === 'vertical'
    inputs.push({ name: 'Kühlung', value: forced ? `Luftstrom ${de(s.airSpeed, 1)} m/s` : s.orientation === 'vertical' ? 'freie Konvektion, Platine senkrecht' : 'freie Konvektion, Platine waagrecht', trust: 'eingabe' })
    if (axis) inputs.push({
      name: forced ? 'Richtung des Luftstroms' : 'Seite, die nach oben zeigt', value: `längs ${de(s.flowAxis === 'x' ? w : s.flowAxis === 'y' ? h : Math.max(w, h), 1)} mm`, trust: s.flowAxis ? 'eingabe' : 'geschaetzt',
      ...(!s.flowAxis && uneven ? { ask: forced ? 'Strömt die Luft längs der langen oder der kurzen Seite? Gerechnet ist die lange (ungünstiger).' : 'Welche Seite zeigt nach oben? Gerechnet ist die lange (ungünstiger).' } : {})
    })
    inputs.push({ name: 'Emissionsgrad der Oberflächen', value: de(s.emissivity), trust: 'richtwert', source: 'Lacke und Kunststoffe im Infraroten 0,85 … 0,95; blankes Metall unter 0,1' })
    if (s.enclosure) inputs.push({ name: 'Innenluft im Gehäuse', value: `${de(u.ta, 1)} °C`, trust: 'geschaetzt', source: 'geschlossenes Kunststoffgehäuse, frei stehend, ohne Lüftungsschlitze' })
  }
  const kz = s.kFr4Z ?? K_FR4_Z
  inputs.push({ name: 'Wärmeleitfähigkeit FR4', value: `in der Ebene ${de(s.kFr4 ?? K_FR4)}, quer ${de(kz, 3)} W/(m·K)`, trust: s.kFr4 !== undefined || s.kFr4Z !== undefined && s.kFr4Z !== K_FR4_Z ? 'eingabe' : 'richtwert', source: 'je nach Laminat in der Ebene 0,45 … 0,8 (IPC-2152: 0,488; Graebner 1995: 0,81), quer 0,3 … 0,6' })
  const noCu = board.copperLayers.filter(l => board.copperThickness[l] === undefined && !(s.outerCopperOz && !isInner(l)))
  inputs.push(noCu.length ? { name: 'Kupferdicke', value: noCu.map(l => `${l} ${de(cuThick(board, l) * 1000, 1)} µm`).join(', '), trust: 'geschaetzt', ask: 'Welche Kupferdicke hat die Platine (außen und innen)?' }
    : { name: 'Kupferdicke', value: board.copperLayers.map(l => `${l} ${de((s.outerCopperOz && !isInner(l) ? s.outerCopperOz * 0.035 : cuThick(board, l)) * 1000, 1)} µm`).join(', '), trust: 'platine' })
  const st = board.copperLayers.length > 1 ? stackupOf(board) : undefined
  if (st) inputs.push({ name: 'Lagenaufbau', value: st.name, trust: st.assumed ? 'geschaetzt' : 'platine', ...(st.assumed && board.copperLayers.length > 2 ? { ask: 'Welcher Lagenaufbau wird bestellt? Die Abstände der Kupferlagen bestimmen die Wärmeverteilung.' } : {}) })
  const pl = viaPlatingOf(board)
  if (board.vias.length) inputs.push({ name: 'Kupferdicke der Hülsen', value: `${de(pl.mm * 1000, 0)} µm`, trust: 'richtwert', source: pl.source })
  const known = new Set(board.footprints.map(f => f.ref)), lost = powers.filter(p => p.power > 0 && !known.has(p.ref))
  for (const p of lost) inputs.push({ name: `Verlustleistung ${p.ref}`, value: '', trust: 'fehlt', ref: p.ref, ask: `${p.ref} gibt es auf der Platine nicht – seine ${de(p.power)} W fehlen in der Rechnung.` })
  if (powers.some(p => p.pLo !== undefined || p.pHi !== undefined)) {
    const sum = (k: 'pLo' | 'pHi' | 'power') => powers.reduce((a, p) => a + (known.has(p.ref) ? p[k] ?? p.power : 0), 0)
    inputs.push({ name: 'Verlustleistung der Bauteile', value: `${de(sum('power'))} W, Bereich ${de(sum('pLo'))} … ${de(sum('pHi'))} W`, trust: 'gerechnet', source: 'Herkunft je Bauteil in der Leistungsliste' })
  }
  const nl = u.nodes.length
  return {
    method: `Wärmeleitung im Raster ${de(u.g.dx)} mm mit ${nl === 1 ? 'einer Temperatur über die Dicke' : `${nl} Ebenen durch die Dicke`}; Konvektion je Seite nach Jaffer 2023, Strahlung nach Stefan-Boltzmann`,
    inputs,
    limits: [
      ...(nl === 1 ? ['Temperatur über die Dicke gemittelt: Unter Bauteilen ohne Vias ist die Oberseite wärmer als hier angezeigt (Demo-Platine: 137 statt 91 °C). Für Bauteiltemperaturen das Lagenmodell nehmen.'] : []),
      'Abgleich mit Messungen: Wärmeflächen und kleine Gehäuse auf JEDEC-Platinen im Mittel ohne einseitigen Fehler, einzelne Fälle ±15 %; große Innenflächen mit vielen Hülsen bis 16 % zu kühl. Einzelne Leiterbahnen auf Platinen mit wenig Kupfer hängen vom Laminat ab (IPC-2152: rund 10 % wärmer als mit dem hier angesetzten FR4).',
      ...(s.kFr4 === undefined && u.fr4 > 0.3 ? ['Wenig Kupfer auf der Platine: Die Temperatur hängt stark davon ab, wie gut das Laminat in der Ebene leitet (0,45 … 0,8 W/(m·K), hier 0,6 angesetzt). Der Bereich berücksichtigt das.'] : []),
      'RθJC (unten) aus dem Datenblatt gilt für eine ideale Kühlplatte. Auf einer Platine kann der Weg vom Chip zur Wärmefläche deutlich schlechter sein: Beim TPS7B82-Q1 im TO-252 fehlen gegen gemessene Platinen rund 12 K/W. Bei knapper Auslegung die Sperrschicht messen.',
      'Bauteile schatten sich gegenseitig nicht ab; Nachbargeräte, Kabel und Verschraubungen als Wärmeweg fehlen.',
      'Wärme tritt gleichmäßig an den Pads ein; welche Anschlüsse eines ICs mehr leiten, ist nicht erfasst.',
      'Leistungen ohne Bereich gelten als genau; Kupfer und Halbleiter ändern ihre Verluste mit der Temperatur.',
      'Luftdruck wie auf Meereshöhe; in 2000 m Höhe ist die Konvektion rund 10 % schwächer.'
    ]
  }
}
