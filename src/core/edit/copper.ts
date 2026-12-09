// Kupferanalyse für den Layout-Editor: Welche Kupferteile berühren sich, welche kommen sich zu nahe?
// Daraus entstehen die Luftlinien (offene Verbindungen eines Netzes) und die Abstandsverletzungen.
// Rein geometrisch auf den Daten des Board-Modells – Kupferflächen zählen so, wie sie in der Datei gefüllt sind.
import type { Board, Vec2 } from '../model'
import { arcPoints, distToSegment, padPolygon, pointInPoly } from '../geom'
import { copperPairsNative } from '../native/kernels'

export type OwnerKind = 'track' | 'via' | 'pad' | 'zone'
/** Ein zusammenhängendes Kupferteil. i/j: Index im Board (Pad: Bauteil/Pad, Fläche: Zone/Teilfläche). */
export interface Owner {
  kind: OwnerKind; i: number; j: number; net: number
  layers: number[]          // Indizes in board.copperLayers
  pts: Vec2[]               // Anschlusspunkte (Leiterbahnenden, Mittelpunkte)
  poly?: Vec2[]; holes?: Vec2[][]
  box: [number, number, number, number]
}
export interface CopperPair { a: number; b: number; gap: number; at: Vec2; layer: number }
export interface Copper { owners: Owner[]; pairs: CopperPair[] }
export interface Airwire { net: number; a: Vec2; b: Vec2 }
export interface Clash { gap: number; at: Vec2; layer: string; short: boolean; what: string; nets: [number, number] }
export interface LayoutCheck { airwires: Airwire[]; clashes: Clash[]; openNets: number; ms: number }

const cross = (o: Vec2, a: Vec2, b: Vec2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
function intersects(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d)
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
}
/** Kleinster Abstand zweier Strecken samt dem Punkt, an dem er auftritt. */
export function segSeg(a: Vec2, b: Vec2, c: Vec2, d: Vec2): { d: number; p: Vec2 } {
  if (intersects(a, b, c, d)) return { d: 0, p: { x: (a.x + b.x + c.x + d.x) / 4, y: (a.y + b.y + c.y + d.y) / 4 } }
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
  && pointInPoly(p.x, p.y, o.poly) && !(o.holes?.some(h => pointInPoly(p.x, p.y, h)))

const CELL = 1 // mm

/** Sammelt alle Kupferteile und findet Paare, die sich berühren (gleiches Netz) oder näher als maxGap kommen (verschiedene Netze).
 * noNet: auch Kupfer ohne Netz aufnehmen (für die DRC – es muss Abstand zu allen Netzen halten).
 * want: nur diese Paare ausrechnen (z. B. nur solche mit einem Netzspannungsnetz) – spart bei großen Prüfabständen die
 * meiste Zeit; die übrigen Paare fehlen dann im Ergebnis, auch die Berührungen gleicher Netze.
 * onlyNet: nur das Kupfer dieses Netzes (reicht für dessen Luftlinien und Inseln – die hängen nur am eigenen Kupfer). */
export function analyzeCopper(board: Board, maxGap: number, noNet = false, reachOf?: (net: number) => number, allPairs = false, want?: (a: Owner, b: Owner) => boolean, onlyNet?: number): Copper {
  const nl = board.copperLayers.length, all = board.copperLayers.map((_, i) => i)
  const li = new Map(board.copperLayers.map((l, i) => [l, i]))
  const owners: Owner[] = []
  // Primitive: Strecke mit Radius, je Kupferteil
  const ax: number[] = [], ay: number[] = [], bx: number[] = [], by: number[] = [], pr: number[] = [], po: number[] = []
  const prim = (o: number, a: Vec2, b: Vec2, r: number) => { ax.push(a.x); ay.push(a.y); bx.push(b.x); by.push(b.y); pr.push(r); po.push(o) }

  board.tracks.forEach((t, i) => {
    const l = li.get(t.layer); if (l === undefined || (!t.net && !noNet) || (onlyNet !== undefined && t.net !== onlyNet)) return
    const pts = t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]
    owners.push({ kind: 'track', i, j: 0, net: t.net, layers: [l], pts: [t.a, t.b], box: boxOf(pts, t.w / 2) })
    for (let k = 1; k < pts.length; k++) prim(owners.length - 1, pts[k - 1], pts[k], t.w / 2)
  })
  board.vias.forEach((v, i) => {
    if ((!v.net && !noNet) || (onlyNet !== undefined && v.net !== onlyNet)) return
    owners.push({ kind: 'via', i, j: 0, net: v.net, layers: all, pts: [v.at], box: boxOf([v.at], v.d / 2) })
    prim(owners.length - 1, v.at, v.at, v.d / 2)
  })
  board.footprints.forEach((f, i) => f.pads.forEach((p, j) => {
    if (p.type === 'np_thru' || (!p.net && !noNet) || (onlyNet !== undefined && p.net !== onlyNet)) return
    const layers = all.filter(l => p.layers.includes(board.copperLayers[l]))
    const poly = padPolygon(p.at, p.size, p.rot, p.shape, p.rratio)
    if (!layers.length || poly.length < 3) return
    owners.push({ kind: 'pad', i, j, net: p.net, layers, pts: [p.at], poly, box: boxOf(poly) })
    for (let k = 0, q = poly.length - 1; k < poly.length; q = k++) prim(owners.length - 1, poly[q], poly[k], 0)
  }))
  board.zones.forEach((z, i) => {
    const l = li.get(z.layer); if (l === undefined || !z.filled || !z.net || (onlyNet !== undefined && z.net !== onlyNet)) return
    z.polys.forEach((poly, j) => {
      if (poly.length < 3) return
      const holes = z.holes?.[j]
      owners.push({ kind: 'zone', i, j, net: z.net, layers: [l], pts: [], poly, holes, box: boxOf(poly) })
      for (const loop of [poly, ...(holes ?? [])]) for (let k = 0, q = loop.length - 1; k < loop.length; q = k++) prim(owners.length - 1, loop[q], loop[k], 0)
    })
  })

  const N = owners.length
  const found = new Map<number, CopperPair>()
  // Rust-Kern: Raster und Paarsuche (gleiche Paare in gleicher Reihenfolge); mit `want` bleibt es bei TypeScript
  const nat = want ? undefined : copperPairsNative({ ax, ay, bx, by, pr, po }, owners, reachOf ? owners.map(o => reachOf(o.net)) : null, nl, maxGap, allPairs)
  if (nat) for (let j = 0; j < nat.a.length; j++) found.set(nat.a[j] * N + nat.b[j], { a: nat.a[j], b: nat.b[j], gap: nat.gap[j], at: { x: nat.x[j], y: nat.y[j] }, layer: nat.layer[j] })
  // Raster je Lage: jedes Primitiv in die Zellen, die es (samt Radius und halbem Prüfabstand) berührt
  const grids: Map<number, number[]>[] = Array.from({ length: nl }, () => new Map())
  const key = (cx: number, cy: number) => (cx + 20000) * 65536 + (cy + 20000)
  // Mit reachOf prüft jedes Netz bis zu seinem eigenen Abstand (große Abstände einzelner Klassen bremsen dann nicht alles)
  const reach = (o: number) => reachOf ? reachOf(owners[o].net) : maxGap
  if (!nat) for (let p = 0; p < po.length; p++) {
    const g = pr[p] + (reachOf ? reach(po[p]) : maxGap / 2) + 1e-3, len = Math.hypot(bx[p] - ax[p], by[p] - ay[p]), n = Math.max(1, Math.ceil(len / 2))
    const cells = new Set<number>()
    for (let s = 0; s < n; s++) {
      const x0 = ax[p] + (bx[p] - ax[p]) * s / n, y0 = ay[p] + (by[p] - ay[p]) * s / n
      const x1 = ax[p] + (bx[p] - ax[p]) * (s + 1) / n, y1 = ay[p] + (by[p] - ay[p]) * (s + 1) / n
      for (let cx = Math.floor((Math.min(x0, x1) - g) / CELL); cx <= Math.floor((Math.max(x0, x1) + g) / CELL); cx++)
        for (let cy = Math.floor((Math.min(y0, y1) - g) / CELL); cy <= Math.floor((Math.max(y0, y1) + g) / CELL); cy++) cells.add(key(cx, cy))
    }
    for (const l of owners[po[p]].layers) { const grid = grids[l]; for (const c of cells) { const a = grid.get(c); if (a) a.push(p); else grid.set(c, [p]) } }
  }

  // Pads desselben Bauteils: Abstände legt das Bauteil fest – aber gleiche Netze, die sich berühren oder überlappen
  // (z. B. VBUS/GND-Doppelpads der USB-C-Buchse), sind schon verbundenes Kupfer und gehören in die Verbindungsanalyse.
  const relevant = (A: Owner, B: Owner) => (!want || want(A, B)) && (allPairs || !(A.kind === 'zone' && B.kind === 'zone') && !(A.kind === 'pad' && B.kind === 'pad' && A.i === B.i && A.net !== B.net))
  const note = (a: number, b: number, gap: number, at: Vec2, layer: number) => {
    const k = a < b ? a * N + b : b * N + a, old = found.get(k)
    if (!old || gap < old.gap) found.set(k, { a: Math.min(a, b), b: Math.max(a, b), gap, at, layer })
  }
  // Hüllrechteck je Primitiv: Paare, die schon danach weiter auseinander liegen als der Prüfabstand, brauchen keine Rechnung
  const P = po.length
  const x0 = new Float64Array(P), y0 = new Float64Array(P), x1 = new Float64Array(P), y1 = new Float64Array(P)
  for (let p = 0; p < P; p++) { x0[p] = Math.min(ax[p], bx[p]); x1[p] = Math.max(ax[p], bx[p]); y0[p] = Math.min(ay[p], by[p]); y1[p] = Math.max(ay[p], by[p]) }
  // Zwei Primitive teilen sich bei großen Prüfabständen viele Zellen – jedes Paar nur einmal je Lage rechnen
  const done = new Set<number>()
  if (!nat) for (let l = 0; l < nl; l++) {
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
  owners.forEach((o, oi) => { for (const p of o.pts) for (const l of o.layers) { const c = key(Math.floor(p.x / CELL), Math.floor(p.y / CELL)); const a = ptGrid[l].get(c); if (a) a.push(oi); else ptGrid[l].set(c, [oi]) } })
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
        const hit = O.pts.find(p => inFill(p, P))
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
  for (const p of pairs) if (owners[p.a].net === owners[p.b].net && p.gap <= 1e-3) parent[find(p.a)] = find(p.b)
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

/** Stellen, an denen Kupfer verschiedener Netze näher als clearance beieinander liegt. gap ≤ 0 = Kurzschluss. */
export function clashes(board: Board, copper: Copper, clearance: number): Clash[] {
  const out: Clash[] = []
  for (const p of copper.pairs) {
    const A = copper.owners[p.a], B = copper.owners[p.b]
    if (A.net === B.net || p.gap >= clearance - 1e-6) continue
    out.push({ gap: p.gap, at: p.at, layer: board.copperLayers[p.layer], short: p.gap <= 1e-3, what: `${label(board, A)} ↔ ${label(board, B)}`, nets: [A.net, B.net] })
  }
  return out.sort((a, b) => a.gap - b.gap)
}

/** Komplette Prüfung des Layouts: offene Verbindungen und Abstände. */
export function checkLayout(board: Board, clearance = 0.15): LayoutCheck {
  const t0 = Date.now()
  const copper = analyzeCopper(board, clearance)
  const airwires = ratsnest(copper)
  return { airwires, clashes: clashes(board, copper, clearance), openNets: new Set(airwires.map(a => a.net)).size, ms: Date.now() - t0 }
}

/** Offene Verbindungen eines Netzes – wie checkLayout(board).airwires für dieses Netz, aber nur aus dessen Kupfer gerechnet
 * (gleiches Ergebnis in gleicher Reihenfolge; der Autorouter fragt das nach jeder verlegten Verbindung). */
export function netAirwires(board: Board, net: number): Airwire[] {
  return ratsnest(analyzeCopper(board, 0, false, undefined, false, undefined, net)).filter(a => a.net === net)
}
