// Restringe auf unbenutzten Lagen. Viele Programme lassen auf Innenlagen, auf denen ein Via oder Durchsteckpad nicht
// angeschlossen ist, den Kupferring weg – übrig bleibt die Hülse in der Bohrung. Fremdes Kupfer darf dann näher heran.
// `bare` (Via und Pad) nennt diese Lagen. Kommt später eigenes Kupfer an die Hülse, muss der Ring zurück: ohne ihn wäre
// der Anschluss nur die 18 µm dünne Hülsenwand.
import { isBanned, viaOn, type Board, type Pad, type Via, type Vec2 } from '../model'
import { arcPoints, drillAxis, pointInPoly } from '../geom'
import { segSeg } from './copper'

/** Hat das Via auf dieser Lage einen Kupferring? */
export const viaRing = (v: Via, layer: string, b: Pick<Board, 'copperLayers'>) => !v.bare?.includes(layer) && viaOn(v, layer, b)

/** Liegt eigenes Kupfer (Leiterbahn, gefüllte Fläche oder die Vorgabe einer Fläche) auf der Lage an der Bohrung? */
function contact(board: Board) {
  const tracks = new Map<string, { a: Vec2; b: Vec2; r: number }[]>()
  const zones = new Map<string, { poly: Vec2[]; holes: Vec2[][]; box: number[] }[]>()
  const key = (layer: string, net: number) => layer + '|' + net
  const put = <T>(m: Map<string, T[]>, k: string, v: T) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]) }
  for (const t of board.tracks) if (t.net) { const p = t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]; for (let i = 1; i < p.length; i++) put(tracks, key(t.layer, t.net), { a: p[i - 1], b: p[i], r: t.w / 2 }) }
  for (const z of board.zones) if (z.filled && z.net) z.polys.forEach((poly, i) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const p of poly) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y }
    put(zones, key(z.layer, z.net), { poly, holes: z.holes?.[i] ?? [], box: [x0, y0, x1, y1] })
  })
  const noPour = (board.pourCutouts ?? []).filter(c => c.poly.length >= 3 && isBanned(c, 'pour'))
  /** kleinster Abstand der Bohrungsachse a–b zu einem Kantenzug */
  const toLoop = (a: Vec2, b: Vec2, l: Vec2[]) => { let d = Infinity; for (let i = 0; i < l.length && d > 0; i++) d = Math.min(d, segSeg(a, b, l[i], l[(i + 1) % l.length]).d); return d }
  const pours = (board.pours ?? []).map((p, i) => ({ ...p, i })).sort((a, b) => b.priority - a.priority || a.i - b.i)
  const outer = board.outline[0], away = (p: Vec2) => !!outer && outer.length > 2 && !pointInPoly(p.x, p.y, outer) || board.outline.slice(1).some(l => pointInPoly(p.x, p.y, l))
  /** Fremde Bahn so nah, dass die Fläche dort vor ihr zurückweicht und der Ring ihr in den Weg käme */
  const crowd = (layer: string, net: number, a: Vec2, b: Vec2, need: number) => [...tracks].some(([k, l]) => k.startsWith(layer + '|') && k !== key(layer, net) && l.some(t => segSeg(t.a, t.b, a, b).d < t.r + need))
  /** pad: Bohrung gehört zu diesem Pad (fehlt = Via); ring: halbe Breite des Rings, der dort säße */
  return (layer: string, net: number, a: Vec2, b: Vec2, r: number, pad?: Pad, ring = r): boolean => {
    const k = key(layer, net), m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    // Vorgabe einer Fläche des eigenen Netzes, in der die Bohrung liegt: beim Füllen wird sie angebunden – ein Via immer,
    // ein Pad nur, wenn weder die Fläche noch das Pad selbst das ausschließt. Liegt sie ganz in einer Aussparung, kommt dort kein Kupfer hin
    // (auch ein Langloch: nicht nur seine Enden), ebenso wenig in den Randstreifen neben Platinenkante und Ausschnitten
    // und nicht dort, wo gar keine Platine ist
    const out = away(m) || noPour.some(c => (c.layer === '*' || c.layer === layer) && pointInPoly(a.x, a.y, c.poly) && toLoop(a, b, c.poly) >= r)
    const top = pours.find(p => p.layer === layer && pointInPoly(m.x, m.y, p.outline))
    const rim = !!top && board.outline.some(l => toLoop(a, b, l) + r <= top.edgeClearance)
    if (top && !out && !rim && top.net === net && (!pad || (pad.join?.how ?? top.connect) !== 'none') && !crowd(layer, net, a, b, ring + top.clearance)) return true
    if (tracks.get(k)?.some(t => segSeg(t.a, t.b, a, b).d <= t.r + r)) return true
    return !!zones.get(k)?.some(z => [m, a, b].some(p => p.x >= z.box[0] && p.x <= z.box[2] && p.y >= z.box[1] && p.y <= z.box[3] && pointInPoly(p.x, p.y, z.poly) && !z.holes.some(h => pointInPoly(p.x, p.y, h))))
  }
}
const hasBare = (b: Board) => b.vias.some(v => v.bare?.length) || b.footprints.some(f => f.pads.some(p => p.bare?.length))
/** Kupferlagen in der Reihenfolge der Platine, dahinter die übrigen (Lötstopp, Paste) */
const sorted = (b: Board, ls: string[]) => [...b.copperLayers.filter(l => ls.includes(l)), ...ls.filter(l => !b.copperLayers.includes(l))]

/** Setzt Restringe wieder ein, wo inzwischen eigenes Kupfer an der Hülse liegt. Unverändert zurück, wenn nichts zu tun ist. */
export function restoreRings(board: Board): Board {
  if (!hasBare(board)) return board
  const on = contact(board)
  let changed = false
  const less = (bare: string[], used: (l: string) => boolean) => { const keep = bare.filter(l => !used(l)); if (keep.length === bare.length) return null; changed = true; return keep }
  const vias = board.vias.map(v => {
    if (!v.bare?.length || !v.net) return v
    const k = less(v.bare, l => on(l, v.net, v.at, v.at, v.drill / 2, undefined, v.d / 2)); if (!k) return v
    const { bare: _, ...rest } = v; return k.length ? { ...rest, bare: k } : rest
  })
  const footprints = board.footprints.map(f => !f.pads.some(p => p.bare?.length) ? f : { ...f, pads: f.pads.map(p => {
    if (!p.bare?.length || !p.net) return p
    const x = drillAxis(p), k = less(p.bare, l => on(l, p.net, x.a, x.b, x.r, p, Math.max(x.r, Math.min(p.size.x, p.size.y) / 2))); if (!k) return p
    const back = p.bare.filter(l => !k.includes(l)), { bare: _, ...rest } = p
    return { ...rest, layers: sorted(board, [...p.layers, ...back]), ...(k.length ? { bare: k } : {}) }
  }) })
  return changed ? { ...board, vias, footprints } : board
}

/**
 * Lässt die Restringe auf Lagen ohne eigenen Anschluss weg. `lagen` nennt je Via bzw. Pad die Lagen, die in Frage kommen
 * (leer = Ring bleibt überall).
 */
export function trimRings(board: Board, lagen: { via: (v: Via, i: number) => string[]; pad: (p: Pad) => string[] }): Board {
  const on = contact(board)
  const vias = board.vias.map((v, i) => { const bare = lagen.via(v, i).filter(l => viaOn(v, l, board) && !(v.net && on(l, v.net, v.at, v.at, v.d / 2))); return bare.length ? { ...v, bare } : v })
  const footprints = board.footprints.map(f => ({ ...f, pads: f.pads.map(p => {
    if (p.type !== 'thru' || !p.drill) return p
    const x = drillAxis(p), r = Math.min(p.size.x, p.size.y) / 2, bare = lagen.pad(p).filter(l => p.layers.includes(l) && !(p.net && on(l, p.net, x.a, x.b, Math.max(r, x.r), p)))
    return bare.length ? { ...p, layers: p.layers.filter(l => !bare.includes(l)), bare } : p
  }) }))
  return { ...board, vias, footprints }
}
