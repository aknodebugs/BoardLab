// Layout-Editor, ruhender Teil des Bildes: Platine, Raster, Kupfer, Druck, Sperrflächen, Strom- und Abstandsmarken, Luftlinien und Namen.
// Wird von cache.ts nur dann neu gezeichnet, wenn sich etwas davon ändert oder die Ansicht einen anderen Maßstab bekommt.
import { arcPoints, pointInPoly } from '@core/geom'
import type { Vec2 } from '@core/model'
import { toScreen, turned, viewMatrix, type View } from '../viewXform'
import { P } from '../palette'
import { layerName } from '../util'
import { drawArt, layerColor, meets } from './geo'
import type { DrawState } from './draw'
import { banText, cutoutSeen } from './keepout'
import { inkOn, placeNames, Taken, type PadBox, type TrackSeg } from './names'

export const FONT = 'system-ui, sans-serif'
/** Schraffur der Sperrflächen, je Farbe einmal gezeichnet */
const hatch = new Map<string, HTMLCanvasElement>()
function hatchOf(col: string): HTMLCanvasElement {
  let c = hatch.get(col); if (c) return c
  c = document.createElement('canvas'); c.width = c.height = 12
  const x = c.getContext('2d')!; x.strokeStyle = col; x.lineWidth = 1.2; x.globalAlpha = 0.6
  x.beginPath(); for (const d of [-12, 0, 12]) { x.moveTo(d - 1, 13); x.lineTo(d + 13, -1) } x.stroke()
  hatch.set(col, c); return c
}
const widths = new Map<string, number>()
/** Textbreite je Schriftgröße (wächst gleichmäßig mit der Schrift) */
function measurer(ctx: CanvasRenderingContext2D) {
  return (t: string, size: number) => { let w = widths.get(t); if (w === undefined) { if (widths.size > 20000) widths.clear(); ctx.font = `10px ${FONT}`; widths.set(t, w = ctx.measureText(t).width / 10) } return w * size }
}

function keepouts(ctx: CanvasRenderingContext2D, s: DrawState, v: View, dpr: number, W: number, H: number) {
  const list = s.geo.keepouts.filter(k => cutoutSeen(k.c, s.visible)); if (!list.length) return
  const px = 1 / v.s, col = P.sk.keepout, pat = ctx.createPattern(hatchOf(col), 'repeat')
  pat?.setTransform(new DOMMatrix(viewMatrix(v, W, H, dpr)).inverse().multiply(new DOMMatrix([dpr, 0, 0, dpr, 0, 0])))
  for (const { c, path } of list) {
    // Bereiche anderer Lagen treten zurück, solange die aktive Lage nicht betroffen ist
    const f = c.layer === '*' || c.layer === s.active ? 1 : 0.4
    ctx.globalAlpha = 0.1 * f; ctx.fillStyle = col; ctx.fill(path)
    if (pat) { ctx.globalAlpha = 0.55 * f; ctx.fillStyle = pat; ctx.fill(path) }
    ctx.globalAlpha = 0.35 + 0.55 * f; ctx.strokeStyle = col; ctx.lineWidth = 1.3 * px; ctx.setLineDash([5 * px, 3 * px]); ctx.stroke(path); ctx.setLineDash([])
  }
  ctx.globalAlpha = 1
}

/** Bezeichner, Schilder der Sperrflächen und Netznamen – alles teilt sich den Platz, nichts steht übereinander */
function labels(ctx: CanvasRenderingContext2D, s: DrawState, v: View, W: number, H: number, dpr: number) {
  const { board, visible, active, show, netCols } = s, taken = new Taken(), measure = measurer(ctx)
  const at = (p: Vec2) => toScreen(v, p, W, H), seen = (q: Vec2, r = 20) => q.x > -r && q.y > -r && q.x < W + r && q.y < H + r
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.globalAlpha = 1
  const tag = (x: number, y: number, text: string, col: string, bg: string) => {
    const w = measure(text, 11); if (!taken.take(x, y, w + 6, 14)) return
    ctx.font = `11px ${FONT}`; ctx.fillStyle = bg; ctx.fillRect(x - w / 2 - 3, y - 7, w + 6, 14); ctx.fillStyle = col; ctx.fillText(text, x, y)
  }
  if (v.s >= 9) for (const f of board.footprints) {
    if (!f.ref) continue
    const q = at(f.at); if (seen(q)) tag(q.x, q.y, f.ref, f.side === 'top' ? P.refT : P.refB, P.refBg)
  }
  if (show.keepouts) for (const { c } of s.geo.keepouts) {
    if (!cutoutSeen(c, visible)) continue
    const pts = c.poly.map(at), x0 = Math.min(...pts.map(p => p.x)), x1 = Math.max(...pts.map(p => p.x)), y0 = Math.min(...pts.map(p => p.y)), y1 = Math.max(...pts.map(p => p.y)), x = (x0 + x1) / 2, y = (y0 + y1) / 2
    if (!seen({ x, y }, 200) || y1 - y0 < 34) continue
    // Schild mit beiden Zeilen oder gar nicht: „Sperrfläche" allein sagt nicht, was verboten ist
    const two = [c.layer === '*' ? 'Sperrfläche' : `Sperrfläche ${layerName(c.layer)}`, banText(c)], w = Math.max(...two.map(t => measure(t, 11))) + 8
    if (w + 6 > x1 - x0) continue
    const inside = (px: number, py: number) => [-w / 2, w / 2].every(d => pointInPoly(px + d, py - 14, pts) && pointInPoly(px + d, py + 14, pts))
    const spot = [0, 0.18, -0.18, 0.34, -0.34].flatMap(j => [0, 0.2, -0.2].map(i => [x + i * (x1 - x0), y + j * (y1 - y0)])).find(([u, z]) => inside(u, z) && taken.take(u, z, w, 28))
    if (!spot) continue
    ctx.font = `11px ${FONT}`; ctx.fillStyle = P.refBg; ctx.fillRect(spot[0] - w / 2, spot[1] - 15, w, 30); ctx.fillStyle = P.sk.keepout; two.forEach((t, i) => ctx.fillText(t, spot[0], spot[1] - 7 + i * 14))
  }
  if (!show.names || v.s < 9) return
  const short = (n: number) => (board.nets[n] ?? '').replace(/^\//, ''), pads: PadBox[] = [], segs: TrackSeg[] = []
  const cuCol = layerColor(board, active)
  if (show.pads) for (const f of board.footprints) {
    const c = at(f.at); if (!seen(c, 60 * v.s)) continue
    for (const p of f.pads) {
      if (p.type === 'np_thru' || Math.min(p.size.x, p.size.y) * v.s < 13) continue
      const cu = p.layers.filter(l => l.endsWith('.Cu')), smd = cu.length === 1 && cu[0] !== '*.Cu'
      if (smd ? cu[0] !== active || !visible.has(cu[0]) : !p.layers.some(l => (l === '*.Cu' || visible.has(l)) && !p.bare?.includes(l))) continue
      const q = at(p.at); if (!seen(q, 60)) continue
      const col = smd ? netCols?.[p.net] ?? cuCol : P.thru
      // Drehung wie in padOutline (gegen den Uhrzeiger), dazu die der Ansicht; Spiegeln kehrt sie um
      const a = (v.flip ? 1 : -1) * p.rot * Math.PI / 180 + (v.rot ?? 0) * Math.PI / 180
      pads.push({ x: q.x, y: q.y, w: p.size.x * v.s, h: p.size.y * v.s, a, text: p.net ? short(p.net) : '', num: p.num, col, drill: p.drill ? Math.max(p.drill.d, p.drill.w ?? 0) * v.s : undefined })
    }
  }
  if (visible.has(active)) for (const t of board.tracks) {
    if (t.layer !== active || t.m || !t.net || t.w * v.s < 13) continue
    const a = at(t.a), b = at(t.b)
    if (Math.max(a.x, b.x) < 0 || Math.min(a.x, b.x) > W || Math.max(a.y, b.y) < 0 || Math.min(a.y, b.y) > H) continue
    segs.push({ x0: a.x, y0: a.y, x1: b.x, y1: b.y, w: t.w * v.s, text: short(t.net), col: netCols?.[t.net] ?? cuCol })
  }
  // Vias liegen über den Bahnen: dort steht kein Bahnname
  if (show.vias) for (const q of board.vias) { const c = at(q.at); if (q.d * v.s > 8 && seen(c)) taken.block(c.x, c.y, q.d * v.s * 0.8, q.d * v.s * 0.8) }
  for (const l of placeNames({ W, H, pads, segs, taken, measure })) {
    ctx.save(); ctx.translate(l.x, l.y); ctx.rotate(l.a); ctx.font = `${l.kind === 'num' ? 600 : 500} ${l.size}px ${FONT}`; ctx.fillStyle = inkOn(l.col ?? cuCol); ctx.globalAlpha = l.kind === 'num' ? 0.8 : 1; ctx.fillText(l.text, 0, 0); ctx.restore()
  }
}

/** Zeichnet den ruhenden Teil; coarse = grobes Gesamtbild ohne Raster und Namen */
export function paintBoard(ctx: CanvasRenderingContext2D, s: DrawState, v: View, W: number, H: number, dpr: number, coarse: boolean) {
  const { board, geo, hiGeo, grid, hidden, visible, active, show, tool, skLayer, previewColor, selNet, hi, loads, check, netCols } = s
  const px = 1 / v.s, world = () => ctx.setTransform(...viewMatrix(v, W, H, dpr))
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.globalAlpha = 1; ctx.fillStyle = P.bg; ctx.fillRect(0, 0, W, H)
  world()
  ctx.fillStyle = P.board; ctx.fill(geo.outline, 'evenodd')
  // Raster
  if (show.grid && !coarse && grid * v.s >= 14) {
    const R = Math.max(W, H) / 2 * px, x0 = Math.ceil((v.x - R) / grid), x1 = Math.floor((v.x + R) / grid), y0 = Math.ceil((v.y - R) / grid), y1 = Math.floor((v.y + R) / grid)
    ctx.fillStyle = P.grid
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) ctx.fillRect(x * grid - px / 2, y * grid - px / 2, px, px)
  }
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  const silkB = () => { if (!hidden.has('B.SilkS')) { ctx.strokeStyle = ctx.fillStyle = P.silkB; ctx.globalAlpha = v.flip ? 0.9 : show.dim ? 0.25 : 0.5; drawArt(ctx, geo.art.get('B.SilkS'), px); ctx.globalAlpha = 1 } }
  const silkT = () => { if (!hidden.has('F.SilkS')) { ctx.strokeStyle = ctx.fillStyle = P.silkT; ctx.globalAlpha = v.flip ? 0.3 : 0.55; drawArt(ctx, geo.art.get('F.SilkS'), px); ctx.globalAlpha = 1 } }
  // von unten gesehen liegt der obere Druck hinten, der untere vorn
  if (v.flip) silkT(); else silkB()
  // Kupferlagen von unten nach oben, die aktive zuletzt; „inaktive Lagen abdunkeln" nimmt die übrigen weit zurück
  const off = show.dim ? { zone: 0.05, track: 0.16, pad: 0.2 } : { zone: 0.16, track: 0.55, pad: 0.6 }
  const order = (v.flip ? board.copperLayers.filter(l => visible.has(l)) : board.copperLayers.filter(l => visible.has(l)).reverse()).sort((a, b) => (a === active ? 1 : 0) - (b === active ? 1 : 0))
  // sichtbarer Ausschnitt in Platinenmaßen
  const area = turned(v) ? { x0: v.x - H / 2 * px, x1: v.x + H / 2 * px, y0: v.y - W / 2 * px, y1: v.y + W / 2 * px } : { x0: v.x - W / 2 * px, x1: v.x + W / 2 * px, y0: v.y - H / 2 * px, y1: v.y + H / 2 * px }
  // full: hervorgehobenes Netz in voller Deckkraft; over: Farbe der Vorschau statt Netz- oder Lagenfarbe
  const copper = (g: typeof geo, full = false, over?: string | null) => { for (const l of order) {
    const col = layerColor(board, l)
    ctx.globalAlpha = full ? 0.6 : l === active ? 0.3 : off.zone
    if (show.pours) for (const z of g.zones.get(l) ?? []) if (meets(z.box, area)) { ctx.fillStyle = over || z.col || col; ctx.fill(z.path, 'evenodd') }
    ctx.globalAlpha = full ? 1 : l === active ? 0.95 : off.track
    for (const t of g.tracks.get(l)?.values() ?? []) if (meets(t.box, area)) { ctx.strokeStyle = over || t.col || col; ctx.lineWidth = t.w; ctx.stroke(t.path) }
    // Zeichnungen und Schriftzüge im Kupfer gehören zu keinem Netz
    if (!full) { ctx.strokeStyle = ctx.fillStyle = col; drawArt(ctx, g.art.get(l), px) }
    const s = show.pads ? g.smd.get(l) : undefined; if (s) { ctx.globalAlpha = full || l === active ? 1 : off.pad; for (const [k, path] of s) { ctx.fillStyle = over || k || col; ctx.fill(path) } }
  } }
  // Durchsteck-Pads, Vias und ihre Bohrungen
  const drilled = (g: typeof geo) => {
    if (show.pads) { ctx.fillStyle = P.thru; for (const t of g.thru) if (t.layers.some(l => visible.has(l))) ctx.fill(t.path) }
    const on = show.vias ? g.vias.filter(q => q.layers.some(l => visible.has(l))) : []
    for (const q of on) if (q.span) q.half.forEach((p, k) => { ctx.fillStyle = layerColor(board, q.span![k]); ctx.fill(p) }); else { ctx.fillStyle = P.via; ctx.fill(q.ring) }
    ctx.fillStyle = P.bg; ctx.fill(g.holes); for (const q of on) ctx.fill(q.hole)
  }
  copper(geo)
  ctx.globalAlpha = 1
  drilled(geo)
  if (v.flip) silkB(); else silkT()
  if (!hidden.has('Edge.Cuts')) { ctx.strokeStyle = P.edge; ctx.globalAlpha = tool === 'sketch' && skLayer === 'Edge.Cuts' ? 0.35 : 1; ctx.lineWidth = 1.5 * px; ctx.stroke(geo.outline); ctx.globalAlpha = 1 }
  if (show.keepouts) keepouts(ctx, s, v, dpr, W, H)
  // Hervorgehobenes Netz (Netzübersicht): alles andere abdunkeln, das Netz in voller Deckkraft darüber
  if (hiGeo) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.globalAlpha = 0.6; ctx.fillStyle = P.bg; ctx.fillRect(0, 0, W, H); world()
    copper(hiGeo, true, previewColor)
    ctx.globalAlpha = 1
    drilled(hiGeo)
  }

  // Pads und Vias des aktiven bzw. hervorgehobenen Netzes markieren (Ziele beim Verlegen)
  const ringNet = selNet || hi
  if (ringNet) {
    ctx.strokeStyle = P.hi; ctx.lineWidth = 1.5 * px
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
    mark(n.tight, P.warn); mark(n.weak, P.hi, 4 * px); mark(n.weak, P.weak)
    ctx.strokeStyle = P.warn; ctx.lineWidth = 1.5 * px
    for (const i of n.weakVias) { const v = board.vias[i]; if (v) { ctx.beginPath(); ctx.arc(v.at.x, v.at.y, v.d / 2 + 2 * px, 0, Math.PI * 2); ctx.stroke() } }
  }
  ctx.globalAlpha = 1
  // Offene Verbindungen – in der Netzfarbe; ist ein Netz hervorgehoben, die anderen blass und seine gelb obenauf
  const wires = new Map<string, Path2D>()
  if (show.air) for (const a of check.airwires) { if (hi && a.net === hi) continue; const k = netCols?.[a.net] ?? P.air; let w = wires.get(k); if (!w) wires.set(k, w = new Path2D()); w.moveTo(a.a.x, a.a.y); w.lineTo(a.b.x, a.b.y) }
  ctx.lineWidth = px; ctx.globalAlpha = hi ? 0.2 : 0.85
  for (const [k, w] of wires) { ctx.strokeStyle = k; ctx.stroke(w) }
  if (hi && show.air) {
    ctx.strokeStyle = P.warn; ctx.lineWidth = 2 * px; ctx.globalAlpha = 1; ctx.beginPath()
    for (const a of check.airwires) if (a.net === hi) { ctx.moveTo(a.a.x, a.a.y); ctx.lineTo(a.b.x, a.b.y) }
    ctx.stroke()
  }
  // Abstandsfunde
  for (const k of check.violations) {
    if (k.kind === 'open' || k.kind === 'rules' || k.kind === 'board') continue
    const r = Math.max(0.35, 7 * px), err = k.severity === 'error'
    ctx.strokeStyle = k.kind === 'short' ? P.short : err ? P.errv : P.warn; ctx.lineWidth = (err ? 2 : 1.2) * px; ctx.globalAlpha = err ? 1 : 0.7
    ctx.beginPath(); ctx.arc(k.at.x, k.at.y, err ? r : r * 0.7, 0, Math.PI * 2); if (err) { ctx.moveTo(k.at.x - r * 0.6, k.at.y - r * 0.6); ctx.lineTo(k.at.x + r * 0.6, k.at.y + r * 0.6) } ctx.stroke()
  }
  ctx.globalAlpha = 1
  if (!coarse) labels(ctx, s, v, W, H, dpr)
}
