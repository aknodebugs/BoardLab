// Platinenumriss aus einer Zeichnung: SVG (Pfade, Rechtecke, Kreise, Vielecke, Transformationen) oder DXF (LINE, ARC, CIRCLE, LWPOLYLINE, POLYLINE).
// Ergebnis sind geschlossene Konturen in mm, y nach unten; die größte ist der Umriss, alle anderen sind Ausschnitte.
import type { Board, Shape, Vec2 } from '../model'
import { chainLoops, distToSegment, pointInPoly, polyArea } from '../geom'

export interface OutlineImport { outline: Vec2[]; cutouts: Vec2[][]; width: number; height: number; open: number; notes: string[] }
type M = [number, number, number, number, number, number] // a b c d e f
const ID: M = [1, 0, 0, 1, 0, 0]
const mul = (m: M, n: M): M => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]]
const ap = (m: M, p: Vec2): Vec2 => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] })
const nums = (s: string): number[] => (s.match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? []).map(Number)
const TOL = 0.04

/** Punkte weglassen, die weniger als eps von der Verbindung ihrer Nachbarn abweichen (Douglas-Peucker auf der geschlossenen Kontur). */
function thin(loop: Vec2[], eps: number): Vec2[] {
  if (loop.length < 8) return loop
  // an dem Punkt beginnen, der am weitesten vom ersten entfernt ist – so bleiben beide Hälften offen
  let far = 0, fd = 0; loop.forEach((p, i) => { const d = Math.hypot(p.x - loop[0].x, p.y - loop[0].y); if (d > fd) { fd = d; far = i } })
  const dp = (pts: Vec2[]): Vec2[] => {
    if (pts.length < 3) return pts
    let worst = 0, wd = 0
    for (let i = 1; i < pts.length - 1; i++) { const d = distToSegment(pts[i], pts[0], pts[pts.length - 1]); if (d > wd) { wd = d; worst = i } }
    if (wd <= eps) return [pts[0], pts[pts.length - 1]]
    return [...dp(pts.slice(0, worst + 1)).slice(0, -1), ...dp(pts.slice(worst))]
  }
  const a = dp(loop.slice(0, far + 1)), b = dp([...loop.slice(far), loop[0]])
  const out = [...a.slice(0, -1), ...b.slice(0, -1)]
  return out.length >= 3 ? out : loop
}

function parseTransform(s: string | undefined): M {
  let m = ID
  for (const t of (s ?? '').matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)) {
    const v = nums(t[2]); let n: M = ID
    if (t[1] === 'matrix' && v.length >= 6) n = [v[0], v[1], v[2], v[3], v[4], v[5]]
    else if (t[1] === 'translate') n = [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0]
    else if (t[1] === 'scale') n = [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0]
    else if (t[1] === 'rotate') { const a = (v[0] ?? 0) * Math.PI / 180, c = Math.cos(a), si = Math.sin(a), r: M = [c, si, -si, c, 0, 0]; n = v.length >= 3 ? mul(mul([1, 0, 0, 1, v[1], v[2]], r), [1, 0, 0, 1, -v[1], -v[2]]) : r }
    else if (t[1] === 'skewX') n = [1, 0, Math.tan((v[0] ?? 0) * Math.PI / 180), 1, 0, 0]
    else if (t[1] === 'skewY') n = [1, Math.tan((v[0] ?? 0) * Math.PI / 180), 0, 1, 0, 0]
    m = mul(m, n)
  }
  return m
}

/** Länge mit Einheit → mm (px bei 96 dpi). Ohne Einheit: Benutzereinheiten (null). */
function lengthMm(s: string | undefined): number | null {
  const m = /^\s*([-+]?[\d.]+(?:e[-+]?\d+)?)\s*(mm|cm|in|pt|pc|px)?\s*$/i.exec(s ?? ''); if (!m) return null
  const v = Number(m[1]), u = (m[2] ?? '').toLowerCase()
  return u === 'mm' ? v : u === 'cm' ? v * 10 : u === 'in' ? v * 25.4 : u === 'pt' ? v * 25.4 / 72 : u === 'pc' ? v * 25.4 / 6 : u === 'px' ? v * 25.4 / 96 : null
}

function cubic(a: Vec2, b: Vec2, c: Vec2, d: Vec2, out: Vec2[], scale: number) {
  const len = (Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(c.x - b.x, c.y - b.y) + Math.hypot(d.x - c.x, d.y - c.y)) * scale
  const n = Math.max(4, Math.min(200, Math.ceil(len / 0.25)))
  for (let k = 1; k <= n; k++) { const t = k / n, u = 1 - t; out.push({ x: u * u * u * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t * t * t * d.x, y: u * u * u * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t * t * t * d.y }) }
}
function ellipseArc(a: Vec2, rx: number, ry: number, rotDeg: number, large: boolean, sweep: boolean, b: Vec2, out: Vec2[], scale: number) {
  if (rx === 0 || ry === 0) { out.push(b); return }
  rx = Math.abs(rx); ry = Math.abs(ry)
  const ph = rotDeg * Math.PI / 180, c = Math.cos(ph), s = Math.sin(ph)
  const dx = (a.x - b.x) / 2, dy = (a.y - b.y) / 2, x1 = c * dx + s * dy, y1 = -s * dx + c * dy
  const lam = x1 * x1 / (rx * rx) + y1 * y1 / (ry * ry); if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam) }
  const q = Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1) / (rx * rx * y1 * y1 + ry * ry * x1 * x1))) * (large === sweep ? -1 : 1)
  const cx1 = q * rx * y1 / ry, cy1 = -q * ry * x1 / rx, cx = c * cx1 - s * cy1 + (a.x + b.x) / 2, cy = s * cx1 + c * cy1 + (a.y + b.y) / 2
  const ang = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
  const t1 = ang(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry)
  let dt = ang((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry)
  if (!sweep && dt > 0) dt -= 2 * Math.PI; else if (sweep && dt < 0) dt += 2 * Math.PI
  const n = Math.max(4, Math.min(360, Math.ceil(Math.abs(dt) * Math.max(rx, ry) * scale / 0.2)))
  for (let k = 1; k <= n; k++) { const t = t1 + dt * k / n, ex = rx * Math.cos(t), ey = ry * Math.sin(t); out.push({ x: c * ex - s * ey + cx, y: s * ex + c * ey + cy }) }
  out[out.length - 1] = b
}

/** SVG-Pfad (Attribut d) → Linienzüge in Benutzereinheiten. */
export function svgPath(d: string, scale = 1): Vec2[][] {
  const tok = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? []
  const subs: Vec2[][] = []
  let cur: Vec2[] = [], p = { x: 0, y: 0 }, start = { x: 0, y: 0 }, i = 0, cmd = '', ctrl: Vec2 | null = null
  const n = () => Number(tok[i++])
  const flush = () => { if (cur.length > 1) subs.push(cur); cur = [] }
  while (i < tok.length) {
    if (/[a-zA-Z]/.test(tok[i])) cmd = tok[i++]
    else if (cmd === 'M') cmd = 'L'; else if (cmd === 'm') cmd = 'l'
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase(), o = rel ? p : { x: 0, y: 0 }
    if (C === 'Z') { if (cur.length > 2) cur.push({ ...start }); flush(); p = { ...start }; ctrl = null; continue }
    if (i >= tok.length) break
    if (C === 'M') { flush(); p = { x: o.x + n(), y: o.y + n() }; start = { ...p }; cur = [{ ...p }]; ctrl = null; cmd = rel ? 'm' : 'M'; continue }
    if (!cur.length) cur = [{ ...p }]
    if (C === 'L') { p = { x: o.x + n(), y: o.y + n() }; cur.push({ ...p }); ctrl = null }
    else if (C === 'H') { p = { x: (rel ? p.x : 0) + n(), y: p.y }; cur.push({ ...p }); ctrl = null }
    else if (C === 'V') { p = { x: p.x, y: (rel ? p.y : 0) + n() }; cur.push({ ...p }); ctrl = null }
    else if (C === 'C') { const b = { x: o.x + n(), y: o.y + n() }, c = { x: o.x + n(), y: o.y + n() }, e = { x: o.x + n(), y: o.y + n() }; cubic(p, b, c, e, cur, scale); ctrl = c; p = e }
    else if (C === 'S') { const b: Vec2 = ctrl ? { x: 2 * p.x - ctrl.x, y: 2 * p.y - ctrl.y } : { ...p }, c = { x: o.x + n(), y: o.y + n() }, e = { x: o.x + n(), y: o.y + n() }; cubic(p, b, c, e, cur, scale); ctrl = c; p = e }
    else if (C === 'Q' || C === 'T') {
      const q: Vec2 = C === 'Q' ? { x: o.x + n(), y: o.y + n() } : ctrl ? { x: 2 * p.x - ctrl.x, y: 2 * p.y - ctrl.y } : { ...p }, e = { x: o.x + n(), y: o.y + n() }
      cubic(p, { x: p.x + 2 / 3 * (q.x - p.x), y: p.y + 2 / 3 * (q.y - p.y) }, { x: e.x + 2 / 3 * (q.x - e.x), y: e.y + 2 / 3 * (q.y - e.y) }, e, cur, scale); ctrl = q; p = e
    } else if (C === 'A') { const rx = n(), ry = n(), rot = n(), large = n() !== 0, sweep = n() !== 0, e = { x: o.x + n(), y: o.y + n() }; ellipseArc(p, rx, ry, rot, large, sweep, e, cur, scale); p = e; ctrl = null }
    else i++
    if (C !== 'C' && C !== 'S' && C !== 'Q' && C !== 'T') ctrl = null
  }
  flush()
  return subs
}

const attrsOf = (tag: string): Record<string, string> => {
  const a: Record<string, string> = {}
  for (const m of tag.matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) a[m[1]] = m[3] ?? m[4] ?? ''
  const st = a.style; if (st) for (const kv of st.split(';')) { const [k, v] = kv.split(':'); if (k && v && !(k.trim() in a)) a[k.trim()] = v.trim() }
  return a
}

function svgStrokes(text: string): { strokes: Vec2[][]; notes: string[] } {
  const notes: string[] = []
  const src = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')
  const root = /<svg\b[^>]*>/i.exec(src); if (!root) throw new Error('Das ist keine SVG-Datei.')
  const ra = attrsOf(root[0]), vb = nums(ra.viewBox ?? ''), w = lengthMm(ra.width), h = lengthMm(ra.height)
  // Benutzereinheit → mm: aus Breite und viewBox, sonst 96 dpi
  let sx = 25.4 / 96, sy = 25.4 / 96, ox = 0, oy = 0
  if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
    ox = vb[0]; oy = vb[1]
    if (w) sx = w / vb[2]; else if (ra.width && !/%/.test(ra.width)) sx = (nums(ra.width)[0] ?? vb[2]) * 25.4 / 96 / vb[2]
    if (h) sy = h / vb[3]; else if (ra.height && !/%/.test(ra.height)) sy = (nums(ra.height)[0] ?? vb[3]) * 25.4 / 96 / vb[3]; else sy = sx
    if (!w && !ra.width) sy = sx
  }
  if (!w && !(vb.length === 4)) notes.push('Die SVG nennt keine Größe in mm – angenommen sind 96 Punkte je Zoll. Bei Bedarf die Breite unten vorgeben.')
  const base: M = [sx, 0, 0, sy, -ox * sx, -oy * sy]
  const strokes: Vec2[][] = []
  const stack: M[] = [base]
  let skip = 0, texts = 0
  for (const m of src.matchAll(/<(\/?)([\w:-]+)\b([^>]*?)(\/?)>/g)) {
    const close = m[1] === '/', name = m[2].replace(/^svg:/, '').toLowerCase(), self = m[4] === '/' || /^(path|rect|circle|ellipse|line|polyline|polygon|use|image|stop)$/.test(name)
    if (close) { if (/^(g|svg|defs|clippath|mask|symbol|pattern|marker|a|switch)$/.test(name)) { if (/^(defs|clippath|mask|symbol|pattern|marker)$/.test(name)) skip = Math.max(0, skip - 1); stack.pop() } continue }
    const a = attrsOf(m[0]), t = mul(stack[stack.length - 1], parseTransform(a.transform))
    if (/^(g|svg|defs|clippath|mask|symbol|pattern|marker|a|switch)$/.test(name)) {
      if (name === 'svg' && stack.length === 1 && m.index === root.index) { stack.push(base); continue }
      if (!self || m[4] !== '/') { stack.push(t); if (/^(defs|clippath|mask|symbol|pattern|marker)$/.test(name)) skip++ }
      continue
    }
    if (skip || a.display === 'none' || a.visibility === 'hidden') continue
    if (name === 'text') { texts++; continue }
    const sc = Math.sqrt(Math.abs(t[0] * t[3] - t[1] * t[2])) || 1
    let subs: Vec2[][] = []
    const v = (k: string) => Number.parseFloat(a[k] ?? '0') || 0
    if (name === 'path') subs = svgPath(a.d ?? '', sc)
    else if (name === 'rect') {
      const x = v('x'), y = v('y'), rw = v('width'), rh = v('height'); let rx = a.rx ? v('rx') : v('ry'), ry = a.ry ? v('ry') : rx
      rx = Math.min(rx, rw / 2); ry = Math.min(ry, rh / 2)
      if (rw > 0 && rh > 0) subs = rx > 0 && ry > 0
        ? svgPath(`M${x + rx} ${y}H${x + rw - rx}A${rx} ${ry} 0 0 1 ${x + rw} ${y + ry}V${y + rh - ry}A${rx} ${ry} 0 0 1 ${x + rw - rx} ${y + rh}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + rh - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`, sc)
        : [[{ x, y }, { x: x + rw, y }, { x: x + rw, y: y + rh }, { x, y: y + rh }, { x, y }]]
    } else if (name === 'circle' || name === 'ellipse') {
      const cx = v('cx'), cy = v('cy'), rx = name === 'circle' ? v('r') : v('rx'), ry = name === 'circle' ? v('r') : v('ry')
      if (rx > 0 && ry > 0) subs = svgPath(`M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`, sc)
    } else if (name === 'line') subs = [[{ x: v('x1'), y: v('y1') }, { x: v('x2'), y: v('y2') }]]
    else if (name === 'polyline' || name === 'polygon') {
      const n = nums(a.points ?? ''), pts: Vec2[] = []; for (let k = 0; k + 1 < n.length; k += 2) pts.push({ x: n[k], y: n[k + 1] })
      if (name === 'polygon' && pts.length > 2) pts.push({ ...pts[0] }); if (pts.length > 1) subs = [pts]
    }
    for (const s of subs) strokes.push(s.map(p => ap(t, p)))
  }
  if (texts) notes.push(`${texts} Textelement(e) übergangen – Schrift vorher in Pfade umwandeln.`)
  return { strokes, notes }
}

function dxfStrokes(text: string): { strokes: Vec2[][]; notes: string[] } {
  const lines = text.split(/\r?\n/), pairs: [number, string][] = []
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([parseInt(lines[i], 10), lines[i + 1].trim()])
  const notes: string[] = []
  let unit = 1
  const iu = pairs.findIndex(p => p[0] === 9 && p[1] === '$INSUNITS')
  if (iu >= 0) { const u = parseInt(pairs[iu + 1]?.[1] ?? '4', 10); unit = u === 1 ? 25.4 : u === 2 ? 304.8 : u === 5 ? 10 : u === 6 ? 1000 : 1; if (u === 0) notes.push('Die DXF nennt keine Einheit – angenommen sind Millimeter.') }
  else notes.push('Die DXF nennt keine Einheit – angenommen sind Millimeter.')
  let start = pairs.findIndex((p, i) => p[0] === 2 && p[1] === 'ENTITIES' && pairs[i - 1]?.[1] === 'SECTION'); if (start < 0) start = 0
  const strokes: Vec2[][] = []
  const Y = (y: number) => -y // DXF: y nach oben
  const bulge = (a: Vec2, b: Vec2, bu: number, out: Vec2[]) => {
    if (Math.abs(bu) < 1e-9) { out.push(b); return }
    const th = 4 * Math.atan(bu), ch = Math.hypot(b.x - a.x, b.y - a.y), r = ch / (2 * Math.sin(Math.abs(th) / 2)), hh = r * Math.cos(th / 2) * Math.sign(bu)
    const ux = (b.x - a.x) / ch, uy = (b.y - a.y) / ch, c = { x: (a.x + b.x) / 2 - uy * hh, y: (a.y + b.y) / 2 + ux * hh }
    const a0 = Math.atan2(a.y - c.y, a.x - c.x), n = Math.max(3, Math.ceil(Math.abs(th) * r * unit / 0.2))
    for (let k = 1; k <= n; k++) { const t = a0 + th * k / n; out.push({ x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) }) }
    out[out.length - 1] = b
  }
  let i = start, skipped = 0
  while (i < pairs.length) {
    if (pairs[i][0] !== 0) { i++; continue }
    const type = pairs[i][1]; let j = i + 1
    const g: [number, string][] = []
    while (j < pairs.length && pairs[j][0] !== 0) g.push(pairs[j++])
    const f = (c: number, d = 0) => { const p = g.find(x => x[0] === c); return p ? Number(p[1]) : d }
    if (type === 'ENDSEC') break
    if (type === 'LINE') strokes.push([{ x: f(10), y: f(20) }, { x: f(11), y: f(21) }])
    else if (type === 'CIRCLE') { const c = { x: f(10), y: f(20) }, r = f(40), pts: Vec2[] = [], n = Math.max(24, Math.ceil(2 * Math.PI * r * unit / 0.2)); for (let k = 0; k <= n; k++) pts.push({ x: c.x + r * Math.cos(2 * Math.PI * k / n), y: c.y + r * Math.sin(2 * Math.PI * k / n) }); strokes.push(pts) }
    else if (type === 'ARC') { const c = { x: f(10), y: f(20) }, r = f(40), a0 = f(50) * Math.PI / 180; let a1 = f(51) * Math.PI / 180; if (a1 <= a0) a1 += 2 * Math.PI; const n = Math.max(3, Math.ceil((a1 - a0) * r * unit / 0.2)), pts: Vec2[] = []; for (let k = 0; k <= n; k++) { const t = a0 + (a1 - a0) * k / n; pts.push({ x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) }) } strokes.push(pts) }
    else if (type === 'LWPOLYLINE') {
      const v: { p: Vec2; b: number }[] = []
      for (const [c, s] of g) { if (c === 10) v.push({ p: { x: Number(s), y: 0 }, b: 0 }); else if (c === 20 && v.length) v[v.length - 1].p.y = Number(s); else if (c === 42 && v.length) v[v.length - 1].b = Number(s) }
      const closed = (f(70) & 1) === 1, pts: Vec2[] = v.length ? [v[0].p] : []
      for (let k = 0; k < v.length - (closed ? 0 : 1); k++) bulge(v[k].p, v[(k + 1) % v.length].p, v[k].b, pts)
      if (pts.length > 1) strokes.push(pts)
    } else if (type === 'POLYLINE') {
      const closed = (f(70) & 1) === 1, v: { p: Vec2; b: number }[] = []
      while (j < pairs.length && pairs[j][1] === 'VERTEX') { const vg: [number, string][] = []; j++; while (j < pairs.length && pairs[j][0] !== 0) vg.push(pairs[j++]); const q = (c: number) => Number(vg.find(x => x[0] === c)?.[1] ?? 0); v.push({ p: { x: q(10), y: q(20) }, b: q(42) }) }
      const pts: Vec2[] = v.length ? [v[0].p] : []
      for (let k = 0; k < v.length - (closed ? 0 : 1); k++) bulge(v[k].p, v[(k + 1) % v.length].p, v[k].b, pts)
      if (pts.length > 1) strokes.push(pts)
    } else if (type === 'SPLINE' || type === 'ELLIPSE' || type === 'INSERT') skipped++
    i = j
  }
  if (skipped) notes.push(`${skipped} Element(e) (Spline, Ellipse oder Block) übergangen – in der Zeichnung in Linien und Bögen auflösen.`)
  return { strokes: strokes.map(s => s.map(p => ({ x: p.x * unit, y: Y(p.y) * unit }))), notes }
}

/**
 * Liest Umriss und Ausschnitte aus einer SVG- oder DXF-Datei. `targetWidth` (mm) skaliert die Zeichnung auf diese Breite.
 * Die Konturen liegen danach mit ihrer linken oberen Ecke im Ursprung.
 */
export function importOutline(text: string, targetWidth = 0): OutlineImport {
  const isSvg = /<svg\b/i.test(text), isDxf = !isSvg && /(^|\n)\s*0\s*\r?\n\s*SECTION/i.test(text)
  if (!isSvg && !isDxf) throw new Error('Weder SVG noch DXF erkannt.')
  const { strokes, notes } = isSvg ? svgStrokes(text) : dxfStrokes(text)
  const shapes: Shape[] = []
  let loops: Vec2[][] = []
  for (const s of strokes) {
    if (s.length > 3 && Math.hypot(s[0].x - s[s.length - 1].x, s[0].y - s[s.length - 1].y) <= TOL) loops.push(s.slice(0, -1))
    else for (let k = 1; k < s.length; k++) shapes.push({ t: 'line', a: s[k - 1], b: s[k], w: 0 })
  }
  const segs = shapes.length
  const chained = chainLoops(shapes, TOL)
  loops.push(...chained)
  const used = chained.reduce((n, l) => n + l.length, 0)
  // doppelte Punkte und Kleinstkonturen entfernen
  loops = loops.map(l => l.filter((p, i) => { const q = l[(i + l.length - 1) % l.length]; return Math.hypot(p.x - q.x, p.y - q.y) > 1e-6 })).filter(l => l.length >= 3 && Math.abs(polyArea(l)) > 0.01).map(l => thin(l, 0.01))
  if (!loops.length) throw new Error('In der Datei ist keine geschlossene Kontur. Der Umriss muss ein geschlossener Linienzug sein.')
  loops.sort((a, b) => Math.abs(polyArea(b)) - Math.abs(polyArea(a)))
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const p of loops[0]) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y) }
  const k = targetWidth > 0 && x1 > x0 ? targetWidth / (x1 - x0) : 1
  const T = (p: Vec2): Vec2 => ({ x: Math.round((p.x - x0) * k * 1e4) / 1e4, y: Math.round((p.y - y0) * k * 1e4) / 1e4 })
  // Ausschnitte: nur Konturen, die im Umriss liegen
  const inside = (l: Vec2[]) => l.every(p => pointInPoly(p.x, p.y, loops[0]))
  const cut = loops.slice(1).filter(inside)
  if (loops.length - 1 - cut.length) notes.push(`${loops.length - 1 - cut.length} Kontur(en) außerhalb des Umrisses übergangen.`)
  const open = Math.max(0, segs - used)
  if (open > 0) notes.push('Einige Linien schließen sich nicht zu einer Kontur und wurden übergangen.')
  return { outline: loops[0].map(T), cutouts: cut.map(l => l.map(T)), width: (x1 - x0) * k, height: (y1 - y0) * k, open, notes }
}

/** Setzt Umriss und Ausschnitte der Platine; `at` ist die linke obere Ecke. */
export function applyOutline(b: Board, o: OutlineImport, at: Vec2): Board {
  const mv = (l: Vec2[]) => l.map(p => ({ x: p.x + at.x, y: p.y + at.y }))
  const outline = [mv(o.outline), ...o.cutouts.map(mv)]
  return { ...b, outline, bbox: { minX: at.x, minY: at.y, maxX: at.x + o.width, maxY: at.y + o.height }, edited: true }
}

/**
 * Alle geschlossenen Konturen einer SVG- oder DXF-Zeichnung (für Logos): linke obere Ecke im Ursprung,
 * `targetWidth` (mm) skaliert auf diese Gesamtbreite.
 */
export function importLoops(text: string, targetWidth = 0): { loops: Vec2[][]; width: number; height: number } {
  const isSvg = /<svg\b/i.test(text), isDxf = !isSvg && /(^|\n)\s*0\s*\r?\n\s*SECTION/i.test(text)
  if (!isSvg && !isDxf) throw new Error('Weder SVG noch DXF erkannt.')
  const { strokes } = isSvg ? svgStrokes(text) : dxfStrokes(text)
  const shapes: Shape[] = []
  let loops: Vec2[][] = []
  for (const s of strokes) {
    if (s.length > 3 && Math.hypot(s[0].x - s[s.length - 1].x, s[0].y - s[s.length - 1].y) <= TOL) loops.push(s.slice(0, -1))
    else for (let k = 1; k < s.length; k++) shapes.push({ t: 'line', a: s[k - 1], b: s[k], w: 0 })
  }
  loops.push(...chainLoops(shapes, TOL))
  loops = loops.filter(l => l.length >= 3 && Math.abs(polyArea(l)) > 1e-4)
  if (!loops.length) throw new Error('In der Datei ist keine geschlossene Kontur.')
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const l of loops) for (const p of l) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y) }
  const k = targetWidth > 0 && x1 > x0 ? targetWidth / (x1 - x0) : 1
  return { loops: loops.map(l => l.map(p => ({ x: (p.x - x0) * k, y: (p.y - y0) * k }))), width: (x1 - x0) * k, height: (y1 - y0) * k }
}
