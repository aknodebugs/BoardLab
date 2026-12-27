// Differenzpaare als Paar verlegen: Die Mitte des Paars wird wie eine einzige breite Bahn gesucht (zwei Bahnen + Spalt) und
// danach in beide Bahnen geteilt – so laufen sie überall mit gleichem Abstand. Die Stationen werden der Reihe nach verbunden,
// wie man es von Hand macht: Buchse → ESD-Schutz (hinein auf der einen, heraus auf der anderen Seite) → Controller.
// Was am Paar sonst noch hängt (doppelte Kontakte der USB-C-Buchse, Pull-ups), verbindet danach der verhandelnde Router.
import type { Board, Footprint, Pad, Track, Vec2 } from '../../model'
import { isConnector } from '../../design/place'
import { angleOff, padOutline } from '../../geom'
import { lineGeometry } from '../../stackup'
import { widthFor, pairZ } from '../../calc/impedance'
import { netRules, rulesOf, type DiffPair } from '../../rules'
import { pairsOf } from '../../quality/common'
import { kindOfPair } from '../pairKinds'
import { Effort } from './effort'
import { simplify } from '../routeTools'
import { Clearance } from './clear'
import { negotiate } from './negotiate'

const r4 = (v: number) => Math.round(v * 1e4) / 1e4
const D = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y)
const add = (a: Vec2, u: Vec2, k: number): Vec2 => ({ x: a.x + u.x * k, y: a.y + u.y * k })
const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y
/** Seite, zu der offsetInner bei positivem Maß versetzt */
const left = (u: Vec2): Vec2 => ({ x: -u.y, y: u.x })

// ---------- Regeln ----------

/** Zielimpedanz nach der Schnittstelle (pairKinds: USB 90 Ω, CAN und RS-485 120 Ω, Ethernet 100 Ω …), unbekannt 100 Ω */
export const pairTarget = (p: Pick<DiffPair, 'p' | 'n' | 'kind'>) => kindOfPair(p)?.ohm ?? 100
/** Breite und Spalt eines Paars, die zwischen Feinraster-Pads noch gehen (mm, Richtwert) */
const PAIR_W: [number, number] = [0.15, 0.3], PAIR_STD = 0.2
export interface PairPlan { pair: DiffPair; target: number; /** gerechneter Wellenwiderstand mit den gewählten Maßen, null = nicht berechenbar */ ohm: number | null; reached: boolean; note: string }

/** Breite und Spalt eines Paars aus dem Lagenaufbau; ist die Zielimpedanz nicht erreichbar, übliche Maße und ein Hinweis */
export function planPair(board: Board, p: DiffPair): PairPlan {
  const rules = rulesOf(board), target = board.pairTargets?.[p.name]?.ohm ?? pairTarget(p), gap = Math.max(rules.clearance, p.gap || 0.15), g = lineGeometry(board, board.copperLayers[0])
  const std = Math.max(rules.trackWidth, PAIR_STD), de = (v: number) => String(+v.toFixed(2)).replace('.', ',')
  if (g.kind !== 'micro' && g.kind !== 'strip') return { pair: { ...p, gap, width: std }, target, ohm: null, reached: false, note: `${p.name}: keine Bezugsfläche, Impedanz nicht berechnet.` }
  const f = widthFor(g, target, gap), lo = Math.max(rules.trackWidth, PAIR_W[0])
  if (f && f.w >= lo - 0.01 && f.w <= PAIR_W[1] + 0.01) { const w = Math.max(lo, Math.round(f.w * 100) / 100); return { pair: { ...p, gap, width: w }, target, ohm: pairZ(g, w, gap).z, reached: true, note: `${p.name}: ${de(w)} mm Bahn, ${de(gap)} mm Spalt für ${target} Ω.` } }
  const w = f && f.w < lo ? lo : std, z = pairZ(g, w, gap).z
  return { pair: { ...p, gap, width: w }, target, ohm: z, reached: false, note: `${p.name}: ${target} Ω bräuchten hier ${f ? de(f.w) + ' mm breite Bahnen' : 'einen anderen Lagenaufbau'}; vorgesehen ${de(w)}/${de(gap)} mm (rund ${Math.round(z)} Ω). Für kurze Strecken bei USB Full Speed, CAN und RS-485 üblich (Richtwert), für USB High Speed 4 Lagen nehmen.` }
}

/** Erkannte Paare (USB, CAN, RS-485, …) mit Breite und Spalt aus dem Lagenaufbau in die Regeln eintragen; vorhandene Einträge bleiben. */
export function addPairRules(board: Board): { board: Board; plans: PairPlan[] } {
  const rules = rulesOf(board), found = pairsOf(board, rules).filter(x => !x.listed).map(x => x.pair), names = new Set(found.flatMap(p => [p.p, p.n]))
  // RS-485 heißt A/B – diese Endung allein sagt zu wenig, deshalb nur mit „485" im Namen
  for (const n of board.nets) { const m = /^(.*485.*[_-])A$/i.exec(n), q = m && board.nets.find(x => x.toUpperCase() === (m[1] + 'B').toUpperCase()); if (q && !names.has(n.replace(/^\//, ''))) found.push({ name: m[1].replace(/^\/|[_-]$/g, ''), p: n.replace(/^\//, ''), n: q.replace(/^\//, ''), gap: Math.max(0.15, rules.clearance) }) }
  const plans = found.map(p => planPair(board, p))
  return plans.length ? { board: { ...board, rules: { ...rules, diffPairs: [...(rules.diffPairs ?? []), ...plans.map(x => x.pair)] } }, plans } : { board, plans }
}
export const withPairs = (b: Board): Board => addPairRules(b).board

// ---------- Verlegen ----------

/** Paar-Anschluss: je ein Pad, Richtung heraus, Punkt davor, an dem die beiden Bahnen nebeneinander liegen */
interface Port { p: Pad; n: Pad; e: Vec2; m: Vec2; s: number; layer: string; cost: number; /** liegt P links von der Richtung e? */ pLeft: boolean }
export interface PairLeg { pair: string; from: string; to: string; ok: boolean; why?: string; /** die Suche hörte an der Arbeitsgrenze oder auf Wunsch auf: kein Beweis, dass es nicht geht */ cut?: boolean }

function ports(f: Footprint[], P: number, N: number, layers: string[], w: number, gap: number, clr: number): Port[] {
  const ps = f.flatMap(x => x.pads.filter(p => p.net === P && p.type !== 'np_thru').map(p => ({ p, f: x }))), ns = f.flatMap(x => x.pads.filter(p => p.net === N && p.type !== 'np_thru').map(p => ({ p, f: x })))
  const cand = ps.flatMap(a => ns.map(b => ({ a, b, d: D(a.p.at, b.p.at) }))), min = Math.min(...cand.map(c => c.d)), out: Port[] = [], h = (w + gap) / 2
  for (const { a, b, d } of cand) {
    if (d > min * 1.3 + 0.02 || d < 0.05) continue
    const u = { x: (b.p.at.x - a.p.at.x) / d, y: (b.p.at.y - a.p.at.y) / d }
    if (Math.min(Math.abs(u.x), Math.abs(u.y)) > 0.12) continue   // nur Pads (fast) in einer waagerechten oder senkrechten Reihe
    const n: Vec2 = Math.abs(u.x) > Math.abs(u.y) ? { x: 0, y: 1 } : { x: 1, y: 0 }, m = { x: (a.p.at.x + b.p.at.x) / 2, y: (a.p.at.y + b.p.at.y) / 2 }
    const c = { x: f.reduce((s, x) => s + x.at.x, 0) / f.length, y: f.reduce((s, x) => s + x.at.y, 0) / f.length }
    const all = f.flatMap(x => x.pads), layer = [a.p, b.p].every(p => p.type === 'thru') ? layers[0] : layers.find(l => [a.p, b.p].every(p => p.type === 'thru' || p.layers.includes(l)))
    if (!layer) continue
    // beide Pads zwischen Pads des Paars (USB-C, mittleres Paar): die äußeren kämen nicht mehr ohne Via an ihr Netz
    const inner = [a.p, b.p].every(q => { const row = all.filter(x => x !== q && Math.abs((x.at.x - q.at.x) * n.x + (x.at.y - q.at.y) * n.y) < 0.05); const near = (s: number) => row.filter(x => dot({ x: x.at.x - q.at.x, y: x.at.y - q.at.y }, u) * s > 0.01).sort((x, y) => D(x.at, q.at) - D(y.at, q.at))[0]; return [1, -1].every(s => { const z = near(s); return z && (z.net === P || z.net === N) }) })
    for (const sgn of [1, -1]) {
      const e = { x: n.x * sgn, y: n.y * sgn }, half = Math.max(...[a.p, b.p].map(q => Math.max(...padOutline(q).map(v => dot({ x: v.x - m.x, y: v.y - m.y }, e)))))
      const outw = dot({ x: m.x - c.x, y: m.y - c.y }, e), lat = Math.abs(d / 2 - h)
      // liegt ein fremdes Pad dazwischen (Masse am ESD-Teil), braucht es Platz für sein eigenes Via
      const mid = all.some(x => x !== a.p && x !== b.p && x.net > 0 && D(x.at, m) < d / 2 - 0.1)
      // Massepad mitten vor dem Paar (Schutzdiode im SOT-23, Durchlauf unter dem Teil): erst links und rechts daran vorbei und an seinem Via, dann zusammen
      const ahead = d / 2 - w / 2 - clr, past = Math.max(-Infinity, ...all.filter(x => x !== a.p && x !== b.p && x.net !== a.p.net && x.net !== b.p.net).map(x => padOutline(x).map(v => ({ k: dot({ x: v.x - m.x, y: v.y - m.y }, e), q: Math.abs(dot({ x: v.x - m.x, y: v.y - m.y }, u)) })))
        .filter(o => Math.min(...o.map(v => v.k)) > half && Math.min(...o.map(v => v.k)) < half + 3 && Math.max(...o.map(v => v.q)) < ahead).map(o => Math.max(...o.map(v => v.k))))
      const s = Math.max(half + Math.max(lat + 0.12 + (mid ? 0.7 : 0), (2 * w + gap) / 2 + clr + 0.05), past + clr + w / 2 + lat + 0.7)
      const pl = dot({ x: a.p.at.x - m.x, y: a.p.at.y - m.y }, left(e)) > 0
      out.push({ p: a.p, n: b.p, e, m, s, layer, cost: (outw < -0.05 ? 8 : 0) + (inner ? 5 : 0), pLeft: pl })
    }
  }
  return out
}
const front = (q: Port, k = 0) => add(q.m, q.e, q.s + k)
/** Schnitt der Geraden (p, u) und (q, v) */
const meet = (p: Vec2, u: Vec2, q: Vec2, v: Vec2): Vec2 | null => { const k = u.x * v.y - u.y * v.x; if (Math.abs(k) < 1e-6) return null; const t = ((q.x - p.x) * v.y - (q.y - p.y) * v.x) / k; return { x: p.x + u.x * t, y: p.y + u.y * t } }
const unit = (a: Vec2, b: Vec2): Vec2 => { const l = D(a, b) || 1; return { x: (b.x - a.x) / l, y: (b.y - a.y) / l } }
/** Zellenweg genau an den Punkt vor den Pads anschließen: erstes Stück auf die Achse des Anschlusses legen */
function snap(pts: Vec2[], f: Vec2, e: Vec2): Vec2[] {
  if (pts.length < 2) return [f, ...pts]
  const v = unit(pts[0], pts[1])
  if (Math.abs(v.x * e.y - v.y * e.x) > 0.01) { const x = meet(f, e, pts[0], v); return x ? [f, x, ...pts.slice(1)] : pts }
  if (pts.length === 2) {
    // gerade durch: seitlicher Rest als kleiner 45°-Versatz in der Mitte
    const off = (pts[1].x - f.x) * -e.y + (pts[1].y - f.y) * e.x, L = dot({ x: pts[1].x - f.x, y: pts[1].y - f.y }, e), k = Math.abs(off)
    // Unter 0,1 mm kein eigener Knick: Das gleicht der Anschluss am Pad mit aus
    if (k < 0.1 || L < 3 * k) return [f, add(f, e, L)]
    return [f, add(f, e, (L - k) / 2), add(add(f, e, (L + k) / 2), { x: -e.y, y: e.x }, off), pts[1]]
  }
  const x = meet(f, e, pts[1], unit(pts[1], pts[2])); return x ? [f, x, ...pts.slice(2)] : pts
}

/** Linienzug seitlich versetzen; Stücke, die auf der Innenseite kürzer als der Versatz sind und sich dabei umdrehen, entfallen */
export function offsetInner(pts: Vec2[], off: number): Vec2[] {
  let seg = pts.slice(1).map((b, i) => ({ a: pts[i], u: unit(pts[i], b) })).map(({ a, u }) => ({ p: add(a, { x: -u.y, y: u.x }, off), u }))
  const end = (q: Vec2, u: Vec2) => add(q, { x: -u.y, y: u.x }, off)
  for (;;) {
    const out = [end(pts[0], seg[0].u)]
    for (let i = 1; i < seg.length; i++) out.push(meet(seg[i - 1].p, seg[i - 1].u, seg[i].p, seg[i].u) ?? seg[i].p)
    out.push(end(pts[pts.length - 1], seg[seg.length - 1].u))
    const k = seg.findIndex((s, i) => i > 0 && i < seg.length - 1 && dot({ x: out[i + 1].x - out[i].x, y: out[i + 1].y - out[i].y }, s.u) < 0)
    if (k < 0) return out
    seg = seg.filter((_, i) => i !== k)
  }
}

interface PairOptions { nets: number[]; /** Abschnitte „Paar|von|nach", die ohnehin nicht gehen */ skip?: ReadonlySet<string>; /** Abschnitte, deren Weg mehr Suchschritte braucht als üblich ('*' = alle) */ far?: ReadonlySet<string>; via: { d: number; drill: number }; effort?: Effort; shouldStop?: () => boolean }
/**
 * Alle Paare der Regeln verlegen, deren Netze noch keine Bahn haben. Was nicht als Paar geht, bleibt für den Router offen.
 * Laufen mehrere Paare nebeneinander (HDMI, Ethernet), entscheidet die Reihenfolge, ob das letzte noch hineinpasst: Bleibt eines
 * ohne Platz, folgen Versuche mit umgekehrter Reihe und mit den gescheiterten Paaren zuerst; der beste Stand gilt.
 */
export function routePairs(board: Board, o: PairOptions): { board: Board; legs: PairLeg[] } {
  const all = pairsOf(board, rulesOf(board)).filter(x => o.nets.includes(x.p) && o.nets.includes(x.n)), name = (x: (typeof all)[number]) => x.pair.name
  type Try = ReturnType<typeof pairsInOrder>
  // Abschnitte, die auch auf der leeren Platine nicht gehen (Buchse dicht am ESD-Schutz, andere Seite): Daran ändert die Reihenfolge nichts
  const never = new Set<string>(), id = (l: PairLeg) => `${l.pair}|${l.from}|${l.to}`
  const missed = (r: Try) => new Set(r.legs.filter(l => !l.ok && !never.has(id(l))).map(l => l.pair))
  const rate = (r: Try) => [r.legs.filter(l => !l.ok).length, r.legs.filter(l => l.why === TWISTED).length, r.board.tracks.slice(board.tracks.length).reduce((s, t) => s + D(t.a, t.b), 0)]
  const better = (a: Try, c: Try) => { const x = rate(a), y = rate(c); return x[0] !== y[0] ? x[0] < y[0] : x[1] !== y[1] ? x[1] < y[1] : x[2] < y[2] - 0.01 }
  let best = pairsInOrder(board, o, all); if (all.length < 2 || !missed(best).size) return best
  const far = new Set<string>(), again = { ...o, skip: never, far }
  for (const x of all) if (best.legs.some(l => !l.ok && l.pair === name(x) && l.why !== DIFFERENT && l.why !== APART)) {
    const one = pairsInOrder(board, o, [x]).legs
    // Hörte die Suche nur an der Arbeitsgrenze auf, bekommt der Abschnitt einmal ein Mehrfaches davon: Ein weiter Weg ist kein unmöglicher
    const more = one.some(l => !l.ok && l.cut) && !o.shouldStop?.() ? pairsInOrder(board, { ...o, far: new Set(['*']) }, [x]).legs : one
    for (const l of more) if (!l.ok) never.add(id(l)); else if (one.some(k => k.cut && id(k) === id(l))) far.add(id(l))
  }
  for (const l of best.legs) if (l.why === DIFFERENT || l.why === APART) never.add(id(l))
  const seen = new Set([all.map(name).join()]), queue = [[...all].reverse()]
  let last = { r: best, order: all }
  for (let k = 0; k < 7 && missed(best).size && !o.shouldStop?.(); k++) {
    let order = queue.shift()
    if (!order) { const m = missed(last.r); order = [...last.order.filter(x => m.has(name(x))), ...last.order.filter(x => !m.has(name(x)))] }
    const key = order.map(name).join(); if (seen.has(key)) break
    seen.add(key); const r = pairsInOrder(board, again, order); if (better(r, best)) best = r
    last = { r, order }
  }
  return best
}
const DIFFERENT = 'verschiedene Seiten', APART = 'Pads liegen nicht nebeneinander', TWISTED = 'verdreht: eine Leitung kreuzt vor dem Ziel'
function pairsInOrder(board: Board, o: PairOptions, order: ReturnType<typeof pairsOf>): { board: Board; legs: PairLeg[] } {
  const rules = rulesOf(board), legs: PairLeg[] = []
  let b = board
  const effort = o.effort ?? new Effort(0)
  for (const { pair, p: P, n: N } of order) {
    if (!o.nets.includes(P) || !o.nets.includes(N) || b.tracks.some(t => (t.net === P || t.net === N) && b.copperLayers.includes(t.layer)) || o.shouldStop?.()) continue
    const nr = netRules(b), w = Math.max(rules.trackWidth, pair.width ?? Math.max(nr[P].width, nr[N].width)), gap = Math.max(pair.gap, rules.clearance), W = 2 * w + gap + 0.006, h = (w + gap) / 2 + 0.003   // 3 µm Luft für die Rundung schräger Punkte
    // Stationen: Bauteile, an denen beide Netze liegen; einzelne Pads (je ein Widerstand in P und N) zu zweit
    const both = b.footprints.filter(f => f.pads.some(p => p.net === P) && f.pads.some(p => p.net === N) && f.pads.length > 2).map(f => [f])
    const oneP = b.footprints.filter(f => f.pads.some(p => p.net === P) && !f.pads.some(p => p.net === N)), oneN = b.footprints.filter(f => f.pads.some(p => p.net === N) && !f.pads.some(p => p.net === P))
    for (const f of oneP) { const g = oneN.filter(x => D(x.at, f.at) < 4).sort((x, y) => D(x.at, f.at) - D(y.at, f.at))[0]; if (g) both.push([f, g]) }
    const kind = (f: Footprint[]) => f.length === 1 && isConnector(f[0]) ? 0 : f.length === 1 && f[0].pads.length <= 10 ? 1 : 2
    const first = [...both].sort((x, y) => kind(x) - kind(y) || y[0].pads.length - x[0].pads.length); if (first.length < 2) continue
    const chain = [first[0]], rest = first.slice(1); while (rest.length) { const c = chain[chain.length - 1][0].at, k = rest.map((f, i) => ({ i, v: kind(f) * 1000 + D(f[0].at, c) })).sort((x, y) => x.v - y.v)[0].i; chain.push(rest.splice(k, 1)[0]) }
    const cl0 = new Clearance(b), opts = chain.map(f => ports(f, P, N, b.copperLayers, w, gap, rules.clearance).map(x => {
      // vor den Pads muss Platz für beide Bahnen sein – sonst nur, wenn es keinen anderen Anschluss gibt
      const l = 1 << b.copperLayers.indexOf(x.layer), z = Math.min(cl0.slack(l, front(x), front(x, 0.25), W, -9))
      return z < -1e-6 ? { ...x, cost: x.cost + 60 } : x
    }))
    // zwei einzelne Widerstände oder ein Teil zwischendrin ohne passende Pads: Das Paar geht daran vorbei, die Pads kommen als Stich dazu
    for (let i = chain.length - 1; i > 0 && chain.length > 2; i--) if (!opts[i].length) { chain.splice(i, 1); opts.splice(i, 1) }
    if (opts.some(x => !x.length)) { legs.push({ pair: pair.name, from: chain[0][0].ref, to: chain[1][0].ref, ok: false, why: APART }); continue }
    // günstigste Folge von Anschlüssen: kurze Wege, Bahnen nicht verdreht, hinein und heraus an verschiedenen Pads
    const legCost = (a: Port, q: Port) => { const A = front(a), B = front(q), d = { x: B.x - A.x, y: B.y - A.y }, l = Math.hypot(d.x, d.y) || 1; return l + (a.layer !== q.layer ? 30 : 0) + (a.pLeft === q.pLeft ? 12 : 0) + (dot(d, a.e) < -0.1 * l ? 5 : 0) + (dot(d, q.e) > 0.1 * l ? 5 : 0) }
    interface Way { c: number; out: Port; path: [Port, Port][] }
    let ways: Way[] = opts[0].map(x => ({ c: x.cost, out: x, path: [] }))
    for (let k = 1; k < chain.length; k++) {
      const last = k === chain.length - 1, next: Way[] = []
      for (const out of last ? [null] : opts[k]) {
        let best: Way | null = null
        for (const inp of opts[k]) {
          if (out) { const shared = inp.p === out.p || inp.n === out.n, alt = opts[k].some(x => x.p !== inp.p && x.n !== inp.n); if (shared && (alt || dot(inp.e, out.e) > -0.5)) continue }
          for (const y of ways) { const c = y.c + legCost(y.out, inp) + inp.cost + (out?.cost ?? 0); if (!best || c < best.c) best = { c, out: out ?? inp, path: [...y.path, [y.out, inp]] } }
        }
        if (best) next.push(best)
      }
      ways = next
    }
    const best = ways.sort((x, y) => x.c - y.c)[0]; if (!best) continue
    // Pads desselben Netzes an einer Station (ESD-Teil im Durchlauf) gerade durchverbinden
    const lay = (ts: Track[]) => { b = { ...b, tracks: [...b.tracks, ...ts], edited: true } }
    best.path.forEach(([a, q], i) => {
      const leg: PairLeg = { pair: pair.name, from: chain[i][0].ref, to: chain[i + 1][0].ref, ok: false }; legs.push(leg)
      if (a.layer !== q.layer) { leg.why = DIFFERENT; return }
      if (o.skip?.has(`${leg.pair}|${leg.from}|${leg.to}`)) { leg.why = 'kein durchgehender Platz für beide Bahnen'; return }
      const twisted = a.pLeft === q.pLeft, back = twisted ? 1.2 : 0, lead = 0.25
      const F = front(a), G = front(q, back), M = b.nets.length, own = (c: string[]) => netRules({ ...b, nets: [b.nets[P], b.nets[N]] }, { ...rules, classes: [{ name: 'Paar', nets: c }] }).some(x => x.cls === 'Paar')
      // Die gemeinsame Mitte hält denselben Abstand wie die beiden Leitungen: Sie gehört zu ihrer Netzklasse
      const probe: Board = { ...b, nets: [...b.nets, '__paar'], rules: { ...rules, classes: rules.classes.map(c => own(c.nets) ? { ...c, nets: [...c.nets, '__paar'] } : c) } }, used = effort.used, work = o.far?.has('*') || o.far?.has(`${leg.pair}|${leg.from}|${leg.to}`) ? 8e6 : 2e6
      const r = negotiate(probe, { nets: [{ net: M, w: W, wn: W, via: o.via, narrow: 0, viaFactor: 1e5, ends: [{ at: add(F, a.e, lead), layer: a.layer, dir: a.e }, { at: add(G, q.e, lead), layer: a.layer, dir: q.e }] }], work, effort, polish: 0, shouldStop: o.shouldStop })
      const ts = r.board.tracks.slice(b.tracks.length)
      if (!ts.length || r.board.vias.length > b.vias.length || ts.some(t => t.layer !== a.layer)) { leg.why = 'kein durchgehender Platz für beide Bahnen'; if (r.stopped || effort.used - used >= 0.75 * work) leg.cut = true; return }
      let c = [ts[0].a, ...ts.map(t => t.b)]; if (D(c[0], F) > D(c[c.length - 1], F)) c.reverse()
      c = snap(simplify(c), F, a.e); c = snap([...c].reverse(), G, q.e).reverse(); c = simplify(c.map(v => ({ x: r4(v.x), y: r4(v.y) })))
      const cl = new Clearance(b)
      const build = (c: Vec2[]): Track[] => { const res: Track[] = []
        for (const [net, padA, padQ, side] of [[P, a.p, q.p, a.pLeft ? 1 : -1], [N, a.n, q.n, a.pLeft ? -1 : 1]] as const) {
          const line = offsetInner(c, side * h)
          // vom Pad gerade heraus, dann unter 45° auf den Platz im Paar
          const join = (pad: Pad, at: Vec2, e: Vec2) => { const v = { x: at.x - pad.at.x, y: at.y - pad.at.y }, al = dot(v, e), la = Math.abs(v.x * e.y - v.y * e.x); return al >= la ? [pad.at, add(pad.at, e, al - la), at]
            // Pads liegen leicht versetzt: erst seitlich, dann unter 45° – flacher wäre eine schiefe Bahn
            : [pad.at, add(pad.at, { x: (v.x - e.x * al) / la, y: (v.y - e.y * al) / la }, la - Math.abs(al)), at] }
          const pts = simplify([...join(padA, line[0], a.e), ...line.slice(1, -1), ...(twisted ? [line[line.length - 1]] : join(padQ, line[line.length - 1], q.e).reverse())].map(v => ({ x: r4(v.x), y: r4(v.y) })))
          for (let k = 1; k < pts.length; k++) if (D(pts[k - 1], pts[k]) > 1e-5) res.push({ layer: a.layer, a: pts[k - 1], b: pts[k], w, net })
        }
        return res }
      // erst P gegen die Platine, dann N auch gegen P
      const clash = (res: Track[]) => { let bad: Track | undefined; for (const net of [P, N]) { bad ??= res.find(t => t.net === net && !cl.free(t.layer, t.a, t.b, t.w, t.net)); for (const t of res) if (t.net === net) cl.addTrack(t) } for (const t of res) cl.removeTrack(t); return bad }
      // Liegen sich die beiden Anschlüsse fast gegenüber, läuft das Paar in einer Flucht durch; den Rest gleicht das 45°-Stück am breiteren Anschluss aus, statt dass beide Bahnen unterwegs versetzen
      const sides = [{ f: F, e: a.e, half: D(a.p.at, a.n.at) / 2 }, { f: G, e: q.e, half: D(q.p.at, q.n.at) / 2 }], off = Math.abs((G.x - F.x) * a.e.y - (G.y - F.y) * a.e.x), run = dot({ x: G.x - F.x, y: G.y - F.y }, a.e), flush: Vec2[][] = []
      if (!twisted && dot(a.e, q.e) < -0.999 && off > 1e-3 && run > off) for (const i of sides[0].half <= sides[1].half ? [0, 1] : [1, 0]) {
        const me = sides[i], it = sides[1 - i]; if (off > it.half - h - 0.02) continue
        const end = add(me.f, me.e, run - off), l = [me.f, end].map(v => ({ x: r4(v.x), y: r4(v.y) })); if (run - off > 0.05) flush.push(i ? l.reverse() : l)
      }
      // Kleiner Versatz unterwegs (unter Paarbreite): eines der beiden parallelen Stücke auf die Flucht des anderen legen
      const calm = (l: Vec2[]): Vec2[] => {
        for (let again = true, k = 0; again && k < 20; k++) {
          again = false
          for (let i = 0; i + 3 < l.length && !again; i++) {
            const u = unit(l[i], l[i + 1]), v = unit(l[i + 2], l[i + 3]), side = Math.abs((l[i + 2].x - l[i].x) * u.y - (l[i + 2].y - l[i].y) * u.x); if (dot(u, v) < 0.9999 || side > W || side < 1e-4) continue
            const later = i + 4 < l.length ? meet(l[i], u, l[i + 3], unit(l[i + 3], l[i + 4])) : null, sooner = i > 0 ? meet(l[i + 2], v, l[i], unit(l[i - 1], l[i])) : null
            for (const n of [later && [...l.slice(0, i + 1), later, ...l.slice(i + 4)], sooner && [...l.slice(0, i), sooner, ...l.slice(i + 3)]]) {
              if (!n || n.some((q, m) => m > 1 && dot(unit(n[m - 2], n[m - 1]), unit(n[m - 1], q)) < 0.5) || clash(build(n))) continue
              l = simplify(n.map(q => ({ x: r4(q.x), y: r4(q.y) }))); again = true; break
            }
          }
        }
        return l
      }
      const ready = flush.map(build).find(x => !clash(x)), res = ready ?? (clash(build(c)) ? build(c) : build(calm(c))), bad = clash(res)
      if (bad) { leg.why = `Abstand am ${D(bad.a, a.m) < D(bad.a, q.m) ? 'Anfang' : 'Ende'} zu klein`; return }
      lay(res); leg.ok = true; if (twisted) leg.why = TWISTED
    })
    for (let i = 1; i < best.path.length; i++) { const inp = best.path[i - 1][1], out = best.path[i][0]; for (const [x, y] of [[inp.p, out.p], [inp.n, out.n]]) if (x !== y && D(x.at, y.at) > 1e-3 && angleOff(x.at, y.at) <= 0.5 && Math.min(Math.abs(x.at.x - y.at.x), Math.abs(x.at.y - y.at.y)) < 0.01) { const t: Track = { layer: inp.layer, a: x.at, b: y.at, w, net: x.net }; if (new Clearance(b).free(t.layer, t.a, t.b, t.w, t.net)) lay([t]) } }
  }
  return { board: b, legs }
}
