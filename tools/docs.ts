// Schreibt die Anleitung für GitHub (docs/ANLEITUNG.md) aus denselben Texten wie die F1-Hilfe – mit den Bildern,
// die `npm run help:shots` samt eingezeichneten Nummern nach docs/img legt. So bleiben Hilfe und Anleitung gleich.
//   npx tsx tools/docs.ts
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HELP_GROUPS, TOPICS, type HelpBlock } from '../src/renderer/src/help/topics'
import { buildPack } from './wissen'

const root = join(import.meta.dirname, '..')
const anchor = (id: string) => `t-${id}`
const title = new Map(TOPICS.map(t => [t.id, t.title]))

function block(b: HelpBlock): string {
  if ('p' in b) return b.p
  if ('h' in b) return `#### ${b.h}`
  if ('steps' in b) return b.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')
  if ('list' in b) return b.list.map(s => `- ${s}`).join('\n')
  if ('tip' in b) return `> 💡 **Tipp:** ${b.tip}`
  if ('warn' in b) return `> ⚠️ **Achtung:** ${b.warn}`
  if ('keys' in b) return ['| Taste | Wirkung |', '|---|---|', ...b.keys.map(([k, v]) => `| \`${k}\` | ${v} |`)].join('\n')
  if ('pic' in b) { copyFileSync(join(root, 'src/renderer/public/help/bild', b.pic), join(root, 'docs/img/bild', b.pic)); return `![${b.caption}](img/bild/${b.pic})\n*${b.caption}*` }
  const file = `img/${b.shot}.jpg`
  if (!existsSync(join(root, 'docs', file))) return `*(Bild „${b.shot}" fehlt – \`npm run help:shots\`)*`
  const legend = Object.entries(b.marks ?? {}).map(([n, s]) => `**${n}** ${s}`).join(' · ')
  return `![${b.caption ?? b.shot}](${file})\n*${b.caption ?? ''}*${legend ? `\n\n${legend}` : ''}`
}

mkdirSync(join(root, 'docs/img/bild'), { recursive: true })
const out: string[] = [
  '# BoardLab – Anleitung mit Bildern', '',
  'Diese Seite wird aus der eingebauten Hilfe erzeugt (in der App: **F1** über jedem Bedienelement). Die Bilder stammen aus der laufenden App; die orangen Nummern gehören zur Legende unter dem Bild.', '',
  '## Inhalt', ''
]
for (const g of HELP_GROUPS) {
  const ts = TOPICS.filter(t => t.group === g)
  if (!ts.length) continue
  out.push(`**${g}:** ` + ts.map(t => `[${t.title}](#${anchor(t.id)})`).join(' · '), '')
}
for (const g of HELP_GROUPS) {
  const ts = TOPICS.filter(t => t.group === g)
  if (!ts.length) continue
  out.push(`## ${g}`, '')
  for (const t of ts) {
    out.push(`<a id="${anchor(t.id)}"></a>`, `### ${t.title}`, '', `*${t.summary}*`, '')
    for (const b of t.body) out.push(block(b), '')
    if (t.see?.length) out.push('Siehe auch: ' + t.see.filter(s => title.has(s)).map(s => `[${title.get(s)}](#${anchor(s)})`).join(' · '), '')
  }
}
writeFileSync(join(root, 'docs', 'ANLEITUNG.md'), out.join('\n'))
console.log(`docs/ANLEITUNG.md: ${TOPICS.length} Themen`)

// Werkzeugzahlen im README aus dem Code, damit sie nie veralten: <!--werkzeuge:app-->44<!--/--> (Assistent in der App)
// und <!--werkzeuge:mcp-->46<!--/--> (eigenständiger MCP-Server)
{
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js')
  const { registerTools } = await import('../src/mcp/tools')
  const { Session } = await import('../src/mcp/session')
  const count = (live: boolean) => registerTools(new McpServer({ name: 'zaehlen', version: '0' }), new Session(), { live, feedback: !live }).length
  const n = { app: count(true), mcp: count(false) }
  const f = join(root, 'README.md')
  const { readFileSync } = await import('node:fs')
  const before = readFileSync(f, 'utf8')
  const after = before.replace(/<!--werkzeuge:(app|mcp)-->\d+<!--\/-->/g, (_m, k: 'app' | 'mcp') => `<!--werkzeuge:${k}-->${n[k]}<!--/-->`)
  if (after !== before) writeFileSync(f, after)
  console.log(`README.md: ${n.app} Werkzeuge in der App, ${n.mcp} im MCP-Server`)
}

// Grundwissen-Paket mitbauen, damit Programm und wissen/*.md gleich bleiben
{ const w = buildPack(root); console.log(`wissen: ${w.files} Themen, ${w.sections} Abschnitte, ${w.quiz} Prüffragen`); for (const p of w.problems) console.log("  ! " + p); if (w.problems.length) process.exitCode = 1 }
