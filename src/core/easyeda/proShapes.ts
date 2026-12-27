// EasyEDA Pro: Pfade, Bilder und Texte der Datei → Geometrie in mm (y nach unten).
// Maße der Datei sind mil, y zeigt nach oben, Winkel gegen den Uhrzeigersinn.
import type { TextItem, Vec2 } from '../model'
import { arcSteps, circlePoints, evenOdd, keyhole, rotate, unionPolys } from '../geom'
import { wildTurn } from '../import/number'
import { textStrokes } from '../export/strokeFont'

export const MIL = 0.0254
export type Rec = Record<string, unknown>
export const num = (v: unknown, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d }
export const str = (v: unknown) => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : ''
/** Mehr als 4e6 (gut 100 m) ist eine beschädigte Zahl; die Flächenrechnung käme damit nicht zurecht. Begrenzt statt auf 0 gesetzt, damit das Teil auffällt und wegfällt (import/usable.ts). */
const sane = (v: unknown) => { const n = Number(v); return Number.isNaN(n) ? 0 : Math.max(-4e6, Math.min(4e6, n)) }
export const mm = (v: unknown) => sane(v) * MIL
/** Punkt aus der Datei (mil, y nach oben) → mm, y nach unten */
export const P = (x: unknown, y: unknown): Vec2 => ({ x: mm(x), y: -mm(y) })
export const norm = (a: number) => { if (wildTurn(a)) return a; const r = ((a % 360) + 360) % 360; return Math.abs(r - 360) < 1e-6 ? 0 : r }

/** Kreisbogen von a nach b mit eingeschlossenem Winkel (Grad, Dateisystem: positiv = gegen den Uhrzeigersinn bei y nach oben). */
export function arcTo(a: Vec2, b: Vec2, angle: number, maxSeg = 0.15): Vec2[] {
  const chord = Math.hypot(b.x - a.x, b.y - a.y), th = Math.abs(angle) * Math.PI / 180
  if (chord < 1e-9 || th < 1e-6 || th >= 2 * Math.PI) return [b]
  const r = chord / (2 * Math.sin(th / 2)), h = r * Math.cos(th / 2)
  // Hier ist y bereits nach unten gedreht: gegen den Uhrzeigersinn (Datei) heißt am Bildschirm ebenfalls gegen den Uhrzeigersinn,
  // rechnerisch aber mit umgekehrtem Vorzeichen. Mittelpunkt liegt links der Sehne in Laufrichtung (Datei) = rechts in unseren Koordinaten.
  const ux = (b.x - a.x) / chord, uy = (b.y - a.y) / chord, s = angle > 0 ? 1 : -1
  const c = { x: (a.x + b.x) / 2 + uy * h * s, y: (a.y + b.y) / 2 - ux * h * s }
  const a0 = Math.atan2(a.y - c.y, a.x - c.x), n = Math.min(20000, Math.max(2, Math.ceil(r * th / maxSeg), arcSteps(r, th)))
  const out: Vec2[] = []
  for (let k = 1; k <= n; k++) { const t = a0 - s * th * k / n; out.push({ x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) }) }
  out[out.length - 1] = b
  return out
}

/** Kubische Bézierkurve ab a (ohne a selbst). */
function cubicTo(a: Vec2, c1: Vec2, c2: Vec2, b: Vec2, maxSeg = 0.15): Vec2[] {
  const d = (p: Vec2, q: Vec2) => Math.hypot(p.x - q.x, p.y - q.y)
  const n = Math.max(3, Math.min(32, Math.ceil((d(a, c1) + d(c1, c2) + d(c2, b)) / maxSeg)))
  const out: Vec2[] = []
  for (let k = 1; k <= n; k++) {
    const t = k / n, u = 1 - t, w0 = u * u * u, w1 = 3 * u * u * t, w2 = 3 * u * t * t, w3 = t * t * t
    out.push({ x: w0 * a.x + w1 * c1.x + w2 * c2.x + w3 * b.x, y: w0 * a.y + w1 * c1.y + w2 * c2.y + w3 * b.y })
  }
  out[out.length - 1] = b
  return out
}

export interface PathLoop { pts: Vec2[]; closed: boolean }
/**
 * Pfad der Datei → Punktzüge. Formen: x y "L" x y …, "ARC" Winkel x y, "C" x1 y1 x2 y2 x y (Bézier),
 * ["CIRCLE", cx, cy, r], ["R", x, y, b, h, Drehung, Rundung]. unit = mm je Zahl (Standard: mil).
 * tenth: Bogenwinkel in Zehntelgrad (Versorgungsebenen, siehe inTenths).
 */
export function pathLoops(path: unknown, unit = MIL, tenth = false): PathLoop[] {
  if (!Array.isArray(path)) return []
  if (path.length && path.every(Array.isArray)) return (path as unknown[]).flatMap(p => pathLoops(p, unit, tenth))
  const m = (v: unknown) => sane(v) * unit, Q = (x: unknown, y: unknown): Vec2 => ({ x: m(x), y: -m(y) })
  const out: PathLoop[] = []
  if (path[0] === 'CIRCLE') return m(path[3]) > 0 ? [{ pts: circlePoints(Q(path[1], path[2]), m(path[3])), closed: true }] : []
  if (path[0] === 'R') {
    const x = m(path[1]), y = -m(path[2]), w = m(path[3]), h = m(path[4]), rot = num(path[5]), rr = Math.min(m(path[6]), w / 2, h / 2)
    let pts: Vec2[] = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }]
    if (rr > 1e-6) {
      pts = []
      const n = Math.max(4, arcSteps(rr, Math.PI / 2))
      const corner = (cx: number, cy: number, a0: number) => { for (let k = 0; k <= n; k++) { const a = (a0 + k * 90 / n) * Math.PI / 180; pts.push({ x: cx + rr * Math.cos(a), y: cy + rr * Math.sin(a) }) } }
      corner(rr, rr, 180); corner(w - rr, rr, 270); corner(w - rr, h - rr, 0); corner(rr, h - rr, 90)
    }
    return [{ pts: pts.map(p => { const q = rotate(p, rot); return { x: x + q.x, y: y + q.y } }), closed: true }]
  }
  let cur: Vec2[] = [], i = 0, mode = 'L'
  const flush = () => { if (cur.length > 1) { const closed = cur.length > 2 && Math.hypot(cur[0].x - cur[cur.length - 1].x, cur[0].y - cur[cur.length - 1].y) < 1e-6; out.push({ pts: closed ? cur.slice(0, -1) : cur, closed }) } cur = [] }
  while (i < path.length) {
    const t = path[i]
    if (typeof t === 'string') { mode = t; i++; continue }
    if (mode === 'ARC' || mode === 'CARC') {
      let ang = num(path[i]); const b = Q(path[i + 1], path[i + 2]); i += 3
      if (tenth || Math.abs(ang) > 360) ang /= 10
      if (cur.length) cur.push(...arcTo(cur[cur.length - 1], b, ang)); else cur.push(b)
      continue
    }
    if (mode === 'C') {
      const c1 = Q(path[i], path[i + 1]), c2 = Q(path[i + 2], path[i + 3]), b = Q(path[i + 4], path[i + 5]); i += 6
      if (cur.length) cur.push(...cubicTo(cur[cur.length - 1], c1, c2, b)); else cur.push(b)
      continue
    }
    cur.push(Q(path[i], path[i + 1])); i += 2
  }
  flush()
  return out
}

export interface Area { outer: Vec2[]; holes: Vec2[][] }
/** Geschlossene Züge eines Pfads als Flächen mit Löchern (offene Züge werden zugezogen). */
export const pathAreas = (path: unknown, unit = MIL, tenth = false): Area[] => evenOdd(pathLoops(path, unit, tenth).filter(l => l.pts.length > 2).map(l => l.pts))
/** Stehen die Bogenwinkel dieses Pfads in Zehntelgrad? Versorgungsebenen schreiben −900 für einen Viertelkreis; das gilt dann für
 *  den ganzen Datensatz, auch für kleine Bögen (300 sind 30°, nicht 300°). */
export const inTenths = (path: unknown): boolean => Array.isArray(path) && path.some((v, i) => Array.isArray(v) ? inTenths(v) : typeof v === 'number' && path[i - 1] === 'ARC' && Math.abs(v) > 360)
/** Umriss einer Kupferfläche oder eines Sperrbereichs: Dort zählt nur der erste Teilpfad, weitere beachtet EasyEDA nicht. */
export const pathOutline = (path: unknown): Vec2[] | null => pathLoops(Array.isArray(path) && Array.isArray(path[0]) ? path[0] : path).find(l => l.pts.length > 2)?.pts ?? null
/** Fläche mit Löchern als ein Kantenzug – für Bestückungsdruck und Lötstopp, wo es keine Löcher gibt. */
export const solid = (a: Area): Vec2[] => keyhole(a.outer, a.holes)

// ---------- Bilder ----------

/**
 * IMAGE: Umrisse in eigenen Einheiten, auf Breite × Höhe gezogen. (startX, startY) ist die obere linke Ecke, auf einer
 * Unterseitenlage läuft das Bild von dort nach links und ist gespiegelt (von oben gesehen). „mirror" spiegelt das Bild an
 * seiner eigenen Mitte, es bleibt also an seinem Platz.
 */
export function imageAreas(d: Rec, bottom: boolean): Area[] {
  const loops = pathLoops(d.path, 1).map(l => l.pts).filter(p => p.length > 2)
  if (!loops.length) return []
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const l of loops) for (const p of l) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y) }
  const w = mm(d.width), h = mm(d.height), sx = x1 > x0 ? w / (x1 - x0) : MIL, sy = y1 > y0 ? h / (y1 - y0) : MIL
  const at = P(d.startX, d.startY), ang = num(d.angle)
  const T = (p: Vec2): Vec2 => {
    let x = (p.x - x0) * sx; const y = (p.y - y0) * sy
    if (d.mirror) x = w - x
    if (bottom) x = -x
    const q = rotate({ x, y }, bottom ? -ang : ang)
    return { x: at.x + q.x, y: at.y + q.y }
  }
  return evenOdd(loops.map(l => l.map(T)))
}

// ---------- Texte ----------

/** Kleinster und größter Wert – als Schleife, weil Schriftumrisse zehntausende Punkte haben können */
const range = (v: number[]): [number, number] => { let a = Infinity, b = -Infinity; for (const x of v) { if (x < a) a = x; if (x > b) b = x } return [a, b] }

/** Umrisse eines Texts in einer eigenen Schriftart, aus dem FONT-Dokument der Datei. reverse: der Kasten der Negativschrift ist schon dabei */
export interface FontGlyphs { width: number; height: number; path: unknown; size: number; bold: boolean; italic: boolean; reverse: boolean }
export type FontTable = Map<string, FontGlyphs[]>
const fontKey = (text: string, family: string) => family + '\u0000' + text
/** Datensätze ["Text", "Schriftart", Größe/10, Strich, fett, kursiv, negativ, Rand] → {width, height, path}; Pfad × 10 = mil, y nach oben, Ursprung unten links */
export function fontTable(rows: { id: string; d: Rec }[]): FontTable {
  const m: FontTable = new Map()
  for (const r of rows) {
    let id: unknown[]
    try { id = JSON.parse(r.id) as unknown[] } catch { continue }
    if (!Array.isArray(id) || typeof id[0] !== 'string' || !Array.isArray(r.d.path)) continue
    const size = num(id[2]) * 10, k = fontKey(id[0], str(id[1])), l = m.get(k) ?? []
    if (size > 0) { l.push({ width: num(r.d.width), height: num(r.d.height), path: r.d.path, size, bold: !!id[4], italic: !!id[5], reverse: !!id[6] }); m.set(k, l) }
  }
  return m
}
/** Passender Umriss: gleiche Auszeichnung zuerst; eine Negativschrift taugt nie für normalen Text */
const glyphsFor = (fonts: FontTable, text: string, d: Rec): FontGlyphs | undefined => {
  const fit = (g: FontGlyphs) => (g.reverse === !!d.reverse ? 4 : 0) + (g.bold === !!d.bold ? 1 : 0) + (g.italic === !!d.italic ? 1 : 0)
  return (fonts.get(fontKey(text, str(d.fontFamily))) ?? []).filter(g => d.reverse || !g.reverse).sort((a, b) => fit(b) - fit(a))[0]
}

/**
 * Strichschrift von EasyEDA, an den Vorschaubildern des Programms in fünf Projekten ausgemessen (Breite auf 2 % genau):
 * Die Schriftgröße ist die ganze Zeilenhöhe – 32 Einheiten (7 unter, 25 über der Grundlinie) und die Strichbreite.
 * Großbuchstaben sind 21 Einheiten hoch. Zwischen den Buchstaben liegen überall 4,75 Einheiten und eine Strichbreite,
 * gerechnet ab der Strichmitte; feste Zeichenbreiten gibt es nicht. Hier stehen die Breiten der Strichbilder.
 */
const INK: Record<string, number> = { ' ': 12.5 }
for (const s of ['0 I l |', "2 ! ' , . : ; ` i", '5 1 j { }', '7 ( ) [ ]', '8 " f r t', '10 * J', '11 h k n s u x z', '12 ? L a b c d e g p q v', '13 6 9 E F o y', '14 $ 0 2 3 5 7 8 B D H K N P R S T U X Z \\', '15 # 4 C G',
  '16 < > A M O Q V Y w ^ _', '18 % + - / = ~', '20 W', '21 @', '22 m', '23 &']) { const [w, ...cs] = s.split(' '); for (const c of cs) INK[c] = +w }
const GAP = 4.75
/** Breite einer Zeile zwischen den äußeren Strichmitten in mm (u = Einheit, sw = Strichbreite) */
const rowWidth = (row: string, u: number, sw: number) => { const cs = [...row]; return cs.reduce((s, c) => s + (INK[c] ?? 14), 0) * u + Math.max(0, cs.length - 1) * (GAP * u + sw) }
/** Maße der Strichschrift für eine Größe: Einheit, Großbuchstabenhöhe und Strichbreite in mm */
export function strokeSize(d: Rec): { u: number; cap: number; sw: number; fs: number } {
  const fs = Math.max(mm(num(d.fontSize, 45)), 0.1), sw = Math.max(mm(d.strokeWidth), 0), u = Math.max(fs - sw, fs / 3) / 32
  return { u, cap: 21 * u, sw, fs }
}
const HA: Record<string, 'left' | 'center' | 'right'> = { LEFT: 'left', CENTER: 'center', RIGHT: 'right' }
const VA: Record<string, 'top' | 'middle' | 'bottom'> = { TOP: 'top', MIDDLE: 'middle', CENTER: 'middle', BOTTOM: 'bottom' }
/** Bezugspunkt: „LEFT_BOTTOM" … oder (ältere Dateien) 1–9 = links/Mitte/rechts, je oben/Mitte/unten */
export function originOf(v: unknown): { h: 'left' | 'center' | 'right'; v: 'top' | 'middle' | 'bottom' } {
  const n = typeof v === 'number' ? v : /^[1-9]$/.test(str(v)) ? +str(v) : 0
  if (n) return { h: (['left', 'center', 'right'] as const)[Math.floor((n - 1) / 3)], v: (['top', 'middle', 'bottom'] as const)[(n - 1) % 3] }
  const [h, k] = str(v).split('_')
  return { h: HA[h] ?? 'left', v: VA[k] ?? 'bottom' }
}

/** font: Schriftart, deren Umrisse in der Datei fehlen – gezeichnet ist dann die Strichschrift */
export interface PlacedText { item?: TextItem; areas?: Area[]; font?: string }
/**
 * Text der Datei auf der Platine: in der Standardschrift als Strichtext, in einer eigenen Schriftart mit deren Umrissen,
 * als Negativ (heller Text auf Fläche) als gefüllte Flächen. fileBottom: die Lage in der Datei liegt unten (Text ist dort
 * für den Blick von unten geschrieben). lin: Drehung/Spiegelung des Bauteils für Richtungen (frei platzierte Texte: unverändert).
 */
export function placeText(d: Rec, text: string, layer: string, at: Vec2, fileBottom: boolean, fonts: FontTable, lin: (v: Vec2) => Vec2 = v => v): PlacedText {
  const a = num(d.angle) * Math.PI / 180
  let r: Vec2 = { x: Math.cos(a), y: Math.sin(a) }, u: Vec2 = { x: -Math.sin(a), y: Math.cos(a) }
  if (d.mirror) r = { x: -r.x, y: -r.y }
  if (fileBottom) { r = { x: -r.x, y: r.y }; u = { x: -u.x, y: u.y } }
  const R = lin({ x: r.x, y: -r.y }), U2 = lin({ x: u.x, y: -u.y })
  const mirror = R.x * U2.y - R.y * U2.x > 0 // aufrecht zeigt „nach oben" gegen den Uhrzeigersinn von der Laufrichtung
  const rot = norm(Math.round((mirror ? Math.atan2(R.y, -R.x) : Math.atan2(-R.y, R.x)) * 180 / Math.PI * 1e4) / 1e4)
  const o = originOf(d.origin), m = strokeSize(d), rows = text.split('\n')
  const map = (lx: number, ly: number): Vec2 => ({ x: at.x + R.x * lx + U2.x * ly, y: at.y + R.y * lx + U2.y * ly })
  const base: TextItem = { layer, text, at, rot, size: m.cap, thickness: Math.max(0.05, m.sw), mirror, justify: o.h, vAlign: o.v, ...(d.italic ? { italic: true } : {}) }
  const own = !/^(default\d?)?$/i.test(str(d.fontFamily)), g = own ? glyphsFor(fonts, text, d) : undefined
  if (g) {
    // Umrisse der Schriftart: Pfad × 10 = mil bei der gespeicherten Größe, linear auf die Größe des Texts
    const k = num(d.fontSize, 45) / g.size, w = g.width * k * MIL, h = g.height * k * MIL
    const ox = o.h === 'left' ? 0 : o.h === 'center' ? -w / 2 : -w, oy = o.v === 'bottom' ? 0 : o.v === 'middle' ? -h / 2 : -h
    const loops = pathLoops(g.path, 10 * MIL * k).map(l => l.pts.map(p => ({ x: ox + p.x, y: oy - p.y }))) // Lesesystem, y nach oben
    if (g.reverse) return { areas: evenOdd(loops.filter(l => l.length > 2).map(l => l.map(p => map(p.x, p.y)))) }
    if (d.reverse) {
      const e = Math.max(0, mm(d.expansion)), box = [map(ox - e, oy - e), map(ox + w + e, oy - e), map(ox + w + e, oy + h + e), map(ox - e, oy + h + e)]
      return { areas: evenOdd([box, ...loops.map(l => l.map(p => map(p.x, p.y)))]) }
    }
    const areas = evenOdd(loops.filter(l => l.length > 2))
    if (areas.length) {
      // Text bleibt Text: Umrisse je mm Großbuchstabenhöhe. Unterlängen zählen dabei nicht mit
      const [y0, y1] = range(loops.flatMap(l => l.map(p => p.y))), size = Math.max(0.1, (y1 - y0 - (rows.length - 1) * h / rows.length) * (/[gjpqyQ(),;/[\]{}|]/.test(text) ? 0.78 : 1))
      return { item: { ...base, size, glyphs: { text, polys: areas.map(x => solid(x).map(p => ({ x: p.x / size, y: -p.y / size }))), face: str(d.fontFamily) } } }
    }
  }
  // Strichschrift (auch als Ersatz, wenn die Umrisse einer Schriftart fehlen): Laufweite wie im Original, dann das Strichbild am Anker ausrichten – dort liegt der äußere Rand der Schrift
  const drawn = (ws: number) => { const l = textStrokes({ ...base, at: { x: 0, y: 0 }, rot: 0, mirror: false, wscale: ws, pitch: m.fs / m.cap }).lines.flat().map(p => p.x); const [x0, x1] = range(l); return l.length ? { x0, x1 } : { x0: 0, x1: 0 } }
  const one = drawn(1), want = Math.max(...rows.map(s => rowWidth(s.replace(/ +$/, ''), m.u, m.sw))), have = one.x1 - one.x0
  const ws = have > 0.05 * m.cap && want > 0 ? Math.min(3, Math.max(0.3, want / have)) : 1.25, ink = drawn(ws)
  const dx = o.h === 'left' ? m.sw / 2 - ink.x0 : o.h === 'right' ? -m.sw / 2 - ink.x1 : -(ink.x0 + ink.x1) / 2
  const dy = o.v === 'bottom' ? 7 * m.u + m.sw / 2 : o.v === 'top' ? -4 * m.u - m.sw / 2 : 0
  const item: TextItem = { ...base, at: map(dx, dy), wscale: Math.round(ws * 1000) / 1000, pitch: Math.round(m.fs / m.cap * 1000) / 1000 }
  if (d.reverse && have > 0) {
    // Negativ: Kasten um die Zeilen, die Striche bleiben frei
    const st = textStrokes(item), e = Math.max(mm(d.expansion), 0), w = want + m.sw, h = rows.length * m.fs
    const x0 = o.h === 'left' ? 0 : o.h === 'center' ? -w / 2 : -w, y0 = o.v === 'bottom' ? 0 : o.v === 'middle' ? -h / 2 : -h
    const box = [map(x0 - e, y0 - e), map(x0 + w + e, y0 - e), map(x0 + w + e, y0 + h + e), map(x0 - e, y0 + h + e)]
    return { areas: evenOdd([box, ...unionPolys(st.lines.flatMap(l => strokePolys(l, st.width)))]), ...(own ? { font: str(d.fontFamily) } : {}) }
  }
  return { item, ...(own ? { font: str(d.fontFamily) } : {}) }
}

// ---------- Bemaßung ----------

const UNITS: Record<string, number> = { mil: MIL, inch: 25.4, cm: 10, mm: 1 }
/**
 * DIMENSION: Linien mit Pfeilen und der Messwert. Länge: linker Messpunkt, Anfang und Ende der Maßlinie, rechter Messpunkt;
 * Halbmesser: Ende, Anfang, Halbmesser; Winkel: Anfang, Scheitel, Ende. Der gespeicherte Text ist oft veraltet („0.0mil"),
 * deshalb wird die Zahl hier gebildet.
 */
export function dimension(d: Rec, layer: string, fonts: FontTable): { lines: Vec2[][]; w: number; text?: TextItem } {
  const c = (Array.isArray(d.coords) ? d.coords : []).map(v => num(v)), w = Math.max(mm(d.strokeWidth), 0.05), lines: Vec2[][] = [], at = (i: number) => P(c[i], c[i + 1])
  const step = (a: Vec2, b: Vec2, s: number, t = 0): Vec2 => { const n = Math.hypot(b.x - a.x, b.y - a.y) || 1, u = { x: (b.x - a.x) / n, y: (b.y - a.y) / n }; return { x: a.x + u.x * s - u.y * t, y: a.y + u.y * s + u.x * t } }
  const arrow = (tip: Vec2, from: Vec2) => { for (const t of [-0.25, 0.25]) lines.push([tip, step(tip, from, 0.76, t)]) }
  const unit = UNITS[str(d.unit)] ?? 1, show = (v: number, u: string) => v.toFixed(Math.min(6, Math.max(0, Math.round(num(d.precision, 2))))) + u
  let value = '', a: Vec2, b: Vec2
  if (d.type === 'LENGTH' && c.length >= 8) {
    a = at(2); b = at(4)
    const l = Math.hypot(b.x - a.x, b.y - a.y); value = show(l / unit, str(d.unit))
    for (const [m, e] of [[at(0), a], [at(6), b]] as const) if (Math.hypot(m.x - e.x, m.y - e.y) > 1e-3) lines.push([m, step(e, m, -2.54)])
    if (l > 1.6) { arrow(a, b); arrow(b, a) }
  } else if (d.type === 'RADIUS' && c.length >= 5) { a = at(2); b = at(0); value = show(mm(c[4]) / unit, str(d.unit)); arrow(b, a) }
  else if (d.type === 'ANGLE' && c.length >= 6) {
    const z = at(2); a = at(0); b = at(4)
    const p = { x: a.x - z.x, y: a.y - z.y }, q = { x: b.x - z.x, y: b.y - z.y }, sweep = Math.atan2(p.x * q.y - p.y * q.x, p.x * q.x + p.y * q.y)
    value = show(Math.abs(sweep) * 180 / Math.PI, '°')
    const n = Math.max(2, Math.ceil(Math.abs(sweep) / 0.1)), arc = Array.from({ length: n + 1 }, (_, i) => { const w = sweep * i / n; return { x: z.x + p.x * Math.cos(w) - p.y * Math.sin(w), y: z.y + p.x * Math.sin(w) + p.y * Math.cos(w) } })
    lines.push([z, a], [z, b], arc)
  } else return { lines, w }
  const t = (d.text ?? {}) as Rec
  let item: TextItem | undefined
  if (t.x !== null && t.x !== undefined) {
    // ältere Dateien lassen den Winkel auf 0, die Schrift läuft trotzdem an der Maßlinie entlang
    let ang = num(t.angle)
    if (!ang && d.type === 'LENGTH' && Math.abs(b.y - a.y) > Math.abs(b.x - a.x)) ang = 90
    item = placeText({ ...t, angle: ang, reverse: false }, value, layer, P(t.x, t.y), layer.startsWith('B.'), fonts).item
  }
  if (d.type === 'ANGLE') return { lines, w, ...(item ? { text: item } : {}) }
  // Liegt die Schrift auf der Maßlinie, bleibt diese dort offen
  const gap = item && Math.hypot(b.x - a.x, b.y - a.y) > 0 ? textStrokes(item).lines.flat() : []
  if (gap.length) {
    const n = Math.hypot(b.x - a.x, b.y - a.y), u = { x: (b.x - a.x) / n, y: (b.y - a.y) / n }, anchor = P(t.x, t.y)
    const off = Math.abs((anchor.x - a.x) * u.y - (anchor.y - a.y) * u.x), [lo, hi] = range(gap.map(p => (p.x - a.x) * u.x + (p.y - a.y) * u.y)), s0 = lo - w / 2, s1 = hi + w / 2
    if (off < 0.1 && s0 < n && s1 > 0) { if (s0 > 0.05) lines.push([a, step(a, b, s0)]); if (s1 < n - 0.05) lines.push([step(a, b, s1), b]); return { lines, w, text: item } }
  }
  lines.push([a, b])
  return { lines, w, ...(item ? { text: item } : {}) }
}

/** Wärmesteg als Rechteck. In der Datei endet der Strich eine halbe Breite vor der Kupferfläche, sein rundes Ende berührt sie
 *  nur in einem Punkt; bis zur Kante verlängert (und 0,01 mm darüber) ist er in voller Breite angebunden. */
export function spokeRects(l: Vec2[], w: number): Vec2[][] {
  return l.slice(1).flatMap((b, k) => {
    const a = l[k], n = Math.hypot(b.x - a.x, b.y - a.y); if (n < 1e-6) return []
    const u = { x: (b.x - a.x) / n, y: (b.y - a.y) / n }, h = w / 2, e = h + 0.01
    const at = (p: Vec2, s: number, t: number): Vec2 => ({ x: p.x + u.x * s - u.y * t, y: p.y + u.y * s + u.x * t })
    return [[at(a, -e, -h), at(b, e, -h), at(b, e, h), at(a, -e, h)]]
  })
}

/** Strich mit runden Enden als Vielecke (ein Stück je Teilstrecke) */
function strokePolys(l: Vec2[], w: number): Vec2[][] {
  if (l.length === 1) return [circlePoints(l[0], w / 2, 12)]
  return l.slice(1).map((b, k) => {
    const a = l[k], t0 = Math.atan2(b.y - a.y, b.x - a.x), out: Vec2[] = []
    for (let i = 0; i <= 6; i++) { const t = t0 - Math.PI / 2 + Math.PI * i / 6; out.push({ x: b.x + w / 2 * Math.cos(t), y: b.y + w / 2 * Math.sin(t) }) }
    for (let i = 0; i <= 6; i++) { const t = t0 + Math.PI / 2 + Math.PI * i / 6; out.push({ x: a.x + w / 2 * Math.cos(t), y: a.y + w / 2 * Math.sin(t) }) }
    return out
  })
}
