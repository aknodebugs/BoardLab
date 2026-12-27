// Altium-Texte auf der Platine. Strichschriften nennen die Höhe der Großbuchstaben, TrueType-Schriften die ganze
// Zeilenhöhe (Ober- plus Unterlänge). Gezeichnet wird mit der eigenen Strichschrift – in der Höhe und Breite des Originals.
import type { TextItem, Vec2 } from '../model'
import { capsule, evenOdd, rotate, unionPolys } from '../geom'
import { turn360 } from '../import/number'
import { textStrokes, textWidthUnits } from '../export/strokeFont'

/** je Schriftart: Zeilenhöhe und Großbuchstabenhöhe je Geviert, Laufweite gegenüber Arial, feste Zeichenbreite */
interface Face { line: number; cap: number; wide?: number; mono?: number; heavy?: boolean }
const FACES: [RegExp, Face][] = [
  [/^arial black/i, { line: 1.411, cap: 0.716, wide: 1.21, heavy: true }], [/^arial narrow/i, { line: 1.149, cap: 0.716, wide: 0.82 }], [/^arial|^helvet/i, { line: 1.117, cap: 0.716 }],
  [/^times/i, { line: 1.107, cap: 0.662, wide: 0.92 }], [/^calibri/i, { line: 1.221, cap: 0.644, wide: 0.9 }], [/^cambria/i, { line: 1.172, cap: 0.667, wide: 0.98 }], [/^consolas/i, { line: 1.171, cap: 0.638, mono: 0.55 }],
  [/^courier/i, { line: 1.133, cap: 0.571, mono: 0.6 }], [/^segoe ui/i, { line: 1.33, cap: 0.7, wide: 0.98 }], [/^tahoma/i, { line: 1.207, cap: 0.727, wide: 0.97 }], [/^verdana/i, { line: 1.215, cap: 0.727, wide: 1.16 }],
  [/^georgia/i, { line: 1.136, cap: 0.692, wide: 1.02 }], [/^trebuchet/i, { line: 1.161, cap: 0.716, wide: 0.95 }], [/^impact/i, { line: 1.219, cap: 0.79, wide: 0.88, heavy: true }], [/^century gothic/i, { line: 1.226, cap: 0.718, wide: 1.02 }],
  [/^inter\b/i, { line: 1.211, cap: 0.727, wide: 1.06 }], [/^roboto/i, { line: 1.172, cap: 0.711, wide: 0.99 }], [/^dejavu sans mono/i, { line: 1.164, cap: 0.729, mono: 0.602 }], [/^dejavu/i, { line: 1.164, cap: 0.729, wide: 1.12 }], [/mono/i, { line: 1.2, cap: 0.7, mono: 0.6 }]
]
const OTHER: Face = { line: 1.2, cap: 0.7 }
const faceOf = (n: string) => FACES.find(([re]) => re.test(n))?.[1] ?? OTHER
/** Zeichenbreiten von Arial/Helvetica in Tausendstel des Gevierts */
const HELV: Record<string, number> = {}
for (const s of ["191 '", '222 i j l', '260 |', '278 ! , . / : ; I [ \\ ] f t', '333 ( ) - r `', '334 { }', '355 "', '389 *', '469 ^', '500 J c k s v x y z', '584 + < = > ~ ± ×', '611 F T Z ß', '667 & A B E K P S V X Y Ä',
  '722 C D H N R U w Ü', '778 G O Q Ö', '833 M m', '889 %', '944 W', '1015 @', '400 °', '576 µ', '768 Ω']) { const [w, ...cs] = s.split(' '); for (const c of cs) HELV[c] = +w }
const helv = (ch: string) => HELV[ch] ?? (ch === ' ' ? 278 : 556)

export interface RawText {
  text: string; layer: string; at: Vec2; rot: number; mirror: boolean
  /** Höhe und Strichbreite in mm wie in der Datei */
  height: number; stroke: number
  trueType: boolean; font: string; bold: boolean
  /** Negativ: Rechteck mit ausgesparter Schrift; box = Maße des Kastens, falls die Datei sie nennt */
  inverted: boolean; margin: number; box?: Vec2
}

/**
 * Text als Strichtext (item) oder, bei Negativschrift, als Fläche mit ausgesparten Buchstaben (areas).
 * Anker ist in Altium immer die linke untere Ecke in Leserichtung.
 */
export function placeAltiumText(t: RawText): { item?: TextItem; areas?: { outer: Vec2[]; holes: Vec2[][] }[] } {
  const rows = t.text.replace(/\r\n?/g, '\n').split('\n')
  // breiteste Zeile, nicht die mit den meisten Zeichen: „MMM" ist breiter als „IIII"
  const long = rows.reduce((a, b) => textWidthUnits(b) > textWidthUnits(a) ? b : a, '')
  let size = t.height, thickness = t.stroke || t.height * 0.12, wscale = 1.05
  if (t.trueType) {
    const f = faceOf(t.font), em = t.height / f.line, bold = t.bold || f.heavy
    size = em * f.cap
    thickness = size * (bold ? 0.23 : 0.13)
    // Laufweite der Zeile in der Originalschrift durch die der Strichschrift
    const own = textWidthUnits(long) * size
    const want = [...long].reduce((s, ch) => s + (f.mono !== undefined ? f.mono : helv(ch) / 1000 * (f.wide ?? 1) * (t.bold && !f.heavy ? 1.07 : 1)), 0) * em
    wscale = own > 0 ? want / own : 1
  }
  if (!(size > 0.05)) return {}
  const item: TextItem = { layer: t.layer, text: rows.join('\n'), at: t.at, rot: turn360(t.rot), size: +size.toFixed(4), thickness: +thickness.toFixed(4), mirror: t.mirror, justify: 'left', vAlign: 'bottom', wscale: +wscale.toFixed(3) }
  if (!t.inverted) return { item }
  // Negativschrift: Kasten um den Text, die Striche bleiben frei
  const map = (x: number, y: number): Vec2 => { const p = rotate({ x: t.mirror ? -x : x, y: -y }, t.rot); return { x: t.at.x + p.x, y: t.at.y + p.y } }
  const w = textWidthUnits(long) * size * wscale, h = size * (1 + (rows.length - 1) * 1.6)
  const bw = t.box && t.box.x > 0.1 ? t.box.x : w + 2 * t.margin, bh = t.box && t.box.y > 0.1 ? t.box.y : h + 2 * t.margin
  const st = textStrokes({ ...item, at: map((bw - w) / 2, (bh - h) / 2) })
  return { areas: evenOdd([[map(0, 0), map(bw, 0), map(bw, bh), map(0, bh)], ...unionPolys(st.lines.flatMap(l => l.length === 1 ? [capsule(l[0], l[0], st.width / 2, 16)] : l.slice(1).map((b, k) => capsule(l[k], b, st.width / 2, 16))))]) }
}
