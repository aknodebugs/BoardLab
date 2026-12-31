// Platine mit Kupfer aus wenigen Worten: Bauteile mit Pads an festen Stellen, Bahnen und Flächen. Für Prüfungen, bei denen die Lage zählt.
import { emptyBoard } from '../../src/core/schematic/toBoard'
import type { Board, Pad, Vec2 } from '../../src/core/model'
import { limitCtx } from '../../src/core/review/derating'
import type { RuleResult } from '../../src/core/review/outcome'
import type { ValueCtx } from '../../src/core/review/valueRules'

export type PadDef = [num: string, pin: string, net: string, x: number, y: number, w: number, h: number]
export class Bench {
  b: Board
  constructor(w = 80, h = 60) { this.b = emptyBoard('t', w, h); this.b.nets = ['']; this.b.tracks = []; this.b.vias = []; this.b.zones = [] }
  net(n: string) { const i = this.b.nets.indexOf(n); return i >= 0 ? i : this.b.nets.push(n) - 1 }
  part(ref: string, value: string, lib: string, x: number, y: number, pads: PadDef[], props: Record<string, string> = {}) {
    const l = pads.map(([num, pin, net, px, py, w, h]): Pad => ({ num, ...(pin ? { pin } : {}), type: 'smd', shape: 'rect', at: { x: x + px, y: y + py }, local: { x: px, y: py }, rot: 0, size: { x: w, y: h }, rratio: 0, layers: ['F.Cu', 'F.Mask', 'F.Paste'], net: net ? this.net(net) : 0 } as Pad))
    this.b.footprints.push({ ref, value, lib, at: { x, y }, rot: 0, side: 'top', pads: l, graphics: [], localGraphics: [], texts: [], models: [], props, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false } as never); return this
  }
  track(net: string, w: number, ...p: [number, number][]) { p.slice(1).forEach((q, i) => this.b.tracks.push({ layer: 'F.Cu', a: { x: p[i][0], y: p[i][1] }, b: { x: q[0], y: q[1] }, w, net: this.net(net) })); return this }
  area(net: string, layer: string, ...p: [number, number][]) { this.b.zones.push({ layer, net: this.net(net), polys: [p.map(([x, y]): Vec2 => ({ x, y }))], filled: true } as never); return this }
  box(net: string, layer: string, x0: number, y0: number, x1: number, y1: number) { return this.area(net, layer, [x0, y0], [x1, y0], [x1, y1], [x0, y1]) }
  run(rule: (x: ValueCtx) => RuleResult) { const hits: string[] = [], open: ValueCtx['open'] = [], res = rule({ limits: limitCtx(this.b), open, isEsd: () => false, add: (s, r, t) => { hits.push(`${s} ${r} ${t}`) } } as ValueCtx); return { hits, open: open.map(o => `${o.what}: ${o.why}`), res } }
}
