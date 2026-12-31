// Eigener kleiner Prozess, in dem ein geladenes PDF gelesen wird (gestartet von sheetRead.ts): Stürzt er ab oder braucht er zu viel Speicher,
// merkt BoardLab davon nur, dass dieses eine Datenblatt fehlt. Er bekommt Bytes und Teilenummern und gibt Text und Werte zurück.
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PdfLibLike } from '../core/datasheet/pdf'
import { readSheet, type AskPart } from '../core/datasheet/reading'

export interface SheetJob { bytes: Uint8Array; parts: AskPart[]; forced?: string; maxPages?: number }

process.on('disconnect', () => process.exit(0))
process.once('message', (job: SheetJob) => void (async () => {
  let answer: object
  try {
    // pdf.js lädt seinen zweiten Teil sonst zur Laufzeit nach; hier ist er eingebunden
    await import('pdfjs-dist/legacy/build/pdf.worker.mjs' as string)
    answer = { ok: true, reading: await readSheet(pdfjs as unknown as PdfLibLike, job.bytes, job.parts, job.forced, job.maxPages) }
  } catch (e) { answer = { ok: false, error: String((e as Error)?.message ?? e).slice(0, 300) } }
  process.send!(answer, () => process.exit(0))
})())
process.send!({ ready: true })
