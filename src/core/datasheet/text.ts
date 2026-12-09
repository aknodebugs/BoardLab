// Text einer PDF-Seite mit Positionen → Zeilen und Wörter mit x-Lage. Reine Funktionen, unabhängig von pdf.js.

/** Textstück aus pdf.js (getTextContent): x/y in Punkt, y wächst nach oben */
export interface RawItem { str: string; x: number; y: number; w: number; h: number }
export interface Tok { s: string; x: number; x2: number }
export interface Line { y: number; h: number; toks: Tok[]; text: string; x0: number }
export interface Page { page: number; width: number; height: number; lines: Line[] }

/** Zeilen bilden: Stücke mit nahezu gleicher Grundlinie gehören zusammen; Wörter bekommen ihre x-Lage geschätzt. */
export function buildLines(items: RawItem[]): Line[] {
  const its = items.filter(i => i.str.trim() && Number.isFinite(i.x) && Number.isFinite(i.y)).sort((a, b) => b.y - a.y || a.x - b.x)
  const groups: { y: number; h: number; items: RawItem[] }[] = []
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
      const len = it.str.length, cw = len ? it.w / len : 0
      // Wörter innerhalb des Stücks; x aus der Zeichenposition geschätzt
      for (const m of it.str.matchAll(/\S+/g)) toks.push({ s: m[0], x: it.x + m.index! * cw, x2: it.x + (m.index! + m[0].length) * cw })
    }
    toks.sort((a, b) => a.x - b.x)
    // Wörter, die ohne Lücke aneinanderstoßen (z. B. „V“ + „IN“ als zwei Stücke), zusammenführen
    const merged: Tok[] = []
    for (const t of toks) {
      const p = merged[merged.length - 1]
      if (p && t.x - p.x2 < g.h * 0.12 && t.x >= p.x - 0.5 && /\S$/.test(p.s)) { p.s += t.s; p.x2 = Math.max(p.x2, t.x2) } else merged.push({ ...t })
    }
    if (merged.length) lines.push({ y: g.y, h: g.h, toks: merged, text: merged.map(t => t.s).join(' '), x0: merged[0].x })
  }
  return lines
}
