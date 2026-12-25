// Gemeinsame Teile der erzeugten Körper: Lage der Anschlüsse, Beinchen und Lötstellen, Beschriftung, Werte-Codes.
// Alle Bauteile rechnen in einem System mit Ursprung in der Körpermitte: x nach rechts, z nach unten im Bild (= Footprint-y), y nach oben.
import type { Board, Footprint, Pad } from '@core/model'
import { rotate } from '@core/geom'
import type { PkgInfo } from '@core/packages'
import { pinLayout, type PinBox } from '@core/pkgLayout'
import { normName } from '@core/pkgNames'
import { parseFarads } from '@core/export/passiveValues'
import { partOhm } from '@core/circuit/values'
import { inkOn, Kit, P, paint, type Paint } from './kit'

export interface PartCtx {
  /** Platinendicke in mm */
  thickness: number
  isGnd?: (net: number) => boolean
  /** Richtung zur nächsten Platinenkante im Bauteilsystem (Grad wie PkgInfo.open): für Klemmen und Stecker ohne bekannte Steckseite */
  edge?: number
  /** Herkunft der Platine; danach richtet sich, welches Pad einer Diode die Kathode ist */
  source?: Board['source']
  /** Derselbe Körper ist schon gezeichnet (ein Modul auf zwei Footprints): nur Anschlüsse, kein zweiter Körper */
  twin?: boolean
}

export interface Hole { x: number; z: number; /** Ausdehnung entlang x und z */ l: number; w: number }
/** Anschluss: Mitte und Ausdehnung des Pads, dazu die Bohrung */
export interface Pin { x: number; z: number; l: number; w: number; num: string; net: number; hole?: Hole; pad: Pad }

/** Sicht auf ein Bauteil: Baukasten, Maße und Anschlüsse in einem gedrehten System mit der Vorderseite bei +z */
export interface View { k: Kit; /** Drehung gegenüber dem Bauteil in Grad */ turn: number; L: number; D: number; H: number; pins: Pin[]; ep: Pin[]; pegs: Hole[] }
export interface Part extends View {
  f: Footprint; pk: PkgInfo; ctx: PartCtx
  /** Platinendicke */
  T: number
  /** „BIBLIOTHEK:NAME WERT" in Großschreibung */
  name: string
  /** Bauteil auf der Unterseite: Koordinaten sind gegenüber der Bibliothek an der x-Achse gespiegelt */
  flip: boolean
  root: Kit
}

const holeOf = (p: Pad, rot: number): Hole | undefined => {
  if (!p.drill) return undefined
  const rel = p.rot - rot, o = p.drill.off ? rotate(p.drill.off, rel) : { x: 0, y: 0 }, quer = Math.abs((rel % 180 + 180) % 180 - 90) < 45
  const d = p.drill.d, w = p.drill.w ?? p.drill.d
  return { x: p.local.x + o.x, z: p.local.y + o.y, l: quer ? w : d, w: quer ? d : w }
}

export function partOf(f: Footprint, pk: PkgInfo, ctx: PartCtx): Part {
  const flip = f.side === 'bottom', root = Kit.start(flip), lay = pinLayout(f), { cx, cy } = pk
  const pin = (b: PinBox): Pin => { const h = b.p.type === 'thru' ? holeOf(b.p, f.rot) : undefined; return { x: b.x - cx, z: b.y - cy, l: b.w, w: b.h, num: b.p.num, net: b.p.net, pad: b.p, ...(h ? { hole: { ...h, x: h.x - cx, z: h.z - cy } } : {}) } }
  const pegs = f.pads.filter(p => p.type === 'np_thru' && p.drill).map(p => { const h = holeOf(p, f.rot)!; return { ...h, x: h.x - cx, z: h.z - cy } })
  return { f, pk, ctx, T: ctx.thickness, name: normName(f.lib + ' ' + f.value), flip, root, k: root.at(cx, 0, cy), turn: 0, L: pk.l, D: pk.w, H: pk.h, pins: lay.pins.map(pin), ep: lay.ep.map(pin), pegs }
}

/** Sicht von der Seite, auf der die Vorderseite liegt. deg wie PkgInfo.open: 0 = +x, 90 = oben im Bild, 180 = −x, 270 = unten im Bild */
export function facing(p: Part, deg = 270): View {
  const t = Math.round(deg + 90), a = t * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), quer = Math.abs((t % 180 + 180) % 180 - 90) < 45
  const turn = <T extends { x: number; z: number; l: number; w: number }>(q: T): T => ({ ...q, x: q.x * c - q.z * s, z: q.x * s + q.z * c, ...(quer ? { l: q.w, w: q.l } : {}) })
  const pin = (q: Pin): Pin => ({ ...turn(q), ...(q.hole ? { hole: turn(q.hole) } : {}) })
  return { k: p.k.at(0, 0, 0, t), turn: t, L: quer ? p.D : p.L, D: quer ? p.L : p.D, H: p.H, pins: p.pins.map(pin), ep: p.ep.map(pin), pegs: p.pegs.map(turn) }
}
/** Steckseite: aus der Bauform, sonst zur Platinenkante, sonst die Seite, auf der der Körper am weitesten übersteht */
export function openSide(p: Part, need = 0.4): number {
  if (p.pk.open !== undefined) return p.pk.open
  if (p.ctx.edge !== undefined) return p.ctx.edge
  if (!p.pins.length) return 270
  const e = edges(p.pins), over = [p.L / 2 - e.x1, e.z0 + p.D / 2, e.x0 + p.L / 2, p.D / 2 - e.z1], best = over.indexOf(Math.max(...over))
  const sorted = [...over].sort((a, b) => b - a)
  // kein klarer Überstand: lange Seite nach vorn
  return sorted[0] - sorted[1] > need ? best * 90 : p.L >= p.D ? 270 : 0
}

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
export const edges = (v: { x: number; z: number; l: number; w: number }[]) => ({
  x0: Math.min(...v.map(p => p.x - p.l / 2)), x1: Math.max(...v.map(p => p.x + p.l / 2)), z0: Math.min(...v.map(p => p.z - p.w / 2)), z1: Math.max(...v.map(p => p.z + p.w / 2))
})
export const mean = (v: number[]) => v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0
export const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0 }
/** SMD-Pads einzeln, ohne Zusammenfassen gleicher Nummern; Flächen, die in einer größeren liegen (Lotpasten-Felder), fallen weg */
export function rawPads(p: Part): Pin[] {
  const all = p.f.pads.filter(q => q.type !== 'np_thru' && !q.drill && q.layers.some(l => l.endsWith('.Cu'))).map((q): Pin => { const quer = Math.abs(((q.rot - p.f.rot) % 180 + 180) % 180 - 90) < 45; return { x: q.local.x - p.pk.cx, z: q.local.y - p.pk.cy, l: quer ? q.size.y : q.size.x, w: quer ? q.size.x : q.size.y, num: q.num, net: q.net, pad: q } })
  return all.filter(a => !all.some(b => b !== a && b.l * b.w > a.l * a.w * 1.5 && Math.abs(a.x - b.x) + a.l / 2 <= b.l / 2 + 0.05 && Math.abs(a.z - b.z) + a.w / 2 <= b.w / 2 + 0.05))
}
/** Läuft die Anschlussreihe (bzw. laufen beide Reihen) entlang x? Gezählt werden die verschiedenen Lagen, nicht die Pad-Größen. */
export function rowsAlongX(p: { pins: Pin[]; L: number; D: number }): boolean {
  const n = (k: 'x' | 'z') => new Set(p.pins.map(q => Math.round((q.hole ?? q)[k] * 4))).size, x = n('x'), z = n('z')
  if (x !== z) return x > z
  // 2 × 2 Anschlüsse: die Reihen liegen am größeren Abstand; bei Gleichstand entscheidet der Körper
  const s = (k: 'x' | 'z') => { const v = p.pins.map(q => (q.hole ?? q)[k]); return v.length ? Math.max(...v) - Math.min(...v) : 0 }, d = s('x') - s('z')
  return p.pins.length === 4 ? (Math.abs(d) > 0.3 ? d < 0 : p.L > p.D) : Math.abs(d) > 0.3 ? d > 0 : p.L >= p.D
}
export const isPin1 = (p: Pin) => /^(?:1|A1|\+)$/i.test(p.num)

// ---------- Anschlüsse ----------

export interface LegOpts { k?: Paint; shape?: 'round' | 'square' | 'flat'; only?: (p: Pin) => boolean; /** Anteil des Bohrdurchmessers */ fill?: number; /** Dicke in mm statt fill */ d?: number; long?: number }
/** Stifte durch die Platine: von `top` bis unter die Platine, mit Lötkegel auf der Gegenseite */
export function legs(v: View, T: number, top: number | ((p: Pin) => number), o: LegOpts = {}): void {
  for (const p of v.pins) {
    if (!p.hole || o.only && !o.only(p)) continue
    leg(v, p, T, typeof top === 'number' ? top : top(p), o)
  }
}
export function leg(v: View, p: Pin, T: number, top: number, o: LegOpts = {}): void {
  const h = p.hole!, d = Math.min(h.l, h.w), long = Math.max(h.l, h.w), k = o.k ?? P.tin, below = -(T + (o.long ?? clamp(0.7 + d * 0.5, 0.9, 1.6)))
  const t = o.d ?? clamp(d * (o.fill ?? (d > 1.5 ? 0.7 : 0.76)), 0.2, 4)
  if (long > d + 0.25) v.k.box(k, h.l > h.w ? long * 0.8 : Math.min(d * 0.5, 0.5), top - below, h.l > h.w ? Math.min(d * 0.5, 0.5) : long * 0.8, h.x, below, h.z, 0.04)
  else if (o.shape === 'flat') v.k.box(k, t, top - below, Math.min(0.45, t * 0.55), h.x, below, h.z, 0.03)
  else if (o.shape === 'square') v.k.box(k, t * 0.84, top - below, t * 0.84, h.x, below, h.z, 0.05)
  else v.k.cyl(k, t / 2, top - below, h.x, below, h.z, 0, 8)
  joint(v, p, T, long > d + 0.25 ? d * 0.4 : t / 2)
}
/** Lötkegel auf der Gegenseite der Platine */
export function joint(v: View, p: Pin, T: number, r: number): void {
  const h = p.hole!, R = Math.max(r * 1.35, Math.min(p.l, p.w) * 0.45), H = clamp(0.4 + r * 0.7, 0.4, 0.9)
  if (Math.min(p.l, p.w) < Math.min(h.l, h.w) + 0.1) return
  v.k.turn(P.solder, [[r * 1.02, -T - H], [r + (R - r) * 0.35, -T - H * 0.42], [R, -T]], h.x, 0, h.z, 12)
}
/** Führungszapfen in unbeschichteten Bohrungen (Stecker, Taster); große Löcher sind Schraublöcher und bleiben frei */
export function pegs(v: View, T: number, k: Paint = P.black, max = 2.3): void {
  for (const h of v.pegs) { const d = Math.min(h.l, h.w); if (d >= 0.5 && d <= max && Math.abs(h.l - h.w) < 0.2) v.k.cyl(k, d / 2 - 0.04, T * 0.85 + 0.1, h.x, -T * 0.85, h.z, 0, 12) }
}

/** Seite des Körpers, an der ein Anschluss sitzt: Winkel für Kit.at (x zeigt nach außen), Abstand Mitte–Pad-Außenkante, Körperkante, Lage quer */
export function sideOf(p: Pin, l: number, w: number): { deg: number; out: number; mid: number; edge: number; along: number; width: number; x: (d: number) => number; z: (d: number) => number } {
  const inX = Math.abs(p.x) - l / 2 >= Math.abs(p.z) - w / 2, s = (inX ? Math.sign(p.x) : Math.sign(p.z)) || 1
  const mid = inX ? Math.abs(p.x) : Math.abs(p.z), len = inX ? p.l : p.w
  return { deg: inX ? (s > 0 ? 0 : 180) : s > 0 ? -90 : 90, out: mid + len / 2, mid, edge: inX ? l / 2 : w / 2, along: inX ? p.z : p.x, width: inX ? p.w : p.l, x: d => inX ? s * d : p.x, z: d => inX ? p.z : s * d }
}
/** übliche Breite eines Beinchens auf seinem Pad */
export const leadWidth = (pad: number) => pad > 1.5 ? pad * 0.82 : Math.max(Math.min(pad, 0.1), pad * 0.7)

export interface LeadOpts { l?: number; w?: number; /** Höhe, in der die Beine aus dem Körper kommen */ y?: number; t?: number; form?: 'gull' | 'flat' | 'j'; k?: Paint; only?: (p: Pin) => boolean; width?: (pad: number) => number }
/** Beinchen zu allen SMD-Pads. Sie enden wie in echt kurz vor der Pad-Außenkante; Pads unter dem Körper bekommen eine Kontaktfläche. */
export function leads(v: View, o: LeadOpts = {}): void {
  const l = o.l ?? v.L, w = o.w ?? v.D, y = o.y ?? v.H * 0.45, k = o.k ?? P.tin
  for (const p of v.pins) {
    if (p.hole || o.only && !o.only(p)) continue
    const s = sideOf(p, l, w), wd = (o.width ?? leadWidth)(s.width), t = o.t ?? clamp(wd * 0.5, 0.1, 0.22), len = 2 * (s.out - s.mid)
    const reach = s.out - Math.min(0.42, len * 0.26) - s.edge, c = v.k.at(s.x(s.edge), 0, s.z(s.edge), s.deg)
    if (reach < 0.1) { const dep = Math.min(len * 0.7, 0.6, s.edge * 0.8); c.box(k, dep, Math.min(0.2, Math.max(0.08, y)), wd, -dep / 2 + 0.012, 0, 0, 0.01); continue }
    if (o.form === 'flat' || y < t * 1.6) { c.sheet(k, [[-0.12, t / 2], [reach, t / 2]], t, wd); continue }
    const foot = clamp(reach * 0.5, Math.min(0.12, reach * 0.4), 0.7), b = reach - foot, a = Math.max(b * 0.45, b - Math.min(y * 0.35, 0.35))
    c.sheet(k, [[-0.12, y], [a, y], [b, t / 2], [reach, t / 2]], t, wd)
  }
}
/** J-förmig unter den Körper gebogene Beinchen */
export function jLeads(v: View, y: number, o: { k?: Paint; t?: number; only?: (p: Pin) => boolean; l?: number; w?: number; reach?: number } = {}): void {
  for (const p of v.pins) {
    if (p.hole || o.only && !o.only(p)) continue
    const s = sideOf(p, o.l ?? v.L, o.w ?? v.D), wd = leadWidth(s.width), t = o.t ?? 0.2
    const x = clamp(s.out - s.edge - 0.25, 0.12, o.reach ?? 0.5), c = v.k.at(s.x(s.edge), 0, s.z(s.edge), s.deg)
    c.sheet(o.k ?? P.tin, [[-0.1, y], [x - t / 2, y], [x - t / 2, t * 0.9], [x - t * 1.4, t / 2], [Math.max(x - 1.4, -s.edge * 0.7), t / 2]], t, wd)
  }
}

// ---------- Beschriftung ----------

/** Lange Typbezeichnungen wie eine Laserbeschriftung in höchstens drei Zeilen teilen – so, dass die Schrift im Feld l × w am größten wird */
export function marking(text: string, l: number, w: number, maxLines = 3): string[] {
  const s = text.trim().replace(/\s+/g, ' ')
  if (!/[A-Za-z0-9]/.test(s) || /^(?:~|REF\*\*|VALUE|\$\{.*\})$/i.test(s)) return []
  const size = (n: number, chars: number) => Math.min(w / (n * 1.16), l / (Math.max(2, chars) * 0.58))
  let best = [s], score = size(1, s.length) * 1.12
  // Trennstellen mit Güte: am besten an Trennzeichen, dann hinter einer Zahl („STM32F405 | RGT6"), zuletzt vor einer Zahl oder in der Mitte
  const cuts = new Map<number, number>()
  for (let i = 2; i < s.length - 1; i++) {
    const a = s[i - 1], b = s[i], z = (c: string) => /[0-9]/.test(c)
    if (/[-_/ ,]/.test(a) || /[_/ ]/.test(b)) cuts.set(i, 1); else if (/[a-z]/.test(a) && /[A-Z]/.test(b)) cuts.set(i, 0.95); else if (z(a) && /[A-Za-z]/.test(b)) cuts.set(i, 0.9); else if (/[A-Za-z]/.test(a) && z(b)) cuts.set(i, 0.8)
  }
  if (s.length > 7 && ![...cuts.keys()].some(c => Math.abs(c - s.length / 2) < s.length * 0.2)) cuts.set(Math.ceil(s.length / 2), 0.55)
  const clean = (t: string) => t.replace(/^[-_/ ,]+|[-_/ ,]+$/g, '')
  const tryIt = (at: number[]) => {
    const q = [0, ...at].map((a, i) => clean(s.slice(a, at[i] ?? s.length))).filter(Boolean); if (q.length < 2) return
    const sc = size(q.length, Math.max(...q.map(x => x.length))) * at.reduce((v, i) => v * cuts.get(i)!, 1) * (Math.min(...q.map(x => x.length)) < 2 ? 0.7 : 1)
    if (sc > score * 1.02) { score = sc; best = q }
  }
  const list = [...cuts.keys()].slice(0, 14)
  if (maxLines > 1) for (const a of list) { tryIt([a]); if (maxLines > 2 && s.length > 9) for (const b of list) if (b > a) tryIt([a, b]) }
  return best
}

export interface MarkOpts {
  /** Feld l (x) × w (z) um x, z – im System von `view`, sonst im Bauteilsystem */
  l?: number; w?: number; x?: number; z?: number; view?: View
  on?: Paint; ink?: number; bold?: boolean; max?: number; lines?: string[]; maxLines?: number
  /** Leserichtung vorgeben (Bibliotheksansicht) */
  turn?: number
}
/** Beschriftung auf der Oberseite in Höhe y. Der Text läuft längs der langen Seite; Pin 1 liegt dann wie bei echten Bausteinen links unten. */
export function mark(p: Part, y: number, o: MarkOpts = {}): void {
  const v = o.view ?? p, a = v.turn * Math.PI / 180, c = Math.round(Math.cos(a)), e = Math.round(Math.sin(a)), quer = e !== 0
  const u = o.x ?? 0, t = o.z ?? 0, fl = o.l ?? v.L * 0.78, fw = o.w ?? v.D * 0.7, l = quer ? fw : fl, w = quer ? fl : fw
  const one = p.pins.find(isPin1) ?? p.pins[0], x1 = one ? one.x : -1, z1 = one ? one.z * (p.flip ? -1 : 1) : -1
  const turn = o.turn ?? (w > l * 1.2 ? (x1 > 0.05 && z1 > 0 ? 90 : -90) : l > w * 1.2 && x1 > 0 && z1 < 0 ? 180 : 0), up = Math.abs(turn) === 90
  const L = up ? w : l, W = up ? l : w
  p.k.text({ lines: o.lines ?? marking(p.f.value, L, W, o.maxLines), l: L, w: W, x: u * c + t * e, y, z: -u * e + t * c, turn, on: o.on, ink: o.ink, bold: o.bold, max: o.max ?? 3.2 })
}
/** Punkt an der Ecke von Anschluss 1 */
export function dot(p: Part, y: number, l = p.L, w = p.D, on: Paint = P.epoxy): void {
  const a = p.pins.find(isPin1); if (!a || Math.min(l, w) < 1) return
  const r = clamp(Math.min(l, w) * 0.05, 0.07, 0.55), i = r * 2.2 + Math.min(l, w) * 0.03
  // zuerst die Seite, an der der Anschluss sitzt, dann dessen Lage längs der Seite
  p.k.cyl(paint(inkOn(on), 'matt'), r, 0.004, clamp(a.x, -l / 2 + i, l / 2 - i), y - 0.001, clamp(a.z, -w / 2 + i, w / 2 - i), 0, 18)
}

// ---------- Werte lesen ----------

/** Aufdruck eines SMD-Widerstands: „103", „4991", „4R7", „R050"; leer, wenn der Wert sich nicht sicher lesen lässt */
export function ohmCode(value: string): string {
  const v = partOhm(value)
  if (v === undefined || !Number.isFinite(v) || v < 0) return ''
  if (v === 0) return '0'
  if (v < 0.9995) return 'R' + (v.toFixed(4).slice(2).replace(/0$/, '') || '0')
  const digits = (n: number) => +(v.toPrecision(n)) === +v.toPrecision(6)
  const n = digits(2) ? 2 : digits(3) ? 3 : 0
  if (!n) return ''
  if (v < (n === 2 ? 10 : 100)) { const s = v.toFixed(n === 2 ? 1 : v < 10 ? 2 : 1); return s.replace('.', 'R') }
  const e = Math.floor(Math.log10(v) + 1e-9) - n + 1
  return e > 9 ? '' : String(Math.round(v / 10 ** e)) + e
}
/** Aufdruck einer Drossel: „100" = 10 µH, „4R7" = 4,7 µH, „R47" = 0,47 µH */
export function henryCode(value: string): string {
  const s = value.trim().replace(',', '.'), F: Record<string, number> = { n: 1e-3, u: 1, 'µ': 1, 'μ': 1, m: 1e3 }
  const m = /^(\d+)([nuµμmR])(\d+)\s*H?(?![A-Za-z0-9])/.exec(s) ?? /^(\d+(?:\.\d+)?)\s*([nuµμm])()H?(?![A-Za-z0-9])/i.exec(s)
  if (!m) return ''
  const v = parseFloat(m[3] ? `${m[1]}.${m[3]}` : m[1]) * (m[2] === 'R' ? 1 : F[m[2]] ?? F[m[2].toLowerCase()])
  if (!(v > 0)) return ''
  if (v < 1) return 'R' + (v.toFixed(3).slice(2).replace(/0+$/, '').padEnd(2, '0'))
  if (v < 10) return +v.toFixed(1) === +v.toFixed(3) ? v.toFixed(1).replace('.', 'R') : ''
  const e = Math.floor(Math.log10(v) + 1e-9) - 1, d = v / 10 ** e
  return Math.abs(d - Math.round(d)) < 1e-6 ? String(Math.round(d)) + e : ''
}
/** Kapazität und Spannung für den Aufdruck eines Elkos: ["470", "25V"]; leer, wenn der Wert eine Typnummer ist */
export function capText(value: string): string[] {
  const s = value.trim().replace(/(\d),(\d)/g, '$1.$2').replace(/(\d)\s*[uU][fF]?/, '$1u'), c = parseFarads(s) ?? parseFarads(s.replace(/[_ -]+(?=\d)/, '/'))
  if (!c) return []
  const uf = c.value * 1e6, volts = c.volts ?? +(/(\d+(?:\.\d+)?)\s*V(?![A-Za-z])/i.exec(s)?.[1] ?? 0)
  return [uf >= 0.1 ? String(+uf.toPrecision(3)) : String(+(uf * 1000).toPrecision(3)) + 'n', ...(volts ? [`${volts}V`] : [])]
}

const LED: [RegExp, number][] = [
  [/(?:^|[^A-Z])(?:RGB|WS28|SK68|APA10)/, 0], [/(?:^|[^A-Z])(?:RED|ROT|ROTE?R?)(?![A-Z])/, 0xff2e22], [/(?:^|[^A-Z])(?:GREEN|GR(?:Ü|UE)N|GRN)(?![A-Z])/, 0x2fd457], [/(?:^|[^A-Z])(?:BLUE|BLAU)(?![A-Z])/, 0x2f6dff],
  [/(?:^|[^A-Z])(?:YELLOW|GELB|YEL)(?![A-Z])/, 0xffd21f], [/(?:^|[^A-Z])(?:ORANGE|AMBER)(?![A-Z])/, 0xff8a1f], [/(?:^|[^A-Z])(?:WHITE|WEI(?:SS|ß)|WARMWHITE)(?![A-Z])/, 0xfff3c4], [/IRBLACK|(?:^|[^A-Z])IR(?![A-Z])/, 0x2a1c24]
]
/** Farbe einer LED aus Wert oder Bauform; undefined = nicht angegeben (die Linse bleibt dann klar) */
export function ledColor(p: Part): number | undefined {
  for (const t of [normName(p.f.value), normName(p.f.lib)]) for (const [re, c] of LED) if (re.test(t)) return c || undefined
  return undefined
}

/** Anschluss, an dem der Ring einer Diode sitzt. Gleiche Regel wie in der Schaltungssimulation: Pad-Namen zuerst, dann KiCad/EasyEDA 1 = Kathode, sonst 1 = Anode. */
export function cathode(p: Part): Pin {
  const [a, b] = [p.pins[0], p.pins[1] ?? p.pins[0]]
  const k = p.pins.find(q => /^(?:K|C|-|CATHODE|KATHODE|KA)$/i.test(q.num)); if (k) return k
  const an = p.pins.find(q => /^(?:A|\+|ANODE)$/i.test(q.num)); if (an) return p.pins.find(q => q !== an) ?? an
  const one = p.pins.find(q => q.num === '1') ?? a, src = p.ctx.source ?? (p.f.lib.includes(':') ? 'kicad' : 'altium')
  return src === 'altium' ? p.pins.find(q => q !== one) ?? b : one
}
/** Pluspol von Elko und Tantal */
export const plusPin = (p: Part): Pin => p.pins.find(q => /^(?:\+|A|P|POS|ANODE)$/i.test(q.num)) ?? (() => { const n = p.pins.find(q => /^(?:-|K|C|N|NEG)$/i.test(q.num)); return n ? p.pins.find(q => q !== n) : undefined })() ?? p.pins.find(q => q.num === '1') ?? p.pins[0]

/** Zweipoler: Kontakte entlang x, `first` liegt bei −x. Der Körper bleibt in seiner Mitte. */
export function twoPole(p: Part, first: Pin = p.pins.find(isPin1) ?? p.pins[0]): View {
  const other = p.pins.find(q => q !== first && q.num !== first.num) ?? p.pins.find(q => q !== first) ?? first
  const dx = other.x - first.x, dz = other.z - first.z
  // facing dreht −z… nach vorn; hier soll +x vom ersten zum zweiten Anschluss zeigen
  return facing(p, Math.abs(dx) >= Math.abs(dz) ? (dx >= 0 ? 270 : 90) : dz >= 0 ? 180 : 0)
}

/** Farbring-Farben nach IEC 60062 */
const RING = [0x101010, 0x6b3a16, 0xc4231b, 0xe0701a, 0xe8c81c, 0x2a8a3e, 0x2454b8, 0x7a3aa8, 0x7d8084, 0xf0efe9]
/** Ringe eines Widerstands: Ziffern, Multiplikator und – nur wenn sie im Wert steht – die Toleranz. Leer bei unbekanntem Wert. */
export function ohmRings(value: string): number[] {
  const v = partOhm(value)
  if (v === undefined || !(v > 0)) return v === 0 ? [RING[0]] : []
  const tol = +(/(\d+(?:[.,]\d+)?)\s*%/.exec(value)?.[1].replace(',', '.') ?? 0), n = +v.toPrecision(2) === +v.toPrecision(6) && !(tol && tol <= 2) ? 2 : 3
  if (+v.toPrecision(n) !== +v.toPrecision(6)) return []
  const e = Math.floor(Math.log10(v) + 1e-9) - n + 1, d = String(Math.round(v / 10 ** e)); if (e > 9 || e < -2 || d.length !== n) return []
  const T: Record<string, number> = { '1': RING[1], '2': RING[2], '0.5': RING[5], '0.25': RING[6], '0.1': RING[7], '5': 0xcf9f2e, '10': 0xc9cccf }
  return [...[...d].map(c => RING[+c]), e === -1 ? 0xcf9f2e : e === -2 ? 0xc9cccf : RING[e], ...(T[String(tol)] ? [T[String(tol)]] : [])]
}

/** Weg eines gebogenen Anschlussdrahts */
