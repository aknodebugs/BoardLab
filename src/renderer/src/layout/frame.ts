// Layout-Editor: Auswahlfilter und Auswahlrahmen. Nach rechts gezogen wählt der Rahmen nur, was ganz darin liegt,
// nach links gezogen auch alles, was er berührt.
import type { Board, Vec2 } from '@core/model'
import { padOutline, pointInPoly } from '@core/geom'
import { segSeg } from '@core/edit/copper'
import type { Pick } from '@core/edit/edit'
import { allowed, bodyBox, trackPts } from './pick'
import type { PickPrefs } from './prefs'

interface Box { x0: number; y0: number; x1: number; y1: number }
/** kleinster Abstand einer Strecke zum Rechteck (0 = schneidet oder liegt darin) */
function boxDist(r: Box, a: Vec2, b: Vec2): number {
  if ((a.x >= r.x0 && a.x <= r.x1 && a.y >= r.y0 && a.y <= r.y1) || (b.x >= r.x0 && b.x <= r.x1 && b.y >= r.y0 && b.y <= r.y1)) return 0
  const c = [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }]
  return Math.min(...c.map((q, i) => segSeg(a, b, q, c[(i + 1) % 4]).d))
}
const polyTouches = (r: Box, pts: Vec2[]) => pts.some((q, i) => boxDist(r, q, pts[(i + 1) % pts.length]) <= 1e-9) || pointInPoly(r.x0, r.y0, pts)

/** Was der Rahmen von p nach q wählt; touch: auch angeschnittene Teile */
export function framePicks(b: Board, p: Vec2, q: Vec2, touch: boolean, visible: Set<string>, active: string, f: PickPrefs): Pick[] {
  const r: Box = { x0: Math.min(p.x, q.x), x1: Math.max(p.x, q.x), y0: Math.min(p.y, q.y), y1: Math.max(p.y, q.y) }
  const inside = (v: Vec2, g: number) => v.x - g >= r.x0 && v.x + g <= r.x1 && v.y - g >= r.y0 && v.y + g <= r.y1
  const out: Pick[] = [], take = (k: Pick) => { if (allowed(b, k, visible, active, f)) out.push(k) }
  if (f.part) b.footprints.forEach((fp, i) => {
    const [x0, y0, x1, y1] = bodyBox(fp)
    if (x0 >= r.x0 && x1 <= r.x1 && y0 >= r.y0 && y1 <= r.y1) { take({ k: 'fp', i }); return }
    if (!touch || x1 < r.x0 || x0 > r.x1 || y1 < r.y0 || y0 > r.y1) return
    // gerade eingebaut zählt der Körper; schräg eingebaut ragt sein Rechteck weit hinaus, dort zählen die Pads
    if (fp.rot % 90 === 0 || !fp.pads.length || fp.pads.some(d => polyTouches(r, padOutline(d)))) take({ k: 'fp', i })
  })
  if (f.track) b.tracks.forEach((t, i) => {
    const pts = trackPts(t)
    if (touch ? pts.some((v, k) => k > 0 && boxDist(r, pts[k - 1], v) <= t.w / 2) : pts.every(v => inside(v, t.w / 2))) take({ k: 'track', i })
  })
  if (f.via) b.vias.forEach((v, i) => {
    const dx = Math.max(r.x0 - v.at.x, 0, v.at.x - r.x1), dy = Math.max(r.y0 - v.at.y, 0, v.at.y - r.y1)
    if (touch ? Math.hypot(dx, dy) <= v.d / 2 : inside(v.at, v.d / 2)) take({ k: 'via', i })
  })
  return out
}
/** Zieht der Rahmen auf dem Bildschirm nach links (= berührt)? */
export const isTouch = (sx0: number, sx1: number) => sx1 < sx0

/** Ecke unter dem Punkt: die beiden Abschnitte, die dort zusammenstoßen (für „Abschnitte und Ecken") */
export function cornerAt(b: Board, i: number, p: Vec2, tol: number): number[] | null {
  const t = b.tracks[i]; if (!t) return null
  for (const e of [t.a, t.b]) {
    if (Math.hypot(e.x - p.x, e.y - p.y) > Math.max(tol, t.w / 2)) continue
    const k = b.tracks.flatMap((o, j) => j !== i && o.layer === t.layer && o.net === t.net && [o.a, o.b].some(v => Math.hypot(v.x - e.x, v.y - e.y) < 1e-3) ? [j] : [])
    if (k.length === 1) return [i, k[0]]
  }
  return null
}
