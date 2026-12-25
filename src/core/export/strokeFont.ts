// Strichschrift für Bestückungsdruck und Kupfertexte. Jede Glyphe besteht aus Linienzügen auf einem
// Raster von 4 × 6 Einheiten (Großbuchstabenhöhe 6, Kleinbuchstaben 4, Unterlängen bis −2).
// Dieselbe Schrift wird in der 3D-Ansicht und im Gerber-Export verwendet – was man sieht, wird gefertigt.
import type { TextItem, Vec2 } from '../model'
import { capsule, evenOdd, keyhole, rotate, unionPolys } from '../geom'

// Punkte als Zeichenpaare „xy": x 0–4, y 0–8 bzw. a = −1, b = −2. Linienzüge durch Leerzeichen getrennt.
const G: Record<string, string> = {
  A: '002640 1232', B: '00063645443303 3342413000', C: '4130100105163645', D: '00062644422000', E: '40000646 0333', F: '000646 0333',
  G: '45361605011030414323', H: '0006 4046 0343', I: '1030 2026 1636', J: '0110203136', K: '0006 460340', L: '060040', M: '0006234640', N: '00064046',
  O: '103041453616050110', P: '00063645443303', Q: '103041453616050110 2240', R: '00063645443303 2340', S: '011030414233130405163645', T: '0646 2026',
  U: '060110304146', V: '062046', W: '0610233046', X: '0046 0640', Y: '062346 2320', Z: '06460040',
  '0': '103041453616050110 1244', '1': '152620 1030', '2': '05163645440040', '3': '05163645443313 334241301001', '4': '30360242', '5': '460603334241301001',
  '6': '4536160501103041423303', '7': '064610', '8': '13040516364544331302011030414233', '9': '0110304145361605041343',
  a: '4334140301103041 4440', b: '0600 0314344341301001', c: '4334140301103041', d: '4640 4334140301103041', e: '02424334140301103041', f: '10152636 0333',
  g: '4334140301103041 444a3b1b0a', h: '0600 0314344340', i: '2024 2626', j: '242a1b0b 2626', k: '0600 4402 1340', l: '2620', m: '0004 03142320 23344340',
  n: '0004 0314344340', o: '103041433414030110', p: '040b 0314344341301001', q: '444b 4334140301103041', r: '0004 03143443', s: '01103041321203143443',
  t: '1611203041 0434', u: '0401103041 4440', v: '042044', w: '0410223044', x: '0044 0440', y: '0420 440b', z: '04440040',
  '.': '2020', ',': '211a', ':': '2121 2424', ';': '2424 211a', '-': '1333', '_': '0a4a', '+': '0343 2125', '=': '0242 0444', '/': '0046', '\\': '0640',
  '(': '36242230', ')': '16242210', '[': '36161030', ']': '16363010', '{': '36262413222030', '}': '16262433222010', '!': '2622 2020', '?': '05163645442322 2020',
  '#': '1016 3036 0242 0444', '%': '0046 0506161505 3031414030', '&': '40150616252402011020 42', '*': '0244 0442 2125', '<': '460340', '>': '064300', '"': '1614 3634', "'": '2624',
  '|': '2b27', '~': '0314233344', '@': '4130100105163645423222243443', '$': '011030414233130405163645 2a27', '^': '042644', '`': '1625',
  '·': '2323', '–': '0343', '—': '0343', '„': '111a 313a', '“': '1614 3634', '”': '1614 3634', '×': '0145 0541',
  '°': '1526352415', 'µ': '0401103041 4440 000b', 'Ω': '001012040516364544323040', '±': '0444 2226 0141', '²': '25363524 2434', '³': '2536352434', '€': '45361605011030 41 0232 0434',
  'ä': '4334140301103041 4440 1616 3636', 'ö': '103041433414030110 1616 3636', 'ü': '0401103041 4440 1616 3636',
  'Ä': '002640 1232 1818 3838', 'Ö': '103041453616050110 1818 3838', 'Ü': '060110304146 1818 3838', 'ß': '000516263534233342413010',
  'Ø': '103041453616050110 0046', 'ø': '103041433414030110 0044', '⌀': '103041453616050110 0046', '¹': '2536 3634', '…': '0000 2020 4040', '•': '1324332213', '‘': '2624', '’': '2624',
  '→': '0343 254321', '←': '4303 250321', '↑': '2026 042644', '↓': '2620 022042', '≤': '460341 0040', '≥': '064301 0040', '≈': '0415243445 0112213142', 'Δ': '00264000',
  '©': '103041453616050110 34141232', '®': '103041453616050110 1214343313 2332'
}
/** Dieselben Zeichen in anderer Schreibweise: Ω und µ gibt es doppelt, asiatische Texte nutzen breite Satzzeichen und Ziffern */
const SAME: Record<string, string> = {}
for (const ch of Object.keys(G)) SAME[ch.normalize('NFKC')] ??= ch
/** Zeichen, dessen Striche gezeichnet werden: es selbst, sein Zwilling, der Großbuchstabe oder der Buchstabe ohne Akzent; undefined = unbekannt */
function drawnAs(ch: string): string | undefined {
  if (ch in G) return ch
  const wide = SAME[ch.normalize('NFKC')], up = ch.toUpperCase(), plain = ch.normalize('NFD')[0]
  return wide ?? (up in G ? up : plain !== ch && plain in G ? plain : undefined)
}
const ADV = 5.4, CAP = 6
/** Zeichenbreiten der Hershey-Simplex-Schrift (Großbuchstabenhöhe 21), auf denen die Strichschriften von KiCad und EasyEDA beruhen */
const W21: Record<string, number> = {}
for (const s of ['8 I i l |', "10 ! ' , . : ; j `", '12 f t', '13 r', '14 ( ) [ ] { } \\ °', '16 J T v y " * ^ _', '17 L k s x z', '18 A F V Y c e ? ä ö', '19 E a b d g h n o p q u ü ß µ',
  '20 S X Z 0 1 2 3 4 5 6 7 8 9 $ €', '21 B C D G K P R #', '22 H N O Q U w / Ä Ö Ü Ω', '24 M W < > % ~ ×', '26 + - = & ± – —', '27 @', '30 m']) { const [w, ...cs] = s.split(' '); for (const c of cs) W21[c] = +w }
const advOf = (ch: string) => (W21[ch] ?? (ch === '\t' ? 64 : /\s/.test(ch) ? 16 : W21[drawnAs(ch) ?? ''] ?? 20)) * CAP / 21
/** Laufweite einer Zeile in Großbuchstabenhöhen (bei wscale 1) */
export const textWidthUnits = (row: string) => [...row].reduce((s, ch) => s + advOf(ch), 0) / CAP
/** Strichbild im Vergleich zur 4 Einheiten breiten Glyphe */
const inkOf = (ch: string) => ch === 'm' ? 1.55 : ch === 'W' ? 1.4 : ch === 'M' || ch === 'w' ? 1.12 : /[a-zäöüß]/.test(ch) ? 0.8 : 1
const cache = new Map<string, [number, number][][]>()
function glyph(ch: string): [number, number][][] {
  let g = cache.get(ch)
  if (g) return g
  const def = /\s/.test(ch) ? '' : G[drawnAs(ch) ?? '?']
  g = def.split(' ').filter(s => s.length >= 4).map(s => {
    const pts: [number, number][] = []
    for (let i = 0; i + 1 < s.length; i += 2) { const y = s[i + 1]; pts.push([+s[i], y === 'a' ? -1 : y === 'b' ? -2 : +y]) }
    return pts
  })
  cache.set(ch, g)
  return g
}

/** Zeichen des Textes, für die es keine Striche gibt (gedruckt wird ein Fragezeichen); leer = alles darstellbar */
export function missingChars(t: TextItem): string {
  if (t.glyphs && t.glyphs.text === t.text) return ''
  return [...new Set(t.text.replace(/[\s\u00ad]/g, ''))].filter(ch => !drawnAs(ch)).join('')
}

/** Zeichen einer Zeile. Auszeichnung wie in KiCad: ~{RST} = Strich darüber, ^{2} = hochgestellt, _{IN} = tiefgestellt. */
interface Mark { ch: string; pos: 0 | 1 | -1; bar: number }
function marks(row: string): Mark[] {
  if (!/[~^_]\{/.test(row)) return [...row].map(ch => ({ ch, pos: 0, bar: 0 }))
  const out: Mark[] = [], cs = [...row]
  let bars = 0
  const read = (i: number, pos: Mark['pos'], bar: number, inside: boolean): number => {
    while (i < cs.length) {
      if (inside && cs[i] === '}') return i + 1
      if ((cs[i] === '~' || cs[i] === '^' || cs[i] === '_') && cs[i + 1] === '{' && cs.indexOf('}', i) > 0) {
        i = cs[i] === '~' ? read(i + 2, pos, ++bars, true) : read(i + 2, cs[i] === '^' ? 1 : -1, bar, true)
        continue
      }
      out.push({ ch: cs[i], pos, bar }); i++
    }
    return i
  }
  read(0, 0, 0, false)
  return out
}
/** Größe hoch- und tiefgestellter Zeichen und ihr Versatz nach oben, je Schrifthöhe; Höhe des Strichs über dem Text */
const SMALL = 0.8, RAISE = { 1: 0.8 * 0.35, 0: 0, [-1]: -0.8 * 0.15 } as Record<number, number>, BAR = 1.28, SLANT = 1 / 8

/** Gezeichneter Text in Board-Koordinaten (mm, y nach unten). */
export interface TextShape {
  /** Linienzüge und ihre Strichbreite */
  lines: Vec2[][]; width: number
  /** gefüllte Flächen: Buchstaben aus einer TrueType-Schrift oder der Kasten einer Negativschrift (Löcher als Schlitz) */
  areas: Vec2[][]
}
const boxes = new WeakMap<TextItem, { sig: string; areas: Vec2[][] }>()

export function textStrokes(t: TextItem): TextShape {
  /** vom Anker aus: x in Leserichtung, y nach unten */
  const put = (x: number, y: number): Vec2 => { const p = rotate({ x: t.mirror ? -x : x, y }, t.rot); return { x: t.at.x + p.x, y: t.at.y + p.y } }
  const width = Math.max(t.thickness || t.size * 0.12, 0.08)
  const glyphs = t.glyphs && t.glyphs.text === t.text ? t.glyphs.polys.map(l => l.map(p => ({ x: p.x * t.size, y: p.y * t.size }))) : null
  if (glyphs && t.knockout === undefined) return { lines: [], width, areas: glyphs.map(l => l.map(p => put(p.x, p.y))) }
  const u = t.size / CAP, rows = t.text.split(/\r\n?|\n/), pitch = t.size * (t.pitch ?? 1.6), ws = t.wscale
  const out: Vec2[][] = []
  if (!glyphs) rows.forEach((row, ri) => {
    const cs = marks(row), adv = (m: Mark) => (ws === undefined ? ADV : advOf(m.ch) * ws) * (m.pos ? SMALL : 1)
    const w = (ws === undefined ? Math.max(0, cs.reduce((s, m) => s + adv(m), 0) - (ADV - 4)) : cs.reduce((s, m) => s + adv(m), 0)) * u
    const x0 = t.justify === 'left' ? 0 : t.justify === 'right' ? -w : -w / 2
    // Grundlinie: bei „bottom" liegt der Anker auf der Grundlinie der letzten Zeile, sonst in der Mitte des Blocks
    const y0 = t.vAlign === 'bottom' ? (rows.length - 1 - ri) * pitch : t.vAlign === 'top' ? -t.size - ri * pitch : ((rows.length - 1) / 2 - ri) * pitch - t.size / 2
    let pen = 0, bar: { n: number; from: number } | null = null
    const lean = (y: number) => t.italic ? y * SLANT : 0
    const endBar = () => { if (bar) { const y = BAR * t.size, trim = 0.1 * t.size * (ws ?? 1); out.push([[x0 + bar.from * u + trim, y], [x0 + pen * u - trim, y]].map(([x, h]) => ({ x: x + lean(h), y: -(y0 + h) }))) } bar = null }
    for (const m of cs) {
      if (bar && (bar as { n: number }).n !== m.bar) endBar()
      if (m.bar && !bar) bar = { n: m.bar, from: pen }
      const k = m.pos ? SMALL : 1, ink = (ws === undefined ? 1 : inkOf(m.ch) * ws) * k, left = ws === undefined ? pen : pen + (adv(m) - 4 * ink) / 2, up = RAISE[m.pos] * t.size
      for (const stroke of glyph(m.ch)) out.push(stroke.map(([gx, gy]) => { const h = up + gy * k * u; return { x: x0 + (left + gx * ink) * u + lean(h), y: -(y0 + h) } }))
      pen += adv(m)
    }
    endBar()
  })
  if (t.knockout === undefined || !(glyphs ?? out).length) return { lines: out.map(l => l.map(p => put(p.x, p.y))), width, areas: [] }
  // Negativschrift: Kasten um die gezeichnete Schrift, die Striche bleiben frei
  const sig = [t.text, t.at.x, t.at.y, t.rot, t.size, t.thickness, t.mirror, t.justify, t.vAlign, ws, t.pitch, t.italic, t.knockout].join('|'), hit = boxes.get(t)
  if (hit?.sig === sig) return { lines: [], width, areas: hit.areas }
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity
  for (const l of glyphs ?? out) for (const p of l) { a = Math.min(a, p.x); b = Math.min(b, p.y); c = Math.max(c, p.x); d = Math.max(d, p.y) }
  const m = (glyphs ? 0 : width / 2) + t.knockout, ink = glyphs ?? out.flatMap(l => l.length === 1 ? [capsule(l[0], l[0], width / 2, 16)] : l.slice(1).map((q, k) => capsule(l[k], q, width / 2, 16)))
  const areas = evenOdd([[{ x: a - m, y: b - m }, { x: c + m, y: b - m }, { x: c + m, y: d + m }, { x: a - m, y: d + m }], ...unionPolys(ink)]).map(x => keyhole(x.outer, x.holes).map(p => put(p.x, p.y)))
  boxes.set(t, { sig, areas })
  return { lines: [], width, areas }
}
/** Text als Linienzüge mit Strichbreite, gefüllte Flächen als geschlossener Umriss – für Abstände und Hüllrechtecke */
export function textLines(t: TextItem): { pts: Vec2[]; w: number }[] {
  const s = textStrokes(t)
  return [...s.lines.map(pts => ({ pts, w: s.width })), ...s.areas.filter(l => l.length > 2).map(l => ({ pts: [...l, l[0]], w: 0 }))]
}
