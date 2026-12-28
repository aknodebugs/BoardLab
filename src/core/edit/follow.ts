// Bauteil im Layout drehen oder wenden, und die angeschlossenen Bahnen gehen mit. Das letzte Stück jeder Bahn läuft neu zum Pad;
// geht das nur durch fremdes Kupfer, wird das Stück gelöst – die Verbindung steht dann als offen da statt als Kurzschluss.
import type { Board, Pad, Track, Vec2 } from '../model'
import { arcPoints, padOutline, pointInPoly } from '../geom'
import { forRouting } from '../rules'
import { flipFootprint, rotateFootprint, stretch } from './edit'
import { buildRouteGrid, routeAround } from './pathfind'
import { Clearance } from './route/clear'

export interface FollowResult { board: Board; /** neu geführte Endstücke */ led: number; /** gelöste Endstücke, die Verbindung ist jetzt offen */ cut: number }

/** Bahnenden, die in einem Pad des Bauteils sitzen: Pad-Nummer und die Lage des Punkts im Pad */
const onPad = (pads: Pad[], t: Track, p: Vec2) => pads.findIndex(q => q.net > 0 && q.net === t.net && q.type !== 'np_thru' && (q.type === 'thru' || q.layers.includes(t.layer)) && (Math.hypot(p.x - q.at.x, p.y - q.at.y) < 1e-3 || pointInPoly(p.x, p.y, padOutline(q))))

/** Bahnen am Bauteil i nachziehen, nachdem es sich von `was` nach `now` gedreht oder gewendet hat (Pads in gleicher Reihenfolge) */
function follow(was: Board, now: Board, i: number): FollowResult {
  const f0 = was.footprints[i], f1 = now.footprints[i]
  const ends = was.tracks.map(t => [onPad(f0.pads, t, t.a), onPad(f0.pads, t, t.b)] as const)
  if (!ends.some(e => e[0] >= 0 || e[1] >= 0)) return { board: now, led: 0, cut: 0 }
  // Das Ende gehört auf die neue Padmitte; war es seitlich im Pad, sitzt es danach sauber. Liegt das Pad jetzt auf der anderen Seite, bleibt die Bahn, wo sie ist
  const to = (p: Vec2, k: number, t: Track): Vec2 | null => { if (k < 0) return p; const q = f1.pads[k]; return q.type === 'thru' || q.layers.includes(t.layer) ? Math.hypot(q.at.x - f0.pads[k].at.x, q.at.y - f0.pads[k].at.y) < 1e-6 && pointInPoly(p.x, p.y, padOutline(q)) ? p : q.at : null }
  const touched = new Set(was.tracks.flatMap((_, k) => ends[k][0] >= 0 || ends[k][1] >= 0 ? [k] : []))
  const rest = { ...now, tracks: now.tracks.filter((_, k) => !touched.has(k)) }, cl = new Clearance(rest)
  const free = (l: Track[]) => l.every(t => { const pts = t.m ? arcPoints(t.a, t.m, t.b) : [t.a, t.b]; return pts.slice(1).every((p, k) => cl.free(t.layer, pts[k], p, t.w, t.net)) })
  const tracks: Track[] = [], extra: Track[] = [], done: Track[] = []
  let led = 0, cut = 0
  was.tracks.forEach((t, k) => {
    if (!touched.has(k)) { tracks.push(t); return }
    const a = to(t.a, ends[k][0], t), b = to(t.b, ends[k][1], t)
    let l: Track[] | null = null
    if (!a || !b) l = free([t]) ? [t] : null // Pad ist auf die andere Seite gewandert: Die Bahn bleibt liegen, solange sie nichts berührt
    else {
      const still = a === t.a && b === t.b, keepA = ends[k][0] < 0
      const ways = still ? [[t]] : [false, true].map(flip => stretch(t, a, b, keepA, !!now.rules?.anyAngle, flip))
      l = ways.find(w => free(w)) ?? null
      if (!l && Math.hypot(a.x - b.x, a.y - b.y) > 1e-6) {
        const r = routeAround(buildRouteGrid(forRouting({ ...rest, tracks: [...rest.tracks, ...done] }), t.net, t.w), t.layer, a, b, false), way = r.blocked ? null : r.pts.slice(1).flatMap((q, j) => Math.hypot(q.x - r.pts[j].x, q.y - r.pts[j].y) > 1e-6 ? [{ ...t, m: undefined, a: r.pts[j], b: q }] : [])
        if (way?.length && free(way)) l = way
      }
      if (l && !still) led++
    }
    if (!l) { cut++; return }
    for (const n of l) { cl.addTrack(n); done.push(n) }
    if (l.length) { tracks.push(l[0]); extra.push(...l.slice(1)) }
  })
  return { board: { ...now, tracks: [...tracks, ...extra] }, led, cut }
}

/** Dreht die Bauteile `list` um deg; ihre Bahnen gehen mit. Festgesetzte bleiben stehen. */
export function turnParts(b: Board, list: number[], deg: number): FollowResult { return each(b, list, (x, i) => rotateFootprint(x, i, deg)) }
/** Setzt die Bauteile `list` auf die andere Seite; Bahnen an durchgehenden Pads gehen mit. Festgesetzte bleiben. */
export function flipParts(b: Board, list: number[]): FollowResult { return each(b, list, flipFootprint) }
function each(b: Board, list: number[], go: (b: Board, i: number) => Board): FollowResult {
  let out = b, led = 0, cut = 0
  for (const i of list) { const f = out.footprints[i]; if (!f || f.locked) continue; const now = go(out, i); if (now === out) continue; const r = follow(out, now, i); out = r.board; led += r.led; cut += r.cut }
  return { board: out, led, cut }
}
