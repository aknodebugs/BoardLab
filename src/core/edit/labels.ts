// Beschriftung bearbeiten wie in Altium/KiCad: Texte, Bezeichner der Bauteile und Logos anklicken, verschieben,
// drehen, Größe ändern, Seite wechseln (gespiegelt), sperren. Alles als reine Funktionen auf dem Board –
// jede Änderung ist ein Rückgängig-Schritt in der App.
import { maskGrowOf, type Board, type Graphic, type LogoItem, type Shape, type TextItem, type Vec2 } from '../model'
import { textLines } from '../export/strokeFont'
import { distToLoop, padOutline, pointInPoly } from '../geom'
import { logoGraphics, newText, SILK_MIN } from './finish'

/** Freier Text der Platine, Bezeichner eines Bauteils (Text t von Bauteil fp) oder Logo */
export type Label = { k: 'text'; i: number } | { k: 'ref'; fp: number; t: number } | { k: 'logo'; id: string }
export interface Box { minX: number; minY: number; maxX: number; maxY: number }

const r4 = (v: number) => Math.round(v * 1e4) / 1e4
export const sameLabel = (a: Label, b: Label) => a.k === b.k && (a.k === 'text' ? a.i === (b as typeof a).i : a.k === 'ref' ? a.fp === (b as typeof a).fp && a.t === (b as typeof a).t : a.id === (b as typeof a).id)
const flipL = (l: string) => l.startsWith('F.') ? 'B.' + l.slice(2) : l.startsWith('B.') ? 'F.' + l.slice(2) : l
const empty = (): Box => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity })
const grow = (b: Box, p: Vec2, m = 0) => { b.minX = Math.min(b.minX, p.x - m); b.minY = Math.min(b.minY, p.y - m); b.maxX = Math.max(b.maxX, p.x + m); b.maxY = Math.max(b.maxY, p.y + m) }
const okBox = (b: Box) => Number.isFinite(b.minX)
export const boxCenter = (b: Box): Vec2 => ({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 })

/** Text hinter einem Label (Text oder Bezeichner), sonst null */
export function labelText(b: Board, l: Label): TextItem | null {
  if (l.k === 'text') return b.texts[l.i] ?? null
  if (l.k === 'ref') return b.footprints[l.fp]?.texts[l.t] ?? null
  return null
}
export const logoParts = (b: Board, id: string) => b.graphics.filter(g => g.logo === id)
const shapePts = (s: Shape): Vec2[] => s.t === 'line' ? [s.a, s.b] : s.t === 'arc' ? [s.a, s.m, s.b] : s.t === 'circle' ? [{ x: s.c.x - s.r, y: s.c.y - s.r }, { x: s.c.x + s.r, y: s.c.y + s.r }] : s.pts
export function textBox(t: TextItem): Box {
  const bx = empty()
  for (const l of textLines(t)) for (const p of l.pts) grow(bx, p, l.w / 2)
  if (!okBox(bx)) grow(bx, t.at, t.size / 2)
  return bx
}
function graphicsBox(gs: Graphic[]): Box {
  const bx = empty()
  for (const g of gs) for (const p of shapePts(g.shape)) grow(bx, p, ('w' in g.shape ? g.shape.w : 0) / 2)
  return bx
}
export function labelBox(b: Board, l: Label): Box | null {
  if (l.k === 'logo') { const bx = graphicsBox(logoParts(b, l.id)); return okBox(bx) ? bx : null }
  const t = labelText(b, l); return t ? textBox(t) : null
}
export function labelLayer(b: Board, l: Label): string | null {
  if (l.k === 'logo') return logoParts(b, l.id)[0]?.layer ?? null
  return labelText(b, l)?.layer ?? null
}
export function labelLocked(b: Board, l: Label): boolean {
  return l.k === 'logo' ? !!b.logos?.[l.id]?.locked : !!labelText(b, l)?.locked
}
export function unionBox(b: Board, ls: Label[]): Box | null {
  const u = empty()
  for (const l of ls) { const x = labelBox(b, l); if (x) { grow(u, { x: x.minX, y: x.minY }); grow(u, { x: x.maxX, y: x.maxY }) } }
  return okBox(u) ? u : null
}

/** Bezeichner eines Bauteils sind Texte auf Druck- oder Kupferlagen, die den Bezeichner zeigen (nicht Fab/Courtyard). */
export const isRefText = (ref: string, t: TextItem) => !!ref && /SilkS|\.Cu$/.test(t.layer) && (t.text === ref || /REF\*\*|\$\{REFERENCE\}/.test(t.text))

// ---------- Ausblenden ----------
/**
 * Ausgeblendete Beschriftung liegt auf einer eigenen Lage, die niemand zeichnet: Druckdaten, 3D-Ansicht und Prüfungen suchen
 * ihre Texte nach dem Lagennamen und finden sie dort nicht. Lage, Größe und Drehung bleiben für das Einblenden erhalten.
 */
const OFF: Record<string, string> = { SilkS: 'Ausgeblendet', Cu: 'Ausgeblendet Kupfer', Mask: 'Ausgeblendet Lack' }
export const isOff = (layer: string) => /^[FB]\.Ausgeblendet\b/.test(layer)
const offL = (l: string) => /^[FB]\./.test(l) && OFF[l.slice(2)] ? l.slice(0, 2) + OFF[l.slice(2)] : l
/** Lage, auf der eine Beschriftung gedruckt wird, auch wenn sie gerade ausgeblendet ist */
export const onL = (l: string) => { const k = isOff(l) && Object.keys(OFF).find(k => OFF[k] === l.slice(2)); return k ? l.slice(0, 2) + k : l }
/** Bezeichner auch dann, wenn er ausgeblendet ist */
export const isRefLabel = (ref: string, t: TextItem) => isRefText(ref, isOff(t.layer) ? { ...t, layer: onL(t.layer) } : t)
export function hideLabels(b: Board, ls: Label[], off: boolean): Board {
  const to = off ? offL : onL, use = ls.filter(l => { const y = labelLayer(b, l); return !!y && to(y) !== y })
  const out = mapTexts(b, use, t => ({ ...t, layer: to(t.layer) }), true), ids = new Set(use.filter(l => l.k === 'logo').map(l => (l as { id: string }).id))
  return ids.size ? { ...out, graphics: out.graphics.map(g => g.logo && ids.has(g.logo) ? { ...g, layer: to(g.layer) } : g), edited: true } : out
}

/** Alle bearbeitbaren Beschriftungen ohne die ausgeblendeten; vis entscheidet, welche Lagen gerade sichtbar sind. */
export function allLabels(b: Board, see: (layer: string) => boolean = () => true): Label[] {
  const out: Label[] = [], vis = (l: string) => !isOff(l) && see(l)
  b.texts.forEach((t, i) => { if (vis(t.layer)) out.push({ k: 'text', i }) })
  b.footprints.forEach((f, fp) => f.texts.forEach((t, k) => { if (isRefText(f.ref, t) && vis(t.layer)) out.push({ k: 'ref', fp, t: k }) }))
  for (const id of Object.keys(b.logos ?? {})) { const l = logoParts(b, id)[0]?.layer; if (l && vis(l)) out.push({ k: 'logo', id }) }
  return out
}

/** Beschriftung unter dem Punkt (bei Überlappung die kleinste). */
export function labelAt(b: Board, p: Vec2, tol: number, vis?: (layer: string) => boolean): Label | null {
  let best: Label | null = null, area = Infinity
  for (const l of allLabels(b, vis)) {
    const x = labelBox(b, l); if (!x) continue
    if (p.x < x.minX - tol || p.x > x.maxX + tol || p.y < x.minY - tol || p.y > x.maxY + tol) continue
    const a = (x.maxX - x.minX) * (x.maxY - x.minY)
    if (a < area) { area = a; best = l }
  }
  return best
}
export function labelsInRect(b: Board, p: Vec2, q: Vec2, vis?: (layer: string) => boolean): Label[] {
  const x0 = Math.min(p.x, q.x), x1 = Math.max(p.x, q.x), y0 = Math.min(p.y, q.y), y1 = Math.max(p.y, q.y)
  return allLabels(b, vis).filter(l => { const x = labelBox(b, l); return !!x && x.minX >= x0 && x.maxX <= x1 && x.minY >= y0 && x.maxY <= y1 })
}

// ---------- Änderungen ----------
const tf = (s: Shape, f: (p: Vec2) => Vec2, wf = 1): Shape => s.t === 'line' ? { ...s, a: f(s.a), b: f(s.b), w: s.w * wf } : s.t === 'arc' ? { ...s, a: f(s.a), m: f(s.m), b: f(s.b), w: s.w * wf } : s.t === 'circle' ? { ...s, c: f(s.c), r: s.r * wf, w: s.w * wf } : { ...s, pts: s.pts.map(f), w: s.w * wf }
const rotP = (p: Vec2, c: Vec2, deg: number): Vec2 => {
  // y zeigt nach unten: positive Winkel drehen gegen den Uhrzeigersinn wie bei Texten und Bauteilen
  const a = -deg * Math.PI / 180, dx = p.x - c.x, dy = p.y - c.y
  return { x: r4(c.x + dx * Math.cos(a) - dy * Math.sin(a)), y: r4(c.y + dx * Math.sin(a) + dy * Math.cos(a)) }
}
const normDeg = (d: number) => r4(((d % 360) + 360) % 360)

/** Logo aus der Quelle neu berechnen: Mitte, Breite, Drehung und Lage */
function drawLogo(rec: LogoItem, id: string, layer: string, at: Vec2): Graphic[] {
  const g = logoGraphics(rec.src, rec.width, layer, at).graphics
  return g.map(x => ({ ...x, logo: id, shape: rec.rot ? tf(x.shape, p => rotP(p, at, rec.rot)) : x.shape }))
}
function setLogo(b: Board, id: string, rec: LogoItem, layer: string, at: Vec2): Board {
  const gs = drawLogo(rec, id, layer, at), first = b.graphics.findIndex(g => g.logo === id)
  const rest = b.graphics.filter(g => g.logo !== id)
  const at0 = first < 0 ? rest.length : b.graphics.slice(0, first).filter(g => g.logo !== id).length
  return { ...b, graphics: [...rest.slice(0, at0), ...gs, ...rest.slice(at0)], logos: { ...b.logos, [id]: rec }, edited: true }
}

/** Neues Logo einfügen (Mitte = at); gibt die Kennung zurück */
export function addLogo(b: Board, src: string, name: string, width: number, layer: string, at: Vec2, rot = 0): { board: Board; id: string; width: number; height: number } {
  let n = 1; while (b.logos?.[`logo${n}`]) n++
  const id = `logo${n}`, rec: LogoItem = { src, name, width, rot }
  const g = logoGraphics(src, width, layer, at)
  const board = setLogo({ ...b, logos: { ...b.logos, [id]: rec } }, id, rec, layer, at)
  return { board, id, width: g.width, height: g.height }
}

/** Texte (frei und Bezeichner) über eine Funktion ändern; gesperrte bleiben, außer force */
function mapTexts(b: Board, ls: Label[], fn: (t: TextItem) => TextItem, force = false): Board {
  const free = new Set(ls.filter(l => l.k === 'text').map(l => (l as { i: number }).i))
  const refs = new Map<number, Set<number>>()
  for (const l of ls) if (l.k === 'ref') { const s = refs.get(l.fp) ?? new Set(); s.add(l.t); refs.set(l.fp, s) }
  if (!free.size && !refs.size) return b
  const app = (t: TextItem) => t.locked && !force ? t : fn(t)
  return {
    ...b, edited: true,
    texts: free.size ? b.texts.map((t, i) => free.has(i) ? app(t) : t) : b.texts,
    footprints: refs.size ? b.footprints.map((f, i) => refs.has(i) ? { ...f, texts: f.texts.map((t, k) => refs.get(i)!.has(k) ? app(t) : t) } : f) : b.footprints
  }
}
function mapLogos(b: Board, ls: Label[], fn: (rec: LogoItem, layer: string, at: Vec2) => { rec: LogoItem; layer: string; at: Vec2 }, force = false): Board {
  let out = b
  for (const l of ls) {
    if (l.k !== 'logo') continue
    const rec = out.logos?.[l.id], layer = labelLayer(out, l), bx = labelBox(out, l)
    if (!rec || !layer || !bx || (rec.locked && !force)) continue
    const r = fn(rec, layer, boxCenter(bx))
    out = setLogo(out, l.id, r.rec, r.layer, r.at)
  }
  return out
}

export function moveLabels(b: Board, ls: Label[], d: Vec2): Board {
  if (!d.x && !d.y) return b
  const mv = (p: Vec2) => ({ x: r4(p.x + d.x), y: r4(p.y + d.y) })
  let out = mapTexts(b, ls, t => ({ ...t, at: mv(t.at) }))
  // Logos nur verschieben, nicht neu berechnen (schneller und exakt)
  const ids = new Set(ls.filter(l => l.k === 'logo' && !b.logos?.[l.id]?.locked).map(l => (l as { id: string }).id))
  if (ids.size) out = { ...out, graphics: out.graphics.map(g => g.logo && ids.has(g.logo) ? { ...g, shape: tf(g.shape, mv) } : g), edited: true }
  return out
}
/** Drehen um die eigene Mitte (Texte um ihren Ankerpunkt, Logos um die Mitte) */
export function rotateLabels(b: Board, ls: Label[], deg: number): Board {
  const out = mapTexts(b, ls, t => ({ ...t, rot: normDeg(t.rot + deg) }))
  return mapLogos(out, ls, (rec, layer, at) => ({ rec: { ...rec, rot: normDeg(rec.rot + deg) }, layer, at }))
}
export function setLabelRotation(b: Board, ls: Label[], deg: number): Board {
  const out = mapTexts(b, ls, t => ({ ...t, rot: normDeg(deg) }))
  return mapLogos(out, ls, (rec, layer, at) => ({ rec: { ...rec, rot: normDeg(deg) }, layer, at }))
}
/** Größe mit Faktor ändern: Texthöhe und Strichstärke (nicht unter das Fertigungsminimum), Logobreite */
export function scaleLabels(b: Board, ls: Label[], f: number): Board {
  if (!(f > 0) || Math.abs(f - 1) < 1e-6) return b
  const out = mapTexts(b, ls, t => { const size = Math.max(0.3, r4(t.size * f)); return { ...t, size, thickness: Math.max(SILK_MIN.width, r4(t.thickness * size / t.size)) } })
  return mapLogos(out, ls, (rec, layer, at) => ({ rec: { ...rec, width: Math.max(1, r4(rec.width * f)) }, layer, at }))
}
/** Seite wechseln: oben ↔ unten, gespiegelt, damit es von der jeweiligen Seite lesbar bleibt */
export function flipLabels(b: Board, ls: Label[]): Board {
  // Gespiegelte Schrift läuft vom Ankerpunkt aus andersherum: links- und rechtsbündig tauschen, damit der Text an seiner Stelle bleibt
  const swap = { left: 'right', right: 'left', center: 'center' } as const
  const out = mapTexts(b, ls, t => { const layer = flipL(t.layer), mirror = layer.startsWith('B.'); return { ...t, layer, mirror, ...(t.justify && mirror !== !!t.mirror ? { justify: swap[t.justify] } : {}) } })
  return mapLogos(out, ls, (rec, layer, at) => ({ rec, layer: flipL(layer), at }))
}
export function setLabelSide(b: Board, ls: Label[], side: 'top' | 'bottom'): Board {
  const want = side === 'top' ? 'F.' : 'B.'
  return flipLabels(b, ls.filter(l => { const ly = labelLayer(b, l); return ly && !ly.startsWith(want) }))
}
/** Lagenart: Bestückungsdruck, Kupfer (außen) oder Lötstopp freigestellt – Seite bleibt */
export function setLabelKind(b: Board, ls: Label[], kind: 'SilkS' | 'Cu' | 'Mask'): Board {
  const to = (l: string) => (l.startsWith('B.') ? 'B.' : 'F.') + kind
  const out = mapTexts(b, ls, t => ({ ...t, layer: to(t.layer) }))
  return mapLogos(out, ls, (rec, layer, at) => ({ rec, layer: to(layer), at }))
}
export function setTextProps(b: Board, ls: Label[], p: Partial<Pick<TextItem, 'text' | 'size' | 'thickness' | 'justify'>>): Board {
  return mapTexts(b, ls, t => {
    const size = p.size ?? t.size
    return { ...t, ...p, size, thickness: p.thickness ?? (p.size ? Math.max(SILK_MIN.width, r4(t.thickness * size / t.size)) : t.thickness) }
  }, true)
}
export function setLogoWidth(b: Board, ls: Label[], width: number): Board {
  return mapLogos(b, ls, (rec, layer, at) => ({ rec: { ...rec, width: Math.max(1, width) }, layer, at }), true)
}
export function setLabelLock(b: Board, ls: Label[], locked: boolean): Board {
  let out = mapTexts(b, ls, t => ({ ...t, locked: locked || undefined }), true)
  const ids = ls.filter(l => l.k === 'logo').map(l => (l as { id: string }).id).filter(id => out.logos?.[id])
  if (ids.length) out = { ...out, logos: Object.fromEntries(Object.entries(out.logos!).map(([k, v]) => [k, ids.includes(k) ? { ...v, locked: locked || undefined } : v])), edited: true }
  return out
}
/** Löschen (Gesperrtes bleibt). Bezeichner werden aus dem Bauteil entfernt – im Druck fehlen sie dann. */
export function removeLabels(b: Board, ls: Label[]): Board {
  const free = new Set(ls.filter(l => l.k === 'text' && !b.texts[l.i]?.locked).map(l => (l as { i: number }).i))
  const refs = new Map<number, Set<number>>()
  for (const l of ls) if (l.k === 'ref' && !b.footprints[l.fp]?.texts[l.t]?.locked) { const s = refs.get(l.fp) ?? new Set(); s.add(l.t); refs.set(l.fp, s) }
  const ids = new Set(ls.filter(l => l.k === 'logo' && !b.logos?.[l.id]?.locked).map(l => (l as { id: string }).id))
  if (!free.size && !refs.size && !ids.size) return b
  const logos = ids.size ? Object.fromEntries(Object.entries(b.logos ?? {}).filter(([k]) => !ids.has(k))) : b.logos
  return {
    ...b, edited: true, logos,
    texts: b.texts.filter((t, i) => !free.has(i)),
    footprints: refs.size ? b.footprints.map((f, i) => refs.has(i) ? { ...f, texts: f.texts.filter((_, k) => !refs.get(i)!.has(k)) } : f) : b.footprints,
    graphics: ids.size ? b.graphics.filter(g => !(g.logo && ids.has(g.logo))) : b.graphics
  }
}

// ---------- Bezeichner ordnen ----------
const overlap = (a: Box, c: Box) => a.minX < c.maxX && a.maxX > c.minX && a.minY < c.maxY && a.maxY > c.minY
/** Fläche einer Seite, die frei bleiben soll, z. B. der Körper eines Bauteils (fp = Platz in board.footprints) */
export interface SideBox extends Box { side: 'top' | 'bottom'; fp: number }
export interface ArrangeResult { board: Board; moved: number; stuck: string[]; /** gesperrt und deshalb nicht angefasst */ locked: number }

/**
 * Bezeichner neben ihr Bauteil setzen: über, unter, links oder rechts davon – dort, wo sie keine Pads, keine anderen
 * Beschriftungen, keinen Bauteilkörper (bodies) und nicht die Platinenkante treffen. Lesbar (0°, notfalls 90°, von unten
 * gespiegelt). Gesperrte und ausgeblendete bleiben.
 */
export function arrangeRefs(b: Board, only?: number[], bodies: SideBox[] = []): ArrangeResult {
  // Wer keinen freien Platz findet, bleibt stehen. Damit ihn die anderen nicht zudecken, wird mit ihm als Hindernis neu geordnet
  const stay = new Set<number>()
  for (let n = 0; ; n++) {
    const r = arrangeOnce(b, only && new Set(only), bodies, stay), more = r.stuck.filter(i => !stay.has(i))
    more.forEach(i => stay.add(i))
    if (!more.length || n >= 3) return { ...r, stuck: [...stay].sort((x, y) => x - y).map(i => b.footprints[i].ref) }
  }
}
function arrangeOnce(b: Board, pick: Set<number> | undefined, bodies: SideBox[], stay: Set<number>): Omit<ArrangeResult, 'stuck'> & { stuck: number[] } {
  const sideOf = (l: string): SideBox['side'] => l.startsWith('B.') ? 'bottom' : 'top'
  const near: Record<SideBox['side'], Box[]> = { top: [], bottom: [] }, taken: Record<SideBox['side'], Box[]> = { top: [], bottom: [] }
  // Ein Pad stört nur auf den Seiten, auf denen es Kupfer oder eine Öffnung im Lack hat
  for (const f of b.footprints) for (const p of f.pads) {
    const bx = empty(), g = 0.15 + Math.max(0, maskGrowOf(p, b.maskExpansion ?? 0.05)); for (const q of padOutline(p)) grow(bx, q, g) // 0,15 mm zur Öffnung im Lack, wie die Regelprüfung
    if (!okBox(bx)) continue
    const on = (s: 'F' | 'B') => p.layers.some(l => l === `${s}.Cu` || l === `${s}.Mask`), top = on('F'), bot = on('B')
    if (top || !bot) near.top.push(bx)
    if (bot || !top) near.bottom.push(bx)
  }
  for (const v of b.vias) { const r = v.d / 2 + 0.15, bx = { minX: v.at.x - r, minY: v.at.y - r, maxX: v.at.x + r, maxY: v.at.y + r }; if (v.tentTop === false) near.top.push(bx); if (v.tentBottom === false) near.bottom.push(bx) }
  const body: Record<SideBox['side'], SideBox[]> = { top: bodies.filter(x => x.side === 'top'), bottom: bodies.filter(x => x.side === 'bottom') }, own = new Map(bodies.map(x => [x.fp, x]))
  const block = (t: TextItem) => { if (!isOff(t.layer)) taken[sideOf(t.layer)].push(textBox(t)) }
  b.texts.forEach(block)
  for (const id of Object.keys(b.logos ?? {})) { const x = labelBox(b, { k: 'logo', id }), l = labelLayer(b, { k: 'logo', id }); if (x && l && !isOff(l)) taken[sideOf(l)].push(x) }
  const loops = b.outline.filter(l => l.length > 2), edge = b.bbox
  const inside = (x: Box) => {
    if (x.minX < edge.minX + 0.2 || x.maxX > edge.maxX - 0.2 || x.minY < edge.minY + 0.2 || x.maxY > edge.maxY - 0.2) return false
    const pts = [{ x: x.minX, y: x.minY }, { x: x.maxX, y: x.minY }, { x: x.maxX, y: x.maxY }, { x: x.minX, y: x.maxY }, boxCenter(x)]
    return pts.every(p => loops.every((l, i) => pointInPoly(p.x, p.y, l) === (i === 0) && (i === 0 && loops[0].length <= 4 || distToLoop(p, l) > 0.2)))
  }
  let moved = 0, locked = 0
  const stuck: number[] = []
  const fps = b.footprints.map(f => ({ ...f, texts: [...f.texts] }))
  // Bezeichner, die nicht neu gesetzt werden, blockieren ihren Platz; ebenso Werte und Pinnamen
  b.footprints.forEach((f, i) => {
    const k = refIndex(f)
    f.texts.forEach((t, j) => { if (/SilkS$/.test(t.layer) && (j !== k || (pick && !pick.has(i)) || stay.has(i) || t.locked)) block(t) })
  })
  for (let i = 0; i < b.footprints.length; i++) {
    if (pick && !pick.has(i)) continue
    const f = fps[i], k = refIndex(f)
    if (k < 0) continue
    const t0 = f.texts[k]
    if (t0.locked) { locked++; continue }
    if (stay.has(i)) continue
    // Körper des Bauteils: Pads und Druckgrafik
    const part = empty(), side = sideOf(t0.layer), mine = own.get(i)
    for (const p of f.pads) for (const q of padOutline(p)) grow(part, q)
    for (const g of f.graphics) if (/SilkS|CrtYd|Fab/.test(g.layer)) for (const q of shapePts(g.shape)) grow(part, q)
    if (mine) { grow(part, { x: mine.minX, y: mine.minY }); grow(part, { x: mine.maxX, y: mine.maxY }) }
    if (!okBox(part)) grow(part, f.at, 0.5)
    const base: TextItem = { ...t0, rot: 0, justify: 'center', vAlign: 'middle', mirror: t0.layer.startsWith('B.') }
    const cx = (part.minX + part.maxX) / 2, cy = (part.minY + part.maxY) / 2
    const reach = Math.hypot(...(() => { const h = textBox({ ...base, at: { x: 0, y: 0 } }); return [h.maxX - h.minX, h.maxY - h.minY] as const })()) + 2.5
    const zone: Box = { minX: part.minX - reach, minY: part.minY - reach, maxX: part.maxX + reach, maxY: part.maxY + reach }
    const walls = [...near[side], ...body[side], ...taken[side]].filter(x => overlap(x, zone))
    const free = (t: TextItem): TextItem | null => { const bx = textBox(t); return inside(bx) && !walls.some(p => overlap(p, bx)) ? t : null }
    let placed: TextItem | null = null
    // erst dicht am Bauteil und waagerecht, dann entlang der Kanten, dann senkrecht, zuletzt mit mehr Abstand
    search: for (const m of [0.3, 1]) for (const rot of [0, 90]) {
      const h = textBox({ ...base, rot, at: { x: 0, y: 0 } }), hw = (h.maxX - h.minX) / 2, hh = (h.maxY - h.minY) / 2, o = boxCenter(h)
      const up = part.minY - m - hh, dn = part.maxY + m + hh, le = part.minX - m - hw, ri = part.maxX + m + hw, X = (part.maxX - part.minX) / 2, Y = (part.maxY - part.minY) / 2
      const cands: [number, number][] = [[cx, up], [cx, dn], [le, cy], [ri, cy]]
      for (const s of [0.5, -0.5, 1, -1]) cands.push([cx + s * X, up], [cx + s * X, dn], [le, cy + s * Y], [ri, cy + s * Y])
      cands.push([le, up], [ri, up], [le, dn], [ri, dn])
      for (const [x, y] of cands) if ((placed = free({ ...base, rot, at: { x: r4(x - o.x), y: r4(y - o.y) } }))) break search
    }
    if (!placed) { stuck.push(i); taken[side].push(textBox(t0)); continue }
    taken[side].push(textBox(placed))
    if (Math.hypot(placed.at.x - t0.at.x, placed.at.y - t0.at.y) < 1e-3 && placed.rot === t0.rot && placed.justify === t0.justify && placed.vAlign === t0.vAlign) continue
    f.texts[k] = placed; moved++
  }
  return { board: moved ? { ...b, footprints: fps, edited: true } : b, moved, stuck, locked }
}
/** gedruckter Bezeichner eines Bauteils: Platz in f.texts, −1 = keiner */
const refIndex = (f: { ref: string; texts: TextItem[] }) => f.texts.findIndex(t => isRefText(f.ref, t) && /SilkS/.test(t.layer))

/** Bezeichner eines Bauteils drucken, das noch keinen auf dem Bestückungsdruck hat: übliche Größe der anderen, an freier Stelle daneben */
export function printRef(b: Board, fp: number, bodies: SideBox[] = []): { board: Board; stuck: boolean } {
  const f = b.footprints[fp]
  if (!f?.ref || refIndex(f) >= 0) return { board: b, stuck: false }
  const off = f.texts.findIndex(t => isOff(t.layer) && isRefLabel(f.ref, t))
  if (off >= 0) return { board: hideLabels(b, [{ k: 'ref', fp, t: off }], false), stuck: false }
  const all = b.footprints.flatMap(g => { const k = refIndex(g); return k < 0 ? [] : [g.texts[k]] }).sort((a, c) => a.size - c.size), like = all[all.length >> 1]
  const t = newText(f.ref, f.at, like?.size ?? 1, f.side === 'bottom' ? 'B.SilkS' : 'F.SilkS')
  const next: Board = { ...b, edited: true, footprints: b.footprints.map((g, i) => i === fp ? { ...g, texts: [...g.texts, { ...t, thickness: like?.thickness ?? t.thickness, ...(like?.wscale ? { wscale: like.wscale } : {}) }] } : g) }
  const r = arrangeRefs(next, [fp], bodies)
  return { board: r.board, stuck: r.stuck.length > 0 }
}
