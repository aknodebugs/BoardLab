// Bild der EMV-Analyse über der Platine: Bezugsflächen, Bahnen nach Rückweg, Lücken und Schlitze, Weg der Abblockkondensatoren,
// Schaltschleifen. Farben und Zeichen stehen auch in der Legende (emcPanel.tsx) – beides immer zusammen ändern.
import type { Board, Side, Vec2 } from '@core/model'
import type { EmcResult, RefStatus } from '@core/emc/analyze'
import { decapPath, decapTone, sideOf, spotOf } from '@core/emc/spots'

export const EMC_COLORS: Record<RefStatus, string> = { ok: '#39d98a', far: '#ffb547', none: '#ff4d4d', mains: '#d266ff' }
export const TONE_COLORS = { ok: '#39d98a', info: '#ffb547', warn: '#ff4d4d', error: '#ff4d4d' } as const
export const HOT_COLORS = { ok: '#39d98a', info: '#ffd166', warn: '#ff7a59' } as const
export const PLANE_COLOR = 'rgba(70,150,215,0.3)'
/** So viele Lücken und Schlitze bekommen eine Marke im Bild (die längsten zuerst) */
export const MARKS_MAX = 60

const cut = (ctx: CanvasRenderingContext2D, pts: Vec2[]) => { ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y); for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y) }

/** Überzug für eine Platinenseite. sel = Schaltregler oder eine Stelle (siehe core/emc/spots.ts). */
export function paintEmc(board: Board, res: EmcResult, side: Side, selNet: number | null, sel: string | null = null): HTMLCanvasElement {
  const bb = board.bbox, W = bb.maxX - bb.minX, H = bb.maxY - bb.minY
  const ppm = Math.max(8, Math.min(40, 6000 / Math.max(W, H)))
  const c = document.createElement('canvas'); c.width = Math.round(W * ppm); c.height = Math.round(H * ppm)
  const ctx = c.getContext('2d')!
  ctx.fillStyle = 'rgba(4,6,10,0.7)'; ctx.fillRect(0, 0, c.width, c.height)
  ctx.setTransform(ppm, 0, 0, ppm, -bb.minX * ppm, -bb.minY * ppm)
  const layer = side === 'top' ? 'F.Cu' : 'B.Cu', u = Math.max(0.55, Math.min(2.2, Math.max(W, H) / 110))
  const mains = new Set(res.mains?.nets ?? []), here = (s: Side | undefined) => !s || s === side
  // Kupferflächen dieser Lage
  for (const z of board.zones) {
    if (z.layer !== layer) continue
    ctx.fillStyle = mains.has(board.nets[z.net]) ? 'rgba(210,102,255,0.3)' : PLANE_COLOR
    z.polys.forEach((p, i) => {
      ctx.beginPath()
      for (const ring of [p, ...(z.holes?.[i] ?? [])]) { if (ring.length < 3) continue; ctx.moveTo(ring[0].x, ring[0].y); for (let k = 1; k < ring.length; k++) ctx.lineTo(ring[k].x, ring[k].y); ctx.closePath() }
      ctx.fill('evenodd')
    })
  }
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  for (const pass of [0, 1]) for (const s of res.segments) {
    if (s.layer !== layer) continue
    const bad = s.status === 'far' || s.status === 'none'
    if ((pass === 1) !== bad) continue // auffällige Stücke zuletzt, damit sie oben liegen
    ctx.globalAlpha = selNet !== null && s.net !== selNet ? 0.18 : 1
    ctx.strokeStyle = EMC_COLORS[s.status]; ctx.lineWidth = Math.max(s.w, bad ? 0.5 : 0.3)
    cut(ctx, [s.a, s.b]); ctx.stroke()
  }
  ctx.globalAlpha = 1
  // Beschriftung: auf der Unterseite gespiegelt, weil man von der anderen Seite darauf schaut
  const label = (t: string, p: Vec2, col: string) => {
    ctx.save(); ctx.translate(p.x, p.y); if (side === 'bottom') ctx.scale(-1, 1)
    ctx.font = `600 ${1.5 * u}px "Segoe UI", sans-serif`; ctx.textBaseline = 'middle'
    // am Rand auf die andere Seite der Marke, sonst schneidet die Platinenkante die Nummer ab
    const near = (side === 'bottom' ? p.x - bb.minX : bb.maxX - p.x) < 3.5 * u, x = near ? -1.25 * u : 1.25 * u; ctx.textAlign = near ? 'right' : 'left'
    ctx.lineWidth = 0.4 * u; ctx.strokeStyle = '#06080c'; ctx.strokeText(t, x, 0); ctx.fillStyle = col; ctx.fillText(t, x, 0); ctx.restore()
  }
  // Lücken (Ring) und Schlitze (Raute); auf Innenlagen gestrichelt und auf beiden Seiten
  const mark = (kind: 'g' | 's', i: number, m: { net: number; layer: string; at: Vec2 }) => {
    const s = sideOf(m.layer); if (!here(s)) return
    const col = kind === 'g' ? EMC_COLORS.none : EMC_COLORS.far, r = 0.85 * u
    ctx.globalAlpha = selNet !== null && m.net !== selNet ? 0.3 : 1
    ctx.beginPath(); if (kind === 'g') ctx.arc(m.at.x, m.at.y, r, 0, Math.PI * 2); else { ctx.moveTo(m.at.x, m.at.y - r); ctx.lineTo(m.at.x + r, m.at.y); ctx.lineTo(m.at.x, m.at.y + r); ctx.lineTo(m.at.x - r, m.at.y); ctx.closePath() }
    ctx.setLineDash([]); ctx.strokeStyle = '#06080c'; ctx.lineWidth = 0.42 * u; ctx.stroke()
    ctx.setLineDash(s ? [] : [0.5 * u, 0.4 * u]); ctx.strokeStyle = col; ctx.lineWidth = 0.22 * u; ctx.stroke(); ctx.setLineDash([])
    label(String(i + 1), m.at, col); ctx.globalAlpha = 1
  }
  res.slots?.slice(0, MARKS_MAX).forEach((s, i) => mark('s', i, s))
  res.gapList?.slice(0, MARKS_MAX).forEach((g, i) => mark('g', i, g))
  // Abblockkondensatoren: der gemessene Weg im Kupfer, ohne verlegte Verbindung die Luftlinie
  res.decaps.forEach((d, i) => {
    const mine = board.footprints.find(f => f.ref === d.ref)?.side ?? 'top', capSide = board.footprints.find(f => f.ref === d.cap)?.side ?? mine, col = TONE_COLORS[decapTone(d)], on = sel === `d:${i}`
    ctx.strokeStyle = col; ctx.fillStyle = col
    const way = d.capAt ? decapPath(board, d) : null
    if (way) for (let k = 1; k < way.pts.length; k++) {
      const own = way.layers[k] === layer
      if (!own && !on) continue
      ctx.lineWidth = own ? 0.28 * u : 0.16 * u; ctx.setLineDash(own ? [] : [0.5 * u, 0.4 * u]); cut(ctx, [way.pts[k - 1], way.pts[k]]); ctx.stroke()
    } else if (d.capAt && here(mine)) { ctx.lineWidth = 0.18 * u; ctx.setLineDash([0.6 * u, 0.5 * u]); cut(ctx, [d.at, d.capAt]); ctx.stroke() }
    ctx.setLineDash([]); ctx.lineWidth = 0.22 * u
    if (here(mine)) { ctx.beginPath(); ctx.arc(d.at.x, d.at.y, 0.55 * u, 0, Math.PI * 2); ctx.stroke() }
    if (d.capAt && here(capSide)) ctx.strokeRect(d.capAt.x - 0.5 * u, d.capAt.y - 0.5 * u, u, u)
  })
  if (res.mains && res.mains.layer === layer) {
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 0.25; ctx.setLineDash([0.8, 0.5]); cut(ctx, [res.mains.a, res.mains.b]); ctx.stroke(); ctx.setLineDash([])
    ctx.beginPath(); ctx.arc(res.mains.a.x, res.mains.a.y, 0.9, 0, Math.PI * 2); ctx.stroke()
  }
  paintHotLoops(ctx, board, res, layer, sel)
  // gewählte Stelle: Ring und Fadenkreuz bis zum Rand, damit sie auch auf einer großen Platine zu finden ist
  const spot = spotOf(board, res, sel)
  if (spot) {
    const b = spot.box, x = (b.minX + b.maxX) / 2, y = (b.minY + b.maxY) / 2, r = Math.hypot(b.maxX - b.minX, b.maxY - b.minY) / 2 + 2 * u
    ctx.globalAlpha = 0.85; ctx.setLineDash(here(spot.side) ? [] : [0.8 * u, 0.6 * u])
    for (const [col, w] of [['#06080c', 0.5 * u], ['#ffffff', 0.24 * u]] as const) {
      ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.moveTo(bb.minX, y); ctx.lineTo(x - r, y); ctx.moveTo(x + r, y); ctx.lineTo(bb.maxX, y); ctx.moveTo(x, bb.minY); ctx.lineTo(x, y - r); ctx.moveTo(x, y + r); ctx.lineTo(x, bb.maxY); ctx.stroke()
    }
    // die gewählte Marke zuoberst: In einem Haufen verdecken sich die Nummern sonst
    ctx.setLineDash([]); ctx.globalAlpha = 1
    const m = /^([gs]):(\d+)$/.exec(sel!), hit = m && (m[1] === 'g' ? res.gapList : res.slots)?.[+m[2]]
    if (hit) mark(m![1] as 'g' | 's', +m![2], hit)
  }
  return c
}

/** Schaltschleifen: Fläche und Bauteile auf der Seite des Reglers, Teilstücke auf dieser Lage durchgezogen, bei gewählter Schleife die anderen Lagen gestrichelt */
function paintHotLoops(ctx: CanvasRenderingContext2D, board: Board, res: EmcResult, layer: string, sel: string | null) {
  // eine gewählte Schleife steht allein im Bild; andere Auswahlen (Lücke, Kondensator) blenden keine aus
  const one = res.hotLoops.some(l => l.ref === sel)
  for (const l of res.hotLoops) {
    if (l.status !== 'ok' || l.poly.length < 3 || (one && sel !== l.ref)) continue
    const col = HOT_COLORS[l.level], mine = one || (board.footprints.find(f => f.ref === l.ref)?.side === 'bottom') === (layer === 'B.Cu')
    if (mine) { ctx.globalAlpha = 0.28; ctx.fillStyle = col; cut(ctx, l.poly); ctx.closePath(); ctx.fill('evenodd') }
    ctx.globalAlpha = 1; ctx.strokeStyle = col; ctx.lineCap = 'round'
    for (const g of l.legs) for (let k = 1; k < g.pts.length; k++) {
      const own = g.inside || !g.routed ? mine : g.layers[k] === layer
      if (!own && !mine) continue
      ctx.lineWidth = own ? 0.35 : 0.2; ctx.setLineDash(g.inside ? [0.25, 0.35] : own ? [] : [0.6, 0.4])
      cut(ctx, [g.pts[k - 1], g.pts[k]]); ctx.stroke()
    }
    ctx.setLineDash([])
  }
}
