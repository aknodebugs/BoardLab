// Anordnung der Anschlüsse eines Footprints: zwei Pads, zwei Reihen, vier Seiten, eine Reihe, Raster.
// Rein geometrisch und ohne Namen – die Grundlage der Gehäuseerkennung (packages.ts).
// Alle Maße in mm in Footprint-Koordinaten (unrotiert).
import { isPin, type Footprint, type Pad } from './model'
import { rotate } from './geom'

export interface Box { minX: number; minY: number; maxX: number; maxY: number }
/** Anschluss als Rechteck: Mitte und Ausdehnung entlang x und y des Footprints. */
export interface PinBox { x: number; y: number; w: number; h: number; p: Pad }
export type PinForm = 'none' | 'one' | 'two' | 'dual' | 'quad' | 'row' | 'grid' | 'other'

export interface PinLayout {
  /** Anschlüsse ohne Kühlfläche; doppelte Pads (gleiche Nummer, überlappend) sind zusammengefasst. */
  pins: PinBox[]
  /** Kühlflächen unter dem Körper */
  ep: PinBox[]
  thru: number
  smd: number
  form: PinForm
  /** two: Richtung von Pad zu Pad · dual/row: Richtung, in der die Reihe läuft */
  axis: 'x' | 'y'
  /** kleinster Abstand zweier Anschlüsse in einer Reihe (0 = unbekannt) */
  pitch: number
  /** Außenkanten aller Anschlüsse */
  outer: Box
  /** Außenmaß zwischen den Pad-Mitten */
  mid: Box
  /** Raum zwischen den inneren Kanten der Reihen (nur two, dual, quad) */
  inner?: Box
  /** übliche Pad-Länge quer zur Reihe bzw. zur Gehäusekante (nur dual, quad) */
  reach: number
}

export const boxOk = (b?: Box): b is Box => !!b && Number.isFinite(b.minX) && Number.isFinite(b.minY) && b.maxX > b.minX && b.maxY > b.minY
export const boxW = (b: Box) => b.maxX - b.minX
export const boxH = (b: Box) => b.maxY - b.minY
export const boxAt = (cx: number, cy: number, l: number, w: number): Box => ({ minX: cx - l / 2, maxX: cx + l / 2, minY: cy - w / 2, maxY: cy + w / 2 })
export const grown = (b: Box, d: number): Box => ({ minX: b.minX - d, minY: b.minY - d, maxX: b.maxX + d, maxY: b.maxY + d })
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0 }

function pinBox(p: Pad, frot: number): PinBox {
  const rel = p.rot - frot
  // Freiform: Umriss drehen und einrahmen; der Bezugspunkt liegt oft nicht in der Mitte
  if (p.poly && p.poly.length > 2) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const v of p.poly) {
      const q = rotate(v, rel)
      if (q.x < minX) minX = q.x; if (q.x > maxX) maxX = q.x
      if (q.y < minY) minY = q.y; if (q.y > maxY) maxY = q.y
    }
    if (maxX > minX && maxY > minY) return { x: p.local.x + (minX + maxX) / 2, y: p.local.y + (minY + maxY) / 2, w: maxX - minX, h: maxY - minY, p }
  }
  const a = rel * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a))
  const long = Math.max(p.size.x, p.size.y), short = Math.min(p.size.x, p.size.y)
  // runde und ovale Pads ragen schräg gestellt nicht über ihre Rundung hinaus
  const round = p.shape === 'circle' || p.shape === 'oval'
  const w = round ? short + (p.size.x >= p.size.y ? c : s) * (long - short) : c * p.size.x + s * p.size.y
  const h = round ? short + (p.size.x >= p.size.y ? s : c) * (long - short) : s * p.size.x + c * p.size.y
  return { x: p.local.x, y: p.local.y, w, h, p }
}

const touches = (a: PinBox, b: PinBox) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 + 0.01 && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + 0.01
function merge(a: PinBox, b: PinBox): PinBox {
  const minX = Math.min(a.x - a.w / 2, b.x - b.w / 2), maxX = Math.max(a.x + a.w / 2, b.x + b.w / 2)
  const minY = Math.min(a.y - a.h / 2, b.y - b.h / 2), maxY = Math.max(a.y + a.h / 2, b.y + b.h / 2)
  // das SMD-Pad bestimmt die Art: Durchkontaktierungen in einer Kühlfläche machen kein THT-Teil daraus
  const p = a.p.type === 'smd' ? a.p : b.p.type === 'smd' ? b.p : a.w * a.h >= b.w * b.h ? a.p : b.p
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2, w: maxX - minX, h: maxY - minY, p }
}

const edges = (pins: PinBox[]): Box => {
  const b: Box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (const p of pins) {
    b.minX = Math.min(b.minX, p.x - p.w / 2); b.maxX = Math.max(b.maxX, p.x + p.w / 2)
    b.minY = Math.min(b.minY, p.y - p.h / 2); b.maxY = Math.max(b.maxY, p.y + p.h / 2)
  }
  return b
}
const centres = (pins: PinBox[]): Box => {
  const b: Box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (const p of pins) { b.minX = Math.min(b.minX, p.x); b.maxX = Math.max(b.maxX, p.x); b.minY = Math.min(b.minY, p.y); b.maxY = Math.max(b.maxY, p.y) }
  return b
}

/** kleinster Abstand aufeinanderfolgender Werte, der kein Messrauschen ist */
function step(v: number[]): number {
  const s = [...v].sort((a, b) => a - b)
  let best = Infinity
  for (let i = 1; i < s.length; i++) { const d = s[i] - s[i - 1]; if (d > 0.15 && d < best) best = d }
  return Number.isFinite(best) ? Math.round(best * 1000) / 1000 : 0
}

export function pinLayout(f: Footprint): PinLayout {
  // gleiche Nummer und überlappend = ein Anschluss (Freiform aus Teilstücken, Kühlfläche mit Durchkontaktierungen)
  const byNum = new Map<string, PinBox[]>()
  for (const p of f.pads) {
    if (!isPin(p)) continue
    let b = pinBox(p, f.rot)
    if (!Number.isFinite(b.x + b.y + b.w + b.h)) continue
    const g = byNum.get(p.num)
    if (!g) { byNum.set(p.num, [b]); continue }
    for (let i = g.length - 1; i >= 0; i--) if (touches(g[i], b)) { b = merge(g[i], b); g.splice(i, 1) }
    g.push(b)
  }
  let pins = [...byNum.values()].flat()
  const ep: PinBox[] = []
  const smdPins = pins.filter(p => p.p.type !== 'thru')
  // Wärmevias mit eigener Nummer in einer größeren SMD-Fläche sind keine Anschlussbeine
  if (smdPins.length) pins = pins.filter(p => p.p.type !== 'thru' || !(p.p.drill && p.p.drill.d <= 0.55) || !smdPins.some(s => s.w * s.h > p.w * p.h * 1.5 && Math.abs(p.x - s.x) <= s.w / 2 && Math.abs(p.y - s.y) <= s.h / 2))
  if (smdPins.length >= 4) {
    const o = edges(smdPins), cx = (o.minX + o.maxX) / 2, cy = (o.minY + o.maxY) / 2, W = o.maxX - o.minX, H = o.maxY - o.minY
    const typical = median(smdPins.map(p => p.w * p.h))
    const inside = new Set(smdPins.filter(p => p.w * p.h > typical * 2.2 && Math.abs(p.x - cx) < W * 0.2 && Math.abs(p.y - cy) < H * 0.2 && (p.w < W * 0.93 || p.h < H * 0.93) && p.w < W * 1.25 && p.h < H * 1.25))
    if (inside.size && inside.size < smdPins.length - 2) {
      ep.push(...inside)
      // Durchkontaktierungen und Teilflächen innerhalb der Kühlfläche gehören dazu
      pins = pins.filter(p => !inside.has(p) && !ep.some(e => Math.abs(p.x - e.x) <= e.w / 2 && Math.abs(p.y - e.y) <= e.h / 2 && (p.p.type === 'thru' ? p.w < 1.2 : p.w * p.h < e.w * e.h)))
    }
  }
  const thru = pins.filter(p => p.p.type === 'thru').length, smd = pins.length - thru
  const outer = edges(pins), mid = centres(pins)
  const base = { pins, ep, thru, smd, outer, mid, pitch: 0, reach: 0 }
  if (!pins.length) return { ...base, form: 'none', axis: 'x' }
  if (pins.length === 1) return { ...base, form: 'one', axis: 'x' }
  const between = (axis: 'x' | 'y', a: PinBox[], b: PinBox[]): Box => axis === 'x'
    ? { minX: Math.max(...a.map(p => p.x + p.w / 2)), maxX: Math.min(...b.map(p => p.x - p.w / 2)), minY: outer.minY, maxY: outer.maxY }
    : { minX: outer.minX, maxX: outer.maxX, minY: Math.max(...a.map(p => p.y + p.h / 2)), maxY: Math.min(...b.map(p => p.y - p.h / 2)) }
  const spanX = mid.maxX - mid.minX, spanY = mid.maxY - mid.minY
  if (pins.length === 2) {
    const axis = spanX >= spanY ? 'x' : 'y'
    const [a, b] = axis === 'x' ? (pins[0].x <= pins[1].x ? pins : [pins[1], pins[0]]) : pins[0].y <= pins[1].y ? pins : [pins[1], pins[0]]
    return { ...base, form: 'two', axis, pitch: Math.hypot(spanX, spanY), inner: between(axis, [a], [b]), reach: axis === 'x' ? median(pins.map(p => p.w)) : median(pins.map(p => p.h)) }
  }
  // Randreihen: Mitte nahe am äußersten Wert – gemessen an der eigenen Größe, weil Eckpads oft kürzer sind
  const tolX = Math.max(0.12, median(pins.map(p => p.w)) * 0.35), tolY = Math.max(0.12, median(pins.map(p => p.h)) * 0.35)
  const L = pins.filter(p => p.x - mid.minX < Math.max(tolX, p.w * 0.3)), R = pins.filter(p => mid.maxX - p.x < Math.max(tolX, p.w * 0.3))
  const T = pins.filter(p => p.y - mid.minY < Math.max(tolY, p.h * 0.3)), B = pins.filter(p => mid.maxY - p.y < Math.max(tolY, p.h * 0.3))
  const n = pins.length
  if (spanY <= tolY * 1.01) return { ...base, form: 'row', axis: 'x', pitch: step(pins.map(p => p.x)), reach: median(pins.map(p => p.h)) }
  if (spanX <= tolX * 1.01) return { ...base, form: 'row', axis: 'y', pitch: step(pins.map(p => p.y)), reach: median(pins.map(p => p.w)) }
  const inL = new Set(L), inR = new Set(R), inT = new Set(T), inB = new Set(B)
  const cols = pins.every(p => inL.has(p) || inR.has(p)), rows = pins.every(p => inT.has(p) || inB.has(p))
  const dual = (axis: 'x' | 'y'): PinLayout => {
    const [a, b] = axis === 'y' ? [L, R] : [T, B]
    const along = (p: PinBox) => axis === 'y' ? p.y : p.x
    const pitch = [step(a.map(along)), step(b.map(along))].filter(v => v > 0)
    return { ...base, form: 'dual', axis, pitch: pitch.length ? Math.min(...pitch) : 0, inner: between(axis === 'y' ? 'x' : 'y', a, b), reach: median(pins.map(p => axis === 'y' ? p.w : p.h)) }
  }
  if (cols && rows) {
    // Vierergruppe: längliche Pads zeigen von der Reihe weg; sonst liegen die Reihen am größeren Abstand
    const elong = median(pins.map(p => p.w / p.h))
    return dual(elong > 1.12 ? 'y' : elong < 0.89 ? 'x' : spanX >= spanY ? 'y' : 'x')
  }
  if (cols) return dual('y')
  if (rows) return dual('x')
  const ring = pins.filter(p => inL.has(p) || inR.has(p) || inT.has(p) || inB.has(p)).length
  const midT = T.filter(p => !inL.has(p) && !inR.has(p)).length, midB = B.filter(p => !inL.has(p) && !inR.has(p)).length
  const midL = L.filter(p => !inT.has(p) && !inB.has(p)).length, midR = R.filter(p => !inT.has(p) && !inB.has(p)).length
  if (ring >= n * 0.9 && midT && midB && midL && midR) {
    const minX = Math.max(...L.filter(p => !inT.has(p) && !inB.has(p)).map(p => p.x + p.w / 2)), maxX = Math.min(...R.filter(p => !inT.has(p) && !inB.has(p)).map(p => p.x - p.w / 2))
    const minY = Math.max(...T.filter(p => !inL.has(p) && !inR.has(p)).map(p => p.y + p.h / 2)), maxY = Math.min(...B.filter(p => !inL.has(p) && !inR.has(p)).map(p => p.y - p.h / 2))
    const steps = [step(L.map(p => p.y)), step(R.map(p => p.y)), step(T.map(p => p.x)), step(B.map(p => p.x))].filter(v => v > 0)
    return { ...base, form: 'quad', axis: 'x', pitch: steps.length ? Math.min(...steps) : 0, inner: { minX, maxX, minY, maxY }, reach: median([...L.map(p => p.w), ...R.map(p => p.w), ...T.map(p => p.h), ...B.map(p => p.h)]) }
  }
  const xs = distinct(pins.map(p => p.x)), ys = distinct(pins.map(p => p.y))
  const pitch = Math.min(step(xs) || Infinity, step(ys) || Infinity)
  const axis = spanX >= spanY ? 'x' : 'y'
  if (n >= 4 && xs.length >= 2 && ys.length >= 2 && n >= xs.length * ys.length * 0.45 && Number.isFinite(pitch)) return { ...base, form: 'grid', axis, pitch }
  return { ...base, form: 'other', axis, pitch: Number.isFinite(pitch) ? pitch : 0 }
}

function distinct(v: number[]): number[] {
  const s = [...v].sort((a, b) => a - b), out: number[] = []
  for (const x of s) if (!out.length || x - out[out.length - 1] > 0.12) out.push(x)
  return out
}
