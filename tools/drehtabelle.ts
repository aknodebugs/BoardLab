// Erzeugt src/core/export/cplTable.gen.ts: Drehversatz je Bestellnummer der Bausteine für die Bestückungsliste. Verglichen werden die Pads der
// KiCad-Bauform mit denen der Katalog-Bauform (EasyEDA/LCSC) derselben Nummer – dieselbe Rechnung wie beim Abgleich im Programm (catalogFit).
// Gelesen wird nur, was schon in <Bibliothek>/online/parts liegt; übernommen nur, was eindeutig passt. npx tsx tools/drehtabelle.ts [Bibliotheksordner]
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { collectRefs } from './grundbibliothekRefs'
import { catalogFit, isPlaced, turnByCathode, turnByNumbers } from '../src/core/export/cplZero'
import { fpName } from '../src/core/export/jlc'
import { parseEasyeda } from '../src/core/library/online'
import type { Board, Footprint } from '../src/core/model'
import { Session } from '../src/mcp/session'

const lib = process.argv[2] ?? process.env.BOARDLAB_LIB ?? '../BoardLab-Bibliothek'
process.env.BOARDLAB_LIB = lib
const s = new Session() as unknown as { loadFootprint(id: string): Footprint | null }
const board = { source: 'boardlab' } as unknown as Board
const rows = new Map<string, number>(), open: string[] = [], none: string[] = []
for (const pair of [...collectRefs().pairs].sort((a, b) => +a.slice(1).split('|')[0] - +b.slice(1).split('|')[0])) {
  const [code, id, key] = pair.split('|'), file = join(lib, 'online', 'parts', code + '.json')
  const fp = s.loadFootprint(id); if (!fp) { none.push(`${code} ${id}`); continue }
  const f = { ...fp, ref: (/^(DZ|TVS)$/.test(key) ? 'D' : key.replace(/[^A-Z].*$/, '')) + '1', side: 'top', lib: id } as Footprint
  if (!isPlaced(f)) continue
  if (!existsSync(file)) { none.push(code); continue }
  const raw = JSON.parse(readFileSync(file, 'utf8')), e = raw.easyeda ? parseEasyeda(raw.easyeda) : null, std = e?.lf?.footprint
  if (!std) { none.push(code); continue }
  const r = catalogFit(board, f, std, e!.pins), k = `${code}|${fpName(id)}`
  if (!r.fit || (!r.sure && !r.pinout.length)) { const t = turnByNumbers(f.pads, std.pads) ?? turnByCathode(board, f, std, e!.pins); if (t !== undefined) { r.fit = r.sure = true; r.deg = t } }
  if (!r.fit || !r.sure) { open.push(`${k}${r.fit ? ' (nicht eindeutig)' : ' (Pads passen nicht)'}`); continue }
  if (rows.has(k) && rows.get(k) !== r.deg) { rows.delete(k); open.push(k + ' (widersprüchlich)'); continue }
  rows.set(k, r.deg)
}
const today = new Date().toISOString().slice(0, 10)
writeFileSync(fileURLToPath(new URL('../src/core/export/cplTable.gen.ts', import.meta.url)), `// Erzeugt von tools/drehtabelle.ts am ${today} – nicht von Hand ändern.
// Drehversatz (Grad) der KiCad-Bauform gegen die Nulllage der Katalog-Bauform derselben LCSC-Nummer, aus der Lage der Pads gerechnet.
// Vergleichsgrundlage: EasyEDA-Bibliothek von JLCPCB/LCSC (https://easyeda.com). Nicht eindeutige Teile fehlen hier und bleiben zu prüfen.
export const CPL_TABLE: Record<string, number> = {
${[...rows].map(([k, d]) => `  '${k.replace(/[\\']/g, '\\$&').replace(/[\u0000-\u001f\u2028\u2029]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))}': ${d}`).join(',\n')}
}
`)
console.log(`${rows.size} Teile mit belegter Drehung, davon ${[...rows.values()].filter(d => d).length} mit Versatz.`)
console.log('nicht eindeutig:', open.join(', ') || '–'); console.log('ohne Katalogdaten:', none.join(', ') || '–')
