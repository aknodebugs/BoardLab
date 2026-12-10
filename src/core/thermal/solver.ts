// Transiente Wärmesimulation der Platine.
//
// Modell „lagen" (Standard): je Außenseite ein Temperaturfeld, bei Mehrlagenplatinen dazu eines für alle Innenlagen
// zusammen. In der Ebene leitet jedes Feld über sein Kupfer (Leiterbahnen, Flächen, Pads, Vias) und seinen Anteil am FR4;
// zwischen den Feldern leitet das FR4 quer zur Platine (K_FR4_Z) und parallel dazu die Kupferhülse jedes Vias bzw.
// Durchsteck-Pads (Hülsendicke aus den Regeln). Bauteilwärme geht in das Feld der Bestückungsseite, Konvektion und
// Strahlung wirken an beiden Außenseiten. Zeitintegration: ADI (Peaceman-Rachford) in der Ebene, in jedem Halbschritt
// mit der z-Kopplung implizit (Block-Thomas längs der Linie) – unbedingt stabil, der Endzustand ist exakt der des
// vollen Gleichungssystems.
// Modell „2d" (Grenzfall, bis 0.7.1 einziges Modell): Temperatur über die Dicke konstant (Biot-Zahl << 1), Leitfähigkeit
// aus dem Kupfer ALLER Lagen plus FR4 in einem Feld.
import type { Board, Footprint } from '../model'
import { Raster, rasterCopper, rasterOutline } from '../raster'
import { classify, type PkgInfo } from '../packages'
import { add, rotate } from '../geom'
import { thermalNative, thermalLayersNative } from '../native/kernels'
import { barrelArea, viaPlatingOf } from '../rules'
import { stackupOf } from '../stackup'
import { THT_BARREL_FACTOR } from '../current/solver'

const K_CU = 385, K_FR4 = 0.35           // W/(m·K)  (FR4 in der Ebene)
/** FR4 quer zur Platine in W/(m·K) – geschätzt: übliche Datenblattwerte liegen bei 0,25…0,4 (z. B. Isola, Panasonic). */
export const K_FR4_Z = 0.3
const RC_CU = 8960 * 385, RC_FR4 = 1850 * 1100 // J/(m³·K)
const SIGMA = 5.670374e-8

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
  /** Faktor auf die Konvektion (z. B. 0,7 für eingeschlossene Luft); ohne Angabe 1 bzw. 0,7 bei enclosure */
  convScale?: number
  /** Wärmemodell: 'lagen' (Standard) = Felder je Außenseite und Innenlagen; '2d' = Temperatur über die Dicke konstant */
  model?: 'lagen' | '2d'
  /** nur für Vergleiche: Faktor auf die Kopplung zwischen den Feldern (FR4 und Hülsen) */
  zCouple?: number
  /** längster Zeitschritt der Bilder in s; Standard 0,5 (Modell „2d") bzw. 1 (Modell „lagen", dort am Anfang kürzer) */
  maxStep?: number
  /** Kalibrierung an Messungen (core/thermal/measure): FR4 quer in W/(m·K) statt K_FR4_Z */
  kFr4Z?: number
  /** Kalibrierung: Faktor Durchsteck-Pad gegen eine leere Hülse statt THT_BARREL_FACTOR */
  thtFactor?: number
  /** Kalibrierung: Faktor auf den Wärmeübergang durch Konvektion (zusätzlich zu convScale) */
  convCal?: number
}
export const defaultThermalSettings: ThermalSettings = {
  ambient: 25, cooling: 'natural', airSpeed: 1, orientation: 'horizontal',
  enclosure: false, enclosureMargin: 5, enclosureHeight: 25, emissivity: 0.9,
  duration: 600, frames: 80, maxCells: 45000
}

/** rb: Sperrschicht → Platine, ra: Sperrschicht → Umgebungsluft (fehlt/Infinity = kein Luftpfad). */
export interface PartPower { ref: string; power: number; theta?: number; tMax?: number; rb?: number; ra?: number }

export interface PartResult {
  ref: string; power: number; theta: number; tMax: number
  ra: number              // K/W zum Luftpfad (Infinity = keiner)
  toBoard: number         // W, die im Endzustand in die Platine fließen
  board: Float32Array     // Platinentemperatur unter dem Bauteil je Frame
  junction: Float32Array  // Sperrschicht/Hotspot je Frame
  steadyBoard: number; steadyJunction: number
  /** Bestückungsseite; Platinentemperatur (board, steadyBoard) gilt für das Feld dieser Seite */
  side: 'top' | 'bottom'
  /** stationäre Temperatur der gegenüberliegenden Außenseite unter dem Bauteil (im Modell „2d" = steadyBoard) */
  steadyOther: number
  /** Vias und Durchsteck-Pads unter dem Bauteilkörper (thermische Verbindung durch die Platine) */
  viasUnder: number
}
/** Temperaturfeld des Modells: eine Außenseite, alle Innenlagen zusammen oder (Modell „2d") die ganze Platine */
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
  hAvg: number                 // mittlerer Wärmeübergang W/(m²K), beide Seiten
  ms: number
}

/** Zusätzliche Wärmequelle als Raster (z. B. Stromwärme der Leiterbahnen), data in W je Zelle. */
export interface HeatMap { ox: number; oy: number; dx: number; nx: number; ny: number; data: Float32Array; /** Kupferlage der Wärme; fehlt sie, verteilt sie sich gleich auf alle Felder */ layer?: string }

export interface ThermalGrid {
  nx: number; ny: number; dx: number; ox: number; oy: number
  inside: Uint8Array; kt: Float64Array; ct: Float64Array; coverage: Float32Array
}

export function buildGrid(board: Board, maxCells: number, outerOz?: number): ThermalGrid {
  const pad = 0.5
  const W = board.bbox.maxX - board.bbox.minX + 2 * pad, H = board.bbox.maxY - board.bbox.minY + 2 * pad
  const dx = Math.max(0.25, Math.sqrt(W * H / maxCells))
  const nx = Math.ceil(W / dx), ny = Math.ceil(H / dx)
  const ox = board.bbox.minX - pad, oy = board.bbox.minY - pad
  const ss = dx >= 0.75 ? 4 : 3
  const n = nx * ny
  const down = (r: Raster): Float32Array => {
    const out = new Float32Array(n)
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      let s = 0
      for (let b = 0; b < ss; b++) { const row = (j * ss + b) * r.w + i * ss; for (let a = 0; a < ss; a++) s += r.data[row + a] }
      out[j * nx + i] = s / (ss * ss)
    }
    return out
  }
  const ro = new Raster(nx * ss, ny * ss, ox, oy, ss / dx)
  rasterOutline(board, ro)
  const insideF = down(ro)
  const inside = new Uint8Array(n)
  for (let i = 0; i < n; i++) inside[i] = insideF[i] >= 0.5 ? 1 : 0

  const kt = new Float64Array(n), ct = new Float64Array(n)
  const coverage = new Float32Array(n)
  const tB = board.thickness * 1e-3
  kt.fill(K_FR4 * tB); ct.fill(RC_FR4 * tB)
  const outer = board.copperLayers.filter(l => l === 'F.Cu' || l === 'B.Cu')
  for (const layer of board.copperLayers) {
    const r = new Raster(nx * ss, ny * ss, ox, oy, ss / dx)
    rasterCopper(board, layer, r)
    const cov = down(r)
    const isOuter = layer === 'F.Cu' || layer === 'B.Cu'
    const t = (isOuter && outerOz ? outerOz * 0.035 : board.copperThickness[layer] ?? 0.035) * 1e-3
    for (let i = 0; i < n; i++) {
      kt[i] += cov[i] * K_CU * t
      ct[i] += cov[i] * RC_CU * t
      if (isOuter) coverage[i] += cov[i] / Math.max(1, outer.length)
    }
  }
  return { nx, ny, dx, ox, oy, inside, kt, ct, coverage }
}

/** Zellen unter dem Bauteilkörper. */
function partCells(f: Footprint, pk: PkgInfo, g: ThermalGrid): number[] {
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

export function simulateThermal(
  board: Board, powers: PartPower[], settings: ThermalSettings,
  onProgress?: (f: number) => void,
  heatMaps: HeatMap[] = []
): ThermalResult {
  return settings.model === '2d' || board.copperLayers.length < 2
    ? simulate2d(board, powers, settings, onProgress, heatMaps)
    : simulateLayers(board, powers, settings, onProgress, heatMaps)
}

/** Vias und Durchsteck-Pads in den Zellen (Anzahl je Zelle) – für die Anzeige „Vias unter dem Bauteil" */
function viaCount(board: Board, g: { nx: number; ny: number; dx: number; ox: number; oy: number }): Uint16Array {
  const cnt = new Uint16Array(g.nx * g.ny)
  const at = (x: number, y: number) => { const i = Math.floor((x - g.ox) / g.dx), j = Math.floor((y - g.oy) / g.dx); return i >= 0 && j >= 0 && i < g.nx && j < g.ny ? j * g.nx + i : -1 }
  for (const v of board.vias) if (v.drill > 0) { const c = at(v.at.x, v.at.y); if (c >= 0) cnt[c]++ }
  for (const f of board.footprints) for (const p of f.pads) if (p.type === 'thru' && p.drill) { const c = at(p.at.x, p.at.y); if (c >= 0) cnt[c]++ }
  return cnt
}

function simulate2d(
  board: Board, powers: PartPower[], settings: ThermalSettings,
  onProgress?: (f: number) => void,
  heatMaps: HeatMap[] = []
): ThermalResult {
  const t0 = Date.now()
  const s = settings
  const g = buildGrid(board, s.maxCells, s.outerCopperOz)
  const { nx, ny, inside, kt, ct } = g
  const n = nx * ny
  const dxm = g.dx * 1e-3, A = dxm * dxm

  // --- Quellen und Bauteile ---
  const Q = new Float64Array(n)
  const areaFactor = new Float64Array(n).fill(2) // Ober- und Unterseite
  const byRef = new Map(board.footprints.map(f => [f.ref, f]))
  const parts: { p: PartPower; pk: PkgInfo; cells: number[]; rb: number; ra: number; side: 'top' | 'bottom' }[] = []
  const Gx = new Float64Array(n) // zusätzlicher Leitwert Zelle → Umgebung über Bauteile mit Luftpfad
  let totalPower = 0
  for (const f of board.footprints) {
    const pk = classify(f)
    if (pk.kind === 'none') continue
    const cells = partCells(f, pk, g)
    // Bauteiloberfläche vergrößert die wärmeabgebende Fläche
    const extra = Math.min(1.5, (2 * (pk.l + pk.w) * pk.h) / Math.max(pk.l * pk.w, 0.5) * 0.5)
    for (const c of cells) areaFactor[c] = Math.max(areaFactor[c], 2 + extra)
  }
  for (const p of powers) {
    const f = byRef.get(p.ref)
    if (!f || !(p.power > 0)) continue
    const pk = classify(f)
    const cells = partCells(f, pk, g)
    if (!cells.length) continue
    const rb = Math.max(0.05, p.rb ?? p.theta ?? pk.theta)
    const ra = p.ra !== undefined && p.ra > 0 ? p.ra : Infinity
    // Knotengleichung der Sperrschicht eliminiert: in die Platine fließt
    //   Qb = P·ra/(ra+rb) + (Ta − Tb)/(ra+rb)   → konstante Quelle + linearer Verlust (implizit gelöst)
    const src = Number.isFinite(ra) ? p.power * ra / (ra + rb) : p.power
    for (const c of cells) { Q[c] += src / cells.length; if (Number.isFinite(ra)) Gx[c] += 1 / ((ra + rb) * cells.length) }
    totalPower += p.power
    parts.push({ p, pk, cells, rb, ra, side: f.side === 'bottom' ? 'bottom' : 'top' })
  }

  // Stromwärme der Leiterbahnen auf das Thermikraster umlegen
  let copperPower = 0
  for (const hm of heatMaps) {
    for (let j = 0; j < hm.ny; j++) for (let i = 0; i < hm.nx; i++) {
      const w = hm.data[j * hm.nx + i]
      if (!(w > 0)) continue
      const ti = Math.floor((hm.ox + (i + 0.5) * hm.dx - g.ox) / g.dx), tj = Math.floor((hm.oy + (j + 0.5) * hm.dx - g.oy) / g.dx)
      if (ti < 0 || tj < 0 || ti >= nx || tj >= ny || !inside[tj * nx + ti]) continue
      Q[tj * nx + ti] += w; copperPower += w
    }
  }
  totalPower += copperPower

  // --- Randbedingungen ---
  const bw = (board.bbox.maxX - board.bbox.minX) * 1e-3, bh = (board.bbox.maxY - board.bbox.minY) * 1e-3
  const L = Math.max(0.01, Math.min(bw, bh))
  let Ta = s.ambient
  let convScale = (s.convScale ?? 1) * (s.convCal ?? 1)
  if (s.enclosure) {
    const m = s.enclosureMargin * 1e-3, eh = s.enclosureHeight * 1e-3
    const ew = bw + 2 * m, el = bh + 2 * m
    const Aenc = 2 * (ew * el + ew * eh + el * eh)
    Ta = s.ambient + totalPower / (10 * Aenc) // Gehäuseaußenwand: ~10 W/m²K (Konvektion + Strahlung)
    convScale = (s.convScale ?? 0.7) * (s.convCal ?? 1)             // eingeschlossene Luft zirkuliert schlechter
  }
  const TaK = Ta + 273.15
  const hForced = 3.86 * Math.sqrt(Math.max(0.05, s.airSpeed) / L) // laminare Plattenströmung, je Seite
  const natC = s.orientation === 'vertical' ? 1.42 : (1.32 + 0.59) / 2 // je Seite gemittelt

  // Leitwerte zwischen Nachbarzellen (harmonisches Mittel)
  const gx = new Float64Array(n), gy = new Float64Array(n)
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const c = j * nx + i
    if (!inside[c]) continue
    if (i + 1 < nx && inside[c + 1]) gx[c] = 2 * kt[c] * kt[c + 1] / (kt[c] + kt[c + 1])
    if (j + 1 < ny && inside[c + nx]) gy[c] = 2 * kt[c] * kt[c + nx] / (kt[c] + kt[c + nx])
  }
  const C = new Float64Array(n)
  for (let i = 0; i < n; i++) C[i] = ct[i] * A

  let T: Float64Array = new Float64Array(n).fill(Ta)
  // Zeitschritte im Rust-Kern (bitgleich); ohne Kern rechnet step() unten in TypeScript
  const nat = thermalNative(nx, ny, inside, { gx, gy, C, Q, areaFactor, Gx, T }, {
    Ta, TaK, L, natC, hForced, convScale, epsSigma: s.emissivity * SIGMA, A, forced: s.cooling === 'forced'
  })
  const Tn = new Float64Array(n)
  const Hh = new Float64Array(n)
  const m = Math.max(nx, ny)
  const aa = new Float64Array(m), bb = new Float64Array(m), cc = new Float64Array(m), dd = new Float64Array(m)
  let hSum = 0, hCnt = 0

  const updateH = () => {
    hSum = 0; hCnt = 0
    for (let i = 0; i < n; i++) {
      if (!inside[i]) { Hh[i] = 0; continue }
      const dT = Math.max(0.5, T[i] - Ta)
      // (dT/L)^0,25 als doppelte Wurzel: korrekt gerundet, daher im Rust-Kern bitgleich (Math.pow ist es nicht)
      const nat = natC * Math.sqrt(Math.sqrt(dT / L))
      const hc = (s.cooling === 'forced' ? Math.max(hForced, nat) : nat) * convScale
      const TK = T[i] + 273.15
      const hr = s.emissivity * SIGMA * (TK * TK + TaK * TaK) * (TK + TaK)
      const h = hc + hr
      Hh[i] = h * A * areaFactor[i] + Gx[i]
      hSum += h * 2; hCnt++
    }
  }
  const thomas = (len: number) => {
    for (let i = 1; i < len; i++) { const w = aa[i] / bb[i - 1]; bb[i] -= w * cc[i - 1]; dd[i] -= w * dd[i - 1] }
    dd[len - 1] /= bb[len - 1]
    for (let i = len - 2; i >= 0; i--) dd[i] = (dd[i] - cc[i] * dd[i + 1]) / bb[i]
  }
  const step = (dt: number) => {
    const r = 2 / dt
    updateH()
    // Halbschritt 1: x implizit
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const c = j * nx + i
        if (!inside[c]) { aa[i] = 0; cc[i] = 0; bb[i] = 1; dd[i] = Ta; continue }
        const gl = i > 0 ? gx[c - 1] : 0, gr = gx[c]
        const gu = j > 0 ? gy[c - nx] : 0, gd = gy[c]
        aa[i] = -gl; cc[i] = -gr
        bb[i] = C[c] * r + gl + gr + Hh[c]
        dd[i] = C[c] * r * T[c] + (gu ? gu * (T[c - nx] - T[c]) : 0) + (gd ? gd * (T[c + nx] - T[c]) : 0) + Q[c] + Hh[c] * Ta
      }
      thomas(nx)
      for (let i = 0; i < nx; i++) Tn[j * nx + i] = dd[i]
    }
    // Halbschritt 2: y implizit
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) {
        const c = j * nx + i
        if (!inside[c]) { aa[j] = 0; cc[j] = 0; bb[j] = 1; dd[j] = Ta; continue }
        const gl = i > 0 ? gx[c - 1] : 0, gr = gx[c]
        const gu = j > 0 ? gy[c - nx] : 0, gd = gy[c]
        aa[j] = -gu; cc[j] = -gd
        bb[j] = C[c] * r + gu + gd + Hh[c]
        dd[j] = C[c] * r * Tn[c] + (gl ? gl * (Tn[c - 1] - Tn[c]) : 0) + (gr ? gr * (Tn[c + 1] - Tn[c]) : 0) + Q[c] + Hh[c] * Ta
      }
      thomas(ny)
      for (let j = 0; j < ny; j++) T[j * nx + i] = dd[j]
    }
  }

  const frames: Float32Array[] = []
  const times = new Float32Array(s.frames + 1)
  const vc = viaCount(board, g)
  const partRes: PartResult[] = parts.map(({ p, rb, ra, side, cells }) => ({
    ref: p.ref, power: p.power, theta: rb, tMax: p.tMax ?? 125, ra, toBoard: p.power,
    board: new Float32Array(s.frames + 1), junction: new Float32Array(s.frames + 1), steadyBoard: 0, steadyJunction: 0,
    side, steadyOther: 0, viasUnder: cells.reduce((a, c) => a + vc[c], 0)
  }))
  const partBoardT = (cells: number[]) => { let m = 0; for (const c of cells) m += T[c]; return m / cells.length }
  /** Wärmestrom in die Platine und Sperrschichttemperatur bei Platinentemperatur tb. */
  const junction = (i: number, tb: number) => {
    const { rb, ra, p } = parts[i]
    const qb = Number.isFinite(ra) ? (p.power * ra + Ta - tb) / (ra + rb) : p.power
    return { qb, tj: tb + qb * rb }
  }
  const record = (k: number, t: number) => {
    times[k] = t
    frames.push(Float32Array.from(T))
    parts.forEach((pt, i) => { const tb = partBoardT(pt.cells); partRes[i].board[k] = tb; partRes[i].junction[k] = junction(i, tb).tj })
  }
  record(0, 0)
  const frameDt = s.duration / s.frames
  const sub = Math.max(1, Math.ceil(frameDt / (s.maxStep ?? 0.5)))
  for (let k = 1; k <= s.frames; k++) {
    if (nat) { nat.steps(sub, frameDt / sub); T = nat.T() } else for (let i = 0; i < sub; i++) step(frameDt / sub)
    record(k, k * frameDt)
    onProgress?.(k / s.frames * 0.8)
  }
  if (nat) { hSum = nat.hSum(); hCnt = nat.hCnt() }
  const hAvg = hCnt ? hSum / hCnt : 0

  // --- stationärer Zustand: weiterrechnen mit wachsendem Zeitschritt ---
  if (nat) {
    for (let it = 0; (it = nat.steady(it)) >= 0;) onProgress?.(0.8 + 0.2 * (it - 1) / 400)
    T = nat.T()
  } else {
    let dt = 1
    const prev = new Float64Array(n)
    for (let it = 0; it < 400; it++) {
      prev.set(T)
      step(dt)
      let d = 0
      for (let i = 0; i < n; i++) { const e = Math.abs(T[i] - prev[i]); if (e > d) d = e }
      if (dt >= 60 && d < 0.002) break
      dt = Math.min(dt * 1.25, 120)
      if (it % 20 === 0) onProgress?.(0.8 + 0.2 * it / 400)
    }
  }
  const steady = Float32Array.from(T)
  let tMin = Infinity, tMax = -Infinity, steadyMax = -Infinity
  for (let i = 0; i < n; i++) if (inside[i]) { if (steady[i] > steadyMax) steadyMax = steady[i] }
  for (const fr of [...frames, steady]) for (let i = 0; i < n; i++) if (inside[i]) { if (fr[i] < tMin) tMin = fr[i]; if (fr[i] > tMax) tMax = fr[i] }
  parts.forEach((pt, i) => { const tb = partBoardT(pt.cells); const j = junction(i, tb); partRes[i].steadyBoard = tb; partRes[i].steadyOther = tb; partRes[i].steadyJunction = j.tj; partRes[i].toBoard = j.qb })
  onProgress?.(1)

  return {
    nx, ny, dx: g.dx, ox: g.ox, oy: g.oy, inside, coverage: g.coverage, times, frames, steady, parts: partRes,
    model: '2d', fields: [{ name: 'Platine', side: 'all', layers: [...board.copperLayers] }], layerFrames: [frames], layerSteady: [steady],
    plating: viaPlatingOf(board).mm, gaps: [],
    ambientEff: Ta, totalPower, copperPower, tMin, tMax, steadyMax, hAvg, ms: Date.now() - t0
  }
}

// ------------------------------------------------------------------ Modell „lagen"

/** Felder des Lagenmodells: Oberseite, (alle Innenlagen), Unterseite – mit FR4-Anteil und Abstand zum nächsten Feld. */
export function thermalFields(board: Board): { fields: ThermalField[]; fieldOf: (layer: string) => number; share: number[]; gaps: number[] } {
  const L = board.copperLayers, NL = L.length
  let diel = stackupOf(board).diel.map(d => d.h)
  if (diel.length !== NL - 1 || !diel.every(h => h > 0)) diel = Array.from({ length: NL - 1 }, () => board.thickness / (NL - 1))
  const S = diel.reduce((a, h) => a + h, 0)
  if (NL === 2) return {
    fields: [{ name: 'Oberseite', side: 'top', layers: [L[0]] }, { name: 'Unterseite', side: 'bottom', layers: [L[1]] }],
    fieldOf: l => l === L[1] ? 1 : 0, share: [0.5, 0.5], gaps: [diel[0]]
  }
  // Innenlagen zusammengefasst: ihr Feld liegt in der Mitte der inneren Schichten
  const mid = diel.slice(1, NL - 2).reduce((a, h) => a + h, 0)
  const top = diel[0] / 2 / S, bot = diel[NL - 2] / 2 / S
  return {
    fields: [{ name: 'Oberseite', side: 'top', layers: [L[0]] }, { name: 'Innenlagen', side: 'inner', layers: L.slice(1, NL - 1) }, { name: 'Unterseite', side: 'bottom', layers: [L[NL - 1]] }],
    fieldOf: l => l === L[0] ? 0 : l === L[NL - 1] ? 2 : 1, share: [top, 1 - top - bot, bot], gaps: [diel[0] + mid / 2, diel[NL - 2] + mid / 2]
  }
}

function simulateLayers(
  board: Board, powers: PartPower[], s: ThermalSettings,
  onProgress?: (f: number) => void,
  heatMaps: HeatMap[] = []
): ThermalResult {
  const t0 = Date.now()
  const { fields, fieldOf, share, gaps } = thermalFields(board)
  const m = fields.length, mm = m * m
  // Raster und Umriss wie im Modell „2d"
  const pad = 0.5
  const W = board.bbox.maxX - board.bbox.minX + 2 * pad, H = board.bbox.maxY - board.bbox.minY + 2 * pad
  const dx = Math.max(0.25, Math.sqrt(W * H / s.maxCells))
  const nx = Math.ceil(W / dx), ny = Math.ceil(H / dx)
  const ox = board.bbox.minX - pad, oy = board.bbox.minY - pad
  const ss = dx >= 0.75 ? 4 : 3
  const n = nx * ny
  const down = (r: Raster): Float32Array => {
    const out = new Float32Array(n)
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      let sum = 0
      for (let b = 0; b < ss; b++) { const row = (j * ss + b) * r.w + i * ss; for (let a = 0; a < ss; a++) sum += r.data[row + a] }
      out[j * nx + i] = sum / (ss * ss)
    }
    return out
  }
  const ro = new Raster(nx * ss, ny * ss, ox, oy, ss / dx)
  rasterOutline(board, ro)
  const insideF = down(ro)
  const inside = new Uint8Array(n)
  for (let i = 0; i < n; i++) inside[i] = insideF[i] >= 0.5 ? 1 : 0
  const g = { nx, ny, dx, ox, oy, inside }
  const dxm = dx * 1e-3, A = dxm * dxm
  const tB = board.thickness * 1e-3

  // --- Leitfähigkeit und Wärmekapazität je Feld ---
  const kt = new Float64Array(m * n), ct = new Float64Array(m * n)
  const coverage = new Float32Array(n)
  for (let f = 0; f < m; f++) { const k = K_FR4 * tB * share[f], c = RC_FR4 * tB * share[f]; for (let i = 0; i < n; i++) { kt[f * n + i] = k; ct[f * n + i] = c } }
  const outer = board.copperLayers.filter(l => l === 'F.Cu' || l === 'B.Cu')
  for (const layer of board.copperLayers) {
    const r = new Raster(nx * ss, ny * ss, ox, oy, ss / dx)
    rasterCopper(board, layer, r)
    const cov = down(r)
    const isOuter = layer === 'F.Cu' || layer === 'B.Cu'
    const t = (isOuter && s.outerCopperOz ? s.outerCopperOz * 0.035 : board.copperThickness[layer] ?? 0.035) * 1e-3
    const o = fieldOf(layer) * n
    for (let i = 0; i < n; i++) {
      kt[o + i] += cov[i] * K_CU * t
      ct[o + i] += cov[i] * RC_CU * t
      if (isOuter) coverage[i] += cov[i] / Math.max(1, outer.length)
    }
  }
  // --- Kopplung zwischen den Feldern: FR4 quer und Hülsen (Vias, Durchsteck-Pads) ---
  const zc = s.zCouple ?? 1
  const plating = viaPlatingOf(board).mm
  const gz = new Float64Array(Math.max(1, m - 1) * n)
  const cellAt = (x: number, y: number) => { const i = Math.floor((x - ox) / dx), j = Math.floor((y - oy) / dx); return i >= 0 && j >= 0 && i < nx && j < ny && inside[j * nx + i] ? j * nx + i : -1 }
  const barrel = new Float64Array(n) // Kupferquerschnitt der Hülsen je Zelle in m²
  for (const v of board.vias) if (v.drill > 0) { const c = cellAt(v.at.x, v.at.y); if (c >= 0) barrel[c] += barrelArea(v.drill, plating) * 1e-6 }
  for (const f of board.footprints) for (const p of f.pads) if (p.type === 'thru' && p.drill) { const c = cellAt(p.at.x, p.at.y); if (c >= 0) barrel[c] += (s.thtFactor ?? THT_BARREL_FACTOR) * barrelArea(p.drill.d, plating) * 1e-6 }
  for (let f = 0; f < m - 1; f++) {
    const lz = gaps[f] * 1e-3
    for (let c = 0; c < n; c++) if (inside[c]) gz[f * n + c] = ((s.kFr4Z ?? K_FR4_Z) * A / lz + K_CU * barrel[c] / lz) * zc
  }

  // --- Quellen und Bauteile ---
  const Q = new Float64Array(m * n)
  const aSide = new Float64Array(2 * n).fill(1) // wärmeabgebende Fläche je Seite (Vielfaches der Zellfläche)
  const Gx = new Float64Array(m * n)
  const byRef = new Map(board.footprints.map(f => [f.ref, f]))
  const gridLike: ThermalGrid = { nx, ny, dx, ox, oy, inside, kt, ct, coverage }
  const parts: { p: PartPower; cells: number[]; rb: number; ra: number; side: 'top' | 'bottom'; fi: number }[] = []
  let totalPower = 0
  for (const f of board.footprints) {
    const pk = classify(f)
    if (pk.kind === 'none') continue
    const cells = partCells(f, pk, gridLike)
    const extra = Math.min(1.5, (2 * (pk.l + pk.w) * pk.h) / Math.max(pk.l * pk.w, 0.5) * 0.5)
    const o = f.side === 'bottom' ? n : 0
    for (const c of cells) aSide[o + c] = Math.max(aSide[o + c], 1 + extra)
  }
  for (const p of powers) {
    const f = byRef.get(p.ref)
    if (!f || !(p.power > 0)) continue
    const pk = classify(f)
    const cells = partCells(f, pk, gridLike)
    if (!cells.length) continue
    const rb = Math.max(0.05, p.rb ?? p.theta ?? pk.theta)
    const ra = p.ra !== undefined && p.ra > 0 ? p.ra : Infinity
    const side = f.side === 'bottom' ? 'bottom' : 'top', fi = side === 'bottom' ? m - 1 : 0
    const src = Number.isFinite(ra) ? p.power * ra / (ra + rb) : p.power
    for (const c of cells) { Q[fi * n + c] += src / cells.length; if (Number.isFinite(ra)) Gx[fi * n + c] += 1 / ((ra + rb) * cells.length) }
    totalPower += p.power
    parts.push({ p, cells, rb, ra, side, fi })
  }
  let copperPower = 0
  for (const hm of heatMaps) {
    const fi = hm.layer !== undefined && board.copperLayers.includes(hm.layer) ? fieldOf(hm.layer) : -1
    for (let j = 0; j < hm.ny; j++) for (let i = 0; i < hm.nx; i++) {
      const w = hm.data[j * hm.nx + i]
      if (!(w > 0)) continue
      const ti = Math.floor((hm.ox + (i + 0.5) * hm.dx - ox) / dx), tj = Math.floor((hm.oy + (j + 0.5) * hm.dx - oy) / dx)
      if (ti < 0 || tj < 0 || ti >= nx || tj >= ny || !inside[tj * nx + ti]) continue
      const c = tj * nx + ti
      if (fi >= 0) Q[fi * n + c] += w
      else for (let f = 0; f < m; f++) Q[f * n + c] += w / m
      copperPower += w
    }
  }
  totalPower += copperPower

  // --- Randbedingungen (wie Modell „2d") ---
  const bw = (board.bbox.maxX - board.bbox.minX) * 1e-3, bh = (board.bbox.maxY - board.bbox.minY) * 1e-3
  const Lr = Math.max(0.01, Math.min(bw, bh))
  let Ta = s.ambient
  let convScale = (s.convScale ?? 1) * (s.convCal ?? 1)
  if (s.enclosure) {
    const mg = s.enclosureMargin * 1e-3, eh = s.enclosureHeight * 1e-3
    const ew = bw + 2 * mg, el = bh + 2 * mg
    const Aenc = 2 * (ew * el + ew * eh + el * eh)
    Ta = s.ambient + totalPower / (10 * Aenc)
    convScale = (s.convScale ?? 0.7) * (s.convCal ?? 1)
  }
  const TaK = Ta + 273.15
  const hForced = 3.86 * Math.sqrt(Math.max(0.05, s.airSpeed) / Lr)
  const natC = s.orientation === 'vertical' ? 1.42 : (1.32 + 0.59) / 2
  const forced = s.cooling === 'forced', epsSigma = s.emissivity * SIGMA

  // Leitwerte zwischen Nachbarzellen je Feld (harmonisches Mittel)
  const gx = new Float64Array(m * n), gy = new Float64Array(m * n)
  for (let f = 0; f < m; f++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const c = j * nx + i, fc = f * n + c
    if (!inside[c]) continue
    if (i + 1 < nx && inside[c + 1]) gx[fc] = 2 * kt[fc] * kt[fc + 1] / (kt[fc] + kt[fc + 1])
    if (j + 1 < ny && inside[c + nx]) gy[fc] = 2 * kt[fc] * kt[fc + nx] / (kt[fc] + kt[fc + nx])
  }
  const C = new Float64Array(m * n)
  for (let i = 0; i < m * n; i++) C[i] = ct[i] * A

  let T: Float64Array = new Float64Array(m * n).fill(Ta)
  // Zeitschritte im Rust-Kern (bitgleich); ohne Kern rechnet step() unten in TypeScript
  const nat = thermalLayersNative(nx, ny, m, inside, { gx, gy, C, Q, aSide, Gx, T, gz }, { Ta, TaK, L: Lr, natC, hForced, convScale, epsSigma, A, forced })
  const Tn = new Float64Array(m * n)
  const Hh = new Float64Array(m * n)
  const len = Math.max(nx, ny)
  const aV = new Float64Array(len * m), cV = new Float64Array(len * m), dV = new Float64Array(len * m), Dm = new Float64Array(len * mm)
  const Ew = new Float64Array(len * mm), ew = new Float64Array(len * m)
  const G = new Float64Array(mm), R = new Float64Array(m), Y = new Float64Array(m), P = new Float64Array(m)
  let hSum = 0, hCnt = 0
  const last = (m - 1) * n

  const updateH = () => {
    hSum = 0; hCnt = 0
    for (let c = 0; c < n; c++) {
      if (!inside[c]) { for (let f = 0; f < m; f++) Hh[f * n + c] = 0; continue }
      let hTop = 0, hBot = 0
      for (let sd = 0; sd < 2; sd++) {
        const t = T[sd ? last + c : c]
        const dT = Math.max(0.5, t - Ta)
        const nt = natC * Math.sqrt(Math.sqrt(dT / Lr))
        const hc = (forced ? Math.max(hForced, nt) : nt) * convScale
        const TK = t + 273.15
        const hr = epsSigma * (TK * TK + TaK * TaK) * (TK + TaK)
        if (sd) hBot = hc + hr; else hTop = hc + hr
      }
      for (let f = 1; f < m - 1; f++) Hh[f * n + c] = Gx[f * n + c]
      Hh[c] = hTop * A * aSide[c] + Gx[c]
      Hh[last + c] = hBot * A * aSide[n + c] + Gx[last + c]
      hSum += hTop + hBot; hCnt++
    }
  }
  /** Block-Thomas längs einer Linie: je Position m Unbekannte (Felder), Nachbarn längs der Linie diagonal gekoppelt */
  const solveLine = (ln: number) => {
    for (let p = 0; p < ln; p++) {
      const pm = p * m, pmm = p * mm
      for (let k = 0; k < mm; k++) G[k] = Dm[pmm + k]
      for (let l = 0; l < m; l++) R[l] = dV[pm + l]
      if (p > 0) {
        const qm = pm - m, qmm = pmm - mm
        for (let l = 0; l < m; l++) { const al = aV[pm + l]; for (let k = 0; k < m; k++) G[l * m + k] -= al * Ew[qmm + l * m + k]; R[l] -= al * ew[qm + l] }
      }
      // LU ohne Tausch (G ist diagonaldominant), Kehrwerte der Pivots
      for (let k = 0; k < m; k++) { const ip = 1 / G[k * m + k]; P[k] = ip; for (let i = k + 1; i < m; i++) { const f = G[i * m + k] * ip; G[i * m + k] = f; for (let j = k + 1; j < m; j++) G[i * m + j] -= f * G[k * m + j] } }
      // rechte Seiten: Spalten von diag(c) und R
      for (let col = 0; col <= m; col++) {
        for (let i = 0; i < m; i++) Y[i] = col < m ? (i === col ? cV[pm + col] : 0) : R[i]
        for (let i = 1; i < m; i++) for (let k = 0; k < i; k++) Y[i] -= G[i * m + k] * Y[k]
        for (let i = m - 1; i >= 0; i--) { for (let k = i + 1; k < m; k++) Y[i] -= G[i * m + k] * Y[k]; Y[i] *= P[i] }
        if (col < m) for (let i = 0; i < m; i++) Ew[pmm + i * m + col] = Y[i]
        else for (let i = 0; i < m; i++) ew[pm + i] = Y[i]
      }
    }
    for (let p = ln - 2; p >= 0; p--) {
      const pm = p * m, pmm = p * mm, qm = pm + m
      for (let l = 0; l < m; l++) { let v = ew[pm + l]; for (let k = 0; k < m; k++) v -= Ew[pmm + l * m + k] * ew[qm + k]; ew[pm + l] = v }
    }
  }
  /** Koeffizienten einer Position: längs = along (Nachbar im Abstand sl, Position p), quer = across (Abstand sb, Linie q) */
  const fill = (p: number, c: number, r: number, src: Float64Array, along: Float64Array, across: Float64Array, sl: number, sb: number, q: number) => {
    const pm = p * m, pmm = p * mm
    for (let k = 0; k < mm; k++) Dm[pmm + k] = 0
    if (!inside[c]) { for (let l = 0; l < m; l++) { aV[pm + l] = 0; cV[pm + l] = 0; Dm[pmm + l * m + l] = 1; dV[pm + l] = Ta } return }
    for (let f = 0; f < m; f++) {
      const fc = f * n + c
      const gl = p > 0 ? along[fc - sl] : 0, gr = along[fc]
      const gu = q > 0 ? across[fc - sb] : 0, gd = across[fc]
      const zu = f > 0 ? gz[(f - 1) * n + c] : 0, zd = f < m - 1 ? gz[f * n + c] : 0
      aV[pm + f] = -gl; cV[pm + f] = -gr
      const cr = C[fc] * r
      let bv = cr + gl + gr + Hh[fc]
      bv += zu; bv += zd
      Dm[pmm + f * m + f] = bv
      if (f > 0) Dm[pmm + f * m + f - 1] = -zu
      if (f < m - 1) Dm[pmm + f * m + f + 1] = -zd
      const tc = src[fc]
      dV[pm + f] = cr * tc + (gu !== 0 ? gu * (src[fc - sb] - tc) : 0) + (gd !== 0 ? gd * (src[fc + sb] - tc) : 0) + Q[fc] + Hh[fc] * Ta
    }
  }
  const step = (dt: number) => {
    const r = 2 / dt
    updateH()
    // Halbschritt 1: x und z implizit (Zeilen), T → Tn
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) fill(i, j * nx + i, r, T, gx, gy, 1, nx, j)
      solveLine(nx)
      for (let i = 0; i < nx; i++) for (let f = 0; f < m; f++) Tn[f * n + j * nx + i] = ew[i * m + f]
    }
    // Halbschritt 2: y und z implizit (Spalten), Tn → T
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) fill(j, j * nx + i, r, Tn, gy, gx, nx, 1, i)
      solveLine(ny)
      for (let j = 0; j < ny; j++) for (let f = 0; f < m; f++) T[f * n + j * nx + i] = ew[j * m + f]
    }
  }

  const frames: Float32Array[] = []
  const layerFrames: Float32Array[][] = fields.map(() => [])
  const times = new Float32Array(s.frames + 1)
  const vc = viaCount(board, g)
  const partRes: PartResult[] = parts.map(({ p, rb, ra, side, cells }) => ({
    ref: p.ref, power: p.power, theta: rb, tMax: p.tMax ?? 125, ra, toBoard: p.power,
    board: new Float32Array(s.frames + 1), junction: new Float32Array(s.frames + 1), steadyBoard: 0, steadyJunction: 0,
    side, steadyOther: 0, viasUnder: cells.reduce((a, c) => a + vc[c], 0)
  }))
  const partT = (cells: number[], fi: number) => { let v = 0; for (const c of cells) v += T[fi * n + c]; return v / cells.length }
  const junction = (i: number, tb: number) => {
    const { rb, ra, p } = parts[i]
    const qb = Number.isFinite(ra) ? (p.power * ra + Ta - tb) / (ra + rb) : p.power
    return { qb, tj: tb + qb * rb }
  }
  const maxField = () => {
    const o = new Float32Array(n)
    for (let c = 0; c < n; c++) { let v = T[c]; for (let f = 1; f < m; f++) if (T[f * n + c] > v) v = T[f * n + c]; o[c] = v }
    return o
  }
  const record = (k: number, t: number) => {
    times[k] = t
    frames.push(maxField())
    for (let f = 0; f < m; f++) layerFrames[f].push(Float32Array.from(T.subarray(f * n, (f + 1) * n)))
    parts.forEach((pt, i) => { const tb = partT(pt.cells, pt.fi); partRes[i].board[k] = tb; partRes[i].junction[k] = junction(i, tb).tj })
  }
  record(0, 0)
  const frameDt = s.duration / s.frames
  for (let k = 1; k <= s.frames; k++) {
    // gestaffelter Zeitschritt: am Anfang (Einschalten der Quellen) kurz, später bis maxStep – gegen einen Lauf mit
    // durchgehend 0,125 s weicht das Feld auf tcpwr um höchstens 0,7 K ab (Bilder 3–6, bei rund 180 K Erwärmung)
    const hk = Math.min(s.maxStep ?? 1, Math.max(0.125, (k - 1) * frameDt / 16))
    const sub = Math.max(1, Math.ceil(frameDt / hk))
    if (nat) { nat.steps(sub, frameDt / sub); T = nat.T() } else for (let i = 0; i < sub; i++) step(frameDt / sub)
    record(k, k * frameDt)
    onProgress?.(k / s.frames * 0.8)
  }
  if (nat) { hSum = nat.hSum(); hCnt = nat.hCnt() }
  const hAvg = hCnt ? hSum / hCnt : 0

  if (nat) {
    for (let it = 0; (it = nat.steady(it)) >= 0;) onProgress?.(0.8 + 0.2 * (it - 1) / 400)
    T = nat.T()
  } else {
    let dt = 1
    const prev = new Float64Array(m * n)
    for (let it = 0; it < 400; it++) {
      prev.set(T)
      step(dt)
      let d = 0
      for (let i = 0; i < m * n; i++) { const e = Math.abs(T[i] - prev[i]); if (e > d) d = e }
      if (dt >= 60 && d < 0.002) break
      dt = Math.min(dt * 1.25, 120)
      if (it % 20 === 0) onProgress?.(0.8 + 0.2 * it / 400)
    }
  }
  const steady = maxField()
  const layerSteady = fields.map((_, f) => Float32Array.from(T.subarray(f * n, (f + 1) * n)))
  let tMin = Infinity, tMax = -Infinity, steadyMax = -Infinity
  for (let i = 0; i < n; i++) if (inside[i] && steady[i] > steadyMax) steadyMax = steady[i]
  for (const fr of [...layerFrames.flat(), ...layerSteady]) for (let i = 0; i < n; i++) if (inside[i]) { if (fr[i] < tMin) tMin = fr[i]; if (fr[i] > tMax) tMax = fr[i] }
  parts.forEach((pt, i) => {
    const tb = partT(pt.cells, pt.fi), j = junction(i, tb)
    partRes[i].steadyBoard = tb; partRes[i].steadyJunction = j.tj; partRes[i].toBoard = j.qb
    partRes[i].steadyOther = partT(pt.cells, pt.fi === 0 ? m - 1 : 0)
  })
  onProgress?.(1)
  return {
    nx, ny, dx, ox, oy, inside, coverage, times, frames, steady, parts: partRes,
    model: 'lagen', fields, layerFrames, layerSteady, plating, gaps,
    ambientEff: Ta, totalPower, copperPower, tMin, tMax, steadyMax, hAvg, ms: Date.now() - t0
  }
}
