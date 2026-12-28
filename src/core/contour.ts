// Platinenumriss aus gezeichneten Kanten: Striche und Bögen zu geschlossenen Konturen verketten, daraus Außenkante und
// Ausschnitte bestimmen. Zeichnungen sind selten sauber – doppelte Kanten, kleine Lücken, Ritz- und Hilfslinien, die am
// Umriss anschließen, und Ausschnitte, die über den Rand hinausgehen, dürfen den Umriss nicht verderben.
import type { Board, Footprint, Shape, Vec2 } from './model'
import { arcPoints, circlePoints, circleSteps, clipAreas, dist, distToLoop, distToSegment, pointInPoly, polyArea } from './geom'

const size = (l: Vec2[]) => Math.abs(polyArea(l))
/** So weit dürfen Enden auseinanderliegen, damit eine Kontur noch als geschlossen gilt (mm) */
const CLOSE = 0.2

/** Raster über Punkte: findet zu einer Stelle, was höchstens eine Zellenweite entfernt liegt */
class PointGrid {
  private m = new Map<number, number[]>()
  constructor(private r: number) {}
  private key = (x: number, y: number) => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 0
  add(p: Vec2, i: number) { const k = this.key(Math.floor(p.x / this.r), Math.floor(p.y / this.r)), l = this.m.get(k); if (l) l.push(i); else this.m.set(k, [i]) }
  near(p: Vec2): number[] {
    const x = Math.floor(p.x / this.r), y = Math.floor(p.y / this.r), out: number[] = []
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const l = this.m.get(this.key(x + dx, y + dy)); if (l) out.push(...l) }
    return out
  }
}

/** Geschlossene Konturen ohne Doppelte (übereinander gezeichnete Kopien, auch mit anderem Anfang oder Umlaufsinn) */
export function uniqueLoops(loops: Vec2[][]): Vec2[][] {
  const out: { l: Vec2[]; a: number; b: number[] }[] = [], tol = 0.01
  for (const l of loops) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const p of l) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y }
    const a = size(l), b = [x0, y0, x1, y1], step = Math.max(1, Math.floor(l.length / 24))
    if (!out.some(o => b.every((v, i) => Math.abs(v - o.b[i]) < tol) && Math.abs(a - o.a) < 2 * tol * (x1 - x0 + y1 - y0) + 1e-6 && l.every((p, i) => i % step !== 0 || distToLoop(p, o.l) < tol))) out.push({ l, a, b })
  }
  return out.map(o => o.l)
}

/**
 * Kantenzüge (Edge.Cuts) zu geschlossenen Konturen verketten, die größte zuerst. Lücken bis `gap` (0,2 mm) werden geschlossen.
 * `rest` bekommt die Züge, die zu keiner Kontur gehören (loser Strich, größere Lücke, Ritzlinie) – der Aufrufer kann sie melden.
 */
export function chainLoops(shapes: Shape[], tol = 0.02, rest?: Vec2[][], gap = CLOSE): Vec2[][] {
  const loops: Vec2[][] = [], segs: Vec2[][] = []
  // doppelt gezeichnete Kanten (Kopie übereinander, auch rückwärts) nur einmal nehmen, sonst zerfällt die Kontur
  const DUP = 0.002, mids = new PointGrid(2 * DUP)
  const mid = (s: Vec2[]): Vec2 => { const a = s[(s.length - 1) >> 1], b = s[s.length >> 1]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }
  const add = (s: Vec2[]) => {
    // sehr kurze Kanten nur, wenn sie wirklich aufeinanderliegen – sonst gälte die nächste schon als Kopie
    const m = mid(s), a = s[0], b = s[s.length - 1], t = s.length > 2 ? DUP : Math.min(DUP, dist(a, b) / 4)
    if (mids.near(m).some(j => { const o = segs[j], c = o[0], d = o[o.length - 1]; return dist(mid(o), m) < t && ((dist(a, c) < t && dist(b, d) < t) || (dist(a, d) < t && dist(b, c) < t)) })) return
    mids.add(m, segs.length); segs.push(s)
  }
  for (const s of shapes) {
    if (s.t === 'circle') loops.push(circlePoints(s.c, s.r, Math.max(64, circleSteps(s.r, 0.002))))
    else if (s.t === 'poly') { if (s.pts.length >= 3) loops.push(s.pts.slice()) }
    else if (s.t === 'line') { if (dist(s.a, s.b) > 1e-6) add([s.a, s.b]) }
    else { const p = arcPoints(s.a, s.m, s.b, 0.1); if (dist(s.a, s.b) < 1e-6 && p.length > 3) loops.push(p.slice(0, -1)); else add(p) }
  }
  // erst nur, was aneinanderstößt; was dann noch offen ist, mit Lücken bis gap
  let open = join(segs, tol, loops)
  if (open.length && gap > tol) open = join(open, gap, loops)
  rest?.push(...open)
  return uniqueLoops(loops).sort((a, b) => size(b) - size(a))
}

/** Zug zwischen zwei Knoten; Knoten sind Stellen, an denen Enden höchstens tol auseinanderliegen */
interface Edge { p: Vec2[]; a: number; b: number }
const flip = (e: Edge): Edge => ({ p: e.p.slice().reverse(), a: e.b, b: e.a })
/**
 * Ecke, an der die Strecke a0–a1 in b0–b1 übergeht, wenn die gezeichneten Enden nicht genau aufeinandertreffen: der
 * Schnittpunkt der beiden Strecken (auch bei Überstand), sonst die Mitte dazwischen; über einer sichtbaren Lücke beide Enden.
 */
function corner(a0: Vec2, a1: Vec2, b0: Vec2, b1: Vec2): Vec2[] {
  const d = dist(a1, b0)
  if (d < 1e-6) return [a1]
  const ux = a1.x - a0.x, uy = a1.y - a0.y, vx = b1.x - b0.x, vy = b1.y - b0.y, den = ux * vy - uy * vx
  if (Math.abs(den) > 0.1 * Math.hypot(ux, uy) * Math.hypot(vx, vy)) {
    const t = ((b0.x - a1.x) * vy - (b0.y - a1.y) * vx) / den, c = { x: a1.x + ux * t, y: a1.y + uy * t }
    if (dist(c, a1) <= 2 * d && dist(c, b0) <= 2 * d) return [c]
  }
  return d < 0.05 ? [{ x: (a1.x + b0.x) / 2, y: (a1.y + b0.y) / 2 }] : [a1, b0]
}
const append = (p: Vec2[], q: Vec2[]) => {
  if (p.length > 1) p.push(...corner(p[p.length - 2], p.pop()!, q[0], q[1]))
  for (let i = p.length > 1 ? 1 : 0; i < q.length; i++) p.push(q[i])
  return p
}
const closed = (p: Vec2[]) => p.length < 3 ? p : [...corner(p[p.length - 2], p[p.length - 1], p[0], p[1]), ...p.slice(1, -1)]

/** Züge verketten: geschlossene kommen nach loops, die übrigen zurück. */
function join(segs: Vec2[][], tol: number, loops: Vec2[][]): Vec2[][] {
  const grid = new PointGrid(tol), nodes: Vec2[] = [], open: Vec2[][] = [], done = (p: Vec2[]) => { const l = closed(p); if (l.length >= 3 && size(l) > 1e-6) loops.push(l) }
  const nodeOf = (p: Vec2) => { let best = -1, d = tol; for (const i of grid.near(p)) { const e = dist(nodes[i], p); if (e <= d) { d = e; best = i } } if (best < 0) { best = nodes.length; nodes.push(p); grid.add(p, best) } return best }
  let edges: Edge[] = []
  for (const p of segs) {
    const a = nodeOf(p[0]), b = nodeOf(p[p.length - 1])
    if (a !== b) edges.push({ p, a, b })
    // Anfang und Ende am selben Knoten: für sich geschlossen, oder ein Stück, das kürzer ist als die Fangweite
    else if (p.reduce((s, q, k) => k ? s + dist(p[k - 1], q) : 0, 0) > 3 * tol) done(p)
  }
  const at: number[][] = []
  const index = () => { at.length = 0; edges.forEach((e, i) => { (at[e.a] ??= []).push(i); (at[e.b] ??= []).push(i) }) }

  // 1 Stücke zwischen Verzweigungen und freien Enden zusammenfassen; was dabei in sich zurückläuft, ist eine Kontur
  index()
  const used = edges.map(() => false), long: Edge[] = []
  const walk = (i: number, from: number): Edge => {
    let e = edges[i].a === from ? edges[i] : flip(edges[i])
    const p = e.p.slice()
    used[i] = true
    while (e.b !== from && at[e.b].length === 2) { const n = at[e.b].find(k => !used[k]); if (n === undefined) break; used[n] = true; e = edges[n].a === e.b ? edges[n] : flip(edges[n]); append(p, e.p) }
    return { p, a: from, b: e.b }
  }
  at.forEach((l, n) => { if (l.length !== 2) for (const i of l) if (!used[i]) long.push(walk(i, n)) })
  edges.forEach((e, i) => { if (!used[i]) done(walk(i, e.a).p) })

  // 2 Mit Verzweigungen: freie Enden abschneiden, dann immer den äußeren Rand des Übrigen nehmen
  edges = long
  for (;;) {
    for (let cut = true; cut;) { cut = false; index(); const keep = edges.filter(e => { const loose = e.a !== e.b && (at[e.a].length < 2 || at[e.b].length < 2); if (loose) { open.push(e.p); cut = true } return !loose }); edges = keep }
    if (!edges.length) return open
    const outer = outerFace(edges, at)
    // der Weg um den Rand herum, an jedem wieder erreichten Knoten in einzelne Schleifen zerlegt
    const stack: { n: number; p: Vec2[]; i: number }[] = []
    let n = outer[0].from
    for (const { i, from } of outer) {
      const e = edges[i].a === from ? edges[i] : flip(edges[i])
      stack.push({ n, p: e.p, i }); n = e.b
      const k = stack.findIndex(s => s.n === n)
      if (k < 0) continue
      const part = stack.splice(k)
      // hin und zurück auf derselben Linie: Verbindung zwischen zwei Konturen, keine Fläche
      if (part.length === 2 && part[0].i === part[1].i) open.push(part[0].p); else done(part.reduce<Vec2[]>((q, s) => append(q, s.p), []))
    }
    const gone = new Set(outer.map(o => o.i)); edges = edges.filter((_, i) => !gone.has(i))
  }
}
/** Rand des Netzes aus Zügen, zu dem der linkeste Punkt gehört: gerichtete Züge, die Außenseite immer rechts */
function outerFace(edges: Edge[], at: number[][]): { i: number; from: number }[] {
  let li = 0, lk = 0
  edges.forEach((e, i) => e.p.forEach((q, k) => { const b = edges[li].p[lk]; if (q.x < b.x) { li = i; lk = k } }))
  const angle = (a: Vec2, b: Vec2) => Math.atan2(b.y - a.y, b.x - a.x), turn = (t: number) => { const v = t % (2 * Math.PI); return v <= 1e-12 ? v + 2 * Math.PI : v }
  /** Richtung, in der ein Zug den Knoten verlässt (Stücke unter 0,01 mm übergehen) */
  const leaves = (e: Edge) => { const p = e.p; let k = 1; while (k < p.length - 1 && dist(p[0], p[k]) < 0.01) k++; return angle(p[0], p[k]) }
  const directed = (i: number, from: number) => edges[i].a === from ? edges[i] : flip(edges[i])
  // Start: am linkesten Punkt kommt man gedanklich von links außen
  const p = edges[li].p, L = p[lk], first = (options: { i: number; from: number; w: number }[], back: number) => options.reduce((m, o) => turn(o.w - back) < turn(m.w - back) ? o : m)
  let cur: { i: number; from: number }
  if (lk > 0 && lk < p.length - 1) cur = first([{ i: li, from: edges[li].a, w: angle(L, p[lk + 1]) }, { i: li, from: edges[li].b, w: angle(L, p[lk - 1]) }], Math.PI)
  else { const n = lk ? edges[li].b : edges[li].a; cur = first(at[n].flatMap(i => exits(edges[i], i, n, leaves)), Math.PI) }
  const out = [{ i: cur.i, from: cur.from }], start = cur
  for (let guard = 0; guard < 4 * edges.length; guard++) {
    const e = directed(cur.i, cur.from), back = leaves(flip(e))
    cur = first(at[e.b].flatMap(i => exits(edges[i], i, e.b, leaves)), back)
    if (cur.i === start.i && cur.from === start.from) break
    out.push({ i: cur.i, from: cur.from })
  }
  return out
}
const exits = (e: Edge, i: number, n: number, leaves: (e: Edge) => number) => [...(e.a === n ? [{ i, from: n, w: leaves(e) }] : []), ...(e.b === n && e.a !== n ? [{ i, from: n, w: leaves(flip(e)) }] : [])]

/**
 * Platinenumriss aus geschlossenen Konturen: die größte außen, dazu die Ausschnitte darin. Ausschnitte dürfen sich
 * überdecken oder über den Rand hinausgehen: Dann gilt, was beim Fräsen übrig bleibt (eine gemeinsame Öffnung, eine Kerbe
 * im Rand). Was außerhalb liegt (weitere Platinen im selben Blatt) oder in einem Ausschnitt, gehört nicht dazu – `other` zählt es.
 */
export function boardOutline(loops: Vec2[][]): { outline: Vec2[][]; other: number } {
  const ls = uniqueLoops(loops.filter(l => l.length >= 3 && size(l) > 1e-6)).sort((a, b) => size(b) - size(a))
  if (!ls.length) return { outline: [], other: 0 }
  const outer = ls[0], cuts: Vec2[][] = [], holes = (hs: Vec2[][]) => hs.reduce((s, h) => s + size(h), 0)
  const common = (l: Vec2[], o: Vec2[]) => clipAreas('ctIntersection', [l], [o]).reduce((s, x) => s + size(x.outer) - holes(x.holes), 0)
  // Berühren sich zwei Platinen nur an der Kante, bleibt eine Spur gemeinsamer Fläche aus der Rundung – das ist kein Ausschnitt
  for (const l of ls.slice(1)) if (common(l, outer) > Math.max(0.01, size(l) * 1e-3) && !cuts.some(h => common(l, h) > 0.99 * size(l))) cuts.push(l)
  const other = ls.length - 1 - cuts.length
  if (!cuts.length) return { outline: [outer], other }
  const left = clipAreas('ctDifference', [outer], cuts).sort((a, b) => size(b.outer) - size(a.outer))
  // der Normalfall: jeder Ausschnitt liegt für sich in der Platine – dann bleiben die gezeichneten Punkte
  if (!left.length || (left.length === 1 && left[0].holes.length === cuts.length && Math.abs(size(left[0].outer) - holes(left[0].holes) - size(outer) + holes(cuts)) < 0.01)) return { outline: [outer, ...cuts], other }
  return { outline: [left[0].outer, ...left[0].holes.sort((a, b) => size(b) - size(a))], other }
}

/** Stelle, an der sich eine Kontur selbst kreuzt (liegende Acht), sonst undefined. Beide Schleifen müssen Fläche haben:
 *  Rundungsreste an Bögen und zurückgelaufene Kanten sind keine Kreuzung. */
export function selfCross(l: Vec2[]): Vec2 | undefined {
  const n = l.length; if (n < 4) return undefined
  const C = Math.max(0.5, Math.sqrt(size(l) / n)), cells = new Map<string, number[]>()
  for (let i = 0; i < n; i++) {
    const a = l[i], b = l[(i + 1) % n], near = new Set<number>()
    for (let x = Math.floor(Math.min(a.x, b.x) / C); x <= Math.floor(Math.max(a.x, b.x) / C); x++) for (let y = Math.floor(Math.min(a.y, b.y) / C); y <= Math.floor(Math.max(a.y, b.y) / C); y++) {
      // Zellen neben einer schrägen Kante auslassen, sonst füllt eine lange Schräge das ganze Raster
      const dx = b.x - a.x, dy = b.y - a.y, off = Math.abs(((x + 0.5) * C - a.x) * dy - ((y + 0.5) * C - a.y) * dx)
      if (off > 0.51 * C * (Math.abs(dx) + Math.abs(dy)) + 1e-9) continue
      const k = x + '|' + y, c = cells.get(k); if (c) { for (const j of c) near.add(j); c.push(i) } else cells.set(k, [i])
    }
    for (const j of near) {
      if (j === i || (j + 1) % n === i || (i + 1) % n === j) continue
      const c = l[j], d = l[(j + 1) % n], ux = b.x - a.x, uy = b.y - a.y, vx = d.x - c.x, vy = d.y - c.y, den = ux * vy - uy * vx
      if (Math.abs(den) < 1e-12) continue
      const t = ((c.x - a.x) * vy - (c.y - a.y) * vx) / den, s = ((c.x - a.x) * uy - (c.y - a.y) * ux) / den
      if (t <= 0 || t >= 1 || s <= 0 || s >= 1) continue
      const p = { x: a.x + ux * t, y: a.y + uy * t }, one = [p, ...l.slice(j + 1, i + 1)], two = [p, ...l.slice(i + 1), ...l.slice(0, j + 1)]
      if (size(one) > 0.01 && size(two) > 0.01) return p
    }
  }
  return undefined
}

/** Meldung der Importer über weitere geschlossene Konturen neben der Platine (zweite Platine im selben Blatt) */
export const moreOutlines = (b: Pick<Board, 'warnings'>): number => { for (const w of b.warnings) { const m = /(\d+)?\s*weitere geschlossene Kontur/.exec(w); if (m) return +(m[1] ?? 1) } return 0 }

/** Meldungen, mit denen die Importer sagen, dass der Umriss nicht aus der Datei stammt: Rechteck um alles oder eine Hilfslage */
const GUESS = /Rechteck um alle (Elemente|Bauteile)|^Board-Form in Altium/
/** Der Umriss ist nur angenommen: die Meldung dazu, sonst undefined. Danach zu fertigen ergäbe eine falsche Platine. */
export const guessedOutline = (b: Pick<Board, 'warnings'>): string | undefined => b.warnings.find(w => GUESS.test(w))
/**
 * Ausschnitte im Umriss, die ein Bauteil mitbringt (Zapfenlöcher einer USB-Buchse, Schlitz unter einem Relais): Stelle im Umriss je Loch.
 * Die Bauform zeichnet sie auf Edge.Cuts, gebohrt und gefräst wird nach dem Umriss – beide müssen dieselbe Stelle meinen.
 */
export function partLoops(b: Pick<Board, 'outline'>, f: Pick<Footprint, 'graphics'>): number[] {
  if (!(b.outline?.length > 1)) return [] // Hilfsplatinen zum Ausmessen haben keinen Umriss
  const drawn = f.graphics.filter(g => g.layer === 'Edge.Cuts').map(g => g.shape)
  if (!drawn.length) return []
  const lines = drawn.map((s): Vec2[] => s.t === 'line' ? [s.a, s.b] : s.t === 'arc' ? arcPoints(s.a, s.m, s.b, 0.1) : s.t === 'circle' ? [...circlePoints(s.c, s.r, 64), { x: s.c.x + s.r, y: s.c.y }] : [...s.pts, ...s.pts.slice(0, 1)])
  const on = (p: Vec2) => lines.some(l => l.some((q, i) => i > 0 && distToSegment(p, l[i - 1], q) < 0.02))
  return b.outline.flatMap((l, i) => { const step = Math.max(1, Math.floor(l.length / 24)); return i > 0 && l.length > 2 && l.every((p, k) => k % step !== 0 || on(p)) ? [i] : [] })
}
/** Umriss samt den Löchern, die ein gerade gesetztes Bauteil in seiner Bauform mitbringt. Offene Züge (gezeichnete Platinenkante) zählen nicht. */
export function addPartLoops(outline: Vec2[][], f: Pick<Footprint, 'graphics'>): Vec2[][] {
  const drawn = outline.length ? f.graphics.filter(g => g.layer === 'Edge.Cuts').map(g => g.shape) : []; if (!drawn.length) return outline
  const had = new Set(partLoops({ outline }, f)), here = (l: Vec2[]) => [...had].some(i => pointInPoly(l[0].x, l[0].y, outline[i]) || outline[i].some(q => pointInPoly(q.x, q.y, l)))
  const fresh = chainLoops(drawn).filter(l => l.length > 2 && !here(l)); return fresh.length ? [...outline, ...fresh] : outline
}
/** Umriss ohne die Ausschnitte der Bauteile: Beim Anordnen wandern sie mit und sind kein Hindernis */
export function bareOutline(b: Pick<Board, 'outline' | 'footprints'>): Vec2[][] {
  const own = b.outline.length < 2 ? undefined : new Set(b.footprints.flatMap(f => partLoops(b, f)))
  return own?.size ? b.outline.filter((_, i) => !own.has(i)) : b.outline
}
/**
 * Neuer Umriss der Platine b, ergänzt um die Ausschnitte ihrer Bauteile: Die Zapfenlöcher einer Buchse gehen mit einem neuen Umriss nicht
 * verloren. Auch neben dem neuen Umriss bleiben sie beim Bauteil. Wo der neue Umriss schon einen Ausschnitt hat, gilt dieser.
 */
export function withPartLoops(b: Pick<Board, 'outline' | 'footprints'>, outline: Vec2[][]): Vec2[][] {
  const bare = bareOutline(b); if (bare === b.outline) return outline
  const touch = (p: Vec2[], q: Vec2[]) => p.some(v => pointInPoly(v.x, v.y, q)) || q.some(v => pointInPoly(v.x, v.y, p))
  return [...outline, ...b.outline.filter(l => !bare.includes(l) && !outline.slice(1).some(c => c === l || touch(c, l)))]
}
/** Der Nutzer hat den Umriss selbst gesetzt – die Annahme und ihre Meldung sind erledigt. */
export const ownOutline = (b: Board): Board => guessedOutline(b) ? { ...b, warnings: b.warnings.filter(w => !GUESS.test(w)) } : b
