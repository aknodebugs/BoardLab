// PADS: aus Pad-Stapeln werden Pads. Ein Stapel nennt je Lage Form und Größe (−2 Bestückungsseite, −1 innen, 0 Gegenseite,
// sonst eine bestimmte Lage), dazu Bohrung oder Langloch, Wärmefallen und Freistellungen für Versorgungslagen.
import type { Pad, Vec2 } from '../model'
import { add, circlePoints, customPad, keyhole, padOutline, pointInPoly, rotate } from '../geom'
import type { Stack, StackLine } from './padsFile'
import type { PadsLayers, SideCh } from './padsLayers'

/** Form eines Pads auf einer Lage: w entlang ori, off = Versatz der Mitte vom Anschlusspunkt entlang ori; corner < 0: abgeschrägt */
export interface Form { kind: 'round' | 'rect' | 'oval' | 'ring' | 'poly'; w: number; h: number; ori: number; off: number; corner: number; inner: number; /** eigener Umriss (kind 'poly') im Pad-System */ poly?: Vec2[] }
/** Lage eines Bauteils: Bauteilkoordinaten sind auf der Unterseite an der x-Achse gespiegelt */
export interface Place { at: Vec2; rot: number; back: boolean }

const isRing = (l: StackLine) => l.shape === 'RT' || l.shape === 'ST' || l.shape === 'RA' || l.shape === 'SA'
const formOf = (l: StackLine): Form | undefined => {
  if (!(l.size > 0) || isRing(l)) return undefined
  const f: Form = { kind: 'round', w: l.size, h: l.size, ori: 0, off: 0, corner: 0, inner: 0 }
  if (l.shape === 'S') return { ...f, kind: 'rect', corner: l.corner }
  if (l.shape === 'RF' || l.shape === 'OF') return { ...f, kind: l.shape === 'RF' ? 'rect' : 'oval', w: l.len || l.size, ori: l.ori, off: l.off, corner: l.corner }
  return l.shape === 'A' && l.inner > 0 ? { ...f, kind: 'ring', inner: l.inner } : f
}
export interface Resolved {
  cu: Map<string, Form>; mask: Record<SideCh, { level: number; f: Form }[]>; paste: Record<SideCh, { level: number; f: Form }[]>
  /** eigene Wärmefalle; Durchmesser der Freistellung auf Versorgungslagen */
  relief?: { gap: number; width: number }; anti?: number
  /** Lagennummern, deren Form BoardLab nicht zuordnen kann */
  odd: number[]
  /** Anschluss an Versorgungslagen, wenn er keine Wärmefalle ist */
  how?: 'solid' | 'none'
  /** „mask F", „paste B" …: hier bleibt die Seite trotz Kupfer geschlossen */
  shut?: string[]
}
/** Was padsOf von den Lagen der Platine wissen muss */
export type PadLayers = Pick<PadsLayers, 'plot' | 'copper' | 'bottom'>
/** Lagen eines Stapels auf die Platine beziehen; back: Bauteil sitzt unten */
export function resolveStack(lines: StackLine[], lay: PadsLayers, back: boolean, span?: [number, number]): Resolved {
  const r: Resolved = { cu: new Map(), mask: { F: [], B: [] }, paste: { F: [], B: [] }, odd: [] }, own = new Map<string, Form>()
  const at = span ? lay.copper.slice(span[0], span[1] + 1) : lay.copper, first = back ? at[at.length - 1] : at[0], last = at.length < 2 ? undefined : back ? at[0] : at[at.length - 1]
  for (const l of lines) {
    const f = formOf(l)
    if (isRing(l)) {
      if (l.shape === 'RA' || l.shape === 'SA') { if (l.level < 1) r.anti ??= l.size } else if (l.len > l.size && l.off > 0) r.relief ??= { gap: (l.len - l.size) / 2, width: l.off }
      continue
    }
    if (l.level < 1) { for (const c of l.level === -2 ? [first] : l.level === 0 ? [last] : at.slice(1, -1)) if (c) { if (f) r.cu.set(c, f); else r.cu.delete(c) } continue }
    const no = back ? lay.flip(l.level) : l.level, c = lay.cu(no), k = lay.kind(no)
    if (c) { if (f) own.set(c, f); else { own.delete(c); r.cu.delete(c) } continue }
    if (!f) continue
    if ((k.kind === 'mask' || k.kind === 'paste') && k.side) r[k.kind][k.side].push({ level: no, f })
    // Lage 25: Freistellung für Versorgungslagen in älteren Bibliotheken; Bestückungsplan und Druck zeigen das Pad nur
    else if (l.level % 100 === 25 && k.kind === 'draw') r.anti ??= Math.max(f.w, f.h)
    else if (k.kind === 'draw') r.odd.push(l.level)
  }
  for (const [c, f] of own) r.cu.set(c, f)
  return r
}

const shapeOf = (f: Form): Pick<Pad, 'shape' | 'size' | 'rratio' | 'poly'> => {
  if (f.kind === 'poly' && f.poly) return { rratio: 0, ...customPad(f.poly) }
  if (f.kind === 'ring') return { rratio: 0, ...customPad(keyhole(circlePoints({ x: 0, y: 0 }, f.w / 2), [circlePoints({ x: 0, y: 0 }, f.inner / 2)])) }
  if (f.kind !== 'rect') return { shape: f.kind === 'round' || Math.abs(f.w - f.h) < 1e-6 ? 'circle' : 'oval', size: { x: f.w, y: f.h }, rratio: 0 }
  const a = f.w / 2, b = f.h / 2, c = Math.min(Math.abs(f.corner), a, b)
  if (f.corner < -1e-6) return { rratio: 0, ...customPad([{ x: -a + c, y: -b }, { x: a - c, y: -b }, { x: a, y: -b + c }, { x: a, y: b - c }, { x: a - c, y: b }, { x: -a + c, y: b }, { x: -a, y: b - c }, { x: -a, y: -b + c }]) }
  return { shape: c > 1e-6 ? 'roundrect' : 'rect', size: { x: f.w, y: f.h }, rratio: c > 1e-6 ? c / Math.min(f.w, f.h) : 0 }
}
/** Umriss einer Form um den Anschlusspunkt */
const outline = (f: Form, grow = 0): Vec2[] => padOutline({ at: rotate({ x: f.off, y: 0 }, f.ori), rot: f.ori, ...shapeOf(f) }, grow)
const inside = (a: Form, b: Form) => { const o = outline(b, 0.002); return outline(a).every(p => pointInPoly(p.x, p.y, o)) }
const same = (a: Form, b: Form) => a.kind === b.kind && [[a.w, b.w], [a.h, b.h], [a.off, b.off], [a.corner, b.corner], [a.inner, b.inner]].every(([x, y]) => Math.abs(x - y) < 1e-4) && (a.kind === 'round' || Math.abs(a.ori - b.ori) < 0.01) && (a.kind !== 'poly' || JSON.stringify(a.poly) === JSON.stringify(b.poly))
/** Um wie viel ist b ringsum größer als a? undefined, wenn die Formen nicht zueinander passen */
function growth(a: Form, b: Form): number | undefined {
  const turn = Math.abs((a.ori - b.ori) % 180), q = Math.abs(turn - 90) < 0.01, plain = a.kind === 'round' || (Math.abs(a.w - a.h) < 1e-4 && Math.abs(b.w - b.h) < 1e-4)
  if (a.kind !== b.kind || a.kind === 'ring' || a.kind === 'poly' || (!plain && !q && turn > 0.01 && turn < 179.99) || Math.abs(a.off - b.off) > 1e-3) return undefined
  const dw = (q ? b.h : b.w) - a.w, dh = (q ? b.w : b.h) - a.h
  return Math.abs(dw - dh) < 2e-3 ? (dw + dh) / 4 : undefined
}

export interface PinInfo { num: string; net: number; /** Anschlusspunkt in Bauteilkoordinaten */ at: Vec2 }
export interface PadResult { pads: Pad[]; /** Bohrung mit Hülse, aber ohne Ring und Netz */ bald: boolean }
/** Pads eines Anschlusses. expand: Lötstopp-Aufweitung der Platine – abweichende Öffnungen stehen dann am Pad */
export function padsOf(pin: PinInfo, st: Pick<Stack, 'drill' | 'plated' | 'slot'>, r: Resolved, lay: PadLayers, place: Place, expand: number | undefined): PadResult {
  const sgn = place.back ? -1 : 1
  const base = (f: Form, type: Pad['type'], layers: string[], net = pin.net, num = pin.num): Pad => {
    const a = sgn * f.ori, local = add(pin.at, rotate({ x: f.off, y: 0 }, a))
    return { num, type, ...shapeOf(f), at: add(place.at, rotate(local, place.rot)), local, rot: ((place.rot + a) % 360 + 360) % 360, layers, net }
  }
  const outerNo = (s: SideCh) => s === 'F' ? 1 : lay.bottom, out: Pad[] = []
  const aperture = (f: Form, layer: string, grow: number) => out.push(base({ ...f, w: f.w + 2 * grow, h: f.h + 2 * grow }, 'smd', [layer], 0, ''))
  /** Öffnung im Lack (mask) oder in der Schablone (paste) über einem Pad: passt sie zur Form, wird sie eine Aufweitung, sonst ein eigenes Pad */
  const open = (what: 'mask' | 'paste', s: SideCh, f: Form | undefined, onPad: boolean): { on: boolean; grow?: number } => {
    const doc = lay.plot[what][s], g = doc?.grow ?? 0, list = r[what][s].filter(e => !doc || doc.pads.has(e.level)), pad = !!f && onPad && !r.shut?.includes(`${what} ${s}`) && (doc ? doc.pads.has(outerNo(s)) : !list.length)
    let grow = pad && doc ? g : undefined, on = pad
    for (const e of list) {
      const d = f && growth(f, e.f)
      if (d === undefined || !onPad) { if (!(pad && f && inside(e.f, f))) aperture(e.f, `${s}.${what === 'mask' ? 'Mask' : 'Paste'}`, g) } else { grow = Math.max(grow ?? -Infinity, d + g); on = true }
    }
    return { on, ...(grow !== undefined ? { grow } : {}) }
  }
  const mask = (p: Pad, s: SideCh, f: Form) => { const m = open('mask', s, f, true); if (m.on) { p.layers.push(s + '.Mask'); if (m.grow !== undefined && Math.abs(m.grow - (expand ?? Infinity)) > 1e-4) p.maskGrow = p.maskGrow === undefined ? m.grow : Math.max(p.maskGrow, m.grow) } return p }

  const join = (p: Pad) => { if (r.relief || r.how) p.join = { ...(r.how ? { how: r.how } : {}), ...(r.relief ? { gap: Math.round(r.relief.gap * 1e4) / 1e4, width: Math.round(r.relief.width * 1e4) / 1e4 } : {}) } }

  if (!(st.drill > 0)) {
    // SMD; steht die Form auf beiden Außenlagen, sind es zwei Pads mit derselben Nummer
    for (const s of ['F', 'B'] as const) {
      const f = r.cu.get(s + '.Cu'); if (!f) continue
      const p = mask(base(f, 'smd', [s + '.Cu']), s, f), pa = open('paste', s, f, true)
      if (pa.on) { p.layers.push(s + '.Paste'); if (pa.grow !== undefined && (Math.abs(pa.grow) > 1e-4 || r.paste[s].length)) p.pasteMargin = Math.abs(pa.grow) < 1e-4 ? 0 : pa.grow }
      join(p); out.unshift(p)
    }
    return { pads: out, bald: false }
  }

  // ---------- Bohrung ----------
  const long = st.slot && Math.abs(st.slot.len - st.drill) > 1e-3 ? st.slot : undefined, reach = Math.max(st.drill, long?.len ?? 0)
  /** Bohrung ins Pad-System eintragen; ein schräg stehendes Langloch dreht das Pad-System mit */
  const drilled = (p: Pad, f: Form): Pad => {
    const d = st.slot ? sgn * (st.slot.ori - f.ori) : 0, c = add({ x: -f.off, y: 0 }, rotate({ x: st.slot?.off ?? 0, y: 0 }, d)), off = Math.hypot(c.x, c.y) > 1e-6 ? { off: c } : {}
    if (!long) return { ...p, drill: { d: st.drill, ...off } }
    const a = ((d % 180) + 180) % 180, flat = a < 0.5 || a > 179.5
    if (flat || Math.abs(a - 90) < 0.5) return { ...p, drill: flat ? { d: long.len, w: st.drill, ...off } : { d: st.drill, w: long.len, ...off } }
    const poly = padOutline({ ...p, at: { x: 0, y: 0 }, rot: 0 }).map(v => rotate(v, -d))
    return { ...p, ...customPad(poly), rot: ((p.rot + d) % 360 + 360) % 360, drill: { d: long.len, w: st.drill, ...(off.off ? { off: rotate(off.off, -d) } : {}) } }
  }
  const ring = (f: Form | undefined, by = 0.01): f is Form => !!f && Math.max(f.w, f.h) > reach + by && f.w * f.h > st.drill * reach * 1.001
  const hole: Form = { kind: long ? 'oval' : 'round', w: reach, h: st.drill, ori: long?.ori ?? 0, off: 0, corner: 0, inner: 0 }
  const forms = lay.copper.map(l => ({ l, f: r.cu.get(l) })), rings = forms.filter((x): x is { l: string; f: Form } => ring(x.f))
  const sides = (['F', 'B'] as const).filter(s => lay.copper.includes(s + '.Cu'))
  for (const s of sides) open('paste', s, r.cu.get(s + '.Cu'), false)
  if (!st.plated || (!rings.length && !pin.net)) {
    // ohne Hülse: Loch, dazu das Kupfer rundherum als eigenes Pad je Seite
    const p: Pad = { ...drilled(base(hole, 'np_thru', [...lay.copper]), hole), net: 0 }
    for (const s of sides) { const f = r.cu.get(s + '.Cu'); if (st.plated || !ring(f, 0.1)) { p.layers.push(s + '.Mask'); continue } out.push(mask(base(f, 'connect', [s + '.Cu']), s, f)) }
    return { pads: [p, ...out], bald: st.plated }
  }
  // Je Lage eine eigene Form: Das Pad selbst bekommt die kleinste, größere Lagen zusätzlich ein eigenes Pad ohne Bohrung
  const kinds: Form[] = []; for (const x of rings) if (!kinds.some(k => same(k, x.f))) kinds.push(x.f)
  kinds.sort((a, b) => a.w * a.h - b.w * b.h)
  const core = !kinds.length ? hole : kinds.find(k => kinds.every(o => o === k || inside(k, o))) ?? { ...hole, kind: 'round', w: Math.min(...kinds.map(k => Math.min(k.w, k.h))), h: Math.min(...kinds.map(k => Math.min(k.w, k.h))), ori: 0 }
  const main = drilled(base(core, 'thru', rings.map(x => x.l)), core), bare = lay.copper.filter(l => !rings.some(x => x.l === l))
  if (bare.length) main.bare = bare
  for (const s of sides) { const f = rings.find(x => x.l === s + '.Cu')?.f; if (f && same(f, core)) mask(main, s, f); else if (!f) open('mask', s, undefined, true) }
  if (kinds.length) join(main)
  for (const x of rings) if (!same(x.f, core)) { const p = base(x.f, 'connect', [x.l]), s = x.l === 'F.Cu' ? 'F' : x.l === 'B.Cu' ? 'B' : undefined; out.push(s ? mask(p, s, x.f) : p) }
  return { pads: [main, ...out], bald: false }
}
