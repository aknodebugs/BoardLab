// Layout-Editor, Zeichnen: Platine, Strom- und Abstandsmarken, Auswahl, Vorschauen (Verlegen, Bündel, Mäander, Umriss, Bauteil) und Aufleuchten
import type { Board, Track, Vec2 } from '@core/model'
import { arcPoints } from '@core/geom'
import type { DrcResult } from '@core/drc'
import type { NetLoad } from '@core/current/ampacity'
import { boardCornerAt, filletCorner } from '@core/edit/fillet'
import { moveItems, snapAt, type Pick } from '@core/edit/edit'
import { bundleRoutes, type BundleStart } from '@core/edit/routeTools'
import { neckedTracks } from '@core/edit/neck'
import { toScreen, viewMatrix, type View } from '../viewXform'
import type { useTestpoints } from '../testpointTool'
import type { useCornerRound, useLabels } from '../labelTool'
import type { useSketch } from '../sketchMode'
import { BG, FLASH_MS, layerColor, polyPath, shapePath, type Bundle, type Geo, type Ptr, type Route, type Tool } from './geo'
import type { RouteTools } from './routing'
import type { Flash } from './useFlash'
import { bodyBox } from './pick'

/** Alles, was das Zeichnen braucht: Werte des laufenden Renderdurchgangs und die Refs der Ansicht (zur Zeichenzeit gelesen) */
export interface DrawState {
  canvas: { readonly current: HTMLCanvasElement | null }; view: { readonly current: View }; ptr: { readonly current: Ptr | null }
  hover: { readonly current: Vec2 | null }; flashRef: { readonly current: Flash | null }
  board: Board; geo: Geo; hiGeo: Geo | null; grid: number; hidden: Set<string>; visible: Set<string>; active: string; tool: Tool; skLayer: string
  previewColor: string | null; selNet: number; hi: number; loads: NetLoad[]; check: DrcResult; netCols: (string | undefined)[] | null
  selPour: number; picks: Pick[]; draft: Vec2[] | null; fillet: { on: boolean; r: number }; cornerHandles: [number, number][]
  meaPts: Vec2[] | null; meaTrack: Track | null; bundle: Bundle | null; diagFirst: boolean; route: Route | null; viaSize: { d: number; drill: number }
  placing: unknown; ghost: { pads: Path2D; silk: Path2D } | null; placeRot: number
  dragDelta(s: { d: Vec2; fp: number }): Vec2; snapG(p: Vec2): Vec2; bundlePath(b: { path: Vec2[] }, to: Vec2): Vec2[]; bundleGap(starts: BundleStart[]): number
  crossTarget: RouteTools['crossTarget']; autoVia: RouteTools['autoVia']; routeTarget: RouteTools['routeTarget']; adoptTarget: RouteTools['adoptTarget']; routePts: RouteTools['routePts']
  tps: ReturnType<typeof useTestpoints>; corners: ReturnType<typeof useCornerRound>; labs: ReturnType<typeof useLabels>; skt: ReturnType<typeof useSketch>
}

/** Zeichnet die ganze Layout-Ansicht neu (wird über requestAnimationFrame gebündelt aufgerufen). */
export function drawLayout(s: DrawState) {
  const { canvas, view, ptr, hover, flashRef, board, geo, hiGeo, grid, hidden, visible, active, tool, skLayer, previewColor, selNet, hi, loads, check, netCols,
    selPour, picks, draft, fillet, cornerHandles, meaPts, meaTrack, bundle, diagFirst, route, viaSize, placing, ghost, placeRot,
    dragDelta, snapG, bundlePath, bundleGap, crossTarget, autoVia, routeTarget, adoptTarget, routePts, tps, corners, labs, skt } = s
  const c = canvas.current; if (!c) return
  const ctx = c.getContext('2d')!, dpr = window.devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight
  if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr) }
  const v = view.current, px = 1 / v.s
  const world = () => ctx.setTransform(...viewMatrix(v, W, H, dpr))
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.globalAlpha = 1; ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H)
  world()
  ctx.fillStyle = '#141b24'; ctx.fill(geo.outline, 'evenodd')
  // Raster
  if (grid * v.s >= 14) {
    const R = Math.max(W, H) / 2 * px, x0 = Math.ceil((v.x - R) / grid), x1 = Math.floor((v.x + R) / grid), y0 = Math.ceil((v.y - R) / grid), y1 = Math.floor((v.y + R) / grid)
    ctx.fillStyle = '#ffffff22'
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) ctx.fillRect(x * grid - px / 2, y * grid - px / 2, px, px)
  }
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  const silkB = () => { if (!hidden.has('B.SilkS')) { ctx.strokeStyle = '#b48cff'; ctx.globalAlpha = v.flip ? 0.9 : 0.5; ctx.lineWidth = 0.12; ctx.stroke(geo.silk.bottom); ctx.globalAlpha = 1 } }
  const silkT = () => { if (!hidden.has('F.SilkS')) { ctx.strokeStyle = '#e8e8e8'; ctx.globalAlpha = v.flip ? 0.3 : 0.55; ctx.lineWidth = 0.12; ctx.stroke(geo.silk.top); ctx.globalAlpha = 1 } }
  // von unten gesehen liegt der obere Druck hinten, der untere vorn
  if (v.flip) silkT(); else silkB()
  // Kupferlagen von unten nach oben, die aktive zuletzt
  const order = (v.flip ? board.copperLayers.filter(l => visible.has(l)) : board.copperLayers.filter(l => visible.has(l)).reverse()).sort((a, b) => (a === active ? 1 : 0) - (b === active ? 1 : 0))
  // full: hervorgehobenes Netz in voller Deckkraft; over: Farbe der Vorschau statt Netz- oder Lagenfarbe
  const copper = (g: typeof geo, full = false, over?: string | null) => { for (const l of order) {
    const col = layerColor(board, l)
    ctx.globalAlpha = full ? 0.6 : l === active ? 0.3 : 0.16
    for (const z of g.zones.get(l) ?? []) { ctx.fillStyle = over || z.col || col; ctx.fill(z.path, 'evenodd') }
    ctx.globalAlpha = full ? 1 : l === active ? 0.95 : 0.55
    for (const t of g.tracks.get(l)?.values() ?? []) { ctx.strokeStyle = over || t.col || col; ctx.lineWidth = t.w; ctx.stroke(t.path) }
    const s = g.smd.get(l); if (s) { ctx.globalAlpha = full || l === active ? 1 : 0.6; for (const [k, path] of s) { ctx.fillStyle = over || k || col; ctx.fill(path) } }
  } }
  copper(geo)
  ctx.globalAlpha = 1
  ctx.fillStyle = '#c9a227'; ctx.fill(geo.thru)
  ctx.fillStyle = '#b9bec7'; ctx.fill(geo.vias)
  ctx.fillStyle = BG; ctx.fill(geo.holes); ctx.fill(geo.viaHoles)
  if (v.flip) silkB(); else silkT()
  if (!hidden.has('Edge.Cuts')) { ctx.strokeStyle = '#d9c36a'; ctx.globalAlpha = tool === 'sketch' && skLayer === 'Edge.Cuts' ? 0.35 : 1; ctx.lineWidth = 1.5 * px; ctx.stroke(geo.outline); ctx.globalAlpha = 1 }
  // Hervorgehobenes Netz (Netzübersicht): alles andere abdunkeln, das Netz in voller Deckkraft darüber
  if (hiGeo) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.globalAlpha = 0.6; ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H); world()
    copper(hiGeo, true, previewColor)
    ctx.globalAlpha = 1
    ctx.fillStyle = '#c9a227'; ctx.fill(hiGeo.thru)
    ctx.fillStyle = '#b9bec7'; ctx.fill(hiGeo.vias)
    ctx.fillStyle = BG; ctx.fill(hiGeo.holes); ctx.fill(hiGeo.viaHoles)
  }

  // Pads und Vias des aktiven bzw. hervorgehobenen Netzes markieren (Ziele beim Verlegen)
  const ringNet = selNet || hi
  if (ringNet) {
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5 * px
    for (const f of board.footprints) for (const p of f.pads) if (p.net === ringNet) { const r = Math.max(p.size.x, p.size.y) / 2 + 3 * px; ctx.beginPath(); ctx.arc(p.at.x, p.at.y, r, 0, Math.PI * 2); ctx.stroke() }
  }
  // Strom je Leiterbahn: zu schmale Stücke rot, knappe gelb
  for (const n of loads) {
    const mark = (idx: number[], col: string, grow = 0) => {
      if (!idx.length) return
      ctx.strokeStyle = col; ctx.globalAlpha = 1
      for (const i of idx) {
        const t = board.tracks[i]; if (!t || !visible.has(t.layer)) continue
        const pts = t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]
        ctx.lineWidth = Math.max(t.w, 3 * px) + grow; ctx.beginPath(); pts.forEach((q, k) => k ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.stroke()
      }
    }
    mark(n.tight, '#ffd24a'); mark(n.weak, '#ffffff', 4 * px); mark(n.weak, '#ff1f1f')
    ctx.strokeStyle = '#ffd24a'; ctx.lineWidth = 1.5 * px
    for (const i of n.weakVias) { const v = board.vias[i]; if (v) { ctx.beginPath(); ctx.arc(v.at.x, v.at.y, v.d / 2 + 2 * px, 0, Math.PI * 2); ctx.stroke() } }
  }
  ctx.globalAlpha = 1
  // Offene Verbindungen – in der Netzfarbe; ist ein Netz hervorgehoben, die anderen blass und seine gelb obenauf
  const wires = new Map<string, Path2D>()
  for (const a of check.airwires) { if (hi && a.net === hi) continue; const k = netCols?.[a.net] ?? '#f2f2f2'; let w = wires.get(k); if (!w) wires.set(k, w = new Path2D()); w.moveTo(a.a.x, a.a.y); w.lineTo(a.b.x, a.b.y) }
  ctx.lineWidth = px; ctx.globalAlpha = hi ? 0.2 : 0.85
  for (const [k, w] of wires) { ctx.strokeStyle = k; ctx.stroke(w) }
  if (hi) {
    ctx.strokeStyle = '#ffd24a'; ctx.lineWidth = 2 * px; ctx.globalAlpha = 1; ctx.beginPath()
    for (const a of check.airwires) if (a.net === hi) { ctx.moveTo(a.a.x, a.a.y); ctx.lineTo(a.b.x, a.b.y) }
    ctx.stroke()
  }
  ctx.globalAlpha = 1
  tps.draw(ctx, px)
  // Abstandsfunde
  for (const k of check.violations) {
    if (k.kind === 'open' || k.kind === 'rules' || k.kind === 'board') continue
    const r = Math.max(0.35, 7 * px), err = k.severity === 'error'
    ctx.strokeStyle = k.kind === 'short' ? '#ff4d4d' : err ? '#ff8a3d' : '#ffd24a'; ctx.lineWidth = (err ? 2 : 1.2) * px; ctx.globalAlpha = err ? 1 : 0.7
    ctx.beginPath(); ctx.arc(k.at.x, k.at.y, err ? r : r * 0.7, 0, Math.PI * 2); if (err) { ctx.moveTo(k.at.x - r * 0.6, k.at.y - r * 0.6); ctx.lineTo(k.at.x + r * 0.6, k.at.y + r * 0.6) } ctx.stroke()
  }
  ctx.globalAlpha = 1
  // Umrisse der Kupferflächen (Vorgabe, nicht die Füllung)
  board.pours?.forEach((q, i) => {
    if (!visible.has(q.layer)) return
    const path = new Path2D(); polyPath(path, q.outline)
    ctx.strokeStyle = i === selPour ? '#ffffff' : layerColor(board, q.layer); ctx.globalAlpha = i === selPour ? 1 : 0.55; ctx.lineWidth = (i === selPour ? 2 : 1) * px; ctx.setLineDash([6 * px, 4 * px]); ctx.stroke(path); ctx.setLineDash([])
  })
  ctx.globalAlpha = 1
  // Auswahl
  const drag = ptr.current?.mode === 'drag' && ptr.current.moved ? ptr.current : null
  const dd = drag ? dragDelta(drag) : null
  if (dd) {
    // Vorschau des Ergebnisses: alles, was sich an Leiterbahnen ändert (mitgezogene und am Pad gehaltene Enden eingeschlossen)
    const pv = moveItems(board, picks, dd), old = new Set(board.tracks)
    ctx.strokeStyle = '#ffffff'; ctx.globalAlpha = 0.9
    for (const t of pv.tracks) if (!old.has(t)) { ctx.lineWidth = Math.max(t.w, 2 * px); ctx.beginPath(); ctx.moveTo(t.a.x, t.a.y); ctx.lineTo(t.b.x, t.b.y); ctx.stroke() }
    ctx.globalAlpha = 1
  }
  for (const p of picks) {
    ctx.strokeStyle = '#ffffff'; ctx.fillStyle = '#ffffff'
    if (dd && p.k === 'track') continue
    if (dd && p.k !== 'fp') { ctx.save(); ctx.translate(dd.x, dd.y) }
    if (p.k === 'track') { const t = board.tracks[p.i]; const path = new Path2D(); shapePath(path, t.m ? { t: 'arc', a: t.a, m: t.m, b: t.b, w: t.w } : { t: 'line', a: t.a, b: t.b, w: t.w }); ctx.lineWidth = Math.max(t.w, 2 * px); ctx.globalAlpha = 0.9; ctx.stroke(path); ctx.globalAlpha = 1 }
    else if (p.k === 'via') { const q = board.vias[p.i]; ctx.lineWidth = 2 * px; ctx.beginPath(); ctx.arc(q.at.x, q.at.y, q.d / 2 + 2 * px, 0, Math.PI * 2); ctx.stroke() }
    else {
      const f = board.footprints[p.i], [x0, y0, x1, y1] = bodyBox(f)
      ctx.save()
      if (dd) ctx.translate(dd.x, dd.y)
      ctx.globalAlpha = 0.45; ctx.fill(geo.fps[p.i]); ctx.globalAlpha = 1
      ctx.lineWidth = 1.5 * px; ctx.setLineDash([4 * px, 3 * px]); ctx.strokeRect(x0 - 0.2, y0 - 0.2, x1 - x0 + 0.4, y1 - y0 + 0.4); ctx.setLineDash([])
      ctx.restore()
    }
    if (dd && p.k !== 'fp') ctx.restore()
  }
  const h = hover.current
  // Auswahlrahmen
  const bx = ptr.current?.mode === 'box' && ptr.current.moved && h ? ptr.current : null
  if (bx && h) { ctx.strokeStyle = '#7fb4ff'; ctx.fillStyle = '#7fb4ff22'; ctx.lineWidth = px; ctx.setLineDash([4 * px, 3 * px]); ctx.fillRect(bx.w0.x, bx.w0.y, h.x - bx.w0.x, h.y - bx.w0.y); ctx.strokeRect(bx.w0.x, bx.w0.y, h.x - bx.w0.x, h.y - bx.w0.y); ctx.setLineDash([]) }
  // Vieleck, das gerade gezeichnet wird (Kupferfläche, Umriss, Ausschnitt)
  if (draft) {
    const at = h ? snapG(h) : null
    ctx.strokeStyle = tool === 'pour' ? layerColor(board, active) : '#d9c36a'; ctx.lineWidth = 1.5 * px; ctx.beginPath()
    draft.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); if (at && draft.length) ctx.lineTo(at.x, at.y); ctx.stroke()
    if (at && draft.length > 1) { ctx.globalAlpha = 0.4; ctx.setLineDash([4 * px, 3 * px]); ctx.beginPath(); ctx.moveTo(at.x, at.y); ctx.lineTo(draft[0].x, draft[0].y); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1 }
    ctx.fillStyle = '#ffffff'; for (const q of draft) ctx.fillRect(q.x - 2.5 * px, q.y - 2.5 * px, 5 * px, 5 * px)
  }
  // Griffe an den Ecken der Platine
  if (tool === 'outline' && !draft && fillet.on && !corners.active) {
    const hit = h ? boardCornerAt(board, h, 10 * px) : null
    const f = hit ? filletCorner(board.outline[hit.loop], hit.i, fillet.r) : null
    if (f?.ok) { const path = new Path2D(); polyPath(path, f.pts); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2 * px; ctx.setLineDash([4 * px, 3 * px]); ctx.stroke(path); ctx.setLineDash([]) }
    // Griffe: je echte Ecke einer, je Rundung einer in der Mitte des Bogens (nicht an jeder Stützstelle)
    for (const [loop, idx] of cornerHandles) {
      const q = board.outline[loop]?.[idx]; if (!q) continue
      ctx.fillStyle = '#d9c36a'; ctx.beginPath(); ctx.arc(q.x, q.y, 3.5 * px, 0, Math.PI * 2); ctx.fill()
    }
    if (hit) { const q = board.outline[hit.loop][hit.i]; ctx.fillStyle = f?.ok ? '#ffffff' : '#ff6b6b'; ctx.beginPath(); ctx.arc(q.x, q.y, 5 * px, 0, Math.PI * 2); ctx.fill() }
  } else if (tool === 'outline' && !draft && board.outline[0]) {
    const cs = ptr.current?.mode === 'corner' ? ptr.current : null, o = board.outline[0]
    const pts = cs && h ? o.map((q, i) => i === cs.fp ? snapG(h) : q) : o
    if (cs) { const path = new Path2D(); polyPath(path, pts); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5 * px; ctx.stroke(path) }
    ctx.fillStyle = '#d9c36a'; ctx.strokeStyle = '#000000'; ctx.lineWidth = px
    for (const q of pts) { ctx.fillRect(q.x - 3.5 * px, q.y - 3.5 * px, 7 * px, 7 * px); ctx.strokeRect(q.x - 3.5 * px, q.y - 3.5 * px, 7 * px, 7 * px) }
  }
  // Mäander-Vorschau an der ausgewählten Leiterbahn
  if (meaPts && !dd) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(px, meaTrack!.w * 0.5); ctx.globalAlpha = 0.9; ctx.beginPath(); meaPts.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.stroke(); ctx.globalAlpha = 1 }
  // Paralleles Verlegen: Startpunkte und Vorschau des Bündels
  if (bundle) {
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2 * px
    for (const q of bundle.starts) { ctx.beginPath(); ctx.arc(q.at.x, q.at.y, 6 * px, 0, Math.PI * 2); ctx.stroke() }
    const pp = h && !(ptr.current?.mode === 'pan') ? bundlePath(bundle, snapG(h)) : bundle.path
    if (pp.length) for (const r of bundleRoutes(bundle.starts, pp, bundle.gap ?? bundleGap(bundle.starts), diagFirst)) {
      ctx.strokeStyle = layerColor(board, r.layer); ctx.lineWidth = r.w; ctx.globalAlpha = 0.8; ctx.beginPath(); r.pts.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.stroke(); ctx.globalAlpha = 1
    }
  }
  // Vorschau beim Verlegen
  const xt = route && h ? crossTarget(h, route) : null, vp = route && xt ? autoVia(route, xt) : null
  if (route && h && vp) {
    // Vorschau Lagenwechsel: beide Stücke in ihren Lagenfarben, dazu das geplante Via
    ctx.lineJoin = 'round'; ctx.globalAlpha = 0.8
    for (const g of vp.legs) { ctx.strokeStyle = layerColor(board, g.layer); ctx.lineWidth = route.w; ctx.beginPath(); g.pts.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.stroke() }
    ctx.globalAlpha = 1; ctx.fillStyle = '#c9ced8'; ctx.beginPath(); ctx.arc(vp.at.x, vp.at.y, viaSize.d / 2, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = BG; ctx.beginPath(); ctx.arc(vp.at.x, vp.at.y, viaSize.drill / 2, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2 * px; ctx.beginPath(); ctx.arc(xt!.at.x, xt!.at.y, 6 * px, 0, Math.PI * 2); ctx.stroke()
  } else if (route && h && xt) {
    ctx.strokeStyle = '#ff5d5d'; ctx.lineWidth = 2 * px; ctx.beginPath(); ctx.arc(xt.at.x, xt.at.y, 6 * px, 0, Math.PI * 2); ctx.stroke()
  } else if (route && h) {
    const t = routeTarget(h, route), ad = adoptTarget(route, t.hit), rp = routePts(ad.r, t.at, ad.b)
    if (rp.shove) {
      // geschobene Bahnen: alte Lage ausblenden, neue Lage zeigen
      ctx.strokeStyle = BG; ctx.globalAlpha = 1
      for (const o of rp.shove.removed) { ctx.lineWidth = o.w + 2 * px; ctx.beginPath(); ctx.moveTo(o.a.x, o.a.y); ctx.lineTo(o.b.x, o.b.y); ctx.stroke() }
      ctx.strokeStyle = layerColor(board, route.layer); ctx.globalAlpha = 0.95
      for (const o of rp.shove.added) { ctx.lineWidth = o.w; ctx.beginPath(); ctx.moveTo(o.a.x, o.a.y); ctx.lineTo(o.b.x, o.b.y); ctx.stroke() }
      ctx.strokeStyle = '#ffffff'; ctx.globalAlpha = 0.5; ctx.setLineDash([3 * px, 3 * px]); ctx.lineWidth = 1 * px
      for (const o of rp.shove.added) { ctx.beginPath(); ctx.moveTo(o.a.x, o.a.y); ctx.lineTo(o.b.x, o.b.y); ctx.stroke() }
      ctx.setLineDash([]); ctx.globalAlpha = 1
    }
    // wie es gesetzt wird: am kleinen Pad schon schmal (Einschnürung)
    ctx.strokeStyle = rp.blocked ? '#ff5d5d' : layerColor(board, route.layer); ctx.globalAlpha = 0.75; ctx.lineCap = 'round'
    for (const o of neckedTracks(ad.b, rp.pts, route.layer, route.w, ad.r.net).tracks) { ctx.lineWidth = o.w; ctx.beginPath(); ctx.moveTo(o.a.x, o.a.y); ctx.lineTo(o.b.x, o.b.y); ctx.stroke() }
    ctx.globalAlpha = 1
    if (t.hit) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2 * px; ctx.beginPath(); ctx.arc(t.at.x, t.at.y, 6 * px, 0, Math.PI * 2); ctx.stroke() }
  } else if (h && (tool === 'route' || tool === 'via')) {
    const hit = snapAt(board, h, 8 * px, visible), at = hit ? hit.at : snapG(h)
    ctx.strokeStyle = hit ? '#ffffff' : '#ffffff80'; ctx.lineWidth = 1.5 * px; ctx.beginPath(); ctx.arc(at.x, at.y, tool === 'via' ? viaSize.d / 2 : 6 * px, 0, Math.PI * 2); ctx.stroke()
  }
  // Bauteil aus der Bibliothek am Mauszeiger
  if (placing && ghost && h) {
    const at = snapG(h)
    ctx.save(); ctx.translate(at.x, at.y); ctx.rotate(-placeRot * Math.PI / 180)
    ctx.globalAlpha = 0.75; ctx.fillStyle = '#ffffff'; ctx.fill(ghost.pads)
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 0.1; ctx.globalAlpha = 0.6; ctx.stroke(ghost.silk)
    ctx.restore(); ctx.globalAlpha = 1
  }
  labs.draw(ctx, px)
  // Aufleuchten der Auswahl
  const fl = flashRef.current, age = fl ? performance.now() - fl.t0 : Infinity
  if (fl && age < FLASH_MS) {
    const k = 0.5 - 0.5 * Math.cos(age / FLASH_MS * 3 * 2 * Math.PI), fade = 1 - age / FLASH_MS * 0.4
    ctx.save(); ctx.lineCap = 'round'; ctx.shadowColor = '#7fd1ff'; ctx.shadowBlur = 18 * k; ctx.globalAlpha = (0.35 + 0.65 * k) * fade
    ctx.strokeStyle = '#ffffff'
    for (const i of fl.tracks) { const t = board.tracks[i]; if (!t) continue; ctx.lineWidth = t.w + (3 + 5 * k) * px; ctx.beginPath(); (t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]).forEach((q, j) => j ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.stroke() }
    ctx.lineWidth = (2 + 2 * k) * px
    for (const i of fl.vias) { const q = board.vias[i]; if (q) { ctx.beginPath(); ctx.arc(q.at.x, q.at.y, q.d / 2 + (3 + 5 * k) * px, 0, Math.PI * 2); ctx.stroke() } }
    for (const i of fl.fps) { const f = board.footprints[i]; if (!f) continue; const [x0, y0, x1, y1] = bodyBox(f), g = (3 + 6 * k) * px; ctx.strokeRect(x0 - g, y0 - g, x1 - x0 + 2 * g, y1 - y0 + 2 * g) }
    for (const b of fl.boxes) { const g = (3 + 6 * k) * px; ctx.strokeRect(b.minX - g, b.minY - g, b.maxX - b.minX + 2 * g, b.maxY - b.minY + 2 * g) }
    if (fl.at) { ctx.strokeStyle = '#ffd24a'; ctx.shadowColor = '#ffd24a'; for (const rr of [8, 16]) { ctx.beginPath(); ctx.arc(fl.at.x, fl.at.y, (rr + 14 * ((age / 700) % 1)) * px, 0, Math.PI * 2); ctx.stroke() } }
    ctx.restore()
  }
  if (tool === 'select' || (tool === 'outline' && fillet.on)) corners.draw(ctx, px, h)
  // Bauteilnamen
  if (v.s >= 9) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    for (const f of board.footprints) {
      if (!f.ref) continue
      const { x, y } = toScreen(v, f.at, W, H)
      if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue
      ctx.fillStyle = '#000000a0'; const tw = ctx.measureText(f.ref).width; ctx.fillRect(x - tw / 2 - 3, y - 7, tw + 6, 14)
      ctx.fillStyle = f.side === 'top' ? '#f4f6f8' : '#a9c4ff'; ctx.fillText(f.ref, x, y)
    }
  }
  if (tps.hint) { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); tps.label(ctx, p => toScreen(v, p, W, H)) }
  if (tool === 'sketch') skt.draw(ctx, dpr, hover.current)
}
