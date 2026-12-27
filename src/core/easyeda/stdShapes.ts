// EasyEDA Standard: einzelne Zeichenelemente → Geometrie in mm. Jede Zeile ist eine mit „~" getrennte Feldliste, Maße in
// 10 mil (0,254 mm), y nach unten, Winkel gegen den Uhrzeigersinn. Feldfolge nach der veröffentlichten Formatbeschreibung
// des Herstellers (docs.easyeda.com, „EasyEDA Standard Edition Document Format"), an acht echten Platinen geprüft.
// Gemeinsam für den Platinenimport (importStd.ts) und die Online-Bauteilsuche (library/online.ts).
import { realOf, wildTurn } from '../import/number'
import type { Pad, TextItem, Vec2 } from '../model'
import { circlePoints, customPad, evenOdd, keyhole, padPolygon, pointInPoly, rotate } from '../geom'
import { svgPath } from '../import/outlineFile'
import { textStrokes } from '../export/strokeFont'

export const U = 0.254
export const N = (v: unknown) => realOf(typeof v === 'number' ? v : typeof v === 'string' ? v : Number(v))
export const S = (v: unknown) => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : ''
/** Maß in mm, auf 0,1 µm gerundet: Die Datei rechnet mm in 10 mil um, aus 0,7 mm würde sonst 0,6999986 */
export const size = (v: unknown) => Math.round(N(v) * U * 1e4) / 1e4
export const norm = (a: number) => { if (wildTurn(a)) return a; const r = ((a % 360) + 360) % 360; return Math.abs(r - 360) < 1e-6 ? 0 : Math.round(r * 1000) / 1000 }
/** Umrechnung eines Dateipunkts in mm, je nach Bezugspunkt (Platine: 0/0, Bibliotheksteil: sein Ursprung) */
export type ToMm = (x: unknown, y: unknown) => Vec2
/** Mehr als 4e5 (gut 100 m) ist eine beschädigte Zahl; begrenzt statt auf 0 gesetzt, damit das Teil auffällt und wegfällt (import/usable.ts) */
const sane = (n: number) => Math.max(-4e5, Math.min(4e5, n))
export const toMm = (ox = 0, oy = 0): ToMm => (x, y) => ({ x: sane(N(x) - ox) * U, y: sane(N(y) - oy) * U })
/** Punktliste „x y x y …" → mm. Leere Felder zählen nicht als Null. */
export function ptsOf(s: string | undefined, P: ToMm): Vec2[] {
  const n = (s ?? '').trim().split(/[\s,]+/).filter(Boolean).map(Number), o: Vec2[] = []
  for (let i = 0; i + 1 < n.length; i += 2) if (!Number.isNaN(n[i]) && !Number.isNaN(n[i + 1])) o.push(P(n[i], n[i + 1]))
  return o
}
/** Bögen feiner teilen, als der Leser für Zeichnungen es täte: So bleibt die Sehne auch bei Kupfer unter 1 µm neben dem Bogen */
const FINE = 3 * U
export interface Loop { pts: Vec2[]; closed: boolean }
/** SVG-Pfad der Datei (ältere Dateien: bloße Punktliste) → Züge in mm; closed = Anfang und Ende fallen zusammen */
export function loopsOf(d: string | undefined, P: ToMm): Loop[] {
  if (!d) return []
  if (!/[a-z]/i.test(d)) { const pts = ptsOf(d, P); return pts.length > 1 ? [{ pts, closed: false }] : [] }
  // Bei 1e400 bräche der Pfad still ab; begrenzt bleibt die Fläche als unbrauchbar erkennbar
  return svgPath(d.replace(/([-+]?)(?:\d+\.?\d*|\.\d+)e\+?\d{2,}/gi, (_, s) => s + '1e9'), FINE).map(l => {
    const closed = l.length > 3 && Math.hypot(l[0].x - l[l.length - 1].x, l[0].y - l[l.length - 1].y) < 1e-6
    return { pts: (closed ? l.slice(0, -1) : l).map(p => P(p.x, p.y)), closed }
  })
}
/** Geschlossene Flächen eines Pfads mit ihren Löchern */
export const areasOf = (d: string | undefined, P: ToMm) => evenOdd(loopsOf(d, P).map(l => l.pts).filter(p => p.length > 2))

/** Endpunkt-Darstellung eines SVG-Bogens → Punkt in der Bogenmitte (für die Dreipunkt-Darstellung des Board-Modells). */
export function svgArcMid(a: Vec2, b: Vec2, rx: number, ry: number, large: boolean, sweep: boolean): Vec2 {
  const r = Math.max(Math.abs(rx), Math.abs(ry), Math.hypot(b.x - a.x, b.y - a.y) / 2)
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, d = Math.hypot(b.x - a.x, b.y - a.y)
  if (d < 1e-9) return { x: a.x + r, y: a.y }
  const h = Math.sqrt(Math.max(0, r * r - d * d / 4)), ux = -(b.y - a.y) / d, uy = (b.x - a.x) / d
  const sg = large !== sweep ? 1 : -1
  const c = { x: mx + sg * h * ux, y: my + sg * h * uy }
  let a0 = Math.atan2(a.y - c.y, a.x - c.x), a1 = Math.atan2(b.y - c.y, b.x - c.x)
  if (sweep) { while (a1 < a0) a1 += 2 * Math.PI } else { while (a1 > a0) a1 -= 2 * Math.PI }
  const am = (a0 + a1) / 2
  return { x: c.x + r * Math.cos(am), y: c.y + r * Math.sin(am) }
}
/** Bogen einer ARC-Zeile: ein Kreisbogen bleibt einer (Anfang, Mitte, Ende), Ellipsen und mehrteilige Pfade werden Linienzüge */
export function stdArc(d: string | undefined, P: ToMm): { a: Vec2; m: Vec2; b: Vec2 } | Vec2[] | null {
  const n = '([-+]?[\\d.]+(?:e[-+]?\\d+)?)', sep = '[\\s,]*'
  const m = new RegExp(`^\\s*M${sep}${n}[\\s,]+${n}${sep}A${sep}${n}[\\s,]+${n}[\\s,]+${n}[\\s,]+([01])[\\s,]*([01])[\\s,]*${n}[\\s,]+${n}\\s*$`, 'i').exec(d ?? '')
  if (m && !/a/.test(d!) && Math.abs(N(m[3]) - N(m[4])) < 1e-3 * Math.max(N(m[3]), 1)) {
    const a = P(m[1], m[2]), b = P(m[8], m[9])
    if (N(m[3]) > 0) return { a, m: svgArcMid(a, b, N(m[3]) * U, N(m[4]) * U, m[6] === '1', m[7] === '1'), b }
  }
  const l = loopsOf(d, P)[0]
  return l && l.pts.length > 1 ? l.closed ? [...l.pts, l.pts[0]] : l.pts : null
}

// ---------- Pads ----------

/** So stark verkleinert (mm) heißt: keine Öffnung in Lötstopp bzw. Lotpaste – EasyEDA schreibt dafür −100 mm */
const NONE = -2.5
export interface PadNotes { oddSlot(): void; badShape(): void }
/**
 * PAD-Zeile → Pad in Platinenkoordinaten (local = at, das Bauteil rechnet um); null ohne Kupfer und ohne Bohrung.
 * fpRot: Drehung des Bauteils – eine eigene Umrissform steht dann in seinem System und dreht später mit.
 * inner: Name einer Innenlage. maskGrow und pasteMargin sind die Werte der Datei, auch wenn sie die üblichen sind.
 */
export function stdPad(f: string[], P: ToMm, fpRot = 0, note?: PadNotes, inner: (id: string) => string = () => ''): Pad | null {
  const kind = (f[1] ?? '').toUpperCase(), layer = f[6] ?? '1', d = Math.max(0, size(2 * N(f[9]))), drilled = d > 0
  let at = P(f[2], f[3]), dim = { x: size(f[4]), y: size(f[5]) }, rot = norm(N(f[11])), shape: Pad['shape'] = 'rect', poly: Vec2[] | undefined
  const q = ptsOf(f[10], P), box = (l: Vec2[]) => { const xs = l.map(p => p.x), ys = l.map(p => p.y); return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) } }
  if (kind === 'OVAL') shape = Math.abs(dim.x - dim.y) < 1e-3 ? 'circle' : 'oval'
  else if (kind === 'ELLIPSE') {
    shape = 'circle'
    if (Math.abs(dim.x - dim.y) > 1e-3) { const s = dim, cp = customPad(circlePoints({ x: 0, y: 0 }, 1, 96).map(p => ({ x: p.x * s.x / 2, y: p.y * s.y / 2 }))); shape = cp.shape; poly = cp.poly; dim = cp.size }
  } else if (kind === 'POLYGON' && q.length > 2) {
    // Umriss in Platinenkoordinaten. Bezugspunkt bleibt die Pad-Mitte der Datei, außer sie liegt neben dem Kupfer.
    if (!drilled && !pointInPoly(at.x, at.y, q)) { const b = box(q); at = { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 } }
    rot = norm(fpRot)
    const c = at, cp = customPad(q.map(p => rotate({ x: p.x - c.x, y: p.y - c.y }, -rot)))
    shape = cp.shape; poly = cp.poly; dim = cp.size
  } else if (q.length === 4) {
    // Rechteck: Die vier Ecken stehen in der Datei. Passen Breite, Höhe und Drehung nicht dazu, gelten die Ecken.
    const own = padPolygon(at, dim, rot, 'rect', 0)
    if (own.length !== 4 || q.some(p => Math.min(...own.map(o => Math.hypot(o.x - p.x, o.y - p.y))) > 0.02)) {
      dim = { x: Math.hypot(q[1].x - q[0].x, q[1].y - q[0].y), y: Math.hypot(q[2].x - q[1].x, q[2].y - q[1].y) }
      rot = norm(-Math.atan2(q[1].y - q[0].y, q[1].x - q[0].x) * 180 / Math.PI); if (rot >= 180) rot = norm(rot - 180)
      at = { x: (q[0].x + q[2].x) / 2, y: (q[0].y + q[2].y) / 2 }
    }
  } else if (kind === 'POLYGON') note?.badShape()
  if (!poly && !(dim.x > 0 && dim.y > 0)) { if (!drilled) return null; dim = { x: d, y: d }; shape = 'circle' }

  // Bohrung: r = halber Durchmesser. Langloch: Gesamtlänge und die beiden Wendepunkte des Fräsers geben die Richtung an
  let drill: Pad['drill']
  if (drilled) {
    const len = size(f[13]), [a, b] = ptsOf(f[14], P)
    if (len - d > 0.02) {
      let along = dim.x >= dim.y
      if (a && b && Math.hypot(b.x - a.x, b.y - a.y) > 0.005) {
        const rel = ((Math.atan2(a.y - b.y, b.x - a.x) * 180 / Math.PI - rot) % 180 + 180) % 180
        along = rel < 45 || rel >= 135
        if (Math.min(rel % 90, 90 - rel % 90) > 1) note?.oddSlot()
      }
      drill = along ? { d: len, w: d } : { d, w: len }
    } else drill = { d }
    const [hx, hy] = (f[19] ?? '').split(',').map(Number)
    if (Number.isFinite(hx) && Number.isFinite(hy)) { const h = P(hx, hy), off = rotate({ x: h.x - at.x, y: h.y - at.y }, -rot); if (Math.hypot(off.x, off.y) > 0.01) drill.off = off }
  }
  const all = drilled || layer === '11', np = drilled && /^n/i.test(f[15] ?? ''), side = layer === '2' ? 'B' : 'F', cu = inner(layer)
  let layers = np ? ['F.Mask', 'B.Mask'] : all ? ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'] : cu ? [cu] : [`${side}.Cu`, `${side}.Mask`, `${side}.Paste`]
  const own = (v: string | undefined) => v === undefined || v.trim() === '' || !Number.isFinite(Number(v)) ? undefined : Number(v) * U
  const mask = own(f[18]), paste = own(f[17])
  if (mask !== undefined && mask <= NONE) layers = layers.filter(l => !l.endsWith('.Mask'))
  if (paste !== undefined && paste <= NONE) layers = layers.filter(l => !l.endsWith('.Paste'))
  return {
    num: f[8] ?? '', type: np ? 'np_thru' : drilled ? 'thru' : 'smd', shape, at, local: at, rot, size: dim, rratio: 0, ...(drill ? { drill } : {}), ...(poly ? { poly } : {}), layers,
    ...(mask !== undefined && mask > NONE ? { maskGrow: Math.round(mask * 1e4) / 1e4 } : {}), ...(paste && paste > NONE && !all ? { pasteMargin: Math.round(paste * 1e4) / 1e4 } : {}), net: 0
  }
}
/** HOLE-Zeile: Bohrung ohne Kupfer (Feld 3 ist der halbe Durchmesser, obwohl die Beschreibung ihn Durchmesser nennt) */
export function stdHole(f: string[], P: ToMm): Pad {
  const at = P(f[1], f[2]), d = size(2 * N(f[3]))
  return { num: '', type: 'np_thru', shape: 'circle', at, local: at, rot: 0, size: { x: d, y: d }, rratio: 0, drill: { d }, layers: ['F.Mask', 'B.Mask'], net: 0 }
}

// ---------- Texte ----------

/** Großbuchstaben sind 21 von 22 Teilen der Schriftgröße hoch (an den gespeicherten Strichzügen gemessen) */
const CAP = 21 / 22
/**
 * TEXT-Zeile → Text auf der Platine. Maßgeblich ist der gespeicherte Pfad, so hat EasyEDA ihn gezeichnet (Lage, Drehung und
 * Spiegelung der übrigen Felder gelten laut Beschreibung nur noch hilfsweise): Der Strichtext bekommt Breite und Lage dieses
 * Pfads, andere Schriftarten bringen ihre Umrisse mit.
 */
export function stdText(f: string[], layer: string, P: ToMm): TextItem | null {
  const text = f[10] ?? ''; if (!text.trim() || /^none$/i.test(f[12] ?? '')) return null
  const at = P(f[2], f[3]), rot = norm(N(f[5])), mirror = f[6] === '1', fs = Math.max(N(f[9]) * U, 0.1), path = f[11] ?? ''
  const item: TextItem = { layer, text, at, rot, size: fs * CAP, thickness: Math.max(0.05, N(f[4]) * U), mirror, justify: 'left', vAlign: 'bottom', wscale: 0.95 }
  // Textsystem: Ursprung im Anker, x in Leserichtung, y nach unten
  const own = (p: Vec2): Vec2 => { const q = rotate({ x: p.x - at.x, y: p.y - at.y }, -rot); return { x: mirror ? -q.x : q.x, y: q.y } }
  const loops = loopsOf(path, P).map(l => ({ ...l, pts: l.pts.map(own) })), all = loops.flatMap(l => l.pts); if (!all.length) return item
  const span = (l: Vec2[]) => { const o = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity }; for (const p of l) { o.x0 = Math.min(o.x0, p.x); o.x1 = Math.max(o.x1, p.x); o.y0 = Math.min(o.y0, p.y); o.y1 = Math.max(o.y1, p.y) } return o } // Schleife: Umrisse können zehntausende Punkte haben
  const b = span(all)
  if (f[14] || /[CQSTAZ]/i.test(path)) {
    // andere Schriftart: gefüllte Umrisse, bezogen auf die Schrifthöhe
    const cap = Math.max(0.1, (b.y1 - b.y0) * (/[gjpqyQ(),;/[\]{}|]/.test(text) ? 0.78 : 1))
    const polys = evenOdd(loops.map(l => l.pts).filter(l => l.length > 2)).map(a => keyhole(a.outer, a.holes).map(p => ({ x: p.x / cap, y: p.y / cap })))
    return polys.length ? { ...item, size: cap, glyphs: { text, polys, ...(f[14] ? { face: f[14] } : {}) } } : item
  }
  // „\\n" steht wörtlich im Text und ist ein Zeilenumbruch, wenn auch der Pfad mehrere Zeilen hoch ist
  const rows = text.split('\\n'), multi = rows.length > 1 && b.y1 - b.y0 > 1.5 * fs
  if (multi) { item.text = rows.join('\n'); item.pitch = 1.6 }
  const drawn = () => { const l = textStrokes({ ...item, at: { x: 0, y: 0 }, rot: 0, mirror: false, wscale: 1 }).lines.flat(); return l.length ? span(l) : null }
  let o = drawn()
  if (multi && o) { item.pitch = Math.max(1, 1.6 + (b.y1 - b.y0 - o.y1 + o.y0) / (rows.length - 1) / item.size); o = drawn() }
  // Grundlinie: aus Ober- und Unterkante, wenn beide zur eigenen Strichschrift passen. Sonst (Klammern, Unterlängen) liegen
  // dort zusammen mit Mittellinie (14/21) und Oberkante (21/21) die meisten Strichenden der letzten Zeile.
  const u = fs / 22, up = b.y0 - (o?.y0 ?? 0), low = b.y1 - (o?.y1 ?? 0)
  let base = (up + low) / 2
  if (Math.abs(up - low) > 2 * u && /[A-Za-z0-9]/.test(text)) {
    const ys = all.map(p => p.y), near = (y: number) => ys.reduce((n, v) => n + (Math.abs(v - y) < 0.4 * u ? 1 : 0), 0)
    let top = -1; for (const y of new Set(ys)) if (y > b.y1 - 30 * u) { const n = 1.01 * near(y) + near(y - 14 * u) + near(y - 21 * u); if (n > top) { top = n; base = y } }
  }
  const w = o ? o.x1 - o.x0 : 0, ws = w > 0.05 * item.size && b.x1 - b.x0 > 0.05 * item.size ? Math.min(3, Math.max(0.3, (b.x1 - b.x0) / w)) : 0.95
  const v = rotate({ x: (mirror ? -1 : 1) * (b.x0 - (o?.x0 ?? 0) * ws), y: base }, rot)
  return { ...item, at: { x: at.x + v.x, y: at.y + v.y }, wscale: Math.round(ws * 1000) / 1000 }
}

// ---------- Eingebettete Zeichnungen und 3D-Modelle ----------

/** 3D-Modell eines Bauteils: Kennung beim Hersteller, Lage der Mitte in mm, eigene Drehung samt der des Bauteils */
export interface StdModel { uuid: string; title: string; rot: [number, number, number]; center: Vec2; z: number }
type Node = { layerid?: string; nodeName?: string; attrs?: Record<string, unknown>; childNodes?: Node[] }
/** „scale(…) translate(…)" eines Knotens; EasyEDA legt kleine Modelle so ab, dass erst die Umrechnung die Lage ergibt */
function moved(t: unknown): (p: Vec2) => Vec2 {
  const ops = [...S(t).matchAll(/(translate|scale)\s*\(([^)]*)\)/g)].map(m => ({ k: m[1], v: m[2].split(/[\s,]+/).filter(Boolean).map(Number) })).reverse()
  return p => ops.reduce((q, o) => o.k === 'scale' ? { x: q.x * (o.v[0] || 1), y: q.y * (o.v[1] ?? o.v[0] ?? 1) } : { x: q.x + (o.v[0] || 0), y: q.y + (o.v[1] || 0) }, p)
}
/** SVGNODE-Zeile: eingefügte Grafik als Flächen mit Löchern oder das 3D-Modell eines Bauteils; null = unlesbar */
export function stdNode(line: string, P: ToMm): { layer: string; areas: { outer: Vec2[]; holes: Vec2[][] }[]; model?: StdModel } | null {
  let node: Node
  try { node = JSON.parse(line.replace(/^SVGNODE~/, '')) as Node } catch { return null }
  const a = node?.attrs; if (!a) return null
  const layer = S(node.layerid) || S(a.layerid)
  if (a.c_etype === 'outline3D') {
    if (!/^[0-9a-f]{32}$/i.test(S(a.uuid))) return { layer, areas: [] }
    // Lage: Mitte des mitgelieferten Umrisses, wenn seine Größe zur Angabe passt; sonst der Ursprungswert
    const T = moved(a.transform), n = (node.childNodes ?? []).flatMap(c => S(c.attrs?.points).trim().split(/[\s,]+/).filter(Boolean).map(Number)).filter(Number.isFinite)
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (let i = 0; i + 1 < n.length; i += 2) { const p = T({ x: n[i], y: n[i + 1] }); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y) }
    const rot = S(a.c_rotation).split(',').map(Number), o = S(a.c_origin).split(',').map(Number), cw = N(a.c_width), ch = N(a.c_height)
    const fits = cw > 0 && ch > 0 ? Math.abs((x1 - x0) + (y1 - y0) - cw - ch) < 0.25 * (cw + ch) : (x1 - x0) * U > 0.2 && (y1 - y0) * U > 0.2
    const c = fits || !Number.isFinite(o[0]) || !Number.isFinite(o[1]) ? { x: (x0 + x1) / 2, y: (y0 + y1) / 2 } : { x: o[0], y: o[1] }
    if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) return { layer, areas: [] }
    return { layer, areas: [], model: { uuid: S(a.uuid).toLowerCase(), title: S(a.title), rot: [rot[0] || 0, rot[1] || 0, rot[2] || 0], center: P(c.x, c.y), z: N(a.z) * U } }
  }
  const areas: { outer: Vec2[]; holes: Vec2[][] }[] = []
  const walk = (x: Node, T: (p: Vec2) => Vec2) => {
    const own = moved(x.attrs?.transform), t = (p: Vec2) => T(own(p)), d = S(x.attrs?.d), pts = S(x.attrs?.points)
    if (d) areas.push(...evenOdd(svgPath(d, FINE).filter(l => l.length > 2).map(l => l.map(p => { const q = t(p); return P(q.x, q.y) }))))
    else if (/^polygon$/i.test(x.nodeName ?? '') && pts) { const l = ptsOf(pts, (u, v) => { const q = t({ x: N(u), y: N(v) }); return P(q.x, q.y) }); if (l.length > 2) areas.push({ outer: l, holes: [] }) }
    for (const c of x.childNodes ?? []) walk(c, t)
  }
  walk(node, p => p)
  return { layer, areas }
}

/** Kreis auf Kupfer: zwei Halbkreise als Bögen, damit er rund bleibt */
export const halfCircles = (c: Vec2, r: number): { a: Vec2; m: Vec2; b: Vec2 }[] => {
  const p = (x: number, y: number): Vec2 => ({ x: c.x + x * r, y: c.y + y * r })
  return [{ a: p(1, 0), m: p(0, 1), b: p(-1, 0) }, { a: p(-1, 0), m: p(0, -1), b: p(1, 0) }]
}
