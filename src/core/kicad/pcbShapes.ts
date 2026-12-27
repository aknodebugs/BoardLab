// Zeichnungen und Texte einer KiCad-Platine: Linien, Bögen, Kurven, Flächen, Texte, Textkästen, Tabellen und Bemaßungen.
// Beschreibung des Formats: dev-docs.kicad.org, „Board File Format"; Feinheiten an echten Platinen von KiCad 4 bis 10 geprüft.
import type { Shape, TextItem, Vec2 } from '../model'
import { add, arcPoints, circlePoints, DEG, keyhole, rotate } from '../geom'
import { child, children, num, str, type SExpr } from '../sexpr'
import { textWidthUnits } from '../export/strokeFont'

export const xy = (e: SExpr[] | undefined): Vec2 => ({ x: num(e?.[1]), y: num(e?.[2]) })
/** Schalter in allen Schreibweisen: bloßes Wort, „(name)", „(name yes)", „(name no)"; undefined = nicht angegeben */
export function flag(e: SExpr[] | undefined, name: string, from = 1): boolean | undefined {
  if (!e) return undefined
  if (e.indexOf(name, from) >= 0) return true
  const c = child(e, name)
  return c ? !/^(no|none|false)$/.test(str(c[1], 'yes')) : undefined
}
/** Punktliste „(pts (xy …) (arc …))" */
export function ptsOf(e: SExpr[] | undefined): Vec2[] {
  const out: Vec2[] = []
  if (!e) return out
  for (let i = 1; i < e.length; i++) {
    const c = e[i]
    if (!Array.isArray(c)) continue
    if (c[0] === 'xy') out.push({ x: num(c[1]), y: num(c[2]) })
    else if (c[0] === 'arc') for (const q of arcPoints(xy(child(c, 'start')), xy(child(c, 'mid')), xy(child(c, 'end')), 0.05)) out.push(q)
  }
  return out
}

// ---------- Formen ----------

/** Linienbreite, wenn die Datei bei einer ungefüllten Form keine nennt */
const LINE = 0.1
export const widthOf = (e: SExpr[]): number => num(child(child(e, 'stroke') ?? e, 'width')?.[1])

/** Kubische Bézierkurve als Punkte, höchstens `tol` neben der Kurve */
export function bezier(p: Vec2[], tol = 0.005): Vec2[] {
  const [a, b, c, d] = p, bend = Math.max(Math.hypot(a.x - 2 * b.x + c.x, a.y - 2 * b.y + c.y), Math.hypot(b.x - 2 * c.x + d.x, b.y - 2 * c.y + d.y))
  const n = Math.max(1, Math.min(200, Math.ceil(Math.sqrt(0.75 * bend / tol)))), out: Vec2[] = []
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t, f = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]
    out.push({ x: f[0] * a.x + f[1] * b.x + f[2] * c.x + f[3] * d.x, y: f[0] * a.y + f[1] * b.y + f[2] * c.y + f[3] * d.y })
  }
  out[0] = a; out[n] = d
  return out
}
const lines = (pts: Vec2[], w: number, closed = false): Shape[] => pts.slice(closed ? 0 : 1).map((q, i) => closed ? { t: 'line', a: q, b: pts[(i + 1) % pts.length], w } : { t: 'line', a: pts[i], b: q, w })

/** gr_…, fp_… und die Teilformen eigener Pads → Formen in den Koordinaten der Datei */
export function parseShape(e: SExpr[], onEdge = false): Shape[] {
  const kind = str(e[0]).replace(/^(gr|fp)_/, ''), w0 = widthOf(e), fillE = child(e, 'fill')
  const fill = fillE ? /^(solid|yes)$/.test(str(fillE[1])) : kind === 'poly' ? !onEdge : (kind === 'rect' || kind === 'bbox' || kind === 'circle') && !(w0 > 0)
  const w = w0 > 0 ? w0 : fill ? 0 : LINE, start = () => xy(child(e, 'start')), end = () => xy(child(e, 'end'))
  if (kind === 'line' || kind === 'vector') return [{ t: 'line', a: start(), b: end(), w }]
  if (kind === 'rect' || kind === 'bbox') {
    const a = start(), b = end(), r = Math.min(num(child(e, 'radius')?.[1]), Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2)
    const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y)
    const pts = r > 0.001
      ? ([[x1 - r, y1 - r, 0], [x0 + r, y1 - r, 90], [x0 + r, y0 + r, 180], [x1 - r, y0 + r, 270]] as const).flatMap(([cx, cy, a0]) => Array.from({ length: 13 }, (_, i) => { const t = (a0 + 7.5 * i) * DEG; return { x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) } }))
      : [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
    return [{ t: 'poly', pts, w, fill }]
  }
  if (kind === 'circle') { const c = xy(child(e, 'center')), p = end(); return [{ t: 'circle', c, r: Math.hypot(p.x - c.x, p.y - c.y), w, fill }] }
  if (kind === 'arc') {
    const mid = child(e, 'mid')
    if (mid) return [{ t: 'arc', a: start(), m: xy(mid), b: end(), w }]
    // bis KiCad 5: start = Mittelpunkt, end = Anfang des Bogens, angle = Winkel im Uhrzeigersinn
    const c = start(), s = end(), ang = num(child(e, 'angle')?.[1]), turn = (deg: number): Vec2 => add(c, rotate({ x: s.x - c.x, y: s.y - c.y }, -deg))
    return Math.abs(ang) >= 359.99 ? [{ t: 'circle', c, r: Math.hypot(s.x - c.x, s.y - c.y), w, fill: false }] : [{ t: 'arc', a: s, m: turn(ang / 2), b: turn(ang), w }]
  }
  if (kind === 'poly') { const pts = ptsOf(child(e, 'pts')); return pts.length < 2 ? [] : [{ t: 'poly', pts, w, fill: fill && pts.length > 2 }] }
  if (kind === 'curve') { const p = ptsOf(child(e, 'pts')); return p.length < 4 ? [] : lines(bezier(p), w) }
  if (kind === 'ellipse') {
    const c = xy(child(e, 'center')), a = num(child(e, 'major_radius')?.[1]), b = num(child(e, 'minor_radius')?.[1]), rot = num(child(e, 'rotation_angle')?.[1])
    return a > 0 && b > 0 ? [{ t: 'poly', pts: circlePoints({ x: 0, y: 0 }, 1, 96).map(p => add(c, rotate({ x: p.x * a, y: p.y * b }, rot))), w, fill }] : []
  }
  return []
}

export function transformShape(s: Shape, at: Vec2, rot: number): Shape {
  const T = (p: Vec2) => add(rotate(p, rot), at)
  if (s.t === 'line') return { ...s, a: T(s.a), b: T(s.b) }
  if (s.t === 'arc') return { ...s, a: T(s.a), m: T(s.m), b: T(s.b) }
  if (s.t === 'circle') return { ...s, c: T(s.c) }
  return { ...s, pts: s.pts.map(T) }
}

// ---------- Texte ----------

export interface TextCtx {
  version: number
  /** Wert einer Textvariablen (${NAME}); undefined = unbekannt, bleibt stehen */
  vars: (name: string) => string | undefined
}
const ESC: Record<string, string> = { slash: '/', backslash: '\\', dblquote: '"', quote: "'", lt: '<', gt: '>', colon: ':', bar: '|', brace: '{', space: ' ', tab: '\t', return: '\n' }
/** Überstrich vor KiCad 6: ~ schaltet ihn ein und aus (auch Leerzeichen und Klammer beenden ihn), ~~ ist eine Tilde */
export function oldOverbar(s: string): string {
  if (!s.includes('~') || s === '~' || s.includes('~{')) return s
  let out = '', on = false
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '~') { if (s[i + 1] === '~') { out += '~'; i++ } else { out += on ? '}' : '~{'; on = !on } continue }
    if (on && (s[i] === ' ' || s[i] === '}' || s[i] === ')')) { out += '}'; on = false }
    out += s[i]
  }
  return on ? out + '}' : out
}
/** Variablen und Umschreibungen ({slash} …) einsetzen */
export function showText(s: string, c: TextCtx): string {
  if (c.version < 20210606) s = oldOverbar(s)
  for (let k = 0; k < 4 && s.includes('${'); k++) { const t = s.replace(/\$\{([^${}]+)\}/g, (all, n: string) => c.vars(n) ?? all); if (t === s) break; s = t }
  return s.includes('{') ? s.replace(/(^|[^$~^_])\{(\w+)\}/g, (all, p: string, n: string) => ESC[n] !== undefined ? p + ESC[n] : all) : s
}
export const isHidden = (e: SExpr[]): boolean => flag(e, 'hide', 3) === true || flag(child(e, 'effects'), 'hide') === true

/** Zeilenabstand der KiCad-Schrift je Texthöhe */
export const PITCH = 1.61
/**
 * Versatz vom Bezugspunkt der KiCad-Schrift zu dem von BoardLab (Mitte der Großbuchstaben, Grundlinie bzw. deren Oberkante),
 * auf der Platine gemessen. Beim Schreiben als KiCad-Datei wird er wieder abgezogen.
 */
export function anchorShift(t: Pick<TextItem, 'size' | 'thickness' | 'justify' | 'vAlign' | 'mirror' | 'rot'>): Vec2 {
  const y = (t.vAlign === 'bottom' ? -0.122 : t.vAlign === 'top' ? 0.048 : -0.037) * t.size - 0.052 * t.thickness
  const x = (t.justify === 'left' ? 1 : t.justify === 'right' ? -1 : 0) * t.thickness / 1.52
  return rotate({ x: t.mirror ? -x : x, y }, t.rot)
}
interface Style { size: number; wscale: number; thickness: number; justify: 'left' | 'right' | 'center'; vAlign: 'top' | 'middle' | 'bottom'; mirror: boolean; italic: boolean; spacing: number; face: string }
function styleOf(e: SExpr[]): Style {
  const eff = child(e, 'effects') ?? [], font = child(eff, 'font') ?? [], sz = child(font, 'size'), j = child(eff, 'justify') ?? []
  const size = Math.max(0.001, Math.abs(num(sz?.[1], 1.524))), width = Math.max(0.001, Math.abs(num(sz?.[2], size))), small = Math.min(size, width), t = num(child(font, 'thickness')?.[1])
  return {
    size, wscale: +(width / size).toFixed(6), thickness: +Math.min(t > 1e-4 ? t : small / (flag(font, 'bold') ? 5 : 8), small / 4).toFixed(6),
    justify: j.includes('left') ? 'left' : j.includes('right') ? 'right' : 'center', vAlign: j.includes('top') ? 'top' : j.includes('bottom') ? 'bottom' : 'middle',
    mirror: j.includes('mirror'), italic: flag(font, 'italic') === true, spacing: num(child(font, 'line_spacing')?.[1], 1) || 1, face: str(child(font, 'face')?.[1])
  }
}
/** at: Bezugspunkt in Board-Koordinaten, wie KiCad ihn versteht */
function textItem(e: SExpr[], layer: string, text: string, at: Vec2, rot: number, s: Style): TextItem {
  const t: TextItem = { layer, text, at, rot, size: s.size, thickness: s.thickness, mirror: s.mirror, justify: s.justify, vAlign: s.vAlign, wscale: s.wscale }
  if (text.includes('\n')) t.pitch = +(PITCH * s.spacing).toFixed(4)
  if (s.italic) t.italic = true
  if (flag(child(e, 'layer'), 'knockout', 2) || flag(e, 'knockout', 3)) t.knockout = +Math.max(s.thickness / 2, s.size / 9).toFixed(4)
  t.at = add(at, anchorShift(t))
  // Umrisse einer TrueType-Schrift: absolute Koordinaten, je Zeichenteil Außenkontur und Löcher
  const rc = child(e, 'render_cache')
  if (rc && str(rc[1]) === text) {
    const local = (p: Vec2): Vec2 => { const q = rotate({ x: p.x - t.at.x, y: p.y - t.at.y }, -rot); return { x: +((t.mirror ? -q.x : q.x) / t.size).toFixed(5), y: +(q.y / t.size).toFixed(5) } }
    const polys = children(rc, 'polygon').map(g => { const [o, ...h] = children(g, 'pts').map(ptsOf).filter(l => l.length >= 3); return o ? keyhole(o, h).map(local) : [] }).filter(l => l.length)
    if (polys.length) t.glyphs = { text, polys, ...(s.face ? { face: s.face } : {}) }
  }
  return t
}
/** gr_text, fp_text und sichtbare Felder. place: Lage im Footprint → Platine; upright: nie über Kopf */
export function parseText(e: SExpr[], raw: string, c: TextCtx, place: (p: Vec2) => Vec2 = p => p, upright = false): TextItem | undefined {
  const layer = str(child(e, 'layer')?.[1]), at = child(e, 'at')
  if (!layer) return undefined
  let rot = num(at?.find((v, i) => i > 2 && typeof v === 'string' && v !== 'unlocked'))
  if (upright && flag(at, 'unlocked') !== true && flag(e, 'unlocked', 3) !== true) { while (rot > 90) rot -= 180; while (rot <= -90) rot += 180 }
  const t = textItem(e, layer, showText(raw, c), place(at ? xy(at) : { x: 0, y: 0 }), rot, styleOf(e))
  // hinter dem Text selbst: Der darf auch „locked“ heißen
  return flag(e, 'locked', e[0] === 'gr_text' ? 2 : 3) ? { ...t, locked: true } : t
}

/** Text an Leerzeichen umbrechen, sodass keine Zeile breiter wird als `max` (mm); einzelne lange Wörter bleiben ganz */
export function wrapText(text: string, size: number, wscale: number, max: number): string {
  const wide = (s: string) => textWidthUnits(s) * size * wscale
  return text.split('\n').map(row => {
    const out: string[] = []; let cur = ''
    for (const word of row.split(' ')) { const next = cur ? cur + ' ' + word : word; if (cur && wide(next) > max) { out.push(cur); cur = word } else cur = next }
    return [...out, cur].join('\n')
  }).join('\n')
}
/** Ecken eines Textkastens oder einer Tabellenzelle; schräg stehende nennen sie als Punktliste */
const cornersOf = (e: SExpr[]): Vec2[] => { const a = child(e, 'start'), b = child(e, 'end'); return a && b ? [xy(a), { x: num(b[1]), y: num(a[2]) }, xy(b), { x: num(a[1]), y: num(b[2]) }] : ptsOf(child(e, 'pts')) }
/** Textkasten bzw. Tabellenzelle: Rahmen und umbrochener Text */
export function parseTextBox(e: SExpr[], raw: string, c: TextCtx, cell = false, layer = str(child(e, 'layer')?.[1])): { shapes: Shape[]; text?: TextItem } {
  const s = styleOf(e), rot = num(child(e, 'angle')?.[1]), w = child(e, 'stroke') || child(e, 'width') ? widthOf(e) : -1, box = cornersOf(e)
  if (box.length < 3) return { shapes: [] }
  const shapes: Shape[] = !cell && (c.version < 20230825 ? w >= 0 : flag(e, 'border') !== false) ? lines(box, w > 0 ? w : LINE, true) : []
  const text = showText(raw, c)
  if (!text.trim()) return { shapes }
  // Kasten im gedrehten Textsystem
  const q = box.map(p => rotate(p, -rot)), x0 = Math.min(...q.map(p => p.x)), x1 = Math.max(...q.map(p => p.x)), y0 = Math.min(...q.map(p => p.y)), y1 = Math.max(...q.map(p => p.y))
  const m = child(e, 'margins'), std = Math.max(0, w) / 2 + 0.75 * s.size, [ml, mt, mr, mb] = m ? [1, 2, 3, 4].map(i => num(m[i])) : [std, std, std, std]
  const [l, r] = s.mirror ? [x1 - ml, x0 + mr] : [x0 + ml, x1 - mr]
  const at = rotate({ x: s.justify === 'left' ? l : s.justify === 'right' ? r : (l + r) / 2, y: s.vAlign === 'top' ? y0 + mt : s.vAlign === 'bottom' ? y1 - mb : (y0 + mt + y1 - mb) / 2 }, rot)
  const rc = str(child(e, 'render_cache')?.[1])
  return { shapes, text: textItem(e, layer, rc && rc.replace(/\s+/g, '') === text.replace(/\s+/g, '') ? rc : wrapText(text, s.size, s.wscale, Math.abs(r - l)), at, rot, s) }
}
/** Tabelle: Zellentexte, Außenrahmen und Trennlinien. Gerechnet wird im gedrehten System der Tabelle (Winkel der ersten Zelle) */
export function parseTable(e: SExpr[], c: TextCtx): { layer: string; shapes: Shape[]; texts: TextItem[] } {
  const layer = str(child(e, 'layer')?.[1]), cells = children(child(e, 'cells') ?? [], 'table_cell'), border = child(e, 'border') ?? [], sep = child(e, 'separators') ?? [], rot = num(child(cells[0] ?? [], 'angle')?.[1])
  const shapes: Shape[] = [], texts: TextItem[] = [], at: { x0: number; y0: number; x1: number; y1: number }[] = []
  for (const k of cells) {
    const span = child(k, 'span'); if (span && (num(span[1]) === 0 || num(span[2]) === 0)) continue
    const q = cornersOf(k).map(p => rotate(p, -rot)), t = parseTextBox(k, str(k[1]), c, true, layer).text
    if (q.length > 2) at.push({ x0: Math.min(...q.map(p => p.x)), y0: Math.min(...q.map(p => p.y)), x1: Math.max(...q.map(p => p.x)), y1: Math.max(...q.map(p => p.y)) })
    if (t) texts.push(t)
  }
  if (!at.length) return { layer, shapes, texts }
  const X0 = Math.min(...at.map(k => k.x0)), Y0 = Math.min(...at.map(k => k.y0)), X1 = Math.max(...at.map(k => k.x1)), Y1 = Math.max(...at.map(k => k.y1))
  /** Linien einer Art; Strichbreite −1 heißt „ohne", 0 die übliche */
  const draw = (style: SExpr[]) => { const w = widthOf(style); return (x0: number, y0: number, x1: number, y1: number) => { if (w >= 0) shapes.push({ t: 'line', a: rotate({ x: x0, y: y0 }, rot), b: rotate({ x: x1, y: y1 }, rot), w: w || LINE }) } }
  const outer = draw(border), inner = draw(sep)
  if (flag(border, 'external')) { outer(X0, Y0, X1, Y0); outer(X1, Y0, X1, Y1); outer(X1, Y1, X0, Y1); outer(X0, Y1, X0, Y0) }
  for (const k of at) {
    if (k.x1 < X1 - 0.001 && flag(sep, 'cols')) inner(k.x1, k.y0, k.x1, k.y1)
    const head = k.y0 < Y0 + 0.001 && flag(border, 'header')
    if (k.y1 < Y1 - 0.001 && (head || flag(sep, 'rows'))) (head ? outer : inner)(k.x0, k.y1, k.x1, k.y1)
  }
  return { layer, shapes, texts }
}

/** Bemaßung: Hilfslinien, Maßlinie mit Pfeilen und der Text, den KiCad mit abspeichert */
export function parseDimension(e: SExpr[], c: TextCtx): { layer: string; shapes: Shape[]; texts: TextItem[] } {
  const layer = str(child(e, 'layer')?.[1]), gt = child(e, 'gr_text'), t = gt && !isHidden(gt) ? parseText(gt, str(gt[1]), c) : undefined, texts = t ? [t] : [], shapes: Shape[] = []
  const type = str(child(e, 'type')?.[1]), style = child(e, 'style') ?? [], w = num(child(style, 'thickness')?.[1]) || widthOf(e) || LINE, len = num(child(style, 'arrow_length')?.[1], 1.27)
  const line = (a: Vec2, b: Vec2) => { if (Math.hypot(b.x - a.x, b.y - a.y) > 1e-6) shapes.push({ t: 'line', a, b, w }) }
  if (!type) {
    // bis KiCad 5: alle Linien stehen einzeln in der Datei
    for (const k of ['feature1', 'feature2', 'crossbar', 'arrow1a', 'arrow1b', 'arrow2a', 'arrow2b']) shapes.push(...lines(ptsOf(child(child(e, k) ?? [], 'pts')), w))
    return { layer, shapes, texts }
  }
  const [s, z] = ptsOf(child(e, 'pts')); if (!s || !z) return { layer, shapes, texts }
  const go = (p: Vec2, d: Vec2, k: number): Vec2 => { const n = Math.hypot(d.x, d.y) || 1; return { x: p.x + d.x / n * k, y: p.y + d.y / n * k } }, sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y })
  /** Pfeilspitze bei p, die Schenkel zeigen in Richtung d */
  const arrow = (p: Vec2, d: Vec2) => { for (const a of [27.5, -27.5]) line(p, go(p, rotate(d, a), len)) }
  if (type === 'aligned' || type === 'orthogonal') {
    const h = num(child(e, 'height')?.[1]), d = sub(z, s), off = num(child(style, 'extension_offset')?.[1]), over = num(child(style, 'extension_height')?.[1])
    let a: Vec2, b: Vec2
    if (type === 'aligned') { const up = h > 0 ? { x: -d.y, y: d.x } : { x: d.y, y: -d.x }; a = go(s, up, Math.abs(h)); b = go(z, up, Math.abs(h)) } else if (num(child(e, 'orientation')?.[1]) === 0) { a = { x: s.x, y: s.y + h }; b = { x: z.x, y: a.y } } else { a = { x: s.x + h, y: s.y }; b = { x: a.x, y: z.y } }
    for (const [p, q] of [[s, a], [z, b]]) { const v = sub(q, p), n = Math.hypot(v.x, v.y); if (n > off) line(go(p, v, off), go(q, v, over)) }
    // liegt der Text auf der Maßlinie, bleibt sie dort frei
    const v = sub(b, a), n = Math.hypot(v.x, v.y) || 1, r = t && sub(t.at, a), u = r ? (r.x * v.x + r.y * v.y) / n : 0, side = r ? Math.abs(r.x * v.y - r.y * v.x) / n : 9e9
    const half = t && side < t.size ? textWidthUnits(t.text) * t.size * (t.wscale ?? 1) / 2 + t.size / 2 : 0
    if (half > 0 && u + half > 0 && u - half < n) { if (u - half > 0) line(a, go(a, v, u - half)); if (u + half < n) line(go(a, v, u + half), b) } else line(a, b)
    const out = str(child(style, 'arrow_direction')?.[1]) === 'inward' ? -1 : 1
    arrow(a, { x: v.x * out, y: v.y * out }); arrow(b, { x: -v.x * out, y: -v.y * out })
  } else if (type === 'leader') { line(s, z); arrow(s, sub(z, s)); if (t) line(z, { x: t.at.x, y: z.y }) } else {
    // Mittelpunkt (Kreuz) und Radius (Kreuz und Strich)
    const d = type === 'center' ? sub(z, s) : { x: len, y: 0 }
    for (const a of [0, 90]) line(add(s, rotate(d, a)), add(s, rotate(d, a + 180)))
    if (type === 'radial') { const l = num(child(e, 'leader_length')?.[1]); line(z, go(z, sub(z, s), l)); arrow(z, sub(z, s)) }
  }
  return { layer, shapes, texts }
}
