// Kupferflächen neu füllen: aus Umriss und Regeln jeder Fläche (Board.pours) wird die Füllung (Board.zones) berechnet.
// Ablauf je Fläche: Umriss auf die Platine beschneiden → eigene Pads freistellen und über Stege anschließen (Wärmefallen)
// → fremdes Kupfer samt Abstand ausstanzen → zu schmale Stege entfernen → Inseln ohne Anschluss ans eigene Netz entfernen.
import ClipperLib from 'clipper-lib'
import type { Board, Pad, Pour, Shape, Vec2, Zone } from '../model'
import { add, arcPoints, circlePoints, padPolygon, rotate } from '../geom'
import { netRules } from '../rules'
import { textStrokes } from '../export/strokeFont'

type Pt = { X: number; Y: number }
type Path = Pt[]
/* eslint-disable @typescript-eslint/no-explicit-any */
const CL = ClipperLib as any
const S = 1e4 // 1 Einheit = 0,1 µm

const toP = (pts: Vec2[]): Path => { const p = pts.map(q => ({ X: Math.round(q.x * S), Y: Math.round(q.y * S) })); if (!CL.Clipper.Orientation(p)) p.reverse(); return p }
const fromP = (p: Path): Vec2[] => p.map(q => ({ x: q.X / S, y: q.Y / S }))
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const circle = (c: Vec2, r: number) => circlePoints(c, r, clamp(Math.ceil(2 * Math.PI * r / 0.12), 12, 72))
function capsule(a: Vec2, b: Vec2, r: number): Vec2[] {
  if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) return circle(a, r)
  const ang = Math.atan2(b.y - a.y, b.x - a.x), n = clamp(Math.ceil(Math.PI * r / 0.12), 6, 36), pts: Vec2[] = []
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
  const co = new CL.ClipperOffset(2, 0.004 * S)
  co.AddPaths(paths, CL.JoinType.jtRound, CL.EndType.etClosedPolygon)
  const out = new CL.Paths()
  co.Execute(out, d * S)
  return out
}
const area = (paths: Path[]) => paths.reduce((s, p) => s + CL.Clipper.Area(p), 0) / (S * S)

/** Kupfer einer Grafik, um grow aufgeweitet. Gefüllte Vielecke kommen roh zurück und werden vom Aufrufer aufgeweitet. */
function shapeCopper(s: Shape, grow: number, out: Path[], raw: Path[]) {
  const r = s.w / 2 + grow
  const line = (pts: Vec2[], closed = false) => { for (let i = closed ? 0 : 1; i < pts.length; i++) out.push(toP(capsule(pts[(i + pts.length - 1) % pts.length], pts[i], r))) }
  if (s.t === 'line') line([s.a, s.b])
  else if (s.t === 'arc') line(arcPoints(s.a, s.m, s.b, 0.15))
  else if (s.t === 'circle') { if (s.fill) out.push(toP(circle(s.c, s.r + r))); else line(circlePoints(s.c, s.r, 48), true) }
  else if (s.fill) raw.push(toP(s.pts)); else line(s.pts, true)
}

/** Stege einer Wärmefalle: vier Rechtecke von der Pad-Mitte nach außen, entlang der Pad-Achsen. */
function spokes(p: Pad, gap: number, width: number): Vec2[][] {
  const out: Vec2[][] = []
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const len = (dx ? p.size.x : p.size.y) / 2 + gap + width, w = Math.min(width, (dx ? p.size.y : p.size.x)) / 2
    const local = dx ? [{ x: 0, y: -w }, { x: dx * len, y: -w }, { x: dx * len, y: w }, { x: 0, y: w }] : [{ x: -w, y: 0 }, { x: w, y: 0 }, { x: w, y: dy * len }, { x: -w, y: dy * len }]
    out.push(local.map(q => add(rotate(q, p.rot), p.at)))
  }
  return out
}

export interface RefillResult { board: Board; pours: number; islandsRemoved: number; ms: number }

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
interface FillMemo { print: Int32Array; polys: Vec2[][]; holes: Vec2[][][]; kept: Path[]; islands: number }
/** zuletzt gerechnete Füllungen (Schlüssel: Kurzform des Fingerabdrucks; Treffer werden voll verglichen) */
const fillMemo = new Map<string, FillMemo>()
const MEMO_MAX = 48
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
  const t0 = Date.now(), nr = netRules(board)
  const pours = board.pours ?? []
  if (!pours.length) return { board, pours: 0, islandsRemoved: 0, ms: 0 }
  const fixed = board.zones.filter(z => z.pour === undefined)
  const order = pours.map((_, i) => i).sort((a, b) => pours[b].priority - pours[a].priority || a - b)
  const done: { pour: Pour; paths: Path[] }[] = []
  const zones: Zone[] = []
  let islandsRemoved = 0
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
    const foreign = (net: number) => !pour.net || net !== pour.net
    // Nie enger als die Regeln der Platine: gilt für ein Netz (oder das der Fläche) ein größerer Abstand, zählt der – mit etwas Luft für die Rundung von Bögen
    const ruleClr = (net: number) => Math.max(nr[net]?.clearance ?? 0, nr[pour.net]?.clearance ?? 0)
    const clr = (net: number) => { const own = pour.netClearance?.[net] ?? pour.clearance, need = ruleClr(net); return need > own - 0.004 ? Math.max(own, need + 0.004) : own }
    const obstacles: Path[] = [], own: Path[] = [], gaps: Path[] = [], bridges: Path[] = []
    const rawByClr = new Map<number, Path[]>()
    const raw = (c: number) => { let a = rawByClr.get(c); if (!a) rawByClr.set(c, a = []); return a }

    for (const t of board.tracks) {
      if (t.layer !== L) continue
      const pts = t.m ? arcPoints(t.a, t.m, t.b, 0.15) : [t.a, t.b], f = foreign(t.net), r = t.w / 2 + (f ? clr(t.net) : 0)
      for (let k = 1; k < pts.length; k++) (f ? obstacles : own).push(toP(capsule(pts[k - 1], pts[k], r)))
    }
    for (const v of board.vias) { const f = foreign(v.net); (f ? obstacles : own).push(toP(circle(v.at, v.d / 2 + (f ? clr(v.net) : 0)))) }
    for (const fp of board.footprints) {
      for (const p of fp.pads) {
        if (p.type === 'np_thru') { obstacles.push(toP(circle(p.at, (p.drill?.d ?? Math.max(p.size.x, p.size.y)) / 2 + pour.clearance))); continue }
        if (!p.layers.includes(L)) continue
        if (foreign(p.net)) { obstacles.push(toP(padPolygon(p.at, p.size, p.rot, p.shape, p.rratio, Math.max(clr(p.net), p.clearance ?? 0)))); continue }
        own.push(toP(padPolygon(p.at, p.size, p.rot, p.shape, p.rratio)))
        // Klemmen, die Strom tragen, voll anbinden: Die Stege einer Wärmefalle wären dort die Engstelle
        if (pour.connect === 'relief' && pour.solidDrill && p.drill && p.drill.d >= pour.solidDrill - 1e-6) continue
        if (pour.connect === 'relief') { gaps.push(toP(padPolygon(p.at, p.size, p.rot, p.shape, p.rratio, pour.thermalGap))); for (const s of spokes(p, pour.thermalGap, pour.spokeWidth)) bridges.push(toP(s)) }
        else if (pour.connect === 'none') gaps.push(toP(padPolygon(p.at, p.size, p.rot, p.shape, p.rratio, pour.clearance)))
      }
      for (const g of fp.graphics) if (g.layer === L) shapeCopper(g.shape, pour.clearance, obstacles, raw(pour.clearance))
    }
    for (const g of board.graphics) if (g.layer === L) shapeCopper(g.shape, pour.clearance, obstacles, raw(pour.clearance))
    for (const t of [...board.texts, ...board.footprints.flatMap(f => f.texts)]) {
      if (t.layer !== L) continue
      const st = textStrokes(t)
      for (const l of st.lines) for (let k = 1; k < l.length; k++) obstacles.push(toP(capsule(l[k - 1], l[k], st.width / 2 + pour.clearance)))
    }
    for (const z of fixed) {
      if (z.layer !== L || !z.filled) continue
      if (foreign(z.net)) raw(clr(z.net)).push(...z.polys.map(toP)); else own.push(...z.polys.map(toP))
    }
    for (const d of done) {
      if (d.pour.layer !== L) continue
      if (foreign(d.pour.net)) raw(clr(d.pour.net)).push(...d.paths); else { obstacles.push(...d.paths); own.push(...d.paths) }
    }
    const outline = [toP(pour.outline)], ba = boardArea(pour.edgeClearance), cutouts = (board.pourCutouts ?? []).filter(c => c.layer === L || c.layer === '*').map(c => toP(c.poly))
    // schon einmal mit genau diesen Eingaben gefüllt? Dann dasselbe Ergebnis ohne neue Rechnung
    const pr = new Print()
    pr.f.push(pour.minWidth, pour.net ? 1 : 0, pour.removeIslands ? 1 : 0, ba ? 1 : 0)
    for (const ps of [outline, ba ?? [], cutouts, gaps, bridges, obstacles, own]) pr.paths(ps)
    for (const [c, paths] of rawByClr) { pr.f.push(c); pr.paths(paths) }
    const key = pr.ok ? pr.key() : null, hit = key !== null ? fillMemo.get(key) : undefined
    if (hit && sameInts(hit.print, pr.i, pr.n)) {
      fillMemo.delete(key!); fillMemo.set(key!, hit) // zuletzt genutzt: bleibt am längsten
      islandsRemoved += hit.islands
      done.push({ pour, paths: hit.kept })
      if (hit.polys.length) zones.push({ layer: L, net: pour.net, polys: hit.polys, holes: hit.holes, filled: true, pour: idx })
      continue
    }
    const islands0 = islandsRemoved

    for (const [c, paths] of rawByClr) obstacles.push(...offset(bool('union', paths), c))

    let fill: Path[] = outline
    if (ba) fill = bool('inter', fill, ba)
    fill = bool('diff', fill, cutouts)
    const region = fill
    if (gaps.length) { fill = bool('diff', fill, gaps); fill = bool('union', [...fill, ...bool('inter', bridges, region)]) }
    fill = bool('diff', fill, obstacles)
    if (pour.minWidth > 0) fill = offset(offset(fill, -pour.minWidth / 2), pour.minWidth / 2)

    // Inseln: Außenkontur mit ihren Löchern; behalten wird, was das eigene Netz berührt
    const c = new CL.Clipper(), tree = new CL.PolyTree()
    c.AddPaths(fill, CL.PolyType.ptSubject, true)
    c.Execute(CL.ClipType.ctUnion, tree, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero)
    const polys: Vec2[][] = [], holes: Vec2[][][] = [], kept: Path[] = []
    // Inselprüfung nur gegen eigenes Kupfer, dessen Hüllrechteck die Insel überhaupt berührt (die Schnittfläche bleibt gleich)
    const ownBox = own.map(boxOf)
    const walk = (node: any) => {
      for (const ch of node.Childs()) {
        if (ch.IsHole()) { walk(ch); continue }
        const hs: Path[] = ch.Childs().map((h: any) => h.Contour())
        const island: Path[] = [ch.Contour(), ...hs]
        if (Math.abs(area(island)) < 0.01) { islandsRemoved++; for (const h of ch.Childs()) walk(h); continue }
        if (pour.net && pour.removeIslands && touchArea(island) < 1e-4) islandsRemoved++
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
    done.push({ pour, paths: kept })
    if (key !== null) {
      fillMemo.set(key, { print: pr.i.slice(0, pr.n), polys, holes, kept, islands: islandsRemoved - islands0 })
      while (fillMemo.size > MEMO_MAX) fillMemo.delete(fillMemo.keys().next().value!)
    }
    if (polys.length) zones.push({ layer: L, net: pour.net, polys, holes, filled: true, pour: idx })
  }
  return { board: { ...board, zones: [...fixed, ...zones] }, pours: order.length, islandsRemoved, ms: Date.now() - t0 }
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
export function freeWidthNet(board: Board, net: number, layer: string, extra: Vec2[][], from: Vec2[][], to: Vec2[][], max = 40): number {
  if (!from.length || !to.length) return 0
  let base: Path[] = extra.filter(p => p.length >= 3).map(toP)
  for (const z of board.zones) {
    if (z.net !== net || z.layer !== layer || !z.filled) continue
    z.polys.forEach((p, i) => { base = [...base, ...bool('diff', [toP(p)], (z.holes?.[i] ?? []).map(toP))] })
  }
  if (!base.length) return 0
  // nur die Umgebung der beiden Anschlüsse zählt (60 mm ringsum) – eine Massefläche über die ganze Platine mit allen
  // Aussparungen zu schrumpfen kostet sonst Sekunden je Messung
  const pts = [...from, ...to].flat(), m = 60
  const x0 = Math.min(...pts.map(q => q.x)) - m, y0 = Math.min(...pts.map(q => q.y)) - m, x1 = Math.max(...pts.map(q => q.x)) + m, y1 = Math.max(...pts.map(q => q.y)) + m
  return freeWidthOf(bool('inter', bool('union', base), [toP([{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }])]), from, to, max)
}
function freeWidthOf(base: Path[], from: Vec2[][], to: Vec2[][], max: number): number {
  const A = bool('union', from.map(toP)), B = bool('union', to.map(toP))
  const fits = (w: number): boolean => {
    const er = offset(base, -w / 2)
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
  let lo = 0.02, hi = max
  if (!fits(lo)) return 0
  if (fits(hi)) return hi
  for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (fits(m)) lo = m; else hi = m }
  return Math.round(lo * 100) / 100
}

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