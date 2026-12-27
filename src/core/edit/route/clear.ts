// Genaue Abstandsprüfung für neues Kupfer: Platine einmal in ein Suchraster legen, danach einzelne Strecken und Vias fragen.
// Der Router sucht auf Zellen; alles, was danach verschoben, begradigt oder verbreitert wird, muss hier bestehen.
import { shellAreas } from '../shell'
import { isBanned, viaOn, type Board, type Track, type Vec2, type Via } from '../../model'
import { arcPoints, distToSegment, drillAxis, padOutline, pointInPoly } from '../../geom'
import { crossClearance, limitsOf, netRules, padClearance, pairClearance, rulesOf } from '../../rules'
import { segSeg } from '../copper'
import { apart, apartNets } from './apart'
import { isPadVia } from '../../drc'
import { freeCopper } from '../freeCopper'

/** Hindernis: Linienzug (oder gefülltes Vieleck) mit halber Breite r; need = verlangter Abstand, wenn er fest ist */
interface Obs { net: number; layers: number; pts: Vec2[]; /** Löcher einer gefüllten Fläche */ holes?: Vec2[][]; closed: boolean; fill: boolean; r: number; /** Wärmevia im Pad: zählt beim Fertiger als Via */ small?: boolean; /** Sperrfläche einzelner Lagen nur für Bahnen: ein Via darf hindurch */ run?: boolean; need?: (net: number) => number; hole?: number; track?: Track; via?: Via; box: [number, number, number, number] }
const CELL = 2, EPS = 1e-6

export class Clearance {
  private cells = new Map<number, Obs[]>()
  private nr: ReturnType<typeof netRules>
  private std: number
  private hh: number
  /** Bohrung eines Pads zur nächsten Bohrung: mehr Abstand als unter Vias */
  private hp: number
  /** Bohrungswand zu fremden Bahnen: unter Vias und unter Durchsteckpads. Bei schmalem Ring reicht der Kupferabstand allein nicht */
  private hv: number
  private ht: number
  private seen = 0
  private stamp = new WeakMap<Obs, number>()
  private li: Map<string, number>
  private noVia: { layer: string; poly: Vec2[] }[]
  private iso: Map<number, number>
  /** so weit reicht der größte verlangte Abstand: Netzklassen, eigene Abstände von Pads, getrennte Seiten */
  private reach: number
  /** Netze mit Trennstrecke über alle Lagen, abgesehen von den getrennten Seiten */
  private cross: boolean
  private all: number
  /** strict: Bohrungen nur so weit auseinander, wie die Regelprüfung verlangt (nachprüfen); sonst mit dem üblichen Mindestmaß (neu setzen) */
  constructor(private b: Board, private strict = false) {
    const rules = rulesOf(b), fab = limitsOf(rules, b)
    this.nr = netRules(b, rules); this.std = rules.clearance; this.hh = strict ? fab.holeToHoleVia : Math.max(0.3, fab.holeToHoleVia); this.hp = Math.max(this.hh, fab.holeToHolePad); this.hv = fab.viaToTrack; this.ht = fab.pthToTrack
    this.iso = apartNets(b); this.cross = this.nr.some(x => x?.allLayers)
    let reach = Math.max(2.2, rules.edge); for (const x of this.nr) if (x) reach = Math.max(reach, x.clearance)
    for (const f of b.footprints) for (const p of f.pads) reach = Math.max(reach, padClearance(rules, 0, f.ref, p), p.clearance ?? 0)
    this.reach = reach
    this.li = new Map(b.copperLayers.map((l, i) => [l, i]))
    // bei 32 Lagen liefe die Verschiebung über
    const all = this.all = b.copperLayers.length > 31 ? -1 : (1 << b.copperLayers.length) - 1, need = (n: number) => (m: number) => pairClearance(this.nr, m, n, this.std)
    for (const t of b.tracks) this.addTrack(t)
    for (const v of b.vias) this.addVia(v)
    for (const f of b.footprints) for (const p of f.pads) {
      const h = p.drill ? drillAxis(p) : null
      if (p.type === 'np_thru') { const x = h ?? { a: p.at, b: p.at, r: Math.max(p.size.x, p.size.y) / 2 }; this.put({ net: -1, layers: all, pts: [x.a, x.b], closed: false, fill: false, r: x.r, need: m => Math.max(need(0)(m), fab.npthToTrack), hole: x.r }); continue }
      let ls = 0; if (p.type === 'thru') ls = all; else for (const l of p.layers) { const i = this.li.get(l); if (i !== undefined) ls |= 1 << i }
      if (ls) this.put({ net: p.net || -1, layers: ls, pts: padOutline(p), closed: true, fill: true, r: 0, need: m => padClearance(rules, need(p.net)(m), f.ref, p) })
      if (h) this.put({ net: p.net || -1, layers: 0, pts: [h.a, h.b], closed: false, fill: false, r: h.r, hole: h.r, small: isPadVia(f, p) })
    }
    for (const g of freeCopper(b)) { const ls = g.layers.reduce((m, l) => m | 1 << l, 0), n = (m: number) => g.nets.has(m) ? -1e3 : need(0)(m); if (g.poly) this.put({ net: -3, layers: ls, pts: g.poly, closed: true, fill: true, r: 0, need: n }); for (const s of g.segs) this.put({ net: -3, layers: ls, pts: [s.a, s.b], closed: false, fill: false, r: s.r, need: n }) }
    for (const loop of b.outline) this.put({ net: -2, layers: all, pts: loop, closed: true, fill: false, r: 0, need: () => rules.edge })
    for (const k of b.pourCutouts ?? []) if (k.poly.length >= 3 && isBanned(k, 'track')) this.put({ net: -2, layers: k.layer === '*' ? all : this.bit(k.layer), pts: k.poly, closed: true, fill: true, r: 0, need: k.own === undefined ? () => 0 : m => m === k.own ? -1e3 : 0, run: k.layer !== '*' })
    for (const s of shellAreas(b)) this.put({ net: -2, layers: this.bit(s.layer), pts: s.poly, closed: true, fill: true, r: 0, need: m => s.nets.has(m) ? -1e3 : 0 })
    // Sperrflächen nur für Vias (Kühlpad-, Näh- und Lagenwechsel-Vias)
    this.noVia = (b.pourCutouts ?? []).filter(k => k.poly.length >= 3 && isBanned(k, 'via'))
    // gegossene Flächen weichen aus; Leistungsflächen und freie Kupferformen nicht
    for (const z of b.zones) { const l = this.li.get(z.layer); if (l === undefined || !z.filled || (z.pour !== undefined && !b.pours?.[z.pour]?.firm)) continue; z.polys.forEach((p, i) => this.put({ net: z.net || -1, layers: 1 << l, pts: p, holes: z.holes?.[i]?.filter(h => h.length >= 3), closed: true, fill: true, r: 0, need: need(z.net) })) }
  }
  /** Bitmaske einer Lage; eine Lage, die es nicht gibt, trifft nichts */
  private bit(layer: string) { const l = this.li.get(layer); return l === undefined ? 0 : 1 << l }
  private maskOf(v: Via) { let ls = 0; this.b.copperLayers.forEach((l, i) => { if (viaOn(v, l, this.b)) ls |= 1 << i }); return ls }
  private put(o: Omit<Obs, 'box'>) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const p of o.pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y) }
    const O: Obs = { ...o, box: [x0 - o.r, y0 - o.r, x1 + o.r, y1 + o.r] }
    // Umrisse und große Flächen: nur in die Felder, die ihre Kanten berühren, wäre genauer – das Hüllrechteck genügt
    this.each(O.box, k => { const l = this.cells.get(k); if (l) l.push(O); else this.cells.set(k, [O]) })
    return O
  }
  private each(x: readonly number[], f: (k: number) => void) { for (let i = Math.floor(x[0] / CELL); i <= Math.floor(x[2] / CELL); i++) for (let j = Math.floor(x[1] / CELL); j <= Math.floor(x[3] / CELL); j++) f((i + 5000) * 10000 + j + 5000) }
  addTrack(t: Track) { const l = this.li.get(t.layer); if (l === undefined) return; this.put({ net: t.net || -1, layers: 1 << l, pts: t.m ? arcPoints(t.a, t.m, t.b, 0.15) : [t.a, t.b], closed: false, fill: false, r: t.w / 2, track: t }) }
  addVia(v: Via) { this.put({ net: v.net || -1, layers: this.maskOf(v), pts: [v.at, v.at], closed: false, fill: false, r: v.d / 2, hole: v.drill / 2, via: v }) }
  private drop(pred: (o: Obs) => boolean, x: readonly number[]) { this.each(x, k => { const l = this.cells.get(k); if (l) this.cells.set(k, l.filter(o => !pred(o))) }) }
  removeTrack(t: Track) { const r = t.w / 2; this.drop(o => o.track === t, t.m ? [-1e3, -1e3, 1e3, 1e3] : [Math.min(t.a.x, t.b.x) - r, Math.min(t.a.y, t.b.y) - r, Math.max(t.a.x, t.b.x) + r, Math.max(t.a.y, t.b.y) + r]) }
  removeVia(v: Via) { this.drop(o => o.via === v, [v.at.x - v.d, v.at.y - v.d, v.at.x + v.d, v.at.y + v.d]) }

  /** kleinste Luft über dem verlangten Abstand (negativ = Verstoß), höchstens `cap`; own: eigenes Netz zählt nicht mit */
  slack(ls: number, a: Vec2, b: Vec2, w: number, net: number, cap = 0.5, drill = 0, skip?: Via): number {
    const R = w / 2 + this.reach + cap, box = [Math.min(a.x, b.x) - R, Math.min(a.y, b.y) - R, Math.max(a.x, b.x) + R, Math.max(a.y, b.y) + R], id = ++this.seen
    let best = cap
    this.each(box, k => { for (const o of this.cells.get(k) ?? []) {
      if (this.stamp.get(o) === id || best < -1 || (skip && o.via === skip) || (drill > 0 && o.run)) continue
      this.stamp.set(o, id)
      if (o.box[0] > box[2] || o.box[2] < box[0] || o.box[1] > box[3] || o.box[3] < box[1]) continue
      // gleiche Lage – oder eine andere, über die hinweg die beiden Netze getrennt bleiben
      const same = (o.layers & ls) !== 0 || (o.layers !== 0 && o.net !== net && apart(this.iso, o.net, net)), far = this.cross && !same && o.layers !== 0 && o.net > 0 && net > 0 ? crossClearance(this.nr, o.net, net) : 0
      const copper = o.net !== net && (same || far > 0), hole = drill > 0 && o.hole !== undefined && (!o.via || (o.layers & ls) !== 0)
      // neue Bahn neben einer fremden Bohrung (Löcher ohne Hülse stehen schon mit ihrem Abstand da)
      const wall = drill === 0 && o.hole !== undefined && o.net !== net && !o.need && (!o.via || (o.layers & ls) !== 0)
      if (!copper && !hole && !wall) continue
      const n = o.pts.length, m = o.closed ? n : n - 1
      let d = Infinity
      const inHole = o.fill ? o.holes?.find(h => pointInPoly(a.x, a.y, h)) : undefined
      if (inHole) inHole.forEach((q, i) => { d = Math.min(d, segSeg(a, b, q, inHole[(i + 1) % inHole.length]).d) })
      else if (o.fill && pointInPoly(a.x, a.y, o.pts)) d = 0
      else for (let i = 0; i < m && d > 0; i++) d = Math.min(d, segSeg(a, b, o.pts[i], o.pts[(i + 1) % n]).d)
      if (copper) best = Math.min(best, d - o.r - w / 2 - (far > 0 ? far : o.need ? o.need(net) : pairClearance(this.nr, net, Math.max(0, o.net), this.std)))
      // ein Via mitten in der Bohrung eines Pads ist dieselbe Bohrung
      if (hole && !(this.strict && !o.via && Math.hypot((o.pts[0].x + o.pts[1].x) / 2 - a.x, (o.pts[0].y + o.pts[1].y) / 2 - a.y) < 0.01)) best = Math.min(best, d - o.hole! - drill / 2 - (o.via || this.strict && o.small ? this.hh : this.hp))
      if (wall) best = Math.min(best, d - o.hole! - w / 2 - (o.via || o.small ? this.hv : this.ht))
      if (copper && drill > 0 && o.track) best = Math.min(best, d - o.r - drill / 2 - this.hv)
    } })
    return best
  }
  free(layer: string, a: Vec2, b: Vec2, w: number, net: number): boolean { return this.slack(this.bit(layer), a, b, w, net, 0.01) >= -EPS }
  private banned(at: Vec2, r: number, on: (layer: string) => boolean) { return this.noVia.some(({ layer, poly: k }) => (layer === '*' || on(layer)) && (pointInPoly(at.x, at.y, k) || k.some((p, i) => distToSegment(at, p, k[(i + 1) % k.length]) < r))) }
  viaFree(at: Vec2, d: number, drill: number, net: number): boolean { return !this.banned(at, d / 2, () => true) && this.slack(this.all, at, at, d, net, 0.01, drill) >= -EPS }
  /** Luft um ein schon eingetragenes Via (es selbst zählt nicht): Kupfer auf seinen Lagen, Bohrungen, Sperrflächen; tol = erlaubte Überdeckung einer Sperrfläche */
  viaSlack(v: Via, tol = 0): number { return this.banned(v.at, v.d / 2 - tol, l => viaOn(v, l, this.b)) ? -1 : this.slack(this.maskOf(v), v.at, v.at, v.d, v.net, 0.01, v.drill, v) }
  /** größte Breite aus `ws` (absteigend), mit der die Strecke frei liegt */
  widest(layer: string, a: Vec2, b: Vec2, ws: number[], net: number): number | null { for (const w of ws) if (this.free(layer, a, b, w, net)) return w; return null }
}

/** liegt p auf der Strecke a–b (mit Toleranz)? */
export const onSeg = (p: Vec2, a: Vec2, b: Vec2, tol = 1e-3) => distToSegment(p, a, b) <= tol
