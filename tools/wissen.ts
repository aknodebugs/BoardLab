// Grundwissen-Paket bauen: wissen/*.md → src/assistant/wissenPack.gen.ts (wird mit dem Programm ausgeliefert).
// Prüft dabei das Format (Abschnitte, Quiz). Aufruf: npx tsx tools/wissen.ts   (läuft auch in tools/docs.ts mit)
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parsePack } from '../src/assistant/knowledge'

export function buildPack(root = join(import.meta.dirname, '..')): { files: number; sections: number; quiz: number; problems: string[] } {
  const dir = join(root, 'wissen'), problems: string[] = []
  const files = readdirSync(dir).filter(f => f.endsWith('.md')).sort()
  const pack = files.map(f => ({ file: f, text: readFileSync(join(dir, f), 'utf8').replace(/\r\n/g, '\n') }))
  let sections = 0, quiz = 0
  for (const p of pack) {
    const d = parsePack(p.text, p.file)
    sections += d.sections.length; quiz += d.quiz.length
    if (d.id + '.md' !== p.file) problems.push(`${p.file}: id „${d.id}" passt nicht zum Dateinamen`)
    if (d.sections.length < 3) problems.push(`${p.file}: nur ${d.sections.length} Abschnitte`)
    if (!d.quiz.length) problems.push(`${p.file}: kein Quiz`)
    for (const s of d.sections) { const w = s.text.split(/\s+/).length; if (w > 400) problems.push(`${p.file}: Abschnitt „${s.title}" hat ${w} Wörter`) }
  }
  const out = '// Automatisch erzeugt von tools/wissen.ts aus wissen/*.md – nicht von Hand ändern.\n'
    + 'export const WISSEN_PACK: { file: string; text: string }[] = ' + JSON.stringify(pack, null, 0).replace(/},{/g, '},\n{') + '\n'
  const target = join(root, 'src/assistant/wissenPack.gen.ts')
  let old = ''; try { old = readFileSync(target, 'utf8') } catch { /* neu */ }
  if (old !== out) writeFileSync(target, out)
  return { files: files.length, sections, quiz, problems }
}

if (/[\\/]tools[\\/]wissen\.ts$/.test(process.argv[1] ?? '')) {
  const r = buildPack()
  console.log(`wissen: ${r.files} Themen, ${r.sections} Abschnitte, ${r.quiz} Prüffragen`)
  for (const p of r.problems) console.log('  ! ' + p)
  if (r.problems.length) process.exitCode = 1
}
