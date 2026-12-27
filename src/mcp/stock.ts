// Bestand, Preis und JLC-Klasse zu LCSC-Nummern für die KI-Werkzeuge: dieselbe Abfrage wie in der Stückliste (net/ext.ts). Gesendet werden
// nur die Nummern. Antworten liegen einen Tag im eigenen Datenordner, damit eine Runde nach der anderen nicht jedes Mal neu fragt.
import { bomLines } from '../core/export/jlc'
import type { PartInfo } from '../core/export/order'
import { parseJlcSearch } from '../core/library/online'
import type { Board } from '../core/model'
import { defaultSettingsFile, handleExt } from '../net/ext'
import { homeDir } from '../net/heim'

export type Catalog = Record<string, PartInfo | null>
const MAX = 100
/** null = JLCPCB führt die Nummer nicht; fehlt sie im Ergebnis, kam keine Antwort */
export async function askStock(codes: string[]): Promise<Catalog> {
  const all = [...new Set(codes)], out: Catalog = {}, home = homeDir()
  for (let i = 0; i < all.length; i += MAX) {
    const r = await handleExt('GET', '/jlc/parts?fresh=1&codes=' + all.slice(i, i + MAX).join(','), '', { libDir: home, settingsFile: defaultSettingsFile() })
    if (r.status !== 200) continue
    const j = JSON.parse(typeof r.body === 'string' ? r.body : new TextDecoder().decode(r.body)) as { missing?: string[] }
    for (const h of parseJlcSearch(j).hits) out[h.code] = h
    for (const c of j.missing ?? []) out[c] = null
  }
  return out
}
export const codesOf = (b: Board): string[] => bomLines(b).map(l => l.lcsc).filter((c): c is string => /^C\d{1,12}$/.test(c ?? ''))
export const stockText = (p: PartInfo | null | undefined): string => p === undefined ? 'keine Antwort' : p === null ? 'bei JLCPCB nicht geführt' : `${p.stock} Stück, ${p.jlc ?? 'extended'}${p.price > 0 ? `, ab ${p.price} ${p.currency ?? '$'}` : ''}`
