// Reihenfolge und Gruppen der Befundliste im Schritt „Prüfung": Wichtiges zuerst, viele gleichartige Zeilen als eine aufklappbare.
import type { Finding } from './checks'

const SEV = { error: 0, warn: 1, info: 2, ok: 3 } as const
/** Innerhalb gleicher Schwere: was gefährlich ist oder die Schaltung nicht laufen lässt, vor dem, was beim Fertigen stört */
const CAT: Record<Finding['category'], number> = { Sicherheit: 0, Schaltung: 1, Thermik: 2, Bauteile: 3, Fertigung: 4, Strom: 5, Layout: 6, EMV: 7, Daten: 8 }
/** Zeilen, die nur sagen, dass Angaben fehlen: mehrere davon stehen als eine Zeile da */
const groupOf = (f: Finding) => f.group ?? (f.severity === 'info' && !f.at && /nicht geprüft/i.test(f.title) ? 'open' as const : undefined)
/** Schönheitsfehler der Regelprüfung hinter allem, was beim Löten Ausfälle macht */
const late = (f: Finding) => f.drc === 'silk' || f.drc === 'angle' ? 1 : 0
/** Befunde ordnen; gleiche Gruppen stehen zusammen, sonst bleibt die Reihenfolge der Prüfungen */
export function sortFindings<T extends Finding>(l: readonly T[]): T[] {
  // „Nicht geprüft" steht vor den übrigen Hinweisen, damit es nicht untergeht
  const g = (f: Finding) => groupOf(f) ? 1 : 0, c = (f: Finding) => groupOf(f) === 'open' ? -1 : CAT[f.category]
  return l.map((f, i) => ({ f, i })).sort((a, b) => SEV[a.f.severity] - SEV[b.f.severity] || c(a.f) - c(b.f) || late(a.f) - late(b.f) || g(a.f) - g(b.f) || (groupOf(a.f) ?? '').localeCompare(groupOf(b.f) ?? '') || a.i - b.i).map(x => x.f)
}

export interface FindingGroup { title: string; note?: string; /** Stellen in der übergebenen Liste */ idx: number[] }
const HEAD: Record<NonNullable<Finding['group']> | 'open', (n: number) => { title: string; note?: string }> = {
  open: n => ({ title: `Nicht geprüft: ${n} Bereiche`, note: 'Hier fehlen Angaben oder Daten. Das heißt weder „in Ordnung" noch „fehlerhaft"; jede Zeile sagt, was fehlt.' }),
  dfm: n => ({ title: `Fertigung und Bestückung: ${n} Hinweise`, note: 'So wird oft gefertigt; die Punkte erschweren aber das Löten, Prüfen oder Reparieren.' }),
  width: n => ({ title: `Strom fehlt: ${n} Versorgungsnetze mit schmalen Leiterbahnen`, note: 'Bitte je Netz den Dauerstrom eintragen (Layout, „Strom je Leiterbahn"). Dann rechnet BoardLab jede Leiterbahn nach und die Warnung entfällt, wenn sie reicht.' })
}
/** Ab drei gleichartigen Befunden eine Gruppe; je erster Stelle die Gruppe, die übrigen Stellen sind darin enthalten */
export function groupFindings(l: readonly Finding[], min = 3): Map<number, FindingGroup | null> {
  const by = new Map<string, number[]>(), out = new Map<number, FindingGroup | null>()
  l.forEach((f, i) => { const h = groupOf(f); if (h) { const k = h + f.severity, a = by.get(k); if (a) a.push(i); else by.set(k, [i]) } })
  for (const idx of by.values()) if (idx.length >= min) idx.forEach((i, k) => out.set(i, k ? null : { ...HEAD[groupOf(l[i])!](idx.length), idx }))
  return out
}

/** Derselbe Befund an mehreren Bauteilen (D2, D3, D4 …) steht einmal da: je erster Stelle die übrigen, für diese null. taken = schon in einer Gruppe. */
export function alikeFindings(l: readonly Finding[], taken: { has(i: number): boolean } = new Map()): Map<number, number[] | null> {
  const by = new Map<string, number[]>(), out = new Map<number, number[] | null>()
  l.forEach((f, i) => {
    const ref = f.refs?.[0]; if (taken.has(i) || !ref || f.severity === 'error' || f.drc || !f.title.includes(ref)) return
    const k = [f.severity, f.category, f.title.split(ref).join('#')].join('|'), a = by.get(k); if (a) a.push(i); else by.set(k, [i])
  })
  for (const [first, ...rest] of by.values()) if (rest.length) { out.set(first, rest); for (const i of rest) out.set(i, null) }
  return out
}
