// Altium: Zeichenobjekte (Bahnen, Pads, Texte …) aus der Binärdatei oder aus der Textfassung („PCB ASCII File", so
// exportiert auch EasyEDA) in einer gemeinsamen Form. Maße in mm, y nach unten; Winkel in Grad gegen den Uhrzeigersinn.
import type { Vec2 } from '../model'
import { DEG } from '../geom'
import { REC, num, parseProps, text1252, truthy, unit, type Part, type PcbFile, type Props } from './pcbFile'

const U = 2.54e-6 // 1/10000 mil → mm
/** Gemeinsame Angaben: Lagen-Nummer, Sperrobjekt (mit den Verboten als Bits), Index von Netz, Polygon und Bauteil (−1 = keins) */
export interface PBase { layer: number; keep: boolean; restrict: number; net: number; poly: number; comp: number }
export interface PTrack extends PBase { a: Vec2; b: Vec2; w: number }
export interface PArc extends PBase { c: Vec2; r: number; sa: number; ea: number; w: number }
export interface PVia { net: number; at: Vec2; d: number; drill: number; from: number; to: number; tentTop: boolean; tentBottom: boolean; /** eigene Lötstopp-Aufweitung */ maskTop?: number; maskBottom?: number; /** Durchmesser je Lage (1–32), wenn verschieden */ sizes?: number[] }
/** Pad-Form: 1 = rund/oval, 2 = eckig, 3 = achteckig, 9 = eckig mit runden Ecken (rr = Radius durch kurze Seite); andere kennt BoardLab nicht */
export interface PForm { w: number; h: number; shape: number; rr: number }
export interface PPad extends PBase {
  num: string; at: Vec2; rot: number; hole: number; plated: boolean; holeShape: number; slot: number; slotRot: number
  tentTop: boolean; tentBottom: boolean; mask?: number; paste?: number
  /** Form je Lagen-Nummer; off = Versatz der Form zur Bohrung im Pad-System */
  form(layer: number): PForm; off(layer: number): Vec2
}
export interface PText extends PBase { text: string; at: Vec2; rot: number; mirror: boolean; height: number; stroke: number; trueType: boolean; barcode: boolean; font: string; bold: boolean; inverted: boolean; margin: number; box?: Vec2; designator: boolean; comment: boolean }
export interface PFill extends PBase { p1: Vec2; p2: Vec2; rot: number }
/** kind: 0 Kupfer/Fläche, 1 Aussparung für Polygone, 2 gestrichelter Umriss, 4 Vertiefung */
export interface PRegion extends PBase { kind: number; cutout: boolean; outline: Vec2[]; holes: Vec2[][]; props: Props }
export interface PcbObjects { tracks: PTrack[]; arcs: PArc[]; vias: PVia[]; pads: PPad[]; texts: PText[]; fills: PFill[]; regions: PRegion[]; bodies: PRegion[]; /** Aussparungen in Flächen, deren Umriss die Textfassung nicht nennt */ lostHoles: number }

const LAYER_ID: Record<string, number> = { TOP: 1, BOTTOM: 32, TOPOVERLAY: 33, BOTTOMOVERLAY: 34, TOPPASTE: 35, BOTTOMPASTE: 36, TOPSOLDER: 37, BOTTOMSOLDER: 38, DRILLGUIDE: 55, KEEPOUT: 56, DRILLDRAWING: 73, MULTILAYER: 74 }
/** Lagenname der Eigenschaften („TOP", „MID3", „PLANE1", „MECHANICAL13") → Lagen-Nummer; 0 = unbekannt */
export function layerId(s: string | undefined): number {
  const n = (s ?? '').trim().toUpperCase(), m = /^(MID|PLANE|INTERNALPLANE|MECHANICAL)(\d+)$/.exec(n)
  if (!m) return LAYER_ID[n] ?? 0
  const k = +m[2]
  return m[1] === 'MID' ? (k <= 30 ? k + 1 : 0) : m[1] === 'MECHANICAL' ? (k <= 16 ? 56 + k : 0) : k <= 16 ? 38 + k : 0
}

/** Kantenzug aus VX0/VY0, KIND0 (1 = Bogen um CX/CY mit R, SA, EA) … in mm, y nach unten. Bögen werden aufgelöst. */
export function contour(p: Props, pre = ''): Vec2[] {
  const vs: { x: number; y: number; round: boolean; cx: number; cy: number; r: number; sa: number; ea: number }[] = [], out: Vec2[] = []
  for (let i = 0; p[`${pre}VX${i}`] !== undefined && p[`${pre}VY${i}`] !== undefined; i++) vs.push({
    x: unit(p[`${pre}VX${i}`]), y: unit(p[`${pre}VY${i}`]), round: Math.round(num(p[`${pre}KIND${i}`])) !== 0,
    cx: unit(p[`${pre}CX${i}`]), cy: unit(p[`${pre}CY${i}`]), r: unit(p[`${pre}R${i}`]), sa: num(p[`${pre}SA${i}`]), ea: num(p[`${pre}EA${i}`])
  })
  // Der letzte Eintrag schließt den Umriss (Wiederholung des ersten Punkts, manchmal leer)
  const n0 = vs.length, last = vs[n0 - 1]
  if (n0 > 3 && !last.round && (Math.hypot(vs[0].x - last.x, vs[0].y - last.y) < 1e-6 || (last.x === 0 && last.y === 0))) vs.pop()
  for (let i = 0; i < vs.length; i++) {
    const v = vs[i], nx = vs[(i + 1) % vs.length]
    out.push({ x: v.x, y: -v.y })
    if (!v.round || v.r <= 0) continue
    // Bogen von v nach nx um (cx, cy); Altium-Winkel laufen gegen den Uhrzeigersinn (y nach oben)
    const a0 = Math.atan2(v.y - v.cy, v.x - v.cx), a1 = Math.atan2(nx.y - v.cy, nx.x - v.cx)
    const dS = Math.abs(((a0 / DEG - v.sa) % 360 + 540) % 360 - 180), dE = Math.abs(((a0 / DEG - v.ea) % 360 + 540) % 360 - 180)
    let d = a1 - a0
    if (dS <= dE) { while (d <= 1e-9) d += 2 * Math.PI } else { while (d >= -1e-9) d -= 2 * Math.PI }
    const n = Math.min(400, Math.max(3, Math.ceil(Math.abs(d) * v.r / 0.15)))
    for (let k = 1; k < n; k++) { const a = a0 + d * k / n; out.push({ x: v.cx + v.r * Math.cos(a), y: -(v.cy + v.r * Math.sin(a)) }) }
  }
  while (out.length > 3 && Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) < 1e-4) out.pop()
  return out
}

const same = <T>(v: T) => () => v
const NOOFF = same<Vec2>({ x: 0, y: 0 })

export function readObjects(file: PcbFile): PcbObjects {
  return file.ascii ? fromText(file) : fromBinary(file)
}

function fromBinary(file: PcbFile): PcbObjects {
  const out: PcbObjects = { tracks: [], arcs: [], vias: [], pads: [], texts: [], fills: [], regions: [], bodies: [], lostHoles: 0 }
  const idx = (v: number) => v === 0xffff ? -1 : v
  const base = (dv: DataView, o: number): PBase => ({ layer: dv.getUint8(o), keep: dv.getUint8(o + 2) === 2, restrict: 0x1f, net: idx(dv.getUint16(o + 3, true)), poly: idx(dv.getUint16(o + 5, true)), comp: idx(dv.getUint16(o + 7, true)) })
  const len = (dv: DataView, o: number) => dv.getInt32(o, true) * U
  const pos = (dv: DataView, o: number): Vec2 => ({ x: len(dv, o), y: -len(dv, o + 4) })

  file.records('Tracks6', (type, [s], _b, dv) => {
    if (type !== REC.TRACK || s.len < 33) return
    const o = s.o, b = base(dv, o); if (b.keep && s.len >= 45) b.restrict = dv.getUint8(o + 41) || 0x1f
    out.tracks.push({ ...b, a: pos(dv, o + 13), b: pos(dv, o + 21), w: len(dv, o + 29) })
  })
  file.records('Arcs6', (type, [s], _b, dv) => {
    if (type !== REC.ARC || s.len < 45) return
    const o = s.o
    out.arcs.push({ ...base(dv, o), c: pos(dv, o + 13), r: len(dv, o + 21), sa: dv.getFloat64(o + 25, true), ea: dv.getFloat64(o + 33, true), w: len(dv, o + 41) })
  })
  file.records('Vias6', (type, [s], _b, dv) => {
    if (type !== REC.VIA || s.len < 31) return
    const o = s.o, fl = dv.getUint8(o + 1), d = len(dv, o + 21), manual = s.len > 74 && (dv.getUint8(o + 66) & 2) !== 0
    const top = manual ? len(dv, o + 54) : undefined, back = manual && s.len >= 246 && !(dv.getUint8(o + 241) & 1) ? len(dv, o + 242) : top
    const mode = s.len >= 75 + 128 ? dv.getUint8(o + 74) : 0
    out.vias.push({
      net: idx(dv.getUint16(o + 3, true)), at: pos(dv, o + 13), d, drill: len(dv, o + 25), from: dv.getUint8(o + 29), to: dv.getUint8(o + 30), tentTop: (fl & 0x20) !== 0, tentBottom: (fl & 0x40) !== 0,
      maskTop: top, maskBottom: back, ...(mode ? { sizes: Array.from({ length: 32 }, (_, i) => len(dv, o + 75 + 4 * i)) } : {})
    })
  })
  file.records('Pads6', (type, subs, b, dv) => {
    if (type !== REC.PAD || subs.length < 6 || subs[4].len < 110) return
    const o = subs[4].o, x = subs[5].len >= 596 ? subs[5].o : -1, bs = base(dv, o), fl = dv.getUint8(o + 1), mode = dv.getUint8(o + 62)
    // Lagen in der Tabelle: 0 = oben, 1–30 = innen, 31 = unten
    const slotOf = (id: number) => id === 32 ? 31 : id >= 2 && id <= 31 ? id - 1 : 0
    const form = (id: number): PForm => {
      const k = mode === 0 ? 0 : slotOf(id), part = mode === 0 || k === 0 ? 0 : k === 31 ? 2 : 1
      let w = len(dv, o + 21 + 8 * part), h = len(dv, o + 25 + 8 * part), shape = dv.getUint8(o + 49 + part), rr = 0.25
      if (x >= 0) {
        if (mode === 2 && k >= 1 && k <= 29) { w = len(dv, x + 4 * (k - 1)); h = len(dv, x + 116 + 4 * (k - 1)); shape = dv.getUint8(x + 232 + k - 1) || shape }
        if (dv.getUint8(x + 532 + k) === 9) { shape = 9; rr = Math.min(0.5, dv.getUint8(x + 564 + k) / 200) }
      }
      return { w, h, shape, rr }
    }
    out.pads.push({
      ...bs, keep: false, num: subs[0].len > 0 ? text1252(b, subs[0].o + 1, b[subs[0].o]) : '', at: pos(dv, o + 13), rot: dv.getFloat64(o + 52, true), hole: len(dv, o + 45), plated: dv.getUint8(o + 60) !== 0,
      holeShape: x >= 0 ? dv.getUint8(x + 262) : 0, slot: x >= 0 ? len(dv, x + 263) : 0, slotRot: x >= 0 ? dv.getFloat64(x + 267, true) : 0, tentTop: (fl & 0x20) !== 0, tentBottom: (fl & 0x40) !== 0,
      mask: dv.getUint8(o + 102) === 2 ? len(dv, o + 90) : undefined, paste: dv.getUint8(o + 101) === 2 ? len(dv, o + 86) : undefined, form,
      off: x < 0 ? NOOFF : id => { const k = mode === 0 ? 0 : slotOf(id); return { x: len(dv, x + 275 + 4 * k), y: -len(dv, x + 403 + 4 * k) } }
    })
  })

  // Sonderzeichen stehen als Zeichennummern in einer eigenen Tabelle
  const wide = new Map<number, string>()
  for (const w of file.props('WideStrings6')) for (const [k, v] of Object.entries(w)) { const m = /^ENCODEDTEXT(\d+)$/.exec(k); if (m) wide.set(+m[1], v.split(',').filter(Boolean).map(c => String.fromCharCode(+c)).join('')) }
  file.records('Texts6', (type, subs, b, dv) => {
    if (type !== REC.TEXT || subs.length < 2 || subs[0].len < 40) return
    const o = subs[0].o, n = subs[0].len
    let text = subs[1].len > 0 ? text1252(b, subs[1].o + 1, b[subs[1].o]) : '', font = ''
    if (n >= 119) { const ws = wide.get(dv.getUint32(o + 115, true)); if (ws !== undefined && (ws.length >= text.length || /[^\x00-\x7f]/.test(ws))) text = ws }
    if (n >= 110) for (let i = 0; i < 32; i++) { const c = dv.getUint16(o + 46 + 2 * i, true); if (!c) break; font += String.fromCharCode(c) }
    const kind = n >= 44 ? dv.getUint8(o + 43) : 0, rect = n >= 133 && dv.getUint8(o + 123) !== 0
    out.texts.push({
      ...base(dv, o), text, at: pos(dv, o + 13), height: len(dv, o + 21), rot: dv.getFloat64(o + 27, true), mirror: dv.getUint8(o + 35) !== 0, stroke: len(dv, o + 36),
      designator: n >= 42 && dv.getUint8(o + 41) !== 0, comment: n >= 42 && dv.getUint8(o + 40) !== 0, trueType: kind === 1, barcode: kind === 2, bold: n >= 45 && dv.getUint8(o + 44) !== 0, font,
      inverted: n >= 111 && dv.getUint8(o + 110) !== 0, margin: n >= 115 ? len(dv, o + 111) : 0, ...(rect ? { box: { x: len(dv, o + 124), y: len(dv, o + 128) } } : {})
    })
  })
  file.records('Fills6', (type, [s], _b, dv) => {
    if (type !== REC.FILL || s.len < 37) return
    const o = s.o, b = base(dv, o); if (b.keep && s.len >= 47) b.restrict = dv.getUint8(o + 46) || 0x1f
    out.fills.push({ ...b, p1: pos(dv, o + 13), p2: pos(dv, o + 21), rot: dv.getFloat64(o + 29, true) })
  })
  const region = (s: Part, b: Uint8Array, dv: DataView): PRegion | undefined => {
    const o = s.o; if (s.len < 22) return undefined
    const holeCount = dv.getUint16(o + 14, true), plen = dv.getUint32(o + 18, true); if (22 + plen + 4 > s.len) return undefined
    const props = parseProps(text1252(b, o + 22, plen)), end = o + s.len
    let q = o + 22 + plen
    const ring = (): Vec2[] | undefined => {
      if (q + 4 > end) return undefined
      const n = dv.getUint32(q, true); q += 4
      if (n > 2_000_000 || q + n * 16 > end) return undefined
      const pts: Vec2[] = []
      for (let i = 0; i < n; i++, q += 16) { const p = { x: dv.getFloat64(q, true) * U, y: -dv.getFloat64(q + 8, true) * U }; if (Number.isFinite(p.x) && Number.isFinite(p.y)) pts.push(p) }
      return pts
    }
    const outline = ring(); if (!outline) return undefined
    const holes: Vec2[][] = []
    for (let i = 0; i < holeCount; i++) { const h = ring(); if (!h) break; if (h.length >= 3) holes.push(h) }
    const bs = base(dv, o); if (bs.keep) bs.restrict = Math.round(num(props.KEEPOUTRESTRIC, 0x1f)) || 0x1f
    return { ...bs, kind: Math.round(num(props.KIND, 0)), cutout: truthy(props.ISBOARDCUTOUT), outline, holes, props }
  }
  file.records('Regions6', (type, [s], b, dv) => { if (type !== REC.REGION) return; const r = region(s, b, dv); if (r && r.outline.length >= 3) out.regions.push(r) })
  file.records('ComponentBodies6', (type, [s], b, dv) => { if (type !== REC.BODY) return; const r = region(s, b, dv); if (r) out.bodies.push(r) })
  return out
}

/** Textfassung: jedes Objekt ist ein Satz Eigenschaften. Zahlen ohne Einheit sind mil. */
function fromText(file: PcbFile): PcbObjects {
  const out: PcbObjects = { tracks: [], arcs: [], vias: [], pads: [], texts: [], fills: [], regions: [], bodies: [], lostHoles: 0 }
  const ref = (v: string | undefined) => { const n = Math.round(num(v, -1)); return n >= 0 && n < 0xffff ? n : -1 }
  const base = (p: Props): PBase => ({ layer: layerId(p.LAYER), keep: truthy(p.KEEPOUT), restrict: Math.round(num(p.KEEPOUTRESTRIC, 0x1f)) || 0x1f, net: ref(p.NET), poly: ref(p.POLYGON), comp: ref(p.COMPONENT) })
  const P = (x: string | undefined, y: string | undefined): Vec2 => ({ x: unit(x), y: -unit(y) })
  for (const p of file.props('Tracks6')) out.tracks.push({ ...base(p), a: P(p.X1, p.Y1), b: P(p.X2, p.Y2), w: unit(p.WIDTH) })
  for (const p of file.props('Arcs6')) out.arcs.push({ ...base(p), c: P(p['LOCATION.X'], p['LOCATION.Y']), r: unit(p.RADIUS), sa: num(p.STARTANGLE), ea: num(p.ENDANGLE, 360), w: unit(p.WIDTH) })
  for (const p of file.props('Vias6')) {
    const d = unit(p.DIAMETER) || unit(p.TOPLAYERSIZE), manual = /manual/i.test(p.SOLDERMASKEXPANSIONMODE ?? '') ? unit(p.SOLDERMASKEXPANSION_MANUAL) : undefined
    const at = (i: number) => unit(i === 0 ? p.TOPLAYERSIZE : i === 31 ? p.BOTTOMLAYERSIZE : p[`MIDLAYER${i}SIZE`] ?? p.MIDLAYER1SIZE, d)
    out.vias.push({
      net: ref(p.NET), at: P(p.X, p.Y), d, drill: unit(p.HOLESIZE), from: layerId(p.STARTLAYER) || 1, to: layerId(p.ENDLAYER) || 32, tentTop: truthy(p.TENTINGTOP), tentBottom: truthy(p.TENTINGBOTTOM), maskTop: manual, maskBottom: manual,
      ...(Math.round(num(p.PADMODE)) ? { sizes: Array.from({ length: 32 }, (_, i) => at(i)) } : {})
    })
  }
  const code = (s = 'ROUND') => /ROUNDED|ROUNDRECT/i.test(s) ? 9 : /RECT/i.test(s) ? 2 : /OCT/i.test(s) ? 3 : /ROUND|CIRC|OVAL/i.test(s) ? 1 : -1
  const corner = (pct: string | undefined, d = 0.25) => pct === undefined ? d : Math.min(0.5, num(pct) / 200)
  for (const p of file.props('Pads6')) {
    const mode = Math.round(num(p.PADMODE)), one: PForm = { w: unit(p.XSIZE) || unit(p.TOPXSIZE), h: unit(p.YSIZE) || unit(p.TOPYSIZE), shape: code(p.SHAPE ?? p.TOPSHAPE), rr: corner(p.TOPLAYERCRPCT) }
    const of = (k: string, pct: string | undefined): PForm => ({ w: unit(p[k + 'XSIZE']) || one.w, h: unit(p[k + 'YSIZE']) || one.h, shape: p[k + 'SHAPE'] ? code(p[k + 'SHAPE']) : one.shape, rr: corner(pct, one.rr) })
    const mid = of('MID', p.MIDLAYER1CRPCT), bot = of('BOT', p.BOTTOMLAYERCRPCT), off = P(p.PADXOFFSET0, p.PADYOFFSET0)
    // EasyEDA schreibt an gedrehten Bauteilen Rundungsreste von wenigen Nanometern als Versatz
    const shift = Math.hypot(off.x, off.y) > 0.002 ? off : { x: 0, y: 0 }
    out.pads.push({
      ...base(p), keep: false, num: p.NAME ?? '', at: P(p.X, p.Y), rot: num(p.ROTATION), hole: unit(p.HOLESIZE), plated: truthy(p.PLATED, true), holeShape: Math.round(num(p.HOLETYPE)), slot: unit(p.HOLEWIDTH), slotRot: num(p.HOLEROTATION),
      tentTop: truthy(p.TENTINGTOP), tentBottom: truthy(p.TENTINGBOTTOM), mask: /manual/i.test(p.SOLDERMASKEXPANSIONMODE ?? '') ? unit(p.SOLDERMASKEXPANSION_MANUAL) : undefined, paste: /manual/i.test(p.PASTEMASKEXPANSIONMODE ?? '') ? unit(p.PASTEMASKEXPANSION_MANUAL) : undefined,
      form: id => mode === 0 || id === 1 ? one : id === 32 ? bot : mid, off: same(shift)
    })
  }
  for (const p of file.props('Texts6')) {
    const wide = p.WIDESTRING ? p.WIDESTRING.split(',').map(Number).filter(n => n > 0 && n <= 0xffff).map(n => String.fromCharCode(n)).join('') : ''
    out.texts.push({
      ...base(p), text: wide || (p.TEXT ?? ''), at: P(p.X, p.Y), height: unit(p.HEIGHT), rot: num(p.ROTATION), mirror: truthy(p.MIRROR), stroke: unit(p.WIDTH), designator: truthy(p.DESIGNATOR), comment: truthy(p.COMMENT),
      trueType: truthy(p.USETTFONTS), barcode: false, bold: truthy(p.BOLD), font: p.FONTNAME ?? '', inverted: truthy(p.INVERTED), margin: unit(p.INVERTEDTTTEXTBORDER)
    })
  }
  for (const p of file.props('Fills6')) out.fills.push({ ...base(p), p1: P(p.X1, p.Y1), p2: P(p.X2, p.Y2), rot: num(p.ROTATION) })
  const region = (p: Props): PRegion => {
    const n = Math.round(num(p.HOLECOUNT)), holes: Vec2[][] = []
    for (let i = 0; i < n; i++) { const h = contour(p, `HOLE${i}`); if (h.length >= 3) holes.push(h); else out.lostHoles++ }
    return { ...base(p), kind: Math.round(num(p.KIND, 0)), cutout: truthy(p.ISBOARDCUTOUT), outline: contour(p), holes, props: p }
  }
  for (const p of file.props('Regions6')) { const r = region(p); if (r.outline.length >= 3) out.regions.push(r) }
  for (const p of file.props('ComponentBodies6')) out.bodies.push(region(p))
  return out
}
