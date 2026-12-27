// Wegsuche für Leiterbahnen: Die Platine wird je Lage in ein feines Raster gelegt, in dem alles gesperrt ist, wo die
// Mitte einer Leiterbahn dieses Netzes den Regelabstand zu fremdem Kupfer oder zur Kante verletzen würde.
// Darauf sucht A* den kürzesten Weg (waagrecht, senkrecht, 45°), auf Wunsch mit Lagenwechsel über Vias.
// Genutzt vom Leiterbahn-Werkzeug („Hindernissen ausweichen") und von „Netz fertig verlegen".
import { shellAreas } from './shell'
import { isBanned, viaLayers, viaOn, type Board, type Pad, type Track, type Vec2, type Via } from '../model'
import { arcPoints, drillAxis, drillPos, padOutline, padRing, pointInPoly } from '../geom'
import { limitsOf, netRules, padClearance, pairClearance, rulesOf } from '../rules'
import { analyzeCopper, netAirwires, netComponents, segSeg } from './copper'
import { corner45 } from './edit'
import { freeCopper } from './freeCopper'
import { Clearance } from './route/clear'
import { neededWidth } from '../current/ampacity'
import { neckedTracks } from './neck'
import { adoptGrid, astarNative, forgetGrid, routeGridKernel, routeGridNative } from '../native/kernels'

export interface RouteGrid {
  pitch: number; x0: number; y0: number; nx: number; ny: number
  layers: string[]
  /** je Lage: 1 = hier darf die Bahnmitte nicht liegen */
  blocked: Uint8Array[]
  /** 1 = hier darf kein Via sitzen (fehlt, wenn ohne Via-Maße gebaut) */
  viaBlocked: Uint8Array | null
  net: number; w: number; via?: { d: number; drill: number }
}

const r4 = (v: number) => Math.round(v * 1e4) / 1e4

function disc(m: Uint8Array, g: { pitch: number; x0: number; y0: number; nx: number; ny: number }, c: Vec2, r: number, val = 1) {
  const p = g.pitch, iy0 = Math.max(0, Math.floor((c.y - r - g.y0) / p)), iy1 = Math.min(g.ny - 1, Math.floor((c.y + r - g.y0) / p))
  for (let iy = iy0; iy <= iy1; iy++) {
    const dy = g.y0 + (iy + 0.5) * p - c.y, s = r * r - dy * dy; if (s < 0) continue
    const dx = Math.sqrt(s), ix0 = Math.max(0, Math.ceil((c.x - dx - g.x0) / p - 0.5)), ix1 = Math.min(g.nx - 1, Math.floor((c.x + dx - g.x0) / p - 0.5))
    if (ix1 >= ix0) m.fill(val, iy * g.nx + ix0, iy * g.nx + ix1 + 1)
  }
}
/** Höchstzahl der Scheiben je Strecke (gleich in native/kernels/src/grid.rs) */
const MAX_STEPS = 1e7
/** Zahl der Scheiben, mit denen eine Strecke gezeichnet wird. Unendliche oder riesige Längen liefen endlos, NaN fehlte still als Hindernis. */
function discs(g: { pitch: number }, a: Vec2, b: Vec2): number {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / g.pitch))
  if (!(n <= MAX_STEPS)) throw new Error(`Verlegen nicht möglich: Eine Strecke der Platine hat eine unbrauchbare Lage (von ${a.x}/${a.y} nach ${b.x}/${b.y} mm). Das Teil löschen oder in der Quelldatei berichtigen.`)
  return n
}
function capsule(m: Uint8Array, g: RouteGridBase, a: Vec2, b: Vec2, r: number) {
  const n = discs(g, a, b)
  for (let k = 0; k <= n; k++) disc(m, g, { x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n }, r)
}
type RouteGridBase = { pitch: number; x0: number; y0: number; nx: number; ny: number }
function fillPoly(m: Uint8Array, g: RouteGridBase, poly: Vec2[], val: number) {
  if (poly.length < 3) return
  let y0 = Infinity, y1 = -Infinity; for (const q of poly) { y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y) }
  const iy0 = Math.max(0, Math.ceil((y0 - g.y0) / g.pitch - 0.5)), iy1 = Math.min(g.ny - 1, Math.floor((y1 - g.y0) / g.pitch - 0.5))
  const xs: number[] = []
  for (let iy = iy0; iy <= iy1; iy++) {
    const y = g.y0 + (iy + 0.5) * g.pitch; xs.length = 0
    for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; if ((a.y <= y) !== (b.y <= y)) xs.push(a.x + (y - a.y) / (b.y - a.y) * (b.x - a.x)) }
    xs.sort((p, q) => p - q)
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const ix0 = Math.max(0, Math.ceil((xs[i] - g.x0) / g.pitch - 0.5)), ix1 = Math.min(g.nx - 1, Math.floor((xs[i + 1] - g.x0) / g.pitch - 0.5))
      if (ix1 >= ix0) m.fill(val, iy * g.nx + ix0, iy * g.nx + ix1 + 1)
    }
  }
}

/**
 * Zeichenbefehle des Rasteraufbaus. Karten: 0..nl−1 Lagen, nl Via-Karte, nl+1 Grundkarte (Rand), nl+2 Hilfskarte.
 * Zwei Fassungen mit gleicher Wirkung: `TsOps` zeichnet sofort, `CmdOps` schreibt eine Befehlsliste für den Rust-Kern
 * (native/kernels/src/grid.rs), der sie in derselben Reihenfolge abarbeitet – die Reihenfolge zählt, `fill` überschreibt.
 */
interface GridOps {
  disc(m: number, c: Vec2, r: number, val?: number): void
  capsule(m: number, a: Vec2, b: Vec2, r: number): void
  poly(m: number, pts: Vec2[], val: number): void
  fill(m: number, val: number): void
  /** Grundkarte (nl+1) in Karte m kopieren */
  copyEdge(m: number): void
  /** eigenes Pad auf Lage l wieder freigeben, außer wo die Grundkarte sperrt */
  ownFree(l: number, pts: Vec2[]): void
}
class TsOps implements GridOps {
  constructor(private g: RouteGridBase, private maps: Uint8Array[]) {}
  disc(m: number, c: Vec2, r: number, val = 1) { disc(this.maps[m], this.g, c, r, val) }
  capsule(m: number, a: Vec2, b: Vec2, r: number) { capsule(this.maps[m], this.g, a, b, r) }
  poly(m: number, pts: Vec2[], val: number) { fillPoly(this.maps[m], this.g, pts, val) }
  fill(m: number, val: number) { this.maps[m].fill(val) }
  copyEdge(m: number) { this.maps[m].set(this.maps[this.maps.length - 2]) }
  ownFree(l: number, pts: Vec2[]) {
    const base = this.g, pitch = base.pitch, free = this.maps[this.maps.length - 1], edge = this.maps[this.maps.length - 2]
    fillPoly(free, base, pts, 1)
    let y0 = Infinity, y1 = -Infinity, x0 = Infinity, x1 = -Infinity
    for (const q of pts) { y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x) }
    const iy0 = Math.max(0, Math.floor((y0 - base.y0) / pitch)), iy1 = Math.min(base.ny - 1, Math.ceil((y1 - base.y0) / pitch))
    const ix0 = Math.max(0, Math.floor((x0 - base.x0) / pitch)), ix1 = Math.min(base.nx - 1, Math.ceil((x1 - base.x0) / pitch))
    const m = this.maps[l]
    for (let iy = iy0; iy <= iy1; iy++) for (let ix = ix0; ix <= ix1; ix++) { const k = iy * base.nx + ix; if (free[k]) { free[k] = 0; if (!edge[k]) m[k] = 0 } }
  }
}
class CmdOps implements GridOps {
  a = new Float64Array(1 << 14); n = 0
  constructor(readonly pitch: number) {}
  private room(k: number) { if (this.n + k > this.a.length) { const b = new Float64Array(Math.max(2 * this.a.length, this.n + k)); b.set(this.a.subarray(0, this.n)); this.a = b } }
  private put(...v: number[]) { this.room(v.length); for (const x of v) this.a[this.n++] = x }
  private pts(v: Vec2[]) { this.room(2 * v.length); const a = this.a; let n = this.n; for (const q of v) { a[n++] = q.x; a[n++] = q.y } this.n = n }
  disc(m: number, c: Vec2, r: number, val = 1) { this.put(0, m, val, c.x, c.y, r) }
  capsule(m: number, a: Vec2, b: Vec2, r: number) { this.put(1, m, a.x, a.y, b.x, b.y, r, discs(this, a, b)) }
  poly(m: number, pts: Vec2[], val: number) { this.put(2, m, val, pts.length); this.pts(pts) }
  fill(m: number, val: number) { this.put(3, m, val) }
  copyEdge(m: number) { this.put(4, m) }
  ownFree(l: number, pts: Vec2[]) { this.put(5, l, pts.length); this.pts(pts) }
}

let nativeGridFailed = false

/** Ausschnitt mit festem Rastermaß; margin: Zuschlag für die Rundung aufs Raster (Standard 0,75 × Raster). Wer nur von Zellenmitte zu Zellenmitte fährt, kommt mit weit weniger aus. */
export interface GridArea { minX: number; minY: number; maxX: number; maxY: number; pitch: number; margin?: number }

/**
 * Sperrkarte für eine Leiterbahn des Netzes `net` mit Breite `w`. Mit `via` entsteht zusätzlich die Karte der Stellen,
 * an denen ein Via dieser Größe auf allen Lagen Platz hat. Gegossene Flächen (mit Vorgabe) zählen nicht als Hindernis –
 * sie werden nach dem Verlegen neu gefüllt; feste Kupferformen fremder Netze schon. Eigene Pads sind betretbar
 * (`ownFree`); ohne das ist auch im eigenen Pad gesperrt, wo eine Bahn dieser Breite fremdem Kupfer zu nahe käme.
 */
export function buildRouteGrid(board: Board, net: number, w: number, via?: { d: number; drill: number }, maxCells = 1.5e6, ownFree = true, area?: GridArea): RouteGrid {
  const rules = rulesOf(board), nr = netRules(board, rules), bb = area ?? board.bbox
  const W = bb.maxX - bb.minX, H = bb.maxY - bb.minY
  const pitch = Math.max(area?.pitch ?? 0.05, Math.sqrt(Math.max(area ? 0 : 1, W * H) / maxCells))
  const base: RouteGridBase = { pitch, x0: bb.minX, y0: bb.minY, nx: Math.max(1, Math.ceil(W / pitch)), ny: Math.max(1, Math.ceil(H / pitch)) }
  const n = base.nx * base.ny, margin = area?.margin ?? pitch * 0.75
  const clr = (other: number) => pairClearance(nr, net, other, rules.clearance)
  const layers = board.copperLayers, NL = layers.length, VIA = NL, EDGE = NL + 1
  // Rust-Kern: Befehle sammeln und dort zeichnen (gleiche Bytes); sonst gleich hier in TypeScript
  const cmd = !nativeGridFailed && routeGridKernel() ? new CmdOps(pitch) : null
  const maps = cmd ? [] : [...layers.map(() => new Uint8Array(n)), via ? new Uint8Array(n) : new Uint8Array(0), new Uint8Array(n), new Uint8Array(n)]
  const ops: GridOps = cmd ?? new TsOps(base, maps)
  // Grundkarte: außerhalb der Platine, Ausschnitte und Kantenabstand
  const edgeMap = (m: number, r: number) => {
    ops.fill(m, 1)
    if (board.outline[0]) ops.poly(m, board.outline[0], 0); else ops.fill(m, 0)
    for (const cut of board.outline.slice(1)) ops.poly(m, cut, 1)
    for (const loop of board.outline) for (let i = 0; i < loop.length; i++) ops.capsule(m, loop[i], loop[(i + 1) % loop.length], r)
  }
  const half = w / 2 + margin, fab = limitsOf(rules, board), npth = fab.npthToTrack, pitchPad = Math.max(0.3, fab.holeToHolePad)
  edgeMap(EDGE, rules.edge + half)
  for (let l = 0; l < NL; l++) ops.copyEdge(l)
  const viaR = via ? via.d / 2 + margin : 0
  // Bohrungswand zu fremder Bahn: zählt nur, wenn der Kupferring schmal ist
  const viaWall = via ? via.drill / 2 + fab.viaToTrack + margin : 0
  if (via) edgeMap(VIA, rules.edge + viaR)
  const li = (l: string) => layers.indexOf(l)
  /** Kupfer eintragen: in die Bahnkarte der Lage und – über alle Lagen – in die Via-Karte */
  const poly = (l: number, p: Pad, c: number) => {
    ops.poly(l, padOutline(p, c + half), 1)
    if (via) ops.poly(VIA, padOutline(p, c + viaR), 1)
  }
  for (const t of board.tracks) {
    if (t.net === net) continue
    const l = li(t.layer); if (l < 0) continue
    let pts = t.m ? arcPoints(t.a, t.m, t.b, 0.15) : [t.a, t.b]
    if (pts.length < 2) pts = [t.a, t.m!, t.b] // Bogen aus unbrauchbaren Zahlen: discs() meldet ihn
    const c = clr(t.net)
    for (let k = 1; k < pts.length; k++) { ops.capsule(l, pts[k - 1], pts[k], t.w / 2 + c + half); if (via) ops.capsule(VIA, pts[k - 1], pts[k], t.w / 2 + Math.max(c + viaR, viaWall)) }
  }
  // Sperrbereiche (z. B. unter einer Funkantenne): keine Bahn und kein Via hinein – Fläche plus Rand der Bahnbreite
  for (const k of board.pourCutouts ?? []) {
    if (k.poly.length < 3 || k.own !== undefined && k.own === net) continue
    if (isBanned(k, 'track')) for (let l = 0; l < NL; l++) if (k.layer === '*' || k.layer === layers[l]) {
      ops.poly(l, k.poly, 1)
      for (let i = 0; i < k.poly.length; i++) ops.capsule(l, k.poly[i], k.poly[(i + 1) % k.poly.length], half)
    }
    if (via && isBanned(k, 'via')) { ops.poly(VIA, k.poly, 1); for (let i = 0; i < k.poly.length; i++) ops.capsule(VIA, k.poly[i], k.poly[(i + 1) % k.poly.length], viaR) }
  }
  for (const s of shellAreas(board)) if (!s.nets.has(net)) {
    const l = li(s.layer); if (l < 0) continue
    ops.poly(l, s.poly, 1); if (via) ops.poly(VIA, s.poly, 1)
    for (let i = 0; i < s.poly.length; i++) { ops.capsule(l, s.poly[i], s.poly[(i + 1) % s.poly.length], half); if (via) ops.capsule(VIA, s.poly[i], s.poly[(i + 1) % s.poly.length], viaR) }
  }
  for (const v of board.vias) {
    if (v.net !== net) { const c = clr(v.net); for (let l = 0; l < NL; l++) if (viaOn(v, layers[l], board)) ops.disc(l, v.at, Math.max(v.d / 2 + c, v.drill / 2 + fab.viaToTrack) + half); if (via) ops.disc(VIA, v.at, v.d / 2 + c + viaR) }
    // Bohrung zu Bohrung, auch im eigenen Netz
    if (via) ops.disc(VIA, v.at, Math.max(v.d / 2 + via.d / 2 + 0.1, (v.drill + via.drill) / 2 + 0.3))
  }
  // Zeichnungen und Texte auf Kupfer: Hindernis für alle Netze, die sie nicht berühren dürfen
  for (const g of freeCopper(board)) if (!g.nets.has(net)) for (const l of g.layers) {
    if (g.poly) { ops.poly(l, g.poly, 1); if (via) ops.poly(VIA, g.poly, 1) }
    for (const s of g.segs) { ops.capsule(l, s.a, s.b, s.r + clr(0) + half); if (via) ops.capsule(VIA, s.a, s.b, s.r + clr(0) + viaR) }
  }
  const own: { l: number; poly: Vec2[] }[] = []
  for (const f of board.footprints) for (const p of f.pads) {
    if (p.type === 'np_thru') {
      // Bohrung ohne Kupfer: Abstand der Regeln, mindestens der des Fertigers; Langlöcher in ihrer wahren Form
      const h = p.drill ? drillAxis(p) : { a: p.at, b: p.at, r: Math.max(p.size.x, p.size.y) / 2 }, r = h.r + Math.max(clr(0), npth)
      for (let l = 0; l < NL; l++) ops.capsule(l, h.a, h.b, r + half); if (via) ops.capsule(VIA, h.a, h.b, r + viaR + 0.1)
      continue
    }
    const ls = p.type === 'thru' ? layers.map((_, i) => i) : p.layers.map(li).filter(i => i >= 0)
    if (p.net !== net || !net) { const c = padClearance(rules, clr(p.net), f.ref, p); for (const l of ls) poly(l, p, c); if (p.type === 'thru' && p.drill && padRing(p) + c < fab.pthToTrack - 1e-6) { const h = drillAxis(p); for (const l of ls) ops.capsule(l, h.a, h.b, h.r + fab.pthToTrack + half) } }
    else {
      for (const l of ls) own.push({ l, poly: padOutline(p) })
      // kein Via in eigene Pads
      if (via) ops.poly(VIA, padOutline(p, viaR + 0.1), 1)
    }
    if (via && p.drill) ops.disc(VIA, drillPos(p), (Math.max(p.drill.d, p.drill.w ?? 0) + via.drill) / 2 + pitchPad + margin)
  }
  for (const z of board.zones) {
    // gegossene Flächen werden nach dem Verlegen neu gefüllt – außer Leistungsflächen (firm): Sie tragen den Strom und
    // dürfen von fremden Bahnen nicht zerschnitten werden
    if (z.net === net || !z.filled || (z.pour !== undefined && !board.pours?.[z.pour]?.firm)) continue
    const l = li(z.layer); if (l < 0) continue
    const c = clr(z.net)
    z.polys.forEach((pl, i) => {
      // Löcher bleiben gesperrt (vorsichtige Seite): Fläche füllen, Rand um den Abstand aufweiten
      ops.poly(l, pl, 1); if (via) ops.poly(VIA, pl, 1)
      for (const loop of [pl, ...(z.holes?.[i] ?? [])]) for (let k = 0; k < loop.length; k++) { ops.capsule(l, loop[k], loop[(k + 1) % loop.length], c + half); if (via) ops.capsule(VIA, loop[k], loop[(k + 1) % loop.length], c + viaR) }
    })
  }
  // Eigene Pads sind immer betretbar (sonst käme man von engen Pads nicht los) – außer außerhalb der Platine
  if (ownFree) for (const o of own) ops.ownFree(o.l, o.poly)
  // Strompfade: Innenlagen sind dünner und kühlen schlechter – reicht die Breite dort nicht, bleibt das Netz außen
  const amps = nr[net]?.current
  if (amps && amps > 0) for (let l = 0; l < NL; l++) if (layers[l] !== 'F.Cu' && layers[l] !== 'B.Cu' && neededWidth(board, layers[l], amps) > w + 1e-6) ops.fill(l, 1)
  const nat = cmd ? routeGridNative(base, NL, !!via, cmd.a, cmd.n) : undefined
  if (cmd && !nat) { nativeGridFailed = true; return buildRouteGrid(board, net, w, via, maxCells, ownFree, area) }
  const grid: RouteGrid = { ...base, layers, blocked: nat ? nat.blocked : maps.slice(0, NL), viaBlocked: nat ? nat.viaBlocked : via ? maps[VIA] : null, net, w, via }
  if (nat) adoptGrid(grid)
  return grid
}
const cellOf = (g: RouteGrid, p: Vec2): [number, number] => [Math.min(g.nx - 1, Math.max(0, Math.floor((p.x - g.x0) / g.pitch))), Math.min(g.ny - 1, Math.max(0, Math.floor((p.y - g.y0) / g.pitch)))]
const centre = (g: RouteGrid, ix: number, iy: number): Vec2 => ({ x: r4(g.x0 + (ix + 0.5) * g.pitch), y: r4(g.y0 + (iy + 0.5) * g.pitch) })
const inside = (g: RouteGrid, p: Vec2) => p.x >= g.x0 && p.y >= g.y0 && p.x < g.x0 + g.nx * g.pitch && p.y < g.y0 + g.ny * g.pitch

/** Ist die gerade Strecke a–b auf der Lage frei? (abgetastet im halben Rastermaß) */
export function segmentFree(g: RouteGrid, layer: string, a: Vec2, b: Vec2): boolean {
  const m = g.blocked[g.layers.indexOf(layer)]; if (!m) return false
  const L = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(L / (g.pitch / 2)))
  for (let k = 0; k <= n; k++) {
    const p = { x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n }
    if (!inside(g, p)) return false
    const [ix, iy] = cellOf(g, p); if (m[iy * g.nx + ix]) return false
  }
  return true
}
/** gesperrte Länge auf der Strecke (Schritte wie segmentFree) */
function blockedLen(g: RouteGrid, layer: string, a: Vec2, b: Vec2): number {
  const m = g.blocked[g.layers.indexOf(layer)], L = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(L / (g.pitch / 2))); let bad = 0
  for (let k = 0; k <= n; k++) { const p = { x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n }, [ix, iy] = cellOf(g, p); if (!m || !inside(g, p) || m[iy * g.nx + ix]) bad++ }
  return bad * L / n
}
export const pathFree = (g: RouteGrid, layer: string, pts: Vec2[]) => pts.every((p, i) => !i || segmentFree(g, layer, pts[i - 1], p))

/**
 * Zellenweg zu wenigen 45°-Stücken straffen: von jedem Punkt so weit springen, wie ein Knick-Weg frei bleibt. Mit `pen`
 * (Zellen mit Aufpreis) darf die Abkürzung nicht länger über solche Zellen laufen als der Weg, den sie ersetzt.
 */
function pull(g: RouteGrid, layer: string, pts: Vec2[], diagFirst: boolean, pen?: Uint8Array): Vec2[] {
  // erst gerade Läufe zusammenfassen
  const v: Vec2[] = []
  for (const p of pts) {
    if (v.length >= 2) { const a = v[v.length - 2], b = v[v.length - 1]; if (Math.abs((b.x - a.x) * (p.y - b.y) - (b.y - a.y) * (p.x - b.x)) < 1e-7 && (b.x - a.x) * (p.x - b.x) + (b.y - a.y) * (p.y - b.y) > 0) v.pop() }
    if (!v.length || Math.hypot(p.x - v[v.length - 1].x, p.y - v[v.length - 1].y) > 1e-7) v.push(p)
  }
  const out: Vec2[] = [v[0]]
  const push = (p: Vec2) => { if (Math.hypot(p.x - out[out.length - 1].x, p.y - out[out.length - 1].y) > 1e-6) out.push(p) }
  // Länge über Zellen mit Aufpreis, entlang einer Strecke und aufsummiert entlang des Zellenwegs
  const penLen = (a: Vec2, b: Vec2) => {
    if (!pen) return 0
    const L = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(L / (g.pitch / 2)))
    let c = 0
    for (let k = 0; k < n; k++) { const [ix, iy] = cellOf(g, { x: a.x + (b.x - a.x) * (k + 0.5) / n, y: a.y + (b.y - a.y) * (k + 0.5) / n }); if (pen[iy * g.nx + ix]) c++ }
    return c * L / n
  }
  const P = [0]; for (let k = 1; k < v.length; k++) P.push(P[k - 1] + penLen(v[k - 1], v[k]))
  const fits = (a: number, c: Vec2, b: number) => segmentFree(g, layer, v[a], c) && segmentFree(g, layer, c, v[b]) && (!pen || penLen(v[a], c) + penLen(c, v[b]) <= P[b] - P[a] + g.pitch)
  let i = 0
  while (i < v.length - 1) {
    let best = -1, knee: Vec2 | null = null, miss = 0
    for (let j = i + 1; j < v.length && miss < 14; j++) {
      let k: Vec2 | null = null
      for (const df of [diagFirst, !diagFirst]) { const c = corner45(v[i], v[j], df); if (fits(i, c, j)) { k = c; break } }
      if (k) { best = j; knee = k; miss = 0 } else miss++
    }
    // kein freier Knick: trotzdem im 45°-Raster bleiben (das Stück ist höchstens eine Zelle lang)
    if (best < 0 || !knee) { const [k0, k1] = [diagFirst, !diagFirst].map(df => corner45(v[i], v[i + 1], df)), shut = (c: Vec2) => blockedLen(g, layer, v[i], c) + blockedLen(g, layer, c, v[i + 1]), k = shut(k1) < shut(k0) ? k1 : k0; push({ x: r4(k.x), y: r4(k.y) }); push(v[i + 1]); i++; continue }
    push({ x: r4(knee.x), y: r4(knee.y) }); push(v[best]); i = best
  }
  // gerade Läufe, die beim Zusammensetzen entstanden sind, verschmelzen
  const res: Vec2[] = []
  for (const p of out) {
    if (res.length >= 2) { const a = res[res.length - 2], b = res[res.length - 1]; if (Math.abs((b.x - a.x) * (p.y - b.y) - (b.y - a.y) * (p.x - b.x)) < 1e-7 && (b.x - a.x) * (p.x - b.x) + (b.y - a.y) * (p.y - b.y) > 0) res.pop() }
    res.push(p)
  }
  return res
}

export interface FoundPath { runs: { layer: string; pts: Vec2[] }[]; vias: Vec2[]; length: number }
export interface FindOptions {
  /** Lagenwechsel über Vias zulassen (braucht ein Raster mit Via-Maßen) */
  vias?: boolean
  /** Suchfenster: so viele mm um das Rechteck aus Start und Ziel (ohne Angabe: ganze Platine) */
  window?: number
  /** Weglänge, die ein Via „kostet" (mm) */
  viaCost?: number
  diagFirst?: boolean
  maxNodes?: number
  /** Aufpreis je Schritt (in Zellen) auf gesperrten Zellen dieser Karten (je Lage, gleiches Raster): dort nur, wenn es sein muss */
  penalty?: { blocked: Uint8Array[]; cost: number }
}

const DX = [1, -1, 0, 0, 1, 1, -1, -1], DY = [0, 0, 1, -1, 1, -1, 1, -1]

/** Kürzester freier Weg von `from` (auf einer der Lagen `fromLayers`) nach `to` (auf einer der Lagen `toLayers`). */
export function findPath(g: RouteGrid, from: Vec2, fromLayers: string[], to: Vec2, toLayers: string[], o: FindOptions = {}): FoundPath | null {
  if (!inside(g, from) || !inside(g, to)) return null
  const [sx, sy] = cellOf(g, from), [tx, ty] = cellOf(g, to)
  const fl = fromLayers.map(l => g.layers.indexOf(l)).filter(l => l >= 0), tl = new Set(toLayers.map(l => g.layers.indexOf(l)).filter(l => l >= 0))
  if (!fl.length || !tl.size) return null
  const useVias = !!o.vias && !!g.viaBlocked && g.layers.length > 1
  const pad = o.window === undefined ? Infinity : o.window / g.pitch
  const wx0 = Math.max(0, Math.floor(Math.min(sx, tx) - pad)), wx1 = Math.min(g.nx - 1, Math.ceil(Math.max(sx, tx) + pad))
  const wy0 = Math.max(0, Math.floor(Math.min(sy, ty) - pad)), wy1 = Math.min(g.ny - 1, Math.ceil(Math.max(sy, ty) + pad))
  const W = wx1 - wx0 + 1, H = wy1 - wy0 + 1, NL = g.layers.length, N = W * H * NL
  const viaCost = (o.viaCost ?? 6) / g.pitch
  const maxNodes = o.maxNodes ?? 4e6
  // Rust-Kern (gleiches Ergebnis, deutlich schneller); ohne ihn die TypeScript-Fassung
  const nat = astarNative(g, sx, sy, tx, ty, fl, tl, useVias, wx0, wx1, wy0, wy1, viaCost, o.penalty, maxNodes)
  const nodes = nat === undefined ? astarTs() : nat ? Array.from(nat) : null
  if (!nodes) return null
  function astarTs(): number[] | null {
  const gs = new Float32Array(N).fill(Infinity), came = new Int32Array(N).fill(-1), closed = new Uint8Array(N)
  const id = (l: number, ix: number, iy: number) => (l * H + (iy - wy0)) * W + (ix - wx0)
  const hx = (ix: number, iy: number) => { const dx = Math.abs(ix - tx), dy = Math.abs(iy - ty); return (Math.max(dx, dy) + 0.41421356 * Math.min(dx, dy)) * 1.001 }
  // Binärer Heap über (f, Knoten)
  const hf: number[] = [], hn: number[] = []
  const hpush = (f: number, nd: number) => { let i = hf.length; hf.push(f); hn.push(nd); while (i > 0) { const p = (i - 1) >> 1; if (hf[p] <= f) break; hf[i] = hf[p]; hn[i] = hn[p]; i = p } hf[i] = f; hn[i] = nd }
  const hpop = (): number => {
    const top = hn[0], f = hf.pop()!, nd = hn.pop()!
    if (hf.length) { let i = 0; const n = hf.length; for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && hf[c + 1] < hf[c]) c++; if (hf[c] >= f) break; hf[i] = hf[c]; hn[i] = hn[c]; i = c } hf[i] = f; hn[i] = nd }
    return top
  }
  for (const l of fl) { if (g.blocked[l][sy * g.nx + sx]) continue; const s = id(l, sx, sy); gs[s] = 0; hpush(hx(sx, sy), s) }
  let goal = -1, count = 0
  while (hf.length) {
    const cur = hpop(); if (closed[cur]) continue
    closed[cur] = 1
    const l = Math.floor(cur / (W * H)), rem = cur - l * W * H, iy = Math.floor(rem / W) + wy0, ix = rem % W + wx0
    if (ix === tx && iy === ty && tl.has(l)) { goal = cur; break }
    if (++count > maxNodes) break
    const m = g.blocked[l], gc = gs[cur], pm = o.penalty?.blocked[l]
    for (let d = 0; d < 8; d++) {
      const nx = ix + DX[d], ny = iy + DY[d]
      if (nx < wx0 || nx > wx1 || ny < wy0 || ny > wy1 || m[ny * g.nx + nx]) continue
      // schräg nur, wenn beide Nachbarn frei sind (keine Ecke schneiden)
      if (d >= 4 && (m[iy * g.nx + nx] || m[ny * g.nx + ix])) continue
      const nd = id(l, nx, ny); if (closed[nd]) continue
      const ng = gc + (d < 4 ? 1 : 1.41421356) * (pm && pm[ny * g.nx + nx] ? 1 + o.penalty!.cost : 1)
      if (ng < gs[nd]) { gs[nd] = ng; came[nd] = cur; hpush(ng + hx(nx, ny), nd) }
    }
    if (useVias && !g.viaBlocked![iy * g.nx + ix]) for (let l2 = 0; l2 < NL; l2++) {
      if (l2 === l || g.blocked[l2][iy * g.nx + ix]) continue
      const nd = id(l2, ix, iy); if (closed[nd]) continue
      const ng = gc + viaCost
      if (ng < gs[nd]) { gs[nd] = ng; came[nd] = cur; hpush(ng + hx(ix, iy), nd) }
    }
  }
  if (goal < 0) return null
  const nodes: number[] = []; for (let c = goal; c >= 0; c = came[c]) nodes.push(c)
  return nodes.reverse()
  }
  const runs: { layer: string; pts: Vec2[] }[] = [], vias: Vec2[] = []
  let curL = -1
  for (const nd of nodes) {
    const l = Math.floor(nd / (W * H)), rem = nd - l * W * H, c = centre(g, rem % W + wx0, Math.floor(rem / W) + wy0)
    if (l !== curL) { if (curL >= 0) vias.push(c); runs.push({ layer: g.layers[l], pts: [] }); curL = l }
    runs[runs.length - 1].pts.push(c)
  }
  // genaue Endpunkte statt der Zellenmitten
  runs[0].pts[0] = { x: from.x, y: from.y }
  const last = runs[runs.length - 1]; if (last.pts.length > 1 || runs.length === 1) last.pts[last.pts.length - 1] = { x: to.x, y: to.y }; else last.pts.push({ x: to.x, y: to.y })
  if (runs[0].pts.length === 1 && runs.length > 1 && vias.length) runs[0].pts.push(vias[0])
  let length = 0
  for (const r of runs) { r.pts = pull(g, r.layer, r.pts, !!o.diagFirst, o.penalty?.blocked[g.layers.indexOf(r.layer)]); for (let i = 1; i < r.pts.length; i++) length += Math.hypot(r.pts[i].x - r.pts[i - 1].x, r.pts[i].y - r.pts[i - 1].y) }
  return { runs: runs.filter(r => r.pts.length > 1), vias, length }
}

/**
 * Weg für das Leiterbahn-Werkzeug auf einer Lage: der übliche Knick, solange er frei ist, sonst der kürzeste Weg um die
 * Hindernisse. `blocked` = es gibt keinen freien Weg (dann kommt der gerade Knick zurück, die Regelprüfung meldet ihn).
 */
export function routeAround(g: RouteGrid, layer: string, from: Vec2, to: Vec2, diagFirst: boolean): { pts: Vec2[]; detour: boolean; blocked: boolean } {
  const direct = [from, corner45(from, to, diagFirst), to]
  if (pathFree(g, layer, direct)) return { pts: direct, detour: false, blocked: false }
  const alt = [from, corner45(from, to, !diagFirst), to]
  if (pathFree(g, layer, alt)) return { pts: alt, detour: false, blocked: false }
  const f = findPath(g, from, [layer], to, [layer], { window: 12, diagFirst, maxNodes: 4e5 })
  if (f && f.runs.length === 1) return { pts: f.runs[0].pts, detour: true, blocked: false }
  return { pts: direct, detour: false, blocked: true }
}

export const pathTracks = (pts: Vec2[], layer: string, w: number, net: number): Track[] =>
  pts.slice(1).map((p, i) => ({ layer, a: pts[i], b: p, w, net })).filter(t => Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y) > 1e-6)

// ---------- ein Netz fertig verlegen ----------

export interface AutoRouteOptions {
  /** kurze Verbindungen ohne Weg noch einmal auf feinem Raster suchen (für einzelne Netze, kostet Zeit) */
  fine?: boolean
  w: number; via: { d: number; drill: number }; vias?: boolean
  /** Sollbreite des Netzes, wenn w nur ein schmaler Notbehelf ist: wo sie Platz hat, wird die Bahn so breit */
  full?: number
  /** vor jeder Verbindung abgefragt: true = aufhören, das bis dahin Verlegte bleibt */
  stop?: () => boolean
}
export interface AutoRouteResult { board: Board; routed: number; open: number; tracks: number; vias: number; ms: number }

/**
 * Schmal gefundenen Weg verbreitern: Abschnitte, auf denen die Sollbreite frei ist (`gw` ohne freie eigene Pads – dort, wo
 * eine breite Bahn den Nachbarpins zu nahe käme, bleibt sie schmal), werden breit. Schmal bleiben nur Engstellen und der Hals
 * am Pad; breite Abschnitte, die kürzer als ihre Breite wären, lohnen nicht. Teilungspunkte liegen auf den Strecken, die
 * Richtungen (0°/45°/90°) bleiben.
 */
function widenRun(gw: RouteGrid, layer: string, pts: Vec2[], w: number, full: number): { pts: Vec2[]; w: number }[] {
  const m = gw.blocked[gw.layers.indexOf(layer)]
  if (!m || pts.length < 2) return [{ pts, w }]
  const free = (p: Vec2) => { if (!inside(gw, p)) return false; const [ix, iy] = cellOf(gw, p); return !m[iy * gw.nx + ix] }
  // Abtastpunkte im halben Rastermaß; corner = Eckpunkt des Wegs
  const s: { p: Vec2; f: boolean; corner: boolean }[] = []
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (gw.pitch / 2)))
    for (let k = i === 1 ? 0 : 1; k <= n; k++) { const p = k === 0 ? a : k === n ? b : { x: r4(a.x + (b.x - a.x) * k / n), y: r4(a.y + (b.y - a.y) * k / n) }; s.push({ p, f: free(p), corner: k === 0 || k === n }) }
  }
  // Abschnitte gleicher Art; die Grenze liegt immer auf einem freien Punkt (dort passen beide Breiten)
  type Run = { i: number; j: number; wide: boolean }
  let runs: Run[] = []
  for (let k = 1; k < s.length; k++) {
    const wide = s[k - 1].f && s[k].f, last = runs[runs.length - 1]
    if (last && last.wide === wide) last.j = k; else runs.push({ i: k - 1, j: k, wide })
  }
  const len = (r: Run) => { let L = 0; for (let k = r.i + 1; k <= r.j; k++) L += Math.hypot(s[k].p.x - s[k - 1].p.x, s[k].p.y - s[k - 1].p.y); return L }
  for (const r of runs) if (r.wide && len(r) < full) r.wide = false
  runs = runs.reduce<Run[]>((acc, r) => { const l = acc[acc.length - 1]; if (l && l.wide === r.wide) l.j = r.j; else acc.push({ ...r }); return acc }, [])
  if (!runs.some(r => r.wide)) return [{ pts, w }]
  // Punkte eines Abschnitts: Anfang, die Ecken des Wegs dazwischen, Ende
  const line = (r: Run) => {
    const out: Vec2[] = []
    for (let k = r.i; k <= r.j; k++) if (k === r.i || k === r.j || s[k].corner) { const p = s[k].p; if (!out.length || Math.hypot(p.x - out[out.length - 1].x, p.y - out[out.length - 1].y) > 1e-6) out.push(p) }
    return out
  }
  return runs.map(r => ({ pts: line(r), w: r.wide ? full : w })).filter(r => r.pts.length > 1)
}

/** Kupferlagen, auf denen das Netz an diesem Punkt Kupfer hat (Pad, Via oder Leiterbahn). */
function layersAt(b: Board, p: Vec2, net: number): string[] {
  const near = (q: Vec2, tol = 0.02) => Math.hypot(q.x - p.x, q.y - p.y) <= tol
  const out = new Set<string>()
  for (const v of b.vias) if (v.net === net && near(v.at)) for (const l of viaLayers(v, b.copperLayers)) out.add(l)
  for (const f of b.footprints) for (const pd of f.pads) if (pd.net === net && pd.type !== 'np_thru' && near(pd.at)) { if (pd.type === 'thru') return b.copperLayers; for (const l of pd.layers) if (l.endsWith('.Cu')) out.add(l) }
  for (const t of b.tracks) if (t.net === net && (near(t.a) || near(t.b))) out.add(t.layer)
  return [...out].filter(l => b.copperLayers.includes(l))
}

/** feiner Nachversuch: Raster in mm, längste Luftlinie in mm */
const FINE = { pitch: 0.0125, span: 10 }
/**
 * Verlegt die offenen Verbindungen eines Netzes: kürzeste zuerst, mit Lagenwechsel über Vias, ohne fremdes Kupfer
 * anzutasten. Was keinen freien Weg findet, bleibt offen.
 */
export function autoRouteNet(board: Board, net: number, o: AutoRouteOptions): AutoRouteResult {
  const t0 = Date.now()
  // schmaler Notbehelf: wo die Sollbreite Platz hat, wird der gefundene Weg breit (neues Kupfer gehört zum eigenen Netz und
  // ändert diese Karte nicht)
  // das Raster rundet: verbreiterte Stücke genau gegen die Platine nachrechnen
  let cl: Clearance | null = null; const exact = () => cl ??= new Clearance(board)
  const wide = o.full !== undefined && o.full > o.w + 1e-6 ? buildRouteGrid(board, net, o.full, o.via, undefined, false) : null
  // als Letztes gebaut: Mit dem Rust-Kern liegt dieses Raster dann schon im Puffer der Suche
  const g = buildRouteGrid(board, net, o.w, o.via)
  let b = board, routed = 0, nTracks = 0, nVias = 0
  const failed = new Set<string>(), tried = new Set<string>(), key = (a: Vec2, c: Vec2) => `${a.x.toFixed(3)},${a.y.toFixed(3)}|${c.x.toFixed(3)},${c.y.toFixed(3)}`
  for (let guard = 0; guard < 400 && !o.stop?.(); guard++) {
    const open = netAirwires(b, net).filter(a => !failed.has(key(a.a, a.b))).sort((p, q) => Math.hypot(p.a.x - p.b.x, p.a.y - p.b.y) - Math.hypot(q.a.x - q.b.x, q.a.y - q.b.y))
    if (!open.length) break
    const a = open[0], k = key(a.a, a.b), la = layersAt(b, a.a, net), lb = layersAt(b, a.b, net)
    const span = Math.hypot(a.a.x - a.b.x, a.a.y - a.b.y)
    // Luftlinie ohne Länge oder schon einmal verlegt und trotzdem noch offen: weitere Versuche ändern nichts – überspringen
    if ((span < 1e-4 && la.some(l => lb.includes(l))) || tried.has(k)) { failed.add(k); continue }
    tried.add(k)
    // mit Sollbreite: Zellen, auf denen sie keinen Platz hat, kosten Aufpreis – der Weg sucht sich die breite Gasse und wird
    // nur dort schmal, wo es nicht anders geht (am Pad, an Engstellen)
    const penalty = wide ? { blocked: wide.blocked, cost: 4 } : undefined
    let f = la.length && lb.length ? findPath(g, a.a, la, a.b, lb, { vias: o.vias !== false, window: Math.max(8, span * 0.6), penalty }) : null
    if (!f && la.length && lb.length) f = findPath(g, a.a, la, a.b, lb, { vias: o.vias !== false, penalty })
    // Die Luftlinie verbindet die zwei nächsten Punkte der beiden Kupferstücke – oft zwei Pads, die eingeschlossen sind
    // (verschränkte USB-C-Pads), obwohl ein Via oder Bahnende desselben Stücks frei liegt: andere Punktpaare probieren
    if (!f) {
      const comps = [...(netComponents(analyzeCopper(b, 0, false, undefined, false, undefined, net)).get(net)?.values() ?? [])]
      const has = (c: { pts: Vec2[] }, p: Vec2) => c.pts.some(q => Math.abs(q.x - p.x) < 1e-6 && Math.abs(q.y - p.y) < 1e-6)
      const ca = comps.find(c => has(c, a.a)), cb = comps.find(c => has(c, a.b))
      if (ca && cb && ca !== cb) {
        const pairs = ca.pts.flatMap(p => cb.pts.map(q => ({ p, q, d: Math.hypot(p.x - q.x, p.y - q.y) }))).filter(x => key(x.p, x.q) !== k && key(x.q, x.p) !== k).sort((x, y) => x.d - y.d)
        const seen = new Set<string>()
        for (const x of pairs) {
          const kk = key(x.p, x.q); if (seen.has(kk)) continue; seen.add(kk)
          if (seen.size > 8) break
          const lp = layersAt(b, x.p, net), lq = layersAt(b, x.q, net)
          if (lp.length && lq.length) f = findPath(g, x.p, lp, x.q, lq, { vias: o.vias !== false, window: Math.max(8, x.d * 0.6), penalty })
          if (f) break
        }
      }
    }
    // Engstellen, die genau den Regelabstand haben, verschwinden im 0,05-mm-Raster samt Zuschlag: rund um die kurze offene
    // Verbindung noch einmal fein suchen
    if (o.fine && !f && la.length && lb.length && span < FINE.span) {
      const m = Math.max(1.5, span * 0.6), area = { minX: Math.min(a.a.x, a.b.x) - m, minY: Math.min(a.a.y, a.b.y) - m, maxX: Math.max(a.a.x, a.b.x) + m, maxY: Math.max(a.a.y, a.b.y) + m, pitch: FINE.pitch }
      f = findPath(buildRouteGrid(b, net, o.w, o.via, 1.5e6, true, area), a.a, la, a.b, lb, { vias: o.vias !== false }); forgetGrid()
    }
    if (!f) { failed.add(k); continue }
    // an kleinen Pads (Feinraster) nur das letzte Stück schmal (Einschnürung) – der Rest behält die volle Breite,
    // sonst liefe ein Strompfad über seine ganze Länge so schmal wie das kleinste Pad
    const pieces = (r: { layer: string; pts: Vec2[] }) => wide ? widenRun(wide, r.layer, r.pts, o.w, o.full!).map(x => x.w <= o.w || x.pts.every((p, i) => !i || exact().free(r.layer, x.pts[i - 1], p, x.w, net)) ? x : { ...x, w: o.w }) : [{ pts: r.pts, w: o.w }]
    const tracks = f.runs.flatMap(r => pieces(r).flatMap(p => neckedTracks(b, p.pts, r.layer, p.w, net).tracks)), vias: Via[] = f.vias.map(at => ({ at, d: o.via.d, drill: o.via.drill, net }))
    b = { ...b, tracks: [...b.tracks, ...tracks], vias: [...b.vias, ...vias], edited: true }
    // neue Vias sperren ihre Umgebung für weitere Vias
    if (g.viaBlocked) { for (const v of vias) disc(g.viaBlocked, g, v.at, Math.max(o.via.d + 0.1, o.via.drill + 0.3)); forgetGrid() }
    routed++; nTracks += tracks.length; nVias += vias.length
  }
  const open = netAirwires(b, net).length
  return { board: b, routed, open, tracks: nTracks, vias: nVias, ms: Date.now() - t0 }
}

// ---------- Pads an eine Fläche anbinden ----------

export interface FanoutOptions { w: number; via: { d: number; drill: number }; /** wie weit das Via höchstens vom Pad weg sitzen darf (mm) */ reach?: number }
export interface FanoutResult { board: Board; added: number; done: number; failed: { ref: string; pad: string; at: Vec2 }[]; reason?: string }

/** Führen Leiterbahnen des Netzes vom Punkt aus (über höchstens ein paar Stücke, nicht weiter als maxLen) zu einem Via? */
function reachesVia(b: Board, net: number, layer: string, from: Vec2, maxLen: number): boolean {
  const near = (p: Vec2, q: Vec2) => Math.hypot(p.x - q.x, p.y - q.y) <= 0.02
  const ts = b.tracks.filter(t => t.net === net && t.layer === layer)
  let front: { p: Vec2; len: number }[] = [{ p: from, len: 0 }]
  const used = new Set<number>()
  for (let hop = 0; hop < 4 && front.length; hop++) {
    const next: typeof front = []
    for (const f of front) ts.forEach((t, i) => {
      if (used.has(i)) return
      const o = near(t.a, f.p) ? t.b : near(t.b, f.p) ? t.a : null; if (!o) return
      const len = f.len + Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y); if (len > maxLen) return
      used.add(i); next.push({ p: o, len })
    })
    if (next.some(f => b.vias.some(v => v.net === net && near(v.at, f.p)))) return true
    front = next
  }
  return false
}

/** SMD-Pads eines Flächennetzes, die noch kein Via haben (Auswahl wie fanoutPads; ein Kühlpad mit eigenen Bohrungen ist schon angebunden) */
export function padsToFan(board: Board, net: number, reach = 3): { ref: string; pad: Pad; layer: string }[] {
  const planes = new Set([...board.zones, ...(board.pours ?? [])].filter(z => z.net === net && board.copperLayers.includes(z.layer)).map(z => z.layer)), out: { ref: string; pad: Pad; layer: string }[] = []
  if (!planes.size) return out
  for (const f of board.footprints) for (const p of f.pads) {
    if (p.net !== net || p.type !== 'smd') continue
    const layer = p.layers.find(l => l.endsWith('.Cu') && board.copperLayers.includes(l))
    if (!layer || planes.has(layer) && planes.size === 1) continue
    const r = Math.max(p.size.x, p.size.y) / 2, near = (q: Vec2) => Math.hypot(q.x - p.at.x, q.y - p.at.y) <= r
    if (board.vias.some(v => v.net === net && near(v.at)) || f.pads.some(q => q !== p && q.net === net && q.type === 'thru' && near(q.at)) || reachesVia(board, net, layer, p.at, reach + 1)) continue
    out.push({ ref: f.ref, pad: p, layer })
  }
  return out
}

/**
 * Bindet die SMD-Pads eines Netzes über ein kurzes Stück Leiterbahn und ein Via an seine Fläche auf einer anderen Lage an
 * (typisch: Masse-Pads oben an die Massefläche unten). Jedes Via sitzt nur dort, wo es samt Zuleitung den Regelabstand
 * zu fremdem Kupfer hält – möglichst nah am Pad und vom Bauteil weg. Pads ohne freien Platz bleiben stehen und werden
 * gemeldet. Bereits angebundene Pads (Via am Pad oder Zuleitung zu einem Via) bleiben unverändert.
 */
export function fanoutPads(board: Board, net: number, o: FanoutOptions): FanoutResult {
  // Lagen mit Fläche: gefüllte und vorgegebene – eine Fläche unten, die noch nichts berührt, fällt beim Füllen als Insel
  // weg; gerade sie soll das Anbinden erst erreichen
  const planes = new Set([...board.zones, ...(board.pours ?? [])].filter(z => z.net === net && board.copperLayers.includes(z.layer)).map(z => z.layer))
  if (!planes.size) return { board, added: 0, done: 0, failed: [], reason: 'Das Netz hat keine Fläche' }
  const g = buildRouteGrid(board, net, o.w, o.via)
  const reach = o.reach ?? 3, clr0 = rulesOf(board).clearance
  const near = (p: Vec2, q: Vec2, d: number) => Math.hypot(p.x - q.x, p.y - q.y) <= d
  let b = board, added = 0, done = 0
  const failed: FanoutResult['failed'] = []
  for (const f of board.footprints) for (const p of f.pads) {
    if (p.net !== net || p.type !== 'smd') continue
    const layer = p.layers.find(l => l.endsWith('.Cu') && board.copperLayers.includes(l))
    if (!layer || planes.has(layer) && planes.size === 1) continue
    const r = Math.max(p.size.x, p.size.y) / 2
    // schon angebunden?
    if (b.vias.some(v => v.net === net && near(v.at, p.at, r))) continue
    if (reachesVia(b, net, layer, p.at, reach + 1)) continue
    const out = { x: p.at.x - f.at.x, y: p.at.y - f.at.y }, ol = Math.hypot(out.x, out.y) || 1
    const w = Math.min(o.w, Math.min(p.size.x, p.size.y))
    const gw = w < o.w ? buildRouteGrid(b, net, w, o.via) : g
    // Fluchtwege der Nachbarpins (gerade vom eigenen Bauteil weg): Via und Zuleitung sollen sie nicht versperren – auch die
    // der Nachbarbauteile, sonst sitzt das Via in der Gasse zwischen zwei dicht gestellten Bauteilen (Reihe von
    // Kondensatoren und Widerständen am Pin eines ICs) genau dort, wo deren Signale hindurch müssen
    const axis = (q: Vec2, c: Vec2) => { const dx = q.x - c.x, dy = q.y - c.y; return Math.abs(dx) > Math.abs(dy) ? { x: Math.sign(dx), y: 0 } : { x: 0, y: Math.sign(dy) || 1 } }
    const keep = o.via.d / 2 + clr0 + 0.15, keepW = w / 2 + clr0 + 0.15
    // Ein Fluchtweg, der auf dieses Pad zuläuft, endet vor ihm (samt Abstand der Zuleitung) – weiter käme der Nachbar dort
    // ohnehin nicht, und sonst versperrte schon jede Zuleitung, die am Pad beginnt, den Weg
    const rays = board.footprints.flatMap(fp => fp.pads.filter(q => q !== p && q.net && q.net !== net && q.type !== 'np_thru' && Math.hypot(q.at.x - p.at.x, q.at.y - p.at.y) < 2.5).map(q => {
      const u = axis(q.at, fp.at), dx = p.at.x - q.at.x, dy = p.at.y - q.at.y, along = dx * u.x + dy * u.y, side = Math.abs(dx * u.y - dy * u.x)
      const len = along > 0 && side < r + keepW ? Math.min(2.5, along - r - keepW) : 2.5
      return { a: q.at, b: { x: q.at.x + u.x * len, y: q.at.y + u.y * len }, len }
    })).filter(x => x.len > 0.05)
    const blocksEscape = (pts: Vec2[]) => rays.some(r => segSeg(r.a, r.b, pts[2], pts[2]).d < keep || segSeg(r.a, r.b, pts[1], pts[2]).d < keepW || segSeg(r.a, r.b, pts[0], pts[1]).d < keepW)
    // Kandidaten: Zellen im Umkreis, nach Weglänge und Richtung (vom Bauteil weg bevorzugt)
    const [cx, cy] = cellOf(gw, p.at), n = Math.ceil(reach / gw.pitch), step = Math.max(1, Math.round(0.05 / gw.pitch))
    const cand: { c: Vec2; cost: number }[] = []
    for (let iy = cy - n; iy <= cy + n; iy += step) for (let ix = cx - n; ix <= cx + n; ix += step) {
      if (ix < 0 || iy < 0 || ix >= gw.nx || iy >= gw.ny || gw.viaBlocked![iy * gw.nx + ix] || g.viaBlocked![iy * g.nx + ix]) continue
      const c = centre(gw, ix, iy), d = Math.hypot(c.x - p.at.x, c.y - p.at.y); if (d > reach) continue
      const dot = ((c.x - p.at.x) * out.x + (c.y - p.at.y) * out.y) / ol / (d || 1)
      cand.push({ c, cost: d * (1.3 - 0.3 * dot) })
    }
    cand.sort((a, c) => a.cost - c.cost)
    let hit: { pts: Vec2[]; c: Vec2 } | null = null
    // erst Plätze, die keinem Nachbarpin den Weg nehmen, dann notfalls die übrigen
    for (const strict of [true, false]) {
      for (const { c } of cand.slice(0, 1500)) {
        for (const df of [false, true]) { const pts = [p.at, corner45(p.at, c, df), c]; if ((!strict || !blocksEscape(pts)) && pathFree(gw, layer, pts)) { hit = { pts, c }; break } }
        if (hit) break
      }
      if (hit) break
    }
    if (!hit) { failed.push({ ref: f.ref, pad: p.num, at: p.at }); continue }
    b = { ...b, tracks: [...b.tracks, ...pathTracks(hit.pts, layer, w, net)], vias: [...b.vias, { at: hit.c, d: o.via.d, drill: o.via.drill, net }], edited: true }
    for (const m of [g, gw]) disc(m.viaBlocked!, m, hit.c, Math.max(o.via.d + 0.1, o.via.drill + 0.3) + o.via.d / 2)
    forgetGrid()
    added++; done++
  }
  return { board: b, added, done, failed }
}

/** Dog-Bone: Stichleitung vom Pad zu einem Via davor (escapeInterleaved) */
export interface Bone { net: number; via: Vec2; pad: Vec2; padR: number; layer: string; stub: Track[]; around: number }

/**
 * Verschränkte Pads (USB-C: D− D+ D− D+ in einer Reihe): Ein Pad, dessen beide Nachbarn in der Reihe zu einem anderen
 * Netz gehören, wird eingeschlossen, sobald dieses Netz seine zwei Pads direkt vor der Reihe verbindet – dann passt dort
 * weder Bahn noch Via. Deshalb bekommen die Pads des eingeschlossenen Netzes vorher je eine kurze Stichleitung gerade aus
 * der Reihe heraus und ein Via („Dog-Bone"); verbunden wird über die andere Lage. Je verschränktem Paar nur ein Netz.
 * Nur, solange die Pads des Netzes hier noch frei sind, und nur bei Reihen in 0°/45°/90°.
 */
export function escapeInterleaved(board: Board, nets: number[], o: { width: (net: number) => number; via: { d: number; drill: number } }): { board: Board; added: number; bones: Bone[] } {
  const rules = rulesOf(board), nr = netRules(board, rules), want = new Set(nets), bones: Bone[] = []
  let b = board
  if (board.copperLayers.length < 2) return { board, added: 0, bones }
  const octi = (v: Vec2) => Math.abs(v.x) < 1e-6 || Math.abs(v.y) < 1e-6 || Math.abs(Math.abs(v.x) - Math.abs(v.y)) < 1e-6
  for (const f of board.footprints) {
    const smd = f.pads.filter(p => p.type === 'smd' && p.layers.some(l => board.copperLayers.includes(l)))
    const done = new Set<number>()   // Netze dieses Bauteils mit Dog-Bones
    /** Nachbarn in der Reihe: nächstes Pad, Reihenrichtung daraus; je Seite das nächste Pad an anderer Stelle */
    const row = (p: Pad) => {
      const others = smd.filter(q => q !== p && Math.hypot(q.at.x - p.at.x, q.at.y - p.at.y) > 0.05 && q.layers.some(l => p.layers.includes(l)))
      if (!others.length) return null
      const q0 = others.reduce((m, q) => Math.hypot(q.at.x - p.at.x, q.at.y - p.at.y) < Math.hypot(m.at.x - p.at.x, m.at.y - p.at.y) ? q : m)
      const d0 = Math.hypot(q0.at.x - p.at.x, q0.at.y - p.at.y), u = { x: (q0.at.x - p.at.x) / d0, y: (q0.at.y - p.at.y) / d0 }
      const inRow = others.map(q => ({ q, s: (q.at.x - p.at.x) * u.x + (q.at.y - p.at.y) * u.y, t: Math.abs((q.at.x - p.at.x) * u.y - (q.at.y - p.at.y) * u.x) })).filter(x => x.t < 0.1)
      const lo = inRow.filter(x => x.s < 0).sort((a, c) => c.s - a.s)[0], hi = inRow.filter(x => x.s > 0).sort((a, c) => a.s - c.s)[0]
      return { u, lo: lo?.q, hi: hi?.q, pitch: d0 }
    }
    /** Hängt schon eine Leiterbahn des Netzes am Pad? (dann ist dort schon verlegt – nichts dazubauen) */
    const used = (q: Pad) => b.tracks.some(t => t.net === q.net && [t.a, t.b].some(e => Math.abs(e.x - q.at.x) <= Math.max(q.size.x, q.size.y) / 2 && Math.abs(e.y - q.at.y) <= Math.max(q.size.x, q.size.y) / 2))
    for (const p of smd) {
      const N = p.net
      if (!N || !want.has(N) || done.has(N)) continue
      const r = row(p)
      if (!r?.lo || !r.hi || !r.lo.net || r.lo.net !== r.hi.net || r.lo.net === N || !want.has(r.lo.net) || done.has(r.lo.net)) continue
      // nur echt verschränkt: beide Netze haben hier mehrere Pads (eines muss ums andere herum), Pads schmaler als die Teilung
      const mine = smd.filter(x => x.net === N)
      if (mine.length < 2 || Math.min(p.size.x, p.size.y) >= r.pitch || mine.some(used)) continue
      done.add(N)
      // das eingeschlossene Pad bekommt sein Via dicht vor der Reihe, die übrigen Pads des Netzes weiter draußen: Das andere
      // Netz läuft dazwischen um das erste Via herum (Via + Bahn + zweimal Abstand), sonst schlössen zwei Vias auf gleicher
      // Höhe dessen Pad zwischen sich ein
      const clr = pairClearance(nr, N, r.lo.net, rules.clearance), room = o.via.d + 2 * clr + Math.max(rules.trackWidth, o.width(r.lo.net)) + 0.1
      for (const q of [p, ...mine.filter(x => x !== p)]) {
        const rq = row(q); if (!rq) continue
        const layer = q.layers.find(l => b.copperLayers.includes(l))!
        // gerade aus der Reihe heraus, vom Bauteil weg; schräge Reihen (gedrehtes Bauteil) und unklare Seite: nichts
        let v = { x: -rq.u.y, y: rq.u.x }
        const side = (q.at.x - f.at.x) * v.x + (q.at.y - f.at.y) * v.y
        if (!octi(v) || Math.abs(side) < 1e-3) continue
        if (side < 0) v = { x: -v.x, y: -v.y }
        // Sollbreite des Netzes, am Pad eingeschnürt wie beim Verlegen (neckedTracks)
        const ext = Math.max(q.size.x, q.size.y) / 2, full = o.width(N), neck = Math.min(full, Math.min(q.size.x, q.size.y))
        const gn = buildRouteGrid(b, N, neck, o.via), gf = full > neck + 1e-9 ? buildRouteGrid(b, N, full, o.via) : gn
        const neckLen = Math.max(1, ext + 0.6)
        let hit: Vec2 | null = null
        for (let k = 0; k <= 30 && !hit; k++) {
          const dist = ext + clr + o.via.d / 2 + (q === p ? 0 : room) + k * 0.05, at = { x: r4(q.at.x + v.x * dist), y: r4(q.at.y + v.y * dist) }
          if (!inside(gn, at)) break
          const [ix, iy] = cellOf(gn, at), mid = { x: r4(q.at.x + v.x * Math.min(dist, neckLen)), y: r4(q.at.y + v.y * Math.min(dist, neckLen)) }
          if (!gn.viaBlocked![iy * gn.nx + ix] && pathFree(gn, layer, [q.at, mid]) && (dist <= neckLen || pathFree(gf, layer, [mid, at]))) hit = at
        }
        if (!hit) continue
        const stub = neckedTracks(b, [q.at, hit], layer, full, N).tracks
        b = { ...b, tracks: [...b.tracks, ...stub], vias: [...b.vias, { at: hit, d: o.via.d, drill: o.via.drill, net: N }], edited: true }
        bones.push({ net: N, via: hit, pad: q.at, padR: ext, layer, stub, around: r.lo.net })
      }
    }
  }
  return { board: b, added: bones.length, bones }
}

/**
 * Dog-Bones nach dem Verlegen aufräumen – sie wurden nur für den Fall gesetzt, dass das Netz um das Nachbarnetz herum muss:
 * Hängt am Via eine Bahn einer anderen Lage, bleibt alles. Sonst kommt das Via weg; die Stichleitung bleibt nur, wenn eine
 * andere Bahn an ihr hängt (am Via oder unterwegs), sonst geht sie mit. Entfernt werden nur die Stücke, die
 * escapeInterleaved selbst gelegt hat (gleiche Enden, Lage, Breite) – nie Bahnen des Routers auf derselben Strecke.
 */
export function dropUnusedBones(b: Board, bones: Bone[]): Board {
  const at = (p: Vec2, q: Vec2) => Math.abs(p.x - q.x) < 1e-4 && Math.abs(p.y - q.y) < 1e-4
  const same = (t: Track, s: Track) => t.net === s.net && t.layer === s.layer && Math.abs(t.w - s.w) < 1e-6 && ((at(t.a, s.a) && at(t.b, s.b)) || (at(t.a, s.b) && at(t.b, s.a)))
  for (const x of bones) {
    const stub = new Set<number>()
    for (const s of x.stub) { const i = b.tracks.findIndex((t, k) => !stub.has(k) && same(t, s)); if (i >= 0) stub.add(i) }
    const others = b.tracks.filter((t, i) => t.net === x.net && !stub.has(i))
    const atVia = others.filter(t => at(t.a, x.via) || at(t.b, x.via))
    if (atVia.some(t => t.layer !== x.layer)) continue
    // hängt unterwegs (außerhalb des Pads) etwas an der Stichleitung?
    const onStub = (p: Vec2) => segSeg(p, p, x.pad, x.via).d < 1e-4 && Math.hypot(p.x - x.pad.x, p.y - x.pad.y) > x.padR + 1e-4
    const keepStub = atVia.length > 0 || others.some(t => t.layer === x.layer && (onStub(t.a) || onStub(t.b)))
    b = { ...b, tracks: keepStub ? b.tracks : b.tracks.filter((_, i) => !stub.has(i)), vias: b.vias.filter(v => !(v.net === x.net && at(v.at, x.via))) }
  }
  return b
}

// ---------- Inseln einer Fläche über Vias anbinden ----------

export interface StitchResult { board: Board; added: number; /** Teile des Netzes mit Pads, die danach noch getrennt sind (1 = alles verbunden) */ parts: number }

/**
 * Bindet abgetrennte Teile eines Netzes mit Fläche über Vias an: Ein Flächenstück, das samt seinen Pads keine Verbindung
 * zum Rest des Netzes hat (Insel, z. B. von Leiterbahnen eingeschlossen), bekommt ein Via dort, wo auf einer anderen Lage
 * eine Fläche desselben Netzes liegt, die zu einem anderen Teil gehört – bevorzugt zum größten. Das Via liegt ganz in
 * beiden Flächen, hält den Regelabstand zu fremdem Kupfer und sitzt möglichst nah an den Pads der Insel.
 * Arbeitet auf den gefüllten Flächen; danach neu füllen (das Via wird eigenes Kupfer der Fläche).
 */
export function stitchIslands(board: Board, net: number, via: { d: number; drill: number }): StitchResult {
  if (!net || board.copperLayers.length < 2) return { board, added: 0, parts: 0 }
  const { owners, pairs } = analyzeCopper(board, 0)
  const parent = owners.map((_, i) => i)
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i] } return i }
  for (const p of pairs) if (owners[p.a].net === net && owners[p.b].net === net && p.gap <= 1e-3) parent[find(p.a)] = find(p.b)
  owners.forEach((o, i) => { if (o.link !== undefined && o.net === net) parent[find(i)] = find(o.link) })
  const pads = new Map<number, Vec2[]>()
  owners.forEach((o, i) => { if (o.net === net && o.kind === 'pad') { const r = find(i); pads.set(r, [...(pads.get(r) ?? []), ...o.pts]) } })
  const zones = owners.map((o, i) => i).filter(i => owners[i].net === net && owners[i].kind === 'zone')
  const partsLeft = () => pads.size
  if (pads.size < 2 || !zones.length) return { board, added: 0, parts: pads.size }
  const g = buildRouteGrid(board, net, 0.1, via)
  const vb = g.viaBlocked!
  // ganz in der Fläche: Mitte und Rand des Vias (8 Punkte) innen, in keinem Loch
  const ring = Array.from({ length: 8 }, (_, k) => ({ x: Math.cos(k * Math.PI / 4) * (via.d / 2 + 0.02), y: Math.sin(k * Math.PI / 4) * (via.d / 2 + 0.02) }))
  const inZone = (z: number, c: Vec2) => { const o = owners[z]; return [{ x: 0, y: 0 }, ...ring].every(d => { const x = c.x + d.x, y = c.y + d.y; return x >= o.box[0] && x <= o.box[2] && y >= o.box[1] && y <= o.box[3] && pointInPoly(x, y, o.poly!) && !o.holes?.some(h => pointInPoly(x, y, h)) }) }
  const step = Math.max(1, Math.round(0.1 / g.pitch))
  let b = board, added = 0
  // kleinste Teile zuerst; Ziel bevorzugt der Teil mit den meisten Pads
  const order = [...pads.keys()].sort((p, q) => pads.get(p)!.length - pads.get(q)!.length)
  for (const root of order) {
    if (partsLeft() < 2) break
    const r = find(root), mine = pads.get(r)!
    const big = [...pads.keys()].sort((p, q) => pads.get(q)!.length - pads.get(p)!.length)[0]
    // der größte Teil sucht nicht selbst: seine Flächenpaare mit den übrigen wurden von deren Seite schon geprüft
    if (r === big) continue
    let hit: { c: Vec2; other: number } | null = null
    for (const z of zones.filter(z => find(z) === r)) {
      const Z = owners[z]
      const others = zones.filter(y => find(y) !== r && pads.has(find(y)) && owners[y].layers[0] !== Z.layers[0] && owners[y].box[0] <= Z.box[2] && owners[y].box[2] >= Z.box[0] && owners[y].box[1] <= Z.box[3] && owners[y].box[3] >= Z.box[1])
        .sort((p, q) => (find(q) === big ? 1 : 0) - (find(p) === big ? 1 : 0))
      for (const y of others) {
        const Y = owners[y], x0 = Math.max(Z.box[0], Y.box[0]), x1 = Math.min(Z.box[2], Y.box[2]), y0 = Math.max(Z.box[1], Y.box[1]), y1 = Math.min(Z.box[3], Y.box[3])
        const [ix0, iy0] = cellOf(g, { x: x0, y: y0 }), [ix1, iy1] = cellOf(g, { x: x1, y: y1 })
        const cand: { c: Vec2; d: number }[] = []
        for (let iy = iy0; iy <= iy1; iy += step) for (let ix = ix0; ix <= ix1; ix += step) {
          if (vb[iy * g.nx + ix]) continue
          const c = centre(g, ix, iy)
          cand.push({ c, d: Math.min(...mine.map(p => Math.hypot(p.x - c.x, p.y - c.y))) })
        }
        cand.sort((p, q) => p.d - q.d)
        for (const { c } of cand.slice(0, 2500)) if (inZone(z, c) && inZone(y, c)) { hit = { c, other: y }; break }
        if (hit) break
      }
      if (hit) break
    }
    if (!hit) continue
    b = { ...b, vias: [...b.vias, { at: hit.c, d: via.d, drill: via.drill, net }], edited: true }
    disc(vb, g, hit.c, Math.max(via.d + 0.1, via.drill + 0.3))
    // zusammengelegte Teile zählen ihre Pads gemeinsam
    const to = find(hit.other); parent[r] = to; pads.set(to, [...(pads.get(to) ?? []), ...mine]); pads.delete(r)
    added++
  }
  return { board: b, added, parts: partsLeft() }
}

/**
 * Passt ein Via an diese Stelle? Prüft Regelabstand zu fremdem Kupfer auf allen Lagen, Kantenabstand und Abstand zu
 * anderen Bohrungen. Gegossene Flächen zählen nicht (sie werden um das Via herum neu gefüllt). Liefert den Grund, wenn nicht.
 */
export function viaFits(board: Board, at: Vec2, net: number, via: { d: number; drill: number }): { ok: boolean; why?: string } {
  const g = buildRouteGrid(board, net, 0.1, via)
  if (!inside(g, at)) return { ok: false, why: 'außerhalb der Platine' }
  const [ix, iy] = cellOf(g, at)
  if (!g.viaBlocked![iy * g.nx + ix]) return { ok: true }
  const ownPad = board.footprints.some(f => f.pads.some(p => p.net === net && Math.hypot(p.at.x - at.x, p.at.y - at.y) <= Math.max(p.size.x, p.size.y) / 2 + via.d / 2))
  return { ok: false, why: ownPad ? 'zu nah am oder im eigenen Pad – neben das Pad setzen und mit einer kurzen Leiterbahn anbinden' : 'zu nah an fremdem Kupfer, an einer Bohrung oder an der Platinenkante' }
}
