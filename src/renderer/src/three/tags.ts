// Schilder mit Werten an Bauteilen (Temperatur, Strom, Bezeichner …): Sie liegen als Zeichnung über der 3D-Ansicht, überdecken
// sich nicht, und ihre Hinweislinien kreuzen sich nicht. Passt eines nirgends hin, fehlt es – und es wird gezählt.

export type Tone = 'neutral' | 'ok' | 'warn' | 'error' | 'info'
/** Schild an einem Bauteil (ref) – text ist die ganze Beschriftung */
export interface Tag { ref: string; text: string; tone?: Tone; /** nur zeigen, wenn die Seite des Bauteils zu sehen ist (sonst erscheint es mit „unten"/„oben") */ near?: boolean }

/** Ankerpunkt und Schildgröße in Bildpunkten */
export interface TagBox { x: number; y: number; w: number; h: number }
export interface Placed { /** Nummer des Schilds in der Eingabe */ i: number; x: number; y: number; w: number; h: number; /** Ende der Hinweislinie am Schild */ lx: number; ly: number }
export interface Frame { x0: number; y0: number; x1: number; y1: number }

/** Schneiden sich zwei Strecken? */
export function crosses(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const s = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => (qx - px) * (ry - py) - (qy - py) * (rx - px)
  const a = s(ax, ay, bx, by, cx, cy), b = s(ax, ay, bx, by, dx, dy), c = s(cx, cy, dx, dy, ax, ay), d = s(cx, cy, dx, dy, bx, by)
  return a * b < 0 && c * d < 0
}
const hits = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }, g: number) => a.x < b.x + b.w + g && b.x < a.x + a.w + g && a.y < b.y + b.h + g && b.y < a.y + a.h + g
/** Geht die Strecke durch das Rechteck (mit Rand g)? */
export function through(r: { x: number; y: number; w: number; h: number }, ax: number, ay: number, bx: number, by: number, g = 0): boolean {
  let t0 = 0, t1 = 1
  const dx = bx - ax, dy = by - ay
  for (const [p, q] of [[-dx, ax - (r.x - g)], [dx, r.x + r.w + g - ax], [-dy, ay - (r.y - g)], [dy, r.y + r.h + g - ay]]) {
    if (p === 0) { if (q < 0) return false; continue }
    const t = q / p
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t } else { if (t < t0) return false; if (t < t1) t1 = t }
  }
  return t1 >= t0
}

const DIRS = Array.from({ length: 16 }, (_, i) => { const a = -Math.PI / 2 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * Math.PI / 8; return [Math.cos(a), Math.sin(a)] as const })
const RINGS = [16, 30, 48, 70, 98, 132, 172, 220, 280]
const GAP = 4

/**
 * Schilder setzen. Reihenfolge der Eingabe = Rang (wichtige zuerst). prev = vorige Lage relativ zum Anker: Passt sie noch, bleibt das
 * Schild dort – beim Drehen springt es nicht. blocked = Flächen, die frei bleiben (Bedienleisten).
 */
export function layoutTags(tags: TagBox[], frame: Frame, prev?: (i: number) => { dx: number; dy: number } | undefined, blocked: { x: number; y: number; w: number; h: number }[] = []): Placed[] {
  const out: Placed[] = [], mx = (frame.x0 + frame.x1) / 2, my = (frame.y0 + frame.y1) / 2
  const inside = (t: TagBox) => t.x >= frame.x0 - 40 && t.x <= frame.x1 + 40 && t.y >= frame.y0 - 40 && t.y <= frame.y1 + 40
  tags.forEach((t, i) => {
    if (!inside(t)) return
    const at = (dx: number, dy: number): Placed => {
      const x = t.x + dx - t.w / 2, y = t.y + dy - t.h / 2
      // Linie endet an der nächsten Stelle des Schildrands
      return { i, x, y, w: t.w, h: t.h, lx: Math.max(x, Math.min(x + t.w, t.x)), ly: Math.max(y, Math.min(y + t.h, t.y)) }
    }
    const fits = (p: Placed) => {
      if (p.x < frame.x0 || p.y < frame.y0 || p.x + p.w > frame.x1 || p.y + p.h > frame.y1) return false
      for (const b of blocked) if (hits(p, b, GAP)) return false
      for (const q of out) {
        if (hits(p, q, GAP)) return false
        const a = tags[q.i]
        if (crosses(t.x, t.y, p.lx, p.ly, a.x, a.y, q.lx, q.ly) || through(q, t.x, t.y, p.lx, p.ly, 1) || through(p, a.x, a.y, q.lx, q.ly, 1)) return false
      }
      return true
    }
    const old = prev?.(i)
    if (old) { const p = at(old.dx, old.dy); if (fits(p)) { out.push(p); return } }
    // nach außen (weg von der Bildmitte) ist meist Platz und die Mitte bleibt frei
    const l = Math.hypot(t.x - mx, t.y - my) || 1, ox = (t.x - mx) / l, oy = (t.y - my) / l
    let best: Placed | null = null, score = Infinity
    for (const r of RINGS) {
      if (r > score) break
      for (const [ux, uy] of DIRS) {
        const p = at(ux * (r + t.w / 2), uy * (r + t.h / 2)), len = Math.hypot(p.lx - t.x, p.ly - t.y)
        // Anker anderer Schilder möglichst nicht zudecken
        let s = len + 14 * (1 - (ux * ox + uy * oy)) + (uy > 0 ? 6 : 0)
        if (s >= score || !fits(p)) continue
        for (let k = 0; k < tags.length; k++) if (k !== i) { const q = tags[k]; if (q.x > p.x - 3 && q.x < p.x + p.w + 3 && q.y > p.y - 3 && q.y < p.y + p.h + 3) s += 40 }
        if (s < score) { score = s; best = p }
      }
    }
    if (best) out.push(best)
  })
  return out
}

/**
 * Schilder in einer Spalte neben ihren Ankern (Beschriftung der Lagen; die Anker liegen übereinander an der Plattenecke): in der
 * Reihenfolge der Anker von oben nach unten, mit Abstand untereinander – alle finden Platz, keine Linie kreuzt eine andere. left = Spalte links statt rechts vom Stapel.
 */
export function columnTags(tags: TagBox[], frame: Frame, left = false): Placed[] {
  if (!tags.length) return []
  const order = tags.map((_, i) => i).sort((a, b) => tags[a].y - tags[b].y), H = tags[0].h, W = Math.max(...tags.map(t => t.w))
  const x = left ? Math.max(Math.min(...tags.map(t => t.x)) - 26 - W, frame.x0) : Math.min(Math.max(...tags.map(t => t.x)) + 26, frame.x1 - W)
  const step = Math.min(H + GAP, (frame.y1 - frame.y0 - H) / Math.max(1, tags.length - 1)), ys: number[] = []
  order.forEach((i, k) => { ys[k] = Math.max(tags[i].y - H / 2, k ? ys[k - 1] + step : frame.y0) })
  // unten hinausgeschoben: von unten her zurückschieben
  let max = frame.y1 - H
  for (let k = ys.length - 1; k >= 0; k--) { ys[k] = Math.min(ys[k], max); max = ys[k] - step }
  return order.map((i, k) => {
    const t = tags[i], px = left ? x + W - t.w : x, my = ys[k] + H / 2
    // Reicht der Platz nicht und liegt der Anker unter der Spalte, entfällt die Linie: Sie liefe durch fremde Schilder
    const free = left ? t.x > x + W : t.x < x
    return { i, x: px, y: ys[k], w: t.w, h: H, lx: free ? (left ? px + t.w : px) : t.x, ly: free ? my : t.y }
  })
}

/** Farben der Schilder; hell und dunkel getrennt, damit sie auf beiden Hintergründen lesbar sind */
export interface TagColors { bg: string; line: string; text: string; tone: Record<Tone, string>; halo: string }
export const TAG_COLORS: Record<'dark' | 'light', TagColors> = {
  dark: { bg: 'rgba(16,19,25,0.92)', line: 'rgba(255,255,255,0.34)', text: '#f2f4f8', halo: 'rgba(0,0,0,0.55)', tone: { neutral: '#aeb6c4', ok: '#4ad38a', warn: '#f5c451', error: '#ff6b6b', info: '#6aa9ff' } },
  light: { bg: 'rgba(255,255,255,0.95)', line: 'rgba(15,23,42,0.4)', text: '#171b24', halo: 'rgba(255,255,255,0.75)', tone: { neutral: '#66707f', ok: '#17803f', warn: '#b07600', error: '#c42b2b', info: '#1f5fc4' } }
}
export const TAG_FONT = '600 12.5px "Segoe UI Variable", "Segoe UI", Arial, sans-serif'
export const TAG_H = 23
/** Breite eines Schilds für seinen Text */
export const tagWidth = (ctx: CanvasRenderingContext2D, text: string) => Math.ceil(ctx.measureText(text).width) + 25

/** Ein gesetztes Schild zeichnen; far = Anker liegt auf der abgewandten Seite (gestrichelte Linie) */
export function drawTag(ctx: CanvasRenderingContext2D, p: Placed, a: { x: number; y: number }, text: string, tone: Tone, c: TagColors, far = false): void {
  const col = c.tone[tone]
  ctx.save()
  ctx.lineCap = 'round'
  if (Math.hypot(p.lx - a.x, p.ly - a.y) > 2) {
    for (const [w, s] of [[3.4, c.halo], [1.5, col]] as const) { ctx.lineWidth = w; ctx.strokeStyle = s; ctx.setLineDash(far && w < 2 ? [4, 4] : []); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(p.lx, p.ly); ctx.stroke() }
    ctx.setLineDash([])
  }
  ctx.beginPath(); ctx.arc(a.x, a.y, 3, 0, Math.PI * 2); ctx.fillStyle = far ? c.bg : col; ctx.fill(); ctx.lineWidth = 1.2; ctx.strokeStyle = far ? col : c.halo; ctx.stroke()
  ctx.beginPath(); ctx.roundRect(p.x, p.y, p.w, p.h, 6); ctx.fillStyle = c.bg; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = c.line; ctx.stroke()
  ctx.beginPath(); ctx.arc(p.x + 10, p.y + p.h / 2, 3.4, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill()
  ctx.font = TAG_FONT; ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.fillStyle = c.text
  ctx.fillText(text, p.x + 18, p.y + p.h / 2 + 0.5)
  ctx.restore()
}
