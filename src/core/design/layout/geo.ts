// Geometrie der Anordnung: Platzbedarf je Bauteil als Rechtecke (Hof), je einmal für 0/90/180/270° vorgerechnet und relativ
// zum Ursprung des Bauteils. Der Hof eines Funkmoduls ist T-förmig: neben dem Körper liegen links und rechts der Antenne
// Flügel, in denen kein Bauteil und kein Kupfer stehen soll – sie zählen nicht zum Körper und dürfen über die Kante ragen.
import type { Board, Footprint, Vec2 } from '../../model'
import { bodyBox, footprintBox, rotateFootprint } from '../../edit/edit'
import { padOutline } from '../../geom'
import { isolatedNets } from '../isolation'
import { fabBox, isAntenna, isCardHolder, isConnector, mouthOf, type Side } from '../place'

export type Box = [number, number, number, number]
export type Rot = 0 | 1 | 2 | 3
export interface PadG { net: number; x: number; y: number; hw: number; hh: number; num: string; pin: string }
export interface PartG { /** Bestückungsseiten, die das Teil belegt: 1 oben, 2 unten, 3 beide (Durchsteckpads) */ mask: number; rects: Box[]; /** Zuschlag in rects für die Trennstrecke zu fremden Einheiten (mm) */ halo?: number; /** Sperrflächen neben der Antenne */ wings: Box[]; body: Box; u: Box; pads: PadG[]; mouth?: Side }

export const unite = (bs: Box[]): Box => [Math.min(...bs.map(b => b[0])), Math.min(...bs.map(b => b[1])), Math.max(...bs.map(b => b[2])), Math.max(...bs.map(b => b[3]))]
export const shiftBox = (b: Box, x: number, y: number): Box => [b[0] + x, b[1] + y, b[2] + x, b[3] + y]
export const gapOf = (a: Box, b: Box) => Math.hypot(Math.max(0, a[0] - b[2], b[0] - a[2]), Math.max(0, a[1] - b[3], b[1] - a[3]))

/**
 * Hof als Rechtecke: Besteht der Hof (CrtYd) nur aus waagerechten und senkrechten Strecken, wird er in Streifen zerlegt
 * (T- und L-Formen bleiben erhalten); sonst und ohne Hof gilt das umschließende Rechteck des Bauteils.
 */
export function courtRects(f: Footprint): Box[] {
  const seg: [Vec2, Vec2][] = []
  let plain = true
  for (const g of f.graphics) {
    if (!/CrtYd/.test(g.layer)) continue
    const s = g.shape
    if (s.t === 'line') seg.push([s.a, s.b])
    else if (s.t === 'poly') s.pts.forEach((p, i) => seg.push([p, s.pts[(i + 1) % s.pts.length]]))
    else plain = false
  }
  if (!plain || seg.length < 4) return [footprintBox(f)]
  const near = (a: number, b: number) => Math.abs(a - b) < 0.02
  if (seg.some(([a, b]) => !near(a.x, b.x) && !near(a.y, b.y))) return [unite(seg.map(([a, b]) => [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)] as Box))]
  const ys = [...new Set(seg.flatMap(([a, b]) => [a.y, b.y]).map(v => Math.round(v * 100) / 100))].sort((a, b) => a - b), out: Box[] = []
  for (let i = 0; i + 1 < ys.length; i++) {
    const m = (ys[i] + ys[i + 1]) / 2, xs = seg.filter(([a, b]) => near(a.x, b.x) && Math.min(a.y, b.y) < m && Math.max(a.y, b.y) > m).map(([a]) => a.x)
    if (xs.length < 2) continue
    const x0 = Math.min(...xs), x1 = Math.max(...xs), l = out[out.length - 1]
    if (l && near(l[0], x0) && near(l[2], x1) && near(l[3], ys[i])) l[3] = ys[i + 1]
    else out.push([x0, ys[i], x1, ys[i + 1]])
  }
  return out.length ? out : [footprintBox(f)]
}

/** Körper; beim Kartenhalter ohne die gezeichnete Karte (sie ragt über die Kante) */
const bodyOf = (f: Footprint): Box => { const b = fabBox(f); return !b ? footprintBox(f) : isCardHolder(f) ? b : bodyBox(f) }
/** Platzbedarf in der Lage, in der das Bauteil steht: Hof, Flügel, an der Steckseite nur bis zum Körper (der Rest liegt vor der Kante). */
export function partBoxes(f: Footprint): { rects: Box[]; wings: Box[]; mouth?: Side } {
  const ant = isAntenna(f), mouth = ant || isConnector(f) ? mouthOf(f) : undefined
  // ohne Körperzeichnung (fremde Bibliotheken) gilt der ganze Umriss
  const body = bodyOf(f)
  let rects = courtRects(f), wings: Box[] = []
  if (mouth) rects = rects.map(r => {
    const q = r.slice() as Box
    if (mouth === 'left') q[0] = Math.max(q[0], body[0]); else if (mouth === 'top') q[1] = Math.max(q[1], body[1])
    else if (mouth === 'right') q[2] = Math.min(q[2], body[2]); else q[3] = Math.min(q[3], body[3])
    return q
  }).filter(r => r[2] - r[0] > 0.01 && r[3] - r[1] > 0.01)
  if (ant && mouth) {
    const e = 0.25, k: Box = [body[0] - e, body[1] - e, body[2] + e, body[3] + e], flat = mouth === 'top' || mouth === 'bottom'
    const core: Box[] = []
    for (const r of rects) {
      if (flat) {
        if (r[0] < k[0] - 1) wings.push([r[0], r[1], k[0], r[3]])
        if (r[2] > k[2] + 1) wings.push([k[2], r[1], r[2], r[3]])
        core.push([Math.max(r[0], k[0]), r[1], Math.min(r[2], k[2]), r[3]])
      } else {
        if (r[1] < k[1] - 1) wings.push([r[0], r[1], r[2], k[1]])
        if (r[3] > k[3] + 1) wings.push([r[0], k[3], r[2], r[3]])
        core.push([r[0], Math.max(r[1], k[1]), r[2], Math.min(r[3], k[3])])
      }
    }
    rects = [unite(core)]
    // vor der Antenne (jenseits der Modulkante) ebenfalls frei: liegt dort doch Platine – runde Umrisse –, bleibt sie leer
    const h = unite([...rects, ...wings]), far = 20
    wings.push(mouth === 'top' ? [h[0], body[1] - far, h[2], body[1]] : mouth === 'bottom' ? [h[0], body[3], h[2], body[3] + far] : mouth === 'left' ? [body[0] - far, h[1], body[0], h[3]] : [body[2], h[1], body[2] + far, h[3]])
  }
  return { rects: rects.length ? rects : [footprintBox(f)], wings, mouth }
}

export const maskOf = (f: Footprint) => f.pads.some(p => p.type === 'thru' || p.type === 'np_thru') ? 3 : f.side === 'bottom' ? 2 : 1
/** Ein Bauteil in den vier Drehungen (absolut 0/90/180/270°), Koordinaten relativ zu f.at. */
export function partGeo(board: Board, fi: number): PartG[] {
  // Teile an der getrennten Eingangsseite: 0,7 mm mehr Platz, damit auch zum Nachbarn der nächsten Einheit die Trennstrecke bleibt
  const f0 = board.footprints[fi], iso = isolatedNets(board), wide = iso.length && f0.pads.some(p => iso.includes(p.net)) ? 0.7 : 0
  const one: Board = { ...board, footprints: [f0], models3d: undefined, pourCutouts: undefined }
  return [0, 1, 2, 3].map(k => {
    const f = rotateFootprint(one, 0, k * 90 - f0.rot).footprints[0], rel = (b: Box) => shiftBox(b, -f.at.x, -f.at.y)
    const g = partBoxes(f)
    const pads = f.pads.filter(p => p.type !== 'np_thru' && p.net > 0).map((p): PadG => {
      const o = padOutline(p), xs = o.map(q => q.x), ys = o.map(q => q.y)
      return { net: p.net, x: p.at.x - f.at.x, y: p.at.y - f.at.y, hw: (Math.max(...xs) - Math.min(...xs)) / 2, hh: (Math.max(...ys) - Math.min(...ys)) / 2, num: p.num, pin: p.pin ?? '' }
    })
    const rects = g.rects.map(rel).map((r): Box => [r[0] - wide, r[1] - wide, r[2] + wide, r[3] + wide])
    return { ...(wide ? { halo: wide } : {}), mask: maskOf(f), rects, wings: g.wings.map(rel), body: rel(bodyOf(f)), u: unite(rects), pads, mouth: g.mouth }
  })
}
