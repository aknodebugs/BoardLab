// Feinschliff am Layout: Teardrops (weiche Übergänge Leiterbahn → Pad/Via), Via-Stitching (Flächen zweier Lagen
// in einem Raster verbinden), Beschriftung und Logos auf dem Bestückungsdruck. Reine Geometrie, ohne Oberfläche.
import { isBanned, type Board, type Graphic, type TextItem, type Vec2, type Via, type Zone } from '../model'
import { viaRing } from './barrels'
import { circlePoints, distToLoop, distToSegment, drillAxis, padOutline, pointInPoly } from '../geom'
import { limitsOf, netRules, padClearance, pairClearance, rulesOf } from '../rules'
import { analyzeCopper, checkLayout, segSeg } from './copper'
import { refillZones } from './pour'
import { Clearance } from './route/clear'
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
/** Abstand eines Vielecks zu einem Umriss: Rand zu Rand, 0 bei Überschneidung oder wenn eines im anderen liegt */
function polyLoopDist(poly: Vec2[], loop: Vec2[], solid: boolean): number {
  if (solid && pointInPoly(poly[0].x, poly[0].y, loop)) return 0
  let d = Infinity
  for (let i = 0; i < loop.length; i++) d = Math.min(d, polySegDist(poly, loop[i], loop[(i + 1) % loop.length]))
  return d
}
const boxOf = (pts: Vec2[], grow = 0) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y) } return [x0 - grow, y0 - grow, x1 + grow, y1 + grow] as const }
const boxesMeet = (a: readonly number[], b: readonly number[]) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]
/** Flächen mit Vorgabe neu füllen; gelingt das nicht, bleibt die alte Füllung */
const refilled = (b: Board): Board => { if (!b.pours?.length) return b; try { return refillZones(b).board } catch { return b } }

// ---------- Teardrops ----------

export interface TeardropOptions {
  /** Länge des Übergangs, bezogen auf die Breite des Pads bzw. den Durchmesser des Vias (üblich 0,8–1,2) */
  ratio: number
  pads: boolean; vias: boolean
}
export const defaultTeardrops: TeardropOptions = { ratio: 1, pads: true, vias: true }

const withoutTears = (b: Board): Board => b.zones.some(z => z.tear) ? { ...b, zones: b.zones.filter(z => !z.tear), edited: true } : b
export const removeTeardrops = (b: Board): Board => b.zones.some(z => z.tear) ? refilled(withoutTears(b)) : b
export const teardropCount = (b: Board) => b.zones.reduce((n, z) => n + (z.tear ? 1 : 0), 0)

/**
 * Setzt an jedem Leiterbahn-Ende, das auf einem Pad oder Via desselben Netzes liegt, einen keilförmigen Übergang.
 * Vorhandene Teardrops werden vorher entfernt. Übergänge, die den Regelabstand zu fremdem Kupfer, zur Platinenkante oder zu
 * unbeschichteten Bohrungen verletzen oder in einen Sperrbereich ragen würden, entfallen; gegossene Flächen weichen ihnen aus.
 */
export function addTeardrops(board: Board, o: TeardropOptions = defaultTeardrops): { board: Board; added: number; skipped: number } {
  const b = withoutTears(board), rules = rulesOf(b), nr = netRules(b, rules), fab = limitsOf(rules, b)
  const clrOf = (n: number) => nr[n]?.clearance ?? rules.clearance, reach = (n: number) => Math.max(clrOf(n), nr[n]?.inner ?? 0)
  interface Target { c: Vec2; net: number; layers: string[] | null; poly: Vec2[]; area: number }
  // Ziele im Raster: je Bahnende kommen nur die infrage, deren Hüllrechteck den Punkt überdeckt
  const cell = 2, targets = new Map<string, Target[]>()
  const addTarget = (c: Vec2, net: number, layers: string[] | null, poly: Vec2[]) => {
    const x = boxOf(poly), t = { c, net, layers, poly, area: (x[2] - x[0]) * (x[3] - x[1]) }
    for (let i = Math.floor(x[0] / cell); i <= Math.floor(x[2] / cell); i++) for (let j = Math.floor(x[1] / cell); j <= Math.floor(x[3] / cell); j++) { const k = i + ':' + j, l = targets.get(k); if (l) l.push(t); else targets.set(k, [t]) }
  }
  if (o.vias) for (const v of b.vias) if (v.net) addTarget(v.at, v.net, v.span || v.bare ? b.copperLayers.filter(l => viaRing(v, l, b)) : null, circlePoints(v.at, v.d / 2, 24))
  if (o.pads) for (const f of b.footprints) for (const p of f.pads) if (p.net && p.type !== 'np_thru') addTarget(p.at, p.net, p.layers, padOutline(p))
  const cand: Zone[] = [], seen = new Set<string>()
  b.tracks.forEach(t => {
    if (t.m || !t.net) return
    const L = len(t.a, t.b); if (L < 0.2) return
    for (const [e, far] of [[t.a, t.b], [t.b, t.a]] as [Vec2, Vec2][]) {
      const u = { x: (far.x - e.x) / L, y: (far.y - e.y) / L }, n = { x: -u.y, y: u.x }
      // Ziel unter dem Ende: das kleinste, in dem der Endpunkt liegt
      let best: Target | null = null
      for (const g of targets.get(Math.floor(e.x / cell) + ':' + Math.floor(e.y / cell)) ?? []) {
        if (g.net !== t.net || (g.layers && !g.layers.includes(t.layer)) || (best && g.area >= best.area) || !pointInPoly(e.x, e.y, g.poly)) continue
        best = g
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
      cand.push({ layer: t.layer, net: t.net, polys: [poly], filled: true, tear: true })
    }
  })
  const bad = new Set<number>()
  // Kante, unbeschichtete Bohrungen und Sperrbereiche
  const npth = b.footprints.flatMap(f => f.pads.filter(p => p.type === 'np_thru' && p.drill).map(p => ({ ...drillAxis(p), own: p.clearance ?? 0 }))), keep = (b.pourCutouts ?? []).filter(k => isBanned(k, 'track') && k.poly.length >= 3)
  cand.forEach((z, i) => {
    const poly = z.polys[0], bx = boxOf(poly, 0.5 + rules.edge)
    const near = (l: Vec2[]) => boxesMeet(bx, boxOf(l))
    if (b.outline.some((l, k) => near(l) && polyLoopDist(poly, l, k > 0) < rules.edge - 1e-6)
      || npth.some(h => polySegDist(poly, h.a, h.b) - h.r < Math.max(clrOf(z.net), fab.npthToTrack, h.own) - 1e-6)
      || keep.some(k => (k.layer === '*' || k.layer === z.layer) && near(k.poly) && polyLoopDist(poly, k.poly, true) < 1e-6)) bad.add(i)
  })
  // Fremdes Kupfer: gegossene Flächen zählen nicht mit, sie werden danach neu gefüllt. Zuerst fallen die Übergänge weg, die
  // vorhandenem Kupfer zu nahe kommen, dann von zweien, die sich gegenseitig stören, der spätere.
  if (cand.length) {
    const zones = b.zones.filter(z => z.pour === undefined), n0 = zones.length, probe = { ...b, zones: [...zones, ...cand] }
    const { owners, pairs } = analyzeCopper(probe, Math.max(rules.clearance, ...nr.map(r => Math.max(r.clearance, r.inner ?? 0))), true, reach, false, (p, q) => p.net !== q.net && ((p.kind === 'zone' && p.i >= n0) || (q.kind === 'zone' && q.i >= n0)))
    const idx = (k: number) => owners[k].kind === 'zone' && owners[k].i >= n0 ? owners[k].i - n0 : -1
    const hits = pairs.filter(p => p.gap < pairClearance(nr, owners[p.a].net, owners[p.b].net, rules.clearance) - 1e-6).map(p => [idx(p.a), idx(p.b)])
    for (const [p, q] of hits) if (p < 0 || q < 0) bad.add(Math.max(p, q))
    for (const [p, q] of hits) if (p >= 0 && q >= 0 && !bad.has(p) && !bad.has(q)) bad.add(Math.max(p, q))
  }
  // Eigener Abstand eines Pads oder Bauteils und die Bohrungswand: dieselbe genaue Prüfung wie beim Verlegen
  const cl = new Clearance({ ...b, zones: b.zones.filter(z => z.pour === undefined) })
  cand.forEach((z, i) => { const l = z.polys[0]; if (!bad.has(i) && !l.every((p, k) => cl.free(z.layer, p, l[(k + 1) % l.length], 0, z.net))) bad.add(i) })
  const zones = cand.filter((_, i) => !bad.has(i))
  if (!zones.length) return { board: b === board ? board : refilled(b), added: 0, skipped: bad.size }
  return { board: refilled({ ...b, zones: [...b.zones, ...zones], edited: true }), added: zones.length, skipped: bad.size }
}

// ---------- Via-Stitching ----------

/** Netze, die nachher mehr offene Verbindungen haben als vorher. Je Netz: Was sich anderswo schließt, wiegt eine neue Lücke nicht auf */
export function newlyOpen(before: Board, after: Board): number[] {
  const count = (b: Board) => { const m = new Map<number, number>(); for (const a of checkLayout(b).airwires) m.set(a.net, (m.get(a.net) ?? 0) + 1); return m }, was = count(before)
  return [...count(after)].filter(([n, k]) => k > (was.get(n) ?? 0)).map(([n]) => n)
}

export interface StitchOptions {
  net: number
  /** Rasterabstand der Vias (mm) */
  pitch: number
  d: number; drill: number
  /** jede zweite Reihe um ein halbes Raster versetzen */
  stagger: boolean
  /** auch durch fremde Flächen mit Vorgabe (Versorgung auf einer Innenlage): Sie weichen beim Neufüllen aus. Trennt das eine Verbindung auf, wird nichts gesetzt */
  through?: boolean
}

export const removeStitching = (b: Board, net = 0): Board => b.vias.some(v => v.stitch && (!net || v.net === net)) ? { ...b, vias: b.vias.filter(v => !(v.stitch && (!net || v.net === net))), edited: true } : b
export const stitchCount = (b: Board, net = 0) => b.vias.reduce((n, v) => n + (v.stitch && (!net || v.net === net) ? 1 : 0), 0)

/**
 * Setzt Vias im Raster überall dort, wo Kupferflächen des Netzes auf mindestens zwei Lagen übereinanderliegen und
 * das Via auf jeder Lage den Regelabstand zu fremdem Kupfer, zu anderen Bohrungen und zur Platinenkante einhält.
 * Früher gesetzte Stitching-Vias dieses Netzes werden ersetzt; danach werden die Flächen neu gefüllt. Passt kein einziges neues Via, bleiben die alten.
 */
export function stitchVias(board: Board, o: StitchOptions): { board: Board; added: number; reason?: string } {
  // Vias in einer Leistungsfläche desselben Netzes gehören zu ihr (Rückstrom des Schalters) und bleiben
  const firm = (board.pours ?? []).filter(p => p.firm && p.net === o.net), held = firm.length ? board.vias.filter(v => v.stitch && v.net === o.net && firm.some(p => pointInPoly(v.at.x, v.at.y, p.outline))) : [], r0 = removeStitching(board, o.net), b = held.length ? { ...r0, vias: [...r0.vias, ...held] } : r0
  if (!o.net || !(o.pitch > 0) || !(o.d > o.drill) || !b.outline[0]) return { board, added: 0, reason: 'Netz, Raster und Via-Maße angeben.' }
  const rules = rulesOf(b), nr = netRules(b, rules), fab = limitsOf(rules, b), R = o.d / 2
  const clrOf = (net: number) => nr[net]?.clearance ?? rules.clearance, reach = (n: number) => Math.max(clrOf(n), nr[n]?.inner ?? 0)
  const own = new Map<string, Zone[]>()
  for (const z of b.zones) if (z.filled && z.layer.endsWith('.Cu') && z.net === o.net && !z.tear) { const l = own.get(z.layer) ?? []; l.push(z); own.set(z.layer, l) }
  if (own.size < 2) return { board, added: 0, reason: 'Das Netz braucht Kupferflächen auf mindestens zwei Lagen – erst die Flächen anlegen und füllen.' }
  const inZone = (z: Zone, p: Vec2, margin: number) => z.polys.some((poly, i) => pointInPoly(p.x, p.y, poly) && distToLoop(p, poly) >= margin && !(z.holes?.[i] ?? []).some(h => pointInPoly(p.x, p.y, h) || distToLoop(p, h) < margin))
  const keep = (b.pourCutouts ?? []).filter(k => isBanned(k, 'via') && k.poly.length >= 3)
  const pads = b.footprints.flatMap(f => f.pads.map(p => ({ p, own: p.net === o.net && p.type !== 'np_thru', poly: padOutline(p) })).map(x => {
    // Reichweite um die Pad-Mitte: Kupfer und Bohrung (versetzt oder als Langloch auch über das Pad hinaus)
    const h = x.p.drill ? drillAxis(x.p) : undefined, far = Math.max(0, ...x.poly.map(q => len(q, x.p.at)), ...(h ? [len(h.a, x.p.at) + h.r, len(h.b, x.p.at) + h.r] : []))
    return { ...x, far, need: x.own ? 0.15 : Math.max(padClearance(rules, pairClearance(nr, x.p.net, o.net, rules.clearance), f.ref, x.p), x.p.type === 'np_thru' ? fab.npthToTrack : 0) }
  }))
  // Bohrung zu Bohrung: unter Vias das übliche Mindestmaß, neben Pads mit Bohrung verlangt der Fertiger mehr
  const holeVia = Math.max(0.3, fab.holeToHoleVia), holePad = Math.max(holeVia, fab.holeToHolePad)
  const bb = b.bbox, edge = Math.max(rules.edge, 0.3), spots: Via[] = []
  let row = 0
  for (let y = bb.minY + o.pitch / 2; y < bb.maxY; y += o.pitch, row++) {
    for (let x = bb.minX + o.pitch / 2 + (o.stagger && row % 2 ? o.pitch / 2 : 0); x < bb.maxX; x += o.pitch) {
      const p = { x: r4(x), y: r4(y) }
      if (!pointInPoly(p.x, p.y, b.outline[0]) || b.outline.some((l, i) => (i > 0 && pointInPoly(p.x, p.y, l)) || distToLoop(p, l) < R + edge)) continue
      if (keep.some(k => pointInPoly(p.x, p.y, k.poly) || distToLoop(p, k.poly) < R)) continue // ein Via geht durch alle Lagen
      let layers = 0
      for (const zs of own.values()) if (zs.some(z => inZone(z, p, R + 0.05))) layers++
      if (layers < 2) continue
      let okay = true
      for (const { p: pad, poly, far, need } of pads) {
        if (len(p, pad.at) > far + R + Math.max(need, holePad)) continue
        if (pointInPoly(p.x, p.y, poly) || distToLoop(p, poly) < R + need) { okay = false; break }
        if (pad.drill) { const h = drillAxis(pad); if (distToSegment(p, h.a, h.b) < Math.max(o.drill / 2 + h.r + holePad, pad.type === 'np_thru' ? R + h.r + need : 0)) { okay = false; break } }
      }
      if (okay) spots.push({ at: p, d: o.d, drill: o.drill, net: o.net, stitch: true })
    }
  }
  // Fremdes Kupfer jeder Art (Bahnen mit Bögen, Vias, Flächen, Zeichnungen auf Kupfer) hält Abstand
  const bad = new Set<number>(), n0 = b.vias.length, yields = (x: { kind: string; i: number }) => !!o.through && x.kind === 'zone' && b.zones[x.i]?.pour !== undefined && !b.zones[x.i].tear && !b.pours?.[b.zones[x.i].pour!]?.firm && b.copperLayers.indexOf(b.zones[x.i].layer) > 0 && b.copperLayers.indexOf(b.zones[x.i].layer) < b.copperLayers.length - 1
  if (spots.length) {
    const { owners, pairs } = analyzeCopper({ ...b, vias: [...b.vias, ...spots] }, Math.max(rules.clearance, ...nr.map(r => Math.max(r.clearance, r.inner ?? 0))), true, reach, false, (p, q) => p.net !== q.net && ((p.kind === 'via' && p.i >= n0) || (q.kind === 'via' && q.i >= n0)))
    for (const p of pairs) for (const k of [p.a, p.b]) if (owners[k].kind === 'via' && owners[k].i >= n0 && p.gap < pairClearance(nr, owners[p.a].net, owners[p.b].net, rules.clearance) - 1e-6) {
      const o = owners[k === p.a ? p.b : p.a]; if (yields(o)) continue
      bad.add(owners[k].i - n0)
    }
  }
  // Nachbarn in Kacheln suchen: Bei feinem Raster stünden sonst Zehntausende Vias gegen Zehntausende
  const placed: Via[] = [], wide = b.vias.reduce((m, v) => Math.max(m, v.d, v.drill), Math.max(o.d, o.drill)), cell = Math.max(0.5, (Math.max(o.d, o.drill) + wide) / 2 + Math.max(holeVia, 0.1)), tiles = new Map<string, Via[]>(), key = (x: number, y: number) => `${x}|${y}`, tile = (v: number) => Math.floor(v / cell)
  const put = (v: Via) => { const k = key(tile(v.at.x), tile(v.at.y)), l = tiles.get(k); if (l) l.push(v); else tiles.set(k, [v]) }; b.vias.forEach(put)
  const close = (p: Vec2): Via[] => [-1, 0, 1].flatMap(i => [-1, 0, 1].flatMap(j => tiles.get(key(tile(p.x) + i, tile(p.y) + j)) ?? []))
  spots.forEach((s, i) => {
    if (bad.has(i) || close(s.at).some(v => { const d = len(s.at, v.at); return d < (o.drill + v.drill) / 2 + holeVia || (v.net === o.net && d < R + v.d / 2 + 0.1) })) return
    placed.push(s); put(s)
  })
  if (!placed.length) return { board, added: 0, reason: 'Kein freier Platz im Raster – kleineres Raster oder kleinere Vias versuchen.' }
  const done = refilled({ ...b, vias: [...b.vias, ...placed], edited: true })
  if (o.through && newlyOpen(board, done).length) return { board, added: 0, reason: 'So viele Vias würden eine andere Fläche zertrennen – größeres Raster versuchen.' }
  return { board: done, added: placed.length }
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
