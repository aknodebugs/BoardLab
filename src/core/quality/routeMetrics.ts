// Kennzahlen der Verlegung: wie gerade, gebündelt und kräftig ist das Kupfer geführt? Gemessen wird nur Geometrie am verlegten
// Kupfer, für automatisch und von Hand verlegte Platinen gleich. Die Zielbereiche sind Richtwerte aus der Verteilung
// menschlicher Platinen (Messung vom 25.12.2026), keine Norm. Netze mit großer Fläche (Masse, Versorgungsebene) zählen nicht
// als Bahnen: Ihre Stücke sind Anbindungen.
import { netShown } from '../netNames'
import { BoardMemo } from '../memo'
import { isCoaxJack } from '../parts/coax'
import { viaOn, type Board, type Footprint, type Vec2 } from '../model'
import { distToSegment, pointInPoly, polyArea, rotate } from '../geom'
import { foil } from '../current/barrel'
import { OUTER_CU } from '../edit/layers'
import { rulesOf } from '../rules'
import { netLengths } from '../edit/lengths'
import { untidy } from '../edit/route/neat'
import { kindOfPair } from '../edit/pairKinds'
import { clean, crosses, D, de, inZone, isUsb2Pair, lerp, median, metric, mid, netInfo, octile, pairsOf, quantile, r2, SegIndex, segsByNet, type Metric, type NetPad, type Seg, type Spot } from './common'
import { netGraph, shortest, withZones, type Edge } from './netGraph'
import { directWay } from './signals'

export interface PairInfo { /** jede Leitung hat ihre eigene Koaxbuchse */ apart?: true; name: string; p: string; n: string; /** steht das Paar in den Regeln? */ listed: boolean; /** schnell (USB, Ethernet …) – langsame wie CAN zählen in den Kennzahlen nur, wenn es kein schnelles gibt */ fast: boolean; /** bis zu diesem freien Abstand (mm) zählt eine Stelle als nebeneinander */ near?: number; lenP: number; lenN: number; /** Anteil der Länge, auf dem beide nebeneinander laufen */ coupled: number; /** davon durch Bauteile vorgegeben getrennt (mm): doppelte Kontakte der USB-C-Buchse, Durchlauf durch den Schutzbaustein */ given?: number; viasP: number; viasN: number; skew: number; /** Weg im Kupfer gegen den kürzesten 45°-Weg zwischen denselben Pads, die bessere der beiden Leitungen; fehlt ohne eindeutigen Weg */ detour?: number; /** Mitte des längsten ungekoppelten Abschnitts */ at: Vec2 }
export interface RailInfo { net: string; /** schlechtester Weg zwischen zwei Verbrauchern oder Quellen in mΩ */ ohm: number; from: string; to: string; at: Vec2; /** Bahnlänge und davon unter 0,3 mm Breite */ length: number; thin: number; /** schmalste Stelle auf dem schlechtesten Weg */ narrow: number }
export interface RouteMetrics {
  /** Umweg je Verbindung (Weg im Kupfer / kürzester 45°-Weg), Mitte und oberes Zehntel */
  detour: Metric; detour90: Metric
  vias: Metric; bends: Metric; back: Metric; longDiag: Metric
  /** Pad schräg bzw. an der langen Seite verlassen */
  padDiag: Metric; padSide: Metric
  /** Bahn streift die Padkante, springt um weniger als ihre Breite oder ist unterwegs eingeschnürt */
  untidy: Metric
  /** fremde Bahnen zwischen den Pads zweipoliger Teile */
  between: Metric
  /** Bahnen unter Bausteinen und Modulen auf deren Seite */
  under: Metric
  /** fremde Bahnen zwischen den Anschlüssen von Reglern und Schaltern */
  underPower: Metric
  bundle: Metric
  pairCoupling: Metric
  /** Paare: 1 = gut geführt, 0 = getrennt. USB 2.0 nach ungekoppelter Länge oder Anteil (der bessere Wert), alle anderen nach Anteil */
  pairRun: Metric; pairVias: Metric; pairSkew: Metric
  /** schlechtester Versorgungsweg und Anteil dünner Versorgungsbahn */
  railOhm: Metric; railThin: Metric
  gndVias: Metric; loops: Metric; looseEnds: Metric; acute: Metric
  pairs: PairInfo[]; rails: RailInfo[]
  /** jede gemessene Verbindung ohne Netze mit Flächen: Pads, kürzester 45°-Weg, Weg im Kupfer (mm), Vias */
  ways: { net: number; a: NetPad; b: NetPad; d: number; len: number; vias: number }[]
  /** Verbindungen insgesamt und davon gemessene (ab 3 mm, mit Weg in Bahnen) */
  connections: number; measured: number; trackLength: number
}
/** Spezifischer Widerstand von Kupfer bei 20 °C in mΩ·mm */
const RHO = 0.0172
/** Eine Bezugsspannung führt Milliampere: Ihr Bahnwiderstand sagt nichts über die Versorgung */
const REF_NET = /(^|[^A-Z])(A|V|VDD|VCC)?REF([^A-Z]|[A-Z]?$)/i
/** Ungekoppelte Länge eines USB-2.0-Paars in mm: bis hier gut, ab dort schlecht. Eine Norm dafür gibt es nicht. 20 mm ist etwa die Länge, ab
 *  der eine High-Speed-Flanke (0,5 ns) die Bahn als Leitung sieht, bei Full-Speed (4 ns) wären es über 150 mm (Faustregel). Menschliche
 *  Platinen lassen in der Mitte 5 mm, zu neun Zehnteln höchstens 16 mm frei (gemessen 25.12.2026). Richtwerte. */
export const PAIR_LOOSE = { good: 4, bad: 20 }
/** Anteil nebeneinander: ab hier gut, bis dort schlecht */
export const PAIR_SHARE = { good: 0.55, bad: 0.05 }
const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
/** Umweg eines Paars ab 6 mm Länge: bis `ok` frei, bei `bad` bleibt noch `rest` der Note. Sonst wäre eine Schleife, die nur zum Nebeneinanderlegen entsteht,
 *  besser als die kurze direkte Verbindung. Richtwerte: Ein einzelnes Hindernis kostet selten mehr als die Hälfte der Strecke. */
export const PAIR_DETOUR = { from: 6, ok: 1.45, bad: 2.2, rest: 0.55 }
export const pairRun = (x: Pick<PairInfo, 'p' | 'lenP' | 'lenN' | 'coupled' | 'given' | 'detour'>): number => {
  const { from, ok, bad, rest } = PAIR_DETOUR, over = x.detour !== undefined && Math.max(x.lenP, x.lenN) >= from ? clamp01((x.detour - ok) / (bad - ok)) : 0
  return pairSide(x) * (1 - (1 - rest) * over)
}
const pairSide = (x: Pick<PairInfo, 'p' | 'lenP' | 'lenN' | 'coupled' | 'given'>): number => {
  const share = clamp01((x.coupled - PAIR_SHARE.bad) / (PAIR_SHARE.good - PAIR_SHARE.bad)); if (!isUsb2Pair(x.p)) return share
  // Kurz ist nicht dasselbe wie gut geführt: Läuft fast nichts nebeneinander, bleibt höchstens die halbe Note. Bis 5 mm ist für ein Paar kein Platz
  const cap = 0.5 + 0.5 * share, tight = clamp01((uncoupled(x) - 5) / 3) // von 5 bis 8 mm gleitend, damit ein Zehntel mehr nicht die halbe Note kostet
  return Math.min(1 - (1 - cap) * tight, Math.max(share, clamp01((PAIR_LOOSE.bad - uncoupled(x)) / (PAIR_LOOSE.bad - PAIR_LOOSE.good))))
}
/** Die Ansicht zählt jeden gleichmäßigen Abstand, die Note nur eng geführte Stellen: ohne die Grenze läsen sich beide wie ein Widerspruch */
const far = (p: Pick<PairInfo, 'near'>) => p.near ? ` (Abstand bis ${de(p.near, 2)} mm)` : ''
/** Befund in Worten: wie viel nebeneinander liegt und ob das bei dieser Länge etwas ausmacht */
const runText = (p: PairInfo) => {
  const len = Math.max(p.lenP, p.lenN), share = Math.round(100 * p.coupled)
  if (pairSide(p) >= 0.7 && p.detour) return `Umweg: ${de(len)} mm Bahn, ${de(p.detour)}-mal so lang wie der direkte Weg`
  return isUsb2Pair(p.p) && uncoupled(p) < PAIR_LOOSE.bad / 2 ? `läuft nicht als Paar, nur ${share} % eng nebeneinander${far(p)}; mit ${de(len, 0)} mm so kurz, dass es bei USB 2.0 kaum stört` : `${de(uncoupled(p), 0)} von ${de(len, 0)} mm nicht eng nebeneinander${far(p)}`
}
const uncoupled = (x: Pick<PairInfo, 'lenP' | 'lenN' | 'coupled' | 'given'>) => Math.max(0, Math.max(x.lenP, x.lenN) * (1 - x.coupled) - (x.given ?? 0))
/** Unter dieser Breite gilt eine Versorgungsbahn als dünn (mm, Richtwert) */
export const RAIL_THIN = 0.3
/** Teile, die kaum Strom ziehen oder deren Lage anderswo gemessen wird (Pull-ups, LEDs, Prüfpunkte, Kondensatoren) */
const MINOR = /^(R|RN|C|D?LED|TP|FID|H|JP|SW|S)\d/i
const dirOf = (s: Seg) => ({ x: (s.b.x - s.a.x) / s.len, y: (s.b.y - s.a.y) / s.len })
/** Innenfeld eines Bausteins: Rahmen der Pad-Mitten, 0,8 mm nach innen (ab 8 Pads und 3 mm) */
function innerField(f: Footprint) {
  const p = f.pads.filter(p => p.type === 'smd' && p.num); if (p.length < 8) return null
  const xs = p.map(q => q.at.x), ys = p.map(q => q.at.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
  return x1 - x0 < 3 || y1 - y0 < 3 ? null : { f, x0: x0 + 0.8, y0: y0 + 0.8, x1: x1 - 0.8, y1: y1 - 0.8 }
}
/** Regler und Schalter mit 3 bis 7 Anschlüssen: Fläche zwischen den Pad-Reihen, ab 3 mm Kante (SOT-223, DPAK …) */
function powerField(f: Footprint) {
  const p = f.pads.filter(p => p.type === 'smd' && p.num); if (p.length < 3 || p.length > 7 || !/^(U|IC|Q|T|VR|REG)\d/i.test(f.ref)) return null
  const xs = p.map(q => q.at.x), ys = p.map(q => q.at.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
  return x1 - x0 < 3 || y1 - y0 < 3 ? null : { f, x0, y0, x1, y1 }
}
/** NaN ohne Bezug: Die Kennzahl gilt dann als nicht gemessen, nicht als 0 % */
const pct = (x: number, y: number) => y > 0 ? 100 * x / y : NaN
const widest = (S: Iterable<Seg>) => { let w = 0; for (const s of S) w = Math.max(w, s.w); return w }
const byValue = (a: Spot[]) => a.sort((x, y) => y.value - x.value)
/** Ausdruck „U1.3" */
const padName = (x: NetPad) => `${x.f.ref || '?'}.${x.p.num}`

const cache = new BoardMemo<RouteMetrics>()
/** Kennzahlen der Verlegung. Dasselbe Board-Objekt wird nur einmal gerechnet. Wer Bahnen oder Teile ändert, muss (wie überall) ein neues Board-Objekt übergeben. */
export function routeMetrics(board: Board): RouteMetrics {
  const old = cache.get(board); if (old) return old
  const { ground, plane, rails, pads, area } = netInfo(board), segs = segsByNet(board), rules = rulesOf(board), name = (n: number) => netShown(board, n)
  const viasOf = new Map<number, Board['vias']>(); for (const v of board.vias) { const l = viasOf.get(v.net); if (l) l.push(v); else viasOf.set(v.net, [v]) }
  const thick = (l: string) => foil(board, l) || OUTER_CU
  const ohm = (e: Edge) => e.w > 0 ? RHO * e.len / (e.w * thick(e.layer)) : e.w < 0 ? 1 : e.kind === 'via' ? 0.5 : 0

  // ---------- je Verbindung ----------
  const con: { net: number; a: NetPad; b: NetPad; d: number; len: number; vias: number; bends: number; back: number }[] = [], railList: RailInfo[] = [], loopSpots: Spot[] = []
  let conns = 0, sigVias = 0
  /** Netze, deren Verbindungen in conns stecken: Masse und Flächennetze sind nicht dabei */
  const counted = new Set<number>()
  for (const [n, ps] of pads) {
    const S = segs.get(n)
    if (plane.has(n) || ground.has(n) && board.zones.some(z => z.net === n && z.filled) || ps.length < 2 || !S) continue
    const vs = (viasOf.get(n) ?? []).filter(v => !v.stitch), g = netGraph(board, S, vs, ps)
    sigVias += vs.length
    // Schleifen: Bahn, die einen Kreis mit mindestens 1 mm² schließt
    const parent = g.nodes.map((_, i) => i), find = (i: number) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i }, tree: number[][] = g.nodes.map(() => [])
    for (const e of [...g.edges.filter(e => e.kind !== 'track'), ...g.edges.filter(e => e.kind === 'track').sort((x, y) => x.len - y.len)]) {
      const x = find(e.a), y = find(e.b)
      if (x !== y) { parent[x] = y; tree[e.a].push(e.b); tree[e.b].push(e.a); continue }
      const prev = new Map([[e.a, -1]]), Q = [e.a]; for (let h = 0; h < Q.length && !prev.has(e.b); h++) for (const t of tree[Q[h]]) if (!prev.has(t)) { prev.set(t, Q[h]); Q.push(t) }
      const ring: Vec2[] = []; for (let c = e.b; c >= 0; c = prev.get(c) ?? -1) ring.push(g.nodes[c].p)
      const A = ring.length > 2 ? Math.abs(polyArea(ring)) : 0
      if (A >= 1) loopSpots.push({ at: g.nodes[e.a].p, refs: [], net: name(n), value: r2(A, 1), text: `${name(n)}: Schleife um ${de(A)} mm²` })
    }
    // Versorgung: Widerstand zwischen Teilen, die Strom liefern oder ziehen
    if (rails.has(n) && !REF_NET.test(name(n))) {
      const gz = withZones(board, g, n, ps), use = ps.map((x, i) => ({ x, i })).filter(({ x }) => !MINOR.test(x.f.ref)).slice(0, 80)
      let best: RailInfo | null = null
      for (const { x, i } of use) {
        const { dist, from } = shortest(gz, gz.pad[i], ohm)
        for (const q of use) if (q.i > i && q.x.f !== x.f && Number.isFinite(dist[gz.pad[q.i]]) && dist[gz.pad[q.i]] > (best?.ohm ?? -1)) {
          let narrow = Infinity, at = q.x.p.at, long = 0
          for (let c = gz.pad[q.i]; from[c][0] >= 0; c = from[c][0]) { const e = gz.edges[from[c][1]]; if (e.w > 0) { narrow = Math.min(narrow, e.w); const R = ohm(e); if (R > long) { long = R; at = mid(gz.nodes[e.a].p, gz.nodes[e.b].p) } } }
          best = { net: name(n), ohm: r2(dist[gz.pad[q.i]], 1), from: padName(x), to: padName(q.x), at, length: 0, thin: 0, narrow }
        }
      }
      if (best) railList.push({ ...best, length: r2(S.reduce((s, x) => s + x.len, 0), 1), thin: r2(S.reduce((s, x) => s + (x.w < RAIL_THIN - 1e-6 ? x.len : 0), 0), 1) })
    }
    // Verbindungen: Spannbaum der Pads nach kürzestem 45°-Weg
    const dist = ps.map((x, i) => i ? octile(x.p.at, ps[0].p.at) : 0), par = ps.map(() => 0), done = ps.map((_, i) => !i), pairs: [number, number, number][] = []
    for (let k = 1; k < ps.length; k++) {
      let m = -1; for (let i = 0; i < ps.length; i++) if (!done[i] && (m < 0 || dist[i] < dist[m])) m = i
      done[m] = true; pairs.push([par[m], m, dist[m]])
      for (let i = 0; i < ps.length; i++) if (!done[i]) { const d = octile(ps[i].p.at, ps[m].p.at); if (d < dist[i]) { dist[i] = d; par[i] = m } }
    }
    conns += pairs.length; counted.add(n)
    const ways = new Map<number, ReturnType<typeof shortest>>()
    for (const [i, j, d] of pairs) {
      if (d < 3) continue   // kürzere Verbindungen sagen über Umweg und Knicke nichts
      let w = ways.get(i); if (!w) ways.set(i, w = shortest(g, g.pad[i], e => e.len + 1e-6))
      const end = g.pad[j]; if (!Number.isFinite(w.dist[end])) continue
      const nodes: number[] = [], es: Edge[] = []; for (let c = end; c >= 0; c = w.from[c][0]) { nodes.push(c); if (w.from[c][1] >= 0) es.push(g.edges[w.from[c][1]]) }
      nodes.reverse(); es.reverse()
      let vias = 0, bends = 0, back = 0, prev: Vec2 | null = null; const goal = ps[j].p.at
      es.forEach((e, k) => {
        const A = g.nodes[nodes[k]].p, B = g.nodes[nodes[k + 1]]; if (B.l === 'via') vias++
        if (e.kind !== 'track' || e.len < 0.03) return
        const u = { x: (B.p.x - A.x) / e.len, y: (B.p.y - A.y) / e.len }; if (prev && prev.x * u.x + prev.y * u.y < 0.996) bends++
        prev = u; const gd = D(A, goal); if (gd > 0.5) back += Math.max(0, D(B.p, goal) - gd)
      })
      con.push({ net: n, a: ps[i], b: ps[j], d, len: w.dist[end], vias, bends, back })
    }
  }
  const cSpot = (c: typeof con[number], value: number, text: string): Spot => ({ at: mid(c.a.p.at, c.b.p.at), refs: [...new Set([c.a.f.ref, c.b.f.ref])].filter(Boolean), net: name(c.net), value: r2(value), text: `${name(c.net)} ${padName(c.a)} → ${padName(c.b)}: ${text}` })
  const det = con.map(c => c.len / c.d), lenSum = con.reduce((s, c) => s + c.len, 0)
  const detours = [...con].filter(c => c.len > c.d * 1.3).sort((x, y) => (y.len - y.d) - (x.len - x.d)).map(c => cSpot(c, c.len / c.d, `${de(c.len, 0)} mm statt ${de(c.d, 0)} mm`))

  // ---------- Bahnen ohne Flächennetze ----------
  const sig = [...segs].filter(([n]) => !plane.has(n) && !ground.has(n)).flatMap(([, s]) => s), L = sig.reduce((s, x) => s + x.len, 0)
  let longDiag = 0; const diagSpots: Spot[] = []
  for (const s of sig) { const a = Math.abs(Math.atan2(s.b.y - s.a.y, s.b.x - s.a.x)) * 180 / Math.PI % 90; if (Math.min(a, 90 - a) > 20 && s.len > 10) { longDiag += s.len; diagSpots.push({ at: mid(s.a, s.b), refs: [], net: name(s.net), layer: s.layer, value: r2(s.len, 1), text: `${name(s.net)}: ${de(s.len, 0)} mm schräg` }) } }
  // unter Bausteinen, gleiche Seite
  const fields = board.footprints.map(innerField).filter(x => !!x), top = board.copperLayers[0], bottom = board.copperLayers[board.copperLayers.length - 1]
  let under = 0; const underAt = new Map<string, { l: number; at: Vec2; ref: string; net: string; layer: string }>()
  for (const { f, x0, y0, x1, y1 } of fields) for (const s of sig) {
    if (s.layer !== (f.side === 'top' ? top : bottom) || Math.max(s.a.x, s.b.x) < x0 || Math.min(s.a.x, s.b.x) > x1 || Math.max(s.a.y, s.b.y) < y0 || Math.min(s.a.y, s.b.y) > y1) continue
    const n = Math.max(1, Math.ceil(s.len / 0.25)); for (let k = 0; k < n; k++) {
      const p = lerp(s.a, s.b, (k + 0.5) / n); if (!(p.x > x0 && p.x < x1 && p.y > y0 && p.y < y1)) continue
      under += s.len / n; const key = `${f.ref}|${s.net}`, u = underAt.get(key); if (u) { u.l += s.len / n; if (k === n >> 1) u.at = p } else underAt.set(key, { l: s.len / n, at: p, ref: f.ref, net: name(s.net), layer: s.layer })
    }
  }
  const powerAt: Spot[] = []; let underPower = 0
  for (const z of board.footprints.map(powerField)) if (z) {
    const own = new Set(z.f.pads.map(p => p.net)), by = new Map<number, { l: number; at: Vec2; layer: string }>()
    for (const s of sig) if (!own.has(s.net) && s.layer === (z.f.side === 'top' ? top : bottom)) { const n = Math.max(1, Math.ceil(s.len / 0.25)); for (let k = 0; k < n; k++) { const p = lerp(s.a, s.b, (k + 0.5) / n); if (!(p.x > z.x0 && p.x < z.x1 && p.y > z.y0 && p.y < z.y1)) continue; const e = by.get(s.net); if (e) e.l += s.len / n; else by.set(s.net, { l: s.len / n, at: p, layer: s.layer }) } }
    for (const [n, e] of by) if (e.l > 0.5) { underPower += e.l; powerAt.push({ at: e.at, refs: [z.f.ref].filter(Boolean), net: name(n), layer: e.layer, value: r2(e.l, 1), text: `${name(n)} läuft ${de(e.l, 0)} mm zwischen den Anschlüssen von ${z.f.ref} hindurch` }) }
  }
  // Pad-Austritt
  let exits = 0, exDiag = 0, sided = 0, exSide = 0; const diagExit: Spot[] = [], sideExit: Spot[] = []
  for (const [n, ps] of pads) { const S = segs.get(n); if (S) for (const x of ps) {
    if (x.p.type === 'thru' || x.p.shape === 'circle') continue
    const hx = x.p.size.x / 2, hy = x.p.size.y / 2, far = Math.hypot(hx, hy)
    for (const s of S) {
      if (!x.layers.has(s.layer) || Math.min(s.a.x, s.b.x) > x.p.at.x + far || Math.max(s.a.x, s.b.x) < x.p.at.x - far || Math.min(s.a.y, s.b.y) > x.p.at.y + far || Math.max(s.a.y, s.b.y) < x.p.at.y - far) continue
      const ia = pointInPoly(s.a.x, s.a.y, x.poly), ib = pointInPoly(s.b.x, s.b.y, x.poly); if (ia === ib) continue
      const I = ia ? s.a : s.b, O = ia ? s.b : s.a; let lo = 0, hi = 1
      for (let k = 0; k < 16; k++) { const m = (lo + hi) / 2, p = lerp(I, O, m); if (pointInPoly(p.x, p.y, x.poly)) lo = m; else hi = m }
      const Q = lerp(I, O, lo), P = rotate({ x: Q.x - x.p.at.x, y: Q.y - x.p.at.y }, -x.p.rot), u = rotate({ x: (O.x - I.x) / s.len, y: (O.y - I.y) / s.len }, -x.p.rot)
      const onX = Math.abs(Math.abs(P.x) - hx) < Math.abs(Math.abs(P.y) - hy), long = Math.max(hx, hy) / Math.min(hx, hy) > 1.5
      const spot = (text: string): Spot => ({ at: Q, refs: [x.f.ref].filter(Boolean), net: name(n), layer: s.layer, value: 1, text: `${padName(x)} (${name(n)}): ${text}` })
      exits++; if ((onX ? Math.abs(u.x) : Math.abs(u.y)) < 0.98) { exDiag++; diagExit.push(spot('Bahn verlässt das Pad schräg')) }
      if (long) sided++
      if (long && (onX ? hx < hy : hy < hx)) { exSide++; sideExit.push(spot('Bahn verlässt das Pad an der langen Seite')) }
    }
  } }
  // Bündelung: Nachbar läuft parallel, höchstens 3 Bahnbreiten entfernt
  // Reichweite: 3,5 Bahnbreiten für das Bündeln, halber größter Pad-Abstand (5 mm) für Bahnen unter zweipoligen Teilen
  const index = new SegIndex(sig, Math.max(2.5, 3.5 * widest(sig))); let bundle = 0
  for (const s of sig) { if (s.len < 0.5) continue; const n = Math.max(1, Math.round(s.len / 0.5)), u = dirOf(s); for (let k = 0; k < n; k++) { const p = lerp(s.a, s.b, (k + 0.5) / n); if (index.at(s.layer, p).some(o => { if (o.net === s.net || o.len <= 0.5) return false; const v = dirOf(o); return Math.abs(u.x * v.y - u.y * v.x) < 0.02 && distToSegment(p, o.a, o.b) - o.w / 2 - s.w / 2 < 3 * s.w })) bundle += s.len / n } }
  // zwischen den Pads zweipoliger SMD-Teile (bis 5 mm Pad-Abstand)
  const between: Spot[] = []
  for (const f of board.footprints) {
    const p = f.pads.filter(p => p.type === 'smd'); if (p.length !== 2 || f.pads.length !== 2 || D(p[0].at, p[1].at) > 5) continue
    const l = f.side === 'top' ? top : bottom, seen = new Set<number>()
    for (const s of index.at(l, mid(p[0].at, p[1].at))) if (s.net !== p[0].net && s.net !== p[1].net && !seen.has(s.net) && crosses(s.a, s.b, p[0].at, p[1].at)) { seen.add(s.net); between.push({ at: mid(p[0].at, p[1].at), refs: [f.ref], net: name(s.net), layer: l, value: 1, text: `${name(s.net)} läuft zwischen den Pads von ${f.ref} hindurch` }) }
  }
  // spitze Winkel außerhalb von Pads und Vias
  const acute: Spot[] = []
  for (const [n, S] of segs) {
    const at = new Map<string, { p: Vec2; l: string; d: Vec2[] }>()
    for (const s of S) if (s.len > 0.05) { const u = dirOf(s); for (const [p, d] of [[s.a, u], [s.b, { x: -u.x, y: -u.y }]] as const) { const k = `${s.layer}|${p.x.toFixed(2)}|${p.y.toFixed(2)}`, e = at.get(k); if (e) e.d.push(d); else at.set(k, { p, l: s.layer, d: [d] }) } }
    for (const { p, l, d } of at.values()) {
      if (d.length < 2) continue
      let hit = false; for (let i = 0; i < d.length; i++) for (let j = i + 1; j < d.length; j++) { const c = d[i].x * d[j].x + d[i].y * d[j].y; if (c > 0.05 && c < 0.999) hit = true }
      if (hit && !(pads.get(n) ?? []).some(x => pointInPoly(p.x, p.y, x.poly)) && !(viasOf.get(n) ?? []).some(v => D(v.at, p) < v.d / 2)) acute.push({ at: p, refs: [], net: name(n), layer: l, value: 1, text: `${name(n)}: spitzer Winkel` })
    }
  }

  // ---------- unsaubere Stellen ----------
  // Gezeigt werden alle; je Verbindung zählen nur die Netze, deren Verbindungen auch im Nenner stehen
  const messy = untidy(board), roughN = messy.filter(x => counted.has(x.net)).length, rough = messy.map((x): Spot => ({ at: x.at, refs: x.refs.filter(Boolean), net: name(x.net), layer: x.layer, value: 1, text: x.text }))

  // ---------- lose Enden ----------
  const loose = looseEnds(board, segs, pads, viasOf)

  // ---------- Paare ----------
  const pairList: PairInfo[] = []
  // Längenunterschied wie im Layout und in der Regelprüfung: der Signalweg von Bauteil zu Bauteil, ohne Abzweige zu Schutzdioden und doppelten Pads
  const found = pairsOf(board, rules), ways = found.length ? netLengths(board, new Set(found.flatMap(x => [x.p, x.n]))) : []
  for (const { pair, p, n, listed } of found) {
    const P = segs.get(p) ?? [], N = segs.get(n) ?? [], lp = P.reduce((s, x) => s + x.len, 0), ln = N.reduce((s, x) => s + x.len, 0); if (lp <= 3 || ln <= 3) continue
    const lim = Math.max(0.35, pair.gap * 1.5), ni = new SegIndex(N, Math.max(1, lim + (Math.max(...P.map(x => x.w)) + Math.max(...N.map(x => x.w))) / 2)); let c = 0, worst = 0, at = P[0].a
    for (const s of P) { const k = Math.max(1, Math.round(s.len / 0.2)); let off = 0; for (let i = 0; i < k; i++) { const m = lerp(s.a, s.b, (i + 0.5) / k); if (ni.at(s.layer, m).some(o => distToSegment(m, o.a, o.b) - o.w / 2 - s.w / 2 < lim)) c += s.len / k; else off += s.len / k } if (off > worst) { worst = off; at = mid(s.a, s.b) } }
    const via = (x: number) => (viasOf.get(x) ?? []).length
    // Zwei Pads desselben Netzes am selben Bauteil: Die Strecke dazwischen gibt das Bauteil vor, kein Layout könnte sie koppeln
    const given = board.footprints.reduce((s, f) => { const on = (x: number) => f.pads.filter(q => q.net === x), a = on(p), z = on(n); return a.length === 2 && z.length === 2 ? s + Math.min(D(a[0].at, a[1].at), D(z[0].at, z[1].at)) : s }, 0)
    const turn = [p, n].flatMap(x => { const w = ways[x].path, d = directWay(board, x, w); return w && d && d > 0.5 ? [(w.length - w.viaLength) / d] : [] })
    // Jede Leitung auf ihrer eigenen Koaxbuchse: Dann sind es zwei einzelne 50-Ω-Leitungen, gewollt getrennt; gleich lang müssen sie trotzdem sein
    const coax = (x: number, y: number) => board.footprints.some(f => isCoaxJack(f) && f.pads.some(q => q.net === x) && !f.pads.some(q => q.net === y))
    pairList.push({ ...(coax(p, n) && coax(n, p) ? { apart: true } : {}), given: r2(given, 1), name: pair.name, p: pair.p, n: pair.n, listed, fast: !kindOfPair(pair)?.slow, lenP: r2(lp, 1), lenN: r2(ln, 1), coupled: r2(c / Math.max(lp, ln)), viasP: via(p), viasN: via(n), skew: r2(Math.abs(ways[p].total - ways[n].total), 2), near: r2(lim, 2), ...(turn.length === 2 ? { detour: r2(Math.min(...turn)) } : {}), at })
  }
  const fastPairs = pairList.some(p => p.fast) ? pairList.filter(p => p.fast) : pairList
  const side = fastPairs.filter(p => !p.apart)
  const pSpot = (x: PairInfo, value: number, text: string): Spot => ({ at: x.at, refs: [], net: x.p, value, text: `${x.p}/${x.n}: ${text}` })

  // ---------- Masse ----------
  const gndZones = new Set(board.zones.filter(z => ground.has(z.net) && z.filled && !z.tear).map(z => z.layer)), gndV = board.vias.filter(v => ground.has(v.net)).length
  const railLen = railList.reduce((s, r) => s + r.length, 0), rs = [...railList].sort((a, b) => b.ohm - a.ohm)
  const N = con.length, out: RouteMetrics = {
    detour: metric('Umweg je Verbindung (Mitte)', '×', median(det), { max: 1.25 }, N, detours),
    detour90: metric('Umweg je Verbindung (oberes Zehntel)', '×', quantile(det, 0.9), { max: 2 }, N, detours),
    vias: metric('Vias je Verbindung', '', sigVias / (conns || 1), { max: 0.5 }, conns, byValue(con.filter(c => c.vias > 2).map(c => cSpot(c, c.vias, `${c.vias} Vias`)))),
    bends: metric('Knicke je Verbindung', '', con.reduce((s, c) => s + c.bends, 0) / (N || 1), { max: 5 }, N, byValue(con.filter(c => c.bends > 7).map(c => cSpot(c, c.bends, `${c.bends} Knicke auf ${de(c.len, 0)} mm`)))),
    back: metric('Weg vom Ziel weg', '%', pct(con.reduce((s, c) => s + c.back, 0), lenSum), { max: 4 }, N, byValue(con.filter(c => c.back > 3).map(c => cSpot(c, c.back, `${de(c.back, 0)} mm vom Ziel weg`)))),
    longDiag: metric('Schräge Stücke über 10 mm', '%', pct(longDiag, L), { max: 5 }, sig.length, byValue(diagSpots)),
    padDiag: metric('Pad schräg verlassen', '%', pct(exDiag, exits), { max: 20 }, exits, diagExit),
    padSide: metric('Pad an der langen Seite verlassen', '%', pct(exSide, exits), { max: 15 }, exits, sideExit),
    untidy: metric('Unsaubere Stellen je 100 Verbindungen', '', 100 * roughN / (conns || 1), { max: 5 }, sig.length ? conns : 0, rough),
    between: metric('Bahnen zwischen Pads kleiner Teile je 100 Verbindungen', '', 100 * between.length / (conns || 1), { max: 1 }, conns, between),
    under: metric('Bahn unter Bausteinen und Modulen', '%', pct(under, L), { max: 3 }, fields.length && sig.length, byValue([...underAt.values()].map(u => ({ at: u.at, refs: [u.ref], net: u.net, layer: u.layer, value: r2(u.l, 1), text: `${u.net} läuft ${de(u.l, 0)} mm unter ${u.ref}` })))),
    underPower: metric('Fremde Bahnen unter Reglern und Schaltern', 'mm', underPower, { max: 0.5 }, sig.length, byValue(powerAt)),
    bundle: metric('Gebündelte Bahnlänge', '%', pct(bundle, L), { min: 25 }, sig.length),
    pairCoupling: metric('Paare: Anteil eng nebeneinander', '', median(side.map(p => p.coupled)), { min: 0.6 }, side.length, [...side].sort((a, b) => a.coupled - b.coupled).filter(p => p.coupled < 0.6).map(p => pSpot(p, p.coupled, `nur ${Math.round(100 * p.coupled)} % der Länge eng nebeneinander${far(p)}`))),
    pairRun: metric('Paare: Note für enge Führung (0 bis 1)', '', median(side.map(pairRun)), { min: 0.7 }, side.length, [...side].sort((a, b) => pairRun(a) - pairRun(b)).filter(p => pairRun(p) < 0.7).map(p => pSpot(p, r2(pairRun(p)), runText(p)))),
    pairVias: metric('Paare: Unterschied der Via-Zahl', '', Math.max(0, ...fastPairs.map(p => Math.abs(p.viasP - p.viasN))), { max: 0 }, fastPairs.length, byValue(fastPairs.filter(p => p.viasP !== p.viasN).map(p => pSpot(p, Math.abs(p.viasP - p.viasN), `${p.viasP} gegen ${p.viasN} Vias`)))),
    pairSkew: metric('Paare: Längenunterschied', 'mm', Math.max(0, ...fastPairs.map(p => p.skew)), { max: 1.25 }, fastPairs.length, byValue(fastPairs.filter(p => p.skew > 1.25).map(p => pSpot(p, p.skew, `${de(p.skew)} mm Längenunterschied`)))),
    railOhm: metric('Versorgung: schlechtester Weg', 'mΩ', rs[0]?.ohm ?? 0, { max: 70 }, rs.length, rs.filter(r => r.ohm > 30).map(r => ({ at: r.at, refs: [...new Set([r.from.split('.')[0], r.to.split('.')[0]])], net: r.net, value: r.ohm, text: `${r.net} ${r.from} → ${r.to}: ${de(r.ohm, 0)} mΩ, schmalste Stelle ${de(r.narrow, 2)} mm` }))),
    railThin: metric(`Versorgungsbahn unter ${de(RAIL_THIN)} mm Breite`, '%', pct(railList.reduce((s, r) => s + r.thin, 0), railLen), { max: 30 }, rs.length, byValue(railList.filter(r => r.thin > 3).map(r => ({ at: r.at, refs: [], net: r.net, value: r.thin, text: `${r.net}: ${de(r.thin, 0)} von ${de(r.length, 0)} mm unter ${de(RAIL_THIN)} mm breit` })))),
    gndVias: metric('Masse-Vias je cm²', '', gndV / (area / 100), { min: 1.5 }, gndZones.size >= 2 ? 1 : 0, (board.zones.find(z => z.filled && ground.has(z.net))?.net ?? 0) > 0 ? [{ at: { x: (board.bbox.minX + board.bbox.maxX) / 2, y: (board.bbox.minY + board.bbox.maxY) / 2 }, refs: [], net: name((board.zones.find(z => z.filled && ground.has(z.net))?.net ?? 0)), value: r2(gndV / (area / 100)), text: `nur ${de(gndV / (area / 100))} Masse-Vias je cm² zwischen den Masseflächen` }] : []),
    loops: metric('Schleifen in Bahnen', '', loopSpots.length, { max: 0 }, sig.length, byValue(loopSpots)),
    looseEnds: metric('Lose Enden', '', loose.length, { max: 0 }, board.tracks.length, loose),
    acute: metric('Spitze Winkel', '', acute.length, { max: 0 }, sig.length, acute),
    pairs: pairList, rails: rs, ways: con.filter(c => !board.zones.some(z => z.net === c.net && z.filled && !z.tear)), connections: conns, measured: N, trackLength: r2(L, 1)
  }
  cache.set(board, out)
  return out
}

/** Bahnenden ohne Anschluss (kein Pad, Via, eigenes Stück oder eigene Fläche) und Signal-Vias, die nur eine Lage berühren */
export function looseEnds(board: Board, segs = segsByNet(board), pads = netInfo(board).pads, viasOf?: Map<number, Board['vias']>): Spot[] {
  const out: Spot[] = [], { ground, plane } = netInfo(board), vias = (n: number) => viasOf ? viasOf.get(n) ?? [] : board.vias.filter(v => v.net === n)
  for (const [n, S] of segs) {
    const net = netShown(board, n), ps = pads.get(n) ?? [], vs = vias(n), zs = board.zones.filter(z => z.net === n && z.filled), ix = new SegIndex(S, 0.1 + widest(S) / 2)
    // Hüllkasten zuerst: Masse hat auf großen Platinen Tausende Pads und Stücke
    const near = ps.map(x => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const q of x.poly) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y) } return [x0, y0, x1, y1] })
    const isLoose = (s: Seg, p: Vec2) => !ps.some((x, k) => x.layers.has(s.layer) && p.x >= near[k][0] - s.w / 2 && p.x <= near[k][2] + s.w / 2 && p.y >= near[k][1] - s.w / 2 && p.y <= near[k][3] + s.w / 2 && (pointInPoly(p.x, p.y, x.poly) || x.poly.some((q, i) => distToSegment(p, q, x.poly[(i + 1) % x.poly.length]) <= s.w / 2)))
      && !vs.some(v => viaOn(v, s.layer, board) && D(v.at, p) <= v.d / 2 + s.w / 2) && !ix.at(s.layer, p).some(o => o !== s && distToSegment(p, o.a, o.b) <= (o.w + s.w) / 2 - 1e-3 && !(D(o.a, s.a) + D(o.b, s.b) < 1e-3 || D(o.a, s.b) + D(o.b, s.a) < 1e-3)) && !zs.some(z => z.layer === s.layer && inZone(z, p))
    for (const s of S) for (const p of [s.a, s.b]) if (isLoose(s, p)) out.push({ at: p, refs: [], net, layer: s.layer, value: r2(s.len, 1), text: `${net}: Bahn endet ohne Anschluss` })
    if (ground.has(n) || plane.has(n)) continue
    for (const v of vs) {
      if (v.stitch) continue
      const on = new Set<string>(S.filter(s => distToSegment(v.at, s.a, s.b) <= (v.d + s.w) / 2 - 1e-3).map(s => s.layer)); zs.forEach(z => { if (inZone(z, v.at)) on.add(z.layer) })
      ps.forEach(x => { if (pointInPoly(v.at.x, v.at.y, x.poly)) x.layers.forEach(l => on.add(l)) })
      // ein verdecktes Via erreicht nur seine eigenen Lagen
      for (const l of on) if (!viaOn(v, l, board)) on.delete(l)
      if (on.size < 2) out.push({ at: v.at, refs: [], net, value: 0.1, text: `${net}: Via verbindet nichts (nur ${on.size === 1 ? 'eine Lage' : 'sich selbst'} angeschlossen)` })
    }
  }
  return byValue(out)
}
