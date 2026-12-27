// Kupfer eines Netzes als Graph: Knoten an Bahnenden, Abzweigen, Vias und Pads. Daraus kommen Weg, Knicke und
// Widerstand je Verbindung – gemessen am wirklich verlegten Kupfer.
import type { Board, Vec2, Via } from '../model'
import { viaLayers } from '../model'
import { distToSegment, pointInPoly } from '../geom'
import { D, inZone, lerp, type NetPad, type Seg } from './common'

/** len: Weg in mm; w: Breite des Bahnstücks (nur kind 'track') */
export interface Edge { a: number; b: number; len: number; w: number; layer: string; kind: 'track' | 'join' | 'via' }
export interface Node { p: Vec2; l: string }
export interface NetGraph { nodes: Node[]; edges: Edge[]; adj: { to: number; e: number }[][]; /** Knoten je Pad, in der Reihenfolge der Eingabe */ pad: number[]; /** erster Knoten hinter den Bahnknoten */ tracks: number; /** Kupferlagen je Via, in der Reihenfolge der Eingabe (Sacklöcher reichen nicht überall hin) */ on: string[][] }

export function netGraph(board: Board, segs: Seg[], vias: Via[], pads: NetPad[]): NetGraph {
  const nodes: Node[] = [], edges: Edge[] = [], cells = new Map<string, number[]>(), C = 0.05
  const node = (p: Vec2, l: string): number => {
    const x = Math.floor(p.x / C), y = Math.floor(p.y / C)
    for (let i = x - 1; i <= x + 1; i++) for (let j = y - 1; j <= y + 1; j++) for (const k of cells.get(`${l}|${i}|${j}`) ?? []) if (Math.abs(nodes[k].p.x - p.x) < 0.03 && Math.abs(nodes[k].p.y - p.y) < 0.03) return k
    const k = nodes.push({ p, l }) - 1, key = `${l}|${x}|${y}`, c = cells.get(key); if (c) c.push(k); else cells.set(key, [k])
    return k
  }
  // Stücke an Abzweigen und Vias teilen: Schnittpunkte nach x sortiert, damit lange Netze nicht jedes gegen jedes prüfen
  const cuts = new Map<string, Vec2[]>(), cut = (l: string, p: Vec2) => { const c = cuts.get(l); if (c) c.push(p); else cuts.set(l, [p]) }
  for (const s of segs) { cut(s.layer, s.a); cut(s.layer, s.b) }
  const on = vias.map(v => viaLayers(v, board.copperLayers))
  vias.forEach((v, i) => { for (const l of on[i]) if (cuts.has(l)) cut(l, v.at) })
  for (const c of cuts.values()) c.sort((a, b) => a.x - b.x)
  const from = (c: Vec2[], x: number) => { let lo = 0, hi = c.length; while (lo < hi) { const m = (lo + hi) >> 1; if (c[m].x < x) lo = m + 1; else hi = m } return lo }
  const seen = new Set<string>(), wide: number[] = []
  for (const s of segs) {
    const ts = [0, 1], c = cuts.get(s.layer)!, h = s.w / 2, x1 = Math.max(s.a.x, s.b.x) + h
    for (let k = from(c, Math.min(s.a.x, s.b.x) - h); k < c.length && c[k].x <= x1; k++) {
      const t = ((c[k].x - s.a.x) * (s.b.x - s.a.x) + (c[k].y - s.a.y) * (s.b.y - s.a.y)) / (s.len * s.len)
      if (t * s.len > 0.02 && (1 - t) * s.len > 0.02 && distToSegment(c[k], s.a, s.b) <= h) ts.push(t)
    }
    ts.sort((a, b) => a - b)
    for (let i = 1; i < ts.length; i++) {
      if ((ts[i] - ts[i - 1]) * s.len <= 1e-3) continue
      const A = lerp(s.a, s.b, ts[i - 1]), B = lerp(s.a, s.b, ts[i]), a = node(A, s.layer), b = node(B, s.layer), key = a < b ? `${a}-${b}` : `${b}-${a}`
      wide[a] = Math.max(wide[a] ?? 0, s.w); wide[b] = Math.max(wide[b] ?? 0, s.w)
      if (a !== b && !seen.has(key)) { seen.add(key); edges.push({ a, b, len: D(A, B), w: s.w, layer: s.layer, kind: 'track' }) }
    }
  }
  const tracks = nodes.length
  // Enden, die sich nur überlappen (nicht am selben Punkt treffen)
  const order = nodes.map((_, i) => i).sort((i, j) => nodes[i].p.x - nodes[j].p.x), reach = Math.max(0, ...segs.map(s => s.w)) / 2
  for (let x = 0; x < order.length; x++) for (let y = x + 1; y < order.length; y++) {
    const i = order[x], j = order[y]; if (nodes[j].p.x - nodes[i].p.x > reach) break
    if (nodes[i].l !== nodes[j].l) continue
    const d = D(nodes[i].p, nodes[j].p); if (d <= Math.min(wide[i], wide[j]) / 2) edges.push({ a: i, b: j, len: d, w: 0, layer: nodes[i].l, kind: 'join' })
  }
  const sorted = order.map(i => nodes[i].p), near = (p: Vec2, r: number, f: (i: number) => void) => { for (let k = from(sorted, p.x - r); k < order.length && sorted[k].x <= p.x + r; k++) f(order[k]) }
  vias.forEach((v, i) => { const k = nodes.push({ p: v.at, l: 'via' }) - 1; near(v.at, v.d / 2, j => { const d = D(nodes[j].p, v.at); if (d < v.d / 2 && on[i].includes(nodes[j].l)) edges.push({ a: k, b: j, len: d, w: 0, layer: nodes[j].l, kind: 'via' }) }) })
  const pad = pads.map(x => {
    const k = nodes.push({ p: x.p.at, l: 'pad' }) - 1, r = Math.hypot(x.p.size.x, x.p.size.y)
    near(x.p.at, r, j => { if (x.layers.has(nodes[j].l) && pointInPoly(nodes[j].p.x, nodes[j].p.y, x.poly)) edges.push({ a: k, b: j, len: D(nodes[j].p, x.p.at), w: 0, layer: nodes[j].l, kind: 'join' }) })
    vias.forEach((v, i) => { if (on[i].some(l => x.layers.has(l)) && pointInPoly(v.at.x, v.at.y, x.poly)) edges.push({ a: k, b: tracks + i, len: D(v.at, x.p.at), w: 0, layer: '', kind: 'join' }) })
    return k
  })
  const adj: NetGraph['adj'] = nodes.map(() => []); edges.forEach((e, i) => { adj[e.a].push({ to: e.b, e: i }); adj[e.b].push({ to: e.a, e: i }) })
  return { nodes, edges, adj, pad, tracks, on }
}
/** Kürzeste Wege von einem Knoten aus; cost je Kante. from[k] = [Vorgänger, Kante] */
export function shortest(g: NetGraph, start: number, cost: (e: Edge) => number): { dist: Float64Array; from: [number, number][] } {
  const dist = new Float64Array(g.nodes.length).fill(Infinity), from: [number, number][] = g.nodes.map(() => [-1, -1]), heap: [number, number][] = [[0, start]]; dist[start] = 0
  const push = (x: [number, number]) => { let i = heap.push(x) - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p } }
  const pop = (): [number, number] => { const r = heap[0], l = heap.pop()!; if (heap.length) { heap[0] = l; for (let i = 0; ;) { const a = 2 * i + 1, b = a + 1; let m = i; if (a < heap.length && heap[a][0] < heap[m][0]) m = a; if (b < heap.length && heap[b][0] < heap[m][0]) m = b; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m } } return r }
  while (heap.length) {
    const [d, u] = pop(); if (d > dist[u]) continue
    for (const a of g.adj[u]) { const nd = d + cost(g.edges[a.e]); if (nd < dist[a.to] - 1e-12) { dist[a.to] = nd; from[a.to] = [u, a.e]; push([nd, a.to]) } }
  }
  return { dist, from }
}
/** Gefüllte Flächen des Netzes als Sammelknoten dazu – nur für den Widerstand: eine Fläche verbindet fast ohne Verlust */
export function withZones(board: Board, g: NetGraph, net: number, pads: NetPad[]): NetGraph {
  const zs = board.zones.filter(z => z.net === net && z.filled && !z.tear); if (!zs.length) return g
  const nodes = [...g.nodes], edges = [...g.edges]
  for (const z of zs) z.polys.forEach((_, i) => {
    const one = { ...z, polys: [z.polys[i]], holes: z.holes ? [z.holes[i] ?? []] : undefined }, k = nodes.push({ p: z.polys[i][0], l: 'zone' }) - 1, link = (n: number) => edges.push({ a: k, b: n, len: 0, w: -1, layer: z.layer, kind: 'join' })
    for (let n = 0; n < g.tracks; n++) if (nodes[n].l === z.layer && inZone(one, nodes[n].p)) link(n)
    // Pads mit Wärmefalle liegen neben der Füllung: Rand des Pads um 0,6 mm nach außen absuchen (Richtwert für Stege)
    pads.forEach((x, n) => { if (x.layers.has(z.layer) && (inZone(one, x.p.at) || x.poly.some(q => { const d = D(q, x.p.at) || 1; return inZone(one, lerp(x.p.at, q, (d + 0.6) / d)) }))) link(g.pad[n]) })
    for (let n = g.tracks; n < g.nodes.length; n++) if (nodes[n].l === 'via' && g.on[n - g.tracks].includes(z.layer) && inZone(one, nodes[n].p)) link(n)
  })
  const adj: NetGraph['adj'] = nodes.map(() => []); edges.forEach((e, i) => { adj[e.a].push({ to: e.b, e: i }); adj[e.b].push({ to: e.a, e: i }) })
  return { ...g, nodes, edges, adj }
}
