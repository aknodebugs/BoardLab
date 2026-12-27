// Bibliothekssuche für Claude: mehrere Begriffe in einem Aufruf, und statt „nichts gefunden" die ähnlichsten Einträge.
import type { Session } from './session'
import { similar } from '../core/library/kicadLib'
export { similar }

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
