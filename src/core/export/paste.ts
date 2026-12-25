// Lotpasten-Schablone: Öffnung je Pad. Normale Pads bekommen das Pad (optional um einen Rand verkleinert),
// große Wärme-/Masse-Pads (QFN/DFN-Exposed-Pad, DPAK-Fahne …) ein Fenstergitter („window pane") mit
// rund 50–65 % Bedeckung – volle Paste auf großen Flächen lässt das Bauteil aufschwimmen und erzeugt Lunker.
// Eigene Öffnungen der Datei haben Vorrang. Keine Paste auf Durchsteck-Pads, Passermarken, Prüfpunkten und nicht bestückten Teilen (DNP).
import type { Board, Footprint, Graphic, Pad, Vec2 } from '../model'
import { isFiducial, isTestPoint } from '../model'
import { customPad, evenOdd, keyhole, offsetLoops, padOutline, pointInPoly, polyArea, rotate, shapeAreas } from '../geom'

export interface PasteOptions {
  /** Rand je Seite in mm wie in KiCad: negativ = Öffnung kleiner als das Pad. Standard 0. */
  pasteMargin?: number
  /** Ziel-Bedeckung großer Pads (Anteil der Kupferfläche), Standard 0,57 */
  coverage?: number
  /** ab dieser Padfläche (mm²) kommt ein großes Pad für das Fenstergitter in Frage, Standard 4 */
  largeArea?: number
}

export interface PasteAperture {
  side: 'F' | 'B'
  ref: string
  /** Bauteil des Pads; der Bezeichner allein ist auf Nutzen nicht eindeutig. Fehlt nur bei Öffnungen, die auf keinem Pad liegen. */
  f?: Footprint
  /** Quell-Pad (Kupfer) */
  pad: Pad
  /** Öffnungen in der Schablone, als Pads beschrieben (Lage, Form, Größe, Drehung) */
  apertures: Pad[]
  /** Fenstergitter statt voller Öffnung */
  windowed: boolean
  /** Pastenfläche / Kupferfläche */
  coverage: number
}

/** Name, der ein Wärme-/Masse-Pad (Exposed Pad) eindeutig bezeichnet. „0" oder gar kein Name tut das nicht: So heißen auch
 *  Haltelaschen von Steckern. */
const THERMAL_NAME = /^(EP|EPAD|TAB|THERMAL|GND_?PAD|SLUG|\d+_?EP)$/i
/** Gehäuse mit großem Wärmepad. */
const THERMAL_LIB = /QFN|DFN|[^A-Z]SON|WSON|VSON|TSON|PowerPAK|PowerPAD|HTSSOP|HSOP|PowerSO|TO-252|DPAK|TO-263|D2PAK|TO-268|SOT-223|LGA|SO-8EP|EP\b|ThermalVia/i

export const padArea = (p: Pad): number => Math.abs(polyArea(padOutline({ ...p, at: { x: 0, y: 0 }, rot: 0 })))

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0 }

/** Liegt das Pad zwischen den anderen, also unter dem Gehäuse? (Mitte im Innern der Hülle um die übrigen Padmitten) */
function between(p: Pad, others: Pad[]): boolean {
  // von der Padmitte aus gesehen darf es keine Richtung geben, in der auf einer ganzen Seite kein anderes Pad liegt
  const w = others.map(q => ({ x: q.at.x - p.at.x, y: q.at.y - p.at.y })).filter(v => Math.hypot(v.x, v.y) > 0.05).map(v => Math.atan2(v.y, v.x)).sort((a, b) => a - b)
  return w.length > 2 && w.every((a, i) => (i ? a - w[i - 1] : a - w[w.length - 1] + 2 * Math.PI) < Math.PI - 0.05)
}
/**
 * Großes Wärme-/Masse-Pad, dessen Paste aufgeteilt wird: das Pad unter dem Gehäuse (QFN, SO mit Wärmepad) oder die eine
 * große Fahne gegenüber den Beinen (DPAK, SOT-223). Haltelaschen von Steckern, Schirmlaschen und die Hauptanschlüsse von
 * Strommesswiderständen liegen außen und kommen paarweise – sie brauchen ihr ganzes Lot.
 */
export function isThermalPad(f: Footprint, p: Pad, largeArea = 4): boolean {
  if (p.type !== 'smd' || p.shape === 'circle') return false
  const a = padArea(p)
  if (a <= largeArea) return false
  if (THERMAL_NAME.test(p.num)) return true
  const others = f.pads.filter(q => q !== p && q.type === 'smd' && hasCu(q)), areas = others.map(padArea)
  if (!others.length) return false
  // Zweipolige Teile (Elko, 2512) haben gleich große Pads – kein Wärmepad
  const ratio = a / median(areas)
  if (THERMAL_LIB.test(f.lib)) return ratio >= 1.5
  return ratio >= 2.5 && f.pads.length >= 3 && (between(p, others) || !areas.some(x => x > 0.6 * a))
}

/**
 * Fenstergitter in einem Pad: n × m rechteckige Öffnungen, gleichmäßig verteilt, Stege ≥ 0,2 mm.
 * Bedeckung = s², s = Anteil der Öffnungen an Breite bzw. Höhe.
 */
function windowPane(p: Pad, w: number, h: number, target: number): Pad[] {
  const area = padArea(p)
  const s = Math.min(0.95, Math.sqrt(target * area / (w * h)))
  const minWeb = 0.2, maxCell = 2.0
  const count = (len: number) => {
    let n = Math.max(2, Math.ceil(len * s / maxCell))
    while (n > 1 && len / n * (1 - s) < minWeb) n--
    return n
  }
  const nx = count(w), ny = count(h)
  const px = w / nx, py = h / ny, ax = px * s, ay = py * s
  const out: Pad[] = []
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const loc = { x: -w / 2 + px * (i + 0.5), y: -h / 2 + py * (j + 0.5) }
    const o = rotate(loc, p.rot)
    // eigene Pad-Form: nur Fenster, die ganz auf dem Kupfer liegen
    if (p.poly && ![[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([a, b]) => pointInPoly(loc.x + a * ax / 2, loc.y + b * ay / 2, p.poly!))) continue
    out.push({ ...p, shape: 'rect', rratio: 0, poly: undefined, size: { x: ax, y: ay }, at: { x: p.at.x + o.x, y: p.at.y + o.y }, local: { x: p.local.x + loc.x, y: p.local.y + loc.y }, drill: undefined })
  }
  return out
}

/**
 * Öffnung eines Pads mit Rand. Der Anteil gilt je Achse, der feste Rand rundum. Eine eigene Form kann beim Verkleinern in
 * mehrere Stücke zerfallen – jedes ist dann eine eigene Öffnung.
 */
function withMargin(p: Pad, margin: number, ratio: number): Pad[] {
  if (!margin && !ratio) return [p]
  if (!p.poly) return [{ ...p, size: { x: p.size.x * (1 + 2 * ratio) + 2 * margin, y: p.size.y * (1 + 2 * ratio) + 2 * margin } }]
  const k = 1 + 2 * ratio, scaled = p.poly.map(q => ({ x: q.x * k, y: q.y * k }))
  return (margin ? evenOdd(offsetLoops([scaled], margin)) : [{ outer: scaled, holes: [] }]).filter(a => Math.abs(polyArea(a.outer)) > 1e-3).map(a => ({ ...p, ...customPad(keyhole(a.outer, a.holes)) }))
}

const hasCu = (p: Pad) => p.type !== 'np_thru' && p.layers.some(l => l.endsWith('.Cu'))
/** Vieleck als Schablonenöffnung (Pad nur auf der Pastenlage) */
const opening = (poly: Vec2[], side: 'F' | 'B'): Pad => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const p of poly) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y }
  const at = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }
  return { num: '', type: 'smd', at, local: at, rot: 0, rratio: 0, layers: [`${side}.Paste`], net: 0, ...customPad(poly.map(p => ({ x: p.x - at.x, y: p.y - at.y }))) }
}

/**
 * Alle Öffnungen der Lotpasten-Schablone, je Pad. Bringt der Footprint eigene Öffnungen mit (Pads nur auf der Pastenlage
 * oder Zeichnungen dort, wie bei KiCad-Wärmepads und den meisten LCSC-Footprints), gelten sie genau so – ohne Rand und
 * Fenstergitter.
 */
export function pasteApertures(board: Board, opts: PasteOptions = {}): PasteAperture[] {
  const out: PasteAperture[] = []
  const target = opts.coverage ?? 0.57
  const own = (side: 'F' | 'B', f: Footprint | null, list: Pad[]) => {
    if (!list.length) return
    const cu = (f ? [f] : board.footprints).flatMap(q => q.pads.filter(p => hasCu(p) && (p.type === 'thru' || p.layers.includes(`${side}.Cu`))).map(p => ({ p, f: q, poly: padOutline(p) })))
    // Öffnung gehört zu dem Pad, auf dem die meisten ihrer Punkte (Mitte und Ecken) liegen
    const on = new Map<Pad, { f?: Footprint; list: Pad[] }>()
    for (const a of list) {
      const pts = [a.at, ...padOutline(a)]
      let best: { p: Pad; f?: Footprint } = { p: a, f: f ?? undefined }, n = 0
      for (const c of cu) { const k = pts.filter(q => pointInPoly(q.x, q.y, c.poly)).length; if (k > n) { n = k; best = { p: c.p, f: c.f } } }
      const e = on.get(best.p); if (e) e.list.push(a); else on.set(best.p, { f: best.f, list: [a] })
    }
    for (const [pad, { f: of, list: aps }] of on) out.push({ side, ref: of?.ref ?? '', f: of, pad, apertures: aps, windowed: false, coverage: aps.reduce((s, q) => s + padArea(q), 0) / padArea(pad) })
  }
  const drawn = (g: Graphic[], side: 'F' | 'B') => g.filter(q => q.layer === `${side}.Paste`).flatMap(q => shapeAreas(q.shape).filter(l => l.length >= 3).map(l => opening(l, side)))
  for (const f of board.footprints) {
    if (f.dnp || isFiducial(f) || isTestPoint(f)) continue
    for (const side of ['F', 'B'] as const) own(side, f, [...f.pads.filter(p => p.type === 'smd' && !hasCu(p) && p.layers.includes(`${side}.Paste`)), ...drawn(f.graphics, side)])
    for (const p of f.pads) for (const side of ['F', 'B'] as const) {
      // Durchsteckpads nur, wenn die Datei dort ausdrücklich Paste vorsieht (Pin-in-Paste)
      if (!hasCu(p) || !p.layers.includes(`${side}.Paste`)) continue
      // Rand: eigener Wert des Pads vor dem der Platine; der Anteil gilt je Richtung von der eigenen Breite bzw. Höhe (wie KiCad)
      const m0 = p.pasteMargin ?? opts.pasteMargin ?? 0, ratio = p.pasteRatio ?? 0
      const w = p.size.x * (1 + 2 * ratio) + 2 * m0, h = p.size.y * (1 + 2 * ratio) + 2 * m0
      if (w <= 0.01 || h <= 0.01) continue
      const cu = padArea(p)
      if (isThermalPad(f, p, opts.largeArea)) {
        let ap = windowPane(p, w, h, target)
        // schmale Sonderform, in die kein Fenster passt: ganze Fläche, auf die Ziel-Bedeckung verkleinert
        if (!ap.length && p.poly) ap = [{ ...p, ...customPad(p.poly.map(q => ({ x: q.x * Math.sqrt(target), y: q.y * Math.sqrt(target) }))) }]
        const a = ap.reduce((s, q) => s + padArea(q), 0)
        out.push({ side, ref: f.ref, f, pad: p, apertures: ap, windowed: true, coverage: a / cu })
      } else {
        const ap = withMargin(p, m0, ratio)
        if (ap.length) out.push({ side, ref: f.ref, f, pad: p, apertures: ap, windowed: false, coverage: ap.reduce((s, q) => s + padArea(q), 0) / cu })
      }
    }
  }
  for (const side of ['F', 'B'] as const) own(side, null, drawn(board.graphics, side))
  return out
}

/** Footprints, deren Pads absichtlich keine Paste bekommen: Brücken, Kontaktflächen, Leiterplattenstecker, Drahtpads … */
const NO_PASTE = /jumper|bridge|l(?:ö|oe)tbr|net.?tie|test.?p|probe|pogo|tag.?connect|TC20\d\d|edge|finger|pcie|batter|cr\d{4}|touch|antenn|logo|mount|hole|wire|castell|stamp|spade|spring|1pad/i
/** SMD-Pads mit Lötstoppöffnung, aber ohne Schablonenöffnung: Dort fehlt im Reflow-Ofen das Lot. */
export function padsWithoutPaste(board: Board): { f: Footprint; pads: Pad[]; of: number }[] {
  const aps = pasteApertures(board), got = new Set(aps.filter(a => a.apertures.length).map(a => a.pad))
  // eine Öffnung kann mehrere Pads bedecken (zusammengesetzte Kühlfahnen)
  const drawnOn = aps.flatMap(a => a.apertures.filter(q => !hasCu(q)).map(q => ({ side: a.side, at: q.at, poly: padOutline(q) })))
  const covered = (p: Pad) => { const o = padOutline(p); return drawnOn.some(d => p.layers.includes(`${d.side}.Cu`) && (pointInPoly(p.at.x, p.at.y, d.poly) || pointInPoly(d.at.x, d.at.y, o) || d.poly.some(q => pointInPoly(q.x, q.y, o)))) }
  const out: { f: Footprint; pads: Pad[]; of: number }[] = []
  for (const f of board.footprints) {
    // weder in der Stückliste noch bestückt: Lötbrücke, Steckfeld – dort soll keine Paste hin
    if (f.dnp || (f.excludeFromBom && f.excludeFromPos) || isFiducial(f) || isTestPoint(f) || NO_PASTE.test(`${f.lib} ${f.value} ${f.ref}`)) continue
    const smd = f.pads.filter(p => p.type === 'smd' && ((p.layers.includes('F.Cu') && p.layers.includes('F.Mask')) || (p.layers.includes('B.Cu') && p.layers.includes('B.Mask'))))
    const miss = smd.filter(p => !got.has(p) && !covered(p))
    // liegt ein gleich angeschlossenes Pad mit Paste darüber (zusammengesetzte Pads), fehlt nichts
    const real = miss.filter(p => !smd.some(q => q !== p && got.has(q) && q.net === p.net && (pointInPoly(q.at.x, q.at.y, padOutline(p)) || pointInPoly(p.at.x, p.at.y, padOutline(q)))))
    if (real.length) out.push({ f, pads: real, of: smd.length })
  }
  return out
}
