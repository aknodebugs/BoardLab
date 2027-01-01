// Antworten auf eine Länge bringen, die eine KI noch verarbeitet (Claude Code bricht bei 25 000 Token ab): Die längsten Listen
// werden gekürzt, und die Antwort sagt, was fehlt – nie still.
/** Eine gekürzte Liste in einer Antwort: überall dieselben Worte wie bei den seitenweisen Listen (seiten.ts) */
export interface CutNote { field: string; total: number; returned: number; /** so kommt der Rest */ next: string }
/** Listen kürzen, ohne es zu verschweigen: take kürzt und merkt es sich, out gehört in die Antwort */
export function cuts() {
  const notes: CutNote[] = []
  return { take<T>(field: string, l: readonly T[], n: number, next: string): T[] { if (l.length > n) notes.push({ field, total: l.length, returned: n, next }); return l.slice(0, n) }, out: (): { shortened?: CutNote[] } => notes.length ? { shortened: notes } : {} }
}
/** Zeichen je Antwort: Claude Code lagert Text über 50 000 Zeichen in eine Datei aus, dichtes JSON hat rund 2,5 Zeichen je Token */
export const MAX_CHARS = 48_000

interface Spot { path: string; size: number; len: number; cut: (n: number) => void; min: number }
function spots(v: unknown, path: string, out: Spot[], set: (x: unknown) => void): number {
  if (typeof v === 'string') {
    if (v.length > 1200) out.push({ path, size: v.length, len: v.length, min: 600, cut: n => set(v.slice(0, n) + ' … (gekürzt)') })
    return v.length + 2
  }
  if (Array.isArray(v)) {
    const before = out.length, size = v.reduce<number>((s, x, i) => s + spots(x, `${path}[]`, out, y => { v[i] = y }) + 1, 2)
    // steckt das meiste in einer einzelnen Liste darin, wird dort gekürzt, nicht hier
    const inner = out.slice(before).reduce((m, s) => Math.max(m, s.size), 0)
    if (v.length > 3 && inner < size * 0.7) out.push({ path, size, len: v.length, min: 3, cut: n => set(v.slice(0, n)) })
    return size
  }
  if (v && typeof v === 'object') return Object.entries(v).reduce((s, [k, x]) => s + k.length + 4 + spots(x, path ? `${path}.${k}` : k, out, y => { (v as Record<string, unknown>)[k] = y }), 2)
  return String(v).length
}

const NEXT = 'Gezielt nachfragen: ref, name, net, kind, limit oder offset, soweit das Werkzeug sie kennt.'
/** Ergebnis als JSON-Text, höchstens max Zeichen */
export function fit(out: unknown, max = MAX_CHARS): string {
  const full = JSON.stringify(out ?? {})
  if (full.length <= max) return full
  let root = JSON.parse(full) as Record<string, unknown>
  if (Array.isArray(root)) root = { total: root.length, items: root }
  const total = new Map<string, { total: number; shown: number }>(), room = max - 900
  for (let i = 0; i < 80; i++) {
    const size = JSON.stringify(root).length
    if (size <= room) break
    const list: Spot[] = []; spots(root, '', list, x => { root = x as Record<string, unknown> })
    const big = list.filter(s => s.len > s.min).sort((a, b) => b.size - a.size)[0]
    if (!big) break
    const n = Math.max(big.min, Math.floor(big.len * Math.max(0.1, Math.min(0.9, 1 - (size - room) / big.size))))
    big.cut(n)
    const t = total.get(big.path); if (t) t.shown = Math.min(t.shown, n); else total.set(big.path, { total: big.len, shown: n })
  }
  const own = (Array.isArray(root.shortened) ? root.shortened as CutNote[] : []).filter(x => !total.has(x.field)), all = [...total].map(([field, t]): CutNote => ({ field, total: t.total, returned: t.shown, next: NEXT }))
  const text = JSON.stringify({ ...root, shortened: [...own, ...all.slice(0, 12)], ...(all.length > 12 ? { shortened_more: all.length - 12 } : {}), shortened_hint: 'Die Antwort war zu lang; diese Listen zeigen nur den Anfang.' })
  return text.length <= max ? text : JSON.stringify({ error: 'Die Antwort ist zu lang. Gezielter fragen (ref, name, net, kind, limit).', start: text.slice(0, max >> 1) })
}
