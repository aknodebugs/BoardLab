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
import { ohmOf } from '../parts/resolve'
import { icDraw } from '../parts/icDraw'
import { mpnOf } from '../export/jlc'
import { ipc2221Current } from '../checks'
import { barrelCopper, foil } from './barrel'
import { viaCurrent } from './ampacity'
import { carries, drawAmps, LOAD_A, regAmps } from './loadPath'
import { padRoles } from '../review/voltages'

/** Pins eines Bausteins, über die kein Laststrom fließt: Steuerung, Messung, Gate-Ansteuerung, Hilfsspannung */
const SIGNAL = /^(~?\{?)(EN|ENABLE|IN[1-4AB]?|[HL]IN[A-D1-4]?|PWM|FB|VFB|COMP|SS|RT|CT|PG|PGOOD|FAULT|FLT|N?FAULT|N?SLEEP|N?RESET|RST|DIR|STEP|MODE|MS\d|SDA|SCL|SCK|MOSI|MISO|SDI|SDO|CS|TX|RX|TXD|RXD|IO\d+|GPIO\d+|P[A-K]\d+|VREF|REF|BST|BOOT|CB|VCP|CP[HL]?\d?|IS|ISEN.*|SENSE.*|CS[PN]|ILIM|IPROPI|G[HL]?[A-C]?|HO|LO|GATE.*|HG|LG|TG|BG|DRV[HL]|NC|SYNC|INT|ADJ|SET|UVLO|OVP?|TIMER)\d?\}?$/
/** Baustein ohne bekannte Ströme an seinen übrigen Pins: höchstens so viel (A, Richtwert – Funkmodul beim Senden rund 0,5 A) */
const LOGIC = 0.6
/** mehr Knoten werden nicht gerechnet: dann gilt „nicht bewertet" */
const MAX_NODES = 32000

/** Strom, den ein Teil über dieses Netz höchstens führt (A) */
function carry(board: Board, f: Footprint, net: number, amps: number, cur: ReadonlyMap<number, { current: number }>, /** für Bausteine nichts annehmen: ohne belegte Grenze der volle Strom */ strict = false, byPad = true): number {
  // Messleitung, Gate-Ansteuerung, Anzeige oder zu kleine Lötfläche: kein Ziel des Netzstroms (dieselbe Regel wie beim Laststromweg)
  // Kein Teil führt mehr als seine belegte Obergrenze; ohne eine gilt der volle Netzstrom
  const roles = padRoles(board, f), most = (pad: boolean) => Math.max(0, ...f.pads.filter(p => p.net === net).map(p => drawAmps(board, f, roles, p, pad)))
  // Die Lötfläche ist nur ein Richtwert: Sie zählt, wenn sie den Netzstrom deutlich nicht führt
  let top = most(byPad); if (byPad && top > amps / 3) top = most(false); if (top <= 0) return 0
  amps = Math.min(amps, top)
  const id = `${f.value} ${f.lib}`, others = [...new Set(f.pads.map(p => p.net))].filter(n => n > 0 && n !== net && !GND_RE.test(board.nets[n] ?? ''))
  const known = others.flatMap(n => cur.get(n)?.current ?? [])
  if (/^R[A-Z]?\d/i.test(f.ref) || /USB/i.test(f.lib)) return amps
  if (/^U\d/i.test(f.ref)) { const r = regAmps(board, f, net); if (r !== undefined) return Math.min(amps, r); if (strict && (!known.length || known.length < others.filter(n => f.pads.some(p => p.net === n && !SIGNAL.test((roles.get(p.num) ?? '').toUpperCase()))).length) && !icDraw(`${f.value} ${mpnOf(f.props ?? {})}`)?.sure) return amps; const s = known.reduce((a, b) => a + b, 0); return Math.min(amps, Math.max(LOGIC, known.length > 2 ? s / 2 : Math.max(0, ...known))) }
  // Sicherung: ihr Nennwert, beim rückstellenden PTC etwa das Doppelte (Auslösestrom, Richtwert)
  if (/^F\d/i.test(f.ref)) { const m = /([\d.,]+)\s*(m?)A\b/.exec(f.value), a = m ? +m[1].replace(',', '.') * (m[2] ? 1e-3 : 1) * (/PTC|Poly/i.test(id) ? 2 : 1) : amps; return Math.min(amps, a || amps, ...(known.length ? [Math.max(...known)] : [])) }
  if (!known.length) return amps
  // Stecker, Relais und andere Teile mit mehreren Wegen: Der bekannte Strom eines ihrer Netze begrenzt die übrigen nicht, er kann hier ebenso eingespeist werden
  if (strict && (isConnector(f) || !/^[QTMDLF]/i.test(f.ref) && others.length > 1)) return amps
  return Math.min(amps, isConnector(f) ? known.reduce((a, b) => a + b, 0) : Math.max(...known))
}

export interface ViaShare { /** ungünstigster Strom je Via (Index in board.vias), A */ vias: Map<number, number>
  /** ungünstigste Auslastung je gefragter Bahn (Index in board.tracks): Strom durch das Kupfer an ihrer Stelle, geteilt durch das, was es trägt */ tracks: Map<number, number>
  /** Bahnen und Vias, die nur zu schwach sind, wenn kleine Verbraucher (unter dem halben Netzstrom) ihren Höchststrom auch wirklich ziehen: gemeldet, aber kein Fehler */ soft: { tracks: Set<number>; vias: Set<number> } }
/** So viele Netze bleiben gerechnet: Eine Leistungsplatine hat leicht zwanzig mit eingetragenem Strom, und jede Prüfung fragt sie alle der Reihe nach */
const KEEP = 100
const cache = new WeakMap<Board['vias'], { b: Board; net: number; amps: number; dT: number; ask: Set<number>; r: ViaShare | null }[]>()
/** Ströme der Vias eines Netzes; null, wenn sie sich so nicht bestimmen lassen (keine Speisung oder Last erkennbar, Netz offen oder zu groß) */
export function viaShare(board: Board, net: number, amps: number, cur: ReadonlyMap<number, { current: number }>, plating: number, /** Bahnen, deren Auslastung gefragt ist */ ask: readonly number[] = [], dT = 10): ViaShare | null {
  const l = cache.get(board.vias) ?? [], hit = l.find(x => x.dT === dT && ask.every(i => x.ask.has(i)) && x.net === net && x.amps === amps && x.b.tracks === board.tracks && x.b.texts === board.texts && x.b.zones === board.zones && x.b.footprints === board.footprints && x.b.rules === board.rules)
  if (hit) return hit.r
  const r = solve(board, net, amps, cur, plating, new Set(ask), dT); l.push({ b: board, net, amps, dT, ask: new Set(ask), r }); cache.set(board.vias, l.slice(-KEEP)); return r
}

/** Das am stärksten belastete Via lag gegen eine unabhängige Rechnung mit 0,1-mm-Raster an vier Netzen zwischen −6 und +15 % */
const SHEET_ADD = 1.06
/** Zellen aller Flächen eines Netzes zusammen und Grenzen der Zellgröße (mm) */
/** So viele Zellen höchstens: Masseflächen über 100 cm² bekommen größere Zellen als 1 mm, sonst dauert die Rechnung Minuten */
const CELLS_MAX = 20000
const CELLS = 3000, CELL = [0.2, 1] as const
/** So nah (mm) an den Pads einer Klemme sitzt die Schiene, die sie hält */
const HOLD = 2.5
/** Stromschiene auf der Platine: alle Pads an diesem Netz, und der Name sagt es */
export const isBar = (f: Footprint, net: number) => f.pads.length > 1 && f.pads.every(p => !p.net || p.net === net) && f.pads.some(p => p.net === net) && /strom-?schiene|sammelschiene|kupferschiene|bus-?\s?bar|lasche\b.*\bCu\b/i.test(`${f.value} ${f.lib} ${f.props?.Description ?? ''}`)
/**
 * Stromschiene, die auf die Klemmen des Netzes geschraubt wird: Sie steht nicht in der Stückliste, aber im Aufdruck mit dem Namen des Netzes
 * („Stromschiene VIN  Cu 12 x 3“). Sie zählt nur, wenn mindestens zwei Klemmen ganz an diesem Netz hängen. cross = Querschnitt in mm² aus dem Aufdruck
 */
export function printedBar(board: Board, net: number): { at: Footprint[]; cross?: number; text: string } | undefined {
  const name = (board.nets[net] ?? '').replace(/^\//, ''); if (!name) return undefined
  const word = new RegExp(`(^|[^A-Za-z0-9_])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^A-Za-z0-9_])`, 'i')
  const t = board.texts.find(t => /strom-?schiene|sammelschiene|kupferschiene|bus-?\s?bar/i.test(t.text) && word.test(t.text)); if (!t) return undefined
  const at = board.footprints.filter(f => !f.dnp && f.pads.length > 1 && f.pads.every(p => p.net === net && p.type !== 'smd')); if (at.length < 2) return undefined
  const m = /(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)/i.exec(t.text)
  return { at, ...(m ? { cross: +m[1].replace(',', '.') * +m[2].replace(',', '.') } : {}), text: t.text.trim().replace(/\s+/g, ' ') }
}
function solve(board: Board, net: number, amps: number, cur: ReadonlyMap<number, { current: number }>, plating: number, ask: ReadonlySet<number>, dT: number): ViaShare | null {
  const { owners, pairs } = analyzeCopper(board, 1e-3, false, undefined, true, undefined, net), depth = layerDepths(board), rho = rhoCu(60)
  let nodes = 0; const node = () => nodes++, edges: { a: number; b: number; r: number; via?: number; track?: number }[] = []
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
  interface Sheet { layer: number; polys: Owner[]; cell: Map<number, number>; near: (p: Vec2) => number | undefined; has: (p: Vec2) => boolean; /** Strom je mm in Richtung (ux, uy) an dieser Stelle als Summe über Zellpaare: Anteil von (Va − Vb) */ flow: (p: Vec2, ux: number, uy: number) => { a: number; b: number; k: number }[] }
  const byLayer = new Map<number, Owner[]>(), inside = (o: Owner, p: Vec2) => p.x >= o.box[0] && p.x <= o.box[2] && p.y >= o.box[1] && p.y <= o.box[3] && !!o.poly && pointInPoly(p.x, p.y, o.poly) && !o.holes?.some(h => pointInPoly(p.x, p.y, h))
  for (const o of owners) if (o.kind === 'zone' && o.net === net && !o.free && !board.zones[o.i].tear) byLayer.set(o.layers[0], [...(byLayer.get(o.layers[0]) ?? []), o])
  const area = (q: Vec2[]) => Math.abs(q.reduce((s, p, i) => { const r = q[(i + 1) % q.length]; return s + p.x * r.y - r.x * p.y }, 0)) / 2
  const all = [...byLayer.values()].flat().reduce((s, o) => s + area(o.poly!), 0), H = Math.max(Math.min(CELL[1], Math.max(CELL[0], Math.sqrt(all / CELLS))), Math.sqrt(all / CELLS_MAX)), sheets = new Map<number, Sheet>()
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
    const pairOf = (k: number, q: number) => near.get(k)?.includes(q) ? [{ a: cell.get(Math.min(k, q))!, b: cell.get(Math.max(k, q))! }] : []
    const flow = (p: Vec2, ux: number, uy: number) => { const k = key(p); return [[ux, 1], [uy, W]].flatMap(([u, d]) => { const l = [...pairOf(k, k - d), ...pairOf(k, k + d)]; return l.map(e => ({ ...e, k: u / Rs / H / l.length })) }) }
    sheets.set(layer, { layer, polys, cell, has, flow, near: p => { const k = key(p); if (cell.has(k)) return cell.get(k); let b: number | undefined, d = 2.5 * H; for (const dy of [-2, -1, 0, 1, 2]) for (const dx of [-2, -1, 0, 1, 2]) { const q = k + dy * W + dx, n = cell.get(q); if (n === undefined) continue; const m = mid(q), e = Math.hypot(m.x - p.x, m.y - p.y); if (e < d) { d = e; b = n } } return b } })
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
  /** Stellen gefragter Bahnen in Flächen: Strom quer durch das Kupfer an dieser Stelle und was dieses Kupfer trägt */
  const spots: { track: number; cap: number; sum: { a: number; b: number; k: number }[] }[] = []
  for (const [oi, w] of ways) {
    const t = board.tracks[owners[oi].i], k = sq(t.layer) / t.w, sh = sheets.get(owners[oi].layers[0]), cover = buried.has(`${oi}/${owners[oi].layers[0]}`); w.st.sort((a, b) => a.s - b.s)
    const pos = (s: number): Vec2 => { let i = 1; while (i < w.cum.length - 1 && w.cum[i] < s) i++; const f = (s - w.cum[i - 1]) / Math.max(1e-9, w.cum[i] - w.cum[i - 1]); return { x: w.pts[i - 1].x + (w.pts[i].x - w.pts[i - 1].x) * f, y: w.pts[i - 1].y + (w.pts[i].y - w.pts[i - 1].y) * f } }
    for (let i = 1; i < w.st.length; i++) { const a = w.st[i - 1], b = w.st[i]; if (cover && sh && [a.s, (a.s + b.s) / 2, b.s].every(s => sh.has(pos(s)))) {
      if (ask.has(owners[oi].i) && b.s - a.s > 0.05) for (let q = 0, m = Math.min(12, Math.max(1, Math.round((b.s - a.s) / H))); q < m; q++) {
        const s = a.s + (b.s - a.s) * (q + 0.5) / m, p = pos(s), v = pos(s + 0.02), u = pos(s - 0.02), l = Math.hypot(v.x - u.x, v.y - u.y); if (l < 1e-6) continue
        const ux = (v.x - u.x) / l, uy = (v.y - u.y) / l; const half = [1, -1].map(side => { let w = 0; for (let d = 0.05; d < 15 && sh.has({ x: p.x - uy * d * side, y: p.y + ux * d * side }); d += 0.1) w += 0.1; return w }), wide = half[0] + half[1]
        // Strom durch den ganzen Querschnitt: Zelle für Zelle quer zur Bahn, soweit die Fläche reicht. Eine Lücke schmaler als eine Zelle beendet sie auch
        const across = [p]; for (const [i, side] of [1, -1].entries()) for (let d = H; d <= half[i]; d += H) { const q = { x: p.x - uy * d * side, y: p.y + ux * d * side }; if (!sh.has(q)) break; across.push(q) }
        spots.push({ track: owners[oi].i, cap: ipc2221Current(Math.max(wide, t.w), foil(board, t.layer), dT, owners[oi].layers[0] === 0 || owners[oi].layers[0] === board.copperLayers.length - 1), sum: across.flatMap(q => sh.flow(q, ux, uy)).map(e => ({ ...e, k: e.k * H })) })
      }
      continue
    }
    edges.push({ a: a.n, b: b.n, r: k * (b.s - a.s), ...(ask.has(owners[oi].i) ? { track: owners[oi].i } : {}) }) }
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
  // Aufgelötete oder aufgeschraubte Stromschiene: verbindet ihre Pads (Widerstand aus dem Querschnitt im Text, sonst 0,1 mΩ je 100 mm, Richtwert) und ist selbst keine Last.
  // Klemmen, in denen sie steckt, hängen mit 50 µΩ Übergang (Richtwert) an ihr
  const held = new Set<number>()
  for (const [bi, f] of board.footprints.entries()) if (isBar(f, net)) {
    held.add(bi); const l = [...pads].filter(([oi]) => owners[oi].i === bi).map(([oi, n]) => ({ n, at: owners[oi].pts[0] })), sizes = /(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)/i.exec(`${f.value} ${f.props?.Description ?? ''}`), cross = sizes ? +sizes[1].replace(',', '.') * +sizes[2].replace(',', '.') : 0
    const [x0, x1, y0, y1] = [Math.min(...l.map(p => p.at.x)), Math.max(...l.map(p => p.at.x)), Math.min(...l.map(p => p.at.y)), Math.max(...l.map(p => p.at.y))]; l.sort((a, b) => x1 - x0 > y1 - y0 ? a.at.x - b.at.x : a.at.y - b.at.y)
    for (let i = 1; i < l.length; i++) edges.push({ a: l[i - 1].n, b: l[i].n, r: Math.max(1e-6, Math.hypot(l[i].at.x - l[i - 1].at.x, l[i].at.y - l[i - 1].at.y) * (cross >= 1 ? rho * 1e3 / cross : 1e-6)) })
    for (const [oi, n] of pads) { const g = board.footprints[owners[oi].i]; if (owners[oi].i === bi || g.pads.some(p => p.net !== net && p.net > 0)) continue; const c = l.reduce((a, b) => { const d = (q: typeof a) => Math.hypot(q.at.x - owners[oi].pts[0].x, q.at.y - owners[oi].pts[0].y); return d(b) < d(a) ? b : a }), xs = g.pads.map(p => p.at.x), ys = g.pads.map(p => p.at.y); if (c.at.x > Math.min(...xs) - HOLD && c.at.x < Math.max(...xs) + HOLD && c.at.y > Math.min(...ys) - HOLD && c.at.y < Math.max(...ys) + HOLD) edges.push({ a: c.n, b: n, r: 5e-5 }) }
  }
  // Aufgeschraubte Schiene aus dem Aufdruck: Klemme zu Klemme über ihren Querschnitt (ohne Angabe 0,1 mΩ je 100 mm), je Klemme 50 µΩ Übergang (Richtwerte)
  const bar = printedBar(board, net)
  if (bar) {
    const l = bar.at.map(f => ({ i: board.footprints.indexOf(f), x: f.pads.reduce((s, p) => s + p.at.x, 0) / f.pads.length, y: f.pads.reduce((s, p) => s + p.at.y, 0) / f.pads.length, n: node() })); for (const c of l) for (const [oi, n] of pads) if (owners[oi].i === c.i) edges.push({ a: c.n, b: n, r: 5e-5 })
    const wide = Math.max(...l.map(p => p.x)) - Math.min(...l.map(p => p.x)) > Math.max(...l.map(p => p.y)) - Math.min(...l.map(p => p.y)); l.sort((a, b) => wide ? a.x - b.x : a.y - b.y)
    for (let i = 1; i < l.length; i++) edges.push({ a: l[i - 1].n, b: l[i].n, r: Math.max(1e-6, Math.hypot(l[i].x - l[i - 1].x, l[i].y - l[i - 1].y) * (bar.cross && bar.cross >= 1 ? rho * 1e3 / bar.cross : 1e-6)) })
  }
  if (!nodes || nodes > MAX_NODES) return null
  // widerstandslose Verbindungen zusammenfassen
  const par = Int32Array.from({ length: nodes }, (_, i) => i), find = (i: number): number => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i] } return i }
  for (const e of edges) if (e.r < 1e-9) par[find(e.a)] = find(e.b)
  const net2 = edges.filter(e => e.r >= 1e-9).map(e => ({ ...e, a: find(e.a), b: find(e.b) })).filter(e => e.a !== e.b)
  // gleiche Leistungsteile zwischen denselben Netzen liegen parallel (mehrere MOSFETs als Verpolschutz) und führen den Strom gemeinsam
  // Nehmen alle Teile zusammen den angegebenen Strom nicht ab, stimmt eine der Grenzen nicht: Dann gelten die aus der Lötfläche nicht, und reicht das nicht, gar keine
  const reach = (pad: boolean) => [...parts.keys()].filter(i => !held.has(i)).map(i => carry(board, board.footprints[i], net, amps, cur, true, pad)).sort((a, b) => b - a).slice(1).reduce((a, b) => a + b, 0) >= 0.95 * amps, byPad = reach(true), fits = byPad || reach(false)
  const load: { at: number[]; a: number; /** Strom ohne Annahmen über Bausteine, für die Bahnen */ sure: number; /** Baustein, dessen Strom nur angenommen ist */ soft: boolean }[] = [], twins = new Map<string, typeof load[number]>()
  for (const [i, ns] of parts) {
    if (held.has(i)) continue
    const f = board.footprints[i], a = carry(board, f, net, amps, cur, false, byPad), sure = fits ? carry(board, f, net, amps, cur, true, byPad) : a > 0 ? amps : 0, here = [...new Set(ns.map(find))]; if (Math.max(a, sure) <= 0.01) continue
    // Am Transistor zählen Drain und Source: Jeder darf seinen eigenen Gate-Widerstand haben. Parallele Messwiderstände teilen sich den Strom nach ihrem Leitwert
    const roles = padRoles(board, f), own = /^Q/i.test(f.ref) ? f.pads.filter(p => p.net === net || carries(board, f, roles, p)) : f.pads, ohm = /^R/i.test(f.ref) ? ohmOf(f) : undefined, weight = ohm ? Math.max(1, Math.min(8, Math.round(0.01 / ohm))) : 1
    const key = /^(R[A-Z]?|[QDLF])\d/i.test(f.ref) ? `${ohm ? 'R' : f.value}|${[...new Set(own.map(p => p.net))].filter(n => n > 0).sort((x, y) => x - y).join()}` : f.ref + i, t = twins.get(key), mine = Array.from({ length: weight }, () => here).flat()
    if (t) { t.at = [...t.at, ...mine]; if (ohm) { const top = Math.min(amps, ...own.flatMap(p => p.net !== net && p.net > 0 && !GND_RE.test(board.nets[p.net] ?? '') ? cur.get(p.net)?.current ?? [] : [])); t.a = Math.min(top, t.a + a); t.sure = Math.min(top, t.sure + sure) } } else { const t = { at: mine, a, sure, soft: /^U\d/i.test(f.ref) && a <= LOGIC + 1e-9 }; twins.set(key, t); load.push(t) }
  }
  // Nur kleine Teile neben einer einzigen Last: Wohin der Strom fließt, ist nicht zu erkennen
  if (load.filter(x => Math.max(x.a, x.sure) >= LOAD_A).length < 2) return null
  // Führen die bekannten Teile den angegebenen Strom nicht, entnimmt oder speist ihn einer der Bausteine: dann jeder bis zum vollen Strom
  const hard = load.filter(x => !x.soft).map(x => x.a).sort((a, b) => b - a)
  if (hard.length < 2 || hard.slice(1).reduce((a, b) => a + b, 0) + LOGIC * (load.length - hard.length) < 0.95 * amps) for (const x of load) if (x.soft) x.a = amps
  const load0 = new Map<number, number>(), out = new Map<number, number>()
  for (const v of holes.keys()) out.set(owners[v].i, 0)
  // Alles, was speist oder entnimmt, muss zusammenhängen: Sonst ist das Netz offen, und es gibt keine Aufteilung
  const id = new Map<number, number>(); { const near = new Map<number, number[]>(); for (const e of net2) { near.set(e.a, [...(near.get(e.a) ?? []), e.b]); near.set(e.b, [...(near.get(e.b) ?? []), e.a]) } const q = [load[0].at[0]]; id.set(q[0], 0); for (const n of q) for (const m of near.get(n) ?? []) if (!id.has(m)) { id.set(m, id.size); q.push(m) } }
  if (load.some(x => x.at.some(n => !id.has(n)))) return null
  // Potential je Teil für 1 A, das an ihm hinein und am ersten Knoten (0 V) hinaus fließt; Quelle und Last ergeben sich als Differenz.
  // Mehrere Pads eines Teils und parallele MOSFETs führen gleich viel: Ihr eigener Widerstand (mΩ) überwiegt den des Kupfers.
  const live = net2.filter(e => id.has(e.a)), m = id.size, ea = Int32Array.from(live, e => id.get(e.a)!), eb = Int32Array.from(live, e => id.get(e.b)!), g = Float64Array.from(live, e => 1 / e.r), D = new Float64Array(m); for (let k = 0; k < g.length; k++) { D[ea[k]] += g[k]; D[eb[k]] += g[k] }
  const vias = live.flatMap((e, k) => e.via === undefined ? [] : [{ k, v: e.via }]), one: Map<number, number[]>[] = []
  // Gefragte Bahnen: eigene Stücke mit ihrer Belastbarkeit, dazu die Stellen in Flächen. Schlüssel hinter den Vias
  const probes: { key: number; track: number; cap: number; sum: { a: number; b: number; k: number }[] }[] = [], base = board.vias.length
  for (const e of live) if (e.track !== undefined) { const t = board.tracks[e.track], L = board.copperLayers.indexOf(t.layer); probes.push({ key: base + probes.length, track: e.track, cap: ipc2221Current(t.w, foil(board, t.layer), dT, L === 0 || L === board.copperLayers.length - 1), sum: [{ a: id.get(e.a)!, b: id.get(e.b)!, k: 1 / e.r }] }) }
  for (const s of spots) { const sum = s.sum.map(e => ({ a: id.get(find(e.a)), b: id.get(find(e.b)), k: e.k })).filter((e): e is { a: number; b: number; k: number } => e.a !== undefined && e.b !== undefined); probes.push({ key: base + probes.length, track: s.track, cap: s.cap, sum }) }
  for (const x of load) {
    const V = potential(ea, eb, g, D, x.at.map(n => id.get(n)!)); if (!V) return null
    const I = new Map<number, number[]>(); for (const { k, v } of vias) I.set(v, [...(I.get(v) ?? []), (V[ea[k]] - V[eb[k]]) * g[k]]); for (const p of probes) I.set(p.key, [p.sum.reduce((s, e) => s + (V[e.a] - V[e.b]) * e.k, 0)]); one.push(I)
  }
  /** ungünstigster Strom je Schlüssel (Via oder gefragte Bahn), wenn jedes Teil höchstens of(x) führt */
  const worst = (keys: Iterable<number>, of: (x: typeof load[number]) => number): Map<number, number> => {
    const top = Math.max(...load.map(of)), r = new Map<number, number>(), list = [...keys]
    for (const s of load.filter(x => of(x) >= 0.95 * top).slice(0, 6)) {
      const from = one[load.indexOf(s)]
      for (const k of list) {
        // je Via die am stärksten belastete Strecke zwischen zwei Lagen; Lasten in beide Richtungen getrennt
        const l = load.flatMap((x, i) => x === s ? [] : [{ a: of(x), I: one[i].get(k)!.map((y, j) => y - from.get(k)![j]).reduce((p, q) => Math.abs(q) > Math.abs(p) ? q : p, 0) }])
        // zusammen entnehmen alle höchstens den Netzstrom: zuerst die Lasten, die dieses Via am stärksten treffen
        for (const sign of [1, -1]) { let left = amps, I = 0; for (const x of l.filter(x => x.I * sign > 0).sort((p, q) => Math.abs(q.I) - Math.abs(p.I))) { const t = Math.min(left, x.a); I += t * Math.abs(x.I); left -= t } r.set(k, Math.max(r.get(k) ?? 0, I)) }
      }
    }
    return r
  }
  const main = (x: typeof load[number]) => x.sure >= amps / 2, many = load.filter(main).length > 1, soft: ViaShare['soft'] = { tracks: new Set(), vias: new Set() }
  for (const [v, I] of worst(new Set(vias.map(x => x.v)), x => x.a)) out.set(v, I)
  if (many) { for (const [v, I] of worst(new Set(vias.map(x => x.v)), x => main(x) ? x.a : 0)) if (I <= viaCurrent(board.vias[v].drill, dT, plating)) soft.vias.add(v) }
  // Für Bahnen ohne Annahmen über Bausteine: Eine wird nur ausgenommen, wenn der Strom belegt klein ist
  // Bahnen mit höchstens einer Anschlussstelle (offenes Ende) und solche, deren Enden am selben Pad liegen, führen nichts
  for (const [oi, w] of ways) { const o = owners[oi], ends = new Set(w.st.map(x => find(x.n))); if (ask.has(o.i) && !buried.has(`${oi}/${o.layers[0]}`) && ends.size < 2) load0.set(o.i, 0) }
  const sure = worst(probes.map(p => p.key), x => x.sure); for (const p of probes) load0.set(p.track, Math.max(load0.get(p.track) ?? 0, (sure.get(p.key) ?? 0) / p.cap))
  if (many) { const firm = worst(probes.map(p => p.key), x => main(x) ? x.sure : 0), hard = new Set(probes.filter(p => (firm.get(p.key) ?? 0) > p.cap * SPARE_SLACK).map(p => p.track)); for (const p of probes) if (!hard.has(p.track)) soft.tracks.add(p.track) }
  // Zuschlag für das grobe Raster, über 1 mm Zellweite mit ihrer Wurzel größer (Richtwert), nur an Vias in Flächen; nie mehr als der ganze Netzstrom
  for (const [oi, h] of holes) if ([...h.keys()].some(l => sunk.has(`${oi}/${l}`))) out.set(owners[oi].i, Math.min(amps, SHEET_ADD * Math.max(1, H) ** 0.5 * out.get(owners[oi].i)!))
  return { vias: out, tracks: load0, soft }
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

/** So weit über der Belastbarkeit gilt eine im Widerstandsnetz gerechnete Bahn noch als ausreichend: nur die Rundung der Rechnung. Trägt sie ihren Strom nicht, wird sie gemeldet */
export const SPARE_SLACK = 1 + 1e-6
/**
 * Dünne Bahnen, die ihren Strom tragen: Im Widerstandsnetz bleibt der ungünstigste Strom durch sie, in Flächen der durch den ganzen Querschnitt an ihrer
 * Stelle, in dem, was dieses Kupfer trägt. Das gilt neben breitem Kupfer und am Abzweig zu einem Teil, das weniger aufnimmt. Lässt es sich nicht rechnen,
 * wird keine ausgenommen.
 */
export function relieved(board: Board, net: number, thin: ReadonlySet<number>, amps: number, cur: ReadonlyMap<number, { current: number }>, plating: number, dT = 10): Set<number> {
  if (!thin.size) return new Set()
  const r = trackShare(board, net, amps, cur, plating, dT); if (!r) return new Set()
  return new Set([...thin].filter(i => r.has(i) && r.get(i)! <= SPARE_SLACK))
}
/** Auslastung je Bahn des Netzes aus dem Widerstandsnetz (Strom im ungünstigsten Fall durch Belastbarkeit); null = nicht lösbar */
export const trackShare = (board: Board, net: number, amps: number, cur: ReadonlyMap<number, { current: number }>, plating: number, dT = 10): Map<number, number> | null => shareOf(board, net, amps, cur, plating, dT)?.tracks ?? null
export const shareOf = (board: Board, net: number, amps: number, cur: ReadonlyMap<number, { current: number }>, plating: number, dT = 10): ViaShare | null =>
  // alle Bahnen des Netzes auf einmal fragen: Die Rechnung wird für beide Prüfungen und die Vias nur einmal gebraucht
  viaShare(board, net, amps, cur, plating, board.tracks.flatMap((t, i) => t.net === net ? [i] : []), dT)
