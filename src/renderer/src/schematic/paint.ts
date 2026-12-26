// Zeichnet die Zeichenliste (scene.ts) auf den Bildschirm. Strichbreiten sind Bildschirmpunkte und bleiben beim Zoomen gleich,
// waagrechte und senkrechte Linien liegen genau auf den Gerätepunkten – dadurch ist das Bild in jeder Größe scharf.
import type { Vec2 } from '@core/model'
import { P } from '../palette'
import { overbar, SCH_FONT, textBox, type Box, type Ink, type Scene, type TextPrim } from './scene'

export interface View { x: number; y: number; s: number }
export interface PaintOpts {
  view: View; W: number; H: number; dpr: number
  /** hervorgehobenes Netz (-1 = keins): alles andere tritt zurück */
  hot: number
  /** diese Elemente nicht zeichnen (werden gerade verschoben und getrennt gemalt) */
  hide?: Set<number>
  /** nur diese Elemente, um d versetzt */
  only?: { own: Set<number>; d: Vec2 }
  grid?: number
  /** Deckkraft (Vorschau am Mauszeiger) */
  alpha?: number
}
const inkColor = (i: Ink): string => i === 'open' ? P.sch.issueWarn : P.sch[i]
/** Strichbreite in Bildschirmpunkten; in der Übersicht etwas feiner, damit dicht Gezeichnetes nicht zuläuft */
export const strokePx = (w: 0 | 1 | 2, s: number) => (w === 2 ? 1.6 : w === 1 ? 1.4 : 1.1) * (s < 2.2 ? 0.7 : s < 4 ? 0.85 : 1)

export function paint(ctx: CanvasRenderingContext2D, sc: Scene, o: PaintOpts): void {
  const { view: v, W, H, dpr } = o, k = v.s * dpr
  const ox = (W / 2 - v.x * v.s) * dpr + (o.only?.d.x ?? 0) * k, oy = (H / 2 - v.y * v.s) * dpr + (o.only?.d.y ?? 0) * k
  // sichtbarer Bereich in mm
  const vx0 = -ox / k - 1, vy0 = -oy / k - 1, vx1 = (W * dpr - ox) / k + 1, vy1 = (H * dpr - oy) / k + 1
  const skip = (own: number) => o.only ? !o.only.own.has(own) : !!o.hide?.has(own)
  const hot = o.hot, A = o.alpha ?? 1
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.lineCap = 'butt'; ctx.lineJoin = 'round'; ctx.setLineDash([])
  if (!o.only) frames(ctx, sc, o, ox, oy, k)

  // Waagrechte und senkrechte Striche sind gefüllte Rechtecke auf ganzen Gerätepunkten, alles andere wird einzeln gestrichen:
  // Ein einziger Pfad mit Tausenden Strichen über die ganze Fläche kostet beim Rastern ein Vielfaches.
  const strokes = (pass: 'all' | 'dim' | 'halo' | 'hot') => {
    for (const g of sc.groups) {
      if (pass === 'halo' && (g.z === 0 || g.ink === 'open' || g.ink === 'pinName')) continue
      const raw = Math.max(1, (pass === 'halo' ? (v.s < 4 ? 6 : 9) : strokePx(g.w, v.s) + (pass === 'hot' ? 1.2 : 0)) * dpr), lw = Math.max(1, Math.round(raw)), lo = Math.floor(lw / 2), half = lw % 2 ? 0.5 : 0
      const X = (p: number) => Math.round(p * k + ox), Y = (p: number) => Math.round(p * k + oy)
      const col = pass === 'halo' ? P.glow : pass === 'hot' ? P.hi : inkColor(g.ink), a = pass === 'halo' ? 0.28 : A * (g.pale ? 0.5 : 1) * (pass === 'dim' ? 0.28 : 1), af = a * (g.fill === 1 ? 0.12 : 1)
      const tint = g.fill && pass !== 'halo'
      ctx.fillStyle = col; ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.globalAlpha = a
      const bar = (x0: number, y0: number, x1: number, y1: number) => {
        const u = X(x0), w = X(x1), q = Y(y0), r = Y(y1)
        if (q === r) ctx.fillRect(Math.min(u, w) - (pass === 'halo' ? 0 : lo), q - lo, Math.abs(w - u) + (pass === 'halo' ? 0 : lw), lw); else ctx.fillRect(u - lo, Math.min(q, r) - (pass === 'halo' ? 0 : lo), lw, Math.abs(r - q) + (pass === 'halo' ? 0 : lw))
      }
      for (const l of g.lines) {
        if (skip(l.own) || (pass === 'dim' ? l.net === hot : pass !== 'all' && l.net !== hot)) continue
        const p = l.p, n = p.length
        let x0 = p[0], x1 = p[0], y0 = p[1], y1 = p[1], straight = true
        for (let i = 2; i < n; i += 2) { if (p[i] < x0) x0 = p[i]; else if (p[i] > x1) x1 = p[i]; if (p[i + 1] < y0) y0 = p[i + 1]; else if (p[i + 1] > y1) y1 = p[i + 1]; if (Math.abs(p[i] - p[i - 2]) > 0.004 && Math.abs(p[i + 1] - p[i - 1]) > 0.004) straight = false }
        if (x1 < vx0 || x0 > vx1 || y1 < vy0 || y0 > vy1) continue
        if (straight && (n <= 6 || (n === 10 && p[0] === p[8] && p[1] === p[9]))) {
          if (tint && n === 10) { ctx.globalAlpha = af; ctx.fillRect(X(x0), Y(y0), X(x1) - X(x0), Y(y1) - Y(y0)); ctx.globalAlpha = a }
          for (let i = 2; i < n; i += 2) bar(p[i - 2], p[i - 1], p[i], p[i + 1])
          continue
        }
        ctx.beginPath()
        for (let i = 0; i < n; i += 2) { if (i) ctx.lineTo(X(p[i]) + half, Y(p[i + 1]) + half); else ctx.moveTo(X(p[i]) + half, Y(p[i + 1]) + half) }
        if (p[0] === p[n - 2] && p[1] === p[n - 1]) ctx.closePath()
        if (tint) { ctx.globalAlpha = af; ctx.fill(); ctx.globalAlpha = a }
        if (g.fill !== 2 || x1 - x0 > 1) ctx.stroke()
      }
      for (const c of g.circles) {
        if (skip(c.own) || (pass === 'all' ? false : pass === 'dim' ? c.net === hot || c.net === -2 && dotHot(c.x, c.y) : !(c.net === hot || c.net === -2 && dotHot(c.x, c.y)))) continue
        if (c.x + c.r < vx0 || c.x - c.r > vx1 || c.y + c.r < vy0 || c.y - c.r > vy1) continue
        const dot = g.fill === 2 && g.z === 4, r = Math.max(c.r * k, dot ? (v.s < 3 ? 1.6 : 2.2) * dpr : g.ink === 'open' ? 2.6 * dpr : 0)
        ctx.beginPath(); ctx.arc(c.x * k + ox, c.y * k + oy, r, 0, Math.PI * 2)
        if (tint) { ctx.globalAlpha = af; ctx.fill(); ctx.globalAlpha = a }
        if (!dot) ctx.stroke()
      }
    }
    ctx.globalAlpha = 1
  }
  // Punkte tragen kein eigenes Netz: Sie gehören zum Draht darunter
  const hotPts = hot >= 0 ? dotSet(sc, hot) : null
  const dotHot = (x: number, y: number) => !!hotPts?.has(Math.round(x * 100) + ':' + Math.round(y * 100))
  if (hot < 0) strokes('all'); else { strokes('dim'); strokes('halo'); strokes('hot') }

  // Texte
  let font = '', fill = '', align = ''
  ctx.textBaseline = 'alphabetic'
  const min = 4.4 * dpr
  for (const t of sc.texts) {
    if (skip(t.own)) continue
    const h = t.size * k; if (h < min) continue
    const b = textBox(t); if (b[2] < vx0 || b[0] > vx1 || b[3] < vy0 || b[1] > vy1) continue
    const isHot = hot >= 0 && t.net === hot
    const f = `${t.bold ? '700 ' : ''}${h.toFixed(2)}px ${SCH_FONT}`; if (f !== font) { ctx.font = f; font = f }
    const c = isHot ? P.hi : inkColor(t.ink); if (c !== fill) { ctx.fillStyle = c; fill = c }
    const a = t.a === 's' ? 'left' : t.a === 'm' ? 'center' : 'right'; if (a !== align) { ctx.textAlign = a; align = a }
    ctx.globalAlpha = A * (t.pale ? 0.6 : 1) * (hot >= 0 && !isHot ? 0.35 : 1)
    const x = t.x * k + ox, y = t.y * k + oy
    if (t.up) { ctx.save(); ctx.translate(Math.round(x), y); ctx.rotate(-Math.PI / 2); ctx.fillText(t.t, 0, 0); ctx.restore() } else ctx.fillText(t.t, x, Math.round(y))
  }
  ctx.globalAlpha = 1
  // Übersicht: Sind die Beschriftungen zu klein zum Lesen, stehen Bezeichner und Wert in lesbarer Größe im Bauteil – wo Platz ist
  if (1.3 * v.s < 9 && !o.only) {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    const px = 11 * dpr
    for (const p of sc.parts) {
      if (!p.ref || skip(p.i)) continue
      const w = (p.body[2] - p.body[0]) * k, h = (p.body[3] - p.body[1]) * k
      // Kleine Zeichen (Widerstand, Kondensator, Diode) bleiben frei, sonst verdeckt die Schrift das Symbol
      if (p.body[2] - p.body[0] < 7 || p.body[3] - p.body[1] < 5) continue
      if (w < (p.ref.length * 6.6 + 6) * dpr || h < 16 * dpr) continue
      const x = (p.body[0] + p.body[2]) / 2 * k + ox, y = (p.body[1] + p.body[3]) / 2 * k + oy
      if (x < -w || y < -h || x > W * dpr + w || y > H * dpr + h) continue
      const two = h > 32 * dpr && w > (Math.min(p.value.length, 18) * 6.2 + 6) * dpr && /[^\s~–-]/.test(p.value) && p.value !== p.ref, vt = p.value.length > 18 ? p.value.slice(0, 17) + '…' : p.value
      ctx.globalAlpha = 0.82; ctx.fillStyle = P.bg; const bw = (Math.max(p.ref.length, two ? vt.length : 0) * 6.4 + 6) * dpr; ctx.fillRect(x - bw / 2, y - (two ? 14 : 8) * dpr, bw, (two ? 28 : 16) * dpr); ctx.globalAlpha = 1
      ctx.font = `700 ${px}px ${SCH_FONT}`; ctx.fillStyle = P.sch.ref; ctx.fillText(p.ref, x, y - (two ? 6.5 * dpr : 0))
      if (two) { ctx.font = `${px}px ${SCH_FONT}`; ctx.fillStyle = P.sch.value; ctx.fillText(vt, x, y + 7 * dpr) }
    }
  }
}
const dotCache = new WeakMap<Scene, Map<number, Set<string>>>()
/** Verbindungspunkte eines Netzes */
function dotSet(sc: Scene, net: number): Set<string> {
  let m = dotCache.get(sc); if (!m) { m = new Map(); dotCache.set(sc, m) }
  let s = m.get(net)
  if (!s) {
    s = new Set(); m.set(net, s)
    const segs = sc.groups.filter(g => g.z === 2).flatMap(g => g.lines.filter(l => l.net === net).map(l => l.p))
    for (const d of sc.dots) if (segs.some(p => { const L = (p[2] - p[0]) ** 2 + (p[3] - p[1]) ** 2, t = L ? Math.max(0, Math.min(1, ((d.x - p[0]) * (p[2] - p[0]) + (d.y - p[1]) * (p[3] - p[1])) / L)) : 0; return Math.hypot(p[0] + t * (p[2] - p[0]) - d.x, p[1] + t * (p[3] - p[1]) - d.y) < 0.03 })) s.add(Math.round(d.x * 100) + ':' + Math.round(d.y * 100))
  }
  return s
}
function frames(ctx: CanvasRenderingContext2D, sc: Scene, o: PaintOpts, ox: number, oy: number, k: number) {
  const { dpr, view: v } = o, S = P.sch, R = Math.round
  if (sc.frames.some(f => f.kind === 'sheet')) for (const f of sc.frames) if (f.kind === 'sheet') { ctx.fillStyle = P.sk.tagBg; ctx.fillRect(R(f.box[0] * k + ox), R(f.box[1] * k + oy), R((f.box[2] - f.box[0]) * k), R((f.box[3] - f.box[1]) * k)) }
  // Raster aus Punkten
  if (o.grid && o.grid * v.s >= 10) {
    const g = o.grid, d = Math.max(1, R(1.4 * dpr)), W = o.W * dpr, H = o.H * dpr
    ctx.fillStyle = S.fieldFill
    for (let x = Math.ceil(-ox / k / g) * g; x * k + ox < W; x += g) for (let y = Math.ceil(-oy / k / g) * g; y * k + oy < H; y += g) ctx.fillRect(R(x * k + ox - d / 2), R(y * k + oy - d / 2), d, d)
  }
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'
  for (const f of sc.frames) {
    const x = R(f.box[0] * k + ox) + 0.5, y = R(f.box[1] * k + oy) + 0.5, w = R((f.box[2] - f.box[0]) * k), h = R((f.box[3] - f.box[1]) * k)
    if (x > o.W * dpr || y > o.H * dpr + 30 || x + w < 0 || y + h < 0) continue
    const sheet = f.kind === 'sheet'
    ctx.strokeStyle = S.dim; ctx.lineWidth = Math.max(1, R(dpr)); ctx.globalAlpha = sheet ? 0.75 : 0.55
    if (!sheet) ctx.setLineDash([6 * dpr, 4 * dpr])
    ctx.strokeRect(x, y, w, h); ctx.setLineDash([]); ctx.globalAlpha = 1
    // Titel mindestens 12 px, nie breiter als der Rahmen
    const px = Math.max(12, Math.min(sheet ? 22 : 18, (sheet ? 3 : 2) * v.s)) * dpr
    ctx.font = `600 ${px}px system-ui, sans-serif`
    // Ein kurzer Rahmen darf den Namen nach rechts überstehen lassen, bis der nächste Rahmen auf dieser Höhe beginnt
    const top = y - 5 * dpr - px, room = sheet ? w : Math.min(...sc.frames.filter(g => g !== f && g.kind !== 'sheet' && g.box[0] >= f.box[2] - 0.01 && g.box[1] * k + oy - 5 * dpr - px < y && g.box[3] * k + oy > top).map(g => g.box[0] * k + ox - x - 8 * dpr), Infinity)
    let t = f.title; while (t.length > 2 && ctx.measureText(t).width > Math.max(w, room)) t = t.slice(0, -2) + '…'
    ctx.fillStyle = S.ref; if (w > 24 * dpr) ctx.fillText(t, x, y - 5 * dpr)
  }
}

/** Vorschau am Mauszeiger (Name eines Netzes, noch nicht gesetzt) */
export function ghostText(ctx: CanvasRenderingContext2D, t: string, x: number, y: number, px: number) {
  ctx.font = `${px}px ${SCH_FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillText(overbar(t).t, x, y)
}
/** Kleines Übersichtsbild: Rahmen, Bauteile und Drähte ohne Text */
export function paintMini(ctx: CanvasRenderingContext2D, sc: Scene, box: Box, W: number, H: number, dpr: number, hot: number) {
  const k = Math.min(W / (box[2] - box[0]), H / (box[3] - box[1])) * dpr
  const ox = W * dpr / 2 - (box[0] + box[2]) / 2 * k, oy = H * dpr / 2 - (box[1] + box[3]) / 2 * k, S = P.sch
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W * dpr, H * dpr)
  ctx.lineWidth = 1; ctx.strokeStyle = S.dim; ctx.globalAlpha = 0.6
  for (const f of sc.frames) ctx.strokeRect(f.box[0] * k + ox, f.box[1] * k + oy, (f.box[2] - f.box[0]) * k, (f.box[3] - f.box[1]) * k)
  const wires = (only: boolean) => { ctx.beginPath(); for (const g of sc.groups) if (g.z === 2) for (const l of g.lines) { if (only && l.net !== hot) continue; ctx.moveTo(l.p[0] * k + ox, l.p[1] * k + oy); ctx.lineTo(l.p[2] * k + ox, l.p[3] * k + oy) } ctx.stroke() }
  ctx.globalAlpha = hot >= 0 ? 0.35 : 0.8; ctx.strokeStyle = S.wire; wires(false)
  ctx.fillStyle = S.body
  for (const p of sc.parts) if (p.ref) ctx.fillRect(p.body[0] * k + ox, p.body[1] * k + oy, Math.max(1.5, (p.body[2] - p.body[0]) * k), Math.max(1.5, (p.body[3] - p.body[1]) * k))
  ctx.globalAlpha = 1
  if (hot >= 0) { ctx.strokeStyle = P.hi; ctx.lineWidth = 2; wires(true); ctx.fillStyle = P.hi; for (const f of sc.flags) if (f.net === hot) ctx.fillRect(f.box[0] * k + ox, f.box[1] * k + oy, Math.max(3, (f.box[2] - f.box[0]) * k), Math.max(3, (f.box[3] - f.box[1]) * k)) }
}
export type { TextPrim }
