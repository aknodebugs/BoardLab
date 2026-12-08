// Layout-Editor, Treffer: Ein Klick wählt ein Bauteil nur, wenn er wirklich auf Pads oder Körper trifft.
// Courtyard und Sperrflächen (z. B. der Antennen-Freiraum eines Funkmoduls) zählen nicht – sie ragen oft weit über das Bauteil und die Platine hinaus.
import type { Board, Footprint, Vec2 } from '@core/model'
import { padPolygon, pointInPoly } from '@core/geom'
import { pickAt, type Pick } from '@core/edit/edit'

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
  for (const p of f.pads) for (const q of padPolygon(p.at, p.size, p.rot, p.shape, p.rratio)) ext(q)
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

/**
 * Was liegt unter dem Punkt? Wie pickAt (Via, Leiterbahn, Pad), ein Bauteil ohne Pad-Treffer aber nur über seinen Körper:
 * das kleinste Bauteil, dessen Körper-Rechteck (plus Fangweite tol) den Punkt enthält. Ein Klick in Courtyard oder Sperrfläche daneben trifft nichts.
 */
export function pickHit(b: Board, p: Vec2, tol: number, visible: Set<string>, active: string): Pick | null {
  const pk = pickAt(b, p, tol, visible, active)
  if (!pk || pk.k !== 'fp') return pk
  const f = b.footprints[pk.i]
  if (f.pads.some(pd => pd.type !== 'np_thru' && pointInPoly(p.x, p.y, padPolygon(pd.at, pd.size, pd.rot, pd.shape, pd.rratio)))) return pk
  let best = -1, area = Infinity
  b.footprints.forEach((g, i) => {
    const [x0, y0, x1, y1] = bodyBox(g)
    if (p.x >= x0 - tol && p.x <= x1 + tol && p.y >= y0 - tol && p.y <= y1 + tol && (x1 - x0) * (y1 - y0) < area) { area = (x1 - x0) * (y1 - y0); best = i }
  })
  return best >= 0 ? { k: 'fp', i: best } : null
}
