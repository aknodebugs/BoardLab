// Leitungsnetz eines Kupfernetzes ohne Raster: Bahnen, Vias und Pads als Knoten und Kanten mit Widerstand und Belastbarkeit.
// Damit lassen sich in Millisekunden zwei sichere Schranken angeben, solange die Stromverteilung nicht gerechnet ist:
//
// 1. Spannungsabfall höchstens I·Rmax, Rmax = größter Widerstand des kürzesten Weges zwischen zwei Bauteilen des Netzes.
//    Speist ein Anschluss s Lasten I_l, so ist V(s) − V(x) = Σ I_l·R(l, x) mit den Übertragungswiderständen R(l, x) ≤ R(x, x) =
//    Widerstand zwischen s und x (Potential im Netz ohne weitere Quelle hat sein Maximum an der Speisestelle). Ein einzelner Weg
//    hat nie weniger Widerstand als alle Wege zusammen (Rayleigh). Gezählt wird jede Bahn bis zur Padmitte, dazu die Aufweitung
//    des Stroms von der Bahn in das Pad; seitliche Übergänge zählen mit ihrem Abstand.
// 2. Größter Strom aller Wege zusammen (Schnitt mit der kleinsten Summe der Belastbarkeiten): Bringt kein Bauteil den Netzstrom
//    in das Netz, ohne eine Bahn zu überlasten, ist die Überlast sicher – gleich, wie sich der Strom verteilt.
//
// Kupferflächen gelten als widerstandslos und beliebig belastbar: Für Schranke 2 ist das die sichere Annahme, für Schranke 1
// nicht – der Abfall wird darum nur für Netze ohne Fläche angegeben. Teardrops zählen nicht, die Bahn liegt darunter.
import type { Board, Vec2 } from '../model'
import { arcPoints } from '../geom'
import { layerDepths } from '../stackup'
import type { Copper } from '../edit/copper'
import { barrelCopper, foil } from './barrel'

export interface GraphEdge { a: number; b: number; /** Ω */ r: number; /** A, Infinity ohne Grenze */ cap: number }
export interface NetGraph {
  nodes: number
  edges: GraphEdge[]
  /** Pads: Bauteil (Index), Bezeichnung „U1.5", Knoten */
  pads: { part: number; name: string; node: number }[]
  /** eine gefüllte Fläche des Netzes (ohne Teardrops) hängt daran */
  zone: boolean
}
/**
 * Aufweitung des Stroms von der Breite w auf W in Quadraten der Folie (Sprung mittig in einem Streifen, konforme Abbildung;
 * P. M. Hall, „Resistance calculations for thin film patterns", Thin Solid Films 1, 1967): mit α = w/W
 * (1/π)·[(α + 1/α)·ln((1 + α)/(1 − α)) − 2·ln(4α/(1 − α²))]. α = 0,1 ergibt 1,22, α = 0,5 noch 0,24.
 */
export const spreading = (w: number, W: number): number => { const a = w / W; return a > 0 && a < 0.999 ? ((a + 1 / a) * Math.log((1 + a) / (1 - a)) - 2 * Math.log(4 * a / (1 - a * a))) / Math.PI : 0 }

interface Way { pts: Vec2[]; cum: number[]; st: { s: number; n: number }[] }

/**
 * Leitungsnetze der genannten Netze aus den Berührungen des Kupfers (analyzeCopper). rho in Ω·m, plating in mm,
 * cap = Belastbarkeit einer Bahn in A.
 */
export function netGraphs(board: Board, copper: Copper, nets: Set<number>, rho: number, plating: number, cap: (track: number) => number, /** Belastbarkeit eines Vias in A; ohne Angabe zählt es als unbegrenzt */ viaCap: (via: number) => number = () => Infinity): Map<number, NetGraph> {
  const { owners, pairs } = copper, out = new Map<number, NetGraph>(), depth = layerDepths(board)
  for (const n of nets) out.set(n, { nodes: 0, edges: [], pads: [], zone: false })
  const add = (g: NetGraph) => g.nodes++
  const ways = new Map<number, Way>(), single = new Map<number, number>(), holes = new Map<number, Map<number, number>>()
  // Hülse auf Lagen ohne Restring gehört zu ihrem Ring
  const root = (o: number) => { let k = o; while (owners[k].link !== undefined) k = owners[k].link!; return k }
  owners.forEach((o, i) => {
    const g = out.get(o.net); if (!g || o.free) return
    if (o.kind === 'track') {
      const t = board.tracks[o.i], pts = t.m ? arcPoints(t.a, t.m, t.b, 0.05) : [t.a, t.b], cum = [0]
      for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y))
      ways.set(i, { pts, cum, st: [] })
    } else if (o.kind === 'pad') {
      if (o.link !== undefined) return
      const n = add(g), f = board.footprints[o.i]
      single.set(i, n); g.pads.push({ part: o.i, name: `${f.ref || f.value || '?'}.${f.pads[o.j].num}`, node: n })
    } else if (o.kind === 'zone' && !board.zones[o.i].tear) { single.set(i, add(g)); g.zone = true }
    else if (o.kind === 'via' && o.link === undefined) holes.set(i, new Map())
  })
  /** Knoten eines Kupferteils an einer Stelle; lat = seitlicher Abstand der Stelle von der Bahnmitte */
  const nodeAt = (oi: number, at: Vec2, layer: number, g: NetGraph): { n: number; lat: number } | undefined => {
    const o = root(oi), w = ways.get(o)
    if (w) {
      let d = Infinity, s = 0
      for (let k = 1; k < w.pts.length; k++) {
        const a = w.pts[k - 1], b = w.pts[k], L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2
        const u = L2 ? Math.max(0, Math.min(1, ((at.x - a.x) * (b.x - a.x) + (at.y - a.y) * (b.y - a.y)) / L2)) : 0
        const q = Math.hypot(at.x - a.x - (b.x - a.x) * u, at.y - a.y - (b.y - a.y) * u)
        if (q < d - 1e-12) { d = q; s = w.cum[k - 1] + Math.sqrt(L2) * u }
      }
      const old = w.st.find(x => Math.abs(x.s - s) < 1e-4)
      if (old) return { n: old.n, lat: d }
      const n = add(g); w.st.push({ s, n }); return { n, lat: d }
    }
    const h = holes.get(o)
    if (h) { let n = h.get(layer); if (n === undefined) h.set(layer, n = add(g)); return { n, lat: 0 } }
    const n = single.get(o); return n === undefined ? undefined : { n, lat: 0 }
  }
  /** Quadrate Folie zwischen Bahn und Partner: seitlicher Weg auf der Bahnbreite, im Pad auf der schmaleren Padseite plus Aufweitung */
  const squares = (oi: number, lat: number, other: number): number => {
    const o = owners[oi]; if (o.kind !== 'track') return 0
    const w = board.tracks[o.i].w, q = owners[other]
    if (q.kind !== 'pad') return lat / w
    const s = board.footprints[q.i].pads[q.j].size, W = Math.max(w, Math.min(s.x, s.y))
    return lat / W + spreading(w, W)
  }
  for (const p of pairs) {
    const A = owners[p.a], g = out.get(A.net); if (!g || A.net !== owners[p.b].net || p.gap > 1e-3 || A.free || owners[p.b].free) continue
    // Bahn bis zur Pad- bzw. Viamitte zählen, nicht nur bis zum Rand
    const centre = (k: number) => owners[k].kind === 'pad' || owners[k].kind === 'via' ? owners[k].pts[0] : undefined, at = centre(p.a) ?? centre(p.b) ?? p.at
    const a = nodeAt(p.a, at, p.layer, g), b = a && nodeAt(p.b, at, p.layer, g); if (!a || !b || a.n === b.n) continue
    const t = owners[p.a].kind === 'track' ? owners[p.a].i : owners[p.b].kind === 'track' ? owners[p.b].i : -1
    g.edges.push({ a: a.n, b: b.n, r: t < 0 ? 0 : rho * 1e3 / foil(board, board.tracks[t].layer) * (squares(p.a, a.lat, p.b) + squares(p.b, b.lat, p.a)), cap: Infinity })
  }
  for (const [oi, w] of ways) {
    const o = owners[oi], t = board.tracks[o.i], g = out.get(o.net)!, k = rho * 1e3 / (t.w * foil(board, t.layer)), c = cap(o.i)
    w.st.sort((a, b) => a.s - b.s)
    for (let i = 1; i < w.st.length; i++) g.edges.push({ a: w.st[i - 1].n, b: w.st[i].n, r: k * (w.st[i].s - w.st[i - 1].s), cap: c })
  }
  for (const [oi, h] of holes) {
    const v = board.vias[owners[oi].i], g = out.get(owners[oi].net)!, L = [...h.keys()].sort((a, b) => a - b), area = barrelCopper(v.drill, plating)
    // ohne Hülse (Bohrung 0) verbindet das Via nichts
    if (area > 0) for (let i = 1; i < L.length; i++) g.edges.push({ a: h.get(L[i - 1])!, b: h.get(L[i])!, r: rho * 1e3 * Math.abs(depth[L[i]] - depth[L[i - 1]]) / area, cap: viaCap(owners[oi].i) })
  }
  return out
}

/**
 * Größter Wegwiderstand zwischen Pads verschiedener Bauteile in Ω (hat das Netz nur ein Bauteil: zwischen seinen Pads);
 * null, wenn Pads nicht verbunden sind oder das Netz zu groß für die schnelle Rechnung ist.
 */
export function longestResistance(g: NetGraph): { r: number; from: string; to: string } | null {
  if (g.pads.length < 2 || g.pads.length * g.edges.length > 2e7) return null
  const adj: { to: number; r: number }[][] = Array.from({ length: g.nodes }, () => [])
  for (const e of g.edges) { adj[e.a].push({ to: e.b, r: e.r }); adj[e.b].push({ to: e.a, r: e.r }) }
  const parts = new Set(g.pads.map(p => p.part)).size
  let best = { r: 0, from: g.pads[0].name, to: g.pads[1].name }
  const dist = new Float64Array(g.nodes)
  for (const s of g.pads) {
    dist.fill(Infinity); dist[s.node] = 0
    // Haldenspeicher (Dijkstra)
    const hk: number[] = [0], hn: number[] = [s.node]
    while (hk.length) {
      const d = hk[0], u = hn[0], lk = hk.pop()!, ln = hn.pop()!
      if (hk.length) {
        let i = 0
        for (;;) { let c = 2 * i + 1; if (c >= hk.length) break; if (c + 1 < hk.length && hk[c + 1] < hk[c]) c++; if (hk[c] >= lk) break; hk[i] = hk[c]; hn[i] = hn[c]; i = c }
        hk[i] = lk; hn[i] = ln
      }
      if (d > dist[u]) continue
      for (const e of adj[u]) {
        const nd = d + e.r
        if (nd >= dist[e.to] - 1e-15) continue
        dist[e.to] = nd
        let i = hk.length; hk.push(nd); hn.push(e.to)
        while (i > 0) { const p = (i - 1) >> 1; if (hk[p] <= nd) break; hk[i] = hk[p]; hn[i] = hn[p]; i = p }
        hk[i] = nd; hn[i] = e.to
      }
    }
    for (const t of g.pads) {
      if (!Number.isFinite(dist[t.node])) return null
      if ((parts < 2 || t.part !== s.part) && dist[t.node] > best.r) best = { r: dist[t.node], from: s.name, to: t.name }
    }
  }
  return best
}

/**
 * Der größte Strom, den ein einzelnes Bauteil in das Netz bringen (oder ihm entnehmen) kann, ohne dass eine Bahn über ihre
 * Belastbarkeit kommt – bestes Bauteil des Netzes; ab `enough` wird nicht weiter gesucht. null: weniger als zwei Bauteile.
 */
export function maxThrough(g: NetGraph, enough: number): number | null {
  const parts = new Set(g.pads.map(p => p.part)); if (parts.size < 2) return null
  // Kanten doppelt (hin e, zurück e^1), Quelle S, Senke T
  const S = g.nodes, T = g.nodes + 1, head: number[][] = Array.from({ length: g.nodes + 2 }, () => [])
  const to: number[] = [], base: number[] = []
  const edge = (a: number, b: number, fwd: number, back: number) => { head[a].push(to.length); to.push(b); base.push(fwd); head[b].push(to.length); to.push(a); base.push(back) }
  for (const e of g.edges) edge(e.a, e.b, e.cap, e.cap)
  const pad0 = to.length
  for (const p of g.pads) { edge(S, p.node, 0, 0); edge(p.node, T, 0, 0) }
  let best = 0
  const prev = new Int32Array(g.nodes + 2)
  for (const part of parts) {
    const c = base.slice()
    g.pads.forEach((p, i) => { if (p.part === part) c[pad0 + 4 * i] = Infinity; else c[pad0 + 4 * i + 2] = Infinity })
    let flow = 0
    while (flow < enough - 1e-9) {
      prev.fill(-1); prev[S] = -2
      const q = [S]
      for (let h = 0; h < q.length && prev[T] === -1; h++) for (const e of head[q[h]]) if (c[e] > 1e-9 && prev[to[e]] === -1) { prev[to[e]] = e; q.push(to[e]) }
      if (prev[T] === -1) break
      let f = Infinity
      for (let v = T; v !== S; v = to[prev[v] ^ 1]) f = Math.min(f, c[prev[v]])
      if (f === Infinity) return Infinity
      for (let v = T; v !== S; v = to[prev[v] ^ 1]) { c[prev[v]] -= f; c[prev[v] ^ 1] += f }
      flow += f
    }
    if (flow > best) best = flow
    if (best >= enough - 1e-9) return best
  }
  return best
}
