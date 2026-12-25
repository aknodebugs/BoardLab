// EAGLE/Fusion: Grundbausteine der Platinendatei – Zahlen und Maße, Drehangaben, Lagen und Zeichenobjekte.
// Koordinaten der Datei: mm, y nach oben, Winkel gegen den Uhrzeigersinn. Alles hier rechnet noch in diesem System
// („Bibliothekskoordinaten"); auf die Platine gesetzt wird mit einer Lage (Place).
import type { Shape, Vec2 } from '../model'
import { add, arcPoints, dist, rotate } from '../geom'
import { all, type XmlNode } from './xml'

export const num = (v: string | undefined, d = 0): number => { const n = v === undefined || v.trim() === '' ? NaN : Number(v); return Number.isFinite(n) ? n : d }
const UNIT: Record<string, number> = { mm: 1, mic: 0.001, mil: 0.0254, inch: 25.4, in: 25.4 }
/** Maß mit Einheit wie in den Entwurfsregeln („10mil", „0.35mm"); ohne Einheit gilt mm */
export const len = (v: string | undefined, d = 0): number => {
  const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*(mm|mic|mil|inch|in)?\s*$/i.exec(v ?? '')
  return m ? Number(m[1]) * UNIT[(m[2] ?? 'mm').toLowerCase()] : d
}
export const r4 = (v: number) => Math.round(v * 1e4) / 1e4
export const norm = (a: number) => { const r = ((a % 360) + 360) % 360; return Math.abs(r - 360) < 1e-6 ? 0 : r }
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(Math.max(lo, hi), v))
/** Ja/Nein-Angabe; fehlt sie, gilt d */
export const yes = (v: string | undefined, d: boolean) => v === undefined ? d : !/^(no|off|false|0)$/i.test(v)

/** Drehangabe „R90", „MR180", „SR45": Winkel, gespiegelt (Unterseite), S = Text darf auf dem Kopf stehen */
export interface Rot { a: number; m: boolean; s: boolean }
export const rotOf = (v: string | undefined): Rot => { const m = /^([MS]*)R(-?[\d.]+)$/i.exec((v ?? '').trim()); return m ? { a: norm(num(m[2])), m: /M/i.test(m[1]), s: /S/i.test(m[1]) } : { a: 0, m: false, s: false } }

// ---------- Lage eines Bauteils ----------

/** Lage auf der Platine. Bauteilkoordinaten sind auf der Unterseite an der x-Achse gespiegelt (wie bei allen Importen). */
export interface Place { at: Vec2; rot: number; back: boolean; /** Texte des Bauteils dürfen auf dem Kopf stehen */ spin: boolean }
export const FREE: Place = { at: { x: 0, y: 0 }, rot: 0, back: false, spin: false }
/** „MR90": zuerst um 90° drehen, dann an der y-Achse spiegeln – in Bauteilkoordinaten der Unterseite eine Drehung um 180° − 90° */
export const placeOf = (x: number, y: number, r: Rot): Place => ({ at: { x, y: -y }, rot: norm(r.m ? 180 - r.a : r.a), back: r.m, spin: r.s })
/** Bibliothekskoordinate → Bauteilkoordinate */
export const local = (p: Vec2, c: Place): Vec2 => ({ x: p.x, y: c.back ? p.y : -p.y })
/** Bauteilkoordinate → Platine */
export const world = (l: Vec2, c: Place): Vec2 => add(rotate(l, c.rot), c.at)
export const mapShape = (s: Shape, f: (p: Vec2) => Vec2): Shape => s.t === 'line' ? { ...s, a: f(s.a), b: f(s.b) } : s.t === 'arc' ? { ...s, a: f(s.a), m: f(s.m), b: f(s.b) } : s.t === 'circle' ? { ...s, c: f(s.c) } : { ...s, pts: s.pts.map(f) }

// ---------- Lagen ----------

/** Lagenkennungen des neuen Fusion-Formats (bis 64 Kupferlagen) → Nummern des bisherigen Formats */
const NEW_ID: Record<string, string> = {
  ct: '1', cb: '16', cp: '17', cv: '18', cu: '19', m1: '20', s1: '21', s2: '22', s3: '25', s4: '26', s5: '27', s6: '28', o1: '29', o2: '30', o3: '31', o4: '32', o5: '33', o6: '34', o7: '35', o8: '36',
  m2: '37', m3: '38', e1: '39', e2: '40', e3: 'restrict', e4: '43', m4: '44', m5: '45', m6: '46', d1: '47', d2: '48', d3: '49', d4: '51', d5: '52'
}
export const isNewId = (id: string) => /^(c(t|b|p|v|u|\d+)|[smoed]\d+)$/.test(id)
/** einheitliche Lagenkennung; Innenlagen 2–15 behalten ihre Nummer, c16–c63 ihren neuen Namen (16 ist die Unterseite) */
export const layerId = (id: string | undefined): string => { const t = (id ?? '').trim(); return NEW_ID[t] ?? (/^c([2-9]|1[0-5])$/.test(t) ? t.slice(1) : t) }
/** Rang einer Kupferlage von oben nach unten; NaN, wenn es keine ist */
export const cuRank = (id: string): number => id === '16' ? 1000 : /^([1-9]|1[0-5])$/.test(id) ? +id : /^c\d+$/.test(id) ? +id.slice(1) : NaN
/** Lagenpaare oben/unten: Ein gespiegeltes Bauteil tauscht sie, Innenlagen bleiben */
const FLIP = new Map<string, string>([['1', '16'], ...[21, 23, 25, 27, 29, 31, 33, 35, 37, 39, 41, 51, 53, 57, 59].map((n): [string, string] => [String(n), String(n + 1)])].flatMap(([a, b]) => [[a, b], [b, a]] as [string, string][]))
export const flipId = (id: string) => FLIP.get(id) ?? id

/** Zeichenlagen, die es auf der Platine gibt. Kupfer, Umriss (20), Fräsen (46) und Sperrflächen (39–43) laufen eigens. */
export const LAYER: Record<string, string> = {
  21: 'F.SilkS', 22: 'B.SilkS', 25: 'F.SilkS', 26: 'B.SilkS', 27: 'F.Fab', 28: 'B.Fab', 29: 'F.Mask', 30: 'B.Mask', 31: 'F.Paste', 32: 'B.Paste', 35: 'F.Adhes', 36: 'B.Adhes',
  37: 'Cmts.User', 38: 'Cmts.User', 47: 'Dwgs.User', 48: 'Dwgs.User', 49: 'Cmts.User', 51: 'F.Fab', 52: 'B.Fab'
}
/** Hilfslagen, die nur Symbole des Programms zeigen (Luftlinien, Ursprünge, Bohrsymbole) */
export const SYMBOLS = new Set(['17', '18', '19', '23', '24', '44', '45'])

// ---------- Zeichenobjekte ----------

/** Zeichenobjekt in Bibliothekskoordinaten */
export interface Prim { id: string; shape: Shape; /** Vieleck: ausgespart statt gefüllt, bzw. Gitter mit diesem Linienabstand */ cutout?: boolean; hatch?: number; /** nur diese Kupferlagen sind gesperrt */ only?: string[] }

/** Punkt mitten auf dem Bogen von a nach b mit dem Winkel curve (positiv = gegen den Uhrzeigersinn) */
const arcMid = (a: Vec2, b: Vec2, curve: number): Vec2 => { const t = Math.tan(curve * Math.PI / 720) / 2; return { x: (a.x + b.x) / 2 + (b.y - a.y) * t, y: (a.y + b.y) / 2 - (b.x - a.x) * t } }
/** Eckpunkte eines Vielecks samt Bögen als Kantenzug ohne doppelten Endpunkt */
export function vertices(n: XmlNode): Vec2[] {
  const v = all(n, 'vertex').map(k => ({ x: num(k.a.x), y: num(k.a.y), c: num(k.a.curve) })), out: Vec2[] = []
  if (v.length > 1 && dist(v[0], v[v.length - 1]) < 1e-6) v.pop()
  v.forEach((p, i) => {
    const q = v[(i + 1) % v.length], a = { x: p.x, y: p.y }
    if (Math.abs(p.c) > 1e-6 && dist(p, q) > 1e-6) out.push(...arcPoints(a, arcMid(p, q, p.c), { x: q.x, y: q.y }).slice(0, -1)); else out.push(a)
  })
  return out
}
/** Bogen mit geraden Enden (cap="flat") als Fläche: ein Stück Ring */
function flatArc(a: Vec2, b: Vec2, curve: number, w: number): Vec2[] {
  const t = 2 * Math.tan(curve * Math.PI / 360), c = { x: (a.x + b.x) / 2 - (b.y - a.y) / t, y: (a.y + b.y) / 2 + (b.x - a.x) / t }, r = dist(a, c), p = arcPoints(a, arcMid(a, b, curve), b)
  const ring = (d: number) => p.map(q => ({ x: c.x + (q.x - c.x) * d / r, y: c.y + (q.y - c.y) * d / r }))
  return [...ring(r + w / 2), ...ring(Math.max(0, r - w / 2)).reverse()]
}
/** Zeichenobjekt eines Elements; undefined, wenn es keines ist (oder keine Ausdehnung hat) */
export function primOf(n: XmlNode): Prim | undefined {
  const id = layerId(n.a.layer), P = (x: string, y: string): Vec2 => ({ x: num(n.a[x]), y: num(n.a[y]) }), w = Math.max(0, num(n.a.width))
  const key = Object.keys(n.a).find(k => /restrict/i.test(k)), only = id === 'restrict' && key ? { only: n.a[key].split(/[\s,;]+/).map(layerId).filter(Boolean) } : {}
  const as = (shape: Shape, more: Partial<Prim> = {}): Prim => ({ id, shape, ...more, ...only })
  if (n.tag === 'wire') {
    const a = P('x1', 'y1'), b = P('x2', 'y2'), c = num(n.a.curve)
    if (dist(a, b) < 1e-9 && !w) return undefined
    if (Math.abs(c) < 1e-6 || dist(a, b) < 1e-9) return as({ t: 'line', a, b, w })
    return n.a.cap === 'flat' && w > 0 ? as({ t: 'poly', pts: flatArc(a, b, c, w), w: 0, fill: true }) : as({ t: 'arc', a, m: arcMid(a, b, c), b, w })
  }
  if (n.tag === 'circle') {
    const c = P('x', 'y'), r = Math.abs(num(n.a.radius))
    if (!(r + w > 0)) return undefined
    // Breite 0 heißt gefüllt; eine Linie, die breiter ist als der Kreis, schließt das Loch in der Mitte
    return as(!w || w / 2 >= r ? { t: 'circle', c, r: r + w / 2, w: 0, fill: true } : { t: 'circle', c, r, w, fill: false })
  }
  if (n.tag === 'rectangle') {
    const p = P('x1', 'y1'), q = P('x2', 'y2'), c = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, hw = Math.abs(q.x - p.x) / 2, hh = Math.abs(q.y - p.y) / 2, a = rotOf(n.a.rot)
    if (!(hw > 0 && hh > 0)) return undefined
    // rotate() dreht bei y nach unten; hier zeigt y nach oben, also mit umgekehrtem Vorzeichen
    return as({ t: 'poly', pts: [{ x: -hw, y: -hh }, { x: hw, y: -hh }, { x: hw, y: hh }, { x: -hw, y: hh }].map(v => add(rotate(v, a.m ? a.a : -a.a), c)), w: 0, fill: true })
  }
  if (/^poly/.test(n.tag)) {
    // neuere Fusion-Fassungen kennen außer <polygon> weitere Vielecke; sie zählen wie ein gefülltes
    const pts = vertices(n); if (pts.length < 3) return undefined
    const pour = n.a.pour ?? 'solid'
    return as({ t: 'poly', pts, w, fill: true }, pour === 'cutout' ? { cutout: true } : pour === 'hatch' ? { hatch: num(n.a.spacing) || 1.27 } : {})
  }
  return undefined
}
/** Elemente, die eine Form zeichnen – taucht ein anderes mit einer Lage auf, kennt BoardLab es nicht */
export const DRAWN = /^(wire|circle|rectangle|poly.*)$/

/** Linien eines Gitters im Vieleck: Umriss und Striche in beiden Richtungen, Abstand `gap` */
export function hatchLines(pts: Vec2[], gap: number, w: number): Shape[] {
  const out: Shape[] = pts.map((a, i) => ({ t: 'line', a, b: pts[(i + 1) % pts.length], w }))
  for (const turn of [false, true]) {
    const p = turn ? pts.map(q => ({ x: q.y, y: q.x })) : pts, back = (x: number, y: number): Vec2 => turn ? { x: y, y: x } : { x, y }
    const y0 = Math.min(...p.map(q => q.y)), y1 = Math.max(...p.map(q => q.y)), step = Math.max(gap, w, 0.05)
    for (let y = Math.ceil(y0 / step) * step; y < y1; y += step) {
      const xs: number[] = []
      p.forEach((a, i) => { const b = p[(i + 1) % p.length]; if ((a.y > y) !== (b.y > y)) xs.push(a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y)) })
      xs.sort((a, b) => a - b)
      for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > 1e-6) out.push({ t: 'line', a: back(xs[i], y), b: back(xs[i + 1], y), w })
    }
  }
  return out
}
