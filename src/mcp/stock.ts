// Bestand, Preis und JLC-Klasse zu LCSC-Nummern für die KI-Werkzeuge: dieselbe Abfrage wie in der Stückliste (net/ext.ts). Gesendet werden
// nur die Nummern. Antworten liegen einen Tag im eigenen Datenordner, damit eine Runde nach der anderen nicht jedes Mal neu fragt.
import { join } from 'node:path'
import { JLC_PARTS_MAX } from '../core/export/bomPrice'
import { bomLines, lcscOf } from '../core/export/jlc'
import type { PartInfo } from '../core/export/order'
import { parseJlcSearch } from '../core/library/online'
import type { Board } from '../core/model'
import { learnCatalog } from '../core/parts/catalog'
import { learnBoardSheets } from './sheetFeed'
import { handleExt } from '../net/ext'
import { homeDir, readJson } from '../net/heim'
import { offlineNow, OFFLINE_TEXT, settingsNow } from '../net/offline'

export type Catalog = Record<string, PartInfo | null>
/** Hinweis an die KI, wenn Antworten fehlen, weil der Nutzer die Online-Abfragen ausgeschaltet hat */
export const OFF_NOTE = `${OFFLINE_TEXT}: Bestand und Preise sind nicht geprüft. Der Schalter gehört dem Nutzer (Klick auf die Versionsnummer).`
/** null = JLCPCB führt die Nummer nicht; fehlt sie im Ergebnis, kam keine Antwort */
export async function askStock(codes: string[]): Promise<Catalog> {
  const all = [...new Set(codes)], out: Catalog = {}, home = homeDir()
  for (let i = 0; i < all.length; i += JLC_PARTS_MAX) {
    const r = await handleExt('GET', '/jlc/parts?fresh=1&codes=' + all.slice(i, i + JLC_PARTS_MAX).join(','), '', { libDir: home, settingsFile: settingsNow() })
    const j = JSON.parse(typeof r.body === 'string' ? r.body : new TextDecoder().decode(r.body)) as { missing?: string[]; stale?: Record<string, string>; error?: string }
    // Abgelehnt heißt nicht „keine Antwort von JLCPCB": Der Grund muss sichtbar werden
    if (r.status !== 200) throw new Error(`Bestand nicht abgefragt: ${j.error ?? `Fehler ${r.status}`}`)
    for (const h of parseJlcSearch(j).hits) out[h.code] = j.stale?.[h.code] ? { ...h, asOf: j.stale[h.code] } : h
    for (const c of j.missing ?? []) out[c] = null
    learnCatalog(Object.values(out))
  }
  return out
}
/** Frühere Antworten zu den Teilen dieser Platine noch einmal lesen, ohne Abfrage: Nennspannung und Nennstrom stehen darin, auch wenn der Bestand veraltet ist. Dazu die gelesenen Datenblätter */
const looked = new Set<string>()
export function learnKept(b: Board): void {
  learnBoardSheets(b)
  for (const f of b.footprints) {
    const c = lcscOf(f.props)?.toUpperCase(); if (!c || looked.has(c)) continue
    looked.add(c); const j = readJson<Record<string, unknown>>(join(homeDir(), 'online', 'jlc-parts', c + '.json')); if (j) learnCatalog([j])
  }
}
export const stockOff = (): boolean => offlineNow()
export const codesOf = (b: Board): string[] => bomLines(b).map(l => l.lcsc).filter((c): c is string => /^C\d{1,12}$/.test(c ?? ''))
export const stockText = (p: Catalog[string] | undefined): string => p === undefined ? stockOff() ? 'nicht geprüft (Online-Abfragen aus)' : 'keine Antwort' : p === null ? 'bei JLCPCB nicht geführt' : `${p.stock} Stück, ${p.jlc ?? 'extended'}${p.price > 0 ? `, ab ${p.price} ${p.currency ?? '$'}` : ''}${p.asOf ? ` (Stand ${p.asOf}, ${stockOff() ? 'nicht aufgefrischt' : 'JLCPCB antwortet gerade nicht'})` : ''}`
