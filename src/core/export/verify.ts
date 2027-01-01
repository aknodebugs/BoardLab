// Gegenprüfung der Fertigungsdaten: Jede erzeugte Datei wird wieder eingelesen, gerastert und mit dem direkt aus dem
// Layout gerasterten Soll-Bild verglichen – Kupfer, Lötstopp, Lotpaste, Bestückungsdruck und Umriss Bildpunkt für
// Bildpunkt, Bohrungen und Testpunkte einzeln. Einzelne abweichende Randpunkte entstehen beim Rastern und zählen nicht;
// ein zusammenhängender Fleck ab acht Punkten (bei 0,05 mm Raster ein Streifen von 0,05 × 0,4 mm) ist ein Fehler.
// Verglichen wird mit der Platine in BoardLab: Hat der Import etwas falsch gelesen, fällt das hier nicht auf – dafür gibt
// es den Vergleich mit den Dateien des Layoutprogramms (compareWithReference).
import { isPin, maskGrowOf, viaLayers, viaOn, type Board, type Shape, type Vec2 } from '../model'
import { Raster, rasterCopper, rasterDrawings } from '../raster'
import { boardOutline, chainLoops, drillOutline, drillPos, HAIR, padOutline, pointInPoly, polyArea, rotate, shapeBBox } from '../geom'
import { restoreRings, viaRing } from '../edit/barrels'
import { fabSilk } from '../edit/silkWidth'
import { textStrokes } from './strokeFont'
import { GBRJOB_ROLE, IPC356_ROLE, type FabFile, type FabOptions } from './gerber'
import { pasteApertures } from './paste'
import { readIpc356, type Ipc356Record } from './ipc356'
import { fileAttributes } from './gbrjob'
import { drawGerber, readDrill, readGerber, type GerberFile, type ReadHole } from './gerberRead'
import { silkLines } from './fabForeign'
import { roundCuts, roundCutsAsHoles, roundLoop } from './roundHoles'
import { fabFileInfo, isDrillText, isGerberText, roleOfInfo } from './fabFiles'

export interface LayerCheck {
  file: string; role: string; ok: boolean; detail: string; coreMm2: number; areaMm2: number
  /** 'unknown' = nicht prüfbar; ok ist dann false, denn ungeprüft ist nicht in Ordnung */
  state?: 'ok' | 'fail' | 'unknown'
}

export const f3 = (v: number) => v.toLocaleString('de-DE', { maximumFractionDigits: 3 })
export const plural = (n: number, one: string, many: string) => `${n.toLocaleString('de-DE')} ${n === 1 ? one : many}`
export const where = (p: Vec2) => `x = ${f3(p.x)} / y = ${f3(p.y)} mm`

// ---------- Bilder vergleichen ----------

interface Box { minX: number; minY: number; maxX: number; maxY: number }
/** Weiter als so (mm) neben der Platine wird nicht mehr verglichen; höchstens so viele Bildpunkte je Lage */
const FAR = 30, MAX_PX = 40e6

/**
 * Raster über die Platine mit 2 mm Rand und alles, was daneben gezeichnet ist (ext). Der Ursprung liegt absichtlich krumm:
 * Auf runden Maßen träfen gerade Kanten genau die Punktmitten, und die letzte Nachkommastelle entschiede über ganze Reihen.
 * phase: Bild um diesen Teil eines Punktes versetzt.
 */
export function makeRaster(board: Board, dx: number, ext?: Box, phase = 0): Raster {
  const b = board.bbox, e = ext && ext.minX <= ext.maxX ? ext : b
  const x0 = Math.min(b.minX, Math.max(e.minX, b.minX - FAR)) - 2.0137, y0 = Math.min(b.minY, Math.max(e.minY, b.minY - FAR)) - 2.0071
  const x1 = Math.max(b.maxX, Math.min(e.maxX, b.maxX + FAR)) + 2, y1 = Math.max(b.maxY, Math.min(e.maxY, b.maxY + FAR)) + 2
  const d = Math.max(dx, Math.sqrt((x1 - x0) * (y1 - y0) / MAX_PX))
  return new Raster(Math.ceil((x1 - x0) / d), Math.ceil((y1 - y0) / d), x0 - phase * d, y0 - phase * d, 1 / d)
}
export const sameFrame = (r: Raster) => new Raster(r.w, r.h, r.ox, r.oy, r.ppm)

/** Fleck mit Fläche und Ausdehnung; pts: drei Punkte darin (Anfang, Mitte, Ende) */
export interface Spot { at: Vec2; mm2: number; x0: number; y0: number; x1: number; y1: number; pts: Vec2[] }
/** Zusammenhängende Flecken der gesetzten Punkte (auch über Eck); m wird dabei geleert */
export function spotsOf(m: Uint8Array, r: Raster, minPx: number): Spot[] {
  const { w, h, ox, oy, ppm } = r, out: Spot[] = [], st: number[] = []
  for (let i = 0; i < w * h; i++) {
    if (!m[i]) continue
    let x0 = w, y0 = h, x1 = 0, y1 = 0
    const all: number[] = []
    st.push(i); m[i] = 0
    while (st.length) {
      const k = st.pop()!, x = k % w, y = (k - x) / w
      all.push(k); if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y
      for (let q = -w; q <= w; q += w) for (let p = -1; p <= 1; p++) { const j = k + q + p; if (m[j]) { m[j] = 0; st.push(j) } }
    }
    const n = all.length, p = (k: number): Vec2 => ({ x: ox + (k % w + 0.5) / ppm, y: oy + (Math.floor(k / w) + 0.5) / ppm })
    if (n >= minPx) out.push({ at: p(i), pts: [p(i), p(all[n >> 1]), p(all[n - 1])], mm2: n / (ppm * ppm), x0: ox + x0 / ppm, y0: oy + y0 / ppm, x1: ox + (x1 + 1) / ppm, y1: oy + (y1 + 1) / ppm })
  }
  return out
}
/**
 * Unterschiede zweier gleich großer Bilder. union: Fläche, die in einem der beiden belegt ist (mm²).
 * loose: Kanten dürfen um einen Bildpunkt je Seite abweichen – andere Programme nähern Rundungen gröber an.
 */
export function compareRasters(a: Raster, b: Raster, loose = false): { spots: Spot[]; mm2: number; union: number } {
  const { w, h } = a, n = w * h, d = new Uint8Array(n)
  let union = 0
  for (let i = 0; i < n; i++) { if (a.data[i] !== b.data[i]) d[i] = 1; if (a.data[i] || b.data[i]) union++ }
  let m = d
  if (loose) {
    m = new Uint8Array(n)
    for (let y = 1; y < h - 1; y++) for (let i = y * w + 1; i < y * w + w - 1; i++) if (d[i] && d[i - 1] && d[i + 1] && d[i - w] && d[i + w] && d[i - w - 1] && d[i - w + 1] && d[i + w - 1] && d[i + w + 1]) m[i] = 1
  }
  const spots = spotsOf(m, a, loose ? 1 : 8)
  return { spots, mm2: spots.reduce((s, x) => s + x.mm2, 0), union: union / (a.ppm * a.ppm) }
}

/** Alles, was die Platine irgendwo zeichnet: So groß muss das Bild sein, damit auch Texte neben der Platine verglichen werden */
export function layoutBox(board: Board): Box {
  const b: Box = { ...board.bbox }, add = (p: Vec2, r = 0) => { if (p.x - r < b.minX) b.minX = p.x - r; if (p.x + r > b.maxX) b.maxX = p.x + r; if (p.y - r < b.minY) b.minY = p.y - r; if (p.y + r > b.maxY) b.maxY = p.y + r }
  for (const g of [...board.graphics, ...board.footprints.flatMap(f => f.graphics)]) if (/\.(Cu|Mask|Paste|SilkS)$/.test(g.layer)) shapeBBox(g.shape, b)
  for (const t of [...board.texts, ...board.footprints.flatMap(f => f.texts)]) if (/\.(Cu|Mask|Paste|SilkS)$/.test(t.layer)) { const s = textStrokes(t); for (const l of [...s.lines, ...s.areas]) for (const p of l) add(p, s.width) }
  for (const f of board.footprints) for (const p of f.pads) add(p.at, Math.hypot(p.size.x, p.size.y) / 2)
  for (const v of board.vias) add(v.at, v.d / 2)
  for (const t of board.tracks) { add(t.a, t.w); add(t.b, t.w) }
  return b
}

/** Soll-Bild einer Lage direkt aus dem Layout; false, wenn es für diese Dateiart keines gibt. */
export function expectedRaster(board: Board, role: string, r: Raster, opts: FabOptions): boolean {
  const pads = board.footprints.flatMap(f => f.pads), L = board.copperLayers
  const m = role.match(/^Kupfer (oben|unten|innen (\d+))$/)
  if (m) {
    const layer = m[1] === 'oben' ? L[0] : m[1] === 'unten' ? L[L.length - 1] : L[+m[2]]
    if (!layer) return false
    // Aussparungen gelten nur für die eigene Fläche – was von anderen Flächen darin liegt (Kupferinsel), bleibt
    rasterCopper(board, layer, r)
    return true
  }
  const side = /oben/.test(role) ? 'F' : 'B'
  if (/^Lötstopp/.test(role)) {
    for (const p of pads) if (p.layers.includes(`${side}.Mask`)) {
      const g = maskGrowOf(p, opts.maskExpansion)
      if (p.type === 'np_thru' && p.drill) { if (p.drill.w && p.drill.w !== p.drill.d) r.fillPoly(drillOutline(p, g)); else r.fillCircle(drillPos(p), Math.max(p.size.x, p.drill.d) / 2 + g) }
      else if (p.size.x + 2 * g > 0 && p.size.y + 2 * g > 0) r.fillPoly(padOutline(p, g))
    }
    for (const v of board.vias) if ((side === 'F' ? v.tentTop : v.tentBottom) === false && viaOn(v, L[side === 'F' ? 0 : L.length - 1], board)) r.fillCircle(v.at, v.d / 2 + opts.maskExpansion)
    rasterDrawings(board, `${side}.Mask`, r)
    return true
  }
  if (/^Bestückungsdruck/.test(role)) { rasterDrawings(board, `${side}.SilkS`, r, 0.12); return true }
  if (/^Lotpaste/.test(role)) { for (const a of pasteApertures(board, { pasteMargin: opts.pasteMargin })) if (a.side === side) for (const p of a.apertures) r.fillPoly(padOutline(p)); return true }
  if (role === 'Platinenkontur') { for (const loop of board.outline) for (let i = 0; i < loop.length; i++) r.thickLine(loop[i], loop[(i + 1) % loop.length], 0.1); return true }
  return false
}

// ---------- Einzelne Dateien ----------

export interface FileResult { state: 'ok' | 'fail' | 'unknown'; detail: string; core?: number; area?: number }

/** Geschlossene Konturen einer Umrissdatei; open: Linien ohne Anschluss */
export function profileLoops(g: GerberFile): { loops: Vec2[][]; open: Vec2[][] } {
  const shapes: Shape[] = [], open: Vec2[][] = []
  for (const o of g.objects) if (o.dark && o.line) for (let i = 1; i < o.line.length; i++) shapes.push({ t: 'line', a: o.line[i - 1], b: o.line[i], w: 0 })
  return { loops: chainLoops(shapes, 0.002, open, 0), open }
}
/** Runde Löcher schreibt BoardLab in die Bohrdatei. Führt die Umrissdatei sie als Kreis (andere Programme, ältere Ausgaben), gilt die Platine, wie sie gezeichnet ist. */
export const asDrawn = (board: Board, profile?: GerberFile): Board => profile && profileLoops(profile).loops.some(l => { const c = roundLoop(l); return c && roundCuts(board).some(r => Math.abs(r.d - c.d) < 0.02) }) ? board : roundCutsAsHoles(board)
export const areaOf = (loops: Vec2[][]) => loops.reduce((s, l, i) => s + (i ? -1 : 1) * Math.abs(polyArea(l)), 0)

/** Strichbreiten, die das Layout auf einer Lage zeichnet (mm auf 0,001 gerundet) */
function strokeWidths(board: Board, role: string): Set<number> {
  const L = board.copperLayers, m = role.match(/^Kupfer (oben|unten|innen (\d+))$/), side = /oben/.test(role) ? 'F' : 'B', out = new Set<number>(), add = (w: number) => out.add(Math.round(w * 1000))
  if (role === 'Platinenkontur') return add(0.1)
  const layer = m ? (m[1] === 'oben' ? L[0] : m[1] === 'unten' ? L[L.length - 1] : L[+m[2]]) : side + (/^Lötstopp/.test(role) ? '.Mask' : /^Bestückungsdruck/.test(role) ? '.SilkS' : '.Paste'), least = /^Bestückungsdruck/.test(role) ? 0.12 : 0.1
  if (m) for (const t of board.tracks) if (t.layer === layer) add(t.w)
  for (const g of [...board.graphics, ...board.footprints.flatMap(f => f.graphics)]) if (g.layer === layer) add(g.shape.w > 0 ? Math.max(g.shape.w, HAIR) : least)
  for (const t of [...board.texts, ...board.footprints.flatMap(f => f.texts)]) if (t.layer === layer) add(textStrokes(t).width)
  return out
}

/** Bildlage gegen das Layout: lesbar, vollständig, deckungsgleich; der Umriss muss zudem geschlossen sein */
export function checkImage(board: Board, role: string, g: GerberFile, opts: FabOptions, dx: number, ext: Box): FileResult {
  // Zu dünner Druck geht verbreitert hinaus (silkWidth.ts); ältere Pakete haben ihn noch, wie er gezeichnet ist – beides gibt die Platine wieder
  const out = /^Bestückungsdruck/.test(role) ? fabSilk(board) : board, r = imageOf(out, role, g, opts, dx, ext)
  if (r.state !== 'fail' || out === board) return r
  const drawn = imageOf(board, role, g, opts, dx, ext); return drawn.state === 'ok' ? drawn : r
}
function imageOf(board: Board, role: string, g: GerberFile, opts: FabOptions, dx: number, ext: Box): FileResult {
  // zuerst das Ende: Eine mitten im Befehl abgeschnittene Datei enthält auch einen unverständlichen Rest
  if (!g.end) return { state: 'fail', detail: 'Datei ist abgeschnitten (Ende M02 fehlt)' }
  if (g.unknown.length) return { state: 'unknown', detail: `nicht geprüft: ${plural(g.unknown.length, 'Befehl', 'Befehle')} nicht verstanden (${g.unknown.slice(0, 3).join(', ')})` }
  const box = g.minX <= g.maxX ? { minX: Math.min(ext.minX, g.minX), minY: Math.min(ext.minY, g.minY), maxX: Math.max(ext.maxX, g.maxX), maxY: Math.max(ext.maxY, g.maxY) } : ext
  let want = makeRaster(board, dx, box), got = sameFrame(want)
  if (!expectedRaster(board, role, want, opts)) return { state: 'unknown', detail: 'nicht geprüft: für diese Datei gibt es kein Soll-Bild' }
  drawGerber(g, got)
  const px = 1 / want.ppm
  // Ein schmaler Fleck kann aus wenigen Tausendstel Millimetern entstehen, wenn eine Kante gerade auf den Punktmitten liegt:
  // an drei Stellen zehnmal feiner nachmessen. Unter 0,01 mm ist es kein Fehler der Datei, sondern Rundung.
  const real = (s: Spot) => s.mm2 / Math.hypot(s.x1 - s.x0, s.y1 - s.y0) > 2.5 * px || s.pts.some(p => {
    const a = new Raster(80, 80, p.x - 0.2, p.y - 0.2, 200), b = sameFrame(a)
    expectedRaster(board, role, a, opts); drawGerber(g, b)
    return a.data.reduce((n, v, i) => n + (v === b.data[i] ? 0 : 1), 0) / 200 / 80 > 0.01
  })
  let d = compareRasters(want, got)
  // zweites Bild, um einen halben Punkt versetzt: findet Kanten, die im ersten gerade zwischen den Punktmitten lagen
  if (!d.spots.length) { want = makeRaster(board, dx, box, 0.5); got = sameFrame(want); expectedRaster(board, role, want, opts); drawGerber(g, got); d = compareRasters(want, got) }
  const grid = px > dx * 1.001 ? `, Raster ${f3(px)} mm` : ''
  if (d.spots.length && [...d.spots].sort((a, b) => b.mm2 - a.mm2).slice(0, 8).some(real)) {
    const s = d.spots.reduce((a, b) => b.mm2 > a.mm2 ? b : a), i = Math.floor((s.at.y - want.oy) * want.ppm) * want.w + Math.floor((s.at.x - want.ox) * want.ppm)
    return { state: 'fail', core: d.mm2, area: d.union, detail: `weicht ab: ${f3(d.mm2)} mm² an ${plural(d.spots.length, 'Stelle', 'Stellen')}, am meisten bei ${where(s.at)} – ${want.data[i] ? 'fehlt in der Datei' : 'steht nur in der Datei'}` }
  }
  const widths = strokeWidths(board, role), odd = [...new Set(g.objects.filter(o => o.kind === 'draw' && o.w !== undefined).map(o => o.w!))].find(w => ![0, 1, -1].some(k => widths.has(Math.round(w * 1000) + k)))
  if (odd !== undefined) return { state: 'fail', area: d.union, detail: `Strichbreite ${f3(odd)} mm kommt im Layout auf dieser Lage nicht vor` }
  if (role === 'Platinenkontur') {
    const p = profileLoops(g), o = boardOutline(p.loops), a = areaOf(o.outline), b = areaOf(boardOutline(board.outline).outline)
    if (p.open.length) return { state: 'fail', area: d.union, detail: `Umriss ist nicht geschlossen, z. B. bei ${where(p.open[0][0])}` }
    if (Math.abs(a - b) > Math.max(0.05, b * 1e-5)) return { state: 'fail', area: d.union, detail: `Umriss umschließt ${f3(a)} mm², die Platine hat ${f3(b)} mm²` }
    return { state: 'ok', area: d.union, detail: `geschlossen und deckungsgleich mit dem Layout (${f3(a)} mm² Platine${o.outline.length > 1 ? `, ${plural(o.outline.length - 1, 'Ausschnitt', 'Ausschnitte')}` : ''}${grid})` }
  }
  const far = g.minX < board.bbox.minX - FAR || g.maxX > board.bbox.maxX + FAR || g.minY < board.bbox.minY - FAR || g.maxY > board.bbox.maxY + FAR
  return { state: 'ok', area: d.union, detail: d.union ? `stimmt mit dem Layout überein (${f3(d.union)} mm² verglichen${grid}${far ? `, nur bis ${FAR} mm neben der Platine` : ''})` : 'leer – im Layout ist auf dieser Lage auch nichts' }
}

export interface WantHole { at: Vec2; d: number; to?: Vec2; what: string }
/** Bohrungen, wie sie das Layout verlangt; span: nur Vias dieser Lagenspanne (Lagen ab 1) */
export function wantedHoles(board: Board, plated: boolean, span?: { from: number; to: number }): WantHole[] {
  const out: WantHole[] = [], L = board.copperLayers
  if (plated) for (const v of board.vias) {
    const on = viaLayers(v, L), a = L.indexOf(on[0]) + 1, b = a + on.length - 1, through = on.length === L.length
    if (v.drill > 0 && (span ? !through && a === span.from && b === span.to : through)) out.push({ at: v.at, d: v.drill, what: 'Via' })
  }
  if (!span) for (const f of board.footprints) for (const p of f.pads) {
    if (!p.drill || (p.type === 'np_thru') === plated) continue
    const c = drillPos(p), x = p.drill.d, y = p.drill.w ?? p.drill.d, h = Math.abs(x - y) / 2, u = rotate(x > y ? { x: h, y: 0 } : { x: 0, y: h }, p.rot), what = `${f.ref || 'Loch'}${p.num ? '-' + p.num : ''}`
    out.push(h < 1e-6 ? { at: c, d: x, what } : { at: { x: c.x - u.x, y: c.y - u.y }, to: { x: c.x + u.x, y: c.y + u.y }, d: Math.min(x, y), what })
  }
  return out
}

/** Bohrungen einzeln zuordnen: Lage, Durchmesser und beide Enden der Langlöcher */
export function matchHoles(want: WantHole[], got: ReadHole[]): { missing: WantHole[]; extra: ReadHole[] } {
  const tol = 0.002, cells = new Map<string, number[]>(), used = new Uint8Array(got.length), key = (x: number, y: number) => Math.round(x * 20) + ':' + Math.round(y * 20)
  got.forEach((g, i) => { for (const p of g.slot ? [g, g.slot] : [g]) { const k = key(p.x, p.y), l = cells.get(k); if (l) l.push(i); else cells.set(k, [i]) } })
  const near = (a: Vec2, b: Vec2) => Math.abs(a.x - b.x) < tol && Math.abs(a.y - b.y) < tol, missing: WantHole[] = []
  for (const h of want) {
    let hit = -1
    for (let p = -1; p <= 1 && hit < 0; p++) for (let q = -1; q <= 1 && hit < 0; q++) for (const i of cells.get(Math.round(h.at.x * 20) + p + ':' + (Math.round(h.at.y * 20) + q)) ?? []) {
      const g = got[i]
      if (!used[i] && Math.abs(g.d - h.d) < tol && !g.slot === !h.to && (g.slot ? (near(g, h.at) && near(g.slot, h.to!)) || (near(g.slot, h.at) && near(g, h.to!)) : near(g, h.at))) { hit = i; break }
    }
    if (hit < 0) missing.push(h); else used[hit] = 1
  }
  return { missing, extra: got.filter((_, i) => !used[i]) }
}

export function checkDrill(want: WantHole[], text: string): FileResult {
  const f = readDrill(text), { missing, extra } = matchHoles(want, f.holes)
  if (missing.length || extra.length) return { state: 'fail', detail: [missing.length ? `${plural(missing.length, 'Bohrung fehlt oder sitzt', 'Bohrungen fehlen oder sitzen')} falsch, z. B. ${missing[0].what} bei ${where(missing[0].at)}` : '', extra.length ? `${plural(extra.length, 'Bohrung', 'Bohrungen')} zu viel, z. B. bei ${where(extra[0])}` : ''].filter(Boolean).join('; ') + (f.unknown.length ? `; nicht verstanden: ${f.unknown[0]}` : '') }
  if (!f.end) return { state: 'fail', detail: 'Datei ist abgeschnitten (Ende M30 fehlt)' }
  if (f.unknown.length) return { state: 'unknown', detail: `nicht vollständig geprüft: ${f.unknown.slice(0, 3).join(', ')} nicht verstanden` }
  const slots = f.holes.filter(h => h.slot).length
  return { state: 'ok', detail: f.holes.length ? `${plural(f.holes.length, 'Bohrung', 'Bohrungen')}, ${new Set(f.holes.map(h => h.d.toFixed(3))).size} Durchmesser${slots ? `, davon ${plural(slots, 'Langloch', 'Langlöcher')}` : ''} – alle an der richtigen Stelle` : 'keine Bohrungen – das Layout hat hier auch keine' }
}

/** Prüfnetzliste: zu jedem Pad und Via genau ein Testsatz mit richtigem Netz, Bezeichner, Pin, Ort, Loch, Maß und Zugang */
export function checkNetlist(board: Board, text: string): FileResult {
  const { records, end, unknown } = readIpc356(text), L = board.copperLayers, n = L.length, tol = 0.003, left = new Map<string, Ipc356Record[]>()
  for (const r of records) { const k = r.ref + '\n' + r.pin, l = left.get(k); if (l) l.push(r); else left.set(k, [r]) }
  const bad = new Map<string, string[]>(), fail = (kind: string, what: string) => { const l = bad.get(kind); if (l) l.push(what); else bad.set(kind, [what]) }
  const net = (i: number) => { const s = board.nets[i] ?? ''; return !i || !s || /^unconnected-/i.test(s) ? 'N/C' : s }
  let pads = 0
  const nets = new Set<string>()
  const compare = (r: Ipc356Record | undefined, name: string, w: { net: string; drill?: number; slot?: Vec2; plated?: boolean; size?: Vec2; sides: [boolean, boolean]; layers?: [number, number] }) => {
    if (!r) { fail('fehlt', name); return }
    if (r.net !== w.net) fail('falsches Netz', `${name}: ${r.net} statt ${w.net}`)
    else if (r.net !== 'N/C') nets.add(r.net)
    if ((r.drill === undefined) !== (w.drill === undefined) || (w.drill !== undefined && Math.abs(r.drill! - w.drill) > tol) || (w.plated !== undefined && r.plated !== w.plated)) fail('falsche Bohrung', name)
    if (w.slot && !(r.slot && Math.abs(r.slot.x - w.slot.x) < tol && Math.abs(r.slot.y - w.slot.y) < tol)) fail('Langloch nicht genannt', name)
    if (w.size && !(Math.abs(r.w - w.size.x) < tol && Math.abs(r.h - w.size.y) < tol)) fail('falsches Padmaß', name)
    const access = n === 1 ? 1 : w.sides[0] === w.sides[1] ? 0 : w.sides[0] ? 1 : n
    if ((w.sides[0] || w.sides[1]) && r.access !== access) fail('falscher Zugang', name)
    if (w.layers ? !r.layers || r.layers[0] !== w.layers[0] || r.layers[1] !== w.layers[1] : r.layers) fail('falsche Lagen', name)
  }
  const take = (key: string, hit: (r: Ipc356Record) => boolean) => { const l = left.get(key), i = l ? l.findIndex(hit) : -1; return i < 0 ? undefined : l!.splice(i, 1)[0] }
  const at = (r: Ipc356Record, p: Vec2) => Math.abs(r.x - p.x) < tol && Math.abs(r.y - p.y) < tol
  for (const f of board.footprints) for (const p of f.pads) {
    const cu = isPin(p); if (!cu && !p.drill) continue
    pads++
    const o = p.poly && !p.drill ? padOutline(p) : null, c = drillPos(p), d = p.drill, slot = d && d.w !== undefined && Math.abs(d.w - d.d) > 1e-4 ? { x: d.d, y: d.w } : undefined
    compare(take((f.ref || 'NOREF') + '\n' + p.num, r => o ? pointInPoly(r.x, r.y, o) : at(r, c)), `${f.ref || 'ohne Bezeichner'}${p.num ? '-' + p.num : ''}`,
      { net: cu ? net(p.net) : 'N/C', ...(d ? { drill: Math.min(d.d, d.w ?? d.d), plated: cu } : {}), slot, size: cu ? p.size : undefined, sides: cu ? [p.layers.includes(L[0]), p.layers.includes(L[n - 1])] : [true, true] })
  }
  for (const v of board.vias) {
    const on = viaLayers(v, L), a = L.indexOf(on[0]) + 1, b = a + on.length - 1, bare = (l: string) => !!v.bare?.includes(l), part = on.length < n
    const d = part ? (a === 1 || b === n ? v.d : 0) : viaRing(v, L[0], board) || viaRing(v, L[n - 1], board) ? v.d : v.drill
    compare(take('VIA\n', r => at(r, v.at)), `Via bei ${where(v.at)}`, { net: net(v.net), drill: v.drill, plated: true, size: d ? { x: d, y: d } : undefined, sides: part ? [a === 1, b === n] : [!bare(L[0]), !bare(L[n - 1])], ...(part ? { layers: [a, b] } : {}) })
  }
  const extra = [...left.values()].reduce((s, l) => s + l.length, 0)
  if (extra) fail('zu viel', '')
  if (!end) fail('Endsatz 999 fehlt', '')
  if (bad.size) return { state: 'fail', detail: [...bad].map(([k, l]) => k === 'zu viel' ? `${plural(extra, 'Testsatz', 'Testsätze')} ohne Gegenstück im Layout` : l[0] ? `${l.length}× ${k} (z. B. ${l[0]})` : k).join('; ') }
  if (unknown.length) return { state: 'unknown', detail: `nicht vollständig geprüft: ${unknown.slice(0, 3).join(', ')}` }
  return { state: 'ok', detail: `${plural(records.length, 'Testpunkt', 'Testpunkte')} (${plural(pads, 'Pad', 'Pads')}, ${plural(board.vias.length, 'Via', 'Vias')}), ${plural(nets.size, 'Netz', 'Netze')} – Netz, Ort, Bohrung und Maß stimmen` }
}

/** tol: Andere Programme rechnen die Strichbreite des Umrisses mit. Jobdatei: gültiges JSON, jede Gerber- und Bohrdatei mit ihrer Dateifunktion aufgeführt, Lagenzahl, Dicke und Maße wie im Layout */
export function checkJob(board: Board, files: { name: string; content: string }[], text: string, tol = 0.01): FileResult {
  let job: { FilesAttributes?: { Path: string; FileFunction: string }[]; GeneralSpecs?: { LayerNumber?: number; BoardThickness?: number; Size?: { X: number; Y: number } } } | null = null
  try { job = JSON.parse(text) } catch { job = null }
  if (!job) return { state: 'fail', detail: 'kein gültiges JSON' }
  const listed = job.FilesAttributes ?? [], fn = files.map(x => ({ name: x.name, a: fileAttributes(x.content) })).filter(x => x.a)
  const missing = fn.filter(x => !listed.some(l => l.Path === x.name && l.FileFunction === x.a!.fileFunction)), gone = listed.filter(l => !files.some(f => f.name === l.Path)), g = job.GeneralSpecs, b = board.bbox, bad: string[] = []
  if (missing.length) bad.push(`${plural(missing.length, 'Datei fehlt', 'Dateien fehlen')} in der Jobdatei, z. B. ${missing[0].name}`)
  if (gone.length) bad.push(`${plural(gone.length, 'genannte Datei liegt', 'genannte Dateien liegen')} nicht bei, z. B. ${gone[0].Path}`)
  if (!listed.length) bad.push('keine Dateien aufgeführt')
  if (g?.LayerNumber !== undefined && g.LayerNumber !== board.copperLayers.length) bad.push(`nennt ${g.LayerNumber} statt ${board.copperLayers.length} Lagen`)
  if (g?.BoardThickness !== undefined && Math.abs(g.BoardThickness - board.thickness) > 0.001) bad.push(`nennt ${f3(g.BoardThickness)} statt ${f3(board.thickness)} mm Dicke`)
  if (g?.Size && (Math.abs(g.Size.X - (b.maxX - b.minX)) > tol || Math.abs(g.Size.Y - (b.maxY - b.minY)) > tol)) bad.push(`nennt ${f3(g.Size.X)} × ${f3(g.Size.Y)} mm statt ${f3(b.maxX - b.minX)} × ${f3(b.maxY - b.minY)} mm`)
  return bad.length ? { state: 'fail', detail: bad.join('; ') } : { state: 'ok', detail: `${plural(listed.length, 'Datei', 'Dateien')} mit Funktion und Polarität beschrieben, Lagenzahl, Dicke und Maße stimmen` }
}

/** Dateien, die zu dieser Platine gehören (als FabFile.role); gerade fehlende sieht sonst niemand */
export function neededRoles(board: Board): string[] {
  const n = board.copperLayers.length, spans = new Set<string>(), pads = board.footprints.flatMap(f => f.pads)
  for (const v of board.vias) { const on = viaLayers(v, board.copperLayers), a = board.copperLayers.indexOf(on[0]) + 1; if (v.drill > 0 && on.length < n) spans.add(`Bohrungen Lage ${a} bis ${a + on.length - 1}`) }
  const paste = new Set(pasteApertures(board).map(a => a.side === 'F' ? 'Lotpaste oben' : 'Lotpaste unten'))
  return [...board.copperLayers.map((_, i) => i === 0 ? 'Kupfer oben' : i === n - 1 ? 'Kupfer unten' : `Kupfer innen ${i}`), 'Lötstopp oben', 'Lötstopp unten', ...paste, 'Bestückungsdruck oben', 'Bestückungsdruck unten', 'Platinenkontur',
    ...(wantedHoles(board, true).length ? ['Bohrungen durchkontaktiert'] : []), ...(pads.some(p => p.type === 'np_thru' && p.drill) ? ['Bohrungen nicht durchkontaktiert'] : []), ...spans]
}

export function verifyFab(board: Board, files: FabFile[], opts: FabOptions, dx = 0.05): LayerCheck[] {
  board = roundCutsAsHoles(restoreRings(board))
  const ext = layoutBox(board)
  const check = (f: FabFile): FileResult => {
    if (/^Bohrungen/.test(f.role)) { const s = f.role.match(/Lage (\d+) bis (\d+)/); return checkDrill(wantedHoles(board, !/nicht/.test(f.role), s ? { from: +s[1], to: +s[2] } : undefined), f.content) }
    if (f.role === IPC356_ROLE) return checkNetlist(board, f.content)
    if (f.role === GBRJOB_ROLE) return checkJob(board, files, f.content)
    return checkImage(board, f.role, readGerber(f.content), opts, dx, ext)
  }
  const line = (file: string, role: string, r: FileResult): LayerCheck => ({ file, role, ok: r.state === 'ok', state: r.state, detail: r.detail, coreMm2: r.core ?? 0, areaMm2: r.area ?? 0 })
  return [...files.map(f => line(f.name, f.role, check(f))), ...neededRoles(board).filter(role => !files.some(f => f.role === role)).map(role => line(`fehlt (${role})`, role, { state: 'fail', detail: 'Datei fehlt im Paket' }))]
}

// ---------- Vergleich mit den Dateien des Layoutprogramms ----------

export interface RefCompare { layer: string; refFile: string; agreement: number; coreMm2: number; areaMm2: number; blobs: number; box?: { x0: number; y0: number; x1: number; y1: number }; note: string }
export interface Reference { name: string; text: string }

const silkLayer = (role: string) => /oben/.test(role) ? 'F.SilkS' : 'B.SilkS'
/** Was sich mit dem eigenen Export vergleichen lässt und warum der Rest nicht: Kein Eintrag darf stillschweigend fehlen. */
export function referenceFiles(board: Board, refs: Reference[]): { used: { ref: Reference; role: string }[]; skipped: { name: string; why: string }[] } {
  const used: { ref: Reference; role: string }[] = [], skipped: { name: string; why: string }[] = []
  const silkLayers = new Set([...board.graphics, ...board.footprints.flatMap(f => f.graphics)].map(g => g.layer))
  for (const ref of refs) {
    const i = fabFileInfo(ref.name, ref.text), role = roleOfInfo(i, board.copperLayers.length), drill = i.kind === 'drill' && isDrillText(ref.text)
    if (i.kind === 'silk' && !(role && isGerberText(ref.text) && silkLayers.has(silkLayer(role)))) skipped.push({ name: ref.name, why: 'Bestückungsdruck ohne gezeichnete Linien: BoardLab zeichnet Texte mit einer eigenen Strichschrift, ein Bildvergleich sagt nichts aus' })
    else if (drill) used.push({ ref, role: i.plated === undefined ? 'Bohrungen' : role ?? 'Bohrungen' })
    else if (role && !/^Bohrungen/.test(role) && isGerberText(ref.text)) { if (used.some(u => u.role === role)) skipped.push({ name: ref.name, why: `${role} liegt schon in einer anderen Datei vor` }); else used.push({ ref, role }) }
    else skipped.push({ name: ref.name, why: i.kind === 'copper' ? 'Kupferlage, deren Nummer nicht zu erkennen ist' : i.kind === 'other' ? 'Art der Datei nicht erkannt' : 'wird nicht verglichen' })
  }
  return { used, skipped }
}

/** Eigenen Export mit Fertigungsdateien aus dem Layoutprogramm vergleichen. */
export function compareWithReference(board: Board, files: FabFile[], refs: Reference[], dx = 0.05): RefCompare[] {
  const out: RefCompare[] = [], { used } = referenceFiles(board, refs), image = used.filter(u => !/^Bohrungen/.test(u.role)).map(u => ({ ...u, g: readGerber(u.ref.text) }))
  board = asDrawn(board, image.find(u => u.role === 'Platinenkontur')?.g)
  // Versatz: Mitte der Referenz-Kontur auf Mitte der eigenen Kontur
  const prof = image.find(u => u.role === 'Platinenkontur')?.g, b = board.bbox
  let off: Vec2 = prof && prof.minX <= prof.maxX ? { x: (b.minX + b.maxX) / 2 - (prof.minX + prof.maxX) / 2, y: (b.minY + b.maxY) / 2 - (prof.minY + prof.maxY) / 2 } : { x: 0, y: 0 }
  if (Math.hypot(off.x, off.y) < 0.02) off = { x: 0, y: 0 }
  for (const u of image) {
    // Bestückungsdruck: Linien des Layouts in der Datei suchen; Schrift hat jedes Programm eine eigene, ein Bildvergleich sagt nichts aus
    if (/^Bestückungsdruck/.test(u.role)) {
      const R = makeRaster(board, dx), g = off.x || off.y ? readGerber(u.ref.text, off) : u.g; drawGerber(g, R)
      const s = silkLines(board, silkLayer(u.role), R), miss = s.n - s.hit
      if (s.n) out.push({ layer: u.role, refFile: u.ref.name, agreement: s.hit / s.n, coreMm2: 0, areaMm2: 0, blobs: miss, note: `${s.hit} von ${s.n} Linien des Layouts gefunden${s.lost ? `, es fehlt z. B. die bei ${where(s.lost)}` : ''}; Schrift und zusätzliche Zeichnungen der Referenz nicht verglichen` })
      continue
    }
    const mine = files.find(f => f.role === u.role); if (!mine) continue
    const A = makeRaster(board, dx), B = sameFrame(A)
    drawGerber(readGerber(mine.content), A); drawGerber(off.x || off.y ? readGerber(u.ref.text, off) : u.g, B)
    const { spots, mm2, union } = compareRasters(A, B, true), agreement = union ? 1 - mm2 / union : 1, size = (b.maxX - b.minX) * (b.maxY - b.minY)
    const box = spots.length ? { x0: Math.min(...spots.map(s => s.x0)), y0: Math.min(...spots.map(s => s.y0)), x1: Math.max(...spots.map(s => s.x1)), y1: Math.max(...spots.map(s => s.y1)) } : undefined
    const share = box && size > 0 ? (box.x1 - box.x0) * (box.y1 - box.y0) / size : 1
    const note = (!spots.length ? 'identisch' : agreement < 0.9 ? 'weicht stark ab – Lage, Maßstab oder Datei passt nicht' : share < 0.2 ? 'Abweichungen nur in einem begrenzten Bereich – vermutlich wurde das Layout nach dem Export der Referenz geändert' : 'Abweichungen über die Platine verteilt')
      + (u.g.unknown.length ? `; ${plural(u.g.unknown.length, 'Befehl', 'Befehle')} der Referenz nicht verstanden (${u.g.unknown[0]})` : '')
    out.push({ layer: u.role, refFile: u.ref.name, agreement, coreMm2: mm2, areaMm2: union, blobs: spots.length, box, note })
  }
  // Bohrungen: Manche Programme trennen nach Hülse, manche nach Pads und Vias, manche gar nicht – verglichen wird, was zusammengehört
  const drills = used.filter(u => /^Bohrungen/.test(u.role)), mixed = drills.some(u => u.role === 'Bohrungen'), spans = [...new Set(drills.map(u => u.role).filter(r => /Lage/.test(r)))]
  const groups: [string, string[], WantHole[]][] = mixed ? [['Bohrungen', drills.filter(u => !/Lage/.test(u.role)).map(u => u.role), [...wantedHoles(board, true), ...wantedHoles(board, false)]]]
    : [['Bohrungen durchkontaktiert', ['Bohrungen durchkontaktiert'], wantedHoles(board, true)], ['Bohrungen nicht durchkontaktiert', ['Bohrungen nicht durchkontaktiert'], wantedHoles(board, false)]]
  for (const s of spans) { const m = /(\d+) bis (\d+)/.exec(s)!; groups.push([s, [s], wantedHoles(board, true, { from: +m[1], to: +m[2] })]) }
  for (const [layer, roles, want] of groups) {
    const list = drills.filter(u => roles.includes(u.role)); if (!list.length) continue
    const read = list.map(u => readDrill(u.ref.text)), ref = read.flatMap(r => r.holes).map(h => ({ ...h, x: h.x + off.x, y: h.y + off.y, ...(h.slot ? { slot: { x: h.slot.x + off.x, y: h.slot.y + off.y } } : {}) })), strange = read.flatMap(r => r.unknown)
    // fremde Dateien runden gröber: Ort und Durchmesser auf 0,01 mm
    const near = (a: Vec2, p: Vec2) => Math.abs(a.x - p.x) < 0.011 && Math.abs(a.y - p.y) < 0.011
    const hit = (g: ReadHole, h: WantHole) => Math.abs(g.d - h.d) < 0.011 && (h.to && g.slot ? (near(g, h.at) && near(g.slot, h.to)) || (near(g, h.to) && near(g.slot, h.at)) : !h.to && !g.slot && near(g, h.at))
    const cells = new Map<string, ReadHole[]>(); for (const g of ref as ReadHole[]) for (const p of g.slot ? [g, g.slot] : [g]) { const k = Math.round(p.x) + ':' + Math.round(p.y), l = cells.get(k); if (l) l.push(g); else cells.set(k, [g]) }
    const found = new Set<ReadHole>(); let onlyMine = 0
    for (const h of want) { let g: ReadHole | undefined; for (let p = -1; p <= 1 && !g; p++) for (let q = -1; q <= 1 && !g; q++) g = cells.get(Math.round(h.at.x) + p + ':' + (Math.round(h.at.y) + q))?.find(x => !found.has(x) && hit(x, h)); if (g) found.add(g); else onlyMine++ }
    const onlyRef = ref.length - found.size, all = want.length + ref.length
    out.push({ layer, refFile: list.map(u => u.ref.name).join(', '), agreement: all ? 1 - (onlyMine + onlyRef) / all : 1, coreMm2: 0, areaMm2: 0, blobs: onlyMine + onlyRef,
      note: (onlyMine + onlyRef === 0 ? `alle ${want.length} Bohrungen identisch` : `${want.length} eigene, ${ref.length} in der Referenz; ${onlyMine} nur im Export, ${onlyRef} nur in der Referenz`) + (strange.length ? `; ${strange[0]} nicht verstanden` : '') })
  }
  return out
}
