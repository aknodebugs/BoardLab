// Parametrische 2D-Skizze wie in Inventor/Fusion: Punkte, Linien, Bögen, Kreise, geometrische Abhängigkeiten und
// Bemaßungen. Ein Löser (Gauß-Newton mit kleinstmöglicher Bewegung) hält alle Abhängigkeiten ein; eine Rangprüfung
// der Jacobi-Matrix sagt, welche Elemente vollständig bestimmt sind und ob eine neue Abhängigkeit die Skizze
// überbestimmen würde. Koordinaten wie auf der Platine: mm, y nach unten.
import { crossings } from './build'

export interface SkPoint {
  id: number; x: number; y: number
  /** projiziert (aus Platine übernommen): fest, nicht verschiebbar */
  proj?: boolean
}
export type SkEntity =
  | { id: number; t: 'line'; a: number; b: number; cons?: boolean; proj?: boolean }
  /** Kreis: Mittelpunkt c, Radius r (Variable) */
  | { id: number; t: 'circle'; c: number; r: number; cons?: boolean; proj?: boolean }
  /** Bogen: Mittelpunkt c, von a nach b in positiver Winkelrichtung (atan2) – Radius = |a−c| = |b−c| */
  | { id: number; t: 'arc'; c: number; a: number; b: number; cons?: boolean; proj?: boolean }

export type DimDir = 'h' | 'v' | 'a'
export type SkConstraint =
  | { id: number; t: 'horizontal' | 'vertical'; l?: number; p?: number; q?: number }
  | { id: number; t: 'parallel' | 'perpendicular' | 'collinear'; l1: number; l2: number }
  | { id: number; t: 'equal'; e1: number; e2: number }
  | { id: number; t: 'tangent'; e1: number; e2: number; inner?: boolean }
  | { id: number; t: 'concentric'; e1: number; e2: number }
  | { id: number; t: 'onCurve'; p: number; e: number }
  | { id: number; t: 'midpoint'; p: number; l: number }
  | { id: number; t: 'symmetric'; p: number; q: number; l: number }
  | { id: number; t: 'fix'; p: number; x: number; y: number }
  /** gleicher Versatz: Abstand p–Linie l gleich Abstand q–Linie k (ein Versatzmaß treibt alle Seiten) */
  | { id: number; t: 'equalOffset'; p: number; l: number; q: number; k: number }
  // Bemaßungen: v = Sollwert (mm bzw. Grad); driven = nur angezeigt (getrieben, in Klammern); off = Lage der Maßzahl;
  // expr = Formel mit Parametern (z. B. „breite/2 - rand"), bei Radius im angezeigten Maß (R oder Ø)
  | { id: number; t: 'distance'; p: number; q: number; dir: DimDir; v: number; driven?: boolean; off: { x: number; y: number }; expr?: string }
  | { id: number; t: 'pointLine'; p: number; l: number; v: number; driven?: boolean; off: { x: number; y: number }; expr?: string }
  | { id: number; t: 'radius'; e: number; v: number; show: 'r' | 'd'; driven?: boolean; off: { x: number; y: number }; expr?: string }
  | { id: number; t: 'angle'; l1: number; l2: number; v: number; driven?: boolean; off: { x: number; y: number }; expr?: string }

type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
export type NewEntity = DistOmit<SkEntity, 'id'>
export type NewConstraint = DistOmit<SkConstraint, 'id'>

export interface Sketch { points: SkPoint[]; entities: SkEntity[]; constraints: SkConstraint[]; next: number; /** Verknüpfungen zur Platine: Bohrungen, Kupferflächen, Sperrbereiche */ features?: import('./features').SkFeature[] }

export const emptySketch = (): Sketch => ({ points: [], entities: [], constraints: [], next: 1 })
export const isDim = (c: SkConstraint): c is Extract<SkConstraint, { v: number }> => 'v' in c
const D2R = Math.PI / 180

// ---------------------------------------------------------------- Zugriff

export const pt = (s: Sketch, id: number) => s.points.find(p => p.id === id)!
export const ent = (s: Sketch, id: number) => s.entities.find(e => e.id === id)
export function radiusOf(s: Sketch, e: SkEntity): number {
  if (e.t === 'circle') return e.r
  if (e.t === 'arc') { const c = pt(s, e.c), a = pt(s, e.a); return Math.hypot(a.x - c.x, a.y - c.y) }
  return 0
}
/** Winkel des Bogens: Anfang und Überstreichung (0 … 2π) */
export function arcAngles(s: Sketch, e: Extract<SkEntity, { t: 'arc' }>) {
  const c = pt(s, e.c), a = pt(s, e.a), b = pt(s, e.b)
  const a0 = Math.atan2(a.y - c.y, a.x - c.x)
  let sw = Math.atan2(b.y - c.y, b.x - c.x) - a0
  while (sw <= 1e-9) sw += 2 * Math.PI
  while (sw > 2 * Math.PI) sw -= 2 * Math.PI
  return { a0, sw }
}
/** Punkte eines Elements (für Auswahl, Löschen, Bestimmtheit) */
export function entPoints(e: SkEntity): number[] { return e.t === 'line' ? [e.a, e.b] : e.t === 'circle' ? [e.c] : [e.c, e.a, e.b] }
/** Elemente/Punkte, auf die sich eine Abhängigkeit bezieht */
export function consRefs(c: SkConstraint): { pts: number[]; ents: number[] } {
  switch (c.t) {
    case 'horizontal': case 'vertical': return c.l ? { pts: [], ents: [c.l] } : { pts: [c.p!, c.q!], ents: [] }
    case 'parallel': case 'perpendicular': case 'collinear': case 'angle': return { pts: [], ents: [c.l1, c.l2] }
    case 'equal': case 'tangent': case 'concentric': return { pts: [], ents: [c.e1, c.e2] }
    case 'onCurve': return { pts: [c.p], ents: [c.e] }
    case 'midpoint': return { pts: [c.p], ents: [c.l] }
    case 'symmetric': return { pts: [c.p, c.q], ents: [c.l] }
    case 'fix': return { pts: [c.p], ents: [] }
    case 'equalOffset': return { pts: [c.p, c.q], ents: [c.l, c.k] }
    case 'distance': return { pts: [c.p, c.q], ents: [] }
    case 'pointLine': return { pts: [c.p], ents: [c.l] }
    case 'radius': return { pts: [], ents: [c.e] }
  }
}

// ---------------------------------------------------------------- Variablen und Gleichungen

interface Vars { x: number[]; px: Map<number, number>; cr: Map<number, number> }
/** Variablenvektor: x,y jedes nicht projizierten Punkts, Radius jedes Kreises. */
function varsOf(s: Sketch): Vars {
  const x: number[] = [], px = new Map<number, number>(), cr = new Map<number, number>()
  for (const p of s.points) if (!p.proj) { px.set(p.id, x.length); x.push(p.x, p.y) }
  for (const e of s.entities) if (e.t === 'circle' && !e.proj) { cr.set(e.id, x.length); x.push(e.r) }
  return { x, px, cr }
}
function writeBack(s: Sketch, v: Vars, x: number[]): Sketch {
  return {
    ...s,
    points: s.points.map(p => { const i = v.px.get(p.id); return i === undefined ? p : { ...p, x: x[i], y: x[i + 1] } }),
    entities: s.entities.map(e => { const i = v.cr.get(e.id); return i === undefined || e.t !== 'circle' ? e : { ...e, r: x[i] } })
  }
}

type P = { x: number; y: number }
/** Gleichungen der Skizze als Funktion des Variablenvektors. extra: zusätzliche (z. B. Ziehen).
 *  signed: Abstände und Winkel mit Vorzeichen (Seite wie beim ersten Aufruf). Der Betrag hat bei 0 keine Ableitung –
 *  ein Maß, das gerade 0 ist, sähe sonst wie schon festgelegt aus, und der Löser käme nicht von der Stelle. */
function residuals(s: Sketch, v: Vars, cons: SkConstraint[], extra?: (P: (id: number) => P, out: number[]) => void, signed = false) {
  const side = new Map<string, number>()
  const abs = (key: string, val: number) => { if (!signed) return Math.abs(val); let g = side.get(key); if (g === undefined) side.set(key, g = val < 0 ? -1 : 1); return g * val }
  const pts = new Map(s.points.map(p => [p.id, p]))
  const ents = new Map(s.entities.map(e => [e.id, e]))
  return (x: number[]): number[] => {
    const P = (id: number): P => { const i = v.px.get(id); if (i !== undefined) return { x: x[i], y: x[i + 1] }; const p = pts.get(id)!; return { x: p.x, y: p.y } }
    const R = (id: number): number => { const e = ents.get(id)!; if (e.t === 'circle') { const i = v.cr.get(id); return i === undefined ? e.r : x[i] } if (e.t === 'arc') { const c = P(e.c), a = P(e.a); return Math.hypot(a.x - c.x, a.y - c.y) } return 0 }
    const C = (id: number): P => { const e = ents.get(id)!; return P(e.t === 'line' ? e.a : e.c) }
    const L = (id: number) => { const e = ents.get(id) as Extract<SkEntity, { t: 'line' }>; const a = P(e.a), b = P(e.b); return { a, b, d: { x: b.x - a.x, y: b.y - a.y } } }
    const out: number[] = []
    // Bögen: beide Enden auf demselben Radius
    for (const e of s.entities) if (e.t === 'arc' && !e.proj) { const c = P(e.c), a = P(e.a), b = P(e.b); out.push(Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y)) }
    const len = (d: P) => Math.hypot(d.x, d.y) || 1e-12
    const cross = (a: P, b: P) => a.x * b.y - a.y * b.x, dot = (a: P, b: P) => a.x * b.x + a.y * b.y
    const lineDist = (p: P, l: ReturnType<typeof L>) => cross(l.d, { x: p.x - l.a.x, y: p.y - l.a.y }) / len(l.d)
    for (const c of cons) {
      if (isDim(c) && c.driven) continue
      switch (c.t) {
        case 'horizontal': { const [a, b] = c.l ? [L(c.l).a, L(c.l).b] : [P(c.p!), P(c.q!)]; out.push(a.y - b.y); break }
        case 'vertical': { const [a, b] = c.l ? [L(c.l).a, L(c.l).b] : [P(c.p!), P(c.q!)]; out.push(a.x - b.x); break }
        case 'parallel': { const a = L(c.l1).d, b = L(c.l2).d; out.push(cross(a, b) / (len(a) * len(b))); break }
        case 'perpendicular': { const a = L(c.l1).d, b = L(c.l2).d; out.push(dot(a, b) / (len(a) * len(b))); break }
        case 'collinear': { const l1 = L(c.l1), l2 = L(c.l2); out.push(lineDist(l2.a, l1), lineDist(l2.b, l1)); break }
        case 'equal': {
          const e1 = ents.get(c.e1)!, e2 = ents.get(c.e2)!
          if (e1.t === 'line' && e2.t === 'line') out.push(len(L(c.e1).d) - len(L(c.e2).d))
          else out.push(R(c.e1) - R(c.e2))
          break
        }
        case 'tangent': {
          const e1 = ents.get(c.e1)!, e2 = ents.get(c.e2)!
          // gemeinsamer Endpunkt: Radius dort senkrecht zur Linie bzw. Mittelpunkte und Punkt auf einer Geraden
          const ends = (e: SkEntity) => e.t === 'line' || e.t === 'arc' ? [e.a, e.b] : []
          const sh = ends(e1).find(q => ends(e2).includes(q))
          if (sh !== undefined && (e1.t === 'line') !== (e2.t === 'line')) {
            const [l, k] = e1.t === 'line' ? [c.e1, c.e2] : [c.e2, c.e1], T = P(sh), cc = C(k), d = L(l).d
            const rv = { x: T.x - cc.x, y: T.y - cc.y }
            out.push(dot(d, rv) / (len(d) * len(rv)))
            break
          }
          if (sh !== undefined && e1.t === 'arc' && e2.t === 'arc') {
            const T = P(sh), a = C(c.e1), b = C(c.e2), u = { x: a.x - T.x, y: a.y - T.y }, w = { x: b.x - T.x, y: b.y - T.y }
            out.push(cross(u, w) / (len(u) * len(w)))
            break
          }
          if (e1.t === 'line' || e2.t === 'line') { const [l, k] = e1.t === 'line' ? [c.e1, c.e2] : [c.e2, c.e1]; out.push(abs(c.id + 't', lineDist(C(k), L(l))) - R(k)) }
          else { const d = Math.hypot(C(c.e1).x - C(c.e2).x, C(c.e1).y - C(c.e2).y); out.push(c.inner ? d - Math.abs(R(c.e1) - R(c.e2)) : d - (R(c.e1) + R(c.e2))) }
          break
        }
        case 'concentric': { const a = C(c.e1), b = C(c.e2); out.push(a.x - b.x, a.y - b.y); break }
        case 'onCurve': {
          const e = ents.get(c.e)!, p = P(c.p)
          if (e.t === 'line') out.push(lineDist(p, L(c.e)))
          else { const cc = C(c.e); out.push(Math.hypot(p.x - cc.x, p.y - cc.y) - R(c.e)) }
          break
        }
        case 'midpoint': { const l = L(c.l), p = P(c.p); out.push(p.x - (l.a.x + l.b.x) / 2, p.y - (l.a.y + l.b.y) / 2); break }
        case 'symmetric': { const l = L(c.l), p = P(c.p), q = P(c.q); const m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }; out.push(lineDist(m, l), dot({ x: q.x - p.x, y: q.y - p.y }, l.d) / len(l.d)); break }
        case 'fix': { const p = P(c.p); out.push(p.x - c.x, p.y - c.y); break }
        case 'equalOffset': out.push(abs(c.id + 'p', lineDist(P(c.p), L(c.l))) - abs(c.id + 'q', lineDist(P(c.q), L(c.k)))); break
        case 'distance': { const p = P(c.p), q = P(c.q); const flat = signed && c.dir === 'a' && !side.has(c.id + 'a') && Math.hypot(q.x - p.x, q.y - p.y) < 1e-9 ? 1 : 0
          // zwei Punkte aufeinander: Die Richtung ist frei, also nach rechts auseinander
          if (signed && c.dir === 'a' && !side.has(c.id + 'a')) side.set(c.id + 'a', flat)
          out.push((c.dir === 'h' || side.get(c.id + 'a') ? abs(c.id + 'h', q.x - p.x) : c.dir === 'v' ? abs(c.id + 'v', q.y - p.y) : Math.hypot(q.x - p.x, q.y - p.y)) - c.v); break }
        case 'pointLine': out.push(abs(c.id + 'p', lineDist(P(c.p), L(c.l))) - c.v); break
        case 'radius': out.push(R(c.e) - c.v); break
        case 'angle': { const a = L(c.l1).d, b = L(c.l2).d; const w = Math.atan2(abs(c.id + 'w', cross(a, b)), dot(a, b)); out.push((w < -Math.PI / 2 ? w + 2 * Math.PI : w) - c.v * D2R); break }
      }
    }
    extra?.(P, out)
    return out
  }
}

function jacobian(f: (x: number[]) => number[], x: number[], r0: number[]): number[][] {
  const m = r0.length, n = x.length, J = Array.from({ length: m }, () => new Array<number>(n).fill(0))
  const xx = x.slice()
  for (let j = 0; j < n; j++) {
    const h = 1e-7 * Math.max(1, Math.abs(x[j]))
    xx[j] = x[j] + h; const rp = f(xx)
    xx[j] = x[j] - h; const rm = f(xx)
    xx[j] = x[j]
    for (let i = 0; i < m; i++) J[i][j] = (rp[i] - rm[i]) / (2 * h)
  }
  return J
}

/** Lösen eines symmetrischen, positiv definiten Systems (Cholesky); null bei Versagen. */
function solveSPD(A: number[][], b: number[]): number[] | null {
  const n = b.length, L = Array.from({ length: n }, () => new Array<number>(n).fill(0))
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let s = A[i][j]
    for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k]
    if (i === j) { if (s <= 0) return null; L[i][i] = Math.sqrt(s) } else L[i][j] = s / L[j][j]
  }
  const y = new Array<number>(n)
  for (let i = 0; i < n; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= L[i][k] * y[k]; y[i] = s / L[i][i] }
  const x = new Array<number>(n)
  for (let i = n - 1; i >= 0; i--) { let s = y[i]; for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k]; x[i] = s / L[i][i] }
  return x
}

const maxAbs = (r: number[]) => r.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
const norm2 = (r: number[]) => r.reduce((m, v) => m + v * v, 0)

/**
 * Gauß-Newton mit kleinster Änderung: dx = Jᵀ (J Jᵀ + μI)⁻¹ (−r). Unterbestimmte Skizzen bewegen sich so wenig wie
 * möglich – wie beim Ziehen im CAD. Liefert ok = false, wenn die Gleichungen nicht erfüllbar sind.
 */
function gaussNewton(f: (x: number[]) => number[], x0: number[], iters = 60): { x: number[]; ok: boolean; err: number } {
  let x = x0.slice(), r = f(x)
  if (!x.length) return { x, ok: maxAbs(r) < 1e-7, err: maxAbs(r) }
  let mu = 1e-10
  for (let it = 0; it < iters && maxAbs(r) > 1e-10; it++) {
    const J = jacobian(f, x, r), m = r.length
    const A = Array.from({ length: m }, (_, i) => Array.from({ length: m }, (_, k) => { let s = 0; for (let j = 0; j < x.length; j++) s += J[i][j] * J[k][j]; return s + (i === k ? mu : 0) }))
    const y = solveSPD(A, r.map(v => -v))
    if (!y) { mu = Math.max(mu * 100, 1e-8); continue }
    const dx = x.map((_, j) => { let s = 0; for (let i = 0; i < m; i++) s += J[i][j] * y[i]; return s })
    // Schrittweite halbieren, bis der Fehler sinkt
    let t = 1, done = false
    const e0 = norm2(r)
    for (let k = 0; k < 20; k++) {
      const xn = x.map((v, j) => v + t * dx[j]), rn = f(xn)
      if (norm2(rn) < e0) { x = xn; r = rn; done = true; break }
      t /= 2
    }
    if (!done) { mu = mu * 100; if (mu > 1) break } else mu = Math.max(1e-12, mu / 10)
  }
  const err = maxAbs(r)
  return { x, ok: err < 1e-6, err }
}

/** Radien ohne eigenes Maß möglichst behalten (wie im CAD: ein Eckradius ändert sich nicht, nur weil eine Länge geändert wird). */
function keepRadii(s: Sketch) {
  const dimmed = new Set<number>()
  for (const c of s.constraints) { if (c.t === 'radius') dimmed.add(c.e); if (c.t === 'equal') { dimmed.add(c.e1); dimmed.add(c.e2) } }
  const keep = s.entities.filter(e => (e.t === 'arc' || e.t === 'circle') && !e.proj && !dimmed.has(e.id)).map(e => ({ e, r0: radiusOf(s, e) }))
  return (P: (id: number) => P, out: number[], x?: number[], v?: Vars) => {
    for (const { e, r0 } of keep) {
      if (e.t === 'arc') { const c = P(e.c), a = P(e.a); out.push(Math.hypot(a.x - c.x, a.y - c.y) - r0) }
      else if (e.t === 'circle' && x && v) { const i = v.cr.get(e.id); if (i !== undefined) out.push(x[i] - r0) }
    }
  }
}

/** Skizze lösen. ok = false: Abhängigkeiten widersprechen sich (Skizze bleibt dann unverändert).
 *  keep: Radien ohne Maß möglichst behalten – geht das nicht, wird ohne diese Vorliebe gelöst. */
export function solve(s: Sketch, keep = false): { sketch: Sketch; ok: boolean; err: number } {
  const v = varsOf(s)
  if (keep) {
    const k = keepRadii(s)
    const base = residuals(s, v, s.constraints)
    const fk = (x: number[]) => { const out = base(x); const P = (id: number) => { const i = v.px.get(id); if (i !== undefined) return { x: x[i], y: x[i + 1] }; const p = s.points.find(q => q.id === id)!; return { x: p.x, y: p.y } }; k(P, out, x, v); return out }
    const rk = gaussNewton(fk, v.x)
    if (rk.ok) return { sketch: writeBack(s, v, rk.x), ok: true, err: rk.err }
  }
  const f = residuals(s, v, s.constraints)
  const r = gaussNewton(f, v.x)
  // Maß gerade 0: mit Vorzeichen lösen, das Ergebnis muss die eigentlichen Gleichungen erfüllen
  if (!r.ok) { const g = gaussNewton(residuals(s, v, s.constraints, undefined, true), v.x), e = maxAbs(f(g.x)); if (g.ok && e < 1e-6) return { sketch: writeBack(s, v, g.x), ok: true, err: e } }
  return { sketch: r.ok ? writeBack(s, v, r.x) : s, ok: r.ok, err: r.err }
}

/** Punkt (oder mehrere) an eine Stelle ziehen; die Abhängigkeiten bleiben erfüllt, sonst bleibt alles stehen. */
export function drag(s: Sketch, targets: { id: number; to: P }[]): Sketch {
  const v = varsOf(s)
  const mov = targets.filter(t => v.px.has(t.id))
  if (!mov.length) return s
  // erst mit dem Ziel als Gleichung; geht das nicht ganz, so nah wie möglich (Ziel als schwache Gleichung)
  const k = keepRadii(s)
  // keepRadii braucht den Variablenvektor: Der Radius eines Kreises ist eine eigene Variable, kein Punktabstand
  const target = (Pf: (id: number) => P, out: number[]) => { for (const t of mov) { const p = Pf(t.id); out.push(p.x - t.to.x, p.y - t.to.y) } }
  let now: number[] = v.x
  const withK = residuals(s, v, s.constraints, (Pf, out) => { target(Pf, out); k(Pf, out, now, v) })
  const hardK = (x: number[]) => { now = x; return withK(x) }
  const rk = gaussNewton(hardK, v.x, 30)
  if (rk.ok) return writeBack(s, v, rk.x)
  const hard = residuals(s, v, s.constraints, target)
  const r = gaussNewton(hard, v.x, 30)
  if (r.ok) return writeBack(s, v, r.x)
  const base = residuals(s, v, s.constraints)
  const soft = (x: number[]) => { const out = base(x); const pf = (id: number) => { const i = v.px.get(id)!; return { x: x[i], y: x[i + 1] } }; for (const t of mov) { const p = pf(t.id); out.push((p.x - t.to.x) * 1e-3, (p.y - t.to.y) * 1e-3) } return out }
  // schwach gewichtetes Ziel: Lösung mit kleinstem Fehler, dann echte Gleichungen nachziehen
  const r2 = gaussNewton(soft, v.x, 30), fin = gaussNewton(base, r2.x, 30)
  return fin.ok ? writeBack(s, v, fin.x) : s
}

// ---------------------------------------------------------------- Bestimmtheit (Freiheitsgrade)

/** Rang und Nullraum der Jacobi-Matrix über Zeilenstufenform (Zeilen auf Länge 1 normiert). */
function rref(J: number[][], n: number) {
  const A = J.map(r => { const l = Math.hypot(...r) || 1; return r.map(v => v / l) })
  const piv: number[] = []
  let row = 0
  for (let col = 0; col < n && row < A.length; col++) {
    let best = row
    for (let i = row + 1; i < A.length; i++) if (Math.abs(A[i][col]) > Math.abs(A[best][col])) best = i
    if (Math.abs(A[best][col]) < 1e-8) continue
    ;[A[row], A[best]] = [A[best], A[row]]
    const p = A[row][col]
    for (let j = 0; j < n; j++) A[row][j] /= p
    for (let i = 0; i < A.length; i++) if (i !== row && A[i][col] !== 0) { const f = A[i][col]; for (let j = 0; j < n; j++) A[i][j] -= f * A[row][j] }
    piv.push(col); row++
  }
  return { rank: piv.length, A, piv }
}

export interface SketchStatus {
  /** offene Freiheitsgrade der ganzen Skizze */
  dof: number
  /** vollständig bestimmte Punkte (Ids) und Elemente (Ids) */
  fixedPts: Set<number>; fixedEnts: Set<number>
}

export function status(s: Sketch): SketchStatus {
  const v = varsOf(s), f = residuals(s, v, s.constraints, undefined, true), r0 = f(v.x), n = v.x.length
  const fixedPts = new Set(s.points.filter(p => p.proj).map(p => p.id)), fixedEnts = new Set<number>()
  if (!n) { for (const e of s.entities) fixedEnts.add(e.id); return { dof: 0, fixedPts, fixedEnts } }
  const J = r0.length ? jacobian(f, v.x, r0) : []
  const { rank, A, piv } = rref(J, n)
  // Nullraum: je freie Spalte ein Vektor; Variable j ist bestimmt, wenn sie in keinem Vektor vorkommt
  const free = new Set<number>()
  const pivSet = new Set(piv)
  for (let fc = 0; fc < n; fc++) {
    if (pivSet.has(fc)) continue
    free.add(fc)
    piv.forEach((pc, row) => { if (Math.abs(A[row][fc]) > 1e-7) free.add(pc) })
  }
  for (const [id, i] of v.px) if (!free.has(i) && !free.has(i + 1)) fixedPts.add(id)
  for (const e of s.entities) {
    const ri = v.cr.get(e.id)
    if (entPoints(e).every(p => fixedPts.has(p)) && (ri === undefined || !free.has(ri))) fixedEnts.add(e.id)
  }
  return { dof: n - rank, fixedPts, fixedEnts }
}

// ---------------------------------------------------------------- Ändern

let warnText = ''
export const lastWhy = () => warnText

/** Abhängigkeit oder Bemaßung hinzufügen. Würde sie die Skizze überbestimmen, wird sie abgelehnt (bei
 *  Bemaßungen: als getriebene Bemaßung angelegt, wenn driven = 'auto'). */
export function addConstraint(s: Sketch, c: NewConstraint, opts: { asDriven?: boolean } = {}): { sketch: Sketch; ok: boolean; why?: string; id?: number; driven?: boolean } {
  const id = s.next
  const cc = { ...c, id } as SkConstraint
  const before = varsOf(s)
  const f0 = residuals(s, before, s.constraints, undefined, true), r0 = f0(before.x)
  const rank0 = r0.length && before.x.length ? rref(jacobian(f0, before.x, r0), before.x.length).rank : 0
  const withC = { ...s, constraints: [...s.constraints, cc], next: id + 1 }
  const f1 = residuals(withC, before, withC.constraints, undefined, true), r1 = f1(before.x)
  const rank1 = r1.length && before.x.length ? rref(jacobian(f1, before.x, r1), before.x.length).rank : 0
  if (!(isDim(cc) && cc.driven) && rank1 <= rank0) {
    if (isDim(cc) && opts.asDriven) {
      const d = { ...cc, driven: true, v: measure(s, cc) } as SkConstraint
      return { sketch: { ...s, constraints: [...s.constraints, d], next: id + 1 }, ok: true, id, driven: true, why: 'Die Bemaßung würde die Skizze überbestimmen – sie wurde als getriebene Bemaßung (nur Anzeige) angelegt.' }
    }
    return { sketch: s, ok: false, why: 'Diese Abhängigkeit würde die Skizze überbestimmen – sie ist schon durch andere festgelegt.' }
  }
  const r = solve(withC)
  if (!r.ok) return { sketch: s, ok: false, why: 'Diese Abhängigkeit widerspricht den vorhandenen – so lässt sich die Skizze nicht lösen.' }
  return { sketch: r.sketch, ok: true, id }
}

/** Aktueller Wert einer Bemaßung in der Skizze (mm bzw. Grad; Radius als Radius). */
export function measure(s: Sketch, c: SkConstraint): number {
  const P = (id: number) => pt(s, id)
  const L = (id: number) => { const e = ent(s, id) as Extract<SkEntity, { t: 'line' }>; const a = P(e.a), b = P(e.b); return { a, b, d: { x: b.x - a.x, y: b.y - a.y } } }
  switch (c.t) {
    case 'distance': { const p = P(c.p), q = P(c.q); return c.dir === 'h' ? Math.abs(q.x - p.x) : c.dir === 'v' ? Math.abs(q.y - p.y) : Math.hypot(q.x - p.x, q.y - p.y) }
    case 'pointLine': { const l = L(c.l), p = P(c.p); return Math.abs((l.d.x * (p.y - l.a.y) - l.d.y * (p.x - l.a.x)) / (Math.hypot(l.d.x, l.d.y) || 1)) }
    case 'radius': return radiusOf(s, ent(s, c.e)!)
    case 'angle': { const a = L(c.l1).d, b = L(c.l2).d; return Math.atan2(Math.abs(a.x * b.y - a.y * b.x), a.x * b.x + a.y * b.y) / D2R }
    default: return 0
  }
}

/** Sollwert einer Bemaßung ändern und lösen. Kreuzt sich eine geschlossene Kontur danach selbst, wird das Maß abgelehnt. */
export function setDimension(s: Sketch, id: number, v: number, show?: 'r' | 'd'): { sketch: Sketch; ok: boolean; why?: string } {
  const r = moveDimension(s, id, v, show)
  return r.ok && crossings(r.sketch) > crossings(s) ? { sketch: s, ok: false, why: `Mit ${String(Math.round(v * 1000) / 1000).replace('.', ',')} würde sich die Kontur selbst kreuzen. Maß oder Radien anpassen.` } : r
}
/** wie setDimension, aber ohne die Prüfung auf Kreuzungen – für mehrere Maße nacheinander, geprüft wird dann am Schluss */
export function moveDimension(s: Sketch, id: number, v: number, show?: 'r' | 'd'): { sketch: Sketch; ok: boolean; why?: string } {
  const c = s.constraints.find(k => k.id === id)
  if (!c || !isDim(c)) return { sketch: s, ok: false, why: 'Keine Bemaßung.' }
  if (!(v > 0) && c.t !== 'angle') return { sketch: s, ok: false, why: 'Der Wert muss größer als 0 sein.' }
  const nc = { ...c, v, ...(c.t === 'radius' && show ? { show } : {}) } as SkConstraint
  const next = { ...s, constraints: s.constraints.map(k => k.id === id ? nc : k) }
  if (c.driven) return { sketch: next, ok: true }
  // in kleinen Schritten hinführen – große Sprünge klappen sonst leicht um
  const from = measure(s, c)
  let cur = s, steps = Math.min(20, Math.max(1, Math.ceil(Math.abs(v - from) / Math.max(1, Math.abs(from)) * 4)))
  for (let k = 1; k <= steps; k++) {
    const vk = from + (v - from) * k / steps
    const r = solve({ ...cur, constraints: cur.constraints.map(q => q.id === id ? { ...nc, v: vk } as SkConstraint : q) }, true)
    if (!r.ok) return { sketch: s, ok: false, why: `Mit ${String(Math.round(v * 1000) / 1000).replace('.', ',')} lässt sich die Skizze nicht lösen.` }
    cur = r.sketch
  }
  return { sketch: { ...cur, constraints: cur.constraints.map(k => k.id === id ? nc : k) }, ok: true }
}

/** Elemente, Punkte oder Abhängigkeiten löschen. Mit einem Element verschwinden seine Abhängigkeiten und freie Punkte. */
export function remove(s: Sketch, sel: { pts?: number[]; ents?: number[]; cons?: number[] }): Sketch {
  const dEnt = new Set(sel.ents ?? []), dCons = new Set(sel.cons ?? [])
  // Punkte löschen = alle Elemente daran löschen
  for (const p of sel.pts ?? []) for (const e of s.entities) if (entPoints(e).includes(p)) dEnt.add(e.id)
  const entities = s.entities.filter(e => !dEnt.has(e.id))
  const used = new Set(entities.flatMap(entPoints))
  const keepPt = (id: number) => used.has(id) || (!(sel.pts ?? []).includes(id) && !s.entities.some(e => dEnt.has(e.id) && entPoints(e).includes(id)))
  const points = s.points.filter(p => keepPt(p.id))
  const pids = new Set(points.map(p => p.id)), eids = new Set(entities.map(e => e.id))
  const constraints = s.constraints.filter(c => !dCons.has(c.id) && consRefs(c).pts.every(p => pids.has(p)) && consRefs(c).ents.every(e => eids.has(e)))
  return { ...s, points, entities, constraints }
}

/** Zwei Punkte zusammenlegen (Koinzidenz): q verschwindet, alles an q hängt danach an p. */
export function mergePoints(s: Sketch, p: number, q: number): { sketch: Sketch; ok: boolean; why?: string } {
  if (p === q) return { sketch: s, ok: true }
  const P = pt(s, p), Q = pt(s, q)
  if (P.proj && Q.proj) return { sketch: s, ok: false, why: 'Beide Punkte sind projiziert.' }
  const [keep, drop] = Q.proj ? [q, p] : [p, q]
  // Beide Enden derselben Linie oder ein Bogenende mit seinem Mittelpunkt: Übrig bliebe ein Element ohne Länge
  const flat = s.entities.find(e => entPoints(e).includes(p) && entPoints(e).includes(q))
  if (flat) return { sketch: s, ok: false, why: flat.t === 'line' ? 'Die Punkte sind die beiden Enden derselben Linie – sie hätte dann keine Länge mehr. Die Linie stattdessen löschen.' : 'Die Punkte gehören zum selben Bogen – er wäre danach kein Bogen mehr. Für einen Vollkreis einen Kreis zeichnen.' }
  const m = (id: number) => id === drop ? keep : id
  const next: Sketch = {
    ...s,
    points: s.points.filter(x => x.id !== drop),
    entities: s.entities.map(e => e.t === 'line' ? { ...e, a: m(e.a), b: m(e.b) } : e.t === 'circle' ? { ...e, c: m(e.c) } : { ...e, c: m(e.c), a: m(e.a), b: m(e.b) }),
    constraints: s.constraints.map(c => {
      const k: any = { ...c }
      for (const f of ['p', 'q']) if (typeof k[f] === 'number') k[f] = m(k[f])
      return k as SkConstraint
    })
  }
  // Abhängigkeiten, die durch das Zusammenlegen nichts mehr aussagen, fallen weg; doppelte bleiben nur einmal
  const seen = new Set<string>()
  next.constraints = next.constraints.flatMap((c): SkConstraint[] => {
    if ((c.t === 'distance' || c.t === 'horizontal' || c.t === 'vertical') && c.p !== undefined && c.p === c.q) return []
    // Punkt spiegelt sich selbst: Er liegt auf der Achse
    if (c.t === 'symmetric' && c.p === c.q) c = { id: c.id, t: 'onCurve', p: c.p, e: c.l }
    if (c.t === 'equalOffset' && c.p === c.q && c.l === c.k) return []
    if (c.t === 'onCurve') { const o = c, e = next.entities.find(x => x.id === o.e); if (e && e.t !== 'circle' && (e.a === o.p || e.b === o.p)) return [] }
    if (!isDim(c)) { const key = JSON.stringify({ ...c, id: 0 }); if (seen.has(key)) return []; seen.add(key) }
    return [c]
  })
  // zusammengelegter Punkt muss für beide passen: erst an die Stelle des bleibenden Punkts, dann lösen
  const r = solve(next)
  // Löst sich die Skizze nur, indem eine Linie oder ein Kreis auf einen Punkt zusammenfällt, widersprechen sich die Abhängigkeiten
  const size = (k: Sketch, e: SkEntity) => e.t === 'line' ? Math.hypot(pt(k, e.a).x - pt(k, e.b).x, pt(k, e.a).y - pt(k, e.b).y) : Math.abs(radiusOf(k, e))
  const gone = r.ok && r.sketch.entities.some(e => size(r.sketch, e) < 1e-6 && size(s, s.entities.find(o => o.id === e.id)!) >= 1e-6)
  return r.ok && !gone ? { sketch: r.sketch, ok: true } : { sketch: s, ok: false, why: 'Die Punkte lassen sich nicht zusammenlegen, ohne andere Abhängigkeiten zu verletzen.' }
}

// ---------------------------------------------------------------- Anlegen

export function addPoint(s: Sketch, at: P, proj = false): { sketch: Sketch; id: number } {
  const id = s.next
  return { sketch: { ...s, points: [...s.points, { id, x: at.x, y: at.y, ...(proj ? { proj } : {}) }], next: id + 1 }, id }
}
export function addEntity(s: Sketch, e: NewEntity): { sketch: Sketch; id: number } {
  const id = s.next
  return { sketch: { ...s, entities: [...s.entities, { ...e, id } as SkEntity], next: id + 1 }, id }
}

/** Werteingabe wie im CAD: „12,5", „20/2+3", „Ø6", „R3", „45°". Gibt mm/Grad und gewünschte Anzeige zurück. */
export function parseValue(text: string): { v: number; show?: 'r' | 'd' } | null {
  let t = text.trim().replace(/,/g, '.').replace(/mm|°/gi, '').trim()
  let show: 'r' | 'd' | undefined
  if (/^[ØøD⌀]/.test(t)) { show = 'd'; t = t.slice(1) } else if (/^R/i.test(t)) { show = 'r'; t = t.slice(1) }
  // kleiner Rechner: + − * / und Klammern, keine Funktionen
  let i = 0
  const ws = () => { while (t[i] === ' ') i++ }
  const num = (): number => {
    ws()
    if (t[i] === '(') { i++; const v = expr(); ws(); if (t[i] !== ')') throw new Error(); i++; return v }
    if (t[i] === '-') { i++; return -num() }
    const m = /^\d+(\.\d*)?|^\.\d+/.exec(t.slice(i)); if (!m) throw new Error()
    i += m[0].length; return parseFloat(m[0])
  }
  const term = (): number => { let v = num(); for (;;) { ws(); if (t[i] === '*') { i++; v *= num() } else if (t[i] === '/') { i++; v /= num() } else return v } }
  const expr = (): number => { let v = term(); for (;;) { ws(); if (t[i] === '+') { i++; v += term() } else if (t[i] === '-') { i++; v -= term() } else return v } }
  try { const v = expr(); ws(); if (i !== t.length || !Number.isFinite(v)) return null; return { v, show } } catch { return null }
}
