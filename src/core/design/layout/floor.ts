// Grundriss: die Einheiten (cells.ts) auf der Platine verteilen – simuliertes Abkühlen mit festen Startwerten, also
// wiederholbar. Bewertet werden gewichtete Leitungswege, Überkreuzungen, Leitungen unter fremden Bausteinen, Abstände samt
// Gassen zum Verlegen, Zonen (Schaltregler weg von Antenne und Analogteil) und gemeinsame Achsen. Stecker sitzen bündig an
// der Kante und zeigen nach außen, das Funkmodul mit der Antenne an der Oberkante. Die Gewichte sind an w01–w12 und
// handgebauten Platinen eingestellte Richtwerte (geschätzt), keine Norm.
import type { Vec2 } from '../../model'
import { pointInPoly } from '../../geom'
import type { Side } from '../place'
import type { Box, Rot } from './geo'
import { tips } from './keep'

/** Eine Einheit in vier Drehungen (Koordinaten relativ zu ihrem Ursprung) */
export interface UnitG {
  rects: Box[]; /** Bestückungsseite je Rechteck (1 oben, 2 unten, 3 beide) */ mask: number[]; wings: Box[]; u: Box
  pads: { net: number; x: number; y: number }[]
  /** Körper, unter denen keine fremden Leitungen laufen sollen */
  bodies: Box[]
}
export interface Unit {
  id: string; g: UnitG[]
  /** Einheit gehört an die Kante; front = Seite, die in Drehung 0 nach außen zeigt */
  edge?: { front: Side; sides: Side[]; /** Abstand des Platzbedarfs zur Kante */ inset: number }
  /** steht fest (Loch, vom Nutzer gesetztes Teil): Lage in Platinenkoordinaten */
  fixed?: { x: number; y: number; k: Rot }
  /** Zahl der nach außen führenden Netze – bestimmt die Breite der Gasse ringsum */
  exits: number
  /** Loch eines vorgegebenen Rahmens: darf im Antennenfeld sitzen, dort ist oft kein anderer Platz. Andere Löcher haben eine Sperrzone für Bauteile, der das Modul ausweichen muss */ hole?: boolean
  noisy?: boolean; quiet?: boolean; radio?: boolean
  /** Längsregler oder Leistungstransistor mit Kühlfahne: braucht ringsum Kupfer, also nicht in Ecke und an Kante */ warm?: boolean
  /** Motoranschluss: gehört an eine Ecke bzw. einen Arm der Platine */ arm?: boolean
}
export interface Area { x0: number; y0: number; x1: number; y1: number; /** nicht rechteckiger Umriss oder Ausschnitte */ loops?: Vec2[][] }
export interface FloorOptions { gap: number; margin: number; steps: number; seed: number; netW: number[]; /** Luft auf einer größeren Platine, 0 = knapp: mehr Abstand, Bauteile mittig verteilt */ loose?: number; /** Zug des Schwerpunkts zur Platinenmitte, ohne die Abstände zu vergrößern */ even?: number; stop?: () => boolean; start?: State[]; /** zum Schluss hereinholen, was über die Platine ragt */ inside?: boolean }
export interface State { x: number; y: number; k: Rot; side?: Side; /** wie weit die Kante vor einem Stecker vor- und zurückspringt (setzt seat); gehört zur Lage, damit ein verworfener Versuch sie nicht verfälscht */ step?: number }
export interface FloorResult { st: State[]; cost: number; /** Überdeckung und Überstand (0 = sauber) */ bad: number; wire: number; cross: number; /** Rechenaufwand (geprüfte Netze und Nachbarn), unabhängig von der Uhr */ work: number }

const SIDES: Side[] = ['bottom', 'right', 'top', 'left']
/** Drehung, mit der die Seite front nach s zeigt (rotate dreht +y → +x → −y → −x) */
export const turnTo = (front: Side, s: Side): Rot => ((SIDES.indexOf(s) - SIDES.indexOf(front) + 4) % 4) as Rot
const rng = (s: number) => () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
const centroid = (p: Vec2[]): Vec2 => { let a = 0, x = 0, y = 0; p.forEach((q, i) => { const n = p[(i + 1) % p.length], c = q.x * n.y - n.x * q.y; a += c; x += (q.x + n.x) * c; y += (q.y + n.y) * c }); return a ? { x: x / (3 * a), y: y / (3 * a) } : p[0] }
interface Seg { ax: number; ay: number; bx: number; by: number; ua: number; ub: number; l: number }
const W_CROSS = 5, W_UNDER = 0.8, GRID = 0.25

export function floorplan(units: Unit[], area: Area, o: FloorOptions): FloorResult {
  const rnd = rng(o.seed * 7919 + 17), N = units.length, nets = o.netW.length
  const W = area.x1 - area.x0, H = area.y1 - area.y0
  const st: State[] = units.map(() => ({ x: 0, y: 0, k: 0 as Rot }))
  const snap = (v: number) => Math.round(v / GRID) * GRID
  const free = units.map((_, i) => i).filter(i => !units[i].fixed)
  const poly = area.loops?.[0]?.length ? area.loops : undefined

  // ── Freier Umriss: Kantenlage entlang einer Seite und Überstand über den Umriss ──
  /** äußerste Lage der Kante auf Seite s zwischen a0 und a1 (die am weitesten innen liegende Stelle, damit nichts übersteht) */
  let uneven = 0
  // Kantenlage je Seite im Raster von 0,1 mm vorab: Der Umriss (oft viele hundert Punkte) wird sonst bei jedem Schritt abgelaufen
  const ES = 0.1, edgeOf = new Map<Side, Float64Array>()
  if (poly) for (const s of SIDES) {
    const vert = s === 'left' || s === 'right', low = s === 'left' || s === 'top', L = poly[0], from = vert ? area.y0 : area.x0, n = Math.ceil((vert ? H : W) / ES) + 1, t = new Float64Array(n).fill(low ? Infinity : -Infinity)
    for (let k = 0; k < L.length; k++) {
      const p = L[k], q = L[(k + 1) % L.length], pa = vert ? p.y : p.x, qa = vert ? q.y : q.x, pb = vert ? p.x : p.y, qb = vert ? q.x : q.y
      if (pa === qa) continue
      for (let i = Math.max(0, Math.ceil((Math.min(pa, qa) - from) / ES)); i < n && from + i * ES <= Math.max(pa, qa); i++) { const v = pb + (from + i * ES - pa) / (qa - pa) * (qb - pb); t[i] = low ? Math.min(t[i], v) : Math.max(t[i], v) }
    }
    const mid = vert ? (area.x0 + area.x1) / 2 : (area.y0 + area.y1) / 2
    for (let i = 0; i < n; i++) if (!Number.isFinite(t[i])) t[i] = i && Number.isFinite(t[i - 1]) && i === n - 1 ? t[i - 1] : mid
    edgeOf.set(s, t)
  }
  const edgeAt = (s: Side, a0: number, a1: number): number => {
    uneven = 0
    if (!poly) return s === 'left' ? area.x0 : s === 'right' ? area.x1 : s === 'top' ? area.y0 : area.y1
    const vert = s === 'left' || s === 'right', low = s === 'left' || s === 'top'
    const tab = edgeOf.get(s)!, from = vert ? area.y0 : area.x0
    let out = low ? -Infinity : Infinity, far = low ? Infinity : -Infinity
    for (let i = 0; i <= 8; i++) {
      const hit = tab[Math.max(0, Math.min(tab.length - 1, Math.round((a0 + (a1 - a0) * i / 8 - from) / ES)))]
      out = low ? Math.max(out, hit) : Math.min(out, hit); far = low ? Math.min(far, hit) : Math.max(far, hit)
    }
    uneven = Math.abs(out - far)
    return out
  }
  // Abstand zum Rand als Raster (nur bei freiem Umriss): negativ = außerhalb
  const cs = 0.5, nx = Math.ceil(W / cs) + 1, ny = Math.ceil(H / cs) + 1
  const sdf = poly ? new Float32Array(nx * ny) : undefined
  if (sdf && poly) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = area.x0 + i * cs, y = area.y0 + j * cs
    let d = Infinity
    for (const L of poly) for (let k = 0; k < L.length; k++) {
      const a = L[k], b = L[(k + 1) % L.length], dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)))
      d = Math.min(d, Math.hypot(x - a.x - t * dx, y - a.y - t * dy))
    }
    const inside = pointInPoly(x, y, poly[0]) && !poly.slice(1).some(h => pointInPoly(x, y, h))
    sdf[j * nx + i] = inside ? d : -d
  }
  const depth = (x: number, y: number): number => {
    const u = (x - area.x0) / cs, v = (y - area.y0) / cs, i = Math.floor(u), j = Math.floor(v)
    if (i < 0 || j < 0 || i >= nx - 1 || j >= ny - 1) return Math.min(x - area.x0, area.x1 - x, y - area.y0, area.y1 - y, -0.01)
    const a = u - i, b = v - j, s = sdf!
    return (s[j * nx + i] * (1 - a) + s[j * nx + i + 1] * a) * (1 - b) + (s[(j + 1) * nx + i] * (1 - a) + s[(j + 1) * nx + i + 1] * a) * b
  }
  const outside = (b: Box, m: number): number => {
    let s = Math.max(0, area.x0 + m - b[0]) + Math.max(0, b[2] - area.x1 + m) + Math.max(0, area.y0 + m - b[1]) + Math.max(0, b[3] - area.y1 + m)
    if (sdf) {
      const mx = Math.max(1, Math.ceil((b[2] - b[0]) / 2)), my = Math.max(1, Math.ceil((b[3] - b[1]) / 2))
      let w = 0
      for (let i = 0; i <= mx; i++) for (let j = 0; j <= my; j++) w = Math.max(w, m - 0.02 - depth(b[0] + (b[2] - b[0]) * i / mx, b[1] + (b[3] - b[1]) * j / my))
      s += w
    }
    return s
  }

  // ── Kanteneinheiten: Lage quer zur Kante folgt aus der Seite ──
  const seat = (i: number) => {
    const e = units[i].edge, s = st[i]
    if (!e || !s.side) return
    s.k = turnTo(e.front, s.side)
    const u = units[i].g[s.k].u, vert = s.side === 'left' || s.side === 'right'
    if (vert) s.y = Math.max(area.y0 + o.margin - u[1], Math.min(area.y1 - o.margin - u[3], s.y)); else s.x = Math.max(area.x0 + o.margin - u[0], Math.min(area.x1 - o.margin - u[2], s.x))
    const a = vert ? edgeAt(s.side, s.y + u[1], s.y + u[3]) : edgeAt(s.side, s.x + u[0], s.x + u[2])
    s.step = uneven
    if (s.side === 'left') s.x = a + e.inset - u[0]; else if (s.side === 'right') s.x = a - e.inset - u[2]
    else if (s.side === 'top') s.y = a + e.inset - u[1]; else s.y = a - e.inset - u[3]
  }

  // ── Kosten ──
  // Überdeckung und Überstand kosten anfangs wenig (Teile dürfen aneinander vorbei), ab der Hälfte den vollen Satz
  let W_BAD = 160
  const loose = o.loose ?? 0, gap = o.gap * (1 + loose)
  const halo = units.map(u => u.fixed ? 0 : Math.min(2.2, 0.35 + 0.16 * u.exits) * (1 + 1.5 * loose))
  // Kleine Helfer stehen außerhalb: Sie laufen millionenfach, eine Funktion je Aufruf zu bilden kostet mehr als die Rechnung
  // (0,1 mm Luft: das Sperrfeld eines Lochs ist ein Vieleck und ragt sonst um einen Rundungsrest ins Antennenfeld)
  const wing = (ws: Box[], rs: Box[], x: number, y: number): number => { let s = 0; for (const p of ws) for (const q of rs) { const w = 0.1 + Math.min(p[2], q[2] + x) - Math.max(p[0], q[0] + x), v = 0.1 + Math.min(p[3], q[3] + y) - Math.max(p[1], q[1] + y); if (w > 1e-3 && v > 1e-3) s += W_BAD * (0.5 + Math.min(w, v)) } return s }
  const pairBad = (i: number, j: number): number => {
    if (units[i].fixed && units[j].fixed) return 0   // beide stehen fest: nicht Sache der Anordnung
    const a = units[i].g[st[i].k], b = units[j].g[st[j].k], dx = st[j].x - st[i].x, dy = st[j].y - st[i].y
    const h = Math.min(3 + 3 * loose, (halo[i] + halo[j]) * 0.8), g = gap, R = Math.max(g, h)
    if (!a.wings.length && !b.wings.length && (a.u[0] > b.u[2] + dx + R || a.u[2] < b.u[0] + dx - R || a.u[1] > b.u[3] + dy + R || a.u[3] < b.u[1] + dy - R)) return 0
    let s = 0
    for (let ia = 0; ia < a.rects.length; ia++) for (let ib = 0; ib < b.rects.length; ib++) {
      if (!(a.mask[ia] & b.mask[ib])) continue
      const p = a.rects[ia], q = b.rects[ib]
      const w = Math.min(p[2], q[2] + dx) - Math.max(p[0], q[0] + dx), v = Math.min(p[3], q[3] + dy) - Math.max(p[1], q[1] + dy)
      if (w + g > 1e-3 && v + g > 1e-3) s += W_BAD * (0.5 + Math.min(w, v) + g)
      // Gasse: weicher Abstand, je länger die Nachbarschaft, desto mehr Platz
      else if (w + h > 0 && v + h > 0) s += 0.35 * (Math.min(w, v) + h) * Math.min(6, 1 + Math.max(0, Math.max(w, v)))
    }
    if (a.wings.length && !units[j].hole) s += wing(a.wings, b.rects, dx, dy)
    if (b.wings.length && !units[i].hole) s += wing(b.wings, a.rects, -dx, -dy)
    return s
  }
  const box = (k: number): Box => { const u = units[k].g[st[k].k].u; return [u[0] + st[k].x, u[1] + st[k].y, u[2] + st[k].x, u[3] + st[k].y] }
  const dist = (a: Box, b: Box) => Math.hypot(Math.max(0, a[0] - b[2], b[0] - a[2]), Math.max(0, a[1] - b[3], b[1] - a[3]))
  const near = (i: number, j: number): number => {
    const A = units[i], B = units[j]
    let s = 0
    if ((A.noisy && B.quiet) || (A.quiet && B.noisy)) s += 1.5 * Math.max(0, 12 - dist(box(i), box(j)))
    if ((A.noisy && B.radio) || (A.radio && B.noisy)) {
      // Abstand zum Antennenende des Moduls (an der Kante, zu der es zeigt)
      const r = A.radio ? i : j, n = A.radio ? j : i, rb = box(r), at = st[r].side ?? 'top', t: Box = at === 'left' ? [rb[0], rb[1], rb[0] + 6, rb[3]] : at === 'right' ? [rb[2] - 6, rb[1], rb[2], rb[3]] : at === 'bottom' ? [rb[0], rb[3] - 6, rb[2], rb[3]] : [rb[0], rb[1], rb[2], rb[1] + 6]
      s += 1.2 * Math.max(0, 10 - dist(t, box(n)))
    }
    return s
  }
  const own = (i: number): number => {
    const g = units[i].g[st[i].k], x = st[i].x, y = st[i].y, e = units[i].edge
    if (units[i].fixed) return 0
    let s = 0
    // schräge oder runde Kante: der Stecker sitzt zurück; springt sie um mehr als 5 mm, käme kein Kabel mehr heran. Schon über 1 mm (Richtwert) stößt der Griff des Kabels an: lieber eine geradere Stelle
    if (e && poly) { const d = st[i].step ?? 0; s += d > 5 && e.inset === 0 ? W_BAD * (0.5 + d / 5) : 1.5 * d + (e.inset === 0 && !units[i].radio ? 8 * Math.max(0, d - 1) : 0) }
    if (units[i].warm && !e) s += 3 * (Math.max(0, 7 - (g.u[0] + x - area.x0)) + Math.max(0, 7 - (area.x1 - g.u[2] - x)) + Math.max(0, 7 - (g.u[1] + y - area.y0)) + Math.max(0, 7 - (area.y1 - g.u[3] - y)))
    for (const r of g.rects) {
      const b: Box = [r[0] + x, r[1] + y, r[2] + x, r[3] + y]
      const v = outside(b, e ? Math.min(0, e.inset) : o.margin)
      if (v > 1e-3) s += W_BAD * (0.5 + v)
    }
    return s
  }
  const midOf = (k: number, ax: 0 | 1): number => { const u = units[k].g[st[k].k].u; return ax ? st[k].y + (u[1] + u[3]) / 2 : st[k].x + (u[0] + u[2]) / 2 }
  const align = (i: number): number => {
    if (units[i].edge?.sides.length === 1 || units[i].fixed) return 0
    const x = midOf(i, 0), y = midOf(i, 1)
    let s = 0
    for (let j = 0; j < N; j++) if (j !== i) { const a = midOf(j, 0), b = midOf(j, 1); if (Math.abs(a - x) + Math.abs(b - y) < 30 && (Math.abs(a - x) < 0.02 || Math.abs(b - y) < 0.02)) { s = -1.2; break } }
    return s
  }

  // Auf einer großen Platine sollen die Bauteile nicht in einer Ecke kleben
  const mass = units.map(u => u.g[0].rects.reduce((s, r) => s + (r[2] - r[0]) * (r[3] - r[1]), 0)), sum = mass.reduce((a, b) => a + b, 0) || 1
  const mid = poly ? centroid(poly[0]) : { x: (area.x0 + area.x1) / 2, y: (area.y0 + area.y1) / 2 }
  // Motoranschlüsse an ihre Ecke: Jede Ecke zieht den nächstgelegenen Anschluss an, so verteilen sie sich von selbst
  const arms = units.map((_, i) => i).filter(i => units[i].arm), ends = arms.length === 4 ? tips(poly ? poly[0] : [{ x: area.x0, y: area.y0 }, { x: area.x1, y: area.y0 }, { x: area.x1, y: area.y1 }, { x: area.x0, y: area.y1 }]) : []
  const spread = (): number => {
    let s = 0
    for (const e of ends) { let m = Infinity; for (const i of arms) m = Math.min(m, Math.hypot(midOf(i, 0) - e.x, midOf(i, 1) - e.y)); s += m }
    return 14 * s
  }
  const balance = (): number => {
    const pull = Math.max(loose, o.even ?? 0)
    if (!pull) return ends.length ? spread() : 0
    let x = 0, y = 0
    for (let i = 0; i < N; i++) { const u = units[i].g[st[i].k].u; x += mass[i] * (st[i].x + (u[0] + u[2]) / 2); y += mass[i] * (st[i].y + (u[1] + u[3]) / 2) }
    return (ends.length ? spread() : 0) + 14 * pull * Math.hypot(x / sum - mid.x, y / sum - mid.y)
  }

  // ── Luftlinien je Netz (kleinster Spannbaum über die Anschlüsse der Einheiten) ──
  const netUnits: number[][] = Array.from({ length: nets }, () => [])
  units.forEach((u, i) => { for (const n of new Set(u.g[0].pads.map(p => p.net))) if (o.netW[n] > 0) netUnits[n].push(i) })
  const live = netUnits.map((l, n) => l.length > 1 ? n : -1).filter(n => n > 0)
  const unitNets = units.map((_, i) => live.filter(n => netUnits[n].includes(i)))
  const segs: Seg[][] = Array.from({ length: nets }, () => [])
  const px: number[] = [], py: number[] = [], pu: number[] = [], pd: number[] = [], pp: number[] = [], pi: boolean[] = []
  const tree = (n: number): Seg[] => {
    let c = 0
    for (const i of netUnits[n]) { const s = st[i]; for (const p of units[i].g[s.k].pads) if (p.net === n) { px[c] = p.x + s.x; py[c] = p.y + s.y; pu[c] = i; pd[c] = Infinity; pi[c] = false; c++ } }
    const out: Seg[] = []
    pi[0] = true
    for (let i = 1; i < c; i++) { pd[i] = pu[i] === pu[0] ? 0 : Math.abs(px[i] - px[0]) + Math.abs(py[i] - py[0]); pp[i] = 0 }
    for (let k = 1; k < c; k++) {
      let m = -1
      for (let i = 0; i < c; i++) if (!pi[i] && (m < 0 || pd[i] < pd[m])) m = i
      pi[m] = true
      const q = pp[m]
      if (pu[m] !== pu[q]) { const dx = Math.abs(px[m] - px[q]), dy = Math.abs(py[m] - py[q]), lo = Math.min(dx, dy); out.push({ ax: px[q], ay: py[q], bx: px[m], by: py[m], ua: pu[q], ub: pu[m], l: Math.max(dx, dy) + 0.414 * lo + (lo > 0.02 && Math.abs(dx - dy) > 0.02 ? 0.4 : 0) }) }
      for (let i = 0; i < c; i++) if (!pi[i]) { const v = pu[i] === pu[m] ? 0 : Math.abs(px[i] - px[m]) + Math.abs(py[i] - py[m]); if (v < pd[i]) { pd[i] = v; pp[i] = m } }
    }
    return out
  }
  const turnOf = (e: Seg, x: number, y: number) => (e.bx - e.ax) * (y - e.ay) - (e.by - e.ay) * (x - e.ax)
  const cr = (p: Seg, q: Seg): boolean => {
    if (Math.max(p.ax, p.bx) < Math.min(q.ax, q.bx) || Math.max(q.ax, q.bx) < Math.min(p.ax, p.bx) || Math.max(p.ay, p.by) < Math.min(q.ay, q.by) || Math.max(q.ay, q.by) < Math.min(p.ay, p.by)) return false
    return turnOf(p, q.ax, q.ay) * turnOf(p, q.bx, q.by) < 0 && turnOf(q, p.ax, p.ay) * turnOf(q, p.bx, p.by) < 0
  }
  let t0 = 0, t1 = 1
  const clip = (p: number, q: number) => { if (Math.abs(p) < 1e-12) { if (q < 0) t1 = -1; return } const r = q / p; if (p < 0) { if (r > t0) t0 = r } else if (r < t1) t1 = r }
  /** Länge der Strecke innerhalb eines Rechtecks */
  const inBox = (e: Seg, b0: number, b1: number, b2: number, b3: number): number => {
    if (Math.max(e.ax, e.bx) < b0 || Math.min(e.ax, e.bx) > b2 || Math.max(e.ay, e.by) < b1 || Math.min(e.ay, e.by) > b3) return 0
    t0 = 0; t1 = 1
    const dx = e.bx - e.ax, dy = e.by - e.ay
    clip(-dx, e.ax - b0); clip(dx, b2 - e.ax); clip(-dy, e.ay - b1); clip(dy, b3 - e.ay)
    return t1 > t0 ? (t1 - t0) * Math.hypot(dx, dy) : 0
  }
  const under = (e: Seg, w: number): number => {
    let s = 0
    for (let i = 0; i < N; i++) for (const b of units[i].g[st[i].k].bodies) {
      const v = inBox(e, b[0] + st[i].x, b[1] + st[i].y, b[2] + st[i].x, b[3] + st[i].y) - (i === e.ua || i === e.ub ? 1.2 : 0.2)
      if (v > 0) s += v
    }
    return s * W_UNDER * Math.min(1.5, w)
  }
  /** nur die Körper einer Einheit (fremde Leitungen unter dem bewegten Baustein) */
  const under1 = (e: Seg, i: number, w: number): number => {
    let s = 0
    for (const b of units[i].g[st[i].k].bodies) { const v = inBox(e, b[0] + st[i].x, b[1] + st[i].y, b[2] + st[i].x, b[3] + st[i].y) - (i === e.ua || i === e.ub ? 1.2 : 0.2); if (v > 0) s += v }
    return s * W_UNDER * Math.min(1.5, w)
  }
  const wCross = (n: number, m: number) => W_CROSS * Math.min(1, Math.min(o.netW[n], o.netW[m]))
  const netCost = (n: number, es: Seg[]) => { let s = 0; for (const e of es) s += e.l; return s * o.netW[n] }
  const mark = new Uint8Array(nets)
  const crossOf = (ns: number[], get: (n: number) => Seg[]): number => {
    let c = 0
    for (const n of ns) mark[n] = 1
    for (const n of ns) { const a = get(n); if (a.length) for (const m of live) { if (m === n || (mark[m] && m < n)) continue; const b = segs[m] === undefined ? [] : mark[m] ? get(m) : segs[m]; for (const p of a) for (const q of b) if (cr(p, q)) c += wCross(n, m) } }
    for (const n of ns) mark[n] = 0
    return c
  }
  /** Kosten, die sich ändern, wenn die Einheiten is bewegt werden */
  const localGeo = (is: number[]): number => {
    let s = balance()
    for (const i of is) { s += own(i) + align(i); for (let j = 0; j < N; j++) if (j !== i && !(is.includes(j) && j < i)) s += pairBad(i, j) + near(i, j) }
    return s
  }

  // ── Startlage ──
  const cx = (area.x0 + area.x1) / 2, cy = (area.y0 + area.y1) / 2
  units.forEach((u, i) => {
    const s = st[i], old = o.start?.[i]
    if (u.fixed) { s.x = u.fixed.x; s.y = u.fixed.y; s.k = u.fixed.k; return }
    if (old) { s.x = old.x; s.y = old.y; s.k = old.k; s.side = old.side }
    else {
      s.x = snap(area.x0 + W * (0.2 + 0.6 * rnd())); s.y = snap(area.y0 + H * (0.2 + 0.6 * rnd())); s.k = Math.floor(rnd() * 4) as Rot
      if (u.edge) s.side = u.edge.sides[Math.floor(rnd() * u.edge.sides.length)]
      if (u.radio) s.x = snap(cx)
    }
    seat(i)
  })
  for (const n of live) segs[n] = tree(n)
  const geoAll = () => { let s = balance(); for (let i = 0; i < N; i++) { s += own(i) + align(i); for (let j = i + 1; j < N; j++) s += pairBad(i, j) + near(i, j) } return s }
  const total = () => { let s = geoAll(); for (const n of live) { s += netCost(n, segs[n]); for (const e of segs[n]) s += under(e, o.netW[n]) } return s + crossOf(live, n => segs[n]) }
  const badness = () => { let s = 0; for (let i = 0; i < N; i++) { s += own(i); for (let j = i + 1; j < N; j++) { const v = pairBad(i, j); if (v >= W_BAD * 0.4) s += v } } return s < W_BAD * 0.4 ? 0 : s }
  if (!free.length) { const c = total(); return { st, cost: c, bad: badness(), wire: 0, cross: 0, work: 0 } }

  // ── Abkühlen ──
  let work = 0
  let best = Infinity, keep = st.map(s => ({ ...s })), T0 = o.start ? 12 : 60
  const T1 = 0.25, tmp = new Map<number, Seg[]>()
  const span = Math.max(W, H)
  for (let it = 0; it < o.steps; it++) {
    if ((it & 1023) === 0 && o.stop?.()) break
    const f = it / o.steps
    if ((it & 255) === 0) W_BAD = 30 + 130 * Math.min(1, f * 2)
    const T = T0 * Math.pow(T1 / T0, f), R = Math.max(1, span * 0.6 * Math.pow(0.03, f))
    const i = free[Math.floor(rnd() * free.length)], u = units[i], s = st[i], u01 = rnd()
    let is = [i]
    const o1 = { ...s }; let j2 = -1, o2: State | null = null
    if (u01 < 0.08 && free.length > 2) {
      // zwei Einheiten tauschen
      j2 = free[Math.floor(rnd() * free.length)]
      if (j2 === i || !!units[j2].edge !== !!u.edge) continue
      const t = st[j2]; o2 = { ...t }
      if (u.edge && !(u.edge.sides.includes(t.side!) && units[j2].edge!.sides.includes(s.side!))) continue
      s.x = o2.x; s.y = o2.y; t.x = o1.x; t.y = o1.y
      if (u.edge) { s.side = o2.side; t.side = o1.side }
      is = [i, j2]; seat(j2)
    } else if (u.edge && u01 < 0.2 && u.edge.sides.length > 1) {
      s.side = u.edge.sides[Math.floor(rnd() * u.edge.sides.length)]
      s.x = snap(area.x0 + rnd() * W); s.y = snap(area.y0 + rnd() * H)
    } else if (!u.edge && u01 < 0.24) {
      // um die eigene Mitte drehen
      const a = u.g[s.k].u, k = ((s.k + 1 + Math.floor(rnd() * 3)) % 4) as Rot, b = u.g[k].u
      s.x = snap(s.x + (a[0] + a[2] - b[0] - b[2]) / 2); s.y = snap(s.y + (a[1] + a[3] - b[1] - b[3]) / 2); s.k = k
    } else if (u01 < 0.38 && unitNets[i].length) {
      // einen Anschluss gerade vor sein Gegenüber stellen
      const n = unitNets[i][Math.floor(rnd() * unitNets[i].length)], es = segs[n].filter(e => e.ua === i || e.ub === i)
      if (!es.length) continue
      const e = es[Math.floor(rnd() * es.length)], a = e.ua === i, dx = a ? e.bx - e.ax : e.ax - e.bx, dy = a ? e.by - e.ay : e.ay - e.by
      if (Math.abs(dx) < Math.abs(dy)) s.x += dx; else s.y += dy
    } else if (u01 < 0.45 && N > 1) {
      // Mitten ausrichten
      const j = Math.floor(rnd() * N); if (j === i) continue
      const a = u.g[s.k].u, b = units[j].g[st[j].k].u
      if (rnd() < 0.5) s.x = st[j].x + (b[0] + b[2] - a[0] - a[2]) / 2; else s.y = st[j].y + (b[1] + b[3] - a[1] - a[3]) / 2
    } else { s.x = snap(s.x + (rnd() - 0.5) * 2 * R); s.y = snap(s.y + (rnd() - 0.5) * 2 * R) }
    seat(i)
    const ns = j2 < 0 ? unitNets[i] : [...new Set([...unitNets[i], ...unitNets[j2]])]
    // Erst die Geometrie der neuen Lage, dann die alten Kosten: Ist schon die Geometrie teurer als alles Alte samt
    // Zufallsschwelle, spart das den Rest (die Entscheidung bleibt dieselbe, Leitungskosten sind nie negativ)
    work += N * is.length
    const geoNew = localGeo(is), n1 = { ...s }, n2 = j2 >= 0 ? { ...st[j2] } : null
    const back = () => { Object.assign(s, o1, { side: o1.side }); if (j2 >= 0) Object.assign(st[j2], o2!) }
    back()
    const body = u.g[0].bodies.length > 0
    const foreign = (skip: number[]) => { let c = 0; if (!body) return 0; for (const n of skip) mark[n] = 1; for (const m of live) if (!mark[m]) for (const e of segs[m]) c += under1(e, i, o.netW[m]); for (const n of skip) mark[n] = 0; return c }
    let cOld = localGeo(is) + foreign(ns)
    for (const n of ns) { cOld += netCost(n, segs[n]); for (const e of segs[n]) cOld += under(e, o.netW[n]) }
    const limit = cOld - T * Math.log(Math.max(1e-12, rnd()))
    // Kreuzungen der alten Lage nur rechnen, wenn es darauf ankommt
    const xOld = crossOf(ns, n => segs[n]), max = limit + xOld
    if (geoNew >= max) continue
    Object.assign(s, n1); if (j2 >= 0) Object.assign(st[j2], n2!)
    work += live.length * ns.length
    tmp.clear()
    let cNew = geoNew + foreign(ns)
    for (const n of ns) { const t = tree(n); tmp.set(n, t); cNew += netCost(n, t); for (const e of t) cNew += under(e, o.netW[n]) }
    if (cNew < max) cNew += crossOf(ns, n => tmp.get(n)!)
    if (cNew <= max) { for (const [n, e] of tmp) segs[n] = e } else back()
    if (f > 0.5 && it % 200 === 199) { const c = total(); if (c < best - 1e-6) { best = c; keep = st.map(q => ({ ...q })) } }
  }
  W_BAD = 160
  const last = total(); if (last < best) { best = last; keep = st.map(q => ({ ...q })) }
  keep.forEach((q, i) => Object.assign(st[i], q))
  // Reicht der Platz nicht, liegt lieber etwas übereinander (das meldet die Anordnung) als neben der Platine: Was noch übersteht,
  // rückt an die Stelle ohne Überstand, die am wenigsten verdeckt; ein Stecker bleibt dabei bündig an einer seiner Kanten
  const over = (i: number) => { const u = units[i], g = u.g[st[i].k]; let s = 0; for (const r of g.rects) s += Math.max(0, outside([r[0] + st[i].x, r[1] + st[i].y, r[2] + st[i].x, r[3] + st[i].y], u.edge ? Math.min(0, u.edge.inset) : 0) - 0.005); return s }
  let shifted = false
  if (o.inside) for (const i of free) {
    if (!over(i)) continue
    const s = st[i], u = units[i], at = { ...s }, clash = () => { let c = 0; for (let j = 0; j < N; j++) if (j !== i) c += pairBad(i, j); return c }
    let fit = { over: over(i), cost: Infinity, st: { ...s } }
    const look = () => { const v = over(i); if (v > fit.over + 1e-9) return; const c = clash() + own(i) + 0.5 * Math.hypot(s.x - at.x, s.y - at.y); if (v < fit.over - 1e-9 || c < fit.cost) fit = { over: v, cost: c, st: { ...s } } }
    if (u.edge) for (const side of u.edge.sides) { const vert = side === 'left' || side === 'right', from = vert ? area.y0 : area.x0; for (let k = 0; k <= (vert ? H : W); k += 0.5) { Object.assign(s, { side, x: vert ? cx : from + k, y: vert ? from + k : cy }); seat(i); look() } }
    else for (const k of [0, 1, 2, 3] as Rot[]) { const g = u.g[k].u; for (let x = area.x0 - g[0]; x <= area.x1 - g[2] + 1e-6; x += 1) for (let y = area.y0 - g[1]; y <= area.y1 - g[3] + 1e-6; y += 1) { Object.assign(s, { x, y, k }); look() } }
    Object.assign(s, fit.st); shifted = true
  }
  for (const n of live) segs[n] = tree(n)
  if (shifted) { best = total(); keep = st.map(q => ({ ...q })) }
  let wire = 0, cross = 0
  for (const n of live) for (const e of segs[n]) wire += e.l
  for (let a = 0; a < live.length; a++) for (let b = a + 1; b < live.length; b++) for (const p of segs[live[a]]) for (const q of segs[live[b]]) if (cr(p, q)) cross++
  return { st: keep, cost: best, bad: badness(), wire, cross, work }
}
