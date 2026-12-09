// Volle Regelprüfung (DRC) der Platine gegen Entwurfsregeln, Netzklassen und Fertigungsprofil.
// Rein geometrisch auf dem Board-Modell; Kupferflächen zählen so, wie sie gefüllt sind.
import type { Board, Footprint, Pad, Shape, Vec2 } from './model'
import { isFiducial } from './model'
import { lengthReport, netSpot } from './edit/lengths'
import { angleOff, arcPoints, circlePoints, distToSegment, padPolygon, pointInPoly } from './geom'
import { analyzeCopper, ratsnest, segSeg, type Airwire, type Owner } from './edit/copper'
import { fabOf, netRules, rulesBelowFab, rulesOf, type DesignRules, type FabProfile } from './rules'
import { textStrokes } from './export/strokeFont'
import { mainsNets } from './emc/analyze'
import { railVoltage } from './parts/resolve'
import { splitWaived, type Waived } from './review/waivers'

export type DrcKind = 'short' | 'open' | 'clearance' | 'width' | 'via' | 'ring' | 'drill' | 'holes' | 'holeCu' | 'edge' | 'outside' | 'overlap' | 'mask' | 'silk' | 'board' | 'rules' | 'length' | 'angle' | 'mains' | 'keepout'
export const DRC_ORDER: DrcKind[] = ['short', 'open', 'mains', 'keepout', 'clearance', 'width', 'via', 'ring', 'drill', 'holes', 'holeCu', 'edge', 'outside', 'overlap', 'mask', 'silk', 'board', 'rules', 'length', 'angle']
export const DRC_LABEL: Record<DrcKind, string> = {
  short: 'Kurzschluss', open: 'Offene Verbindung', clearance: 'Kupferabstand', width: 'Leiterbahnbreite', via: 'Via', ring: 'Restring',
  drill: 'Bohrung', holes: 'Bohrabstand', holeCu: 'Bohrung zu Kupfer', edge: 'Abstand zur Kante', outside: 'Außerhalb der Platine',
  overlap: 'Bauteilkollision', mask: 'Lötstoppsteg', silk: 'Bestückungsdruck', board: 'Platine', rules: 'Regeln', length: 'Länge und Paare', angle: 'Winkel', mains: 'Netzspannung', keepout: 'Sperrbereich'
}
export interface Violation {
  kind: DrcKind; severity: 'error' | 'warn'
  text: string; at: Vec2
  layer?: string; value?: number; limit?: number; refs?: string[]
}
export interface DrcResult {
  /** offene Verstöße – freigegebene Warnungen (Board.waivers) stehen in `waived`, Fehler sind nie freigegeben */
  violations: Violation[]; airwires: Airwire[]; openNets: number
  /** freigegebene Warnungen mit ihrer Freigabe; zählen nicht in errors/warnings */
  waived: Waived<Violation>[]
  errors: number; warnings: number
  rules: DesignRules; fab: FabProfile; ms: number
}

const EPS = 0.002
/** erlaubte Abweichung vom 45°-Raster in Grad (Rundung der Koordinaten) */
const ANGLE_TOL = 0.5
const mm = (v: number, d = 3) => v.toFixed(d).replace(/\.?0+$/, '').replace('.', ',') || '0'

/** Größte Bohrung, die als Via im Pad gilt (JLCPCB füllt Via-in-Pad bis 0,5 mm Bohrung). */
export const PAD_VIA_MAX_DRILL = 0.5
/**
 * Wärmevia im Footprint: ein kleines, rundes Durchsteckpad ohne Bauteilbein, das in einem SMD-Pad desselben Bauteils
 * mit derselben Nummer liegt (z. B. die Vias im Massepad 41 des ESP32-S3-WROOM-1). Für den Hersteller ist das ein Via:
 * JLCPCB nennt für Vias nur Bohrung und Durchmesser (Durchmesser ≥ Bohrung + 0,1 mm), der Restring für Durchsteckpads
 * (bei 2 oz 0,254 mm) gilt für Bohrungen, in die ein Bauteilbein gelötet wird. Solche Bohrungen prüft die DRC daher
 * mit den Via-Grenzen.
 */
export function isPadVia(f: Footprint, p: Pad): boolean {
  if (p.type !== 'thru' || !p.drill || p.drill.w !== undefined && Math.abs(p.drill.w - p.drill.d) > 1e-6 || p.drill.d > PAD_VIA_MAX_DRILL + 1e-6) return false
  return f.pads.some(q => q !== p && q.type === 'smd' && q.num === p.num && q.net === p.net && q.size.x * q.size.y > p.size.x * p.size.y
    && pointInPoly(p.at.x, p.at.y, padPolygon(q.at, q.size, q.rot, q.shape, q.rratio)))
}

/** Raster über Strecken: liefert zu einem Rechteck die Strecken in der Nähe. */
class SegGrid {
  private cells = new Map<number, number[]>()
  constructor(readonly ax: number[], readonly ay: number[], readonly bx: number[], readonly by: number[], private reach: number, private cell = 2) {
    for (let i = 0; i < ax.length; i++) this.each(Math.min(ax[i], bx[i]) - reach, Math.min(ay[i], by[i]) - reach, Math.max(ax[i], bx[i]) + reach, Math.max(ay[i], by[i]) + reach, k => { const a = this.cells.get(k); if (a) a.push(i); else this.cells.set(k, [i]) })
  }
  private each(x0: number, y0: number, x1: number, y1: number, fn: (k: number) => void) {
    const c = this.cell
    for (let cx = Math.floor(x0 / c); cx <= Math.floor(x1 / c); cx++) for (let cy = Math.floor(y0 / c); cy <= Math.floor(y1 / c); cy++) fn((cx + 20000) * 65536 + (cy + 20000))
  }
  near(x0: number, y0: number, x1: number, y1: number): number[] {
    let one: number[] | undefined, many: Set<number> | undefined
    this.each(x0, y0, x1, y1, k => { const a = this.cells.get(k); if (!a) return; if (!one && !many) one = a; else { if (!many) many = new Set(one); for (const i of a) many.add(i) } })
    return many ? [...many] : one ?? []
  }
  /** Kleinster Abstand der Strecke a–b zu einer Strecke des Rasters (nur bis reach verlässlich). */
  dist(a: Vec2, b: Vec2): { d: number; p: Vec2 } {
    let best = Infinity, p = a
    for (const i of this.near(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y))) {
      const s = segSeg(a, b, { x: this.ax[i], y: this.ay[i] }, { x: this.bx[i], y: this.by[i] })
      if (s.d < best) { best = s.d; p = s.p }
    }
    return { d: best, p }
  }
}
function loopGrid(loops: Vec2[][], reach: number): SegGrid {
  const ax: number[] = [], ay: number[] = [], bx: number[] = [], by: number[] = []
  for (const l of loops) for (let i = 0, j = l.length - 1; i < l.length; j = i++) { ax.push(l[j].x); ay.push(l[j].y); bx.push(l[i].x); by.push(l[i].y) }
  return new SegGrid(ax, ay, bx, by, reach)
}
const polyBox = (p: Vec2[]) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const q of p) { if (q.x < x0) x0 = q.x; if (q.x > x1) x1 = q.x; if (q.y < y0) y0 = q.y; if (q.y > y1) y1 = q.y } return [x0, y0, x1, y1] as const }
/** Abstand einer Strecke zu einem Polygon (0, wenn sie hineinragt). */
function segPoly(a: Vec2, b: Vec2, poly: Vec2[]): { d: number; p: Vec2 } {
  if (pointInPoly(a.x, a.y, poly)) return { d: 0, p: a }
  let best = Infinity, p = a
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const s = segSeg(a, b, poly[j], poly[i]); if (s.d < best) { best = s.d; p = s.p } }
  return { d: best, p }
}
function polyPoly(P: Vec2[], Q: Vec2[]): { d: number; p: Vec2 } {
  let best = Infinity, p = P[0]
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const s = segPoly(P[j], P[i], Q); if (s.d < best) { best = s.d; p = s.p; if (!best) break } }
  return { d: best, p }
}
function shapeLines(s: Shape): Vec2[][] {
  if (s.t === 'line') return [[s.a, s.b]]
  if (s.t === 'arc') return [arcPoints(s.a, s.m, s.b, 0.2)]
  if (s.t === 'circle') { const c = circlePoints(s.c, s.r, 32); return [[...c, c[0]]] }
  return s.pts.length ? [[...s.pts, s.pts[0]]] : []
}
/**
 * Rechtwinklige, nicht konvexe Courtyards (z. B. das T des ESP32-Moduls mit breitem Antennenfeld) in Rechtecke
 * zerlegen – ihre konvexe Hülle würde die freien Ecken neben dem Modul mit belegen und Bauteile dort als Kollision melden.
 * null, wenn der Umriss nicht achsparallel ist oder ein Rechteck bleibt (dann gilt die Hülle).
 */
function courtyardPieces(lines: Vec2[][]): Vec2[][] | null {
  const segs: [Vec2, Vec2][] = []
  for (const l of lines) for (let i = 1; i < l.length; i++) segs.push([l[i - 1], l[i]])
  const E = 1e-4
  if (segs.length < 4 || !segs.every(([a, b]) => Math.abs(a.x - b.x) < E || Math.abs(a.y - b.y) < E)) return null
  const vert = segs.filter(([a, b]) => Math.abs(a.x - b.x) < E && Math.abs(a.y - b.y) > E)
  const ys = [...new Set(segs.flatMap(([a, b]) => [a.y, b.y]).map(y => Math.round(y * 1e4) / 1e4))].sort((a, b) => a - b)
  const out: Vec2[][] = []
  for (let i = 0; i + 1 < ys.length; i++) {
    const ym = (ys[i] + ys[i + 1]) / 2
    const xs = vert.filter(([a, b]) => Math.min(a.y, b.y) < ym && Math.max(a.y, b.y) > ym).map(([a]) => a.x).sort((a, b) => a - b)
    for (let k = 0; k + 1 < xs.length; k += 2) out.push([{ x: xs[k], y: ys[i] }, { x: xs[k + 1], y: ys[i] }, { x: xs[k + 1], y: ys[i + 1] }, { x: xs[k], y: ys[i + 1] }])
  }
  return out.length > 1 ? out : null
}
function hull(pts: Vec2[]): Vec2[] {
  const p = pts.slice().sort((a, b) => a.x - b.x || a.y - b.y)
  if (p.length < 3) return p
  const cr = (o: Vec2, a: Vec2, b: Vec2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
  const lo: Vec2[] = [], up: Vec2[] = []
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q) }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q) }
  lo.pop(); up.pop()
  return lo.concat(up)
}
/** Eindringtiefe zweier konvexer Polygone (≤ 0 = getrennt). */
function convexOverlap(A: Vec2[], B: Vec2[]): number {
  let depth = Infinity
  for (const P of [A, B]) for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const nx = P[i].y - P[j].y, ny = P[j].x - P[i].x, l = Math.hypot(nx, ny)
    if (l < 1e-9) continue
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity
    for (const q of A) { const v = (q.x * nx + q.y * ny) / l; if (v < a0) a0 = v; if (v > a1) a1 = v }
    for (const q of B) { const v = (q.x * nx + q.y * ny) / l; if (v < b0) b0 = v; if (v > b1) b1 = v }
    depth = Math.min(depth, Math.min(a1, b1) - Math.max(a0, b0))
    if (depth <= 0) return depth
  }
  return depth
}

const fpName = (f: Footprint) => f.ref || f.value || 'Bauteil'
const hasCopper = (p: Pad) => p.type !== 'np_thru'

export function runDrc(board: Board, rules: DesignRules = rulesOf(board)): DrcResult {
  const t0 = Date.now()
  const fab = fabOf(rules, board), nr = netRules(board, rules)
  const out: Violation[] = []
  const netName = (n: number) => board.nets[n] || (n ? `Netz ${n}` : 'ohne Netz')
  const rule = (n: number) => nr[n] ?? { cls: '', clearance: rules.clearance, trackWidth: rules.trackWidth, viaDrill: rules.viaDrill, viaDia: rules.viaDia }
  const cls = (n: number) => rule(n).cls ? ` (Klasse ${rule(n).cls})` : ''

  for (const t of rulesBelowFab(rules, fab)) out.push({ kind: 'rules', severity: 'warn', text: t, at: { x: board.bbox.minX, y: board.bbox.minY } })

  // ---------- Platine ----------
  const outer = board.outline[0], cutouts = board.outline.slice(1)
  const inBoard = (p: Vec2) => !outer || (pointInPoly(p.x, p.y, outer) && !cutouts.some(c => pointInPoly(p.x, p.y, c)))
  const bw = board.bbox.maxX - board.bbox.minX, bh = board.bbox.maxY - board.bbox.minY
  const mid = { x: (board.bbox.minX + board.bbox.maxX) / 2, y: (board.bbox.minY + board.bbox.maxY) / 2 }
  if (!outer) out.push({ kind: 'board', severity: 'error', text: 'Keine geschlossene Platinenkontur – Kantenabstände lassen sich nicht prüfen.', at: mid })
  else {
    if (Math.min(bw, bh) < fab.minSize - EPS) out.push({ kind: 'board', severity: 'error', text: `Platine ${mm(bw, 1)} × ${mm(bh, 1)} mm ist kleiner als das Minimum ${fab.minSize} × ${fab.minSize} mm.`, at: mid })
    if (Math.max(bw, bh) > fab.maxSize[0] || Math.min(bw, bh) > fab.maxSize[1]) out.push({ kind: 'board', severity: 'error', text: `Platine ${mm(bw, 1)} × ${mm(bh, 1)} mm ist größer als das Maximum ${fab.maxSize[0]} × ${fab.maxSize[1]} mm.`, at: mid })
  }
  const inside = board.footprints.map(f => !outer || inBoard(f.at) || f.pads.some(p => inBoard(p.at)))
  board.footprints.forEach((f, i) => { if (!inside[i]) out.push({ kind: 'outside', severity: 'warn', text: `${fpName(f)} liegt neben der Platine.`, at: f.at, refs: [f.ref] }) })

  // ---------- Kupfer: Abstände, Kurzschlüsse, offene Verbindungen ----------
  const maxClear = Math.max(rules.clearance, ...nr.map(r => Math.max(r.clearance, r.inner ?? 0)))
  const copper = analyzeCopper(board, maxClear, true, n => { const r = rule(n); return Math.max(r.clearance, r.inner ?? 0) })
  const airwires = ratsnest(copper)
  const label = (o: Owner) => {
    if (o.kind === 'pad') { const f = board.footprints[o.i]; return `${fpName(f)} Pad ${f.pads[o.j].num || '?'} (${netName(o.net)})` }
    return `${o.kind === 'track' ? 'Leiterbahn' : o.kind === 'via' ? 'Via' : 'Kupferfläche'} ${netName(o.net)}`
  }
  for (const p of copper.pairs) {
    const A = copper.owners[p.a], B = copper.owners[p.b]
    if (A.net === B.net) continue
    const ra = rule(A.net), rb = rule(B.net)
    let limit = ra.cls && ra.cls === rb.cls && ra.inner !== undefined ? ra.inner : Math.max(ra.clearance, rb.clearance)
    // Eigener Abstand an den Pads einzelner Bauteile (Feinraster) geht vor
    if (rules.partClearance) for (const o of [A, B]) { const pc = o.kind === 'pad' ? rules.partClearance[board.footprints[o.i].ref] : undefined; if (pc !== undefined) limit = Math.min(limit, pc) }
    if (p.gap >= limit - EPS) continue
    const layer = board.copperLayers[p.layer]
    if (p.gap <= 1e-3) out.push({ kind: 'short', severity: 'error', text: `${label(A)} berührt ${label(B)}`, at: p.at, layer, value: 0, limit })
    else out.push({ kind: 'clearance', severity: 'error', text: `${label(A)} ↔ ${label(B)}: ${mm(p.gap)} mm, verlangt ${mm(limit)} mm`, at: p.at, layer, value: p.gap, limit })
  }
  for (const a of airwires) out.push({ kind: 'open', severity: 'error', text: `${netName(a.net)}: ${mm(Math.hypot(a.a.x - a.b.x, a.a.y - a.b.y), 1)} mm nicht verbunden`, at: { x: (a.a.x + a.b.x) / 2, y: (a.a.y + a.b.y) / 2 } })

  out.push(...mainsChecks(board))

  // ---------- Leiterbahnbreite ----------
  const necks = neckSegments(board, rules.trackWidth, t => rule(t.net).trackWidth)
  for (const [i, t] of board.tracks.entries()) {
    if (!t.layer.endsWith('.Cu')) continue
    const limit = rule(t.net).trackWidth
    if (t.w < limit - EPS && !necks.has(i)) out.push({ kind: 'width', severity: 'error', text: `Leiterbahn ${netName(t.net)}${cls(t.net)}: ${mm(t.w)} mm breit, verlangt ${mm(limit)} mm`, at: { x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 }, layer: t.layer, value: t.w, limit })
  }

  // ---------- Vias ----------
  for (const v of board.vias) {
    const r = rule(v.net), ring = (v.d - v.drill) / 2, who = `Via ${netName(v.net)}${cls(v.net)}`
    if (v.drill < r.viaDrill - EPS) out.push({ kind: 'via', severity: 'error', text: `${who}: Bohrung ${mm(v.drill)} mm, verlangt ${mm(r.viaDrill)} mm`, at: v.at, value: v.drill, limit: r.viaDrill })
    if (v.d < r.viaDia - EPS) out.push({ kind: 'via', severity: 'error', text: `${who}: Durchmesser ${mm(v.d)} mm, verlangt ${mm(r.viaDia)} mm`, at: v.at, value: v.d, limit: r.viaDia })
    if (ring < fab.viaRing - EPS) out.push({ kind: 'ring', severity: 'error', text: `${who}: Restring ${mm(ring)} mm, Minimum ${mm(fab.viaRing)} mm`, at: v.at, value: ring, limit: fab.viaRing })
  }

  // ---------- Bohrungen: Größe, Restring, Abstände ----------
  interface Hole { at: Vec2; r: number; kind: 'via' | 'pth' | 'npth'; net: number; who: string }
  const holes: Hole[] = board.vias.map(v => ({ at: v.at, r: v.drill / 2, kind: 'via' as const, net: v.net, who: `Via ${netName(v.net)}` }))
  board.footprints.forEach((f, fi) => {
    if (!inside[fi]) return
    for (const p of f.pads) {
      if (!p.drill) continue
      const d = Math.min(p.drill.d, p.drill.w ?? p.drill.d), who = `${fpName(f)} ${p.type === 'np_thru' ? 'Bohrung' : 'Pad ' + (p.num || '?')}`
      if (isPadVia(f, p)) {
        // Wärmevia im Pad: Grenzen wie ein Via (Bohrung, Restring), Abstände wie ein Via
        const vw = `${who} (Via im Pad)`, ring = (Math.min(p.size.x, p.size.y) - d) / 2
        holes.push({ at: p.at, r: d / 2, kind: 'via', net: p.net, who: vw })
        if (d < fab.viaDrill - EPS) out.push({ kind: 'via', severity: 'error', text: `${vw}: Bohrung ${mm(d)} mm, Minimum ${mm(fab.viaDrill)} mm`, at: p.at, value: d, limit: fab.viaDrill })
        if (ring < fab.viaRing - EPS) out.push({ kind: 'ring', severity: 'error', text: `${vw}: Restring ${mm(ring)} mm, Minimum ${mm(fab.viaRing)} mm`, at: p.at, value: ring, limit: fab.viaRing })
        continue
      }
      holes.push({ at: p.at, r: d / 2, kind: p.type === 'np_thru' ? 'npth' : 'pth', net: p.net, who })
      const min = p.type === 'np_thru' ? fab.npthMin : fab.drillMin
      if (d < min - EPS) out.push({ kind: 'drill', severity: 'error', text: `${who}: ${p.type === 'np_thru' ? 'Bohrung ohne Kupfer' : 'Bohrung'} ${mm(d)} mm, Minimum ${mm(min)} mm`, at: p.at, value: d, limit: min })
      if (d > fab.drillMax + EPS && !p.drill.w) out.push({ kind: 'drill', severity: 'warn', text: `${who}: Bohrung ${mm(d)} mm wird ab ${mm(fab.drillMax)} mm gefräst statt gebohrt (größere Toleranz).`, at: p.at, value: d, limit: fab.drillMax })
      if (p.type === 'thru') {
        const hw = p.drill.w ?? p.drill.d
        const val = Math.min(Math.max(p.size.x, p.size.y) - Math.max(p.drill.d, hw), Math.min(p.size.x, p.size.y) - Math.min(p.drill.d, hw)) / 2
        if (val < fab.pthRing - EPS) out.push({ kind: 'ring', severity: 'error', text: `${who}: Restring ${mm(val)} mm, Minimum ${mm(fab.pthRing)} mm${fab.copperOz >= 2 ? ' (bei 2 oz Kupfer) – Pad um die Bohrung vergrößern oder 1 oz wählen' : ''}`, at: p.at, value: val, limit: fab.pthRing })
        else if (val < fab.pthRingGood - EPS) out.push({ kind: 'ring', severity: 'warn', text: `${who}: Restring ${mm(val)} mm – fertigbar, empfohlen sind ${mm(fab.pthRingGood)} mm`, at: p.at, value: val, limit: fab.pthRingGood })
      }
    }
  })
  {
    const idx = holes.map((_, i) => i).sort((a, b) => holes[a].at.x - holes[b].at.x)
    const maxR = Math.max(0, ...holes.map(h => h.r))
    for (let x = 0; x < idx.length; x++) {
      const A = holes[idx[x]]
      for (let y = x + 1; y < idx.length; y++) {
        const B = holes[idx[y]]
        if (B.at.x - A.at.x > A.r + maxR + fab.holeToHolePad) break
        const c = Math.hypot(A.at.x - B.at.x, A.at.y - B.at.y)
        if (c < 0.01) continue // dieselbe Bohrung (Via im Pad)
        const limit = A.kind === 'via' && B.kind === 'via' ? fab.holeToHoleVia : fab.holeToHolePad, gap = c - A.r - B.r
        if (gap < limit - EPS) out.push({ kind: 'holes', severity: 'error', text: `${A.who} ↔ ${B.who}: Bohrungen ${mm(Math.max(0, gap))} mm auseinander, Minimum ${mm(limit)} mm`, at: { x: (A.at.x + B.at.x) / 2, y: (A.at.y + B.at.y) / 2 }, value: gap, limit })
      }
    }
    // Bohrung zu Leiterbahnen anderer Netze (durch alle Lagen)
    const tr = board.tracks.filter(t => t.layer.endsWith('.Cu'))
    if (tr.length && holes.length) {
      const reach = Math.max(fab.pthToTrack, fab.viaToTrack, fab.npthToTrack) + Math.max(...tr.map(t => t.w)) / 2
      const grid = new SegGrid(tr.map(t => t.a.x), tr.map(t => t.a.y), tr.map(t => t.b.x), tr.map(t => t.b.y), reach)
      for (const h of holes) {
        const limit = h.kind === 'via' ? fab.viaToTrack : h.kind === 'pth' ? fab.pthToTrack : fab.npthToTrack
        let worst = Infinity, wt = -1
        for (const i of grid.near(h.at.x - h.r, h.at.y - h.r, h.at.x + h.r, h.at.y + h.r)) {
          const t = tr[i]
          if (h.kind !== 'npth' && t.net === h.net) continue
          const pts = t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]
          let d = Infinity
          for (let k = 1; k < pts.length; k++) d = Math.min(d, distToSegment(h.at, pts[k - 1], pts[k]))
          const gap = d - t.w / 2 - h.r
          if (gap < worst) { worst = gap; wt = i }
        }
        if (wt >= 0 && worst < limit - EPS) out.push({ kind: 'holeCu', severity: 'error', text: `${h.who}: Bohrung ${mm(Math.max(0, worst))} mm neben Leiterbahn ${netName(tr[wt].net)}, Minimum ${mm(limit)} mm`, at: h.at, layer: tr[wt].layer, value: worst, limit })
      }
    }
  }

  // ---------- Abstand zur Platinenkante ----------
  if (outer) {
    const grid = loopGrid(board.outline, rules.edge + 0.5)
    for (const t of board.tracks) {
      if (!t.layer.endsWith('.Cu')) continue
      const pts = t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]
      let best = Infinity, at = t.a
      for (let k = 1; k < pts.length; k++) { const s = grid.dist(pts[k - 1], pts[k]); if (s.d < best) { best = s.d; at = s.p } }
      const gap = best - t.w / 2
      if (gap < rules.edge - EPS) out.push({ kind: 'edge', severity: 'error', text: `Leiterbahn ${netName(t.net)}: ${mm(Math.max(0, gap))} mm zur Kante, verlangt ${mm(rules.edge)} mm`, at, layer: t.layer, value: gap, limit: rules.edge })
    }
    for (const v of board.vias) {
      const gap = grid.dist(v.at, v.at).d - v.d / 2
      if (gap < rules.edge - EPS) out.push({ kind: 'edge', severity: 'error', text: `Via ${netName(v.net)}: ${mm(Math.max(0, gap))} mm zur Kante, verlangt ${mm(rules.edge)} mm`, at: v.at, value: gap, limit: rules.edge })
    }
    board.footprints.forEach((f, fi) => {
      if (!inside[fi]) return
      for (const p of f.pads) {
        if (!hasCopper(p)) continue
        const poly = padPolygon(p.at, p.size, p.rot, p.shape, p.rratio)
        let best = Infinity
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) best = Math.min(best, grid.dist(poly[j], poly[i]).d)
        if (!inBoard(p.at)) best = 0
        if (best < rules.edge - EPS) out.push({ kind: 'edge', severity: 'warn', text: `${fpName(f)} Pad ${p.num || '?'}: ${mm(best)} mm zur Kante, verlangt ${mm(rules.edge)} mm (bei Randsteckern gewollt)`, at: p.at, value: best, limit: rules.edge, refs: [f.ref] })
      }
    })
    board.zones.forEach(z => {
      if (!z.filled || !z.layer.endsWith('.Cu')) return
      let best = Infinity, at: Vec2 | undefined
      for (const poly of z.polys) for (const q of poly) { const d = grid.dist(q, q).d; if (d < best) { best = d; at = q } }
      if (at && best < rules.edge - 0.02) out.push({ kind: 'edge', severity: 'error', text: `Kupferfläche ${netName(z.net)}: ${mm(best)} mm zur Kante, verlangt ${mm(rules.edge)} mm`, at, layer: z.layer, value: best, limit: rules.edge })
    })
  }

  // ---------- Bauteilkollisionen (Courtyard, sonst Hülle der Pads) ----------
  {
    const bodies = board.footprints.map((f, i) => {
      if (!inside[i] || !f.pads.length) return null
      const side = f.side === 'top' ? 'F' : 'B'
      const lines = f.graphics.filter(g => g.layer === `${side}.CrtYd`).flatMap(g => shapeLines(g.shape))
      let pts = lines.flat()
      if (pts.length < 3) pts = f.pads.flatMap(p => padPolygon(p.at, p.size, p.rot, p.shape, p.rratio))
      const h = hull(pts)
      return h.length >= 3 ? { pieces: courtyardPieces(lines) ?? [h], box: polyBox(h), f } : null
    })
    const idx = bodies.map((_, i) => i).filter(i => bodies[i]).sort((a, b) => bodies[a]!.box[0] - bodies[b]!.box[0])
    for (let x = 0; x < idx.length; x++) {
      const A = bodies[idx[x]]!
      for (let y = x + 1; y < idx.length; y++) {
        const B = bodies[idx[y]]!
        if (B.box[0] > A.box[2]) break
        if (A.f.side !== B.f.side || B.box[1] > A.box[3] || B.box[3] < A.box[1]) continue
        let depth = 0
        for (const a of A.pieces) for (const b of B.pieces) depth = Math.max(depth, convexOverlap(a, b))
        if (depth > 0.02) out.push({ kind: 'overlap', severity: 'warn', text: `${fpName(A.f)} und ${fpName(B.f)} überlappen um ${mm(depth, 2)} mm`, at: { x: (Math.max(A.box[0], B.box[0]) + Math.min(A.box[2], B.box[2])) / 2, y: (Math.max(A.box[1], B.box[1]) + Math.min(A.box[3], B.box[3])) / 2 }, value: -depth, limit: 0, refs: [A.f.ref, B.f.ref] })
      }
    }
  }

  // ---------- Lötstopp und Bestückungsdruck je Seite ----------
  const exp = board.maskExpansion ?? 0.05
  for (const side of ['F', 'B'] as const) {
    const sideName = side === 'F' ? 'oben' : 'unten', maskLayer = `${side}.Mask`, silkLayer = `${side}.SilkS`
    interface Open { poly: Vec2[]; box: readonly [number, number, number, number]; fp: number; pad: Pad }
    const opens: Open[] = []
    board.footprints.forEach((f, fi) => {
      if (!inside[fi]) return
      const mine: Open[] = []
      for (const p of f.pads) {
        if (!p.layers.includes(maskLayer)) continue
        const poly = padPolygon(p.at, p.size, p.rot, p.shape, p.rratio, p.maskGrow ?? exp)
        if (poly.length >= 3) mine.push({ poly, box: polyBox(poly), fp: fi, pad: p })
      }
      // Lötstoppsteg zwischen benachbarten Pads verschiedener Netze
      let n = 0, worst = Infinity, at: Vec2 | undefined
      for (let a = 0; a < mine.length; a++) for (let b = a + 1; b < mine.length; b++) {
        const A = mine[a], B = mine[b]
        if (A.pad.net === B.pad.net && A.pad.net) continue
        if (!hasCopper(A.pad) || !hasCopper(B.pad)) continue
        const g = fab.maskBridge
        if (B.box[0] - A.box[2] > g || A.box[0] - B.box[2] > g || B.box[1] - A.box[3] > g || A.box[1] - B.box[3] > g) continue
        const d = polyPoly(A.poly, B.poly)
        if (d.d < g - EPS) { n++; if (d.d < worst) { worst = d.d; at = d.p } }
      }
      if (n && at) out.push({ kind: 'mask', severity: 'warn', text: `${fpName(f)} (${sideName}): Lötstoppsteg an ${n} Stelle${n === 1 ? '' : 'n'} schmaler als ${mm(fab.maskBridge)} mm (kleinster ${mm(Math.max(0, worst))} mm) – der Steg entfällt dort, Lötbrücken sind möglich.`, at, layer: maskLayer, value: worst, limit: fab.maskBridge, refs: [f.ref] })
      opens.push(...mine)
    })

    // Bestückungsdruck: Linienbreite, Schrifthöhe, Druck auf freigestellten Pads
    const lines: { pts: Vec2[]; w: number }[] = []
    let thin = 0, thinAt: Vec2 | undefined, thinMin = Infinity, small = 0, smallAt: Vec2 | undefined, smallMin = Infinity
    const addShape = (s: Shape) => {
      const w = s.w > 0 ? s.w : 0
      if (w > 0 && w < fab.silkWidth - EPS) { thin++; if (w < thinMin) { thinMin = w; thinAt = shapeLines(s)[0]?.[0] } }
      for (const l of shapeLines(s)) lines.push({ pts: l, w })
    }
    const addText = (t: Footprint['texts'][number]) => {
      if (!t.text.trim()) return
      const s = textStrokes(t)
      if (s.width < fab.silkWidth - EPS) { thin++; if (s.width < thinMin) { thinMin = s.width; thinAt = t.at } }
      if (t.size < fab.silkHeight - EPS) { small++; if (t.size < smallMin) { smallMin = t.size; smallAt = t.at } }
      for (const l of s.lines) lines.push({ pts: l, w: s.width })
    }
    for (const g of board.graphics) if (g.layer === silkLayer) addShape(g.shape)
    for (const t of board.texts) if (t.layer === silkLayer) addText(t)
    board.footprints.forEach((f, fi) => {
      if (!inside[fi]) return
      for (const g of f.graphics) if (g.layer === silkLayer) addShape(g.shape)
      for (const t of f.texts) if (t.layer === silkLayer) addText(t)
    })
    if (thin && thinAt) out.push({ kind: 'silk', severity: 'warn', text: `Bestückungsdruck ${sideName}: ${thin} Linie${thin === 1 ? '' : 'n'}/Schrift${thin === 1 ? '' : 'en'} dünner als ${mm(fab.silkWidth)} mm (dünnste ${mm(thinMin)} mm) – wird unsauber oder fehlt.`, at: thinAt, layer: silkLayer, value: thinMin, limit: fab.silkWidth })
    if (small && smallAt) out.push({ kind: 'silk', severity: 'warn', text: `Bestückungsdruck ${sideName}: ${small} Schrift${small === 1 ? '' : 'en'} niedriger als ${mm(fab.silkHeight)} mm (kleinste ${mm(smallMin)} mm) – schlecht lesbar.`, at: smallAt, layer: silkLayer, value: smallMin, limit: fab.silkHeight })
    if (opens.length && lines.length) {
      const cell = 2, cells = new Map<number, number[]>()
      const key = (cx: number, cy: number) => (cx + 20000) * 65536 + (cy + 20000)
      const reach = fab.silkToPad + 0.2
      opens.forEach((o, i) => { for (let cx = Math.floor((o.box[0] - reach) / cell); cx <= Math.floor((o.box[2] + reach) / cell); cx++) for (let cy = Math.floor((o.box[1] - reach) / cell); cy <= Math.floor((o.box[3] + reach) / cell); cy++) { const k = key(cx, cy), a = cells.get(k); if (a) a.push(i); else cells.set(k, [i]) } })
      const hit = new Map<number, { on: Set<number>; near: Set<number>; worst: number; at: Vec2 }>()
      for (const l of lines) for (let k = 1; k < l.pts.length; k++) {
        const a = l.pts[k - 1], b = l.pts[k], seen = new Set<number>()
        for (let cx = Math.floor(Math.min(a.x, b.x) / cell); cx <= Math.floor(Math.max(a.x, b.x) / cell); cx++) for (let cy = Math.floor(Math.min(a.y, b.y) / cell); cy <= Math.floor(Math.max(a.y, b.y) / cell); cy++) for (const i of cells.get(key(cx, cy)) ?? []) {
          if (seen.has(i)) continue
          seen.add(i)
          const o = opens[i], r = l.w / 2 + fab.silkToPad
          if (Math.min(a.x, b.x) - r > o.box[2] || Math.max(a.x, b.x) + r < o.box[0] || Math.min(a.y, b.y) - r > o.box[3] || Math.max(a.y, b.y) + r < o.box[1]) continue
          const s = segPoly(a, b, o.poly), gap = s.d - l.w / 2
          if (gap >= fab.silkToPad - EPS) continue
          let h = hit.get(o.fp); if (!h) hit.set(o.fp, h = { on: new Set(), near: new Set(), worst: Infinity, at: s.p })
          if (gap <= 0) h.on.add(i); else h.near.add(i)
          if (gap < h.worst) { h.worst = gap; h.at = s.p }
        }
      }
      for (const [fi, h] of hit) {
        const f = board.footprints[fi], on = h.on.size, near = [...h.near].filter(i => !h.on.has(i)).length
        out.push({
          kind: 'silk', severity: 'warn', at: h.at, layer: silkLayer, value: h.worst, limit: fab.silkToPad, refs: [f.ref],
          text: on ? `${fpName(f)} (${sideName}): Bestückungsdruck liegt auf ${on} Pad${on === 1 ? '' : 's'} – wird dort weggeschnitten${near ? `, an ${near} weiteren näher als ${mm(fab.silkToPad)} mm` : ''}.`
            : `${fpName(f)} (${sideName}): Bestückungsdruck an ${near} Pad${near === 1 ? '' : 's'} näher als ${mm(fab.silkToPad)} mm (kleinster ${mm(h.worst)} mm).`
        })
      }
    }
  }

  // ---------- Längengruppen und Differenzpaare ----------
  if (rules.lengthGroups?.length || rules.diffPairs?.length) {
    const open = new Set(airwires.map(a => a.net)), lr = lengthReport(board, rules, open)
    for (const g of lr.groups) {
      if (!g.items.length) { out.push({ kind: 'length', severity: 'warn', text: `Längengruppe ${g.group.name}: kein Netz passt zu ${g.group.nets.join(', ')}.`, at: mid }); continue }
      for (const it of g.items) if (it.state === 'short' || it.state === 'long') out.push({
        kind: 'length', severity: 'warn', at: netSpot(board, it.net), value: it.delta, limit: g.group.tol,
        text: `${it.name} (Gruppe ${g.group.name}): ${mm(it.length, 2)} mm, ${mm(Math.abs(it.delta), 2)} mm zu ${it.state === 'short' ? 'kurz' : 'lang'} – Ziel ${mm(g.target, 2)} ± ${mm(g.group.tol, 2)} mm.`
      })
    }
    for (const p of lr.pairs) {
      if (p.missing) out.push({ kind: 'length', severity: 'warn', text: `Differenzpaar ${p.pair.name}: ${p.missing}.`, at: mid })
      else if (!p.ok && p.p && p.n && p.p.state !== 'open' && p.n.state !== 'open') out.push({
        kind: 'length', severity: 'warn', at: netSpot(board, (p.p.length < p.n.length ? p.p : p.n).net), value: p.skew, limit: p.pair.skew,
        text: `Differenzpaar ${p.pair.name}: ${p.p.name} ${mm(p.p.length, 2)} mm, ${p.n.name} ${mm(p.n.length, 2)} mm – Unterschied ${mm(p.skew, 2)} mm, erlaubt ${mm(p.pair.skew, 2)} mm.`
      })
    }
  }

  // ---------- Winkel: nur waagerecht, senkrecht oder 45° (abschaltbar) ----------
  if (!rules.anyAngle) {
    const bad = new Map<number, { n: number; at: Vec2; dev: number; layer: string }>()
    for (const t of board.tracks) {
      if (t.m) continue
      const dev = angleOff(t.a, t.b); if (dev <= ANGLE_TOL) continue
      const e = bad.get(t.net)
      if (e) { e.n++; if (dev > e.dev) e.dev = dev } else bad.set(t.net, { n: 1, at: { x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 }, dev, layer: t.layer })
    }
    for (const [net, e] of bad) out.push({
      kind: 'angle', severity: 'warn', at: e.at, layer: e.layer, value: e.dev,
      text: `Leiterbahn ${board.nets[net] || 'ohne Netz'}: ${e.n === 1 ? 'ein Stück' : e.n + ' Stücke'} nicht waagerecht, senkrecht oder 45° (bis ${mm(e.dev, 1)}° daneben).`
    })
  }

  // Eigener Freiraum einzelner Pads (Passermarke, Pad mit eigenem Abstand): fremdes Kupfer muss weiter weg bleiben als die Netzregel
  for (const f of board.footprints) for (const p of f.pads) {
    const need = p.clearance ?? 0
    if (!hasCopper(p) || need <= rule(p.net).clearance + EPS) continue
    const lay = p.type === 'thru' ? board.copperLayers : p.layers.filter(l => board.copperLayers.includes(l))
    if (!lay.length) continue
    const P = padPolygon(p.at, p.size, p.rot, p.shape, p.rratio), [x0, y0, x1, y1] = polyBox(P)
    const near = (bx0: number, by0: number, bx1: number, by1: number) => bx1 >= x0 - need && bx0 <= x1 + need && by1 >= y0 - need && by0 <= y1 + need
    const other = (n: number) => !p.net || n !== p.net
    let best = Infinity, at = p.at
    const take = (d: number, q: Vec2) => { if (d < best) { best = d; at = q } }
    for (const t of board.tracks) {
      if (!other(t.net) || !lay.includes(t.layer)) continue
      const pts = t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], h = t.w / 2
        if (!near(Math.min(a.x, b.x) - h, Math.min(a.y, b.y) - h, Math.max(a.x, b.x) + h, Math.max(a.y, b.y) + h)) continue
        const r = segPoly(a, b, P); take(Math.max(0, r.d - h), r.p)
      }
    }
    for (const v of board.vias) {
      if (!other(v.net) || !near(v.at.x - v.d / 2, v.at.y - v.d / 2, v.at.x + v.d / 2, v.at.y + v.d / 2)) continue
      const r = segPoly(v.at, v.at, P); take(Math.max(0, r.d - v.d / 2), r.p)
    }
    for (const g of board.footprints) if (g !== f) for (const q of g.pads) {
      if (!hasCopper(q) || !other(q.net) || !(q.type === 'thru' || q.layers.some(l => lay.includes(l)))) continue
      const Q = padPolygon(q.at, q.size, q.rot, q.shape, q.rratio)
      if (!near(...polyBox(Q))) continue
      const r = polyPoly(P, Q); take(r.d, r.p)
    }
    // Kupferflächen: liegt das Pad in fremdem Kupfer, ist der Abstand 0; sonst zählt der Rand (außen und Aussparungen)
    for (const z of board.zones) {
      if (!other(z.net) || !lay.includes(z.layer)) continue
      z.polys.forEach((outer, i) => {
        if (outer.length < 3 || !near(...polyBox(outer))) return
        const holes = z.holes?.[i] ?? []
        if (pointInPoly(p.at.x, p.at.y, outer) && !holes.some(h => pointInPoly(p.at.x, p.at.y, h))) { take(0, p.at); return }
        for (const loop of [outer, ...holes]) for (let a = 0, b = loop.length - 1; a < loop.length; b = a++) {
          const u = loop[b], w = loop[a]
          if (!near(Math.min(u.x, w.x), Math.min(u.y, w.y), Math.max(u.x, w.x), Math.max(u.y, w.y))) continue
          for (let k = 0, m = P.length - 1; k < P.length; m = k++) { const r = segSeg(u, w, P[m], P[k]); take(r.d, r.p) }
        }
      })
    }
    // kleine Rundungsreserve: gegossene Flächen nähern Kreise mit Vielecken an
    if (best >= need - 0.02 || best < rule(p.net).clearance - EPS) continue
    out.push({
      kind: 'clearance', severity: 'warn', at, layer: lay[0], value: best, limit: need, refs: [f.ref],
      text: isFiducial(f)
        ? `Passermarke ${fpName(f)}: Kupfer ${mm(best, 2)} mm daneben, frei bleiben sollten ${mm(need, 2)} mm`
        : `${fpName(f)} Pad ${p.num || '?'}: Kupfer ${mm(best, 2)} mm daneben, eigener Abstand ${mm(need, 2)} mm`
    })
  }

  // Sperrbereiche: kein Kupfer (Leiterbahnen, Vias, Pads) auf der gesperrten Lage
  for (const k of board.pourCutouts ?? []) {
    if (!k.keepout || k.poly.length < 3) continue
    const onL = (l: string) => k.layer === '*' || k.layer === l
    const where = k.layer === '*' ? '' : ` (${k.layer})`
    for (const t of board.tracks) if (onL(t.layer)) { const r = segPoly(t.a, t.b, k.poly); if (r.d < t.w / 2 - EPS) out.push({ kind: 'keepout', severity: 'error', text: `Leiterbahn ${netName(t.net)} im Sperrbereich${where}`, at: r.p, layer: t.layer }) }
    for (const v of board.vias) { const r = segPoly(v.at, v.at, k.poly); if (r.d < v.d / 2 - EPS) out.push({ kind: 'keepout', severity: 'error', text: `Via ${netName(v.net)} im Sperrbereich${where}`, at: v.at }) }
    for (const f of board.footprints) for (const p of f.pads) {
      if (!hasCopper(p) || !p.layers.some(onL)) continue
      const poly = padPolygon(p.at, p.size, p.rot, p.shape, p.rratio)
      const r = polyPoly(poly, k.poly)
      if (r.d < EPS || pointInPoly(k.poly[0].x, k.poly[0].y, poly)) out.push({ kind: 'keepout', severity: 'error', text: `${fpName(f)} Pad ${p.num || '?'} im Sperrbereich${where}`, at: p.at, refs: [f.ref] })
    }
  }

  const rank = new Map(DRC_ORDER.map((k, i) => [k, i]))
  out.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1) || rank.get(a.kind)! - rank.get(b.kind)! || (a.value ?? 0) - (b.value ?? 0))
  // Freigegebene Warnungen herausnehmen (Fehler bleiben immer offen)
  const { open, waived } = splitWaived(out, board.waivers, drcWaivable)
  const errors = open.filter(v => v.severity === 'error').length
  return { violations: open, airwires, openNets: new Set(airwires.map(a => a.net)).size, waived, errors, warnings: open.length - errors, rules, fab, ms: Date.now() - t0 }
}
/** Abbildung eines Verstoßes auf den Schlüssel einer Freigabe: Art + Bauteile, sonst gerundete Position */
export const drcWaivable = (v: Violation) => ({ area: 'drc' as const, kind: v.kind, severity: v.severity, title: v.text, objs: v.refs, at: v.at })
/** Alle Verstöße samt freigegebener (zum Zuordnen und für Berichte) */
export const drcAll = (r: DrcResult): Violation[] => [...r.violations, ...r.waived.map(w => w.item)]

/** Kurzfassung je Art, z. B. für Berichte und den MCP-Server. */
export function drcSummary(r: DrcResult): { kind: DrcKind; label: string; errors: number; warnings: number }[] {
  return DRC_ORDER.map(kind => {
    const v = r.violations.filter(x => x.kind === kind)
    return { kind, label: DRC_LABEL[kind], errors: v.filter(x => x.severity === 'error').length, warnings: v.filter(x => x.severity === 'warn').length }
  }).filter(s => s.errors || s.warnings)
}

/**
 * Netzspannung (230 V): Kriech- und Luftstrecken nach IEC 60664-1 für 250 V eff., Verschmutzungsgrad 2,
 * Werkstoffgruppe IIIb (FR4), Überspannungskategorie II. Hinweis mit Normstelle, keine Freigabe.
 */
export const MAINS_LIMITS = { creepBasic: 2.5, creepReinforced: 5.0, airBasic: 1.5, airReinforced: 3.0, slotMin: 1.0 }
export function mainsChecks(board: Board): Violation[] {
  const mains = mainsNets(board)
  if (!mains.size) return []
  const L = MAINS_LIMITS, out: Violation[] = []
  const netName = (n: number) => board.nets[n] || 'ohne Netz'
  // nur Paare verschiedener Netze, von denen mindestens eines Netzspannung führt – alle anderen verwirft die Schleife unten ohnehin
  const copper = analyzeCopper(board, L.creepReinforced, true, n => mains.has(n) ? L.creepReinforced : 0, true, (a, b) => a.net !== b.net && (mains.has(a.net) || mains.has(b.net)))
  // sicher als Kleinspannung erkennbar: Spannung aus dem Namen bis 60 V oder typische Signal-/Versorgungsnamen
  const selv = (n: number) => { const name = board.nets[n] ?? ''; const v = railVoltage(name); return (v !== undefined && v <= 60) || /^\/?(A|D|P)?GND|^\/?(VCC|VDD|VBUS|VBAT|VIN|USB|SDA|SCL|SCK|MOSI|MISO|TX|RX|LED|DATA|DIN|DOUT|GPIO|IO\d|EN\b|RST|RESET|BOOT|SWD|SWCLK|SWDIO|CAN|RS485|ADC|PWM|\+\d)/i.test(name) }
  // Frässchlitze: Ausschnitte der Platine, mindestens 1 mm breit
  const slots = board.outline.slice(1).filter(poly => {
    const xs = poly.map(p => p.x), ys = poly.map(p => p.y)
    return Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) >= L.slotMin - 1e-6
  })
  const nearSlot = (at: Vec2, gap: number) => slots.some(poly => pointInPoly(at.x, at.y, poly) || poly.some((q, i) => distToSegment(at, q, poly[(i + 1) % poly.length]) <= gap / 2 + 0.05))
  const seen = new Map<string, Violation>()
  for (const p of copper.pairs) {
    const A = copper.owners[p.a], B = copper.owners[p.b]
    if (A.net === B.net) continue
    const ma = mains.has(A.net), mb = mains.has(B.net)
    if (!ma && !mb) continue
    if (A.kind === 'zone' && B.kind === 'zone' && A.i === B.i) continue
    // Pads desselben Bauteils, beide auf der Netzseite: Abstand legt das Bauteil fest (Sicherung, Varistor)
    if (ma && mb && A.kind === 'pad' && B.kind === 'pad' && A.i === B.i) continue
    const slot = nearSlot(p.at, p.gap)
    const layer = board.copperLayers[p.layer]
    let v: Violation | undefined
    if (ma && mb) {
      // zwischen zwei Netzspannungsnetzen (L–N): Funktionsisolierung, Empfehlung wie Basisisolierung
      const need = slot ? L.airBasic : L.creepBasic
      if (p.gap < need - EPS) v = { kind: 'mains', severity: 'warn', text: `${netName(A.net)} ↔ ${netName(B.net)}: ${mm(p.gap)} mm ${slot ? 'Luftstrecke über Schlitz' : 'Kriechstrecke'}, empfohlen ${mm(need)} mm (IEC 60664-1, 250 V, VG 2)`, at: p.at, layer, value: p.gap, limit: need }
    } else {
      const other = ma ? B.net : A.net, hot = ma ? A.net : B.net
      const basic = slot ? L.airBasic : L.creepBasic, reinf = slot ? L.airReinforced : L.creepReinforced
      const what = slot ? 'Luftstrecke über Schlitz' : 'Kriechstrecke'
      if (!selv(other)) {
        // Netz unklar (z. B. hinter dem Gleichrichter): nur Hinweis
        if (p.gap < basic - EPS) v = { kind: 'mains', severity: 'warn', text: `Netzspannung ${netName(hot)} ↔ ${netName(other)}: ${mm(p.gap)} mm ${what}. Führt ${netName(other)} Kleinspannung, sind mindestens ${mm(basic)} mm nötig (Basisisolierung) bzw. ${mm(reinf)} mm, wenn berührbar; gehört es zur Netzseite (z. B. hinter dem Gleichrichter), ist das nur ein Funktionsabstand. Netz eindeutig benennen.`, at: p.at, layer, value: p.gap, limit: basic }
      } else if (p.gap < basic - EPS) v = { kind: 'mains', severity: 'error', text: `Netzspannung ${netName(hot)} ↔ ${netName(other)}: ${mm(p.gap)} mm ${what}, nötig mindestens ${mm(basic)} mm (Basisisolierung, IEC 60664-1, 250 V, VG 2, FR4)${slot ? '' : ' – Abstand vergrößern oder Frässchlitz (≥ 1 mm) dazwischen'}`, at: p.at, layer, value: p.gap, limit: basic }
      else if (p.gap < reinf - EPS) v = { kind: 'mains', severity: 'warn', text: `Netzspannung ${netName(hot)} ↔ ${netName(other)}: ${mm(p.gap)} mm ${what} – reicht für Basisisolierung; ist ${netName(other)} berührbar (USB, Stecker, Taster), sind ${mm(reinf)} mm nötig (verstärkte Isolierung)`, at: p.at, layer, value: p.gap, limit: reinf }
    }
    if (!v) continue
    // je Netzpaar und Lage nur die engste Stelle melden
    const key = [Math.min(A.net, B.net), Math.max(A.net, B.net), p.layer].join('|')
    const old = seen.get(key)
    if (!old || (v.value ?? 0) < (old.value ?? 0)) seen.set(key, v)
  }
  out.push(...seen.values())
  return out
}

/**
 * Einschnürungen („Neck-down"): schmale Stücke, die an der Mitte eines Pads desselben Netzes beginnen und höchstens
 * halbe Pad-Länge + 0,6 mm (mindestens 1 mm, Toleranz 0,3 mm) lang sind – so wie sie Router und Editor anlegen.
 * Sie gelten nicht als zu schmal, solange sie die allgemeine Mindestbreite einhalten; die Erwärmung bewertet die Strombelastbarkeit.
 */
export function neckSegments(board: Board, minW: number, classW: (t: Board['tracks'][number]) => number): Set<number> {
  const out = new Set<number>()
  const narrow = board.tracks.map((t, i) => ({ t, i })).filter(({ t }) => t.layer.endsWith('.Cu') && t.w < classW(t) - 1e-6 && t.w >= minW - 1e-6)
  if (!narrow.length) return out
  // Endpunkte mit Toleranz vergleichen, nicht über gerundete Schlüssel: Pad-Mitten tragen Rechenrauschen aus der Drehung
  // (42,33749999…), Router-Punkte sind auf 0,1 µm gerundet (42,3375) – gerundet auf 1 µm fielen beide in verschiedene Fächer
  const TOL = 1e-3, same = (a: Vec2, b: Vec2) => Math.abs(a.x - b.x) <= TOL && Math.abs(a.y - b.y) <= TOL
  for (const f of board.footprints) for (const p of f.pads) {
    if (p.type === 'np_thru' || p.net === undefined) continue
    const lim = Math.max(1, Math.max(p.size.x, p.size.y) / 2 + 0.6) + 0.3
    for (const layer of p.type === 'thru' ? board.copperLayers : p.layers.filter(l => l.endsWith('.Cu'))) {
      const mine = narrow.filter(n => n.t.layer === layer && n.t.net === p.net)
      if (!mine.length) continue
      // jede Kette schmaler Stücke ab der Padmitte entlanglaufen (auch Abzweige), bis die Länge erreicht ist
      const walk = (cur: Vec2, len: number, seen: Set<number>) => {
        for (const n of mine) {
          if (seen.has(n.i) || (!same(n.t.a, cur) && !same(n.t.b, cur))) continue
          const d = Math.hypot(n.t.b.x - n.t.a.x, n.t.b.y - n.t.a.y)
          if (len + d > lim) continue
          out.add(n.i)
          walk(same(n.t.a, cur) ? n.t.b : n.t.a, len + d, new Set([...seen, n.i]))
        }
      }
      walk(p.at, 0, new Set())
    }
  }
  return out
}
