// Einschnürung („Neck-down"): Eine breite Leiterbahn läuft bis kurz vor ein kleines Pad in voller Breite und das
// letzte Stück schmal ins Pad – so passt sie auf Feinraster-Pads, ohne Abstand zu den Nachbarpins zu verletzen.
import type { Board, Track, Vec2 } from '../model'
import { rulesOf } from '../rules'

const r4 = (v: number) => Math.round(v * 1e4) / 1e4
const eq = (a: Vec2, b: Vec2) => Math.abs(a.x - b.x) < 1e-4 && Math.abs(a.y - b.y) < 1e-4

/** Pad desselben Netzes (oder ohne Netz) mit Mittelpunkt an dieser Stelle auf der Lage – Größe für die Einschnürung. */
export function padAt(b: Board, at: Vec2, layer: string): { min: number; max: number } | null {
  for (const f of b.footprints) for (const p of f.pads) {
    if (!eq(p.at, at) || p.type === 'np_thru') continue
    if (p.type !== 'thru' && !p.layers.includes(layer)) continue
    return { min: Math.min(p.size.x, p.size.y), max: Math.max(p.size.x, p.size.y) }
  }
  return null
}

/** Schmale Breite für ein Pad: höchstens 80 % der kleineren Pad-Seite, auf 0,05 mm abgerundet, nie unter der Mindestbreite. */
export function neckWidth(b: Board, w: number, pad: { min: number }): number {
  const minW = rulesOf(b).trackWidth
  const t = Math.floor((pad.min * 0.8) / 0.05 + 1e-9) * 0.05
  return r4(Math.min(w, Math.max(minW, t)))
}

/** Polylinie ab Anfang um die Länge len kürzen: Teilungspunkt und beide Hälften. */
function splitAt(pts: Vec2[], len: number): [Vec2[], Vec2[]] {
  let rest = len
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], d = Math.hypot(b.x - a.x, b.y - a.y)
    if (d >= rest) {
      const f = d ? rest / d : 0, m = { x: r4(a.x + (b.x - a.x) * f), y: r4(a.y + (b.y - a.y) * f) }
      return [[...pts.slice(0, i), m].filter((p, k, arr) => k === 0 || !eq(p, arr[k - 1])), [m, ...pts.slice(i)].filter((p, k, arr) => k === 0 || !eq(p, arr[k - 1]))]
    }
    rest -= d
  }
  return [pts, [pts[pts.length - 1]]]
}
const total = (pts: Vec2[]) => pts.reduce((s, p, i) => i ? s + Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) : 0, 0)
const toTracks = (pts: Vec2[], layer: string, w: number, net: number): Track[] =>
  pts.slice(1).map((p, i) => ({ a: pts[i], b: p, w, layer, net })).filter(t => !eq(t.a, t.b))

/**
 * Leiterbahnstücke für einen Weg. Beginnt oder endet er in einem Pad, das schmaler als die Bahn ist, wird das Stück
 * am Pad schmal (Länge: halbe Pad-Länge + 0,6 mm, mindestens 1 mm); der Rest bleibt breit.
 */
export function neckedTracks(b: Board, pts: Vec2[], layer: string, w: number, net: number): { tracks: Track[]; necks: number } {
  if (pts.length < 2) return { tracks: [], necks: 0 }
  const L = total(pts)
  const start = padAt(b, pts[0], layer), end = padAt(b, pts[pts.length - 1], layer)
  const need = (p: { min: number; max: number } | null) => p && p.min < w - 1e-9 ? { w: neckWidth(b, w, p), len: Math.max(1, p.max / 2 + 0.6) } : null
  let ns = need(start), ne = need(end)
  if (ns && ns.w >= w) ns = null
  if (ne && ne.w >= w) ne = null
  // zu kurzer Weg: ganz schmal
  if ((ns ? ns.len : 0) + (ne ? ne.len : 0) >= L - 1e-6 && (ns || ne)) return { tracks: toTracks(pts, layer, Math.min(ns?.w ?? w, ne?.w ?? w), net), necks: 1 }
  const out: Track[] = []
  let mid = pts
  if (ns) { const [a, rest] = splitAt(mid, ns.len); out.push(...toTracks(a, layer, ns.w, net)); mid = rest }
  let tail: Vec2[] = []
  if (ne) { const [a, rest] = splitAt(mid, total(mid) - ne.len); mid = a; tail = rest }
  out.push(...toTracks(mid, layer, w, net))
  if (ne) out.push(...toTracks(tail, layer, ne.w, net))
  return { tracks: out, necks: (ns ? 1 : 0) + (ne ? 1 : 0) }
}
