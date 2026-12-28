// Zustand der Bezugsflächen: Signale, die eine innere Masseebene zerschneiden, Kupferflächen ohne jede Anbindung, und welche Netze
// schnell genug sind, dass ein unterbrochener Rückweg zählt. Reine Geometrie am verlegten Kupfer.
import { viaOn, type Board, type Vec2 } from '../model'
import { arcPoints, innerPoint, padOutline, pointInBigPoly, pointInPoly, polyArea } from '../geom'
import { segSeg } from '../edit/copper'
import { isGround, netLeaf, netRole } from '../netNames'
import { railVoltage } from '../parts/resolve'
import { kindOfPair, noPair, pairKind, polarity } from '../edit/pairKinds'
import { rulesOf } from '../rules'

type Zone = Board['zones'][number]
/** Ab diesem Anteil Masse an der Platinenfläche gilt eine Innenlage als Masseebene (Richtwert) */
export const PLANE_SHARE = 0.4
/** Eine Innenlage neben einer sauberen Masseebene gilt erst als Signallage, wenn so viele Netze zusammen mehr als `edges` mal die Platinenkante (Wurzel der Fläche)
 *  darauf laufen (Richtwerte). Ein, zwei lange Bahnen zerschneiden dagegen eine Ebene. */
const SIGNAL_LAYER = { nets: 4, edges: 2 }
/** Masse höchstens so weit (mm ab Bahnkante) auf beiden Seiten: Die Bahn liegt in der Ebene und schneidet einen Schlitz hinein (Richtwert) */
const SIDE = [0.3, 0.6, 1, 1.5]

/** Fremdes Netz in einer inneren Masseebene: Länge der Bahn, die die Fläche aufschneidet */
export interface PlaneCut { net: number; layer: string; length: number; at: Vec2 }
export interface PlaneState {
  /** innere Masseebenen, die geprüft wurden */
  planes: string[]
  cuts: PlaneCut[]
  /** Signale in einer inneren Versorgungsfläche: weniger schlimm, weil dort oft auch andere Schienen laufen (die zählen nicht mit) */
  supply: PlaneCut[]
  /** Innenlagen, die viele Signale und dazwischen Masse führen, während eine andere Masseebene unberührt ist: Signallagen, keine zerschnittenen Ebenen */
  mixed: { layer: string; length: number }[]
}
const area = (z: Zone) => z.polys.reduce((s, p, i) => s + Math.abs(polyArea(p)) - (z.holes?.[i] ?? []).reduce((t, h) => t + Math.abs(polyArea(h)), 0), 0)
const inside = (z: Zone, x: number, y: number) => z.polys.some((q, i) => pointInBigPoly(x, y, q) && !(z.holes?.[i] ?? []).some(h => pointInBigPoly(x, y, h)))
export const boardArea = (b: Board) => (b.outline[0]?.length ? Math.abs(polyArea(b.outline[0])) - b.outline.slice(1).reduce((s, h) => s + Math.abs(polyArea(h)), 0) : 0) || Math.max(1, (b.bbox.maxX - b.bbox.minX) * (b.bbox.maxY - b.bbox.minY))
const groundNets = (b: Board) => new Set(b.nets.flatMap((n, i) => i && (isGround(n) || railVoltage(n) === 0) ? [i] : []))

const cutCache = new WeakMap<Board, PlaneState>()
/** Fremdsignale in inneren Masseebenen, längste zuerst. Dasselbe Board-Objekt wird nur einmal gerechnet. */
export function planeCuts(board: Board): PlaneState {
  const old = cutCache.get(board); if (old) return old
  const ground = groundNets(board), all = boardArea(board), planes: string[] = [], cuts: PlaneCut[] = [], mixed: PlaneState['mixed'] = []
  const found: { layer: string; cuts: PlaneCut[]; length: number }[] = [], supply: PlaneCut[] = []
  /** Bahnen fremder Netze, die auf beiden Seiten Kupfer der Fläche haben; undefined, wenn die Lage keine solche Ebene ist */
  const within = (layer: string, own: (n: number) => boolean, foreign: (n: number) => boolean): PlaneCut[] | undefined => {
    const zs = board.zones.filter(z => z.layer === layer && !z.tear && z.net > 0 && own(z.net)); if (zs.reduce((s, z) => s + area(z), 0) < PLANE_SHARE * all) return undefined
    const by = new Map<number, PlaneCut & { most: number }>(), gnd = (x: number, y: number) => zs.some(z => inside(z, x, y))
    for (const t of board.tracks) {
      if (t.layer !== layer || t.net <= 0 || !foreign(t.net)) continue
      const pts = t.m ? arcPoints(t.a, t.m, t.b, 0.3) : [t.a, t.b]
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], len = Math.hypot(b.x - a.x, b.y - a.y); if (len < 1e-6) continue
        const n = Math.max(1, Math.ceil(len / 0.5)), ux = (b.x - a.x) / len, uy = (b.y - a.y) / len
        let hit = 0; for (let k = 0; k < n; k++) { const x = a.x + (b.x - a.x) * (k + 0.5) / n, y = a.y + (b.y - a.y) * (k + 0.5) / n; if ([1, -1].every(s => SIDE.some(d => gnd(x - uy * s * (t.w / 2 + d), y + ux * s * (t.w / 2 + d))))) hit += len / n }
        if (!hit) continue
        let e = by.get(t.net); if (!e) by.set(t.net, e = { net: t.net, layer, length: 0, at: a, most: 0 })
        e.length += hit; if (hit > e.most) { e.most = hit; e.at = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }
      }
    }
    return [...by.values()].map(({ most: _, ...c }) => c).sort((a, b) => b.length - a.length)
  }
  for (const layer of board.copperLayers.slice(1, -1)) {
    const l = within(layer, n => ground.has(n), n => !ground.has(n))
    if (!l) { supply.push(...within(layer, n => !ground.has(n), n => netRole(board.nets[n]).role === 'signal') ?? []); continue }
    planes.push(layer); if (l.length) found.push({ layer, cuts: l, length: l.reduce((s, c) => s + c.length, 0) })
  }
  // Signallage mit Massefüllung oder zerschnittene Ebene? Viele Bahnen (SIGNAL_LAYER) neben einer
  // unberührten zweiten Masseebene sind Absicht. Ob dort Rückwege fehlen, misst die Schlitzsuche. Ist es die einzige Ebene, bleibt es ein Befund.
  const clean = planes.length > found.length
  for (const f of found) if (clean && f.cuts.length >= SIGNAL_LAYER.nets && f.length > SIGNAL_LAYER.edges * Math.sqrt(all)) mixed.push({ layer: f.layer, length: f.length }); else cuts.push(...f.cuts)
  cuts.sort((a, b) => b.length - a.length)
  const out = { planes, cuts, supply, mixed }; cutCache.set(board, out); return out
}

type Box = [number, number, number, number]
const boxOf = (l: Vec2[], r = 0): Box => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const p of l) { a = Math.min(a, p.x); b = Math.min(b, p.y); c = Math.max(c, p.x); d = Math.max(d, p.y) } return [a - r, b - r, c + r, d + r] }
const clear = (a: Box, b: Box) => a[0] > b[2] || b[0] > a[2] || a[1] > b[3] || b[1] > a[3]
/** Zusammenhängendes Stück Kupfer: Außenrand zuerst, dann die Löcher */
interface Piece { net: number; layer: string; loops: { l: Vec2[]; box: Box }[]; area: number; zone?: Zone; i: number; group: unknown }
const piece = (net: number, layer: string, l: Vec2[][], group: unknown, zone?: Zone, i = 0): Piece => ({ net, layer, loops: l.map(l => ({ l, box: boxOf(l) })), area: l.reduce((s, p, k) => s + (k ? -1 : 1) * Math.abs(polyArea(p)), 0), group, zone, i })
const inCopper = (c: Piece, p: Vec2) => !clear([p.x, p.y, p.x, p.y], c.loops[0].box) && c.loops.every(({ l }, k) => pointInBigPoly(p.x, p.y, l) !== k > 0)
/** Berührt ein Umriss (closed) oder Linienzug mit halber Breite r das Kupfer? Wer frei in einem Loch liegt, berührt es nicht. */
const touches = (c: Piece, o: Vec2[], r: number, closed: boolean): boolean => {
  if (clear(boxOf(o, r), c.loops[0].box)) return false
  if (o.some(p => inCopper(c, p))) return true
  return o.some((a, i) => { const b = o[i + 1] ?? (closed ? o[0] : a), q = boxOf([a, b], r); return c.loops.some(({ l, box }) => !clear(q, box) && l.some((e, k) => { const f = l[(k + 1) % l.length]; return !clear(q, boxOf([e, f])) && segSeg(a, b, e, f).d <= r })) })
}
/** Kupferfläche oder ein Stück davon, das weder Pad noch Via noch Bahn des eigenen Netzes berührt, auch nicht über eine andere Fläche */
export interface DeadPour { net: number; layer: string; area: number; at: Vec2; /** die losen Stücke: Nummer des Vielecks in der Füllung */ pieces: { zone: Zone; i: number }[]; /** andere Stücke derselben Fläche sind angeschlossen */ part: boolean }
/** So viele der Netze mit mindestens zwei Pads müssen Bahnen oder Vias haben, bevor „nicht angebunden" etwas heißt: Vorher kommt der Anschluss noch */
const ROUTED = 0.8
/** Kleinere Flächen (mm²) sind Flicken und Reste, keine vergessene Versorgung (Richtwert) */
const DEAD_MIN = 10
/** So nah (mm) gilt als berührt: Eingelesene Stege einer Wärmefalle enden gerundet genau am Pad, der kleinste Kupferabstand ist ein Mehrfaches davon */
const TOUCH = 0.03
const deadCache = new WeakMap<Board, DeadPour[]>()
/** Flächen ohne jede Anbindung, je Füllstück – erst nach dem Verlegen, vorher ist keine Fläche angeschlossen */
export function deadPours(board: Board): DeadPour[] {
  const old = deadCache.get(board); if (old) return old
  const out: DeadPour[] = [], pads = new Map<number, number>(), wired = new Set([...board.tracks.map(t => t.net), ...board.vias.map(v => v.net)])
  for (const f of board.footprints) for (const p of f.pads) if (p.net > 0) pads.set(p.net, (pads.get(p.net) ?? 0) + 1)
  const need = [...pads].filter(([, n]) => n > 1).map(([n]) => n)
  if (board.tracks.length && need.length && need.filter(n => wired.has(n)).length >= ROUTED * need.length) {
    const zones = board.zones.filter(z => !z.tear && z.net > 0), poured = new Set(zones.map(z => z.pour))
    const items = [
      ...zones.flatMap(z => z.polys.flatMap((p, i) => p.length > 2 ? [piece(z.net, z.layer, [p, ...(z.holes?.[i] ?? []).filter(h => h.length > 2)], z.pour ?? z, z, i)] : [])),
      // noch nicht gefüllt: der gezeichnete Umriss
      ...(board.pours ?? []).flatMap((p, i) => p.net > 0 && !poured.has(i) && p.outline.length > 2 ? [piece(p.net, p.layer, [p.outline], i)] : [])
    ]
    const live = items.filter(c => {
      const vias = board.vias.filter(v => v.net === c.net && viaOn(v, c.layer, board)), own = board.footprints.flatMap(f => f.pads.filter(p => p.net === c.net && p.type !== 'np_thru' && (p.type === 'thru' || p.layers.includes(c.layer) || p.layers.includes('*.Cu'))))
      return vias.some(v => inCopper(c, v.at)) || own.some(p => inCopper(c, p.at)) || vias.some(v => touches(c, [v.at], v.d / 2 + TOUCH, false)) || own.some(p => { const o = padOutline(p), e = c.loops[0].l[0]; return touches(c, o, TOUCH, true) || pointInPoly(e.x, e.y, o) })
        || board.tracks.some(t => t.net === c.net && t.layer === c.layer && touches(c, t.m ? arcPoints(t.a, t.m, t.b, 0.3) : [t.a, t.b], t.w / 2 + TOUCH, false))
    })
    // Ein Stück, das ein angeschlossenes desselben Netzes berührt, ist selbst angeschlossen
    const dead = new Set(items); for (const c of live) dead.delete(c)
    for (let k = 0; k < live.length; k++) for (const x of dead) { const c = live[k]; if (x.net === c.net && x.layer === c.layer && (x.zone !== c.zone || !x.zone) && (touches(c, x.loops[0].l, TOUCH, true) || inCopper(x, c.loops[0].l[0]))) { dead.delete(x); live.push(x) } }
    const alive = new Set(live.map(c => c.group)), groups = new Map<unknown, Piece[]>()
    for (const c of dead) if (c.area >= DEAD_MIN) groups.set(c.group, [...(groups.get(c.group) ?? []), c])
    for (const [g, l] of groups) { const big = l.reduce((a, b) => b.area > a.area ? b : a); out.push({ net: big.net, layer: big.layer, area: l.reduce((s, c) => s + c.area, 0), at: innerPoint(big.loops[0].l), pieces: l.flatMap(c => c.zone ? [{ zone: c.zone, i: c.i }] : []), part: alive.has(g) }) }
  }
  deadCache.set(board, out); return out
}

/** Takte und schnelle Busse am Namen (Richtwert). I²C fehlt mit Absicht: Seine Flanken sind laut Spezifikation (NXP UM10204, Fast-mode) mindestens 12 ns lang.
 *  SWCLK läuft nur beim Programmieren, DQ ohne Nummer ist 1-Wire, und Freigaben wie CLK_EN schalten nur. */
const FAST = /(^|[^A-Z])(?!SW)(?:[A-Z]{0,5}(?:CLK|CLOCK)(?:IN|OUT|[PN])?|TAKT|M?SCK|[BM]?CK|LRCK|MOSI|MISO|COPI|CIPO|[QO]SPI|SDIO|SDMMC|DQS|S?DQ(?=\d)|R?G?MII|RMII|I2S)\d*(?![A-Z])/
const CALM = /(^|[^A-Z])(I2C|SMB|TWI|DDC)|(CLK|CLOCK|CK)\d*_?(EN|REQ|OE|SEL|DIR)(?![A-Z])/
/** Netze, deren Rückweg zählt: Differenzpaare schneller Schnittstellen, Takte, SPI und breitere Busse. Alles andere gilt als langsam. */
export function fastNets(board: Board): Set<number> {
  const out = new Set<number>(), pairs = rulesOf(board).diffPairs ?? [], leaf = new Map(board.nets.map((n, i) => [netLeaf(n), i] as const))
  board.nets.forEach((n, i) => { if (!i || !n) return; const k = pairKind(n); if (FAST.test(netLeaf(n)) && !CALM.test(netLeaf(n)) || k && !k.slow && !noPair(n) && polarity(n).length) out.add(i) })
  for (const p of pairs) if (!kindOfPair(p)?.slow) for (const n of [p.p, p.n]) { const i = leaf.get(netLeaf(n)); if (i) out.add(i) }
  return out
}
