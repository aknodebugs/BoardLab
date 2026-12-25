// PDF-Leser, eine Stelle für alle Fenster: eigener Arbeiter, kein Programmcode aus der Datei, und jedes Dokument wird wieder geschlossen.
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { PdfLibLike } from '@core/datasheet/pdf'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
export type PdfDoc = pdfjs.PDFDocumentProxy

/** Öffnen – wer das benutzt, muss selbst destroy() rufen. Die Bytes werden kopiert (der Arbeiter nimmt sie sich). */
export const openPdf = (bytes: Uint8Array): Promise<PdfDoc> => pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise
/** Öffnen, benutzen, schließen – auch nach einem Fehler */
export async function withPdf<T>(bytes: Uint8Array, use: (doc: PdfDoc) => Promise<T>): Promise<T> {
  const doc = await openPdf(bytes)
  try { return await use(doc) } finally { void doc.destroy() }
}
export const pdfLib = pdfjs as unknown as PdfLibLike
