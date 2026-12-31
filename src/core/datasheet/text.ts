// Text einer PDF-Seite mit Positionen → Zeilen und Wörter mit x-Lage. Reine Funktionen, unabhängig von pdf.js.

/** Textstück aus pdf.js (getTextContent): x/y in Punkt, y wächst nach oben */
export interface RawItem { str: string; x: number; y: number; w: number; h: number; /** Kennung der Schrift */ font?: string }
export interface Tok { s: string; x: number; x2: number }
export interface Line { y: number; h: number; toks: Tok[]; text: string; x0: number }
export interface Page { page: number; width: number; height: number; lines: Line[] }

/**
 * Das µ aus einer Symbolschrift ohne Zuordnung kommt als einzelnes Steuerzeichen an: „250“, „\x03“, „A“. Ohne Korrektur stünde aus 250 µA „250 A“ da.
 * Dasselbe Zeichen ist in anderen PDFs ein Leerzeichen („30\x03V“), dann aber mitten im Text derselben Schrift. Als µ gilt deshalb nur ein Zeichen, das
 * allein steht, in seiner Schrift nie zwischen gewöhnlichem Text vorkommt und direkt an einer Einheit klebt. Vor „C“ wäre es das Gradzeichen.
 */
const GLYPH = /[\x00-\x08\x0b\x0c\x0e-\x1f]/, MARK = '\ue0b5'
function lostMu(items: RawItem[]): (it: RawItem) => boolean {
  const plain = new Set<string>(), id = (it: RawItem, c: string) => `${it.font ?? ''}|${c}`
  for (const it of items) if (it.str.trim().length > 1 && GLYPH.test(it.str) && /[A-Za-z0-9]/.test(it.str)) for (const c of it.str) if (GLYPH.test(c)) plain.add(id(it, c))
  return it => { const c = it.str.trim(); return c.length === 1 && GLYPH.test(c) && !plain.has(id(it, c)) }
}

/** Zeilen bilden: Stücke mit nahezu gleicher Grundlinie gehören zusammen; Wörter bekommen ihre x-Lage geschätzt. */
export function buildLines(items: RawItem[]): Line[] {
  const its = items.filter(i => i.str.trim() && Number.isFinite(i.x) && Number.isFinite(i.y)).sort((a, b) => b.y - a.y || a.x - b.x)
  const mu = lostMu(its), groups: { y: number; h: number; items: RawItem[] }[] = []
  for (const it of its) {
    const h = it.h > 0 ? it.h : 8
    const g = groups.find(g => Math.abs(g.y - it.y) <= Math.max(1.5, 0.4 * Math.min(h, g.h)))
    if (g) { g.items.push(it); g.h = Math.max(g.h, h) } else groups.push({ y: it.y, h, items: [it] })
  }
  const lines: Line[] = []
  for (const g of groups.sort((a, b) => b.y - a.y)) {
    g.items.sort((a, b) => a.x - b.x)
    const toks: Tok[] = []
    for (const it of g.items) {
      const str = mu(it) ? MARK + it.str.trim() : it.str.replace(/\uf06d/g, 'µ'), len = str.length, cw = len ? it.w / len : 0 // die Marke zählt mit: Das Stück ist ein einziges Zeichen, seine Breite bleibt gleich
      // Wörter innerhalb des Stücks; x aus der Zeichenposition geschätzt
      for (const m of str.matchAll(/\S+/g)) toks.push({ s: m[0], x: it.x + m.index! * cw, x2: it.x + (m.index! + m[0].length) * cw })
    }
    toks.sort((a, b) => a.x - b.x)
    // Wörter, die ohne Lücke aneinanderstoßen (z. B. „V“ + „IN“ als zwei Stücke), zusammenführen
    const merged: Tok[] = []
    for (const t of toks) {
      const p = merged[merged.length - 1]
      if (p && t.x - p.x2 < g.h * 0.12 && t.x >= p.x - 0.5 && /\S$/.test(p.s)) { p.s += t.s; p.x2 = Math.max(p.x2, t.x2) } else merged.push({ ...t })
    }
    for (const t of merged) if (t.s.includes(MARK)) t.s = t.s.replace(/\ue0b5.(?=(?:A|F|s|H|V|W)(?:dc|rms)?(?![A-Za-z]))/g, 'µ').replace(/\ue0b5/g, '')
    if (merged.length) lines.push({ y: g.y, h: g.h, toks: merged, text: merged.map(t => t.s).join(' '), x0: merged[0].x })
  }
  return lines
}
