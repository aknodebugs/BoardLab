// Lotpasten-Schablone: Öffnung je Pad. Normale Pads bekommen das Pad (optional um einen Rand verkleinert),
// große Wärme-/Masse-Pads (QFN/DFN-Exposed-Pad, DPAK-Fahne …) ein Fenstergitter („window pane") mit
// rund 50–65 % Bedeckung – volle Paste auf großen Flächen lässt das Bauteil aufschwimmen und erzeugt Lunker.
// Keine Paste auf Durchsteck-Pads, Passermarken, Prüfpunkten und nicht bestückten Teilen (DNP).
import type { Board, Footprint, Pad } from '../model'
import { isFiducial, isTestPoint } from '../model'
import { padPolygon, polyArea, rotate } from '../geom'

/** Optionale Pasten-Angaben je Pad (KiCad: solder_paste_margin / solder_paste_margin_ratio), falls der Import sie liefert. */
export type PastePad = Pad & { pasteMargin?: number; pasteRatio?: number }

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
  /** Quell-Pad (Kupfer) */
  pad: Pad
  /** Öffnungen in der Schablone, als Pads beschrieben (Lage, Form, Größe, Drehung) */
  apertures: Pad[]
  /** Fenstergitter statt voller Öffnung */
  windowed: boolean
  /** Pastenfläche / Kupferfläche */
  coverage: number
}

/** Name eines Wärme-/Masse-Pads (Exposed Pad). */
const THERMAL_NAME = /^(EP|EPAD|PAD|0|TAB|TH|THERMAL|GND_?PAD|SLUG|\d+_?EP)$/i
/** Gehäuse mit großem Wärmepad. */
const THERMAL_LIB = /QFN|DFN|[^A-Z]SON|WSON|VSON|TSON|PowerPAK|PowerPAD|HTSSOP|HSOP|PowerSO|TO-252|DPAK|TO-263|D2PAK|TO-268|SOT-223|LGA|SO-8EP|EP\b|ThermalVia/i

export const padArea = (p: Pad): number => Math.abs(polyArea(padPolygon({ x: 0, y: 0 }, p.size, 0, p.shape, p.rratio)))

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0 }

/** Großes Wärme-/Masse-Pad, dessen Paste aufgeteilt wird. */
export function isThermalPad(f: Footprint, p: Pad, largeArea = 4): boolean {
  if (p.type !== 'smd' || p.shape === 'circle') return false
  const a = padArea(p)
  if (a <= largeArea) return false
  if (THERMAL_NAME.test(p.num) || p.num === '') return true
  const others = f.pads.filter(q => q !== p && q.type === 'smd').map(padArea)
  if (!others.length) return false
  const ratio = a / median(others)
  // Zweipolige Teile (Elko, 2512) haben gleich große Pads – kein Wärmepad
  if (THERMAL_LIB.test(f.lib)) return ratio >= 1.5
  return f.pads.length >= 3 && ratio >= 2.5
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
    out.push({ ...p, shape: 'rect', rratio: 0, size: { x: ax, y: ay }, at: { x: p.at.x + o.x, y: p.at.y + o.y }, local: { x: p.local.x + loc.x, y: p.local.y + loc.y }, drill: undefined })
  }
  return out
}

/** Alle Öffnungen der Lotpasten-Schablone, je Pad. */
export function pasteApertures(board: Board, opts: PasteOptions = {}): PasteAperture[] {
  const out: PasteAperture[] = []
  const target = opts.coverage ?? 0.57
  for (const f of board.footprints) {
    if (f.dnp || isFiducial(f) || isTestPoint(f)) continue
    for (const p0 of f.pads) {
      const p = p0 as PastePad
      if (p.type !== 'smd') continue
      const side = p.layers.includes('F.Paste') ? 'F' : p.layers.includes('B.Paste') ? 'B' : null
      if (!side) continue
      // Rand: eigener Wert des Pads vor dem der Platine; Verhältnis bezieht sich auf die kleinere Seite (wie KiCad)
      const m = (p.pasteMargin ?? opts.pasteMargin ?? 0) + (p.pasteRatio ?? 0) * Math.min(p.size.x, p.size.y)
      const w = p.size.x + 2 * m, h = p.size.y + 2 * m
      if (w <= 0.01 || h <= 0.01) continue
      const cu = padArea(p)
      if (isThermalPad(f, p, opts.largeArea)) {
        const ap = windowPane(p, w, h, target)
        const a = ap.reduce((s, q) => s + q.size.x * q.size.y, 0)
        out.push({ side, ref: f.ref, pad: p, apertures: ap, windowed: true, coverage: a / cu })
      } else {
        const ap: Pad = m ? { ...p, size: { x: w, y: h } } : p
        out.push({ side, ref: f.ref, pad: p, apertures: [ap], windowed: false, coverage: padArea(ap) / cu })
      }
    }
  }
  return out
}
