// Passform des Gehäuses: Grundriss, Deckelsäulen neben den Ecken, Steckertaschen, Auflagen für Platinen ohne Bohrungen und
// Befestigungslöcher, die nicht als solche benannt sind. Rein rechnend, Gehäuse-Lage wie in derive.ts.
import type { Board, Footprint, Vec2 } from '../model'
import { classify } from '../packages'
import { bodySpan } from '../partBody'
import { add, distToLoop, padOutline, pointInPoly, polyArea, rotate } from '../geom'
import { boxCorners, distToBox, type Derived, type Opening, type PartBox } from './derive'
import type { CaseFace } from './types'

/** Schrift neben einer Öffnung; ok = false: kein freier Platz, why nennt den Grund */
export interface OpeningMark { text: string; face: CaseFace; u: number; v: number; size: number; rot: number; ok: boolean; why?: string }
declare module './derive' {
  interface Opening {
    /** Seitenöffnung: So weit sitzt die Steckfläche hinter der Außenwand (mm) */
    recess?: number
    /** kurze Stecker (USB-C, Micro-USB): Abstand, der zwischen Buchse und Gehäuse des Gegensteckers bleibt (mm) */
    gap?: number
    /** Tasche in der Außenwand für das Gehäuse des Gegensteckers: Breite × Höhe × Tiefe (mm) */
    pocket?: { w: number; h: number; depth: number; what: string }
    /** Schrift auf dem Gehäuse; bei Klemmen eine je Pol */
    marks?: OpeningMark[]
  }
}

const NAMED_HOLE = /SCREW|SCHRAUB|BOLT|MOUNT(?:ING)?|HOLE|BOHRUNG|BEFESTIG|STANDOFF|ABSTANDS|螺丝|螺钉|螺柱|安装孔|定位孔/i
const toFrame = (p: Vec2): Vec2 => ({ x: p.x, y: -p.y })

/**
 * Platine, wie die Gehäuse-Ableitung sie braucht: Schraubenlöcher unter anderem Namen (einzelnes Pad mit Bohrung, „SCREW1", „M3 …")
 * gelten als Befestigungsloch, runde Ausschnitte unter einem Bauteilkörper (Rastzapfen von Buchsen) nicht.
 */
export function caseBoard(board: Board): Board {
  let changed = false
  const known = (f: Footprint) => /MOUNT(?:ING)?[-_ ]?HOLE|BEFESTIGUNGSLOCH/i.test(f.lib + ' ' + f.value) || /^(H|MH)\d+$/i.test(f.ref)
  const footprints = board.footprints.map(f => {
    if (known(f) || f.pads.length > 24 || !/^M[2-4](?:[.,]5)?(?![0-9])/i.test(f.value.trim()) && !NAMED_HOLE.test(`${f.lib} ${f.value} ${f.ref}`)) return f
    const big = f.pads.filter(p => p.drill && p.drill.d >= 2 && p.drill.d <= 6.5 && (p.drill.w ?? p.drill.d) === p.drill.d)
    // genau eine große Bohrung; weitere Pads nur als Ring aus kleinen Durchkontaktierungen im selben Netz
    if (big.length !== 1 || f.pads.some(p => p !== big[0] && (p.net !== big[0].net || Math.hypot(p.at.x - big[0].at.x, p.at.y - big[0].at.y) > 6))) return f
    changed = true
    return { ...f, lib: 'MountingHole:' + f.lib }
  })
  // Zapfenlöcher: Mitte unter dem Körper eines Bauteils (Umriss in Platinen-Koordinaten)
  const bodies: Vec2[][] = []
  if (board.outline.length > 1) for (const f of footprints) {
    if (f.dnp || f.lib.startsWith('MountingHole:')) continue
    const s = bodySpan(f, classify(f))
    if (s && s.z1 > 0.5) bodies.push([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => add(rotate({ x: s.cx + a * s.l / 2, y: s.cy + b * s.w / 2 }, f.rot), f.at)))
  }
  const outline = board.outline.filter((l, i) => {
    if (!i || !l.length) return true
    const c = { x: l.reduce((a, p) => a + p.x, 0) / l.length, y: l.reduce((a, p) => a + p.y, 0) / l.length }
    return !bodies.some(b => pointInPoly(c.x, c.y, b))
  })
  if (outline.length !== board.outline.length) changed = true
  return changed ? { ...board, footprints, outline } : board
}

export interface Rect { x0: number; y0: number; x1: number; y1: number }
export const rectOf = (l: Vec2[]): Rect => ({ x0: Math.min(...l.map(p => p.x)), y0: Math.min(...l.map(p => p.y)), x1: Math.max(...l.map(p => p.x)), y1: Math.max(...l.map(p => p.y)) })
const rectLoop = (r: Rect): Vec2[] => [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }]
/** Steckfläche: weitester Punkt des Körpers in Richtung der Öffnung, gemessen ab deren Mittelpunkt */
const front = (o: Opening, b: PartBox) => Math.max(...boxCorners(b).map(p => (p.x - o.c.x) * o.n!.x + (p.y - o.c.y) * o.n!.y))

/**
 * Grundriss: Rechteck um die Platine oder deren Kontur. Automatisch das Rechteck, wenn die Platine es zu mindestens 80 %
 * füllt und kein Stecker dadurch mehr als 2,5 mm weiter hinter die Wand rückt.
 */
export function caseShape(d: Derived, shape: 'auto' | 'rect' | 'contour'): { loop: Vec2[]; rect: boolean } {
  const r = rectOf(d.outline), contour = { loop: d.outline, rect: false }, rect = { loop: rectLoop(r), rect: true }
  if (shape === 'contour') return contour
  if (shape === 'rect') return rect
  if (Math.abs(polyArea(d.outline)) < 0.8 * (r.x1 - r.x0) * (r.y1 - r.y0)) return contour
  for (const o of d.openings) {
    const b = o.kind === 'side' && o.on && d.boxes.find(x => x.ref === o.ref)
    if (!b || !o.n) continue
    if (Math.max(Math.abs(o.n.x), Math.abs(o.n.y)) < 0.99) return contour
    const wall = Math.abs(o.n.x) > 0.5 ? (o.n.x > 0 ? r.x1 - o.c.x : o.c.x - r.x0) : (o.n.y > 0 ? r.y1 - o.c.y : o.c.y - r.y0)
    let edge = 0
    while (edge < 200 && pointInPoly(o.c.x + o.n.x * edge, o.c.y + o.n.y * edge, d.outline)) edge += 0.1
    if (wall - Math.max(edge, front(o, b)) > 2.5) return contour
  }
  return rect
}

/** Teile, die über den Platinenrand ragen und nicht in einer eigenen Seitenöffnung stecken: Der Innenraum muss sie mit aufnehmen. */
export function overhanging(d: Derived): Vec2[][] {
  const sides = new Set(d.openings.filter(o => o.kind === 'side' && o.on).map(o => o.ref))
  return d.boxes.filter(b => !sides.has(b.ref)).map(b => boxCorners(b)).filter(c => c.some(p => !pointInPoly(p.x, p.y, d.outline)))
}

/**
 * Gehäuse des Gegensteckers, Breite × Höhe in mm, und Luft dazu (beide Seiten zusammen): Richtwerte, am eigenen Kabel nachmessen.
 * USB-C: Tasche 12,85 × 7 mm = empfohlener Mindestabstand benachbarter Buchsen (USB Type-C Cable and Connector Specification,
 * Release 1.3, Bild 3-72). Steckergehäuse, die nebeneinander passen, passen damit auch in die Tasche.
 */
export const PLUGS = {
  usbC: { w: 12.35, h: 6.5, play: 0.5, what: 'USB-C-Stecker' }, usbMicro: { w: 10.6, h: 8.5, play: 1, what: 'Micro-USB-Stecker' },
  usbA: { w: 16, h: 8, play: 1, what: 'USB-A-Stecker' }, dc: { w: 11, h: 11, play: 1, what: 'Hohlstecker' }
} as const
/** So viel (mm) darf zwischen Buchse und Steckergehäuse bleiben, damit ein USB-C- oder Micro-USB-Stecker noch einrastet: Richtwert, die Steckerzunge ist bei USB-C nur rund 6,65 mm lang */
export const PLUG_GAP = 1
/** Bauart der USB-Buchse aus Namen und Maßen; undefined = nicht erkannt */
export function usbType(f: Footprint, b: { hl: number; hw: number; z0: number; z1: number }): 'C' | 'Micro' | 'Mini' | 'A' | 'B' | undefined {
  const t = `${f.lib} ${f.value}`
  if (/TYPE[-_ ]?C(?![A-Z])|USB[-_ ]?C(?![A-Z])|USB3?1?[-_ ]?TYPE[-_ ]?C/i.test(t)) return 'C'
  if (/MICRO|USB[-_ ]?UB/i.test(t)) return 'Micro'
  if (/MINI/i.test(t)) return 'Mini'
  if (/USB[-_ ]?A(?![A-Z])|TYPE[-_ ]?A(?![A-Z])/i.test(t)) return 'A'
  if (/USB[-_ ]?B(?![A-Z])|TYPE[-_ ]?B(?![A-Z])/i.test(t)) return 'B'
  // Buchse 8,94 mm breit und 3,2 mm hoch gibt es nur bei USB-C
  return Math.abs(2 * Math.max(b.hl, b.hw) - 8.94) < 0.4 && Math.abs(b.z1 - b.z0 - 3.2) < 0.3 ? 'C' : undefined
}

/**
 * Setzt je Seitenöffnung Rücksprung und Steckertasche; keep = Wand, die innen stehen bleibt. Bliebe neben dem Ausschnitt nur eine
 * dünne Haut, geht die Tasche ganz durch die Wand. inner = Innenseite der Wand vor der Öffnung (Mitte, kleinster und größter Wert
 * über die Breite): Bei runden Platinen liegt sie seitlich weiter innen als in der Mitte. skip = Bezeichner ohne Tasche.
 */
export function fitSides(board: Board, d: Derived, distOut: (c: Vec2, n: Vec2) => number, keep: number, pockets: boolean, wall: number, inner: (o: Opening, width: number) => { mid: number; min: number; max: number }, skip: string[] = []) {
  for (const o of d.openings) {
    const b = o.kind === 'side' && d.boxes.find(x => x.ref === o.ref), f = b && board.footprints.find(x => x.ref === o.ref)
    if (!b || !f || !o.n || !o.t || !o.width) continue
    o.recess = Math.round((distOut(o.c, o.n) - front(o, b)) * 100) / 100
    const usb = o.what === 'usb' ? usbType(f, b) : undefined
    const plug = usb === 'C' ? PLUGS.usbC : usb === 'Micro' ? PLUGS.usbMicro : usb === 'A' && b.z1 - b.z0 < 9 ? PLUGS.usbA : o.what === 'jack' && b.z1 - b.z0 >= 5 ? PLUGS.dc : undefined
    const upright = o.width < o.z1 - o.z0 && usb !== undefined, w = plug ? (upright ? plug.h : plug.w) + plug.play : 0, h = plug ? (upright ? plug.w : plug.h) + plug.play : 0
    const short = usb === 'C' || usb === 'Micro', needed = w > o.width || h > o.z1 - o.z0
    if (short && needed) o.gap = Math.max(0, o.recess)
    let depth = Math.min(o.recess - keep, 6)
    if (!pockets || skip.includes(o.key) || !plug || o.recess - keep < 0.4 || o.recess < 1) continue
    const q = inner(o, Math.max(w, o.width))
    if (wall - depth - (q.max - q.mid) < 0.8) depth = Math.max(depth, wall + 0.15 + q.mid - q.min)
    // Bei dicker Wand bliebe innen so viel stehen, dass ein kurzer Stecker nicht einrastet: dann ebenfalls ganz durch
    if (short && o.recess - depth > PLUG_GAP) depth = Math.max(depth, wall + 0.15 + q.mid - q.min)
    if (needed) { o.pocket = { w: Math.max(w, o.width), h: Math.max(h, o.z1 - o.z0), depth, what: plug.what }; if (short) o.gap = Math.max(0, o.recess - depth) }
  }
}

/** Streifen, den Stecker und Kabel vor einer Seitenöffnung brauchen */
const lane = (o: Opening) => o.kind === 'side' && o.on && o.n && o.t && o.width ? { c: o.c, n: o.n, t: o.t, half: Math.max(o.width, o.pocket?.w ?? 0) / 2 + 2.5 } : undefined

/**
 * Deckelsäulen außen an den vier Ecken: Das Schraubloch hält den Abstand dc zum Innenraum, die Wand bleibt so nah an der
 * Platine, dass Stecker sie erreichen. Steht dort ein Stecker, rückt die Säule an der längeren Seite entlang weiter.
 */
export function placePosts(cavity: Vec2[], openings: Opening[], r: number, dc: number): { at: Vec2; foot: Vec2; blocked: boolean }[] {
  const b = rectOf(cavity), w = b.x1 - b.x0, h = b.y1 - b.y0, lanes = openings.flatMap(o => lane(o) ?? [])
  const hits = (c: Vec2) => lanes.filter(l => { const x = c.x - l.c.x, y = c.y - l.c.y, along = x * l.n.x + y * l.n.y, side = Math.abs(x * l.t.x + y * l.t.y); return along > 0 && side < l.half + r }).length
  /** ab dem Randpunkt nächst p in Richtung v hinaus, bis der Abstand stimmt */
  const march = (p: Vec2, v: Vec2) => {
    let k = 0, c = p
    for (; k < 400 && (pointInPoly(c.x, c.y, cavity) || distToLoop(c, cavity) < dc); k++) c = { x: p.x + v.x * k * 0.1, y: p.y + v.y * k * 0.1 }
    return { at: c, foot: { x: c.x - v.x * dc, y: c.y - v.y * dc } }
  }
  const out: { at: Vec2; foot: Vec2; blocked: boolean }[] = []
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const cx = sx < 0 ? b.x0 : b.x1, cy = sy < 0 ? b.y0 : b.y1
    const near = cavity.reduce((m, p) => Math.hypot(p.x - cx, p.y - cy) < Math.hypot(m.x - cx, m.y - cy) ? p : m, cavity[0])
    const list = [march(near, { x: sx * Math.SQRT1_2, y: sy * Math.SQRT1_2 })]
    for (let t = r; t < 0.42 * Math.max(w, h); t += 2) {
      const xs = { p: { x: cx - sx * t, y: cy }, v: { x: 0, y: sy }, ok: t < 0.42 * w }, ys = { p: { x: cx, y: cy - sy * t }, v: { x: sx, y: 0 }, ok: t < 0.42 * h }
      for (const q of w >= h ? [xs, ys] : [ys, xs]) if (q.ok) {
        // bei Konturen mit Rücksprung von außen bis an die Wand
        let p = q.p
        for (let k = 0; k < 300 && !pointInPoly(p.x, p.y, cavity) && distToLoop(p, cavity) > 0.3; k++) p = { x: p.x - q.v.x * 0.2, y: p.y - q.v.y * 0.2 }
        list.push(march(p, q.v))
      }
    }
    const free = list.find(c => !hits(c.at) && !out.some(o => Math.hypot(o.at.x - c.at.x, o.at.y - c.at.y) < 2 * r + 1))
    const best = free ?? list[0]
    out.push({ ...best, blocked: !free })
  }
  return out
}

/** Kasten ohne die Deckelsäulen davor – über seine Wände geht die Wärme (Maße und Grenzen für caseHeat) */
export function wallBody(f: Record<CaseFace, { o: [number, number, number] }>) {
  const min: [number, number, number] = [f.left.o[0], f.front.o[1], f.bottom.o[2]], max: [number, number, number] = [f.right.o[0], f.back.o[1], f.top.o[2]]
  return { size: { w: max[0] - min[0], d: max[1] - min[1], h: max[2] - min[2] }, bounds: { min, max } }
}

export interface Rest { p: Vec2; n: Vec2; top: boolean }
/**
 * Auflagerippen für Platinen ohne Verschraubung: Stellen am Rand, an denen unten (und oben) weder Bauteil noch Lötstelle ist.
 * n zeigt zur Platinenmitte. Die Stellen liegen möglichst weit auseinander.
 */
export function boardRests(board: Board, d: Derived, wallLoop: Vec2[], clearance: number, half: number, deep: number): Rest[] {
  const o = d.outline, ccw = polyArea(o) > 0, cand: Rest[] = []
  const pads = board.footprints.flatMap(f => f.pads.map(p => ({ loop: padOutline(p).map(toFrame), thru: p.type === 'thru' || p.type === 'np_thru', side: p.layers.some(l => l.startsWith('B.') || l === '*.Cu') ? 'bottom' : 'top' })))
  const lanes = d.openings.flatMap(x => lane(x) ?? [])
  for (let i = 0; i < o.length; i++) {
    const a = o[i], b = o[(i + 1) % o.length], L = Math.hypot(b.x - a.x, b.y - a.y)
    if (L < 2 * half + 1) continue
    const t = { x: (b.x - a.x) / L, y: (b.y - a.y) / L }, n = ccw ? { x: -t.y, y: t.x } : { x: t.y, y: -t.x }
    for (let s = half + 0.5; s <= L - half - 0.5; s += 1.5) {
      const p = { x: a.x + t.x * s, y: a.y + t.y * s }, m = { x: p.x + n.x * deep / 2, y: p.y + n.y * deep / 2 }
      if (distToLoop(p, wallLoop) > clearance + 0.6) continue
      if (lanes.some(l => Math.abs((p.x - l.c.x) * l.t.x + (p.y - l.c.y) * l.t.y) < l.half + half && (p.x - l.c.x) * l.n.x + (p.y - l.c.y) * l.n.y > 0)) continue
      const reach = Math.hypot(half, deep / 2) + 0.5
      const free = (side: 'top' | 'bottom') => !d.boxes.some(x => x.side === side && distToBox(m, x) < reach) && !pads.some(q => (q.thru || q.side === side) && (pointInPoly(m.x, m.y, q.loop) || distToLoop(m, q.loop) < reach))
      if (free('bottom')) cand.push({ p, n, top: free('top') })
    }
  }
  const both = cand.filter(c => c.top), pool = both.length >= 4 ? both : cand
  if (!pool.length) return []
  const b = rectOf(o), out: Rest[] = []
  // zuerst die vier Stellen nächst den Ecken, dann auffüllen, wo die Lücke am größten ist
  for (const c of rectLoop(b)) { const q = pool.reduce((m, x) => Math.hypot(x.p.x - c.x, x.p.y - c.y) < Math.hypot(m.p.x - c.x, m.p.y - c.y) ? x : m); if (!out.some(x => Math.hypot(x.p.x - q.p.x, x.p.y - q.p.y) < 2 * half + 2)) out.push(q) }
  while (out.length < 8) {
    let best: Rest | undefined, gap = 35
    for (const q of pool) { const g = Math.min(...out.map(x => Math.hypot(x.p.x - q.p.x, x.p.y - q.p.y))); if (g > gap) { gap = g; best = q } }
    if (!best) break
    out.push(best)
  }
  return out
}

/**
 * Dreieckiger Ring um eine geschlossene Kontur zum Brechen einer Außenkante (45°-Fase): Netz für meshToManifold.
 * z = Höhe der Kante, up = Kante oben (Deckel) oder unten (Boden).
 */
export function chamferRing(loopIn: Vec2[], c: number, z: number, up: boolean): { position: Float32Array; index: Uint32Array } | undefined {
  const l0 = polyArea(loopIn) > 0 ? loopIn : [...loopIn].reverse()
  const loop = l0.filter((p, i) => { const q = l0[(i + 1) % l0.length]; return Math.hypot(p.x - q.x, p.y - q.y) > 1e-3 }), n = loop.length
  if (n < 3 || c <= 0) return undefined
  const pos: number[] = [], ix: number[] = [], e = 0.3, s = up ? 1 : -1
  loop.forEach((p, i) => {
    const a = loop[(i + n - 1) % n], b = loop[(i + 1) % n], l1 = Math.hypot(p.x - a.x, p.y - a.y), l2 = Math.hypot(b.x - p.x, b.y - p.y)
    const n1 = { x: (p.y - a.y) / l1, y: -(p.x - a.x) / l1 }, n2 = { x: (b.y - p.y) / l2, y: -(b.x - p.x) / l2 }
    const k = Math.min(2, 2 / Math.max(0.5, (n1.x + n2.x) ** 2 + (n1.y + n2.y) ** 2)), m = { x: (n1.x + n2.x) * k, y: (n1.y + n2.y) * k }
    // Gerade unter 45° durch die gefaste Kante, außen und oben um e verlängert
    pos.push(p.x + m.x * e, p.y + m.y * e, z - s * (c + e), p.x + m.x * e, p.y + m.y * e, z + s * e, p.x - m.x * (c + e), p.y - m.y * (c + e), z + s * e)
  })
  for (let i = 0; i < n; i++) {
    const a = 3 * i, b = 3 * ((i + 1) % n)
    for (let k = 0; k < 3; k++) { const p = a + k, q = a + (k + 1) % 3, r = b + k, t = b + (k + 1) % 3; if (up) ix.push(p, r, q, q, r, t); else ix.push(p, q, r, q, t, r) }
  }
  return { position: Float32Array.from(pos), index: Uint32Array.from(ix) }
}
