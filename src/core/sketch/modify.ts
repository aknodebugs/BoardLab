// Ändern-Werkzeuge der Skizze wie in Inventor/Fusion: Stutzen, Dehnen, Versatz (Offset), Spiegeln und Muster
// (rechteckig, kreisförmig). Alle Werkzeuge legen passende Abhängigkeiten an, damit das Ergebnis bemaßbar bleibt:
// neue Enden liegen „auf" der schneidenden Kurve, Spiegelbilder sind symmetrisch zur Achse, Kopien gleich groß,
// Abstände eines Musters hängen an einem einzigen Maß.
import type { Vec2 } from '../model'
import { crossings } from './build'
import { addConstraint, addEntity, addPoint, arcAngles, consRefs, ent, entPoints, isDim, pt, radiusOf, remove, solve, type NewConstraint, type SkConstraint, type SkEntity, type Sketch } from './sketch'

type Line = Extract<SkEntity, { t: 'line' }>
type Arc = Extract<SkEntity, { t: 'arc' }>
export interface ModResult { sketch: Sketch; ok: boolean; why?: string; text?: string }

const TAU = 2 * Math.PI, EPS = 1e-7
const sub = (a: Vec2, b: Vec2) => ({ x: a.x - b.x, y: a.y - b.y })
const cross = (a: Vec2, b: Vec2) => a.x * b.y - a.y * b.x
const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y
const len = (a: Vec2) => Math.hypot(a.x, a.y)
const nrm0 = (x: number) => { x %= TAU; return x < 0 ? x + TAU : x }
const fail = (s: Sketch, why: string): ModResult => ({ sketch: s, ok: false, why })
const nf = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',')

// ---------------------------------------------------------------- Schnittpunkte

type Prim = { k: 'line'; a: Vec2; d: Vec2 } | { k: 'circ'; c: Vec2; r: number }
function prim(s: Sketch, e: SkEntity): Prim {
  if (e.t === 'line') { const a = pt(s, e.a), b = pt(s, e.b); return { k: 'line', a: { x: a.x, y: a.y }, d: sub(b, a) } }
  const c = pt(s, e.c); return { k: 'circ', c: { x: c.x, y: c.y }, r: radiusOf(s, e) }
}
/** Schnittpunkte der unbegrenzten Grundformen (Gerade, Kreis) */
function cut(p: Prim, q: Prim): Vec2[] {
  if (p.k === 'line' && q.k === 'line') {
    const den = cross(p.d, q.d); if (Math.abs(den) < 1e-12 * (len(p.d) * len(q.d) || 1)) return []
    const u = cross(sub(q.a, p.a), q.d) / den
    return [{ x: p.a.x + p.d.x * u, y: p.a.y + p.d.y * u }]
  }
  if (p.k === 'circ' && q.k === 'line') return cut(q, p)
  if (p.k === 'line' && q.k === 'circ') {
    const f = sub(p.a, q.c), A = dot(p.d, p.d), B = 2 * dot(f, p.d), C = dot(f, f) - q.r * q.r
    if (A < 1e-18) return []
    let D = B * B - 4 * A * C
    if (D < -1e-9 * A * q.r * q.r) return []
    D = Math.max(0, D)
    const ts = D < 1e-14 * A * A ? [-B / (2 * A)] : [(-B - Math.sqrt(D)) / (2 * A), (-B + Math.sqrt(D)) / (2 * A)]
    return ts.map(t => ({ x: p.a.x + p.d.x * t, y: p.a.y + p.d.y * t }))
  }
  if (p.k === 'circ' && q.k === 'circ') {
    const d = len(sub(q.c, p.c)); if (d < 1e-12 || d > p.r + q.r + 1e-9 || d < Math.abs(p.r - q.r) - 1e-9) return []
    const a = (p.r * p.r - q.r * q.r + d * d) / (2 * d), h = Math.sqrt(Math.max(0, p.r * p.r - a * a))
    const ux = (q.c.x - p.c.x) / d, uy = (q.c.y - p.c.y) / d, mx = p.c.x + ux * a, my = p.c.y + uy * a
    return h < 1e-9 ? [{ x: mx, y: my }] : [{ x: mx - uy * h, y: my + ux * h }, { x: mx + uy * h, y: my - ux * h }]
  }
  return []
}
/** Lage eines Punkts auf dem Element: Linie 0…1, Bogen Winkel ab Anfang, Kreis Winkel */
function param(s: Sketch, e: SkEntity, p: Vec2): number {
  if (e.t === 'line') { const a = pt(s, e.a), d = sub(pt(s, e.b), a); return dot(sub(p, a), d) / (dot(d, d) || 1) }
  const c = pt(s, e.c), an = Math.atan2(p.y - c.y, p.x - c.x)
  return e.t === 'arc' ? nrm0(an - arcAngles(s, e).a0) : nrm0(an)
}
function within(s: Sketch, e: SkEntity, p: Vec2): boolean {
  if (e.t === 'circle') return true
  const u = param(s, e, p)
  if (e.t === 'line') { const l = len(sub(pt(s, e.b), pt(s, e.a))) || 1; return u >= -1e-6 / l && u <= 1 + 1e-6 / l }
  const sw = arcAngles(s, e).sw, tol = 1e-6 / (radiusOf(s, e) || 1)
  return u <= sw + tol || u >= TAU - tol
}
interface Hit { p: Vec2; u: number; src: number }
/** Schnittpunkte von e mit allen anderen Elementen (auch Konstruktion und Projektion), sortiert nach Lage auf e */
function hits(s: Sketch, e: SkEntity, unbounded = false): Hit[] {
  const pe = prim(s, e), out: Hit[] = []
  for (const o of s.entities) {
    if (o.id === e.id) continue
    for (const p of cut(pe, prim(s, o))) {
      if (!within(s, o, p) || (!unbounded && !within(s, e, p))) continue
      let u = param(s, e, p)
      if (e.t === 'arc' && u > TAU - 1e-6) u = 0
      if (!out.some(h => len(sub(h.p, p)) < 1e-6)) out.push({ p, u, src: o.id })
    }
  }
  return out.sort((a, b) => a.u - b.u)
}

// ---------------------------------------------------------------- Bausteine

/** Punkt an p: vorhandenen nehmen (Koinzidenz) oder neu anlegen und auf die schneidende Kurve setzen */
function newPt(s: Sketch, p: Vec2, src?: number): { s: Sketch; id: number } {
  const old = s.points.find(q => Math.hypot(q.x - p.x, q.y - p.y) < 1e-6)
  if (old) return { s, id: old.id }
  const r = addPoint(s, p); let n = r.sketch
  if (src !== undefined) { const c = addConstraint(n, { t: 'onCurve', p: r.id, e: src }); if (c.ok) n = c.sketch }
  return { s: n, id: r.id }
}
const setEnt = (s: Sketch, id: number, patch: Partial<SkEntity>): Sketch => ({ ...s, entities: s.entities.map(e => e.id === id ? { ...e, ...patch } as SkEntity : e) })
/** Punkt löschen, wenn kein Element mehr daran hängt (Maße an ihm verschwinden mit) */
function dropIfOrphan(s: Sketch, id: number): Sketch {
  if (s.entities.some(e => entPoints(e).includes(id))) return s
  return remove(s, { pts: [id] })
}
/** Abhängigkeiten, die an der Länge des Elements hängen, passen nach dem Kürzen nicht mehr */
function dropLengthCons(s: Sketch, id: number): Sketch {
  const e = ent(s, id); if (!e || e.t !== 'line') return s
  return { ...s, constraints: s.constraints.filter(c => !((c.t === 'midpoint' && c.l === id) || (c.t === 'equal' && (c.e1 === id || c.e2 === id)))) }
}
function finish(s0: Sketch, s: Sketch, text: string): ModResult {
  const r = solve(s)
  return r.ok ? { sketch: r.sketch, ok: true, text } : { sketch: s0, ok: false, why: 'Danach ließe sich die Skizze nicht mehr lösen – Abhängigkeiten am Element prüfen.' }
}

// ---------------------------------------------------------------- Stutzen und Dehnen

/**
 * Stutzen wie im CAD: das Stück des Elements zwischen den beiden nächsten Schnittpunkten um die Klickstelle wird
 * entfernt. Ohne Schnittpunkt verschwindet das ganze Element. Ein Kreis wird zum Bogen.
 */
export function trim(s: Sketch, id: number, at: Vec2): ModResult {
  const e = ent(s, id)
  if (!e) return fail(s, 'Kein Element.')
  if (e.proj) return fail(s, 'Projizierte Geometrie lässt sich nicht stutzen.')
  const hs = hits(s, e)
  const del = () => finish(s, remove(s, { ents: [id] }), 'Element ohne Schnittpunkt – ganz entfernt.')
  if (e.t === 'circle') {
    if (hs.length < 2) return del()
    const uc = param(s, e, at)
    const hi = hs.find(h => h.u > uc) ?? hs[0], lo = [...hs].reverse().find(h => h.u < uc) ?? hs[hs.length - 1]
    let sk = s
    const pa = newPt(sk, hi.p, hi.src); sk = pa.s
    const pb = newPt(sk, lo.p, lo.src); sk = pb.s
    sk = { ...sk, entities: sk.entities.map(x => x.id === id ? { id, t: 'arc', c: e.c, a: pa.id, b: pb.id, ...(e.cons ? { cons: true } : {}) } as SkEntity : x) }
    return finish(s, sk, 'Kreis gestutzt – jetzt ein Bogen.')
  }
  const end = e.t === 'line' ? 1 : arcAngles(s, e).sw
  const tol = e.t === 'line' ? 1e-6 / (len(sub(pt(s, e.b), pt(s, e.a))) || 1) : 1e-6 / (radiusOf(s, e) || 1)
  const inner = hs.filter(h => h.u > tol && h.u < end - tol)
  let uc = param(s, e, at)
  if (e.t === 'arc' && uc > end) uc = uc - end > TAU - uc ? 0 : end
  const lo = [...inner].reverse().find(h => h.u < uc), hi = inner.find(h => h.u > uc)
  if (!lo && !hi) return del()
  let sk = s
  const oldA = e.a, oldB = e.b
  if (!lo) {
    const p = newPt(sk, hi!.p, hi!.src); sk = setEnt(p.s, id, { a: p.id }); sk = dropIfOrphan(sk, oldA)
  } else if (!hi) {
    const p = newPt(sk, lo.p, lo.src); sk = setEnt(p.s, id, { b: p.id }); sk = dropIfOrphan(sk, oldB)
  } else {
    const p1 = newPt(sk, lo.p, lo.src); sk = p1.s
    const p2 = newPt(sk, hi.p, hi.src); sk = p2.s
    sk = setEnt(sk, id, { b: p1.id })
    const ne = addEntity(sk, e.t === 'line' ? { t: 'line', a: p2.id, b: oldB, ...(e.cons ? { cons: true } : {}) } : { t: 'arc', c: e.c, a: p2.id, b: oldB, ...(e.cons ? { cons: true } : {}) }); sk = ne.sketch
    sk = dropLengthCons(sk, id)
    const k = addConstraint(sk, e.t === 'line' ? { t: 'collinear', l1: id, l2: ne.id } : { t: 'equal', e1: id, e2: ne.id }); if (k.ok) sk = k.sketch
    // Abhängigkeiten am alten Ende (z. B. tangential an den Nachbarn) gehören jetzt zum neuen Stück
    sk = { ...sk, constraints: sk.constraints.map(c => c.t === 'tangent' && (c.e1 === id || c.e2 === id) && shares(sk, c.e1 === id ? c.e2 : c.e1, oldB) ? { ...c, ...(c.e1 === id ? { e1: ne.id } : { e2: ne.id }) } : c) }
    return finish(s, sk, 'Mittelstück entfernt.')
  }
  sk = dropLengthCons(sk, id)
  return finish(s, sk, 'Gestutzt.')
}
/** Vorschau fürs Stutzen: das Stück, das wegfallen würde, als Punktfolge */
export function trimPiece(s: Sketch, id: number, at: Vec2): Vec2[] | null {
  const e = ent(s, id)
  if (!e || e.proj) return null
  const hs = hits(s, e)
  const arcPts = (c: Vec2, r: number, a0: number, sw: number) => Array.from({ length: 33 }, (_, k) => ({ x: c.x + r * Math.cos(a0 + sw * k / 32), y: c.y + r * Math.sin(a0 + sw * k / 32) }))
  if (e.t === 'circle') {
    const c = pt(s, e.c)
    if (hs.length < 2) return arcPts(c, e.r, 0, TAU)
    const uc = param(s, e, at)
    const hi = hs.find(h => h.u > uc) ?? hs[0], lo = [...hs].reverse().find(h => h.u < uc) ?? hs[hs.length - 1]
    return arcPts(c, e.r, lo.u, nrm0(hi.u - lo.u) || TAU)
  }
  const end = e.t === 'line' ? 1 : arcAngles(s, e).sw
  const tol = 1e-6
  const inner = hs.filter(h => h.u > tol && h.u < end - tol)
  let uc = param(s, e, at)
  if (e.t === 'arc' && uc > end) uc = uc - end > TAU - uc ? 0 : end
  const u0 = [...inner].reverse().find(h => h.u < uc)?.u ?? 0, u1 = inner.find(h => h.u > uc)?.u ?? end
  if (e.t === 'line') { const a = pt(s, e.a), d = sub(pt(s, e.b), a); return [{ x: a.x + d.x * u0, y: a.y + d.y * u0 }, { x: a.x + d.x * u1, y: a.y + d.y * u1 }] }
  const c = pt(s, e.c)
  return arcPts(c, radiusOf(s, e), arcAngles(s, e).a0 + u0, u1 - u0)
}

/** Zusammenhängender Zug um ein Element (über gemeinsame Endpunkte) – für Versatz per Klick */
export function chainOf(s: Sketch, id: number): number[] {
  const e0 = ent(s, id); if (!e0) return []
  if (e0.t === 'circle') return [id]
  const seen = new Set([id]), todo: Exclude<SkEntity, { t: 'circle' }>[] = [e0]
  while (todo.length) {
    const e = todo.pop()!
    for (const o of s.entities) if (!seen.has(o.id) && o.t !== 'circle' && !!o.cons === !!e0.cons && (o.a === e.a || o.a === e.b || o.b === e.a || o.b === e.b)) { seen.add(o.id); todo.push(o) }
  }
  return [...seen]
}
const shares = (s: Sketch, eid: number, p: number) => { const e = ent(s, eid); return !!e && e.t !== 'circle' && (e.a === p || e.b === p) }

/** Dehnen wie im CAD: das Linienende nahe der Klickstelle bis zur nächsten Kante verlängern. */
export function extend(s: Sketch, id: number, at: Vec2): ModResult {
  const e = ent(s, id)
  if (!e) return fail(s, 'Kein Element.')
  if (e.t !== 'line') return fail(s, 'Dehnen geht für Linien.')
  if (e.proj) return fail(s, 'Projizierte Geometrie lässt sich nicht dehnen.')
  const A = pt(s, e.a), B = pt(s, e.b)
  const atB = Math.hypot(at.x - B.x, at.y - B.y) < Math.hypot(at.x - A.x, at.y - A.y)
  const endId = atB ? e.b : e.a
  if (s.entities.some(x => x.id !== id && entPoints(x).includes(endId))) return fail(s, 'Dieses Ende hängt an einem anderen Element – es lässt sich nicht verlängern.')
  const tol = 1e-6 / (len(sub(B, A)) || 1)
  const hs = hits(s, e, true).filter(h => atB ? h.u > 1 + tol : h.u < -tol)
  const h = atB ? hs[0] : hs[hs.length - 1]
  if (!h) return fail(s, 'In Verlängerung liegt keine Kante.')
  const p = newPt(s, h.p, h.src)
  let sk = setEnt(p.s, id, atB ? { b: p.id } : { a: p.id })
  sk = dropIfOrphan(sk, endId)
  sk = dropLengthCons(sk, id)
  return finish(s, sk, `Um ${nf(len(sub(h.p, atB ? B : A)))} mm verlängert.`)
}

// ---------------------------------------------------------------- Versatz (Offset)

interface Oriented { e: SkEntity; fwd: boolean }
const startOf = (o: Oriented) => o.e.t === 'circle' ? -1 : o.fwd ? o.e.a : o.e.b
const endOf = (o: Oriented) => o.e.t === 'circle' ? -1 : o.fwd ? o.e.b : o.e.a

/** Gewählte Elemente zu Zügen ordnen und einheitlich ausrichten (Ende des einen = Anfang des nächsten). */
function chains(s: Sketch, ids: number[]): { items: Oriented[]; closed: boolean }[] {
  const ents = ids.map(id => ent(s, id)).filter((e): e is SkEntity => !!e)
  const left = new Set(ents.map(e => e.id)), out: { items: Oriented[]; closed: boolean }[] = []
  const byPt = new Map<number, SkEntity[]>()
  for (const e of ents) if (e.t !== 'circle') for (const p of [e.a, e.b]) byPt.set(p, [...(byPt.get(p) ?? []), e])
  for (const e0 of ents) {
    if (!left.has(e0.id)) continue
    left.delete(e0.id)
    if (e0.t === 'circle') { out.push({ items: [{ e: e0, fwd: true }], closed: true }); continue }
    const items: Oriented[] = [{ e: e0, fwd: true }]
    // vorwärts
    for (;;) {
      const last = items[items.length - 1], p = endOf(last)
      const nx = (byPt.get(p) ?? []).find(x => left.has(x.id)); if (!nx || nx.t === 'circle') break
      left.delete(nx.id); items.push({ e: nx, fwd: nx.a === p })
    }
    // rückwärts
    for (;;) {
      const first = items[0], p = startOf(first)
      const nx = (byPt.get(p) ?? []).find(x => left.has(x.id)); if (!nx || nx.t === 'circle') break
      left.delete(nx.id); items.unshift({ e: nx, fwd: nx.b === p })
    }
    out.push({ items, closed: items.length > 1 && endOf(items[items.length - 1]) === startOf(items[0]) })
  }
  return out
}
/** Linke Normale in Laufrichtung an Punkt p (Punkt liegt auf dem Element) */
function leftNormal(s: Sketch, o: Oriented, p: Vec2): Vec2 {
  let t: Vec2
  if (o.e.t === 'line') { const d = sub(pt(s, o.e.b), pt(s, o.e.a)), l = len(d) || 1; t = { x: d.x / l, y: d.y / l } }
  else { const c = pt(s, o.e.c), an = Math.atan2(p.y - c.y, p.x - c.x); t = { x: -Math.sin(an), y: Math.cos(an) } }
  if (!o.fwd) t = { x: -t.x, y: -t.y }
  return { x: -t.y, y: t.x }
}
function samplePts(s: Sketch, o: Oriented): Vec2[] {
  const e = o.e
  let pts: Vec2[]
  if (e.t === 'line') pts = [pt(s, e.a), pt(s, e.b)]
  else { const c = pt(s, e.c), r = radiusOf(s, e), { a0, sw } = e.t === 'arc' ? arcAngles(s, e) : { a0: 0, sw: TAU }; pts = Array.from({ length: 17 }, (_, k) => ({ x: c.x + r * Math.cos(a0 + sw * k / 16), y: c.y + r * Math.sin(a0 + sw * k / 16) })) }
  return o.fwd ? pts : pts.reverse()
}
const inside = (p: Vec2, poly: Vec2[]) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) c = !c } return c }

/**
 * Versatz: gewählte Linien, Bögen und Kreise im Abstand d parallel kopieren. Bei geschlossenen Konturen und
 * Kreisen ist d > 0 nach außen, d < 0 nach innen; bei offenen Zügen d > 0 links in Laufrichtung.
 * Ecken werden wie im CAD verlängert/gekürzt, Bögen behalten ihren Mittelpunkt.
 */
export function offset(s: Sketch, ids: number[], d: number): ModResult {
  if (!ids.length) return fail(s, 'Erst Linien, Bögen oder Kreise wählen.')
  if (!(Math.abs(d) > 1e-6)) return fail(s, 'Abstand eingeben.')
  let sk = s, made = 0
  const pairs: [SkEntity, number][] = []
  for (const ch of chains(s, ids)) {
    // Seite: bei geschlossenen Zügen nach außen
    let sign = 1
    const o0 = ch.items[0]
    if (o0.e.t === 'circle') sign = 1
    else if (ch.closed) {
      const poly = ch.items.flatMap(o => samplePts(s, o))
      const sp = samplePts(s, o0), m = o0.e.t === 'line' ? { x: (sp[0].x + sp[1].x) / 2, y: (sp[0].y + sp[1].y) / 2 } : sp[8]
      const n = leftNormal(s, o0, m), eps = 1e-3 * (Math.abs(d) + 1)
      if (inside({ x: m.x + n.x * eps, y: m.y + n.y * eps }, poly)) sign = -1
    }
    const k = d * sign
    // neue Lage jedes Endes
    const shifted = ch.items.map(o => {
      if (o.e.t === 'circle') return { o, r: o.e.r + d }
      const e = o.e as Line | Arc, A = pt(s, e.a), B = pt(s, e.b)
      const nA = leftNormal(s, o, A), nB = leftNormal(s, o, B)
      const a = { x: A.x + nA.x * k, y: A.y + nA.y * k }, b = { x: B.x + nB.x * k, y: B.y + nB.y * k }
      return { o, a, b, r: e.t === 'arc' ? len(sub(a, pt(s, e.c))) : 0, inv: e.t === 'arc' && dot(nA, sub(A, pt(s, e.c))) * k < 0 && radiusOf(s, e) <= Math.abs(k) + 1e-9 }
    })
    if (shifted.some(x => 'inv' in x && x.inv) || shifted.some(x => x.o.e.t === 'circle' && x.r <= 1e-6)) return fail(s, `Der Versatz ${nf(Math.abs(d))} mm ist größer als ein Radius – kleiner wählen oder die andere Seite.`)
    const primOf = (x: typeof shifted[number]): Prim | null => {
      if (x.o.e.t === 'line' && 'a' in x) return { k: 'line', a: x.a!, d: sub(x.b!, x.a!) }
      if (x.o.e.t !== 'line') { const c = pt(s, x.o.e.c); return { k: 'circ', c: { x: c.x, y: c.y }, r: x.r } }
      return null
    }
    // Eckpunkte: gemeinsame Enden zweier Nachbarn treffen sich im Schnitt der versetzten Kurven
    const joint = new Map<number, Vec2>()
    const n = ch.items.length
    for (let i = 0; i < n; i++) {
      const j = i + 1 < n ? i + 1 : ch.closed ? 0 : -1
      if (j < 0 || ch.items[i].e.t === 'circle') continue
      const P = endOf(ch.items[i]), x = shifted[i], y = shifted[j]
      const q1 = (ch.items[i].e as Line).a === P ? x.a! : x.b!, q2 = (ch.items[j].e as Line).a === P ? y.a! : y.b!
      if (len(sub(q1, q2)) < 1e-6) { joint.set(P, q1); continue }
      const m = { x: (q1.x + q2.x) / 2, y: (q1.y + q2.y) / 2 }
      const cs = cut(primOf(x)!, primOf(y)!).sort((u, v) => len(sub(u, m)) - len(sub(v, m)))
      joint.set(P, cs[0] && len(sub(cs[0], m)) < 10 * Math.abs(d) + len(sub(q1, q2)) ? cs[0] : m)
    }
    const ptId = new Map<number, number>()
    const P = (orig: number, own: Vec2): number => {
      const j = joint.get(orig)
      if (j) { const have = ptId.get(orig); if (have !== undefined) return have; const r = addPoint(sk, j); sk = r.sketch; ptId.set(orig, r.id); return r.id }
      const r = addPoint(sk, own); sk = r.sketch; return r.id
    }
    const newIds: number[] = []
    for (const x of shifted) {
      const e = x.o.e, cons = e.cons ? { cons: true as const } : {}
      if (e.t === 'circle') {
        const r = addEntity(sk, { t: 'circle', c: e.c, r: x.r, ...cons }); sk = r.sketch; newIds.push(r.id)
        continue
      }
      const a = P(e.a, x.a!), b = P(e.b, x.b!)
      if (e.t === 'line') { const r = addEntity(sk, { t: 'line', a, b, ...cons }); sk = r.sketch; newIds.push(r.id) }
      else {
        // Bogen: gleicher Mittelpunkt; ist der Versatz nach innen größer als die Bogenrichtung erlaubt, Richtung bleibt
        const r = addEntity(sk, { t: 'arc', c: e.c, a, b, ...cons }); sk = r.sketch; newIds.push(r.id)
      }
    }
    // Abhängigkeiten: Linien parallel; die erste trägt das Versatzmaß, alle anderen „gleicher Versatz" – ein Maß
    // treibt die ganze Kontur. Kreise mit Durchmesser, Tangenten wie im Original.
    const add = (c: NewConstraint) => { const r = addConstraint(sk, c); if (r.ok) sk = r.sketch }
    let lead: { p: number; l: number } | null = null
    ch.items.forEach((o, i) => {
      const nid = newIds[i], ne = ent(sk, nid)!
      if (o.e.t === 'line' && ne.t === 'line') {
        add({ t: 'parallel', l1: o.e.id, l2: nid })
        const a = pt(sk, ne.a), b = pt(sk, ne.b), oa = pt(sk, o.e.a), ob = pt(sk, o.e.b)
        if (!lead) { lead = { p: ne.a, l: o.e.id }; add({ t: 'pointLine', p: ne.a, l: o.e.id, v: Math.abs(d), off: { x: (a.x + b.x + oa.x + ob.x) / 4, y: (a.y + b.y + oa.y + ob.y) / 4 } }) }
        else add({ t: 'equalOffset', p: ne.a, l: o.e.id, q: lead.p, k: lead.l })
      } else if (o.e.t === 'circle' && ne.t === 'circle') {
        const c = pt(sk, ne.c)
        add({ t: 'radius', e: nid, v: ne.r, show: 'd', off: { x: c.x + ne.r * 0.8, y: c.y - ne.r * 0.8 } })
      }
    })
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      if (i >= j) continue
      const a = ch.items[i].e.id, b = ch.items[j].e.id
      if (s.constraints.some(c => c.t === 'tangent' && ((c.e1 === a && c.e2 === b) || (c.e1 === b && c.e2 === a)))) add({ t: 'tangent', e1: newIds[i], e2: newIds[j] })
    }
    made += newIds.length
    ch.items.forEach((o, i) => pairs.push([o.e, newIds[i]]))
  }
  const r = finish(s, sk, `${made} Element${made === 1 ? '' : 'e'} um ${nf(Math.abs(d))} mm versetzt${d < 0 ? ' (nach innen)' : ''}.`)
  // Zu weit versetzt: Eine Kante hätte sich umgedreht oder die Kontur kreuzt sich – dann bleibt nichts Brauchbares übrig
  const turned = r.ok && pairs.some(([e, id]) => {
    const f = ent(r.sketch, id)
    if (e.t === 'line' && f?.t === 'line') return dot(sub(pt(s, e.b), pt(s, e.a)), sub(pt(r.sketch, f.b), pt(r.sketch, f.a))) <= 1e-9
    return e.t === 'arc' && f?.t === 'arc' && Math.abs(arcAngles(s, e).sw - arcAngles(r.sketch, f).sw) > Math.PI
  })
  return turned || (r.ok && crossings(r.sketch) > crossings(s)) ? fail(s, `Der Versatz ${nf(Math.abs(d))} mm ist zu groß für diese Kontur – kleiner wählen oder die andere Seite.`) : r
}

// ---------------------------------------------------------------- Kopieren (Spiegeln, Muster)

/** Elemente kopieren; Punkte über map verschoben. keep: Punkt nicht kopieren (z. B. auf der Spiegelachse). */
function copyGroup(s: Sketch, ids: number[], map: (p: Vec2) => Vec2, opt: { keep?: (id: number) => boolean; flip?: boolean; internal?: (c: SkConstraint) => boolean } = {}) {
  const ents = ids.map(id => ent(s, id)).filter((e): e is SkEntity => !!e)
  const ptMap = new Map<number, number>(), entMap = new Map<number, number>()
  let sk = s
  for (const e of ents) for (const p of entPoints(e)) {
    if (ptMap.has(p)) continue
    if (opt.keep?.(p)) { ptMap.set(p, p); continue }
    const q = pt(s, p), r = addPoint(sk, map(q)); sk = r.sketch; ptMap.set(p, r.id)
  }
  const M = (id: number) => ptMap.get(id)!
  for (const e of ents) {
    const cons = e.cons ? { cons: true as const } : {}
    const ne = e.t === 'line' ? { t: 'line' as const, a: M(e.a), b: M(e.b), ...cons }
      : e.t === 'circle' ? { t: 'circle' as const, c: M(e.c), r: e.r, ...cons }
        : opt.flip ? { t: 'arc' as const, c: M(e.c), a: M(e.b), b: M(e.a), ...cons } : { t: 'arc' as const, c: M(e.c), a: M(e.a), b: M(e.b), ...cons }
    const r = addEntity(sk, ne); sk = r.sketch; entMap.set(e.id, r.id)
  }
  // innere Abhängigkeiten der Gruppe mitnehmen (ohne Maße und Fixierungen)
  if (opt.internal) {
    const P = new Set(ptMap.keys()), E = new Set(entMap.keys())
    for (const c of s.constraints) {
      if (isDim(c) || c.t === 'fix' || !opt.internal(c)) continue
      const r = consRefs(c); if (!r.pts.every(p => P.has(p)) || !r.ents.every(e => E.has(e))) continue
      const k: any = { ...c }; delete k.id
      for (const f of ['p', 'q']) if (typeof k[f] === 'number') k[f] = ptMap.get(k[f])
      for (const f of ['l', 'l1', 'l2', 'e', 'e1', 'e2', 'k']) if (typeof k[f] === 'number') k[f] = entMap.get(k[f])
      const a = addConstraint(sk, k as NewConstraint); if (a.ok) sk = a.sketch
    }
  }
  return { sketch: sk, ptMap, entMap, ents }
}
/** Bezugspunkt einer Gruppe: Mittelpunkt des ersten Kreises/Bogens, sonst erster Punkt */
function refPoint(ents: SkEntity[]): number {
  const c = ents.find(e => e.t !== 'line'); if (c) return c.c
  return entPoints(ents[0])[0]
}

/** Spiegeln an einer Linie: Kopie mit „symmetrisch"-Abhängigkeit je Punktpaar; Punkte auf der Achse bleiben. */
export function mirror(s: Sketch, ids: number[], axis: number): ModResult {
  const ax = ent(s, axis)
  if (!ax || ax.t !== 'line') return fail(s, 'Als Spiegelachse eine Linie wählen.')
  const src = ids.filter(id => id !== axis)
  if (!src.length) return fail(s, 'Erst die Elemente wählen, die gespiegelt werden sollen.')
  const A = pt(s, ax.a), d = sub(pt(s, ax.b), A), l2 = dot(d, d)
  if (l2 < 1e-12) return fail(s, 'Die Achse hat keine Länge.')
  const refl = (p: Vec2) => { const t = dot(sub(p, A), d) / l2, f = { x: A.x + d.x * t, y: A.y + d.y * t }; return { x: 2 * f.x - p.x, y: 2 * f.y - p.y } }
  const onAxis = (id: number) => { const p = pt(s, id); return Math.abs(cross(d, sub(p, A))) / Math.sqrt(l2) < 1e-6 }
  const g = copyGroup(s, src, refl, { keep: onAxis, flip: true })
  let sk = g.sketch
  const add = (c: NewConstraint) => { const r = addConstraint(sk, c); if (r.ok) sk = r.sketch }
  for (const [p, q] of g.ptMap) if (p !== q) add({ t: 'symmetric', p, q, l: axis })
  for (const e of g.ents) if (e.t === 'circle') add({ t: 'equal', e1: e.id, e2: g.entMap.get(e.id)! })
  return finish(s, sk, `${g.ents.length} Element${g.ents.length === 1 ? '' : 'e'} gespiegelt.`)
}

/** Gleiche Form der Kopie: Linien gleich lang (und parallel), Kreise/Bögen gleicher Radius */
function sameShape(sk: Sketch, ents: SkEntity[], entMap: Map<number, number>, parallel: boolean): Sketch {
  for (const e of ents) {
    const c = entMap.get(e.id)!
    const list: NewConstraint[] = e.t === 'line' ? [{ t: 'equal', e1: e.id, e2: c }, ...(parallel ? [{ t: 'parallel', l1: e.id, l2: c } as NewConstraint] : [])] : [{ t: 'equal', e1: e.id, e2: c }]
    for (const k of list) { const r = addConstraint(sk, k); if (r.ok) sk = r.sketch }
  }
  return sk
}

/**
 * Rechteckiges Muster: nx × ny Exemplare im Abstand dx/dy (mm, Vorzeichen = Richtung). Die Abstände hängen an je
 * einem Maß – ändert man es, wandern alle Exemplare mit.
 */
export function rectPattern(s: Sketch, ids: number[], nx: number, ny: number, dx: number, dy: number): ModResult {
  nx = Math.max(1, Math.round(nx)); ny = Math.max(1, Math.round(ny))
  if (!ids.length) return fail(s, 'Erst die Elemente wählen.')
  if (nx * ny < 2) return fail(s, 'Mindestens zwei Exemplare.')
  if ((nx > 1 && Math.abs(dx) < 1e-6) || (ny > 1 && Math.abs(dy) < 1e-6)) return fail(s, 'Abstand eingeben.')
  if (nx * ny > 100) return fail(s, 'Höchstens 100 Exemplare.')
  let sk = s
  const base = ids.map(id => ent(s, id)).filter((e): e is SkEntity => !!e)
  if (!base.length) return fail(s, 'Erst die Elemente wählen.')
  const ref: number[][] = []
  for (let i = 0; i < nx; i++) {
    ref.push([])
    for (let j = 0; j < ny; j++) {
      if (!i && !j) { ref[0].push(refPoint(base)); continue }
      const g = copyGroup(sk, ids, p => ({ x: p.x + i * dx, y: p.y + j * dy }), { internal: () => true })
      sk = sameShape(g.sketch, g.ents, g.entMap, true)
      ref[i].push(g.ptMap.get(refPoint(base))!)
    }
  }
  const add = (c: NewConstraint) => { const r = addConstraint(sk, c); if (r.ok) sk = r.sketch; return r }
  const cline = (a: number, b: number) => { const r = addEntity(sk, { t: 'line', a, b, cons: true }); sk = r.sketch; return r.id }
  const R0 = pt(sk, ref[0][0])
  // Zeile: Hilfslinien zwischen den Bezugspunkten, waagerecht, gleich lang; die erste trägt das Maß
  let first = -1
  for (let i = 1; i < nx; i++) {
    const l = cline(ref[i - 1][0], ref[i][0]); add({ t: 'horizontal', l })
    if (i === 1) { first = l; add({ t: 'distance', p: ref[0][0], q: ref[1][0], dir: 'h', v: Math.abs(dx), off: { x: R0.x + dx / 2, y: R0.y - Math.sign(dy || 1) * Math.max(3, Math.abs(dy) * 0.3) } }) }
    else add({ t: 'equal', e1: first, e2: l })
  }
  for (let j = 1; j < ny; j++) {
    const l = cline(ref[0][j - 1], ref[0][j]); add({ t: 'vertical', l })
    if (j === 1) { first = l; add({ t: 'distance', p: ref[0][0], q: ref[0][1], dir: 'v', v: Math.abs(dy), off: { x: R0.x - Math.sign(dx || 1) * Math.max(3, Math.abs(dx) * 0.3), y: R0.y + dy / 2 } }) }
    else add({ t: 'equal', e1: first, e2: l })
  }
  for (let i = 1; i < nx; i++) for (let j = 1; j < ny; j++) { add({ t: 'vertical', p: ref[i][0], q: ref[i][j] }); add({ t: 'horizontal', p: ref[0][j], q: ref[i][j] }) }
  return finish(s, sk, `Muster ${nx} × ${ny} angelegt. Doppelklick auf ein Abstandsmaß verschiebt alle Exemplare.`)
}

/**
 * Kreisförmiges Muster um den Punkt center: n Exemplare über den Winkel total (360° = gleichmäßig rundum).
 * Gleicher Abstand zum Mittelpunkt, gleiche Teilung; der Teilungswinkel ist ein Maß.
 */
export function circPattern(s: Sketch, ids: number[], center: number, n: number, total = 360): ModResult {
  n = Math.round(n)
  const src = ids.filter(id => { const e = ent(s, id); return e && !entPoints(e).includes(center) })
  const base = src.map(id => ent(s, id)).filter((e): e is SkEntity => !!e)
  if (!base.length) return fail(s, 'Erst die Elemente wählen, dann den Mittelpunkt.')
  if (n < 2 || n > 100) return fail(s, 'Anzahl zwischen 2 und 100.')
  const full = Math.abs(Math.abs(total) - 360) < 1e-6
  const step = full ? 360 / n : total / (n - 1)
  if (Math.abs(step) < 1e-6) return fail(s, 'Winkel eingeben.')
  const C = pt(s, center)
  const rot = (k: number) => { const a = step * k * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a); return (p: Vec2) => ({ x: C.x + (p.x - C.x) * ca - (p.y - C.y) * sa, y: C.y + (p.x - C.x) * sa + (p.y - C.y) * ca }) }
  const r0 = refPoint(base)
  if (Math.hypot(pt(s, r0).x - C.x, pt(s, r0).y - C.y) < 1e-6) return fail(s, 'Der Mittelpunkt des Musters darf nicht der Bezugspunkt der Elemente sein.')
  let sk = s
  const refs = [r0]
  // Drehung ändert waagerecht/senkrecht – nur drehfeste Abhängigkeiten kopieren
  const rotInv = (c: SkConstraint) => !(c.t === 'horizontal' || c.t === 'vertical')
  for (let k = 1; k < n; k++) {
    const g = copyGroup(sk, src, rot(k), { internal: rotInv })
    sk = sameShape(g.sketch, g.ents, g.entMap, false)
    refs.push(g.ptMap.get(r0)!)
  }
  const add = (c: NewConstraint) => { const r = addConstraint(sk, c); if (r.ok) sk = r.sketch }
  const cline = (a: number, b: number) => { const r = addEntity(sk, { t: 'line', a, b, cons: true }); sk = r.sketch; return r.id }
  // Strahlen vom Mittelpunkt zu jedem Exemplar: gleich lang; Sehnen zwischen Nachbarn gleich lang = gleiche Teilung
  const rays = refs.map(r => cline(center, r))
  for (let k = 1; k < n; k++) add({ t: 'equal', e1: rays[0], e2: rays[k] })
  const P0 = pt(sk, r0), R = Math.hypot(P0.x - C.x, P0.y - C.y)
  if (n === 2 && full) { const q = cline(refs[0], refs[1]); add({ t: 'midpoint', p: center, l: q }) }
  else {
    const a0 = Math.atan2(P0.y - C.y, P0.x - C.x) + step / 2 * Math.PI / 180
    add({ t: 'angle', l1: rays[0], l2: rays[1], v: Math.abs(step), off: { x: C.x + Math.cos(a0) * R * 0.6, y: C.y + Math.sin(a0) * R * 0.6 } })
    let first = -1
    for (let k = 1; k < n; k++) { const q = cline(refs[k - 1], refs[k]); if (k === 1) first = q; else add({ t: 'equal', e1: first, e2: q }) }
  }
  return finish(s, sk, `Kreismuster mit ${n} Exemplaren angelegt.`)
}
