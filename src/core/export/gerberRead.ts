// Gerber- und Excellon-Leser für die Gegenprüfung: liest eine Fertigungsdatei – die eigene oder die eines
// anderen Programms – und zeichnet sie in ein Raster. So lässt sich der Export Pixel für Pixel mit dem Layout
// und mit Referenzdateien aus Altium/EasyEDA vergleichen.
import type { Vec2 } from '../model'
import { Raster } from '../raster'

interface Ap { kind: 'C' | 'R' | 'O' | 'P' | 'M'; p: number[]; macro?: string }
type Prim = { code: number; args: string[] }

/** Zeichnet die Datei in das Raster (Board-Koordinaten: y nach unten = −Y der Datei). Gibt die Ausdehnung zurück. */
export function renderGerber(text: string, r: Raster, offset: Vec2 = { x: 0, y: 0 }): { minX: number; minY: number; maxX: number; maxY: number; flashes: number; draws: number; regions: number } {
  let unit = 1, xi = 2, xd = 6, yd = 6
  const aps = new Map<number, Ap>(), macros = new Map<string, string[]>()
  let cur: Ap | undefined, x = 0, y = 0, interp = 1, region = false, dark = true
  let contour: Vec2[] = []
  const bb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, flashes: 0, draws: 0, regions: 0 }
  const P = (gx: number, gy: number): Vec2 => { const p = { x: gx + offset.x, y: -gy + offset.y }; if (p.x < bb.minX) bb.minX = p.x; if (p.x > bb.maxX) bb.maxX = p.x; if (p.y < bb.minY) bb.minY = p.y; if (p.y > bb.maxY) bb.maxY = p.y; return p }
  const val = () => dark ? 1 : 0
  const num = (s: string, dec: number) => { const neg = s.startsWith('-'); const d = s.replace(/^[+-]/, ''); return (neg ? -1 : 1) * Number(d) / Math.pow(10, dec) * unit }
  const rot = (px: number, py: number, deg: number): [number, number] => { const a = deg * Math.PI / 180; return [px * Math.cos(a) - py * Math.sin(a), px * Math.sin(a) + py * Math.cos(a)] }

  const flash = (ap: Ap, gx: number, gy: number) => {
    bb.flashes++
    const c = P(gx, gy)
    if (ap.kind === 'C') r.fillCircle(c, ap.p[0] / 2, val())
    else if (ap.kind === 'R') { const hw = ap.p[0] / 2, hh = (ap.p[1] ?? ap.p[0]) / 2; r.fillPoly([{ x: c.x - hw, y: c.y - hh }, { x: c.x + hw, y: c.y - hh }, { x: c.x + hw, y: c.y + hh }, { x: c.x - hw, y: c.y + hh }], val()) }
    else if (ap.kind === 'O') { const w = ap.p[0], h = ap.p[1] ?? w; if (w >= h) r.thickLine({ x: c.x - (w - h) / 2, y: c.y }, { x: c.x + (w - h) / 2, y: c.y }, h, val()); else r.thickLine({ x: c.x, y: c.y - (h - w) / 2 }, { x: c.x, y: c.y + (h - w) / 2 }, w, val()) }
    else if (ap.kind === 'P') { const n = Math.round(ap.p[1]), rr = ap.p[0] / 2, a0 = (ap.p[2] ?? 0) * Math.PI / 180; r.fillPoly(Array.from({ length: n }, (_, k) => ({ x: c.x + rr * Math.cos(a0 + 2 * Math.PI * k / n), y: c.y - rr * Math.sin(a0 + 2 * Math.PI * k / n) })), val()) }
    else if (ap.kind === 'M' && ap.macro) {
      // Blenden-Makro: Variablen einsetzen, Grundformen zeichnen
      const vars = new Map<number, number>(ap.p.map((v, k) => [k + 1, v]))
      const ev = (e: string): number => {
        const s = e.replace(/\$(\d+)/g, (_, k: string) => String(vars.get(+k) ?? 0)).replace(/[xX]/g, '*')
        if (!/^[-+*/().\d\s]+$/.test(s)) return 0
        try { return Number(new Function(`return (${s})`)()) * 1 } catch { return 0 }
      }
      for (const line of macros.get(ap.macro) ?? []) {
        const asg = line.match(/^\$(\d+)=(.+)$/)
        if (asg) { vars.set(+asg[1], ev(asg[2])); continue }
        const a = line.split(',').map(s => s.trim()), code = Math.round(ev(a[0]))
        const v = a.slice(1).map(ev), exp = v[0] !== 0 ? (dark ? 1 : 0) : (dark ? 0 : 1)
        const at = (px: number, py: number, deg: number): Vec2 => { const [qx, qy] = rot(px * unit, py * unit, deg); return { x: c.x + qx, y: c.y - qy } }
        if (code === 1) r.fillCircle(at(v[2], v[3], v[4] ?? 0), v[1] * unit / 2, exp)
        else if (code === 20 || code === 2) { const d = v[6] ?? 0; r.thickLine(at(v[2], v[3], d), at(v[4], v[5], d), 1e-9, exp); const hw = v[1] / 2, dx = v[4] - v[2], dy = v[5] - v[3], l = Math.hypot(dx, dy) || 1, nx = -dy / l * hw, ny = dx / l * hw; r.fillPoly([at(v[2] + nx, v[3] + ny, d), at(v[4] + nx, v[5] + ny, d), at(v[4] - nx, v[5] - ny, d), at(v[2] - nx, v[3] - ny, d)], exp) }
        else if (code === 21) { const hw = v[1] / 2, hh = v[2] / 2, d = v[5] ?? 0; r.fillPoly([at(v[3] - hw, v[4] - hh, d), at(v[3] + hw, v[4] - hh, d), at(v[3] + hw, v[4] + hh, d), at(v[3] - hw, v[4] + hh, d)], exp) }
        else if (code === 22) { const d = v[5] ?? 0; r.fillPoly([at(v[3], v[4], d), at(v[3] + v[1], v[4], d), at(v[3] + v[1], v[4] + v[2], d), at(v[3], v[4] + v[2], d)], exp) }
        else if (code === 4) { const n = Math.round(v[1]), d = v[2 + 2 * (n + 1)] ?? 0; r.fillPoly(Array.from({ length: n + 1 }, (_, k) => at(v[2 + 2 * k], v[3 + 2 * k], d)), exp) }
        else if (code === 5) { const n = Math.round(v[1]), rr = v[4] / 2, d = v[5] ?? 0; r.fillPoly(Array.from({ length: n }, (_, k) => at(v[2] + rr * Math.cos(2 * Math.PI * k / n), v[3] + rr * Math.sin(2 * Math.PI * k / n), d)), exp) }
      }
    }
  }
  const drawTo = (pts: Vec2[]) => {
    if (region) { for (let i = 1; i < pts.length; i++) contour.push(pts[i]); return }
    bb.draws++
    const w = cur ? (cur.kind === 'C' ? cur.p[0] : Math.min(cur.p[0], cur.p[1] ?? cur.p[0])) : 0
    for (let i = 1; i < pts.length; i++) r.thickLine(pts[i - 1], pts[i], Math.max(w, 1e-6), val())
  }
  const closeContour = () => { if (contour.length >= 3) { r.fillPoly(contour, val()); bb.regions++ } contour = [] }

  // Datei in Blöcke zerlegen: %…% (erweiterte Befehle) und *-terminierte Funktionsblöcke
  const clean = text.replace(/\r/g, '')
  let i = 0
  while (i < clean.length) {
    if (clean[i] === '\n' || clean[i] === ' ' || clean[i] === '\t') { i++; continue }
    if (clean[i] === '%') {
      const e = clean.indexOf('%', i + 1); if (e < 0) break
      const blocks = clean.slice(i + 1, e).split('*').map(s => s.replace(/\n/g, '').trim()).filter(Boolean)
      i = e + 1
      const b0 = blocks[0] ?? ''
      if (b0.startsWith('FS')) { const m = b0.match(/X(\d)(\d)Y(\d)(\d)/); if (m) { xi = +m[1]; xd = +m[2]; yd = +m[4] } }
      else if (b0.startsWith('MO')) unit = b0.includes('IN') ? 25.4 : 1
      else if (b0.startsWith('LP')) dark = b0[2] !== 'C'
      else if (b0.startsWith('AM')) macros.set(b0.slice(2), blocks.slice(1).filter(s => !s.startsWith('0 ')))
      else if (b0.startsWith('AD')) {
        const m = b0.match(/^ADD(\d+)([^,]+),?(.*)$/)
        if (m) { const p = m[3] ? m[3].split('X').map(Number) : []; const k = m[2]; aps.set(+m[1], k === 'C' || k === 'R' || k === 'O' || k === 'P' ? { kind: k, p: p.map((v, q) => k === 'P' && q > 0 ? v : v * unit) } : { kind: 'M', p, macro: k }) }
      }
      continue
    }
    const e = clean.indexOf('*', i); if (e < 0) break
    let blk = clean.slice(i, e).replace(/\n/g, '').trim(); i = e + 1
    if (!blk || blk.startsWith('G04')) continue
    if (blk === 'M02' || blk === 'M00') break
    // G-Codes am Blockanfang
    for (;;) {
      const g = blk.match(/^G0?(\d{1,2})/)
      if (!g) break
      const code = +g[1]
      if (code === 1 || code === 2 || code === 3) interp = code
      else if (code === 36) { region = true; contour = [] }
      else if (code === 37) { closeContour(); region = false }
      else if (code === 70) unit = 25.4
      else if (code === 71) unit = 1
      blk = blk.slice(g[0].length)
    }
    if (!blk) continue
    const dsel = blk.match(/^D(\d+)$/)
    if (dsel && +dsel[1] >= 10) { cur = aps.get(+dsel[1]); continue }
    const mx = blk.match(/X([+-]?\d+)/), my = blk.match(/Y([+-]?\d+)/), mi = blk.match(/I([+-]?\d+)/), mj = blk.match(/J([+-]?\d+)/), md = blk.match(/D0?([123])$/)
    const nx = mx ? num(mx[1], xd) : x, ny = my ? num(my[1], yd) : y
    void xi
    const op = md ? +md[1] : 1
    if (op === 2) { if (region) closeContour(); contour = [P(nx, ny)]; if (!region) contour = [] }
    else if (op === 3) { if (cur) flash(cur, nx, ny) }
    else if (interp === 1) drawTo([P(x, y), P(nx, ny)])
    else {
      const cx = x + (mi ? num(mi[1], xd) : 0), cy = y + (mj ? num(mj[1], yd) : 0)
      const rr = Math.hypot(x - cx, y - cy), a0 = Math.atan2(y - cy, x - cx)
      let a1 = Math.atan2(ny - cy, nx - cx)
      if (interp === 2) { while (a1 >= a0 - 1e-12) a1 -= 2 * Math.PI } else { while (a1 <= a0 + 1e-12) a1 += 2 * Math.PI }
      const n = Math.max(4, Math.ceil(Math.abs(a1 - a0) * rr / 0.05))
      const pts: Vec2[] = []
      for (let k = 0; k <= n; k++) { const a = a0 + (a1 - a0) * k / n; pts.push(P(cx + rr * Math.cos(a), cy + rr * Math.sin(a))) }
      pts[n] = P(nx, ny)
      drawTo(pts)
    }
    x = nx; y = ny
  }
  return bb
}

export interface ReadHole { x: number; y: number; d: number; slot?: { x: number; y: number } }
/** Excellon-Bohrdatei lesen (Dezimalformat sowie führende/nachfolgende Nullen). y wird in Board-Richtung negiert. */
export function readExcellon(text: string): ReadHole[] {
  const holes: ReadHole[] = []
  const tools = new Map<number, number>()
  let unit = 1, lz = true, intD = 3, decD = 3, tool = 0, x = 0, y = 0, header = true, rout: { x: number; y: number } | null = null
  const fmt = text.match(/FILE_FORMAT=(\d):(\d)/)
  if (fmt) { intD = +fmt[1]; decD = +fmt[2] }
  const conv = (s: string) => {
    if (s.includes('.')) return parseFloat(s) * unit
    const neg = s.startsWith('-'); let d = s.replace(/^[+-]/, '')
    d = lz ? d.padEnd(intD + decD, '0') : d.padStart(intD + decD, '0')
    return (neg ? -1 : 1) * Number(d) / Math.pow(10, decD) * unit
  }
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith(';')) continue
    if (line === '%' || line === 'M95') { header = false; continue }
    if (/^METRIC|^M71/.test(line)) { unit = 1; if (/TZ/.test(line)) lz = false; if (/LZ/.test(line)) lz = true; if (!fmt && /^METRIC/.test(line)) { intD = 3; decD = 3 } ; continue }
    if (/^INCH|^M72/.test(line)) { unit = 25.4; if (/TZ/.test(line)) lz = false; if (!fmt) { intD = 2; decD = 4 } ; continue }
    const td = line.match(/^T(\d+).*?C([\d.]+)/)
    if (td) { tools.set(+td[1], parseFloat(td[2]) * unit); continue }
    if (header) continue
    const ts = line.match(/^T(\d+)$/)
    if (ts) { tool = +ts[1]; continue }
    const mx = line.match(/X([+-]?[\d.]+)/), my = line.match(/Y([+-]?[\d.]+)/)
    if (!mx && !my) { if (line === 'M16') rout = null; continue }
    if (mx) x = conv(mx[1]); if (my) y = conv(my[1])
    const d = tools.get(tool) ?? 0
    if (/^G00/.test(line)) { rout = { x, y: -y }; continue }
    if (/^G01/.test(line) && rout) { holes.push({ x: rout.x, y: rout.y, d, slot: { x, y: -y } }); continue }
    const g85 = line.match(/G85X([+-]?[\d.]+)Y([+-]?[\d.]+)/)
    if (g85) { holes.push({ x, y: -y, d, slot: { x: conv(g85[1]), y: -conv(g85[2]) } }); continue }
    if (d > 0) holes.push({ x, y: -y, d })
  }
  return holes
}
