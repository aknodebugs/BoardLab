// Kürzester Weg durch das wirkliche Kupfer eines Netzes: Bahnen, Bögen, Vias, Pads und Flächen mit ihren Löchern und Schlitzen.
// Gesucht wird auf einem Raster je Lage (Lagenwechsel nur an Vias und Durchsteckpads, die dort Kupfer treffen), danach wird der
// Weg straff gezogen: gerade Stücke, soweit das Kupfer reicht.
import type { Board, Pad, Vec2 } from '../model'
import { viaLayers } from '../model'
import { viaRing } from '../edit/barrels'
import { arcPoints, padOutline } from '../geom'
import { Raster } from '../raster'
import { layerDepths } from '../stackup'

/** Kupfer eines oder mehrerer Netze auf einer Lage rastern; zonesOnly = nur Flächen, noPads = ohne Vias und Pads. */
export function rasterNets(board: Board, layer: string, r: Raster, pick: (net: number) => boolean, zonesOnly = false, noPads = false) {
  for (const z of board.zones) if (z.layer === layer && pick(z.net)) z.polys.forEach((p, i) => r.fillRings([p, ...(z.holes?.[i] ?? [])]))
  if (zonesOnly) return
  for (const t of board.tracks) {
    if (t.layer !== layer || !pick(t.net)) continue
    if (t.m) { const p = arcPoints(t.a, t.m, t.b, 0.2); for (let i = 1; i < p.length; i++) r.thickLine(p[i - 1], p[i], Math.max(t.w, r.ppm ? 1.2 / r.ppm : t.w)) }
    else r.thickLine(t.a, t.b, Math.max(t.w, 1.2 / r.ppm))
  }
  if (noPads) return
  for (const v of board.vias) if (pick(v.net) && viaRing(v, layer, board)) r.fillCircle(v.at, Math.max(v.d / 2, 0.6 / r.ppm))
  for (const f of board.footprints) for (const p of f.pads) if (p.type !== 'np_thru' && p.layers.includes(layer) && pick(p.net)) r.fillPoly(padOutline(p, Math.max(0, 0.6 / r.ppm - Math.min(p.size.x, p.size.y) / 2)))
}

export interface CopperPath {
  pts: Vec2[]
  /** Lage je Punkt (die Strecke k−1 → k liegt auf layers[k]) */
  layers: string[]
  /** Weg im Kupfer und durch die Vias in mm */
  length: number
  /** Lagenwechsel mit Ort; from/to = Lagen */
  changes: { at: Vec2; from: string; to: string }[]
}

const CELL = 0.1, MAX_CELLS = 700_000
/** Ein Lagenwechsel kostet so viel Weg (mm) zusätzlich, damit unnötige Vias nicht gewählt werden */
const VIA_COST = 0.5

export const padCopper = (board: Board, p: Pad): string[] => p.type === 'thru' ? board.copperLayers : p.layers.filter(l => board.copperLayers.includes(l))

/** Weg im Netz von Pad a nach Pad b; undefined = keine Verbindung im Kupfer */
export function copperPath(board: Board, net: number, a: Pad, b: Pad): CopperPath | undefined {
  const D = Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y), depth = layerDepths(board), bb = board.bbox
  for (const m of [6, 25, Infinity]) {
    const x0 = Math.max(bb.minX - 1, Math.min(a.at.x, b.at.x) - m), y0 = Math.max(bb.minY - 1, Math.min(a.at.y, b.at.y) - m)
    const x1 = Math.min(bb.maxX + 1, Math.max(a.at.x, b.at.x) + m), y1 = Math.min(bb.maxY + 1, Math.max(a.at.y, b.at.y) + m)
    const F = fieldOf(board, net, x0, y0, x1, y1, depth), p = F && search(board, F, a, [b])?.path, whole = x0 <= bb.minX && y0 <= bb.minY && x1 >= bb.maxX && y1 >= bb.maxY
    // Ein Weg aus dem Fenster hinaus und zurück wäre mindestens so lang: dann ist der gefundene der kürzeste
    if (p && (whole || p.length <= Math.hypot(D, 2 * m) - 1)) return p
    if (whole) return p
  }
  return undefined
}

/**
 * Nächstes der Pads `to` (Weg im Kupfer) für jedes Pad aus `from`, höchstens reach mm weit; undefined = keins in Reichweite.
 * Alle Pads liegen auf demselben Netz.
 */
export function copperNearest(board: Board, net: number, from: Pad[], to: Pad[], reach: number): ({ to: number; path: CopperPath } | undefined)[] {
  const out: ({ to: number; path: CopperPath } | undefined)[] = from.map(() => undefined), depth = layerDepths(board), bb = board.bbox
  let open = from.map((_, i) => i)
  for (const m of [...new Set([Math.min(6, reach), reach])]) {
    if (!open.length || !to.length) break
    const xs = open.map(i => from[i].at.x), ys = open.map(i => from[i].at.y)
    const x0 = Math.max(bb.minX - 1, Math.min(...xs) - m), y0 = Math.max(bb.minY - 1, Math.min(...ys) - m), x1 = Math.min(bb.maxX + 1, Math.max(...xs) + m), y1 = Math.min(bb.maxY + 1, Math.max(...ys) + m)
    const near = to.map((p, k) => ({ p, k })).filter(({ p }) => p.at.x >= x0 && p.at.x <= x1 && p.at.y >= y0 && p.at.y <= y1)
    const F = near.length ? fieldOf(board, net, x0, y0, x1, y1, depth) : undefined
    // Ein Weg bis m verlässt das Fenster nicht: dann ist der gefundene wirklich der kürzeste
    if (F) open = open.filter(i => { const h = search(board, F, from[i], near.map(n => n.p), m); if (h && h.path.length <= m) { out[i] = { to: near[h.to].k, path: h.path }; return false } return true })
  }
  return out
}

/** Kupfer eines Netzes in einem Ausschnitt: Raster je Lage und die Zellen, an denen eine Hülse Lagen verbindet */
interface Field { nx: number; ny: number; ox: number; oy: number; dx: number; cu: Uint8Array[]; hop: Map<number, { at: Vec2; l: number[] }>; depth: number[]; tmp?: { dist: Float32Array; prev: Int32Array; done: Uint8Array } }
function fieldOf(board: Board, net: number, x0: number, y0: number, x1: number, y1: number, depth: number[]): Field | undefined {
  const L = board.copperLayers, nl = L.length, W = x1 - x0, H = y1 - y0
  const dx = Math.max(CELL, Math.sqrt(W * H * nl / MAX_CELLS)), nx = Math.ceil(W / dx) + 2, ny = Math.ceil(H / dx) + 2, n2 = nx * ny, ox = x0 - dx, oy = y0 - dx
  if (!(W > 0 && H > 0)) return undefined // Pad außerhalb der Platine
  const cu = L.map(l => { const r = new Raster(nx, ny, ox, oy, 1 / dx); rasterNets(board, l, r, n => n === net); return r.data })
  const cell = cellOf({ nx, ny, ox, oy, dx })
  // Lagenwechsel: Lagen je Zelle, an denen die Hülse Kupfer trifft
  const hop = new Map<number, { at: Vec2; l: number[] }>()
  const drill = (at: Vec2, ls: number[]) => { const c = cell(at); if (c < 0) return; const l = ls.filter(k => cu[k][c]); if (l.length > 1) { const o = hop.get(c); hop.set(c, { at, l: o ? [...new Set([...o.l, ...l])] : l }) } }
  for (const v of board.vias) if (v.net === net) drill(v.at, viaLayers(v, L).map(l => L.indexOf(l)))
  for (const f of board.footprints) for (const p of f.pads) if (p.net === net && p.type === 'thru') drill(p.at, L.map((_, k) => k))
  return { nx, ny, ox, oy, dx, cu, hop, depth }
}
const cellOf = (F: Pick<Field, 'nx' | 'ny' | 'ox' | 'oy' | 'dx'>) => (p: Vec2) => { const i = Math.floor((p.x - F.ox) / F.dx), j = Math.floor((p.y - F.oy) / F.dx); return i >= 0 && j >= 0 && i < F.nx && j < F.ny ? j * F.nx + i : -1 }

/** Kürzester Weg vom Pad a zum nächsten der Pads bs */
function search(board: Board, F: Field, a: Pad, bs: Pad[], reach = Infinity): { to: number; path: CopperPath } | undefined {
  const L = board.copperLayers, nl = L.length, { nx, ny, ox, oy, dx, cu, hop, depth } = F, n2 = nx * ny, cell = cellOf(F)
  const ca = cell(a.at), on = (p: Pad) => padCopper(board, p).map(l => L.indexOf(l)), la = on(a)
  if (ca < 0) return undefined
  for (const l of la) cu[l][ca] = 1
  const goals = new Map<number, number>()
  bs.forEach((b, k) => { const c = cell(b.at); if (c >= 0) for (const l of on(b)) { cu[l][c] = 1; if (!goals.has(l * n2 + c)) goals.set(l * n2 + c, k) } })
  if (!goals.size) return undefined
  const cb = bs.length === 1 ? cell(bs[0].at) : -1
  // A*: Zustand = Lage × Zelle; bei mehreren Zielen ohne Schätzung (Restweg 0)
  const N = nl * n2, { dist, prev, done } = F.tmp ??= { dist: new Float32Array(N).fill(Infinity), prev: new Int32Array(N).fill(-1), done: new Uint8Array(N) }, used: number[] = []
  const bx = cb % nx, by = Math.floor(cb / nx), hk: number[] = [], hv: number[] = []
  const est = cb < 0 ? () => 0 : (c: number) => { const u = Math.abs(c % nx - bx), v = Math.abs(Math.floor(c / nx) - by); return dx * (Math.max(u, v) + (Math.SQRT2 - 1) * Math.min(u, v)) }
  const push = (s: number, d: number, from: number) => {
    if (d >= dist[s]) return
    if (dist[s] === Infinity) used.push(s)
    dist[s] = d; prev[s] = from
    let i = hk.length; hk.push(d + est(s % n2)); hv.push(s)
    while (i > 0) { const p = (i - 1) >> 1; if (hk[p] <= hk[i]) break; [hk[p], hk[i]] = [hk[i], hk[p]]; [hv[p], hv[i]] = [hv[i], hv[p]]; i = p }
  }
  const pop = () => {
    const top = hv[0], k = hk.pop()!, v = hv.pop()!
    if (hk.length) { hk[0] = k; hv[0] = v; for (let i = 0; ;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < hk.length && hk[l] < hk[m]) m = l; if (r < hk.length && hk[r] < hk[m]) m = r; if (m === i) break; [hk[m], hk[i]] = [hk[i], hk[m]]; [hv[m], hv[i]] = [hv[i], hv[m]]; i = m } }
    return top
  }
  for (const l of la) push(l * n2 + ca, 0, -1)
  let goal = -1, far = false
  while (hk.length) {
    const s = pop(); if (done[s]) continue; done[s] = 1
    const c = s % n2, l = (s - c) / n2, d = dist[s], q = cu[l]
    if (goals.has(s)) { goal = s; break }
    if (d > reach * 1.1 + 1) { far = true; break } // Rasterweg bis 8 % länger als der gerade
    const e = q[c + 1], w = q[c - 1], o = q[c - nx], u = q[c + nx], base = l * n2
    if (e) push(base + c + 1, d + dx, s); if (w) push(base + c - 1, d + dx, s); if (o) push(base + c - nx, d + dx, s); if (u) push(base + c + nx, d + dx, s)
    // schräg nur, wenn beide Nachbarn Kupfer haben – sonst liefe der Weg über eine Ecke im Schlitz
    const g = d + dx * Math.SQRT2
    if (e && o && q[c - nx + 1]) push(base + c - nx + 1, g, s); if (w && o && q[c - nx - 1]) push(base + c - nx - 1, g, s)
    if (e && u && q[c + nx + 1]) push(base + c + nx + 1, g, s); if (w && u && q[c + nx - 1]) push(base + c + nx - 1, g, s)
    for (const m of hop.get(c)?.l ?? []) if (m !== l) push(m * n2 + c, d + VIA_COST + Math.abs(depth[m] - depth[l]), s)
  }
  const st: number[] = []; if (!far) for (let s = goal; s >= 0; s = prev[s]) st.push(s)
  for (const s of used) { dist[s] = Infinity; prev[s] = -1; done[s] = 0 } // Felder für die nächste Suche im selben Ausschnitt
  if (goal < 0) return undefined
  const to = goals.get(goal)!, b = bs[to]
  // Weg in Stücke je Lage zerlegen und straff ziehen
  st.reverse()
  const centre = (c: number): Vec2 => ({ x: ox + (c % nx + 0.5) * dx, y: oy + (Math.floor(c / nx) + 0.5) * dx })
  const out: CopperPath = { pts: [], layers: [], length: 0, changes: [] }
  let run: Vec2[] = [a.at], lay = Math.floor(st[0] / n2)
  const flush = () => {
    const p = tighten(run, cu[lay], nx, ox, oy, dx)
    p.forEach((q, k) => { if (k) out.length += Math.hypot(q.x - p[k - 1].x, q.y - p[k - 1].y); out.pts.push(q); out.layers.push(L[lay]) })
  }
  for (let k = 1; k < st.length; k++) {
    const c = st[k] % n2, l = Math.floor(st[k] / n2)
    if (l !== lay) {
      const at = hop.get(c)!.at
      run[run.length > 1 ? run.length - 1 : 0] = run.length > 1 || out.changes.length ? at : run[0]
      if (run.length === 1 && !out.changes.length && Math.hypot(at.x - run[0].x, at.y - run[0].y) > 1e-6) run.push(at)
      flush(); out.changes.push({ at, from: L[lay], to: L[l] }); out.length += Math.abs(depth[l] - depth[lay])
      run = [at]; lay = l
    } else run.push(centre(c))
  }
  if (run.length > 1) run[run.length - 1] = b.at; else if (Math.hypot(run[0].x - b.at.x, run[0].y - b.at.y) > 1e-6) run.push(b.at)
  flush()
  return { to, path: out }
}

/** Von jedem Punkt zum weitesten, der im Kupfer in gerader Linie erreichbar ist; vorwärts und rückwärts, der kürzere Weg gilt */
function tighten(p: Vec2[], cu: Uint8Array, nx: number, ox: number, oy: number, dx: number): Vec2[] {
  if (p.length < 3) return p
  const free = (a: Vec2, b: Vec2) => {
    const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / dx * 3)
    for (let k = 1; k < n; k++) { const t = k / n; if (!cu[Math.floor((a.y + (b.y - a.y) * t - oy) / dx) * nx + Math.floor((a.x + (b.x - a.x) * t - ox) / dx)]) return false }
    return true
  }
  const pull = (q: Vec2[]) => {
    const o = [q[0]]
    for (let i = 0; i < q.length - 1;) { let j = q.length - 1; while (j > i + 1 && !free(q[i], q[j])) j--; o.push(q[j]); i = j }
    return o
  }
  const len = (q: Vec2[]) => q.reduce((s, v, i) => i ? s + Math.hypot(v.x - q[i - 1].x, v.y - q[i - 1].y) : 0, 0)
  const u = pull(p), v = pull([...p].reverse()).reverse()
  return len(v) < len(u) ? v : u
}

// ---------------------------------------------------------------- Fläche einer Schleife

/**
 * Umschlossene Fläche eines geschlossenen Linienzugs in mm², auch wenn er sich selbst schneidet: Jedes Teilfeld zählt so oft,
 * wie der Strom darum läuft (Betrag der Umlaufzahl). Bei einer Acht zählen also beide Hälften, statt sich aufzuheben.
 * Exakt: Streifen zwischen allen Eck- und Schnittpunkthöhen, darin liegen nur Trapeze.
 */
export function enclosedArea(p: Vec2[]): number {
  const E = p.map((a, i) => { const b = p[(i + 1) % p.length]; return a.y <= b.y ? { a, b, s: 1 } : { a: b, b: a, s: -1 } }).filter(e => e.b.y > e.a.y)
  const ys = p.map(q => q.y), X = (e: typeof E[number], y: number) => e.a.x + (e.b.x - e.a.x) * (y - e.a.y) / (e.b.y - e.a.y)
  for (let i = 0; i < E.length; i++) for (let j = i + 1; j < E.length; j++) {
    const lo = Math.max(E[i].a.y, E[j].a.y), hi = Math.min(E[i].b.y, E[j].b.y); if (hi <= lo) continue
    const d0 = X(E[i], lo) - X(E[j], lo), d1 = X(E[i], hi) - X(E[j], hi)
    if (d0 * d1 < 0) ys.push(lo + (hi - lo) * d0 / (d0 - d1))
  }
  ys.sort((a, b) => a - b)
  let A = 0
  for (let k = 1; k < ys.length; k++) {
    const h = ys[k] - ys[k - 1], y = (ys[k] + ys[k - 1]) / 2; if (h < 1e-12) continue
    const cut = E.filter(e => e.a.y < y && e.b.y > y).map(e => ({ x: X(e, y), s: e.s })).sort((a, b) => a.x - b.x)
    let w = 0
    for (let i = 0; i + 1 < cut.length; i++) { w += cut[i].s; A += Math.abs(w) * (cut[i + 1].x - cut[i].x) * h }
  }
  return A
}

/**
 * Fläche, die ein räumlicher Umlauf aufspannt: in der Draufsicht umschlossen (plan) und senkrecht dazu (upright). Läuft der Strom
 * genau unter der Hinleitung zurück, ist die Draufsicht null und upright = Länge × Lagenabstand. total = Wurzel der Quadratsumme,
 * exakt für beide Grenzfälle.
 */
export function loopSurface(pts: { x: number; y: number; z: number }[]): { plan: number; upright: number; total: number } {
  const plan = enclosedArea(pts), n = pts.length
  // senkrechter Anteil über der mittleren Höhe (Median nach Länge: kleinste Summe)
  const seg = pts.map((a, i) => { const b = pts[(i + 1) % n]; return { l: Math.hypot(a.x - b.x, a.y - b.y), z: (a.z + b.z) / 2 } }).filter(s => s.l > 0).sort((a, b) => a.z - b.z)
  const half = seg.reduce((s, q) => s + q.l, 0) / 2
  let acc = 0, z0 = 0; for (const s of seg) { acc += s.l; if (acc >= half) { z0 = s.z; break } }
  const upright = seg.reduce((s, q) => s + q.l * Math.abs(q.z - z0), 0)
  return { plan, upright, total: Math.hypot(plan, upright) }
}
