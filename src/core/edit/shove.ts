// Push-and-Shove: Beim Verlegen werden fremde Leiterbahnen auf derselben Lage im Regelabstand zur Seite geschoben,
// statt dass die neue Bahn ausweichen muss. Geschoben wird nur, was sich bewegen darf (Leiterbahnzüge zwischen
// Pads, Vias und Abzweigen); Pads, Vias und die Platinenkante bleiben fest. Geschobene Bahnen schieben ihrerseits
// weiter (begrenzt). Alles bleibt bei 0°/45°/90°: Ausweichkontur ist ein Achteck-Schlauch um die schiebende Bahn.
import { isBanned, viaOn, type Board, type Pad, type Track, type Vec2 } from '../model'
import { arcPoints, distToSegment, drillOutline, drillPos, padOutline, pointInPoly } from '../geom'
import { segSeg } from './copper'
import { limitsOf, netRules, padClearance, pairClearance, rulesOf } from '../rules'

export interface ShoveRoute { layer: string; net: number; w: number; pts: Vec2[] }
export interface ShoveResult {
  ok: boolean
  board: Board
  /** Vorschau: alte Lage der geschobenen Bahnen und ihre neue Lage */
  removed: Track[]; added: Track[]
  /** Anzahl geschobener Leiterbahnzüge */
  pushed: number
  why?: string
}
export interface ShoveOptions { maxIter?: number; maxDepth?: number }

const EPS = 1e-4
const key = (p: Vec2) => Math.round(p.x * 1000) + ':' + Math.round(p.y * 1000)
const d2 = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y)

/** Abstand Strecke ↔ Polygon (0, wenn sie hineinragt). */
function segPolyDist(a: Vec2, b: Vec2, poly: Vec2[]): number {
  if (pointInPoly(a.x, a.y, poly) || pointInPoly(b.x, b.y, poly)) return 0
  let d = Infinity
  for (let i = 0; i < poly.length; i++) d = Math.min(d, segSeg(a, b, poly[i], poly[(i + 1) % poly.length]).d)
  return d
}

/** Abstand Strecke ↔ Rand eines Polygons */
const loopDist = (a: Vec2, b: Vec2, l: Vec2[]) => l.reduce((d, q, i) => Math.min(d, segSeg(a, b, q, l[(i + 1) % l.length]).d), Infinity)

/** Konvexe Hülle (Andrew). */
function hull(pts: Vec2[]): Vec2[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y)
  if (p.length < 3) return p
  const cross = (o: Vec2, a: Vec2, b: Vec2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
  const lo: Vec2[] = [], up: Vec2[] = []
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 1e-12) lo.pop(); lo.push(q) }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 1e-12) up.pop(); up.push(q) }
  return [...lo.slice(0, -1), ...up.slice(0, -1)]
}
/** Achteck-Schlauch um eine Strecke: jeder Punkt der Kontur hat mindestens r Abstand, Kanten nur in 45°-Schritten. */
export function octHull(a: Vec2, b: Vec2, r: number): Vec2[] {
  const R = r / Math.cos(Math.PI / 8), pts: Vec2[] = []
  for (const c of [a, b]) for (let k = 0; k < 8; k++) { const t = Math.PI / 8 + k * Math.PI / 4; pts.push({ x: c.x + R * Math.cos(t), y: c.y + R * Math.sin(t) }) }
  return hull(pts)
}

/**
 * Achteckige Hülle: das kleinste Vieleck um die Punkte, dessen Kanten alle in 45°-Schritten laufen. Die konvexe Hülle über
 * mehrere Schläuche hätte zwischen zwei nur wenig versetzten Stücken eine schiefe Kante, und die geschobene Bahn läge schief.
 */
export function octWrap(pts: Vec2[]): Vec2[] {
  const n = Array.from({ length: 8 }, (_, k) => ({ x: Math.cos(k * Math.PI / 4), y: Math.sin(k * Math.PI / 4) })), h = n.map(q => Math.max(...pts.map(p => p.x * q.x + p.y * q.y)))
  const v = n.map((a, k) => { const b = n[(k + 1) % 8], c = h[k], d = h[(k + 1) % 8], den = a.x * b.y - a.y * b.x; return { x: (c * b.y - d * a.y) / den, y: (a.x * d - b.x * c) / den } })
  return v.filter((p, k) => d2(p, v[(k + 7) % 8]) > 1e-6)
}

/** Schnitt zweier Strecken als Parameter (t auf ab, u auf cd) oder null. */
function inter(a: Vec2, b: Vec2, c: Vec2, d: Vec2): { t: number; u: number } | null {
  const rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y, den = rx * sy - ry * sx
  if (Math.abs(den) < 1e-12) return null
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den, u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / den
  return t >= -1e-9 && t <= 1 + 1e-9 && u >= -1e-9 && u <= 1 + 1e-9 ? { t, u } : null
}

/**
 * Polylinie P um das konvexe Polygon H herumführen. Bevorzugt die Seite, auf der P vorher lag (bezogen auf die
 * schiebende Strecke a→b), sonst die kürzere. null, wenn ein Ende im Polygon liegt.
 */
export function walkAround(P: Vec2[], H: Vec2[], pusher?: { a: Vec2; b: Vec2 }): Vec2[] | null {
  const w = detour(P, H, pusher)
  return w && tidy([...P.slice(0, w.from + 1), ...w.around, ...P.slice(w.to + 1)])
}
/** Wie walkAround, aber nur der Bogen um H (`around`) und die Stücke von P, in denen er beginnt (`from`) und endet (`to`). */
function detour(P: Vec2[], H: Vec2[], pusher?: { a: Vec2; b: Vec2 }): { around: Vec2[]; from: number; to: number } | null {
  if (pointInPoly(P[0].x, P[0].y, H) || pointInPoly(P[P.length - 1].x, P[P.length - 1].y, H)) return null
  const hits: { s: number; seg: number; at: Vec2; edge: number; u: number }[] = []
  for (let i = 0; i + 1 < P.length; i++) for (let e = 0; e < H.length; e++) {
    const x = inter(P[i], P[i + 1], H[e], H[(e + 1) % H.length])
    if (x) hits.push({ s: i + x.t, seg: i, at: { x: P[i].x + (P[i + 1].x - P[i].x) * x.t, y: P[i].y + (P[i + 1].y - P[i].y) * x.t }, edge: e, u: x.u })
  }
  if (hits.length < 2) return null
  hits.sort((p, q) => p.s - q.s)
  const ein = hits[0], aus = hits[hits.length - 1]
  const n = H.length
  // gegen den Uhrzeigersinn (Indexrichtung) von ein nach aus
  const fwd: Vec2[] = [ein.at]
  for (let e = ein.edge; ; e = (e + 1) % n) {
    if (e === aus.edge && (e !== ein.edge || aus.u >= ein.u || fwd.length > 1)) { fwd.push(aus.at); break }
    fwd.push(H[(e + 1) % n])
    if (fwd.length > n + 3) break
  }
  const bwd: Vec2[] = [ein.at]
  for (let e = ein.edge; ; e = (e - 1 + n) % n) {
    if (e === aus.edge && (e !== ein.edge || aus.u <= ein.u || bwd.length > 1)) { bwd.push(aus.at); break }
    bwd.push(H[e])
    if (bwd.length > n + 3) break
  }
  const L = (q: Vec2[]) => q.reduce((s, p, i) => i ? s + d2(q[i - 1], p) : 0, 0)
  let around = L(fwd) <= L(bwd) ? fwd : bwd
  if (pusher) {
    const side = (p: Vec2) => (pusher.b.x - pusher.a.x) * (p.y - pusher.a.y) - (pusher.b.y - pusher.a.y) * (p.x - pusher.a.x)
    // Lage des verdrängten Stücks: Punkte von P zwischen Ein- und Austritt (oder deren Mitte)
    const inner = [ein.at, ...P.slice(ein.seg + 1, aus.seg + 1), aus.at]
    const s = inner.reduce((acc, p) => acc + side(p), 0)
    const mid = (q: Vec2[]) => side(q[Math.floor(q.length / 2)]) + side(q[Math.ceil((q.length - 1) / 2)])
    if (Math.abs(s) > 1e-6) { const want = Math.sign(s); around = Math.sign(mid(fwd)) === want ? fwd : Math.sign(mid(bwd)) === want ? bwd : around }
  }
  return { around, from: ein.seg, to: aus.seg }
}

/** Doppelte und kollineare Punkte entfernen. */
function tidy(p: Vec2[]): Vec2[] {
  const o: Vec2[] = []
  for (const q of p) if (!o.length || d2(o[o.length - 1], q) > 1e-4) o.push(q)
  for (let i = 1; i + 1 < o.length;) {
    const a = o[i - 1], b = o[i], c = o[i + 1]
    if (Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) < 1e-7 && (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) >= 0) o.splice(i, 1); else i++
  }
  return o
}

/** Neue Bahn setzen und fremde Bahnen dafür wegschieben. Gelingt das nicht regelgerecht, ok = false und board unverändert. */
export function shoveRoute(board: Board, route: ShoveRoute, o: ShoveOptions = {}): ShoveResult {
  const fail = (why: string): ShoveResult => ({ ok: false, board, removed: [], added: [], pushed: 0, why })
  const rules = rulesOf(board), nr = netRules(board, rules)
  const clr = (a: number, b: number) => pairClearance(nr, a, b, rules.clearance)
  const L = route.layer
  // Feste Hindernisse dieser Lage
  const npth = limitsOf(rules, board).npthToTrack
  const fixed: { net: number; poly?: Vec2[]; holes?: Vec2[][]; c?: Vec2; r?: number; min?: number; pad?: Pad; ref?: string }[] = []
  for (const f of board.footprints) for (const p of f.pads) {
    if (p.type === 'np_thru') { fixed.push(p.drill?.w ? { net: -1, min: npth, poly: drillOutline(p) } : { net: -1, min: npth, c: drillPos(p), r: (p.drill?.d ?? Math.min(p.size.x, p.size.y)) / 2 }); continue }
    if (!p.layers.includes(L) && p.type !== 'thru') continue
    fixed.push({ net: p.net, poly: padOutline(p), pad: p, ref: f.ref })
  }
  for (const v of board.vias) if (viaOn(v, L, board)) fixed.push({ net: v.net, c: v.at, r: v.d / 2 })
  // Kupferformen ohne Vorgabe (Import, Tropfen-Übergänge) weichen nicht aus, gegossene Flächen werden danach neu gefüllt
  for (const z of board.zones) if (z.layer === L && z.filled && z.pour === undefined) z.polys.forEach((poly, i) => { if (poly.length >= 3) fixed.push({ net: z.net, poly, holes: z.holes?.[i] }) })
  const keep = (board.pourCutouts ?? []).filter(k => k.poly.length >= 3 && isBanned(k, 'track') && (k.layer === '*' || k.layer === L))
  const edge = rules.edge
  const fixedClash = (a: Vec2, b: Vec2, w: number, net: number): string | null => {
    for (const x of fixed) {
      if (x.net === net && net > 0) continue
      const need = w / 2 + (x.pad ? padClearance(rules, clr(net, x.net), x.ref!, x.pad) : Math.max(clr(net, x.net), x.min ?? 0)) - EPS
      // in einem Loch der Fläche zählt der Abstand zum Lochrand, nicht „in der Fläche“
      const inHole = x.holes?.some(h => h.length >= 3 && pointInPoly(a.x, a.y, h) && pointInPoly(b.x, b.y, h))
      const d = x.poly ? Math.min(inHole ? Infinity : segPolyDist(a, b, x.poly), ...(x.holes ?? []).map(h => loopDist(a, b, h))) : distToSegment(x.c!, a, b) - x.r!
      if (d < need) return x.holes || (x.poly && x.net !== -1 && x.min === undefined) ? 'Pad oder Kupferfläche im Weg' : 'Pad oder Via im Weg'
    }
    if (keep.some(k => segPolyDist(a, b, k.poly) < w / 2 - EPS)) return 'Sperrbereich im Weg'
    const out = board.outline[0]
    if (out && out.length > 2) {
      if (!pointInPoly(a.x, a.y, out) || !pointInPoly(b.x, b.y, out)) return 'Platinenkante'
      for (const loop of board.outline) for (let i = 0; i < loop.length; i++) if (segSeg(a, b, loop[i], loop[(i + 1) % loop.length]).d < w / 2 + edge - EPS) return 'Platinenkante'
    }
    return null
  }
  const segs = route.pts.slice(1).map((p, i) => ({ a: route.pts[i], b: p })).filter(s => d2(s.a, s.b) > 1e-6)
  for (const s of segs) { const why = fixedClash(s.a, s.b, route.w, route.net); if (why) return fail(why) }

  // Arbeitskopie der Leiterbahnen dieser Lage
  const work: (Track | null)[] = board.tracks.map(t => ({ ...t }))
  // Bögen bleiben liegen: Ein Zug endet dort, wo sie anschließen
  const stops = new Set<string>([...board.vias.map(v => key(v.at)), ...board.footprints.flatMap(f => f.pads.map(p => key(p.at))), ...board.tracks.filter(t => t.m).flatMap(t => [key(t.a), key(t.b)])])
  const ways = (t: Track): { a: Vec2; b: Vec2 }[] => { if (!t.m) return [t]; const p = arcPoints(t.a, t.m, t.b, 0.1); return p.slice(1).map((b, i) => ({ a: p[i], b })) }
  /** geordneter Zug (Indizes und Punkte), zu dem Bahn i gehört */
  const runOf = (i: number): { idx: number[]; pts: Vec2[] } | null => {
    const t0 = work[i]!
    const ends = new Map<string, number[]>()
    work.forEach((t, k) => { if (!t || t.m || t.net !== t0.net || t.layer !== t0.layer) return; for (const e of [t.a, t.b]) { const q = ends.get(key(e)); if (q) q.push(k); else ends.set(key(e), [k]) } })
    const through = (p: Vec2) => !stops.has(key(p)) && (ends.get(key(p))?.length ?? 0) === 2
    // zum einen Ende laufen
    let cur = i, at = work[i]!.a, guard = 0
    while (through(at) && guard++ < 10000) { const nx = ends.get(key(at))!.find(k => k !== cur)!; if (nx === i) return null; cur = nx; const t = work[cur]!; at = key(t.a) === key(at) ? t.b : t.a }
    // jetzt von diesem Ende aus den Zug einsammeln
    const idx: number[] = [cur], pts: Vec2[] = [at]
    let t = work[cur]!, p = key(t.a) === key(at) ? t.b : t.a
    pts.push(p)
    guard = 0
    while (through(p) && guard++ < 10000) { const nx = ends.get(key(p))!.find(k => k !== cur)!; cur = nx; idx.push(cur); t = work[cur]!; p = key(t.a) === key(p) ? t.b : t.a; pts.push(p) }
    return { idx, pts }
  }

  const maxIter = o.maxIter ?? 40, maxDepth = o.maxDepth ?? 4
  /** Schiebende Gruppe: die neue Bahn oder ein gerade geschobener Zug (dessen Indizes in work). */
  type Group = { segs: { a: Vec2; b: Vec2; w: number }[]; idx?: number[]; net: number; depth: number }
  const queue: Group[] = [{ segs: segs.map(s => ({ ...s, w: route.w })), net: route.net, depth: 0 }]
  /** neue Stücke der geschobenen Züge; true = Ausweichbogen, false = Rest des alten Wegs */
  const movedRuns = new Map<number, boolean>()
  const removed: Track[] = []
  let iter = 0
  while (queue.length) {
    const g = queue.shift()!
    if (g.idx?.some(i => !work[i])) continue // Zug wurde inzwischen selbst wieder geschoben
    for (let k = 0; k < work.length; k++) {
      const t = work[k]
      if (!t || t.layer !== L || t.net === g.net) continue
      const c = clr(g.net, t.net), way = ways(t)
      if (!g.segs.some(s => way.some(u => segSeg(s.a, s.b, u.a, u.b).d < s.w / 2 + t.w / 2 + c - EPS))) continue
      if (t.m) return fail('Bogen im Weg')
      if (g.depth >= maxDepth) return fail('zu viele Bahnen hintereinander')
      if (++iter > maxIter) return fail('zu viele Bahnen zu schieben')
      const run = runOf(k)
      if (!run) return fail('geschlossene Schleife')
      // alle Stücke der schiebenden Gruppe, die diesem Zug zu nahe kommen → gemeinsamer Achteck-Schlauch
      const old = run.idx.map(j => work[j]!)
      const hitSegs = g.segs.filter(s => old.some(u => segSeg(s.a, s.b, u.a, u.b).d < s.w / 2 + u.w / 2 + c - EPS))
      // Jedes Stück behält seine Breite; der Bogen wird so breit wie das breiteste Stück, das er ersetzt
      let w = Math.max(...old.filter(u => hitSegs.some(s => segSeg(s.a, s.b, u.a, u.b).d < s.w / 2 + u.w / 2 + c - EPS)).map(u => u.w))
      let d: ReturnType<typeof detour> = null
      for (let k2 = 0; k2 < 4; k2++) {
        d = detour(run.pts, octWrap(hitSegs.flatMap(s => octHull(s.a, s.b, s.w / 2 + w / 2 + c + 0.002))), { a: hitSegs[0].a, b: hitSegs[hitSegs.length - 1].b })
        if (!d) return fail('Bahn hängt direkt an einem Pad oder Via neben der neuen Bahn')
        const wide = Math.max(...old.slice(d.from, d.to + 1).map(u => u.w)); if (wide <= w + 1e-9) break
        w = wide
      }
      const { around, from, to } = d!
      // Pads, Vias, Kante, Sperrbereiche und die neue Bahn: Der Bogen darf dort nicht anstoßen
      for (let i = 0; i + 1 < around.length; i++) {
        const why = fixedClash(around[i], around[i + 1], w, t.net); if (why) return fail(why)
        if (segs.some(s => segSeg(s.a, s.b, around[i], around[i + 1]).d < route.w / 2 + w / 2 + clr(route.net, t.net) - EPS)) return fail('Bahn lässt sich nicht weit genug schieben')
      }
      // nur die Stücke, in denen der Bogen beginnt und endet, und was dazwischen lag, wird ersetzt
      for (const j of run.idx.slice(from, to + 1)) { if (j < board.tracks.length) removed.push(board.tracks[j]); work[j] = null; movedRuns.delete(j) }
      const fresh: number[] = [], bent: Group['segs'] = []
      const put = (pts: Vec2[], src: Track, width: number, isBend: boolean) => {
        const p = tidy(pts)
        for (let i = 0; i + 1 < p.length; i++) { work.push({ ...src, a: p[i], b: p[i + 1], w: width, m: undefined }); fresh.push(work.length - 1); movedRuns.set(work.length - 1, isBend); if (isBend) bent.push({ a: p[i], b: p[i + 1], w: width }) }
      }
      put([run.pts[from], around[0]], old[from], old[from].w, false)
      put(around, t, w, true)
      put([around[around.length - 1], run.pts[to + 1]], old[to], old[to].w, false)
      queue.push({ segs: bent, idx: fresh, net: t.net, depth: g.depth + 1 })
    }
  }
  if (!removed.length) return { ok: true, board, removed: [], added: [], pushed: 0 }
  // gerade aneinanderliegende neue Stücke gleicher Breite zu einem verbinden
  for (const i of movedRuns.keys()) for (const j of movedRuns.keys()) {
    const s = work[i], t = work[j]
    if (i === j || !s || !t || s.net !== t.net || s.w !== t.w) continue
    for (const [p, q] of [[s.a, s.b], [s.b, s.a]]) {
      const k = key(q), r = key(t.a) === k ? t.b : key(t.b) === k ? t.a : null
      if (!r || stops.has(k) || tidy([p, q, r]).length !== 2) continue
      if (work.reduce((n, u) => n + (u && u.net === s.net && u.layer === L && (key(u.a) === k || key(u.b) === k) ? 1 : 0), 0) !== 2) continue
      work[i] = { ...s, a: p, b: r }; work[j] = null; movedRuns.set(i, movedRuns.get(i)! || movedRuns.get(j)!)
      break
    }
  }
  const tracks = work.filter((t): t is Track => !!t)
  const added = [...movedRuns.keys()].map(i => work[i]).filter((t): t is Track => !!t)
  // Endkontrolle: neue Bahn und Ausweichbögen halten überall Abstand (der Rest des Zugs liegt, wo er schon lag)
  for (const [i, isBend] of movedRuns) {
    const t = work[i]; if (!t) continue
    for (const s of segs) if (segSeg(s.a, s.b, t.a, t.b).d < route.w / 2 + t.w / 2 + clr(route.net, t.net) - EPS) return fail('kein Platz')
    if (isBend) for (const u of tracks) if (u !== t && u.layer === L && u.net !== t.net && ways(u).some(v => segSeg(v.a, v.b, t.a, t.b).d < u.w / 2 + t.w / 2 + clr(u.net, t.net) - EPS)) return fail('kein Platz')
  }
  return { ok: true, board: { ...board, tracks, edited: true }, removed, added, pushed: iter }
}
