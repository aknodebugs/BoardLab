// Platinenumriss aus einer Zeichnung: SVG (Pfade, Rechtecke, Kreise, Vielecke, Transformationen) oder DXF (LINE, ARC, CIRCLE, LWPOLYLINE, POLYLINE).
// Ergebnis sind geschlossene Konturen in mm, y nach unten; die größte ist der Umriss, alle anderen sind Ausschnitte.
import type { Board, Shape, Vec2 } from '../model'
import { arcSteps, distToSegment, polyArea } from '../geom'
import { boardOutline, chainLoops, ownOutline, uniqueLoops, withPartLoops } from '../contour'

export interface OutlineImport { outline: Vec2[]; cutouts: Vec2[][]; width: number; height: number; open: number; notes: string[] }
type M = [number, number, number, number, number, number] // a b c d e f
const ID: M = [1, 0, 0, 1, 0, 0]
const mul = (m: M, n: M): M => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]]
const ap = (m: M, p: Vec2): Vec2 => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] })
const nums = (s: string): number[] => (s.match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? []).map(Number)
const TOL = 0.04, GAP = 0.2, THIN = 0.005 // mm: Fangweite, geschlossene Lücke, erlaubte Abweichung beim Ausdünnen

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

/** Bézier-Kurve in so viele Stücke, dass die Sehnen höchstens 1 µm abweichen (Schranke über die zweite Ableitung) */
function cubic(a: Vec2, b: Vec2, c: Vec2, d: Vec2, out: Vec2[], scale: number) {
  const m = Math.max(Math.hypot(a.x - 2 * b.x + c.x, a.y - 2 * b.y + c.y), Math.hypot(b.x - 2 * c.x + d.x, b.y - 2 * c.y + d.y)) * scale
  const n = Math.max(1, Math.min(2000, Math.ceil(Math.sqrt(750 * m)) || 1))
  for (let k = 1; k <= n; k++) { const t = k / n, u = 1 - t; out.push({ x: u * u * u * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t * t * t * d.x, y: u * u * u * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t * t * t * d.y }) }
}
function ellipseArc(a: Vec2, rx: number, ry: number, rotDeg: number, large: boolean, sweep: boolean, b: Vec2, out: Vec2[], scale: number) {
  if (a.x === b.x && a.y === b.y) return // so verlangt es die SVG-Beschreibung: Anfang = Ende heißt kein Bogen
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
  const n = Math.max(2, arcSteps(Math.max(rx, ry) * scale, dt))
  for (let k = 1; k <= n; k++) { const t = t1 + dt * k / n, ex = rx * Math.cos(t), ey = ry * Math.sin(t); out.push({ x: c * ex - s * ey + cx, y: s * ex + c * ey + cy }) }
  out[out.length - 1] = b
}

/**
 * SVG-Pfad (Attribut d) → Linienzüge in Benutzereinheiten; `scale` = mm je Einheit (für die Feinheit der Bögen).
 * Die Schalter eines Bogens sind je ein Zeichen und dürfen ohne Trennung stehen („a10 10 0 0110 10" = 0, 1, 10, 10).
 * Bei einem Fehler im Pfad gilt alles davor.
 */
export function svgPath(d: string, scale = 1): Vec2[][] {
  const subs: Vec2[][] = []
  let cur: Vec2[] = [], p = { x: 0, y: 0 }, start = { x: 0, y: 0 }, i = 0, cmd = '', ctrl: { q: Vec2; kind: string } | null = null // letzter Stützpunkt; S knüpft nur an C/S an, T nur an Q/T
  const take = (re: RegExp): string | undefined => { re.lastIndex = i; const m = re.exec(d); if (m) i = re.lastIndex; return m?.[1] }
  const n = () => Number(take(/[\s,]*([-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?)/y) ?? NaN), flag = () => Number(take(/[\s,]*([01])/y) ?? NaN)
  const more = () => { const re = /[\s,]*[-+.\d]/y; re.lastIndex = i; return re.test(d) }, mirror = (kind: string): Vec2 => ctrl?.kind === kind ? { x: 2 * p.x - ctrl.q.x, y: 2 * p.y - ctrl.q.y } : p
  const flush = () => { if (cur.length > 1) subs.push(cur); cur = [] }
  for (;;) {
    const c = take(/[\s,]*([a-zA-Z])/y)
    if (c) cmd = c
    else if (!/[a-y]/i.test(cmd) || !more()) break
    else if (cmd === 'M') cmd = 'L'; else if (cmd === 'm') cmd = 'l'
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase(), o = rel ? p : { x: 0, y: 0 }, at = (): Vec2 => ({ x: o.x + n(), y: o.y + n() })
    if (C === 'Z') { if (cur.length > 2) cur.push({ ...start }); flush(); p = { ...start }; ctrl = null; continue }
    let e: Vec2, next: Vec2 | null = null, draw: () => void
    if (C === 'M' || C === 'L') { e = at(); draw = () => cur.push({ ...e }) }
    else if (C === 'H') { e = { x: o.x + n(), y: p.y }; draw = () => cur.push({ ...e }) }
    else if (C === 'V') { e = { x: p.x, y: o.y + n() }; draw = () => cur.push({ ...e }) }
    else if (C === 'C' || C === 'S') { const b = C === 'C' ? at() : mirror('C'), q = at(); e = at(); next = q; draw = () => cubic(p, b, q, e, cur, scale) }
    else if (C === 'Q' || C === 'T') {
      const q = C === 'Q' ? at() : mirror('Q'); e = at(); next = q
      draw = () => cubic(p, { x: p.x + 2 / 3 * (q.x - p.x), y: p.y + 2 / 3 * (q.y - p.y) }, { x: e.x + 2 / 3 * (q.x - e.x), y: e.y + 2 / 3 * (q.y - e.y) }, e, cur, scale)
    } else if (C === 'A') { const rx = n(), ry = n(), rot = n(), large = flag(), sweep = flag(); e = at(); draw = () => ellipseArc(p, rx, ry, rot, large === 1, sweep === 1, e, cur, scale); if (!Number.isFinite(rx + ry + rot + large + sweep)) break }
    else break
    if (!Number.isFinite(e.x + e.y + (next ? next.x + next.y : 0))) break
    if (C === 'M') { flush(); cur = [e]; start = { ...e } } else { if (!cur.length) cur = [{ ...p }]; draw() }
    p = { ...e }
    ctrl = next && { q: next, kind: C === 'Q' || C === 'T' ? 'Q' : 'C' }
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

/** Sichtbarkeit aus den Formatvorlagen (<style>): einfache Angaben je Klasse, Kennung oder Element; mehr nutzen Zeichenprogramme dafür nicht */
function cssHides(text: string): (name: string, a: Record<string, string>) => { display?: string; visibility?: string } {
  const rules: { sel: string; display?: string; visibility?: string }[] = []
  for (const s of text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) for (const r of s[1].replace(/<!\[CDATA\[|\]\]>|\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const of = (k: string) => new RegExp(`(?:^|;)\\s*${k}\\s*:\\s*([\\w-]+)`, 'i').exec(r[2])?.[1].toLowerCase(), display = of('display'), visibility = of('visibility')
    if (display || visibility) for (const sel of r[1].split(',')) rules.push({ sel: sel.trim(), display, visibility })
  }
  // Kennung geht vor Klasse, Klasse vor Element
  const rank = (s: string) => s[0] === '#' ? 2 : s[0] === '.' ? 1 : 0
  rules.sort((a, b) => rank(a.sel) - rank(b.sel))
  return (name, a) => {
    const cls = (a.class ?? '').split(/\s+/), out: { display?: string; visibility?: string } = {}
    for (const r of rules) if (r.sel === '#' + a.id || r.sel.toLowerCase() === name || (r.sel[0] === '.' && cls.includes(r.sel.slice(1)))) { if (r.display) out.display = r.display; if (r.visibility) out.visibility = r.visibility }
    return out
  }
}

function svgStrokes(text: string): { strokes: Vec2[][]; notes: string[] } {
  const notes: string[] = []
  const css = cssHides(text)
  const src = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')
  const root = /<svg\b[^>]*>/i.exec(src); if (!root) throw new Error('Das ist keine SVG-Datei.')
  const ra = attrsOf(root[0]), PX = 25.4 / 96
  /** Fenster einer Zeichnung (svg-Element): Abbildung der viewBox auf Breite und Höhe; fehlt ein Maß, folgt es dem anderen. */
  const frame = (a: Record<string, string>, unit: number): M => {
    const vb = nums(a.viewBox ?? ''), size = (s: string | undefined) => { const mm = lengthMm(s); return mm !== null ? mm / PX : s && !/%/.test(s) ? nums(s)[0] || null : null }
    if (vb.length !== 4 || !(vb[2] > 0 && vb[3] > 0)) return [unit, 0, 0, unit, 0, 0]
    const w = size(a.width), h = size(a.height); let sx = w ? w / vb[2] : h ? h / vb[3] : 1, sy = h ? h / vb[3] : sx
    // Passt das Seitenverhältnis nicht, bleibt die Zeichnung unverzerrt – außer sie verlangt es ausdrücklich
    if (!/^\s*none/.test(a.preserveAspectRatio ?? '')) sx = sy = /slice/.test(a.preserveAspectRatio ?? '') ? Math.max(sx, sy) : Math.min(sx, sy)
    return [sx * unit, 0, 0, sy * unit, -vb[0] * sx * unit, -vb[1] * sy * unit]
  }
  const known = [ra.width, ra.height].some(s => lengthMm(s) !== null && !/px/i.test(s!))
  if (!known) notes.push('Die SVG nennt keine Größe in mm – angenommen sind 96 Punkte je Zoll. Bei Bedarf die Breite unten vorgeben.')
  const base = frame(ra, PX)
  const strokes: Vec2[][] = []
  const stack: M[] = [base]
  /** offene Gruppen; ein schließendes Element ohne Gegenstück zählt nicht, vergessene schließt das nächsthöhere mit */
  const open: string[] = [], HIDDEN = /^(defs|clippath|mask|symbol|pattern|marker)$/
  /** je offener Gruppe: ganz ausgeblendet, und die vererbte Sichtbarkeit (ein Element darin darf sich wieder sichtbar machen) */
  const off: boolean[] = [], seen: string[] = ['visible']
  let skip = 0, dark = 0, texts = 0, others = 0, stray = 0, hidden = 0
  for (const m of src.matchAll(/<(\/?)([\w:-]+)\b([^>]*?)(\/?)>/g)) {
    const close = m[1] === '/', name = m[2].replace(/^svg:/, '').toLowerCase(), tree = /^(g|svg|defs|clippath|mask|symbol|pattern|marker|a|switch)$/.test(name)
    if (close) {
      const k = tree ? open.lastIndexOf(name) : -1
      if (k >= 0) while (open.length > k) { if (HIDDEN.test(open.pop()!)) skip--; if (off.pop()) dark--; seen.pop(); stack.pop() } else if (tree) stray++
      continue
    }
    const a = attrsOf(m[0]), t = mul(stack[stack.length - 1], parseTransform(a.transform))
    /** Maß eines Elements in Benutzereinheiten; mit Einheit (width="50mm") über 96 Punkte je Zoll */
    const v = (k: string) => { const mm = lengthMm(a[k]); return mm !== null ? mm / PX : Number.parseFloat(a[k] ?? '0') || 0 }
    // Angabe im style-Attribut vor Formatvorlage vor einfachem Attribut
    const st = (k: string) => new RegExp(`(?:^|;)\\s*${k}\\s*:\\s*([\\w-]+)`, 'i').exec(a.style ?? '')?.[1].toLowerCase(), sheet = css(name, a)
    const gone = (st('display') ?? sheet.display ?? a.display) === 'none', own = st('visibility') ?? sheet.visibility ?? a.visibility, vis = own && own !== 'inherit' ? own : seen[seen.length - 1]
    if (tree) {
      if (name === 'svg' && stack.length === 1 && m.index === root.index) { stack.push(base); open.push(name); off.push(false); seen.push(vis); continue }
      if (m[4] !== '/') { stack.push(name === 'svg' ? mul(mul(t, [1, 0, 0, 1, v('x'), v('y')]), frame(a, 1)) : t); open.push(name); off.push(gone); seen.push(vis); if (gone) dark++; if (HIDDEN.test(name)) skip++ }
      continue
    }
    if (skip) continue
    if (dark || gone || vis === 'hidden' || vis === 'collapse') { if (/^(path|rect|circle|ellipse|line|polyline|polygon)$/.test(name)) hidden++; continue }
    if (name === 'text') { texts++; continue }
    if (name === 'use' || name === 'image') { others++; continue }
    const sc = Math.sqrt(Math.abs(t[0] * t[3] - t[1] * t[2])) || 1
    let subs: Vec2[][] = []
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
  if (stray) notes.push(`Die SVG ist fehlerhaft aufgebaut (${stray} schließende Gruppe(n) ohne Anfang) – Maße und Lage der Kontur bitte vergleichen.`)
  if (hidden) notes.push(hideNote(hidden, 'in der Zeichnung ausgeblendet'))
  if (texts) notes.push(`${texts} Textelement(e) übergangen – Schrift vorher in Pfade umwandeln.`)
  if (others) notes.push(`${others} eingebettete(s) Bild(er) oder Verweis(e) übergangen – vorher in Pfade umwandeln.`)
  return { strokes, notes }
}

const hideNote = (n: number, why: string) => `${n === 1 ? 'Ein Element ist' : `${n} Elemente sind`} ${why} und ${n === 1 ? 'wurde' : 'wurden'} übergangen.`
/** $INSUNITS → mm je Einheit. 0 und Unbekanntes gelten als mm, dann mit Hinweis. */
const DXF_UNIT: Record<number, number> = {
  1: 25.4, 2: 304.8, 3: 1609344, 4: 1, 5: 10, 6: 1000, 7: 1e6, 8: 25.4e-6, 9: 0.0254, 10: 914.4, 11: 1e-7, 12: 1e-6, 13: 1e-3, 14: 100, 15: 1e4, 16: 1e5,
  21: 1200 / 3937 * 1000, 22: 100 / 3937 * 1000, 23: 3600 / 3937 * 1000
}

function dxfStrokes(text: string): { strokes: Vec2[][]; notes: string[] } {
  const lines = text.split(/\r?\n/), pairs: [number, string][] = []
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([parseInt(lines[i], 10), lines[i + 1].trim()])
  const notes: string[] = []
  const head = (k: string) => { const i = pairs.findIndex(p => p[0] === 9 && p[1] === k); return i < 0 ? undefined : parseInt(pairs[i + 1]?.[1] ?? '', 10) }
  const code = head('$INSUNITS'), unit = DXF_UNIT[code ?? 0] ?? 1
  if (!DXF_UNIT[code ?? 0]) notes.push((code ? `Die Einheit der DXF (Kennzahl ${code}) ist nicht bekannt` : 'Die DXF nennt keine Einheit') + ` – angenommen sind Millimeter.${head('$MEASUREMENT') === 0 ? ' Laut Datei ist sie in Zoll gezeichnet; dann die Breite vorgeben.' : ' Bitte die Breite vergleichen.'}`)
  let start = pairs.findIndex((p, i) => p[0] === 2 && p[1] === 'ENTITIES' && pairs[i - 1]?.[1] === 'SECTION'); if (start < 0) start = 0
  const strokes: Vec2[][] = []
  const Y = (y: number) => -y // DXF: y nach oben
  const bulge = (a: Vec2, b: Vec2, bu: number, out: Vec2[]) => {
    if (Math.abs(bu) < 1e-9 || (a.x === b.x && a.y === b.y)) { out.push(b); return }
    const th = 4 * Math.atan(bu), ch = Math.hypot(b.x - a.x, b.y - a.y), r = ch / (2 * Math.sin(Math.abs(th) / 2)), hh = r * Math.cos(th / 2) * Math.sign(bu)
    const ux = (b.x - a.x) / ch, uy = (b.y - a.y) / ch, c = { x: (a.x + b.x) / 2 - uy * hh, y: (a.y + b.y) / 2 + ux * hh }
    const a0 = Math.atan2(a.y - c.y, a.x - c.x), n = Math.max(2, arcSteps(r * unit, th))
    for (let k = 1; k <= n; k++) { const t = a0 + th * k / n; out.push({ x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) }) }
    out[out.length - 1] = b
  }
  // Ausgeschaltete (Farbe negativ) und gefrorene (Kennzeichen 1) Ebenen sind Hilfslinien, die der Zeichner nicht sieht
  const offLayers = new Set<string>()
  for (let k = 0; k < start; k++) if (pairs[k][0] === 0 && pairs[k][1] === 'LAYER') {
    let name = '', dark = false
    for (k++; k < start && pairs[k][0] !== 0; k++) { const [c, s] = pairs[k]; if (c === 2) name = s.toUpperCase(); else if (c === 62 && Number(s) < 0 || c === 70 && (Number(s) & 1)) dark = true }
    k--
    if (dark && name) offLayers.add(name)
  }
  let i = start, skipped = 0, hidden = 0
  while (i < pairs.length) {
    if (pairs[i][0] !== 0) { i++; continue }
    const type = pairs[i][1]; let j = i + 1
    const g: [number, string][] = []
    while (j < pairs.length && pairs[j][0] !== 0) g.push(pairs[j++])
    const f = (c: number, d = 0) => { const p = g.find(x => x[0] === c); return p ? Number(p[1]) : d }
    if (type === 'ENDSEC') break
    if (f(67) === 1) { i = j; continue } // Papierbereich: Rahmen und Schriftfeld, nicht das Teil
    if (f(60) === 1 || offLayers.has((g.find(x => x[0] === 8)?.[1] ?? '0').toUpperCase())) { if (/^(LINE|CIRCLE|ARC|LWPOLYLINE|POLYLINE|SPLINE|ELLIPSE|INSERT)$/.test(type)) hidden++; i = j; continue }
    const from = strokes.length
    if (type === 'LINE') strokes.push([{ x: f(10), y: f(20) }, { x: f(11), y: f(21) }])
    else if (type === 'CIRCLE') { const c = { x: f(10), y: f(20) }, r = f(40), pts: Vec2[] = [], n = Math.max(24, arcSteps(r * unit, 2 * Math.PI)); for (let k = 0; k <= n; k++) pts.push({ x: c.x + r * Math.cos(2 * Math.PI * k / n), y: c.y + r * Math.sin(2 * Math.PI * k / n) }); strokes.push(pts) }
    else if (type === 'ARC') { const c = { x: f(10), y: f(20) }, r = f(40), a0 = f(50) * Math.PI / 180; let a1 = f(51) * Math.PI / 180; if (a1 <= a0) a1 += 2 * Math.PI; const n = Math.max(2, arcSteps(r * unit, a1 - a0)), pts: Vec2[] = []; for (let k = 0; k <= n; k++) { const t = a0 + (a1 - a0) * k / n; pts.push({ x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) }) } strokes.push(pts) }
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
    // gespiegelte Teile stehen in einem Koordinatensystem mit der z-Achse nach unten: x zeigt dort nach links (Linien nicht)
    if (type !== 'LINE' && f(230, 1) < 0) for (let k = from; k < strokes.length; k++) strokes[k] = strokes[k].map(p => ({ x: -p.x, y: p.y }))
    i = j
  }
  if (hidden) notes.push(hideNote(hidden, 'auf einer ausgeschalteten oder gefrorenen Ebene'))
  if (skipped) notes.push(`${skipped} Element(e) (Spline, Ellipse oder Block) übergangen – in der Zeichnung in Linien und Bögen auflösen.`)
  return { strokes: strokes.map(s => s.map(p => ({ x: p.x * unit, y: Y(p.y) * unit }))), notes }
}

/** Zeichnung lesen und zu geschlossenen Konturen verketten; `k` = vorläufiger Maßstab, damit Fangweiten in mm des Ergebnisses gelten. */
function readLoops(text: string, targetWidth: number): { loops: Vec2[][]; rest: Vec2[][]; notes: string[]; k: number } {
  const isSvg = /<svg\b/i.test(text), isDxf = !isSvg && /(^|\n)\s*0\s*\r?\n\s*SECTION/i.test(text)
  if (!isSvg && !isDxf) throw new Error('Weder SVG noch DXF erkannt.')
  const { strokes, notes } = isSvg ? svgStrokes(text) : dxfStrokes(text)
  const whole = boxOf(strokes), k = targetWidth > 0 && whole.w > 0 ? targetWidth / whole.w : 1
  const shapes: Shape[] = [], loops: Vec2[][] = [], rest: Vec2[][] = []
  for (const s of strokes) {
    if (s.length > 3 && Math.hypot(s[0].x - s[s.length - 1].x, s[0].y - s[s.length - 1].y) <= TOL / k) loops.push(s.slice(0, -1))
    else for (let i = 1; i < s.length; i++) shapes.push({ t: 'line', a: s[i - 1], b: s[i], w: 0 })
  }
  loops.push(...chainLoops(shapes, TOL / k, rest, GAP / k))
  // doppelte Punkte entfernen; übereinander gezeichnete Kopien zählen einmal
  return { loops: uniqueLoops(loops.map(l => l.filter((p, i) => { const q = l[(i + l.length - 1) % l.length]; return Math.hypot(p.x - q.x, p.y - q.y) > 1e-6 })).filter(l => l.length >= 3)), rest, notes, k }
}
const boxOf = (loops: Vec2[][]) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const l of loops) for (const p of l) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y) }
  return { x0, y0, w: x1 - x0, h: y1 - y0 }
}

/**
 * Liest Umriss und Ausschnitte aus einer SVG- oder DXF-Datei. `targetWidth` (mm) skaliert die Zeichnung auf diese Breite.
 * Die Konturen liegen danach mit ihrer linken oberen Ecke im Ursprung. `open` = Linienzüge, die zu keiner Kontur gehören.
 */
export function importOutline(text: string, targetWidth = 0): OutlineImport {
  const { loops, rest, notes, k: rough } = readLoops(text, targetWidth)
  const cand = loops.filter(l => Math.abs(polyArea(l)) * rough * rough > 0.01).map(l => thin(l, THIN / rough))
  if (!cand.length) throw new Error('In der Datei ist keine geschlossene Kontur. Der Umriss muss ein geschlossener Linienzug sein.')
  // Ausschnitte dürfen sich überdecken oder über den Rand gehen: Es gilt, was beim Fräsen übrig bleibt
  const { outline, other } = boardOutline(cand), b = boxOf([outline[0]]), k = targetWidth > 0 && b.w > 0 ? targetWidth / b.w : 1
  const T = (p: Vec2): Vec2 => ({ x: Math.round((p.x - b.x0) * k * 1e4) / 1e4, y: Math.round((p.y - b.y0) * k * 1e4) / 1e4 })
  if (other) notes.push(`${other} Kontur(en) außerhalb des Umrisses oder innerhalb eines Ausschnitts übergangen.`)
  const long = rest.filter(p => p.reduce((s, q, i) => i ? s + Math.hypot(q.x - p[i - 1].x, q.y - p[i - 1].y) : 0, 0) * k > TOL)
  if (long.length) { const q = T(long[0][0]); notes.push(`${long.length === 1 ? 'Ein Linienzug schließt' : `${long.length} Linienzüge schließen`} sich nicht zu einer Kontur und ${long.length === 1 ? 'wurde' : 'wurden'} übergangen (zum Beispiel bei ${fmt(q.x)} / ${fmt(q.y)} mm).`) }
  return { outline: outline[0].map(T), cutouts: outline.slice(1).map(l => l.map(T)), width: b.w * k, height: b.h * k, open: long.length, notes }
}
const fmt = (v: number) => v.toFixed(2).replace('.', ',')

/** Setzt Umriss und Ausschnitte der Platine; `at` ist die linke obere Ecke. */
export function applyOutline(b: Board, o: OutlineImport, at: Vec2): Board {
  const mv = (l: Vec2[]) => l.map(p => ({ x: p.x + at.x, y: p.y + at.y }))
  const outline = [mv(o.outline), ...o.cutouts.map(mv)]
  return { ...ownOutline(b), outline: withPartLoops(b, outline), bbox: { minX: at.x, minY: at.y, maxX: at.x + o.width, maxY: at.y + o.height }, edited: true }
}

/**
 * Alle geschlossenen Konturen einer SVG- oder DXF-Zeichnung (für Logos): linke obere Ecke im Ursprung,
 * `targetWidth` (mm) skaliert auf diese Gesamtbreite.
 */
export function importLoops(text: string, targetWidth = 0): { loops: Vec2[][]; width: number; height: number } {
  const loops = readLoops(text, targetWidth).loops.filter(l => Math.abs(polyArea(l)) > 1e-4)
  if (!loops.length) throw new Error('In der Datei ist keine geschlossene Kontur.')
  const b = boxOf(loops), k = targetWidth > 0 && b.w > 0 ? targetWidth / b.w : 1
  return { loops: loops.map(l => l.map(p => ({ x: (p.x - b.x0) * k, y: (p.y - b.y0) * k }))), width: b.w * k, height: b.h * k }
}
