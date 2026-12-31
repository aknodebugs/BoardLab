// BoardLab setzt kein bestimmtes KI-Programm voraus: Texte nennen „die KI" oder den Namen, mit dem sich das Programm gemeldet hat.
// Ein Name steht nur dort, wo es um genau dieses Programm geht (seine Einstellungen, sein Konto, der Assistent mit Claude Code).
//   npx tsx tests/neutraleTexte.ts
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { TOPICS } from '../src/renderer/src/help/topics'
import { INSTRUCTIONS } from '../src/mcp/tools'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name).replace(/\\/g, '/')] : [])

/** Hier geht es um das genannte Programm selbst */
const OWN = /^src\/(net\/kiProgramme|main\/claudeConnect|main\/claudeIpc|main\/assistant|assistant\/claude|assistant\/hardware|update\/release)\.ts$/
/** So darf der Name vorkommen: als Produktname oder in einer Aufzählung von mindestens drei Programmen */
const FINE = [/Claude[- ](?:Code|Desktop|Abo|Konto|App|Erweiterung|Modell)/g, /BoardLab-Claude/g, /(?:(?:ChatGPT|Claude|Gemini(?: CLI)?|Copilot|Codex|Antigravity|Cursor)(?:, | und )){2,}\w+/g, /chatgpt openai codex claude/g, /Claude(?: ·| Sonnet| Opus| Haiku)|Claude über dein Abo|Assistent mit Claude|\*\*Claude\*\*, benutzt der Assistent|Mit Claude geht der Chat hier nur/g]
/** Einzelne Stellen, an denen genau dieses Programm gemeint ist */
const EXACT = new Set(['src/renderer/src/assistantPanel.tsx|Claude', 'src/renderer/src/entwurfDialog.tsx|Claude', 'src/renderer/src/claudeDialog.tsx|Claude: als Datei zum Doppelklicken', 'src/renderer/src/claudeDialog.tsx|Jetzt in Claude öffnen', 'src/renderer/src/claudeDialog.tsx|ChatGPT im Browser oder am Handy?'])
const NAME = /Claude|Antigravity|ChatGPT|Gemini\b/

/** Texte einer Quelldatei: Zeichenketten, Vorlagen und JSX-Text, ohne Einbindungen und Kennungen */
function texts(file: string): { line: number; text: string }[] {
  const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS), out: { line: number; text: string }[] = []
  const walk = (n: ts.Node) => {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return
    if (ts.isStringLiteralLike(n) || ts.isJsxText(n) || n.kind === ts.SyntaxKind.TemplateHead || n.kind === ts.SyntaxKind.TemplateMiddle || n.kind === ts.SyntaxKind.TemplateTail) out.push({ line: src.getLineAndCharacterOfPosition(n.getStart()).line + 1, text: (n as ts.LiteralLikeNode).text })
    ts.forEachChild(n, walk)
  }
  walk(src)
  return out
}
const strip = (t: string) => FINE.reduce((s, re) => s.replace(re, ''), t)

console.log('Oberfläche und Werkzeuge')
{
  const hits: string[] = [], raw: string[] = []
  let count = 0
  for (const f of files('src').filter(f => !OWN.test(f) && !f.startsWith('src/renderer/src/help/'))) for (const x of texts(f)) {
    count++
    if (NAME.test(strip(x.text)) && !EXACT.has(`${f}|${x.text.trim()}`)) hits.push(`${f}:${x.line} ${x.text.trim().slice(0, 120)}`)
    // Der Platzhalter muss durch say laufen, sonst stünde er im Fenster
    if (/\{KI\}/.test(x.text)) raw.push(f)
  }
  for (const h of hits) console.log('     ' + h)
  ok(!hits.length, `${count} Texte: kein Name eines KI-Programms, wo keines gemeint ist`)
  ok([...new Set(raw)].sort().join() === 'src/main/liveView.ts,src/renderer/src/App.tsx,src/renderer/src/claudeView.tsx,src/renderer/src/layoutView.tsx', 'der Platzhalter {KI} steht nur dort, wo er eingesetzt wird')
}
console.log('Hilfe')
{
  /** Diese Seite zählt die Programme auf und erklärt die einzelnen */
  const about = /\{"h":"Welche Programme"\}.*?(?=\{"h":"Adresse statt)|Nur für die Claude-Desktop-App/g
  const hits = TOPICS.flatMap(t => { const s = strip(JSON.stringify(t).replace(t.id === 'claude-connect' ? about : /$^/, '')); return NAME.test(s) ? [`${t.id}: …${s.slice(Math.max(0, s.search(NAME) - 60), s.search(NAME) + 60)}…`] : [] })
  for (const h of hits) console.log('     ' + h)
  ok(!hits.length, `${TOPICS.length} Seiten: neutral, wo keine bestimmte KI gemeint ist`)
}
console.log('Hinweise an die KI')
ok([true, false].every(l => !NAME.test(INSTRUCTIONS(l))), 'die Anleitung des MCP-Servers nennt kein Programm')
console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
