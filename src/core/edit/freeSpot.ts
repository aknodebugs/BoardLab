// Freie Stelle für ein rundes Pad (Prüfpunkt, Passermarke) finden. Alles, was den Platz einschränkt, wird einmal
// vorberechnet: Kupfer anderer Netze über die Sperrkarte der Wegsuche, Bauteile, Druck, Kanten und Sperrbereiche
// in einem groben Eimer-Raster. Jede Punktabfrage schaut danach nur noch in die Umgebung.
import { isBanned, maskGrowOf, type Board, type Footprint, type Shape, type Side, type Vec2 } from '../model'
import { arcPoints, circlePoints, distToLoop, distToSegment, padOutline, pointInPoly } from '../geom'
import { limitsOf, netRules, rulesOf } from '../rules'
import { textLines } from '../export/strokeFont'
import { buildRouteGrid, type RouteGrid } from './pathfind'

export interface SpotOptions {
  side: Side
  /** Kupferlage des Pads */
  layer: string
  /** Kupfer-Radius des Pads */
  r: number
  /** Netz des Pads (0 = ohne Netz) */
  net: number
  /** eigener Mindestabstand zu fremdem Kupfer; zählt, wenn er größer als die Netzregel ist */
  clearance?: number
  /** kleinster Abstand der Mitte zu Außenkante und Ausschnitten */
  edge: number
  /** Radius des eigenen Courtyards: so weit bleiben andere Bauteile weg */
  courtyard: number
  /** Radius der eigenen Lötstopp-Öffnung: fremder Bestückungsdruck bleibt davon weg */
  mask: number
  /** Außenradius des eigenen Bestückungsdrucks: bleibt von fremden Lötstopp-Öffnungen weg */
  silk?: number
  /** Größe der Sperrkarte (Laufzeit gegen Genauigkeit) */
  maxCells?: number
}
export interface SpotChecker {
  /** Warum der Punkt nicht geht ('' = frei) */
  why(p: Vec2): string
  ok(p: Vec2): boolean
  /** Anteil freier Punkte auf einem Kreis mit Radius R um p (1 = ringsum frei) */
  free(p: Vec2, R: number, n?: number): number
  grid: RouteGrid
}

/** Grobes Raster aus Eimern: jedes Element liegt in allen Zellen, die sein Rechteck berührt. */
class Buckets {
  private m = new Map<number, number[]>()
  constructor(private cell = 2) {}
  private key = (cx: number, cy: number) => (cx + 30000) * 65536 + (cy + 30000)
  add(i: number, x0: number, y0: number, x1: number, y1: number) {
    const c = this.cell
    for (let cx = Math.floor(x0 / c); cx <= Math.floor(x1 / c); cx++) for (let cy = Math.floor(y0 / c); cy <= Math.floor(y1 / c); cy++) {
      const k = this.key(cx, cy), a = this.m.get(k)
      if (a) a.push(i); else this.m.set(k, [i])
    }
  }
  near(p: Vec2, reach: number): Set<number> {
    const c = this.cell, out = new Set<number>()
    for (let cx = Math.floor((p.x - reach) / c); cx <= Math.floor((p.x + reach) / c); cx++) for (let cy = Math.floor((p.y - reach) / c); cy <= Math.floor((p.y + reach) / c); cy++) for (const i of this.m.get(this.key(cx, cy)) ?? []) out.add(i)
    return out
  }
}

const boxOf = (pts: Vec2[]) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const q of pts) { if (q.x < x0) x0 = q.x; if (q.x > x1) x1 = q.x; if (q.y < y0) y0 = q.y; if (q.y > y1) y1 = q.y } return [x0, y0, x1, y1] as const }
/** Abstand eines Punkts zu einem Vieleck (0, wenn er darin liegt). */
const distPoly = (p: Vec2, poly: Vec2[]) => pointInPoly(p.x, p.y, poly) ? 0 : distToLoop(p, poly)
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
function shapePts(s: Shape): Vec2[][] {
  if (s.t === 'line') return [[s.a, s.b]]
  if (s.t === 'arc') return [arcPoints(s.a, s.m, s.b, 0.2)]
  if (s.t === 'circle') { const c = circlePoints(s.c, s.r); return [[...c, c[0]]] }
  return s.pts.length ? [[...s.pts, s.pts[0]]] : []
}
const isHole = (f: Footprint) => /MountingHole/i.test(f.lib)
const who = (f: Footprint) => isHole(f) ? 'Befestigungsloch' : `Bauteil ${f.ref || f.value || '?'}`

export function spotChecker(board: Board, o: SpotOptions): SpotChecker {
  const rules = rulesOf(board), fab = limitsOf(rules, board), nr = netRules(board, rules)
  const own = o.clearance ?? 0, netClr = nr[o.net]?.clearance ?? rules.clearance
  const clr = Math.max(own, netClr)
  // Sperrkarte: Mitte einer „Bahn" mit Pad-Durchmesser; eigener größerer Abstand macht sie breiter
  const grid = buildRouteGrid(board, o.net, 2 * (o.r + Math.max(0, own - netClr)), undefined, o.maxCells ?? 6e5)
  const gl = grid.blocked[grid.layers.indexOf(o.layer)]
  const sideL = o.side === 'top' ? 'F.' : 'B.'
  const exp = board.maskExpansion ?? 0.05

  // Bauteile: Courtyard-Hülle (sonst Hülle der Pads) auf dieser Seite; Befestigungslöcher auf beiden Seiten
  const bodies: { h: Vec2[]; f: Footprint }[] = [], bodyB = new Buckets(4)
  for (const f of board.footprints) {
    if (f.side !== o.side && !isHole(f)) continue
    let pts = f.graphics.filter(g => /\.CrtYd$/.test(g.layer) && (g.layer.startsWith(sideL) || isHole(f))).flatMap(g => shapePts(g.shape).flat())
    if (pts.length < 3) pts = f.pads.flatMap(p => padOutline(p))
    const h = hull(pts)
    if (h.length < 3) continue
    const [x0, y0, x1, y1] = boxOf(h)
    bodyB.add(bodies.length, x0, y0, x1, y1); bodies.push({ h, f })
  }
  // eigene Pads und Vias (fremde stehen schon in der Sperrkarte); Lötstopp-Öffnungen aller Pads dieser Seite
  const ownPads: Vec2[][] = [], ownB = new Buckets(2), masks: Vec2[][] = [], maskB = new Buckets(2)
  for (const f of board.footprints) for (const p of f.pads) {
    if (p.type !== 'np_thru' && o.net && p.net === o.net && (p.type === 'thru' || p.layers.includes(o.layer))) {
      const poly = padOutline(p), [x0, y0, x1, y1] = boxOf(poly)
      ownB.add(ownPads.length, x0, y0, x1, y1); ownPads.push(poly)
    }
    if (o.silk && p.layers.includes(sideL + 'Mask')) {
      const poly = padOutline(p, maskGrowOf(p, exp)), [x0, y0, x1, y1] = boxOf(poly)
      maskB.add(masks.length, x0, y0, x1, y1); masks.push(poly)
    }
  }
  const ownVias = o.net ? board.vias.filter(v => v.net === o.net) : []
  // Bestückungsdruck dieser Seite als Strecken
  const silk: { a: Vec2; b: Vec2; w: number }[] = [], silkB = new Buckets(2)
  const addLine = (pts: Vec2[], w: number) => { for (let k = 1; k < pts.length; k++) { const a = pts[k - 1], b = pts[k]; silkB.add(silk.length, Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)); silk.push({ a, b, w }) } }
  const silkLayer = sideL + 'SilkS'
  const addShape = (s: Shape) => { for (const l of shapePts(s)) addLine(l, s.w > 0 ? s.w : 0.12) }
  const addText = (t: Footprint['texts'][number]) => { if (t.text.trim()) for (const l of textLines(t)) addLine(l.pts, l.w) }
  for (const g of board.graphics) if (g.layer === silkLayer) addShape(g.shape)
  for (const t of board.texts) if (t.layer === silkLayer) addText(t)
  for (const f of board.footprints) { for (const g of f.graphics) if (g.layer === silkLayer) addShape(g.shape); for (const t of f.texts) if (t.layer === silkLayer) addText(t) }
  // Sperrbereiche auf dieser Lage
  const keep = (board.pourCutouts ?? []).filter(k => (isBanned(k, 'pad') || isBanned(k, 'track')) && k.poly.length >= 3 && (k.layer === '*' || k.layer === o.layer)).map(k => k.poly)
  // für Bauteile gesperrt: dort zählt der ganze Hof, nicht nur das Pad
  const noPart = (board.pourCutouts ?? []).filter(k => isBanned(k, 'part') && k.poly.length >= 3 && (k.layer === '*' || k.layer === o.layer)).map(k => k.poly)
  const outer = board.outline[0], cuts = board.outline.slice(1)

  const why = (p: Vec2): string => {
    if (outer && outer.length >= 3 && !pointInPoly(p.x, p.y, outer)) return 'außerhalb der Platine'
    if (cuts.some(c => c.length >= 3 && pointInPoly(p.x, p.y, c))) return 'außerhalb der Platine'
    // Sperrkarte: fremdes Kupfer mit Regelabstand, Kantenabstand der Regeln
    const ix = Math.floor((p.x - grid.x0) / grid.pitch), iy = Math.floor((p.y - grid.y0) / grid.pitch)
    if (!gl || ix < 0 || iy < 0 || ix >= grid.nx || iy >= grid.ny) return 'außerhalb der Platine'
    const blockedHere = !!gl[iy * grid.nx + ix]
    if (board.outline.some(l => l.length >= 2 && distToLoop(p, l) < o.edge)) return 'Kante'
    for (const k of keep) if (distPoly(p, k) < o.r + clr) return 'Sperrbereich'
    for (const k of noPart) if (distPoly(p, k) < o.courtyard) return 'Sperrbereich'
    for (const i of bodyB.near(p, o.courtyard)) if (distPoly(p, bodies[i].h) < o.courtyard - 0.01) return who(bodies[i].f)
    if (blockedHere) return 'Kupfer'
    for (const i of ownB.near(p, o.r + clr)) if (distPoly(p, ownPads[i]) < o.r + clr) return 'Pad'
    for (const v of ownVias) if (Math.hypot(v.at.x - p.x, v.at.y - p.y) < o.r + v.d / 2 + clr) return 'Via'
    const reach = o.mask + fab.silkToPad
    for (const i of silkB.near(p, reach + 0.3)) { const s = silk[i]; if (distToSegment(p, s.a, s.b) - s.w / 2 < reach) return 'Druck' }
    if (o.silk) for (const i of maskB.near(p, o.silk + fab.silkToPad)) if (distPoly(p, masks[i]) < o.silk + fab.silkToPad) return 'Pad'
    return ''
  }
  const ok = (p: Vec2) => !why(p)
  const free = (p: Vec2, R: number, n = 16) => {
    let k = 0
    for (let i = 0; i < n; i++) { const a = 2 * Math.PI * i / n; if (ok({ x: p.x + R * Math.cos(a), y: p.y + R * Math.sin(a) })) k++ }
    return k / n
  }
  return { why, ok, free, grid }
}
