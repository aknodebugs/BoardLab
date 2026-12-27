// Bibliothekssuche für Claude: mehrere Begriffe in einem Aufruf, und statt „nichts gefunden" die ähnlichsten Einträge.
import type { Session } from './session'
import type { Searchable } from '../core/library/kicadLib'

const flat = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, '')
/** Einträge, die möglichst viele Suchwörter enthalten – Trennzeichen zählen nicht (MPU6050 = MPU-6050), lange Wörter auch mit ihrem Anfang */
export function similar<T>(s: Searchable<T>, query: string, limit: number): T[] {
  const toks = query.split(/[\s/]+/).map(flat).filter(t => t.length > 1); if (!toks.length) return []
  const longest = Math.max(...toks.map(t => t.length))
  const found: { i: number; score: number }[] = []
  for (let i = 0; i < s.items.length; i++) {
    const name = flat(s.names[i]), hay = flat(s.hay[i])
    let score = 0, solid = false
    for (const t of toks) { const head = t.slice(0, Math.max(4, Math.ceil(t.length * 0.6))); const v = name.includes(t) ? 3 : hay.includes(t) ? 2 : t.length >= 5 && name.includes(head) ? 1.5 : 0; score += v; if (v && t.length >= Math.min(4, longest)) solid = true }
    if (solid) found.push({ i, score: score / toks.length - name.length / 1000 })
  }
  return found.sort((a, b) => b.score - a.score).slice(0, limit).map(f => s.items[f.i])
}
export function searchLibraryTool(s: Session, a: { query: string; kind: 'symbol' | 'footprint'; limit?: number }): unknown {
  const list = a.query.split('|').map(q => q.trim()).filter(Boolean)
  // nicht still kürzen: Ein fehlender Begriff läse sich wie „nichts gefunden"
  if (list.length > 1) return { ...(list.length > 20 ? { not_searched: list.slice(20), note: 'Je Aufruf höchstens 20 Begriffe; die übrigen in einem weiteren Aufruf suchen.' } : {}), results: Object.fromEntries(list.slice(0, 20).map(q => [q, searchLibraryTool(s, { ...a, query: q, limit: a.limit ?? 5 })])) }
  const r = s.searchLibrary({ ...a, query: list[0] ?? a.query })
  if (r.hits.length) return r
  const idx = s.index(), n = Math.min(a.limit ?? 8, 8)
  const like = a.kind === 'footprint' ? similar(idx.fp, a.query, n).map(e => ({ id: `${e.lib}:${e.name}`, description: e.descr, pads: e.pads })) : similar(idx.sym, a.query, n).map(e => ({ id: `${e.lib}:${e.name}`, description: e.descr, pins: e.pins, footprint: e.footprint || null }))
  return { ...r, similar: like, hint: like.length ? 'Kein Eintrag enthält alle Wörter; similar zeigt die ähnlichsten – passt es wirklich?' : 'Mit weniger oder englischen Wörtern suchen, z. B. "buck 3.3v", "jst ph 2".' }
}
