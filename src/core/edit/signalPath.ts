// Signalweg eines Netzes: der kürzeste Weg durch Leiterbahnen und Vias von Bauteil zu Bauteil. Für Längengruppen und Paare
// zählt dieser Weg und nicht die Summe aller Bahnen – Stichleitungen zu Prüfpunkten oder Pull-ups gehören nicht dazu.
import { viaOn, type Board, type Footprint, type Vec2 } from '../model'
import { arcPoints, distToSegment, padOutline, pointInPoly } from '../geom'
import { layerDepths } from '../stackup'
import { segSeg } from './copper'

export interface SignalPath {
  /** Länge in mm: Bahnen von Pad zu Pad und in jedem Via der Höhenunterschied der benutzten Lagen */
  length: number
  /** Anteil in Vias (mm) und Zahl der benutzten Vias */
  viaLength: number; vias: number
  /** gemessen von/bis, z. B. „U1.5“ */
  from: string; to: string
  /** Leiterbahnen (Index in board.tracks) auf dem Weg mit dem benutzten Abschnitt in mm ab Bahnanfang */
  tracks: Map<number, [number, number]>
  /** mehr als zwei Bauteile am Netz: Es ist der längste der Wege zwischen ihnen */
  branched: boolean
}

/** Bauteile, die nur am Signal hängen (Widerstand, Kondensator, Schutzdiode, Prüfpunkt …) und keine Endpunkte sind */
const SIDE_PART = /^(R|RN|RP|C|CP|L|FB|D|TP|MP|FID|JP|NT)\d/i
/** so viele Anschlüsse darf ein Netz höchstens haben – bei Versorgungsnetzen gibt es keinen Signalweg */
const MAX_PADS = 16
const TOUCH = 2e-3

interface Way { i: number; l: number; pts: Vec2[]; cum: number[]; w: number; st: { s: number; n: number }[]; box: [number, number, number, number] }
interface Edge { to: number; len: number; via: number; hop: number; track: number; s: [number, number] }

/** nächster Punkt einer Bahn: Abstand d, Weg s ab Bahnanfang und der Punkt */
function nearest(w: Way, p: Vec2): { d: number; s: number; p: Vec2 } {
  let best = { d: Infinity, s: 0, p }
  for (let k = 1; k < w.pts.length; k++) {
    const a = w.pts[k - 1], b = w.pts[k], L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2
    const t = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / L2)) : 0
    const q = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, d = Math.hypot(p.x - q.x, p.y - q.y)
    if (d < best.d - 1e-12) best = { d, s: w.cum[k - 1] + Math.sqrt(L2) * t, p: q }
  }
  return best
}

/** Signalweg des Netzes; null, wenn er sich nicht bestimmen lässt (zu viele Anschlüsse, Verbindung über Flächen, noch offen). */
export function signalPath(board: Board, net: number): SignalPath | null {
  if (!net) return null
  const L = board.copperLayers, li = new Map(L.map((l, i) => [l, i]))
  const pads: { f: Footprint; fi: number; num: string; at: Vec2; layers: number[]; poly: Vec2[]; nodes: Map<number, number> }[] = []
  board.footprints.forEach((f, fi) => { for (const p of f.pads) if (p.net === net && p.type !== 'np_thru') {
    const layers = p.type === 'thru' ? L.map((_, i) => i) : p.layers.map(l => li.get(l) ?? -1).filter(i => i >= 0)
    if (layers.length) pads.push({ f, fi, num: p.num, at: p.at, layers, poly: padOutline(p), nodes: new Map() })
  } })
  if (pads.length < 2 || pads.length > MAX_PADS) return null
  const ways: Way[] = []
  board.tracks.forEach((t, i) => {
    const l = li.get(t.layer); if (t.net !== net || l === undefined) return
    const pts = t.m ? arcPoints(t.a, t.m, t.b, 0.05) : [t.a, t.b], cum = [0]
    for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y))
    const xs = pts.map(p => p.x), ys = pts.map(p => p.y), h = t.w / 2
    ways.push({ i, l, pts, cum, w: t.w, st: [], box: [Math.min(...xs) - h, Math.min(...ys) - h, Math.max(...xs) + h, Math.max(...ys) + h] })
  })
  if (!ways.length) return null
  const depth = layerDepths(board)
  const adj: Edge[][] = []
  const node = () => adj.push([]) - 1
  const link = (a: number, b: number, len: number, via = 0, hop = 0, track = -1, s: [number, number] = [0, 0]) => { if (a === b) return; adj[a].push({ to: b, len, via, hop, track, s }); adj[b].push({ to: a, len, via, hop, track, s }) }
  const station = (w: Way, s: number) => { const e = w.st.find(x => Math.abs(x.s - s) < 1e-6); if (e) return e.n; const n = node(); w.st.push({ s, n }); return n }
  /** Knoten je Lage eines Pads oder Vias, untereinander mit dem Höhenunterschied verbunden */
  const column = (layers: number[], hop: number) => {
    const m = new Map<number, number>(); let last = -1
    for (const l of [...layers].sort((a, b) => a - b)) { const n = node(); m.set(l, n); if (last >= 0) { const h = Math.abs(depth[l] - depth[last]); link(m.get(last)!, n, h, h, hop) } last = l }
    return m
  }
  const ends = (w: Way) => [{ p: w.pts[0], s: 0 }, { p: w.pts[w.pts.length - 1], s: w.cum[w.cum.length - 1] }]
  /** Bahnenden, die genau irgendwo anschließen; sie brauchen keine Näherung über berührendes Kupfer */
  const exact = new Set<string>()

  // Pads und Vias mit den Bahnen verbinden: genau auf der Mitte endende Bahnen zuerst, sonst alles, was das Kupfer berührt
  const attach = (at: Vec2, nodes: Map<number, number>, hit: (w: Way, q: { d: number; p: Vec2 }) => boolean) => {
    for (const [l, n] of nodes) {
      const near = ways.filter(w => w.l === l).map(w => ({ w, q: nearest(w, at) }))
      const on = near.filter(x => x.q.d < TOUCH), use = on.length ? on : near.filter(x => hit(x.w, x.q))
      for (const { w, q } of use) {
        link(station(w, q.s), n, q.d)
        ends(w).forEach((e, k) => { if (Math.abs(e.s - q.s) < 1e-6) exact.add(w.i + ':' + k) })
      }
    }
  }
  for (const p of pads) {
    p.nodes = column(p.layers, 0)
    attach(p.at, p.nodes, (w, q) => pointInPoly(q.p.x, q.p.y, p.poly) || p.poly.some((a, k) => distToSegment(q.p, a, p.poly[(k + 1) % p.poly.length]) <= w.w / 2 - 1e-6))
  }
  for (const v of board.vias) if (v.net === net) attach(v.at, column(L.flatMap((l, i) => viaOn(v, l, board) ? [i] : []), 1), (w, q) => q.d <= (v.d + w.w) / 2 - 1e-6)

  // Bahnen untereinander: Ende auf Ende oder Abzweig genau auf der Mittellinie, sonst über das Kupfer
  const touch = (a: Way, b: Way) => a.l === b.l && a.box[0] <= b.box[2] && a.box[2] >= b.box[0] && a.box[1] <= b.box[3] && a.box[3] >= b.box[1]
  for (const a of ways) ends(a).forEach((e, k) => {
    for (const b of ways) if (a !== b && touch(a, b)) { const q = nearest(b, e.p); if (q.d < TOUCH) { link(station(a, e.s), station(b, q.s), q.d); exact.add(a.i + ':' + k) } }
  })
  for (const a of ways) ends(a).forEach((e, k) => {
    if (exact.has(a.i + ':' + k)) return
    for (const b of ways) if (a !== b && touch(a, b)) { const q = nearest(b, e.p); if (q.d <= (a.w + b.w) / 2 - 1e-6) link(station(a, e.s), station(b, q.s), q.d) }
  })
  // Kreuzungen ohne gemeinsamen Endpunkt verbinden ebenfalls
  for (let i = 0; i < ways.length; i++) for (let j = i + 1; j < ways.length; j++) {
    const a = ways[i], b = ways[j]; if (!touch(a, b)) continue
    for (let m = 1; m < a.pts.length; m++) for (let n = 1; n < b.pts.length; n++) {
      const x = segSeg(a.pts[m - 1], a.pts[m], b.pts[n - 1], b.pts[n])
      if (x.d === 0) link(station(a, nearest(a, x.p).s), station(b, nearest(b, x.p).s), 0)
    }
  }
  for (const w of ways) { w.st.sort((a, b) => a.s - b.s); for (let k = 1; k < w.st.length; k++) link(w.st[k - 1].n, w.st[k].n, w.st[k].s - w.st[k - 1].s, 0, 0, w.i, [w.st[k - 1].s, w.st[k].s]) }

  // Endpunkte: Bauteile; hängen mindestens zwei „richtige“ daran, zählen die übrigen nicht
  type Term = { name: string; main: boolean; pads: typeof pads }
  const byPart = new Map<number, Term>()
  for (const p of pads) { const t = byPart.get(p.fi); if (t) t.pads.push(p); else byPart.set(p.fi, { name: p.f.ref || p.f.value, main: !SIDE_PART.test(p.f.ref) && p.f.role !== 'test' && p.f.role !== 'fiducial', pads: [p] }) }
  let terms = [...byPart.values()]
  if (terms.length < 2) terms = pads.map(p => ({ name: p.f.ref || p.f.value, main: true, pads: [p] }))
  const mains = terms.filter(t => t.main)
  if (mains.length >= 2) terms = mains
  const need = mains.length === 1 ? mains[0] : null

  const run = (from: Term, to: Term): SignalPath | null => {
    const dist = new Float64Array(adj.length).fill(Infinity), prev = new Int32Array(adj.length).fill(-1), via: (Edge | null)[] = adj.map(() => null), done = new Uint8Array(adj.length)
    const goal = new Map<number, string>(), start = new Map<number, string>()
    for (const p of from.pads) for (const n of p.nodes.values()) { dist[n] = 0; start.set(n, p.num) }
    for (const p of to.pads) for (const n of p.nodes.values()) goal.set(n, p.num)
    for (;;) {
      let u = -1, d = Infinity
      for (let i = 0; i < dist.length; i++) if (!done[i] && dist[i] < d) { d = dist[i]; u = i }
      if (u < 0) return null
      done[u] = 1
      if (goal.has(u)) {
        const r: SignalPath = { length: d, viaLength: 0, vias: 0, from: '', to: `${to.name}.${goal.get(u)}`, tracks: new Map(), branched: byPart.size > 2 }
        let k = u, hop = false
        while (prev[k] >= 0) { const e = via[k]!; r.viaLength += e.via; if (e.track >= 0) { const o = r.tracks.get(e.track); r.tracks.set(e.track, o ? [Math.min(o[0], e.s[0]), Math.max(o[1], e.s[1])] : e.s) } if (e.hop && !hop) r.vias++; hop = !!e.hop; k = prev[k] }
        r.from = `${from.name}.${start.get(k) ?? ''}`
        return r
      }
      for (const e of adj[u]) if (d + e.len < dist[e.to] - 1e-12) { dist[e.to] = d + e.len; prev[e.to] = u; via[e.to] = e }
    }
  }
  let best: SignalPath | null = null
  for (let i = 0; i < terms.length; i++) for (let j = i + 1; j < terms.length; j++) {
    if (need && terms[i] !== need && terms[j] !== need) continue
    const r = run(terms[i], terms[j])
    // ein Bauteil hängt nicht über Bahnen am Netz (offen oder über eine Fläche): kein eindeutiger Signalweg
    if (!r) return null
    if (!best || r.length > best.length) best = r
  }
  return best
}
