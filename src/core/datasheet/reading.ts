// Ein PDF für ein oder mehrere Bauteile lesen: Text, Zuordnung, Werte. Läuft nur im begrenzten Leseprozess (net/sheetWorker.ts) und in Tests.
import { matchSheet, type MatchResult } from './match'
import type { SheetPart } from './parts'
import { pageTexts, readPdf, type PdfLibLike } from './pdf'
import type { DsPageText } from './types'
import { readValues, type DsValue } from './values'

export type AskPart = Pick<SheetPart, 'key' | 'mpn' | 'maker' | 'pkg'>
/** Fassung des Lesers: Steigt sie, liest BoardLab gespeicherte PDFs neu, ohne sie noch einmal zu laden */
export const READER = 1
export interface SheetReading {
  sha: string; size: number; pages: number; truncated: boolean; title?: string
  texts: DsPageText[]
  /** je Schlüssel: passt das PDF? */
  matches: Record<string, MatchResult>
  /** je Schlüssel eines passenden Bauteils die gelesenen Werte */
  values: Record<string, DsValue[]>
}
export async function readSheet(lib: PdfLibLike, bytes: Uint8Array, parts: AskPart[], forced?: string, maxPages?: number): Promise<SheetReading> {
  const pdf = await readPdf(lib, bytes, maxPages), texts = pageTexts(pdf)
  const matches: SheetReading['matches'] = {}, values: SheetReading['values'] = {}
  for (const p of parts) {
    let m = matchSheet(p, texts, pdf.info.title)
    if (!m.ok && forced === p.key) m = { ok: true, match: { level: 'nutzer', found: '', page: 1 } }
    matches[p.key] = m
    // Ein Reihenblatt gilt für viele Ausführungen: Ohne sichere Zeile zu genau dieser Teilenummer wird kein Wert übernommen
    if (m.ok) values[p.key] = m.match.level === 'reihe' || m.match.open ? [] : readValues(pdf.pages, { mpn: p.mpn, maker: p.maker, pkg: p.pkg, level: m.match.level })
  }
  return { sha: pdf.sha, size: pdf.size, pages: pdf.numPages, truncated: pdf.truncated, ...(pdf.info.title ? { title: pdf.info.title.slice(0, 200) } : {}), texts, matches, values }
}
