// PDF lesen: Text je Seite mit Positionen über pdf.js. Die Bibliothek wird übergeben, damit derselbe Code in Node (Tests, MCP,
// „legacy“-Bauweise) und im Fenster der App (Worker über Vite) läuft. Alles geschieht lokal im Arbeitsspeicher.
import { buildLines, type Page, type RawItem } from './text'

/** Der Teil von pdf.js, den wir brauchen */
export interface PdfDocLike {
  numPages: number
  getMetadata?(): Promise<{ info?: Record<string, unknown> }>
  getPage(n: number): Promise<{
    getViewport(o: { scale: number }): { width: number; height: number }
    getTextContent(): Promise<{ items: unknown[] }>
    streamTextContent?(): ReadableStream<{ items: unknown[] }>
  }>
  destroy?(): unknown
}
export interface PdfLibLike { getDocument(src: { data: Uint8Array } & Record<string, unknown>): { promise: Promise<PdfDocLike> } }

export interface PdfText { pages: Page[]; numPages: number; info: { title?: string }; sha: string; size: number; truncated: boolean }

/** höchstens so viele Seiten werden gelesen (Datenblätter von Mikrocontrollern haben mehrere hundert) */
export const MAX_PAGES = 400

/** Mehr Zeichen hat kein Datenblatt: Eine volle Seite hat um 6000, 400 Seiten Mikrocontroller knapp 2 Millionen */
export const MAX_PAGE_CHARS = 200_000, MAX_CHARS = 4_000_000

type Item = { str?: string; transform?: number[]; width?: number; height?: number; fontName?: string }
/** Text einer Seite, stückweise geholt: Ist die Grenze erreicht, wird der Rest nicht mehr entpackt */
async function itemsOf(p: Awaited<ReturnType<PdfDocLike['getPage']>>, max: number): Promise<{ items: Item[]; chars: number; cut: boolean }> {
  const items: Item[] = []; let chars = 0
  const add = (l: Item[]): boolean => { for (const it of l) { chars += (it.str?.length ?? 0) + 1; if (chars > max) return false; items.push(it) } return true }
  if (!p.streamTextContent) { const cut = !add((await p.getTextContent()).items as Item[]); return { items, chars, cut } }
  const rd = p.streamTextContent().getReader()
  for (;;) {
    const { value, done } = await rd.read(); if (done) return { items, chars, cut: false }
    if (!add(value.items as Item[])) { void rd.cancel(new Error('zu viel Text')).catch(() => undefined); return { items, chars, cut: true } }
  }
}

/** SHA-256 als Hexadezimalzahl (Web Crypto, in Node und im Fenster vorhanden) */
export async function sha256(data: Uint8Array): Promise<string> {
  const h = await globalThis.crypto.subtle.digest('SHA-256', data.slice().buffer as ArrayBuffer)
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('')
}

export async function readPdf(lib: PdfLibLike, data: Uint8Array, maxPages = MAX_PAGES): Promise<PdfText> {
  const doc = await lib.getDocument({ data: data.slice(), verbosity: 0, isEvalSupported: false }).promise
  try {
    const n = Math.min(doc.numPages, maxPages)
    const pages: Page[] = []; let left = MAX_CHARS, cut = false
    for (let i = 1; i <= n && !cut; i++) {
      const p = await doc.getPage(i)
      const vp = p.getViewport({ scale: 1 })
      const tc = await itemsOf(p, Math.min(MAX_PAGE_CHARS, left)); left -= tc.chars; cut = tc.cut
      const items: RawItem[] = []
      for (const it of tc.items) {
        if (typeof it.str !== 'string' || !it.transform) continue
        // gedrehter Text (Seitenränder, Wasserzeichen) stört die Zeilenbildung
        // (kursiv gestellter Text ist nur schräg, nicht gedreht: Dort ist allein transform[2] ungleich null – so stehen bei Infineon alle Formelzeichen)
        if (Math.abs(it.transform[1]) > 0.01 * Math.max(1, Math.abs(it.transform[0])) || it.transform[0] <= 0) continue
        items.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width ?? 0, h: it.height || Math.abs(it.transform[3]), ...(it.fontName ? { font: it.fontName } : {}) })
      }
      pages.push({ page: i, width: vp.width, height: vp.height, lines: buildLines(items) })
    }
    let title: string | undefined
    try { const t = (await doc.getMetadata?.())?.info?.Title; if (typeof t === 'string' && t.trim()) title = t.trim() } catch { /* ohne Metadaten */ }
    return { pages, numPages: doc.numPages, info: { title }, sha: await sha256(data), size: data.length, truncated: cut || doc.numPages > n }
  } finally { await doc.destroy?.() }
}

/** Reiner Text je Seite (für die Volltextsuche) */
export const pageTexts = (p: { pages: Page[] }) => p.pages.map(pg => ({ page: pg.page, text: pg.lines.map(l => l.text).join('\n') }))
