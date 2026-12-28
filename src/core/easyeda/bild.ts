// Was sich zwischen zwei Ständen derselben Platine geändert hat, zum Einzeichnen: neue und entfernte Bahnen, Vias, verschobene Teile.
// Verglichen wird Kupfer, nicht Stücke: Andere Programme teilen Bahnen beim Speichern neu auf.
import { arcPoints, distToSegment } from '../geom'
import type { Board, Track, Vec2, Via } from '../model'

export interface Seg { layer: string; a: Vec2; b: Vec2; w: number }
export interface BoardDiff { added: Seg[]; removed: Seg[]; viasIn: Via[]; viasOut: Via[]; moved: { ref: string; from: Vec2; to: Vec2 }[]; partsIn: string[]; partsOut: { ref: string; at: Vec2 }[] }

const STEP = 0.2, NEAR = 0.06, SHORT = 0.05
const line = (t: Track) => t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]
/** Stücke von a, über denen in b keine gleich breite Bahn desselben Netzes liegt */
function only(a: Board, b: Board): Seg[] {
  const key = (x: Board, t: Track) => `${x.nets[t.net] ?? ''}|${t.layer}`, have = new Map<string, Seg[]>(), out: Seg[] = []
  for (const t of b.tracks) { const p = line(t), k = key(b, t), l = have.get(k) ?? []; for (let i = 1; i < p.length; i++) l.push({ layer: t.layer, a: p[i - 1], b: p[i], w: t.w }); have.set(k, l) }
  for (const t of a.tracks) {
    const p = line(t), l = (have.get(key(a, t)) ?? []).filter(s => Math.abs(s.w - t.w) < 0.01)
    for (let i = 1; i < p.length; i++) {
      const u = p[i - 1], v = p[i], len = Math.hypot(v.x - u.x, v.y - u.y), n = Math.max(1, Math.ceil(len / STEP)), at = (f: number): Vec2 => ({ x: u.x + (v.x - u.x) * f, y: u.y + (v.y - u.y) * f })
      let from = -1; const end = (j: number) => { if (from >= 0 && (j - from) / n * len > SHORT) out.push({ layer: t.layer, a: at(from / n), b: at(j / n), w: t.w }); from = -1 }
      for (let j = 0; j < n; j++) { const q = at((j + 0.5) / n); if (l.some(s => distToSegment(q, s.a, s.b) < NEAR)) end(j); else if (from < 0) from = j }
      end(n)
    }
  }
  return out
}
export function boardDiff(was: Board, now: Board): BoardDiff {
  const lone = (a: Board, b: Board) => { const grid = new Map<string, Via[]>(), k = (v: Vec2) => `${Math.round(v.x)} ${Math.round(v.y)}`; for (const v of b.vias) { const l = grid.get(k(v.at)); if (l) l.push(v); else grid.set(k(v.at), [v]) }
    return a.vias.filter(v => { for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) if (grid.get(`${Math.round(v.at.x) + dx} ${Math.round(v.at.y) + dy}`)?.some(w => Math.hypot(w.at.x - v.at.x, w.at.y - v.at.y) < 0.02 && (a.nets[v.net] ?? '') === (b.nets[w.net] ?? ''))) return false; return true }) }
  const old = new Map(was.footprints.filter(f => f.ref).map(f => [f.ref, f])), here = new Set(now.footprints.map(f => f.ref))
  return {
    added: only(now, was), removed: only(was, now), viasIn: lone(now, was), viasOut: lone(was, now),
    moved: now.footprints.flatMap(f => { const o = old.get(f.ref); return o && (Math.hypot(o.at.x - f.at.x, o.at.y - f.at.y) > 0.02 || Math.abs(((f.rot - o.rot) % 360 + 540) % 360 - 180) > 0.1 || o.side !== f.side) ? [{ ref: f.ref, from: o.at, to: f.at }] : [] }),
    partsIn: now.footprints.filter(f => f.ref && !old.has(f.ref)).map(f => f.ref), partsOut: was.footprints.filter(f => f.ref && !here.has(f.ref)).map(f => ({ ref: f.ref, at: f.at }))
  }
}
export const diffCount = (d: BoardDiff) => d.added.length + d.removed.length + d.viasIn.length + d.viasOut.length + d.moved.length + d.partsIn.length + d.partsOut.length
const some = (n: number, one: string, many: string) => n ? [`${n} ${n === 1 ? one : many}`] : []
/** In einer Zeile, was sich geändert hat */
export const diffText = (d: BoardDiff): string => [...some(d.moved.length, 'Teil verschoben', 'Teile verschoben'), ...some(d.partsIn.length, 'Teil neu', 'Teile neu'), ...some(d.partsOut.length, 'Teil entfernt', 'Teile entfernt'),
  ...some(d.added.length + d.viasIn.length, 'Stück Kupfer neu', 'Stück Kupfer neu'), ...some(d.removed.length + d.viasOut.length, 'Stück Kupfer entfernt', 'Stück Kupfer entfernt')].join(' · ')
