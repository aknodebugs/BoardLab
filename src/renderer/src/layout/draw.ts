// Layout-Editor, Zeichnen: Platine, Strom- und Abstandsmarken, Auswahl, Vorschauen (Verlegen, Bündel, Mäander, Umriss, Bauteil) und Aufleuchten
import type { BoardDiff } from '@core/easyeda/bild'
import type { Board, Track, Vec2 } from '@core/model'
import { arcPoints } from '@core/geom'
import type { DrcResult } from '@core/drc'
import type { NetLoad } from '@core/current/ampacity'
import { boardCornerAt, filletCorner } from '@core/edit/fillet'
import { moveItems, snapAt, type Pick } from '@core/edit/edit'
import type { BundleRoute } from '@core/edit/routeTools'
import { neckedTracks } from '@core/edit/neck'
import { toScreen, viewMatrix, type View } from '../viewXform'
import type { useTestpoints } from '../testpointTool'
import type { useCornerRound, useLabels } from '../labelTool'
import type { useSketch } from '../sketchMode'
import { FLASH_MS, layerColor, polyPath, trackLine, type Bundle, type Geo, type Ptr, type Route, type Tool } from './geo'
import { P } from '../palette'
import type { RouteTools } from './routing'
import type { Flash } from './useFlash'
import { bodyBox } from './pick'
import { isTouch } from './frame'
import { FONT, paintBoard } from './paint'
import type { BoardImage } from './cache'
import type { ShowPrefs } from './prefs'

/** Alles, was das Zeichnen braucht: Werte des laufenden Renderdurchgangs und die Refs der Ansicht (zur Zeichenzeit gelesen) */
export interface DrawState {
  canvas: { readonly current: HTMLCanvasElement | null }; view: { readonly current: View }; ptr: { readonly current: Ptr | null }
  hover: { readonly current: Vec2 | null }; flashRef: { readonly current: Flash | null }
  /** Änderungen seit der letzten Runde */ diff?: BoardDiff | null
  /** Nummern der Kritik */ marks?: { nr: number; kind: string; at: Vec2 }[]
  board: Board; /** wie board, aber dasselbe Objekt, solange sich nur 3D-Angaben ändern (still.ts) */ still: Board; geo: Geo; hiGeo: Geo | null; grid: number; hidden: Set<string>; visible: Set<string>; active: string; show: ShowPrefs; tool: Tool; skLayer: string
  /** fertiges Bild der Platine und der Wunsch nach einem neuen Zeichnen, wenn die Ansicht ruht */
  image: BoardImage; again(): void
  previewColor: string | null; selNet: number; hi: number; loads: NetLoad[]; check: DrcResult; netCols: (string | undefined)[] | null
  selPour: number; picks: Pick[]; draft: Vec2[] | null; fillet: { on: boolean; r: number }; cornerHandles: [number, number][]
  meaPts: Vec2[] | null; meaTrack: Track | null; bundle: Bundle | null; diagFirst: boolean; route: Route | null; viaSize: { d: number; drill: number }
  placing: unknown; ghost: { pads: Path2D; silk: Path2D } | null; placeRot: number
  dragDelta(s: { d: Vec2; fp: number }): Vec2; snapG(p: Vec2): Vec2; bundlePath(b: { path: Vec2[] }, to: Vec2): Vec2[]; layBundle(b: Bundle, path: Vec2[]): { routes: BundleRoute[]; bad: number }
  crossTarget: RouteTools['crossTarget']; autoVia: RouteTools['autoVia']; routeTarget: RouteTools['routeTarget']; adoptTarget: RouteTools['adoptTarget']; routePts: RouteTools['routePts']
  tps: ReturnType<typeof useTestpoints>; corners: ReturnType<typeof useCornerRound>; labs: ReturnType<typeof useLabels>; skt: ReturnType<typeof useSketch>
}

/** Zeichnet die ganze Layout-Ansicht neu (wird über requestAnimationFrame gebündelt aufgerufen). */
export function drawLayout(s: DrawState) {
  const { canvas, view, ptr, hover, flashRef, board, geo, hiGeo, grid, hidden, visible, active, show, tool, skLayer, previewColor, selNet, hi, loads, check, netCols, image, again,
    selPour, picks, draft, fillet, cornerHandles, meaPts, meaTrack, bundle, diagFirst, route, viaSize, placing, ghost, placeRot,
    dragDelta, snapG, bundlePath, layBundle, crossTarget, autoVia, routeTarget, adoptTarget, routePts, tps, corners, labs, skt } = s
  const c = canvas.current; if (!c) return
  const ctx = c.getContext('2d')!, dpr = window.devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight
  if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr) }
  const v = view.current, px = 1 / v.s
  // Platine, Kupfer, Namen und Marken kommen aus dem fertigen Bild (cache.ts), hier folgt nur, was sich mit der Maus ändert
  image.draw(ctx, [s.still, geo, hiGeo, grid, hidden, visible, active, show, tool === 'sketch' ? skLayer : '', previewColor, selNet, hi, loads, check, netCols, P.bg], v, W, H, dpr, board.bbox, (c2, v2, W2, H2, d2, coarse) => paintBoard(c2, s, v2, W2, H2, d2, coarse), again, P.bg)
  ctx.setTransform(...viewMatrix(v, W, H, dpr)); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.globalAlpha = 1
  tps.draw(ctx, px)
  ctx.globalAlpha = 1
  // Umrisse der Kupferflächen (Vorgabe, nicht die Füllung)
  board.pours?.forEach((q, i) => {
    if (!visible.has(q.layer) || (!show.pours && i !== selPour)) return
    const path = new Path2D(); polyPath(path, q.outline)
    ctx.strokeStyle = i === selPour ? P.hi : layerColor(board, q.layer); ctx.globalAlpha = i === selPour ? 1 : 0.55; ctx.lineWidth = (i === selPour ? 2 : 1) * px; ctx.setLineDash([6 * px, 4 * px]); ctx.stroke(path); ctx.setLineDash([])
  })
  ctx.globalAlpha = 1
  // Auswahl
  const drag = ptr.current?.mode === 'drag' && ptr.current.moved ? ptr.current : null
  const dd = drag ? dragDelta(drag) : null
  if (dd) {
    // Vorschau des Ergebnisses: alles, was sich an Leiterbahnen ändert (mitgezogene und am Pad gehaltene Enden eingeschlossen)
    const pv = moveItems(board, picks, dd), old = new Set(board.tracks)
    ctx.strokeStyle = P.hi; ctx.globalAlpha = 0.9
    for (const t of pv.tracks) if (!old.has(t)) { ctx.lineWidth = Math.max(t.w, 2 * px); const path = new Path2D(); trackLine(path, t); ctx.stroke(path) }
    ctx.globalAlpha = 1
  }
  for (const p of picks) {
    ctx.strokeStyle = P.hi; ctx.fillStyle = P.hi
    if (dd && p.k === 'track') continue
    if (dd && p.k !== 'fp') { ctx.save(); ctx.translate(dd.x, dd.y) }
    if (p.k === 'track') { const t = board.tracks[p.i]; const path = new Path2D(); trackLine(path, t); ctx.lineWidth = Math.max(t.w, 2 * px); ctx.globalAlpha = 0.9; ctx.stroke(path); ctx.globalAlpha = 1 }
    else if (p.k === 'via') { const q = board.vias[p.i]; ctx.lineWidth = 2 * px; ctx.beginPath(); ctx.arc(q.at.x, q.at.y, q.d / 2 + 2 * px, 0, Math.PI * 2); ctx.stroke() }
    else {
      const f = board.footprints[p.i], [x0, y0, x1, y1] = bodyBox(f)
      ctx.save()
      if (dd && !f.locked) ctx.translate(dd.x, dd.y)
      ctx.globalAlpha = 0.45; ctx.fill(geo.fps[p.i]); ctx.globalAlpha = 1
      ctx.lineWidth = 1.5 * px; ctx.setLineDash([4 * px, 3 * px]); ctx.strokeRect(x0 - 0.2, y0 - 0.2, x1 - x0 + 0.4, y1 - y0 + 0.4); ctx.setLineDash([])
      ctx.restore()
    }
    if (dd && p.k !== 'fp') ctx.restore()
  }
  // Schloss an festgesetzten Bauteilen: Sie lassen sich nicht ziehen, drehen oder löschen
  if (v.s >= 6) for (const f of board.footprints) if (f.locked) {
    const [, y0, x1] = bodyBox(f), x = x1 + 6 * px, y = y0 - 3 * px
    ctx.fillStyle = ctx.strokeStyle = P.hi; ctx.lineWidth = 1.4 * px; ctx.setLineDash([])
    ctx.fillRect(x - 4 * px, y - 3 * px, 8 * px, 6 * px); ctx.beginPath(); ctx.arc(x, y - 3 * px, 2.6 * px, Math.PI, 0); ctx.stroke()
  }
  const h = hover.current
  // Auswahlrahmen: nach rechts durchgezogen (nur ganz darin), nach links gestrichelt (auch Berührtes)
  const bx = ptr.current?.mode === 'box' && ptr.current.moved && h ? ptr.current : null
  if (bx && h) {
    const touch = isTouch(toScreen(v, bx.w0, W, H).x, toScreen(v, h, W, H).x)
    ctx.strokeStyle = touch ? P.sk.pour : P.box; ctx.fillStyle = touch ? P.sk.pour : P.box; ctx.lineWidth = 1.5 * px; ctx.setLineDash(touch ? [6 * px, 4 * px] : [])
    ctx.globalAlpha = touch ? 0.16 : 0.12; ctx.fillRect(bx.w0.x, bx.w0.y, h.x - bx.w0.x, h.y - bx.w0.y); ctx.globalAlpha = 1
    ctx.lineCap = 'butt'; ctx.strokeRect(bx.w0.x, bx.w0.y, h.x - bx.w0.x, h.y - bx.w0.y); ctx.setLineDash([]); ctx.lineCap = 'round'
  }
  // Vieleck, das gerade gezeichnet wird (Kupferfläche, Umriss, Ausschnitt)
  if (draft) {
    const at = h ? snapG(h) : null
    ctx.strokeStyle = tool === 'pour' ? layerColor(board, active) : P.edge; ctx.lineWidth = 1.5 * px; ctx.beginPath()
    draft.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); if (at && draft.length) ctx.lineTo(at.x, at.y); ctx.stroke()
    if (at && draft.length > 1) { ctx.globalAlpha = 0.4; ctx.setLineDash([4 * px, 3 * px]); ctx.beginPath(); ctx.moveTo(at.x, at.y); ctx.lineTo(draft[0].x, draft[0].y); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1 }
    ctx.fillStyle = P.hi; for (const q of draft) ctx.fillRect(q.x - 2.5 * px, q.y - 2.5 * px, 5 * px, 5 * px)
  }
  // Griffe an den Ecken der Platine
  if (tool === 'outline' && !draft && fillet.on && !corners.active) {
    const hit = h ? boardCornerAt(board, h, 10 * px) : null
    const f = hit ? filletCorner(board.outline[hit.loop], hit.i, fillet.r) : null
    if (f?.ok) { const path = new Path2D(); polyPath(path, f.pts); ctx.strokeStyle = P.hi; ctx.lineWidth = 2 * px; ctx.setLineDash([4 * px, 3 * px]); ctx.stroke(path); ctx.setLineDash([]) }
    // Griffe: je echte Ecke einer, je Rundung einer in der Mitte des Bogens (nicht an jeder Stützstelle)
    for (const [loop, idx] of cornerHandles) {
      const q = board.outline[loop]?.[idx]; if (!q) continue
      ctx.fillStyle = P.edge; ctx.beginPath(); ctx.arc(q.x, q.y, 3.5 * px, 0, Math.PI * 2); ctx.fill()
    }
    if (hit) { const q = board.outline[hit.loop][hit.i]; ctx.fillStyle = f?.ok ? P.hi : P.danger; ctx.beginPath(); ctx.arc(q.x, q.y, 5 * px, 0, Math.PI * 2); ctx.fill() }
  } else if (tool === 'outline' && !draft && board.outline[0]) {
    const cs = ptr.current?.mode === 'corner' ? ptr.current : null, o = board.outline[0]
    const pts = cs && h ? o.map((q, i) => i === cs.fp ? snapG(h) : q) : o
    if (cs) { const path = new Path2D(); polyPath(path, pts); ctx.strokeStyle = P.hi; ctx.lineWidth = 1.5 * px; ctx.stroke(path) }
    ctx.fillStyle = P.edge; ctx.strokeStyle = P.ink; ctx.lineWidth = px
    for (const q of pts) { ctx.fillRect(q.x - 3.5 * px, q.y - 3.5 * px, 7 * px, 7 * px); ctx.strokeRect(q.x - 3.5 * px, q.y - 3.5 * px, 7 * px, 7 * px) }
  }
  // Mäander-Vorschau an der ausgewählten Leiterbahn
  if (meaPts && !dd) { ctx.strokeStyle = P.hi; ctx.lineWidth = Math.max(px, meaTrack!.w * 0.5); ctx.globalAlpha = 0.9; ctx.beginPath(); meaPts.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.stroke(); ctx.globalAlpha = 1 }
  // Paralleles Verlegen: Startpunkte und Vorschau des Bündels
  if (bundle) {
    ctx.strokeStyle = P.hi; ctx.lineWidth = 2 * px
    for (const q of bundle.starts) { ctx.beginPath(); ctx.arc(q.at.x, q.at.y, 6 * px, 0, Math.PI * 2); ctx.stroke() }
    const pp = h && !(ptr.current?.mode === 'pan') ? bundlePath(bundle, snapG(h)) : bundle.path
    const laid = pp.length ? layBundle(bundle, pp) : null
    if (laid) for (const r of laid.routes) {
      ctx.strokeStyle = laid.bad ? P.bad : layerColor(board, r.layer); ctx.lineWidth = r.w; ctx.globalAlpha = 0.8; ctx.beginPath(); r.pts.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.stroke(); ctx.globalAlpha = 1
    }
  }
  // Vorschau beim Verlegen
  const xt = route && h ? crossTarget(h, route) : null, vp = route && xt ? autoVia(route, xt) : null
  if (route && h && vp) {
    // Vorschau Lagenwechsel: beide Stücke in ihren Lagenfarben, dazu das geplante Via
    ctx.lineJoin = 'round'; ctx.globalAlpha = 0.8
    for (const g of vp.legs) { ctx.strokeStyle = layerColor(board, g.layer); ctx.lineWidth = route.w; ctx.beginPath(); g.pts.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.stroke() }
    ctx.globalAlpha = 1; ctx.fillStyle = P.viaPrev; ctx.beginPath(); ctx.arc(vp.at.x, vp.at.y, viaSize.d / 2, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = P.bg; ctx.beginPath(); ctx.arc(vp.at.x, vp.at.y, viaSize.drill / 2, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = P.hi; ctx.lineWidth = 2 * px; ctx.beginPath(); ctx.arc(xt!.at.x, xt!.at.y, 6 * px, 0, Math.PI * 2); ctx.stroke()
  } else if (route && h && xt) {
    ctx.strokeStyle = P.bad; ctx.lineWidth = 2 * px; ctx.beginPath(); ctx.arc(xt.at.x, xt.at.y, 6 * px, 0, Math.PI * 2); ctx.stroke()
  } else if (route && h) {
    const t = routeTarget(h, route), ad = adoptTarget(route, t.hit), rp = routePts(ad.r, t.at, ad.b)
    if (rp.shove) {
      // geschobene Bahnen: alte Lage ausblenden, neue Lage zeigen
      ctx.strokeStyle = P.bg; ctx.globalAlpha = 1
      for (const o of rp.shove.removed) { ctx.lineWidth = o.w + 2 * px; ctx.beginPath(); ctx.moveTo(o.a.x, o.a.y); ctx.lineTo(o.b.x, o.b.y); ctx.stroke() }
      ctx.strokeStyle = layerColor(board, route.layer); ctx.globalAlpha = 0.95
      for (const o of rp.shove.added) { ctx.lineWidth = o.w; ctx.beginPath(); ctx.moveTo(o.a.x, o.a.y); ctx.lineTo(o.b.x, o.b.y); ctx.stroke() }
      ctx.strokeStyle = P.hi; ctx.globalAlpha = 0.5; ctx.setLineDash([3 * px, 3 * px]); ctx.lineWidth = 1 * px
      for (const o of rp.shove.added) { ctx.beginPath(); ctx.moveTo(o.a.x, o.a.y); ctx.lineTo(o.b.x, o.b.y); ctx.stroke() }
      ctx.setLineDash([]); ctx.globalAlpha = 1
    }
    // wie es gesetzt wird: am kleinen Pad schon schmal (Einschnürung)
    ctx.strokeStyle = rp.blocked ? P.bad : layerColor(board, route.layer); ctx.globalAlpha = 0.75; ctx.lineCap = 'round'
    for (const o of neckedTracks(ad.b, rp.pts, route.layer, route.w, ad.r.net).tracks) { ctx.lineWidth = o.w; ctx.beginPath(); ctx.moveTo(o.a.x, o.a.y); ctx.lineTo(o.b.x, o.b.y); ctx.stroke() }
    ctx.globalAlpha = 1
    if (t.hit) { ctx.strokeStyle = P.hi; ctx.lineWidth = 2 * px; ctx.beginPath(); ctx.arc(t.at.x, t.at.y, 6 * px, 0, Math.PI * 2); ctx.stroke() }
  } else if (h && (tool === 'route' || tool === 'via')) {
    const hit = snapAt(board, h, 8 * px, visible), at = hit ? hit.at : snapG(h)
    ctx.strokeStyle = hit ? P.hi : P.hiSoft; ctx.lineWidth = 1.5 * px; ctx.beginPath(); ctx.arc(at.x, at.y, tool === 'via' ? viaSize.d / 2 : 6 * px, 0, Math.PI * 2); ctx.stroke()
  }
  // Bauteil aus der Bibliothek am Mauszeiger
  if (placing && ghost && h) {
    const at = snapG(h)
    ctx.save(); ctx.translate(at.x, at.y); ctx.rotate(-placeRot * Math.PI / 180)
    ctx.globalAlpha = 0.75; ctx.fillStyle = P.hi; ctx.fill(ghost.pads)
    ctx.strokeStyle = P.hi; ctx.lineWidth = 0.1; ctx.globalAlpha = 0.6; ctx.stroke(ghost.silk)
    ctx.restore(); ctx.globalAlpha = 1
  }
  labs.draw(ctx, px)
  if (s.diff) {
    const d = s.diff, IN = '#22c55e', OUT = '#ef4444', MV = '#f59e0b', on = (l: string) => visible.has(l) && !hidden.has(l)
    ctx.save(); ctx.lineCap = 'round'
    const draw = (l: typeof d.added, c: string, dash: number[]) => { ctx.strokeStyle = c; ctx.setLineDash(dash); for (const t of l) if (on(t.layer)) { ctx.globalAlpha = 0.9; ctx.lineWidth = Math.max(t.w, 3 * px); ctx.beginPath(); ctx.moveTo(t.a.x, t.a.y); ctx.lineTo(t.b.x, t.b.y); ctx.stroke() } ctx.setLineDash([]) }
    draw(d.removed, OUT, [5 * px, 5 * px]); draw(d.added, IN, [])
    ctx.lineWidth = 2.5 * px; for (const [l, c] of [[d.viasOut, OUT], [d.viasIn, IN]] as const) { ctx.strokeStyle = c; for (const q of l) { ctx.beginPath(); ctx.arc(q.at.x, q.at.y, q.d / 2 + 3 * px, 0, Math.PI * 2); ctx.stroke() } }
    ctx.strokeStyle = MV; ctx.fillStyle = MV
    for (const m of d.moved) {
      const a = Math.atan2(m.to.y - m.from.y, m.to.x - m.from.x), len = Math.hypot(m.to.x - m.from.x, m.to.y - m.from.y), h = Math.min(11 * px, len * 0.6)
      // nur gedreht oder auf die andere Seite gelegt: ein Ring statt eines Pfeils
      if (len < 0.05) { ctx.beginPath(); ctx.arc(m.to.x, m.to.y, 12 * px, 0, Math.PI * 2); ctx.stroke(); continue }
      ctx.beginPath(); ctx.moveTo(m.from.x, m.from.y); ctx.lineTo(m.to.x - Math.cos(a) * h * 0.8, m.to.y - Math.sin(a) * h * 0.8); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(m.to.x, m.to.y); ctx.lineTo(m.to.x - Math.cos(a - 0.45) * h, m.to.y - Math.sin(a - 0.45) * h); ctx.lineTo(m.to.x - Math.cos(a + 0.45) * h, m.to.y - Math.sin(a + 0.45) * h); ctx.fill()
    }
    for (const r of d.partsIn) { const f = board.footprints.find(x => x.ref === r); if (f) { const [x0, y0, x1, y1] = bodyBox(f), g = 4 * px; ctx.strokeStyle = IN; ctx.strokeRect(x0 - g, y0 - g, x1 - x0 + 2 * g, y1 - y0 + 2 * g) } }
    ctx.strokeStyle = OUT; for (const p of d.partsOut) { const g = 8 * px; ctx.beginPath(); ctx.moveTo(p.at.x - g, p.at.y - g); ctx.lineTo(p.at.x + g, p.at.y + g); ctx.moveTo(p.at.x + g, p.at.y - g); ctx.lineTo(p.at.x - g, p.at.y + g); ctx.stroke() }
    ctx.restore()
  }
  // Aufleuchten der Auswahl
  const fl = flashRef.current, age = fl ? performance.now() - fl.t0 : Infinity
  if (fl && age < FLASH_MS) {
    const k = 0.5 - 0.5 * Math.cos(age / FLASH_MS * 3 * 2 * Math.PI), fade = 1 - age / FLASH_MS * 0.4
    ctx.save(); ctx.lineCap = 'round'; ctx.shadowColor = P.glow; ctx.shadowBlur = 18 * k; ctx.globalAlpha = (0.35 + 0.65 * k) * fade
    ctx.strokeStyle = P.hi
    for (const i of fl.tracks) { const t = board.tracks[i]; if (!t) continue; ctx.lineWidth = t.w + (3 + 5 * k) * px; ctx.beginPath(); (t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]).forEach((q, j) => j ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.stroke() }
    ctx.lineWidth = (2 + 2 * k) * px
    for (const i of fl.vias) { const q = board.vias[i]; if (q) { ctx.beginPath(); ctx.arc(q.at.x, q.at.y, q.d / 2 + (3 + 5 * k) * px, 0, Math.PI * 2); ctx.stroke() } }
    for (const i of fl.fps) { const f = board.footprints[i]; if (!f) continue; const [x0, y0, x1, y1] = bodyBox(f), g = (3 + 6 * k) * px; ctx.strokeRect(x0 - g, y0 - g, x1 - x0 + 2 * g, y1 - y0 + 2 * g) }
    for (const b of fl.boxes) { const g = (3 + 6 * k) * px; ctx.strokeRect(b.minX - g, b.minY - g, b.maxX - b.minX + 2 * g, b.maxY - b.minY + 2 * g) }
    if (fl.at) { ctx.strokeStyle = P.warn; ctx.shadowColor = P.warn; for (const rr of [8, 16]) { ctx.beginPath(); ctx.arc(fl.at.x, fl.at.y, (rr + 14 * ((age / 700) % 1)) * px, 0, Math.PI * 2); ctx.stroke() } }
    ctx.restore()
  }
  if (tool === 'select' || (tool === 'outline' && fillet.on)) corners.draw(ctx, px, h)
  // Bezeichner der gewählten Bauteile bleiben über der Markierung lesbar (die übrigen stehen im fertigen Bild)
  if (v.s >= 9 && !dd) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.font = `11px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    for (const p of picks) {
      const f = p.k === 'fp' ? board.footprints[p.i] : null; if (!f?.ref) continue
      const { x, y } = toScreen(v, f.at, W, H), tw = ctx.measureText(f.ref).width
      ctx.fillStyle = P.refBg; ctx.fillRect(x - tw / 2 - 3, y - 7, tw + 6, 14); ctx.fillStyle = f.side === 'top' ? P.refT : P.refB; ctx.fillText(f.ref, x, y)
    }
  }
  if (s.marks) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.font = `600 12px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    const put: { x: number; y: number }[] = []
    for (const m of s.marks) {
      const q = toScreen(v, m.at, W, H); let x = q.x, y = q.y
      // Liegen zwei Nummern übereinander, rückt die spätere zur Seite; ein Strich führt zur Stelle
      for (let k = 0; k < 8 && put.some(o => Math.hypot(o.x - x, o.y - y) < 21); k++) { const a = k * Math.PI / 4; x = q.x + 24 * Math.cos(a); y = q.y + 24 * Math.sin(a) }
      put.push({ x, y }); const col = m.kind === 'sperre' ? P.danger : P.warn
      if (x !== q.x || y !== q.y) { ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(x, y); ctx.stroke() }
      ctx.beginPath(); ctx.arc(x, y, 10, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill(); ctx.strokeStyle = P.bg; ctx.lineWidth = 1.5; ctx.stroke()
      ctx.fillStyle = P.bg; ctx.fillText(String(m.nr), x, y + 0.5)
    }
  }
  if (tps.hint) { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); tps.label(ctx, p => toScreen(v, p, W, H)) }
  if (tool === 'sketch') skt.draw(ctx, dpr, hover.current)
}
