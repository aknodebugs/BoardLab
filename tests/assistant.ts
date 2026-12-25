// Assistent: Ausgabe von Claude Code lesen, Schutz vor API-Abrechnung, Live-Brücke zum offenen Projekt.
//   npx tsx tests/assistant.ts
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Board } from '../src/core/model'
import { authStatus, billedMethod, chatArgs, cleanEnv, loginSpec, newParseState, parseAuth, parseLine, runChat, type ChatEvent } from '../src/assistant/claude'
import { mcpConfigFor, startLiveServer, type LiveBridge } from '../src/assistant/live'
import { cmdArg, killTree, launchSpec, shimTarget, startProgram } from '../src/net/programs'
import { miniPdf } from './fixtures/minipdf'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const J = (o: unknown) => JSON.stringify(o)
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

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
const SID = '0b1c2d3e-1111-4222-8333-444455556666'
const args = chatArgs({ exe: 'claude', prompt: 'x', mcpConfig: 'm.json', systemFile: 's.txt', cwd: '.', resume: SID })
ok(args[args.indexOf('--tools') + 1] === '' && args.includes('--strict-mcp-config') && args[args.indexOf('--allowedTools') + 1] === 'mcp__boardlab', 'Aufruf: keine eingebauten Werkzeuge, nur der BoardLab-Server')
ok(args[args.indexOf('--resume') + 1] === SID && !args.includes('x'), 'Aufruf: Gespräch wird fortgesetzt, die Frage steht nicht in der Kommandozeile')
const wild = (resume: string, model: string) => chatArgs({ exe: 'claude', prompt: 'x', mcpConfig: 'm.json', systemFile: 's.txt', cwd: '.', resume, model }).join(' ')
ok(['--dangerously-skip-permissions', 'lokal', SID + ' --x', SID + '" & calc'].every(r => !wild(r, 'opus').includes('--resume')) && wild(SID, 'opus').includes('--model opus'), 'Gesprächskennung nur als Kennung: kein weiterer Schalter, keine Befehle')
ok(['--mcp-config', '-x', 'a b', 'a"b', '%PATH%'].every(m => !wild(SID, m).includes('--model')) && wild(SID, 'claude-opus-5-5').includes('--model claude-opus-5-5'), 'Modellname: nie ein Schalter')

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

if (process.platform === 'win32') {
  console.log('Programme hinter .cmd-Dateien (npm)')
  const until = async (c: () => boolean, ms = 8000) => { for (const t = Date.now(); Date.now() - t < ms; await wait(50)) if (c()) return true; return c() }
  const dir = mkdtempSync(join(tmpdir(), 'boardlab & shim ')), pkg = join(dir, 'node_modules', 'claude')
  mkdirSync(pkg, { recursive: true })
  const env = { ...process.env, PATH: dirname(process.execPath) }
  const read = (c: ChildProcess) => new Promise<string>((resolve, reject) => { let t = ''; c.stdout!.setEncoding('utf8').on('data', d => { t += d }); c.on('error', reject); c.on('close', () => resolve(t)) })
  writeFileSync(join(pkg, 'cli.js'), `if (process.argv[2] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' })); process.exit() }
if (process.argv.includes('-p')) { require('fs').writeFileSync(require('path').join(process.cwd(), 'pid.txt'), String(process.pid)); console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's', apiKeySource: 'none' })); setInterval(() => {}, 1000) }
else console.log(JSON.stringify(process.argv.slice(2)))
`)
  const head = '@ECHO off\r\nSETLOCAL\r\nSET dp0=%~dp0\r\n', prog = (n: string) => `IF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=${n}"\r\n)\r\n`
  const shim = (name: string, text: string) => { const f = join(dir, name); writeFileSync(f, text); return f }
  const npm = shim('claude.cmd', head + prog('node') + 'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%" --no-warnings "%dp0%\\node_modules\\claude\\cli.js" %*\r\n')
  const t = shimTarget(npm, env)
  ok(t?.exe === process.execPath && t.args.join() === '--no-warnings,' + join(pkg, 'cli.js'), 'npm-Datei: node und Skript dahinter erkannt')
  const old = shim('alt.cmd', '@IF EXIST "%~dp0\\node.exe" (\r\n  "%~dp0\\node.exe"  "%~dp0\\node_modules\\claude\\cli.js" %*\r\n) ELSE (\r\n  node  "%~dp0\\node_modules\\claude\\cli.js" %*\r\n)\r\n')
  ok(shimTarget(old, env)?.args.join() === join(pkg, 'cli.js') && shimTarget(shim('um.cmd', '@echo off\r\n"%~dp0alt.cmd" %*\r\n'), env)?.args.join() === join(pkg, 'cli.js'), 'ältere npm-Datei und eine .cmd vor einer .cmd')
  writeFileSync(join(pkg, 'claude.exe'), '')
  ok(shimTarget(shim('exe.cmd', head + '"%dp0%\\node_modules\\claude\\claude.exe"   %*\r\n'), env)?.exe === join(pkg, 'claude.exe'), 'npm-Datei vor einer .exe')
  ok(!shimTarget(shim('bun.cmd', head + prog('bun') + '"%_prog%"  "%dp0%\\node_modules\\claude\\cli.js" %*\r\n'), env) && !shimTarget(join(dir, 'fehlt.cmd'), env), 'anderer Interpreter oder keine Datei: nicht erkannt')
  const nasty = ['%USERNAME%', 'a" & echo x', 'c\nd', '', '!x! ^&|<>', 'C:\\Mit Leer\\']
  ok(await read(startProgram(npm, nasty, { env, stdio: 'pipe' })) === J(nasty) + '\n', 'Argumente kommen wörtlich an: %, Anführungszeichen, &, Zeilenumbruch, leer')
  // eigene .cmd, deren Aufbau nicht erkannt wird: über cmd.exe, aber nur mit unbedenklichen Argumenten
  const own = shim('eigen & (1).cmd', `@echo off\r\n"${process.execPath}" "${join(pkg, 'cli.js')}" %*\r\n`)
  const plain = ['--tools', '', 'Pfad & (x) ^ <y>', 'C:\\Mit Leer\\']
  ok(launchSpec(own, [], env).verbatim && await read(startProgram(own, plain, { env, stdio: 'pipe' })) === J(plain) + '\n', 'eigene .cmd läuft über cmd.exe, Sonderzeichen bleiben in Anführungszeichen')
  const refused = ['"', '%PATH%', '!x!', 'a\nb', 'a\rb', '\0'].filter(x => { try { cmdArg(x); return false } catch { return true } })
  ok(refused.length === 6, 'cmd.exe: Anführungszeichen, %, ! und Steuerzeichen werden abgelehnt')
  ok((await authStatus(npm)).subscription && (await authStatus(own)).subscription, 'Anmeldestand über beide Arten von .cmd')
  // Anhalten beendet auch das Programm hinter der .cmd
  const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
  for (const [exe, what] of [[npm, 'npm-Datei'], [own, 'eigene .cmd']] as const) {
    const cwd = mkdtempSync(join(dir, 'lauf ')), ev: ChatEvent[] = [], pf = join(cwd, 'pid.txt')
    const r = runChat({ exe, prompt: 'x', mcpConfig: 'm.json', systemFile: 's.txt', cwd }, e => ev.push(e))
    await until(() => ev.length > 0 && existsSync(pf))
    const pid = Number(readFileSync(pf, 'utf8')), was = alive(pid)
    r.stop()
    ok(was && ev.map(e => e.type).join() === 'start,done' && await until(() => !alive(pid)), `Anhalten beendet Claude Code auch hinter der .cmd (${what})`)
  }
  const bad: ChatEvent[] = []
  await runChat({ exe: own, prompt: 'x', mcpConfig: '%APPDATA%.json', systemFile: 's.txt', cwd: dir }, e => bad.push(e)).done
  ok(bad.length === 1 && bad[0].type === 'error' && /ließ sich nicht starten/.test(bad[0].text), 'nicht sicher aufrufbar: Meldung statt Absturz')
  // Anmeldefenster: derselbe Aufruf, hier ohne neues Fenster und ohne offen zu bleiben
  const odd = join(dir, "100% ^ & o'k"); mkdirSync(odd); const out = join(dir, 'login.txt')
  writeFileSync(join(odd, 'claude.cmd'), `@echo off\r\n>"${out}" echo %*\r\n`)
  const l = loginSpec(join(odd, 'claude.cmd'))
  const c = spawn(l.file, l.args.map(x => x.replace('"Claude anmelden"', '"Claude anmelden" /b').replace(' /k ', ' /c ')), { env: l.env, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true })
  ok(await until(() => existsSync(out) && /auth login --claudeai/.test(readFileSync(out, 'utf8'))), 'Anmeldefenster startet genau das gefundene Programm, auch mit Sonderzeichen im Pfad')
  killTree(c)
  await wait(200); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

console.log('Live-Brücke')
// Oberfläche nachgestellt: ein Projekt mit Versionszähler
const ui = { board: null as Board | null, version: 0, sets: [] as { tool: string; fresh: boolean }[], gets: 0, sent: 0 }
const bridge: LiveBridge = {
  async get(have) { ui.gets++; if (have === ui.version) return { version: ui.version }; ui.sent++; return { version: ui.version, board: ui.board ? structuredClone(ui.board) : null } },
  async set(board, info) { ui.board = structuredClone(board); ui.sets.push(info); return ++ui.version }
}
// Werkzeuge lesen nur freigegebene Ordner – der Test legt sein Datenblatt im Temp-Ordner ab
process.env.BOARDLAB_MCP_DIRS = tmpdir()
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
// Werkzeug, das erst eine Datei liest (asynchron): Seine Änderung muss in der Oberfläche ankommen, das nächste wartet
{
  const dir = mkdtempSync(join(tmpdir(), 'boardlab-live-')), pdf = join(dir, 'Test.pdf')
  writeFileSync(pdf, miniPdf([[{ x: 60, y: 740, s: 'TPS54360 Testdatenblatt', size: 18 }]]))
  const n = ui.sets.length
  const [a, b] = await Promise.all([call('datasheet_import', { path: pdf, mpn: 'TPS54360' }), call('set_board_size', { width: 80, height: 40 })])
  ok(!a.err && ui.sets[n]?.tool === 'datasheet_import' && Object.values(ui.board!.datasheets ?? {}).some(d => d.mpn === 'TPS54360'), 'Datenblatt einlesen: die Zuordnung landet im Projekt der Oberfläche')
  ok(!b.err && ui.sets.length === n + 2 && ui.board!.bbox.maxX - ui.board!.bbox.minX === 80, 'das Werkzeug danach wartet und baut darauf auf')
  rmSync(dir, { recursive: true, force: true })
}
// ein Programm hält mitten in einer Anfrage inne: Das Beenden wartet nicht darauf
const idle = connect(live.port, '127.0.0.1', () => idle.write('POST /mcp HTTP/1.1\r\nHost: x\r\n')).on('error', () => undefined)
await wait(100)
const t0 = Date.now()
await client.close(); await live.close(); idle.destroy()
ok(Date.now() - t0 < 2000, 'Beenden wartet nicht auf offene Verbindungen')

console.log(failed ? `\n${failed} Fehler` : '\nAssistent: alles in Ordnung')
if (failed) process.exit(1)
