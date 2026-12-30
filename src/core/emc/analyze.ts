// EMV-Analyse aus der Layoutgeometrie.
//
// Keine Feldsimulation: geprüft wird, was erfahrungsgemäß über Bestehen oder Durchfallen entscheidet –
// hat jede Leiterbahn eine durchgehende Bezugsfläche für ihren Rückstrom, wie groß sind die Stromschleifen,
// sitzen die Abblockkondensatoren nah genug, passt der Lagenaufbau. Dazu ein Abstands-Check zwischen
// Netzspannung und Kleinspannung (Sicherheit).
import type { Board, Vec2 } from '../model'
import { viaLayers, viaOn } from '../model'
import type { Finding } from '../checks'
import type { Basis } from '../calc/basis'
import { Raster } from '../raster'
import { arcPoints, distToSegment, pointInBigPoly, polyArea } from '../geom'
import { railVoltage } from '../parts/resolve'
import { isGround, netLeaf } from '../netNames'
import { layerDepths, stackupOf } from '../stackup'
import { mainsClosest, mainsLimits, mainsOf, unclearText, type Ovc } from '../safety/mains'
import { rulesOf } from '../rules'
import { trackLength as lengthOf } from '../current/solver'
import { rasterNets } from './copperPath'
import { analyzeDecaps, supplyNets, type DecapInfo, type DecapResult } from './decoupling'
import { analyzeHotLoops, type HotLoop } from './hotLoop'
import { deadPours, fastNets } from './planes'
export type { DecapInfo } from './decoupling'

export type RefStatus = 'ok' | 'far' | 'none' | 'mains'
export interface EmcSegment { layer: string; a: Vec2; b: Vec2; w: number; net: number; status: RefStatus }
export interface NetEmc {
  net: number; name: string
  length: number          // mm Leiterbahnlänge
  unref: number           // mm ohne Bezugsfläche in der Nähe
  gaps: number            // Anzahl Unterbrechungen der Bezugsfläche entlang der Bahn
  loopArea: number        // mm² Schleifenfläche Hin-/Rückleiter
  loopIdeal: number       // mm² mit durchgehender Masselage 0,2 mm unter der Bahn
  /** Vias, an denen das Netz wirklich die Lage wechselt (Kupfer des Netzes auf mindestens zwei Lagen der Hülse) */
  layerChanges: number
  /** Versorgungsnetz: erkannt am Namen oder an seinen Kondensatoren */
  supply?: boolean
}
/** Stelle, an der eine Bahn mindestens 2 mm ohne Bezugskupfer läuft */
export interface RefGap { net: number; layer: string; at: Vec2; length: number }
/** Schlitz oder Spalt in der nächsten Bezugsfläche quer zur Bahn; detour = Weg des Rückstroms um den Schlitz, fehlt = länger als SLOT_DETOUR.
 *  fast = Takt, Bus oder schnelles Paar; split = die zwei Netze, wenn die Bahn von einer Fläche auf eine andere wechselt */
export interface SlotCross { net: number; layer: string; ref: string; at: Vec2; width: number; detour?: number; fast?: true; split?: [number, number] }
/** Lagenwechsel eines schnellen Signals, bei dem auch die Bezugsfläche wechselt; near = Weg zur nächsten Verbindung der beiden Flächen, fehlt = keine */
export interface ReturnVia { net: number; at: Vec2; refs: [string, string]; /** Netze der beiden Flächen; verschieden = es braucht einen Kondensator statt eines Vias */ planes: [number, number]; near?: number }
export interface LayerInfo {
  name: string
  /** Anteil der Platinenfläche mit Kupferflächen aller Netze */
  coverage: number
  trackLength: number; role: 'Fläche' | 'Signal' | 'gemischt'; refNets: string[]
  /** Anteil der Platinenfläche mit Masse- oder großen Versorgungsflächen */
  refCoverage?: number
  /** Anteil der Signallänge dieser Lage mit Bezugsfläche auf der Nachbarlage; fehlt ohne Signalbahnen */
  refShare?: number
}
export interface MainsInfo { nets: string[]; minClearance: number; a: Vec2; b: Vec2; layer: string; other: string; /** gemessen an Basis- und verstärkter Isolierung (safety/mains.ts) */ level: 'ok' | 'warn' | 'error' }
export interface EmcResult {
  dx: number; ox: number; oy: number; nx: number; ny: number
  returnNets: string[]
  segments: EmcSegment[]
  nets: NetEmc[]
  totalLength: number; unrefLength: number; gaps: number
  loopArea: number; loopIdeal: number
  layers: LayerInfo[]
  stackVerdict: { level: 'ok' | 'warn' | 'error'; title: string; text: string }
  decaps: DecapInfo[]
  /** Bausteine ohne Prüfung der Abblockkondensatoren, mit Grund */
  decapSkipped?: DecapResult['skipped']
  gapList?: RefGap[]
  slots?: SlotCross[]
  /** Lagenwechsel schneller Signale ohne nahe Verbindung der Bezugsflächen; returnChecked = so viele wurden geprüft */
  returnVias?: ReturnVia[]; returnChecked?: number
  mains?: MainsInfo
  /** Schaltschleifen der Schaltregler (Hot-Loop, siehe hotLoop.ts) */
  hotLoops: HotLoop[]
  findings: Finding[]
  /** Verfahren, Annahmen und was die Analyse nicht erfasst */
  basis?: Basis
  ms: number
}

/** Bezugskupfer seitlich näher als das (mm) gilt als unter bzw. neben der Bahn (geschätzt) */
export const NEAR = 1
/** Vergleichswert: Abstand einer Masselage direkt unter der Bahn (JLC04161H-7628: 0,21 mm) */
const IDEAL_H = 0.2
/** Umweg des Rückstroms um einen Schlitz, ab dem er gemeldet wird (mm, geschätzt) */
export const SLOT_DETOUR = 10
/** So nah muss neben dem Lagenwechsel eines schnellen Signals eine Verbindung der Bezugsflächen liegen (mm, Richtwert) */
export const RETURN_VIA = 3
/** So weit neben einem Via kann seine Aussparung in den Flächen reichen (mm, Richtwert) */
const ANTI_PAD = 2
/** Höchstens so viele Schlitze werden je Platine verfolgt */
const SLOT_MAX = 4000

const f1 = (v: number, d = 1) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d })

/** Exakte euklidische Distanztransformation (Felzenszwalb): Abstand jeder Zelle zur nächsten gesetzten Zelle, in Zellen. */
export function distanceTransform(mask: Uint8Array, nx: number, ny: number): Float32Array {
  const INF = 1e20
  const n = Math.max(nx, ny)
  const f = new Float64Array(n), d = new Float64Array(n), z = new Float64Array(n + 1), v = new Int32Array(n)
  const out = new Float64Array(nx * ny)
  const edt1 = (len: number) => {
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF
    for (let q = 1; q < len; q++) {
      let s: number
      do { const p = v[k]; s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p) } while (s <= z[k] && --k >= 0)
      k++; v[k] = q; z[k] = s; z[k + 1] = INF
    }
    k = 0
    for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; const p = v[k]; d[q] = (q - p) * (q - p) + f[p] }
  }
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) f[j] = mask[j * nx + i] ? 0 : INF
    edt1(ny)
    for (let j = 0; j < ny; j++) out[j * nx + i] = d[j]
  }
  const res = new Float32Array(nx * ny)
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) f[i] = out[j * nx + i]
    edt1(nx)
    for (let i = 0; i < nx; i++) res[j * nx + i] = Math.sqrt(d[i])
  }
  return res
}

/** Bahnstücke gleichen Netzes und gleicher Lage, die Ende an Ende liegen, als Züge. An Abzweigen geht es im geradesten Stück weiter. */
function trackChains(board: Board, use: (i: number) => boolean): { i: number; back: boolean }[][] {
  const T = board.tracks, key = (t: Board['tracks'][number], p: Vec2) => `${t.net}|${t.layer}|${Math.round(p.x * 200)}|${Math.round(p.y * 200)}`
  const ends = new Map<string, { i: number; end: 0 | 1 }[]>(), list = T.map((_, i) => i).filter(use)
  for (const i of list) for (const end of [0, 1] as const) { const k = key(T[i], end ? T[i].b : T[i].a), l = ends.get(k); if (l) l.push({ i, end }); else ends.set(k, [{ i, end }]) }
  /** Richtung, in der das Stück sein Ende verlässt */
  const dir = (i: number, end: 0 | 1) => { const t = T[i], p = t.m ? arcPoints(t.a, t.m, t.b, 0.3) : [t.a, t.b], [a, b] = end ? [p[p.length - 1], p[p.length - 2]] : [p[0], p[1]], l = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (b.x - a.x) / l, y: (b.y - a.y) / l } }
  const mate = new Map<string, { i: number; end: 0 | 1 }>()
  for (const l of ends.values()) {
    const pairs = l.flatMap((a, x) => l.slice(x + 1).filter(b => b.i !== a.i).map(b => { const u = dir(a.i, a.end), v = dir(b.i, b.end); return { a, b, d: u.x * v.x + u.y * v.y } })).sort((p, q) => p.d - q.d)
    for (const { a, b } of pairs) if (!mate.has(a.i + '|' + a.end) && !mate.has(b.i + '|' + b.end)) { mate.set(a.i + '|' + a.end, b); mate.set(b.i + '|' + b.end, a) }
  }
  const seen = new Set<number>(), out: { i: number; back: boolean }[][] = []
  const walk = (i: number, back: boolean) => {
    const c: { i: number; back: boolean }[] = []
    for (let cur: { i: number; end: 0 | 1 } | undefined = { i, end: back ? 1 : 0 }; cur && !seen.has(cur.i);) { seen.add(cur.i); c.push({ i: cur.i, back: cur.end === 1 }); cur = mate.get(cur.i + '|' + (cur.end ? 0 : 1)) }
    out.push(c)
  }
  for (const i of list) if (!seen.has(i)) { if (!mate.has(i + '|0')) walk(i, false); else if (!mate.has(i + '|1')) walk(i, true) }
  for (const i of list) if (!seen.has(i)) walk(i, false) // Ringe
  return out
}

export function analyzeEmc(source: Board, onProgress?: (f: number) => void): EmcResult {
  const t0 = Date.now()
  // Eine Fläche ohne jede Anbindung führt keinen Rückstrom: Sie zählt nicht als Bezug
  const dead = new Map<Board['zones'][number], Set<number>>(); for (const { zone, i } of deadPours(source).flatMap(d => d.pieces)) dead.set(zone, (dead.get(zone) ?? new Set()).add(i))
  const board = dead.size ? { ...source, zones: source.zones.flatMap(z => { const no = dead.get(z); if (!no) return [z]; const on = (_: unknown, i: number) => !no.has(i), polys = z.polys.filter(on); return polys.length ? [{ ...z, polys, holes: z.holes?.filter(on) }] : [] }) } : source
  const pad = 1
  const W = board.bbox.maxX - board.bbox.minX + 2 * pad, H = board.bbox.maxY - board.bbox.minY + 2 * pad
  const dx = Math.max(0.1, Math.sqrt(W * H / 900000))
  const nx = Math.ceil(W / dx), ny = Math.ceil(H / dx), n2 = nx * ny
  const ox = board.bbox.minX - pad, oy = board.bbox.minY - pad
  const layers = board.copperLayers, L = layers.length
  const z = layerDepths(board)
  const boardArea = !board.outline[0]?.length ? Math.max(1, (W - 2 * pad) * (H - 2 * pad)) : Math.abs(polyArea(board.outline[0])) - board.outline.slice(1).reduce((s, h) => s + Math.abs(polyArea(h)), 0)
  const mainsMap = mainsOf(board), mains = mainsMap.hot
  const findings: Finding[] = []

  // ---------- Rückleiter bestimmen ----------
  const zoneArea = new Map<number, number>()
  for (const zn of board.zones) zn.polys.forEach((p, i) => { let a = Math.abs(polyArea(p)); for (const h of zn.holes?.[i] ?? []) a -= Math.abs(polyArea(h)); zoneArea.set(zn.net, (zoneArea.get(zn.net) ?? 0) + a) })
  const ret = new Set<number>()
  board.nets.forEach((n, i) => { if (i && (isGround(n) || railVoltage(n) === 0)) ret.add(i) })
  if (!ret.size) {
    const best = [...zoneArea].filter(([n]) => n > 0).sort((a, b) => b[1] - a[1])[0]
    if (best) { ret.add(best[0]); findings.push({ severity: 'info', category: 'EMV', title: `Kein Massenetz am Namen erkannt – „${board.nets[best[0]]}" als Rückleiter angenommen`, detail: 'Das Netz mit der größten Kupferfläche wird als Bezugspotential verwendet. Stimmt das nicht, gelten Rückweg, Schleifen und Kondensatoren in dieser Analyse nicht.' }) }
  }
  // Versorgungsflächen wirken hochfrequent ebenfalls als Bezug (über die Abblockkondensatoren)
  const ref = new Set(ret)
  for (const [n, a] of zoneArea) if (n > 0 && !mains.has(n) && a > boardArea * 0.15) ref.add(n)
  const returnNets = [...ret].map(n => board.nets[n])
  const supply = supplyNets(board, ret, n => mains.has(n))

  // ---------- Raster: Bezugskupfer je Lage und Abstand dazu ----------
  const mk = () => new Raster(nx, ny, ox, oy, 1 / dx)
  const dist: Float32Array[] = [], refCu: Uint8Array[] = []
  const layerInfo: LayerInfo[] = []
  const share = (r: Raster) => { let c = 0; for (let i = 0; i < n2; i++) c += r.data[i]; return Math.min(1, c * dx * dx / boardArea) }
  layers.forEach((layer, li) => {
    // Bezug sind Flächen und Bahnen; einzelne Pads und Vias führen keinen Strom neben der Bahn zurück
    const all = mk(); rasterNets(board, layer, all, n => ref.has(n), true)
    const refCoverage = share(all)
    rasterNets(board, layer, all, n => ref.has(n), false, true)
    refCu.push(all.data); dist.push(distanceTransform(all.data, nx, ny))
    const zn = mk(); rasterNets(board, layer, zn, n => n > 0 && !mains.has(n), true)
    const coverage = share(zn)
    const trackLength = board.tracks.filter(t => t.layer === layer && t.net > 0 && !ref.has(t.net) && !mains.has(t.net)).reduce((s, t) => s + lengthOf(t), 0)
    const refNets = [...new Set(board.zones.filter(q => q.layer === layer && ref.has(q.net)).map(q => board.nets[q.net]))]
    layerInfo.push({ name: layer, coverage, trackLength, role: coverage > 0.6 && trackLength < 0.15 * Math.sqrt(boardArea) * 4 ? 'Fläche' : coverage > 0.35 ? 'gemischt' : 'Signal', refNets, refCoverage })
    onProgress?.(0.5 * (li + 1) / L)
  })
  const hasRef = ref.size > 0, hasPlane = layerInfo.some(l => l.refCoverage! > 0.02)

  // ---------- Leiterbahnen abtasten ----------
  const segments: EmcSegment[] = []
  const perNet = new Map<number, NetEmc>()
  const netOf = (n: number): NetEmc => {
    let e = perNet.get(n)
    if (!e) { e = { net: n, name: board.nets[n] || '(ohne Netz)', length: 0, unref: 0, gaps: 0, loopArea: 0, loopIdeal: 0, layerChanges: 0, supply: supply.has(n) }; perNet.set(n, e) }
    return e
  }
  const step = Math.max(dx, 0.15)
  const run = new Map<number, { under: number[]; len: number[] }>() // je Netz und Lage: Länge mit Fläche auf der Nachbarlage, ganze Länge
  const slots: SlotCross[] = [], flood = floodSearch(nx, ny)
  let slotRuns = 0
  const quick = fastNets(board), cellOf = (p: Vec2) => Math.min(ny - 1, Math.max(0, Math.floor((p.y - oy) / dx))) * nx + Math.min(nx - 1, Math.max(0, Math.floor((p.x - ox) / dx)))
  const refZones = layers.map(l => board.zones.filter(q => q.layer === l && !q.tear && ref.has(q.net))), netAt = (l: number, p: Vec2) => refZones[l].find(q => q.polys.some((o, i) => pointInBigPoly(p.x, p.y, o) && !(q.holes?.[i] ?? []).some(h => pointInBigPoly(p.x, p.y, h))))?.net
  /** Netz der Fläche je Zelle, nur auf Lagen mit mehreren Flächen: Dort wechselt die Bezugsfläche auch an einem Spalt, der schmaler ist als eine Zelle oder ein Abtastschritt */
  const flat = layers.map((l, li) => { const nets = [...new Set(refZones[li].map(q => q.net))]; if (nets.length < 2) return undefined; const id = new Uint16Array(n2); nets.forEach((n, k) => { const r = mk(); rasterNets(board, l, r, x => x === n, true); for (let i = 0; i < n2; i++) if (r.data[i]) id[i] = k + 1 }); return id })
  const parted = (l: number, a: number, b: number) => { const id = flat[l]; return !!id && id[a] > 0 && id[b] > 0 && id[a] !== id[b] }
  const caps = board.footprints.filter(f => !f.dnp && /^C\d/i.test(f.ref) && f.pads.length === 2 && f.pads[0].net !== f.pads[1].net).map(f => ({ n: [f.pads[0].net, f.pads[1].net], at: { x: (f.pads[0].at.x + f.pads[1].at.x) / 2, y: (f.pads[0].at.y + f.pads[1].at.y) / 2 } }))
  const D = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y)
  /** Zelle der Fläche am Via: Manche Füllungen sparen Bohrung oder Wärmefalle aus, dann zählt das nächste Kupfer bis 0,5 mm neben dem Ring */
  const atVia = (l: number, v: { at: Vec2; d: number }): number => {
    const c = cellOf(v.at); if (refCu[l][c]) return c
    const m = Math.ceil((v.d / 2 + 0.5) / dx), x = c % nx, y = (c - x) / nx; let best = c, far = m * m + 1
    for (let j = Math.max(0, y - m); j <= Math.min(ny - 1, y + m); j++) for (let i = Math.max(0, x - m); i <= Math.min(nx - 1, x + m); i++) { const e = (i - x) ** 2 + (j - y) ** 2; if (e < far && refCu[l][j * nx + i]) { far = e; best = j * nx + i } }
    return best
  }
  /**
   * Umweg über eine andere Lage. Der Rückstrom fließt als Spiegelstrom auf der Oberfläche der nächsten Fläche; durch das Kupfer hindurch auf eine
   * entferntere kommt er nicht. Er wechselt nur, wo beide verbunden sind: am Via gleichen Netzes oder über einen Kondensator zwischen den
   * beiden Netzen. Eine zweite Masselage rettet einen Schlitz also nur, wenn auf beiden Seiten eine solche Stelle nah ist und sie dazwischen selbst durchgeht.
   * Dasselbe gilt für die Massefüllung neben der Bahn.
   */
  const overOther = (li: number, r: number, from: Vec2, to: Vec2, at: Vec2, w: number): { a?: number; b?: number; d: number } => {
    const a = netAt(r, from), b = netAt(r, to); if (a === undefined || b === undefined) return { a, b, d: Infinity }
    let best = Infinity
    if (a !== b) for (const c of caps) if (c.n.includes(a) && c.n.includes(b)) best = Math.min(best, D(from, c.at) + D(c.at, to))
    layers.forEach((_, l) => {
      if (l === r || (l === li ? dist[l][cellOf(at)] * dx - w / 2 > NEAR : !refCu[l][cellOf(at)])) return
      for (const x of new Set(refZones[l].map(q => q.net))) {
        // Das Via muss auf derselben Seite des Schlitzes liegen: Weg im Kupfer der Bezugslage, nicht Luftlinie
        const jump = (n: number, p: Vec2, o: Vec2) => {
          if (n !== x) return caps.filter(c => c.n.includes(n) && c.n.includes(x)).map(c => ({ at: c.at, there: 0, d: D(p, c.at) })).filter(q => q.d < SLOT_DETOUR)
          const vs = board.vias.filter(v => v.net === n && D(p, v.at) + D(v.at, o) <= SLOT_DETOUR && viaOn(v, layers[l], board) && viaOn(v, layers[r], board)); if (!vs.length) return []
          const d = flood(refCu[r], [[cellOf(p), 0]], vs.map(v => atVia(r, v)), SLOT_DETOUR / dx); return vs.flatMap((v, k) => d[k] === undefined ? [] : [{ at: v.at, there: atVia(l, v), d: d[k]! * dx }])
        }
        const A = jump(a, from, to), B = A.length ? jump(b, to, from) : []; if (!A.some(p => B.some(q => p.d + D(p.at, q.at) + q.d <= SLOT_DETOUR))) continue
        // zwischen zwei Vias muss die andere Lage selbst durchgehen; am Kondensator beginnt der Weg auf der Außenlage, dort zählt die Luftlinie
        if (a !== x || b !== x) { for (const p of A) for (const q of B) best = Math.min(best, p.d + D(p.at, q.at) + q.d); continue }
        flood(refCu[l], A.map(p => [p.there, p.d / dx]), B.map(q => q.there), SLOT_DETOUR / dx).forEach((d, k) => { if (d !== undefined) best = Math.min(best, d * dx + B[k].d) })
      }
    })
    return { a, b, d: best }
  }
  /** Lücke unter der Bahn auf der nächsten Bezugslage: der Rückstrom muss um den Schlitz herum oder über eine andere Lage */
  const slotEnd = (t: { net: number; w: number }, li: number, r: number, from: Probe, to: Probe, at: Vec2, width: number) => {
    const two = parted(r, from.c, to.c); if (width < 0.15 && !two || slotRuns++ >= SLOT_MAX) return
    const d = two ? undefined : flood(refCu[r], [[from.c, 0]], [to.c], SLOT_DETOUR / dx)[0]
    if (d !== undefined && d * dx <= SLOT_DETOUR) return
    const o = overOther(li, r, from.p, to.p, at, t.w); if (o.d <= SLOT_DETOUR) return
    slots.push({ net: t.net, layer: layers[li], ref: layers[r], at, width, ...(d === undefined ? {} : { detour: d * dx }), ...(quick.has(t.net) ? { fast: true as const } : {}), ...(o.a !== undefined && o.b !== undefined && o.a !== o.b ? { split: [o.a, o.b] as [number, number] } : {}) })
  }
  /** Abtaststellen je Bahnstück: Bezugslage und Kupfer darunter, für die Schlitzsuche entlang des ganzen Zugs */
  interface Probe { r: number; c: number; ds: number; p: Vec2; full: boolean; saved: boolean }
  const probes = new Map<number, Probe[]>()
  for (const [ti, t] of board.tracks.entries()) {
    const li = layers.indexOf(t.layer)
    if (li < 0) continue
    const pts = t.m ? arcPoints(t.a, t.m, t.b, 0.3) : [t.a, t.b]
    if (mains.has(t.net)) { for (let i = 1; i < pts.length; i++) segments.push({ layer: t.layer, a: pts[i - 1], b: pts[i], w: t.w, net: t.net, status: 'mains' }); continue }
    if (ref.has(t.net) || !t.net) continue
    const e = netOf(t.net), rn = run.get(t.net) ?? { under: layers.map(() => 0), len: layers.map(() => 0) }
    run.set(t.net, rn)
    const mine: Probe[] = []; probes.set(ti, mine)
    for (let s = 1; s < pts.length; s++) {
      const a = pts[s - 1], b = pts[s], len = Math.hypot(b.x - a.x, b.y - a.y)
      if (len < 1e-6) continue
      const m = Math.max(1, Math.ceil(len / step)), ds = len / m
      let runStart = a, runStatus: RefStatus | null = null
      for (let k = 0; k < m; k++) {
        const tt = (k + 0.5) / m, x = a.x + (b.x - a.x) * tt, y = a.y + (b.y - a.y) * tt
        const ci = Math.min(nx - 1, Math.max(0, Math.floor((x - ox) / dx))), cj = Math.min(ny - 1, Math.max(0, Math.floor((y - oy) / dx)))
        const c = cj * nx + ci
        // bester Rückweg: Lage mit dem kleinsten Abstand aus Lagenabstand und seitlichem Versatz
        let best = Infinity, bestSide = Infinity, beside = Infinity, under = false, r = -1
        for (let l = 0; l < L; l++) {
          const side = dist[l][c] * dx, h = Math.abs(z[l] - z[li])
          if (l === li && side < t.w / 2 + 0.05) continue
          const dd = Math.hypot(h, side)
          if (dd < best) best = dd
          if (l === li) { beside = side - t.w / 2; continue }
          if (side < bestSide) bestSide = side
          if (side <= NEAR) { if (Math.abs(l - li) === 1) under = true; if (r < 0 || h < Math.abs(z[r] - z[li])) r = l }
        }
        if (!Number.isFinite(best)) best = Math.sqrt(boardArea) / 2
        const status: RefStatus = !hasRef ? 'none' : bestSide <= NEAR || beside <= NEAR ? 'ok' : bestSide <= 4 || beside <= 4 ? 'far' : 'none'
        e.length += ds; e.loopArea += ds * best; e.loopIdeal += ds * Math.min(IDEAL_H, best); rn.len[li] += ds
        if (under) rn.under[li] += ds
        if (status !== 'ok') e.unref += ds
        // Schlitze: Bezugskupfer endet unter der Bahn und beginnt danach wieder. Den Strom führt nur weiter, was selbst nächster Nachbar der Bahn ist: Masse daneben,
        // nicht weiter weg als die Bezugslage, oder die Lage auf der anderen Seite der Bahn (bis zum doppelten Abstand, dort fließt mindestens ein Drittel). Was hinter der Bezugslage liegt, prüft overOther
        const h = r < 0 ? 0 : Math.abs(z[r] - z[li]), over = r < 0 ? -1 : 2 * li - r
        const full = r >= 0 && refCu[r][c] === 1, saved = beside <= Math.min(NEAR, h + dx / 2) || Math.abs(r - li) === 1 && over >= 0 && over < L && refCu[over][c] === 1 && Math.abs(z[over] - z[li]) <= 2 * h
        mine.push({ r, c, ds, p: { x, y }, full, saved })
        if (status !== runStatus) {
          const p = { x: a.x + (b.x - a.x) * k / m, y: a.y + (b.y - a.y) * k / m }
          if (runStatus) segments.push({ layer: t.layer, a: runStart, b: p, w: t.w, net: t.net, status: runStatus })
          runStart = p; runStatus = status
        }
      }
      if (runStatus) segments.push({ layer: t.layer, a: runStart, b, w: t.w, net: t.net, status: runStatus })
    }
  }
  // Ein Schlitz darf an einem Knick beginnen oder enden: Bahnstücke, die Ende an Ende liegen, zählen als ein Zug
  for (const chain of trackChains(board, i => (probes.get(i)?.length ?? 0) > 0)) {
    const t = board.tracks[chain[0].i], li = layers.indexOf(t.layer)
    let open: { r: number; from: Probe; len: number; at: Vec2[] } | undefined, last: Probe | undefined
    for (const { i, back } of chain) for (const q of back ? probes.get(i)!.slice().reverse() : probes.get(i)!) {
      // Über einem breiten Spalt ist eine entferntere Lage die nächste Fläche: Der Rückstrom muss trotzdem hinüber und wieder zurück
      if (open && !q.saved && q.r >= 0 && Math.abs(z[q.r] - z[li]) > Math.abs(z[open.r] - z[li])) { open.len += q.ds; open.at.push(q.p) }
      else if (q.full) {
        if (open && open.r === q.r) { const a = open.at[(open.at.length - 1) >> 1], b = open.at[open.at.length >> 1]; slotEnd(t, li, q.r, open.from, q, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, open.len) }
        else if (!open && last && last.r === q.r && !q.saved && parted(q.r, last.c, q.c)) slotEnd(t, li, q.r, last, q, { x: (last.p.x + q.p.x) / 2, y: (last.p.y + q.p.y) / 2 }, Math.min(q.ds, dx))
        open = undefined; last = q
      } else if (q.r < 0 || q.saved) { open = undefined; last = undefined }
      else if (!open && last && last.r === q.r) open = { r: q.r, from: last, len: q.ds, at: [q.p] }
      else if (open) { open.len += q.ds; open.at.push(q.p) }
    }
  }
  // Lagenwechsel: Liegt die neue Bahnlage an einer anderen Fläche, muss auch der Rückstrom hinüber, über ein Via gleichen Netzes oder einen Kondensator
  const returnVias: ReturnVia[] = []; let returnChecked = 0
  // Auch am Durchsteckpad kann eine Bahn die Lage wechseln
  const joints = [...board.vias.map(v => ({ net: v.net, at: v.at, r: v.d / 2, on: (l: string) => viaOn(v, l, board) })), ...board.footprints.flatMap(f => f.pads.filter(p => p.type === 'thru').map(p => ({ net: p.net, at: p.at, r: Math.max(p.size.x, p.size.y) / 2, on: () => true })))]
  /** Berührt die Bahn das Via, auch mitten auf ihrer Länge (Abzweig)? */
  const meets = (t: Board['tracks'][number], v: { at: Vec2; r: number }) => { const p = t.m ? arcPoints(t.a, t.m, t.b, 0.3) : [t.a, t.b]; return p.some((q, i) => i > 0 && distToSegment(v.at, p[i - 1], q) <= v.r) }
  for (const v of joints) {
    if (!quick.has(v.net) || ref.has(v.net) || mains.has(v.net)) continue
    const on = new Map<number, { p: Vec2; beside: Set<number>; own: number }>()   // Bezugslage → Stelle unter der Bahn, dazu Flächen dicht neben der Bahn auf ihrer eigenen Lage
    for (const [ti, l] of probes) {
      const t = board.tracks[ti]; if (t.net !== v.net || !v.on(t.layer) || !meets(t, v)) continue
      // Von der Durchkontaktierung weg gesehen. In der Aussparung um sie herum ist schon die nächste Fläche dahinter zu sehen: Bis ANTI_PAD zählt die nächstgelegene Lage
      const seen = l.filter(x => x.full).map(x => ({ x, d: D(x.p, v.at) })).sort((x, y) => x.d - y.d), far = (r: number) => Math.abs(z[r] - z[layers.indexOf(t.layer)])
      const q = seen.filter(x => x.d <= v.r + ANTI_PAD).reduce<typeof seen[number] | undefined>((m, x) => !m || far(x.x.r) < far(m.x.r) - 1e-9 ? x : m, undefined)?.x ?? seen[0]?.x; if (q && !on.has(q.r)) on.set(q.r, { p: q.p, beside: new Set(q.saved ? refZones[layers.indexOf(t.layer)].map(o => o.net) : []), own: layers.indexOf(t.layer) })
    }
    const l = [...on]; if (l.length < 2) continue
    returnChecked++
    let worst: ReturnVia | undefined
    for (let i = 1; i < l.length; i++) {
      const [ra, A] = l[i - 1], [rb, B] = l[i], na = netAt(ra, A.p), nb = netAt(rb, B.p); if (na === undefined || nb === undefined) continue
      // Die neue Bahn liegt in derselben Fläche, die vorher unter oder über ihr war: Der Rückstrom bleibt, wo er ist
      if (ra === B.own && B.beside.has(na) || rb === A.own && A.beside.has(nb)) continue
      // Netze, die den Rückstrom auf beiden Seiten führen: die Fläche darunter oder die neben der Bahn
      const both = [...new Set([na, ...A.beside])].filter(n => n === nb || B.beside.has(n))
      const near = Math.min(Infinity, ...both.flatMap(n => [...board.vias.filter(x => x.net === n && viaOn(x, layers[ra], board) && viaOn(x, layers[rb], board)).map(x => D(x.at, v.at)), ...board.footprints.flatMap(f => f.pads.filter(q => q.net === n && q.type === 'thru').map(q => D(q.at, v.at)))]),
        ...(na === nb ? [] : caps.filter(c => c.n.includes(na) && c.n.includes(nb)).map(c => D(c.at, v.at))))
      if (near > RETURN_VIA && (!worst || near > (worst.near ?? Infinity))) worst = { net: v.net, at: v.at, refs: [layers[ra], layers[rb]], planes: [na, nb], ...(Number.isFinite(near) ? { near } : {}) }
    }
    if (worst) returnVias.push(worst)
  }
  // Antennenspulen und -strahler sollen keine Masse unter sich haben: nicht mitzählen, aber nennen. Eine Speiseleitung über Masse bleibt drin
  const aerial = [...perNet.values()].filter(e => /(^|[^A-Z])(ANT|ANTENNA|ANTENNE|NFC|RFID|COIL|SPULE)(?![A-Z])/.test(netLeaf(e.name)) && e.unref > e.length / 2)
  for (const e of aerial) perNet.delete(e.net)
  if (aerial.length) findings.push({ severity: 'info', category: 'EMV', title: `Antenne nicht bewertet: ${aerial.map(e => e.name).join(', ')}`, detail: 'Am Netznamen als Antenne erkannt und überwiegend ohne Fläche darunter – so soll es dort sein. Diese Netze zählen bei Bezugsfläche und Schleifen nicht mit; Anpassung und Leitungsimpedanz sind nicht geprüft.' })
  // Lagenwechsel: nur Lagen der Hülse (Sacklöcher und verdeckte Vias reichen nicht durch), auf denen das Netz sie auch berührt
  const touch = new Map<string, Set<string>>(), at = (n: number, p: Vec2) => `${n}|${Math.round(p.x * 50)}|${Math.round(p.y * 50)}`
  for (const t of board.tracks) for (const p of [t.a, t.b]) { const k = at(t.net, p); if (!touch.has(k)) touch.set(k, new Set()); touch.get(k)!.add(t.layer) }
  const ofNet = new Map<number, Board['tracks']>(); for (const t of board.tracks) { const l = ofNet.get(t.net); if (l) l.push(t); else ofNet.set(t.net, [t]) }
  for (const v of board.vias) { const e = perNet.get(v.net); if (e && viaLayers(v, layers).filter(l => touch.get(at(v.net, v.at))?.has(l) || ofNet.get(v.net)?.some(t => t.layer === l && meets(t, { at: v.at, r: v.d / 2 })) || board.zones.some(q => q.net === v.net && q.layer === l && !q.tear)).length > 1) e.layerChanges++ }
  // Unterbrechungen: zusammenhängende Stücke ohne Bezug, die zusammen mindestens 2 mm lang sind
  const gapList = joinGaps(segments.filter(s => perNet.has(s.net) && (s.status === 'far' || s.status === 'none'))).filter(g => g.length >= 2)
  for (const g of gapList) perNet.get(g.net)!.gaps++
  const sampled = layers.map((_, i) => [...perNet.keys()].reduce((q, n) => q + run.get(n)!.len[i], 0))
  layerInfo.forEach((l, i) => { if (sampled[i] > 0) l.refShare = [...perNet.keys()].reduce((q, n) => q + run.get(n)!.under[i], 0) / sampled[i] })
  const nets = [...perNet.values()].sort((a, b) => b.loopArea - a.loopArea)
  const totalLength = nets.reduce((s, e) => s + e.length, 0), unrefLength = nets.reduce((s, e) => s + e.unref, 0)
  const gaps = nets.reduce((s, e) => s + e.gaps, 0)
  const loopArea = nets.reduce((s, e) => s + e.loopArea, 0), loopIdeal = nets.reduce((s, e) => s + e.loopIdeal, 0)
  onProgress?.(0.7)

  // ---------- Abblockkondensatoren ----------
  const dec = analyzeDecaps(board, ret, n => mains.has(n)), decaps: DecapInfo[] = dec.decaps
  findings.push(...dec.findings)

  // ---------- Netzspannung ↔ Kleinspannung ----------
  let mainsInfo: MainsInfo | undefined
  if (mains.size) {
    const ovc: Ovc = rulesOf(board).mainsOvc === 3 ? 3 : 2, lim = mainsLimits(ovc), c = mainsClosest(board, mainsMap)
    const nets = [...mains.keys()].map(n => board.nets[n])
    if (c) {
      const other = board.nets[c.other] || 'unverbundenes Kupfer', level = c.gap < lim.creepBasic ? 'error' : c.gap < lim.creepReinforced ? 'warn' : 'ok'
      mainsInfo = { nets, minClearance: c.gap, a: c.a, b: c.b, layer: c.layer, other, level }
      const where = `auf ${c.layer} bei x = ${f1(c.a.x)} / y = ${f1(c.a.y)} mm, zum Netz ${other} (Netzspannung erkannt an: ${[...new Set([...mainsMap.hot.values()].map(h => h.why))].slice(0, 3).join(', ')})`
      const source = `Kriechstrecke nach IEC 60664-1 für 250 V, Verschmutzungsgrad 2, FR4${ovc === 3 ? ', Überspannungskategorie III' : ''}`
      if (level === 'error') findings.push({ severity: 'error', category: 'Sicherheit', title: `Netzspannung nur ${f1(c.gap)} mm von Kleinspannung entfernt`, detail: `Engste Stelle ${where}. Nötig sind mindestens ${f1(lim.creepBasic)} mm (Basisisolierung), bei berührbarer Kleinspannung ${f1(lim.creepReinforced)} mm (verstärkte Isolierung). ${source}. Abstand vergrößern oder Frässchlitz ab 1 mm Breite vorsehen; die Regelprüfung rechnet den Weg um den Schlitz.`, at: c.a })
      else if (level === 'warn') findings.push({ severity: 'warn', category: 'Sicherheit', title: `Netzspannung ${f1(c.gap)} mm von Kleinspannung entfernt`, detail: `Engste Stelle ${where}. Reicht für Basisisolierung (${f1(lim.creepBasic)} mm); ist die Kleinspannungsseite berührbar (USB, Stecker, Taster), sind ${f1(lim.creepReinforced)} mm nötig (verstärkte Isolierung). ${source}.`, at: c.a })
      else findings.push({ severity: 'ok', category: 'Sicherheit', title: `Abstand Netzspannung ↔ Kleinspannung ${f1(c.gap)} mm`, detail: `Engste Stelle ${where}. Reicht auch für verstärkte Isolierung (${f1(lim.creepReinforced)} mm). ${source}.`, at: c.a })
    } else findings.push({ severity: 'ok', category: 'Sicherheit', title: 'Kein Kleinspannungskupfer in der Nähe der Netzspannung', detail: `Geprüft: Kupfer aller anderen Netze im Umkreis von 12 mm um ${nets.slice(0, 5).join(', ')}, je Lage. Grenze ${f1(lim.creepReinforced)} mm (verstärkte Isolierung, IEC 60664-1, 250 V, Verschmutzungsgrad 2). Nicht geprüft: Abstand zu Gehäuse, Schrauben und Bauteilkörpern.` })
    for (const l of mainsMap.live) findings.push({ severity: 'warn', category: 'Sicherheit', title: `${board.nets[l.net]} ist nicht vom Stromnetz getrennt`, detail: `${l.ref} verbindet ${board.nets[l.net]} mit ${board.nets[l.from]}. Alles, was daran hängt, führt gefährliche Spannung gegen Erde und darf nicht berührbar sein.`, refs: [l.ref] })
  } else if (mainsMap.unclear.length) findings.push({ severity: 'warn', category: 'Sicherheit', title: 'Netzspannung unklar', detail: unclearText(board, mainsMap.unclear) })
  onProgress?.(0.9)

  // ---------- Bewertung ----------
  const unrefShare = totalLength > 0 ? unrefLength / totalLength : 0
  const factor = loopIdeal > 0 ? loopArea / loopIdeal : 1
  const fast = board.footprints.some(f => /STM32|ESP|ATMEGA|RP2040|NRF|USB|WROOM|SUPERMINI|DEVKIT|LM2596|MP1584|K78/i.test(f.value + ' ' + f.lib))
  const st = stackupOf(board), assumed = st.assumed && L > 1 ? ` Der Lagenaufbau ist nicht angegeben, gerechnet mit „${st.name}" (${st.note ?? 'geschätzt'}).` : ''
  const supplyLen = nets.reduce((s, e) => s + (e.supply ? e.length : 0), 0), supplyUnref = nets.reduce((s, e) => s + (e.supply ? e.unref : 0), 0)
  const checked = `Geprüft: Masse- oder große Versorgungsfläche auf einer anderen Lage höchstens ${f1(NEAR, 0)} mm neben der Bahnmitte oder Massekupfer auf derselben Lage höchstens ${f1(NEAR, 0)} mm neben der Bahnkante.`
  const guess = 'Die Grenzen 8, 25 und 50 % sind geschätzt, eine Norm dafür gibt es nicht.'
  const many = (names: string[]) => { const c = new Map<string, number>(); for (const n of names) c.set(n, (c.get(n) ?? 0) + 1); return [...c].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([n, k]) => k > 1 ? `${n} (${k})` : n).join(', ') }
  if (totalLength <= 0) findings.push({ severity: 'info', category: 'EMV', title: 'Keine Signalbahnen – Rückweg und Schleifen nicht geprüft', detail: 'Es gibt keine Leiterbahnen außer Masse, Flächennetzen und Netzspannung. Nach dem Verlegen neu analysieren.' })
  else {
    if (!hasPlane) findings.push({ severity: fast || !hasRef ? 'error' : 'warn', category: 'EMV', title: 'Keine Massefläche vorhanden', detail: 'Geprüft: Kupferflächen aller Lagen auf Masse- und große Versorgungsnetze. Jeder Signalstrom sucht sich seinen Rückweg über Leiterbahnen – große Schleifen, hohe Abstrahlung und Störempfindlichkeit. Mindestens eine Seite als durchgehende Massefläche gießen.' })
    const amount = `${f1(unrefLength, 0)} von ${f1(totalLength, 0)} mm${supplyLen > 0 ? ` (davon Versorgungsleitungen ${f1(supplyUnref, 0)} von ${f1(supplyLen, 0)} mm)` : ''}`
    if (unrefShare > 0.08) findings.push({ severity: unrefShare > 0.5 ? 'error' : 'warn', category: 'EMV', title: `${Math.round(unrefShare * 100)} % der Bahnlänge ohne Bezugsfläche`, detail: `${amount} haben kein Massekupfer in der Nähe, der Rückstrom muss einen Umweg nehmen. Im Bild rot bzw. orange markiert. ${checked} ${guess}`, at: gapList[0]?.at })
    else findings.push({ severity: 'ok', category: 'EMV', title: 'Bahnen laufen fast durchgehend an einer Bezugsfläche', detail: `Nur ${amount} ohne Bezug. ${checked} Schmale Schlitze stehen in einem eigenen Befund. Nicht geprüft: ob große Versorgungsflächen mit Kondensatoren gut an Masse liegen. ${guess}` })
    if (gapList.length) findings.push({ severity: gaps > 6 ? 'warn' : 'info', category: 'EMV', title: `${gaps} Stelle(n), an denen eine Bahn die Bezugsfläche verlässt`, detail: `Gezählt ab 2 mm zusammenhängender Länge ohne Bezug, die längste ist ${f1(gapList[0].length)} mm (${board.nets[gapList[0].net]} auf ${gapList[0].layer} bei x = ${f1(gapList[0].at.x)} / y = ${f1(gapList[0].at.y)} mm). Betroffen vor allem: ${many(gapList.map(g => board.nets[g.net]))}. Grenze 2 mm geschätzt.`, at: gapList[0].at })
    const jumps = returnVias.filter(q => perNet.has(q.net))
    if (jumps.length) { const q = jumps[0]; findings.push({ severity: 'warn', category: 'EMV', title: `Schnelle Signale: ${jumps.length === 1 ? '1 Lagenwechsel' : `${jumps.length} Lagenwechsel`} ohne nahen Weg für den Rückstrom`, detail: `Mit der Lage wechselt dort auch die Bezugsfläche, der Rückstrom findet aber keinen kurzen Weg hinüber. Beispiel: ${board.nets[q.net]} bei x = ${f1(q.at.x)} / y = ${f1(q.at.y)} mm, von ${q.refs[0]} (${board.nets[q.planes[0]]}) nach ${q.refs[1]} (${board.nets[q.planes[1]]}), ${q.near === undefined ? 'keine Verbindung vorhanden' : `die nächste Verbindung ist ${f1(q.near)} mm entfernt`}. Betroffen: ${many(jumps.map(x => board.nets[x.net]))}. Abhilfe: ${jumps.some(x => x.planes[0] === x.planes[1]) ? 'ein Via im Netz der Flächen direkt neben das Signal-Via setzen' : ''}${jumps.some(x => x.planes[0] === x.planes[1]) && jumps.some(x => x.planes[0] !== x.planes[1]) ? '; ' : ''}${jumps.some(x => x.planes[0] !== x.planes[1]) ? 'zwischen zwei verschiedenen Flächen einen Kondensator daneben setzen oder die Lage nicht wechseln' : ''}. Grenze ${RETURN_VIA} mm (Richtwert).`, at: q.at }) }
    // Schnelle Signale sind eine Warnung wert, langsame ein Hinweis: Ihr Strom hat kaum Anteile, die der Umweg stört
    for (const rapid of [true, false]) {
      const list = slots.filter(q => !!q.fast === rapid && perNet.has(q.net)); if (!list.length) continue
      const s = list.find(q => q.detour === undefined) ?? list.reduce((a, b) => b.detour! > a.detour! ? b : a), split = list.find(q => q.split)
      findings.push({ severity: rapid || fast && list.length > 6 ? 'warn' : 'info', category: 'EMV', title: `${rapid ? 'Schnelle Signale: ' : ''}${list.length === 1 ? '1 Kreuzung' : `${list.length} Kreuzungen`} mit einem Schlitz in der Bezugsfläche`, detail: `Der Rückstrom läuft dort mehr als ${SLOT_DETOUR} mm außen herum. Beispiel: ${board.nets[s.net]} auf ${s.layer} kreuzt einen ${f1(s.width)} mm breiten Schlitz in ${s.ref} bei x = ${f1(s.at.x)} / y = ${f1(s.at.y)} mm.${split ? ` Getrennte Flächen: ${board.nets[split.split![0]]} und ${board.nets[split.split![1]]}.` : ''} Betroffen vor allem: ${many(list.map(q => board.nets[q.net]))}. Abhilfe: Bahn über einer durchgehenden Fläche führen, die Fläche mit Brücken schließen oder ${split ? 'einen Kondensator zwischen beiden Flächen' : 'auf beiden Seiten ein Masse-Via'} neben die Kreuzung setzen. Geprüft auf der nächsten Bezugslage, dort fließt der Rückstrom; eine Lage dahinter hilft nur mit Via oder Kondensator auf beiden Seiten. Grenze ${SLOT_DETOUR} mm Umweg geschätzt; schnell oder langsam nach dem Netznamen.${slotRuns > SLOT_MAX ? ` Nur die ersten ${SLOT_MAX} Lücken wurden verfolgt, der Rest ist nicht geprüft.` : ''}`, at: s.at })
    }
  }
  for (const e of nets.slice(0, 3)) if (e.loopArea > 150 && e.loopArea > e.loopIdeal * 8) findings.push({ severity: 'warn', category: 'EMV', title: `Netz ${e.name}: große Stromschleife (${f1(e.loopArea, 0)} mm²)`, detail: `Gerechnet: Bahnlänge mal Abstand zum nächsten Massekupfer, über ${f1(e.length, 0)} mm aufsummiert, davon ${f1(e.unref, 0)} mm ohne Bezugsfläche. Mit durchgehender Masse ${f1(IDEAL_H)} mm darunter wären es ${f1(e.loopIdeal, 0)} mm². Gemeldet ab 150 mm² und dem Achtfachen davon (geschätzt).${assumed}` })
  const loose = board.zones.filter(q => !q.filled && !q.tear).length
  if (loose) findings.push({ severity: 'info', category: 'EMV', title: loose === 1 ? '1 Kupferfläche ist nicht gefüllt' : `${loose} Kupferflächen sind nicht gefüllt`, detail: 'Gerechnet wurde mit ihrem Umriss. Freistellungen um Bahnen und Pads fehlen darin, der Rückweg wirkt besser als er ist. Flächen füllen und neu analysieren.' })

  let stackVerdict: EmcResult['stackVerdict']
  const best = Math.max(0, ...layerInfo.map(l => l.refCoverage!)), pc = (v: number) => Math.round(v * 100)
  if (totalLength <= 0) stackVerdict = { level: 'warn', title: 'Lagenaufbau nicht beurteilt', text: 'Ohne Signalbahnen gibt es nichts zu beurteilen.' }
  else if (L <= 2) {
    const cu = `Größte Masse- oder Versorgungsfläche: ${pc(best)} % der Platine`, now = L === 1 ? 'Eine Lage' : 'Zwei Lagen'
    if (!hasPlane || best < 0.3) stackVerdict = { level: 'error', title: 'Massefläche fehlt', text: `${cu} (Grenze 30 %, geschätzt). Erst eine Seite als Massefläche gießen – das bringt mehr als jede zusätzliche Lage.` }
    else if (unrefShare > 0.15 || gaps > 6) stackVerdict = { level: 'warn', title: fast && unrefShare > 0.15 ? `${now} ${L === 1 ? 'ist' : 'sind'} hier knapp – ${L === 1 ? 'zwei' : 'vier'} Lagen empfehlenswert` : `${now} ${L === 1 ? 'reicht' : 'reichen'}, die Massefläche hat aber Lücken`, text: `${cu}, aber ${pc(unrefShare)} % der Bahnlänge haben keinen Bezug. Mit einer durchgehenden Masselage direkt unter den Bahnen (4 Lagen, ${f1(IDEAL_H)} mm Abstand) sinkt die Schleifenfläche rechnerisch von ${f1(loopArea, 0)} auf ${f1(loopIdeal, 0)} mm² – Faktor ${f1(factor, 1)}.${fast ? ' Auf der Platine sitzen schnelle Bausteine (Controller, Funk, Schaltregler oder USB), bei denen sich das lohnt.' : ' Ohne schnelle Signale genügt es meist, die Schlitze in der Massefläche zu schließen.'}` }
    else stackVerdict = { level: 'ok', title: `${now} ${L === 1 ? 'ist' : 'sind'} in Ordnung`, text: `${cu}; ${pc(1 - unrefShare)} % der Bahnlänge haben Bezugskupfer in der Nähe.${slots.length ? slots.length === 1 ? ' 1 Kreuzung mit einem Schlitz steht bei den Befunden.' : ` ${slots.length} Kreuzungen mit Schlitzen stehen bei den Befunden.` : ''} Vier Lagen würden die Schleifenfläche rechnerisch weiter senken (Faktor ${f1(factor, 1)}) – nötig ist das erst bei schnellen Schnittstellen oder wenn eine Messung Probleme zeigt.` }
  } else {
    // je Lage gemessen statt nach der Rolle geschätzt; kurze Reste unter 2 % der Bahnlänge zählen nicht
    const poor = layerInfo.filter((l, i) => sampled[i] > 0.02 * totalLength && l.refShare! < 0.75)
    const list = layerInfo.filter(l => l.refShare !== undefined).map(l => `${l.name} ${pc(l.refShare!)} %`).join(', ')
    const how = `Geprüft: Anteil der Bahnlänge mit Masse- oder großer Versorgungsfläche auf der Nachbarlage: ${list}. Grenze 75 %, geschätzt.${assumed}`
    if (poor.length) stackVerdict = { level: 'warn', title: 'Signallage ohne durchgehende Fläche auf der Nachbarlage', text: `${poor.map(l => l.name).join(', ')} ${poor.length > 1 ? 'haben' : 'hat'} auf der Nachbarlage zu wenig Bezugsfläche. Lagenfolge so wählen, dass jede Signallage an einer durchgehenden Fläche liegt (z. B. Signal – Masse – Versorgung – Signal). ${how}` }
    else stackVerdict = { level: unrefShare > 0.15 ? 'warn' : 'ok', title: unrefShare > 0.15 ? 'Lagenfolge passt, die Flächen haben aber Lücken' : 'Lagenaufbau ist in Ordnung', text: `Jede Signallage liegt an einer Bezugsfläche. Schleifenfläche ${f1(loopArea, 0)} mm², mit Masse ${f1(IDEAL_H)} mm unter jeder Bahn ${f1(loopIdeal, 0)} mm². ${how}` }
  }
  const basis: Basis = {
    method: `Geometrie auf einem Raster von ${f1(dx, 2)} mm: Schleifenfläche = Bahnlänge × Abstand der Bahnmitte zum nächsten Masse- oder großen Versorgungskupfer`,
    inputs: [
      { name: 'Rückleiter', value: returnNets.join(', '), trust: ret.size ? 'gerechnet' : 'fehlt', source: 'Netznamen, sonst größte Kupferfläche' },
      { name: 'Versorgungsflächen als Bezug', value: [...ref].filter(n => !ret.has(n)).map(n => board.nets[n]).join(', ') || 'keine', trust: 'gerechnet', source: 'Fläche über 15 % der Platine (geschätzt)' },
      { name: 'Lagenaufbau', value: st.name, trust: st.assumed ? 'geschaetzt' : 'platine', source: st.note, ...(st.assumed && L > 1 ? { ask: 'Welcher Lagenaufbau wird bestellt?' } : {}) },
    ],
    limits: [
      'keine Feldsimulation und keine Messung: Kabel, Gehäuse und Gleichtaktströme fehlen',
      'Lagenwechsel ohne Masse-Via daneben werden nicht gemeldet',
      'Schlitze werden je Leiterbahnstück gesucht; einer genau unter einem Knick kann fehlen',
      'Netzspannung wird nur an Netznamen und typischen Bauteilen erkannt' + (mains.size ? '' : ' – auf dieser Platine keine gefunden'),
      'Masseflächen gelten als verbunden, auch wenn eine Insel nur über eine dünne Stelle hängt',
    ],
  }

  // ---------- Schaltschleifen der Schaltregler ----------
  let hotLoops: HotLoop[] = []
  try { const hl = analyzeHotLoops(board); hotLoops = hl.loops; findings.push(...hl.findings) }
  catch (e) { findings.push({ severity: 'info', category: 'EMV', title: 'Schaltschleifen nicht geprüft', detail: `Die Schleifenprüfung der Schaltregler ist fehlgeschlagen: ${(e as Error).message}` }) }
  onProgress?.(1)
  const order = { error: 0, warn: 1, info: 2, ok: 3 }
  findings.sort((a, b) => order[a.severity] - order[b.severity])
  return { dx, ox, oy, nx, ny, returnNets, segments, nets, totalLength, unrefLength, gaps, loopArea, loopIdeal, layers: layerInfo, stackVerdict, decaps, decapSkipped: dec.skipped, gapList, slots, returnVias, returnChecked, mains: mainsInfo, hotLoops, findings, basis, ms: Date.now() - t0 }
}

/** Zusammenhängende Stücke eines Netzes (gemeinsame Endpunkte, auch über ein Via) zu je einer Stelle zusammenfassen */
function joinGaps(segs: EmcSegment[]): RefGap[] {
  const up = segs.map((_, i) => i), root = (i: number): number => { while (up[i] !== i) i = up[i] = up[up[i]]; return i }, seen = new Map<string, number>()
  const len = (s: EmcSegment) => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y)
  segs.forEach((s, i) => { for (const p of [s.a, s.b]) { const k = `${s.net}|${Math.round(p.x * 50)}|${Math.round(p.y * 50)}`, o = seen.get(k); if (o === undefined) seen.set(k, i); else up[root(i)] = root(o) } })
  const sum = new Map<number, { length: number; big: EmcSegment }>()
  segs.forEach((s, i) => { const k = root(i), o = sum.get(k); if (!o) sum.set(k, { length: len(s), big: s }); else { o.length += len(s); if (len(s) > len(o.big)) o.big = s } })
  return [...sum.values()].map(({ length, big: b }) => ({ net: b.net, layer: b.layer, at: { x: (b.a.x + b.b.x) / 2, y: (b.a.y + b.b.y) / 2 }, length })).sort((a, b) => b.length - a.length)
}

/** Kürzeste Wege im Kupfer einer Lage von den Startzellen (mit Vorlauf d) zu jeder Zielzelle, in Zellen; undefined = länger als max */
function floodSearch(nx: number, ny: number) {
  const mark = new Int32Array(nx * ny), g = new Float32Array(nx * ny)
  let run = 0
  return (cu: Uint8Array, from: [cell: number, d: number][], to: number[], max: number): (number | undefined)[] => {
    run++
    // Kübel je halbe Zelle statt Heap: die Schrittweiten sind 1 und 1,414
    const buckets: number[][] = [], open = new Set(to), got = new Map<number, number>()
    for (const [c, d] of from) if (d <= max && !(mark[c] === run && g[c] <= d)) { mark[c] = run; g[c] = d; (buckets[Math.floor(d * 2)] ??= []).push(c) }
    for (let b = 0; b < buckets.length; b++) for (const c of buckets[b] ?? []) {
      const d = g[c]; if (Math.floor(d * 2) !== b) continue
      if (open.delete(c)) { got.set(c, d); if (!open.size) return to.map(t => got.get(t)) }
      const x = c % nx, y = (c - x) / nx
      for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) {
        if (!u && !v || x + u < 0 || x + u >= nx || y + v < 0 || y + v >= ny) continue
        const q = c + v * nx + u; if (!cu[q] || u && v && (!cu[c + u] || !cu[c + v * nx])) continue
        const e = d + (u && v ? Math.SQRT2 : 1)
        if (e > max || mark[q] === run && g[q] <= e) continue
        mark[q] = run; g[q] = e; (buckets[Math.floor(e * 2)] ??= []).push(q)
      }
    }
    return to.map(t => got.get(t))
  }
}

/**
 * Überschlag der Abstrahlung einer Stromschleife (Gegentakt) in 3 m Abstand: kleine Schleife im Freiraum, E = 1,316·10⁻¹⁴·f²·A·I/r,
 * verdoppelt durch die Bodenreflexion (Ott, „Electromagnetic Compatibility Engineering", Kapitel 12). Trapezförmiger Strom, Spitze currentA.
 * Der Messempfänger zeigt den Effektivwert eines Sinus an (CISPR 16-1-1), deshalb wird mit dem Effektivwert der Oberwelle gerechnet.
 * lengthMm = Länge der Schleife (Bahnlänge), damit die Gültigkeitsgrenze der Formel bekannt ist.
 */
export interface EmissionEstimate {
  worstFreq: number; worstLevel: number; limit: number; margin: number; maxArea: number
  /** Bis zu dieser Frequenz ist die Schleife klein gegen die Wellenlänge (Umfang unter λ/4); darüber ist der Wert nur eine Größenordnung */
  validTo: number
  valid: boolean
  basis: Basis
}
export function estimateEmission(areaMm2: number, freqHz: number, currentA: number, riseNs: number, duty = 0.5, lengthMm?: number): EmissionEstimate | undefined {
  if (!(areaMm2 > 0 && freqHz > 0 && currentA > 0)) return undefined
  const A = areaMm2 * 1e-6, r = 3, tr = Math.max(0.1, riseNs) * 1e-9
  let worst = -Infinity, wf = 0, wl = 40
  for (let n = Math.max(1, Math.ceil(30e6 / freqHz)); n * freqHz <= 1e9; n++) {
    const f = n * freqHz
    // Einhüllende der Oberwellen (Spitzenwert): flach, ab 1/(π·τ) mit 20 dB und ab 1/(π·tr) mit 40 dB je Dekade fallend; die Grundwelle selbst genau
    const In = 2 * currentA * duty * (n === 1 ? Math.abs(Math.sin(Math.PI * duty)) / (Math.PI * duty) : Math.min(1, 1 / (Math.PI * n * duty))) * Math.min(1, 1 / (Math.PI * f * tr))
    const E = 2.632e-14 * f * f * A * In / Math.SQRT2 / r // V/m
    const level = 20 * Math.log10(E / 1e-6)
    const limit = f < 230e6 ? 40 : 47 // CISPR 32 Klasse B, 3 m
    if (level - limit > worst) { worst = level - limit; wf = f; wl = limit }
    if (f > 300e6 && 1 / (Math.PI * f * tr) < 1 && n * duty > 1) break // ab hier bleibt der Pegel gleich, die Grenze auch
  }
  if (!Number.isFinite(worst)) return undefined
  // Umfang: aus der Bahnlänge (hin und zurück), sonst der kleinste zu dieser Fläche mögliche (Kreis)
  const U = lengthMm ? 2 * lengthMm * 1e-3 : 2 * Math.sqrt(Math.PI * A), validTo = 299792458 / (4 * U)
  return {
    worstFreq: wf, worstLevel: worst + wl, limit: wl, margin: -worst, maxArea: areaMm2 / Math.pow(10, worst / 20), validTo, valid: wf <= validTo,
    basis: {
      method: 'Kleine Stromschleife mit trapezförmigem Strom, 3 m Abstand, Bodenreflexion voll in Phase (Ott, „Electromagnetic Compatibility Engineering", Kapitel 12)',
      inputs: [{ name: 'Grenzwert', value: `${wl} dBµV/m`, trust: 'norm', source: 'CISPR 32 Klasse B, 3 m, Quasi-Spitzenwert' }],
      limits: ['ohne Kabel, Gehäuse und Gleichtaktströme, die in der Praxis oft überwiegen', 'Gegenrichtung und Abschirmung durch eine Massefläche sind nicht berücksichtigt', `Formel gilt nur, solange die Schleife klein gegen die Wellenlänge ist: hier bis etwa ${f1(validTo / 1e6, 0)} MHz${lengthMm ? '' : ' (aus der Fläche geschätzt, bei langen schmalen Schleifen weniger)'}`],
    },
  }
}
