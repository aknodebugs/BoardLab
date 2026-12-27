// Verlege-Hilfen: mehrere Leiterbahnen parallel führen und Mäander (Zickzack) in eine Leiterbahn einfügen.
// Reine Geometrie auf dem Board-Modell, ohne Oberfläche.
import type { Board, Track, Vec2 } from '../model'
import { corner45 } from './edit'
import { segSeg } from './copper'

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

/** Ist ein Stück einer Bahn frei von fremdem Kupfer? Fehlt die Angabe, zählen nur die Bahnen des Bündels untereinander. */
export type BundleFree = (r: { net: number; layer: string; w: number }, a: Vec2, b: Vec2) => boolean
/** Verstöße eines Bündels: Bahnen, die sich näher kommen als `gap`, und Stücke, denen fremdes Kupfer im Weg liegt */
export function bundleClashes(rs: BundleRoute[], gap: number, free?: BundleFree): number {
  let n = 0
  for (let i = 0; i < rs.length; i++) {
    const A = rs[i]
    if (free) for (let k = 1; k < A.pts.length; k++) if (!free(A, A.pts[k - 1], A.pts[k])) n++
    for (let j = i + 1; j < rs.length; j++) {
      const B = rs[j], need = A.w / 2 + gap + B.w / 2 - 1e-4
      for (let k = 1; k < A.pts.length; k++) for (let m = 1; m < B.pts.length; m++) if (segSeg(A.pts[k - 1], A.pts[k], B.pts[m - 1], B.pts[m]).d < need) n++
    }
  }
  return n
}
/**
 * Bündel entlang `mid`: Jede Bahn läuft ab ihrem Startpunkt in Richtung des ersten Wegstücks, wechselt mit einem 45°-Stück
 * auf ihren Platz und folgt dem Weg. Wechseln zwei Nachbarn in dieselbe Richtung, liegen die schrägen Stücke nur dann weit
 * genug auseinander, wenn die vordere früher abbiegt: senkrecht zum Schrägen gemessen bleibt sonst nur Raster/√2.
 * late: so spät wie möglich abbiegen (bis zum Anfang des Wegs), sonst frühestens `wait` hinter dem letzten Startpunkt.
 */
function lead(starts: BundleStart[], mid: Vec2[], u: Vec2, gap: number, late: boolean, wait: number): BundleRoute[] | null {
  const n = left(u), o = mid[0], along = (p: Vec2) => (p.x - o.x) * u.x + (p.y - o.y) * u.y, side = (p: Vec2) => (p.x - o.x) * n.x + (p.y - o.y) * n.y
  const l = starts.map((s, i) => ({ s, i, from: along(s.at), t: side(s.at), off: 0, turn: 0 })).sort((a, b) => a.t - b.t || a.i - b.i)
  // Plätze: Mitte des Bündels liegt auf dem Weg
  let run = 0
  l.forEach((q, k) => { if (k) run += l[k - 1].s.w / 2 + gap + q.s.w / 2; q.off = run })
  for (const q of l) q.off -= run / 2
  const way = (q: typeof l[number]) => Math.abs(q.off - q.t), first = Math.max(...l.map(q => q.from))
  for (const q of l) q.turn = late ? -way(q) : Math.max(q.from, first + wait)
  // Staffelung: „dn" wandert zur kleineren Seite, „up" zur größeren; die jeweils vordere Bahn biegt zuerst ab
  const slack = (k: number) => Math.SQRT2 * (l[k + 1].off - l[k].off) - (l[k + 1].t - l[k].t)
  const dir = (q: typeof l[number]) => Math.abs(q.off - q.t) < 1e-9 ? 0 : Math.sign(q.off - q.t)
  for (let r = 0; r < l.length; r++) for (let k = 0; k + 1 < l.length; k++) {
    const A = l[k], B = l[k + 1], d = dir(A); if (!d || d !== dir(B)) continue
    const early = d < 0 ? A : B, then = d < 0 ? B : A
    if (late) early.turn = Math.min(early.turn, then.turn - slack(k)); else then.turn = Math.max(then.turn, early.turn + slack(k))
  }
  if (late && l.some(q => q.turn < q.from - 1e-9)) return null
  const at = (s: number, t: number) => pt(o.x + u.x * s + n.x * t, o.y + u.y * s + n.y * t), end = Math.max(0, ...l.map(q => q.turn + way(q)))
  const out: BundleRoute[] = new Array(starts.length)
  for (const q of l) {
    const there = q.turn + way(q), line = mid.length > 1 ? offsetPolyline(mid, q.off).slice(1) : [at(end, q.off)]
    if (mid.length > 1 && there > along(line[0]) + 1e-6) return null // der Platz wäre erst hinter dem ersten Knick erreicht
    out[q.i] = { net: q.s.net, layer: q.s.layer, w: q.s.w, pts: simplify([q.s.at, at(q.turn, q.t), at(there, q.off), ...line]) }
  }
  return out
}

/**
 * Mehrere Leiterbahnen gemeinsam führen. `path` ist der Weg der Bündelmitte (ab dem Sammelpunkt), `gap` der freie
 * Abstand zwischen benachbarten Bahnen. Jede Bahn läuft von ihrem Startpunkt 45°-geführt auf ihren Platz im Bündel
 * und folgt dann dem Weg. Die Reihenfolge im Bündel richtet sich nach der Lage der Startpunkte – so kreuzt nichts.
 * Es gilt der erste Einlauf, bei dem alle Bahnen den Abstand halten: am Sammelpunkt einfädeln, sonst gleich hinter den
 * Startpunkten zusammenrücken und gemeinsam zum Sammelpunkt laufen, zuletzt quer aus einer Reihe heraus. Geht keiner, kommt
 * der mit den wenigsten Verstößen zurück – ob er taugt, sagt bundleClashes.
 */
export function bundleRoutes(starts: BundleStart[], path: Vec2[], gap: number, diagFirst = false, free?: BundleFree): BundleRoute[] {
  const mid = simplify(path), half = starts.reduce((s, q) => s + q.w + gap, -gap) / 2
  if (!starts.length || !mid.length) return []
  // Ein letztes Stück, das kürzer ist als der Versatz der inneren Bahn im Knick, liefe dort rückwärts: Das Bündel endet am Knick davor
  while (mid.length > 2) { const [a, b, e] = mid.slice(-3), p = unit(a, b), q = unit(b, e), dot = p.x * q.x + p.y * q.y; if (len(b, e) > half * Math.abs(p.x * q.y - p.y * q.x) / Math.max(0.15, 1 + dot) + 0.05) break; mid.pop() }
  const c = pt(starts.reduce((s, q) => s + q.at.x, 0) / starts.length, starts.reduce((s, q) => s + q.at.y, 0) / starts.length)
  // Richtung am Sammelpunkt: erstes Wegstück, sonst von der Mitte der Startpunkte zum Sammelpunkt (auf 45° gerastet)
  const snap = (a: number): Vec2 => { const k = Math.round(a / (Math.PI / 4)) * (Math.PI / 4); return { x: Math.cos(k), y: Math.sin(k) } }
  const u = mid.length > 1 ? unit(mid[0], mid[1]) : snap(Math.atan2(mid[0].y - c.y, mid[0].x - c.x))
  const span = Math.max(...starts.map(q => len(q.at, c))) + 2 * half + 0.5, WAIT = [0, 0.3, 0.6, 1, 1.5, 2.5, 4]
  let best: { n: number; rs: BundleRoute[] } | null = null
  const take = (rs: BundleRoute[] | null) => { if (!rs) return false; const n = bundleClashes(rs, gap, free); if (!best || n < best.n) best = { n, rs }; return !n }
  const at = (m: Vec2[], dir: Vec2, late: boolean) => late ? take(lead(starts, m, dir, gap, true, 0)) : WAIT.some(w => take(lead(starts, m, dir, gap, false, w)))
  /** Weg schon ab der Mitte der Startpunkte (über q) */
  const from = (q: Vec2[], df: boolean) => { const e = q[q.length - 1], m = simplify([...q, corner45(e, mid[0], df), ...mid]); return m.length > 1 && at(m, unit(m[0], m[1]), false) }
  const done = [!diagFirst, diagFirst].some(late => at(mid, u, late)) || [diagFirst, !diagFirst].some(df => from([c], df))
    || [0, 1, 2, 3, 4, 5, 6, 7].map(k => snap(k * Math.PI / 4)).sort((a, b) => len(pt(c.x + a.x, c.y + a.y), mid[0]) - len(pt(c.x + b.x, c.y + b.y), mid[0]))
      .some(v => [span, span * 2].some(h => from([c, pt(c.x + v.x * h, c.y + v.y * h)], diagFirst)))
  return done || best ? best!.rs : []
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
