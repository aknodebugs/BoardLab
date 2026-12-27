// Kupferflächen neu füllen: aus Umriss und Regeln jeder Fläche (Board.pours) wird die Füllung (Board.zones) berechnet.
// Ablauf je Fläche: Umriss auf die Platine beschneiden → eigene Pads freistellen und über Stege anschließen (Wärmefallen)
// → fremdes Kupfer samt Abstand ausstanzen → zu schmale Stege entfernen → Inseln ohne Anschluss ans eigene Netz entfernen.
import { apart, apartNets } from './route/apart'
import { CL } from '../clip'
import { isBanned, isPin, viaOn, type Board, type Footprint, type Pad, type Pour, type Shape, type Vec2, type Zone } from '../model'
import { add, arcPoints, arcSteps, circlePoints, circleSteps, drillOutline, padOutline, pointInPoly, rotate } from '../geom'
import { restoreRings } from './barrels'
import { crossClearance, limitsOf, netRules, padClearance, pairClearance, rulesOf } from '../rules'
import { textStrokes } from '../export/strokeFont'
import { widestPath } from '../calc/widest'

type Pt = { X: number; Y: number }
type Path = Pt[]
/* eslint-disable @typescript-eslint/no-explicit-any */
const S = 1e4 // 1 Einheit = 0,1 µm

const toP = (pts: Vec2[]): Path => { const p = pts.map(q => ({ X: Math.round(q.x * S), Y: Math.round(q.y * S) })); if (!CL.Clipper.Orientation(p)) p.reverse(); return p }
const fromP = (p: Path): Vec2[] => p.map(q => ({ x: q.X / S, y: q.Y / S }))
/** Abweichung der Rundungen vom Kreis; bleibt unter der Reserve von 0,004 mm, mit der die Abstände gerechnet werden */
const ROUND = 0.003
const circle = (c: Vec2, r: number) => circlePoints(c, r, circleSteps(r, ROUND))
function capsule(a: Vec2, b: Vec2, r: number): Vec2[] {
  if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) return circle(a, r)
  const ang = Math.atan2(b.y - a.y, b.x - a.x), n = Math.max(6, arcSteps(r, Math.PI, ROUND)), pts: Vec2[] = []
  for (let i = 0; i <= n; i++) { const t = ang + Math.PI / 2 + Math.PI * i / n; pts.push({ x: a.x + r * Math.cos(t), y: a.y + r * Math.sin(t) }) }
  for (let i = 0; i <= n; i++) { const t = ang - Math.PI / 2 + Math.PI * i / n; pts.push({ x: b.x + r * Math.cos(t), y: b.y + r * Math.sin(t) }) }
  return pts
}
function bool(type: 'union' | 'diff' | 'inter', subj: Path[], clip: Path[] = []): Path[] {
  if (type === 'diff' && !clip.length) return subj
  const c = new CL.Clipper()
  c.AddPaths(subj, CL.PolyType.ptSubject, true)
  if (clip.length) c.AddPaths(clip, CL.PolyType.ptClip, true)
  const out = new CL.Paths()
  c.Execute(type === 'union' ? CL.ClipType.ctUnion : type === 'diff' ? CL.ClipType.ctDifference : CL.ClipType.ctIntersection, out, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero)
  return out
}
function offset(paths: Path[], d: number): Path[] {
  if (!paths.length || Math.abs(d) < 1e-6) return paths
  const co = new CL.ClipperOffset(2, ROUND * S)
  co.AddPaths(paths, CL.JoinType.jtRound, CL.EndType.etClosedPolygon)
  const out = new CL.Paths()
  co.Execute(out, d * S)
  return out
}
/**
 * Viele Hindernisse vorab feldweise vereinigen: Der Aufwand steigt mit der Zahl der Ecken mal der Zahl gleichzeitig offener
 * Kanten – in kleinen Feldern sind das wenige, und danach bleiben nur die Ecken, die wirklich am Rand liegen.
 * Nur für einzelne Vielecke ohne Löcher: Ein Loch, das von seiner Außenkontur getrennt würde, gälte als gefüllt.
 */
function merged(paths: Path[]): Path[] {
  if (paths.length < 300) return paths
  const boxes = paths.map(boxOf), x0 = Math.min(...boxes.map(b => b[0])), x1 = Math.max(...boxes.map(b => b[2])), y0 = Math.min(...boxes.map(b => b[1])), y1 = Math.max(...boxes.map(b => b[3]))
  const side = Math.max(1, Math.sqrt((x1 - x0) * (y1 - y0) / (paths.length / 60))), cells = new Map<string, Path[]>()
  paths.forEach((p, i) => { const b = boxes[i], k = Math.floor((b[0] + b[2]) / 2 / side) + ':' + Math.floor((b[1] + b[3]) / 2 / side), l = cells.get(k); if (l) l.push(p); else cells.set(k, [p]) })
  return [...cells.values()].flatMap(l => l.length > 1 ? bool('union', l) : l)
}
const area = (paths: Path[]) => paths.reduce((s, p) => s + CL.Clipper.Area(p), 0) / (S * S)

/**
 * Pad-Umriss mit Abstand rundum. Ein rechteckiges Pad bekommt runde Ecken: Mit spitzen läge die Fläche dort bis zu 41 %
 * weiter weg als verlangt, und schmale Streifen zwischen zwei Pads gingen verloren.
 */
const padRoom = (p: Pad, c: number): Path => toP(padOutline(p.shape === 'rect' && !p.poly && c > 0 ? { ...p, shape: 'roundrect', rratio: 0 } : p, c))

/** Kupfer einer Grafik, um grow aufgeweitet. Gefüllte Vielecke kommen roh zurück und werden vom Aufrufer aufgeweitet. */
function shapeCopper(s: Shape, grow: number, out: Path[], raw: Path[]) {
  const r = s.w / 2 + grow
  const line = (pts: Vec2[], closed = false) => { for (let i = closed ? 0 : 1; i < pts.length; i++) out.push(toP(capsule(pts[(i + pts.length - 1) % pts.length], pts[i], r))) }
  if (s.t === 'line') line([s.a, s.b])
  else if (s.t === 'arc') line(arcPoints(s.a, s.m, s.b, 0.15))
  else if (s.t === 'circle') { if (s.fill) out.push(toP(circle(s.c, s.r + r))); else line(circlePoints(s.c, s.r), true) }
  else if (s.fill) raw.push(toP(s.pts)); else line(s.pts, true)
}

/** So viel darf ein Steg insgesamt breiter sein als das Pad, damit er die Mindestbreite der Fläche erreicht (Richtwert) */
const SPOKE_OVER = 0.05
/**
 * Stege einer Wärmefalle: vier Rechtecke von der Pad-Mitte nach außen, entlang der Pad-Achsen. Ein Steg ist nie breiter als das
 * Pad – außer das Pad liegt knapp unter der Mindestbreite der Fläche (`least`): So schmal nähme das Ausdünnen den Steg wieder weg.
 */
function spokes(p: Pad, gap: number, width: number, least = 0): Vec2[][] {
  const out: Vec2[][] = []
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const len = (dx ? p.size.x : p.size.y) / 2 + gap + width, side = dx ? p.size.y : p.size.x, w = Math.min(width, side < least && side + SPOKE_OVER >= least ? least : side) / 2
    const local = dx ? [{ x: 0, y: -w }, { x: dx * len, y: -w }, { x: dx * len, y: w }, { x: 0, y: w }] : [{ x: -w, y: 0 }, { x: w, y: 0 }, { x: w, y: dy * len }, { x: -w, y: dy * len }]
    out.push(local.map(q => add(rotate(q, p.rot), p.at)))
  }
  return out
}

/** reused: so viele Flächen kamen unverändert aus dem Speicher */
export interface RefillResult { board: Board; pours: number; islandsRemoved: number; reused: number; ms: number }

/**
 * Fingerabdruck der Eingaben einer Fläche: alle Pfade Punkt für Punkt (ganzzahlig, wie Clipper sie bekommt) und die
 * Zahlen, von denen das Ergebnis abhängt. Gleicher Abdruck → gleiche Füllung – so muss beim Bearbeiten nur die Fläche neu
 * gerechnet werden, an deren Umgebung sich etwas geändert hat (eine Bahn oben lässt die Flächen der anderen Lagen stehen).
 */
class Print {
  i = new Int32Array(1 << 12); n = 0; f: number[] = []; ok = true
  private room(k: number) { if (this.n + k > this.i.length) { const b = new Int32Array(Math.max(2 * this.i.length, this.n + k)); b.set(this.i.subarray(0, this.n)); this.i = b } }
  paths(ps: Path[]) {
    let k = 1; for (const p of ps) k += 1 + 2 * p.length
    this.room(k); const a = this.i; let n = this.n
    a[n++] = ps.length
    for (const p of ps) { a[n++] = p.length; for (const q of p) { a[n++] = q.X; a[n++] = q.Y; if (q.X !== (q.X | 0) || q.Y !== (q.Y | 0)) this.ok = false } }
    this.n = n
  }
  key() {
    let h1 = 0x811c9dc5, h2 = 0x9747b28c
    const a = this.i
    for (let k = 0; k < this.n; k++) { h1 = Math.imul(h1 ^ a[k], 0x01000193); h2 = Math.imul(h2 ^ a[k], 0x5bd1e995); h2 ^= h2 >>> 15 }
    return `${h1 >>> 0}:${h2 >>> 0}:${this.n}:${this.f.join(',')}`
  }
}
interface FillMemo { print: Int32Array; polys: Vec2[][]; holes: Vec2[][][]; kept: Path[]; lost: Path[][]; islands: number }
/** zuletzt gerechnete Füllungen (Schlüssel: Kurzform des Fingerabdrucks; Treffer werden voll verglichen) */
const fillMemo = new Map<string, FillMemo>()
const MEMO_MIN = 48
/** Gemerkte Füllungen vergessen (Vergleichstests: frisch gerechnet = aus dem Speicher) */
export function clearFillMemo() { fillMemo.clear() }
const sameInts = (a: Int32Array, b: Int32Array, n: number) => { if (a.length !== n) return false; for (let k = 0; k < n; k++) if (a[k] !== b[k]) return false; return true }

/** Hüllrechtecke von Pfaden [x0, y0, x1, y1] */
const boxOf = (p: Path): [number, number, number, number] => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const q of p) { if (q.X < x0) x0 = q.X; if (q.X > x1) x1 = q.X; if (q.Y < y0) y0 = q.Y; if (q.Y > y1) y1 = q.Y }
  return [x0, y0, x1, y1]
}

/** Berechnet alle Kupferflächen mit Vorgabe neu. Füllungen ohne Vorgabe (freie Kupferformen) bleiben unverändert. */
export function refillZones(board: Board): RefillResult {
  const near = new Map<number, Path[]>()
  let r = fillAll(board, near)
  // Eine Fläche wird vor ihrer Nachbarin gleichen Netzes gefüllt: Hängt ein Stück nur an dieser, war es beim Prüfen noch eine
  // Insel. Dann mit deren Kupfer als Anschluss noch einmal füllen (jede Runde kann ein weiteres Glied der Kette anschließen)
  for (let k = 0; k < 4 && r.lost.length; k++) {
    let more = false
    for (const { idx, island } of r.lost) for (const d of r.done) {
      const p = board.pours![idx]
      if (d.idx === idx || d.pour.net !== p.net || d.pour.layer !== p.layer || near.get(idx)?.includes(d.paths[0]) || !meets(island, d.paths)) continue
      near.set(idx, [...(near.get(idx) ?? []), ...d.paths]); more = true
    }
    if (!more) break
    r = fillAll(board, near)
  }
  return { board: r.board, pours: r.pours, islandsRemoved: r.islandsRemoved, reused: r.reused, ms: r.ms }
}
/** Berühren sich zwei Füllungen auf wenigstens 0,1 mm? Nachbarn gleichen Netzes grenzen aneinander, sie überlappen nicht. */
const meets = (island: Path[], fill: Path[]) => {
  const [x0, y0, x1, y1] = boxOf(island[0]), m = 0.01 * S
  if (!fill.some(p => { const b = boxOf(p); return b[0] - m <= x1 && b[2] + m >= x0 && b[1] - m <= y1 && b[3] + m >= y0 })) return false
  return area(bool('inter', island, offset(fill, 0.01))) > 0.001
}
interface FillRun extends RefillResult { done: { idx: number; pour: Pour; paths: Path[] }[]; /** als Insel entfernte Stücke */ lost: { idx: number; island: Path[] }[] }
/** Ein Durchgang über alle Flächen; near: Kupfer gleichen Netzes, das erst später gefüllt wird und als Anschluss gilt */
function fillAll(board: Board, near: Map<number, Path[]>): FillRun {
  const t0 = Date.now(), rules = rulesOf(board), nr = netRules(board, rules), fab = limitsOf(rules, board), npth = fab.npthToTrack
  const pours = board.pours ?? []
  board = restoreRings(board)
  if (!pours.length) return { board, pours: 0, islandsRemoved: 0, reused: 0, ms: 0, done: [], lost: [] }
  const fixed = board.zones.filter(z => z.pour === undefined)
  const order = pours.map((_, i) => i).sort((a, b) => pours[b].priority - pours[a].priority || a - b)
  const done: FillRun['done'] = [], lost: FillRun['lost'] = []
  const zones: Zone[] = []
  let islandsRemoved = 0, reused = 0
  // Alle Flächen dieser Platine im Stand vor und nach einer Änderung (Rückgängig) sollen Platz haben
  const memoMax = Math.max(MEMO_MIN, 2 * pours.length)
  const edgeAreas = new Map<number, Path[]>()
  const boardArea = (edge: number): Path[] | null => {
    if (!board.outline.length) return null
    let a = edgeAreas.get(edge)
    if (!a) { a = bool('diff', offset([toP(board.outline[0])], -edge), offset(board.outline.slice(1).map(toP), edge)); edgeAreas.set(edge, a) }
    return a
  }

  for (const idx of order) {
    const pour = pours[idx], L = pour.layer
    if (pour.outline.length < 3) continue
    const iso = apartNets(board), foreign = (net: number) => !pour.net || net !== pour.net
    // Trennstrecke über alle Lagen: Bahnen, Pads und Flächen der anderen Lagen halten ihren Abstand wie die auf dieser
    const over = (net: number, l: string) => l !== L && board.copperLayers.includes(l) && (apart(iso, net, pour.net) || crossClearance(nr, net, pour.net) > 0)
    // Nie enger als die Regeln der Platine: gilt für ein Netz (oder das der Fläche) ein größerer Abstand, zählt der – mit etwas Luft für die Rundung von Bögen
    const ruleClr = (net: number) => pairClearance(nr, net, pour.net, 0)
    const clr = (net: number) => { const own = pour.netClearance?.[net] ?? pour.clearance, need = ruleClr(net); return need > own - 0.004 ? Math.max(own, need + 0.004) : own }
    // Abstand am Pad: der größere aus Netzregel und Pad – bei clearanceOnly der des Pads allein
    // Bauteile mit eigenem, kleinerem Abstand (Feinraster) dürfen näher an die Fläche, aber nie näher als deren eigener Abstand
    const padClr = (p: Pad, ref: string) => {
      if (p.clearanceOnly && p.clearance) return p.clearance + 0.004
      const c = clr(p.net), part = rules.partClearance?.[ref]
      return part === undefined || part >= c ? Math.max(c, p.clearance ?? 0) : Math.max(pour.netClearance?.[p.net] ?? pour.clearance, padClearance(rules, ruleClr(p.net), ref, p) + 0.004)
    }
    // Abstand zu Bohrungen ohne Kupfer: nie unter dem, was der Fertiger verlangt; Stege nie schmaler als die Mindestbreite
    // der Fläche – das Ausdünnen unten würde sie sonst wieder entfernen und das Pad ganz abtrennen
    const hole = Math.max(pour.clearance, npth + 0.004), spokeW = Math.max(pour.spokeWidth, pour.minWidth + 0.004)
    const free = clr(0) // Kupfer ohne Netz: Zeichnungen und Texte
    // Netzbrücke: Ihr Kupfer verbindet Netze mit Absicht – für die Fläche eines dieser Netze gehört es zum eigenen Netz
    const tied = (f: Footprint, s: Shape) => {
      if (!f.netTie || !pour.net) return false
      const pads = f.pads.filter(p => p.net === pour.net && isPin(p) && p.layers.includes(L)); if (!pads.length) return false
      const cu: Path[] = []; shapeCopper(s, 0, cu, cu)
      return bool('inter', cu, pads.map(p => toP(padOutline(p)))).length > 0
    }
    // rings: Hindernisse, die selbst Löcher haben können (andere Flächen)
    const obstacles: Path[] = [], rings: Path[] = [], own: Path[] = [], gaps: Path[] = [], bridges: Path[] = []
    const rawByClr = new Map<number, Path[]>()
    const raw = (c: number) => { let a = rawByClr.get(c); if (!a) rawByClr.set(c, a = []); return a }

    for (const t of board.tracks) {
      if (t.layer !== L && !over(t.net, t.layer)) continue
      const pts = t.m ? arcPoints(t.a, t.m, t.b, 0.15) : [t.a, t.b], f = foreign(t.net), r = t.w / 2 + (f ? clr(t.net) : 0)
      for (let k = 1; k < pts.length; k++) (f ? obstacles : own).push(toP(capsule(pts[k - 1], pts[k], r)))
    }
    for (const v of board.vias) {
      // ohne Restring auf dieser Lage: Abstand zur Hülse, nie unter dem, was der Fertiger zwischen Bohrung und Kupfer verlangt
      if (!viaOn(v, L, board)) continue
      const f = foreign(v.net), bare = v.bare?.includes(L)
      ;(f ? obstacles : own).push(toP(circle(v.at, bare ? v.drill / 2 + (f ? Math.max(clr(v.net), fab.viaToTrack + 0.004) : 0) : v.d / 2 + (f ? clr(v.net) : 0))))
    }
    for (const fp of board.footprints) {
      for (const p of fp.pads) {
        if (p.type === 'np_thru') { const h = Math.max(hole, p.clearance ?? 0); obstacles.push(toP(p.drill ? drillOutline(p, h) : circle(p.at, Math.max(p.size.x, p.size.y) / 2 + h))); continue }
        if (!p.layers.includes(L)) {
          if (p.type === 'smd' && p.layers.some(l => over(p.net, l))) obstacles.push(padRoom(p, padClr(p, fp.ref)))
          if (p.type === 'thru' && p.drill) { if (foreign(p.net)) obstacles.push(toP(drillOutline(p, Math.max(padClr(p, fp.ref), fab.pthToTrack + 0.004)))); else own.push(toP(drillOutline(p))) }
          continue
        }
        if (foreign(p.net)) { obstacles.push(padRoom(p, padClr(p, fp.ref))); continue }
        own.push(toP(padOutline(p)))
        // eigene Vorgabe des Pads geht der Fläche vor (KiCad: Anbindung je Pad oder Bauteil)
        const how = p.join?.how ?? (p.drill ? pour.connect : pour.connectSmd ?? pour.connect), gap = p.join?.gap ?? pour.thermalGap
        // Klemmen, die Strom tragen, voll anbinden: Die Stege einer Wärmefalle wären dort die Engstelle
        if (how === 'relief' && !p.join?.how && pour.solidDrill && p.drill && p.drill.d >= pour.solidDrill - 1e-6) continue
        if (how === 'relief') { gaps.push(padRoom(p, gap)); for (const s of spokes(p, gap, p.join?.width ? Math.max(p.join.width, pour.minWidth + 0.004) : spokeW, pour.minWidth + 0.004)) bridges.push(toP(s)) }
        else if (how === 'none') gaps.push(padRoom(p, pour.clearance))
      }
      for (const g of fp.graphics) if (g.layer === L) { if (tied(fp, g.shape)) shapeCopper(g.shape, 0, own, own); else shapeCopper(g.shape, free, obstacles, raw(free)) }
    }
    for (const g of board.graphics) if (g.layer === L) shapeCopper(g.shape, free, obstacles, raw(free))
    for (const t of [...board.texts, ...board.footprints.flatMap(f => f.texts)]) {
      if (t.layer !== L) continue
      const st = textStrokes(t)
      for (const l of st.lines) for (let k = 1; k < l.length; k++) obstacles.push(toP(capsule(l[k - 1], l[k], st.width / 2 + free)))
      if (st.areas.length) raw(free).push(...st.areas.map(toP))
    }
    for (const z of fixed) {
      if (z.layer !== L && !over(z.net, z.layer) || !z.filled) continue
      const cu = zoneCopper(z)
      if (foreign(z.net)) raw(clr(z.net)).push(...cu); else own.push(...cu)
    }
    for (const d of done) {
      if (d.pour.layer !== L && !over(d.pour.net, d.pour.layer)) continue
      if (foreign(d.pour.net)) raw(clr(d.pour.net)).push(...d.paths); else { rings.push(...d.paths); own.push(...d.paths) }
    }
    const outline = [toP(pour.outline)], ba = boardArea(pour.edgeClearance), cutouts = (board.pourCutouts ?? []).filter(c => (c.layer === L || c.layer === '*') && c.poly.length >= 3 && isBanned(c, 'pour')).map(c => toP(c.poly))
    // Was die Fläche nicht erreicht, ändert sie nicht – große Platinen haben viele kleine Flächen
    const [bx0, by0, bx1, by1] = boxOf(outline[0]), reach = (l: Path[], m = 0) => { let k = 0; for (const p of l) { const q = boxOf(p); if (q[0] - m <= bx1 && q[2] + m >= bx0 && q[1] - m <= by1 && q[3] + m >= by0) l[k++] = p } l.length = k }
    for (const l of [cutouts, obstacles, gaps, bridges, own]) reach(l)
    for (const [c, l] of rawByClr) { reach(l, c * S + 1); if (!l.length) rawByClr.delete(c) }
    // schon einmal mit genau diesen Eingaben gefüllt? Dann dasselbe Ergebnis ohne neue Rechnung
    const pr = new Print(), later = near.get(idx) ?? []
    pr.f.push(pour.minWidth, pour.net ? 1 : 0, pour.removeIslands ? 1 + (pour.islandMin ?? 0) : 0, ba ? 1 : 0)
    for (const ps of [outline, ba ?? [], cutouts, gaps, bridges, obstacles, rings, own]) pr.paths(ps)
    for (const [c, paths] of rawByClr) { pr.f.push(c); pr.paths(paths) }
    if (later.length) { pr.f.push(-1); pr.paths(later) }
    const key = pr.ok ? pr.key() : null, hit = key !== null ? fillMemo.get(key) : undefined
    if (hit && sameInts(hit.print, pr.i, pr.n)) {
      fillMemo.delete(key!); fillMemo.set(key!, hit) // zuletzt genutzt: bleibt am längsten
      islandsRemoved += hit.islands; reused++
      done.push({ idx, pour, paths: hit.kept }); for (const island of hit.lost) lost.push({ idx, island })
      if (hit.polys.length) zones.push({ layer: L, net: pour.net, polys: hit.polys, holes: hit.holes, filled: true, pour: idx })
      continue
    }
    const islands0 = islandsRemoved

    // etwas weiter, weil die Sehnen der Rundungen bis zu ROUND innen liegen und das Ausdünnen unten noch einmal so viel zugibt
    for (const [c, paths] of rawByClr) rings.push(...offset(bool('union', paths), c + ROUND))

    let fill: Path[] = outline
    if (ba) fill = bool('inter', fill, ba)
    fill = bool('diff', fill, cutouts)
    const region = fill
    if (gaps.length) { fill = bool('diff', fill, gaps); fill = bool('union', [...fill, ...bool('inter', bridges, region)]) }
    fill = bool('diff', fill, [...merged(obstacles), ...rings])
    if (pour.minWidth > 0) fill = offset(offset(fill, -pour.minWidth / 2), pour.minWidth / 2)

    // Inseln: Außenkontur mit ihren Löchern; behalten wird, was das eigene Netz berührt
    const c = new CL.Clipper(), tree = new CL.PolyTree()
    c.AddPaths(fill, CL.PolyType.ptSubject, true)
    c.Execute(CL.ClipType.ctUnion, tree, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero)
    const polys: Vec2[][] = [], holes: Vec2[][][] = [], kept: Path[] = [], gone: Path[][] = []
    const same = done.filter(d => d.pour.net === pour.net && d.pour.layer === L).flatMap(d => d.paths)
    // Inselprüfung nur gegen eigenes Kupfer, dessen Hüllrechteck die Insel überhaupt berührt (die Schnittfläche bleibt gleich)
    const ownBox = own.map(boxOf)
    const walk = (node: any) => {
      for (const ch of node.Childs()) {
        if (ch.IsHole()) { walk(ch); continue }
        const hs: Path[] = ch.Childs().map((h: any) => h.Contour())
        const island: Path[] = [ch.Contour(), ...hs]
        if (Math.abs(area(island)) < 0.01) { islandsRemoved++; for (const h of ch.Childs()) walk(h); continue }
        if (pour.net && pour.removeIslands && !(pour.islandMin !== undefined && Math.abs(area(island)) >= pour.islandMin) && touchArea(island) < 1e-4 && !(same.length && meets(island, same)) && !(later.length && meets(island, later))) { islandsRemoved++; gone.push(island) }
        else { polys.push(fromP(ch.Contour())); holes.push(hs.map(fromP)); kept.push(...island) }
        for (const h of ch.Childs()) walk(h)
      }
    }
    function touchArea(island: Path[]) {
      const [x0, y0, x1, y1] = boxOf(island[0])
      const near = own.filter((_, k) => { const b = ownBox[k]; return b[0] <= x1 && b[2] >= x0 && b[1] <= y1 && b[3] >= y0 })
      return near.length ? area(bool('inter', island, near)) : 0
    }
    walk(tree)
    done.push({ idx, pour, paths: kept }); for (const island of gone) lost.push({ idx, island })
    if (key !== null) {
      fillMemo.set(key, { print: pr.i.slice(0, pr.n), polys, holes, kept, lost: gone, islands: islandsRemoved - islands0 })
      while (fillMemo.size > memoMax) fillMemo.delete(fillMemo.keys().next().value!)
    }
    if (polys.length) zones.push({ layer: L, net: pour.net, polys, holes, filled: true, pour: idx })
  }
  return { board: { ...board, zones: [...fixed, ...zones] }, pours: order.length, islandsRemoved, reused, ms: Date.now() - t0, done, lost }
}

const mmText = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',') + ' mm'
/**
 * Warum hat ein Pad in einer Fläche seines Netzes keinen Steg bekommen? Leer, wenn es in keiner Fläche mit Wärmefallen liegt.
 * Ob das Pad wirklich lose ist, weiß der Aufrufer (die Regelprüfung fragt nur für Pads, die an gar nichts hängen).
 */
export function whyNoSpoke(board: Board, p: Pad): string {
  const at = (board.pours ?? []).findIndex(q => q.net === p.net && p.layers.includes(q.layer) && q.outline.length >= 3 && pointInPoly(p.at.x, p.at.y, q.outline)), pour = board.pours?.[at]
  // eine Fläche, die (noch) nicht gefüllt ist, kann auch nichts anbinden: Das ist ein anderer Befund
  const fills = board.zones.filter(z => z.pour === at && z.filled); if (!pour || !fills.length) return ''
  const how = p.join?.how ?? (p.drill ? pour.connect : pour.connectSmd ?? pour.connect), side = Math.min(p.size.x, p.size.y), min = pour.minWidth
  if (how === 'none') return 'Die Fläche schließt dieses Pad laut Vorgabe nicht an. Mit Wärmefallen oder vollflächig anbinden oder eine kurze Bahn ziehen.'
  if (how !== 'relief') return ''
  if (side + SPOKE_OVER < min) return `Das Pad ist mit ${mmText(side)} schmaler als die Mindestbreite der Fläche (${mmText(min)}), ein Steg passt nicht. Mindestbreite senken, Pads vollflächig anbinden oder eine kurze Bahn ziehen.`
  const near = [padRoom(p, pour.thermalGap + Math.max(pour.clearance, min) + 0.05)]
  if (!fills.some(z => area(bool('inter', near, zoneCopper(z))) > 1e-3)) return 'Rund um das Pad ist keine Fläche: Bahnen und ihre Abstände schließen die Stelle ein, und Inseln ohne Anschluss werden nicht gefüllt. Ein Via oder eine kurze Bahn setzen oder die Bahnen auseinanderrücken.'
  return `Neben dem Pad ist kein Platz für einen Steg von ${mmText(min)}: Die Fläche hält ${mmText(pour.clearance)} Abstand zu den Nachbarn. Abstand oder Mindestbreite der Fläche senken, Pads vollflächig anbinden oder eine kurze Bahn ziehen.`
}

/** Hinweis zu einer Fläche, die (fast) leer geblieben ist; '' = sie füllt, wie man es erwartet. Nur sinnvoll direkt nach dem Füllen. */
export function pourNote(board: Board, i: number): string {
  const pour = board.pours?.[i]; if (!pour || pour.outline.length < 3) return ''
  const want = bool('inter', [toP(pour.outline)], board.outline[0] ? [toP(board.outline[0])] : [toP(pour.outline)]), all = area(want)
  const got = board.zones.filter(z => z.pour === i && z.filled).reduce((s, z) => s + area(zoneCopper(z)), 0)
  // unter einem Fünftel gefüllt (Richtwert): das ist selten gewollt
  if (all < 0.5 || got >= all / 5) return ''
  const qm = (v: number) => (v < 10 ? v.toFixed(1) : v.toFixed(0)).replace('.', ',') + ' mm²', head = got < 0.05 ? 'Die Fläche ist leer geblieben.' : `Die Fläche füllt nur ${qm(got)} von ${qm(all)}.`
  const first = board.zones.filter(z => z.filled && z.layer === pour.layer && z.net !== pour.net && z.pour !== undefined && z.pour !== i && area(bool('inter', want, zoneCopper(z))) > all / 3)
  if (first.length) return `${head} Dort füllt die Fläche ${board.nets[first[0].net] || 'ohne Netz'} zuerst – den Vorrang dieser Fläche höher setzen.`
  if (pour.net && pour.removeIslands) return `${head} Darin ist kein Anschluss an ${board.nets[pour.net]} (Pad, Via oder Bahn auf dieser Lage), und Inseln ohne Anschluss werden entfernt.`
  return `${head} Fremdes Kupfer mit seinem Abstand lässt dort kaum Platz.`
}

/**
 * Reihenfolge der Flächen nach den Füllungen, die in der Datei stehen: Überlappen sich die Umrisse zweier Flächen und liegt
 * dort nur das Kupfer der einen Fläche, wurde sie zuerst gefüllt. Manche Dateien nennen eine andere Reihenfolge als die,
 * in der wirklich gefüllt wurde – beim Neufüllen verdrängte die eine Fläche dann die andere und trennte ihr Netz auf.
 * Für Importe: Widerspricht nichts, kommen die Flächen unverändert zurück, sonst mit neuer `priority`.
 */
export function orderByFills(pours: Pour[], zones: Zone[]): Pour[] {
  const loops = pours.map(p => p.outline.length >= 3 ? toP(p.outline) : null), boxes = loops.map(l => l && boxOf(l)), copper = new Map<number, Path[]>()
  const cu = (i: number) => { let c = copper.get(i); if (!c) copper.set(i, c = zones.filter(z => z.pour === i && z.filled).flatMap(zoneCopper)); return c }
  const before = (i: number, j: number) => pours[i].priority > pours[j].priority || (pours[i].priority === pours[j].priority && i < j)
  const after: number[][] = pours.map(() => []), waits = pours.map(() => 0)
  let wrong = false
  for (let i = 0; i < pours.length; i++) for (let j = i + 1; j < pours.length; j++) {
    const a = boxes[i], b = boxes[j]
    if (!a || !b || pours[i].layer !== pours[j].layer || a[0] > b[2] || a[2] < b[0] || a[1] > b[3] || a[3] < b[1]) continue
    const both = bool('inter', [loops[i]!], [loops[j]!])
    if (area(both) < 0.5) continue
    const x = area(bool('inter', cu(i), both)), y = area(bool('inter', cu(j), both)), first = x > y ? i : j, second = x > y ? j : i
    // nur, wo es eindeutig ist: Teilen sich beide die Überlappung, kann auch eine dritte Fläche dazwischen liegen
    if (Math.max(x, y) < 0.3 || Math.min(x, y) > 0.1 * Math.max(x, y)) continue
    after[first].push(second); waits[second]++
    if (!before(first, second)) wrong = true
  }
  if (!wrong) return pours
  // der Reihe nach die Fläche, vor der keine andere mehr kommen muss; sonst zählt die Vorgabe der Datei (auch bei einem Ringschluss)
  const open = new Set(pours.keys()), rank: number[] = []
  while (open.size) {
    const list = [...open], free = list.filter(i => waits[i] <= 0), next = (free.length ? free : list).reduce((m, i) => before(i, m) ? i : m)
    open.delete(next); rank[next] = pours.length - open.size
    for (const k of after[next]) waits[k]--
  }
  return pours.map((p, i) => ({ ...p, priority: -rank[i] }))
}

/**
 * Freie Kupferbreite zwischen zwei Anschlüssen: die größte Breite w, mit der ein Streifen durch das Kupfer (Vielecke
 * minus Löcher) von `from` nach `to` passt. Gerechnet über Schrumpfen: Bleibt nach dem Abtragen von w/2 ringsum ein
 * zusammenhängendes Stück, das beide Anschlüsse bis auf w/2 erreicht, passt der Streifen. Am Anschluss selbst (Pad
 * schmaler als der Streifen) zählt die Einschnürung nicht – sie gibt das Bauteil vor. 0 = nicht verbunden.
 */
export function freeWidth(copper: Vec2[][], holes: Vec2[][], from: Vec2[][], to: Vec2[][], max = 40): number {
  if (!copper.length || !from.length || !to.length) return 0
  return freeWidthOf(bool('diff', bool('union', copper.filter(p => p.length >= 3).map(toP)), holes.filter(p => p.length >= 3).map(toP)), from, to, max)
}
/**
 * Wie freeWidth, aber über alle gefüllten Flächen eines Netzes auf einer Lage zusammen (jede Fläche mit ihren eigenen
 * Löchern – eine Fläche darf im Loch einer anderen desselben Netzes liegen), dazu die Pads des Netzes (`extra`).
 */
export function freeWidthNet(board: Board, net: number, layer: string, extra: Vec2[][], from: Vec2[][], to: Vec2[][], max = 40, memo: WidthMemo = {}): number {
  if (!from.length || !to.length) return 0
  if (memo.base) return memo.base.length ? freeWidthOf(memo.base, from, to, max, false, memo) : 0
  let base: Path[] = extra.filter(p => p.length >= 3).map(toP)
  for (const z of board.zones) {
    if (z.net !== net || z.layer !== layer || !z.filled) continue
    z.polys.forEach((p, i) => { base = [...base, ...bool('diff', [toP(p)], (z.holes?.[i] ?? []).map(toP))] })
  }
  memo.base = base.length ? bool('union', base) : []
  return memo.base.length ? freeWidthOf(memo.base, from, to, max, false, memo) : 0
}
/** Zwischenergebnisse für mehrere Messungen auf derselben Fläche (gleiche Platine, Netz, Lage und Pads) */
export interface WidthMemo { base?: Path[]; stages?: { d: number; p: Path[] }[]; er?: Map<number, Path[]> }
/** slow: nur mit dem Schrumpfen rechnen (Vergleich in den Tests); sonst dient es nur für Fälle, die widestPath offen lässt */
export function freeWidthOf(base: Path[], from: Vec2[][], to: Vec2[][], max: number, slow = false, memo: WidthMemo = {}): number {
  if (!base.length) return 0
  const est: { w?: number; lo: number; hi: number } = slow ? { lo: 0, hi: max } : widestPath(base.map(fromP), from, to, max)
  if (est.w === max) return max
  const A = bool('union', from.map(toP)), B = bool('union', to.map(toP))
  // Große Fläche mit vielen Löchern: in Stufen abtragen. Das ergibt dieselbe Form, aber die Löcher verschmelzen früh und es bleiben
  // wenige Ecken – in einem Zug um 8 mm dauerte es bei 38 000 Ecken 8 s je Versuch. Weiterverwendet werden nur die
  // groben Stufen: Jeder Schritt teilt die Bögen neu, aus vielen kleinen würden immer mehr Ecken.
  const stages = memo.stages ??= [{ d: 0, p: base }], done = memo.er ??= new Map(), big = base.reduce((s, p) => s + p.length, 0) > 5000
  const erode = (d: number): Path[] => {
    if (!big || slow) return offset(base, -d)
    for (let s = stages[stages.length - 1], to; (to = Math.max(0.25, 2 * s.d)) <= d; stages.push(s)) s = { d: to, p: offset(s.p, s.d - to) }
    const from = stages.reduce((a, s) => s.d <= d ? s : a), p = done.get(d) ?? offset(from.p, from.d - d)
    done.delete(d); done.set(d, p)
    if (done.size > 16) done.delete(done.keys().next().value!)   // die Halbierung trifft bei jeder Messung dieselben Breiten
    return p
  }
  const fits = (w: number): boolean => {
    const er = erode(w / 2)
    if (!er.length) return false
    const ga = offset(A, w / 2 + 0.03), gb = offset(B, w / 2 + 0.03)
    const c = new CL.Clipper(), tree = new CL.PolyTree()
    c.AddPaths(er, CL.PolyType.ptSubject, true)
    c.Execute(CL.ClipType.ctUnion, tree, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero)
    let hit = false
    const walk = (node: any) => {
      for (const ch of node.Childs()) {
        if (hit) return
        if (!ch.IsHole()) {
          const island: Path[] = [ch.Contour(), ...ch.Childs().map((h: any) => h.Contour())]
          if (Math.abs(area(bool('inter', island, ga))) > 1e-6 && Math.abs(area(bool('inter', island, gb))) > 1e-6) { hit = true; return }
        }
        walk(ch)
      }
    }
    walk(tree)
    return hit
  }
  // Gegenprobe an der ganzen Fläche: Liegen zwei fast gleich enge Stellen hintereinander, kann das Raster die falsche
  // gewählt haben (nebeneinander: höchstens drei Zellen zu wenig, also auf der sicheren Seite)
  if (est.w !== undefined && fits(est.w - 0.01)) return Math.round(est.w * 100) / 100
  let lo = Math.max(0.02, est.lo), hi = Math.min(max, Math.max(est.w ?? est.hi, 0.04))
  if (!fits(lo)) { if (lo <= 0.02 || !fits(0.02)) return 0; hi = lo; lo = 0.02 }
  while (fits(hi)) { if (hi >= max) return max; lo = hi; hi = Math.min(max, 2 * hi) }
  while (hi - lo > 0.005) { const m = (lo + hi) / 2; if (fits(m)) lo = m; else hi = m }
  return Math.round(lo * 100) / 100
}

/** Kupfer einer Füllung ohne ihre Löcher */
function zoneCopper(z: Zone): Path[] {
  return z.polys.flatMap((p, i) => { const h = (z.holes?.[i] ?? []).filter(l => l.length >= 3); return p.length < 3 ? [] : h.length ? bool('diff', [toP(p)], h.map(toP)) : [toP(p)] })
}
/** Wie viel Kupfer (mm²) einer Fläche in einem Bereich liegt; tol = am Rand erlaubte Überdeckung (gerundete Bögen) */
export function fillInside(z: Zone, poly: Vec2[], tol = 0.02): number {
  const a = offset([toP(poly)], -tol)
  if (!a.length) return 0
  // nur Teilflächen und Löcher rechnen, die in die Nähe des Bereichs reichen
  const [x0, y0, x1, y1] = loopBox(poly), near = (l: Vec2[]) => { const b = loopBox(l); return b[0] <= x1 && b[2] >= x0 && b[1] <= y1 && b[3] >= y0 }
  const at = z.polys.flatMap((p, i) => near(p) ? [i] : [])
  if (!at.length) return 0
  return Math.abs(area(bool('inter', zoneCopper({ ...z, polys: at.map(i => z.polys[i]), ...(z.holes ? { holes: at.map(i => (z.holes![i] ?? []).filter(near)) } : {}) }), a)))
}
const boxMemo = new WeakMap<Vec2[], [number, number, number, number]>()
const loopBox = (l: Vec2[]) => { let b = boxMemo.get(l); if (!b) { b = [Infinity, Infinity, -Infinity, -Infinity]; for (const p of l) { if (p.x < b[0]) b[0] = p.x; if (p.y < b[1]) b[1] = p.y; if (p.x > b[2]) b[2] = p.x; if (p.y > b[3]) b[3] = p.y } boxMemo.set(l, b) } return b }

/** Kupferflächen einer Lage als bereinigte Pfade (Löcher abgezogen). */
function zonePaths(board: Board, layer: string, onlyPours: boolean): Path[] {
  let out: Path[] = []
  for (const z of board.zones) {
    if (z.layer !== layer || !z.filled || (onlyPours && z.pour === undefined)) continue
    z.polys.forEach((p, i) => { out = bool('union', [...out, ...bool('diff', [toP(p)], (z.holes?.[i] ?? []).map(toP))]) })
  }
  return out
}
export interface FillCompare { layer: string; before: number; after: number; common: number }
/** Vergleicht die gegossenen Flächen zweier Stände je Lage (Flächen in mm²). */
export function compareFills(a: Board, b: Board): FillCompare[] {
  return a.copperLayers.map(layer => {
    const pa = zonePaths(a, layer, true), pb = zonePaths(b, layer, true)
    return { layer, before: area(pa), after: area(pb), common: pa.length && pb.length ? area(bool('inter', pa, pb)) : 0 }
  }).filter(c => c.before > 0 || c.after > 0)
}