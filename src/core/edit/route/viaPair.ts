// Überlastete Vias verstärken: Führt ein Via nach der gerechneten Aufteilung (current/viaShare.ts) mehr, als es trägt, kommen weitere
// parallel dazu. Sie stehen in einer Reihe längs einer Bahn, die an diesem Via endet; auf der anderen Lage führt eine gleich breite
// Bahn bis zum letzten mit. Reicht eine etwas größere Bohrung an derselben Stelle, genügt die. Wirklich parallel sind sie nur so: Vias daneben auf einem anderen Stück derselben Bahn liegen in Reihe.
import type { Board, Track, Vec2, Via } from '../../model'
import { trackLoads, viaCurrent } from '../../current/ampacity'
import { viaPlatingOf } from '../../rules'
import { distToSegment } from '../../geom'
import { checkLayout } from '../copper'
import { refillZones } from '../pour'
import { Clearance } from './clear'

const SIZES = [{ d: 0.8, drill: 0.4 }, { d: 0.6, drill: 0.3 }], BIGGER = [{ d: 0.65, drill: 0.35 }, { d: 0.7, drill: 0.4 }, { d: 0.8, drill: 0.5 }, { d: 1, drill: 0.6 }], ROUNDS = 6, r4 = (v: number) => Math.round(v * 1e4) / 1e4

export function strengthenVias(board: Board, only?: ReadonlySet<number>): Board {
  let b = board
  // Der Strom teilt sich ungleich auf: Trägt ein Via nach dem Verstärken noch zu viel, kommt es noch einmal dran
  const given = new Map<Via, number>(), TRIES = 3, mark = (v: Via, n = (given.get(v) ?? 0) + 1) => given.set(v, n)
  for (let round = 0; round < ROUNDS; round++) {
    const l = trackLoads(b).filter(n => n.viaNet && n.current >= 1 && n.weakVias.length && (!only || only.has(n.net))); if (!l.length) break
    const cl = new Clearance(b), tracks: Track[] = [], vias: Via[] = [], swap = new Map<Via, Via>()
    for (const n of l) for (const i of n.weakVias) {
      const v = b.vias[i]; if ((given.get(v) ?? 0) >= TRIES) continue
      const own = viaCurrent(v.drill, 10, viaPlatingOf(b).mm), I = n.viaAmps?.get(i) ?? n.current, hit = b.tracks.filter(t => t.net === v.net && !t.m && [t.a, t.b].some(p => Math.hypot(p.x - v.at.x, p.y - v.at.y) < Math.max(0.05, v.d / 2)))
      // gegen den Stand dieser Runde: Ein Nachbar kann eben schon größer geworden sein
      cl.removeVia(v)
      const big = v.span ? undefined : BIGGER.find(s => s.drill > v.drill && viaCurrent(s.drill, 10, viaPlatingOf(b).mm) >= I * 1.02 && cl.viaFree(v.at, s.d, s.drill, v.net) && !onPad(b, v.at, s.d / 2))
      if (big) { const x: Via = { ...v, d: big.d, drill: big.drill }; swap.set(v, x); mark(x, (given.get(v) ?? 0) + 1); cl.addVia(x); continue }
      cl.addVia(v)
      let best: { at: Vec2[]; s: typeof SIZES[number]; t: Track; layer: string; w: number; miss: number } | null = null
      for (const t of hit) {
        const far = Math.hypot(t.a.x - v.at.x, t.a.y - v.at.y) > Math.hypot(t.b.x - v.at.x, t.b.y - v.at.y) ? t.a : t.b, L = Math.hypot(far.x - v.at.x, far.y - v.at.y); if (L < 0.5) continue
        const u = { x: (far.x - v.at.x) / L, y: (far.y - v.at.y) / L }
        for (const o of hit) if (o.layer !== t.layer) for (const s of SIZES) {
          const need = Math.ceil((I * 1.05 - own) / viaCurrent(s.drill, 10, viaPlatingOf(b).mm) - 1e-9), at: Vec2[] = []
          for (let d = v.d / 2 + s.d / 2 + 0.2; d <= L + 1e-9 && at.length < need; d += 0.05) {
            const p = { x: r4(v.at.x + u.x * d), y: r4(v.at.y + u.y * d) }, last = at[at.length - 1]
            if (last && Math.hypot(p.x - last.x, p.y - last.y) < s.d + 0.2) continue
            if (!cl.viaFree(p, s.d, s.drill, v.net) || onPad(b, p, s.d / 2) || !cl.free(o.layer, v.at, p, o.w, v.net)) { if (!cl.free(o.layer, v.at, p, o.w, v.net)) break; continue }
            at.push(p)
          }
          const miss = need - at.length; if (at.length && (!best || miss < best.miss)) best = { at, s, t, layer: o.layer, w: o.w, miss }
        }
      }
      mark(v)
      // Reicht die Reihe nicht, stehen die Vias rund um dieses, auf beiden Lagen mit eigener Bahn dorthin
      const ring = !best || best.miss > 0 ? ringOf(b, cl, v, hit, I, own) : null
      if (ring && (!best || ring.amps > best.at.length * viaCurrent(best.s.drill, 10, viaPlatingOf(b).mm))) {
        for (const t of ring.tracks) { tracks.push(t); cl.addTrack(t) }
        for (const x of ring.vias) { vias.push(x); mark(x, 2); cl.addVia(x) }
        continue
      }
      if (!best) continue
      const nt: Track = { layer: best.layer, a: { ...v.at }, b: best.at[best.at.length - 1], w: best.w, net: v.net }; tracks.push(nt); cl.addTrack(nt)
      for (const p of best.at) { const x: Via = { at: p, d: best.s.d, drill: best.s.drill, net: v.net }; vias.push(x); mark(x, 2); cl.addVia(x) }
    }
    if (!vias.length && !swap.size) break
    const x = refillZones({ ...b, tracks: [...b.tracks, ...tracks], vias: [...b.vias.map(v => swap.get(v) ?? v), ...vias], edited: true }).board
    if (checkLayout(x).airwires.length > checkLayout(b).airwires.length) break
    b = x
  }
  return b
}
/** Vias sternförmig um eines: acht Richtungen, je Richtung bis zu zwei, jedes mit Bahnen auf beiden Lagen. Wie viel jedes führt, rechnet die nächste Runde nach */
function ringOf(b: Board, cl: Clearance, v: Via, hit: readonly Track[], I: number, own: number): { vias: Via[]; tracks: Track[]; amps: number } | null {
  const widest = (l: string) => Math.max(...hit.filter(t => t.layer === l).map(t => t.w)), layers = [...new Set(hit.map(t => t.layer))]; if (layers.length < 2 || v.span) return null
  let best: { vias: Via[]; tracks: Track[]; amps: number } | null = null
  for (const s of [...SIZES, { d: 1, drill: 0.6 }]) {
    const cap = viaCurrent(s.drill, 10, viaPlatingOf(b).mm), need = Math.ceil((I * 1.05 - own) / cap - 1e-9), vias: Via[] = [], tracks: Track[] = [], first = v.d / 2 + s.d / 2 + 0.2, step = s.d + 0.2
    for (const far of [0, 1]) for (const [x, y] of [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]]) {
      if (vias.length >= need) break
      const k = first + far * step, p = { x: r4(v.at.x + x * k), y: r4(v.at.y + y * k) }
      if (!cl.viaFree(p, s.d, s.drill, v.net) || onPad(b, p, s.d / 2) || vias.some(o => Math.hypot(o.at.x - p.x, o.at.y - p.y) < step - 1e-6) || !layers.every(l => cl.free(l, v.at, p, widest(l), v.net))) continue
      vias.push({ at: p, d: s.d, drill: s.drill, net: v.net }); for (const l of layers) tracks.push({ layer: l, a: { ...v.at }, b: p, w: widest(l), net: v.net })
    }
    const amps = Math.min(vias.length, need) * cap; if (vias.length && (!best || Math.min(amps, I) > Math.min(best.amps, I) + 1e-6)) best = { vias, tracks, amps }
  }
  return best
}
/** Via im SMD-Pad: Das Lot liefe in die Bohrung */
const onPad = (b: Board, c: Vec2, r: number) => b.footprints.some(f => f.pads.some(p => p.type === 'smd' && distToSegment(c, p.at, p.at) < Math.hypot(p.size.x, p.size.y) / 2 + r && inBox(p, c, r)))
const inBox = (p: Board['footprints'][number]['pads'][number], c: Vec2, r: number) => { const a = p.rot * Math.PI / 180, dx = c.x - p.at.x, dy = c.y - p.at.y; return Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) < p.size.x / 2 + r && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) < p.size.y / 2 + r }
