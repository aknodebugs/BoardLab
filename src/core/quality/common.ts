// Gemeinsames der Kennzahlen (Verlegung und Anordnung): Aufbau eines Messwerts, Netzarten, Paare, kleine Geometrie.
// Eine Kennzahl ohne messbare Stelle hat den Wert null – nie 0, damit „nicht gemessen" nicht wie „in Ordnung" aussieht.
import { netShown } from '../netNames'
import { BoardMemo } from '../memo'
import type { Board, Footprint, Pad, Vec2 } from '../model'
import { arcPoints, padOutline, pointInBigPoly, polyArea } from '../geom'
import { GND_RE, isGround, netLeaf } from '../netNames'
import { suggestPairs } from '../edit/lengths'
import { kindOfPair, noPair, pairKind } from '../edit/pairKinds'
import { rulesOf, type DesignRules, type DiffPair } from '../rules'
import { netCurrents } from '../current/ampacity'
import { supplyNets } from '../emc/decoupling'

/** Eine Schwachstelle: Ort, beteiligte Bauteile, Netz und Messwert an dieser Stelle */
export interface Spot { at: Vec2; refs: string[]; net?: string; layer?: string; value: number; text: string }
export interface Metric {
  label: string; unit: string
  /** null = nicht gemessen (nichts da, woran man messen könnte) */
  value: number | null
  /** Zielbereich – Richtwert aus der Verteilung menschlicher Platinen, keine Norm */
  target: { min?: number; max?: number }
  /** null = nicht gemessen oder ohne Ziel */
  ok: boolean | null
  /** Zahl der Messstellen hinter dem Wert */
  n: number
  /** die schlechtesten Stellen, schlimmste zuerst */
  worst: Spot[]
}
export const SPOTS = 8
export const r2 = (v: number, d = 2) => { const k = 10 ** d; return Math.round(v * k) / k }
export const de = (v: number, d = 1) => v.toLocaleString('de-DE', { maximumFractionDigits: d })
export const clean = (n: string | undefined) => (n ?? '').replace(/^\//, '')
export function metric(label: string, unit: string, value: number, target: Metric['target'], n: number, worst: Spot[] = []): Metric {
  const v = n > 0 && Number.isFinite(value) ? r2(value, 3) : null, has = target.min !== undefined || target.max !== undefined
  return { label, unit, value: v, target, ok: v === null || !has ? null : v >= (target.min ?? -Infinity) - 1e-9 && v <= (target.max ?? Infinity) + 1e-9, n, worst: worst.slice(0, SPOTS) }
}
/** Quantil mit Zwischenwerten; NaN ohne Werte */
export function quantile(v: number[], p: number): number {
  if (!v.length) return NaN
  const s = [...v].sort((a, b) => a - b), i = (s.length - 1) * p, k = Math.floor(i)
  return s[k] + ((s[k + 1] ?? s[k]) - s[k]) * (i - k)
}
export const median = (v: number[]) => quantile(v, 0.5)
export const D = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y)
/** Kürzester Weg mit 0/45/90°-Stücken */
export const octile = (a: Vec2, b: Vec2) => { const x = Math.abs(a.x - b.x), y = Math.abs(a.y - b.y); return Math.max(x, y) + (Math.SQRT2 - 1) * Math.min(x, y) }
/** Kürzeste Summe von 45°-Wegen, die alle Pads eines Netzes verbindet */
export function direct(b: Board, n: number): number {
  const at = b.footprints.flatMap(f => f.pads.filter(p => p.net === n && p.type !== 'np_thru').map(p => p.at)), d = at.map(p => octile(p, at[0])), left = new Set(at.keys()); left.delete(0); let sum = 0
  while (left.size) { const i = [...left].reduce((x, y) => d[y] < d[x] ? y : x); sum += d[i]; left.delete(i); for (const k of left) d[k] = Math.min(d[k], octile(at[k], at[i])) }
  return sum
}
export const mid = (a: Vec2, b: Vec2): Vec2 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
export const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
/** Schneiden sich die Strecken a–b und c–d echt (nicht nur an den Enden)? */
export function crosses(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o = (u: Vec2, v: Vec2, w: Vec2) => (v.x - u.x) * (w.y - u.y) - (v.y - u.y) * (w.x - u.x)
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0
}
export type Box = [number, number, number, number]
export function padBox(p: Pad): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const v of padOutline(p)) { x0 = Math.min(x0, v.x); y0 = Math.min(y0, v.y); x1 = Math.max(x1, v.x); y1 = Math.max(y1, v.y) }
  return [x0, y0, x1, y1]
}
/** Lichter Abstand zweier Rechtecke */
export const boxGap = (a: Box, b: Box) => Math.hypot(Math.max(0, a[0] - b[2], b[0] - a[2]), Math.max(0, a[1] - b[3], b[1] - a[3]))
export const boxesMeet = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]

export interface Seg { a: Vec2; b: Vec2; w: number; layer: string; net: number; len: number }
export interface NetPad { p: Pad; f: Footprint; layers: Set<string>; poly: Vec2[] }
/** Was beide Messungen brauchen – einmal je Platine */
export interface NetInfo {
  /** Masse (am Namen; sonst das Netz mit den meisten Anschlüssen) */
  ground: Set<number>
  /** Netze mit gefüllter Fläche über 15 % der Platine: ihr Strom fließt in der Fläche, Bahnen sind nur Anbindungen */
  plane: Set<number>
  /** Versorgungsnetze ohne Masse */
  rails: Set<number>
  pads: Map<number, NetPad[]>
  area: number
}
const infoCache = new BoardMemo<NetInfo>()
export function netInfo(board: Board): NetInfo {
  const old = infoCache.get(board); if (old) return old
  const area = Math.abs(polyArea(board.outline[0] ?? [])) || Math.max(1, (board.bbox.maxX - board.bbox.minX) * (board.bbox.maxY - board.bbox.minY))
  const pads = new Map<number, NetPad[]>()
  for (const f of board.footprints) for (const p of f.pads) if (p.net > 0 && p.type !== 'np_thru') {
    const e = { p, f, layers: new Set(p.type === 'thru' ? board.copperLayers : p.layers.filter(l => board.copperLayers.includes(l))), poly: padOutline(p) }
    if (!e.layers.size) continue
    const l = pads.get(p.net); if (l) l.push(e); else pads.set(p.net, [e])
  }
  const ground = new Set<number>(); board.nets.forEach((n, i) => { if (i && n && isGround(n)) ground.add(i) })
  if (![...ground].some(n => pads.has(n))) { const g = [...pads].sort((a, b) => b[1].length - a[1].length)[0]; if (g && g[1].length >= 6) ground.add(g[0]) }
  const filled = new Map<number, number>()
  for (const z of board.zones) if (z.filled && z.net > 0 && !z.tear) filled.set(z.net, (filled.get(z.net) ?? 0) + zoneArea(z))
  const plane = new Set([...filled].filter(([, a]) => a > 0.15 * area).map(([n]) => n))
  const out = { ground, plane, rails: supplyNets(board, ground, () => false), pads, area }
  infoCache.set(board, out)
  return out
}
const zoneArea = (z: Board['zones'][number]) => z.polys.reduce((s, p, i) => s + Math.abs(polyArea(p)) - (z.holes?.[i] ?? []).reduce((t, h) => t + Math.abs(polyArea(h)), 0), 0)
export const inZone = (z: Board['zones'][number], p: Vec2) => z.polys.some((q, i) => pointInBigPoly(p.x, p.y, q) && !(z.holes?.[i] ?? []).some(h => pointInBigPoly(p.x, p.y, h)))

/** Bahnstücke je Netz auf Kupferlagen, Bögen in gerade Stücke geteilt */
export function segsByNet(board: Board): Map<number, Seg[]> {
  const out = new Map<number, Seg[]>(), cu = new Set(board.copperLayers)
  for (const t of board.tracks) if (t.net > 0 && cu.has(t.layer) && D(t.a, t.b) > 1e-5) {
    const pts = t.m ? arcPoints(t.a, t.m, t.b, 1) : [t.a, t.b]; let l = out.get(t.net); if (!l) out.set(t.net, l = [])
    for (let i = 1; i < pts.length; i++) { const len = D(pts[i - 1], pts[i]); if (len > 1e-6) l.push({ a: pts[i - 1], b: pts[i], w: t.w, layer: t.layer, net: t.net, len }) }
  }
  return out
}
/** Raster über Bahnstücke für die Suche nach Nachbarn */
export class SegIndex {
  private cells = new Map<string, Seg[]>()
  constructor(segs: Iterable<Seg>, private reach = 1, private cell = 2) {
    for (const s of segs) {
      const R = reach + s.w / 2
      for (let x = Math.floor((Math.min(s.a.x, s.b.x) - R) / cell); x <= Math.floor((Math.max(s.a.x, s.b.x) + R) / cell); x++)
        for (let y = Math.floor((Math.min(s.a.y, s.b.y) - R) / cell); y <= Math.floor((Math.max(s.a.y, s.b.y) + R) / cell); y++) { const k = `${s.layer}|${x}|${y}`, l = this.cells.get(k); if (l) l.push(s); else this.cells.set(k, [s]) }
    }
  }
  /** Stücke, deren Rand höchstens `reach` von p entfernt sein kann */
  at(layer: string, p: Vec2): Seg[] { return this.cells.get(`${layer}|${Math.floor(p.x / this.cell)}|${Math.floor(p.y / this.cell)}`) ?? [] }
}

/** Namen, die auf ein wirkliches Differenzpaar deuten – ohne Eintrag in den Regeln zählen nur sie */
const PAIR_NAME = /USB|(^|[^A-Z])U?\d?D[+-]$|(^|[^A-Z])D[PMN]$|CAN|ETH|TRD|LAN|WAN|MDI|RX|TX|PCIE|LVDS|HDMI|TMDS|CLK|CK|MIPI|CSI|DSI|EDP|SATA|LANE|DATA|DQS/i
/** Feldbusse (CAN, RS-485, RS-422) sind langsam und auf der Platine kurz: Alle zwölf gemessenen menschlichen CAN-Paare laufen großteils einzeln. Sie zählen nicht in die Note, nur als Hinweis. */
export const isSlowPair = (name: string) => !!pairKind(name)?.slow
/** USB 2.0 (D+/D−): Full-Speed mit 4–20 ns Flanke, High-Speed ab 0,5 ns. Superspeed, HDMI, Ethernet … gehören nicht dazu */
export const isUsb2Pair = (name: string) => { const n = netLeaf(name); return !/SS|TX|RX|SBU/i.test(n) && (/(^|[^A-Z])U?\d?D[_-]?[+PN-]?$/i.test(n) || /USB.*D[_-]?[+PN]$/i.test(n)) }
/** Differenzpaare: aus den Regeln und – auch ohne Eintrag dort – an den Netznamen erkannt */
export function pairsOf(board: Board, rules: DesignRules = rulesOf(board)): { pair: DiffPair; p: number; n: number; listed: boolean }[] {
  const idx = new Map(board.nets.map((n, i) => [clean(n).toUpperCase(), i] as const)), find = (n: string) => idx.get(clean(n).toUpperCase()) ?? 0
  const cur = netCurrents(board, rules), out: { pair: DiffPair; p: number; n: number; listed: boolean }[] = [], taken = new Set<number>()
  const add = (pair: DiffPair, listed: boolean) => { const p = find(pair.p), n = find(pair.n); if (p > 0 && n > 0 && p !== n && !taken.has(p) && !taken.has(n)) { taken.add(p); taken.add(n); out.push({ pair, p, n, listed }) } }
  for (const p of rules.diffPairs ?? []) add(p, true)
  const fits = (p: DiffPair) => (PAIR_NAME.test(netLeaf(p.p)) || !!kindOfPair(p)) && ![p.p, p.n].some(x => noPair(x) || GND_RE.test(x) || (cur.get(find(x))?.current ?? 0) >= 0.5)
  for (const p of suggestPairs(board, rules)) if (fits(p)) add(p, false)
  // „USB_DP/USB_DN": diese Endung kennt suggestPairs nicht
  for (const [n] of idx) if (/(^|[_\-.]|USB)DP$/.test(n) && idx.has(n.slice(0, -1) + 'N')) { const i = find(n), j = find(n.slice(0, -1) + 'N'); add({ name: n.slice(0, -2).replace(/[_\-.]+$/, '') || 'D', p: netShown(board, i), n: netShown(board, j), gap: Math.max(0.15, rules.clearance) }, false) }
  return out
}
