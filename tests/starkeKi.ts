// BoardLab arbeitet nur mit einer starken KI zusammen: Keine Oberfläche, Hilfe oder Anleitung bietet noch ein Modell auf dem eigenen
// Rechner an, und Einstellungen aus Fassungen, die das taten, laden ohne Fehler und führen zu „KI verbinden".
//   npx tsx tests/starkeKi.ts
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CLIENT, CLIENT_IDS, offered } from '../src/net/kiProgramme'
import { readSettings, updateSettings } from '../src/net/settings'
import { TOPICS, topicById } from '../src/renderer/src/help/topics'
import { TOURS } from '../src/renderer/src/help/tours'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const root = join(import.meta.dirname, '..'), read = (f: string) => readFileSync(join(root, f), 'utf8')
const walk = (d: string): string[] => readdirSync(join(root, d), { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`])

console.log('Angebote')
{
  /** Programme, Modelle und Bedienschritte, die es nur für Modelle auf dem eigenen Rechner gab */
  const OFFER = /ollama|llama\.?cpp|llama-server|nomic-embed|\bqwen|gpt-oss|\bgguf|lokale[nrs]?\s+(?:ki|sprachmodell|assistent)|lokales modell|(?:auf|unter) \*{0,2}„?lokal[“"]?\*{0,2} umschalten|\*\*lokal\*\*|\b(?:ein|an)lernen|\beingelernt|\bangelernt|suchmodell|local:(?:info|setup|tune|cancel)|wissen:(?:learn|pullEmbed|forget)|11434/i
  /** Diese Zeilen erklären, was mit alten Ständen geschieht; sie bieten nichts an */
  const PAST = /Fassung(?:en)? bis 0\.24|ältere Fassung/
  const hits = (files: string[]) => files.flatMap(f => read(f).split(/\r?\n/).flatMap((l, i) => OFFER.test(l) && !PAST.test(l) ? [`${f}:${i + 1} ${OFFER.exec(l)![0]}`] : []))
  const code = walk('src').filter(f => /\.(tsx?|css|html)$/.test(f) && !/\.gen\.ts$/.test(f)), app = hits(code), docs = hits(['README.md', 'docs/ANLEITUNG.md', 'docs/HAERTETEST.md', ...walk('wissen')]), tools = hits(walk('tools').filter(f => /\.(ts|cjs|mjs)$/.test(f)))
  ok(!app.length, `Programm (${code.length} Dateien)${app.slice(0, 8).map(x => '\n       ' + x).join('')}`)
  ok(!docs.length, `README, Anleitung und Grundwissen${docs.slice(0, 8).map(x => '\n       ' + x).join('')}`)
  ok(!tools.length, `Skripte${tools.slice(0, 8).map(x => '\n       ' + x).join('')}`)
  ok(OFFER.test('Im Assistenten auf **Lokal** umschalten') && OFFER.test('Lokale KI einrichten') && !OFFER.test('liest das PDF lokal'), 'die Suche erkennt ein Angebot und lässt „lokal" in anderem Sinn stehen')
  ok(!topicById('assistant-local') && !topicById('assistant-tune') && TOPICS.every(t => t.see?.every(s => topicById(s)) ?? true), 'Hilfethemen dazu sind weg, kein Verweis läuft ins Leere')
  ok(!['assistant-local', 'assistant-local-chat', 'assistant-tune', 'assistant-wissen-chat'].some(n => existsSync(join(root, 'docs/img', n + '.jpg')) || existsSync(join(root, 'src/renderer/public/help', n + '.jpg'))), 'die Bilder dazu auch')
  const assist = JSON.stringify(topicById('assistant')) + JSON.stringify(TOURS)
  ok(/starke KI/.test(assist) && /ChatGPT, Claude, Gemini, Copilot/.test(assist), 'die Hilfe führt zur starken KI')
}

console.log('Programme im Fenster „KI verbinden"')
{
  ok(CLIENT_IDS.filter(id => !offered(id)).join() === 'lmstudio' && CLIENT_IDS.filter(id => offered(id)).length === CLIENT_IDS.length - 1, 'ein Programm nur für Modelle auf dem eigenen Rechner wird nicht angeboten, alle anderen schon')
  ok(!offered('lmstudio', 'free') && offered('lmstudio', 'ok') && offered('lmstudio', 'old') && /empfehlen wir BoardLab nicht/.test(CLIENT.lmstudio.what), 'wer es früher verbunden hat, kann den Eintrag noch sehen und trennen')
}

console.log('Alte Einstellungen')
{
  const dir = mkdtempSync(join(tmpdir(), 'boardlab-alt-')), file = join(dir, 'settings.json')
  const old = { libraryDir: 'D:\\Bibliothek', localModelUrl: 'http://127.0.0.1:9999', localContext: 32768, chatMode: 'local', assistant: { mode: 'lokal' } }
  writeFileSync(file, JSON.stringify(old))
  const s = readSettings(file)
  ok(s.libraryDir === old.libraryDir, 'settings.json mit Angaben zu einem lokalen Modell lädt')
  updateSettings(file, x => { x.lastFolder = 'D:\\Platinen' })
  const now = JSON.parse(readFileSync(file, 'utf8')) as typeof old & { lastFolder?: string }
  ok(now.lastFolder === 'D:\\Platinen' && now.localModelUrl === old.localModelUrl && now.localContext === 32768 && now.assistant.mode === 'lokal', 'beim Speichern bleiben sie stehen, BoardLab löscht nichts davon')
  rmSync(dir, { recursive: true, force: true })

  // gemerkte Auswahl des Fensters
  const store = new Map<string, string>([['boardlab:chatMode', 'local'], ['boardlab:localModel', 'local:server:beispiel:8b'], ['boardlab:chatModel', 'local:server:beispiel:8b']])
  const g = globalThis as Record<string, unknown>
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) }, removeItem: (k: string) => { store.delete(k) } }
  g.window = g; g.document ??= { documentElement: { dataset: {} }, addEventListener: () => undefined }
  const { createElement } = await import('react'), { renderToStaticMarkup } = await import('react-dom/server')
  const draw = async (chat: object | undefined) => { g.boardlab = chat && { chat }; const m = await import('../src/renderer/src/assistantPanel'); return { m, html: renderToStaticMarkup(createElement(m.AssistantPanel, { context: '', big: false, setBig: () => undefined, onConnect: () => undefined })) } }
  const { m, html } = await draw({ status: async () => ({ found: false }) })
  ok(m.knownModel('local:server:beispiel:8b') === '' && m.knownModel(null) === '' && m.knownModel('opus') === 'opus', 'ein gemerktes lokales Modell heißt Standard, ein Claude-Modell bleibt gewählt')
  ok(/KI verbinden \(MCP\)/.test(html) && !/Lokal|role="tab"|<select|<textarea/.test(html), 'mit alter Auswahl „Lokal" steht im Feld „KI verbinden", ohne Umschalter')
  ok(store.get('boardlab:localModel') === 'local:server:beispiel:8b' && store.get('boardlab:chatMode') === 'local', 'das Gemerkte selbst bleibt unangetastet')
}

console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung')
process.exit(failed ? 1 : 0)
