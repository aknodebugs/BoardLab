// Spitze Winkel und Mini-Knicke nach dem Verlegen entschärfen. Trifft eine Bahn schräg auf eine andere, bleibt dort eine Säurefalle
// und ein hässlicher Zipfel: Sie kommt stattdessen senkrecht an. Eine winzige Schräge zwischen zwei geraden Stücken wird größer oder
// entfällt. Geändert wird nur, was überall den verlangten Abstand hält und weniger Stellen übrig lässt, ohne neuen Versatz (neat.ts). Maße: Richtwerte.
import { viaOn, type Board, type Track, type Vec2 } from '../../model'
import { distToSegment, padOutline, pointInPoly } from '../../geom'
import { pairsOf } from '../../quality/common'
import { checkLayout } from '../copper'
import { Clearance } from './clear'
import { joinUp, messIn, split } from './neat'

/** Kürzer als das ist eine sichtbare Schräge ein Mini-Knick; so lang soll sie stattdessen werden, wo Platz ist (mm) */
const TINY = 0.2, CHAMFER = [1, 0.7, 0.45]
/** Von so weit weg (mm) kommt eine Bahn senkrecht an, statt spitz einzulaufen */
const FOOT = [0.7, 0.5, 0.35, 0.2]
const r4 = (v: number) => Math.round(v * 1e4) / 1e4, D = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y)
const key = (t: Track, p: Vec2) => `${t.layer}|${t.net}|${Math.round(p.x * 1e3)}|${Math.round(p.y * 1e3)}`
const unit = (a: Vec2, b: Vec2): Vec2 => { const l = D(a, b) || 1; return { x: (b.x - a.x) / l, y: (b.y - a.y) / l } }, dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y
const at = (p: Vec2, u: Vec2, k: number): Vec2 => ({ x: r4(p.x + u.x * k), y: r4(p.y + u.y * k) })
const straight = (u: Vec2) => Math.min(Math.abs(u.x), Math.abs(u.y)) < 0.01 || Math.abs(Math.abs(u.x) - Math.abs(u.y)) < 0.01
const other = (t: Track, p: Vec2) => D(t.a, p) < 2e-3 ? t.b : t.a

export function blunt(board: Board, may: ReadonlySet<Track>, skip: ReadonlySet<number> = new Set()): Board {
  const mine = new Set([...may].filter(t => t.net > 0 && !t.m && !skip.has(t.net) && board.copperLayers.includes(t.layer))); if (!mine.size) return board
  const pads = new Map<number, { poly: Vec2[]; ls: string[] }[]>(), vias = new Map<number, Board['vias']>(), paired = new Set(pairsOf(board).flatMap(x => [x.p, x.n]))
  for (const f of board.footprints) for (const p of f.pads) if (p.net > 0 && p.type !== 'np_thru') { const e = { poly: padOutline(p), ls: p.type === 'thru' ? board.copperLayers : p.layers }, l = pads.get(p.net); if (l) l.push(e); else pads.set(p.net, [e]) }
  for (const v of board.vias) { const l = vias.get(v.net); if (l) l.push(v); else vias.set(v.net, [v]) }
  /** im eigenen Pad oder Via: von außen nicht zu sehen */
  const hid = (t: Track, p: Vec2) => (pads.get(t.net) ?? []).some(x => x.ls.includes(t.layer) && pointInPoly(p.x, p.y, x.poly)) || (vias.get(t.net) ?? []).some(v => D(v.at, p) < v.d / 2 && viaOn(v, t.layer, board))
  const cl = new Clearance(board), nodes = new Map<string, Track[]>(), all = new Set(board.tracks), mess = messIn(board), had = new Map<number, number>()
  const messOf = (n: number) => mess(n, [...all].filter(t => t.net === n && board.copperLayers.includes(t.layer)))
  const put = (t: Track) => { all.add(t); for (const p of [t.a, t.b]) { const k = key(t, p), l = nodes.get(k); if (l) l.push(t); else nodes.set(k, [t]) } }
  const cut = (t: Track) => { all.delete(t); for (const p of [t.a, t.b]) { const k = key(t, p); nodes.set(k, (nodes.get(k) ?? []).filter(x => x !== t)) } }
  // Einmündungen mitten auf einer Bahn brauchen dort einen Punkt
  const by = new Map<number, Track[]>(); for (const t of mine) { const l = by.get(t.net); if (l) l.push(t); else by.set(t.net, [t]) }
  for (const l of by.values()) { const s = split(l); if (s.length > l.length) { for (const t of l) if (!s.includes(t)) { mine.delete(t); all.delete(t) } for (const t of s) { mine.add(t); all.add(t) } } }
  for (const t of all) if (t.net > 0 && board.copperLayers.includes(t.layer)) put(t)
  const on = (t: Track, p: Vec2) => nodes.get(key(t, p)) ?? []
  /** Bahnen, die ein eigenes Pad schräg verlassen: davon sollen nicht mehr werden */
  const skew = (l: Track[]) => l.filter(t => { const u = unit(t.a, t.b); return Math.min(Math.abs(u.x), Math.abs(u.y)) > 0.1 && (pads.get(t.net) ?? []).some(x => x.ls.includes(t.layer) && pointInPoly(t.a.x, t.a.y, x.poly) !== pointInPoly(t.b.x, t.b.y, x.poly)) }).length
  /** Paar von Bahnen, das an diesem Punkt spitzer als 90° zusammenläuft */
  const sharp = (l: Track[], p: Vec2): [Track, Track] | null => { for (let i = 0; i < l.length; i++) for (let j = 0; j < i; j++) if (!l[i].m && !l[j].m && dot(unit(p, other(l[i], p)), unit(p, other(l[j], p))) > 0.05) return [l[i], l[j]]; return null }
  const bad = (t: Track, p: Vec2) => !hid(t, p) && !!sharp(on(t, p), p)
  /** ersetzen, wenn alles frei ist und an den berührten Punkten nichts Spitzes übrig bleibt */
  const swap = (drop: Track[], add: Track[]): boolean => {
    const put2 = add.filter(t => D(t.a, t.b) > 1e-3); if (drop.some(t => !mine.has(t)) || put2.some(t => !straight(unit(t.a, t.b))) || skew(put2) > skew(drop)) return false
    const ends = (l: Track[]) => l.flatMap(t => [t.a, t.b].map(p => ({ t, p }))), count = (l: Track[]) => new Set(ends(l).filter(e => bad(e.t, e.p)).map(e => key(e.t, e.p))).size, before = count(drop)
    for (const t of drop) cl.removeTrack(t)
    const n = drop[0].net, free = put2.every(t => cl.free(t.layer, t.a, t.b, t.w, t.net)); if (!free) { for (const t of drop) cl.addTrack(t); return false }
    if (!had.has(n)) had.set(n, messOf(n))
    for (const t of drop) cut(t); for (const t of put2) put(t)
    const lost = ends(drop).some(e => { const l = on(e.t, e.p); return l.length === 1 && !hid(e.t, e.p) && !put2.some(t => distToSegment(e.p, t.a, t.b) < 2e-3) })
    if (lost || count([...drop.filter(t => all.has(t)), ...put2, ...ends(drop).flatMap(e => on(e.t, e.p))]) >= Math.max(1, before) || messOf(n) > had.get(n)!) { for (const t of put2) cut(t); for (const t of drop) { put(t); cl.addTrack(t) } return false }
    for (const t of drop) mine.delete(t); for (const t of put2) { mine.add(t); cl.addTrack(t) }
    return true
  }
  /** Bahn s, die in p spitz an t liegt, senkrecht auf t führen: ab Y auf s zum Fußpunkt F auf t */
  const upright = (s: Track, t: Track, p: Vec2): boolean => {
    const q = other(s, p), z = other(t, p), u = unit(p, q), v = unit(p, z), L = D(p, q), M = D(p, z), c = dot(u, v), alone = on(s, p).length === 2
    for (const k of [...(L <= 0.8 ? [L] : []), ...FOOT.map(h => h / Math.sqrt(1 - c * c || 1)).filter(k => k < L - 0.05)]) {
      const f = k * c; if (f > M - 1e-3 && f > M + 1e-3) continue
      const Y = k === L ? q : at(p, u, k), F = f > M - 0.05 ? z : at(p, v, f), foot = { ...s, a: Y, b: F }
      const rest: Track[] = [{ ...s, a: q, b: Y }, foot, ...(D(F, z) > 1e-3 ? [{ ...t, a: F, b: z }] : []), ...(alone ? [] : [{ ...t, a: p, b: F }])]
      if (swap([s, t], rest)) return true
    }
    return false
  }
  const changed = new Set<number>()
  for (let round = 0, again = true; again && round < 4; round++) {
    again = false
    for (const t0 of [...mine]) for (const p of [t0.a, t0.b]) {
      if (!all.has(t0) || !bad(t0, p)) continue
      const x = sharp(on(t0, p), p)!, [s, t] = D(x[0].a, x[0].b) < D(x[1].a, x[1].b) ? x : [x[1], x[0]]
      if (upright(s, t, p) || upright(t, s, p)) { again = true; changed.add(s.net) }
    }
    for (const c of [...mine]) {
      if (!all.has(c) || D(c.a, c.b) >= TINY || paired.has(c.net) || hid(c, c.a) && hid(c, c.b)) continue
      const [A, B] = [c.a, c.b].map(p => { const l = on(c, p).filter(t => t !== c); return l.length === 1 && !l[0].m && mine.has(l[0]) && !(vias.get(c.net) ?? []).some(v => D(v.at, p) < 2e-3) ? l[0] : null }); if (!A || !B || A === B) continue
      const a = other(A, c.a), b = other(B, c.b), u = unit(a, c.a), v = unit(c.b, b), k = u.x * v.y - u.y * v.x; if (Math.abs(k) < 1e-3) continue
      const s = ((c.b.x - c.a.x) * v.y - (c.b.y - c.a.y) * v.x) / k, X = at(c.a, u, s), w = Math.min(A.w, B.w), fits = (l: number) => dot({ x: X.x - a.x, y: X.y - a.y }, u) >= l && dot({ x: b.x - X.x, y: b.y - X.y }, v) >= l
      // Knick bis 45°: das Zwischenstück entfällt; rechter Winkel: größere Schräge
      const ways = dot(u, v) > 0.7 ? [0] : dot(u, v) > -0.01 ? CHAMFER : []
      for (const h of ways) if (fits(h)) { const P = at(X, u, -h), Q = at(X, v, h); if (swap([A, c, B], [{ ...A, a, b: P }, { ...c, w, a: P, b: Q }, { ...B, a: Q, b }])) { again = true; changed.add(c.net); break } }
    }
  }
  if (!changed.size) return board
  // unberührte Netze behalten ihre Bahnen, in den geänderten wächst zusammen, was in einer Flucht liegt
  const hold = (n: number) => (p: Vec2, layer: string) => (vias.get(n) ?? []).some(v => D(v.at, p) < 2e-3) || (pads.get(n) ?? []).some(x => x.ls.includes(layer) && pointInPoly(p.x, p.y, x.poly))
  const next = { ...board, tracks: [...board.tracks.filter(t => !changed.has(t.net) || !may.has(t) || all.has(t) && !mine.has(t)), ...[...changed].flatMap(n => joinUp([...mine].filter(t => t.net === n), hold(n)))], edited: true }
  return checkLayout(next).airwires.length > checkLayout(board).airwires.length ? board : next
}
