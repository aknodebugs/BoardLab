// Footprints aus Maßen erzeugen (eigene Bauteile): zweipolig, zweireihig, vierseitig, Stiftleiste oder freie Pad-Tabelle.
import type { Footprint, Graphic, Pad, PadShape, Vec2 } from '../model'

export type FpKind = 'chip' | 'dual' | 'quad' | 'header' | 'free'
export interface FpSpecPad { num: string; x: number; y: number; w: number; h: number; shape: PadShape; drill: number }
/** Beschreibung eines eigenen Footprints – wird so gespeichert und lässt sich wieder bearbeiten. Maße in mm. */
export interface FpSpec {
  name: string; descr: string; kind: FpKind
  n: number           // Anzahl Pads (vierseitig: insgesamt ohne Mittelpad)
  rows: number        // Stiftleiste: Reihen
  pitch: number       // Rastermaß
  span: number        // Abstand der Pad-Mitten gegenüberliegender Reihen
  padW: number; padH: number
  drill: number       // > 0 = Durchsteckmontage
  ep: number          // Mittelpad (Kantenlänge), 0 = keins
  bodyW: number; bodyH: number
  pads: FpSpecPad[]   // nur bei kind 'free'
}
export const defaultFpSpec = (kind: FpKind): FpSpec => {
  const base = { name: '', descr: '', kind, rows: 1, ep: 0, drill: 0, pads: [] as FpSpecPad[] }
  if (kind === 'chip') return { ...base, n: 2, pitch: 0, span: 1.9, padW: 1.0, padH: 1.3, bodyW: 2.0, bodyH: 1.25 }
  if (kind === 'dual') return { ...base, n: 8, pitch: 1.27, span: 5.4, padW: 1.6, padH: 0.6, bodyW: 3.9, bodyH: 4.9 }
  if (kind === 'quad') return { ...base, n: 32, pitch: 0.5, span: 4.9, padW: 0.8, padH: 0.28, ep: 3.4, bodyW: 5, bodyH: 5 }
  if (kind === 'header') return { ...base, n: 4, pitch: 2.54, span: 2.54, padW: 1.7, padH: 1.7, drill: 1.0, bodyW: 0, bodyH: 0 }
  return { ...base, n: 0, pitch: 0, span: 0, padW: 1, padH: 1, bodyW: 4, bodyH: 4 }
}

const r3 = (v: number) => Math.round(v * 1000) / 1000
/** Pads laut Beschreibung (auch als Startpunkt für die freie Tabelle). */
export function specPads(s: FpSpec): FpSpecPad[] {
  const out: FpSpecPad[] = []
  const smd: PadShape = 'roundrect'
  const put = (num: number | string, x: number, y: number, w: number, h: number, shape: PadShape = smd, drill = s.drill) => out.push({ num: String(num), x: r3(x), y: r3(y), w, h, shape, drill })
  if (s.kind === 'free') return s.pads.map(p => ({ ...p }))
  if (s.kind === 'chip') { put(1, -s.span / 2, 0, s.padW, s.padH, s.drill ? 'circle' : smd); put(2, s.span / 2, 0, s.padW, s.padH, s.drill ? 'circle' : smd) }
  else if (s.kind === 'dual') {
    // ungerade Zahl nur, wo feststeht, wie sie sitzt: 3 = zwei links und eins rechts in der Mitte (SOT-23), 5 = drei links und zwei rechts außen (SOT-23-5)
    const k = s.n === 3 || s.n === 5 ? (s.n + 1) / 2 : Math.max(1, Math.floor(s.n / 2)), y0 = -(k - 1) * s.pitch / 2
    const right = s.n === 3 ? [0] : s.n === 5 ? [-y0, y0] : Array.from({ length: k }, (_, i) => -y0 - i * s.pitch)
    for (let i = 0; i < k; i++) put(i + 1, -s.span / 2, y0 + i * s.pitch, s.padW, s.padH, s.drill ? (i ? 'oval' : 'rect') : smd)
    right.forEach((y, i) => put(k + i + 1, s.span / 2, y, s.padW, s.padH, s.drill ? 'oval' : smd))
    if (s.ep > 0) put(k + right.length + 1, 0, 0, s.ep, s.ep, 'rect', 0)
  } else if (s.kind === 'quad') {
    const k = Math.max(1, Math.floor(s.n / 4)), o = -(k - 1) * s.pitch / 2, e = s.span / 2
    for (let i = 0; i < k; i++) put(i + 1, -e, o + i * s.pitch, s.padW, s.padH)
    for (let i = 0; i < k; i++) put(k + i + 1, o + i * s.pitch, e, s.padH, s.padW)
    for (let i = 0; i < k; i++) put(2 * k + i + 1, e, -o - i * s.pitch, s.padW, s.padH)
    for (let i = 0; i < k; i++) put(3 * k + i + 1, -o - i * s.pitch, -e, s.padH, s.padW)
    if (s.ep > 0) put(4 * k + 1, 0, 0, s.ep, s.ep, 'rect', 0)
  } else {
    const rows = Math.max(1, Math.min(4, Math.round(s.rows))), cols = Math.max(1, Math.ceil(s.n / rows))
    for (let i = 0; i < cols * rows && i < s.n; i++) { const c = Math.floor(i / rows), r = i % rows; put(i + 1, c * s.pitch, r * (s.span || s.pitch), s.padW, s.padH, i ? (s.drill ? 'circle' : smd) : 'rect') }
    // Mitte der Leiste in den Ursprung
    const cx = (cols - 1) * s.pitch / 2, cy = (rows - 1) * (s.span || s.pitch) / 2
    for (const p of out) { p.x = r3(p.x - cx); p.y = r3(p.y - cy) }
  }
  return out
}

/** Fertiger Footprint im Ursprung: Pads, Körperumriss (F.Fab), Bestückungsdruck neben den Pads, Markierung an Pad 1, Platzbedarf (F.CrtYd). */
export function genFootprint(s: FpSpec): Footprint {
  const sp = specPads(s)
  const pads: Pad[] = sp.map(p => {
    const at = { x: p.x, y: p.y }, thru = p.drill > 0
    return {
      num: p.num, type: thru ? 'thru' : 'smd', shape: p.shape, at, local: at, rot: 0, size: { x: p.w, y: p.h }, rratio: p.shape === 'roundrect' ? 0.25 : 0,
      drill: thru ? { d: p.drill } : undefined, layers: thru ? ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'] : ['F.Cu', 'F.Mask', 'F.Paste'], net: 0
    }
  })
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const p of sp) { x0 = Math.min(x0, p.x - p.w / 2); x1 = Math.max(x1, p.x + p.w / 2); y0 = Math.min(y0, p.y - p.h / 2); y1 = Math.max(y1, p.y + p.h / 2) }
  if (!sp.length) { x0 = y0 = -1; x1 = y1 = 1 }
  // Körper: angegeben oder (Stiftleiste, freie Form ohne Maß) um die Pads herum
  const bw = s.bodyW > 0 ? s.bodyW : x1 - x0 + 0.8, bh = s.bodyH > 0 ? s.bodyH : y1 - y0 + 0.8
  const bx = s.bodyW > 0 ? -bw / 2 : x0 - 0.4, by = s.bodyH > 0 ? -bh / 2 : y0 - 0.4
  const graphics: Graphic[] = []
  const rect = (layer: string, ax: number, ay: number, w: number, h: number, lw: number) => graphics.push({ layer, shape: { t: 'poly', pts: [{ x: ax, y: ay }, { x: ax + w, y: ay }, { x: ax + w, y: ay + h }, { x: ax, y: ay + h }], w: lw, fill: false } })
  rect('F.Fab', bx, by, bw, bh, 0.1)
  const ex0 = Math.min(x0, bx) - 0.25, ey0 = Math.min(y0, by) - 0.25, ex1 = Math.max(x1, bx + bw) + 0.25, ey1 = Math.max(y1, by + bh) + 0.25
  rect('F.CrtYd', ex0, ey0, ex1 - ex0, ey1 - ey0, 0.05)
  // Bestückungsdruck: Körperkanten, aber nur dort, wo kein Pad in der Nähe liegt. Gemessen wird bis zur Öffnung im Lötstopp:
  // 0,15 mm Abstand (Fertiger) + 0,05 mm Öffnung um das Pad + halbe Strichbreite, dazu etwas Luft
  const clear = 0.3, lw = 0.15
  const free = (a: Vec2, b: Vec2) => !sp.some(p => Math.max(a.x, b.x) > p.x - p.w / 2 - clear && Math.min(a.x, b.x) < p.x + p.w / 2 + clear && Math.max(a.y, b.y) > p.y - p.h / 2 - clear && Math.min(a.y, b.y) < p.y + p.h / 2 + clear)
  const edge = (a: Vec2, b: Vec2) => {
    // in kurze Stücke teilen und die freien wieder zusammenfassen
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.2))
    let start: Vec2 | null = null, last: Vec2 = a
    for (let i = 0; i < n; i++) {
      const p = { x: a.x + (b.x - a.x) * i / n, y: a.y + (b.y - a.y) * i / n }, q = { x: a.x + (b.x - a.x) * (i + 1) / n, y: a.y + (b.y - a.y) * (i + 1) / n }
      if (free(p, q)) { start ??= p; last = q } else if (start) { if (Math.hypot(last.x - start.x, last.y - start.y) > 0.3) graphics.push({ layer: 'F.SilkS', shape: { t: 'line', a: start, b: last, w: lw } }); start = null }
    }
    if (start && Math.hypot(last.x - start.x, last.y - start.y) > 0.3) graphics.push({ layer: 'F.SilkS', shape: { t: 'line', a: start, b: last, w: lw } })
  }
  const sx0 = bx - 0.1, sy0 = by - 0.1, sx1 = bx + bw + 0.1, sy1 = by + bh + 0.1
  edge({ x: sx0, y: sy0 }, { x: sx1, y: sy0 }); edge({ x: sx1, y: sy0 }, { x: sx1, y: sy1 }); edge({ x: sx1, y: sy1 }, { x: sx0, y: sy1 }); edge({ x: sx0, y: sy1 }, { x: sx0, y: sy0 })
  // Markierung an Pad 1: Punkt außerhalb des Platzbedarfs der Pads
  const p1 = sp[0]
  if (p1 && sp.length > 2) {
    const left = p1.x <= 0, mx = left ? Math.min(p1.x - p1.w / 2, sx0) - 0.45 : Math.max(p1.x + p1.w / 2, sx1) + 0.45
    graphics.push({ layer: 'F.SilkS', shape: { t: 'circle', c: { x: r3(mx), y: p1.y }, r: 0.12, w: 0.2, fill: false } })
  }
  return {
    ref: 'REF**', value: s.name, lib: 'Eigene:' + s.name, at: { x: 0, y: 0 }, rot: 0, side: 'top', pads, graphics, localGraphics: graphics,
    texts: [{ layer: 'F.SilkS', text: 'REF**', at: { x: 0, y: r3(ey0 - 0.9) }, rot: 0, size: 1, thickness: 0.15, mirror: false }],
    models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: pads.some(p => p.type === 'thru')
  }
}
/** Was an der Beschreibung nicht stimmt (leer = in Ordnung). */
export function fpSpecIssues(s: FpSpec): string[] {
  const out: string[] = [], sp = specPads(s)
  if (!s.name.trim()) out.push('Der Footprint braucht einen Namen.')
  if (!sp.length) out.push('Der Footprint hat keine Pads.')
  // Was sich nicht gleichmäßig verteilen lässt, fiele sonst still weg
  const made = sp.length - (s.ep > 0 && (s.kind === 'dual' || s.kind === 'quad') ? 1 : 0)
  if ((s.kind === 'dual' || s.kind === 'quad') && made !== s.n) out.push(s.kind === 'quad' ? `${s.n} Pads lassen sich nicht auf vier gleiche Seiten verteilen (es würden ${made}). Durch 4 teilbare Zahl eintragen oder „Freie Pad-Tabelle“ wählen.` : `${s.n} Pads lassen sich nicht auf zwei gleiche Reihen verteilen (es würden ${made}). Gerade Zahl eintragen oder „Freie Pad-Tabelle“ wählen und das fehlende Pad dort ergänzen.`)
  if (sp.some(p => !(p.w > 0 && p.h > 0))) out.push('Jedes Pad braucht Breite und Höhe.')
  if (sp.some(p => p.drill > 0 && p.drill >= Math.min(p.w, p.h))) out.push('Bohrung so groß wie das Pad – es bleibt kein Restring.')
  const seen = new Set<string>(); for (const p of sp) { if (p.num && seen.has(p.num)) { out.push(`Pad-Nummer ${p.num} kommt mehrfach vor.`); break } seen.add(p.num) }
  for (let i = 0; i < sp.length && out.length < 6; i++) for (let k = i + 1; k < sp.length; k++) {
    const a = sp[i], b = sp[k]
    if (Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 1e-6 && Math.abs(a.y - b.y) < (a.h + b.h) / 2 - 1e-6) { out.push(`Pad ${a.num} und Pad ${b.num} überlappen sich.`); i = sp.length; break }
  }
  return out
}
