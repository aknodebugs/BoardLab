// Ein PDF für ein oder mehrere Bauteile lesen: Text, Zuordnung, Werte. Läuft nur im begrenzten Leseprozess (net/sheetWorker.ts) und in Tests.
import { matchSheet, type MatchResult } from './match'
import type { SheetPart } from './parts'
import { pageTexts, readPdf, type PdfLibLike } from './pdf'
import type { DsPageText } from './types'
import { readAll, type DsGap, type DsValue } from './values'

export type AskPart = Pick<SheetPart, 'key' | 'mpn' | 'maker' | 'pkg'>
/** Fassung des Lesers: Steigt sie, liest BoardLab gespeicherte PDFs neu, ohne sie noch einmal zu laden */
export const READER = 3
export interface SheetReading {
  sha: string; size: number; pages: number; truncated: boolean; title?: string
  texts: DsPageText[]
  /** je Schlüssel: passt das PDF? */
  matches: Record<string, MatchResult>
  /** je Schlüssel eines passenden Bauteils die gelesenen Werte */
  values: Record<string, DsValue[]>
  /** je Schlüssel Größen, die zwar im Blatt stehen, sich dieser Ausführung aber nicht sicher zuordnen lassen */
  gaps: Record<string, DsGap[]>
}
export async function readSheet(lib: PdfLibLike, bytes: Uint8Array, parts: AskPart[], forced?: string, maxPages?: number): Promise<SheetReading> {
  const pdf = await readPdf(lib, bytes, maxPages), texts = pageTexts(pdf)
  const matches: SheetReading['matches'] = {}, values: SheetReading['values'] = {}, gaps: SheetReading['gaps'] = {}
  for (const p of parts) {
    let m = matchSheet(p, texts, pdf.info.title)
    if (!m.ok && forced === p.key) m = { ok: true, match: { level: 'nutzer', found: '', page: 1 } }
    matches[p.key] = m
    // Ein Reihenblatt gilt für viele Ausführungen: Ohne sichere Zeile zu genau dieser Teilenummer wird kein Wert übernommen
    if (!m.ok) continue
    const r = m.match.level === 'reihe' || m.match.open ? { values: [], gaps: [] } : readAll(pdf.pages, { mpn: p.mpn, maker: p.maker, pkg: p.pkg, level: m.match.level, title: pdf.info.title })
    values[p.key] = r.values
    // Je Größe ein Grund reicht; was an anderer Stelle sicher gelesen ist, fehlt nicht
    gaps[p.key] = r.gaps.filter((g, i, l) => !r.values.some(v => v.q === g.q) && l.findIndex(x => x.q === g.q) === i).slice(0, 12).map(g => ({ ...g, why: g.why.slice(0, 160) }))
  }
  return { sha: pdf.sha, size: pdf.size, pages: pdf.numPages, truncated: pdf.truncated, ...(pdf.info.title ? { title: pdf.info.title.slice(0, 200) } : {}), texts, matches, values, gaps }
}
