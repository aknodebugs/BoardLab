// Kleiner Baukasten für Testplatinen: Bauteile, Bahnen und Vias mit wenigen Worten setzen (selbst gebaute Daten, keine fremden Platinen)
import { emptyBoard } from '../../src/core/schematic/toBoard'
import type { Board, Footprint, Pad, Vec2 } from '../../src/core/model'

export interface PadSpec { n: string; x: number; y: number; w?: number; h?: number; net?: string }
export class Mini {
  board: Board
  constructor(w = 60, h = 40) { this.board = { ...emptyBoard('Test', w, h), nets: [''] } }
  net(name: string): number { if (!name) return 0; let i = this.board.nets.indexOf(name); if (i < 0) i = this.board.nets.push(name) - 1; return i }
  part(ref: string, at: Vec2, pads: PadSpec[], o: { value?: string; lib?: string; side?: 'top' | 'bottom'; body?: [number, number]; thru?: number; rot?: number } = {}): this {
    const cu = o.side === 'bottom' ? 'B' : 'F'
    const list: Pad[] = pads.map(p => ({ num: p.n, type: o.thru ? 'thru' : 'smd', shape: 'rect', at: { x: at.x + p.x, y: at.y + p.y }, local: { x: p.x, y: p.y }, rot: 0, size: { x: p.w ?? 0.8, y: p.h ?? 0.8 }, rratio: 0, ...(o.thru ? { drill: { d: o.thru } } : {}), layers: o.thru ? ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'] : [`${cu}.Cu`, `${cu}.Mask`, `${cu}.Paste`], net: this.net(p.net ?? '') }))
    const b = o.body, g = b ? [{ layer: `${cu}.Fab`, shape: { t: 'poly' as const, pts: [{ x: at.x - b[0] / 2, y: at.y - b[1] / 2 }, { x: at.x + b[0] / 2, y: at.y - b[1] / 2 }, { x: at.x + b[0] / 2, y: at.y + b[1] / 2 }, { x: at.x - b[0] / 2, y: at.y + b[1] / 2 }], w: 0.1, fill: false } }] : []
    const f: Footprint = { ref, value: o.value ?? ref, lib: o.lib ?? 'T:' + ref, at, rot: o.rot ?? 0, side: o.side ?? 'top', pads: list, graphics: g, localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: !!o.thru }
    this.board.footprints.push(f); return this
  }
  /** zweipoliges Teil, Pads ±dx um die Mitte (senkrecht: ±dx in y) */
  two(ref: string, x: number, y: number, a: string, b: string, o: { value?: string; dx?: number; up?: boolean } = {}): this {
    const d = o.dx ?? 0.8, p = o.up ? [{ n: '1', x: 0, y: -d, net: a }, { n: '2', x: 0, y: d, net: b }] : [{ n: '1', x: -d, y: 0, net: a }, { n: '2', x: d, y: 0, net: b }]
    return this.part(ref, { x, y }, p.map(q => ({ ...q, w: 0.8, h: 0.8 })), { value: o.value, body: o.up ? [1, 2] : [2, 1] })
  }
  /** Linienzug; Punkte als [x, y] */
  track(net: string, pts: [number, number][], w = 0.2, layer = 'F.Cu'): this { for (let i = 1; i < pts.length; i++) this.board.tracks.push({ layer, a: { x: pts[i - 1][0], y: pts[i - 1][1] }, b: { x: pts[i][0], y: pts[i][1] }, w, net: this.net(net) }); return this }
  via(net: string, x: number, y: number): this { this.board.vias.push({ at: { x, y }, d: 0.6, drill: 0.3, net: this.net(net) }); return this }
  /** gefülltes Rechteck */
  zone(net: string, layer: string, x0: number, y0: number, x1: number, y1: number): this { this.board.zones.push({ layer, net: this.net(net), polys: [[{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]], filled: true }); return this }
}
