// Strichschrift für Bestückungsdruck und Kupfertexte. Jede Glyphe besteht aus Linienzügen auf einem
// Raster von 4 × 6 Einheiten (Großbuchstabenhöhe 6, Kleinbuchstaben 4, Unterlängen bis −2).
// Dieselbe Schrift wird in der 3D-Ansicht und im Gerber-Export verwendet – was man sieht, wird gefertigt.
import type { TextItem, Vec2 } from '../model'
import { rotate } from '../geom'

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
  'Ä': '002640 1232 1818 3838', 'Ö': '103041453616050110 1818 3838', 'Ü': '060110304146 1818 3838', 'ß': '000516263534233342413010'
}
const ADV = 5.4, CAP = 6
const cache = new Map<string, [number, number][][]>()
function glyph(ch: string): [number, number][][] {
  let g = cache.get(ch)
  if (g) return g
  const def = G[ch] ?? G[ch.toUpperCase()] ?? (ch === ' ' ? '' : G['?'])
  g = def.split(' ').filter(s => s.length >= 4).map(s => {
    const pts: [number, number][] = []
    for (let i = 0; i + 1 < s.length; i += 2) { const y = s[i + 1]; pts.push([+s[i], y === 'a' ? -1 : y === 'b' ? -2 : +y]) }
    return pts
  })
  cache.set(ch, g)
  return g
}

/** Linienzüge eines Textes in Board-Koordinaten (mm, y nach unten). */
export function textStrokes(t: TextItem): { lines: Vec2[][]; width: number } {
  const u = t.size / CAP
  const rows = t.text.split('\n')
  const out: Vec2[][] = []
  rows.forEach((row, ri) => {
    const w = Math.max(0, row.length * ADV - (ADV - 4)) * u
    const x0 = t.justify === 'left' ? 0 : t.justify === 'right' ? -w : -w / 2
    // Grundlinie: bei „bottom" liegt der Anker auf der Grundlinie der letzten Zeile, sonst in der Mitte des Blocks
    const y0 = t.vAlign === 'bottom' ? (rows.length - 1 - ri) * t.size * 1.6 : ((rows.length - 1) / 2 - ri) * t.size * 1.6 - t.size / 2
    let k = 0
    for (const ch of row) {
      for (const stroke of glyph(ch)) {
        out.push(stroke.map(([gx, gy]) => {
          let lx = x0 + (k * ADV + gx) * u
          const ly = y0 + gy * u
          if (t.mirror) lx = -lx
          const p = rotate({ x: lx, y: -ly }, t.rot)
          return { x: t.at.x + p.x, y: t.at.y + p.y }
        }))
      }
      k++
    }
  })
  return { lines: out, width: Math.max(t.thickness || t.size * 0.12, 0.08) }
}
