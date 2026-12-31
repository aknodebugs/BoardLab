// Eigener kleiner Prozess, in dem ein geladenes PDF gelesen wird (gestartet von sheetRead.ts): Stürzt er ab oder braucht er zu viel Speicher,
// merkt BoardLab davon nur, dass dieses eine Datenblatt fehlt. Er bekommt Bytes und Teilenummern und gibt Text und Werte zurück.
import type { PdfLibLike } from '../core/datasheet/pdf'
import { readSheet, type AskPart } from '../core/datasheet/reading'
import { limitBuffers, watchMemory } from './sheetGuard'

export interface SheetJob { bytes: Uint8Array; parts: AskPart[]; forced?: string; maxPages?: number }

// Zuerst die Grenzen, dann pdf.js, dann erst das fremde PDF
limitBuffers()
const rss = Number(process.env.SHEET_RSS_MB) || 800

process.on('disconnect', () => process.exit(0))
process.once('message', (job: SheetJob) => void (async () => {
  let answer: object
  try {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    // pdf.js lädt seinen zweiten Teil sonst zur Laufzeit nach; hier ist er eingebunden
    await import('pdfjs-dist/legacy/build/pdf.worker.mjs' as string)
    answer = { ok: true, reading: await readSheet(pdfjs as unknown as PdfLibLike, job.bytes, job.parts, job.forced, job.maxPages) }
  } catch (e) { answer = { ok: false, error: String((e as Error)?.message ?? e).slice(0, 300) } }
  process.send!(answer, () => process.exit(0))
})())
void watchMemory(rss).then(() => process.send!({ ready: true }), () => process.exit(1))
