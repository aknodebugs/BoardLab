// Strom je Via ohne Raster: Das Kupfer eines Netzes wird als Widerstandsnetz gelöst (Knotenpotentiale). So zeigt sich, welche Vias
// wirklich parallel liegen und welche nacheinander kommen – der Abstand allein sagt das nicht: Hin- und Rückweg einer Brücke liegen
// 2 mm auseinander und führen doch jeder den ganzen Strom. Ein Via zu einem Schutzbaustein, an dem nichts weitergeht, führt keinen.
//
// Wer speist und wer entnimmt, steht nicht in der Platine. Deshalb der ungünstigste Fall: Jedes Teil, das den ganzen Netzstrom führen
// kann, wird einmal als Speisung angenommen, alle anderen entnehmen, was sie höchstens führen (Strom ihrer übrigen Netze), jedes
// allein oder gemeinsam bis zum Netzstrom. Flächen rechnet ein grobes Raster (0,2 bis 1 mm); feiner löst „Strom & Wärme" (solver.ts).
import type { Board, Footprint, Vec2 } from '../model'
import { arcPoints, distToSegment, padOutline, pointInPoly } from '../geom'
import { layerDepths } from '../stackup'
import { analyzeCopper, type Owner } from '../edit/copper'
import { isConnector } from '../design/place'
import { GND_RE } from '../netNames'
import { rhoCu } from '../calc/copper'
import { barrelCopper, foil } from './barrel'

const PROTECT = /TVS|ESD|SMAJ|SMBJ|SMCJ|USBLC|PSM712|SRV05|PRTR/i
/** Baustein ohne bekannte Ströme an seinen übrigen Pins: höchstens so viel (A, Richtwert – Funkmodul beim Senden rund 0,5 A) */
const LOGIC = 0.6
/** mehr Knoten werden nicht gerechnet: dann gilt „nicht bewertet" */
const MAX_NODES = 20000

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

/** Das am stärksten belastete Via lag gegen eine unabhängige Rechnung mit 0,1-mm-Raster an vier Netzen zwischen −6 und +15 % */
const SHEET_ADD = 1.06
/** Zellen aller Flächen eines Netzes zusammen und Grenzen der Zellgröße (mm) */
const CELLS = 3000, CELL = [0.2, 1] as const
function solve(board: Board, net: number, amps: number, cur: ReadonlyMap<number, { current: number }>, plating: number): ViaShare | null {
  const { owners, pairs } = analyzeCopper(board, 1e-3, false, undefined, true, undefined, net), depth = layerDepths(board), rho = rhoCu(60)
  let nodes = 0; const node = () => nodes++, edges: { a: number; b: number; r: number; via?: number }[] = []
  const root = (o: number) => { let k = o; while (owners[k].link !== undefined) k = owners[k].link!; return k }
  const sq = (layer: string) => rho * 1e3 / foil(board, layer)
  // Stellen je Kupferteil: Bahn = Weglänge, Via = Lage, Pad = ein Knoten; Flächen siehe sheets
  const ways = new Map<number, { pts: Vec2[]; cum: number[]; st: { s: number; n: number }[] }>(), pads = new Map<number, number>(), holes = new Map<number, Map<number, number>>()
  owners.forEach((o, i) => {
    if (o.net !== net || o.free || o.link !== undefined) return
    if (o.kind === 'track') { const t = board.tracks[o.i], pts = t.m ? arcPoints(t.a, t.m, t.b, 0.05) : [t.a, t.b], cum = [0]; for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y)); ways.set(i, { pts, cum, st: [] }) }
    else if (o.kind === 'pad') pads.set(i, node())
    else if (o.kind === 'via') holes.set(i, new Map())
  })
  const at = (oi: number, p: Vec2, layer: number): number | undefined => {
    const o = root(oi), w = ways.get(o), h = holes.get(o)
    if (w) {
      let d = Infinity, s = 0
      for (let k = 1; k < w.pts.length; k++) { const a = w.pts[k - 1], b = w.pts[k], L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2, u = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / L2)) : 0, q = Math.hypot(p.x - a.x - (b.x - a.x) * u, p.y - a.y - (b.y - a.y) * u); if (q < d - 1e-12) { d = q; s = w.cum[k - 1] + Math.sqrt(L2) * u } }
      const old = w.st.find(x => Math.abs(x.s - s) < 0.02); if (old) return old.n
      const n = node(); w.st.push({ s, n }); return n
    }
    if (h) { let n = h.get(layer); if (n === undefined) h.set(layer, n = node()); return n }
    return pads.get(o)
  }
  // Flächen: alle Teilstücke einer Lage gemeinsam als Raster – übereinander gelegte Flächen sind ein Blech, nicht zwei
  interface Sheet { layer: number; polys: Owner[]; cell: Map<number, number>; near: (p: Vec2) => number | undefined; has: (p: Vec2) => boolean }
  const byLayer = new Map<number, Owner[]>(), inside = (o: Owner, p: Vec2) => p.x >= o.box[0] && p.x <= o.box[2] && p.y >= o.box[1] && p.y <= o.box[3] && !!o.poly && pointInPoly(p.x, p.y, o.poly) && !o.holes?.some(h => pointInPoly(p.x, p.y, h))
  for (const o of owners) if (o.kind === 'zone' && o.net === net && !o.free && !board.zones[o.i].tear) byLayer.set(o.layers[0], [...(byLayer.get(o.layers[0]) ?? []), o])
  const area = (q: Vec2[]) => Math.abs(q.reduce((s, p, i) => { const r = q[(i + 1) % q.length]; return s + p.x * r.y - r.x * p.y }, 0)) / 2
  const all = [...byLayer.values()].flat().reduce((s, o) => s + area(o.poly!), 0), H = Math.min(CELL[1], Math.max(CELL[0], Math.sqrt(all / CELLS))), sheets = new Map<number, Sheet>()
  for (const [layer, polys] of byLayer) {
    const x0 = Math.min(...polys.map(o => o.box[0])), y0 = Math.min(...polys.map(o => o.box[1])), W = Math.ceil((Math.max(...polys.map(o => o.box[2])) - x0) / H) + 2, cell = new Map<number, number>(), Rs = sq(board.copperLayers[layer])
    const mid = (k: number): Vec2 => ({ x: x0 + (k % W + 0.5) * H, y: y0 + (Math.floor(k / W) + 0.5) * H }), key = (p: Vec2) => Math.max(0, Math.floor((p.y - y0) / H)) * W + Math.max(0, Math.min(W - 1, Math.floor((p.x - x0) / H))), has = (p: Vec2) => polys.some(o => inside(o, p))
    const mine: number[][] = []
    for (const o of polys) {
      const l: number[] = []
      for (let y = Math.floor((o.box[1] - y0) / H); y <= (o.box[3] - y0) / H; y++) for (let x = Math.floor((o.box[0] - x0) / H); x <= (o.box[2] - x0) / H; x++) { const k = y * W + x; if (inside(o, mid(k))) { l.push(k); if (!cell.has(k)) cell.set(k, node()) } }
      // kleiner als eine Zelle: eine steht für das ganze Stück
      if (!l.length) { const k = key({ x: (o.box[0] + o.box[2]) / 2, y: (o.box[1] + o.box[3]) / 2 }); l.push(k); if (!cell.has(k)) cell.set(k, node()) }
      mine.push(l)
    }
    // Nachbarzellen: ein Quadrat Folie, wenn auch die Grenze dazwischen Kupfer ist (Zellen über dem Rand gleichen sich mit den fehlenden aus)
    const near = new Map<number, number[]>(), tie = (k: number, q: number, r: number) => { edges.push({ a: cell.get(k)!, b: cell.get(q)!, r }); near.set(k, [...(near.get(k) ?? []), q]); near.set(q, [...(near.get(q) ?? []), k]) }
    for (const k of cell.keys()) for (const [q, ux, uy] of [[k + 1, 1, 0], [k + W, 0, 1]] as const) if (cell.has(q)) {
      const m = mid(k), f = [-0.4, -0.2, 0, 0.2, 0.4].filter(d => has({ x: m.x + (ux * 0.5 + uy * d) * H, y: m.y + (uy * 0.5 + ux * d) * H })).length
      if (f > 1) tie(k, q, Rs)
    }
    // Hals schmaler als eine Zelle: getrennte Teile desselben Stücks über die kürzeste Lücke verbinden
    for (const l of mine) for (let guard = 0; guard < 8; guard++) {
      const seen = new Set([l[0]]), q = [l[0]]; for (const k of q) for (const n of near.get(k) ?? []) if (!seen.has(n)) { seen.add(n); q.push(n) }
      const rest = l.filter(k => !seen.has(k)); if (!rest.length) break
      let best: [number, number, number] | null = null; const edge = l.filter(k => seen.has(k))
      for (const a of edge) for (const b of rest) { const p = mid(a), z = mid(b), d = Math.hypot(p.x - z.x, p.y - z.y); if (!best || d < best[2]) best = [a, b, d] }
      if (!best) break; tie(best[0], best[1], Rs * 3 * best[2] / H)
    }
    sheets.set(layer, { layer, polys, cell, has, near: p => { const k = key(p); if (cell.has(k)) return cell.get(k); let b: number | undefined, d = 2.5 * H; for (const dy of [-2, -1, 0, 1, 2]) for (const dx of [-2, -1, 0, 1, 2]) { const q = k + dy * W + dx, n = cell.get(q); if (n === undefined) continue; const m = mid(q), e = Math.hypot(m.x - p.x, m.y - p.y); if (e < d) { d = e; b = n } } return b } })
  }
  const zero = (a: number | undefined, b: number | undefined) => { if (a !== undefined && b !== undefined && a !== b) edges.push({ a, b, r: 0 }) }, steps = (a: Vec2, b: Vec2, d: number): Vec2[] => { const m = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / d)); return Array.from({ length: m + 1 }, (_, k) => ({ x: a.x + (b.x - a.x) * k / m, y: a.y + (b.y - a.y) * k / m })) }
  const buried = new Set<string>(), sunk = new Set<string>()
  for (const p of pairs) {
    const A = owners[p.a], B = owners[p.b]; if (A.net !== net || B.net !== net || p.gap > 1e-3 || A.free || B.free) continue
    if (A.kind === 'zone' || B.kind === 'zone') {
      if (A.kind === B.kind) continue
      const oi = A.kind === 'zone' ? p.b : p.a, o = owners[oi], s = sheets.get(p.layer); if (!s || o.kind === 'graphic') continue
      if (o.kind === 'track') {
        // Bahn in der Fläche: durchgehend verbunden; ihr Kupfer ist dort schon Teil des Rasters
        const w = ways.get(root(oi)); if (!w) continue
        const l = w.pts.slice(1).flatMap((b, k) => steps(w.pts[k], b, H)).filter(s.has); for (const q of l.length ? l : [p.at]) zero(at(oi, q, p.layer), s.near(q))
        buried.add(`${root(oi)}/${p.layer}`); continue
      }
      // Pad: alle Zellen darunter (das Lot verbindet sie), Via: die Zelle an seiner Stelle
      if (o.kind === 'pad') { const q = padOutline(board.footprints[o.i].pads[o.j]), xs = q.map(v => v.x), ys = q.map(v => v.y); let hit = false; for (let y = Math.min(...ys) + H / 4; y < Math.max(...ys); y += H / 2) for (let x = Math.min(...xs) + H / 4; x < Math.max(...xs); x += H / 2) if (pointInPoly(x, y, q) && s.has({ x, y })) { hit = true; zero(at(oi, p.at, p.layer), s.near({ x, y })) } if (hit) continue }
      if (o.kind === 'via') sunk.add(`${root(oi)}/${p.layer}`)
      const c = o.kind === 'via' ? o.pts[0] : p.at; zero(at(oi, c, p.layer), s.near(c)); continue
    }
    const c = (o: Owner) => o.kind === 'pad' || o.kind === 'via' ? o.pts[0] : undefined, q = c(A) ?? c(B) ?? p.at
    // Bahn über Bahn: Beide Enden, die auf der anderen liegen, verbinden – sonst rechnet eine lange Überdeckung wie eine Engstelle
    if (A.kind === 'track' && B.kind === 'track') {
      const s = board.tracks[A.i], t = board.tracks[B.i], on = [...[s.a, s.b].filter(e => distToSegment(e, t.a, t.b) < t.w / 2), ...[t.a, t.b].filter(e => distToSegment(e, s.a, s.b) < s.w / 2)]
      for (const e of on.length && !s.m && !t.m ? on : [p.at]) zero(at(p.a, e, p.layer), at(p.b, e, p.layer)); continue
    }
    zero(at(p.a, q, p.layer), at(p.b, q, p.layer))
  }
  for (const [oi, w] of ways) {
    const t = board.tracks[owners[oi].i], k = sq(t.layer) / t.w, sh = sheets.get(owners[oi].layers[0]), cover = buried.has(`${oi}/${owners[oi].layers[0]}`); w.st.sort((a, b) => a.s - b.s)
    const pos = (s: number): Vec2 => { let i = 1; while (i < w.cum.length - 1 && w.cum[i] < s) i++; const f = (s - w.cum[i - 1]) / Math.max(1e-9, w.cum[i] - w.cum[i - 1]); return { x: w.pts[i - 1].x + (w.pts[i].x - w.pts[i - 1].x) * f, y: w.pts[i - 1].y + (w.pts[i].y - w.pts[i - 1].y) * f } }
    for (let i = 1; i < w.st.length; i++) { const a = w.st[i - 1], b = w.st[i]; if (cover && sh && [a.s, (a.s + b.s) / 2, b.s].every(s => sh.has(pos(s)))) continue; edges.push({ a: a.n, b: b.n, r: k * (b.s - a.s) }) }
  }
  for (const [oi, h] of holes) { const v = board.vias[owners[oi].i], L = [...h.keys()].sort((a, b) => a - b), area = barrelCopper(v.drill, plating)
    // Eine Rasterzelle wirkt auf den Strom wie ein Kreis mit Radius 0,2·H (Peaceman 1978). Das Via ist größer: Der Unterschied Rs·ln(r/(0,2·H))/(2π) wird abgezogen
    const more = (l: number) => sunk.has(`${oi}/${l}`) ? sq(board.copperLayers[l]) * Math.log((v.drill / 2 + 0.05) / (0.2 * H)) / (2 * Math.PI) : 0
    if (area > 0) for (let i = 1; i < L.length; i++) { const r = rho * 1e3 * Math.abs(depth[L[i]] - depth[L[i - 1]]) / area; edges.push({ a: h.get(L[i - 1])!, b: h.get(L[i])!, r: Math.max(1e-6, 0.3 * r, r - more(L[i - 1]) - more(L[i])), via: owners[oi].i }) }
  }
  // Pads gleicher Nummer verbindet das Teil innen. Die VBUS-Kontakte einer USB-C-Buchse verbindet erst der Stecker, jeder über seinen
  // Kontaktwiderstand (höchstens 40 mΩ nach USB-C-Spezifikation, gerechnet mit 20 mΩ, geschätzt): Der Strom teilt sich fast gleich auf
  const parts = new Map<number, number[]>()
  { const by = new Map<string, number>(), plug = new Map<number, number>(); for (const [oi, n] of pads) { const o = owners[oi], f = board.footprints[o.i], usb = /USB/i.test(f.lib); if (usb) { let c = plug.get(o.i); if (c === undefined) { plug.set(o.i, c = node()); parts.set(o.i, [c]) } edges.push({ a: c, b: n, r: 0.02 }); continue } const k = `${o.i}/${f.pads[o.j].num}`, m = by.get(k); if (m === undefined) by.set(k, n); else edges.push({ a: m, b: n, r: 0 }); parts.set(o.i, [...(parts.get(o.i) ?? []), n]) } }
  if (!nodes || nodes > MAX_NODES) return null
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
  // Alles, was speist oder entnimmt, muss zusammenhängen: Sonst ist das Netz offen, und es gibt keine Aufteilung
  const id = new Map<number, number>(); { const near = new Map<number, number[]>(); for (const e of net2) { near.set(e.a, [...(near.get(e.a) ?? []), e.b]); near.set(e.b, [...(near.get(e.b) ?? []), e.a]) } const q = [load[0].at[0]]; id.set(q[0], 0); for (const n of q) for (const m of near.get(n) ?? []) if (!id.has(m)) { id.set(m, id.size); q.push(m) } }
  if (load.some(x => x.at.some(n => !id.has(n)))) return null
  // Potential je Teil für 1 A, das an ihm hinein und am ersten Knoten (0 V) hinaus fließt; Quelle und Last ergeben sich als Differenz.
  // Mehrere Pads eines Teils und parallele MOSFETs führen gleich viel: Ihr eigener Widerstand (mΩ) überwiegt den des Kupfers.
  const live = net2.filter(e => id.has(e.a)), m = id.size, ea = Int32Array.from(live, e => id.get(e.a)!), eb = Int32Array.from(live, e => id.get(e.b)!), g = Float64Array.from(live, e => 1 / e.r), D = new Float64Array(m); for (let k = 0; k < g.length; k++) { D[ea[k]] += g[k]; D[eb[k]] += g[k] }
  const vias = live.flatMap((e, k) => e.via === undefined ? [] : [{ k, v: e.via }]), one: Map<number, number[]>[] = []
  for (const x of load) {
    const V = potential(ea, eb, g, D, x.at.map(n => id.get(n)!)); if (!V) return null
    const I = new Map<number, number[]>(); for (const { k, v } of vias) I.set(v, [...(I.get(v) ?? []), (V[ea[k]] - V[eb[k]]) * g[k]]); one.push(I)
  }
  for (const s of feeds) {
    const si = load.indexOf(s), plus = new Map<number, { a: number; share: number }[]>(), minus = new Map<number, { a: number; share: number }[]>()
    load.forEach((x, i) => {
      if (x === s) return
      // je Via die am stärksten belastete Strecke zwischen zwei Lagen
      for (const [v, l] of one[i]) { const I = l.map((y, k) => y - one[si].get(v)![k]).reduce((p, q) => Math.abs(q) > Math.abs(p) ? q : p, 0), q = I > 0 ? plus : minus; q.set(v, [...(q.get(v) ?? []), { a: x.a, share: Math.abs(I) }]) }
    })
    // zusammen entnehmen alle höchstens den Netzstrom: zuerst die Lasten, die dieses Via am stärksten treffen
    const worst = (l: { a: number; share: number }[] = []) => { let left = amps, I = 0; for (const x of l.sort((p, q) => q.share - p.share)) { const t = Math.min(left, x.a); I += t * x.share; left -= t } return I }
    for (const v of out.keys()) out.set(v, Math.max(out.get(v)!, worst(plus.get(v)), worst(minus.get(v))))
  }
  // Zuschlag für das grobe Raster, nur an Vias in Flächen; nie mehr als der ganze Netzstrom
  for (const [oi, h] of holes) if ([...h.keys()].some(l => sunk.has(`${oi}/${l}`))) out.set(owners[oi].i, Math.min(amps, SHEET_ADD * out.get(owners[oi].i)!))
  return { vias: out }
}

/** Knotenpotentiale für 1 A, gleich verteilt auf die Knoten at, Knoten 0 geerdet (konjugierte Gradienten, Diagonale als Vorkonditionierer) */
function potential(ea: Int32Array, eb: Int32Array, g: Float64Array, D: Float64Array, at: number[]): Float64Array | null {
  const m = D.length, V = new Float64Array(m), r = new Float64Array(m), p = new Float64Array(m), q = new Float64Array(m)
  for (const n of at) if (n) r[n] += 1 / at.length
  let rz = 0, r0 = 0; for (let i = 1; i < m; i++) { p[i] = r[i] / D[i]; rz += r[i] * p[i]; r0 += r[i] * r[i] }
  if (!r0) return V
  for (let k = 0; k < 20 * Math.sqrt(m) + 2000; k++) {
    q.fill(0); for (let j = 0; j < g.length; j++) { const f = (p[ea[j]] - p[eb[j]]) * g[j]; q[ea[j]] += f; q[eb[j]] -= f }
    let pq = 0; for (let i = 1; i < m; i++) pq += p[i] * q[i]
    const a = rz / pq; let rr = 0, z = 0; for (let i = 1; i < m; i++) { V[i] += a * p[i]; r[i] -= a * q[i]; rr += r[i] * r[i]; z += r[i] * r[i] / D[i] }
    if (rr < 1e-12 * r0) return V
    const b = z / rz; rz = z; for (let i = 1; i < m; i++) p[i] = r[i] / D[i] + b * p[i]
  }
  return null
}
