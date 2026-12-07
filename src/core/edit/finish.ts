// Feinschliff am Layout: Teardrops (weiche Übergänge Leiterbahn → Pad/Via), Via-Stitching (Flächen zweier Lagen
// in einem Raster verbinden), Beschriftung und Logos auf dem Bestückungsdruck. Reine Geometrie, ohne Oberfläche.
import type { Board, Graphic, TextItem, Vec2, Via, Zone } from '../model'
import { distToLoop, distToSegment, padPolygon, pointInPoly } from '../geom'
import { netRules, rulesOf } from '../rules'
import { segSeg } from './copper'
import { refillZones } from './pour'
import { importLoops } from '../import/outlineFile'

const len = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y)
const r4 = (v: number) => Math.round(v * 1e4) / 1e4

/** Kleinster Abstand zwischen einem Vieleck und einer Strecke (0, wenn die Strecke im Vieleck liegt oder es schneidet). */
function polySegDist(poly: Vec2[], a: Vec2, b: Vec2): number {
  if (pointInPoly(a.x, a.y, poly) || pointInPoly(b.x, b.y, poly)) return 0
  let d = Infinity
  for (let i = 0; i < poly.length; i++) d = Math.min(d, segSeg(poly[i], poly[(i + 1) % poly.length], a, b).d)
  return d
}
function polyPolyDist(p: Vec2[], q: Vec2[]): number {
  if (pointInPoly(q[0].x, q[0].y, p) || pointInPoly(p[0].x, p[0].y, q)) return 0
  let d = Infinity
  for (let i = 0; i < q.length; i++) d = Math.min(d, polySegDist(p, q[i], q[(i + 1) % q.length]))
  return d
}
const boxOf = (pts: Vec2[], grow = 0) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y) } return [x0 - grow, y0 - grow, x1 + grow, y1 + grow] as const }
const boxesMeet = (a: readonly number[], b: readonly number[]) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]

// ---------- Teardrops ----------

export interface TeardropOptions {
  /** Länge des Übergangs, bezogen auf die Breite des Pads bzw. den Durchmesser des Vias (üblich 0,8–1,2) */
  ratio: number
  pads: boolean; vias: boolean
}
export const defaultTeardrops: TeardropOptions = { ratio: 1, pads: true, vias: true }

export const removeTeardrops = (b: Board): Board => b.zones.some(z => z.tear) ? { ...b, zones: b.zones.filter(z => !z.tear), edited: true } : b
export const teardropCount = (b: Board) => b.zones.reduce((n, z) => n + (z.tear ? 1 : 0), 0)

/**
 * Setzt an jedem Leiterbahn-Ende, das auf einem Pad oder Via desselben Netzes liegt, einen keilförmigen Übergang.
 * Vorhandene Teardrops werden vorher entfernt. Übergänge, die den Regelabstand zu fremdem Kupfer verletzen würden, entfallen.
 */
export function addTeardrops(board: Board, o: TeardropOptions = defaultTeardrops): { board: Board; added: number; skipped: number } {
  const b = removeTeardrops(board), nr = netRules(b), base = rulesOf(b).clearance
  const clr = (n1: number, n2: number) => Math.max(nr[n1]?.clearance ?? base, nr[n2]?.clearance ?? base)
  interface Target { c: Vec2; net: number; layers: string[] | null; poly: Vec2[] }
  const targets: Target[] = []
  if (o.vias) for (const v of b.vias) if (v.net) { const n = 24, poly: Vec2[] = []; for (let i = 0; i < n; i++) poly.push({ x: v.at.x + v.d / 2 * Math.cos(2 * Math.PI * i / n), y: v.at.y + v.d / 2 * Math.sin(2 * Math.PI * i / n) }); targets.push({ c: v.at, net: v.net, layers: null, poly }) }
  if (o.pads) for (const f of b.footprints) for (const p of f.pads) if (p.net && p.type !== 'np_thru') targets.push({ c: p.at, net: p.net, layers: p.layers, poly: padPolygon(p.at, p.size, p.rot, p.shape, p.rratio) })
  // fremdes Kupfer je Lage für die Abstandsprüfung
  const pads = b.footprints.flatMap(f => f.pads.map(p => ({ p, poly: padPolygon(p.at, p.size, p.rot, p.shape, p.rratio) })))
  const zones: Zone[] = []
  let skipped = 0
  const seen = new Set<string>()
  b.tracks.forEach(t => {
    if (t.m || !t.net) return
    const L = len(t.a, t.b); if (L < 0.2) return
    for (const [e, far] of [[t.a, t.b], [t.b, t.a]] as [Vec2, Vec2][]) {
      const u = { x: (far.x - e.x) / L, y: (far.y - e.y) / L }, n = { x: -u.y, y: u.x }
      // Ziel unter dem Ende: das kleinste, in dem der Endpunkt liegt
      let best: Target | null = null, bestArea = Infinity
      for (const g of targets) {
        if (g.net !== t.net || (g.layers && !g.layers.includes(t.layer))) continue
        if (len(g.c, e) > 8 || !pointInPoly(e.x, e.y, g.poly)) continue
        const bx = boxOf(g.poly), ar = (bx[2] - bx[0]) * (bx[3] - bx[1])
        if (ar < bestArea) { best = g; bestArea = ar }
      }
      if (!best) continue
      // Ausdehnung des Ziels quer zur Leiterbahn und in Laufrichtung, gemessen von der Bahnachse
      const off = (best.c.x - e.x) * n.x + (best.c.y - e.y) * n.y
      let hw = 0, edge = -Infinity
      for (const p of best.poly) { hw = Math.max(hw, Math.abs((p.x - best.c.x) * n.x + (p.y - best.c.y) * n.y)); edge = Math.max(edge, (p.x - e.x) * u.x + (p.y - e.y) * u.y) }
      if (Math.abs(off) > hw * 0.3 || t.w >= 2 * hw * 0.8) continue
      const tl = Math.min(o.ratio * 2 * hw, L - edge - 0.02)
      if (tl < 0.12) continue
      const k = 0.9 * hw, q = { x: e.x + u.x * (edge + tl), y: e.y + u.y * (edge + tl) }
      // Fuß des Keils: quer mittig im Ziel; längs in der Zielmitte, bei länglichen Pads eine halbe Breite vor der Kante
      const fx = (best.c.x - e.x) * u.x + (best.c.y - e.y) * u.y, rx = Math.max(fx, edge - hw)
      const root = { x: e.x + n.x * off + u.x * rx, y: e.y + n.y * off + u.y * rx }
      const poly: Vec2[] = [
        { x: q.x + n.x * t.w / 2, y: q.y + n.y * t.w / 2 }, { x: root.x + n.x * k, y: root.y + n.y * k },
        { x: root.x - n.x * k, y: root.y - n.y * k }, { x: q.x - n.x * t.w / 2, y: q.y - n.y * t.w / 2 }
      ].map(p => ({ x: r4(p.x), y: r4(p.y) }))
      const key = t.layer + '|' + poly.map(p => p.x + ',' + p.y).join(';'); if (seen.has(key)) continue; seen.add(key)
      // Abstand zu fremdem Kupfer derselben Lage
      const bx = boxOf(poly, 1.5)
      let okay = true
      for (const x of b.tracks) {
        if (x.net === t.net || x.layer !== t.layer) continue
        if (!boxesMeet(bx, boxOf([x.a, x.b], x.w / 2))) continue
        if (polySegDist(poly, x.a, x.b) - x.w / 2 < clr(t.net, x.net) - 1e-6) { okay = false; break }
      }
      if (okay) for (const v of b.vias) {
        if (v.net === t.net || v.at.x < bx[0] - v.d || v.at.x > bx[2] + v.d || v.at.y < bx[1] - v.d || v.at.y > bx[3] + v.d) continue
        if (polySegDist(poly, v.at, v.at) - v.d / 2 < clr(t.net, v.net) - 1e-6) { okay = false; break }
      }
      if (okay) for (const { p, poly: pp } of pads) {
        if (p.net === t.net && p.type !== 'np_thru') continue
        if (p.type !== 'np_thru' && !p.layers.includes(t.layer)) continue
        if (!boxesMeet(bx, boxOf(pp))) continue
        if (polyPolyDist(poly, pp) < clr(t.net, p.net) - 1e-6) { okay = false; break }
      }
      if (!okay) { skipped++; continue }
      zones.push({ layer: t.layer, net: t.net, polys: [poly], filled: true, tear: true })
    }
  })
  if (!zones.length) return { board: b, added: 0, skipped }
  return { board: { ...b, zones: [...b.zones, ...zones], edited: true }, added: zones.length, skipped }
}

// ---------- Via-Stitching ----------

export interface StitchOptions {
  net: number
  /** Rasterabstand der Vias (mm) */
  pitch: number
  d: number; drill: number
  /** jede zweite Reihe um ein halbes Raster versetzen */
  stagger: boolean
}

export const removeStitching = (b: Board, net = 0): Board => b.vias.some(v => v.stitch && (!net || v.net === net)) ? { ...b, vias: b.vias.filter(v => !(v.stitch && (!net || v.net === net))), edited: true } : b
export const stitchCount = (b: Board, net = 0) => b.vias.reduce((n, v) => n + (v.stitch && (!net || v.net === net) ? 1 : 0), 0)

/**
 * Setzt Vias im Raster überall dort, wo Kupferflächen des Netzes auf mindestens zwei Lagen übereinanderliegen und
 * das Via auf jeder Lage den Regelabstand zu fremdem Kupfer, zu anderen Bohrungen und zur Platinenkante einhält.
 * Früher gesetzte Stitching-Vias dieses Netzes werden ersetzt; danach werden die Flächen neu gefüllt.
 */
export function stitchVias(board: Board, o: StitchOptions): { board: Board; added: number; reason?: string } {
  const b = removeStitching(board, o.net)
  if (!o.net || !(o.pitch > 0) || !(o.d > o.drill) || !b.outline[0]) return { board: b, added: 0, reason: 'Netz, Raster und Via-Maße angeben.' }
  const rules = rulesOf(b), nr = netRules(b), R = o.d / 2
  const clr = (net: number) => Math.max(nr[net]?.clearance ?? rules.clearance, nr[o.net]?.clearance ?? rules.clearance)
  const own = new Map<string, Zone[]>(), foreignZ: Zone[] = []
  for (const z of b.zones) { if (!z.filled || !z.layer.endsWith('.Cu')) continue; if (z.net === o.net) { const l = own.get(z.layer) ?? []; l.push(z); own.set(z.layer, l) } else if (!z.tear) foreignZ.push(z) }
  if (own.size < 2) return { board: b, added: 0, reason: 'Das Netz braucht Kupferflächen auf mindestens zwei Lagen – erst die Flächen anlegen und füllen.' }
  const inZone = (z: Zone, p: Vec2, margin: number) => z.polys.some((poly, i) => pointInPoly(p.x, p.y, poly) && distToLoop(p, poly) >= margin && !(z.holes?.[i] ?? []).some(h => pointInPoly(p.x, p.y, h) || distToLoop(p, h) < margin))
  const nearZone = (z: Zone, p: Vec2, need: number) => z.polys.some((poly, i) => (pointInPoly(p.x, p.y, poly) && !(z.holes?.[i] ?? []).some(h => pointInPoly(p.x, p.y, h) && distToLoop(p, h) >= need)) || distToLoop(p, poly) < need)
  const pads = b.footprints.flatMap(f => f.pads.map(p => ({ p, poly: padPolygon(p.at, p.size, p.rot, p.shape, p.rratio), r: Math.hypot(p.size.x, p.size.y) / 2 })))
  const placed: Via[] = []
  const bb = b.bbox, edge = Math.max(rules.edge, 0.3)
  let row = 0
  for (let y = bb.minY + o.pitch / 2; y < bb.maxY; y += o.pitch, row++) {
    for (let x = bb.minX + o.pitch / 2 + (o.stagger && row % 2 ? o.pitch / 2 : 0); x < bb.maxX; x += o.pitch) {
      const p = { x: r4(x), y: r4(y) }
      if (!pointInPoly(p.x, p.y, b.outline[0]) || b.outline.some((l, i) => (i > 0 && pointInPoly(p.x, p.y, l)) || distToLoop(p, l) < R + edge)) continue
      let layers = 0
      for (const zs of own.values()) if (zs.some(z => inZone(z, p, R + 0.05))) layers++
      if (layers < 2) continue
      let okay = true
      for (const t of b.tracks) { if (t.net === o.net) continue; if (distToSegment(p, t.a, t.b) - t.w / 2 < R + clr(t.net)) { okay = false; break } }
      if (okay) for (const v of [...b.vias, ...placed]) {
        const d = len(p, v.at)
        if (d < (o.drill + v.drill) / 2 + 0.3 || (v.net === o.net ? d < R + v.d / 2 + 0.1 : d < R + v.d / 2 + clr(v.net))) { okay = false; break }
      }
      if (okay) for (const { p: pad, poly, r } of pads) {
        const d = len(p, pad.at); if (d > r + R + 1.5) continue
        const need = pad.net === o.net && pad.type !== 'np_thru' ? 0.15 : clr(pad.net)
        if (pointInPoly(p.x, p.y, poly) || distToLoop(p, poly) < R + need) { okay = false; break }
        if (pad.drill && d < (o.drill + pad.drill.d) / 2 + 0.3) { okay = false; break }
      }
      if (okay) for (const z of foreignZ) if (nearZone(z, p, R + clr(z.net))) { okay = false; break }
      if (okay) placed.push({ at: p, d: o.d, drill: o.drill, net: o.net, stitch: true })
    }
  }
  if (!placed.length) return { board: b, added: 0, reason: 'Kein freier Platz im Raster – kleineres Raster oder kleinere Vias versuchen.' }
  let out: Board = { ...b, vias: [...b.vias, ...placed], edited: true }
  if (out.pours?.length) { try { out = refillZones(out).board } catch { /* alte Füllung bleibt */ } }
  return { board: out, added: placed.length }
}

// ---------- Beschriftung und Logo ----------

export const SILK_MIN = { height: 0.8, width: 0.15 } // übliche Untergrenze der Fertiger für lesbaren Bestückungsdruck

export function newText(text: string, at: Vec2, size: number, layer: string, rot = 0): TextItem {
  return { layer, text, at: { x: r4(at.x), y: r4(at.y) }, rot, size, thickness: Math.max(SILK_MIN.width, r4(size * 0.15)), mirror: layer.startsWith('B.'), justify: 'center', vAlign: 'middle' }
}
export const addText = (b: Board, t: TextItem): Board => t.text.trim() ? { ...b, texts: [...b.texts, t], edited: true } : b
export const updateText = (b: Board, i: number, p: Partial<TextItem>): Board => b.texts[i] ? { ...b, texts: b.texts.map((t, k) => k === i ? { ...t, ...p, mirror: (p.layer ?? t.layer).startsWith('B.') } : t), edited: true } : b
export const removeText = (b: Board, i: number): Board => b.texts[i] ? { ...b, texts: b.texts.filter((_, k) => k !== i), edited: true } : b

/**
 * Logo aus einer SVG-/DXF-Zeichnung als Grafik für eine Lage. Gefüllt wird zeilenweise mit feinen Strichen
 * (Regel „gerade/ungerade": Innenkonturen bleiben frei) – das versteht jeder Export ohne Sonderfälle.
 * `at` ist die Mitte des Logos. Auf der Unterseite wird gespiegelt, damit es von unten richtig herum lesbar ist.
 */
export function logoGraphics(text: string, width: number, layer: string, at: Vec2, line = 0.15): { graphics: Graphic[]; width: number; height: number } {
  const { loops, width: w, height: h } = importLoops(text, width)
  const flip = layer.startsWith('B.')
  const T = (p: Vec2): Vec2 => ({ x: r4(at.x + (flip ? w / 2 - p.x : p.x - w / 2)), y: r4(at.y + p.y - h / 2) })
  const graphics: Graphic[] = []
  const pitch = line * 0.7
  for (let y = pitch / 2; y < h; y += pitch) {
    const xs: number[] = []
    for (const l of loops) for (let i = 0; i < l.length; i++) {
      const a = l[i], c = l[(i + 1) % l.length]
      if ((a.y <= y) === (c.y <= y)) continue
      xs.push(a.x + (y - a.y) / (c.y - a.y) * (c.x - a.x))
    }
    xs.sort((p, q) => p - q)
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const x0 = xs[i] + line / 2, x1 = xs[i + 1] - line / 2
      if (x1 - x0 < -line * 0.5) continue // schmaler als ein Strich: entfällt
      const m = (xs[i] + xs[i + 1]) / 2
      graphics.push({ layer, shape: { t: 'line', a: T({ x: Math.min(x0, m), y }), b: T({ x: Math.max(x1, m), y }), w: line } })
    }
  }
  return { graphics, width: w, height: h }
}
export const addGraphics = (b: Board, g: Graphic[]): Board => g.length ? { ...b, graphics: [...b.graphics, ...g], edited: true } : b
