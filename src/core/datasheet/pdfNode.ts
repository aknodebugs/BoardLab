// pdf.js in Node (Tests, MCP-Server, Hauptprozess): die „legacy“-Bauweise läuft ohne Browser-Funktionen und ohne Worker-Datei.
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { readPdf, type PdfLibLike, type PdfText } from './pdf'

let lib: Promise<PdfLibLike> | undefined
export const nodePdfLib = (): Promise<PdfLibLike> => lib ??= import('pdfjs-dist/legacy/build/pdf.mjs').then(m => m as unknown as PdfLibLike)

export async function readPdfBytes(data: Uint8Array): Promise<PdfText> { return readPdf(await nodePdfLib(), data) }
/** PDF-Datei lesen: Text je Seite, Prüfsumme, Dateiname */
export async function readPdfFile(path: string): Promise<PdfText & { file: string }> {
  const data = new Uint8Array(readFileSync(path))
  if (data.length < 8 || String.fromCharCode(...data.subarray(0, 5)) !== '%PDF-') throw new Error(`${basename(path)} ist keine PDF-Datei.`)
  return { ...(await readPdfBytes(data)), file: basename(path) }
}
