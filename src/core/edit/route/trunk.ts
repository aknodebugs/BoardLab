// Versorgung mit hohem Strom als Fläche: Verhandelt wird mit der Sollbreite, an Engstellen darf die Bahn bis TRUNK schmaler
// werden. Wo das nötig war, legt sich eine Leistungsfläche in Sollbreite um sie. Die Fläche hält den Regelabstand selbst
// ein und nutzt allen Platz; ob das Kupfer dort breit genug ist, misst die Regelprüfung (stripWidth).
import type { Board, Track, Vec2 } from '../../model'
import { CL } from '../../clip'
import { pointInPoly } from '../../geom'
import { checkLayout } from '../copper'
import { newPour } from '../edit'
import { refillZones } from '../pour'

/** So schmal darf eine Bahn mit größerer Sollbreite an Engstellen werden (mm, Richtwert), wenn eine Leistungsfläche dazukommt */
export const TRUNK = 1.2
const S = 1e4, TK = +(process.env.TK ?? 0.5)

/** Flächen in Sollbreite um die neuen Bahnen der breiten Netze. Zerfiele dadurch etwas anderes, bleibt es bei der Bahn. */
export function addTrunks(board: Board, before: Set<Track>, width: (n: number) => number): Board {
  let b = board
  const nets = [...new Set(b.tracks.filter(t => !before.has(t) && t.net > 0 && width(t.net) > TRUNK + 1e-6 && t.w < width(t.net) - 1e-6).map(t => t.net))].sort((p, q) => width(q) - width(p))
  for (const n of nets) for (const layer of b.copperLayers) {
    const ts = b.tracks.filter(t => t.net === n && t.layer === layer && !before.has(t)); if (!ts.length) continue
    const co = new CL.ClipperOffset(2, 0.01 * S), out = new CL.Paths(), p = (v: Vec2) => ({ X: Math.round(v.x * S), Y: Math.round(v.y * S) })
    for (const t of ts) co.AddPath([p(t.a), p(t.b)], CL.JoinType.jtRound, CL.EndType.etOpenRound)
    co.Execute(out, width(n) * TK * S)
    // nur Außenkonturen: Löcher schließen sich, fremdes Kupfer darin spart die Füllung selbst aus
    const outer = (out as { X: number; Y: number }[][]).filter(q => CL.Clipper.Orientation(q)).map(q => q.map(v => ({ x: v.X / S, y: v.Y / S })))
    const pours = outer.map(o => ({ ...newPour(b, layer, n, o), connect: 'solid' as const, minWidth: 0.3, priority: 6, firm: true, trunk: true }))
    if (!pours.length) continue
    const next = refillZones({ ...b, pours: [...(b.pours ?? []), ...pours], edited: true }).board
    if (checkLayout(next).airwires.length <= checkLayout(b).airwires.length) b = next
  }
  return b
}

/** Breite des eigenen Kupfers quer zur Bahn an der schmalsten Stelle, wo sie in einer Leistungsfläche liegt; sonst ihre eigene Breite */
export function stripWidth(board: Board, t: Track): number {
  const zs = board.zones.filter(z => z.net === t.net && z.layer === t.layer && z.filled && z.pour !== undefined && board.pours?.[z.pour]?.firm)
  if (!zs.length || t.m) return t.w
  const L = Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y); if (L < 1e-6) return t.w
  const u = { x: (t.b.x - t.a.x) / L, y: (t.b.y - t.a.y) / L }, v = { x: -u.y, y: u.x }, n = Math.max(1, Math.ceil(L / 0.5))
  let min = Infinity
  for (let i = 0; i <= n; i++) {
    const c = { x: t.a.x + u.x * L * i / n, y: t.a.y + u.y * L * i / n }
    let w = t.w
    for (const z of zs) z.polys.forEach((poly, k) => {
      const holes = z.holes?.[k] ?? []; if (!pointInPoly(c.x, c.y, poly) || holes.some(h => pointInPoly(c.x, c.y, h))) return
      let up = Infinity, down = Infinity
      for (const loop of [poly, ...holes]) for (let j = 0; j < loop.length; j++) {
        const a = loop[j], e = loop[(j + 1) % loop.length], ex = e.x - a.x, ey = e.y - a.y, det = v.x * ey - v.y * ex; if (Math.abs(det) < 1e-12) continue
        const s = ((a.x - c.x) * ey - (a.y - c.y) * ex) / det, r = ((a.x - c.x) * v.y - (a.y - c.y) * v.x) / det
        if (r < 0 || r > 1) continue
        if (s >= 0) up = Math.min(up, s); else down = Math.min(down, -s)
      }
      if (up < Infinity && down < Infinity) w = Math.max(w, up + down)
    })
    min = Math.min(min, w)
  }
  return min
}
