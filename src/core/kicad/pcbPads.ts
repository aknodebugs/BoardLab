// Pads einer KiCad-Platine: Form (auch abgeschrägt, trapezförmig, frei gezeichnet und je Lage verschieden), Bohrung mit
// Versatz, Ränder für Lötstopp und Paste, Anschluss an Kupferflächen.
import type { Pad, Vec2 } from '../model'
import { add, arcSteps, circlePoints, customPad, DEG, innerPoint, keyhole, padPolygon, pointInPoly, polyArea, rotate, shapeAreas, uniteAreas } from '../geom'
import { child, children, num, str, type SExpr } from '../sexpr'
import { pinLabel } from '../pinNames'
import { flag, parseShape, xy } from './pcbShapes'

export interface PadCtx {
  version: number
  /** Kupferlagen der Platine von oben nach unten */
  copper: string[]
  net: (e: SExpr[]) => number
  layers: (e: SExpr[] | undefined) => string[]
  /** Lage des Bauteils und seine Vorgaben für alle Pads */
  at: Vec2; rot: number; fp: SExpr[]
}
export interface ReadPad {
  /** erstes Pad = das eigentliche; weitere tragen dieselbe Nummer (abgesetzte Teile, andere Form auf einzelnen Lagen) */
  pads: Pad[]
  /** Verwendungszweck laut KiCad, z. B. pad_prop_testpoint */
  prop: string
  /** Lagen, auf denen der Ring fehlt, wenn dort nichts anschließt */
  unused: string[]
}
/** Form im Pad-System: Mitte `shift` neben der Bohrung */
interface Form { shape: Pad['shape']; size: Vec2; rratio: number; poly?: Vec2[]; more: Vec2[][]; shift: Vec2 }

/** Rechteck mit abgeschrägten Ecken (tl tr br bl), die übrigen mit Radius r abgerundet */
export function chamferRect(size: Vec2, cut: number, corners: boolean[], r: number): Vec2[] {
  const hx = size.x / 2, hy = size.y / 2, out: Vec2[] = []
  ;([[-1, -1, 180], [1, -1, 270], [1, 1, 0], [-1, 1, 90]] as const).forEach(([sx, sy, a0], i) => {
    const x = sx * hx, y = sy * hy
    if (corners[i]) { const a = { x, y: y - sy * cut }, b = { x: x - sx * cut, y }; out.push(...(sx * sy > 0 ? [a, b] : [b, a])) } else if (r > 1e-4) for (let k = 0, m = arcSteps(r, Math.PI / 2); k <= m; k++) { const t = (a0 + 90 * k / m) * DEG; out.push({ x: x - sx * r + r * Math.cos(t), y: y - sy * r + r * Math.sin(t) }) } else out.push({ x, y })
  })
  return out
}
function formOf(kind: string, e: SExpr[], shift: Vec2): Form {
  const sz = child(e, 'size'), w = Math.max(0.001, num(sz?.[1])), h = Math.max(0.001, num(sz?.[2], w)), rr = num(child(e, 'roundrect_rratio')?.[1], 0.25)
  const plain = (shape: Pad['shape'], size: Vec2): Form => ({ shape, size, rratio: rr, more: [], shift })
  const poly = (pts: Vec2[], more: Vec2[][] = []): Form => ({ ...customPad(pts), rratio: 0, more, shift })
  if (kind === 'circle') return plain('circle', { x: w, y: w })
  if (kind === 'oval') return plain('oval', { x: w, y: h })
  if (kind === 'trapezoid') {
    const d = child(e, 'rect_delta'), dx = num(d?.[1]) / 2, dy = num(d?.[2]) / 2, x = w / 2, y = h / 2
    return dx || dy ? poly([{ x: -x - dy, y: y + dx }, { x: x + dy, y: y - dx }, { x: x - dy, y: -y + dx }, { x: -x + dy, y: -y - dx }]) : plain('rect', { x: w, y: h })
  }
  if (kind === 'roundrect') {
    const at = child(e, 'chamfer') ?? [], corners = ['top_left', 'top_right', 'bottom_right', 'bottom_left'].map(c => at.includes(c)), cut = num(child(e, 'chamfer_ratio')?.[1]) * Math.min(w, h)
    return cut > 1e-4 && corners.some(Boolean) ? poly(chamferRect({ x: w, y: h }, cut, corners, rr * Math.min(w, h))) : plain('roundrect', { x: w, y: h })
  }
  if (kind === 'custom') {
    // Grundform (Kreis oder Rechteck) und Zusatzformen verschmelzen
    const anchor = str(child(child(e, 'options') ?? [], 'anchor')?.[1]) === 'circle' ? circlePoints({ x: 0, y: 0 }, w / 2) : padPolygon({ x: 0, y: 0 }, { x: w, y: h }, 0, 'rect', 0)
    // gr_bbox (Schriftfeld der Pad-Nummer) und gr_vector (Vorlage für die Stege der Wärmefalle) sind kein Kupfer
    const extra = (child(e, 'primitives') ?? []).slice(1).filter((g): g is SExpr[] => Array.isArray(g) && !/^gr_(bbox|vector)$/.test(str(g[0]))).flatMap(g => parseShape(g)).flatMap(s => shapeAreas(s))
    // Ein Vieleck, in dem die Grundform ganz liegt, bleibt Punkt für Punkt erhalten
    if (extra.length === 1 && anchor.every(a => pointInPoly(a.x, a.y, extra[0]))) return poly(extra[0])
    const parts = extra.length ? uniteAreas([{ outer: anchor }], extra).map(a => ({ l: keyhole(a.outer, a.holes), a: Math.abs(polyArea(a.outer)) })).sort((a, b) => b.a - a.a) : [{ l: anchor, a: 0 }]
    // Ein winziger Punkt neben der eigentlichen Fläche ist nur der Bezugspunkt, den KiCad verlangt, kein Kupfer
    const real = parts.filter(p => p.a > 0.002), all = real.length ? real : parts, main = all.find(p => pointInPoly(0, 0, p.l)) ?? all[0]
    return poly(main.l, all.filter(p => p !== main).map(p => p.l))
  }
  return plain('rect', { x: w, y: h })
}
const outlineOf = (f: Form): Vec2[] => (f.poly ?? padPolygon({ x: 0, y: 0 }, f.size, 0, f.shape, f.rratio)).map(p => add(p, f.shift))
const sameForm = (a: Form, b: Form) => { const p = outlineOf(a), q = outlineOf(b); return a.shape === b.shape && a.more.length === b.more.length && p.length === q.length && p.every((v, i) => Math.abs(v.x - q[i].x) < 1e-4 && Math.abs(v.y - q[i].y) < 1e-4) }
const area = (f: Form) => Math.abs(polyArea(outlineOf(f)))
/** Liegt a ganz in b (auf 2 µm)? */
const within = (a: Form, b: Form) => { const o = outlineOf(b), c = b.shift; return outlineOf(a).every(p => { const d = Math.hypot(p.x - c.x, p.y - c.y) || 1, q = { x: p.x + (c.x - p.x) * 0.002 / d, y: p.y + (c.y - p.y) * 0.002 / d }; return pointInPoly(q.x, q.y, o) }) }

/** Pinnamen, wie sie im Symbol stehen: KiCad 10 hängt an jeden die Pin-Nummer („GND_4"), frühere Fassungen nicht („IO_4" ist dort der
 *  ganze Name). Tragen in einer neueren Datei nicht alle Pins eines Bauteils die Nummer, stammen sie noch aus der alten Fassung. */
export function ownPins(pads: Pad[], version: number): void {
  const named = pads.filter(p => p.pin !== undefined), tail = (p: Pad) => p.num !== '' && p.pin!.length > p.num.length + 1 && p.pin!.endsWith('_' + p.num)
  const cut = version > 20250907 && named.every(tail)
  for (const p of named) { const n = pinLabel(cut ? p.pin!.slice(0, -p.num.length - 1) : p.pin, p.num); if (n) p.pin = n; else delete p.pin }
}

export function readPad(p: SExpr[], c: PadCtx): ReadPad {
  const typ = str(p[2]), type: Pad['type'] = typ === 'thru_hole' ? 'thru' : typ === 'np_thru_hole' ? 'np_thru' : typ === 'connect' ? 'connect' : 'smd'
  const at = child(p, 'at'), hole = xy(at), rot = num(at?.[3]), turn = rot - c.rot, layers = c.layers(child(p, 'layers')), cu = layers.filter(l => l.endsWith('.Cu'))
  const dr = child(p, 'drill') ?? [], dn = dr.slice(1).filter((v): v is string => typeof v === 'string' && v !== 'oval').map(v => num(v)), shift = xy(child(dr, 'offset'))
  const base = formOf(str(p[3]), p, shift)

  // Vorgabe am Pad, sonst am Bauteil; bis KiCad 8 (Anfang) stand 0 für „wie Platine"
  const inherit0 = c.version <= 20240201
  const own = (keys: string[]) => { for (const e of [p, c.fp]) for (const k of keys) { const v = child(e, k); if (v && !(inherit0 && num(v[1]) === 0)) return num(v[1]) } return undefined }
  const common: Partial<Pad> = {}, pin = type === 'np_thru' ? '' : str(child(p, 'pinfunction')?.[1])
  if (pin) common.pin = pin // roh; ownPins macht daraus den Namen, sobald alle Pads des Bauteils gelesen sind
  const mask = own(['solder_mask_margin']), clr = own(['clearance']) ?? 0
  if (cu.length && mask !== undefined) common.maskGrow = mask
  if (clr > 0) { common.clearance = clr; common.clearanceOnly = true }
  if (cu.length && layers.some(l => l.endsWith('.Paste'))) {
    const m = own(['solder_paste_margin']), r = own(['solder_paste_margin_ratio', 'solder_paste_ratio'])
    if (m !== undefined) common.pasteMargin = m
    if (r !== undefined) common.pasteRatio = r
  }
  const zc = child(p, 'zone_connect') ?? child(c.fp, 'zone_connect'), gap = num((child(p, 'thermal_gap') ?? child(c.fp, 'thermal_gap'))?.[1]), width = num((child(p, 'thermal_bridge_width') ?? child(p, 'thermal_width') ?? child(c.fp, 'thermal_width'))?.[1])
  const how = zc ? ([undefined, 'none', 'relief', 'solid', type === 'thru' ? 'relief' : 'solid'] as const)[num(zc[1], -1) + 1] : undefined
  if (cu.length && type !== 'np_thru' && (how || gap > 0 || width > 0)) common.join = { ...(how ? { how } : {}), ...(gap > 0 ? { gap } : {}), ...(width > 0 ? { width } : {}) }

  const make = (f: Form, ls: string[], t: Pad['type'], poly = f.poly): Pad => {
    // Der Bezugspunkt eines Pads ohne Bohrung liegt immer im Kupfer: Dort enden Leiterbahnen und Luftlinien
    const off = poly && t === 'smd' && !pointInPoly(0, 0, poly) ? innerPoint(poly) : undefined
    if (off) poly = poly!.map(v => ({ x: v.x - off.x, y: v.y - off.y }))
    const local = add(hole, rotate(off ? add(f.shift, off) : f.shift, turn))
    return { num: str(p[1]), type: t, shape: f.shape, local, at: add(rotate(local, c.rot), c.at), rot, size: f.size, rratio: f.rratio, layers: ls, net: c.net(p), ...(poly ? { poly } : {}), ...common }
  }
  /** Weiteres Kupfer zu einem Durchsteckpad oder Loch ist keine SMD-Lötstelle: keine Paste, zählt nicht für die Bestückung */
  const besides: Pad['type'] = type === 'smd' ? 'smd' : 'connect'
  /** Pad einer Form samt abgesetzter Teile */
  const list = (f: Form, ls: string[], t: Pad['type']): Pad[] => [f.poly, ...f.more].map((l, i): Pad => { const q = make(f, ls, i ? besides : t, l); return q.poly ? { ...q, ...customPad(q.poly) } : q })

  // ---------- eigene Form je Lage (KiCad 9) ----------
  const stack = child(p, 'padstack'), forms = new Map<string, Form>()
  if (stack && cu.length > 1) {
    const inner = c.copper.slice(1, -1)
    for (const l of cu) forms.set(l, base)
    for (const s of children(stack, 'layer')) {
      const n = str(s[1]), f = formOf(str(child(s, 'shape')?.[1], str(p[3])), s, xy(child(s, 'offset')))
      for (const l of n === 'Inner' ? inner : [n]) if (forms.has(l)) forms.set(l, f)
    }
  }
  const kinds = [...forms.values()].filter((f, i, a) => a.findIndex(o => sameForm(o, f)) === i)
  let pads: Pad[]
  if (kinds.length < 2) pads = list(base, layers, type)
  else {
    // gemeinsamer Kern auf allen Lagen, größere Formen zusätzlich als eigenes Pad ihrer Lage
    kinds.sort((a, b) => area(a) - area(b))
    const small = Math.min(...kinds.map(k => 2 * Math.min(...outlineOf(k).map(v => Math.hypot(v.x, v.y)))))
    const core = kinds.find(k => kinds.every(o => o === k || within(k, o))) ?? { shape: 'circle' as const, size: { x: small, y: small }, rratio: 0, more: [], shift: { x: 0, y: 0 } }
    pads = list(core, layers, type)
    for (const [l, f] of forms) if (!sameForm(f, core)) pads.push(...list(f, [l, ...layers.filter(k => k === l.replace('.Cu', '.Mask'))], besides))
  }
  const q = pads[0]
  if ((type === 'thru' || type === 'np_thru') && dn[0] > 0) {
    const off = kinds.length < 2 ? shift : q.size && add(q.local, { x: -hole.x, y: -hole.y }), back = kinds.length < 2 ? off : rotate(off, -turn)
    q.drill = { d: dn[0], ...(dr.includes('oval') && dn[1] > 0 && Math.abs(dn[1] - dn[0]) > 1e-6 ? { w: dn[1] } : {}), ...(Math.hypot(back.x, back.y) > 1e-6 ? { off: { x: -back.x, y: -back.y } } : {}) }
  }
  // Loch ohne Hülse mit Kupferring: KiCad druckt den Ring auf jede Kupferlage – hier ein eigenes Pad ohne Netz um das Loch
  if (type === 'np_thru' && q.drill && cu.length && (q.size.x > q.drill.d + 0.02 || q.size.y > (q.drill.w ?? q.drill.d) + 0.02)) {
    const mask = layers.filter(l => l.endsWith('.Mask'))
    pads.push(...pads.map(({ drill: _, ...o }): Pad => ({ ...o, num: '', type: 'connect', net: 0, layers: [...cu, ...mask] })))
  }
  const unused = type === 'thru' && flag(p, 'remove_unused_layers', 4) ? cu.filter(l => !flag(p, 'keep_end_layers', 4) || (l !== c.copper[0] && l !== c.copper[c.copper.length - 1])) : []
  return { pads, prop: str(child(p, 'property')?.[1]), unused }
}
