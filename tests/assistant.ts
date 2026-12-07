// Assistent: Ausgabe von Claude Code lesen, Schutz vor API-Abrechnung, Live-Brücke zum offenen Projekt.
//   npx tsx tests/assistant.ts
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Board } from '../src/core/model'
import { billedMethod, chatArgs, cleanEnv, newParseState, parseAuth, parseLine, type ChatEvent } from '../src/assistant/claude'
import { mcpConfigFor, startLiveServer, type LiveBridge } from '../src/assistant/live'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const J = (o: unknown) => JSON.stringify(o)

console.log('Kein API-Schlüssel')
const env = cleanEnv({ PATH: 'x', ANTHROPIC_API_KEY: 'sk-geheim', ANTHROPIC_BASE_URL: 'http://x', ANTHROPIC_AUTH_TOKEN: 't', CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_USE_VERTEX: '1', CLAUDECODE: '1', CLAUDE_CONFIG_DIR: 'c', USERPROFILE: 'u' })
ok(!('ANTHROPIC_API_KEY' in env) && !('ANTHROPIC_BASE_URL' in env) && !('ANTHROPIC_AUTH_TOKEN' in env), 'API-Schlüssel, Token und fremde Adresse sind aus der Umgebung entfernt')
ok(!('CLAUDE_CODE_USE_BEDROCK' in env) && !('CLAUDE_CODE_USE_VERTEX' in env) && !('CLAUDECODE' in env), 'Cloud-Zugänge (Bedrock, Vertex) ebenfalls')
ok(env.PATH === 'x' && env.CLAUDE_CONFIG_DIR === 'c' && env.USERPROFILE === 'u', 'der Rest der Umgebung bleibt')
let st = newParseState()
let ev = parseLine(J({ type: 'system', subtype: 'init', session_id: 's1', model: 'claude-opus-5-5', apiKeySource: 'ANTHROPIC_API_KEY' }), st)
ok(st.blocked && ev.length === 1 && ev[0].type === 'error' && /API-Schlüssel/.test((ev[0] as { text: string }).text), 'meldet Claude Code einen API-Schlüssel, wird abgebrochen')
st = newParseState()
ev = parseLine(J({ type: 'system', subtype: 'init', session_id: 's1', model: 'claude-opus-5-5', apiKeySource: 'none' }), st)
ok(!st.blocked && ev[0].type === 'start' && (ev[0] as { session: string }).session === 's1', 'Abo-Anmeldung (apiKeySource none) startet normal')
ok(billedMethod('api_key') && billedMethod('console') && billedMethod('bedrock') && !billedMethod('claude.ai') && !billedMethod('oauth'), 'Anmeldearten: nur das Abo gilt als kostenfrei')
let a = parseAuth(J({ loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max' }))
ok(a.loggedIn && a.subscription && a.plan === 'max', 'Anmeldestand: Abo erkannt')
a = parseAuth(J({ loggedIn: true, authMethod: 'api_key' }))
ok(a.loggedIn && !a.subscription, 'Anmeldestand: API-Schlüssel gilt nicht als Abo')
a = parseAuth(J({ loggedIn: false, authMethod: 'none' }))
ok(!a.loggedIn && !a.subscription, 'Anmeldestand: nicht angemeldet')
const args = chatArgs({ exe: 'claude', prompt: 'x', mcpConfig: 'm.json', systemFile: 's.txt', cwd: '.', resume: 'abc' })
ok(args[args.indexOf('--tools') + 1] === '' && args.includes('--strict-mcp-config') && args[args.indexOf('--allowedTools') + 1] === 'mcp__boardlab', 'Aufruf: keine eingebauten Werkzeuge, nur der BoardLab-Server')
ok(args[args.indexOf('--resume') + 1] === 'abc' && !args.includes('x'), 'Aufruf: Gespräch wird fortgesetzt, die Frage steht nicht in der Kommandozeile')

console.log('Ausgabe lesen')
st = newParseState()
const all: ChatEvent[] = []
for (const l of [
  J({ type: 'stream_event', event: { type: 'message_start' } }),
  J({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Ich schaue ' } } }),
  J({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'nach.' } } }),
  J({ type: 'assistant', message: { content: [{ type: 'text', text: 'Ich schaue nach.' }, { type: 'tool_use', id: 't1', name: 'mcp__boardlab__project_summary', input: {} }] } }),
  J({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: '{"name":"Demo"}' }] }] } }),
  'kein JSON',
  J({ type: 'assistant', message: { content: [{ type: 'text', text: 'Fertig.' }] } }),
  J({ type: 'result', subtype: 'success', is_error: false, result: 'Fertig.', session_id: 's1', num_turns: 2, duration_ms: 4200 })
]) all.push(...parseLine(l, st))
const text = all.filter(e => e.type === 'text').map(e => (e as { text: string }).text).join('')
ok(text.startsWith('Ich schaue nach.') && text.split('Ich schaue nach.').length === 2, 'gestreamter Text erscheint einmal, nicht doppelt')
ok(text.includes('Fertig.'), 'Text ohne Streaming kommt als Ganzes')
const tool = all.find(e => e.type === 'tool') as { name: string; id: string }
ok(tool?.name === 'project_summary' && tool.id === 't1', 'Werkzeugaufruf ohne mcp__boardlab__-Vorsatz')
const res = all.find(e => e.type === 'tool_result') as { ok: boolean; text: string }
ok(res?.ok && res.text.includes('Demo'), 'Werkzeugergebnis')
const done = all[all.length - 1] as { type: string; ok: boolean; seconds: number; session: string }
ok(done.type === 'done' && done.ok && done.seconds === 4.2 && done.session === 's1', 'Abschluss mit Dauer und Gesprächskennung')
st = newParseState()
ev = [...parseLine(J({ type: 'assistant', message: { model: '<synthetic>', content: [{ type: 'text', text: 'Not logged in · Please run /login' }] } }), st), ...parseLine(J({ type: 'result', is_error: true, result: 'Not logged in · Please run /login' }), st)]
ok(ev.length === 1 && ev[0].type === 'error' && (ev[0] as { login?: boolean }).login === true, 'nicht angemeldet: ein Hinweis mit Anmelde-Knopf, kein englischer Rohtext')

console.log('Live-Brücke')
// Oberfläche nachgestellt: ein Projekt mit Versionszähler
const ui = { board: null as Board | null, version: 0, sets: [] as { tool: string; fresh: boolean }[], gets: 0, sent: 0 }
const bridge: LiveBridge = {
  async get(have) { ui.gets++; if (have === ui.version) return { version: ui.version }; ui.sent++; return { version: ui.version, board: ui.board ? structuredClone(ui.board) : null } },
  async set(board, info) { ui.board = structuredClone(board); ui.sets.push(info); return ++ui.version }
}
const live = await startLiveServer(bridge)
ok(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(live.url) && live.token.length >= 40, 'Server lauscht nur lokal, mit Einmal-Schlüssel')
const bad = await fetch(live.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: J({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })
ok(bad.status === 401, 'ohne Schlüssel: abgelehnt (401)')
const cfg = JSON.parse(mcpConfigFor(live)).mcpServers.boardlab
ok(cfg.type === 'http' && cfg.headers.Authorization === 'Bearer ' + live.token, 'Konfiguration für Claude Code enthält Adresse und Schlüssel')

const client = new Client({ name: 'test', version: '1' })
await client.connect(new StreamableHTTPClientTransport(new URL(live.url), { requestInit: { headers: { Authorization: 'Bearer ' + live.token } } }))
const tools = (await client.listTools()).tools.map(t => t.name)
ok(tools.includes('route_all') && tools.includes('place_block') && tools.includes('list_blocks'), `Werkzeuge vorhanden (${tools.length}), auch Bausteine und „Alle verlegen“`)
ok(!tools.includes('save_project') && !tools.includes('open_project'), 'kein Dateizugriff im Live-Betrieb')
const call = async (name: string, a: Record<string, unknown> = {}) => { const r = await client.callTool({ name, arguments: a }) as { isError?: boolean; content: { text: string }[] }; return { err: !!r.isError, text: r.content[0].text } }
let r = await call('project_summary')
ok(r.err && /kein Projekt/i.test(r.text), 'ohne offenes Projekt: verständliche Meldung')
r = await call('new_project', { name: 'Test', width: 50, height: 30 })
ok(!r.err && ui.board?.name === 'Test' && ui.sets.length === 1 && ui.sets[0].fresh && ui.sets[0].tool === 'new_project', 'neues Projekt erscheint in der Oberfläche')
r = await call('set_board_size', { width: 60, height: 40 })
ok(!r.err && ui.board!.bbox.maxX - ui.board!.bbox.minX === 60 && ui.sets.length === 2 && !ui.sets[1].fresh, 'Änderung kommt als eigener Schritt an')
const sent = ui.sent
r = await call('project_summary')
ok(!r.err && ui.sets.length === 2 && ui.sent === sent, 'Lesen ändert nichts und überträgt die Platine nicht noch einmal')
// der Nutzer ändert in der App etwas – das nächste Werkzeug muss es sehen
ui.board = { ...ui.board!, name: 'Vom Nutzer umbenannt' }; ui.version++
r = await call('project_summary')
ok(JSON.parse(r.text).name === 'Vom Nutzer umbenannt', 'Änderung des Nutzers in der App ist beim nächsten Aufruf da')
// gleichzeitig: nichts geht verloren
const both = await Promise.all([call('set_rules', { clearance: 0.22 }), call('set_board_size', { width: 70, height: 40 })])
ok(both.every(x => !x.err) && ui.board!.bbox.maxX - ui.board!.bbox.minX === 70 && ui.board!.rules?.clearance === 0.22 && ui.board!.name === 'Vom Nutzer umbenannt', 'zwei Aufrufe gleichzeitig: beide Änderungen bleiben')
await client.close(); await live.close()

console.log(failed ? `\n${failed} Fehler` : '\nAssistent: alles in Ordnung')
if (failed) process.exit(1)
