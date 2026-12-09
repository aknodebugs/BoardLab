// Gleichstrom-Verteilung im Kupfer eines Netzes.
//
// Jede Kupferlage ist ein dünnes leitfähiges Blech (Flächenwiderstand ρ/t). Gelöst wird die
// Laplace-Gleichung ∇·(σt ∇V) = 0 auf dem Raster des echten Kupfers (Leiterbahnen, Flächen, Pads),
// die Lagen sind über Vias und Durchsteck-Pads gekoppelt. Quellen-Pads liegen auf 0 V, Last-Pads
// entnehmen ihren Strom. Ergebnis: Potential, Stromdichte und Verlustwärme je Zelle.
import type { Board, Pad, Vec2 } from '../model'
import { Raster } from '../raster'
import { arcPoints, padPolygon, emptyBBox, shapeBBox, pointInPoly, polyArea } from '../geom'
import { currentCgNative } from '../native/kernels'
import { barrelArea, viaPlatingOf } from '../rules'

const RHO_CU_20 = 1.724e-8      // Ω·m bei 20 °C
const ALPHA_CU = 0.00393        // 1/K
/** Durchsteck-Pad: Hülse plus Lot und Anschlussdraht – grob das Vierfache einer leeren Hülse (geschätzt) */
export const THT_BARREL_FACTOR = 4

/** Anschluss: Quelle (liegt auf 0 V Bezug; volts nur zur Information und für Umrechnungen) oder Last mit Strom in A */
export interface CurrentTerminal { ref: string; pad: string; role: 'source' | 'load'; current: number; volts?: number }
export interface CurrentSettings { maxCells: number; copperTemp: number; outerCopperOz?: number }
export const defaultCurrentSettings: CurrentSettings = { maxCells: 70000, copperTemp: 40 }

export interface LayerField {
  layer: string
  v: Float32Array    // Potential in V (NaN außerhalb des Kupfers)
  j: Float32Array    // Stromdichte in A/mm²
  jx: Float32Array   // Richtung/Betrag in A/mm² (x nach rechts, y nach unten)
  jy: Float32Array
  /** Verlustwärme in W je Zelle dieser Lage (Via-Hülsen je zur Hälfte auf die beiden Lagen eines Übergangs) */
  heat?: Float32Array
}
/** Strom durch die Hülse eines Vias oder Durchsteck-Pads */
export interface ViaFlow {
  kind: 'via' | 'pad'
  /** Index in board.vias (kind 'via') */
  i?: number
  /** Bauteil und Pad (kind 'pad') */
  ref?: string; pad?: string
  at: Vec2; drill: number
  /** Strom je Lagenübergang (von oben nach unten) in A, Betrag */
  steps: number[]
  /** maßgeblicher Strom: größter Lagenübergang, in A */
  amps: number
  /** Verlustleistung in der Hülse in W */
  power: number
}
export interface LoadResult { ref: string; pad: string; current: number; drop: number; resistance: number; connected: boolean }
export interface CurrentResult {
  net: string
  nx: number; ny: number; dx: number; ox: number; oy: number
  layers: LayerField[]
  loads: LoadResult[]
  totalCurrent: number
  power: number            // W Verlust im Kupfer
  maxDrop: number          // V
  maxJ: number             // A/mm², 99,5-%-Quantil (ohne Ecken-Singularitäten)
  peakJ: number            // A/mm², absolutes Maximum
  maxJAt: Vec2; maxJLayer: string
  heat: Float32Array       // W je Zelle (alle Lagen summiert)
  /** Strom je Via und Durchsteck-Pad des Netzes (nur mit Kupfer auf mindestens zwei Lagen an der Stelle) */
  vias: ViaFlow[]
  /** Hülsendicke der Rechnung in mm */
  plating: number
  cells: number; iterations: number; residual: number; ms: number
  warnings: string[]
}

/** Zellenzahl-Schätzung und Rasterweite für ein Netz (auch für die Laufzeitschätzung). */
export function currentGrid(board: Board, net: number, maxCells: number) {
  const bb = emptyBBox()
  let has = false
  const ext = (p: Vec2, r = 0) => { has = true; shapeBBox({ t: 'circle', c: p, r, w: 0, fill: true }, bb) }
  for (const t of board.tracks) if (t.net === net) { ext(t.a, t.w / 2); ext(t.b, t.w / 2); if (t.m) ext(t.m, t.w / 2) }
  for (const v of board.vias) if (v.net === net) ext(v.at, v.d / 2)
  for (const z of board.zones) if (z.net === net) for (const p of z.polys) for (const q of p) ext(q)
  for (const f of board.footprints) for (const p of f.pads) if (p.net === net) ext(p.at, Math.max(p.size.x, p.size.y) / 2)
  if (!has) return undefined
  const layers = board.copperLayers.filter(l => board.tracks.some(t => t.net === net && t.layer === l) || board.zones.some(z => z.net === net && z.layer === l)
    || board.footprints.some(f => f.pads.some(p => p.net === net && p.layers.includes(l))))
  const W = bb.maxX - bb.minX, H = bb.maxY - bb.minY
  // Rasterweite aus der tatsächlichen Kupferfläche des Netzes, damit dünne Netze fein aufgelöst werden;
  // nach unten begrenzt durch den Speicherbedarf des umschließenden Rechtecks.
  let area = 0
  for (const t of board.tracks) if (t.net === net) area += Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y) * t.w
  for (const z of board.zones) if (z.net === net) z.polys.forEach((p, i) => { area += Math.abs(polyArea(p)); for (const h of z.holes?.[i] ?? []) area -= Math.abs(polyArea(h)) })
  for (const f of board.footprints) for (const p of f.pads) if (p.net === net) area += p.size.x * p.size.y * (p.type === 'thru' ? layers.length : 1)
  const dx = Math.max(0.04, Math.sqrt(Math.max(area, 1) / maxCells), Math.sqrt(W * H / 1.5e6))
  const nx = Math.ceil(W / dx) + 4, ny = Math.ceil(H / dx) + 4
  return { ox: bb.minX - 2 * dx, oy: bb.minY - 2 * dx, dx, nx, ny, layers, cells: Math.round(Math.max(area, 1) / (dx * dx)) }
}

/** Grobe Laufzeitschätzung in Sekunden (nsPerCellIter aus einem früheren Lauf, sonst Standardwert). */
export function estimateCurrentSeconds(cells: number, nx: number, ny: number, nsPerCellIter = 14): number {
  // Die Schrittzahl des Lösers wächst mit der Länge des Netzes in Zellen, nicht mit der Zellenzahl
  const iters = 2 * (nx + ny) + 200
  return cells * iters * nsPerCellIter * 1e-9 + 0.15
}

export function simulateCurrent(
  board: Board, netName: string, terminals: CurrentTerminal[], settings: CurrentSettings = defaultCurrentSettings,
  onProgress?: (f: number) => void
): CurrentResult {
  const t0 = Date.now()
  const net = board.nets.indexOf(netName)
  if (net <= 0) throw new Error(`Netz „${netName}" nicht gefunden.`)
  const grid = currentGrid(board, net, settings.maxCells)
  if (!grid) throw new Error(`Das Netz „${netName}" hat kein Kupfer.`)
  const { ox, oy, dx, nx, ny, layers } = grid
  const n2 = nx * ny, L = layers.length
  const warnings: string[] = []
  const rho = RHO_CU_20 * (1 + ALPHA_CU * (settings.copperTemp - 20))
  const dxm = dx * 1e-3

  // ---------- Kupfer rastern: Wert 1..255 = Leitwert-Faktor (schmale Bahnen werden breiter gezeichnet und herunterskaliert) ----------
  // Gerastert wird mit SS-facher Auflösung; der Leitwert-Faktor je Zelle ist die mittlere Belegung.
  // So bleibt der Leitwert achsparalleler Bahnen exakt, auch wenn sie schmaler als eine Zelle sind.
  const SS = 3
  const scale: Float32Array[] = []
  const thick: number[] = []
  const minDraw = 1.6 * dx
  for (const layer of layers) {
    const r = new Raster(nx * SS, ny * SS, ox, oy, SS / dx)
    const outer = layer === 'F.Cu' || layer === 'B.Cu'
    thick.push((outer && settings.outerCopperOz ? settings.outerCopperOz * 0.035 : board.copperThickness[layer] ?? 0.035) * 1e-3)
    const tr = board.tracks.filter(t => t.net === net && t.layer === layer && t.w > 0).sort((a, b) => a.w - b.w)
    for (const t of tr) {
      // Zeichenbreite auf ein ganzes Vielfaches der Unterzelle runden und den Rest über den Leitwert-Faktor
      // ausgleichen: so stimmt der Querschnitt achsparalleler Bahnen unabhängig von ihrer Lage im Raster.
      const sub = dx / SS
      const w = Math.ceil(Math.max(t.w, minDraw) / sub - 1e-9) * sub, val = Math.max(1, Math.min(255, Math.round(255 * t.w / w)))
      if (t.m) { const p = arcPoints(t.a, t.m, t.b, Math.max(0.1, dx)); for (let i = 1; i < p.length; i++) r.thickLine(p[i - 1], p[i], w, val) }
      else r.thickLine(t.a, t.b, w, val)
    }
    for (const z of board.zones) if (z.net === net && z.layer === layer) z.polys.forEach((p, i) => r.fillRings([p, ...(z.holes?.[i] ?? [])], 255))
    for (const v of board.vias) if (v.net === net) r.fillCircle(v.at, Math.max(v.d / 2, dx * 0.8), 255)
    for (const f of board.footprints) for (const p of f.pads) if (p.net === net && p.type !== 'np_thru' && p.layers.includes(layer)) {
      r.fillPoly(padPolygon(p.at, p.size, p.rot, p.shape, p.rratio, Math.max(0, dx * 0.8 - Math.min(p.size.x, p.size.y) / 2)), 255)
    }
    const s = new Float32Array(n2)
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      let sum = 0
      for (let b2 = 0; b2 < SS; b2++) { const row = (j * SS + b2) * nx * SS + i * SS; for (let a = 0; a < SS; a++) sum += r.data[row + a] }
      s[j * nx + i] = sum / (SS * SS * 255)
    }
    scale.push(s)
  }

  // ---------- Unbekannte nummerieren ----------
  const idx = new Int32Array(L * n2).fill(-1)
  let N = 0
  for (let l = 0; l < L; l++) for (let c = 0; c < n2; c++) if (scale[l][c]) idx[l * n2 + c] = N++
  if (!N) throw new Error(`Das Netz „${netName}" hat kein Kupfer.`)
  const cellOf = new Int32Array(N)
  const g = new Float64Array(N) // Flächenleitwert der Zelle in S
  for (let l = 0; l < L; l++) for (let c = 0; c < n2; c++) { const k = idx[l * n2 + c]; if (k >= 0) { cellOf[k] = l * n2 + c; g[k] = thick[l] / rho * Math.max(scale[l][c], 0.02) } }

  // Kanten: rechts/unten in der Lage, dazu Lagenverbindungen
  const gr = new Float64Array(N), gd = new Float64Array(N)
  const nr = new Int32Array(N).fill(-1), nd = new Int32Array(N).fill(-1)
  for (let k = 0; k < N; k++) {
    const lc = cellOf[k], l = Math.floor(lc / n2), c = lc - l * n2, i = c % nx, j = (c - i) / nx
    if (i + 1 < nx) { const m = idx[lc + 1]; if (m >= 0) { nr[k] = m; gr[k] = 2 * g[k] * g[m] / (g[k] + g[m]) } }
    if (j + 1 < ny) { const m = idx[lc + nx]; if (m >= 0) { nd[k] = m; gd[k] = 2 * g[k] * g[m] / (g[k] + g[m]) } }
  }
  const ea: number[] = [], eb: number[] = [], eg: number[] = []
  const cellAt = (p: Vec2) => { const i = Math.floor((p.x - ox) / dx), j = Math.floor((p.y - oy) / dx); return i >= 0 && j >= 0 && i < nx && j < ny ? j * nx + i : -1 }
  /** Lagenverbindung an p: Kante zwischen je zwei aufeinanderfolgenden Lagen mit Kupfer; Rückgabe: Kanten-Nummern */
  const link = (p: Vec2, G: number): number[] => {
    const c = cellAt(p); if (c < 0) return []
    let prev = -1
    const out: number[] = []
    for (let l = 0; l < L; l++) { const k = idx[l * n2 + c]; if (k < 0) continue; if (prev >= 0) { out.push(ea.length); ea.push(prev); eb.push(k); eg.push(G) } prev = k }
    return out
  }
  const tBoard = board.thickness * 1e-3
  const plating = viaPlatingOf(board).mm
  const viaEdges: { f: Omit<ViaFlow, 'steps' | 'amps' | 'power'>; e: number[] }[] = []
  board.vias.forEach((v, i) => { if (v.net === net && v.drill > 0) viaEdges.push({ f: { kind: 'via', i, at: v.at, drill: v.drill }, e: link(v.at, barrelArea(v.drill, plating) * 1e-6 / (rho * tBoard / Math.max(1, L - 1))) }) })
  for (const f of board.footprints) for (const p of f.pads) if (p.net === net && p.type === 'thru' && p.drill) viaEdges.push({ f: { kind: 'pad', ref: f.ref, pad: p.num, at: p.at, drill: p.drill.d }, e: link(p.at, THT_BARREL_FACTOR * barrelArea(p.drill.d, plating) * 1e-6 / (rho * tBoard / Math.max(1, L - 1))) })
  const E = ea.length

  // ---------- Anschlüsse ----------
  const padCells = (p: Pad): number[] => {
    const poly = padPolygon(p.at, p.size, p.rot, p.shape, p.rratio, dx * 0.5)
    const bb = emptyBBox(); for (const q of poly) shapeBBox({ t: 'line', a: q, b: q, w: 0 }, bb)
    const out: number[] = []
    const i0 = Math.max(0, Math.floor((bb.minX - ox) / dx)), i1 = Math.min(nx - 1, Math.ceil((bb.maxX - ox) / dx))
    const j0 = Math.max(0, Math.floor((bb.minY - oy) / dx)), j1 = Math.min(ny - 1, Math.ceil((bb.maxY - oy) / dx))
    for (let l = 0; l < L; l++) {
      if (!p.layers.includes(layers[l])) continue
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const k = idx[l * n2 + j * nx + i]
        if (k >= 0 && pointInPoly(ox + (i + 0.5) * dx, oy + (j + 0.5) * dx, poly)) out.push(k)
      }
      if (!out.length) { const k = idx[l * n2 + cellAt(p.at)]; if (k >= 0) out.push(k) }
    }
    return out
  }
  const findPad = (t: CurrentTerminal) => board.footprints.find(f => f.ref === t.ref)?.pads.find(p => p.num === t.pad && p.net === net)
  const fixed = new Uint8Array(N)
  const b = new Float64Array(N)
  let nSources = 0
  const loadInfo: { t: CurrentTerminal; cells: number[] }[] = []
  for (const t of terminals) {
    const p = findPad(t)
    if (!p) { warnings.push(`Anschluss ${t.ref}.${t.pad} liegt nicht auf dem Netz ${netName}.`); continue }
    const cells = padCells(p)
    if (!cells.length) { warnings.push(`Anschluss ${t.ref}.${t.pad} hat keine Kupferfläche im Raster.`); continue }
    if (t.role === 'source') { for (const k of cells) fixed[k] = 1; nSources++ }
    else if (t.current > 0) loadInfo.push({ t, cells })
  }
  if (!nSources) throw new Error('Mindestens ein Anschluss muss als Quelle gewählt sein.')
  if (!loadInfo.length) throw new Error('Mindestens ein Anschluss muss als Last mit einem Strom größer 0 gewählt sein.')

  // ---------- Erreichbarkeit: was nicht leitend mit einer Quelle verbunden ist, wird ausgeschlossen ----------
  const adjE: number[][] = []
  for (let e = 0; e < E; e++) { (adjE[ea[e]] ??= []).push(eb[e]); (adjE[eb[e]] ??= []).push(ea[e]) }
  const nl = new Int32Array(N).fill(-1), nu = new Int32Array(N).fill(-1)
  for (let k = 0; k < N; k++) { if (nr[k] >= 0) nl[nr[k]] = k; if (nd[k] >= 0) nu[nd[k]] = k }
  const reach = new Uint8Array(N)
  const stack: number[] = []
  for (let k = 0; k < N; k++) if (fixed[k]) { reach[k] = 1; stack.push(k) }
  while (stack.length) {
    const k = stack.pop()!
    const visit = (m: number) => { if (m >= 0 && !reach[m]) { reach[m] = 1; stack.push(m) } }
    visit(nr[k]); visit(nd[k]); visit(nl[k]); visit(nu[k])
    const a = adjE[k]; if (a) for (const m of a) visit(m)
  }
  const loads: LoadResult[] = []
  let totalCurrent = 0
  for (const { t, cells } of loadInfo) {
    const ok = cells.filter(k => reach[k])
    if (!ok.length) {
      warnings.push(`${t.ref}.${t.pad} ist nicht über Kupfer mit einer Quelle verbunden – Netz nicht fertig geroutet oder Fläche nicht gefüllt?`)
      loads.push({ ref: t.ref, pad: t.pad, current: t.current, drop: NaN, resistance: NaN, connected: false })
      continue
    }
    for (const k of ok) b[k] -= t.current / ok.length
    totalCurrent += t.current
    loads.push({ ref: t.ref, pad: t.pad, current: t.current, drop: 0, resistance: 0, connected: true })
  }
  const active = (k: number) => reach[k] && !fixed[k]

  // ---------- Konjugierte Gradienten mit Jacobi-Vorkonditionierung ----------
  const diag = new Float64Array(N)
  for (let k = 0; k < N; k++) { if (nr[k] >= 0) { diag[k] += gr[k]; diag[nr[k]] += gr[k] } if (nd[k] >= 0) { diag[k] += gd[k]; diag[nd[k]] += gd[k] } }
  for (let e = 0; e < E; e++) { diag[ea[e]] += eg[e]; diag[eb[e]] += eg[e] }
  let x: Float64Array = new Float64Array(N)
  let it = 0, res = 1
  const maxIt = Math.min(40000, 40 * Math.ceil(Math.sqrt(N)) + 2000)
  const tol = 1e-7
  // Rust-Kern (bitgleich); ohne Kern rechnet die Schleife unten in TypeScript
  const act = new Uint8Array(N)
  for (let k = 0; k < N; k++) if (active(k)) act[k] = 1
  const nat = currentCgNative(N, { gr, gd, nr, nd, diag, b, active: act }, { ea, eb, eg }, maxIt, tol,
    rs => onProgress?.(Math.min(0.97, Math.log10(1 / Math.max(rs, 1e-12)) / 7)))
  if (nat) ({ x, it, res } = nat)
  else {
    const r = new Float64Array(N), z = new Float64Array(N), p = new Float64Array(N), Ap = new Float64Array(N)
    const matvec = (v: Float64Array, out: Float64Array) => {
      out.fill(0)
      for (let k = 0; k < N; k++) {
        const vk = v[k]
        let m = nr[k]; if (m >= 0) { const f = gr[k] * (vk - v[m]); out[k] += f; out[m] -= f }
        m = nd[k]; if (m >= 0) { const f = gd[k] * (vk - v[m]); out[k] += f; out[m] -= f }
      }
      for (let e = 0; e < E; e++) { const f = eg[e] * (v[ea[e]] - v[eb[e]]); out[ea[e]] += f; out[eb[e]] -= f }
      for (let k = 0; k < N; k++) if (!active(k)) out[k] = 0
    }
    let rz = 0, bnorm = 0
    for (let k = 0; k < N; k++) if (active(k)) { r[k] = b[k]; z[k] = r[k] / diag[k]; p[k] = z[k]; rz += r[k] * z[k]; bnorm += b[k] * b[k] }
    bnorm = Math.sqrt(bnorm) || 1
    for (; it < maxIt; it++) {
      matvec(p, Ap)
      let pAp = 0
      for (let k = 0; k < N; k++) pAp += p[k] * Ap[k]
      if (!(pAp > 0)) break
      const alpha = rz / pAp
      let rr = 0, rzNew = 0
      for (let k = 0; k < N; k++) {
        if (!active(k)) continue
        x[k] += alpha * p[k]; r[k] -= alpha * Ap[k]
        z[k] = r[k] / diag[k]; rzNew += r[k] * z[k]; rr += r[k] * r[k]
      }
      res = Math.sqrt(rr) / bnorm
      if (res < tol) { it++; break }
      const beta = rzNew / rz; rz = rzNew
      for (let k = 0; k < N; k++) if (active(k)) p[k] = z[k] + beta * p[k]
      if (it % 25 === 0) onProgress?.(Math.min(0.97, Math.log10(1 / Math.max(res, 1e-12)) / 7))
    }
  }
  if (res > 1e-4) warnings.push(`Der Löser ist nicht vollständig konvergiert (Restfehler ${res.toExponential(1)}). Ergebnis mit Vorsicht verwenden.`)

  // ---------- Auswertung ----------
  const out: LayerField[] = layers.map(layer => ({ layer, v: new Float32Array(n2).fill(NaN), j: new Float32Array(n2), jx: new Float32Array(n2), jy: new Float32Array(n2), heat: new Float32Array(n2) }))
  const heat = new Float32Array(n2)
  const Ix = new Float64Array(N), Iy = new Float64Array(N)
  for (let k = 0; k < N; k++) {
    if (!reach[k]) continue
    let m = nr[k]; if (m >= 0 && reach[m]) { const f = gr[k] * (x[k] - x[m]); Ix[k] += f / 2; Ix[m] += f / 2 }
    m = nd[k]; if (m >= 0 && reach[m]) { const f = gd[k] * (x[k] - x[m]); Iy[k] += f / 2; Iy[m] += f / 2 }
  }
  let maxJ = 0, maxJAt: Vec2 = { x: 0, y: 0 }, maxJLayer = layers[0]
  // Wirksamer Querschnittsfaktor: Belegung der Zelle, aber mindestens die halbe Belegung der Nachbarschaft.
  // Das verhindert künstliche Spitzen in fast leeren Randzellen schräger Bahnen.
  const sEff = scale.map(s => {
    const o = new Float32Array(n2)
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      let m = 0
      for (let b2 = Math.max(0, j - 1); b2 <= Math.min(ny - 1, j + 1); b2++) for (let a = Math.max(0, i - 1); a <= Math.min(nx - 1, i + 1); a++) if (s[b2 * nx + a] > m) m = s[b2 * nx + a]
      o[j * nx + i] = Math.max(s[j * nx + i], 0.5 * m, 0.02)
    }
    return o
  })
  const hist = new Float64Array(4096); let histMax = 0
  for (let k = 0; k < N; k++) {
    if (!reach[k]) continue
    const lc = cellOf[k], l = Math.floor(lc / n2), c = lc - l * n2
    const s = sEff[l][c]
    const f = 1e-6 / (dxm * thick[l] * s) // A → A/mm²
    const jx = Ix[k] * f, jy = Iy[k] * f, j = Math.hypot(jx, jy)
    const o = out[l]
    o.v[c] = x[k]; o.jx[c] = jx; o.jy[c] = jy; o.j[c] = j
    const q = (Ix[k] * Ix[k] + Iy[k] * Iy[k]) / g[k]
    heat[c] += q; o.heat![c] += q
    if (j > maxJ) { maxJ = j; maxJLayer = layers[l]; maxJAt = { x: ox + (c % nx + 0.5) * dx, y: oy + (Math.floor(c / nx) + 0.5) * dx } }
  }
  // Kennwert: 99,5-%-Quantil der stromführenden Zellen. Das absolute Maximum sitzt in Innenecken und an
  // Pad-Einmündungen, wo die Stromdichte rechnerisch beliebig groß wird (Singularität) – nicht aussagekräftig.
  const peakJ = maxJ
  {
    let cnt = 0
    for (const o of out) for (let c = 0; c < n2; c++) if (o.j[c] > peakJ * 0.02) { hist[Math.min(4095, Math.floor(o.j[c] / peakJ * 4095))]++; cnt++ }
    let acc = 0
    for (let h = 4095; h >= 0; h--) { acc += hist[h]; if (acc >= cnt * 0.005) { histMax = (h + 1) / 4095 * peakJ; break } }
    if (histMax > 0) maxJ = histMax
  }
  let power = 0, maxDrop = 0
  let li = 0
  for (const ld of loads) {
    const info = loadInfo[li++]
    if (!ld.connected) continue
    const ok = info.cells.filter(k => reach[k])
    let v = 0; for (const k of ok) v += x[k]
    ld.drop = -v / ok.length
    ld.resistance = ld.drop / ld.current
    power += ld.drop * ld.current
    if (ld.drop > maxDrop) maxDrop = ld.drop
  }
  // Strom je Via/Durchsteck-Pad: Strom über jede Lagenverbindung (Kante) der Hülse, maßgeblich der größte Übergang
  const vias: ViaFlow[] = []
  for (const { f, e } of viaEdges) {
    if (!e.length) continue
    const steps: number[] = []
    let amps = 0, pw = 0
    for (const k of e) {
      const a = ea[k], bb = eb[k]
      const I = reach[a] && reach[bb] ? Math.abs(eg[k] * (x[a] - x[bb])) : 0
      steps.push(I); if (I > amps) amps = I
      const q = I * I / eg[k]
      pw += q
      // Hülsenwärme je zur Hälfte auf die beiden Lagen des Übergangs
      const la = Math.floor(cellOf[a] / n2), lb = Math.floor(cellOf[bb] / n2), c = cellOf[a] - la * n2
      heat[c] += q; out[la].heat![c] += q / 2; out[lb].heat![c] += q / 2
    }
    vias.push({ ...f, steps, amps, power: pw })
  }
  // Zellen-Wärme auf die exakte Gesamtleistung normieren (Mittelung an Ecken unterschätzt leicht)
  let hs = 0; for (let c = 0; c < n2; c++) hs += heat[c]
  if (hs > 0) { const f = power / hs; for (let c = 0; c < n2; c++) heat[c] *= f; for (const o of out) for (let c = 0; c < n2; c++) o.heat![c] *= f }
  onProgress?.(1)
  return {
    net: netName, nx, ny, dx, ox, oy, layers: out, loads, totalCurrent, power, maxDrop, maxJ, peakJ, maxJAt, maxJLayer, heat, vias, plating,
    cells: N, iterations: it, residual: res, ms: Date.now() - t0, warnings
  }
}
