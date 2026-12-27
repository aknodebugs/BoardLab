// Zusammenstöße im Verbund: Bauteile gegen Bauteile und Platinen, Platinen gegen Platinen. Gerechnet wird mit Hüllquadern; das findet
// jede echte Berührung zwischen bekannten Körpern, meldet bei schrägen oder hohlen Bauteilen aber auch einmal zu viel.
import { isPin, type Board, type Vec2 } from '../model'
import { connectors } from '../review/mate'
import { classify } from '../packages'
import { boxCorners, partBox } from '../case/derive'
import { measuredBody } from '../modelBody'
import { heightGuessed } from '../partBody'
import { place, type Layout, type System } from './system'

export interface Clash { a: { board: string; ref: string }; b: { board: string; ref: string }; /** Überschneidung in der Höhe, mm */ depth: number; /** ein Körpermaß oder der Platinenabstand ist geschätzt */ guess: boolean; at: { x: number; y: number; z: number } }
export interface ClashReport { list: Clash[]; /** Stecker, deren Pins aufeinander liegen, ohne dass sie verbunden sind */ open: { a: Clash['a']; b: Clash['b'] }[]; /** verglichene Körper und wie viele davon geschätzt sind */ bodies: number; guessed: number; /** mindestens ein Platinenabstand ist ein Richtwert */ gapGuess: boolean; /** Bauteile ohne brauchbare Maße */ skipped: number }

interface Body { board: string; ref: string; /** Ecken in der Ebene */ poly: Vec2[]; box: [number, number, number, number]; z0: number; z1: number; guess: boolean }
const boxOf = (l: Vec2[]): Body['box'] => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const p of l) { a = Math.min(a, p.x); b = Math.min(b, p.y); c = Math.max(c, p.x); d = Math.max(d, p.y) } return [a, b, c, d] }
const cross = (a: Vec2, b: Vec2, c: Vec2) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
const meet = (a: Vec2, b: Vec2, c: Vec2, d: Vec2) => cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0
const inside = (p: Vec2, l: Vec2[]) => { let r = false; for (let i = 0, j = l.length - 1; i < l.length; j = i++) if (l[i].y > p.y !== l[j].y > p.y && p.x < (l[j].x - l[i].x) * (p.y - l[i].y) / (l[j].y - l[i].y) + l[i].x) r = !r; return r }
/** Zwei konvexe Vielecke überschneiden sich um mehr als tol */
function convexHit(a: Vec2[], b: Vec2[], tol: number): boolean {
  for (const l of [a, b]) for (let i = 0; i < l.length; i++) {
    const p = l[i], q = l[(i + 1) % l.length], len = Math.hypot(q.x - p.x, q.y - p.y); if (len < 1e-9) continue
    const nx = (q.y - p.y) / len, ny = (p.x - q.x) / len, pr = (m: Vec2[]) => { let lo = Infinity, hi = -Infinity; for (const v of m) { const d = v.x * nx + v.y * ny; lo = Math.min(lo, d); hi = Math.max(hi, d) } return [lo, hi] }, [a0, a1] = pr(a), [b0, b1] = pr(b)
    if (Math.min(a1, b1) - Math.max(a0, b0) <= tol) return false
  }
  return true
}
/** Vieleck rundum um d nach innen gerückt */
function inset(l: Vec2[], d: number): Vec2[] {
  const area = l.reduce((s, p, i) => { const q = l[(i + 1) % l.length]; return s + p.x * q.y - q.x * p.y }, 0), k = area < 0 ? -d : d
  const m = l.filter((p, i) => { const q = l[(i + 1) % l.length]; return Math.hypot(q.x - p.x, q.y - p.y) > 1e-6 }), n = m.map((p, i) => { const q = m[(i + 1) % m.length], h = Math.hypot(q.x - p.x, q.y - p.y); return { x: (p.y - q.y) / h, y: (q.x - p.x) / h } })
  return m.map((p, i) => { const a = n[(i + m.length - 1) % m.length], b = n[i], c = k / Math.max(0.3, 1 + a.x * b.x + a.y * b.y); return { x: p.x + (a.x + b.x) * c, y: p.y + (a.y + b.y) * c } })
}
/** Vieleck gegen eine Platine mit Ausschnitten; wie überall zählt erst, was um mehr als TOL ineinander reicht */
function boardHit(full: Vec2[], rings: Vec2[][]): boolean {
  const l = inset(full, TOL)
  const solid = (p: Vec2) => inside(p, rings[0]) && !rings.slice(1).some(h => inside(p, h))
  if (l.some(solid) || solid({ x: l.reduce((s, p) => s + p.x, 0) / l.length, y: l.reduce((s, p) => s + p.y, 0) / l.length })) return true
  return rings.some(r => r.some((p, i) => (r === rings[0] && inside(p, l)) || l.some((q, k) => meet(p, r[(i + 1) % r.length], q, l[(k + 1) % l.length]))))
}
const TOL = 0.1

/** Steckverbinder zweier Platinen, die mit allen Pins aufeinander liegen und zueinander zeigen */
function unplugged(s: System, boards: ReadonlyMap<string, Board>, l: Layout): ClashReport['open'] {
  const used = new Set([...s.plugs, ...s.cables ?? []].flatMap(p => [`${p.a.board}|${p.a.ref}`, `${p.b.board}|${p.b.ref}`])), out: ClashReport['open'] = []
  const all = [...l.poses].map(([id, pose]) => { const b = boards.get(id)!; return { id, pose, T: b.thickness, conns: connectors(b).filter(f => !f.dnp && !used.has(`${id}|${f.ref}`)).map(f => ({ f, up: (f.side === 'top') !== pose.flip, pins: f.pads.filter(p => p.num !== '' && isPin(p)).map(p => place(b, pose, p.at)) })) } })
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const [lo, hi] = all[i].pose.z < all[j].pose.z ? [all[i], all[j]] : [all[j], all[i]], room = hi.pose.z - lo.pose.z - lo.T
    if (room <= 0 || room > 30) continue
    for (const x of lo.conns) for (const y of hi.conns) if (x.up && !y.up && x.pins.length > 1 && x.pins.length === y.pins.length && x.pins.every(p => y.pins.some(q => Math.hypot(p.x - q.x, p.y - q.y) < 0.35))) out.push({ a: { board: lo.id, ref: x.f.ref }, b: { board: hi.id, ref: y.f.ref } })
  }
  return out
}

/** boards: möglichst mit am 3D-Modell gemessenen Körpern (withBodies) */
export function findClashes(s: System, boards: ReadonlyMap<string, Board>, l: Layout): ClashReport {
  // Durchgesteckt: Der Stecker sitzt auf der anderen Seite, als er gezeichnet ist
  const other = new Set(s.plugs.flatMap(p => p.through ? [`${p[p.through].board}|${p[p.through].ref}`] : []))
  const parts = new Map<string, Body[]>(), slabs = new Map<string, Body & { rings: Vec2[][] }>(); let skipped = 0
  for (const [id, pose] of l.poses) {
    const b = boards.get(id)!, T = b.thickness, z = (v: number) => pose.flip ? pose.z - v : pose.z + T + v, list: Body[] = []
    for (const f of b.footprints) {
      if (f.dnp) continue
      const pk = classify(f), q = partBox(f, pk, T); if (other.has(`${id}|${f.ref}`)) [q.z0, q.z1] = [-T - q.z1, -T - q.z0]
      if (![q.c.x, q.c.y, q.hl, q.hw, q.z0, q.z1].every(Number.isFinite)) { skipped++; continue }
      if (q.z1 - q.z0 < 0.05 || q.hl < 0.05 || q.hw < 0.05) continue
      const poly = boxCorners(q).map(p => place(b, pose, { x: p.x, y: -p.y })), zz = [z(q.z0), z(q.z1)]
      list.push({ board: id, ref: f.ref, poly, box: boxOf(poly), z0: Math.min(...zz), z1: Math.max(...zz), guess: heightGuessed(f, pk) || pk.from === 'est' && !measuredBody(f) })
    }
    parts.set(id, list)
    const rings = b.outline.filter(r => r.length > 2).map(r => r.map(p => place(b, pose, p))); if (rings.length) slabs.set(id, { board: id, ref: '', poly: rings[0], rings, box: boxOf(rings[0]), z0: pose.z, z1: pose.z + T, guess: false })
  }
  // Der Abstand zweier Platinen ist geschätzt, wenn auf dem Weg zwischen ihnen ein Richtwert steckt
  const rigid = new Map<string, string>(), root = (x: string): string => { const p = rigid.get(x); return p && p !== x ? root(p) : x }
  for (const p of l.plugs) if (p.ok && !p.guess) rigid.set(root(p.plug.a.board), root(p.plug.b.board))
  const tied = new Map<string, string>(), stack = (x: string): string => { const p = tied.get(x); return p && p !== x ? stack(p) : x }
  for (const p of l.plugs) if (p.ok) tied.set(stack(p.plug.a.board), stack(p.plug.b.board))
  const loose = (a: string, b: string) => stack(a) === stack(b) && root(a) !== root(b)
  // Zusammengesteckte Stecker dürfen ineinander und bis an die andere Platine reichen
  const mated = new Set(l.plugs.filter(p => p.ok).flatMap(({ plug: p }) => [`${p.a.board}|${p.a.ref}|${p.b.board}|${p.b.ref}`, `${p.b.board}|${p.b.ref}|${p.a.board}|${p.a.ref}`, `${p.a.board}|${p.a.ref}|${p.b.board}|`, `${p.b.board}|${p.b.ref}|${p.a.board}|`]))
  const open = unplugged(s, boards, l)
  for (const { a, b } of open) for (const [x, y] of [[a, b], [b, a]]) { mated.add(`${x.board}|${x.ref}|${y.board}|${y.ref}`); mated.add(`${x.board}|${x.ref}|${y.board}|`) }
  const list: Clash[] = [], ids = [...l.poses.keys()], near = (a: Body, b: Body) => Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0) > TOL && Math.min(a.box[2], b.box[2]) - Math.max(a.box[0], b.box[0]) > TOL && Math.min(a.box[3], b.box[3]) - Math.max(a.box[1], b.box[1]) > TOL
  const add = (a: Body, b: Body) => list.push({ a: { board: a.board, ref: a.ref }, b: { board: b.board, ref: b.ref }, depth: Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0), guess: a.guess || b.guess || loose(a.board, b.board), at: { x: (Math.max(a.box[0], b.box[0]) + Math.min(a.box[2], b.box[2])) / 2, y: (Math.max(a.box[1], b.box[1]) + Math.min(a.box[3], b.box[3])) / 2, z: (Math.max(a.z0, b.z0) + Math.min(a.z1, b.z1)) / 2 } })
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const A = parts.get(ids[i])!, B = parts.get(ids[j])!, sa = slabs.get(ids[i]), sb = slabs.get(ids[j])
    if (sa && sb && near(sa, sb) && (boardHit(sa.poly, sb.rings) || boardHit(sb.poly, sa.rings))) add(sa, sb)
    for (const p of A) if (sb && near(p, sb) && !mated.has(`${p.board}|${p.ref}|${sb.board}|`) && boardHit(p.poly, sb.rings)) add(p, sb)
    for (const p of B) if (sa && near(p, sa) && !mated.has(`${p.board}|${p.ref}|${sa.board}|`) && boardHit(p.poly, sa.rings)) add(p, sa)
    for (const p of A) for (const q of B) if (near(p, q) && !mated.has(`${p.board}|${p.ref}|${q.board}|${q.ref}`) && convexHit(p.poly, q.poly, TOL)) add(p, q)
  }
  list.sort((a, b) => Number(a.guess) - Number(b.guess) || b.depth - a.depth)
  const all = [...parts.values()].flat()
  return { list, open, bodies: all.length, guessed: all.filter(b => b.guess).length, gapGuess: l.plugs.some(p => p.ok && p.guess), skipped }
}
