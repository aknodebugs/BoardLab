// Texte für Claude nennen nur Werkzeuge, die es in seiner Liste findet: Ein ersetztes (handTools.ts, REPLACED) steht dort nicht mehr.
// Geprüft wird jeder Text im Quellcode, aus dem Antworten entstehen, dazu Anleitung, Beschreibungen und Vorlagen des Servers.
//   npx tsx tests/werkzeugnamen.ts
import './fixtures/heim'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { REPLACED } from '../src/mcp/handTools'
import { Session } from '../src/mcp/session'
import { registerPrompts } from '../src/mcp/prompts'
import { INSTRUCTIONS, registerTools } from '../src/mcp/tools'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
const root = resolve('src'), old = new RegExp(`\\b(${Object.keys(REPLACED).join('|')})\\b`, 'g')

console.log('Texte im Quellcode')
const files = ['core', 'mcp'].flatMap(d => (readdirSync(join(root, d), { recursive: true }) as string[]).filter(f => f.endsWith('.ts') && !/\.gen\.ts$/.test(f)).map(f => join(root, d, f)))
const hits: string[] = []; let texts = 0
/** Der Name eines Werkzeugs, wo es angemeldet wird verglichen wird oder die Ersetzungen stehen, ist kein Text für Claude */
const registers = (n: ts.Node) => {
  const p = n.parent
  if (ts.isCallExpression(p) && p.arguments[0] === n && /^(tool|this\.called|s\.called)$/.test(p.expression.getText())) return true
  if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken) return true
  for (let x: ts.Node | undefined = p; x; x = x.parent) if (ts.isVariableDeclaration(x) && /^(REPLACED|KEEP_LIVE|EASY_LOCKED)$/.test(x.name.getText())) return true
  return false
}
for (const f of files) {
  const src = ts.createSourceFile(f, readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true)
  const walk = (n: ts.Node) => {
    if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n)) { texts++; if (!registers(n)) for (const m of n.text.matchAll(old)) hits.push(`${relative(root, f)}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1} nennt ${m[1]} → ${REPLACED[m[1]]}`) }
    ts.forEachChild(n, walk)
  }
  walk(src)
}
for (const h of hits) console.log('    ' + h)
ok(texts > 10_000 && !hits.length, `${texts} Texte in ${files.length} Dateien nennen kein ausgeblendetes Werkzeug`)

console.log('Was der Server anbietet')
const server = new McpServer({ name: 'probe', version: '1' }), s = new Session(), client = new Client({ name: 'probe', version: '1' }, { capabilities: { elicitation: { form: {} } } })
registerTools(server, s, { feedback: true, form: async () => undefined }); registerPrompts(server, s)
const [a, b] = InMemoryTransport.createLinkedPair(); await Promise.all([server.connect(a), client.connect(b)])
const tools = (await client.listTools()).tools, names = new Set(tools.map(t => t.name)), known = new Set<string>()
const walk = (x: unknown) => { if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { known.add(k); if (k === 'enum') (v as unknown[]).forEach(e => known.add(String(e))); walk(v) } }
tools.forEach(t => walk(t.inputSchema))
const see = (where: string, text: string) => [...text.matchAll(/(?<![\w./-])[a-z]+(?:_[a-z0-9]+)+(?![\w./-])/g)].map(m => m[0]).filter(n => !names.has(n) && !known.has(n) && /^(add|set|get|list|schematic|move|sim|calc|route|auto|place|plan|build|view|run|check|export|remove|ask|open|save)_/.test(n)).map(n => `${where}: ${n}`)
const wrong = [...see('Anleitung', INSTRUCTIONS(false)), ...tools.flatMap(t => see(t.name, JSON.stringify(t)))]
for (const p of (await client.listPrompts()).prompts) wrong.push(...see('Vorlage ' + p.name, JSON.stringify(await client.getPrompt({ name: p.name, arguments: Object.fromEntries((p.arguments ?? []).map(x => [x.name, 'x'])) }))))
// Felder der Antworten heißen auch so; nur, was es wirklich nirgends gibt, ist ein Fehler
const fields = new Set(files.flatMap(f => [...readFileSync(f, 'utf8').matchAll(/\b([a-z]+(?:_[a-z0-9]+)+)\s*:/g)].map(m => m[1])))
const bad = wrong.filter(w => !fields.has(w.split(': ')[1]) || w.split(': ')[1] in REPLACED)
ok(tools.length > 60 && names.has('ask_user') && !bad.length, `Anleitung, ${tools.length} Beschreibungen und Vorlagen${bad.length ? ': ' + bad.join('; ') : ' nennen nur angebotene Werkzeuge'}`)
await client.close()
console.log(failed ? `\n${failed} Fehler` : '\nWerkzeugnamen: alles in Ordnung')
process.exit(failed ? 1 : 0)
