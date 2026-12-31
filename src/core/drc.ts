// Volle Regelprüfung (DRC) der Platine gegen Entwurfsregeln, Netzklassen und Fertigungsprofil.
// Rein geometrisch auf dem Board-Modell; Kupferflächen zählen so, wie sie gefüllt sind.
import { spokeLoads } from './edit/route/loadVias'
import { PINCH_DT, thinTracks } from './edit/route/pinch'
import type { Board, Footprint, Pad, Shape, Vec2 } from './model'
import { isBanned, isFiducial, isPin, isTestPoint, maskGrowOf, viaLayers, viaOn } from './model'
import { lengthReport, netSpot } from './edit/lengths'
import { gapWrong, pairGap, tooFar } from './edit/pairRun'
import { angleOff, arcPoints, capsule, circlePoints, distToLoop, distToSegment, drillAxis, drillPos, padOutline, padRing, pointInPoly } from './geom'
import { analyzeCopper, bridgeFinder, GAP_EPS, isBridge, pairLimit, ratsnest, segSeg, shapeSegs, type Airwire, type Owner } from './edit/copper'
import { bareOutline, moreOutlines, selfCross } from './contour'
import { IPC2221_SPACING, spacingFor } from './calc/clearance'
import { isInner } from './edit/layers'
import { voltGaps, type VoltNeed } from './safety/voltGap'
import { classesWithoutNet, crossClearance, fabOf, limitsOf, netRules, rulesBelowFab, rulesOf, skewLimit, type DesignRules, type FabProfile } from './rules'
import { missingChars, textLines } from './export/strokeFont'
import { padsWithoutPaste } from './export/paste'
import { fillInside, whyNoSpoke } from './edit/pour'
import { restoreRings } from './edit/barrels'
import { contourIssues } from './contourCheck'
import { mainsChecks } from './safety/mains'
import { splitWaived, type Waived } from './review/waivers'

export type DrcKind = 'short' | 'open' | 'volt' | 'clearance' | 'width' | 'via' | 'ring' | 'drill' | 'holes' | 'holeCu' | 'edge' | 'outside' | 'overlap' | 'mask' | 'paste' | 'silk' | 'board' | 'rules' | 'length' | 'angle' | 'mains' | 'keepout'
export const DRC_ORDER: DrcKind[] = ['short', 'open', 'mains', 'volt', 'keepout', 'clearance', 'width', 'via', 'ring', 'drill', 'holes', 'holeCu', 'edge', 'outside', 'overlap', 'mask', 'paste', 'silk', 'board', 'rules', 'length', 'angle']
export const DRC_LABEL: Record<DrcKind, string> = {
  short: 'Kurzschluss', open: 'Offene Verbindung', clearance: 'Kupferabstand', width: 'Leiterbahnbreite', via: 'Via', ring: 'Restring',
  drill: 'Bohrung', holes: 'Bohrabstand', holeCu: 'Bohrung zu Kupfer', edge: 'Abstand zur Kante', outside: 'Außerhalb der Platine',
  overlap: 'Bauteilkollision', mask: 'Lötstoppsteg', paste: 'Lotpaste', silk: 'Bestückungsdruck', board: 'Platine', rules: 'Regeln', length: 'Länge und Paare', angle: 'Winkel', mains: 'Netzspannung', volt: 'Abstand für die Spannung', keepout: 'Sperrbereich'
}
export interface Violation {
  kind: DrcKind; severity: 'error' | 'warn'
  text: string; at: Vec2
  layer?: string; value?: number; limit?: number; refs?: string[]
  /** Abstand: die beiden Netze; zur Kante: zweimal das Netz des Kupfers */ nets?: [number, number]
  /** verlangt vom Strom oder von einer Trennstrecke, oder ein Loch durchtrennt Kupfer: kein Fertigungsmaß; false: danach gerechnet und hier unkritisch */ electric?: boolean
  /** nach eigenen Regeln erlaubt, aber unter der Grenze des Fertigers */ underFab?: boolean
  /** Bestückungsdruck: Bauteile, deren Bezeichner auf oder dicht an Pads steht (dort hilft „Bezeichner ordnen“) */ labels?: string[]
}
/** Hinweis ohne Folge für Ampel, Freigabe und Zählung */
export interface DrcNote { kind: DrcKind; text: string; at: Vec2; layer?: string; value?: number; limit?: number; /** Bauteil, dessen Gehäuse gemeint ist */ ref?: string }
export interface DrcResult {
  /** Hinweise zur Kenntnis: weder Fehler noch Warnung */ notes?: DrcNote[]
  /** offene Verstöße – freigegebene Warnungen (Board.waivers) stehen in `waived`, Fehler sind nie freigegeben */
  violations: Violation[]; airwires: Airwire[]; openNets: number
  /** freigegebene Warnungen mit ihrer Freigabe; zählen nicht in errors/warnings */
  waived: Waived<Violation>[]
  errors: number; warnings: number
  rules: DesignRules; fab: FabProfile; ms: number
}

const EPS = GAP_EPS
/** Lötbrücke, die eine Bahn schließt */
const OPEN_BRIDGE = 'Die Lötbrücke ist laut Bauform offen'
/** erlaubte Abweichung vom 45°-Raster in Grad (Rundung der Koordinaten) */
const ANGLE_TOL = 0.5
const SPACING_SOURCE = IPC2221_SPACING.source.replace('IPC-2221A', 'IPC-2221 Ausgabe A')
const mm = (v: number, d = 3) => v.toFixed(d).replace(/\.?0+$/, '').replace('.', ',') || '0'
/** Verletzung einer Grenze: Was der Fertiger nicht kann, ist ein Fehler; was nur die Datei strenger verlangt, ein Hinweis */
const grade = (v: number, need: number, maker: number): { severity: 'error' | 'warn'; min: string; limit: number } => v < maker - EPS || need <= maker + 1e-9
  ? { severity: 'error', min: `Minimum ${mm(maker)} mm`, limit: maker } : { severity: 'warn', min: `Vorgabe der Datei ${mm(need)} mm (der Fertiger kann ${mm(maker)} mm)`, limit: need }
const toCu = (h: { kind: 'via' | 'pth' | 'npth' }, f: FabProfile) => h.kind === 'via' ? f.viaToTrack : h.kind === 'pth' ? f.pthToTrack : f.npthToTrack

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
    && pointInPoly(p.at.x, p.at.y, padOutline(q)))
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
  /** Kleinster Abstand der Strecke a–b zu einer Strecke des Rasters, verlässlich bis r + reach (r: halbe Breite der Strecke). */
  dist(a: Vec2, b: Vec2, r = 0): { d: number; p: Vec2 } {
    let best = Infinity, p = a
    for (const i of this.near(Math.min(a.x, b.x) - r, Math.min(a.y, b.y) - r, Math.max(a.x, b.x) + r, Math.max(a.y, b.y) + r)) {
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
/** Abstand einer Strecke zum Rand eines Vielecks */
const segRing = (a: Vec2, b: Vec2, poly: Vec2[]) => { let d = Infinity; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) d = Math.min(d, segSeg(a, b, poly[j], poly[i]).d); return d }
function shapeLines(s: Shape): Vec2[][] {
  if (s.t === 'line') return [[s.a, s.b]]
  if (s.t === 'arc') return [arcPoints(s.a, s.m, s.b, 0.2)]
  if (s.t === 'circle') { const c = circlePoints(s.c, s.r); return [[...c, c[0]]] }
  return s.pts.length ? [[...s.pts, s.pts[0]]] : []
}
/**
 * Rechtwinklige, nicht konvexe Courtyards (z. B. das T des ESP32-Moduls mit breitem Antennenfeld) in Rechtecke
 * zerlegen – ihre konvexe Hülle würde die freien Ecken neben dem Modul mit belegen und Bauteile dort als Kollision melden.
 * Gedrehte Bauteile werden dafür im eigenen, geraden Achsenkreuz zerlegt.
 * null, wenn der Umriss nicht rechtwinklig ist oder ein Rechteck bleibt (dann gilt die Hülle).
 */
function courtyardPieces(lines: Vec2[][]): Vec2[][] | null {
  const segs: [Vec2, Vec2][] = []
  for (const l of lines) for (let i = 1; i < l.length; i++) segs.push([l[i - 1], l[i]])
  const E = 1e-4, len = ([a, b]: [Vec2, Vec2]) => Math.hypot(b.x - a.x, b.y - a.y)
  const long = segs.reduce<[Vec2, Vec2] | null>((m, x) => !m || len(x) > len(m) ? x : m, null)
  if (!long || len(long) < E) return null
  if (Math.abs(long[0].x - long[1].x) >= E && Math.abs(long[0].y - long[1].y) >= E) {
    const c = (long[1].x - long[0].x) / len(long), n = (long[1].y - long[0].y) / len(long)
    return courtyardPieces(lines.map(l => l.map(p => ({ x: p.x * c + p.y * n, y: p.y * c - p.x * n }))))?.map(l => l.map(p => ({ x: p.x * c - p.y * n, y: p.x * n + p.y * c }))) ?? null
  }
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
/** Eindringtiefe, ab der zwei Körper als Kollision gelten (Rundung der Maße in der Fertigungslage) */
const DEEP = 0.1
/** Teile, die andere mit Absicht überdecken oder auf ihnen sitzen */
const COVERS = /SHIELD|CAGE|FRAME|COVER|HEAT ?SINK|SOCKET|JUMPER|ABSCHIRM|MODULE|BATT|DISPLAY|OLED|LCD|ARDUINO|RASPBERRY|NODEMCU|DEVKIT/i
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
/** Pads, die es nur auf Lack oder Lotpaste gibt, sind Öffnungen und kein Kupfer */
const hasCopper = isPin

/** Steckkäfig (SFP, QSFP) über seinem Stecker: gehört so. Käfig = nur bedrahtete Anschlüsse, alle an einem Netz; der Stecker sitzt
 *  im Käfig – ein daneben gerutschter oder der Nachbarkäfig bleibt eine Kollision */
const inCage = (cage: Footprint, plug: Footprint) => { const box = (f: Footprint) => polyBox(f.pads.flatMap(p => padOutline(p))), c = box(cage), p = box(plug); return p[0] >= c[0] - 1 && p[1] >= c[1] - 1 && p[2] <= c[2] + 1 && p[3] <= c[3] + 1 }
const caged = (cage: Footprint, plug: Footprint) => /Q?SFP/i.test(`${cage.lib} ${cage.value}`) && /Q?SFP/i.test(`${plug.lib} ${plug.value}`) && cage.pads.length >= 8 && cage.pads.every(p => p.type !== 'smd') && new Set(cage.pads.map(p => p.net)).size === 1 && plug.pads.filter(p => p.type === 'smd').length >= 20 && inCage(cage, plug)

export function runDrc(board: Board, rules: DesignRules = rulesOf(board)): DrcResult {
  board = restoreRings(board)
  const t0 = Date.now()
  // fab: was geprüft wird (Fertiger, dazu strengere Vorgaben der Datei); maker: was der Fertiger allein verlangt
  const maker = fabOf(rules, board), fab = limitsOf(rules, board), nr = netRules(board, rules)
  const out: Violation[] = []
  const netName = (n: number) => board.nets[n] || (n ? `Netz ${n}` : 'ohne Netz')
  const rule = (n: number) => nr[n] ?? { cls: '', clearance: rules.clearance, trackWidth: rules.trackWidth, viaDrill: rules.viaDrill, viaDia: rules.viaDia }
  const cls = (n: number) => rule(n).cls ? ` (Klasse ${rule(n).cls})` : ''

  for (const t of rulesBelowFab(rules, fab)) out.push({ kind: 'rules', severity: 'warn', text: t, at: { x: board.bbox.minX, y: board.bbox.minY } })

  for (const c of classesWithoutNet(board, rules)) out.push({ kind: 'rules', severity: 'warn', at: { x: board.bbox.minX, y: board.bbox.minY },
    text: `Netzklasse ${c.cls}: ${c.nets.slice(0, 6).map(n => `„${n}"`).join(', ')}${c.nets.length > 6 ? ` und ${c.nets.length - 6} weitere` : ''} ${c.nets.length === 1 ? 'gibt' : 'geben'} es auf der Platine nicht`.replace('geben es', 'gibt es') + (c.all ? ' – die Klasse wirkt auf kein Netz.' : ' – dort wirkt die Klasse nicht.') + ' Schreibweise prüfen oder den Eintrag entfernen.' })

  // ---------- Platine ----------
  const outer = board.outline[0], cutouts = board.outline.slice(1)
  const inBoard = (p: Vec2) => !outer || (pointInPoly(p.x, p.y, outer) && !cutouts.some(c => pointInPoly(p.x, p.y, c)))
  /** wie inBoard, der Rand zählt mit – sonst hinge das Ergebnis davon ab, ob links oder rechts */
  const onBoard = (p: Vec2) => inBoard(p) || board.outline.some(l => distToLoop(p, l) < 0.01)
  const bw = board.bbox.maxX - board.bbox.minX, bh = board.bbox.maxY - board.bbox.minY
  const mid = { x: (board.bbox.minX + board.bbox.maxX) / 2, y: (board.bbox.minY + board.bbox.maxY) / 2 }
  if (!outer) out.push({ kind: 'board', severity: 'error', text: 'Keine geschlossene Platinenkontur – Kantenabstände lassen sich nicht prüfen.', at: mid })
  else {
    if (Math.min(bw, bh) < fab.minSize - EPS) out.push({ kind: 'board', severity: 'error', text: `Platine ${mm(bw, 1)} × ${mm(bh, 1)} mm ist kleiner als das Minimum ${fab.minSize} × ${fab.minSize} mm.`, at: mid })
    if (Math.max(bw, bh) > fab.maxSize[0] || Math.min(bw, bh) > fab.maxSize[1]) out.push({ kind: 'board', severity: 'error', text: `Platine ${mm(bw, 1)} × ${mm(bh, 1)} mm ist größer als das Maximum ${fab.maxSize[0]} × ${fab.maxSize[1]} mm.`, at: mid })
    board.outline.forEach((l, i) => { const at = selfCross(l); if (at) out.push({ kind: 'board', severity: 'error', text: `${i ? 'Der Rand eines Ausschnitts' : 'Der Platinenumriss'} kreuzt sich selbst. Was dort Platine ist und was weggefräst wird, ist nicht eindeutig – Umriss im Entwurf berichtigen.`, at }) })
    // Umriss neben der Platine statt Ausschnitt darin: eine zweite Platine
    const apart = bareOutline(board).slice(1).filter(c => c.length > 2 && !c.some(p => pointInPoly(p.x, p.y, outer)) && !outer.some(p => pointInPoly(p.x, p.y, c)))
    if (apart.length) out.push({ kind: 'board', severity: 'error', text: `${apart.length === 1 ? 'Ein zweiter Umriss liegt' : apart.length + ' weitere Umrisse liegen'} neben der Platine. Gefertigt wird ein Stück je Auftrag – Platinen in eigene Dateien trennen oder als Nutzen anlegen.`, at: apart[0][0] })
    if (!board.outline.some(l => selfCross(l))) for (const c of contourIssues(board, fab)) out.push({ kind: 'board', ...c })
    const more = moreOutlines(board)
    if (more) out.push({ kind: 'board', severity: 'warn', text: `Die Datei enthält ${more === 1 ? 'einen weiteren Umriss' : more + ' weitere Umrisse'} neben der Platine (mehrere Platinen in einer Datei?). Geprüft und exportiert wird nur die größte.`, at: mid })
  }
  const inside = board.footprints.map(f => !outer || onBoard(f.at) || f.pads.some(p => onBoard(p.at)))
  board.footprints.forEach((f, i) => { if (!inside[i]) out.push({ kind: 'outside', severity: 'warn', text: `${fpName(f)} liegt neben der Platine.`, at: f.at, refs: [f.ref] }) })

  // ---------- Kupfer: Abstände, Kurzschlüsse, offene Verbindungen ----------
  // Gesucht wird mindestens bis zur Fertigungsgrenze: Erlaubt die eigene Regel weniger, muss das trotzdem auffallen
  const maxClear = Math.max(rules.clearance, fab.space, ...nr.map(r => Math.max(r.clearance, r.inner ?? 0)))
  // Was die Spannung verlangt, gilt auch dann, wenn die eingestellte Regel weniger verlangt
  const volts = voltGaps(board), farthest = volts ? board.nets.reduce((m, _, n) => Math.max(m, volts.reach(n)), 0) : 0
  const copper = analyzeCopper(board, Math.max(maxClear, farthest), true, n => { const r = rule(n); return Math.max(r.clearance, r.inner ?? 0, fab.space, volts?.reach(n) ?? 0) })
  const airwires = ratsnest(copper)
  const label = (o: Owner) => {
    if (o.kind === 'pad') { const f = board.footprints[o.i]; return `${fpName(f)} Pad ${f.pads[o.j].num || '?'} (${netName(o.net)})` }
    if (o.kind === 'graphic') return `Kupferzeichnung${o.i >= 0 ? ' in ' + fpName(board.footprints[o.i]) : ''} (${o.net ? 'an ' + netName(o.net) : o.bridges ? 'verbindet ' + o.bridges.map(netName).join(', ') : 'ohne Netz'})`
    return `${o.kind === 'track' ? 'Leiterbahn' : o.kind === 'via' ? 'Via' : 'Kupferfläche'} ${o.free ? `ohne Netz${o.net ? ` (an ${netName(o.net)})` : o.bridges ? ` (verbindet ${o.bridges.map(netName).join(', ')})` : ''}` : netName(o.net)}`
  }
  // Freies Kupfer, das an einem Netz hängt: kein Fehler, aber als Verbindung zählt es nicht (Zeichnungen im Bauteil gehören dazu)
  const loose = new Map<number, Owner[]>()
  for (const o of copper.owners) if (o.free && o.net && !(o.kind === 'graphic' && o.i >= 0)) loose.set(o.net, [...(loose.get(o.net) ?? []), o])
  for (const [n, l] of loose) out.push({ kind: 'board', severity: 'warn', text: `${l.length === 1 ? 'Ein Kupferteil' : l.length + ' Kupferteile'} ohne Netz ${l.length === 1 ? 'liegt' : 'liegen'} auf ${netName(n)} – dem Netz zuweisen, sonst zählt das Kupfer nicht als Verbindung.`, at: (l[0].probe ?? l[0].pts)[0], layer: board.copperLayers[l[0].layers[0]] })
  // Pads eines Bauteils mit verschiedenen Netzen dürfen sich nicht berühren – außer bei Netz- und Lötbrücken
  board.footprints.forEach((f, fi) => {
    if (!inside[fi] || isBridge(f)) return // Teile neben der Platine sind schon als „liegt neben der Platine" gemeldet
    // Den Abstand gibt das Bauteil vor – fertigen lassen muss er sich trotzdem
    const close = { n: 0, gap: Infinity, at: f.at, layer: '', what: '' }, reach = fab.space - EPS
    const ps = f.pads.filter(p => hasCopper(p) && p.net).map(p => { const poly = padOutline(p); return { p, poly, box: polyBox(poly) } })
    for (let a = 0; a < ps.length; a++) for (let b = a + 1; b < ps.length; b++) {
      const A = ps[a], B = ps[b]
      if (A.p.net === B.p.net || A.box[0] - B.box[2] > reach || B.box[0] - A.box[2] > reach || A.box[1] - B.box[3] > reach || B.box[1] - A.box[3] > reach) continue
      const layer = board.copperLayers.find(l => A.p.layers.includes(l) && B.p.layers.includes(l)); if (!layer) continue
      const r = polyPoly(A.poly, B.poly)
      // das eine kann ganz im anderen liegen, gleich in welcher Reihenfolge
      if (r.d > 1e-3 && !pointInPoly(B.poly[0].x, B.poly[0].y, A.poly)) {
        if (r.d < reach) { close.n++; if (r.d < close.gap) Object.assign(close, { gap: r.d, at: r.p, layer, what: `Pad ${A.p.num || '?'} (${netName(A.p.net)}) ↔ Pad ${B.p.num || '?'} (${netName(B.p.net)})` }) }
        continue
      }
      out.push({ kind: 'short', severity: 'error', text: `${fpName(f)}: Pad ${A.p.num || '?'} (${netName(A.p.net)}) und Pad ${B.p.num || '?'} (${netName(B.p.net)}) überlappen`, at: B.p.at, layer, value: 0, limit: 0, refs: [f.ref] })
    }
    // Kupfer ohne Netz ist kein eigener Kurzschluss – verbindet es aber zwei Pads verschiedener Netze, schon
    for (const q of f.pads) {
      if (q.net || !hasCopper(q)) continue
      const poly = padOutline(q), box = polyBox(poly), hit = ps.filter(x => box[0] <= x.box[2] && x.box[0] <= box[2] && box[1] <= x.box[3] && x.box[1] <= box[3] && x.p.layers.some(l => board.copperLayers.includes(l) && q.layers.includes(l)) && (polyPoly(poly, x.poly).d <= 1e-3 || pointInPoly(x.poly[0].x, x.poly[0].y, poly) || pointInPoly(poly[0].x, poly[0].y, x.poly)))
      const other = hit.find(x => x.p.net !== hit[0].p.net); if (!other) continue
      out.push({ kind: 'short', severity: 'error', text: `${fpName(f)}: Ein Pad ohne Netz (${q.num || 'ohne Nummer'}) verbindet Pad ${hit[0].p.num || '?'} (${netName(hit[0].p.net)}) und Pad ${other.p.num || '?'} (${netName(other.p.net)})`, at: q.at, layer: board.copperLayers.find(l => q.layers.includes(l)), value: 0, limit: 0, refs: [f.ref] })
    }
    if (close.n) out.push({ kind: 'clearance', severity: 'warn', text: `${fpName(f)}: Pads verschiedener Netze liegen im Bauteil enger, als der Fertiger zusagt (${mm(fab.space)} mm)${close.n > 1 ? ` – ${close.n} Stellen, kleinster Abstand` : ' –'} ${mm(close.gap)} mm: ${close.what}. Footprint mit dem Datenblatt vergleichen.`, at: close.at, layer: close.layer, value: close.gap, limit: fab.space, refs: [f.ref] })
  })
  // Gezeichnetes Kupfer, das Pads verschiedener Netze verbindet, ohne dass das Bauteil als Netz- oder Lötbrücke gekennzeichnet ist
  const joins = new Map<number, Owner>()
  for (const o of copper.owners) if (o.kind === 'graphic' && o.i >= 0 && o.allow && !joins.has(o.i) && inside[o.i]) { const f = board.footprints[o.i]; if (!isBridge(f)) joins.set(o.i, o) }
  for (const [i, o] of joins) out.push({ kind: 'short', severity: 'warn', text: `${fpName(board.footprints[i])}: Gezeichnetes Kupfer im Bauteil verbindet ${[...o.allow!].map(netName).join(' und ')}. Gewollt ist das nur bei einer Netzbrücke oder geschlossenen Lötbrücke.`, at: (o.probe ?? o.pts)[0], layer: board.copperLayers[o.layers[0]], refs: [board.footprints[i].ref] })
  /** Pad ganz in einer gefüllten Fläche fremden Netzes: So füllt kein Programm – die gespeicherte Füllung ist älter als das Netz am Pad */
  const stale = (P: Owner, Z: Owner) => {
    if (P.kind !== 'pad' || Z.kind !== 'zone' || board.zones[Z.i].pour === undefined) return ''
    // Auf Lagen ohne Ring ist das Pad nur eine Hülse (Strecke mit Radius, kein Vieleck)
    if (!(P.poly ?? P.segs?.flatMap(s => capsule(s.a, s.b, s.r)) ?? P.pts).every(q => pointInPoly(q.x, q.y, Z.poly!) && !Z.holes?.some(h => pointInPoly(q.x, q.y, h)))) return ''
    return '. Das Pad liegt ganz in der gespeicherten Füllung; sie ist vermutlich älter als die letzte Änderung am Netz. So gefertigt ist es ein Kurzschluss – Flächen neu füllen und das Netz am Pad prüfen'
  }
  /** je Netzpaar und Spalte die engste Stelle */
  const strained = new Map<string, { v: VoltNeed; A: Owner; B: Owner; layer: string }>(), told = new Set<string>(), notes: DrcNote[] = []
  const COL = { B1: 'Spalte B1 Innenlage', B4: 'Spalte B4 außen unter Schutzlack', A6: 'Spalte A6 blanke Pads' } as Record<string, string>
  const bridge = bridgeFinder(board), closed = new Map<Footprint, { a: number; b: number; at: Vec2; layer: string }[]>()
  const fine = new Map<number, { n: number; gap: number; need: number; own: number; at: Vec2; layer: string }>()
  /** Stellen, die nach den eigenen Regeln erlaubt sind, aber enger, als der Fertiger zusagt */
  const tight = { n: 0, gap: Infinity, at: mid, layer: '', what: '' }
  for (const p of copper.pairs) {
    const A = copper.owners[p.a], B = copper.owners[p.b]
    if (A.net === B.net) continue
    const { need, limit, own } = pairLimit(board, rules, nr, A, B), layer = board.copperLayers[p.layer], couple = `${Math.min(A.net, B.net)}|${Math.max(A.net, B.net)}`
    const v = p.gap > 1e-3 ? volts?.need(A, B, layer, p.gap, p.at) : undefined
    if (p.gap >= limit - EPS) {
      if (v && !bridge(A.net, B.net, p.at, layer)) { const k = `${couple}|${v.col}`, o = strained.get(k); if (!o || v.gap < o.v.gap) strained.set(k, { v, A, B, layer }) }
      if (p.gap < fab.space - EPS) { tight.n++; if (p.gap < tight.gap) Object.assign(tight, { gap: p.gap, at: p.at, layer, what: `${label(A)} ↔ ${label(B)}` }) }
      if (own.length && p.gap < need - EPS) { const f = fine.get(own[0].i); if (!f) fine.set(own[0].i, { n: 1, gap: p.gap, need, own: limit, at: p.at, layer }); else { f.n++; if (p.gap < f.gap) Object.assign(f, { gap: p.gap, need, own: limit, at: p.at, layer }) } }
      continue
    }
    const br = bridge(A.net, B.net, p.at, layer)
    if (br) { if (p.gap <= 1e-3) closed.set(br, [...(closed.get(br) ?? []), { a: A.net, b: B.net, at: p.at, layer }]); continue }
    if (p.gap <= 1e-3) out.push({ kind: 'short', severity: 'error', text: `${label(A)} berührt ${label(B)}${stale(A, B) || stale(B, A)}`, at: p.at, layer, value: 0, limit })
    else { const volt = v?.state === 'breach' ? v : undefined; if (volt) told.add(couple); out.push({ kind: 'clearance', severity: 'error', text: `${label(A)} ↔ ${label(B)}: ${mm(p.gap)} mm, verlangt ${mm(limit)} mm${volt ? `; ${Math.round(volt.volts)} V brauchen ${mm(volt.need)} mm (${SPACING_SOURCE}, ${COL[volt.col]})` : ''}`, at: p.at, layer, value: p.gap, limit, nets: [A.net, B.net], ...(volt ? { electric: true } : {}) }) }
  }
  // Abstand aus der Spannung: eigene Meldung, solange die eingestellte Regel eingehalten ist (sonst steht er schon dort dabei)
  for (const [k, s] of strained) {
    if (told.has(k.slice(0, k.lastIndexOf('|')))) continue
    if (s.v.state === 'note') continue
    const blind = s.v.blind.map(netName)
    out.push({ kind: 'volt', severity: blind.length || !s.v.hard ? 'warn' : 'error', at: s.v.at, layer: s.layer, value: s.v.gap, limit: s.v.need, nets: [s.A.net, s.B.net], electric: true,
      text: `${label(s.A)} ↔ ${label(s.B)}: ${mm(s.v.gap)} mm, bei bis zu ${Math.round(s.v.volts)} V sind ${mm(s.v.need)} mm nötig (${SPACING_SOURCE}, ${COL[s.v.col]})${blind.length ? `. Die Spannung von ${blind.join(' und ')} ist nicht bekannt und mit 0 V gerechnet` : ''}.` })
  }
  // Nur unter dem strengeren Maß der Ausgabe C: ein Hinweis für alle Netzpaare, keine Warnung
  const slim = [...strained].filter(([k, s]) => s.v.state === 'note' && !told.has(k.slice(0, k.lastIndexOf('|'))) && ![...strained].some(([o, q]) => q.v.state === 'breach' && o.slice(0, o.lastIndexOf('|')) === k.slice(0, k.lastIndexOf('|')))).map(([, s]) => s).sort((a, b) => a.v.gap / a.v.need - b.v.gap / b.v.need)
  if (slim.length) { const s = slim[0]; notes.push({ kind: 'volt', at: s.v.at, layer: s.layer, value: s.v.gap, limit: s.v.need, text: `Abstand für die Spannung je nach Ausgabe der Norm zu knapp: ${slim.length === 1 ? '' : `${slim.length} Netzpaare, am engsten `}${label(s.A)} ↔ ${label(s.B)} mit ${mm(s.v.gap)} mm bei bis zu ${Math.round(s.v.volts)} V. IPC-2221 Ausgabe A lässt unter Schutzlack ${mm(spacingFor(s.v.volts, 'B4'))} mm zu, Ausgabe C verlangt unter Lötstopplack ${mm(s.v.need)} mm (Zahl aus zweiter Hand).` }) }
  for (const t of volts?.tight() ?? []) notes.push({ kind: 'volt', at: t.at, value: t.gap, limit: t.need, ref: fpName(t.part), text: `${fpName(t.part)}: Gehäuse selbst enger als für die Spannung nötig. Pads ${t.nets.map(netName).join(' und ')} ${mm(t.gap)} mm, bei bis zu ${Math.round(t.volts)} V ${mm(t.need)} mm (${SPACING_SOURCE}, ${COL.B4}). Bis 0,5 mm vom Pad gilt das auch für die Bahnen.` })
  // Trennstrecke über alle Lagen: Platine flach gelegt, gemeldet wird nur, was auf verschiedenen Lagen liegt (gleiche Lage steht oben)
  if (nr.some(r => r.allLayers)) {
    const L0 = board.copperLayers[0], cu = (l: string) => board.copperLayers.includes(l), one = <T extends { layer: string }>(x: T): T => cu(x.layer) ? { ...x, layer: L0 } : x
    const flat: Board = { ...board, copperLayers: [L0], tracks: board.tracks.map(one), zones: board.zones.map(one), graphics: [], texts: [], vias: board.vias.map(v => ({ ...v, span: undefined, bare: undefined })), footprints: board.footprints.map(f => ({ ...f, graphics: [], texts: [], pads: f.pads.map(p => p.layers.some(cu) ? { ...p, layers: [L0] } : p) })) }
    const on = (o: Owner): string[] => o.kind === 'track' ? [board.tracks[o.i].layer] : o.kind === 'zone' ? [board.zones[o.i].layer] : o.kind === 'pad' ? board.footprints[o.i].pads[o.j].layers.filter(cu) : board.copperLayers.filter(l => viaOn(board.vias[o.i], l, board))
    const flatCu = analyzeCopper(flat, maxClear, false, n => nr[n]?.allLayers ? nr[n].clearance : 0, false, (a, b) => crossClearance(nr, a.net, b.net) > 0)
    const worst = new Map<string, { n: number; gap: number; limit: number; at: Vec2; a: Owner; b: Owner }>()
    for (const p of flatCu.pairs) {
      const a = flatCu.owners[p.a], b = flatCu.owners[p.b], limit = crossClearance(nr, a.net, b.net)
      if (!limit || p.gap >= limit - 0.02 || a.kind === 'graphic' || b.kind === 'graphic') continue
      const la = on(a), lb = on(b); if (la.some(l => lb.includes(l))) continue
      // je Netzpaar ein Befund an der engsten Stelle
      const k = [a.net, b.net].sort((x, y) => x - y).join('|'), old = worst.get(k), n = (old?.n ?? 0) + 1
      if (old && p.gap >= old.gap) old.n = n
      else worst.set(k, { n, gap: p.gap, limit, at: p.at, a: nr[a.net]?.allLayers ? a : b, b: nr[a.net]?.allLayers ? b : a })
    }
    for (const w of worst.values()) out.push({ kind: 'clearance', severity: 'error', text: `Trennstrecke ${label(w.a)}: ${label(w.b)} auf ${on(w.b).join('/')} ${w.gap < 1e-3 ? 'kreuzt sie auf einer anderen Lage' : `kommt in der Draufsicht auf ${mm(w.gap)} mm heran`}, verlangt ${mm(w.limit)} mm über alle Lagen${w.n > 1 ? ` (${w.n} Stellen)` : ''}`, at: w.at, layer: on(w.b)[0], value: w.gap, limit: w.limit, electric: true })
  }
  // Kupfer über einer Löt- oder Netzbrücke verbindet gewollt; ist die Brücke laut Bauform offen, gehört das bestätigt
  for (const [f, l] of closed) if (/open|offen/i.test(f.lib + f.value) && !/bridged|closed|tied/i.test(f.lib + f.value)) out.push({ kind: 'short', severity: 'warn', text: `${fpName(f)}: ${OPEN_BRIDGE}, eine Leiterbahn schließt sie aber (${[...new Set(l.flatMap(x => [x.a, x.b]))].map(netName).join(', ')}). Gewollt?`, at: l[0].at, layer: l[0].layer, refs: [f.ref] })
  for (const [i, f] of fine) out.push({ kind: 'clearance', severity: 'warn', text: `${fpName(board.footprints[i])}: ${f.n === 1 ? 'ein Abstand' : f.n + ' Abstände'} unter der Netzregel (kleinster ${mm(f.gap)} mm, Regel ${mm(f.need)} mm). Am Pad ist ein eigener Abstand von ${mm(f.own)} mm hinterlegt, deshalb kein Fehler.`, at: f.at, layer: f.layer, value: f.gap, limit: f.need, refs: [board.footprints[i].ref] })
  if (tight.n) out.push({ kind: 'clearance', severity: 'warn', text: `${tight.n === 1 ? 'Ein Abstand ist' : tight.n + ' Abstände sind'} nach den eigenen Regeln erlaubt, aber enger, als der Fertiger zusagt (${mm(fab.space)} mm) – ${tight.n === 1 ? '' : 'der kleinste '}${mm(tight.gap)} mm: ${tight.what}.`, at: tight.at, layer: tight.layer, value: tight.gap, limit: fab.space, underFab: true })
  for (const a of airwires) out.push({ kind: 'open', severity: 'error', text: Math.hypot(a.a.x - a.b.x, a.a.y - a.b.y) < 0.05 ? `${netName(a.net)}: Lagenwechsel ohne Via – die Enden liegen übereinander, sind aber nicht verbunden` : `${netName(a.net)}: ${mm(Math.hypot(a.a.x - a.b.x, a.a.y - a.b.y), 1)} mm nicht verbunden`, at: { x: (a.a.x + a.b.x) / 2, y: (a.a.y + a.b.y) / 2 } })

  // Pad mitten in der Fläche seines Netzes und doch lose: Ohne den Grund bleibt die offene Verbindung ein Rätsel
  if (airwires.length && board.pours?.length) {
    const open = new Set(airwires.map(a => a.net)), root = copper.owners.map((_, i) => i), find = (i: number): number => { while (root[i] !== i) i = root[i] = root[root[i]]; return i }
    for (const p of copper.pairs) if (p.gap <= 1e-3 && copper.owners[p.a].net === copper.owners[p.b].net) root[find(p.a)] = find(p.b)
    // gehalten ist, was an einer Bahn, einem Via oder am größten Flächenstück des Netzes hängt; ein Flächenrest zwischen den Pads zählt nicht
    const held = new Set<number>(), main = new Map<number, { i: number; a: number }>()
    copper.owners.forEach((o, i) => {
      if (o.kind === 'track' || o.kind === 'via') held.add(find(i))
      if (o.kind !== 'zone') return
      const a = (o.box[2] - o.box[0]) * (o.box[3] - o.box[1]), m = main.get(o.net); if (!m || a > m.a) main.set(o.net, { i, a })
    })
    for (const m of main.values()) held.add(find(m.i))
    const loose = new Map<string, { f: Footprint; p: Pad }[]>()
    copper.owners.forEach((o, i) => { if (o.kind !== 'pad' || !open.has(o.net) || held.has(find(i)) || o.link !== undefined) return; const f = board.footprints[o.i], p = f.pads[o.j], why = whyNoSpoke(board, p); if (why) loose.set(why, [...(loose.get(why) ?? []), { f, p }]) })
    for (const [why, l] of loose) out.push({ kind: 'open', severity: 'warn', at: l[0].p.at, refs: [...new Set(l.map(x => x.f.ref))], text: `${l.slice(0, 4).map(x => `${fpName(x.f)} Pad ${x.p.num || '?'}`).join(', ')}${l.length > 4 ? ` und ${l.length - 4} weitere` : ''} (${netName(l[0].p.net)}) ${l.length === 1 ? 'liegt' : 'liegen'} in der Kupferfläche, ${l.length === 1 ? 'ist' : 'sind'} aber nicht angebunden. ${why}` })
  }

  out.push(...mainsChecks(board))

  // ---------- Leiterbahnbreite ----------
  // kurze Engstelle zwischen breitem Kupfer: Warnung mit gerechneter Erwärmung statt Fehler, solange sie unter 10 K bleibt
  for (const { t, w, limit: full, share, soft, short, heat: h } of thinTracks(board, n => rule(n).trackWidth, rules)) {
    const limit = share?.need ?? full
    out.push({ kind: 'width', severity: short || soft ? 'warn' : 'error', text: `Leiterbahn ${netName(t.net)}${cls(t.net)}: ${mm(w)} mm breit, ${share ? `nötig wären rund ${mm(limit, 1)} mm für die ${mm(share.amps, 1)} A, die im ungünstigsten Fall hier fließen (im Widerstandsnetz geschätzt, nicht der ganze Netzstrom)` : `verlangt ${mm(limit)} mm`}${short && h!.alone ? ` – Erwärmung als lange Bahn in Luft höchstens ${mm(Math.max(0.1, h!.dT), 1)} K (IPC-2221), zulässig ${PINCH_DT} K` : short ? ` – kurze Engstelle (${mm(h!.len, 1)} mm), Erwärmung dort höchstens ${mm(Math.max(0.1, h!.dT), 1)} K (geschätzt, Wärmeleitung im Kupfer), zulässig ${PINCH_DT} K` : share && h && !h.alone ? ` – kurze Engstelle, Erwärmung dort bis etwa ${mm(h.dT, 0)} K` : ''}${soft && !short ? '. Das gilt, wenn die Verbraucher an diesem Abzweig so viel ziehen, wie ihr Typ zulässt; ein eingetragener Strom am Netz dahinter klärt es' : ''}`, at: { x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 }, layer: t.layer, value: w, limit, ...(share ? { electric: !short } : {}) })
  }

  // ---------- Wärmestege unter Laststrom ----------
  for (const s of spokeLoads(board, undefined, true)) if (s.amps > s.carry * 1.02)
    out.push({ kind: 'width', severity: 'warn', text: `${s.ref} Pad ${s.pad.num} (${netName(s.pad.net)}): ${s.n === 1 ? 'ein Wärmesteg' : `${s.n} Wärmestege`} zu ${mm(s.w)} mm ${s.n === 1 ? 'trägt' : 'tragen'} mit den Bahnen am Pad ${mm(s.carry, 1)} A, durch das Pad fließen bis ${mm(s.amps, 1)} A (IPC-2221, 10 K; geschätzt für lange Bahnen). Pad voll an die Fläche anbinden oder breitere Stege.`, at: s.pad.at, value: s.carry, limit: s.amps, electric: true })

  // ---------- Vias ----------
  for (const v of board.vias) {
    const r = rule(v.net), ring = (v.d - v.drill) / 2, who = `Via ${netName(v.net)}${cls(v.net)}`
    if (v.drill < r.viaDrill - EPS) out.push({ kind: 'via', severity: 'error', text: `${who}: Bohrung ${mm(v.drill)} mm, verlangt ${mm(r.viaDrill)} mm`, at: v.at, value: v.drill, limit: r.viaDrill })
    if (v.d < r.viaDia - EPS) out.push({ kind: 'via', severity: 'error', text: `${who}: Durchmesser ${mm(v.d)} mm, verlangt ${mm(r.viaDia)} mm`, at: v.at, value: v.d, limit: r.viaDia })
    if (ring < fab.viaRing - EPS) { const g = grade(ring, fab.viaRing, maker.viaRing); out.push({ kind: 'ring', severity: g.severity, text: `${who}: Restring ${mm(ring)} mm, ${g.min}`, at: v.at, value: ring, limit: g.limit }) }
  }

  const partial = board.vias.filter(v => v.span)
  if (partial.length) {
    const spans = [...new Set(partial.map(v => v.span!.join('–')))].join(', ')
    out.push({ kind: 'via', severity: 'warn', text: `${partial.length} ${partial.length === 1 ? 'Via geht' : 'Vias gehen'} nicht durch die ganze Platine (Sackloch oder verdeckt, ${spans}). Das ist eine Sonderfertigung und im Standardauftrag nicht enthalten – vor der Bestellung mit dem Fertiger klären oder durchgehende Vias verwenden.`, at: partial[0].at })
  }

  // ---------- Bohrungen: Größe, Restring, Abstände ----------
  // a–b: Fräsweg eines Langlochs (beim Rundloch derselbe Punkt), r: Radius des Werkzeugs, reach: größte Ausdehnung ab at
  // on: Kupferlagen, durch die sie geht (fehlt = alle), bare: Lagen, auf denen kein Kupferring um sie liegt
  interface Hole { at: Vec2; a: Vec2; b: Vec2; r: number; reach: number; kind: 'via' | 'pth' | 'npth'; net: number; who: string; fi?: number; on?: string[]; bare?: string[] }
  const holes: Hole[] = board.vias.map(v => ({ at: v.at, a: v.at, b: v.at, r: v.drill / 2, reach: v.drill / 2, kind: 'via' as const, net: v.net, who: `Via ${netName(v.net)}`, ...(v.span ? { on: viaLayers(v, board.copperLayers) } : {}), ...(v.bare?.length ? { bare: v.bare.filter(l => viaOn(v, l, board)) } : {}) }))
  const hole = (p: Pad) => { const x = drillAxis(p), at = drillPos(p); return { at, a: x.a, b: x.b, r: x.r, reach: Math.hypot(x.a.x - at.x, x.a.y - at.y) + x.r } }
  board.footprints.forEach((f, fi) => {
    if (!inside[fi]) return
    for (const p of f.pads) {
      if (!p.drill) continue
      const d = Math.min(p.drill.d, p.drill.w ?? p.drill.d), who = `${fpName(f)} ${p.type === 'np_thru' ? 'Bohrung' : 'Pad ' + (p.num || '?')}`
      if (isPadVia(f, p)) {
        // Wärmevia im Pad: Grenzen wie ein Via (Bohrung, Restring), Abstände wie ein Via
        const vw = `${who} (Via im Pad)`, ring = (Math.min(p.size.x, p.size.y) - d) / 2
        holes.push({ ...hole(p), kind: 'via', net: p.net, who: vw })
        if (d < fab.viaDrill - EPS) out.push({ kind: 'via', severity: 'error', text: `${vw}: Bohrung ${mm(d)} mm, Minimum ${mm(fab.viaDrill)} mm`, at: p.at, value: d, limit: fab.viaDrill })
        if (ring < fab.viaRing - EPS) { const g = grade(ring, fab.viaRing, maker.viaRing); out.push({ kind: 'ring', severity: g.severity, text: `${vw}: Restring ${mm(ring)} mm, ${g.min}`, at: p.at, value: ring, limit: g.limit }) }
        continue
      }
      const bare = p.type === 'np_thru' ? board.copperLayers : board.copperLayers.filter(l => !p.layers.includes(l))
      holes.push({ ...hole(p), kind: p.type === 'np_thru' ? 'npth' : 'pth', net: p.net, who, fi, ...(bare.length ? { bare } : {}) })
      const min = p.type === 'np_thru' ? fab.npthMin : fab.drillMin
      if (d < min - EPS) out.push({ kind: 'drill', severity: 'error', text: `${who}: ${p.type === 'np_thru' ? 'Bohrung ohne Kupfer' : 'Bohrung'} ${mm(d)} mm, Minimum ${mm(min)} mm`, at: p.at, value: d, limit: min })
      if (d > fab.drillMax + EPS && !p.drill.w) out.push({ kind: 'drill', severity: 'warn', text: `${who}: Bohrung ${mm(d)} mm wird ab ${mm(fab.drillMax)} mm gefräst statt gebohrt (größere Toleranz).`, at: p.at, value: d, limit: fab.drillMax })
      if (p.type === 'thru') {
        const val = padRing(p)
        if (val < fab.pthRing - EPS) out.push({ kind: 'ring', severity: 'error', text: `${who}: Restring ${mm(val)} mm, Minimum ${mm(fab.pthRing)} mm${fab.copperOz >= 2 ? ' (bei 2 oz Kupfer) – Pad um die Bohrung vergrößern oder 1 oz wählen' : ''}`, at: p.at, value: val, limit: fab.pthRing })
        else if (val < fab.pthRingGood - EPS) out.push({ kind: 'ring', severity: 'warn', text: `${who}: Restring ${mm(val)} mm – fertigbar, empfohlen sind ${mm(fab.pthRingGood)} mm`, at: p.at, value: val, limit: fab.pthRingGood })
      }
    }
  })
  {
    const idx = holes.map((_, i) => i).sort((a, b) => holes[a].at.x - holes[b].at.x)
    const maxR = holes.reduce((m, h) => Math.max(m, h.reach), 0)
    for (let x = 0; x < idx.length; x++) {
      const A = holes[idx[x]]
      for (let y = x + 1; y < idx.length; y++) {
        const B = holes[idx[y]]
        if (B.at.x - A.at.x > A.reach + maxR + fab.holeToHolePad) break
        const c0 = Math.hypot(A.at.x - B.at.x, A.at.y - B.at.y)
        if (A.on && B.on && !A.on.some(l => B.on!.includes(l))) continue // liegen übereinander, nicht nebeneinander
        if (c0 < 0.01) { // dieselbe Bohrung (Via im Pad) – zwei Vias an einer Stelle stehen aber doppelt in der Bohrdatei
          if (idx[x] < board.vias.length && idx[y] < board.vias.length) out.push({ kind: 'holes', severity: 'warn', text: `Zwei Vias liegen genau übereinander (${netName(A.net)}${A.net === B.net ? '' : ' und ' + netName(B.net)}) – die Stelle würde zweimal gebohrt. Eines davon löschen.`, at: A.at, value: 0 })
          continue
        }
        const c = A.a === A.b && B.a === B.b ? c0 : segSeg(A.a, A.b, B.a, B.b).d
        const need = (x: FabProfile) => A.kind === 'via' && B.kind === 'via' ? x.holeToHoleVia : x.holeToHolePad, limit = need(fab), g = (gap: number) => grade(gap, limit, need(maker)), gap = c - A.r - B.r
        if (gap < limit - EPS) out.push({ kind: 'holes', severity: g(gap).severity, text: `${A.who} ↔ ${B.who}: Bohrungen ${mm(Math.max(0, gap))} mm auseinander, ${g(gap).min}`, at: { x: (A.at.x + B.at.x) / 2, y: (A.at.y + B.at.y) / 2 }, value: gap, limit: g(gap).limit, nets: [A.net, B.net] })
      }
    }
    // Bohrung zu Leiterbahnen anderer Netze (durch alle Lagen)
    const tr = board.tracks.filter(t => t.layer.endsWith('.Cu')).flatMap(t => { const p = t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]; return p.slice(1).map((b, k) => ({ ...t, a: p[k], b })) })
    if (tr.length && holes.length) {
      const reach = Math.max(fab.pthToTrack, fab.viaToTrack, fab.npthToTrack) + Math.max(...tr.map(t => t.w)) / 2
      const grid = new SegGrid(tr.map(t => t.a.x), tr.map(t => t.a.y), tr.map(t => t.b.x), tr.map(t => t.b.y), reach)
      for (const h of holes) {
        const limit = toCu(h, fab)
        let worst = Infinity, wt = -1
        for (const i of grid.near(h.at.x - h.reach, h.at.y - h.reach, h.at.x + h.reach, h.at.y + h.reach)) {
          const t = tr[i]
          if (h.kind !== 'npth' && t.net === h.net || h.on && !h.on.includes(t.layer)) continue
          const gap = (h.a === h.b ? distToSegment(h.at, t.a, t.b) : segSeg(h.a, h.b, t.a, t.b).d) - t.w / 2 - h.r
          if (gap < worst) { worst = gap; wt = i }
        }
        if (wt >= 0 && worst < limit - EPS) { const g = grade(worst, limit, toCu(h, maker)); out.push({ kind: 'holeCu', severity: g.severity, text: `${h.who}: Bohrung ${mm(Math.max(0, worst))} mm neben Leiterbahn ${netName(tr[wt].net)}, ${g.min}`, at: h.at, layer: tr[wt].layer, value: worst, limit: g.limit, ...(worst < 0 ? { electric: true } : {}) }) }
      }
    }
    // Loch ohne Hülse zu Pads und Vias: Es hat keinen Ring, dessen Abstand schon geprüft wäre. Im eigenen Bauteil ist ein Loch
    // mitten im Pad gewollt (Befestigungsloch mit Kupferring), dort zählt nur ein angeschnittenes Pad.
    const blank = holes.filter(h => h.kind === 'npth')
    if (blank.length) {
      const grid = new SegGrid(blank.map(h => h.a.x), blank.map(h => h.a.y), blank.map(h => h.b.x), blank.map(h => h.b.y), Math.max(...blank.map(h => h.r)) + fab.npthToTrack)
      const near = blank.map(() => ({ gap: Infinity, who: '', layer: '' }))
      const take = (q: number, gap: number, who: () => string, layer: string) => { if (gap < near[q].gap) near[q] = { gap, who: who(), layer } }
      board.footprints.forEach((f, fi) => {
        if (inside[fi]) for (const p of f.pads) {
          if (!hasCopper(p)) continue
          const reach = Math.hypot(p.size.x, p.size.y) / 2, layer = p.layers.find(l => l.endsWith('.Cu')) ?? ''; let poly: Vec2[] | undefined
          for (const q of grid.near(p.at.x - reach, p.at.y - reach, p.at.x + reach, p.at.y + reach)) {
            const h = blank[q]; poly ??= padOutline(p)
            const mid = pointInPoly(h.at.x, h.at.y, poly), gap = mid ? -h.r : segRing(h.a, h.b, poly) - h.r
            if (h.fi !== fi ? true : !mid && gap < 0) take(q, gap, () => `${fpName(f)} Pad ${p.num || '?'} (${netName(p.net)})`, layer)
          }
        }
      })
      for (const v of board.vias) for (const q of grid.near(v.at.x - v.d / 2, v.at.y - v.d / 2, v.at.x + v.d / 2, v.at.y + v.d / 2)) take(q, distToSegment(v.at, blank[q].a, blank[q].b) - v.d / 2 - blank[q].r, () => `Via ${netName(v.net)}`, viaLayers(v, board.copperLayers)[0])
      blank.forEach((h, i) => {
        const n = near[i], limit = toCu(h, fab), g = grade(n.gap, limit, toCu(h, maker)); if (!(n.gap < limit - EPS)) return
        out.push({ kind: 'holeCu', severity: g.severity, text: n.gap < 0 ? `${h.who}: Das Loch ohne Hülse schneidet ${n.who} an.` : `${h.who}: Bohrung ${mm(n.gap)} mm neben ${n.who}, ${g.min}`, at: h.at, layer: n.layer, value: n.gap, limit: g.limit, ...(n.gap < 0 && !n.who.includes('(ohne Netz)') ? { electric: true } : {}) })
      })
    }
    // Bohrung zu Kupferflächen, wo kein Ring um sie liegt (Loch ohne Hülse, Lage ohne Restring): Mit Ring hält schon dessen
    // Abstand die Fläche fern, ohne ihn zählt die Bohrungswand
    const open = holes.filter(h => h.bare?.length)
    if (open.length) {
      const grid = new SegGrid(open.map(h => h.a.x), open.map(h => h.a.y), open.map(h => h.b.x), open.map(h => h.b.y), Math.max(...open.map(h => h.r)) + Math.max(fab.pthToTrack, fab.viaToTrack, fab.npthToTrack))
      const near = open.map(() => ({ gap: Infinity, net: 0, layer: '', on: new Set<string>() }))
      const need = (h: Hole) => toCu(h, fab)
      const take = (i: number, gap: number, z: Board['zones'][number]) => { const n = near[i]; if (gap < need(open[i]) - EPS) n.on.add(z.layer); if (gap < n.gap) { n.gap = gap; n.net = z.net; n.layer = z.layer } }
      for (const z of board.zones) if (z.filled) z.polys.forEach((outer, k) => {
        const inner = z.holes?.[k] ?? [], mine = (h: Hole) => h.bare!.includes(z.layer) && (h.kind === 'npth' || h.net !== z.net)
        for (const l of [outer, ...inner]) for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
          for (const q of grid.near(Math.min(l[i].x, l[j].x), Math.min(l[i].y, l[j].y), Math.max(l[i].x, l[j].x), Math.max(l[i].y, l[j].y))) if (mine(open[q])) take(q, segSeg(open[q].a, open[q].b, l[j], l[i]).d - open[q].r, z)
        }
        // Loch mitten im Kupfer: Die Ränder sind weit weg (bei Hülsen meldet das schon die Abstandsprüfung als Kurzschluss)
        const [x0, y0, x1, y1] = polyBox(outer)
        open.forEach((h, q) => { if (h.kind === 'npth' && mine(h) && h.at.x > x0 && h.at.x < x1 && h.at.y > y0 && h.at.y < y1 && pointInPoly(h.at.x, h.at.y, outer) && !inner.some(p => pointInPoly(h.at.x, h.at.y, p))) take(q, 0, z) })
      })
      open.forEach((h, i) => {
        const n = near[i], g = grade(n.gap, need(h), toCu(h, maker)); if (!n.on.size) return
        out.push({ kind: 'holeCu', severity: g.severity, text: `${h.who}: Bohrung ${mm(Math.max(0, n.gap))} mm neben Kupferfläche ${netName(n.net)}, ${g.min}${n.on.size > 1 ? ` (${n.on.size} Lagen)` : ''}`, at: h.at, layer: n.layer, value: n.gap, limit: g.limit, nets: [h.net, n.net] })
      })
    }
  }

  // ---------- Abstand zur Platinenkante ----------
  if (outer) {
    const wish = Math.max(rules.edge, rules.edgeStd ?? 0), grid = loopGrid(board.outline, wish + 0.5), shy = { n: 0, gap: Infinity, net: 0, at: mid, layer: '' }
    for (const t of board.tracks) {
      if (!t.layer.endsWith('.Cu')) continue
      const pts = t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]
      let best = Infinity, at = t.a
      for (let k = 1; k < pts.length; k++) { const s = grid.dist(pts[k - 1], pts[k], t.w / 2); if (s.d < best) { best = s.d; at = s.p } }
      const gap = best - t.w / 2
      if (gap < rules.edge - EPS) out.push({ kind: 'edge', severity: 'error', text: `Leiterbahn ${netName(t.net)}: ${mm(Math.max(0, gap))} mm zur Kante, verlangt ${mm(rules.edge)} mm`, at, layer: t.layer, value: gap, limit: rules.edge, nets: [t.net, t.net] })
      else if (gap < wish - EPS) { shy.n++; if (gap < shy.gap) Object.assign(shy, { gap, net: t.net, at, layer: t.layer }) }
    }
    // Empfohlener Randabstand für Bahnen (EasyEDA nennt ihn getrennt von dem der Flächen): eine Zeile für alle
    if (shy.n) out.push({ kind: 'edge', severity: 'warn', text: `${shy.n === 1 ? `Leiterbahn ${netName(shy.net)} liegt` : `${shy.n} Leiterbahnstücke liegen`} näher an der Kante als empfohlen (${shy.n === 1 ? '' : 'das nächste '}${mm(shy.gap)} mm, empfohlen ${mm(rules.edgeStd!)} mm${rules.origin ? `, Regel ${rules.origin}` : ''}; erlaubt ab ${mm(rules.edge)} mm).`, at: shy.at, layer: shy.layer, value: shy.gap, limit: rules.edgeStd, nets: [shy.net, shy.net] })
    for (const v of board.vias) {
      const gap = grid.dist(v.at, v.at, v.d / 2).d - v.d / 2
      if (gap < rules.edge - EPS) out.push({ kind: 'edge', severity: 'error', text: `Via ${netName(v.net)}: ${mm(Math.max(0, gap))} mm zur Kante, verlangt ${mm(rules.edge)} mm`, at: v.at, value: gap, limit: rules.edge, nets: [v.net, v.net] })
    }
    board.footprints.forEach((f, fi) => {
      if (!inside[fi]) return
      for (const p of f.pads) {
        if (!hasCopper(p)) continue
        const poly = padOutline(p)
        let best = Infinity
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) best = Math.min(best, grid.dist(poly[j], poly[i]).d)
        if (!inBoard(p.at)) best = 0
        if (best < rules.edge - EPS) out.push({ kind: 'edge', severity: 'warn', text: `${fpName(f)} Pad ${p.num || '?'}: ${mm(best)} mm zur Kante, verlangt ${mm(rules.edge)} mm (bei Randsteckern gewollt)`, at: p.at, value: best, limit: rules.edge, refs: [f.ref] })
      }
    })
    board.zones.forEach(z => {
      if (!z.filled || !z.layer.endsWith('.Cu')) return
      let best = Infinity, at: Vec2 | undefined
      z.polys.forEach((poly, i) => {
        if (poly.length < 3) return
        const holes = z.holes?.[i] ?? []
        for (const l of [poly, ...holes]) for (let k = 0, j = l.length - 1; k < l.length; j = k++) { const s = grid.dist(l[j], l[k]); if (s.d < best) { best = s.d; at = s.p } }
        // Kupfer, das über die Kante oder einen Ausschnitt hinweggeht, ohne dass sich die Ränder nahe kommen
        for (const l of board.outline) if (l.length && pointInPoly(l[0].x, l[0].y, poly) && !holes.some(h => pointInPoly(l[0].x, l[0].y, h))) { best = 0; at = l[0] }
      })
      if (at && best < rules.edge - 0.02) out.push({ kind: 'edge', severity: 'error', text: `Kupferfläche ${netName(z.net)}: ${mm(best)} mm zur Kante, verlangt ${mm(rules.edge)} mm`, at, layer: z.layer, value: best, limit: rules.edge, nets: [z.net, z.net] })
    })
    // Kupfer ganz neben der Platine oder mitten in einem Ausschnitt: Die Kante ist weit weg, aber auf der fertigen Platine fehlt es
    const used = new Set(board.footprints.flatMap((f, fi) => inside[fi] ? f.pads.filter(p => p.net && hasCopper(p)).map(p => p.net) : []))
    const off = [...board.tracks.filter(t => t.layer.endsWith('.Cu') && !onBoard(t.a) && !onBoard(t.b)).map(t => ({ t: 0, net: t.net, at: t.a, layer: t.layer })),
      ...board.vias.filter(v => !onBoard(v.at)).map(v => ({ t: 1, net: v.net, at: v.at, layer: board.copperLayers[0] })),
      ...board.zones.filter(z => z.filled && z.layer.endsWith('.Cu')).flatMap(z => z.polys.filter(p => p.length > 2 && p.every(q => !inBoard(q))).map(p => ({ t: 2, net: z.net, at: p[0], layer: z.layer })))]
    for (const hot of [true, false]) {
      const l = off.filter(o => used.has(o.net) === hot); if (!l.length) continue
      const n = [0, 1, 2].map(t => l.filter(o => o.t === t).length), what = [[n[0], 'Leiterbahn', 'Leiterbahnen'], [n[1], 'Via', 'Vias'], [n[2], 'Kupferfläche', 'Kupferflächen']].filter(w => w[0]).map(w => `${w[0]} ${w[0] === 1 ? w[1] : w[2]}`).join(', ')
      out.push({ kind: 'outside', severity: hot ? 'error' : 'warn', at: l[0].at, layer: l[0].layer, text: `${what} ${l.length === 1 ? 'liegt' : 'liegen'} neben der Platine oder in einem Ausschnitt. Dieses Kupfer gibt es auf der fertigen Platine nicht${hot ? ` (z. B. Netz ${netName(l[0].net)}) – Verbindungen darüber fehlen` : ''}.` })
    }
    // Zeichnungen und Texte auf Kupfer: je Lage ein Hinweis (Antennen und Kontaktflächen dürfen bis an die Kante)
    const drawn = new Map<number, { n: number; d: number; at: Vec2 }>()
    for (const o of copper.owners) {
      if (o.kind !== 'graphic' || !o.segs) continue
      let d = Infinity, at = o.segs[0].a
      for (const s of o.segs) { const g = grid.dist(s.a, s.b, s.r); if (g.d - s.r < d) { d = g.d - s.r; at = g.p } }
      if (d >= rules.edge - 0.02) continue
      const e = drawn.get(o.layers[0]); if (!e) drawn.set(o.layers[0], { n: 1, d, at }); else { e.n++; if (d < e.d) { e.d = d; e.at = at } }
    }
    for (const [l, e] of drawn) out.push({ kind: 'edge', severity: 'warn', text: `${e.n === 1 ? 'Kupferzeichnung' : e.n + ' Kupferzeichnungen'} auf ${board.copperLayers[l]}: ${mm(Math.max(0, e.d))} mm zur Kante, verlangt ${mm(rules.edge)} mm (bei Antennen und Kontaktflächen gewollt)`, at: e.at, layer: board.copperLayers[l], value: e.d, limit: rules.edge })
  }

  // ---------- Bauteilkollisionen (Courtyard, sonst Hülle der Pads) ----------
  {
    const bodies = board.footprints.map((f, i) => {
      if (!inside[i] || !f.pads.length) return null
      const side = f.side === 'top' ? 'F' : 'B'
      const lines = f.graphics.filter(g => g.layer === `${side}.CrtYd`).flatMap(g => shapeLines(g.shape))
      let pts = lines.flat()
      if (pts.length < 3) pts = f.pads.flatMap(p => padOutline(p))
      const h = hull(pts)
      if (h.length < 3) return null
      // Körper aus der Fertigungslage; reicht die Zeichnung über den Platzbedarf hinaus, sind Maße oder Hinweise dabei
      const box = polyBox(h), fab = f.graphics.filter(g => g.layer === `${side}.Fab`).flatMap(g => shapeLines(g.shape)), fh = hull(fab.flat()), fb = fh.length >= 3 ? polyBox(fh) : undefined
      // Bedrahtete Teile (liegender Elko, Drossel mit Luft darunter) stehen auf echten Platinen oft gewollt über Kleinteilen: dort bleibt es beim Hinweis
      const firm = lines.length > 0 && !f.pads.some(p => p.type !== 'smd' && !isPadVia(f, p)) && !f.dnp && !f.noBody && !f.netTie && !isTestPoint(f) && !isFiducial(f) && !COVERS.test(`${f.lib} ${f.value}`) && !!fb && fb[0] >= box[0] - 0.05 && fb[1] >= box[1] - 0.05 && fb[2] <= box[2] + 0.05 && fb[3] <= box[3] + 0.05
      return { pieces: courtyardPieces(lines) ?? [h], box, f, body: firm ? courtyardPieces(fab) ?? [fh] : undefined, pads: f.pads.filter(p => p.num && hasCopper(p)).map(p => hull(padOutline(p))).filter(p => p.length >= 3) }
    })
    const idx = bodies.map((_, i) => i).filter(i => bodies[i]).sort((a, b) => bodies[a]!.box[0] - bodies[b]!.box[0])
    for (let x = 0; x < idx.length; x++) {
      const A = bodies[idx[x]]!
      for (let y = x + 1; y < idx.length; y++) {
        const B = bodies[idx[y]]!
        if (B.box[0] > A.box[2]) break
        if (A.f.side !== B.f.side || B.box[1] > A.box[3] || B.box[3] < A.box[1]) continue
        if (caged(A.f, B.f) || caged(B.f, A.f)) continue
        let depth = 0
        for (const a of A.pieces) for (const b of B.pieces) depth = Math.max(depth, convexOverlap(a, b))
        // Berührt sich nur der Platzbedarf, geht die Bestückung meist noch. Stecken die Körper ineinander oder sitzt ein Körper auf fremden Pads, geht sie nicht
        let real = 0, onPads = 0
        if (depth > DEEP && A.body && B.body) {
          for (const a of A.body) for (const b of B.body) real = Math.max(real, convexOverlap(a, b))
          for (const [body, pads] of [[A.body, B.pads], [B.body, A.pads]]) for (const a of body) for (const b of pads) onPads = Math.max(onPads, convexOverlap(a, b))
        }
        const hit = Math.max(real, onPads) > DEEP
        if (depth > 0.02) out.push({ kind: 'overlap', severity: hit ? 'error' : 'warn', text: hit ? (real >= onPads ? `${fpName(A.f)} und ${fpName(B.f)} stecken ${mm(real, 2)} mm ineinander` : `${fpName(A.f)} und ${fpName(B.f)}: Ein Körper liegt ${mm(onPads, 2)} mm weit auf Pads des anderen Teils`) : `${fpName(A.f)} und ${fpName(B.f)}: Platzbedarf überlappt um ${mm(depth, 2)} mm`, at: { x: (Math.max(A.box[0], B.box[0]) + Math.min(A.box[2], B.box[2])) / 2, y: (Math.max(A.box[1], B.box[1]) + Math.min(A.box[3], B.box[3])) / 2 }, value: -depth, limit: 0, refs: [A.f.ref, B.f.ref] })
      }
    }
  }

  // ---------- Lotpaste: SMD-Pads ohne Schablonenöffnung (je Footprint eine Zeile) ----------
  const bare = new Map<string, ReturnType<typeof padsWithoutPaste>>()
  for (const m of padsWithoutPaste(board)) if (inside[board.footprints.indexOf(m.f)]) { const k = `${m.f.lib}|${m.pads.length}`; bare.set(k, [...(bare.get(k) ?? []), m]) }
  for (const l of bare.values()) {
    const { pads, of, f } = l[0], refs = l.map(m => fpName(m.f))
    out.push({ kind: 'paste', severity: 'warn', at: pads[0].at, refs: l.map(m => m.f.ref),
      text: `${refs.slice(0, 4).join(', ')}${refs.length > 4 ? ` und ${refs.length - 4} weitere` : ''}: ${pads.length === of ? (of === 1 ? 'das SMD-Pad hat' : `alle ${of} SMD-Pads haben`) : `${pads.length} von ${of} SMD-Pads (${pads.slice(0, 5).map(p => p.num || '?').join(', ')}${pads.length > 5 ? ' …' : ''}) ${pads.length === 1 ? 'hat' : 'haben'}`} keine Öffnung in der Lotpasten-Schablone – im Reflow-Ofen fehlt dort das Lot (Footprint ${f.lib || '?'} prüfen).` })
  }

  // ---------- Lötpads unter Lötstopplack: Kupfer ohne Öffnung (je Bauform eine Zeile) ----------
  // Es zählt der Anschluss: Hat ein Pad derselben Nummer eine Öffnung, ist die übrige Fläche nur Kupfer zur Wärmeabfuhr.
  const shut = new Map<string, { f: Footprint; pads: Pad[] }[]>()
  board.footprints.forEach((f, fi) => {
    // Nähvia als Bauteil, einzelne Kupferfläche, Platzhalter ohne Teil: Dort wird nichts angelötet
    if (!inside[fi] || f.dnp || f.noBody || f.netTie || (f.excludeFromBom && f.excludeFromPos) || (f.pads.length === 1 && !isTestPoint(f)) || f.pads.every(p => p.type === 'thru' && Math.max(p.drill?.d ?? 0, p.drill?.w ?? 0) <= PAD_VIA_MAX_DRILL) || /net.?tie|netzbr/i.test(`${f.lib} ${f.value}`)) return
    const cu = f.pads.filter(p => p.num && hasCopper(p) && (p.layers.includes('F.Cu') || p.layers.includes('B.Cu')))
    const open = (p: Pad) => ['F', 'B'].some(s => p.layers.includes(`${s}.Cu`) && (p.layers.includes(`${s}.Mask`)
      || f.pads.some(q => q !== p && q.layers.includes(`${s}.Mask`) && !hasCopper(q) && pointInPoly(p.at.x, p.at.y, padOutline(q)))
      || [...f.graphics, ...board.graphics].some(g => g.layer === `${s}.Mask` && (q => !!q && pointInPoly(p.at.x, p.at.y, q))(shapeSegs(g.shape).poly))))
    const bad: Pad[] = [], groups = new Map<string, Pad[]>()
    for (const p of cu) { const g = groups.get(p.num); if (g) g.push(p); else groups.set(p.num, [p]) }
    for (const g of groups.values()) if (g.some(p => p.net) && !g.some(open)) bad.push(g[0])
    if (bad.length) { const k = `${f.lib}|${bad.length}`; shut.set(k, [...(shut.get(k) ?? []), { f, pads: bad }]) }
  })
  for (const l of shut.values()) {
    const { f, pads } = l[0], refs = l.map(m => fpName(m.f)), n = pads.length
    out.push({ kind: 'mask', severity: l.every(m => isTestPoint(m.f)) ? 'warn' : 'error', at: pads[0].at, refs: l.map(m => m.f.ref),
      text: `${refs.slice(0, 4).join(', ')}${refs.length > 4 ? ` und ${refs.length - 4} weitere` : ''}: Pad ${pads.slice(0, 5).map(p => p.num).join(', ')}${n > 5 ? ' …' : ''} ${n === 1 ? 'hat' : 'haben'} keine Öffnung im Lötstopp – dort liegt Lack auf dem Kupfer, es lässt sich nichts anlöten oder messen (Footprint ${f.lib || '?'} prüfen).` })
  }

  // ---------- Lötstopp und Bestückungsdruck je Seite ----------
  const exp = board.maskExpansion ?? 0.05, allTexts = [...board.texts, ...board.footprints.flatMap((f, fi) => inside[fi] ? f.texts : [])]
  const lost = allTexts.filter(t => board.copperLayers.includes(t.layer) && missingChars(t))
  if (lost.length) out.push({ kind: 'board', severity: 'warn', at: lost[0].at, layer: lost[0].layer, text: `${lost.length === 1 ? 'Ein Text' : lost.length + ' Texte'} auf Kupfer ${lost.length === 1 ? 'enthält' : 'enthalten'} Zeichen, die BoardLab nicht zeichnen kann (${[...new Set(lost.flatMap(t => [...missingChars(t)]))].slice(0, 12).join(' ')}) – geätzt wird dort ein Fragezeichen.` })
  for (const side of ['F', 'B'] as const) {
    const sideName = side === 'F' ? 'oben' : 'unten', maskLayer = `${side}.Mask`, silkLayer = `${side}.SilkS`
    interface Open { poly: Vec2[]; box: readonly [number, number, number, number]; fp: number; pad: Pad }
    const opens: Open[] = []
    board.footprints.forEach((f, fi) => {
      if (!inside[fi]) return
      const mine: Open[] = []
      for (const p of f.pads) {
        if (!p.layers.includes(maskLayer)) continue
        const poly = padOutline(p, maskGrowOf(p, exp))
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
    // fi: Bauteil, zu dem die Linie gehört (−1 = Platine); label: gehört zu seinem Bezeichner
    const lines: { pts: Vec2[]; w: number; fi: number; label?: boolean }[] = []
    let thin = 0, thinAt: Vec2 | undefined, thinMin = Infinity, small = 0, smallAt: Vec2 | undefined, smallMin = Infinity
    const addShape = (s: Shape, fi = -1) => {
      const w = s.w > 0 ? s.w : 0
      // der Rand einer gefüllten Form darf dünn sein
      if (w > 0 && w < fab.silkWidth - EPS && !((s.t === 'circle' || s.t === 'poly') && s.fill)) { thin++; if (w < thinMin) { thinMin = w; thinAt = shapeLines(s)[0]?.[0] } }
      for (const l of shapeLines(s)) lines.push({ pts: l, w, fi })
    }
    const addText = (t: Footprint['texts'][number], fi = -1) => {
      if (!t.text.trim()) return
      const s = textLines(t)
      if (s.some(l => l.w > 0 && l.w < fab.silkWidth - EPS)) { thin++; if (s[0].w < thinMin) { thinMin = s[0].w; thinAt = t.at } }
      if (t.size < fab.silkHeight - EPS) { small++; if (t.size < smallMin) { smallMin = t.size; smallAt = t.at } }
      const label = fi >= 0 && t.text === board.footprints[fi].ref
      for (const l of s) lines.push({ ...l, fi, label })
    }
    for (const g of board.graphics) if (g.layer === silkLayer) addShape(g.shape)
    for (const t of board.texts) if (t.layer === silkLayer) addText(t)
    board.footprints.forEach((f, fi) => {
      if (!inside[fi]) return
      for (const g of f.graphics) if (g.layer === silkLayer) addShape(g.shape, fi)
      for (const t of f.texts) if (t.layer === silkLayer) addText(t, fi)
    })
    const blind = allTexts.filter(t => t.layer === silkLayer).map(t => ({ t, c: missingChars(t) })).filter(x => x.c)
    if (blind.length) out.push({ kind: 'silk', severity: 'warn', at: blind[0].t.at, layer: silkLayer, text: `Bestückungsdruck ${sideName}: ${blind.length === 1 ? 'Ein Text enthält' : blind.length + ' Texte enthalten'} Zeichen, die BoardLab nicht zeichnen kann (${[...new Set(blind.flatMap(x => [...x.c]))].slice(0, 12).join(' ')}) – gedruckt wird dort ein Fragezeichen.` })
    if (thin && thinAt) out.push({ kind: 'silk', severity: 'warn', text: `Bestückungsdruck ${sideName}: ${thin} Linie${thin === 1 ? '' : 'n'}/Schrift${thin === 1 ? '' : 'en'} dünner als ${mm(fab.silkWidth)} mm (dünnste ${mm(thinMin)} mm) – wird unsauber oder fehlt.`, at: thinAt, layer: silkLayer, value: thinMin, limit: fab.silkWidth })
    if (small && smallAt) out.push({ kind: 'silk', severity: 'warn', text: `Bestückungsdruck ${sideName}: ${small} Schrift${small === 1 ? '' : 'en'} niedriger als ${mm(fab.silkHeight)} mm (kleinste ${mm(smallMin)} mm) – schlecht lesbar.`, at: smallAt, layer: silkLayer, value: smallMin, limit: fab.silkHeight })
    if (opens.length && lines.length) {
      const cell = 2, cells = new Map<number, number[]>()
      const key = (cx: number, cy: number) => (cx + 20000) * 65536 + (cy + 20000)
      const reach = fab.silkToPad + 0.2
      opens.forEach((o, i) => { for (let cx = Math.floor((o.box[0] - reach) / cell); cx <= Math.floor((o.box[2] + reach) / cell); cx++) for (let cy = Math.floor((o.box[1] - reach) / cell); cy <= Math.floor((o.box[3] + reach) / cell); cy++) { const k = key(cx, cy), a = cells.get(k); if (a) a.push(i); else cells.set(k, [i]) } })
      const hit = new Map<number, { on: Set<number>; near: Set<number>; worst: number; at: Vec2; /** nicht nur die eigene Zeichnung */ other: boolean; labels: Set<string> }>()
      for (const l of lines) for (let k = 1; k < l.pts.length; k++) {
        const a = l.pts[k - 1], b = l.pts[k], seen = new Set<number>()
        for (let cx = Math.floor(Math.min(a.x, b.x) / cell); cx <= Math.floor(Math.max(a.x, b.x) / cell); cx++) for (let cy = Math.floor(Math.min(a.y, b.y) / cell); cy <= Math.floor(Math.max(a.y, b.y) / cell); cy++) for (const i of cells.get(key(cx, cy)) ?? []) {
          if (seen.has(i)) continue
          seen.add(i)
          const o = opens[i], r = l.w / 2 + fab.silkToPad
          if (Math.min(a.x, b.x) - r > o.box[2] || Math.max(a.x, b.x) + r < o.box[0] || Math.min(a.y, b.y) - r > o.box[3] || Math.max(a.y, b.y) + r < o.box[1]) continue
          const s = segPoly(a, b, o.poly), gap = s.d - l.w / 2
          if (gap >= fab.silkToPad - EPS) continue
          let h = hit.get(o.fp); if (!h) hit.set(o.fp, h = { on: new Set(), near: new Set(), worst: Infinity, at: s.p, other: false, labels: new Set() })
          if (l.fi !== o.fp || l.label) h.other = true
          if (l.label) h.labels.add(board.footprints[l.fi].ref)
          if (gap <= 0) h.on.add(i); else h.near.add(i)
          if (gap < h.worst) { h.worst = gap; h.at = s.p }
        }
      }
      // Zeichnungen aus der Bauteilbibliothek, die über die eigenen Pads reichen: Bei EasyEDA betrifft das fast jedes Teil, am Entwurf
      // ist nichts zu ändern. Eine Zeile je Seite, sonst gehen Bezeichner und andere Aufdrucke auf Pads darin unter
      const drawn = [...hit].filter(([, h]) => !h.other)
      if (drawn.length > 3) {
        drawn.sort((a, b) => a[1].worst - b[1].worst)
        const on = drawn.filter(([, h]) => h.on.size).length, refs = drawn.map(([fi]) => fpName(board.footprints[fi])), h = drawn[0][1]
        out.push({
          kind: 'silk', severity: 'warn', at: h.at, layer: silkLayer, value: h.worst, limit: fab.silkToPad, refs: drawn.map(([fi]) => board.footprints[fi].ref),
          text: `Bestückungsdruck ${sideName}: Bei ${drawn.length} Bauteilen reicht die Zeichnung aus der Bibliothek bis an ihre eigenen Pads, näher als ${mm(fab.silkToPad)} mm${on ? `, bei ${on} davon liegt sie darauf` : ''} (${refs.slice(0, 8).join(', ')}${refs.length > 8 ? ` und ${refs.length - 8} weitere` : ''}). Der Fertiger schneidet den Druck dort weg.`
        })
        for (const [fi] of drawn) hit.delete(fi)
      }
      for (const [fi, h] of hit) {
        const f = board.footprints[fi], on = h.on.size, near = [...h.near].filter(i => !h.on.has(i)).length
        out.push({
          kind: 'silk', severity: 'warn', at: h.at, layer: silkLayer, value: h.worst, limit: fab.silkToPad, refs: [f.ref], ...(h.labels.size ? { labels: [...h.labels] } : {}),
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
        kind: 'length', severity: 'warn', at: netSpot(board, (p.p.length < p.n.length ? p.p : p.n).net), value: p.skew, limit: skewLimit(p.pair),
        text: `Differenzpaar ${p.pair.name}: ${p.p.name} ${mm(p.p.length, 2)} mm, ${p.n.name} ${mm(p.n.length, 2)} mm – Unterschied ${mm(p.skew, 2)} mm, ${p.pair.skew === undefined ? 'Richtwert' : 'erlaubt'} ${mm(skewLimit(p.pair), 2)} mm.`
      })
      if (!p.missing && p.p && p.n && p.p.state !== 'open' && p.n.state !== 'open') {
        const g = pairGap(board, p.pair, p.p.net, p.n.net), w = g.worst, wrong = gapWrong(board, p.pair, g)
        if (wrong && g.apartAt && tooFar(board, p.pair, g)) out.push({ kind: 'length', severity: 'warn', at: g.apartAt.at, layer: g.apartAt.layer, value: g.apart, text: `Differenzpaar ${p.pair.name}: Die beiden Bahnen laufen auf ${mm(g.apart, 1)} von ${mm(g.free, 1)} mm nicht nebeneinander. Dort gibt es keine gemeinsame Impedanz.` })
        else if (wrong && w) out.push({ kind: 'length', severity: 'warn', at: w.at, layer: w.layer, value: w.gap, limit: p.pair.gap,
          text: `Differenzpaar ${p.pair.name}: Der Spalt weicht auf ${mm(g.off, 1)} mm vom eingetragenen Wert ab, am längsten mit ${mm(w.gap, 2)} statt ${mm(p.pair.gap, 2)} mm. Ob die Impedanz trotzdem passt, zeigt der Reiter „Elektrik".` })
      }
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
  const wide = board.footprints.flatMap((f, fi) => f.pads.filter(p => hasCopper(p) && (p.clearance ?? 0) > rule(p.net).clearance + EPS).map(p => ({ f, fi, p })))
  // Viele Dateien geben jedem Pad einen eigenen Abstand: Kupfer über Raster suchen statt alles mit allem zu vergleichen
  const around = wide.length ? (() => {
    type Box = readonly [number, number, number, number]
    const grid = (l: Box[]) => new SegGrid(l.map(b => b[0]), l.map(b => b[1]), l.map(b => b[2]), l.map(b => b[3]), 0), up = (a: number, b: number) => a - b
    const segs = board.tracks.flatMap(t => { const q = t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]; return q.slice(1).map((b, i) => ({ t, a: q[i], b })) })
    const pads = board.footprints.flatMap((f, fi) => f.pads.filter(hasCopper).map(q => { const poly = padOutline(q); return { fi, q, poly, box: polyBox(poly) } })).filter(x => x.poly.length > 2)
    const fills = board.zones.flatMap(z => z.polys.flatMap((outer, i) => outer.length < 3 ? [] : [{ z, outer, holes: z.holes?.[i] ?? [], box: polyBox(outer) }]))
    const rims = fills.flatMap(k => [k.outer, ...k.holes].flatMap(l => l.map((w, a) => ({ z: k.z, u: l[(a || l.length) - 1], w }))))
    const box2 = (a: Vec2, b: Vec2, h: number): Box => [Math.min(a.x, b.x) - h, Math.min(a.y, b.y) - h, Math.max(a.x, b.x) + h, Math.max(a.y, b.y) + h]
    const g = [grid(segs.map(s => box2(s.a, s.b, s.t.w / 2))), grid(board.vias.map(v => box2(v.at, v.at, v.d / 2))), grid(pads.map(x => x.box)), grid(rims.map(r => box2(r.u, r.w, 0)))]
    const pick = (k: number, b: Box) => g[k].near(...b).slice().sort(up)
    return { segs: (b: Box) => pick(0, b).map(i => segs[i]), vias: (b: Box) => pick(1, b).map(i => board.vias[i]), pads: (b: Box) => pick(2, b).map(i => pads[i]), rims: (b: Box) => pick(3, b).map(i => rims[i]), fills }
  })() : undefined
  for (const { f, fi, p } of wide) {
    const need = p.clearance ?? 0
    const lay = p.type === 'thru' ? board.copperLayers : p.layers.filter(l => board.copperLayers.includes(l))
    if (!lay.length) continue
    const P = padOutline(p), [x0, y0, x1, y1] = polyBox(P)
    const near = (bx0: number, by0: number, bx1: number, by1: number) => bx1 >= x0 - need && bx0 <= x1 + need && by1 >= y0 - need && by0 <= y1 + need
    const other = (n: number) => !p.net || n !== p.net, zone = [x0 - need, y0 - need, x1 + need, y1 + need] as const
    // Gegossene Flächen nähern Kreise mit Vielecken an, das braucht eine Reserve; Bahnen, Vias und Pads sind genau
    let best = Infinity, at = p.at, spare = 0.002
    const take = (d: number, q: Vec2, s = 0.002) => { if (d + s < best + spare) { best = d; at = q; spare = s } }
    for (const { t, a, b } of around!.segs(zone)) {
      const h = t.w / 2
      if (!other(t.net) || !lay.includes(t.layer) || !near(Math.min(a.x, b.x) - h, Math.min(a.y, b.y) - h, Math.max(a.x, b.x) + h, Math.max(a.y, b.y) + h)) continue
      const r = segPoly(a, b, P); take(Math.max(0, r.d - h), r.p)
    }
    for (const v of around!.vias(zone)) {
      if (!other(v.net) || !lay.some(l => viaOn(v, l, board)) || !near(v.at.x - v.d / 2, v.at.y - v.d / 2, v.at.x + v.d / 2, v.at.y + v.d / 2)) continue
      const r = segPoly(v.at, v.at, P); take(Math.max(0, r.d - v.d / 2), r.p)
    }
    for (const { fi: gi, q, poly: Q, box } of around!.pads(zone)) {
      if (gi === fi || !other(q.net) || !(q.type === 'thru' || q.layers.some(l => lay.includes(l))) || !near(...box)) continue
      const r = polyPoly(P, Q); take(r.d, r.p)
    }
    // Kupferflächen: liegt das Pad in fremdem Kupfer, ist der Abstand 0; sonst zählt der Rand (außen und Aussparungen)
    for (const { z, u, w } of around!.rims(zone)) {
      if (!other(z.net) || !lay.includes(z.layer) || !near(Math.min(u.x, w.x), Math.min(u.y, w.y), Math.max(u.x, w.x), Math.max(u.y, w.y))) continue
      for (let k = 0, m = P.length - 1; k < P.length; m = k++) { const r = segSeg(u, w, P[m], P[k]); take(r.d, r.p, 0.02) }
    }
    // Punkt-in-Fläche ist teuer (tausende Ecken): nur, wenn das Ergebnis noch nicht 0 ist
    if (best > 0) for (const k of around!.fills) if (other(k.z.net) && lay.includes(k.z.layer) && p.at.x >= k.box[0] && p.at.x <= k.box[2] && p.at.y >= k.box[1] && p.at.y <= k.box[3]
      && pointInPoly(p.at.x, p.at.y, k.outer) && !k.holes.some(h => pointInPoly(p.at.x, p.at.y, h))) { take(0, p.at); break }
    if (best >= need - spare || best < rule(p.net).clearance - EPS) continue
    // Ersetzt der Wert am Pad die Netzregel, ist er selbst die Regel; sonst ist er ein zusätzlicher Wunsch
    out.push({
      kind: 'clearance', severity: p.clearanceOnly ? 'error' : 'warn', at, layer: lay[0], value: best, limit: need, refs: [f.ref], ...(isFiducial(f) ? {} : { electric: true }),
      text: isFiducial(f)
        ? `Passermarke ${fpName(f)}: Kupfer ${mm(best, 2)} mm daneben, frei bleiben sollten ${mm(need, 2)} mm`
        : `${fpName(f)} Pad ${p.num || '?'}: Kupfer ${mm(best, 2)} mm daneben, eigener Abstand ${mm(need, 2)} mm`
    })
  }

  // Sperrbereiche: was auf der gesperrten Lage verboten ist (Leiterbahnen, Vias, Pads, Flächen, Bauteile)
  for (const k of board.pourCutouts ?? []) {
    if (k.poly.length < 3) continue
    const onL = (l: string) => k.layer === '*' || k.layer === l
    const where = k.layer === '*' ? '' : ` (${k.layer})`
    if (isBanned(k, 'track')) for (const t of board.tracks) if (onL(t.layer) && t.layer.endsWith('.Cu')) {
      const pts = t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]
      let r = { d: Infinity, p: t.a }
      for (let i = 1; i < pts.length; i++) { const s = segPoly(pts[i - 1], pts[i], k.poly); if (s.d < r.d) r = s }
      if (r.d < t.w / 2 - EPS) out.push({ kind: 'keepout', severity: 'error', text: `Leiterbahn ${netName(t.net)} im Sperrbereich${where}`, at: r.p, layer: t.layer })
    }
    // Ohne Vorgabe kann es eine eingelesene Füllung sein oder gezeichnetes Kupfer (Antenne), das dort liegen darf: nachfragen. Teardrops gehören zur Bahn.
    if (isBanned(k, 'pour')) for (const z of board.zones) if (onL(z.layer) && z.filled && !z.tear && fillInside(z, k.poly) > 0.001) out.push(z.pour !== undefined
      ? { kind: 'keepout', severity: 'error', text: `Kupferfläche ${netName(z.net)} im Sperrbereich${where} – Flächen neu füllen`, at: k.poly[0], layer: z.layer }
      : { kind: 'keepout', severity: 'warn', text: `Kupferform ${netName(z.net)} liegt im Sperrbereich für Flächen${where}. Gezeichnetes Kupfer (z. B. eine Antenne) darf dort liegen, eine Kupferfläche nicht – neu füllen lässt sie sich ohne Vorgabe nicht, also in der Quelldatei prüfen.`, at: k.poly[0], layer: z.layer })
    if (isBanned(k, 'part')) {
      const side = k.layer === '*' ? null : k.layer === 'F.Cu' ? 'top' : k.layer === 'B.Cu' ? 'bottom' : ''
      // Kleines Feld um ein Befestigungsloch (Platz für den Schraubenkopf): Es hält Bauteile vom Loch fern, nicht das Loch selbst
      const [kx0, ky0, kx1, ky1] = polyBox(k.poly), screw = (f: Footprint) => f.pads.every(p => p.type === 'np_thru' && pointInPoly(p.at.x, p.at.y, k.poly) && Math.max(kx1 - kx0, ky1 - ky0) <= 4 * (p.drill?.d ?? p.size.x))
      if (side !== '') board.footprints.forEach((f, fi) => {
        if (!inside[fi] || !f.pads.length || (side && f.side !== side) || (k.part && k.part === f.ref) || screw(f)) return // das eigene Feld eines Moduls gilt nicht für es selbst
        const lines = f.graphics.filter(g => g.layer === `${f.side === 'top' ? 'F' : 'B'}.CrtYd`).flatMap(g => shapeLines(g.shape)), all = lines.flat()
        const h = hull(all.length >= 3 ? all : f.pads.flatMap(p => padOutline(p)))
        if (h.length < 3) return
        // Hof in Teilstücken: Bei einem T-förmigen Hof (Funkmodul mit Antennenfeld) zählt nur seine wirkliche Fläche
        // ganz im Hof liegt der Bereich auch dann, wenn seine Ränder weit vom Hofrand weg sind
        if ((courtyardPieces(lines) ?? [h]).some(q => k.poly.every(p => pointInPoly(p.x, p.y, q)) || (polyPoly(q, k.poly).d < EPS && convexOverlap(q, hull(k.poly)) > 0.02))) out.push({ kind: 'keepout', severity: 'error', text: `${fpName(f)} steht im Sperrbereich für Bauteile${where}`, at: f.at, refs: [f.ref] })
      })
    }
    if (isBanned(k, 'via')) for (const v of board.vias) { if (k.layer !== '*' && !viaOn(v, k.layer, board)) continue; const r = segPoly(v.at, v.at, k.poly); if (r.d < v.d / 2 - EPS) out.push({ kind: 'keepout', severity: 'error', text: `Via ${netName(v.net)} im Sperrbereich${where}`, at: v.at }) }
    if (isBanned(k, 'pad')) for (const f of board.footprints) for (const p of f.pads) {
      if (!hasCopper(p) || !p.layers.some(l => l.endsWith('.Cu') && onL(l))) continue
      const poly = padOutline(p)
      const r = polyPoly(poly, k.poly)
      if (r.d < EPS || pointInPoly(k.poly[0].x, k.poly[0].y, poly)) out.push({ kind: 'keepout', severity: 'error', text: `${fpName(f)} Pad ${p.num || '?'} im Sperrbereich${where}`, at: p.at, refs: [f.ref] })
    }
  }

  const rank = new Map(DRC_ORDER.map((k, i) => [k, i]))
  out.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1) || rank.get(a.kind)! - rank.get(b.kind)! || (a.value ?? 0) - (b.value ?? 0))
  // Freigegebene Warnungen herausnehmen (Fehler bleiben immer offen)
  const { open, waived } = splitWaived(out, board.waivers, drcWaivable)
  const errors = open.filter(v => v.severity === 'error').length
  return { violations: open, ...(notes.length ? { notes } : {}), airwires, openNets: new Set(airwires.map(a => a.net)).size, waived, errors, warnings: open.length - errors, rules, fab, ms: Date.now() - t0 }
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

export { MAINS_LIMITS, mainsChecks } from './safety/mains'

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
      // Ketten schmaler Stücke ab der Padmitte, auch Abzweige, bis die Länge erreicht ist: kürzester Weg zu jedem Endpunkt.
      // Alle Pfade einzeln abzulaufen wächst bei vielen Stücken an einer Stelle ins Unermessliche
      const open: { at: Vec2; len: number }[] = [{ at: p.at, len: 0 }], done: Vec2[] = []
      while (open.length) {
        let k = 0
        for (let q = 1; q < open.length; q++) if (open[q].len < open[k].len) k = q
        const { at, len } = open.splice(k, 1)[0]
        if (done.some(q => same(q, at))) continue
        done.push(at)
        for (const n of mine) {
          const a = same(n.t.a, at); if (!a && !same(n.t.b, at)) continue
          const q = n.t.m ? arcPoints(n.t.a, n.t.m, n.t.b, 0.05) : [n.t.a, n.t.b], d = q.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - q[i].x, p.y - q[i].y), 0)
          if (len + d > lim) continue
          out.add(n.i); open.push({ at: a ? n.t.b : n.t.a, len: len + d })
        }
      }
    }
  }
  return out
}
