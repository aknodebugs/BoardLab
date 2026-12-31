// Saubere Führung: drei Stellen, die jeder Betrachter sofort sieht und die Abstandsregeln nicht erfassen – eine Bahn, die ein Pad an der
// Seitenkante streift; ein Versatz, der kleiner ist als die Bahn breit; eine breite Bahn, die an einem kleinen Pad schmal und versetzt
// hindurchgeht. untidy() findet sie (für Bewertung und Tests), neaten() behebt sie nach dem Verlegen. Geändert wird nur, was danach
// überall den verlangten Abstand hält und dieselben Anschlüsse verbindet. Maße: Richtwerte.
import { viaOn, type Board, type Pad, type Track, type Vec2 } from '../../model'
import { arcPoints, distToSegment, padOutline, pointInPoly, rotate } from '../../geom'
import { netRules, rulesOf, skewLimit } from '../../rules'
import { trackLen } from '../lengths'
import { checkLayout, segSeg } from '../copper'
import { pairsOf } from '../../quality/common'
import { Clearance } from './clear'

export interface Untidy { kind: 'edge' | 'jog' | 'neck'; at: Vec2; net: number; layer: string; refs: string[]; text: string; /** seitlicher Sprung in mm (nur jog) */ off?: number }
/** Bis zu dieser Länge gilt das Zwischenstück als Versatz und nicht als eigener Weg */
const LINK = 2.6
const r4 = (v: number) => Math.round(v * 1e4) / 1e4, P = (x: number, y: number): Vec2 => ({ x: r4(x), y: r4(y) })
const D = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y), len = (t: Track) => D(t.a, t.b)
/** Linienzug einer Bahn, Bögen in kurzen Stücken: Ihre Sehne läge woanders als das Kupfer */
const run = (t: Track): Vec2[] => t.m ? arcPoints(t.a, t.m, t.b, 0.05) : [t.a, t.b]
const toTrack = (p: Vec2, t: Track) => { const l = run(t); let d = Infinity; for (let i = 1; i < l.length; i++) d = Math.min(d, distToSegment(p, l[i - 1], l[i])); return d }
const key = (p: Vec2) => `${Math.round(p.x * 1e3)}|${Math.round(p.y * 1e3)}`
const unit = (a: Vec2, b: Vec2): Vec2 => { const l = D(a, b) || 1; return { x: (b.x - a.x) / l, y: (b.y - a.y) / l } }
const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y
const cut = (p: Vec2, u: Vec2, q: Vec2, v: Vec2): Vec2 | null => { const k = u.x * v.y - u.y * v.x; if (Math.abs(k) < 1e-6) return null; const t = ((q.x - p.x) * v.y - (q.y - p.y) * v.x) / k; return P(p.x + u.x * t, p.y + u.y * t) }
const lin = (p: Vec2, u: Vec2, k: number) => P(p.x + u.x * k, p.y + u.y * k)
const straight = (u: Vec2) => Math.min(Math.abs(u.x), Math.abs(u.y)) < 0.01 || Math.abs(Math.abs(u.x) - Math.abs(u.y)) < 0.01

interface PadAt { p: Pad; ref: string; poly: Vec2[]; layers: string[]; /** Kühlfläche unter einem Baustein: Dort enden Stiche zu den Beinen daneben, wo sie wollen */ plate: boolean }
interface Exit { pad: PadAt; t: Track; /** Ende im Pad */ inner: 'a' | 'b' }

const padsOf = (b: Board): Map<number, PadAt[]> => {
  const m = new Map<number, PadAt[]>()
  for (const f of b.footprints) { const size = f.pads.map(p => p.size.x * p.size.y).sort((x, y) => x - y), mid = size[size.length >> 1] ?? 0; for (const p of f.pads) if (p.net > 0 && p.type !== 'np_thru') { const x = { p, ref: f.ref, poly: padOutline(p), layers: p.type === 'thru' ? b.copperLayers : p.layers, plate: f.pads.length > 4 && p.size.x * p.size.y > 4 * mid }, l = m.get(p.net); if (l) l.push(x); else m.set(p.net, [x]) } }
  return m
}
/** An Stellen teilen, an denen eine andere Bahn mitten auf einer Bahn endet: danach treffen sich Bahnen nur an Enden. Stücke einer festen Bahn bleiben fest. */
export function split(ts: Track[], fixed?: Set<Track>): Track[] {
  const out: Track[] = []
  for (const t of ts) {
    if (t.m) { out.push(t); continue }
    const at = [...new Map(ts.filter(x => x !== t && x.layer === t.layer).flatMap(x => [x.a, x.b]).filter(q => distToSegment(q, t.a, t.b) < 1.5e-3 && D(q, t.a) > 2e-3 && D(q, t.b) > 2e-3).map(q => [key(q), q])).values()].sort((p, q) => D(p, t.a) - D(q, t.a))
    if (!at.length) { out.push(t); continue }
    let a = t.a; for (const q of [...at, t.b]) { const x = { ...t, a, b: q }; if (fixed?.has(t)) fixed.add(x); out.push(x); a = q }
  }
  return out
}
/** Gerade Nachbarn gleicher Breite wieder zu einer Bahn */
export function joinUp(ts: Track[], hold: (p: Vec2, layer: string) => boolean): Track[] {
  let l = ts.filter(t => len(t) > 1e-4)
  for (let again = true; again;) {
    again = false
    const at = new Map<string, Track[]>(); for (const t of l) for (const p of [t.a, t.b]) { const k = t.layer + key(p), x = at.get(k); if (x) x.push(t); else at.set(k, [t]) }
    for (const [, x] of at) {
      if (x.length !== 2 || x[0] === x[1] || x.some(t => t.m) || Math.abs(x[0].w - x[1].w) > 1e-6) continue
      const [s, t] = x, p = [s.a, s.b].find(q => key(q) === key(t.a) || key(q) === key(t.b))!; if (hold(p, s.layer)) continue
      const a = key(s.a) === key(p) ? s.b : s.a, b = key(t.a) === key(p) ? t.b : t.a; if (dot(unit(a, p), unit(p, b)) < 0.99999) continue
      l = [...l.filter(q => q !== s && q !== t), { ...s, a, b }]; again = true; break
    }
  }
  return l
}

/** Austritt parallel zu einer Padachse, bei dem die Bahn seitlich über das Pad hinausragt, obwohl sie hineinpasste (unter 0,03 mm sieht es niemand) */
function edgeOf({ pad, t, inner }: Exit): number {
  if (pad.plate) return 0
  const I = t[inner], O = inner === 'a' ? t.b : t.a, u = rotate(unit(I, O), -pad.p.rot), q = rotate({ x: I.x - pad.p.at.x, y: I.y - pad.p.at.y }, -pad.p.rot)
  const across = Math.abs(u.x) > 0.98 ? pad.p.size.y : Math.abs(u.y) > 0.98 ? pad.p.size.x : 0; if (!across || t.w > across + 0.01) return 0
  return Math.max(0, Math.abs(Math.abs(u.x) > 0.98 ? q.y : q.x) + t.w / 2 - across / 2 - 0.03)
}
/** Im Pad oder so dicht an seinem Rand, dass eine Bahn dieser Breite noch darauf liegt */
const onPad = (q: Vec2, x: PadAt, w: number) => pointInPoly(q.x, q.y, x.poly) || x.poly.some((p, i) => distToSegment(q, p, x.poly[(i + 1) % x.poly.length]) < w / 2 - 0.01)
function exits(ts: Track[], pads: PadAt[]): Exit[] {
  const out: Exit[] = []
  for (const t of ts) if (!t.m) for (const pad of pads) {
    if (!pad.layers.includes(t.layer) || distToSegment(pad.p.at, t.a, t.b) > Math.hypot(pad.p.size.x, pad.p.size.y)) continue
    const a = onPad(t.a, pad, t.w), b = onPad(t.b, pad, t.w); if (a !== b) out.push({ pad, t, inner: a ? 'a' : 'b' })
  }
  return out
}
interface Jog { A: Track; B: Track; /** innere und äußere Enden */ a1: Vec2; b0: Vec2; a0: Vec2; b1: Vec2; path: Track[]; off: number; neck: boolean }
/** Zwei gleichgerichtete Bahnen, dazwischen nur ein kurzes Stück: seitlich versetzt um weniger als die Bahnbreite, oder in einer Flucht, aber dazwischen eingeschnürt */
function jogs(ts: Track[], pads: PadAt[]): Jog[] {
  const at = new Map<string, Track[]>(); for (const t of ts) if (!t.m) for (const p of [t.a, t.b]) { const k = t.layer + key(p), x = at.get(k); if (x) x.push(t); else at.set(k, [t]) }
  const out: Jog[] = [], done = new Set<Track>()
  for (const A of ts) {
    if (A.m || len(A) < 0.05) continue
    for (const end of ['a', 'b'] as const) {
      const a1 = A[end], a0 = end === 'a' ? A.b : A.a, u = unit(a0, a1); if (!straight(u)) continue
      // vom Ende aus höchstens LINK weit über kurze Stücke
      const Q: { p: Vec2; path: Track[]; l: number }[] = [{ p: a1, path: [], l: 0 }], seen = new Set([key(a1)])
      for (let h = 0; h < Q.length && h < 40; h++) for (const t of at.get(A.layer + key(Q[h].p)) ?? []) {
        if (t === A || Q[h].path.includes(t)) continue
        const n = key(t.a) === key(Q[h].p) ? t.b : t.a, v = unit(Q[h].p, n), L = len(t), off = Math.abs((Q[h].p.x - a1.x) * u.y - (Q[h].p.y - a1.y) * u.x)
        if (Q[h].path.length && dot(u, v) > 0.9999 && L >= 0.05 && !done.has(t)) {
          const narrow = Math.min(...Q[h].path.map(x => x.w)) < 0.75 * Math.min(A.w, t.w), neck = off < 0.004 && narrow
          const ahead = (Q[h].p.x - a1.x) * u.x + (Q[h].p.y - a1.y) * u.y
          if ((neck || off >= 0.004 && off < Math.max(Math.min(A.w, t.w), 0.2) + 1e-6) && ahead > -0.3 && Math.max(L, len(A)) > off * 2) {
            // liegt alles unter einem Pad, sieht man es nicht
            const hid = pads.some(x => x.layers.includes(A.layer) && [a1, Q[h].p, ...Q[h].path.flatMap(y => [y.a, y.b])].every(q => pointInPoly(q.x, q.y, x.poly)))
            if (!hid || neck) out.push({ A, B: t, a1, a0, b0: Q[h].p, b1: n, path: Q[h].path, off, neck })
          }
        }
        if (Q[h].l + L <= LINK && !seen.has(key(n))) { seen.add(key(n)); Q.push({ p: n, path: [...Q[h].path, t], l: Q[h].l + L }) }
      }
    }
    done.add(A)
  }
  return out
}

/** Seitlicher Versatz als Richtung, unabhängig davon, von welchem Ende aus gelesen */
function shiftOf(j: Jog): Vec2 { const u = unit(j.a0, j.a1), k = (j.b0.x - j.a0.x) * -u.y + (j.b0.y - j.a0.y) * u.x, s = u.x > 1e-6 || Math.abs(u.x) <= 1e-6 && u.y > 0 ? 1 : -1; return { x: -u.y * k * s, y: u.x * k * s } }
/** Paar: Laufen beide Leitungen spiegelbildlich zusammen oder auseinander, ist das der nötige Übergang vom Pad-Raster auf den Paarabstand */
const mirrored = (j: Jog, other: Jog[]) => { const v = shiftOf(j); const u = unit(j.a0, j.a1); return other.some(o => { const w = shiftOf(o), d = { x: o.a1.x - j.a1.x, y: o.a1.y - j.a1.y }; return Math.abs(dot(d, u)) < 0.8 && Math.abs(d.x * u.y - d.y * u.x) < 4 && dot(v, w) < 0 && Math.abs(o.off - j.off) < 0.13 }) }
/** Unsaubere Stellen eines Satzes Bahnen eines Netzes; other: Sprünge der Partnerleitung */
function look(ts: Track[], pads: PadAt[], other: Jog[] = [], fixed?: Set<Track>) {
  const s = split(ts, fixed), e = exits(s, pads).filter(x => edgeOf(x) > 0 && !s.some(o => { if (o === x.t || o.layer !== x.t.layer || o.w < x.t.w + 0.05) return false; const I = x.t[x.inner], O = x.inner === 'a' ? x.t.b : x.t.a, m = lin(I, unit(I, O), Math.min(D(I, O), 0.3)); return distToSegment(m, o.a, o.b) < (o.w - x.t.w) / 2 }))
  const all = jogs(s, pads); return { s, e, all, j: other.length ? all.filter(j => j.neck || !mirrored(j, other)) : all }
}
/** Zählt unsaubere Stellen in den Bahnen eines Netzes, für Änderungen Stück für Stück */
export function messIn(board: Board): (net: number, ts: Track[]) => number { const pads = padsOf(board); return (net, ts) => { const x = look(ts, pads.get(net) ?? []); return x.e.length + x.j.length } }
export function untidy(board: Board, only?: ReadonlySet<Track>): Untidy[] {
  const pads = padsOf(board), by = new Map<number, Track[]>(), out: Untidy[] = [], de = (v: number) => v.toFixed(2).replace('.', ',')
  for (const t of board.tracks) if (t.net > 0 && board.copperLayers.includes(t.layer) && (!only || only.has(t))) { const l = by.get(t.net); if (l) l.push(t); else by.set(t.net, [t]) }
  const mate = new Map(pairsOf(board).flatMap(x => [[x.p, x.n], [x.n, x.p]] as [number, number][])), hop = new Map<number, Jog[]>(); for (const n of mate.keys()) if (by.has(n)) hop.set(n, jogs(split(by.get(n)!), pads.get(n) ?? []))
  for (const [n, ts] of by) {
    const ps = pads.get(n) ?? [], x = look(ts, ps, hop.get(mate.get(n) ?? 0)), name = board.nets[n]
    for (const e of x.e) out.push({ kind: 'edge', at: e.t[e.inner], net: n, layer: e.t.layer, refs: [e.pad.ref], text: `${e.pad.ref}.${e.pad.p.num} (${name}): Bahn streift die Seitenkante des Pads` })
    for (const j of x.j) out.push({ kind: j.neck ? 'neck' : 'jog', at: j.a1, net: n, layer: j.A.layer, refs: [], text: j.neck ? `${name}: ${de(Math.min(j.A.w, j.B.w))} mm breite Bahn unterwegs eingeschnürt` : `${name}: Bahn springt um ${de(j.off)} mm zur Seite`, ...(j.neck ? {} : { off: j.off }) })
  }
  return out
}

/** Hängt alles, was vorher über diese Bahnen verbunden war, noch zusammen? Vorhandene Bahnen (old) gelten auch als angeschlossen, wenn sie nur im Ring eines Vias enden; neue müssen seine Mitte treffen. */
function parts(board: Board, n: number, ts: Track[], pads: PadAt[], old: ReadonlySet<Track>): number[] {
  const vias = board.vias.filter(v => v.net === n), N = pads.length + vias.length + ts.length, up = Array.from({ length: N }, (_, i) => i), find = (i: number): number => { while (up[i] !== i) i = up[i] = up[up[i]]; return i }, join = (a: number, b: number) => { up[find(a)] = find(b) }
  const lines = ts.map(run)
  ts.forEach((t, i) => {
    const me = pads.length + vias.length + i
    pads.forEach((p, k) => { if (p.layers.includes(t.layer) && (toTrack(p.p.at, t) < t.w / 2 || [t.a, t.b].some(q => pointInPoly(q.x, q.y, p.poly)))) join(me, k) })
    vias.forEach((v, k) => { if (viaOn(v, t.layer, board) && toTrack(v.at, t) < Math.max(0.02, t.w / 2 - 0.02, old.has(t) ? v.d / 2 : 0)) join(me, pads.length + k) })
    for (let j = 0; j < i; j++) { const o = ts[j]; if (o.layer === t.layer && lines[i].some((b, x) => x > 0 && lines[j].some((d, y) => y > 0 && segSeg(lines[i][x - 1], b, lines[j][y - 1], d).d < 2e-3))) join(me, pads.length + vias.length + j) }
  })
  return Array.from({ length: pads.length + vias.length }, (_, i) => find(i))
}
/** gleiche Gruppen wie vorher (oder gröbere) */
const keeps = (a: number[], b: number[]) => { const m = new Map<number, number>(); return a.every((g, i) => { const k = m.get(g); if (k === undefined) { m.set(g, b[i]); return true } return k === b[i] }) }

/** Schnelles Paar: Anteil der Bahn a, neben der b im Paarabstand läuft, und Längenunterschied */
function beside(a: Track[], b: Track[], gap: number): { share: number; skew: number } {
  const flat = (l: Track[]) => l.flatMap(t => { const p = run(t); return p.slice(1).map((q, i) => ({ ...t, m: undefined, a: p[i], b: q })) }), sum = (l: Track[]) => l.reduce((s, t) => s + trackLen(t), 0)
  const L = sum(a), lim = Math.max(0.35, gap * 1.5), B = flat(b); let c = 0
  for (const t of flat(a)) { const k = Math.max(1, Math.round(len(t) / 0.2)); for (let i = 0; i < k; i++) { const f = (i + 0.5) / k, m = { x: t.a.x + (t.b.x - t.a.x) * f, y: t.a.y + (t.b.y - t.a.y) * f }; if (B.some(o => o.layer === t.layer && distToSegment(m, o.a, o.b) - o.w / 2 - t.w / 2 < lim)) c += len(t) / k } }
  return { share: L ? c / L : 0, skew: Math.abs(L - sum(b)) }
}
export function neaten(board: Board, may: ReadonlySet<Track>, skip: ReadonlySet<number> = new Set(), eachNet = true): Board {
  const pads = padsOf(board), nets = [...new Set([...may].filter(t => t.net > 0 && !t.m && !skip.has(t.net) && board.copperLayers.includes(t.layer)).map(t => t.net))]; if (!nets.length) return board
  const cl = new Clearance(board), mate = new Map(pairsOf(board).flatMap(x => [[x.p, { n: x.n, gap: x.pair.gap, limit: skewLimit(x.pair) }], [x.n, { n: x.p, gap: x.pair.gap, limit: skewLimit(x.pair) }]] as [number, Mate][])); let tracks = board.tracks, changed = false
  const mine = new Set([...may].filter(t => board.copperLayers.includes(t.layer))), net = (l: Track[], k: number) => l.filter(t => t.net === k)
  const nr = netRules(board), least = (n: number) => nr[n]?.trackWidth ?? rulesOf(board).trackWidth
  // Paare werden immer am Zustand vor dem Glätten gemessen: Sonst käme in jeder Runde ein Stück Längenunterschied dazu
  const start0 = new Map([...mate].map(([n, m]) => [n, beside(net(tracks, n), net(tracks, m.n), m.gap)])), fair = (n: number, m: Mate, give: number) => { const was = start0.get(n)!, is = beside(net(tracks, n), net(tracks, m.n), m.gap); return is.share >= was.share - (is.skew < was.skew - 0.05 ? 0.05 : give) && is.skew <= Math.max(was.skew + 1e-6, Math.min(was.skew + 0.15, m.limit)) }
  /** ein Netz glätten; Rückgabe: Stellen, die bleiben */
  const one = (n: number, check: boolean): number => {
    const ps = pads.get(n) ?? [], vias = board.vias.filter(v => v.net === n), fixed = tracks.filter(t => t.net === n && !mine.has(t) && board.copperLayers.includes(t.layer)), pinned = new Set(fixed), lo = least(n), start = tracks.filter(t => t.net === n && mine.has(t))
    const other = mate.has(n) ? jogs(split(net(tracks, mate.get(n)!.n)), pads.get(mate.get(n)!.n) ?? []) : []
    // mittig aus dem Pad und dann ein kleiner Knick ist besser als an der Kante entlang
    const rate = (ts: Track[]) => { const x = look([...fixed, ...ts], ps, other, pinned); return { bad: 1.01 * x.e.length + x.j.length, x } }
    const soft = (ts: Track[]) => ts.reduce((s, t) => s + len(t) + 0.15 + 8 * Math.max(0, 0.5 - t.w) * len(t) * 0.02, 0)
    let cur = split(start), now = rate(cur); if (!now.bad) return 0
    const old = new Set([...fixed, ...cur]), conn = parts(board, n, [...fixed, ...cur], ps, old); for (const t of start) cl.removeTrack(t)
    const hold = (p: Vec2, l: string) => vias.some(v => D(v.at, p) < 2e-3) || ps.some(q => q.layers.includes(l) && D(q.p.at, p) < 2e-3) || fixed.some(t => t.layer === l && toTrack(p, t) < 2e-3)
    const free = (t: Track) => cl.free(t.layer, t.a, t.b, t.w, n)
    for (let round = 0; round < 60; round++) {
      let best: { ts: Track[]; r: ReturnType<typeof rate>; c: number } | null = null
      const offer = (drop: Set<Track>, add: Track[]) => {
        // nie schmaler als die Netzklasse verlangt – außer das ersetzte Stück war es schon
        const thin = Math.min(lo, ...[...drop].map(t => t.w)), put = add.filter(t => len(t) > 1e-3).map(t => t.w < thin - 1e-9 ? { ...t, w: thin } : t)
        if (put.some(t => !straight(unit(t.a, t.b)) && len(t) > 0.006) || !put.every(free)) return
        const ts = split([...cur.filter(t => !drop.has(t)), ...put]), r = rate(ts), c = soft(ts)
        if (r.bad >= now.bad || best && (r.bad > best.r.bad || r.bad === best.r.bad && c >= best.c - 1e-6)) return
        if (!keeps(conn, parts(board, n, [...fixed, ...ts], ps, old))) return
        best = { ts, r, c }
      }
      for (const j of now.x.j) if (![j.A, j.B, ...j.path].some(t => pinned.has(t))) flatten(j, cur, ps, vias.map(v => v.at), offer)
      for (const e of now.x.e) if (!pinned.has(e.t)) leave(e, cur, ps, offer)
      if (!best) break
      cur = joinUp((best as { ts: Track[] }).ts, hold); cur = split(cur); now = rate(cur); if (!now.bad) break
    }
    cur = joinUp(cur, hold)
    const next = [...tracks.filter(t => t.net !== n || !mine.has(t)), ...cur], b0 = { ...board, tracks }, b1 = { ...board, tracks: next }
    // Paare: Die gemeinsame Führung und die gleiche Länge gehen vor
    const m = mate.get(n), before = tracks; tracks = next; const pairOk = !check || !m || fair(n, m, 0.01); tracks = before
    // Zweite Meinung: Die Luftlinien der ganzen Platine dürfen nicht mehr werden (eachNet = false: prüft der Aufrufer einmal am Ende)
    if (pairOk && rate(split(cur)).bad < rate(split(start)).bad && (!eachNet || checkLayout(b1).airwires.length <= checkLayout(b0).airwires.length)) { tracks = next; changed = true; for (const t of cur) { cl.addTrack(t); mine.add(t) } } else for (const t of start) cl.addTrack(t)
    return rate(split(net(tracks, n).filter(t => mine.has(t)))).bad
  }
  /** Paar gemeinsam: Einzeln geglättet liefen die Leitungen kurz auseinander. Ist die Führung danach schlechter, zurück und jede für sich mit Vergleich */
  const two = (p: number, m: Mate): number => {
    const old = tracks, had = changed
    let left = one(p, false) + one(m.n, false); if (left) left = one(p, false) + one(m.n, false)
    if (tracks === old || fair(p, m, 0.015) && fair(m.n, mate.get(m.n) ?? m, 0.015)) return left
    for (const t of tracks) if (!old.includes(t)) cl.removeTrack(t)
    for (const t of old) if (!tracks.includes(t)) cl.addTrack(t)
    tracks = old; changed = had; return one(p, true) + one(m.n, true)
  }
  // Nachbarn stehen sich im Weg: Was in der ersten Runde nicht ging, geht oft, wenn das andere Netz schon gerade liegt
  for (let pass = 0, before = Infinity; pass < 8; pass++) {
    let left = 0; const done = new Set<number>()
    for (const n of nets) { if (done.has(n)) continue; const m = mate.get(n), both = m && nets.includes(m.n); done.add(n); if (both) done.add(m.n); left += both ? two(n, m) : one(n, true) }
    if (!left || left >= before) break
    before = left
  }
  return changed ? { ...board, tracks, edited: true } : board
}
/** Partnerleitung eines Paars, Paarabstand und erlaubter Längenunterschied */
interface Mate { n: number; gap: number; limit: number }
type Offer = (drop: Set<Track>, add: Track[]) => void

/** Versatz beseitigen: eine der beiden Bahnen auf die Flucht der anderen legen; was am Zwischenstück hing, kommt senkrecht als kurzer Stich dazu */
function flatten(j: Jog, ts: Track[], pads: PadAt[], vias: Vec2[], offer: Offer) {
  const layer = j.A.layer, mids = new Set(j.path), near = [j.a1, j.b0, ...j.path.flatMap(t => [t.a, t.b])]
  // auch die Reste, die nur vom Zwischenstück zum Pad führen
  for (let more = true; more;) { more = false; for (const t of ts) if (t !== j.A && t !== j.B && !mids.has(t) && t.layer === layer && !t.m && len(t) < 1.3 && [t.a, t.b].every(q => near.some(p => D(p, q) < 1.3)) && [t.a, t.b].some(q => [...mids].some(m => key(m.a) === key(q) || key(m.b) === key(q)))) { mids.add(t); more = true } }
  const keys = new Set([...mids].flatMap(t => [key(t.a), key(t.b)])), widest = Math.max(...[...mids].map(t => t.w), 0.2)
  interface End { end: Vec2; add: Track[]; drop?: Track }
  /** Möglichkeiten, die Gerade durch p0 in Richtung u außen (g1) an den alten Weg von go anzuschließen */
  const tails = (go: Track, g1: Vec2, p0: Vec2, u: Vec2): End[] => {
    const foot = (p: Vec2) => lin(p0, u, (p.x - p0.x) * u.x + (p.y - p0.y) * u.y), ends: End[] = []
    const at = ts.filter(t => t !== go && !mids.has(t) && t.layer === layer && [t.a, t.b].some(q => key(q) === key(g1))), tied = vias.some(v => D(v, g1) < 2e-3) || pads.some(p => p.layers.includes(layer) && D(p.p.at, g1) < 2e-3)
    if (D(foot(g1), g1) < 0.004) ends.push({ end: g1, add: [] })
    else {
      if (at.length === 1 && !at[0].m && !tied) { const c = at[0], far = key(c.a) === key(g1) ? c.b : c.a, x = cut(p0, u, far, unit(far, g1)); if (x && D(x, g1) < 3 && dot(unit(far, x), unit(far, g1)) > 0.99) ends.push({ end: x, add: [{ ...c, a: far, b: x }], drop: c }) }
      ends.push({ end: foot(g1), add: [{ ...go, w: Math.min(go.w, widest), a: foot(g1), b: g1 }] })
      // kurz vor dem Ende unter 45° (oder gerade) auf die alte Lage wechseln
      const d = D(foot(g1), g1), back = lin(foot(g1), u, -d); ends.push({ end: back, add: [{ ...go, a: back, b: g1 }] })
    }
    return ends
  }
  /** Anschlüsse am Zwischenstück: Pads, Vias, Enden anderer Bahnen – als Stich senkrecht auf die neue Gerade */
  const stubsTo = (all: Set<Track>, skip: Vec2[], w: number, foot: (p: Vec2) => Vec2): Track[] => [
    ...pads.filter(p => p.layers.includes(layer) && keys.has(key(p.p.at))).map(p => ({ p: p.p.at, w: Math.min(p.p.size.x, p.p.size.y) })), ...vias.filter(v => keys.has(key(v))).map(p => ({ p, w: 9 })),
    ...ts.filter(t => !all.has(t) && t.layer === layer).flatMap(t => [t.a, t.b].filter(q => keys.has(key(q)) && !skip.some(s => key(q) === key(s))).map(p => ({ p, w: t.w })))
  ].map(h => ({ ...j.A, w: Math.min(h.w, w), a: P(h.p.x, h.p.y), b: foot(h.p) }))
  for (const [stay, go, s0, s1, g1] of [[j.A, j.B, j.a0, j.a1, j.b1], [j.B, j.A, j.b1, j.b0, j.a0]] as const) {
    const u = unit(s0, s1), foot = (p: Vec2) => lin(s0, u, (p.x - s0.x) * u.x + (p.y - s0.y) * u.y)
    const drop = new Set<Track>([stay, go, ...mids]), ends: End[] = j.off < 0.004 ? [{ end: g1, add: [] }] : tails(go, g1, s0, u)
    for (const e of ends) {
      if (dot({ x: e.end.x - s0.x, y: e.end.y - s0.y }, u) <= D(s0, s1) * 0.5) continue
      const all = e.drop ? new Set([...drop, e.drop]) : drop
      const stub = stubsTo(all, [g1, s0], widest, foot)
      for (const w of [...new Set([Math.max(stay.w, go.w), Math.min(stay.w, go.w)])]) offer(all, [{ ...stay, w, a: s0, b: e.end }, ...e.add, ...stub])
    }
  }
  // Läuft das Zwischenstück selbst ein Stück geradeaus (durch die Mitte enger Pads), ist seine Flucht oft die einzige, die überall
  // Abstand hält: dann kommen beide Bahnen darauf
  const u = unit(j.a0, j.a1), side = (q: Vec2) => (q.x - j.a0.x) * -u.y + (q.y - j.a0.y) * u.x, seen = [0, side(j.b0)]
  for (const q of [...pads.filter(p => p.layers.includes(layer) && keys.has(key(p.p.at))).map(p => P(p.p.at.x, p.p.at.y)), ...j.path.filter(t => len(t) > 0.05 && Math.abs(dot(unit(t.a, t.b), u)) > 0.9999).map(t => t.a)]) {
    if (seen.some(s => Math.abs(s - side(q)) < 0.004)) continue
    seen.push(side(q)); const foot = (p: Vec2) => lin(q, u, (p.x - q.x) * u.x + (p.y - q.y) * u.y)
    for (const x of tails(j.A, j.a0, q, { x: -u.x, y: -u.y })) for (const y of tails(j.B, j.b1, q, u)) {
      if (dot({ x: y.end.x - x.end.x, y: y.end.y - x.end.y }, u) < 0.1) continue
      const all = new Set<Track>([j.A, j.B, ...mids, ...[x.drop, y.drop].filter((t): t is Track => !!t)])
      for (const w of [...new Set([Math.max(j.A.w, j.B.w), Math.min(j.A.w, j.B.w)])]) offer(all, [{ ...j.A, w, a: x.end, b: y.end }, ...x.add, ...y.add, ...stubsTo(all, [j.a0, j.b1], widest, foot)])
    }
  }
  // oder nur eine Seite davon: Was auf der anderen Seite nötig ist (Nachbar im Weg), bleibt, wie es liegt
  let at = j.a1
  j.path.forEach((t, i) => {
    const from = at, to = key(t.a) === key(from) ? t.b : t.a, v = unit(from, to); at = to
    if (len(t) < 0.05 || Math.abs(dot(v, u)) < 0.9999) return
    for (const [go, g1, p0, dir, gone] of [[j.B, j.b1, from, v, j.path.slice(i)], [j.A, j.a0, to, { x: -v.x, y: -v.y }, j.path.slice(0, i + 1)]] as const) {
      if (D(lin(p0, dir, dot({ x: g1.x - p0.x, y: g1.y - p0.y }, dir)), g1) < 0.004) continue
      const foot = (p: Vec2) => lin(p0, dir, (p.x - p0.x) * dir.x + (p.y - p0.y) * dir.y)
      for (const y of tails(go, g1, p0, dir)) {
        if (dot({ x: y.end.x - p0.x, y: y.end.y - p0.y }, dir) < 0.1) continue
        // was sonst am Zwischenstück hing und nicht mit wegfällt, bleibt liegen: Anschlüsse nur an den weggefallenen Stücken
        const all = new Set<Track>([go, ...gone, ...(y.drop ? [y.drop] : [])]), loose = new Set(gone.flatMap(q => [key(q.a), key(q.b)])), stubs = stubsTo(all, [g1, p0], widest, foot).filter(q => loose.has(key(q.a)))
        offer(all, [{ ...go, w: Math.min(go.w, t.w), a: p0, b: y.end }, ...y.add, ...stubs])
      }
    }
  })
}

/** Pad durch die Mitte verlassen: geradeaus, dann höchstens ein 45°-Stück zurück auf den alten Weg */
function leave(e: Exit, ts: Track[], pads: PadAt[], offer: Offer) {
  const { pad, t } = e, layer = t.layer, c = P(pad.p.at.x, pad.p.at.y), drop = new Set(ts.filter(x => x.layer === layer && !x.m && onPad(x.a, pad, x.w) && onPad(x.b, pad, x.w)))
  const deg = (p: Vec2) => ts.filter(x => x.layer === layer && [x.a, x.b].some(q => key(q) === key(p))).length
  // Weg vom Pad weg bis zur nächsten Verzweigung
  const way: Track[] = [t], pts: Vec2[] = [t[e.inner], e.inner === 'a' ? t.b : t.a]
  while (way.length < 7 && deg(pts[pts.length - 1]) === 2 && !pads.some(p => p.p !== pad.p && p.layers.includes(layer) && pointInPoly(pts[pts.length - 1].x, pts[pts.length - 1].y, p.poly))) {
    const p = pts[pts.length - 1], x = ts.find(q => q.layer === layer && !q.m && !way.includes(q) && [q.a, q.b].some(z => key(z) === key(p))); if (!x) break
    way.push(x); pts.push(key(x.a) === key(p) ? x.b : x.a)
  }
  // Andere Bahnen, die über dieselben Stücke im Pad laufen, behalten ihren Anschluss: Stücke im Pad fallen nur weg, wenn niemand sonst daran hängt
  const others = ts.some(x => x !== t && x.layer === layer && !drop.has(x) && [...drop].some(d => [d.a, d.b].some(q => key(q) === key(x.a) || key(q) === key(x.b))))
  const gone = others ? new Set<Track>() : drop, half = Math.max(pad.p.size.x, pad.p.size.y) / 2
  for (const deg0 of [0, 90, 180, 270]) {
    const d = rotate({ x: 1, y: 0 }, deg0 + pad.p.rot)
    for (let i = 0; i < way.length; i++) {
      const A = pts[i], B = pts[i + 1], v = unit(A, B), rest = way.slice(0, i + 1), from = (X: Vec2, mid: Vec2[]) => {
        // auch rückwärts verlängert, solange der Weg insgesamt vorwärts bleibt (prüft der Winkel unten)
        const s = dot(v, { x: X.x - A.x, y: X.y - A.y }); if (s < -2.5 || s > D(A, B) - 1e-3) return
        const line = [c, ...mid, X, B]; for (let k = 2; k < line.length; k++) if (D(line[k - 1], line[k]) > 1e-3 && D(line[k - 2], line[k - 1]) > 1e-3 && dot(unit(line[k - 2], line[k - 1]), unit(line[k - 1], line[k])) < -0.01) return
        offer(new Set([...gone, ...rest]), line.slice(1).map((p, k) => ({ ...way[i], w: Math.min(way[i].w, k === 0 ? t.w : way[i].w), a: line[k], b: p })))
      }
      // bis zum nächsten Knoten, dort unter beliebiger Richtung ankommen
      for (const turn of [45, -45, 90, -90]) { const X = cut(c, d, B, rotate(d, turn)); if (X && dot(d, { x: X.x - c.x, y: X.y - c.y }) > half * 0.9 && D(X, B) < 2) offer(new Set([...gone, ...rest]), [{ ...t, a: c, b: X }, { ...way[i], a: X, b: B }]) }
      const X = cut(c, d, A, v); if (X && dot(d, { x: X.x - c.x, y: X.y - c.y }) > 0) from(X, [])
      for (const s of [0.15, 0.4, 0.8, 1.5, 2.5, 4]) { const m = lin(c, d, half + s); for (const turn of [45, -45]) { const g = rotate(d, turn), Y = cut(m, g, A, v); if (Y && dot(g, { x: Y.x - m.x, y: Y.y - m.y }) > 1e-3) from(Y, [m]) } }
    }
  }
}
