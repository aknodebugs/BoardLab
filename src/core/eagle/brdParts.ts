// EAGLE/Fusion: Bauformen (<package>) und ihre Bauteile auf der Platine. Die Bauform wird einmal gelesen, je Bauteil
// entstehen daraus Pads, Zeichnung und Texte.
// Besonderheiten der Datei: Kupfer, das die Bibliothek an ein Pad zeichnet, gehört zu diesem Pad (freie Pad-Formen);
// Langlöcher stehen nicht am Pad, sondern als Fräslinie auf Lage 46; je Lage kann der Restring anders sein.
import type { Cutout, Footprint, Pad, Shape, TextItem, Vec2 } from '../model'
import { add, chainLoops, circlePoints, customPad, distToLoop, innerPoint, keyhole, offsetLoops, padOutline, pointInPoly, polyArea, rotate, shapeAreas, uniteAreas } from '../geom'
import { segSeg } from '../edit/copper'
import { usableShape } from '../import/usable'
import { cuRank, DRAWN, flipId, hatchLines, LAYER, layerId, local, mapShape, norm, num, primOf, rotOf, SYMBOLS, world, yes, type Place, type Prim, type Rot } from './brdFile'
import { fillText, joinRot, placeText } from './brdText'
import type { BrdRules } from './brdRules'
import { all, pick, type XmlNode } from './xml'

export interface RawPad { kind: 'pad' | 'smd' | 'hole'; name: string; at: Vec2; rot: number; drill: number; dia: number; shape: string; dx: number; dy: number; id: string; roundness: number; stop: boolean; cream: boolean; thermals: boolean; first: boolean }
export interface Pkg { name: string; descr: string; pads: RawPad[]; prims: Prim[]; texts: XmlNode[]; slots: Slot[]; /** Fräslinien ohne Breite, die keine geschlossene Kontur bilden */ openMill: number }

/** Was der Leser unterwegs zählt, für die Hinweise am Ende, und was er dafür über die Lagen wissen muss */
export interface Notes {
  /** Zeichenelemente, die BoardLab nicht kennt */
  unknown: Map<string, number>
  /** nicht übernommene Zeichnungen und übernommene Bilder je Lage */
  otherLayer: Map<string, number>; pictures: Map<string, number>
  layerName: Map<string, string>
  /** Die Lagen mit den Bezeichnern (25/26) sind in der Datei ausgeblendet */
  hideNames: boolean
}
export const count = (m: Map<string, number>, k: string, n = 1) => m.set(k, (m.get(k) ?? 0) + n)

const areaOf = (l: Vec2[]) => Math.abs(polyArea(l))

// ---------- Fräsungen (Lage 46) ----------

/** Fräsung als Fläche mit Mitte, Richtung und Maßen; round = Langloch oder Kreis, sonst eine andere Form */
export interface Slot { poly: Vec2[]; c: Vec2; dir: Vec2; l: number; w: number; round: boolean }
/** schmaler ist eine Fräslinie nur die gezeichnete Kontur, kein Werkzeugweg */
const TOOL_MIN = 0.35
const slotOf = (poly: Vec2[]): Slot => {
  // kleinstes umschließendes Rechteck: Eine seiner Seiten liegt an einer Kante des Vielecks
  let best: { l: number; w: number; c: Vec2; dir: Vec2 } | undefined
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length], n = Math.hypot(b.x - a.x, b.y - a.y); if (n < 1e-4) return
    const u = { x: (b.x - a.x) / n, y: (b.y - a.y) / n }, s = poly.map(p => p.x * u.x + p.y * u.y), t = poly.map(p => p.y * u.x - p.x * u.y)
    const s0 = Math.min(...s), s1 = Math.max(...s), t0 = Math.min(...t), t1 = Math.max(...t), l = s1 - s0, w = t1 - t0
    if (best && l * w > best.l * best.w - 1e-6) return
    const cs = (s0 + s1) / 2, ct = (t0 + t1) / 2, c = { x: cs * u.x - ct * u.y, y: cs * u.y + ct * u.x }
    best = l >= w ? { l, w, c, dir: u } : { l: w, w: l, c, dir: { x: -u.y, y: u.x } }
  })
  const r = best ?? { l: 0, w: 0, c: poly[0], dir: { x: 1, y: 0 } }, A = areaOf(poly), full = r.w * (r.l - r.w) + Math.PI * r.w * r.w / 4
  return { ...r, poly, round: Math.abs(A - full) < 0.04 * full }
}
/** Fräskonturen und Fräslinien → Flächen. Breite Striche sind der Weg des Werkzeugs, dünne geschlossene Züge der Rand. */
export function slotsOf(prims: Prim[]): { slots: Slot[]; open: number } {
  const slots: Slot[] = []
  let open = 0
  // Eine Zahl weit neben jeder Platine ergäbe Vielecke mit Hunderttausenden Ecken: zählt als Kontur ohne Fläche
  const n = prims.length; prims = prims.filter(p => usableShape(p.shape)); open += n - prims.length
  const wires = prims.map(p => p.shape).filter(s => s.t === 'line' || s.t === 'arc')
  for (const p of prims) if (p.shape.t === 'poly' || p.shape.t === 'circle') {
    const s = p.shape, w = s.w >= TOOL_MIN ? s.w : 0, l = s.t === 'circle' ? circlePoints(s.c, s.r + w / 2) : w ? offsetLoops([s.pts], w / 2)[0] ?? s.pts : s.pts
    if (l.length > 2 && areaOf(l) > 1e-3) slots.push(slotOf(l))
  }
  // Striche, die aneinanderhängen, gehören zusammen
  const ends = (s: Shape) => s.t === 'line' || s.t === 'arc' ? [s.a, s.b] : [], left = new Set(wires)
  for (const first of wires) {
    if (!left.delete(first)) continue
    const group = [first]
    for (let i = 0; i < group.length; i++) for (const o of left) if (ends(group[i]).some(p => ends(o).some(q => Math.hypot(p.x - q.x, p.y - q.y) < 0.02))) { left.delete(o); group.push(o) }
    const loops = group.length > 1 ? chainLoops(group, 0.02) : [], w = Math.max(...group.map(s => s.w))
    if (loops.length) for (const l of loops) { const g = w >= TOOL_MIN ? offsetLoops([l], w / 2)[0] ?? l : l; if (areaOf(g) > 1e-3) slots.push(slotOf(g)) }
    else for (const s of group) if (s.w >= TOOL_MIN) slots.push(...shapeAreas(s).map(slotOf)); else open++
  }
  return { slots, open }
}
const moveSlot = (s: Slot, f: (p: Vec2) => Vec2): Slot => { const c = f(s.c), d = f({ x: s.c.x + s.dir.x, y: s.c.y + s.dir.y }); return { ...s, poly: s.poly.map(f), c, dir: { x: d.x - c.x, y: d.y - c.y } } }
/** Fräsung als Bohrung ohne Kupfer: so breit fertigt sie jeder mit einem Werkzeug */
const MILL_MAX = 6.3
export const isSlotHole = (s: Slot) => s.round && s.w <= MILL_MAX && s.w >= 0.3

// ---------- Bauform lesen ----------

export function readPackage(p: XmlNode, notes: Notes): Pkg {
  const pads: RawPad[] = [], prims: Prim[] = [], texts: XmlNode[] = []
  for (const n of p.kids) {
    const at = { x: num(n.a.x), y: num(n.a.y) }
    if (n.tag === 'pad' || n.tag === 'smd' || n.tag === 'hole') pads.push({
      kind: n.tag, name: n.a.name ?? '', at, rot: rotOf(n.a.rot).a, drill: num(n.a.drill), dia: num(n.a.diameter), shape: n.a.shape ?? 'round', dx: num(n.a.dx), dy: num(n.a.dy), id: layerId(n.a.layer ?? '1'),
      roundness: num(n.a.roundness), stop: yes(n.a.stop, true), cream: yes(n.a.cream, true), thermals: yes(n.a.thermals, true), first: yes(n.a.first, false)
    })
    else if (n.tag === 'text') texts.push(n)
    else if (DRAWN.test(n.tag)) { const q = primOf(n); if (q) prims.push(q); else if (n.tag !== 'polygon' && n.tag.startsWith('poly')) count(notes.unknown, n.tag) }
    else if (n.a.layer !== undefined && n.tag !== 'dimension' && n.tag !== 'frame') count(notes.unknown, n.tag)
  }
  const mill = slotsOf(prims.filter(q => q.id === '46'))
  return { name: p.a.name ?? '', descr: (pick(p, 'description')?.text ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200), pads, prims: prims.filter(q => q.id !== '46'), texts, slots: mill.slots, openMill: mill.open }
}

// ---------- Pads ----------

/** Form im Pad-System (x entlang des Pads, y nach unten); shift = Mitte des Kupfers neben der Bohrung */
interface Form { shape: Pad['shape']; size: Vec2; rratio: number; poly?: Vec2[]; shift: Vec2 }
const O: Vec2 = { x: 0, y: 0 }
const disc = (d: number): Form => ({ shape: 'circle', size: { x: d, y: d }, rratio: 0, shift: O })
const custom = (poly: Vec2[]): Form => ({ ...customPad(poly), rratio: 0, shift: O })
const outlineOf = (f: Form): Vec2[] => padOutline({ at: f.shift, rot: 0, shape: f.shape, size: f.size, rratio: f.rratio, poly: f.poly })
const near = (a: number, b: number) => Math.abs(a - b) < 1e-4
/** Liegt der Kantenzug ganz in der Form (auf 2 µm)? */
const holds = (f: Form, l: Vec2[]) => { const o = outlineOf(f); return l.every(p => pointInPoly(p.x, p.y, o) || distToLoop(p, o) < 0.002) }
const same = (a: Form, b: Form) => a.poly || b.poly
  // eigene Formen: dieselbe Fläche, egal bei welcher Ecke der Kantenzug beginnt
  ? !!a.poly && !!b.poly && Math.abs(areaOf(a.poly) - areaOf(b.poly)) < 1e-3 && holds(a, outlineOf(b)) && holds(b, outlineOf(a))
  : a.shape === b.shape && near(a.size.x, b.size.x) && near(a.size.y, b.size.y) && near(a.rratio, b.rratio) && near(a.shift.x, b.shift.x) && near(a.shift.y, b.shift.y)
const turnForm = (f: Form, deg: number): Form => ({ ...custom(outlineOf(f).map(p => rotate(p, deg))) })

function padForm(kind: string, d: number, r: BrdRules): Form {
  if (kind === 'square') return { shape: 'rect', size: { x: d, y: d }, rratio: 0, shift: O }
  // regelmäßiges Achteck mit der Breite d
  if (kind === 'octagon') { const h = d / 2, k = h * Math.tan(Math.PI / 8); return custom([{ x: -k, y: -h }, { x: k, y: -h }, { x: h, y: -k }, { x: h, y: k }, { x: k, y: h }, { x: -k, y: h }, { x: -h, y: k }, { x: -h, y: -k }]) }
  if (kind === 'long' || kind === 'offset') { const l = d * r.elongation(kind === 'offset'); return near(l, d) ? disc(d) : { shape: 'oval', size: { x: l, y: d }, rratio: 0, shift: kind === 'offset' ? { x: (l - d) / 2, y: 0 } : O } }
  return disc(d)
}
function smdForm(p: RawPad, r: BrdRules): Form {
  const s = Math.min(p.dx, p.dy), rad = r.smdRadius(p.roundness, s), size = { x: p.dx, y: p.dy }
  if (rad < 1e-4) return { shape: 'rect', size, rratio: 0, shift: O }
  if (rad > s / 2 - 1e-4) return { shape: near(p.dx, p.dy) ? 'circle' : 'oval', size, rratio: 0, shift: O }
  return { shape: 'roundrect', size, rratio: rad / s, shift: O }
}

/** Berühren oder überdecken sich zwei Vielecke? */
export function meets(a: Vec2[], b: Vec2[]): boolean {
  const box = (l: Vec2[]) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of l) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y) } return [x0, y0, x1, y1] }
  const A = box(a), B = box(b), E = 1e-3
  if (A[0] > B[2] + E || B[0] > A[2] + E || A[1] > B[3] + E || B[1] > A[3] + E) return false
  if (a.some(p => pointInPoly(p.x, p.y, b)) || b.some(p => pointInPoly(p.x, p.y, a))) return true
  return a.some((p, i) => b.some((q, k) => segSeg(p, a[(i + 1) % a.length], q, b[(k + 1) % b.length]).d < E))
}

// ---------- Bauteil ----------

export interface PartInput {
  ref: string; value: string; lib: string; place: Place; rot: Rot; pkg: Pkg; el: XmlNode
  /** Netz je Pad-Name */
  net: (pad: string) => number
  /** Fräsungen der Platine, die in einem Pad dieses Bauteils liegen können (Platinenkoordinaten) */
  mill: Slot[]
}
export interface PartOutput {
  f: Footprint
  cutouts: Cutout[]; edge: Shape[]
  /** Fräsungen der Bauform, die keine Bohrung sind (Ausschnitte), und die verbrauchten der Platine */
  holes: Vec2[][]; used: Slot[]
}
export interface PartCtx {
  rules: BrdRules
  /** Kupferlage der Datei → Lage der Platine */
  cu: Map<string, string>
  down: boolean
  attr: (name: string) => string | undefined
  notes: Notes
}

/** Sperrfläche einer Lage 39–43: welche Lage sie trifft und was dort verboten ist */
export function restrictOf(q: { id: string; only?: string[] }, cu: Map<string, string>): Omit<Cutout, 'poly'>[] {
  if (q.id === '41') return [{ layer: 'F.Cu', bans: ['track', 'pour'] }]
  if (q.id === '42') return [{ layer: 'B.Cu', bans: ['track', 'pour'] }]
  if (q.id === '43') return [{ layer: '*', bans: ['via'] }]
  if (q.id === 'restrict') { const on = (q.only ?? []).map(id => cu.get(id)).filter((l): l is string => !!l); return (on.length ? on : ['*']).map(layer => ({ layer, bans: ['track', 'pour'] })) }
  return []
}
/** Zeichenobjekt als Form(en) in Zielkoordinaten: Gitter werden zu Strichen */
export const drawn = (q: Prim, f: (p: Vec2) => Vec2): Shape[] => { const s = mapShape(q.shape, f); return q.hatch && s.t === 'poly' ? hatchLines(s.pts, q.hatch, s.w) : [s] }
/** Fläche samt Strichbreite; Striche ohne Breite haben keine */
export const covered = (q: Prim, f: (p: Vec2) => Vec2): Vec2[][] => { const s = mapShape(q.shape, f); return (s.t === 'line' || s.t === 'arc') && !(s.w > 0) ? [] : shapeAreas(s) }
/** Eigene Lagen, die ihrem Namen nach Bestückungsdruck sind („_tsilk", „silk_bottom"): 1 = oben, 2 = unten */
const SILK_NAME = /^_?(?:(t|top)|(?:b|bot|bottom))[_ ]?silk|silk(?:screen)?[_ ]?(?:(t|top)|(?:b|bot|bottom))$/i
/**
 * Name der Zeichenlage; '' = gibt es auf der Platine nicht. back: Seite des Bauteils, zu dem die Zeichnung gehört.
 * Bilder, die EAGLE einliest, liegen auf Lagen wie „200bmp". Als Bauteil auf die Platine gesetzt sind sie Druck (Logo,
 * Beschriftung) auf dessen Seite.
 */
export function drawLayer(id: string, notes: Notes, back?: boolean): string {
  if (notes.hideNames && (id === '25' || id === '26')) return id === '25' ? 'F.Fab' : 'B.Fab'
  const l = LAYER[id]; if (l) return l
  const own = notes.layerName.get(id) ?? '', silk = SILK_NAME.exec(own)
  if (silk || (/^\d+bmp$/i.test(own) && back !== undefined)) { count(notes.pictures, id); return (silk ? !(silk[1] || silk[2]) : back) ? 'B.SilkS' : 'F.SilkS' }
  if (!SYMBOLS.has(id) && !/^(20|46|39|4[0-3]|restrict)$/.test(id)) count(notes.otherLayer, id)
  return ''
}

export function buildPart(x: PartInput, c: PartCtx): PartOutput {
  const { place, pkg } = x, r = c.rules, T = (p: Vec2) => local(p, place), W = (l: Vec2) => world(l, place), side = (id: string) => place.back ? flipId(id) : id
  const f: Footprint = {
    ref: x.ref, value: x.value, lib: x.lib, ...(pkg.descr ? { descr: pkg.descr } : {}), at: place.at, rot: place.rot, side: place.back ? 'bottom' : 'top',
    pads: [], graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false
  }
  const out: PartOutput = { f, cutouts: [], edge: [], holes: [], used: [] }
  const put = (layer: string, s: Shape) => { f.localGraphics.push({ layer, shape: s }); f.graphics.push({ layer, shape: mapShape(s, W) }) }
  const outer = [r.copper[0].name, r.copper[r.copper.length - 1].name], onlyCu = r.only ? [r.only] : r.copper.map(l => l.name)

  // ---------- Pads mit ihrer Form je Lage ----------
  interface Work { p: RawPad; at: Vec2; rel: number; forms: Map<string, Form>; net: number; grow: number; extra: Map<string, Vec2[][]>; slot?: Slot }
  const inPad = (w: Work, l: Vec2) => rotate({ x: l.x - w.at.x, y: l.y - w.at.y }, -w.rel), fromPad = (w: Work, q: Vec2) => add(w.at, rotate(q, w.rel))
  const work = pkg.pads.map((p): Work => {
    const w: Work = { p, at: T(p.at), rel: norm(place.back ? -p.rot : p.rot), forms: new Map(), net: p.kind === 'hole' ? 0 : x.net(p.name), grow: 0, extra: new Map() }
    if (p.kind === 'smd') { const l = c.cu.get(side(p.id)); if (l && p.dx > 0 && p.dy > 0 && onlyCu.includes(l)) w.forms.set(l, smdForm(p, r)); w.grow = r.stopFrame(Math.min(p.dx, p.dy)) }
    else if (p.kind === 'pad') {
      r.copper.forEach((l, i) => {
        if (!onlyCu.includes(l.name)) return
        // „oben" meint die Seite des Bauteils: Bei einem Teil auf der Unterseite liegt sie unten
        const face = i === 0 ? (place.back ? 'bottom' : 'top') : i === r.copper.length - 1 ? (place.back ? 'top' : 'bottom') : 'inner'
        w.forms.set(l.name, padForm(r.padShape(p.shape, p.first, face), r.padDia(p.drill, p.dia, face), r))
      })
      w.grow = r.stopFrame(r.padDia(p.drill, p.dia, 'top'))
    } else w.grow = r.stopFrame(p.drill)
    return w
  })
  const shapeIn = (w: Work, layer: string): Vec2[] | undefined => { const g = w.forms.get(layer); return g && outlineOf(g).map(q => fromPad(w, q)) }

  // ---------- Zeichnung ----------
  const copper = new Map<string, Vec2[][]>()
  for (const q of pkg.prims) {
    const id = side(q.id), cu = c.cu.get(id)
    if (cu) {
      if (!onlyCu.includes(cu)) continue
      const areas = q.hatch ? drawn(q, T).flatMap(s => shapeAreas(s)) : covered(q, T)
      if (q.cutout) for (const poly of areas) out.cutouts.push({ layer: cu, poly: poly.map(W), bans: ['pour'] }); else copper.set(cu, [...(copper.get(cu) ?? []), ...areas])
      continue
    }
    if (Number.isFinite(cuRank(id))) continue // Kupferlage, die es auf dieser Platine nicht gibt
    const bans = restrictOf({ id, only: q.only }, c.cu)
    if (bans.length) { for (const poly of covered(q, T)) for (const b of bans) out.cutouts.push({ ...b, poly: poly.map(W) }); continue }
    if (id === '20') { out.edge.push(mapShape(q.shape, p => W(T(p)))); continue }
    if (q.cutout) continue
    const layer = id === '39' ? 'F.CrtYd' : id === '40' ? 'B.CrtYd' : drawLayer(id, c.notes, place.back)
    if (layer) for (const s of drawn(q, T)) put(layer, s.w > 0 || s.t === 'poly' || s.t === 'circle' && s.fill ? s : { ...s, w: 0.01 })
  }
  // Kupfer der Bibliothek: Was zusammenhängt, zählt zusammen. An einem Netz ist es Teil des Pads, zwischen zweien eine
  // gewollte Brücke (geschlossene Lötbrücke), ohne Pad bleibt es Zeichnung.
  for (const [cu, list] of copper) {
    const left = new Set(list)
    for (const first of list) {
      if (!left.delete(first)) continue
      const group = [first]
      for (let i = 0; i < group.length; i++) for (const o of left) if (meets(group[i], o)) { left.delete(o); group.push(o) }
      const hit = work.filter(w => { const o = shapeIn(w, cu); return o && group.some(k => meets(o, k)) }), nets = new Set(hit.map(w => w.net).filter(Boolean))
      const areas = group.length > 1 ? uniteAreas([{ outer: group[0] }], group.slice(1)).map(a => keyhole(a.outer, a.holes)) : group
      if (!hit.length || nets.size > 1) { for (const pts of areas) put(cu, { t: 'poly', pts, w: 0, fill: true }); if (hit.length) f.netTie = true; continue }
      const host = hit.find(w => w.p.kind === 'pad' && (w.net || !nets.size)) ?? hit.find(w => w.net) ?? hit[0]
      host.extra.set(cu, [...(host.extra.get(cu) ?? []), ...areas])
    }
  }

  // ---------- Langlöcher den Pads zuordnen ----------
  const mine = [...pkg.slots.map(s => ({ s: moveSlot(s, T), board: undefined as Slot | undefined })), ...x.mill.map(s => ({ s: moveSlot(s, w => rotate({ x: w.x - place.at.x, y: w.y - place.at.y }, -place.rot)), board: s as Slot | undefined }))]
  for (const { s, board } of mine) {
    const on = work.filter(w => w.p.kind !== 'hole' && [...w.forms.keys()].some(l => { const o = [shapeIn(w, l)!, ...(w.extra.get(l) ?? [])]; return o.some(k => pointInPoly(s.c.x, s.c.y, k)) }) || w.p.kind === 'pad' && pointInPoly(w.at.x, w.at.y, s.poly))
    const pad = on.find(w => w.p.kind === 'pad') ?? (on.some(w => w.forms.has(outer[0])) && on.some(w => w.forms.has(outer[1])) && new Set(on.map(w => w.net).filter(Boolean)).size < 2 ? on.find(w => w.net) ?? on[0] : undefined)
    if (pad && !pad.slot && s.w <= MILL_MAX) { pad.slot = s; if (board) out.used.push(board); continue }
    if (board) continue
    if (!isSlotHole(s)) { out.holes.push(s.poly.map(W)); continue }
    // gefräste Öffnung ohne Kupfer
    const rot = Math.atan2(-s.dir.y, s.dir.x) * 180 / Math.PI, long = s.l - s.w > 0.01
    f.pads.push({ num: '', type: 'np_thru', shape: long ? 'oval' : 'circle', at: W(s.c), local: s.c, rot: norm(rot + place.rot), size: { x: s.l, y: s.w }, rratio: 0, drill: long ? { d: s.l, w: s.w } : { d: s.w }, layers: [...r.copper.map(l => l.name), 'F.Mask', 'B.Mask'], net: 0, maskGrow: r.stopFrame(s.w), ...(r.edge ? { clearance: r.edge } : {}) })
  }

  // ---------- Pads schreiben ----------
  for (const w of work) {
    const { p } = w, base: Pick<Pad, 'num' | 'net'> = { num: p.name, net: w.net }, join = p.thermals ? {} : { join: { how: 'solid' as const } }
    const make = (g: Form, layers: string[], type: Pad['type'], rel = w.rel): Pad => {
      const l = add(w.at, rotate(g.shift, rel))
      return { ...base, type, shape: g.shape, at: W(l), local: l, rot: norm(rel + place.rot), size: g.size, rratio: g.rratio, ...(g.poly ? { poly: g.poly } : {}), layers, ...(layers.some(k => k.endsWith('.Mask')) ? { maskGrow: w.grow } : {}), ...(p.kind === 'hole' ? {} : join) }
    }
    if (p.kind === 'hole') {
      if (p.drill > 0) f.pads.push({ ...make(disc(p.drill), [...r.copper.map(l => l.name), 'F.Mask', 'B.Mask'], 'np_thru'), num: '', drill: { d: p.drill }, ...(r.edge ? { clearance: r.edge } : {}) })
      continue
    }
    const maskOf = (l: string) => p.stop && l === 'F.Cu' ? ['F.Mask'] : p.stop && l === 'B.Cu' ? ['B.Mask'] : []
    /** Kupferstück ohne Lötstopp-Öffnung, das zu diesem Pad gehört (die Bibliothek zeichnet die Öffnung selbst). „connect": weiteres Kupfer eines Durchsteckpads */
    const piece = (layer: string, poly: Vec2[]) => { const o = innerPoint(poly), g = custom(poly.map(v => ({ x: v.x - o.x, y: v.y - o.y }))); f.pads.push({ ...base, type: p.kind === 'smd' ? 'smd' : 'connect', shape: g.shape, at: W(o), local: o, rot: place.rot, size: g.size, rratio: 0, poly: g.poly, layers: [layer], ...join }) }

    if (p.kind === 'smd') {
      const [layer, g] = [...w.forms][0] ?? []; if (!layer || !g) continue
      const cream = r.creamFrame(Math.min(p.dx, p.dy)), d = w.slot && slotDrill(w, w.slot)
      if (d) f.pads.push({ ...make(d.turn ? turnForm(g, -d.turn) : g, [layer, ...maskOf(layer)], 'thru', norm(w.rel + (d.turn ?? 0))), drill: d.drill, bare: r.copper.map(l => l.name).filter(l => l !== layer) })
      else f.pads.push({ ...make(g, [layer, ...maskOf(layer), ...(p.cream ? [layer[0] + '.Paste'] : [])], 'smd'), ...(p.cream && cream ? { pasteMargin: -cream } : {}) })
      for (const [l, polys] of w.extra) for (const poly of polys) piece(l, poly)
      continue
    }

    // Durchsteckpad: Kupfer der Bibliothek mit dem Pad verschmelzen, denn es trägt den Restring
    const merged = new Set<string>()
    for (const [l, polys] of w.extra) {
      const g = w.forms.get(l); if (!g) { polys.forEach(k => piece(l, k)); continue }
      const parts = uniteAreas([{ outer: outlineOf(g) }], polys.map(k => k.map(v => inPad(w, v)))).sort((a, b) => areaOf(b.outer) - areaOf(a.outer)), main = parts.find(a => pointInPoly(0, 0, a.outer)) ?? parts[0]
      for (const a of parts) if (a !== main) piece(l, keyhole(a.outer, a.holes).map(v => fromPad(w, v)))
      // Die Lötstopp-Öffnung folgt weiter nur dem Pad selbst
      if (maskOf(l).length) put(l[0] + '.Mask', { t: 'poly', pts: padOutline({ at: g.shift, rot: 0, shape: g.shape, size: g.size, rratio: g.rratio, poly: g.poly }, w.grow).map(v => fromPad(w, v)), w: 0, fill: true })
      w.forms.set(l, custom(keyhole(main.outer, main.holes))); merged.add(l)
    }
    let rel = w.rel, hole = circlePoints(O, p.drill / 2, 24), drill: Pad['drill'] = { d: p.drill }
    if (w.slot) {
      const d = slotDrill(w, w.slot)
      if (d.turn) { rel = norm(rel + d.turn); for (const [l, g] of w.forms) w.forms.set(l, turnForm(g, -d.turn)) }
      drill = d.drill; hole = w.slot.poly.map(v => rotate({ x: v.x - w.at.x, y: v.y - w.at.y }, -rel))
    }
    const forms = [...w.forms], ok = forms.filter(([, g]) => holds(g, hole)), use = ok.length ? ok : forms.filter(([l]) => outer.includes(l))
    if (!use.length) continue
    const kinds = use.map(([, g]) => g).filter((g, i, a) => a.findIndex(o => same(o, g)) === i).sort((a, b) => areaOf(outlineOf(a)) - areaOf(outlineOf(b)))
    // gemeinsamer Kern auf allen Lagen; größere Lagen bekommen zusätzlich ein eigenes Pad ohne Bohrung
    const core = kinds.find(k => kinds.every(o => o === k || holds(o, outlineOf(k)))) ?? (w.slot ? kinds[0] : disc(2 * Math.min(...kinds.map(k => { const o = outlineOf(k); return distToLoop(O, o) }))))
    const masks = (l: string) => merged.has(l) ? [] : maskOf(l), on = use.map(([l]) => l), bare = r.copper.map(l => l.name).filter(l => !on.includes(l))
    const main = make(core, [...on, ...use.filter(([, g]) => same(g, core)).flatMap(([l]) => masks(l))], 'thru', rel)
    const off = { x: (drill.off?.x ?? 0) - core.shift.x, y: (drill.off?.y ?? 0) - core.shift.y }
    f.pads.push({ ...main, drill: { d: drill.d, ...(drill.w !== undefined ? { w: drill.w } : {}), ...(Math.hypot(off.x, off.y) > 1e-6 ? { off } : {}) }, ...(bare.length ? { bare } : {}) })
    // Ring, den die Fräsung bis auf einen Hauch wegnimmt (Langloch im runden Innenlagen-Ring): diese Lage hat keinen
    const milled = (g: Form) => outlineOf(g).every(v => pointInPoly(v.x, v.y, hole) || distToLoop(v, hole) < 0.13)
    for (const [l, g] of forms) if (on.includes(l) ? !same(g, core) : !milled(g)) f.pads.push(make(g, [l, ...masks(l)], 'connect', rel))
  }

  /** Bohrung im Pad-System, Versatz ab der Mitte des Pads; ein schräg stehendes Langloch dreht das Pad-System mit (turn) */
  function slotDrill(w: Work, s: Slot): { drill: NonNullable<Pad['drill']>; turn?: number } {
    const c = inPad(w, s.c), d = rotate(s.dir, -w.rel), a = norm(Math.atan2(-d.y, d.x) * 180 / Math.PI) % 180, off = Math.hypot(c.x, c.y) > 1e-4 ? { off: c } : {}
    if (s.l - s.w < 0.01) return { drill: { d: s.w, ...off } }
    if (a < 1 || a > 179) return { drill: { d: s.l, w: s.w, ...off } }
    if (Math.abs(a - 90) < 1) return { drill: { d: s.w, w: s.l, ...off } }
    return { drill: { d: s.l, w: s.w, ...(off.off ? { off: rotate(c, -a) } : {}) }, turn: a }
  }

  // ---------- Texte ----------
  const smashed = yes(x.el.a.smashed, false), attrs = all(x.el, 'attribute'), value = (n: string) => {
    const k = n.toUpperCase(); if (k === 'NAME') return x.ref; if (k === 'VALUE') return x.value
    return attrs.find(a => a.a.name?.toUpperCase() === k && a.a.value !== undefined)?.a.value ?? c.attr(k)
  }
  const text = (n: XmlNode, t: string, id: string, at: Vec2, rot: Rot) => {
    const cu = c.cu.get(id), layer = cu ?? drawLayer(id, c.notes, place.back); if (!layer) return
    const item: TextItem | undefined = placeText(n, t, layer, at, rot, c.down); if (item) f.texts.push(item)
  }
  for (const n of pkg.texts) {
    if (smashed && /^\s*>/.test(n.text)) continue // die Platzhalter stehen dann einzeln am Bauteil
    text(n, fillText(n.text, value), side(layerId(n.a.layer)), W(T({ x: num(n.a.x), y: num(n.a.y) })), joinRot(x.rot, rotOf(n.a.rot)))
  }
  if (smashed) for (const a of attrs) {
    if (a.a.x === undefined || a.a.y === undefined || a.a.display === 'off') continue
    const name = a.a.name ?? '', v = value(name) ?? '', t = a.a.display === 'name' ? name : a.a.display === 'both' ? `${name} = ${v}` : v
    text(a, t, layerId(a.a.layer), { x: num(a.a.x), y: -num(a.a.y) }, rotOf(a.a.rot))
  }

  const cuPads = f.pads.filter(p => p.type !== 'np_thru' && p.layers.some(l => l.endsWith('.Cu')))
  const thru = new Set(cuPads.filter(p => p.type === 'thru').map(p => p.num)), smd = new Set(cuPads.filter(p => p.type === 'smd' && !thru.has(p.num)).map(p => p.num))
  f.tht = thru.size > 0 && thru.size >= smd.size
  return out
}
