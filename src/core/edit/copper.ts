// Kupferanalyse für den Layout-Editor: Welche Kupferteile berühren sich, welche kommen sich zu nahe?
// Daraus entstehen die Luftlinien (offene Verbindungen eines Netzes) und die Abstandsverletzungen.
// Rein geometrisch auf den Daten des Board-Modells – Kupferflächen zählen so, wie sie in der Datei gefüllt sind.
import { isPin, viaOn, type Board, type Footprint, type Shape, type TextItem, type Vec2 } from '../model'
import { limitsOf, netRules, pairClearance, rulesOf, type DesignRules, type NetRules } from '../rules'
import { arcPoints, circlePoints, distToSegment, drillAxis, drillPos, padOutline, pointInBigPoly } from '../geom'
import { copperPairsNative } from '../native/kernels'
import { textStrokes } from '../export/strokeFont'

export type OwnerKind = 'track' | 'via' | 'pad' | 'zone' | 'graphic'
/** Ein zusammenhängendes Kupferteil. i/j: Index im Board (Pad: Bauteil/Pad, Fläche: Zone/Teilfläche, Zeichnung oder Text
 *  auf Kupfer: Bauteil bzw. −1/laufende Nummer). */
export interface Owner {
  kind: OwnerKind; i: number; j: number; net: number
  layers: number[]          // Indizes in board.copperLayers
  pts: Vec2[]               // Anschlusspunkte (Leiterbahnenden, Mittelpunkte)
  poly?: Vec2[]; holes?: Vec2[][]
  probe?: Vec2[]            // Probepunkte statt pts (Fläche: ein Randpunkt – sie hat keinen Anschlusspunkt, kann aber ganz in einer anderen liegen)
  box: [number, number, number, number]
  /** Kupfer, das in der Datei kein Netz hat (nur mit noNet). Berührt es genau ein Netz, steht dieses in net – Abstände
   *  gelten dann wie für das Netz, als Verbindung zählt es nicht. */
  free?: boolean
  /** Netze, die ein Kupferteil ohne Netz verbinden darf: Die Pads des eigenen Bauteils liegen darauf (Netzbrücke) */
  allow?: Set<number>
  /** Netze, die ein Kupferteil ohne Netz ungewollt verbindet */
  bridges?: number[]
  /** Kanten einer Zeichnung oder einer Hülse ohne Restring: Strecken mit halber Breite */
  segs?: { a: Vec2; b: Vec2; r: number }[]
  /** Hülse eines Vias oder Pads auf Lagen ohne Restring: Index des Rings, mit dem sie ein Teil ist */
  link?: number
}
export interface CopperPair { a: number; b: number; gap: number; at: Vec2; layer: number }
export interface Copper { owners: Owner[]; pairs: CopperPair[] }
export interface Airwire { net: number; a: Vec2; b: Vec2 }
export interface Clash { gap: number; at: Vec2; layer: string; short: boolean; what: string; nets: [number, number] }
export interface LayoutCheck { airwires: Airwire[]; clashes: Clash[]; openNets: number; ms: number }

const cross = (o: Vec2, a: Vec2, b: Vec2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
/** Kleinster Abstand zweier Strecken samt dem Punkt, an dem er auftritt. */
export function segSeg(a: Vec2, b: Vec2, c: Vec2, d: Vec2): { d: number; p: Vec2 } {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d)
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) { const t = d1 / (d1 - d2); return { d: 0, p: { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) } } }
  // ohne Hilfsfunktion: läuft in der Regelprüfung Millionen Mal
  let best = distToSegment(a, c, d), p = a, v = distToSegment(b, c, d)
  if (v < best) { best = v; p = b }
  v = distToSegment(c, a, b); if (v < best) { best = v; p = c }
  v = distToSegment(d, a, b); if (v < best) { best = v; p = d }
  return { d: best, p }
}
const boxOf = (pts: Vec2[], grow = 0): [number, number, number, number] => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const p of pts) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y }
  return [x0 - grow, y0 - grow, x1 + grow, y1 + grow]
}
const inFill = (p: Vec2, o: Owner) => !!o.poly && p.x >= o.box[0] && p.x <= o.box[2] && p.y >= o.box[1] && p.y <= o.box[3]
  && pointInBigPoly(p.x, p.y, o.poly) && !(o.holes?.some(h => pointInBigPoly(p.x, p.y, h)))

/** Kupfer einer Zeichnung: Strecken mit halber Breite, bei gefüllten Formen dazu das Vieleck */
export function shapeSegs(s: Shape): { segs: { a: Vec2; b: Vec2; r: number }[]; poly?: Vec2[] } {
  const r = s.w / 2, chain = (p: Vec2[], closed: boolean) => { const o = p.slice(1).map((b, k) => ({ a: p[k], b, r })); if (closed && p.length > 2) o.push({ a: p[p.length - 1], b: p[0], r }); return o }
  if (s.t === 'line') return { segs: [{ a: s.a, b: s.b, r }] }
  if (s.t === 'arc') return { segs: chain(arcPoints(s.a, s.m, s.b, 0.2), false) }
  const p = s.t === 'circle' ? circlePoints(s.c, s.r) : s.pts
  return p.length < 2 ? { segs: [] } : { segs: chain(p, true), ...(s.fill && p.length > 2 ? { poly: p } : {}) }
}

/**
 * Kupfer ohne Netz (Zeichnungen, Texte, freie Flächen und Bahnen) dem Netz zuordnen, an dem es hängt. Teile, die sich
 * berühren, zählen zusammen. Zeichnungen im Bauteil dürfen die Netze der eigenen Pads verbinden, auf denen sie liegen
 * (Netzbrücke, geschlossene Lötbrücke). Berührt ein Teil mehrere Netze, bleibt es ohne Netz – das ist der Kurzschluss.
 */
function adoptFree(owners: Owner[], start: number[], ax: number[], ay: number[], bx: number[], by: number[], pr: number[]) {
  const free = owners.map((_, i) => i).filter(i => owners[i].free)
  if (!free.length) return
  const E = 1e-3, meet = (A: Owner['box'], B: Owner['box']) => A[0] <= B[2] + E && B[0] <= A[2] + E && A[1] <= B[3] + E && B[1] <= A[3] + E
  const inBox = (p: number, B: Owner['box']) => Math.min(ax[p], bx[p]) - pr[p] <= B[2] + E && Math.max(ax[p], bx[p]) + pr[p] >= B[0] - E && Math.min(ay[p], by[p]) - pr[p] <= B[3] + E && Math.max(ay[p], by[p]) + pr[p] >= B[1] - E
  const touch = (a: number, b: number) => {
    const A = owners[a], B = owners[b]
    if (!meet(A.box, B.box) || !A.layers.some(l => B.layers.includes(l))) return false
    const qs: number[] = []; for (let q = start[b]; q < start[b + 1]; q++) if (inBox(q, A.box)) qs.push(q)
    if (qs.length) for (let p = start[a]; p < start[a + 1]; p++) if (inBox(p, B.box)) for (const q of qs)
      if (segSeg({ x: ax[p], y: ay[p] }, { x: bx[p], y: by[p] }, { x: ax[q], y: ay[q] }, { x: bx[q], y: by[q] }).d - pr[p] - pr[q] <= E) return true
    return inFill({ x: ax[start[a]], y: ay[start[a]] }, B) || inFill({ x: ax[start[b]], y: ay[start[b]] }, A)
  }
  const parent = new Map(free.map(i => [i, i]))
  const find = (i: number): number => { while (parent.get(i) !== i) i = parent.get(i)!; return i }
  free.forEach((a, k) => { for (let m = k + 1; m < free.length; m++) { const b = free[m]; if (find(a) !== find(b) && touch(a, b)) parent.set(find(a), find(b)) } })
  const nets = new Map<number, { all: Set<number>; own: Set<number> }>()
  for (const a of free) {
    const r = find(a); let g = nets.get(r); if (!g) nets.set(r, g = { all: new Set(), own: new Set() })
    const A = owners[a]
    owners.forEach((B, b) => {
      if (B.free || !B.net) return
      const own = A.kind === 'graphic' && A.i >= 0 && B.kind === 'pad' && B.i === A.i
      if ((own ? g.own : g.all).has(B.net) || !touch(a, b)) return
      g.all.add(B.net); if (own) g.own.add(B.net)
    })
  }
  for (const a of free) {
    const g = nets.get(find(a))!, of = g.own.size ? g.own : g.all
    if (g.own.size > 1) owners[a].allow = g.own
    else if (of.size === 1) owners[a].net = [...of][0]
    else if (of.size > 1) owners[a].bridges = [...of]
  }
}

const CELL = 1 // mm
/** Grenzen der Paarsuche (gleich in native/kernels/src/copper.rs): Lage in mm (100 m), Halbmesser und Prüfabstand in mm, Rasterzellen aller Kanten zusammen */
const MAX_POS = 1e5, MAX_REACH = 1e4, MAX_WORK = 5e8

/** Sammelt alle Kupferteile und findet Paare, die sich berühren (gleiches Netz) oder näher als maxGap kommen (verschiedene Netze).
 * noNet: auch Kupfer ohne Netz aufnehmen, auch Zeichnungen und Texte auf Kupferlagen (für die DRC – es muss Abstand zu allen
 * Netzen halten; hängt es an einem Netz, zählt es dazu, siehe Owner.free).
 * want: nur diese Paare ausrechnen (z. B. nur solche mit einem Netzspannungsnetz) – spart bei großen Prüfabständen die
 * meiste Zeit; die übrigen Paare fehlen dann im Ergebnis, auch die Berührungen gleicher Netze. Zusammen mit reachOf gilt:
 * Zwei Netze mit Prüfabstand 0 werden gar nicht erst verglichen.
 * onlyNet: nur das Kupfer dieses Netzes (reicht für dessen Luftlinien und Inseln – die hängen nur am eigenen Kupfer). */
export function analyzeCopper(board: Board, maxGap: number, noNet = false, reachOf?: (net: number) => number, allPairs = false, want?: (a: Owner, b: Owner) => boolean, onlyNet?: number): Copper {
  const nl = board.copperLayers.length, all = board.copperLayers.map((_, i) => i)
  const li = new Map(board.copperLayers.map((l, i) => [l, i]))
  const owners: Owner[] = []
  // Primitive: Strecke mit Radius, je Kupferteil
  const ax: number[] = [], ay: number[] = [], bx: number[] = [], by: number[] = [], pr: number[] = [], po: number[] = []
  const start: number[] = [] // erstes Primitiv je Kupferteil
  const prim = (o: number, a: Vec2, b: Vec2, r: number) => { while (start.length <= o) start.push(po.length); ax.push(a.x); ay.push(a.y); bx.push(b.x); by.push(b.y); pr.push(r); po.push(o) }

  // Hülse auf Lagen ohne Restring: Kupfer an der Bohrungswand, elektrisch eins mit dem Ring der übrigen Lagen
  const barrel = (kind: OwnerKind, i: number, j: number, net: number, at: Vec2, a: Vec2, b: Vec2, r: number, layers: number[], linked: boolean) => {
    const link = linked ? owners.length - 1 : undefined
    owners.push({ kind, i, j, net, layers, pts: [at], segs: [{ a, b, r }], box: boxOf([a, b], r), ...(link !== undefined ? { link } : {}) })
    prim(owners.length - 1, a, b, r)
  }

  board.tracks.forEach((t, i) => {
    const l = li.get(t.layer); if (l === undefined || (!t.net && !noNet) || (onlyNet !== undefined && t.net !== onlyNet)) return
    let pts = t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]
    if (pts.length < 2) pts = [t.a, t.m!, t.b] // Bogen aus unbrauchbaren Zahlen: fällt unten in der Prüfung auf
    owners.push({ kind: 'track', i, j: 0, net: t.net, layers: [l], pts: [t.a, t.b], box: boxOf(pts, t.w / 2), ...(t.net ? {} : { free: true }) })
    for (let k = 1; k < pts.length; k++) prim(owners.length - 1, pts[k - 1], pts[k], t.w / 2)
  })
  board.vias.forEach((v, i) => {
    if ((!v.net && !noNet) || (onlyNet !== undefined && v.net !== onlyNet)) return
    const on = v.span ? all.filter(l => viaOn(v, board.copperLayers[l], board)) : all
    const ring = v.bare?.length ? on.filter(l => !v.bare!.includes(board.copperLayers[l])) : on
    if (ring.length) { owners.push({ kind: 'via', i, j: 0, net: v.net, layers: ring, pts: [v.at], box: boxOf([v.at], v.d / 2) }); prim(owners.length - 1, v.at, v.at, v.d / 2) }
    if (ring.length < on.length) barrel('via', i, 0, v.net, v.at, v.at, v.at, v.drill / 2, on.filter(l => !ring.includes(l)), ring.length > 0)
  })
  board.footprints.forEach((f, i) => f.pads.forEach((p, j) => {
    if (p.type === 'np_thru' || (!p.net && !noNet) || (onlyNet !== undefined && p.net !== onlyNet)) return
    const layers = all.filter(l => p.layers.includes(board.copperLayers[l]))
    const poly = padOutline(p)
    if (!layers.length || poly.length < 3) return
    owners.push({ kind: 'pad', i, j, net: p.net, layers, pts: [p.at], poly, box: boxOf(poly) })
    for (let k = 0, q = poly.length - 1; k < poly.length; q = k++) prim(owners.length - 1, poly[q], poly[k], 0)
    if (p.type === 'thru' && p.drill && layers.length < nl) { const x = drillAxis(p); barrel('pad', i, j, p.net, drillPos(p), x.a, x.b, x.r, all.filter(l => !layers.includes(l)), true) }
  }))
  board.zones.forEach((z, i) => {
    const l = li.get(z.layer); if (l === undefined || !z.filled || (!z.net && !noNet) || (onlyNet !== undefined && z.net !== onlyNet)) return
    z.polys.forEach((poly, j) => {
      if (poly.length < 3) return
      const holes = z.holes?.[j]
      owners.push({ kind: 'zone', i, j, net: z.net, layers: [l], pts: [], probe: [poly[0]], poly, holes, box: boxOf(poly), ...(z.net ? {} : { free: true }) })
      for (const loop of [poly, ...(holes ?? [])]) for (let k = 0, q = loop.length - 1; k < loop.length; q = k++) prim(owners.length - 1, loop[q], loop[k], 0)
    })
  })

  if (noNet && onlyNet === undefined) {
    const draw = (i: number, j: number, layer: string, segs: { a: Vec2; b: Vec2; r: number }[], poly?: Vec2[]) => {
      const l = li.get(layer); if (l === undefined || !segs.length) return
      const pts = segs.flatMap(s => [s.a, s.b])
      owners.push({ kind: 'graphic', i, j, net: 0, layers: [l], pts: [], probe: [segs[0].a], poly, segs, box: boxOf(pts, segs[0].r), free: true })
      for (const s of segs) prim(owners.length - 1, s.a, s.b, s.r)
    }
    const items = (i: number, gs: { layer: string; shape: Shape }[], ts: TextItem[]) => {
      gs.forEach((g, j) => { if (li.has(g.layer)) { const s = shapeSegs(g.shape); draw(i, j, g.layer, s.segs, s.poly) } })
      ts.forEach((t, j) => { if (li.has(t.layer) && t.text.trim()) { const s = textStrokes(t), segs = (p: Vec2[], r: number) => p.slice(1).map((b, k) => ({ a: p[k], b, r })); draw(i, gs.length + j, t.layer, s.lines.flatMap(p => segs(p, s.width / 2))); for (const a of s.areas) draw(i, gs.length + j, t.layer, segs([...a, a[0]], 0), a) } })
    }
    items(-1, board.graphics, board.texts)
    board.footprints.forEach((f, i) => items(i, f.graphics, f.texts))
    while (start.length <= owners.length) start.push(po.length)
    adoptFree(owners, start, ax, ay, bx, by, pr)
  }

  // Pads desselben Bauteils: Abstände legt das Bauteil fest, ebenso die Zeichnungen darin – aber gleiche Netze, die sich
  // berühren oder überlappen (z. B. VBUS/GND-Doppelpads der USB-C-Buchse), sind schon verbundenes Kupfer und gehören in die
  // Verbindungsanalyse. Flächen untereinander zählen immer: gleiches Netz = verbunden, sonst Kurzschluss bzw. Abstand.
  const ofPart = (A: Owner, B: Owner) => A.i === B.i && A.net !== B.net && ((A.kind === 'pad' && (B.kind === 'pad' || B.kind === 'graphic')) || (A.kind === 'graphic' && B.kind === 'pad'))
  const relevant = (A: Owner, B: Owner) => (!want || want(A, B)) && (allPairs || !ofPart(A, B)) && !A.allow?.has(B.net) && !B.allow?.has(A.net)
  const N = owners.length
  const found = new Map<number, CopperPair>()
  // Mit reachOf prüft jedes Netz bis zu seinem eigenen Abstand (große Abstände einzelner Klassen bremsen dann nicht alles)
  const reaches = reachOf && owners.map(o => reachOf(o.net)), reach = (o: number) => reaches ? reaches[o] : maxGap
  // Netzspannung: wenige Kupferteile mit großem Prüfabstand (12 mm) gegen alles andere. Ein Raster stünde dort in jeder Zelle
  // voll mit denselben Kanten – je Paar von Kupferteilen direkt zu rechnen ist um ein Vielfaches schneller.
  const far = want && reachOf ? owners.flatMap((_, i) => reach(i) > 0 ? [i] : []) : undefined
  const direct = !!far && far.length < N && far.length * N < 5e6
  // Einmal am Eingang prüfen: Mit unendlichen oder riesigen Zahlen liefen die Rasterschleifen (hier und im Rust-Kern) endlos,
  // mit NaN fiele das Kupfer still aus der Prüfung. Beides muss als Fehler sichtbar werden.
  let work = 0, wide = 0, lox = Infinity, loy = Infinity, hiy = -Infinity
  for (let p = 0; p < po.length; p++) {
    const g = pr[p] + (reaches ? reaches[po[p]] : maxGap / 2)
    if (!(Math.abs(ax[p]) <= MAX_POS && Math.abs(ay[p]) <= MAX_POS && Math.abs(bx[p]) <= MAX_POS && Math.abs(by[p]) <= MAX_POS && Math.abs(pr[p]) <= MAX_REACH)) {
      const o = owners[po[p]]
      throw new Error(`Kupferprüfung nicht möglich: ${label(board, o)} (${board.copperLayers[o.layers[0]]}) hat eine unbrauchbare Lage oder Breite (von ${ax[p]}/${ay[p]} nach ${bx[p]}/${by[p]} mm, Breite ${2 * pr[p]} mm). Das Teil löschen oder in der Quelldatei berichtigen.`)
    }
    if (!(Math.abs(g) <= 2 * MAX_REACH)) throw new Error(`Kupferprüfung nicht möglich: Der Prüfabstand (${reaches ? reaches[po[p]] : maxGap} mm) ist keine brauchbare Zahl.`)
    if (g > wide) wide = g
    work += (Math.hypot(bx[p] - ax[p], by[p] - ay[p]) / 2 + 1) * (2 * g + 4) * (2 * g + 4)
    lox = Math.min(lox, ax[p], bx[p]); loy = Math.min(loy, ay[p], by[p]); hiy = Math.max(hiy, ay[p], by[p])
  }
  if (!direct && work > MAX_WORK) throw new Error(`Kupferprüfung nicht möglich: Bei Prüfabständen und Breiten bis ${+(2 * wide).toFixed(1)} mm gäbe es zu viele Stellen zu vergleichen (${(work / 1e6).toFixed(0)} Mio. Rasterzellen, Grenze ${MAX_WORK / 1e6}). Abstand oder Kupferbreite verkleinern.`)
  // Rust-Kern: Raster und Paarsuche (gleiche Paare in gleicher Reihenfolge); mit `want` bleibt es bei TypeScript
  const nat = want ? undefined : copperPairsNative({ ax, ay, bx, by, pr, po }, owners, reaches ?? null, nl, maxGap, allPairs)
  if (nat) for (let j = 0; j < nat.a.length; j++) { const a = nat.a[j], b = nat.b[j]; if (relevant(owners[a], owners[b])) found.set(a * N + b, { a, b, gap: nat.gap[j], at: { x: nat.x[j], y: nat.y[j] }, layer: nat.layer[j] }) }
  // Raster je Lage: jedes Primitiv in die Zellen, die es (samt Radius und halbem Prüfabstand) berührt
  const grids: Map<number, number[]>[] = Array.from({ length: nl }, () => new Map())
  // Zellen ab der Ecke des belegten Bereichs zählen: eindeutig bei jeder Lage der Platine
  const ox = Math.floor(lox - wide) - 2, oy = Math.floor(loy - wide) - 2, row = Math.ceil(hiy + wide) + 3 - oy
  const key = (cx: number, cy: number) => (cx - ox) * row + (cy - oy)
  if (!nat && !direct) for (let p = 0; p < po.length; p++) {
    const g = pr[p] + (reaches ? reaches[po[p]] : maxGap / 2) + 1e-3, len = Math.hypot(bx[p] - ax[p], by[p] - ay[p]), n = Math.max(1, Math.ceil(len / 2))
    const cells = new Set<number>()
    for (let s = 0; s < n; s++) {
      const x0 = ax[p] + (bx[p] - ax[p]) * s / n, y0 = ay[p] + (by[p] - ay[p]) * s / n
      const x1 = ax[p] + (bx[p] - ax[p]) * (s + 1) / n, y1 = ay[p] + (by[p] - ay[p]) * (s + 1) / n
      for (let cx = Math.floor((Math.min(x0, x1) - g) / CELL); cx <= Math.floor((Math.max(x0, x1) + g) / CELL); cx++)
        for (let cy = Math.floor((Math.min(y0, y1) - g) / CELL); cy <= Math.floor((Math.max(y0, y1) + g) / CELL); cy++) cells.add(key(cx, cy))
    }
    for (const l of owners[po[p]].layers) { const grid = grids[l]; for (const c of cells) { const a = grid.get(c); if (a) a.push(p); else grid.set(c, [p]) } }
  }

  const note = (a: number, b: number, gap: number, at: Vec2, layer: number) => {
    const k = a < b ? a * N + b : b * N + a, old = found.get(k)
    if (!old || gap < old.gap) found.set(k, { a: Math.min(a, b), b: Math.max(a, b), gap, at, layer })
  }
  // Hüllrechteck je Primitiv: Paare, die schon danach weiter auseinander liegen als der Prüfabstand, brauchen keine Rechnung
  const P = po.length
  const x0 = new Float64Array(P), y0 = new Float64Array(P), x1 = new Float64Array(P), y1 = new Float64Array(P)
  for (let p = 0; p < P; p++) { x0[p] = Math.min(ax[p], bx[p]); x1[p] = Math.max(ax[p], bx[p]); y0[p] = Math.min(ay[p], by[p]); y1[p] = Math.max(ay[p], by[p]) }
  // Zwei Primitive teilen sich bei großen Prüfabständen viele Zellen – jedes Paar nur einmal je Lage rechnen
  if (direct) {
    while (start.length <= N) start.push(P)
    const lead = new Set(far)
    for (const a of far!) for (let b = 0; b < N; b++) {
      const A = owners[a], B = owners[b]
      if (a === b || (b < a && lead.has(b))) continue
      const limit = Math.max(reach(a), reach(b))
      if (B.box[0] - A.box[2] > limit || A.box[0] - B.box[2] > limit || B.box[1] - A.box[3] > limit || A.box[1] - B.box[3] > limit) continue
      const l = A.layers.find(x => B.layers.includes(x))
      if (l === undefined || !relevant(A, B)) continue
      let best = A.net === B.net ? 1e-3 + 1e-9 : limit - 1e-6, at: Vec2 | undefined
      for (let q = start[b]; q < start[b + 1] && best > 0; q++) {
        // Kante gegen das ganze Kupferteil, erst dann gegen jede seiner Kanten
        if (Math.max(0, x0[q] - A.box[2], A.box[0] - x1[q]) - pr[q] >= best || Math.max(0, y0[q] - A.box[3], A.box[1] - y1[q]) - pr[q] >= best) continue
        for (let p = start[a]; p < start[a + 1]; p++) {
          if (Math.hypot(Math.max(0, x0[q] - x1[p], x0[p] - x1[q]), Math.max(0, y0[q] - y1[p], y0[p] - y1[q])) - pr[p] - pr[q] >= best) continue
          const s = segSeg({ x: ax[p], y: ay[p] }, { x: bx[p], y: by[p] }, { x: ax[q], y: ay[q] }, { x: bx[q], y: by[q] }), gap = s.d - pr[p] - pr[q]
          if (gap < best) { best = gap; at = s.p }
        }
      }
      if (at) note(a, b, best, at, l)
    }
  }
  const done = new Set<number>()
  if (!nat && !direct) for (let l = 0; l < nl; l++) {
    done.clear()
    for (const cell of grids[l].values()) {
      for (let x = 0; x < cell.length; x++) {
        const p = cell[x], oa = po[p], A = owners[oa]
        for (let y = x + 1; y < cell.length; y++) {
          const q = cell[y], ob = po[q]
          if (oa === ob) continue
          const B = owners[ob]
          if (!relevant(A, B)) continue
          const same = A.net === B.net, k = oa < ob ? oa * N + ob : ob * N + oa, old = found.get(k)
          if (old && old.gap <= 0) continue
          const limit = same ? 1e-3 : (reachOf ? Math.max(reach(oa), reach(ob)) : maxGap)
          const dx = Math.max(0, x0[q] - x1[p], x0[p] - x1[q]), dy = Math.max(0, y0[q] - y1[p], y0[p] - y1[q])
          if (Math.hypot(dx, dy) - pr[p] - pr[q] > limit) continue
          const pk = p < q ? p * P + q : q * P + p
          if (done.has(pk)) continue
          done.add(pk)
          const s = segSeg({ x: ax[p], y: ay[p] }, { x: bx[p], y: by[p] }, { x: ax[q], y: ay[q] }, { x: bx[q], y: by[q] })
          const gap = s.d - pr[p] - pr[q]
          if (same ? gap <= limit : gap < limit - 1e-6) note(oa, ob, gap, s.p, l)
        }
      }
    }
  }

  // Vollständig innenliegende Teile (kein Rand in der Nähe): Anschlusspunkt liegt in der Fläche eines Pads oder einer Kupferfläche
  const ptGrid: Map<number, number[]>[] = Array.from({ length: nl }, () => new Map())
  owners.forEach((o, oi) => { for (const p of o.probe ?? o.pts) for (const l of o.layers) { const c = key(Math.floor(p.x / CELL), Math.floor(p.y / CELL)); const a = ptGrid[l].get(c); if (a) a.push(oi); else ptGrid[l].set(c, [oi]) } })
  owners.forEach((P, pi) => {
    if (!P.poly) return
    for (const l of P.layers) {
      const seen = new Set<number>()
      const test = (oi: number) => {
        if (oi === pi || seen.has(oi)) return
        seen.add(oi)
        const O = owners[oi]
        if (!relevant(P, O)) return
        const k = oi < pi ? oi * N + pi : pi * N + oi
        if ((found.get(k)?.gap ?? 1) <= 0) return
        const hit = (O.probe ?? O.pts).find(p => inFill(p, P))
        if (hit) note(pi, oi, -1, hit, l)
      }
      const cells = (Math.floor(P.box[2] / CELL) - Math.floor(P.box[0] / CELL) + 1) * (Math.floor(P.box[3] / CELL) - Math.floor(P.box[1] / CELL) + 1)
      if (cells > ptGrid[l].size) { for (const a of ptGrid[l].values()) for (const oi of a) test(oi) }
      else for (let cx = Math.floor(P.box[0] / CELL); cx <= Math.floor(P.box[2] / CELL); cx++)
        for (let cy = Math.floor(P.box[1] / CELL); cy <= Math.floor(P.box[3] / CELL); cy++) for (const oi of ptGrid[l].get(key(cx, cy)) ?? []) test(oi)
    }
  })
  return { owners, pairs: [...found.values()] }
}

/** Zusammenhängende Kupferstücke je Netz (Pads, Leiterbahnen, Vias, Flächen, die sich berühren) mit ihren Punkten. */
export function netComponents(copper: Copper): Map<number, Map<number, { pads: boolean; pts: Vec2[] }>> {
  const { owners, pairs } = copper
  const parent = owners.map((_, i) => i)
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i] } return i }
  for (const p of pairs) if (owners[p.a].net === owners[p.b].net && p.gap <= 1e-3 && !owners[p.a].free && !owners[p.b].free) parent[find(p.a)] = find(p.b)
  owners.forEach((o, i) => { if (o.link !== undefined) parent[find(i)] = find(o.link) })
  // Inseln je Netz
  const nets = new Map<number, Map<number, { pads: boolean; pts: Vec2[] }>>()
  owners.forEach((o, i) => {
    let m = nets.get(o.net); if (!m) nets.set(o.net, m = new Map())
    const r = find(i); let c = m.get(r); if (!c) m.set(r, c = { pads: false, pts: [] })
    if (o.kind === 'pad') c.pads = true
    c.pts.push(...o.pts)
  })
  return nets
}

/** Offene Verbindungen: je Netz die kürzesten Luftlinien zwischen den Kupferinseln, an denen Pads hängen. */
export function ratsnest(copper: Copper): Airwire[] {
  const nets = netComponents(copper)
  const out: Airwire[] = []
  for (const [net, m] of nets) {
    if (!net) continue
    const comps = [...m.values()].filter(c => c.pads && c.pts.length)
    if (comps.length < 2) continue
    // Minimaler Spannbaum über die Inseln (Prim)
    const best = comps.map(() => ({ d: Infinity, a: comps[0].pts[0], b: comps[0].pts[0] }))
    const inTree = comps.map(() => false)
    let cur = 0; inTree[0] = true
    for (let n = 1; n < comps.length; n++) {
      let next = -1
      for (let c = 0; c < comps.length; c++) {
        if (inTree[c]) continue
        for (const p of comps[cur].pts) for (const q of comps[c].pts) { const d = Math.hypot(p.x - q.x, p.y - q.y); if (d < best[c].d) best[c] = { d, a: p, b: q } }
        if (next < 0 || best[c].d < best[next].d) next = c
      }
      out.push({ net, a: best[next].a, b: best[next].b })
      inTree[next] = true; cur = next
    }
  }
  return out
}

function label(board: Board, o: Owner): string {
  const net = board.nets[o.net] || `Netz ${o.net}`
  if (o.kind === 'pad') { const f = board.footprints[o.i]; return `${f.ref || f.value || 'Bauteil'} Pad ${f.pads[o.j].num || '?'} (${net})` }
  return `${o.kind === 'track' ? 'Leiterbahn' : o.kind === 'via' ? 'Via' : 'Kupferfläche'} ${net}`
}

/** Rundung der Koordinaten: So viel darf ein Abstand unter dem Sollwert liegen (mm) – überall derselbe Wert */
export const GAP_EPS = 0.002
/** Bauteile, deren Pads verschiedene Netze gewollt verbinden (auch die Leiterbahn als Sicherung) */
export const BRIDGE = /net.?tie|netzbr|solder.?jumper|l(?:ö|oe)tbr|bridged|shorted|[-_ ]tied\b|kurzschlussbr|star.?ground|sternpunkt|(?:pcb|trace).?fuse|leiterbahn.?sicherung/i
export const isBridge = (f: Footprint) => !!f.netTie || BRIDGE.test(`${f.lib} ${f.value}`)
/**
 * Löt- oder Netzbrücke, die zwei Netze an einer Stelle verbindet: Die Stelle liegt zwischen ihren Pads, ein Netz gehört zu ihnen,
 * das andere auch oder es hat gar kein Pad (die Bahn über der Brücke führt manchmal einen eigenen Namen).
 */
export function bridgeFinder(board: Board): (a: number, b: number, at: Vec2, layer: string) => Footprint | undefined {
  const list = board.footprints.filter(f => isBridge(f) && f.pads.length > 1 && f.pads.length <= 4).map(f => {
    const pts = f.pads.filter(isPin).flatMap(p => padOutline(p)), xs = pts.map(p => p.x), ys = pts.map(p => p.y)
    return { f, nets: new Set(f.pads.map(p => p.net).filter(n => n > 0)), layers: new Set(f.pads.filter(isPin).flatMap(p => p.layers)), box: [Math.min(...xs) - 0.05, Math.min(...ys) - 0.05, Math.max(...xs) + 0.05, Math.max(...ys) + 0.05] }
  })
  if (!list.length) return () => undefined
  const padded = new Set(board.footprints.flatMap(f => f.pads.map(p => p.net)))
  return (a, b, at, layer) => list.find(({ nets, layers, box }) => (layers.has(layer) || layers.has('*.Cu')) && at.x >= box[0] && at.y >= box[1] && at.x <= box[2] && at.y <= box[3] && (nets.has(a) && (nets.has(b) || !padded.has(b)) || nets.has(b) && !padded.has(a)))?.f
}
/** Verlangter Abstand zwischen zwei Kupferteilen nach Netzregeln, Paaren und Ausnahmen einzelner Bauteile; own: Pads mit eigenem Wert */
export function pairLimit(board: Board, rules: DesignRules, nr: NetRules[], A: Owner, B: Owner): { need: number; limit: number; own: Owner[] } {
  const need = pairClearance(nr, A.net, B.net, rules.clearance), pad = (o: Owner) => board.footprints[o.i].pads[o.j]
  const own = [A, B].filter(o => o.kind === 'pad' && pad(o).clearanceOnly && pad(o).clearance)
  let limit = need
  // Eigener Abstand an den Pads einzelner Bauteile (Feinraster) geht vor
  if (own.length) limit = Math.min(need, Math.max(...own.map(o => pad(o).clearance!)))
  else if (rules.partClearance) for (const o of [A, B]) { const pc = o.kind === 'pad' ? rules.partClearance[board.footprints[o.i].ref] : undefined; if (pc !== undefined) limit = Math.min(limit, pc) }
  return { need, limit, own }
}

/** Stellen, an denen Kupfer verschiedener Netze näher als clearance beieinander liegt ('rules' = je Netzpaar nach den Projektregeln, wie die Regelprüfung). gap ≤ 0 = Kurzschluss. Löt- und Netzbrücken zählen nicht. */
export function clashes(board: Board, copper: Copper, clearance: number | 'rules'): Clash[] {
  const out: Clash[] = [], rules = rulesOf(board), nr = clearance === 'rules' ? netRules(board, rules) : [], bridge = bridgeFinder(board)
  for (const p of copper.pairs) {
    const A = copper.owners[p.a], B = copper.owners[p.b]
    if (A.net === B.net || p.gap >= (clearance === 'rules' ? pairLimit(board, rules, nr, A, B).limit - GAP_EPS : clearance - 1e-6) || bridge(A.net, B.net, p.at, board.copperLayers[p.layer])) continue
    out.push({ gap: p.gap, at: p.at, layer: board.copperLayers[p.layer], short: p.gap <= 1e-3, what: `${label(board, A)} ↔ ${label(board, B)}`, nets: [A.net, B.net] })
  }
  return out.sort((a, b) => a.gap - b.gap)
}

/** Komplette Prüfung des Layouts: offene Verbindungen und Abstände. */
export function checkLayout(board: Board, clearance: number | 'rules' = 0.15): LayoutCheck {
  const t0 = Date.now()
  let copper: Copper
  if (clearance === 'rules') {
    const rules = rulesOf(board), nr = netRules(board, rules), space = limitsOf(rules, board).space, reach = (n: number) => Math.max(nr[n]?.clearance ?? rules.clearance, nr[n]?.inner ?? 0, space)
    copper = analyzeCopper(board, Math.max(rules.clearance, space, ...nr.map((_, n) => reach(n))), false, reach)
  } else copper = analyzeCopper(board, clearance)
  const airwires = ratsnest(copper)
  return { airwires, clashes: clashes(board, copper, clearance), openNets: new Set(airwires.map(a => a.net)).size, ms: Date.now() - t0 }
}

/** Offene Verbindungen eines Netzes – wie checkLayout(board).airwires für dieses Netz, aber nur aus dessen Kupfer gerechnet
 * (gleiches Ergebnis in gleicher Reihenfolge; der Autorouter fragt das nach jeder verlegten Verbindung). */
export function netAirwires(board: Board, net: number): Airwire[] {
  return ratsnest(analyzeCopper(board, 0, false, undefined, false, undefined, net)).filter(a => a.net === net)
}
