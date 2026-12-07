// Ecken der Platine abrunden wie im CAD: Ecke wählen, Radius angeben. Die Rundung ist tangential an beide Kanten
// und wird als feines Vieleck gespeichert (Sehnen ≤ 0,15 mm, Schritte ≤ 15°). Eine schon gerundete Ecke wird
// wiedererkannt: ein neuer Radius ersetzt die alte Rundung, Radius 0 macht die Ecke wieder spitz.
import type { Board, Vec2 } from '../model'

const sub = (a: Vec2, b: Vec2) => ({ x: a.x - b.x, y: a.y - b.y })
const len = (a: Vec2) => Math.hypot(a.x, a.y)
const norm = (a: Vec2) => { const l = len(a) || 1; return { x: a.x / l, y: a.y / l } }
const deg = (r: number) => r * 180 / Math.PI
const r2 = (n: number) => Math.round(n * 100) / 100
const fmt = (n: number) => String(r2(n)).replace('.', ',')

/** größter Knick, der noch als Teil eines Bogens gilt (Grad), und längste Bogensehne (mm) */
const ARC_TURN = 25, ARC_CHORD = 3

/** Knickwinkel an Ecke k (Grad, mit Vorzeichen; 0 = gerade weiter). */
export function turnAt(pts: Vec2[], k: number): number {
  const n = pts.length, a = sub(pts[k], pts[(k - 1 + n) % n]), b = sub(pts[(k + 1) % n], pts[k])
  return deg(Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y))
}

export interface CornerInfo {
  /** 'sharp' = echte Ecke, 'arc' = schon gerundet (Bogen aus vielen kurzen Stücken) */
  kind: 'sharp' | 'arc'
  /** Ecken der Kontur, die zur Ecke gehören (bei einem Bogen alle Bogenpunkte, der Reihe nach) */
  idx: number[]
  /** Spitze der Ecke (bei einem Bogen: Schnitt der beiden anschließenden Kanten) */
  tip: Vec2
  /** Innenwinkel zwischen den Kanten in Grad */
  angle: number
  /** vorhandener Radius (nur bei einem Bogen, geschätzt) */
  radius?: number
  /** größter möglicher Radius an dieser Ecke */
  maxR: number
}

const smallTurn = (t: number) => Math.abs(t) > 0.05 && Math.abs(t) <= ARC_TURN

/** Ecke an Index i erkennen – spitz oder schon gerundet. null, wenn dort keine Ecke ist (gerade durch). */
export function cornerInfo(pts: Vec2[], i: number): CornerInfo | null {
  const n = pts.length
  if (n < 3) return null
  const t = turnAt(pts, i)
  if (Math.abs(t) < 0.5) return null
  const edge = (k: number) => len(sub(pts[(k + 1) % n], pts[k]))   // Kante k → k+1
  const single = !smallTurn(t) || ![-1, 1].some(d => { const k = (i + d + n) % n, tk = turnAt(pts, k); return smallTurn(tk) && Math.sign(tk) === Math.sign(t) && edge(d < 0 ? k : i) <= ARC_CHORD })
  if (single) {
    const A = pts[(i - 1 + n) % n], P = pts[i], C = pts[(i + 1) % n]
    const angle = 180 - Math.abs(t)
    return { kind: 'sharp', idx: [i], tip: P, angle, maxR: Math.min(len(sub(A, P)), len(sub(C, P))) * Math.tan(angle / 2 * Math.PI / 180) }
  }
  // Bogen: zusammenhängende kleine Knicke gleicher Richtung mit kurzen Sehnen
  const sign = Math.sign(t)
  const ok = (k: number) => { const tk = turnAt(pts, k); return smallTurn(tk) && Math.sign(tk) === sign }
  let s = i, e = i, guard = 0
  while (guard++ < n && ok((s - 1 + n) % n) && edge((s - 1 + n) % n) <= ARC_CHORD && (s - 1 + n) % n !== e) s = (s - 1 + n) % n
  guard = 0
  while (guard++ < n && ok((e + 1) % n) && edge(e) <= ARC_CHORD && (e + 1) % n !== s) e = (e + 1) % n
  const idx: number[] = []
  for (let k = s; ; k = (k + 1) % n) { idx.push(k); if (k === e) break }
  if (idx.length >= n - 1) return null   // ganze Kontur ist rund (Kreis) – keine Kanten zum Anschließen
  const total = idx.reduce((sum, k) => sum + turnAt(pts, k), 0)
  if (Math.abs(total) < 5) return null
  // Tangenten: Kante vor dem Bogen und Kante nach dem Bogen
  const A0 = pts[(s - 1 + n) % n], A1 = pts[s], C0 = pts[e], C1 = pts[(e + 1) % n]
  const d1 = sub(A1, A0), d2 = sub(C1, C0), den = d1.x * d2.y - d1.y * d2.x
  if (Math.abs(den) < 1e-9) return null   // parallele Kanten (Halbkreis): keine Spitze
  const q = sub(C0, A0), u = (q.x * d2.y - q.y * d2.x) / den
  const tip = { x: A0.x + d1.x * u, y: A0.y + d1.y * u }
  const angle = 180 - Math.abs(total)
  const half = angle / 2 * Math.PI / 180
  const tA = len(sub(A1, tip)), tC = len(sub(C0, tip))
  const radius = (tA + tC) / 2 * Math.tan(half)
  // Platz bis zur nächsten Ecke vor bzw. nach dem Bogen
  const room = Math.min(len(sub(A0, tip)), len(sub(C1, tip)))
  return { kind: 'arc', idx, tip, angle, radius, maxR: room * Math.tan(half) }
}

/** Bogenpunkte für eine Ecke P zwischen A (davor) und C (danach) mit Radius r. */
function arcPoints(A: Vec2, P: Vec2, C: Vec2, r: number): Vec2[] | null {
  const u = norm(sub(A, P)), v = norm(sub(C, P))
  const th = Math.acos(Math.max(-1, Math.min(1, u.x * v.x + u.y * v.y)))
  if (th > Math.PI - 1e-3 || th < 1e-3) return null
  const t = r / Math.tan(th / 2), bis = norm({ x: u.x + v.x, y: u.y + v.y }), d = r / Math.sin(th / 2)
  const O = { x: P.x + bis.x * d, y: P.y + bis.y * d }
  const T1 = { x: P.x + u.x * t, y: P.y + u.y * t }, T2 = { x: P.x + v.x * t, y: P.y + v.y * t }
  const a1 = Math.atan2(T1.y - O.y, T1.x - O.x)
  let da = Math.atan2(T2.y - O.y, T2.x - O.x) - a1
  while (da > Math.PI) da -= 2 * Math.PI
  while (da < -Math.PI) da += 2 * Math.PI
  const sweep = Math.abs(da)
  const steps = Math.max(2, Math.ceil(deg(sweep) / 15), Math.ceil(r * sweep / 0.15))
  const out: Vec2[] = []
  for (let k = 0; k <= steps; k++) { const a = a1 + da * k / steps; out.push({ x: O.x + r * Math.cos(a), y: O.y + r * Math.sin(a) }) }
  out[0] = T1; out[steps] = T2
  return out
}

/** doppelte Punkte (auch über das Ende hinweg) entfernen */
function dedupe(pts: Vec2[]): Vec2[] {
  const out: Vec2[] = []
  for (const p of pts) if (!out.length || len(sub(p, out[out.length - 1])) > 1e-6) out.push(p)
  while (out.length > 1 && len(sub(out[0], out[out.length - 1])) <= 1e-6) out.pop()
  return out
}

export interface FilletResult { pts: Vec2[]; ok: boolean; why?: string; corner?: CornerInfo }

/**
 * Ecke i der Kontur mit Radius r runden. Liegt i auf einer schon gerundeten Ecke, wird deren Bogen ersetzt;
 * r = 0 macht die Ecke wieder spitz.
 */
export function filletCorner(pts: Vec2[], i: number, r: number): FilletResult {
  const c = cornerInfo(pts, i)
  if (!c) return { pts, ok: false, why: 'Hier ist keine Ecke – die Kontur läuft gerade weiter.' }
  if (!(r >= 0)) return { pts, ok: false, why: 'Der Radius muss 0 oder größer sein.', corner: c }
  if (r < 0.005 && c.kind === 'sharp') return { pts, ok: false, why: 'Die Ecke ist schon spitz.', corner: c }
  if (r > c.maxR + 1e-6) return { pts, ok: false, why: `Radius ${fmt(r)} mm passt hier nicht, höchstens ${fmt(Math.floor(c.maxR * 100 + 1e-6) / 100)} mm (die anschließende Kante ist zu kurz).`, corner: c }
  const n = pts.length, first = c.idx[0], last = c.idx[c.idx.length - 1]
  const A = pts[(first - 1 + n) % n], C = pts[(last + 1) % n]
  const repl = r < 0.005 ? [c.tip] : arcPoints(A, c.tip, C, r)
  if (!repl) return { pts, ok: false, why: 'Die Kanten an dieser Ecke liegen auf einer Linie.', corner: c }
  // Kontur ab der Ecke hinter der Rundung neu aufbauen (das vermeidet Sonderfälle am Anfang der Liste)
  const rest: Vec2[] = []
  for (let k = (last + 1) % n; k !== first; k = (k + 1) % n) rest.push(pts[k])
  return { pts: dedupe([...rest, ...repl]), ok: true, corner: c }
}

/** Alle spitzen Ecken der Kontur runden; jede Kante gibt höchstens die Hälfte an jede ihrer Ecken ab. */
export function filletAll(pts: Vec2[], r: number): { pts: Vec2[]; done: number; skipped: number } {
  const n = pts.length
  if (n < 3 || r <= 0) return { pts, done: 0, skipped: 0 }
  const sharp = pts.map((_, k) => { const c = cornerInfo(pts, k); return c?.kind === 'sharp' ? c : null })
  const edge = (k: number) => len(sub(pts[(k + 1) % n], pts[k]))
  const out: Vec2[] = []
  let done = 0, skipped = 0
  for (let k = 0; k < n; k++) {
    const c = sharp[k]
    if (!c) { out.push(pts[k]); continue }
    const half = c.angle / 2 * Math.PI / 180, t = r / Math.tan(half)
    const prev = (k - 1 + n) % n, next = (k + 1) % n
    const roomA = edge(prev) * (sharp[prev] ? 0.5 : 1), roomC = edge(k) * (sharp[next] ? 0.5 : 1)
    const arc = t <= Math.min(roomA, roomC) + 1e-9 ? arcPoints(pts[prev], pts[k], pts[next], r) : null
    if (arc) { out.push(...arc); done++ } else { out.push(pts[k]); skipped++ }
  }
  return { pts: dedupe(out), done, skipped }
}

/** Nächste Ecke (Umriss oder Ausschnitt) zum Punkt p, innerhalb von tol. loop 0 = Umriss. */
export function boardCornerAt(b: Board, p: Vec2, tol: number): { loop: number; i: number } | null {
  let best: { loop: number; i: number } | null = null, bd = tol
  b.outline.forEach((o, loop) => o.forEach((q, i) => { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d <= bd) { bd = d; best = { loop, i } } }))
  if (best) return best
  // sonst: irgendwo auf einer Rundung – nächstes Bogenstück, dessen Ecke zu einem Bogen gehört
  bd = tol
  b.outline.forEach((o, loop) => o.forEach((a, i) => {
    const c = o[(i + 1) % o.length], ab = sub(c, a), l2 = ab.x * ab.x + ab.y * ab.y
    if (!l2 || l2 > ARC_CHORD * ARC_CHORD) return
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / l2))
    const d = Math.hypot(a.x + ab.x * t - p.x, a.y + ab.y * t - p.y)
    if (d > bd) return
    const k = t < 0.5 ? i : (i + 1) % o.length
    if (cornerInfo(o, k)?.kind !== 'arc') return
    bd = d; best = { loop, i: k }
  }))
  if (best) return best
  // sonst: nahe der gedachten Spitze einer runden Ecke (dort, wo die Ecke vor dem Runden war)
  bd = 2 * tol
  b.outline.forEach((o, loop) => {
    const seen = new Set<number>()
    for (let i = 0; i < o.length; i++) {
      if (seen.has(i)) continue
      const c = cornerInfo(o, i); if (!c) continue
      c.idx.forEach(k => seen.add(k))
      const d = Math.hypot(c.tip.x - p.x, c.tip.y - p.y)
      if (c.kind === 'arc' && d <= bd) { bd = d; best = { loop, i: c.idx[Math.floor(c.idx.length / 2)] } }
    }
  })
  return best
}

const withLoop = (b: Board, loop: number, pts: Vec2[]): Board => {
  const outline = b.outline.map((o, k) => k === loop ? pts : o)
  if (loop !== 0) return { ...b, outline, edited: true }
  const bb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (const q of pts) { bb.minX = Math.min(bb.minX, q.x); bb.minY = Math.min(bb.minY, q.y); bb.maxX = Math.max(bb.maxX, q.x); bb.maxY = Math.max(bb.maxY, q.y) }
  return { ...b, outline, bbox: bb, edited: true }
}

/** Ecke einer Platinenkontur runden (loop 0 = Umriss, ab 1 = Ausschnitte). */
export function roundBoardCorner(b: Board, loop: number, i: number, r: number): { board: Board; ok: boolean; text: string } {
  const o = b.outline[loop]
  if (!o?.[i]) return { board: b, ok: false, text: 'Keine Ecke gewählt.' }
  const f = filletCorner(o, i, r)
  if (!f.ok) return { board: b, ok: false, text: f.why ?? 'Nicht möglich.' }
  const what = loop ? `Ausschnitt ${loop}` : 'Umriss'
  const c = f.corner!
  const text = r < 0.005 ? `${what}: Ecke wieder spitz.`
    : c.kind === 'arc' ? `${what}: Rundung von R ${fmt(c.radius ?? 0)} auf R ${fmt(r)} mm geändert.`
      : `${what}: Ecke (${fmt(c.angle)}°) mit R ${fmt(r)} mm gerundet.`
  return { board: withLoop(b, loop, f.pts), ok: true, text }
}

/** Alle spitzen Ecken des Umrisses (und auf Wunsch der Ausschnitte) runden. */
export function roundAllCorners(b: Board, r: number, cutouts = true): { board: Board; done: number; skipped: number } {
  let board = b, done = 0, skipped = 0
  b.outline.forEach((o, loop) => {
    if (loop && !cutouts) return
    const f = filletAll(o, r)
    if (f.done) board = withLoop(board, loop, f.pts)
    done += f.done; skipped += f.skipped
  })
  return { board, done, skipped }
}

/** Ecke einer Kontur, festgemacht an ihrer Spitze – bleibt beim Runden stehen, anders als die Punktnummer. */
export interface CornerRef { loop: number; tip: Vec2 }

/** Alle Ecken einer Kontur (spitz oder rund), je Ecke einmal. */
export function contourCorners(pts: Vec2[]): CornerInfo[] {
  const out: CornerInfo[] = [], seen = new Set<number>()
  for (let i = 0; i < pts.length; i++) {
    if (seen.has(i)) continue
    const c = cornerInfo(pts, i); if (!c) continue
    c.idx.forEach(k => seen.add(k)); out.push(c)
  }
  return out
}

/** Ecke mit dieser Spitze in der aktuellen Kontur (Toleranz 0,02 mm). */
export function cornerByTip(b: Board, ref: CornerRef): CornerInfo | null {
  const o = b.outline[ref.loop]; if (!o) return null
  let best: CornerInfo | null = null, bd = 0.02
  for (const c of contourCorners(o)) { const d = Math.hypot(c.tip.x - ref.tip.x, c.tip.y - ref.tip.y); if (d <= bd) { bd = d; best = c } }
  return best
}

/** Ecke an Punktnummer i als CornerRef (Spitze). */
export function cornerRef(b: Board, loop: number, i: number): CornerRef | null {
  const c = b.outline[loop] && cornerInfo(b.outline[loop], i)
  return c ? { loop, tip: { ...c.tip } } : null
}

/** Richtung von der Spitze ins Innere der Ecke (Winkelhalbierende, Einheitsvektor). */
export function cornerBisector(pts: Vec2[], c: CornerInfo): Vec2 {
  const n = pts.length, first = c.idx[0], last = c.idx[c.idx.length - 1]
  const A = pts[(first - 1 + n) % n], C = pts[(last + 1) % n]
  const u = norm(sub(A, c.tip)), v = norm(sub(C, c.tip))
  return norm({ x: u.x + v.x, y: u.y + v.y })
}

/**
 * Radius aus einem Ziehen an der Ecke: Der Mauszeiger führt die Mitte des Bogens (wie ein Eckgriff, den man
 * schräg nach innen zieht). Abstand Spitze → Bogenmitte = r · (1/sin(α/2) − 1).
 */
export function radiusFromDrag(pts: Vec2[], c: CornerInfo, q: Vec2): number {
  const bis = cornerBisector(pts, c), along = (q.x - c.tip.x) * bis.x + (q.y - c.tip.y) * bis.y
  const k = 1 / Math.sin(c.angle / 2 * Math.PI / 180) - 1
  return Math.max(0, k > 1e-6 ? along / k : 0)
}

/** Bogenmitte einer Ecke bei Radius r (für Griffe und Eingabefeld). */
export function arcMiddle(pts: Vec2[], c: CornerInfo, r: number): Vec2 {
  const bis = cornerBisector(pts, c), d = r * (1 / Math.sin(c.angle / 2 * Math.PI / 180) - 1)
  return { x: c.tip.x + bis.x * d, y: c.tip.y + bis.y * d }
}

/**
 * Größter Radius, der an allen gewählten Ecken zugleich passt: Zwei gewählte Nachbarecken teilen sich die Kante
 * zwischen ihren Spitzen; eine nicht gewählte Nachbarecke behält ihre vorhandene Rundung.
 */
export function cornersMaxR(b: Board, refs: CornerRef[]): number {
  let m = Infinity
  const tanH = (c: CornerInfo) => Math.tan(c.angle / 2 * Math.PI / 180)
  for (const loop of new Set(refs.map(r => r.loop))) {
    const o = b.outline[loop]; if (!o) continue
    const cs = contourCorners(o); if (cs.length < 2) continue
    const picked = cs.map(c => refs.some(r => r.loop === loop && Math.hypot(r.tip.x - c.tip.x, r.tip.y - c.tip.y) < 0.02))
    // Ecken der Kontur nach ihrer Lage in der Punktliste ordnen, damit Nachbarn auch Nachbarn sind
    const order = cs.map((c, k) => k).sort((x, y) => cs[x].idx[0] - cs[y].idx[0])
    order.forEach((k, j) => {
      if (!picked[k]) return
      const c = cs[k]
      for (const nb of [order[(j + 1) % order.length], order[(j - 1 + order.length) % order.length]]) {
        if (nb === k) continue
        const n = cs[nb], d = Math.hypot(n.tip.x - c.tip.x, n.tip.y - c.tip.y)
        const lim = picked[nb] ? d / (1 / tanH(c) + 1 / tanH(n)) : (d - (n.kind === 'arc' ? (n.radius ?? 0) / tanH(n) : 0)) * tanH(c)
        m = Math.min(m, lim)
      }
    })
  }
  return Number.isFinite(m) ? Math.max(0, m) : 0
}

/** Mehrere Ecken mit demselben Radius runden (ein Schritt). Ecken, an denen der Radius nicht passt, bleiben, wie sie sind. */
export function roundCornersAt(b: Board, refs: CornerRef[], r: number): { board: Board; done: number; failed: number; why?: string } {
  let board = b, done = 0, failed = 0, why: string | undefined
  for (const ref of refs) {
    const o = board.outline[ref.loop], c = cornerByTip(board, ref)
    if (!o || !c) { failed++; continue }
    const f = filletCorner(o, c.idx[0], r)
    if (!f.ok) { if (!(r < 0.005 && c.kind === 'sharp')) { failed++; why ??= f.why } continue }
    board = withLoop(board, ref.loop, f.pts); done++
  }
  return { board, done, failed, why }
}
