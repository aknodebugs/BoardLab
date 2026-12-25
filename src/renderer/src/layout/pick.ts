// Layout-Editor, Treffer: Ein Klick wählt ein Bauteil nur, wenn er wirklich auf Pads oder Körper trifft.
// Courtyard und Sperrflächen (z. B. der Antennen-Freiraum eines Funkmoduls) zählen nicht – sie ragen oft weit über das Bauteil und die Platine hinaus.
import { viaLayers, type Board, type Footprint, type Pad, type Track, type Vec2 } from '@core/model'
import { arcPoints, distToSegment, padOutline, pointInPoly } from '@core/geom'
import type { Pick } from '@core/edit/edit'
import type { PickPrefs } from './prefs'

type Box = [number, number, number, number]
const cache = new WeakMap<Footprint, { x: number; y: number; rot: number; n: number; box: Box }>()

/**
 * Körper eines Bauteils als Rechteck: Pads und Gehäuseumriss (Fab-Lage). Fehlt der Gehäuseumriss, zählt der Bestückungsdruck.
 * Der Courtyard bleibt immer außen vor. Dient zum Anklicken, für den Auswahlrahmen und das Aufleuchten.
 */
export function bodyBox(f: Footprint): Box {
  const hit = cache.get(f); if (hit && hit.x === f.at.x && hit.y === f.at.y && hit.rot === f.rot && hit.n === f.graphics.length) return hit.box
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  const ext = (p: Vec2) => { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y }
  for (const p of f.pads) for (const q of padOutline(p)) ext(q)
  const add = (re: RegExp) => {
    let n = 0
    for (const g of f.graphics) {
      if (!re.test(g.layer)) continue
      const s = g.shape; n++
      if (s.t === 'line') { ext(s.a); ext(s.b) } else if (s.t === 'arc') { ext(s.a); ext(s.m); ext(s.b) }
      else if (s.t === 'circle') { ext({ x: s.c.x - s.r, y: s.c.y - s.r }); ext({ x: s.c.x + s.r, y: s.c.y + s.r }) } else s.pts.forEach(ext)
    }
    return n
  }
  if (!add(/\.Fab$/)) add(/\.SilkS$/)
  const box: Box = x0 > x1 ? [f.at.x - 0.5, f.at.y - 0.5, f.at.x + 0.5, f.at.y + 0.5] : [x0, y0, x1, y1]
  cache.set(f, { x: f.at.x, y: f.at.y, rot: f.rot, n: f.graphics.length, box })
  return box
}

/** Kupferlagen eines Bauteils: die seiner Pads, ohne Pads die Seite, auf der es sitzt */
export function partLayers(f: Footprint, all: string[]): Set<string> {
  const s = new Set<string>()
  for (const p of f.pads) for (const l of padLayers(p, all)) s.add(l)
  if (!s.size) s.add(f.side === 'bottom' ? all[all.length - 1] : all[0])
  return s
}
const padLayers = (p: Pad, all: string[]) => p.type === 'np_thru' || p.layers.includes('*.Cu') ? all : p.layers.filter(l => l.endsWith('.Cu'))
/** Darf das Element gewählt werden? Filter, sichtbare Lagen und „nur aktive Lage" */
export function allowed(b: Board, p: Pick, visible: Set<string>, active: string, f: PickPrefs): boolean {
  if (!f[p.k === 'fp' ? 'part' : p.k]) return false
  const on = seenOn(visible, active, f)
  if (p.k === 'track') return on(b.tracks[p.i].layer)
  if (p.k === 'via') return viaLayers(b.vias[p.i], b.copperLayers).some(on)
  return [...partLayers(b.footprints[p.i], b.copperLayers)].some(on)
}
const seenOn = (visible: Set<string>, active: string, f: PickPrefs) => f.activeOnly ? (l: string) => l === active && visible.has(l) : (l: string) => visible.has(l)
export const trackPts = (t: Track) => t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]
/** Abstand zum Rand der Leiterbahn (auch Bögen), negativ = darin */
const edgeDist = (t: Track, p: Vec2) => { const q = trackPts(t); let d = Infinity; for (let i = 1; i < q.length; i++) d = Math.min(d, distToSegment(p, q[i - 1], q[i])); return d - t.w / 2 }

/**
 * Was liegt unter dem Punkt? Via, Leiterbahn (aktive Lage zuerst), Pad, zuletzt das kleinste Bauteil, dessen Körper-Rechteck (plus Fangweite
 * tol) den Punkt enthält. Gewählt wird nur, was sichtbar ist und der Auswahlfilter zulässt; Courtyard oder Sperrfläche daneben trifft nichts.
 */
export function pickHit(b: Board, p: Vec2, tol: number, visible: Set<string>, active: string, f: PickPrefs): Pick | null {
  const ok = (k: Pick) => allowed(b, k, visible, active, f), on = seenOn(visible, active, f)
  if (f.via) for (let i = b.vias.length - 1; i >= 0; i--) { const v = b.vias[i]; if (Math.hypot(v.at.x - p.x, v.at.y - p.y) <= v.d / 2 + tol && ok({ k: 'via', i })) return { k: 'via', i } }
  if (f.track) {
    let best = -1, bestD = Infinity
    b.tracks.forEach((t, i) => {
      if (!on(t.layer)) return
      const d = edgeDist(t, p); if (d > tol) return
      const q = d - (t.layer === active ? 1000 : 0); if (q < bestD) { bestD = q; best = i }
    })
    if (best >= 0) return { k: 'track', i: best }
  }
  if (!f.part) return null
  for (let i = b.footprints.length - 1; i >= 0; i--) if (b.footprints[i].pads.some(d => d.type !== 'np_thru' && padLayers(d, b.copperLayers).some(on) && pointInPoly(p.x, p.y, padOutline(d)))) return { k: 'fp', i }
  let fb = -1, area = Infinity
  b.footprints.forEach((g, i) => {
    const [x0, y0, x1, y1] = bodyBox(g)
    if (p.x >= x0 - tol && p.x <= x1 + tol && p.y >= y0 - tol && p.y <= y1 + tol && (x1 - x0) * (y1 - y0) < area && ok({ k: 'fp', i })) { area = (x1 - x0) * (y1 - y0); fb = i }
  })
  return fb >= 0 ? { k: 'fp', i: fb } : null
}
