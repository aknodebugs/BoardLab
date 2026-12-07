// Erzeugt die mitgelieferte Grundbibliothek resources/grundbibliothek aus der vollen Bauteilbibliothek:
//   npx tsx tools/grundbibliothek.ts [Ordner der vollen Bibliothek]
// Quelle: Argument, sonst BOARDLAB_LIB, sonst ../BoardLab-Bibliothek neben dem Projekt.
// Enthalten sind genau die Symbole und Footprints, die BoardLab selbst verwendet (Bausteine, Entwurf, Prüfpunkte,
// Passermarken, Demo-Platinen, Versorgungssymbole) samt den Elternsymbolen („extends") – in derselben Ordnerstruktur
// und mit demselben Suchindex-Format wie die volle Bibliothek. 3D-Modelle bleiben draußen.
// Das Ergebnis hängt nur von der Quelle und vom Code ab (keine Zeitstempel); am Ende prüft das Skript selbst, dass jede
// verwendete Kennung auflösbar ist, und bricht sonst mit Fehler ab.
import { execFileSync } from 'node:child_process'
import { closeSync, copyFileSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  fpFromRow, fpPath, KICAD_FP_DIR, KICAD_SYM_DIR, parseKicadFootprint, parseKicadSymbols, symFromRow, symPath,
  type FpRow, type LibIndexFile, type SymRow
} from '../src/core/library/kicadLib'
import { collectRefs, ROOT } from './grundbibliothekRefs'
import { GRUND_DIR, GRUND_MARKER, isGrundbibliothek } from '../src/net/grundbibliothek'

const src = resolve(process.argv[2] ?? process.env.BOARDLAB_LIB ?? join(ROOT, '..', 'BoardLab-Bibliothek'))
const out = join(ROOT, 'resources', GRUND_DIR)
/** Bis zu dieser Größe wird eine Symboldatei ganz übernommen, auch wenn sie weitere Symbole enthält. */
const WHOLE_FILE_MAX = 64 * 1024

const fail = (msg: string): never => { console.error('FEHLER: ' + msg); process.exit(1) }

/** Die Symbole „names" aus einer .kicad_sym-Datei herauslösen – Text der Datei unverändert, nur die übrigen Symbole fehlen. */
export function reduceSymbolFile(text: string, names: Set<string>): string {
  const blocks: string[] = []
  // Oberste Ebene: (kicad_symbol_lib … (symbol "Name" …) …) – Klammern zählen, Zeichenketten beachten
  let depth = 0, inStr = false, start = -1, headEnd = -1
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; continue }
    if (c === '"') { inStr = true; continue }
    if (c === '(') {
      depth++
      if (depth === 2 && /^\(symbol\s/.test(text.slice(i, i + 8))) { start = i; if (headEnd < 0) headEnd = i }
    } else if (c === ')') {
      if (depth === 2 && start >= 0) {
        const block = text.slice(start, i + 1), name = /^\(symbol\s+"((?:[^"\\]|\\.)*)"/.exec(block)?.[1]
        if (name !== undefined && names.has(name)) blocks.push(block)
        start = -1
      }
      depth--
    }
  }
  if (headEnd < 0) throw new Error('Keine Symbole in der Datei')
  return text.slice(0, headEnd).replace(/\s+$/, '') + '\n' + blocks.map(b => '\t' + b).join('\n') + '\n)\n'
}

function main() {
  if (!existsSync(join(src, 'index', 'symbols.json'))) fail(`Volle Bibliothek nicht gefunden: ${src} (Ordner als Argument oder über BOARDLAB_LIB angeben)`)
  if (isGrundbibliothek(src) || resolve(src) === resolve(out)) fail('Die Quelle ist selbst eine Grundbibliothek – bitte die volle Bibliothek angeben.')
  const symIdx = JSON.parse(readFileSync(join(src, 'index', 'symbols.json'), 'utf8')) as LibIndexFile<SymRow>
  const fpIdx = JSON.parse(readFileSync(join(src, 'index', 'footprints.json'), 'utf8')) as LibIndexFile<FpRow>
  const symRow = new Map(symIdx.items.map(r => [`${r[0]}:${r[1]}`, r]))
  const fpRow = new Map(fpIdx.items.map(r => [`${r[0]}:${r[1]}`, r]))

  const refs = collectRefs()
  const wantSym = new Set<string>(), wantFp = new Set<string>(), absent: string[] = []
  for (const id of refs.symbols) (symRow.has(id) ? wantSym.add(id) : absent.push(id))
  for (const id of refs.footprints) (fpRow.has(id) ? wantFp.add(id) : absent.push(id))
  for (const id of refs.loose) {
    if (symRow.has(id)) wantSym.add(id)
    if (fpRow.has(id)) wantFp.add(id)
    if (!symRow.has(id) && !fpRow.has(id)) absent.push(id)
  }
  for (const lib of refs.wholeLibs) for (const r of symIdx.items) if (r[0] === lib) wantSym.add(`${r[0]}:${r[1]}`)
  // Elternsymbole (extends, auch mehrstufig)
  for (const id of [...wantSym]) {
    let r = symRow.get(id)!
    while (r[7]) {
      const parent = `${r[0]}:${r[7]}`, pr = symRow.get(parent)
      if (!pr) fail(`Elternsymbol ${parent} von ${id} fehlt in der vollen Bibliothek`)
      wantSym.add(parent); r = pr!
    }
  }
  // Bauteile (auch Elternsymbole), deren vorgesehener Footprint in der Bibliothek steht, bringen ihn mit (Bibliotheksfenster: „Footprint ansehen")
  for (const id of [...wantSym]) { const fp = symRow.get(id)![4]; if (fp && fpRow.has(fp)) wantFp.add(fp) }
  if (absent.length) {
    // Verweise, die auch die volle Bibliothek nicht auflöst, sind Fehler im Code (Tippfehler, umbenanntes Teil)
    fail('Diese Kennungen gibt es auch in der vollen Bibliothek nicht:\n' + absent.sort().map(id => `  ${id}  (aus ${refs.origin.get(id)})`).join('\n'))
  }

  rmSync(out, { recursive: true, force: true })
  mkdirSync(join(out, 'index'), { recursive: true })

  // Symbole: je Datei die gebrauchten Namen
  const byFile = new Map<string, Set<string>>()
  for (const id of wantSym) { const e = symFromRow(symRow.get(id)!); const p = symPath(e); byFile.set(p, (byFile.get(p) ?? new Set()).add(e.name)) }
  let reduced = 0
  for (const [rel, names] of [...byFile].sort((a, b) => a[0].localeCompare(b[0]))) {
    const from = join(src, rel), to = join(out, rel)
    if (!existsSync(from)) fail(`Symboldatei fehlt in der vollen Bibliothek: ${rel}`)
    mkdirSync(dirname(to), { recursive: true })
    const text = readFileSync(from, 'utf8'), inFile = parseKicadSymbols(text).map(s => s.name)
    if (statSync(from).size <= WHOLE_FILE_MAX || inFile.every(n => names.has(n))) { copyFileSync(from, to); continue }
    const small = reduceSymbolFile(text, names)
    const got = parseKicadSymbols(small).map(s => s.name)
    if ([...names].some(n => !got.includes(n))) fail(`Verkleinerte Symboldatei ${rel} ist unvollständig`)
    writeFileSync(to, small); reduced++
  }
  // Footprints: Datei unverändert
  for (const id of [...wantFp].sort()) {
    const [lib, name] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)]
    const from = join(src, fpPath(lib, name)), to = join(out, fpPath(lib, name))
    if (!existsSync(from)) fail(`Footprint-Datei fehlt in der vollen Bibliothek: ${fpPath(lib, name)}`)
    mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to)
  }

  // Suchindex im Format der vollen Bibliothek; 3D-Modelle sind nicht dabei → has3d = 0
  const grund = { symbols: symIdx.items.length, footprints: fpIdx.items.length }
  const symItems = symIdx.items.filter(r => wantSym.has(`${r[0]}:${r[1]}`))
  const fpItems = fpIdx.items.filter(r => wantFp.has(`${r[0]}:${r[1]}`)).map((r): FpRow => [r[0], r[1], r[2], r[3], r[4], r[5], r[6], 0])
  writeFileSync(join(out, 'index', 'symbols.json'), JSON.stringify({ v: 1, built: symIdx.built, grund, items: symItems }))
  writeFileSync(join(out, 'index', 'footprints.json'), JSON.stringify({ v: 1, built: fpIdx.built, grund, items: fpItems }))

  // Lizenz der KiCad-Bibliotheken (CC-BY-SA 4.0 mit Ausnahme für Entwürfe) – liegt der Weitergabe bei
  const licenses: string[] = []
  for (const d of [KICAD_SYM_DIR, KICAD_FP_DIR]) {
    const f = readdirSync(join(src, d)).find(n => /^licen[cs]e(\.md|\.txt)?$/i.test(n))
    if (!f) fail(`Lizenzdatei fehlt in ${join(src, d)}`)
    mkdirSync(join(out, d), { recursive: true }); copyFileSync(join(src, d, f!), join(out, d, f!)); licenses.push(`${d}/${f}`)
  }

  const stand = { symbole: quellstand(KICAD_SYM_DIR, 'kicad-symbols', symIdx.built), footprints: quellstand(KICAD_FP_DIR, 'kicad-footprints', fpIdx.built) }
  const meta = {
    hinweis: 'Grundbibliothek von BoardLab: nur die Symbole und Footprints, die BoardLab selbst verwendet. Erzeugt mit tools/grundbibliothek.ts.',
    quelle: { symbole: symIdx.built, footprints: fpIdx.built, volleBibliothek: grund },
    symbole: symItems.length, footprints: fpItems.length, lizenz: licenses
  }
  writeFileSync(join(out, GRUND_MARKER), JSON.stringify(meta, null, 2) + '\n')
  writeFileSync(join(out, 'LIESMICH.md'), liesmich(symItems.length, fpItems.length, grund, stand, licenses, reduced))

  // ---------- Selbstprüfung: jede verwendete Kennung muss in der Grundbibliothek auflösbar sein ----------
  const gSym = new Map((JSON.parse(readFileSync(join(out, 'index', 'symbols.json'), 'utf8')) as LibIndexFile<SymRow>).items.map(r => [`${r[0]}:${r[1]}`, symFromRow(r)]))
  const gFp = new Set((JSON.parse(readFileSync(join(out, 'index', 'footprints.json'), 'utf8')) as LibIndexFile<FpRow>).items.map(r => { const e = fpFromRow(r); return `${e.lib}:${e.name}` }))
  const errors: string[] = []
  const checkSym = (id: string) => {
    const e = gSym.get(id)
    if (!e) return errors.push(`Symbol ${id} fehlt im Index`)
    const s = parseKicadSymbols(readFileSync(join(out, symPath(e)), 'utf8')).find(x => x.name === e.name)
    if (!s) return errors.push(`Symbol ${id} fehlt in ${symPath(e)}`)
    if (s.extends) checkSym(`${e.lib}:${s.extends}`)
  }
  const checkFp = (id: string) => {
    const [lib, name] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)]
    if (!gFp.has(id)) return errors.push(`Footprint ${id} fehlt im Index`)
    const f = join(out, fpPath(lib, name))
    if (!existsSync(f)) return errors.push(`Footprint ${id}: Datei fehlt`)
    try { if (!parseKicadFootprint(readFileSync(f, 'utf8'), lib).footprint.pads.length) errors.push(`Footprint ${id} hat keine Pads`) } catch (e) { errors.push(`Footprint ${id}: ${(e as Error).message}`) }
  }
  for (const id of wantSym) checkSym(id)
  for (const id of wantFp) checkFp(id)
  if (errors.length) fail('Selbstprüfung:\n  ' + errors.join('\n  '))

  const size = du(out)
  console.log(`Quelle: ${src}`)
  console.log(`Grundbibliothek: ${out}`)
  console.log(`Symbole: ${symItems.length} (davon ${[...wantSym].filter(id => id.startsWith('power:')).length} Versorgungssymbole) in ${byFile.size} Dateien${reduced ? `, ${reduced} verkleinert` : ''}`)
  console.log(`Footprints: ${fpItems.length}`)
  console.log(`Größe: ${(size / 1024 / 1024).toFixed(2)} MB`)
  console.log('Selbstprüfung: alle verwendeten Kennungen auflösbar.')
}

function du(dir: string): number {
  let n = 0
  for (const f of readdirSync(dir, { withFileTypes: true })) n += f.isDirectory() ? du(join(dir, f.name)) : statSync(join(dir, f.name)).size
  return n
}

/** Stand einer KiCad-Quellbibliothek, soweit im Quellordner ermittelbar (Commit oder Indexdatum) */
type Stand = { text: string; commit?: string }

/**
 * Quellstand von <src>/<dir>: Git-Commit, wenn der Ordner ein Git-Klon ist; sonst der Commit aus dem Kommentar des
 * heruntergeladenen Archivs <src>/_zip/<repo>.zip (GitLab schreibt dort die Commit-Kennung hinein); sonst das Datum
 * des BoardLab-Suchindex (Feld „built").
 */
function quellstand(dir: string, repo: string, built: string): Stand {
  const repoDir = join(src, dir)
  if (existsSync(join(repoDir, '.git'))) {
    try {
      const commit = execFileSync('git', ['-C', repoDir, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
      if (/^[0-9a-f]{40}$/.test(commit)) return { text: `Git-Commit ${commit}`, commit }
    } catch { /* kein git verfügbar – weiter mit Archiv bzw. Index */ }
  }
  const zip = join(src, '_zip', repo + '.zip')
  const commit = existsSync(zip) ? zipComment(zip).trim() : ''
  if (/^[0-9a-f]{40}$/.test(commit)) return { text: `Commit ${commit} (laut Archiv \`_zip/${repo}.zip\`)`, commit }
  return { text: `Stand des Suchindex ${built.slice(0, 10)}` }
}

/** Kommentar eines ZIP-Archivs (Ende des zentralen Verzeichnisses), ohne das Archiv ganz zu lesen */
function zipComment(file: string): string {
  const fd = openSync(file, 'r')
  try {
    const size = fstatSync(fd).size, len = Math.min(size, 22 + 0xffff)
    const buf = Buffer.alloc(len)
    readSync(fd, buf, 0, len, size - len)
    for (let i = len - 22; i >= 0; i--) {
      if (buf.readUInt32LE(i) !== 0x06054b50) continue
      const n = buf.readUInt16LE(i + 20)
      if (i + 22 + n === len) return buf.toString('latin1', i + 22, i + 22 + n)
    }
    return ''
  } finally { closeSync(fd) }
}

function liesmich(nSym: number, nFp: number, full: { symbols: number; footprints: number }, stand: { symbole: Stand; footprints: Stand }, licenses: string[], reduced: number): string {
  const de = (n: number) => n.toLocaleString('de-DE')
  // CC-BY-SA verlangt Urheber, Titel, Lizenz, Quelle und die Angabe von Änderungen: gekürzte Sammeldateien und den
  // eigenen Suchindex ausdrücklich nennen
  const dateien = reduced
    ? `Die Footprint-Dateien (\`*.kicad_mod\`) sind unverändert übernommen. Die Symbol-Dateien (\`*.kicad_sym\`) ebenfalls –
bis auf ${de(reduced)} Symbol-Sammeldatei${reduced === 1 ? '' : 'en'}, in der${reduced === 1 ? '' : 'en'} nur die nicht benötigten Symbole entfernt wurden
(geändert: die Datei${reduced === 1 ? ' ist' : 'en sind'} gekürzt; die übernommenen Symbole selbst sind unverändert).`
    : 'Die Symbol-Dateien (`*.kicad_sym`) und Footprint-Dateien (`*.kicad_mod`) sind unverändert übernommen; es fehlen nur die nicht benötigten Dateien.'
  const link = (repo: string, s: Stand) => s.commit ? `https://gitlab.com/kicad/libraries/${repo}/-/tree/${s.commit}` : `https://gitlab.com/kicad/libraries/${repo}`
  return `# BoardLab-Grundbibliothek

Diese Bibliothek liefert BoardLab im Installer mit, damit „Neue Platine entwerfen", die Bausteine, Prüfpunkte und
Passermarken ohne weiteren Download funktionieren. Sie enthält nur die Teile, die BoardLab selbst verwendet:
${de(nSym)} Symbole und ${de(nFp)} Footprints (die volle Bibliothek hat ${de(full.symbols)} Symbole und ${de(full.footprints)} Footprints).
3D-Modelle sind nicht enthalten – die 3D-Ansicht zeigt dafür vereinfachte Gehäuse.

Die Ordnerstruktur und der Suchindex (\`index/symbols.json\`, \`index/footprints.json\`) entsprechen der vollen
Bibliothek. Die Datei \`grundbibliothek.json\` kennzeichnet den Ordner als Grundbibliothek.

## Herkunft

Werk: die offiziellen KiCad-Bibliotheken kicad-symbols und kicad-footprints, Urheber: KiCad Libraries Team
(https://gitlab.com/kicad/libraries). Verwendeter Quellstand:
- kicad-symbols: ${stand.symbole.text} – ${link('kicad-symbols', stand.symbole)}
- kicad-footprints: ${stand.footprints.text} – ${link('kicad-footprints', stand.footprints)}

${dateien}
Den Suchindex (\`index/symbols.json\`, \`index/footprints.json\`) hat BoardLab aus den Metadaten dieser Dateien erzeugt:
gefiltert auf die enthaltenen Symbole und Footprints und ohne 3D-Angaben. \`grundbibliothek.json\` und diese
Datei stammen von BoardLab. Erzeugt wird der Ordner mit \`npx tsx tools/grundbibliothek.ts [Ordner der vollen Bibliothek]\`.

## Lizenz

Die KiCad-Bibliotheken stehen unter der Creative-Commons-Lizenz CC-BY-SA 4.0
(https://creativecommons.org/licenses/by-sa/4.0/) mit einer Ausnahme: Wer mit ihnen Schaltpläne und Platinen
entwirft, darf diese Entwürfe ohne Einschränkung weitergeben und verwenden. Diese Grundbibliothek als Ganzes (auch der
daraus erzeugte Suchindex) wird unter derselben Lizenz weitergegeben. Der vollständige Lizenztext liegt bei:
${licenses.map(l => `- \`${l}\``).join('\n')}

## Volle Bibliothek verwenden

Für alle KiCad-Bauteile und die 3D-Modelle die volle Bibliothek einrichten: den Ordner „BoardLab-Bibliothek" mit den
entpackten KiCad-Bibliotheken (kicad-symbols, kicad-footprints, kicad-packages3D von https://gitlab.com/kicad/libraries)
und dem BoardLab-Suchindex. Er liegt dem Installer wegen seiner Größe (rund 3,4 GB mit 3D-Modellen) nicht bei. Einrichten:
die KiCad-Bibliotheken in den Ordner klonen (Anleitung im README von BoardLab, Abschnitt „Bauteilbibliothek"),
danach baut \`npx tsx tools/build-library.ts <Ordner>\` aus dem BoardLab-Quelltext den Suchindex. In BoardLab den Ordner im Bibliotheksfenster mit „Ordner der vollen Bibliothek wählen …" auswählen.
BoardLab findet sie auch von selbst unter „Dokumente\\BoardLab-Bibliothek" oder über die Umgebungsvariable BOARDLAB_LIB.
Erst wenn keine volle Bibliothek gefunden wird, verwendet BoardLab diese Grundbibliothek.
`
}

// nur beim direkten Aufruf erzeugen – der Test importiert reduceSymbolFile
if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) main()
