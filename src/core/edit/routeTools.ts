// Verlege-Hilfen: mehrere Leiterbahnen parallel führen und Mäander (Zickzack) in eine Leiterbahn einfügen.
// Reine Geometrie auf dem Board-Modell, ohne Oberfläche.
import type { Board, Track, Vec2 } from '../model'
import { corner45 } from './edit'

const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y })
const len = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y)
const unit = (a: Vec2, b: Vec2): Vec2 => { const l = len(a, b) || 1; return { x: (b.x - a.x) / l, y: (b.y - a.y) / l } }
const left = (u: Vec2): Vec2 => ({ x: -u.y, y: u.x })
const r6 = (v: number) => Math.round(v * 1e6) / 1e6
const pt = (x: number, y: number): Vec2 => ({ x: r6(x), y: r6(y) })

/** Entfernt doppelte Punkte und Punkte, die auf einer Geraden zwischen ihren Nachbarn liegen. */
export function simplify(pts: Vec2[]): Vec2[] {
  const out: Vec2[] = []
  for (const p of pts) {
    if (out.length && len(out[out.length - 1], p) < 1e-6) continue
    if (out.length >= 2) {
      const a = out[out.length - 2], b = out[out.length - 1], u = unit(a, b), v = unit(b, p)
      if (Math.abs(u.x * v.y - u.y * v.x) < 1e-9 && u.x * v.x + u.y * v.y > 0) out.pop()
    }
    out.push(p)
  }
  return out
}

export const pathLength = (pts: Vec2[]) => pts.reduce((s, p, i) => i ? s + len(pts[i - 1], p) : 0, 0)

/**
 * Linienzug seitlich versetzen (off > 0 = links in Laufrichtung). Die Ecken werden auf Gehrung gesetzt,
 * die Abstände zwischen parallelen Zügen bleiben also auch im Knick gleich.
 */
export function offsetPolyline(pts: Vec2[], off: number): Vec2[] {
  const p = simplify(pts)
  if (p.length < 2 || !off) return p
  const out: Vec2[] = []
  for (let i = 0; i < p.length; i++) {
    const u = i > 0 ? unit(p[i - 1], p[i]) : null, v = i < p.length - 1 ? unit(p[i], p[i + 1]) : null
    if (!u || !v) { const n = left((u ?? v)!); out.push(pt(p[i].x + n.x * off, p[i].y + n.y * off)); continue }
    const n1 = left(u), n2 = left(v), dot = n1.x * n2.x + n1.y * n2.y
    // Gehrung: Punkt, der zu beiden versetzten Geraden gehört. Bei sehr spitzen Knicken begrenzt, damit er nicht ins Unendliche läuft.
    const k = off / Math.max(0.15, 1 + dot)
    out.push(pt(p[i].x + (n1.x + n2.x) * k, p[i].y + (n1.y + n2.y) * k))
  }
  return out
}

export interface BundleStart { at: Vec2; net: number; layer: string; w: number }
export interface BundleRoute { net: number; layer: string; w: number; pts: Vec2[] }

/**
 * Mehrere Leiterbahnen gemeinsam führen. `path` ist der Weg der Bündelmitte (ab dem Sammelpunkt), `gap` der freie
 * Abstand zwischen benachbarten Bahnen. Jede Bahn läuft von ihrem Startpunkt 45°-geführt auf ihren Platz im Bündel
 * und folgt dann dem Weg. Die Reihenfolge im Bündel richtet sich nach der Lage der Startpunkte – so kreuzt nichts.
 */
export function bundleRoutes(starts: BundleStart[], path: Vec2[], gap: number, diagFirst = false): BundleRoute[] {
  const mid = simplify(path)
  if (!starts.length || !mid.length) return []
  // Richtung am Sammelpunkt: erstes Wegstück, sonst von der Mitte der Startpunkte zum Sammelpunkt (auf 45° gerastet)
  const c = { x: starts.reduce((s, q) => s + q.at.x, 0) / starts.length, y: starts.reduce((s, q) => s + q.at.y, 0) / starts.length }
  let u: Vec2
  if (mid.length > 1) u = unit(mid[0], mid[1])
  else { const a = Math.round(Math.atan2(mid[0].y - c.y, mid[0].x - c.x) / (Math.PI / 4)) * (Math.PI / 4); u = { x: Math.cos(a), y: Math.sin(a) } }
  const n = left(u)
  const order = starts.map((s, i) => ({ s, i, side: (s.at.x - c.x) * n.x + (s.at.y - c.y) * n.y })).sort((a, b) => a.side - b.side || a.i - b.i)
  // Plätze: Mitte des Bündels liegt auf dem Weg
  const pos: number[] = []; let run = 0
  order.forEach((o, k) => { if (k) run += order[k - 1].s.w / 2 + gap + o.s.w / 2; pos.push(run) })
  const shift = run / 2
  const out: BundleRoute[] = new Array(starts.length)
  order.forEach((o, k) => {
    const off = pos[k] - shift
    const line = mid.length > 1 ? offsetPolyline(mid, off) : [pt(mid[0].x + n.x * off, mid[0].y + n.y * off)]
    // Einlauf gestaffelt: Äußere Bahnen treffen etwas später (beim Auffächern früher) auf ihren Platz – sonst lägen die
    // schrägen Einlaufstücke nur im Abstand Raster/√2 nebeneinander.
    const side = (o.s.at.x - mid[0].x) * n.x + (o.s.at.y - mid[0].y) * n.y
    const st = (Math.SQRT2 - 1) * Math.abs(off) * (Math.abs(side) >= Math.abs(off) ? 1 : -1)
    const join = pt(line[0].x + u.x * st, line[0].y + u.y * st)
    const knee = corner45(o.s.at, join, diagFirst)
    out[o.i] = { net: o.s.net, layer: o.s.layer, w: o.s.w, pts: simplify([o.s.at, knee, join, ...(st < 0 ? line : line.slice(1))]) }
  })
  return out
}

export const routesToTracks = (routes: BundleRoute[]): Track[] =>
  routes.flatMap(r => r.pts.slice(1).map((p, i) => ({ layer: r.layer, a: r.pts[i], b: p, w: r.w, net: r.net })))

// ---------- Mäander ----------

export interface MeanderOptions {
  /** Ausschlag zur Seite, gemessen von der Mittellinie bis zur Bahnmitte (mm) */
  amp: number
  /** Abstand benachbarter Schenkel, Mitte zu Mitte (mm) */
  pitch: number
  /** beide Seiten der Linie nutzen oder nur eine */
  sides: 'both' | 'left' | 'right'
  /** Ecken abschrägen (45°) statt rechtwinklig */
  chamfer: boolean
}

/**
 * Mäander zwischen a und b: so viele Schenkel, wie auf die Strecke passen (mit geradem Ein- und Auslauf).
 * Liefert die Punkte einschließlich a und b; passt kein Schenkel, nur [a, b].
 */
export function meanderPoints(a: Vec2, b: Vec2, o: MeanderOptions): Vec2[] {
  const L = len(a, b), p = o.pitch, amp = o.amp
  if (!(p > 0) || !(amp > 0) || L < p * 2) return [a, b]
  const u = unit(a, b), n = left(u)
  const both = o.sides === 'both', sgn = o.sides === 'right' ? -1 : 1
  // Schenkel im Raster p; bei „beide Seiten" wechselt jede Querung die Seite, sonst gehört zu jedem Ausschlag ein Hin und ein Zurück
  const lead = p / 2
  const cross = Math.floor((L - 2 * lead) / p) + 1
  const count = both ? cross : cross - (cross % 2 ? 1 : 0) // eine Seite: gerade Anzahl Querungen (hin und zurück)
  if (count < 2) return [a, b]
  const span = (count - 1) * p, s0 = (L - span) / 2
  const c = o.chamfer ? Math.min(p / 2, amp) * 0.5 : 0
  const at = (s: number, t: number) => pt(a.x + u.x * s + n.x * t, a.y + u.y * s + n.y * t)
  const pts: Vec2[] = [a]
  // Höhen zwischen den Querungen: bei beiden Seiten +A, −A, +A …; bei einer Seite A, 0, A, 0 …
  let level = 0
  for (let i = 0; i < count; i++) {
    const s = s0 + i * p
    const next = i === count - 1 ? 0 : both ? (i % 2 ? -amp : amp) * sgn : (i % 2 ? 0 : amp * sgn)
    // senkrechter Schenkel von level nach next bei s, mit abgeschrägten Ecken
    const dir = Math.sign(next - level)
    if (dir) {
      const h = Math.abs(next - level), cc = Math.min(c, h / 2)
      if (cc > 0) { pts.push(at(s - cc, level), at(s, level + dir * cc), at(s, next - dir * cc), at(s + cc, next)) }
      else pts.push(at(s, level), at(s, next))
    }
    level = next
  }
  pts.push(b)
  return simplify(pts)
}

/** Ausschlag, mit dem der Mäander zwischen a und b die Länge `target` erreicht (Suche zwischen 0 und maxAmp). */
export function meanderForLength(a: Vec2, b: Vec2, o: MeanderOptions, target: number, maxAmp: number): { amp: number; length: number } {
  const at = (amp: number) => pathLength(meanderPoints(a, b, { ...o, amp }))
  const top = at(maxAmp)
  if (target >= top) return { amp: maxAmp, length: top }
  if (target <= len(a, b)) return { amp: 0, length: len(a, b) }
  let lo = 0, hi = maxAmp
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (at(m) < target) lo = m; else hi = m }
  const amp = Math.round(hi * 1000) / 1000
  return { amp, length: at(amp) }
}

/** Ersetzt die gerade Leiterbahn i durch einen Mäander. Gibt die Platine und die Nummern der neuen Stücke zurück. */
export function meanderTrack(b: Board, i: number, o: MeanderOptions): { board: Board; added: number[]; length: number } {
  const t = b.tracks[i]
  if (!t || t.m) return { board: b, added: [], length: 0 }
  const pts = meanderPoints(t.a, t.b, o)
  if (pts.length <= 2) return { board: b, added: [], length: len(t.a, t.b) }
  const segs: Track[] = pts.slice(1).map((p, k) => ({ ...t, a: pts[k], b: p, m: undefined }))
  const tracks = [...b.tracks.slice(0, i), ...b.tracks.slice(i + 1), ...segs], first = b.tracks.length - 1
  return { board: { ...b, tracks, edited: true }, added: segs.map((_, k) => first + k), length: pathLength(pts) }
}

/** Länge des zusammenhängenden Zugs aus den Leiterbahnen `idx` (Bögen über ihre Sehne genähert). */
export const tracksLength = (b: Board, idx: number[]) => idx.reduce((s, i) => s + (b.tracks[i] ? len(b.tracks[i].a, b.tracks[i].b) : 0), 0)
