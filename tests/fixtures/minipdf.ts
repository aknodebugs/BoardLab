// Winziger PDF-Schreiber für Tests: Seiten mit Text an festen Positionen (Helvetica, Standardschrift) – so lassen sich
// Datenblatt-Tabellen mit bekannten Werten erzeugen, ohne ein echtes Datenblatt mitzuliefern.
export interface TextAt { x: number; y: number; s: string; size?: number }
export type PageSpec = TextAt[]

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
/** nur Zeichen aus Latin-1 (WinAnsi): Gedankenstrich und Sonderzeichen werden in Test-PDFs vermieden */
export function miniPdf(pages: PageSpec[]): Uint8Array {
  const objs: string[] = []
  const add = (s: string) => { objs.push(s); return objs.length }
  const catalog = add('')            // 1
  const pagesObj = add('')           // 2
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>') // 3
  const kids: number[] = []
  for (const p of pages) {
    const body = p.map(t => `BT /F1 ${t.size ?? 9} Tf 1 0 0 1 ${t.x} ${t.y} Tm (${esc(t.s)}) Tj ET`).join('\n')
    const c = add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`)
    kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${c} 0 R >>`))
  }
  objs[catalog - 1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`
  let out = '%PDF-1.4\n'
  const offs: number[] = []
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n` })
  const xref = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Uint8Array.from(out, c => c.charCodeAt(0) & 0xff)
}

/** Tabellenzeile: Zellen mit x-Positionen */
export const row = (y: number, cells: [number, string][], size = 9): TextAt[] => cells.map(([x, s]) => ({ x, y, s, size }))

/** PDF mit einer Seite, deren Inhalt fertig gepackt übergeben wird: für Ströme, die sich auf ein Vielfaches entpacken */
export function packedPdf(stream: Uint8Array, filter: string): Uint8Array {
  const o: Buffer[] = [Buffer.from('%PDF-1.4\n')], at: number[] = []; let n = o[0].length
  const add = (...b: Uint8Array[]) => { at.push(n); for (const x of b) { o.push(Buffer.from(x)); n += x.length } }
  add(Buffer.from('1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n')); add(Buffer.from('2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n'))
  add(Buffer.from('3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>endobj\n'))
  add(Buffer.from(`4 0 obj<</Length ${stream.length}/Filter ${filter}>>stream\n`), stream, Buffer.from('\nendstream endobj\n')); add(Buffer.from('5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\n'))
  o.push(Buffer.from(`xref\n0 6\n0000000000 65535 f \n${at.map(a => String(a).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${n}\n%%EOF`))
  return new Uint8Array(Buffer.concat(o))
}
