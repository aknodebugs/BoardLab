// Skizze ↔ Platine: Umriss und Bohrungen projizieren (Bögen mit Mittelpunkt), den Umriss als bearbeitbare Skizze
// übernehmen, Rechteck und Abrundung als fertige Bausteine, und aus geschlossenen Konturen wieder Umriss,
// Ausschnitte oder Bestückungsdruck machen.
import type { Board, Graphic, Vec2 } from '../model'
import { drillPos } from '../geom'
import { cornerInfo } from '../edit/fillet'
import { bareOutline, boardOutline, selfCross, withPartLoops } from '../contour'
import { addConstraint, addEntity, addPoint, arcAngles, emptySketch, ent, entPoints, pt, radiusOf, remove, solve, type NewConstraint, type SkEntity, type Sketch } from './sketch'

type Curve = { t: 'line'; a: Vec2; b: Vec2 } | { t: 'arc'; c: Vec2; a: Vec2; b: Vec2 } | { t: 'circle'; c: Vec2; r: number }

/** Kreis durch drei Punkte */
function circum(a: Vec2, b: Vec2, c: Vec2): { c: Vec2; r: number } | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y))
  if (Math.abs(d) < 1e-12) return null
  const a2 = a.x * a.x + a.y * a.y, b2 = b.x * b.x + b.y * b.y, c2 = c.x * c.x + c.y * c.y
  const ux = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d, uy = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d
  return { c: { x: ux, y: uy }, r: Math.hypot(a.x - ux, a.y - uy) }
}

/** So weit dürfen die Punkte (mm) und die Kanten dazwischen (Pfeilhöhe) neben dem erkannten Bogen liegen */
const ARC_FIT = 0.02, ARC_SAG = 0.03

/** Bogen durch alle Punkte des Zugs, sonst null: Mitte und ob er in positiver Winkelrichtung läuft */
function arcThrough(p: Vec2[]): { c: Vec2; pos: boolean } | null {
  if (p.length < 3) return null
  const a = p[0], b = p[p.length - 1], m = p[p.length >> 1], cc = circum(a, m, b)
  if (!cc) return null
  const sag = (q: Vec2, k: Vec2) => { const h = Math.hypot(q.x - k.x, q.y - k.y) / 2; return h < cc.r ? cc.r - Math.sqrt(cc.r * cc.r - h * h) : Infinity }
  // Jeder Punkt muss auf dem Bogen liegen, nicht nur Anfang, Mitte und Ende: Bei Freiformen (Herz, Logo) wechselt die Krümmung.
  if (p.some((q, i) => Math.abs(Math.hypot(q.x - cc.c.x, q.y - cc.c.y) - cc.r) > ARC_FIT || (i > 0 && sag(q, p[i - 1]) > ARC_SAG))) return null
  const ang = (q: Vec2) => Math.atan2(q.y - cc.c.y, q.x - cc.c.x)
  const norm = (x: number) => { while (x <= 0) x += 2 * Math.PI; while (x > 2 * Math.PI) x -= 2 * Math.PI; return x }
  return { c: cc.c, pos: norm(ang(m) - ang(a)) < norm(ang(b) - ang(a)) }
}

/** Zug kleiner gleichsinniger Knicke: ein Bogen, wenn alle Punkte darauf liegen; sonst möglichst lange Bögen und dazwischen die Kanten, wie sie sind. */
function runCurves(p: Vec2[]): Curve[] {
  const out: Curve[] = [], arc = (q: Vec2[], f: { c: Vec2; pos: boolean }) => { const a = q[0], b = q[q.length - 1]; out.push(f.pos ? { t: 'arc', c: f.c, a, b } : { t: 'arc', c: f.c, a: b, b: a }) }
  const whole = arcThrough(p); if (whole) { arc(p, whole); return out }
  for (let i = 0; i < p.length - 1;) {
    // Durch drei Punkte geht immer ein Bogen, das sagt nichts über die Form: Teilbögen erst ab fünf Punkten
    let best: { c: Vec2; pos: boolean } | null = null, e = i
    for (let k = i + 4; k < p.length; k++) { const f = arcThrough(p.slice(i, k + 1)); if (!f) break; best = f; e = k }
    if (best) { arc(p.slice(i, e + 1), best); i = e } else { out.push({ t: 'line', a: p[i], b: p[i + 1] }); i++ }
  }
  return out
}

/** Vieleck der Platine in Linien und Bögen zerlegen: Bögen (viele kleine gleichsinnige Knicke) werden erkannt, die Form bleibt dabei erhalten. */
export function loopCurves(pts: Vec2[]): Curve[] {
  const n = pts.length
  if (n < 3) return []
  const arcRuns: number[][] = []
  const inArc = new Set<number>()
  for (let i = 0; i < n; i++) {
    if (inArc.has(i)) continue
    const c = cornerInfo(pts, i)
    if (c?.kind === 'arc') { arcRuns.push(c.idx); c.idx.forEach(k => inArc.add(k)) }
  }
  // ganz runde Kontur (Kreis): alle Kanten kurz und alle Punkte auf einem Kreis
  const allShort = pts.every((p, i) => { const q = pts[(i + 1) % n]; return Math.hypot(q.x - p.x, q.y - p.y) <= 3 })
  if (allShort && n > 12) {
    const cc = circum(pts[0], pts[Math.floor(n / 3)], pts[Math.floor(2 * n / 3)])
    if (cc && pts.every(p => Math.abs(Math.hypot(p.x - cc.c.x, p.y - cc.c.y) - cc.r) <= ARC_FIT)) return [{ t: 'circle', c: cc.c, r: cc.r }]
  }
  // Startpunkt: eine Ecke, die nicht im Inneren eines Bogens liegt
  const startOf = new Map<number, number[]>()
  for (const run of arcRuns) startOf.set(run[0], run)
  const mid = new Set<number>()
  for (const run of arcRuns) run.slice(1).forEach(k => mid.add(k))
  let s0 = 0
  while (mid.has(s0) && s0 < n) s0++
  const out: Curve[] = []
  let i = s0, guard = 0
  do {
    const run = startOf.get(i)
    if (run && run.length >= 2) {
      out.push(...runCurves(run.map(k => pts[k])))
      i = run[run.length - 1]
    } else {
      const j = (i + 1) % n
      out.push({ t: 'line', a: pts[i], b: pts[j] })
      i = j
    }
  } while (i !== s0 && guard++ < 4 * n)
  return out
}

const key = (p: Vec2) => `${Math.round(p.x * 1e5)},${Math.round(p.y * 1e5)}`

/** Kurven als Punkte und Elemente in die Skizze legen; gleiche Endpunkte werden ein Punkt. */
function addCurves(s: Sketch, curves: Curve[], proj: boolean): { sketch: Sketch; ents: number[] } {
  const ids = new Map<string, number>()
  const P = (p: Vec2) => { const k = key(p); let id = ids.get(k); if (id === undefined) { const r = addPoint(s, p, proj); s = r.sketch; id = r.id; ids.set(k, id) } return id }
  const ents: number[] = []
  for (const c of curves) {
    let r
    if (c.t === 'line') { const a = P(c.a), b = P(c.b); r = addEntity(s, { t: 'line', a, b, ...(proj ? { proj } : {}) }) }
    else if (c.t === 'arc') { const a = P(c.a), b = P(c.b), cc = P(c.c); r = addEntity(s, { t: 'arc', c: cc, a, b, ...(proj ? { proj } : {}) }) }
    else { const cc = P(c.c); r = addEntity(s, { t: 'circle', c: cc, r: c.r, ...(proj ? { proj } : {}) }) }
    s = r.sketch; ents.push(r.id)
  }
  return { sketch: s, ents }
}

/** Bohrungen der Platine (Befestigungslöcher und große Bohrungen) als Kreise */
export function boardHoles(b: Board, minDrill = 2): { c: Vec2; r: number }[] {
  const out: { c: Vec2; r: number }[] = []
  for (const f of b.footprints) for (const p of f.pads) if (p.drill && (p.type === 'np_thru' || p.drill.d >= minDrill) && !p.drill.w) out.push({ c: drillPos(p), r: p.drill.d / 2 })
  return out
}

/**
 * Umriss, Ausschnitte und Bohrungen als feste Bezugsgeometrie projizieren (wie „Projizieren" im CAD) – Bögen
 * mit ihrem Mittelpunkt. Schon projizierte Geometrie wird ersetzt.
 */
export function projectBoard(s: Sketch, b: Board, what: { outline?: boolean; holes?: boolean } = { outline: true, holes: true }): { sketch: Sketch; count: number } {
  let sk = remove(s, { ents: s.entities.filter(e => e.proj).map(e => e.id), pts: s.points.filter(p => p.proj).map(p => p.id) })
  let count = 0
  if (what.outline !== false) for (const loop of b.outline) { const r = addCurves(sk, loopCurves(loop), true); sk = r.sketch; count += r.ents.length }
  if (what.holes !== false) for (const h of boardHoles(b)) { const r = addCurves(sk, [{ t: 'circle', c: h.c, r: h.r }], true); sk = r.sketch; count += r.ents.length }
  return { sketch: sk, count }
}

/** Umriss der Platine als bearbeitbare Skizze: Linien, Bögen mit Mittelpunkt, dazu waagerecht/senkrecht und tangential. Löcher, die ein Bauteil mitbringt, wandern mit ihm und stehen nicht in der Skizze. */
export function outlineToSketch(b: Board, base: Sketch = emptySketch()): Sketch {
  let s = base
  for (const loop of bareOutline(b)) {
    const curves = loopCurves(loop)
    const r = addCurves(s, curves, false); s = r.sketch
    s = inferConstraints(s, r.ents)
  }
  return s
}

/** Naheliegende Abhängigkeiten für neue Elemente: waagerecht/senkrecht, tangential an anschließende Bögen. */
export function inferConstraints(s: Sketch, ids: number[]): Sketch {
  const add = (c: NewConstraint) => { const r = addConstraint(s, c); if (r.ok) s = r.sketch }
  for (const id of ids) {
    const e = ent(s, id); if (!e || e.t !== 'line') continue
    const a = pt(s, e.a), b = pt(s, e.b), dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy)
    if (l < 1e-9) continue
    if (Math.abs(dy) / l < 1e-4) add({ t: 'horizontal', l: id })
    else if (Math.abs(dx) / l < 1e-4) add({ t: 'vertical', l: id })
  }
  // tangential: Bogen und Linie mit gemeinsamem Punkt, Richtung stimmt überein
  for (const id of ids) {
    const e = ent(s, id); if (!e || e.t !== 'arc') continue
    const c = pt(s, e.c)
    for (const l of s.entities) {
      if (l.t !== 'line' || l.proj) continue
      const shared = [e.a, e.b].find(p => p === l.a || p === l.b); if (shared === undefined) continue
      const P = pt(s, shared), o = pt(s, shared === l.a ? l.b : l.a)
      const d = { x: o.x - P.x, y: o.y - P.y }, rr = { x: P.x - c.x, y: P.y - c.y }
      const cosv = (d.x * rr.x + d.y * rr.y) / ((Math.hypot(d.x, d.y) || 1) * (Math.hypot(rr.x, rr.y) || 1))
      if (Math.abs(cosv) < 0.01) add({ t: 'tangent', e1: l.id, e2: id })
    }
  }
  return s
}

/** Rechteck aus zwei Ecken (oder um eine Mitte): vier Linien, zwei waagerecht, zwei senkrecht. */
export function addRect(s: Sketch, p1: Vec2, p2: Vec2, center = false, cons = false): { sketch: Sketch; ents: number[]; center?: number } {
  const a = center ? { x: 2 * p1.x - p2.x, y: 2 * p1.y - p2.y } : p1
  const corners = [a, { x: p2.x, y: a.y }, p2, { x: a.x, y: p2.y }]
  const ids: number[] = []
  for (const c of corners) { const r = addPoint(s, c); s = r.sketch; ids.push(r.id) }
  const ents: number[] = []
  for (let i = 0; i < 4; i++) { const r = addEntity(s, { t: 'line', a: ids[i], b: ids[(i + 1) % 4], ...(cons ? { cons } : {}) }); s = r.sketch; ents.push(r.id) }
  for (const [k, t] of [[0, 'horizontal'], [2, 'horizontal'], [1, 'vertical'], [3, 'vertical']] as const) { const r = addConstraint(s, { t, l: ents[k] }); if (r.ok) s = r.sketch }
  let cid: number | undefined
  if (center) {
    // Mittelpunkt als Punkt auf der Diagonale: symmetrisch zu beiden Ecken
    const r = addPoint(s, p1); s = r.sketch; cid = r.id
    const d = addEntity(s, { t: 'line', a: ids[0], b: ids[2], cons: true }); s = d.sketch
    const m = addConstraint(s, { t: 'midpoint', p: cid, l: d.id }); if (m.ok) s = m.sketch
  }
  return { sketch: s, ents, center: cid }
}

/**
 * Ecke abrunden (wie „Abrunden" im CAD): am Punkt p treffen zwei Linien; sie werden gekürzt, dazwischen kommt
 * ein tangentialer Bogen mit Radius r und einer Radiusbemaßung.
 */
export function filletPoint(s: Sketch, p: number, r: number): { sketch: Sketch; ok: boolean; why?: string } {
  const lines = s.entities.filter(e => e.t === 'line' && !e.proj && !e.cons && (e.a === p || e.b === p)) as Extract<SkEntity, { t: 'line' }>[]
  if (lines.length !== 2) return { sketch: s, ok: false, why: 'Zum Abrunden müssen sich an diesem Punkt genau zwei Linien treffen.' }
  if (!(r > 0)) return { sketch: s, ok: false, why: 'Der Radius muss größer als 0 sein.' }
  const P = pt(s, p)
  const other = lines.map(l => pt(s, l.a === p ? l.b : l.a))
  const u = other.map(o => { const d = Math.hypot(o.x - P.x, o.y - P.y); return { x: (o.x - P.x) / d, y: (o.y - P.y) / d, len: d } })
  const th = Math.acos(Math.max(-1, Math.min(1, u[0].x * u[1].x + u[0].y * u[1].y)))
  if (th < 1e-3 || th > Math.PI - 1e-3) return { sketch: s, ok: false, why: 'Die Linien liegen auf einer Geraden.' }
  const t = r / Math.tan(th / 2)
  if (t > Math.min(u[0].len, u[1].len) - 1e-6) return { sketch: s, ok: false, why: `Radius zu groß, höchstens ${String(Math.floor(Math.min(u[0].len, u[1].len) * Math.tan(th / 2) * 100) / 100).replace('.', ',')} mm.` }
  const T = u.map(v => ({ x: P.x + v.x * t, y: P.y + v.y * t }))
  const bis = { x: u[0].x + u[1].x, y: u[0].y + u[1].y }, bl = Math.hypot(bis.x, bis.y), dc = r / Math.sin(th / 2)
  const C = { x: P.x + bis.x / bl * dc, y: P.y + bis.y / bl * dc }
  let sk = s
  const t1 = addPoint(sk, T[0]); sk = t1.sketch
  const t2 = addPoint(sk, T[1]); sk = t2.sketch
  const cc = addPoint(sk, C); sk = cc.sketch
  // Linien auf die Tangentenpunkte umhängen
  sk = { ...sk, entities: sk.entities.map(e => e.id === lines[0].id ? { ...lines[0], ...(lines[0].a === p ? { a: t1.id } : { b: t1.id }) } : e.id === lines[1].id ? { ...lines[1], ...(lines[1].a === p ? { a: t2.id } : { b: t2.id }) } : e) }
  // Bogenrichtung: kurzer Weg von T1 nach T2 in positiver Winkelrichtung
  const ang = (q: Vec2) => Math.atan2(q.y - C.y, q.x - C.x)
  let sw = ang(T[1]) - ang(T[0]); while (sw <= 0) sw += 2 * Math.PI
  const arc = addEntity(sk, sw < Math.PI ? { t: 'arc', c: cc.id, a: t1.id, b: t2.id } : { t: 'arc', c: cc.id, a: t2.id, b: t1.id }); sk = arc.sketch
  for (const l of lines) { const k = addConstraint(sk, { t: 'tangent', e1: l.id, e2: arc.id }); if (k.ok) sk = k.sketch }
  // gedachte Eckspitze (wie in Inventor): der alte Eckpunkt bleibt als Hilfspunkt auf beiden Linien, damit
  // Bemaßungen an der Ecke erhalten bleiben
  for (const l of lines) { const k = addConstraint(sk, { t: 'onCurve', p, e: l.id }); if (k.ok) sk = k.sketch }
  const d = addConstraint(sk, { t: 'radius', e: arc.id, v: r, show: 'r', off: { x: C.x + (P.x - C.x) * 1.6, y: C.y + (P.y - C.y) * 1.6 } }, { asDriven: true })
  if (d.ok) sk = d.sketch
  const fin = solve(sk)
  return { sketch: fin.ok ? fin.sketch : sk, ok: true }
}

// ---------------------------------------------------------------- Skizze → Platine

/** Element als Punktfolge (Bögen in Stücken ≤ 0,15 mm) */
export function entPolyline(s: Sketch, e: SkEntity, chord = 0.15): Vec2[] {
  if (e.t === 'line') { const a = pt(s, e.a), b = pt(s, e.b); return [{ x: a.x, y: a.y }, { x: b.x, y: b.y }] }
  const c = pt(s, e.c), r = radiusOf(s, e)
  const { a0, sw } = e.t === 'arc' ? arcAngles(s, e) : { a0: 0, sw: 2 * Math.PI }
  const n = Math.max(e.t === 'circle' ? 24 : 2, Math.ceil(sw / (15 * Math.PI / 180)), Math.ceil(r * sw / chord))
  const out: Vec2[] = []
  for (let k = 0; k <= n; k++) { const a = a0 + sw * k / n; out.push({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) }) }
  if (e.t === 'arc') { const A = pt(s, e.a), B = pt(s, e.b); out[0] = { x: A.x, y: A.y }; out[n] = { x: B.x, y: B.y } }
  else out.pop()
  return out
}

/** Skizze ohne die Elemente, die als Bohrung, Fläche oder Sperrbereich an der Platine hängen */
export function plainSketch(s: Sketch): Sketch {
  if (!s.features?.length) return s
  const f = new Set(s.features.flatMap(x => x.kind === 'hole' ? [x.ent] : x.ents))
  return { ...s, entities: s.entities.filter(e => !f.has(e.id)) }
}

export interface Profiles { loops: Vec2[][]; open: Vec2[]; why?: string }

/** Geschlossene Konturen aus den (nicht projizierten, keine Konstruktions-) Elementen. */
export function profiles(s: Sketch): Profiles {
  const ents = s.entities.filter(e => !e.proj && !e.cons)
  const loops: Vec2[][] = []
  for (const e of ents) if (e.t === 'circle') loops.push(entPolyline(s, e))
  const chain = ents.filter(e => e.t !== 'circle') as Extract<SkEntity, { t: 'line' | 'arc' }>[]
  const ends = (e: (typeof chain)[number]) => [e.a, e.b]
  const at = new Map<number, number[]>()
  chain.forEach((e, i) => ends(e).forEach(p => at.set(p, [...(at.get(p) ?? []), i])))
  const open: Vec2[] = []
  for (const [p, list] of at) if (list.length !== 2) { const q = pt(s, p); open.push({ x: q.x, y: q.y }) }
  const used = new Set<number>()
  for (let i0 = 0; i0 < chain.length; i0++) {
    if (used.has(i0)) continue
    // Kontur ablaufen
    const poly: Vec2[] = []
    let i = i0, from = chain[i0].a, ok = true
    for (let guard = 0; guard <= chain.length; guard++) {
      used.add(i)
      const e = chain[i]
      let seg = entPolyline(s, e)
      if (from !== e.a) seg = seg.reverse()
      poly.push(...seg.slice(0, -1))
      const to = from === e.a ? e.b : e.a
      if (to === chain[i0].a && i !== i0 || (to === chain[i0].a && chain.length === 1)) break
      const nx = (at.get(to) ?? []).find(k => k !== i)
      if (nx === undefined || at.get(to)!.length !== 2) { ok = false; break }
      if (nx === i0) break
      i = nx; from = to
    }
    if (ok && poly.length >= 3) loops.push(poly)
  }
  return { loops, open, why: open.length ? `Die Skizze ist an ${open.length} ${open.length === 1 ? 'Stelle' : 'Stellen'} nicht geschlossen.` : undefined }
}

/** Zahl der geschlossenen Konturen, die sich selbst kreuzen */
export const crossings = (s: Sketch): number => profiles(s).loops.filter(l => selfCross(l)).length

const area = (p: Vec2[]) => p.reduce((s, q, i) => { const r = p[(i + 1) % p.length]; return s + q.x * r.y - r.x * q.y }, 0) / 2

/** Geschlossene Konturen als Platinenumriss übernehmen: die größte wird der Umriss, alle darin Ausschnitte. */
export function sketchToOutline(b: Board, s: Sketch): { board: Board; ok: boolean; text: string } {
  const pr = profiles(plainSketch(s))
  if (!pr.loops.length) return { board: b, ok: false, text: pr.why ?? 'Die Skizze enthält keine geschlossene Kontur.' }
  const sorted = pr.loops.slice().sort((x, y) => Math.abs(area(y)) - Math.abs(area(x)))
  // Ausschnitte, die sich schneiden oder über den Rand gehen, werden zu dem, was beim Fräsen übrig bleibt – sonst bekäme der Fertiger zwei widersprüchliche Konturen
  const clean = boardOutline(sorted), outer = clean.outline[0] ?? sorted[0], cut = clean.outline.slice(1), stray = clean.other, joined = outer !== sorted[0] || cut.some(l => !sorted.includes(l))
  const bb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (const q of outer) { bb.minX = Math.min(bb.minX, q.x); bb.minY = Math.min(bb.minY, q.y); bb.maxX = Math.max(bb.maxX, q.x); bb.maxY = Math.max(bb.maxY, q.y) }
  const f = (n: number) => String(Math.round(n * 100) / 100).replace('.', ',')
  const text = `Umriss ${f(bb.maxX - bb.minX)} × ${f(bb.maxY - bb.minY)} mm übernommen` + (cut.length ? `, ${cut.length} ${cut.length === 1 ? 'Ausschnitt' : 'Ausschnitte'}` : '') + '.' + (stray ? ` ${stray} Kontur${stray === 1 ? '' : 'en'} außerhalb des Umrisses ignoriert.` : '') + (joined ? ' Ausschnitte, die sich schneiden oder über den Rand ragen, sind zu einer Kontur zusammengefasst.' : '') + (pr.why ? ' ' + pr.why + ' Offene Linien zählen nicht.' : '')
  return { board: { ...b, outline: withPartLoops(b, [outer, ...cut]), bbox: bb, edited: true }, ok: true, text }
}

/** Skizze als Grafik auf eine Lage (Bestückungsdruck, Mechanik): Linien, Bögen, Kreise. Ersetzt frühere Skizzengrafik dieser Lage. */
export function sketchToGraphics(b: Board, s: Sketch, layer: string, w = 0.15): { board: Board; count: number } {
  const g: (Graphic & { sketch?: boolean })[] = []
  for (const e of plainSketch(s).entities) {
    if (e.proj || e.cons) continue
    if (e.t === 'line') { const a = pt(s, e.a), q = pt(s, e.b); g.push({ layer, shape: { t: 'line', a: { x: a.x, y: a.y }, b: { x: q.x, y: q.y }, w }, sketch: true }) }
    else if (e.t === 'circle') { const c = pt(s, e.c); g.push({ layer, shape: { t: 'circle', c: { x: c.x, y: c.y }, r: e.r, w, fill: false }, sketch: true }) }
    else { const pl = entPolyline(s, e); const m = pl[Math.floor(pl.length / 2)]; g.push({ layer, shape: { t: 'arc', a: pl[0], m, b: pl[pl.length - 1], w }, sketch: true }) }
  }
  const keep = b.graphics.filter(x => !((x as { sketch?: boolean }).sketch && x.layer === layer))
  return { board: { ...b, graphics: [...keep, ...g], edited: true }, count: g.length }
}
