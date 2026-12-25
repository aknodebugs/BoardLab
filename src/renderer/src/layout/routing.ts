// Layout-Editor, Verlegen von Hand: Ziel unter dem Mauszeiger, Übernahme frei gezogener Netze, 45°-Weg mit Schieben bzw. Ausweichen
// und automatischer Lagenwechsel über ein Via. Die Zwischenspeicher (Refs) gehören der Komponente.
import type { Board, Vec2 } from '@core/model'
import { addTracks, addVia, corner45, isFreeNet, mergeNet, snapAt, type SnapHit } from '@core/edit/edit'
import { buildRouteGrid, routeAround, viaFits, type RouteGrid } from '@core/edit/pathfind'
import { neckedTracks } from '@core/edit/neck'
import { shoveRoute, type ShoveResult } from '@core/edit/shove'
import { forRouting } from '@core/rules'
import type { View } from '../viewXform'
import type { Route } from './geo'

export type RoutePath = { pts: Vec2[]; detour: boolean; blocked: boolean; shove?: ShoveResult }
/**
 * Lagenwechsel ohne Nachdenken: sucht nahe am Ziel einen Platz, an dem das Via passt, verlegt bis dorthin auf der
 * aktuellen Lage und vom Via auf der Ziellage weiter. Bevorzugt kurze Wege; nichts wird gegen die Regeln gesetzt.
 */
export type ViaPlan = { board: Board; at: Vec2; legs: { pts: Vec2[]; layer: string }[] }

/** Zwischenspeicher der Wegsuche (useRef in der Komponente) */
export interface RouteCaches {
  adoptRef: { current: { src: Board; key: string; b: Board } | null }
  lastPath: { current: { key: string; r: RoutePath } | null }
  lastPathGrid: { current: unknown }
  /** Sperrkarten für andere Netze und für den Mindestabstand (tight), die jüngsten zuerst */
  altGrid: { current: { b: Board; net: number; w: number; tight: boolean; g: RouteGrid }[] }
  viaPlanRef: { current: { key: string; b: Board; plan: ViaPlan | null } | null }
}

/** Wegsuche für den aktuellen Stand der Komponente; wird bei jedem Renderdurchgang neu gebunden. */
export function routeTools(o: RouteCaches & {
  board: Board; view: { readonly current: View }; visible: Set<string>; snapG(p: Vec2): Vec2
  diagFirst: boolean; shove: boolean; avoid: boolean; route: Route | null; rgrid: RouteGrid | null; viaSize: { d: number; drill: number }
}) {
  const { board, view, visible, snapG, diagFirst, shove, avoid, route, rgrid, viaSize, adoptRef, lastPath, lastPathGrid, altGrid, viaPlanRef } = o
  const routeTarget = (p: Vec2, r: Route): { at: Vec2; hit: SnapHit | null } => {
    const tol = 8 / view.current.s, lay = new Set([r.layer])
    let hit = snapAt(board, p, tol, lay, freeRoute(r) ? undefined : r.net, true)
    // eine frei gezogene Bahn („Frei-n“) darf jede Bahn als Ziel haben – sie geht dann im Netz dieser Bahn auf
    if (!hit) { const any = snapAt(board, p, tol, lay); if (any && isFreeNet(board, any.net)) hit = any }
    return { at: hit ? hit.at : snapG(p), hit }
  }
  /** frei gezogene Bahn (eigenes Netz „Frei-n“) – endet sie auf Kupfer mit Netz, übernimmt der ganze Zug dieses Netz */
  const freeRoute = (r: Route) => !!r.free || isFreeNet(board, r.net)
  /** Bahn und Platine für das nächste Stück: Ziel mit fremdem Netz → der frei gezogene Zug gehört schon jetzt zu dessen Netz */
  const adoptTarget = (r: Route, hit: SnapHit | null): { r: Route; b: Board } => {
    const tn = hit?.net ?? 0
    if (!tn || tn === r.net) return { r, b: board }
    if (!freeRoute(r)) {
      // Ziel ist frei gezogen: es geht im Netz dieser Bahn auf
      if (!isFreeNet(board, tn)) return { r, b: board }
      const key = [tn, r.net].join('>'), c = adoptRef.current
      const b = c && c.src === board && c.key === key ? c.b : mergeNet(board, tn, r.net)
      adoptRef.current = { src: board, key, b }
      return { r, b }
    }
    const key = [r.net, tn].join('>'), c = adoptRef.current
    const b = r.free ? board : c && c.src === board && c.key === key ? c.b : mergeNet(board, r.net, tn)
    if (!r.free) adoptRef.current = { src: board, key, b }
    return { r: { ...r, net: tn, free: undefined }, b }
  }
  /**
   * Weg vom letzten Knick zum Ziel: der gewohnte 45°-Knick. Liegen fremde Leiterbahnen im Weg, werden sie
   * weggeschoben (Push-and-Shove); geht das nicht, läuft die Bahn außen herum (Hindernissen ausweichen).
   */
  const routePts = (r: Route, to: Vec2, bb: Board = board): RoutePath => {
    const key = [r.layer, r.from.x, r.from.y, to.x, to.y, diagFirst, r.w, r.net, shove, avoid].join('|')
    if (lastPath.current?.key === key && lastPathGrid.current === bb) return lastPath.current.r
    let res: RoutePath | null = null
    // zuerst mit dem Standardabstand, nur ohne Weg mit dem Mindestabstand der Regeln
    const soft = forRouting(bb), stages = soft === bb ? [bb] : [soft, bb]
    if (shove) for (const sb of stages) {
      for (const df of [diagFirst, !diagFirst]) {
        const pts = [r.from, corner45(r.from, to, df), to]
        const sr = shoveRoute(sb, { layer: r.layer, net: r.net, w: r.w, pts })
        if (sr.ok) { res = { pts, detour: false, blocked: false, shove: sr.pushed ? { ...sr, board: { ...sr.board, rules: bb.rules } } : undefined }; break }
      }
      if (res) break
    }
    const gridOf = (tight: boolean): RouteGrid => {
      const hit = altGrid.current.find(c => c.b === bb && c.net === r.net && c.w === r.w && c.tight === tight)
      if (hit) return hit.g
      const g = buildRouteGrid(tight ? bb : soft, r.net, r.w)
      altGrid.current = [{ b: bb, net: r.net, w: r.w, tight, g }, ...altGrid.current.slice(0, 2)]
      return g
    }
    // Ausweichen: eigenes Raster, wenn die Bahn gerade ein anderes Netz übernimmt (frei gezogen, Ziel mit Netz)
    let grid = rgrid
    if (avoid && !res && (bb !== board || r.net !== route?.net)) grid = gridOf(false)
    if (!res && grid) {
      res = routeAround(grid, r.layer, r.from, to, diagFirst)
      if (res.blocked && soft !== bb) { const t = routeAround(gridOf(true), r.layer, r.from, to, diagFirst); if (!t.blocked) res = t }
    }
    if (!res) res = { pts: [r.from, corner45(r.from, to, diagFirst), to], detour: false, blocked: false }
    lastPath.current = { key, r: res }; lastPathGrid.current = bb
    return res
  }
  /** Ziel auf einer anderen Lage (Pad, Bahn) desselben Netzes unter dem Mauszeiger – dorthin geht es nur über ein Via. */
  const crossTarget = (p: Vec2, r: Route): SnapHit | null => {
    if (board.copperLayers.length < 2 || routeTarget(p, r).hit) return null
    const far = snapAt(board, p, 8 / view.current.s, visible, r.net)
    return far?.layer && far.layer !== r.layer && far.net === r.net ? far : null
  }
  /**
   * Lagenwechsel ohne Nachdenken: Endet das Ziel als Bahn auf der anderen Lage, sitzt das Via direkt dort. Bei einem Pad
   * sucht BoardLab nahe am Ziel einen Platz, an dem das Via passt, verlegt bis dorthin auf der aktuellen Lage und vom Via
   * auf der Ziellage weiter. Bevorzugt kurze Wege; nichts wird gegen die Regeln gesetzt. Ergebnis wird für die Vorschau gemerkt.
   */
  const autoVia = (r: Route, to: SnapHit): ViaPlan | null => {
    const key = [r.layer, r.from.x, r.from.y, r.w, r.net, to.at.x, to.at.y, to.layer, to.kind, diagFirst, viaSize.d, viaSize.drill, shove, avoid, [...visible].join()].join('|')
    const c0 = viaPlanRef.current
    if (c0 && c0.key === key && c0.b === board) return c0.plan
    const L = to.layer!
    const cands: Vec2[] = []
    if (to.kind === 'track') cands.push(to.at) // Via direkt auf die Bahn der anderen Lage
    const ring: Vec2[] = []
    for (const d of [1.0, 1.27, 1.6, 2.0, 2.54, 3.2, 4.0]) for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4, q = snapG({ x: to.at.x + d * Math.cos(a), y: to.at.y + d * Math.sin(a) })
      if (!ring.some(c => c.x === q.x && c.y === q.y)) ring.push(q)
    }
    const len = (q: Vec2) => Math.hypot(q.x - r.from.x, q.y - r.from.y) + 2 * Math.hypot(q.x - to.at.x, q.y - to.at.y)
    ring.sort((a, b) => len(a) - len(b)); cands.push(...ring)
    let plan: ViaPlan | null = null
    for (const at of cands) {
      if (!viaFits(board, at, r.net, viaSize).ok) continue
      const a = routePts(r, at); if (a.blocked) continue
      const b0 = a.shove ? a.shove.board : board
      let nb = addTracks(b0, neckedTracks(b0, a.pts, r.layer, r.w, r.net).tracks)
      nb = addVia(nb, { at, d: viaSize.d, drill: viaSize.drill, net: r.net })
      if (at.x === to.at.x && at.y === to.at.y) { plan = { board: nb, at, legs: [{ pts: a.pts, layer: r.layer }] }; break }
      const pts = [at, corner45(at, to.at, diagFirst), to.at]
      const sr = shoveRoute(nb, { layer: L, net: r.net, w: r.w, pts })
      if (!sr.ok) continue
      const b1 = sr.pushed ? sr.board : nb
      plan = { board: addTracks(b1, neckedTracks(b1, pts, L, r.w, r.net).tracks), at, legs: [{ pts: a.pts, layer: r.layer }, { pts, layer: L }] }
      break
    }
    viaPlanRef.current = { key, b: board, plan }
    return plan
  }
  return { routeTarget, freeRoute, adoptTarget, routePts, crossTarget, autoVia }
}
export type RouteTools = ReturnType<typeof routeTools>
