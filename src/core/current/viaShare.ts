// Strom je Via ohne Raster: Das Kupfer eines Netzes wird als Widerstandsnetz gelöst (Knotenpotentiale). So zeigt sich, welche Vias
// wirklich parallel liegen und welche nacheinander kommen – der Abstand allein sagt das nicht: Hin- und Rückweg einer Brücke liegen
// 2 mm auseinander und führen doch jeder den ganzen Strom. Ein Via zu einem Schutzbaustein, an dem nichts weitergeht, führt keinen.
//
// Wer speist und wer entnimmt, steht nicht in der Platine. Deshalb der ungünstigste Fall: Jedes Teil, das den ganzen Netzstrom führen
// kann, wird einmal als Speisung angenommen, alle anderen entnehmen, was sie höchstens führen (Strom ihrer übrigen Netze), jedes
// allein oder gemeinsam bis zum Netzstrom. Flächen sind als Folie zwischen den Anschlüssen angenähert (geschätzt); genau rechnet
// „Strom & Wärme" (solver.ts).
import type { Board, Footprint, Vec2 } from '../model'
import { arcPoints, distToSegment, pointInPoly } from '../geom'
import { layerDepths } from '../stackup'
import { analyzeCopper } from '../edit/copper'
import { isConnector } from '../design/place'
import { GND_RE } from '../netNames'
import { rhoCu } from '../calc/copper'
import { barrelCopper, foil } from './barrel'

const PROTECT = /TVS|ESD|SMAJ|SMBJ|SMCJ|USBLC|PSM712|SRV05|PRTR/i
/** Baustein ohne bekannte Ströme an seinen übrigen Pins: höchstens so viel (A, Richtwert – Funkmodul beim Senden rund 0,5 A) */
const LOGIC = 0.6
/** mehr Knoten werden nicht gerechnet: dann gilt „nicht bewertet" */
const MAX_NODES = 1100

/** Strom, den ein Teil über dieses Netz höchstens führt (A) */
function carry(board: Board, f: Footprint, net: number, amps: number, cur: ReadonlyMap<number, { current: number }>): number {
  const id = `${f.value} ${f.lib}`
  if (/^(C|TP|FID|SW|Y|X|JP|H)\d/i.test(f.ref) || (PROTECT.test(id) && !isConnector(f))) return 0
  const known = [...new Set(f.pads.map(p => p.net))].filter(n => n > 0 && n !== net && !GND_RE.test(board.nets[n] ?? '')).flatMap(n => cur.get(n)?.current ?? [])
  if (/^R\d/i.test(f.ref)) return /^\s*(0?[.,]\d+|\d+\s*m|R\d+|0R|0)\s*(Ω|ohm|$|\/| )/i.test(f.value) ? amps : 0
  if (/USB/i.test(f.lib)) return amps
  if (/^U\d/i.test(f.ref)) { const s = known.reduce((a, b) => a + b, 0); return Math.min(amps, Math.max(LOGIC, known.length > 2 ? s / 2 : Math.max(0, ...known))) }
  // Sicherung: ihr Nennwert, beim rückstellenden PTC etwa das Doppelte (Auslösestrom, Richtwert)
  if (/^F\d/i.test(f.ref)) { const m = /([\d.,]+)\s*(m?)A\b/.exec(f.value), a = m ? +m[1].replace(',', '.') * (m[2] ? 1e-3 : 1) * (/PTC|Poly/i.test(id) ? 2 : 1) : amps; return Math.min(amps, a || amps, ...(known.length ? [Math.max(...known)] : [])) }
  // Diode ohne bekannten Strom dahinter: Zener am Gatter, LED
  if (!known.length) return /^D\d/i.test(f.ref) ? 0 : amps
  return Math.min(amps, isConnector(f) ? known.reduce((a, b) => a + b, 0) : Math.max(...known))
}

export interface ViaShare { /** ungünstigster Strom je Via (Index in board.vias), A */ vias: Map<number, number> }
const cache = new WeakMap<Board['vias'], { b: Board; net: number; amps: number; r: ViaShare | null }[]>()
/** Ströme der Vias eines Netzes; null, wenn sie sich so nicht bestimmen lassen (keine Speisung oder Last erkennbar, Netz offen oder zu groß) */
export function viaShare(board: Board, net: number, amps: number, cur: ReadonlyMap<number, { current: number }>, plating: number): ViaShare | null {
  const l = cache.get(board.vias) ?? [], hit = l.find(x => x.net === net && x.amps === amps && x.b.tracks === board.tracks && x.b.zones === board.zones && x.b.footprints === board.footprints && x.b.rules === board.rules)
  if (hit) return hit.r
  const r = solve(board, net, amps, cur, plating); l.push({ b: board, net, amps, r }); cache.set(board.vias, l.slice(-12)); return r
}

function solve(board: Board, net: number, amps: number, cur: ReadonlyMap<number, { current: number }>, plating: number): ViaShare | null {
  const { owners, pairs } = analyzeCopper(board, 1e-3, false, undefined, true, undefined, net), depth = layerDepths(board), rho = rhoCu(60)
  let nodes = 0; const node = () => nodes++, edges: { a: number; b: number; r: number; via?: number }[] = []
  const root = (o: number) => { let k = o; while (owners[k].link !== undefined) k = owners[k].link!; return k }
  const sq = (layer: string) => rho * 1e3 / foil(board, layer)
  // Stellen je Kupferteil: Bahn = Weglänge, Via = Lage, Pad = ein Knoten, Fläche = Kontaktstellen
  const ways = new Map<number, { pts: Vec2[]; cum: number[]; st: { s: number; n: number }[] }>(), pads = new Map<number, number>(), holes = new Map<number, Map<number, number>>(), sheets = new Map<number, { at: Vec2; n: number }[]>()
  owners.forEach((o, i) => {
    if (o.net !== net || o.free || o.link !== undefined) return
    if (o.kind === 'track') { const t = board.tracks[o.i], pts = t.m ? arcPoints(t.a, t.m, t.b, 0.05) : [t.a, t.b], cum = [0]; for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y)); ways.set(i, { pts, cum, st: [] }) }
    else if (o.kind === 'pad') pads.set(i, node())
    else if (o.kind === 'via') holes.set(i, new Map())
    else if (o.kind === 'zone' && !board.zones[o.i].tear) sheets.set(i, [])
  })
  const at = (oi: number, p: Vec2, layer: number): number | undefined => {
    const o = root(oi), w = ways.get(o), h = holes.get(o), z = sheets.get(o)
    if (w) {
      let d = Infinity, s = 0
      for (let k = 1; k < w.pts.length; k++) { const a = w.pts[k - 1], b = w.pts[k], L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2, u = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / L2)) : 0, q = Math.hypot(p.x - a.x - (b.x - a.x) * u, p.y - a.y - (b.y - a.y) * u); if (q < d - 1e-12) { d = q; s = w.cum[k - 1] + Math.sqrt(L2) * u } }
      const old = w.st.find(x => Math.abs(x.s - s) < 0.02); if (old) return old.n
      const n = node(); w.st.push({ s, n }); return n
    }
    if (h) { let n = h.get(layer); if (n === undefined) h.set(layer, n = node()); return n }
    if (z) { const old = z.find(x => Math.hypot(x.at.x - p.x, x.at.y - p.y) < 0.05); if (old) return old.n; const n = node(); z.push({ at: { ...p }, n }); return n }
    return pads.get(o)
  }
  const inside = (o: typeof owners[number], p: Vec2) => !!o.poly && pointInPoly(p.x, p.y, o.poly) && !o.holes?.some(h => pointInPoly(p.x, p.y, h))
  const join = (a: number, b: number, p: Vec2, layer: number) => { const x = at(a, p, layer), y = at(b, p, layer); if (x !== undefined && y !== undefined && x !== y) edges.push({ a: x, b: y, r: 0 }) }
  for (const p of pairs) {
    const A = owners[p.a], B = owners[p.b]; if (A.net !== net || B.net !== net || p.gap > 1e-3 || A.free || B.free) continue
    // Bahn oder Fläche in einer Fläche: Kontakt über die ganze Länge, nicht nur an einer Stelle
    const zone = A.kind === 'zone' ? A : B.kind === 'zone' ? B : undefined, other = zone === A ? B : A
    if (zone && (other.kind === 'track' || other.kind === 'zone')) {
      const l: Vec2[] = other.kind === 'zone' ? (other.poly ?? []).filter((_, i, q) => i % Math.max(1, Math.ceil(q.length / 8)) === 0) : []
      if (other.kind === 'track') { const t = board.tracks[other.i], m = Math.max(1, Math.ceil(Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y) / 2)); if (t.m) l.push(t.a, t.m, t.b); else for (let k = 0; k <= m; k++) l.push({ x: t.a.x + (t.b.x - t.a.x) * k / m, y: t.a.y + (t.b.y - t.a.y) * k / m }) }
      const on = l.filter(q => inside(zone, q)); for (const q of on.length ? on : [p.at]) join(p.a, p.b, q, p.layer); continue
    }
    const c = (o: typeof A) => o.kind === 'pad' || o.kind === 'via' ? o.pts[0] : undefined, q = c(A) ?? c(B) ?? p.at
    // Bahn über Bahn: Beide Enden, die auf der anderen liegen, verbinden – sonst rechnet eine lange Überdeckung wie eine Engstelle
    if (A.kind === 'track' && B.kind === 'track') {
      const s = board.tracks[A.i], t = board.tracks[B.i], on = [...[s.a, s.b].filter(e => distToSegment(e, t.a, t.b) < t.w / 2), ...[t.a, t.b].filter(e => distToSegment(e, s.a, s.b) < s.w / 2)]
      for (const e of on.length && !s.m && !t.m ? on : [p.at]) join(p.a, p.b, e, p.layer); continue
    }
    join(p.a, p.b, q, p.layer)
  }
  for (const [oi, w] of ways) { const t = board.tracks[owners[oi].i], k = sq(t.layer) / t.w; w.st.sort((a, b) => a.s - b.s); for (let i = 1; i < w.st.length; i++) edges.push({ a: w.st[i - 1].n, b: w.st[i].n, r: k * (w.st[i].s - w.st[i - 1].s) }) }
  for (const [oi, h] of holes) { const v = board.vias[owners[oi].i], L = [...h.keys()].sort((a, b) => a - b), area = barrelCopper(v.drill, plating); if (area > 0) for (let i = 1; i < L.length; i++) edges.push({ a: h.get(L[i - 1])!, b: h.get(L[i])!, r: Math.max(1e-6, rho * 1e3 * Math.abs(depth[L[i]] - depth[L[i - 1]]) / area), via: owners[oi].i }) }
  // Folie zwischen zwei Kontakten (Radius 0,4 mm): Rs·ln(d/r)/π, dazu der Weg in einem 2 mm breiten Streifen; verbunden mit den nächsten fünf (geschätzt)
  // Breite des Streifens so gewählt, dass drei verlegte Platinen gegen die Rasterlösung (solver.ts) auf −11 … +15 % am stärksten Via stimmen
  for (const [oi, l] of sheets) {
    const Rs = sq(board.zones[owners[oi].i].layer), D = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y), link = (i: number, k: number) => { const d = D(l[i].at, l[k].at); edges.push({ a: l[i].n, b: l[k].n, r: Rs * (Math.log(Math.max(d, 0.5) / 0.4) / Math.PI + d / 2) }) }, done = new Set<string>()
    const once = (i: number, k: number) => { const s = i < k ? `${i},${k}` : `${k},${i}`; if (!done.has(s)) { done.add(s); link(i, k) } }
    for (let i = 0; i < l.length; i++) l.map((_, k) => k).filter(k => k !== i).sort((a, b) => D(l[i].at, l[a].at) - D(l[i].at, l[b].at)).slice(0, 5).forEach(k => once(i, k))
    // die Fläche hängt zusammen: jede Kontaktstelle an die nächste schon verbundene
    for (let i = 1; i < l.length; i++) { let b = 0; for (let k = 1; k < i; k++) if (D(l[i].at, l[k].at) < D(l[i].at, l[b].at)) b = k; once(i, b) }
  }
  // Pads gleicher Nummer verbindet das Teil innen. Die VBUS-Kontakte einer USB-C-Buchse verbindet erst der Stecker, jeder über seinen
  // Kontaktwiderstand (höchstens 40 mΩ nach USB-C-Spezifikation, gerechnet mit 20 mΩ, geschätzt): Der Strom teilt sich fast gleich auf
  const parts = new Map<number, number[]>()
  { const by = new Map<string, number>(), plug = new Map<number, number>(); for (const [oi, n] of pads) { const o = owners[oi], f = board.footprints[o.i], usb = /USB/i.test(f.lib); if (usb) { let c = plug.get(o.i); if (c === undefined) { plug.set(o.i, c = node()); parts.set(o.i, [c]) } edges.push({ a: c, b: n, r: 0.02 }); continue } const k = `${o.i}/${f.pads[o.j].num}`, m = by.get(k); if (m === undefined) by.set(k, n); else edges.push({ a: m, b: n, r: 0 }); parts.set(o.i, [...(parts.get(o.i) ?? []), n]) } }
  if (!nodes || nodes > 20000) return null
  // widerstandslose Verbindungen zusammenfassen
  const par = Int32Array.from({ length: nodes }, (_, i) => i), find = (i: number): number => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i] } return i }
  for (const e of edges) if (e.r < 1e-9) par[find(e.a)] = find(e.b)
  const net2 = edges.filter(e => e.r >= 1e-9).map(e => ({ ...e, a: find(e.a), b: find(e.b) })).filter(e => e.a !== e.b)
  // gleiche Leistungsteile zwischen denselben Netzen liegen parallel (mehrere MOSFETs als Verpolschutz) und führen den Strom gemeinsam
  const load: { at: number[]; a: number; /** Baustein, dessen Strom nur angenommen ist */ soft: boolean }[] = [], twins = new Map<string, typeof load[number]>()
  for (const [i, ns] of parts) {
    const f = board.footprints[i], a = carry(board, f, net, amps, cur), here = [...new Set(ns.map(find))]; if (a <= 0.01) continue
    const key = /^[QDLF]\d/i.test(f.ref) ? `${f.value}|${[...new Set(f.pads.map(p => p.net))].filter(n => n > 0).sort((x, y) => x - y).join()}` : f.ref + i, t = twins.get(key)
    if (t) t.at = [...new Set([...t.at, ...here])]; else { const t = { at: here, a, soft: /^U\d/i.test(f.ref) && a <= LOGIC + 1e-9 }; twins.set(key, t); load.push(t) }
  }
  if (load.length < 2) return null
  // Führen die bekannten Teile den angegebenen Strom nicht, entnimmt oder speist ihn einer der Bausteine: dann jeder bis zum vollen Strom
  const hard = load.filter(x => !x.soft).map(x => x.a).sort((a, b) => b - a)
  if (hard.length < 2 || hard.slice(1).reduce((a, b) => a + b, 0) + LOGIC * (load.length - hard.length) < 0.95 * amps) for (const x of load) if (x.soft) x.a = amps
  const top = Math.max(...load.map(x => x.a)), feeds = load.filter(x => x.a >= 0.95 * top).slice(0, 6), out = new Map<number, number>()
  for (const v of holes.keys()) out.set(owners[v].i, 0)
  for (const s of feeds) {
    const ground = new Set(s.at), id = new Map<number, number>(); for (const e of net2) for (const n of [e.a, e.b]) if (!ground.has(n) && !id.has(n)) id.set(n, id.size)
    const m = id.size; if (m > MAX_NODES) return null
    // was nicht an der Speisung hängt, macht das Netz offen: dann gibt es keine Aufteilung
    const reach = new Set(ground); for (let more = true; more;) { more = false; for (const e of net2) if (reach.has(e.a) !== reach.has(e.b)) { reach.add(e.a); reach.add(e.b); more = true } }
    const to = load.filter(x => x !== s && !x.at.every(n => ground.has(n))); if (to.some(x => x.at.some(n => !reach.has(n)))) return null
    const G = new Float64Array(m * m); for (let i = 0; i < m; i++) G[i * m + i] = 1e-12
    for (const e of net2) { const a = id.get(e.a), b = id.get(e.b), g = 1 / e.r; if (a !== undefined) G[a * m + a] += g; if (b !== undefined) G[b * m + b] += g; if (a !== undefined && b !== undefined) { G[a * m + b] -= g; G[b * m + a] -= g } }
    // Cholesky, danach je Last eine Lösung
    for (let k = 0; k < m; k++) { const p = Math.sqrt(G[k * m + k]); G[k * m + k] = p; for (let i = k + 1; i < m; i++) G[i * m + k] /= p; for (let j = k + 1; j < m; j++) { const c = G[j * m + k]; if (c) for (let i = j; i < m; i++) G[i * m + j] -= G[i * m + k] * c } }
    const plus = new Map<number, { a: number; share: number }[]>(), minus = new Map<number, { a: number; share: number }[]>()
    for (const x of to) {
      const V = new Float64Array(m); for (const n of x.at) { const k = id.get(n); if (k !== undefined) V[k] += x.a / x.at.length }
      for (let i = 0; i < m; i++) { let v = V[i]; for (let k = 0; k < i; k++) v -= G[i * m + k] * V[k]; V[i] = v / G[i * m + i] }
      for (let i = m - 1; i >= 0; i--) { let v = V[i]; for (let k = i + 1; k < m; k++) v -= G[k * m + i] * V[k]; V[i] = v / G[i * m + i] }
      // je Via die am stärksten belastete Strecke zwischen zwei Lagen
      const own = new Map<number, number>()
      for (const e of net2) if (e.via !== undefined) { const I = ((id.has(e.a) ? V[id.get(e.a)!] : 0) - (id.has(e.b) ? V[id.get(e.b)!] : 0)) / e.r; if (Math.abs(I) > Math.abs(own.get(e.via) ?? 0)) own.set(e.via, I) }
      for (const [v, I] of own) { const q = I > 0 ? plus : minus; q.set(v, [...(q.get(v) ?? []), { a: x.a, share: Math.abs(I) / x.a }]) }
    }
    // zusammen entnehmen alle höchstens den Netzstrom: zuerst die Lasten, die dieses Via am stärksten treffen
    const worst = (l: { a: number; share: number }[] = []) => { let left = amps, I = 0; for (const x of l.sort((p, q) => q.share - p.share)) { const t = Math.min(left, x.a); I += t * x.share; left -= t } return I }
    for (const v of out.keys()) out.set(v, Math.max(out.get(v)!, worst(plus.get(v)), worst(minus.get(v))))
  }
  return { vias: out }
}
