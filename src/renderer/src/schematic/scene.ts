// Zeichenliste des Schaltplans: aus Schaltplan und Netzliste werden Linien, Kreise und Texte in Blattmillimetern.
// Bildschirm (paint.ts) und Druck (sheets.ts) zeichnen dieselbe Liste. Hier fällt auch die Entscheidung, wo Beschriftungen stehen:
// Jeder Text sucht sich die Seite ohne Linie und ohne anderen Text; passt nichts, fallen zuerst Teilenummer und Zusätze weg.
import type { Vec2 } from '@core/model'
import type { LibSymbol } from '@core/library/kicadLib'
import { blockTitle } from '@core/design/blockTitles'
import { isPowerDef, pinEnd, toSheet, unitName, unitPins, unitShapes, type Netlist, type Schematic, type SchSymbol } from '@core/schematic/schematic'
import { partInfo } from './partInfo'

export type Ink = 'body' | 'pin' | 'wire' | 'wireOpen' | 'label' | 'power' | 'pinName' | 'pinNum' | 'ref' | 'value' | 'dim' | 'nc' | 'open'
export type Box = [number, number, number, number]
/** Linienzug in mm; own = Element (siehe OWN), net = Netznummer oder -1 */
export interface LinePrim { p: number[]; net: number; own: number }
export interface CirclePrim { x: number; y: number; r: number; net: number; own: number }
/** w: 0 dünn, 1 normal, 2 kräftig (feste Breite am Bildschirm). fill: 0 keine, 1 Tönung, 2 voll. */
export interface Group { z: number; ink: Ink; w: 0 | 1 | 2; fill: 0 | 1 | 2; pale: boolean; lines: LinePrim[]; circles: CirclePrim[] }
/** x, y: Ankerpunkt auf der Grundlinie; a: links, Mitte, rechts; up: von unten nach oben zu lesen */
export interface TextPrim { x: number; y: number; t: string; size: number; ink: Ink; a: 's' | 'm' | 'e'; up: boolean; bold: boolean; net: number; own: number; pale: boolean }
export interface Frame { box: Box; title: string; kind: 'sheet' | 'block' }
export interface PartBox { i: number; body: Box; box: Box; ref: string; value: string; label: Box | null; pale: boolean }
export interface FlagBox { i: number; box: Box; at: Vec2; net: number }
export interface Scene {
  groups: Group[]; texts: TextPrim[]; frames: Frame[]
  /** je Symbol (auch Versorgung) Umriss; ref leer bei Versorgungssymbolen */
  parts: PartBox[]
  flags: FlagBox[]
  dots: Vec2[]
  box: Box | null
  /** Netznummer je Versorgungssymbol und je Beschriftung */
  symNet: number[]; labelNet: number[]
  pinNet: Map<string, number>
  /** Beschriftungen, die auch in der kleinsten Fassung noch etwas berühren */
  crowded: number
}
/** Kennung eines Elements in der Zeichenliste */
export const OWN = { sym: 0, wire: 1e6, label: 2e6, nc: 3e6, none: 9e6 }

// ---------- Schrift ----------

/** Dicktengleiche Schrift: Alle Zeichen sind gleich breit, dadurch ist der Platzbedarf auf Bildschirm und Papier derselbe. */
export const SCH_FONT = 'Consolas, "Cascadia Mono", ui-monospace, Menlo, monospace'
let ratio = 0.55
/** Breite eines Zeichens je Schriftgröße, am Bildschirm gemessen (Consolas 0,55) */
export const setCharRatio = (r: number) => { if (r > 0.3 && r < 0.9) ratio = r }
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/
export function textWidth(t: string, size: number): number { let n = 0; for (const c of t) n += WIDE.test(c) ? 1 : ratio; return n * size }
const UP = 0.68, DOWN = 0.2 // Höhe über und unter der Grundlinie je Schriftgröße
export function textBox(t: Pick<TextPrim, 'x' | 'y' | 't' | 'size' | 'a' | 'up'>): Box {
  const w = textWidth(t.t, t.size), s = t.a === 's' ? 0 : t.a === 'm' ? -w / 2 : -w
  return t.up ? [t.x - UP * t.size, t.y - s - w, t.x + DOWN * t.size, t.y - s] : [t.x + s, t.y - UP * t.size, t.x + s + w, t.y + DOWN * t.size]
}
/** KiCad schreibt invertierte Signale als ~{RST}: Text ohne Klammern und die Stellen mit Überstrich */
export function overbar(name: string): { t: string; bars: [number, number][] } {
  let t = ''; const bars: [number, number][] = []
  for (let i = 0; i < name.length; i++) {
    if (name[i] === '~' && name[i + 1] === '{') { const e = name.indexOf('}', i); if (e > 0) { const a = t.length; t += name.slice(i + 2, e); if (t.length > a) bars.push([a, t.length]); i = e; continue } }
    t += name[i]
  }
  return { t, bars }
}

// ---------- belegte Flächen ----------

const CELL = 5
class Taken {
  private map = new Map<number, number[]>()
  private b: number[] = []; private own: number[] = []; private seen: number[] = []; private run = 0
  add(x: Box, w: number, own = -1) {
    if ((x[2] - x[0]) * (x[3] - x[1]) > 1e7) return   // größer als jedes Blatt: beschädigte Angabe
    const i = this.own.length; this.b.push(x[0], x[1], x[2], x[3], w); this.own.push(own); this.seen.push(0)
    for (let c = Math.floor(x[0] / CELL); c <= Math.floor(x[2] / CELL); c++) for (let r = Math.floor(x[1] / CELL); r <= Math.floor(x[3] / CELL); r++) { const k = c * 100003 + r, l = this.map.get(k); if (l) l.push(i); else this.map.set(k, [i]) }
  }
  /** Kosten einer Lage: 0 = frei. skip: eigene Fläche, die nicht zählt (Text im eigenen Gehäuse) */
  cost(x: Box, skip = -2): number {
    const run = ++this.run; let sum = 0
    for (let c = Math.floor(x[0] / CELL); c <= Math.floor(x[2] / CELL); c++) for (let r = Math.floor(x[1] / CELL); r <= Math.floor(x[3] / CELL); r++) for (const i of this.map.get(c * 100003 + r) ?? []) {
      if (this.seen[i] === run) continue
      this.seen[i] = run
      if (this.own[i] === skip) continue
      const j = i * 5, w = Math.min(x[2], this.b[j + 2]) - Math.max(x[0], this.b[j]), h = Math.min(x[3], this.b[j + 3]) - Math.max(x[1], this.b[j + 1])
      if (w > 0.02 && h > 0.02) sum += this.b[j + 4] * (0.5 + w * h / Math.max(0.5, (x[2] - x[0]) * (x[3] - x[1])))
    }
    return sum
  }
}
const pad = (b: Box, m: number): Box => [b[0] - m, b[1] - m, b[2] + m, b[3] + m]
const join = (a: Box | null, b: Box): Box => a ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : [...b]
const kp = (p: Vec2) => Math.round(p.x * 100) + ':' + Math.round(p.y * 100)

/** Punkte, an denen sich mindestens drei Enden treffen oder ein Ende bzw. Pin mitten auf einem Draht liegt. */
export function junctions(s: Schematic): Vec2[] {
  const n = new Map<string, { at: Vec2; n: number; wire: boolean }>()
  const add = (p: Vec2, wire: boolean) => { const e = n.get(kp(p)); if (e) { e.n++; e.wire ||= wire } else n.set(kp(p), { at: p, n: 1, wire }) }
  for (const w of s.wires) { add(w.a, true); add(w.b, true) }
  for (const y of s.symbols) { const d = s.defs[y.def]; if (d) for (const p of unitPins(d, y.unit)) add(toSheet(y, p.at), false) }
  // Drähte nach ihrer Achse ablegen, damit die Suche „liegt mitten auf" nicht alle Drähte prüft
  const c = (v: number) => Math.round(v * 100), H = new Map<number, [number, number][]>(), V = new Map<number, [number, number][]>(), skew: typeof s.wires = []
  const put = (m: typeof H, k: number, a: number, b: number) => { const l = m.get(k), r: [number, number] = [Math.min(a, b), Math.max(a, b)]; if (l) l.push(r); else m.set(k, [r]) }
  for (const w of s.wires) { if (c(w.a.y) === c(w.b.y)) put(H, c(w.a.y), c(w.a.x), c(w.b.x)); else if (c(w.a.x) === c(w.b.x)) put(V, c(w.a.x), c(w.a.y), c(w.b.y)); else skew.push(w) }
  const out: Vec2[] = []
  for (const e of n.values()) {
    const x = c(e.at.x), y = c(e.at.y)
    const mid = (H.get(y) ?? []).some(([a, b]) => x > a && x < b) || (V.get(x) ?? []).some(([a, b]) => y > a && y < b)
      || skew.some(w => Math.abs((w.b.x - w.a.x) * (e.at.y - w.a.y) - (w.b.y - w.a.y) * (e.at.x - w.a.x)) < 1e-2 && kp(w.a) !== kp(e.at) && kp(w.b) !== kp(e.at) && (e.at.x - w.a.x) * (e.at.x - w.b.x) + (e.at.y - w.a.y) * (e.at.y - w.b.y) < 0)
    if (mid || (e.wire && e.n >= 3)) out.push(e.at)
  }
  return out
}

// ---------- Aufbau ----------

/** Zweipole, deren Pin-Nummern nichts aussagen (Richtung zeigt das Zeichen selbst); Näheres steht im Hinweisfeld. */
const PLAIN = /^(R|C|L|FB|F|D|LED|ZD|TVS|Y|X)\d/i
/** Umriss des Körpers ohne Pin-Striche */
function bodyBox(d: LibSymbol, y: SchSymbol): Box | null {
  let b: Box | null = null
  const grow = (p: Vec2, m = 0) => { const q = toSheet(y, p); b = join(b, [q.x - m, q.y - m, q.x + m, q.y + m]) }
  for (const s of unitShapes(d, y.unit)) { if (s.t === 'rect') { grow(s.a); grow(s.b) } else if (s.t === 'poly') s.pts.forEach(p => grow(p)); else if (s.t === 'circle') grow(s.c, s.r) }
  return b
}

export function buildScene(s: Schematic, nl: Netlist): Scene {
  const taken = new Taken(), groups = new Map<string, Group>(), texts: TextPrim[] = [], parts: PartBox[] = [], flags: FlagBox[] = []
  const group = (z: number, ink: Ink, w: 0 | 1 | 2, fill: 0 | 1 | 2 = 0, pale = false): Group => { const k = `${z}|${ink}|${w}|${fill}|${pale}`; let g = groups.get(k); if (!g) { g = { z, ink, w, fill, pale, lines: [], circles: [] }; groups.set(k, g) } return g }
  const netOf = new Map<string, number>(); nl.nets.forEach((n, i) => netOf.set(n.name.toUpperCase(), i))
  const pinNet = new Map<string, number>(); nl.nets.forEach((n, i) => { for (const p of n.pins) if (nl.pinNet.get(p.ref + ':' + p.num)) pinNet.set(p.ref + ':' + p.num, i) })
  const say = (t: TextPrim, weight = 8) => { texts.push(t); taken.add(textBox(t), weight) }
  const line = (x0: number, y0: number, x1: number, y1: number, w: number, m = 0.18) => taken.add([Math.min(x0, x1) - m, Math.min(y0, y1) - m, Math.max(x0, x1) + m, Math.max(y0, y1) + m], w)
  /** Schräges in kurzen Stücken eintragen, sonst wäre das ganze Rechteck belegt */
  const seg = (a: Vec2, b: Vec2, w: number) => {
    if (Math.abs(a.x - b.x) < 0.05 || Math.abs(a.y - b.y) < 0.05) { line(a.x, a.y, b.x, b.y, w); return }
    const n = Math.max(1, Math.ceil(Math.hypot(a.x - b.x, a.y - b.y) / 2))
    for (let k = 0; k < n; k++) line(a.x + (b.x - a.x) * k / n, a.y + (b.y - a.y) * k / n, a.x + (b.x - a.x) * (k + 1) / n, a.y + (b.y - a.y) * (k + 1) / n, w)
  }

  // Drähte, dazu je Punkt die Richtungen, in die etwas weggeht (für die Fähnchen)
  const away = new Map<string, Vec2[]>()
  const go = (p: Vec2, d: Vec2) => { const l = away.get(kp(p)); if (l) l.push(d); else away.set(kp(p), [d]) }
  s.wires.forEach((w, i) => {
    group(2, nl.wireNet[i] < 0 ? 'wireOpen' : 'wire', 1).lines.push({ p: [w.a.x, w.a.y, w.b.x, w.b.y], net: nl.wireNet[i], own: OWN.wire + i })
    seg(w.a, w.b, 6)
    const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1, d = { x: (w.b.x - w.a.x) / L, y: (w.b.y - w.a.y) / L }
    go(w.a, d); go(w.b, { x: -d.x, y: -d.y })
  })
  const dots = junctions(s)
  for (const d of dots) { group(4, 'wire', 0, 2).circles.push({ x: d.x, y: d.y, r: 0.38, net: -2, own: OWN.none }); taken.add([d.x - 0.5, d.y - 0.5, d.x + 0.5, d.y + 0.5], 6) }
  const ncAt = new Set(s.nc.map(kp))

  // Symbole: Körper, Pins, Pin-Namen und Pin-Nummern
  const symNet: number[] = [], bodies: (Box | null)[] = []
  s.symbols.forEach((y, i) => {
    const def = s.defs[y.def]
    if (!def) { symNet.push(-1); bodies.push(null); return }
    const power = isPowerDef(def), pale = !!y.dnp, own = OWN.sym + i, net = power ? netOf.get(y.value.toUpperCase()) ?? -1 : -1
    symNet.push(net)
    const T = (p: Vec2) => toSheet(y, p), ink: Ink = power ? 'power' : 'body', w = power ? 1 : 2
    const body = bodyBox(def, y); bodies.push(body)
    let box: Box = body ?? [y.at.x, y.at.y, y.at.x, y.at.y]
    const area = body ? (body[2] - body[0]) * (body[3] - body[1]) : 0
    /** kleine Zeichen im Gehäuse direkt am Pin (Kontakte eines Steckers): Der Pin-Name beginnt dahinter */
    const nubs: Box[] = []
    for (const sh of unitShapes(def, y.unit)) {
      if (sh.t === 'text') { const p = T(sh.at); for (const [k, t] of sh.text.split('\n').entries()) say({ x: p.x, y: p.y + 0.34 * sh.size + k * sh.size * 1.25, t, size: sh.size, ink, a: 'm', up: false, bold: false, net, own, pale }); continue }
      const fill = sh.fill === 'background' ? 1 : sh.fill === 'outline' ? 2 : 0
      if (sh.t === 'circle') { const c = T(sh.c); group(1, ink, w, fill, pale).circles.push({ x: c.x, y: c.y, r: sh.r, net, own }); continue }
      const pts = (sh.t === 'rect' ? [sh.a, { x: sh.b.x, y: sh.a.y }, sh.b, { x: sh.a.x, y: sh.b.y }, sh.a] : sh.pts).map(T)
      group(1, ink, w, fill, pale).lines.push({ p: pts.flatMap(q => [q.x, q.y]), net, own })
      if (area > 60) {
        const xs = pts.map(q => q.x), ys = pts.map(q => q.y), nb: Box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
        if (nb[2] - nb[0] < 2 && nb[3] - nb[1] < 2) nubs.push(nb)
      }
      // Striche im Gehäuse eines großen Bauteils: der Text darf neben ihnen stehen, aber nicht darauf
      if (area > 60) for (let k = 1; k < pts.length; k++) seg(pts[k - 1], pts[k], 5)
    }
    if (body) taken.add(pad(body, 0.1), 9, own)
    const pins = unitPins(def, y.unit).filter(p => power || !p.hidden).map(p => { const a = T(p.at), e = T(pinEnd(p)); return { p, a, e, dx: Math.sign(Math.round((e.x - a.x) * 100)), dy: Math.sign(Math.round((e.y - a.y) * 100)), net: power ? net : pinNet.get(y.ref + ':' + p.num) ?? -1 } })
    const plain = pins.length <= 2 && PLAIN.test(y.ref)
    // Schriftgröße der Pin-Namen: kleiner, wenn sich gegenüberliegende Namen sonst berühren oder die Pins enger stehen
    const name = (n: string, num: string) => !n || n === '~' || def.hideNames || plain || (n === num) ? '' : n
    let nameSize = 1.1
    if (!power && !plain && body) {
      const row = new Map<number, { l: number; r: number }>(), col = new Map<number, { l: number; r: number }>(), side: Record<string, number[]> = {}
      for (const q of pins) {
        const L = textWidth(overbar(name(q.p.name, q.p.num)).t, 1.1), m = q.dx ? row : col, k = Math.round((q.dx ? q.a.y : q.a.x) * 4)
        const e = m.get(k) ?? { l: 0, r: 0 }; if ((q.dx || q.dy) > 0) e.l = Math.max(e.l, L); else e.r = Math.max(e.r, L); m.set(k, e)
        ;(side[q.dx + ':' + q.dy] ??= []).push(q.dx ? q.a.y : q.a.x)
      }
      const fit = (m: typeof row, room: number) => { for (const e of m.values()) if (e.l + e.r > 0) nameSize = Math.min(nameSize, 1.1 * Math.max(0.35, (room - 1 - (e.l && e.r ? 0.5 : 0)) / (e.l + e.r))) }
      fit(row, body[2] - body[0]); fit(col, body[3] - body[1])
      for (const l of Object.values(side)) { l.sort((a, b) => a - b); for (let k = 1; k < l.length; k++) if (l[k] - l[k - 1] > 0.3) nameSize = Math.min(nameSize, (l[k] - l[k - 1]) * 0.86) }
    }
    const numSize = Math.min(0.9, Math.max(0.55, nameSize * 0.95))
    for (const q of pins) {
      const { a, e, dx, dy } = q
      box = join(join(box, [a.x, a.y, a.x, a.y]), [e.x, e.y, e.x, e.y])
      if (a.x !== e.x || a.y !== e.y) { group(3, power ? 'power' : 'pin', power ? 1 : 0, 0, pale).lines.push({ p: [a.x, a.y, e.x, e.y], net: q.net, own }); seg(a, e, 6) }
      go(a, dx || dy ? { x: dx, y: dy } : away.get(kp(a))?.length ? { x: 0, y: 0 } : dirIn(body, a))
      if (power) continue
      const vert = dx === 0 && dy !== 0, o = overbar(name(q.p.name, q.p.num))
      if (o.t) {
        const nub = nubs.find(n => { const x = e.x + dx * 0.2, yy = e.y + dy * 0.2; return x > n[0] - 0.05 && x < n[2] + 0.05 && yy > n[1] - 0.05 && yy < n[3] + 0.05 })
        const off = 0.5 + (nub ? (vert ? nub[3] - nub[1] : nub[2] - nub[0]) : 0)
        const t: TextPrim = vert ? { x: e.x + 0.34 * nameSize, y: e.y + dy * off, t: o.t, size: nameSize, ink: 'pinName', a: dy < 0 ? 's' : 'e', up: true, bold: false, net: q.net, own, pale }
          : { x: e.x + (dx >= 0 ? off : -off), y: e.y + 0.34 * nameSize, t: o.t, size: nameSize, ink: 'pinName', a: dx >= 0 ? 's' : 'e', up: false, bold: false, net: q.net, own, pale }
        say(t)
        if (o.bars.length) {
          const b = textBox(t), full = textWidth(o.t, nameSize)
          for (const [m, n] of o.bars) {
            const l0 = textWidth(o.t.slice(0, m), nameSize) + 0.06, l1 = Math.min(full, textWidth(o.t.slice(0, n), nameSize)) - 0.06
            group(3, 'pinName', 0, 0, pale).lines.push({ p: vert ? [b[0] - 0.08, b[3] - l0, b[0] - 0.08, b[3] - l1] : [b[0] + l0, b[1] - 0.08, b[0] + l1, b[1] - 0.08], net: q.net, own })
          }
        }
      }
      const len = Math.hypot(e.x - a.x, e.y - a.y)
      if (!def.hideNumbers && !plain && len > 0.6) {
        const wide = textWidth(q.p.num, numSize), size = !vert && wide > len + 0.6 ? Math.max(0.5, numSize * (len + 0.6) / wide) : numSize
        say(vert ? { x: e.x - 0.25, y: (a.y + e.y) / 2, t: q.p.num, size, ink: 'pinNum', a: 'm', up: true, bold: false, net: q.net, own, pale }
          : { x: (a.x + e.x) / 2, y: e.y - 0.3, t: q.p.num, size, ink: 'pinNum', a: 'm', up: false, bold: false, net: q.net, own, pale })
      }
      // offener Pin: weder Netz noch Marke
      if (q.net < 0 && !ncAt.has(kp(a))) { group(6, 'open', 1).circles.push({ x: a.x, y: a.y, r: 0.45, net: -1, own }); taken.add([a.x - 0.5, a.y - 0.5, a.x + 0.5, a.y + 0.5], 6) }
    }
    parts.push({ i, body: body ?? box, box, ref: power ? '' : y.ref + (def.units > 1 ? unitName(y.unit) : ''), value: y.value, label: null, pale })
  })
  s.nc.forEach((p, i) => { const g = group(6, 'nc', 1), m = 0.6; g.lines.push({ p: [p.x - m, p.y - m, p.x + m, p.y + m], net: -1, own: OWN.nc + i }, { p: [p.x - m, p.y + m, p.x + m, p.y - m], net: -1, own: OWN.nc + i }); taken.add([p.x - m, p.y - m, p.x + m, p.y + m], 6) })
  for (const n of s.notes ?? []) n.text.split('\n').forEach((t, k) => { if (t.trim()) say({ x: n.at.x, y: n.at.y + k * n.size * 1.25, t, size: n.size, ink: 'dim', a: 's', up: false, bold: false, net: -1, own: OWN.none, pale: false }, 5) })

  // Fähnchen: am Drahtende oder Pin zeigt die Spitze auf den Anschluss, mitten auf einem Draht steht der Name darüber
  const labelNet: number[] = []
  const spots = s.labels.map((l, i) => {
    labelNet[i] = netOf.get(l.text.toUpperCase()) ?? -1
    // Sitzt der Name am Pin-Ende eines Drahts, dessen anderes Ende frei ist, gehört das Fähnchen an das freie Ende
    let at = l.at, dirs = away.get(kp(at)) ?? []
    if (dirs.length > 1) for (const w of s.wires) {
      const o = kp(w.a) === kp(at) ? w.b : kp(w.b) === kp(at) ? w.a : null
      if (o && (away.get(kp(o))?.length ?? 0) === 1 && !ncAt.has(kp(o))) { at = o; dirs = away.get(kp(o))!; break }
    }
    const free = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: -1 }, { x: 0, y: 1 }].filter(d => !dirs.some(q => q.x * d.x + q.y * d.y > 0.7))
    // genau ein Abgang: das Fähnchen verlängert ihn nach außen
    const only = dirs.length === 1 && (dirs[0].x || dirs[0].y) ? free.find(d => d.x * dirs[0].x + d.y * dirs[0].y < -0.7) : undefined
    // Läuft der Draht hier gerade durch, steht der Name lieber über der Linie; am Knick passt ein Fähnchen
    const through = dirs.some((p, k) => dirs.some((q, m) => m > k && p.x * q.x + p.y * q.y < -0.7))
    return { i, at, text: l.text, net: labelNet[i], free, only, through }
  })
  /** Netzname genau auf dem gleichnamigen Versorgungszeichen: nur ein Punkt, der Name steht schon da */
  const sameSign = new Set(s.symbols.filter(y => isPowerDef(s.defs[y.def])).map(y => kp(y.at) + '|' + y.value.toUpperCase()))
  // eng stehende Fähnchen (Raster unter 2 mm) bekommen die kleine Größe
  const near = new Map<string, number[]>()
  for (const f of spots) if (f.only) { const k = f.only.x ? `h${f.only.x}:${Math.round(f.at.x * 10)}` : `v${f.only.y}:${Math.round(f.at.y * 10)}`; const l = near.get(k) ?? []; l.push(f.only.x ? f.at.y : f.at.x); near.set(k, l) }
  const tight = (f: typeof spots[number]) => !!f.only && (near.get(f.only.x ? `h${f.only.x}:${Math.round(f.at.x * 10)}` : `v${f.only.y}:${Math.round(f.at.y * 10)}`) ?? []).some(v => { const d = Math.abs(v - (f.only!.x ? f.at.y : f.at.x)); return d > 0.05 && d < 1.95 })
  const flagAt = (at: Vec2, d: Vec2, text: string, small: boolean): { p: number[]; t: TextPrim; box: Box } => {
    const size = small ? 0.9 : 1.15, h = small ? 0.6 : 0.95, tip = h, L = tip + textWidth(text, size) + 0.55, up = d.y !== 0
    // Längs = Richtung vom Anschluss weg, quer = Breite des Fähnchens
    const q = (l: number, c: number): [number, number] => up ? [at.x + c, at.y + d.y * l] : [at.x + d.x * l, at.y + c]
    const p = [q(0, 0), q(tip, -h), q(L, -h), q(L, h), q(tip, h), q(0, 0)].flat()
    const m = q(tip + 0.1, 0.34 * size)
    const t: TextPrim = { x: m[0], y: m[1], t: text, size, ink: 'label', a: up ? (d.y < 0 ? 's' : 'e') : d.x > 0 ? 's' : 'e', up, bold: false, net: -1, own: OWN.none, pale: false }
    const e = q(L, 0)
    return { p, t, box: up ? [at.x - h, Math.min(at.y, e[1]), at.x + h, Math.max(at.y, e[1])] : [Math.min(at.x, e[0]), at.y - h, Math.max(at.x, e[0]), at.y + h] }
  }
  // erst die Fähnchen mit fester Richtung, dann die mit Auswahl
  for (const f of [...spots.filter(x => x.only), ...spots.filter(x => !x.only)]) {
    const own = OWN.label + f.i
    if (sameSign.has(kp(s.labels[f.i].at) + '|' + f.text.toUpperCase())) {
      const q = s.labels[f.i].at
      group(5, 'label', 0, 2).circles.push({ x: q.x, y: q.y, r: 0.3, net: f.net, own }); flags.push({ i: f.i, box: [q.x - 0.5, q.y - 0.5, q.x + 0.5, q.y + 0.5], at: q, net: f.net }); continue
    }
    const opts = (f.only ? [f.only] : f.free).flatMap(d => (tight(f) ? [true] : [false, true]).map(sm => ({ ...flagAt(f.at, d, f.text, sm), c: (sm ? 0.6 : 0) + (d.y ? 0.4 : 0) })))
    // ohne die Spitze: Dort liegt immer der eigene Draht oder Pin
    for (const o of opts) { const s = o.t.a === 's', u = o.t.up; o.c += taken.cost(pad([o.box[0] + (s && !u ? 0.3 : 0), o.box[1] + (!s && u ? 0.3 : 0), o.box[2] - (!s && !u ? 0.3 : 0), o.box[3] - (s && u ? 0.3 : 0)], -0.05)) }
    opts.sort((a, b) => a.c - b.c)
    // Name am Draht: über oder unter der Linie, nach rechts oder links
    const w = textWidth(f.text, 1.15), cand: (TextPrim & { c: number })[] = []
    for (const [a, dx] of [['s', 0.3], ['e', -0.3]] as const) for (const [dy, c] of [[-0.45, 0], [1.15, 0.5], [-1.7, 1.5], [2.4, 2]] as const) for (const k of [0, 1, -1]) cand.push({ x: f.at.x + dx + k * w, y: f.at.y + dy, t: f.text, size: 1.15, ink: 'label', a, up: false, bold: false, net: f.net, own, pale: false, c: c + Math.abs(k) * 3 + (a === 'e' ? 0.2 : 0) })
    for (const c of cand) c.c += taken.cost(textBox(c))
    cand.sort((a, b) => a.c - b.c)
    // Das Fähnchen gewinnt, solange es nicht mehr stört als der Name auf dem Draht
    if (opts.length && opts[0].c <= cand[0].c + (f.through ? -1 : 1.8)) {
      const o = opts[0]; group(5, 'label', 0, 1).lines.push({ p: o.p, net: f.net, own }); texts.push({ ...o.t, net: f.net, own }); taken.add(o.box, 9)
      flags.push({ i: f.i, box: o.box, at: f.at, net: f.net }); continue
    }
    const { c: _c, ...t } = cand[0]; void _c
    say(t)
    group(5, 'label', 0, 2).circles.push({ x: f.at.x, y: f.at.y, r: 0.3, net: f.net, own }); taken.add([f.at.x - 0.35, f.at.y - 0.35, f.at.x + 0.35, f.at.y + 0.35], 9)
    flags.push({ i: f.i, box: textBox(t), at: f.at, net: f.net })
  }

  // Namen der Versorgungen: hinter dem Balken; GND braucht keinen, andere Massen schon
  let crowded = 0
  s.symbols.forEach((y, i) => {
    const def = s.defs[y.def]
    if (!isPowerDef(def)) return
    if (/^GND$/i.test(y.value.trim())) return
    const b = bodies[i] ?? [y.at.x, y.at.y, y.at.x, y.at.y], cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, dx = cx - y.at.x, dy = cy - y.at.y
    const base = { t: y.value, size: 1.15, ink: 'power' as Ink, up: false, bold: true, net: symNet[i], own: OWN.sym + i, pale: false }
    const cand: { t: TextPrim; c: number }[] = []
    if (Math.abs(dx) > Math.abs(dy)) for (const [oy, c] of [[0, 0], [-1.1, 1], [1.1, 1]]) cand.push({ t: { ...base, x: dx > 0 ? b[2] + 0.4 : b[0] - 0.4, y: cy + 0.39 + oy, a: dx > 0 ? 's' : 'e' }, c })
    else {
      const yy = dy <= 0 ? b[1] - 0.55 : b[3] + 1.2
      for (const [a, x, c] of [['m', cx, 0], ['s', b[0], 0.5], ['e', b[2], 0.5]] as const) for (const k of [0, 1]) cand.push({ t: { ...base, x, y: yy + (dy <= 0 ? -1.2 : 1.2) * k, a }, c: c + k * 1.5 })
      cand.push({ t: { ...base, x: b[2] + 0.4, y: cy + 0.4, a: 's' }, c: 1.2 }, { t: { ...base, x: b[0] - 0.4, y: cy + 0.4, a: 'e' }, c: 1.2 })
    }
    for (const o of cand) o.c += taken.cost(textBox(o.t))
    cand.sort((p, q) => p.c - q.c); say(cand[0].t); parts[parts.findIndex(p => p.i === i)].label = textBox(cand[0].t)
  })

  // Bauteile: Bezeichner, Wert mit Zusätzen, Teilenummer
  type L = { t: string; size: number; ink: Ink; bold: boolean }
  for (const pb of parts) {
    if (!pb.ref) continue
    const y = s.symbols[pb.i], info = partInfo(y, s.defs[y.def]), own = OWN.sym + pb.i
    const cut = (t: string, n: number) => t.length > n ? t.slice(0, n - 1) + '…' : t
    const R: L = { t: pb.ref, size: 1.3, ink: 'ref', bold: true }, dnp: L[] = y.dnp ? [{ t: 'nicht bestückt', size: 0.95, ink: 'value', bold: false }] : []
    const v = (t: string, size = 1.15): L[] => t ? [{ t: cut(t, 34), size, ink: 'value', bold: false }] : []
    const mpn: L[] = info.mpn ? [{ t: cut(info.mpn, 30), size: 0.9, ink: 'dim', bold: false }] : []
    const full = [info.value, ...info.specs].join(' ')
    const variants: { l: L[]; c: number }[] = [{ l: [R, ...v(full), ...mpn, ...dnp], c: 0 }]
    if (info.specs.length > 1) variants.push({ l: [R, ...v(info.value), ...v(info.specs.join(' '), 1), ...mpn, ...dnp], c: 0.8 })
    if (mpn.length) variants.push({ l: [R, ...v(full), ...dnp], c: 2.5 })
    if (info.specs.length) variants.push({ l: [R, ...v(info.value), ...v(info.specs.join(' '), 1), ...dnp], c: 3 }, { l: [R, ...v(info.value), ...dnp], c: 5 })
    variants.push({ l: [{ ...R, size: 1.1 }, ...v(cut(info.value, 14), 0.95), ...dnp], c: 6 }, { l: [{ ...R, size: 1.1 }], c: 9 })
    const b = pb.body, X = pb.box, two = s.defs[y.def].pins.length <= 2, tall = X[3] - X[1] > X[2] - X[0], big = (b[2] - b[0]) > 12 && (b[3] - b[1]) > 8
    let best: { x: number; y: number; a: 's' | 'm' | 'e'; l: L[]; c: number } | null = null
    for (const vr of variants) {
      if (best !== null && (best as { c: number }).c <= vr.c) break
      const w = Math.max(...vr.l.map(t => textWidth(t.t, t.size))), h = vr.l.reduce((n, t) => n + t.size * 1.22, 0) - vr.l[vr.l.length - 1].size * 0.22
      const cy = (b[1] + b[3]) / 2 - h / 2
      const tryAt = (x: number, yy: number, a: 's' | 'm' | 'e', c: number, skip = -2) => {
        if (best && best.c <= vr.c + c) return
        const x0 = a === 's' ? x : a === 'm' ? x - w / 2 : x - w
        const cost = vr.c + c + taken.cost([x0 - 0.15, yy - 0.05, x0 + w + 0.15, yy + h + 0.1], skip)
        if (!best || cost < best.c) best = { x, y: yy, a, l: vr.l, c: cost }
      }
      // Stehende Zweipole: rechts, sonst links; liegende und ICs: darüber, sonst darunter
      const side = two && tall ? 0 : 1.2, above = two && tall ? 1.6 : 0
      const g = 0.7
      for (const [k, dc] of [[0, 0], [1.27, 0.5], [-1.27, 0.5], [2.54, 1.1], [-2.54, 1.1], [3.81, 1.8], [-3.81, 1.8]]) {
        tryAt(b[2] + g, cy + k, 's', side + dc); tryAt(b[0] - g, cy + k, 'e', side + 0.3 + dc)
        if (two && !tall) { tryAt((b[0] + b[2]) / 2 + k, b[1] - g - h, 'm', above + dc); tryAt((b[0] + b[2]) / 2 + k, b[3] + g, 'm', above + 0.3 + dc) }
      }
      for (const [k, dc] of [[0, 0], [1.4, 0.7], [2.8, 1.4], [5, 2.4]]) {
        tryAt(b[0], b[1] - g - h - k, 's', above + 0.1 + dc); tryAt(b[2], b[1] - g - h - k, 'e', above + 0.3 + dc)
        tryAt(b[0], b[3] + g + k, 's', above + 0.4 + dc); tryAt(b[2], b[3] + g + k, 'e', above + 0.5 + dc)
        if (X[1] < b[1] - 0.5 || X[3] > b[3] + 0.5) { tryAt(b[0], X[1] - g - h - k, 's', above + 0.6 + dc); tryAt(b[0], X[3] + g + k, 's', above + 0.8 + dc) }
      }
      if (big) for (const k of [0, 2.54, -2.54, 5.08, -5.08]) tryAt((b[0] + b[2]) / 2, cy + k, 'm', 1 + Math.abs(k) / 5, own)
    }
    if (!best) continue
    const f = best as { x: number; y: number; a: 's' | 'm' | 'e'; l: L[]; c: number }
    let yy = f.y, lb: Box | null = null
    for (const t of f.l) {
      const tp: TextPrim = { x: f.x, y: yy + UP * t.size, t: t.t, size: t.size, ink: t.ink, a: f.a, up: false, bold: t.bold, net: -1, own, pale: pb.pale }
      const tb = textBox(tp); if (taken.cost(pad(tb, -0.08), own) > 0) crowded++
      lb = join(lb, tb); texts.push(tp); yy += t.size * 1.22
    }
    if (lb) taken.add(lb, 9)
    pb.label = lb
  }

  // Rahmen: Blätter eines mehrseitigen Schaltplans und eingesetzte Schaltungsbausteine
  const frames: Frame[] = (s.sheets ?? []).map(b => ({ box: [b.x0, b.y0, b.x1, b.y1] as Box, title: b.name, kind: 'sheet' as const }))
  const blocks = new Map<string, Box>()
  const pbOf = new Map(parts.map(p => [p.i, p]))
  s.symbols.forEach((y, i) => { if (!y.place) return; const p = pbOf.get(i); if (p) { let b = join(blocks.get(y.place.group) ?? null, p.box); if (p.label) b = join(b, p.label); blocks.set(y.place.group, b) } })
  for (const [k, b0] of blocks) {
    // Versorgungen und Fähnchen, die im Rahmen hängen, gehören mit hinein
    let b = b0
    const reach = pad(b0, 4)
    const inside = (p: Vec2) => p.x > reach[0] && p.x < reach[2] && p.y > reach[1] && p.y < reach[3]
    for (const p of parts) if (!p.ref && inside(s.symbols[p.i].at)) { b = join(b, p.box); if (p.label) b = join(b, p.label) }
    for (const f of flags) if (inside(f.at)) b = join(b, f.box)
    const [id, first] = k.split(':')
    frames.push({ box: pad(b, 2.2), title: blockTitle(id) + (first ? ` · ${first}` : ''), kind: 'block' })
  }

  let box: Box | null = null
  for (const p of parts) { box = join(box, p.box); if (p.label) box = join(box, p.label) }
  for (const w of s.wires) box = join(join(box, [w.a.x, w.a.y, w.a.x, w.a.y]), [w.b.x, w.b.y, w.b.x, w.b.y])
  for (const f of flags) box = join(box, f.box)
  for (const t of texts) if (t.own === OWN.none) box = join(box, textBox(t))
  for (const f of frames) box = join(box, f.box)
  return { groups: [...groups.values()].sort((a, b) => a.z - b.z || a.fill - b.fill), texts, frames, parts, flags, dots, box, symNet, labelNet, pinNet, crowded }
}
/** Richtung ins Bauteil, wenn der Pin selbst keine Länge hat */
function dirIn(b: Box | null, a: Vec2): Vec2 {
  if (!b) return { x: 0, y: 0 }
  const d = [a.x - b[0], b[2] - a.x, a.y - b[1], b[3] - a.y], m = Math.min(...d.map(Math.abs)), i = d.findIndex(v => Math.abs(v) === m)
  return [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }][i]
}
