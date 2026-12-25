// Gleichstrom-Verteilung im Kupfer eines Netzes.
//
// Jede Kupferlage ist ein dünnes leitfähiges Blech (Flächenwiderstand ρ/t). Gelöst wird die Laplace-Gleichung ∇·(σt ∇V) = 0
// auf dem Raster des echten Kupfers (Leiterbahnen, Flächen, Pads). Der Strom über eine Zellgrenze rechnet mit ihrem offenen
// Anteil (aperture.ts), darum stimmen gerade Bahnen bei jeder Breite und jedem Winkel. Die Lagen sind über die Kupferwand der
// Bohrungen gekoppelt (barrel.ts).
//
// Anschlüsse: Ein Bauteilanschluss ist viel dicker als die Folie und liegt auf EINEM Potential; er speist die Folie über das Lot.
//  SMD    Lotschicht 60 µm unter dem ganzen Pad. Der Strom geht darin auf den ersten √(ρ_Lot·h/Rs) ≈ 0,13 mm ab der Padkante über –
//         gleichmäßig über das Pad verteilt wäre der Weg im Kupfer zu lang (bei 1 mm Pad 0,33 statt 0,13 Quadrate).
//  Loch   Der Stift kommt von der Bauteilseite und trifft die Folie am Lochrand; zu den anderen Lagen leiten Kupferwand und Lot.
// Quellen liegen auf 0 V, Lasten entnehmen ihren Strom. Pads mit derselben Nummer verbindet das Bauteil innen.
//
// Genauigkeit: Jede Rechnung läuft auch auf dem doppelt so groben Raster. Weichen beide um mehr als 3 % ab, wird feiner gerechnet.
// gridErr ist das Doppelte des Unterschieds: nach P. J. Roache (Grid Convergence Index, J. Fluids Eng. 116, 1994) für zwei Raster
// Sicherheit 3 geteilt durch 2^p − 1, mit p = 4/3 für die Innenecken im Kupfer (Potential ~ r^(2/3)), also 1,97. Bleibt der
// Unterschied über 3 %, sind Stege oder Spalte noch nicht aufgelöst: dann p = 1, also das Dreifache. An zehn Netzen
// echter Platinen lag der Fehler gegen ein bis zu dreimal feineres Raster bei 0,04 … 3,5 %, geschätzt waren 0,4 … 21 %.
import { viaLayers, type Board, type Footprint, type Pad, type Track, type Vec2 } from '../model'
import { viaRing } from '../edit/barrels'
import { segSeg } from '../edit/copper'
import { arcPoints, distToSegment, drillPos, padOutline, emptyBBox, shapeBBox, pointInPoly, polyArea } from '../geom'
import { currentCgNative } from '../native/kernels'
import { viaPlatingOf } from '../rules'
import { layerDepths, stackupOf } from '../stackup'
import { isInner } from '../edit/layers'
import { RHO_CU_20, rhoCu } from '../calc/copper'
import type { Basis, Input } from '../calc/basis'
import { barrelSiemens, foil, holeEquivalent, holeSpan, minCopper, padHole, RHO_SOLDER_20, soldered, wallPoints, type HoleAxis } from './barrel'
import { cellAreas, mesh, pieceAt, type Cap, type LayerMesh, type Shape } from './aperture'

/** Anschluss: Quelle (liegt auf 0 V Bezug; volts nur zur Information und für Umrechnungen) oder Last mit Strom in A */
export interface CurrentTerminal { ref: string; pad: string; role: 'source' | 'load'; current: number; volts?: number }
export interface CurrentSettings {
  maxCells: number; copperTemp: number; outerCopperOz?: number
  /** Kupfertemperatur je Stelle in °C (coupled.ts); sonst überall copperTemp */
  tempAt?: (layer: string, x: number, y: number) => number
  /** false: ohne Vergleichsrechnung auf dem gröberen Raster und ohne Verfeinern (dann kein gridErr und kein Bereich) */
  gridCheck?: boolean
}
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
/** Lotschicht unter einem SMD-Anschluss in mm: Schablone 0,12 mm, Paste rund zur Hälfte Metall (geschätzt) */
const SOLDER_H = 0.06
/** Ab diesem Unterschied zum doppelt so groben Raster wird feiner gerechnet */
export const GRID_LIMIT = 0.03
/** Sicherheit auf den Unterschied der Raster (Kopf der Datei) */
const GRID_SAFE = 2
/** Strom durch die Hülse eines Vias oder Durchsteck-Pads */
export interface ViaFlow {
  kind: 'via' | 'pad'
  /** Index in board.vias (kind 'via') */
  i?: number
  /** Bauteil und Pad (kind 'pad') */
  ref?: string; pad?: string
  at: Vec2; drill: number
  /** Strom je Lagenübergang (von oben nach unten, nur Lagen mit Kupfer am Loch) in A, Betrag */
  steps: number[]
  /** maßgeblicher Strom: größter Lagenübergang, in A */
  amps: number
  /** Verlustleistung in der Hülse in W */
  power: number
  /** Durchsteck-Pad: Loch mit Lot gefüllt gerechnet (Bauteil wird bestückt) */
  solder?: boolean
}
export interface LoadResult {
  ref: string; pad: string; current: number
  /** Abfall von der Quelle bis zum Bauteilanschluss in V (mit seiner Lotschicht) */
  drop: number
  resistance: number; connected: boolean
  /** Bereich für drop */
  basis?: Basis
}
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
  /** Strom, den jeder Quellen-Anschluss liefert, in A (alle liegen auf demselben Potential) */
  sources?: { ref: string; pad: string; amps: number }[]
  /** Anteil der Lagen an der Verlustleistung in W, Hülsen je zur Hälfte (Reihenfolge wie layers) */
  layerPower?: number[]
  /** geschätzter Rasterfehler der Spannungsabfälle (Anteil, 0,01 = 1 %), sichere Seite; 1 = Verbindungen hängen am Raster; fehlt ohne gridCheck */
  gridErr?: number
  /** Verfahren, Annahmen und Grenzen; lo/hi = Bereich für maxDrop */
  basis?: Basis
}

/** Länge einer Leiterbahn in mm, Bögen als Bogen gemessen */
export function trackLength(t: Pick<Track, 'a' | 'b' | 'm'>): number {
  const p = t.m ? arcPoints(t.a, t.m, t.b, 0.1) : [t.a, t.b]
  let s = 0
  for (let i = 1; i < p.length; i++) s += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y)
  return s
}

/** Zellenzahl-Schätzung und Rasterweite für ein Netz (auch für die Laufzeitschätzung). */
export function currentGrid(board: Board, net: number, maxCells: number, cell?: number) {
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
  for (const t of board.tracks) if (t.net === net) area += trackLength(t) * t.w
  for (const z of board.zones) if (z.net === net) z.polys.forEach((p, i) => { area += Math.abs(polyArea(p)); for (const h of z.holes?.[i] ?? []) area -= Math.abs(polyArea(h)) })
  for (const f of board.footprints) for (const p of f.pads) if (p.net === net) area += p.size.x * p.size.y * (p.type === 'thru' ? layers.length : 1)
  const dx = cell ?? Math.max(0.04, Math.sqrt(Math.max(area, 1) / maxCells), Math.sqrt(W * H / 1.5e6))
  // Kanten im glatten Millimetermaß sollen nicht genau auf Rasterlinien fallen: Ursprung um einen krummen Bruchteil versetzt
  const nx = Math.ceil(W / dx) + 5, ny = Math.ceil(H / dx) + 5
  return { ox: bb.minX - 2.3819 * dx, oy: bb.minY - 2.3819 * dx, dx, nx, ny, layers, cells: Math.round(Math.max(area, 1) / (dx * dx)) }
}

/** Grobe Laufzeitschätzung in Sekunden (nsPerCellIter aus einem früheren Lauf, sonst Standardwert). */
export function estimateCurrentSeconds(cells: number, nx: number, ny: number, nsPerCellIter = 14): number {
  // Die Schrittzahl des Lösers wächst mit der Länge des Netzes in Zellen, nicht mit der Zellenzahl
  const iters = 2 * (nx + ny) + 200
  // ein Achtel kommt für die Vergleichsrechnung auf dem groben Raster dazu
  return 1.125 * cells * iters * nsPerCellIter * 1e-9 + 0.15
}

/** Größte Abweichung der Abfälle zweier Rechnungen; kleine Abfälle zählen gegen ein Fünftel des größten. Andere Verbindungen: 1 */
function gridDiff(coarse: CurrentResult, fine: CurrentResult): number {
  let e = 0
  fine.loads.forEach((l, i) => {
    const c = coarse.loads[i]
    if (l.connected !== c?.connected) e = Math.max(e, 1)
    else if (l.connected && fine.maxDrop > 0) e = Math.max(e, Math.abs(c.drop - l.drop) / Math.max(l.drop, 0.2 * fine.maxDrop))
  })
  return e
}

export function simulateCurrent(
  board: Board, netName: string, terminals: CurrentTerminal[], settings: CurrentSettings = defaultCurrentSettings,
  onProgress?: (f: number) => void
): CurrentResult {
  const t0 = Date.now()
  const net = board.nets.indexOf(netName)
  if (net <= 0) throw new Error(`Netz „${netName}" nicht gefunden.`)
  const g = currentGrid(board, net, settings.maxCells)
  if (!g) throw new Error(`Das Netz „${netName}" hat kein Kupfer.`)
  const run = (dx: number, a: number, b: number) => solveNet(board, netName, net, terminals, settings, dx, f => onProgress?.(a + (b - a) * f))
  if (settings.gridCheck === false) return { ...run(g.dx, 0, 1), ms: Date.now() - t0 }
  const coarse = run(2 * g.dx, 0, 0.1)
  let r = run(g.dx, 0.1, 0.9), err = gridDiff(coarse, r)
  // Feiner rechnen, solange das Raster zu ungenau ist – höchstens fünfmal so viele Zellen wie gewünscht
  for (let n = 0; n < 3 && err > GRID_LIMIT && 4 * r.cells <= 5 * settings.maxCells && 4 * r.nx * r.ny * r.layers.length <= 6e6; n++) {
    const next = run(r.dx / 2, 0.9, 0.99)
    err = gridDiff(r, next); r = next
  }
  const poor = err > GRID_LIMIT
  err = r.gridErr = Math.min(1, (poor ? 3 : GRID_SAFE) * err)
  if (poor) r.warnings.push(err >= 1 ? 'Ob alle Lasten verbunden sind, hängt am Rechenraster: eine sehr schmale Stelle oder Lücke im Kupfer. Dort nachsehen, das Ergebnis nicht verwenden.'
    : `Rasterfehler geschätzt ±${de(err * 100, 1)} % – schmale Stege oder Spalte im Kupfer sind noch nicht fein genug aufgelöst.`)
  // Bereich: Rasterfehler, dazu die Kupferdicke – nach unten 15 % mehr Kupfer, nach oben die kleinste zulässige Dicke je Lage
  const thin = r.power > 0 && r.layerPower ? r.layerPower.reduce((s, p, i) => { const t = copperOf(board, r.layers[i].layer, settings); return s + p / r.power * (t / minCopper(t, isInner(r.layers[i].layer)) - 1) }, 0) : 0
  const lo = (v: number) => v * (1 - Math.min(1, err)) / 1.15, hi = (v: number) => v * (1 + err + thin)
  for (const l of r.loads) if (l.connected) l.basis = { method: 'Spannungsabfall von der Quelle bis zum Anschluss', lo: lo(l.drop), hi: hi(l.drop) }
  if (r.basis) {
    r.basis.lo = lo(r.maxDrop); r.basis.hi = hi(r.maxDrop)
    r.basis.limits?.push(`Bereich: Raster ±${de(err * 100, 1)} %, Kupfer 15 % dicker bis zur kleinsten zulässigen Dicke (IPC-6012 Klasse 2: Widerstand +${de(thin * 100, 0)} %)`)
  }
  r.ms = Date.now() - t0
  onProgress?.(1)
  return r
}

const de = (v: number, d = 2) => String(+v.toFixed(d)).replace('.', ',')
/** Kupferdicke der Lage in mm, außen durch die Einstellung ersetzbar */
const copperOf = (board: Board, layer: string, s: CurrentSettings) => (layer === 'F.Cu' || layer === 'B.Cu') && s.outerCopperOz ? s.outerCopperOz * 0.035 : foil(board, layer)

/** Eine Rechnung auf dem Raster dx (mm) */
function solveNet(board: Board, netName: string, net: number, terminals: CurrentTerminal[], settings: CurrentSettings, cell: number, onProgress?: (f: number) => void): CurrentResult {
  const t0 = Date.now(), grid = currentGrid(board, net, settings.maxCells, cell)!
  const { ox, oy, dx, nx, ny, layers } = grid
  const n2 = nx * ny, L = layers.length
  const warnings: string[] = []
  const tempAt = settings.tempAt ?? (() => settings.copperTemp)
  const plating = viaPlatingOf(board).mm
  const stackup = stackupOf(board), depths = layerDepths(board, stackup)
  const depthOf = layers.map(l => depths[board.copperLayers.indexOf(l)])
  // Löcher des Netzes: Vias (leer) und Durchsteck-Pads (mit Lot gefüllt, wenn das Bauteil bestückt wird)
  interface Hole { ref?: Pad; f: Omit<ViaFlow, 'steps' | 'amps' | 'power'>; ax: HoleAxis; len: number; on: string[]; G: number }
  const holes: Hole[] = [], rhoHole = (p: Vec2) => layers.reduce((a, l) => a + rhoCu(tempAt(l, p.x, p.y)), 0) / L
  board.vias.forEach((v, i) => { if (v.net === net && v.drill > 0) holes.push({ f: { kind: 'via', i, at: v.at, drill: v.drill }, ax: { a: v.at, b: v.at, r: v.drill / 2 }, len: 0, on: viaLayers(v, board.copperLayers), G: barrelSiemens(v.drill, plating, rhoHole(v.at)) }) })
  for (const f of board.footprints) for (const p of f.pads) if (p.net === net && p.type === 'thru' && p.drill && p.drill.d > 0) {
    const ax = padHole(p), w = p.drill.w ?? p.drill.d, solder = soldered(f)
    holes.push({ ref: p, f: { kind: 'pad', ref: f.ref, pad: p.num, at: drillPos(p), drill: p.drill.d, solder }, ax, len: Math.hypot(ax.b.x - ax.a.x, ax.b.y - ax.a.y), on: board.copperLayers, G: barrelSiemens(p.drill.d, plating, rhoHole(drillPos(p)), w, solder) })
  }
  const dxm = dx * 1e-3

  // ---------- Kupfer je Lage als offene Anteile der Zellgrenzen ----------
  const cellAt = (p: Vec2) => { const i = Math.floor((p.x - ox) / dx), j = Math.floor((p.y - oy) / dx); return i >= 0 && j >= 0 && i < nx && j < ny ? j * nx + i : -1 }
  const thick = layers.map(l => copperOf(board, l, settings) * 1e-3)
  const open: LayerMesh[] = []
  /** Lagen, an denen die Hülse eines Lochs wirklich Kupfer berührt (Freistellungen nicht) */
  const joins = holes.map(() => new Set<number>())
  const idx = new Int32Array(L * n2).fill(-1)
  const EPS = 1e-6
  layers.forEach((layer, l) => {
    const shapes: Shape[] = [], own: Vec2[] = []
    for (const t of board.tracks) if (t.net === net && t.layer === layer && t.w > 0) {
      const p = t.m ? arcPoints(t.a, t.m, t.b, 0.1) : [t.a, t.b]
      for (let i = 1; i < p.length; i++) shapes.push({ a: p[i - 1], b: p[i], r: t.w / 2 })
      own.push(t.a, t.b)
    }
    const areas = board.zones.filter(z => z.net === net && z.layer === layer).flatMap(z => z.polys.map((p, i) => [p, ...(z.holes?.[i] ?? [])]))
    shapes.push(...areas)
    for (const v of board.vias) if (v.net === net && v.d > 0 && viaRing(v, layer, board)) { shapes.push({ a: v.at, b: v.at, r: v.d / 2 }); own.push(v.at) }
    for (const f of board.footprints) for (const p of f.pads) if (p.net === net && p.type !== 'np_thru' && p.layers.includes(layer)) { shapes.push([padOutline(p)]); own.push(p.at) }
    // Leere Löcher: Dort fehlt die Folie, nur die Kupferwand leitet quer herum (barrel.ts, holeEquivalent). Mit Lot gefüllte bleiben voll.
    const drilled: (Cap & { s: number })[] = []
    /** Berührt Kupfer die Wand einer Hülse, also die Linie im Abstand R um ihre Achse? Dazu muss es näher und weiter als R reichen. */
    const touches = (ax: HoleAxis, R: number) => shapes.some(s => {
      const away = (p: Vec2) => distToSegment(p, ax.a, ax.b)
      if (!Array.isArray(s)) return segSeg(s.a, s.b, ax.a, ax.b).d - s.r < R && Math.max(away(s.a), away(s.b)) + s.r > R
      // Fläche: ein Rand kreuzt die Wand, oder die Wand liegt ganz im Kupfer
      if (s.some(l => l.some(p => away(p) > R) && l.some((p, i) => segSeg(l[(i || l.length) - 1], p, ax.a, ax.b).d < R))) return true
      const q = wallPoints(ax, R, 1)[0]; return s.reduce((c, l) => pointInPoly(q.x, q.y, l) ? !c : c, false)
    })
    holes.forEach((h, i) => {
      if (!h.on.includes(layer)) return
      const v = h.f.i !== undefined ? board.vias[h.f.i] : undefined, ring = v ? viaRing(v, layer, board) && v.d / 2 > h.ax.r : true
      if (ring || touches(h.ax, h.ax.r + plating)) joins[i].add(l)
      if (h.f.solder) return
      const z = depths[board.copperLayers.indexOf(layer)], sp = holeSpan(board, depths, h.on)
      drilled.push({ a: h.ax.a, b: h.ax.b, r: h.ax.r, s: holeEquivalent(h.ax.r, plating, z - sp.top, sp.bottom - z) * 1e-3 / thick[l] })
    })
    const o = mesh(shapes, drilled, grid)
    open.push(o)
    // Zelle mit Kupfer: eine offene Kante, oder die Form liegt ganz in ihr
    const base = l * n2
    for (let c = 0; c < n2; c++) { if (o.right[c] > EPS) idx[base + c] = idx[base + c + 1] = 0; if (o.down[c] > EPS) idx[base + c] = idx[base + c + nx] = 0 }
    for (const c of o.split.keys()) idx[base + c] = 0
    for (const e of o.links) idx[base + e.a] = idx[base + e.b] = 0
    for (const p of own) { const c = cellAt(p); if (c >= 0) idx[base + c] = 0 }
  })

  // ---------- Unbekannte: Zellen mit Kupfer, dahinter die weiteren Stücke geteilter Zellen, dahinter je Anschluss einer ----------
  let Nc = 0
  for (let q = 0; q < L * n2; q++) if (idx[q] >= 0) idx[q] = Nc++
  if (!Nc) throw new Error(`Das Netz „${netName}" hat kein Kupfer.`)
  const more = new Map<number, number>(), Nm = Nc // erstes weiteres Stück je Zelle, die übrigen folgen
  open.forEach((o, l) => { for (const [c, p] of o.split) { more.set(l * n2 + c, Nc); Nc += p.length - 1 } })
  /** Unbekannte des Stücks p in Zelle c der Lage l */
  const node = (l: number, c: number, p = 0) => p ? more.get(l * n2 + c)! + p - 1 : idx[l * n2 + c]
  const nodeAt = (l: number, c: number, x: number, y: number) => node(l, c, pieceAt(open[l].split.get(c), x, y))
  const N = Nc + terminals.length
  const cellOf = new Int32Array(N).fill(-1), sig = new Float64Array(Nc) // Leitfähigkeit des Kupfers in S/m
  for (let q = 0; q < L * n2; q++) if (idx[q] >= 0) cellOf[idx[q]] = q
  open.forEach((o, l) => { for (const [c, p] of o.split) for (let i = 1; i < p.length; i++) cellOf[node(l, c, i)] = l * n2 + c })
  for (let k = 0; k < Nc; k++) { const q = cellOf[k], l = Math.floor(q / n2), c = q - l * n2, i = c % nx; sig[k] = 1 / rhoCu(tempAt(layers[l], ox + (i + 0.5) * dx, oy + ((c - i) / nx + 0.5) * dx)) }

  // Kanten: rechts/unten in der Lage, dazu Lagenverbindungen
  const gr = new Float64Array(N), gd = new Float64Array(N)
  const nr = new Int32Array(N).fill(-1), nd = new Int32Array(N).fill(-1)
  for (let k = 0; k < Nm; k++) {
    const q = cellOf[k], l = Math.floor(q / n2), c = q - l * n2, ar = open[l].right[c], ad = open[l].down[c]
    if (ar > EPS) { const m = idx[q + 1]; nr[k] = m; gr[k] = ar * thick[l] * 2 * sig[k] * sig[m] / (sig[k] + sig[m]) }
    if (ad > EPS) { const m = idx[q + nx]; nd[k] = m; gd[k] = ad * thick[l] * 2 * sig[k] * sig[m] / (sig[k] + sig[m]) }
  }
  const ea: number[] = [], eb: number[] = [], eg: number[] = []
  const planar: { e: number; l: number; f: number; right: boolean }[] = []
  open.forEach((o, l) => { for (const { a, p, b, q, f, right } of o.links) if (f > EPS) { const m = node(l, a, p), k = node(l, b, q); planar.push({ e: ea.length, l, f, right }); ea.push(m); eb.push(k); eg.push(f * thick[l] * 2 * sig[k] * sig[m] / (sig[k] + sig[m])) } })
  // Lagenverbindungen: Die Hülse trifft die Folie auf dem Kreis r + Wanddicke. Der Umfang wird auf die Zellen verteilt, durch die er
  // läuft; je Zelle verbindet ihr Anteil der Wand die Lagen mit Kupfer, über den wahren Abstand der Lagen (Lagenaufbau). So
  // hängt der Übergang vom Blech in die Hülse nicht an der Rasterweite wie bei einem einzelnen Punkt.
  const viaEdges: { f: Hole['f']; e: { k: number; la: number; lb: number }[] }[] = []
  const wallOf = (h: Hole) => {
    const wall = new Map<number, { part: number; x: number; y: number }>(), pts = wallPoints(h.ax, h.ax.r + plating, dx / 8)
    for (const p of pts) { const c = cellAt(p); if (c < 0) continue; const w = wall.get(c); if (w) w.part += 1 / pts.length; else wall.set(c, { part: 1 / pts.length, x: p.x, y: p.y }) }
    return wall
  }
  holes.forEach((h, hi) => {
    const wall = wallOf(h)
    const e: { k: number; la: number; lb: number }[] = []
    for (const [c, { part, x: wx, y: wy }] of wall) {
      let prev = -1, lp = -1
      for (let l = 0; l < L; l++) {
        const k = joins[hi].has(l) ? nodeAt(l, c, wx, wy) : -1; if (k < 0) continue
        if (prev >= 0) { e.push({ k: ea.length, la: lp, lb: l }); ea.push(prev); eb.push(k); eg.push(h.G * part / (Math.max(1e-3, depthOf[l] - depthOf[lp]) * 1e-3)) }
        prev = k; lp = l
      }
    }
    viaEdges.push({ f: h.f, e })
  })

  // ---------- Anschlüsse ----------
  // Zellen unter dem Pad mit ihrem Leitwert zum Bauteilanschluss in S (SMD: Lotschicht; Loch: Lot zwischen Stift und Wand)
  const contact = (f: Footprint, p: Pad): [number, number][] => {
    const out: [number, number][] = [], rs = RHO_SOLDER_20 * rhoHole(p.at) / RHO_CU_20
    const hi = p.type === 'thru' && p.drill && p.drill.d > 0 ? holes.findIndex(h => h.ref === p) : -1
    if (hi >= 0) {
      const h = holes[hi], wall = wallOf(h), order = layers.map((_, l) => l); if (f.side === 'bottom') order.reverse()
      // Ringspalt zwischen Stift (70 % des Lochs) und Wand: 2π·r/(ρ·ln(1/0,7)) auf eine Tiefe von einem Lochradius; beim Langloch
      // dazu die beiden geraden Seiten, ebener Spalt 0,3·r
      const G = (2 * Math.PI * h.ax.r / Math.log(1 / 0.7) + 2 * h.len / 0.3) * 1e-3 / rs
      for (const l of order) {
        for (const [c, w] of wall) { const k = joins[hi].has(l) ? nodeAt(l, c, w.x, w.y) : -1; if (k >= 0) out.push([k, G * w.part]) }
        if (out.length) return out
      }
      return out
    }
    const o = padOutline(p), area = Math.abs(polyArea(o))
    for (let l = 0; l < L; l++) {
      if (!p.layers.includes(layers[l])) continue
      const under = cellAreas([o], grid, area), mid = cellAt(p.at)
      if (!under.size && mid >= 0) under.set(mid, { a: area, x: p.at.x, y: p.at.y, w: 1 }) // Pad zwischen den Hilfslinien eines sehr groben Rasters
      for (const [c, { a, x, y }] of under) { const k = nodeAt(l, c, x, y); if (k >= 0 && a > 0) out.push([k, a * 1e-6 / (rs * SOLDER_H * 1e-3)]) }
    }
    return out
  }
  // Mehrere Pads mit derselben Nummer (Kühlfahne und Pin, geteilte Kühlfläche) sind ein Anschluss: Das Bauteil verbindet sie innen
  const fixed = new Uint8Array(N), b = new Float64Array(N)
  let nSources = 0
  const terms: { t: CurrentTerminal; k: number; cells: [number, number][] }[] = []
  terminals.forEach((t, i) => {
    const has = (p: Pad) => p.num === t.pad && p.net === net, f = board.footprints.find(q => q.ref === t.ref && q.pads.some(has)), ps = f?.pads.filter(has) ?? []
    if (!f || !ps.length) { warnings.push(`Anschluss ${t.ref}.${t.pad} liegt nicht auf dem Netz ${netName}.`); return }
    const cells = ps.flatMap(p => contact(f, p))
    if (!cells.length) { warnings.push(`Anschluss ${t.ref}.${t.pad} hat keine Kupferfläche im Raster.`); return }
    if (t.role === 'source') { fixed[Nc + i] = 1; nSources++ }
    else if (!(t.current > 0)) return
    terms.push({ t, k: Nc + i, cells })
  })
  if (!nSources) throw new Error('Mindestens ein Anschluss muss als Quelle gewählt sein.')
  if (!terms.some(q => q.t.role === 'load')) throw new Error('Mindestens ein Anschluss muss als Last mit einem Strom größer 0 gewählt sein.')

  // ---------- Erreichbarkeit: was nicht über Kupfer mit einer Quelle verbunden ist, wird ausgeschlossen (nicht durch Bauteile hindurch) ----------
  const adjE: number[][] = []
  for (let e = 0; e < ea.length; e++) { (adjE[ea[e]] ??= []).push(eb[e]); (adjE[eb[e]] ??= []).push(ea[e]) }
  const nl = new Int32Array(N).fill(-1), nu = new Int32Array(N).fill(-1)
  for (let k = 0; k < Nc; k++) { if (nr[k] >= 0) nl[nr[k]] = k; if (nd[k] >= 0) nu[nd[k]] = k }
  const reach = new Uint8Array(N)
  const stack: number[] = []
  for (const q of terms) if (q.t.role === 'source') { reach[q.k] = 1; for (const [k] of q.cells) if (!reach[k]) { reach[k] = 1; stack.push(k) } }
  while (stack.length) {
    const k = stack.pop()!
    const visit = (m: number) => { if (m >= 0 && !reach[m]) { reach[m] = 1; stack.push(m) } }
    visit(nr[k]); visit(nd[k]); visit(nl[k]); visit(nu[k])
    const a = adjE[k]; if (a) for (const m of a) visit(m)
  }
  const loads: LoadResult[] = []
  let totalCurrent = 0
  const joint: { t: CurrentTerminal; k: number; e0: number; e1: number }[] = []
  for (const { t, k, cells } of terms) {
    const ok = cells.filter(q => reach[q[0]]), e0 = ea.length
    if (ok.length) reach[k] = 1
    for (const [c, G] of ok) { ea.push(c); eb.push(k); eg.push(G) }
    joint.push({ t, k, e0, e1: ea.length })
    if (t.role === 'source') continue
    if (!ok.length) {
      warnings.push(`${t.ref}.${t.pad} ist nicht über Kupfer mit einer Quelle verbunden – Netz nicht fertig geroutet oder Fläche nicht gefüllt?`)
      loads.push({ ref: t.ref, pad: t.pad, current: t.current, drop: NaN, resistance: NaN, connected: false })
      continue
    }
    b[k] = -t.current
    totalCurrent += t.current
    loads.push({ ref: t.ref, pad: t.pad, current: t.current, drop: 0, resistance: 0, connected: true })
  }
  const E = ea.length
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
  // Stromdichte j = σ·ΔV/dx an jeder offenen Zellgrenze, je Zelle nach den offenen Anteilen gemittelt: so stimmt sie auch in
  // angeschnittenen Randzellen. Wärme G·ΔV² jeder Kante je zur Hälfte in ihre beiden Zellen – in Summe genau die Verlustleistung.
  const jx = new Float64Array(Nc), jy = new Float64Array(Nc), wx = new Float64Array(Nc), wy = new Float64Array(Nc), lp = new Float64Array(L)
  const warm = (k: number, q: number) => { const l = Math.floor(cellOf[k] / n2), c = cellOf[k] - l * n2; heat[c] += q; out[l].heat![c] += q; lp[l] += q }
  for (let k = 0; k < Nc; k++) {
    if (!reach[k]) continue
    const l = Math.floor(cellOf[k] / n2), c = cellOf[k] - l * n2
    let m = nr[k]; if (m >= 0) { const a = open[l].right[c], d = x[k] - x[m], f = gr[k] * d / (dxm * thick[l]); jx[k] += f; jx[m] += f; wx[k] += a; wx[m] += a; const q = gr[k] * d * d / 2; warm(k, q); warm(m, q) }
    m = nd[k]; if (m >= 0) { const a = open[l].down[c], d = x[k] - x[m], f = gd[k] * d / (dxm * thick[l]); jy[k] += f; jy[m] += f; wy[k] += a; wy[m] += a; const q = gd[k] * d * d / 2; warm(k, q); warm(m, q) }
  }
  for (const { e, l, f: a, right } of planar) {
    const k = ea[e], m = eb[e]; if (!reach[k] || !reach[m]) continue
    const d = x[k] - x[m], f = eg[e] * d / (dxm * thick[l]), q = eg[e] * d * d / 2, J = right ? jx : jy, w = right ? wx : wy
    J[k] += f; J[m] += f; w[k] += a; w[m] += a; warm(k, q); warm(m, q)
  }
  // Schmale schräge Bahn: Manche Zelle verlässt sie nur nach rechts, nicht nach unten. Die fehlende Richtung kommt von den Nachbarn.
  const lend = (J: Float64Array, w: Float64Array, nb: Int32Array) => {
    const S = new Float64Array(Nc), W = new Float64Array(Nc)
    for (let k = 0; k < Nc; k++) { const m = nb[k]; if (m < 0) continue; if (!w[k] && w[m]) { S[k] += J[m]; W[k] += w[m] } if (!w[m] && w[k]) { S[m] += J[k]; W[m] += w[k] } }
    for (let k = 0; k < Nc; k++) if (!w[k] && W[k]) { J[k] = S[k] / W[k]; lent[k] = 1 }
  }
  const lent = new Uint8Array(Nc)
  lend(jy, wy, nr); const ly = lent.slice(); lent.fill(0); lend(jx, wx, nd)
  let maxJ = 0, maxJAt: Vec2 = { x: 0, y: 0 }, maxJLayer = layers[0]
  const hist = new Float64Array(4096); let histMax = 0
  for (let k = 0; k < Nc; k++) {
    if (!reach[k]) continue
    const l = Math.floor(cellOf[k] / n2), c = cellOf[k] - l * n2, o = out[l]
    const ax = wx[k] ? jx[k] / wx[k] * 1e-6 : lent[k] ? jx[k] * 1e-6 : 0, ay = wy[k] ? jy[k] / wy[k] * 1e-6 : ly[k] ? jy[k] * 1e-6 : 0, j = Math.hypot(ax, ay) // A/mm²
    if (k < Nm) { o.v[c] = x[k]; o.jx[c] = ax; o.jy[c] = ay; o.j[c] = j } // geteilte Zelle: angezeigt wird das Hauptstück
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
  const sources: NonNullable<CurrentResult['sources']> = []
  let li = 0
  for (const { t, k, e0, e1 } of joint) {
    let I = 0
    for (let e = e0; e < e1; e++) { const i = eg[e] * (x[ea[e]] - x[k]); I += i; warm(ea[e], i * i / eg[e]) }
    if (t.role === 'source') { sources.push({ ref: t.ref, pad: t.pad, amps: -I }); continue }
    const ld = loads[li++]
    if (!ld.connected) continue
    ld.drop = -x[k]
    ld.resistance = ld.drop / ld.current
    power += ld.drop * ld.current
    if (ld.drop > maxDrop) maxDrop = ld.drop
  }
  // Strom je Via/Durchsteck-Pad: Strom über jede Lagenverbindung (Kante) der Hülse, maßgeblich der größte Übergang
  const vias: ViaFlow[] = []
  for (const { f, e } of viaEdges) {
    if (!e.length) continue
    // Übergänge zwischen den Lagen, die das Loch berührt; eine Kante über eine Lage ohne Kupfer zählt in jedem dazwischen
    const on = [...new Set(e.flatMap(q => [q.la, q.lb]))].sort((a, b) => a - b), sum = new Float64Array(on.length - 1)
    let pw = 0
    for (const { k, la: l0, lb: l1 } of e) {
      const a = ea[k], bb = eb[k]
      const I = reach[a] && reach[bb] ? eg[k] * (x[a] - x[bb]) : 0
      for (let s = on.indexOf(l0); on[s] < l1; s++) sum[s] += I
      const q = I * I / eg[k]
      pw += q
      // Hülsenwärme je zur Hälfte auf die beiden Lagen des Übergangs
      const la = Math.floor(cellOf[a] / n2), lb = Math.floor(cellOf[bb] / n2), c = cellOf[a] - la * n2
      heat[c] += q; out[la].heat![c] += q / 2; out[lb].heat![c] += q / 2; lp[la] += q / 2; lp[lb] += q / 2
    }
    const steps = Array.from(sum, Math.abs)
    vias.push({ ...f, steps, amps: Math.max(...steps), power: pw })
  }
  onProgress?.(1)
  return {
    net: netName, nx, ny, dx, ox, oy, layers: out, loads, totalCurrent, power, maxDrop, maxJ, peakJ, maxJAt, maxJLayer, heat, vias, plating, sources, layerPower: Array.from(lp),
    cells: Nc, iterations: it, residual: res, ms: Date.now() - t0, warnings, basis: basisOf()
  }

  function tempRange(): string {
    let lo = Infinity, hi = -Infinity
    for (let k = 0; k < Nc; k++) if (reach[k]) { const l = Math.floor(cellOf[k] / n2), c = cellOf[k] - l * n2, t = tempAt(layers[l], ox + (c % nx + 0.5) * dx, oy + (Math.floor(c / nx) + 0.5) * dx); if (t < lo) lo = t; if (t > hi) hi = t }
    return `${de(lo, 1)} … ${de(hi, 1)} °C`
  }
  function basisOf(): Basis {
    const inputs: Input[] = [
      { name: 'Spezifischer Widerstand von Kupfer', value: `${de(rhoCu(20) * 1e8, 3)} µΩ·cm bei 20 °C, je Kelvin 0,393 % mehr`, trust: 'norm', source: 'IEC 60028' },
      settings.tempAt ? { name: 'Kupfertemperatur', value: tempRange(), trust: 'gerechnet', net: netName, source: 'Wärmerechnung dieser Platine, je Lage und Stelle' } : { name: 'Kupfertemperatur', value: `${de(settings.copperTemp, 1)} °C`, trust: settings.copperTemp === defaultCurrentSettings.copperTemp ? 'geschaetzt' : 'eingabe', net: netName, source: 'überall gleich angenommen; je 10 K ändern sich Widerstand und Abfall um 4 %. Zusammen mit der Wärme gerechnet ergibt sie sich aus der Platine' },
      ...layers.map((l, i): Input => ({ name: `Kupferdicke ${l}`, value: `${de(thick[i] * 1e6, 1)} µm`, trust: (l === 'F.Cu' || l === 'B.Cu') && settings.outerCopperOz ? 'eingabe' : board.copperThickness[l] !== undefined ? 'platine' : 'richtwert' })),
    ]
    if (vias.length) {
      const own = (board.rules?.viaPlating ?? 0) > 0
      inputs.push({ name: 'Kupferdicke in den Bohrungen', value: `${de(plating * 1000, 1)} µm`, trust: own ? 'eingabe' : 'richtwert', source: viaPlatingOf(board).source },
        { name: 'Abstand der Kupferlagen', value: depthOf.slice(1).map((z, i) => `${layers[i]}–${layers[i + 1]} ${de(z - depthOf[i], 3)} mm`).join(', '), trust: stackup.assumed ? 'richtwert' : 'platine', source: `Lagenaufbau ${stackup.name}`,
          ...(stackup.assumed && board.copperLayers.length > 2 ? { ask: 'Welcher Lagenaufbau wird bestellt?' } : {}) })
      if (vias.some(v => v.solder)) inputs.push({ name: 'Stifte in Durchsteck-Pads', value: 'Loch voll Lot (13,2 µΩ·cm), Stift wie Lot gerechnet', trust: 'geschaetzt', source: 'Sn96,5Ag3Cu0,5, Datenblatt Indalloy 256; ein Stift aus Kupfer oder Messing leitet besser' })
    }
    inputs.push({ name: 'Anschlüsse', value: `Bauteilanschluss auf einem Potential, SMD-Pads mit ${de(SOLDER_H * 1000, 0)} µm Lot, Stifte von der Bauteilseite`, trust: 'geschaetzt', source: 'Schablone 0,12 mm, Paste rund zur Hälfte Metall' })
    if (sources.length > 1) inputs.push({ name: 'Aufteilung auf mehrere Quellen-Anschlüsse', value: sources.map(q => `${q.ref}.${q.pad} ${de(q.amps, 2)} A`).join(', '), trust: 'geschaetzt', source: 'alle Quellen auf demselben Potential; Übergangswiderstände von Klemmen (einige mΩ) gleichen die Ströme in Wirklichkeit an' })
    return {
      method: `Gleichstrom im Kupfer: Laplace-Gleichung je Lage auf einem Raster von ${de(dx, 3)} mm, Lagen verbunden über die Kupferwand der Bohrungen`,
      inputs, limits: ['Übergangswiderstände von Klemmen und Steckern und die Widerstände in Bauteilen sind nicht enthalten', ...(settings.tempAt ? [] : ['Das Kupfer hat überall dieselbe Temperatur']), 'Kupferdicken schwanken in der Fertigung; der Widerstand schwankt im selben Verhältnis'],
    }
  }
}
