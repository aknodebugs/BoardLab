// Transiente Wärmesimulation der Platine.
//
// Modell: Die Platine ist dünn (Biot-Zahl << 1), daher wird die Temperatur über die Dicke
// als konstant angenommen und die Wärmeleitung in der Ebene gelöst (2D-Plattenmodell).
// Die Leitfähigkeit jeder Zelle ergibt sich aus der echten Kupferbelegung ALLER Lagen
// (Leiterbahnen, Flächen, Pads, Vias) plus FR4. Wärmeabgabe: Konvektion (temperaturabhängig)
// und Strahlung auf beiden Seiten. Zeitintegration: ADI (Peaceman-Rachford), unbedingt stabil.
import type { Board, Footprint } from '../model'
import { Raster, rasterCopper, rasterOutline } from '../raster'
import { classify, type PkgInfo } from '../packages'
import { add, rotate } from '../geom'
import { thermalNative } from '../native/kernels'

const K_CU = 385, K_FR4 = 0.35           // W/(m·K)  (FR4 in der Ebene)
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
}
export interface ThermalResult {
  nx: number; ny: number; dx: number; ox: number; oy: number   // mm
  inside: Uint8Array
  coverage: Float32Array       // mittlere Kupferbelegung (0..1) der Außenlagen, zur Anzeige
  times: Float32Array
  frames: Float32Array[]       // °C je Zelle
  steady: Float32Array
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
export interface HeatMap { ox: number; oy: number; dx: number; nx: number; ny: number; data: Float32Array }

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
  const parts: { p: PartPower; pk: PkgInfo; cells: number[]; rb: number; ra: number }[] = []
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
    parts.push({ p, pk, cells, rb, ra })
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
  let convScale = s.convScale ?? 1
  if (s.enclosure) {
    const m = s.enclosureMargin * 1e-3, eh = s.enclosureHeight * 1e-3
    const ew = bw + 2 * m, el = bh + 2 * m
    const Aenc = 2 * (ew * el + ew * eh + el * eh)
    Ta = s.ambient + totalPower / (10 * Aenc) // Gehäuseaußenwand: ~10 W/m²K (Konvektion + Strahlung)
    convScale = s.convScale ?? 0.7             // eingeschlossene Luft zirkuliert schlechter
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
  const partRes: PartResult[] = parts.map(({ p, rb, ra }) => ({
    ref: p.ref, power: p.power, theta: rb, tMax: p.tMax ?? 125, ra, toBoard: p.power,
    board: new Float32Array(s.frames + 1), junction: new Float32Array(s.frames + 1), steadyBoard: 0, steadyJunction: 0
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
  const sub = Math.max(1, Math.ceil(frameDt / 0.5))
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
  parts.forEach((pt, i) => { const tb = partBoardT(pt.cells); const j = junction(i, tb); partRes[i].steadyBoard = tb; partRes[i].steadyJunction = j.tj; partRes[i].toBoard = j.qb })
  onProgress?.(1)

  return {
    nx, ny, dx: g.dx, ox: g.ox, oy: g.oy, inside, coverage: g.coverage, times, frames, steady, parts: partRes,
    ambientEff: Ta, totalPower, copperPower, tMin, tMax, steadyMax, hAvg, ms: Date.now() - t0
  }
}
