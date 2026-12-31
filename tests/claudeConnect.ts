// „Mit Claude verbinden": Einträge in erfundenen Profilordnern setzen, ersetzen, entfernen – nie im echten Profil.
//   npx tsx tests/claudeConnect.ts
import './fixtures/heim'
import { aiName, nameAi } from '../src/renderer/src/aiName'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { BRIDGE, bridgeEntry, chooseEntry, claudeStatus, clearStale, connectClaude, desktopFiles, disconnectClaude, editConfig, entryText, installBridge, jsonBreak, judgeEntry, marked, mergeEntry, parseConfig, refreshBridge, serverEntry, snippet, testClaude, testServer, PROCESS_MARK, type Places, type ServerEntry } from '../src/main/claudeConnect'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'boardlab-claude-')))
const WIN = process.platform === 'win32'
let n = 0
/** Neues, leeres Benutzerprofil mit Leerzeichen und Umlauten im Namen */
const profile = (o: { claudeExe?: string } = {}): Places & { roaming: string; local: string } => {
  const home = join(root, `Jörg Müller ${++n}`), roaming = join(home, 'AppData', 'Roaming'), local = join(home, 'AppData', 'Local')
  mkdirSync(roaming, { recursive: true }); mkdirSync(local, { recursive: true })
  return { home, roaming, local, env: { ...process.env, USERPROFILE: home, HOME: home, APPDATA: roaming, LOCALAPPDATA: local, CLAUDE_CONFIG_DIR: home }, claudeExe: o.claudeExe ?? null, dataDir: join(roaming, 'BoardLab'), now: () => new Date(2026, 11, 25, 14, 3, 7) }
}
const put = (file: string, text: string | Uint8Array) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); return file }
const read = (f: string) => readFileSync(f, 'utf8'), json = (f: string) => JSON.parse(read(f))
/** Programm mit Server in einem Ordner mit Leerzeichen und Umlauten; „BoardLab.exe" ist hier nur eine Attrappe */
const app = join(root, 'Programme für Büro', 'BoardLab')
put(join(app, 'BoardLab.exe'), 'Attrappe'); put(join(app, 'resources', 'mcp', 'server', 'index.js'), '')
const want = serverEntry({ packaged: true, execPath: join(app, 'BoardLab.exe'), resourcesPath: join(app, 'resources'), projectDir: '' })
const CFG = 'claude_desktop_config.json'

try {
  console.log('Startbefehl')
  ok(want.command.endsWith('BoardLab.exe') && want.env?.ELECTRON_RUN_AS_NODE === '1' && want.args[0].endsWith(join('mcp', 'server', 'index.js')) && want.args[1] === PROCESS_MARK, 'installiert: BoardLab.exe als Node mit dem mitgelieferten Server')
  ok(/^--type=/.test(PROCESS_MARK), 'der Prozess trägt --type=, damit die Update-Funktion ihn nicht als offenes Fenster zählt')
  const dev = serverEntry({ packaged: false, execPath: 'electron.exe', resourcesPath: '', projectDir: process.cwd() })
  ok(/node(\.exe)?$/i.test(dev.command) && dev.args[0] === '--import' && dev.args[1].startsWith('file:///') && dev.args[2].endsWith('server.ts'), 'Entwicklung: Node mit dem Quelltext, Lader mit vollem Pfad')
  const noNode = serverEntry({ packaged: false, execPath: 'electron.exe', resourcesPath: '', projectDir: process.cwd(), env: { PATH: '' } })
  ok(noNode.command === 'electron.exe' && noNode.env?.ELECTRON_RUN_AS_NODE === '1', 'Entwicklung ohne Node: Electron springt ein')

  console.log('JSON-Text bearbeiten')
  const entry = { command: 'x', args: ['a "b"', 'C:\\ü\\'] }
  const odd = '{\r\n\t"zahl": 1.50,\r\n\t"mcpServers" : { "a}": {"command":"c, \\"d\\" {"} },\r\n\t"liste":[1,\t2 , {"x":[]}],\r\n\t"ende": "\\u00fc"\r\n}\r\n'
  const oddNew = editConfig(odd, 'boardlab', entry)
  ok(odd.split('"mcpServers"').every(s => oddNew.includes(s.slice(0, 20))) && oddNew.startsWith(odd.slice(0, odd.indexOf('"} }') + 2)) && oddNew.endsWith(odd.slice(odd.indexOf('},\r\n\t"liste"'))), 'alles um den Eintrag herum bleibt Zeichen für Zeichen gleich (Tabs, CRLF, 1.50, \\u00fc)')
  ok(JSON.stringify(JSON.parse(oddNew).mcpServers.boardlab) === JSON.stringify(entry) && !/[^\r]\n/.test(oddNew), 'Eintrag richtig, Zeilenenden wie in der Datei')
  ok(JSON.stringify(JSON.parse(editConfig(oddNew, 'boardlab', undefined))) === JSON.stringify(JSON.parse(odd)), 'nach dem Entfernen steht wieder der alte Inhalt da')
  const samples = ['{}', '{ }', '{"a":1}', '{"mcpServers":{}}', '{"mcpServers":{"b":{"command":"z"}}}', '{\n  "mcpServers": {\n    "b": {\n      "command": "z"\n    }\n  }\n}\n', '{\n    "globalShortcut": ""\n}', '{"mcpServers":{"boardlab":{"command":"alt"},"b":{}}}', '{"mcpServers":{"b":{},"boardlab":{"command":"alt"},"c":[1,{"d":"}"}]}}', '{"mcpServers":{"boardlab":1,"b":2,"boardlab":3}}']
  ok(samples.every(t => {
    const a = editConfig(t, 'boardlab', entry), r = JSON.parse(a), b = JSON.parse(editConfig(a, 'boardlab', undefined)), o = JSON.parse(t)
    delete r.mcpServers.boardlab; if (o.mcpServers) delete o.mcpServers.boardlab; else o.mcpServers = {}
    return JSON.stringify(r) === JSON.stringify(o) && JSON.stringify(b) === JSON.stringify(o) && !b.mcpServers.boardlab
  }), `${samples.length} Formen (leer, einzeilig, eingerückt, vorn, mitten, doppelter Name): Hin- und Rückweg stimmen`)
  ok(editConfig(samples[5], 'boardlab', entry).startsWith(samples[5].slice(0, samples[5].indexOf('    }\n  }') + 5)), 'eingerückte Datei: der neue Eintrag steht hinter den vorhandenen')
  ok(editConfig('{"a":1}', 'boardlab', undefined) === '{"a":1}', 'nichts zu entfernen: Text unverändert')
  // Fehlerstelle selbst gesucht: sie muss dort liegen, wo auch JSON.parse ablehnt
  const broken: [string, number][] = [['{"a":1,}', 7], ['{"a" 1}', 5], ['{"a":[1 2]}', 8], ['{"a":1', 6], ['{"a":01}', 6], ["{'a':1}", 1], ['{"a":1} x', 8], ['// x\n{}', 0], ['{"a":"\n"}', 5]]
  ok(broken.every(([t, p]) => { try { JSON.parse(t); return false } catch { return jsonBreak(t) === p } }) && samples.every(t => jsonBreak(t) === -1) && jsonBreak(odd) === -1, `${broken.length} kaputte Texte: Fehlerstelle richtig benannt, gültige ohne Befund`)
  ok(['[]', '1', '{"mcpServers":[]}', '{"mcpServers":null}'].every(t => { try { parseConfig(t); return false } catch { return true } }), 'andere Formen als erwartet werden abgelehnt')

  console.log('Antigravity')
  {
    const none = profile(); ok(!(await claudeStatus(none, want)).antigravity.found && !(await connectClaude('antigravity', none, want, '')).ok && !existsSync(join(none.home, '.gemini')), 'nicht eingerichtet: nichts angelegt')
    const fresh = profile(); mkdirSync(join(fresh.local, 'Programs', 'Antigravity IDE'), { recursive: true })
    const file = (p: Places) => join(p.home, '.gemini', 'config', 'mcp_config.json')
    put(want.command, 'x'); put(want.args[0], 'x')
    const a = await connectClaude('antigravity', fresh, want, ''), made = json(file(fresh)).mcpServers.boardlab
    ok(a.ok && !a.backups.length && made.command === want.command && made.env.ELECTRON_RUN_AS_NODE === '1' && made.timeoutSeconds === 1800 && /Antigravity/.test(a.text + a.next), 'ohne Einstellungsdatei: wird angelegt, mit langer Wartezeit für große Platinen')
    const p = profile(), text = '{\n  "mcpServers": {\n    "easyeda-pro": {\n      "command": "node",\n      "disabled": true\n    }\n  }\n}\n'
    mkdirSync(join(p.home, '.gemini', 'antigravity'), { recursive: true }); put(file(p), text)
    const s = (await claudeStatus(p, want)).antigravity, r = await connectClaude('antigravity', p, want, s.entry), after = (await claudeStatus(p, want)).antigravity
    ok(s.found && s.state === 'free' && r.ok && r.backups.length === 1 && read(r.backups[0]) === text && json(file(p)).mcpServers['easyeda-pro'].disabled === true && after.state === 'ok', 'anderer Server bleibt unverändert, alte Datei gesichert, danach „verbunden"')
    ok((await disconnectClaude('antigravity', p, after.entry)).ok && JSON.stringify(json(file(p))) === JSON.stringify(JSON.parse(text)), 'Trennen: wieder wie vorher')
    put(file(p), ''); ok((await connectClaude('antigravity', p, want, '')).ok && !!json(file(p)).mcpServers.boardlab, 'leere Datei (so legt Antigravity sie an) wird angenommen')
    put(file(p), '{ "mcpServers": { '); const bad = await connectClaude('antigravity', p, want, ''); ok(!bad.ok && read(file(p)) === '{ "mcpServers": { ', 'kaputte Datei: nichts geändert')
    const off = profile(); put(file(off), JSON.stringify({ mcpServers: { boardlab: { ...want, disabled: true, timeoutSeconds: 60 } } })); mkdirSync(join(off.home, '.gemini', 'antigravity'), { recursive: true })
    const o = (await claudeStatus(off, want)).antigravity, on = await connectClaude('antigravity', off, want, o.entry), e = json(file(off)).mcpServers.boardlab
    ok(o.state === 'off' && on.ok && e.disabled === undefined && e.timeoutSeconds === 60, 'abgeschalteter Eintrag wird wieder eingeschaltet, eigene Wartezeit bleibt')
    const older = profile(), was = put(join(older.home, '.gemini', 'antigravity', 'mcp_config.json'), '{}')
    ok((await connectClaude('antigravity', older, want, '')).ok && !!json(was).mcpServers.boardlab && !!json(file(older)).mcpServers.boardlab, 'ältere Fassung mit eigener Datei: beide Stellen')
    ok(JSON.stringify(JSON.parse(snippet(want)).mcpServers.boardlab) === JSON.stringify(want), 'Abschnitt für andere Programme ist gültiges JSON mit demselben Startbefehl')
    ok(aiName('antigravity-client') === 'Antigravity' && aiName('claude-ai') === 'Claude' && aiName('codex-mcp-client') === 'Codex' && aiName('gemini-cli-mcp-client') === 'Gemini' && aiName('Visual Studio Code') === 'Copilot' && nameAi('{KI} wartet. Der Stand von {KI} bleibt, Claude Code auch.', 'Antigravity') === 'Antigravity wartet. Der Stand von Antigravity bleibt, Claude Code auch.', 'die Oberfläche nennt das Programm, das wirklich arbeitet')
    ok(aiName('') === 'KI' && nameAi('{KI} wartet. Der Stand von {KI} bleibt, dann kann {KI} weiter. {KI} liest: {KI} fragt.', aiName('')) === 'Die KI wartet. Der Stand von der KI bleibt, dann kann die KI weiter. Die KI liest: Die KI fragt.', 'ohne Namen heißt es „die KI“, nicht Claude')
    ok(aiName(' Mein\n\u202eProgramm ') === 'Mein Programm' && aiName('x'.repeat(200)).length === 30, 'fremder Programmname: ohne Steuerzeichen und kurz')
  }

  console.log('Vermittler (hält die Verbindung bei Updates)')
  {
    const p = profile(), file = put(join(p.roaming, 'Claude', CFG), JSON.stringify({ mcpServers: { boardlab: { ...want, env: { ...want.env, BOARDLAB_MCP_DIRS: 'D:\\Platinen', BOARDLAB_LIB: 'D:\\Lib' } } } })), home = join(p.home, '.boardlab'), via = bridgeEntry(want, join(home, BRIDGE))
    put(join(p.local, 'AnthropicClaude', 'x'), ''); put(want.command, 'x'); put(want.args[0], 'x')
    const s = await claudeStatus(p, via, undefined, want)
    ok(s.desktop.state === 'weak' && !s.launchProblem && s.desktop.dirs[0] === 'D:\\Platinen' && (await claudeStatus(p, want)).desktop.state === 'ok', 'bisheriger Eintrag: „bis zum nächsten Update"; ohne Vermittler gilt er weiter als in Ordnung')
    ok(read(file).includes('index.js') && !read(file).includes(BRIDGE), 'nur nachgesehen, nichts geändert')
    put(join(home, BRIDGE), 'x'); const r = await connectClaude('desktop', p, via, s.desktop.entry), e = json(file).mcpServers.boardlab
    ok(r.ok && r.backups.length === 1 && e.command === join(home, BRIDGE) && e.args[0] === want.command && e.args.at(-1) === PROCESS_MARK && e.env.BOARDLAB_LIB === 'D:\\Lib' && e.env.BOARDLAB_MCP_DIRS === 'D:\\Platinen' && e.env.ELECTRON_RUN_AS_NODE === '1', 'nach dem Klick: Vermittler davor, Ordner und eigene Zusätze bleiben, Sicherung daneben')
    ok((await claudeStatus(p, via, undefined, want)).desktop.state === 'ok' && judgeEntry(e, want) === 'old', 'danach „verbunden"; ein BoardLab ohne Vermittler erkennt ihn als BoardLab')
    // ein Programm, das Windows nicht startet: direkter Weg, und das wird gesagt
    const js = put(join(p.home, 'server.mjs'), `let b='';process.stdin.on('data',d=>{b+=d;for(let i;(i=b.indexOf('\\n'))>=0;){const m=JSON.parse(b.slice(0,i));b=b.slice(i+1);if(m.id)console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,result:m.id===1?{}:{tools:[1]}}))}})`)
    const direct: ServerEntry = { command: process.execPath, args: [js] }, c = await chooseEntry(direct, put(join(p.home, 'mitgeliefert.exe'), 'kein Programm'), home, p.env, p.home)
    ok(c.entry === direct && /muss das verbundene Programm neu gestartet werden/.test(c.note ?? ''), 'gesperrt oder defekt: ' + c.note)
  }

  console.log('Vermittler erneuern und reparieren')
  {
    const p = profile(), dir = join(p.home, '.boardlab'), to = join(dir, BRIDGE), neu = put(join(root, 'neu.exe'), 'NEU'), via = bridgeEntry(want, to), exes = () => readdirSync(dir).filter(n => /\.exe$/.test(n)).join()
    put(join(p.local, 'AnthropicClaude', 'x'), ''); put(want.command, 'x'); put(want.args[0], 'x'); put(join(p.roaming, 'Claude', CFG), JSON.stringify({ mcpServers: { boardlab: via } })); put(to, 'ALT')
    // Schreiben unmöglich: Unter jedem Namen, den der Tausch benutzen könnte, liegt ein Ordner
    const now = Date.now; Date.now = () => 1e12; const tag = (1e12).toString(36); mkdirSync(join(dir, `boardlab-bruecke.neu-${tag}.exe`, 'x'), { recursive: true })
    let why = ''; try { await installBridge(neu, dir) } catch (e) { why = (e as Error).message } finally { Date.now = now }
    ok(!!why && readFileSync(to, 'utf8') === 'ALT' && !readdirSync(dir).some(n => /\.alt-/.test(n)), 'Schreiben scheitert: der alte bleibt an seinem Platz')
    rmSync(join(dir, `boardlab-bruecke.neu-${tag}.exe`), { recursive: true })
    utimesSync(put(join(dir, 'boardlab-bruecke.neu-rest.exe'), 'halb'), 1e9, 1e9); await installBridge(neu, dir); ok(readFileSync(to, 'utf8') === 'NEU' && !/neu-/.test(exes()), 'gelungen: neue Fassung da, Reste weg')
    ok((await claudeStatus(p, via, undefined, want)).desktop.state === 'ok', 'Stand: verbunden')
    rmSync(to); const s = await claudeStatus(p, via, undefined, want); ok(s.desktop.state === 'broken' && !s.launchProblem, 'Vermittler fehlt: Der Stand sagt es, statt „verbunden" zu melden')
    ok(await refreshBridge(neu, dir, p) === 'da' && (await claudeStatus(p, via, undefined, want)).desktop.state === 'ok', 'beim Programmstart kommt er wieder hin')
    const q = profile(); put(join(q.local, 'AnthropicClaude', 'x'), ''); put(join(q.roaming, 'Claude', CFG), JSON.stringify({ mcpServers: { boardlab: want } }))
    ok(await refreshBridge(neu, join(q.home, '.boardlab'), q) === 'nicht benutzt' && !existsSync(join(q.home, '.boardlab')), 'wer ihn nicht benutzt, bekommt ihn nicht ungefragt')
  }

  console.log('Einträge beurteilen')
  ok(judgeEntry(undefined, want) === 'free' && judgeEntry(want, want) === 'ok' && judgeEntry({ ...want, env: { ...want.env, BOARDLAB_LIB: 'D:\\Lib' } }, want) === 'ok', 'kein Eintrag, eigener Eintrag, eigener mit Zusatz')
  ok(judgeEntry({ ...want, command: 'D:\\alt\\BoardLab.exe' }, want) === 'old' && judgeEntry({ command: 'cmd', args: ['/c', 'D:\\BoardLab\\boardlab-mcp.cmd'] }, want) === 'old' && judgeEntry({ ...want, env: {} }, want) === 'old', 'anderes BoardLab: alt')
  ok(judgeEntry({ command: 'python', args: ['server.py'] }, want) === 'foreign' && judgeEntry({ url: 'https://x' }, want) === 'foreign' && judgeEntry('x', want) === 'foreign', 'etwas anderes: fremd')
  const merged = mergeEntry({ command: 'D:\\alt\\BoardLab.exe', args: [], env: { BOARDLAB_LIB: 'D:\\Lib', ELECTRON_RUN_AS_NODE: '0' }, type: 'stdio' }, want) as { env: Record<string, string>; type?: string }
  ok(merged.env.BOARDLAB_LIB === 'D:\\Lib' && merged.env.ELECTRON_RUN_AS_NODE === '1' && merged.type === 'stdio' && JSON.stringify(mergeEntry({ command: 'python', env: { KEY: '1' } }, want)) === JSON.stringify(want), 'eigene Zusätze am BoardLab-Eintrag bleiben, fremde Einträge werden ganz ersetzt')
  ok(!entryText({ command: 'x', args: [], env: { GEHEIM: 'abc123' } }).includes('abc123') && entryText({ command: 'x', args: [], env: { GEHEIM: 'abc123' } }).includes('GEHEIM'), 'Werte der Umgebung (Zugangsschlüssel) werden nie angezeigt')

  console.log('Claude-Desktop-App: leeres Profil')
  const p0 = profile(), s0 = await claudeStatus(p0, want)
  ok(!s0.desktop.found && !s0.code.found && !(await connectClaude('desktop', p0, want, '')).ok && !existsSync(join(p0.roaming, 'Claude')), 'nichts gefunden, nichts angelegt')
  const p1 = profile(); mkdirSync(join(p1.roaming, 'Claude'))
  const f1 = join(p1.roaming, 'Claude', CFG), s1 = await claudeStatus(p1, want)
  ok(s1.desktop.found && s1.desktop.state === 'free' && !existsSync(f1), 'Claude da, noch keine Datei: bereit; Nachsehen legt nichts an')
  const r1 = await connectClaude('desktop', p1, want, '')
  ok(r1.ok && !r1.backups.length && JSON.stringify(json(f1)) === JSON.stringify({ mcpServers: { boardlab: marked(want, 'desktop') } }) && (await claudeStatus(p1, want)).desktop.state === 'ok', 'verbunden, Datei neu angelegt')
  ok(readdirSync(join(p1.roaming, 'Claude')).join() === CFG, 'keine Zwischen- oder Sperrdatei bleibt liegen')
  const t1 = read(f1), again = await connectClaude('desktop', p1, want, entryText(marked(want, 'desktop')))
  ok(again.ok && /nichts geändert/.test(again.text) && read(f1) === t1 && readdirSync(dirname(f1)).length === 1, 'noch einmal verbinden: Datei unberührt, keine Sicherung')

  console.log('Vorhandene Server')
  const p2 = profile(), old2 = '{\r\n  "mcpServers": {\r\n    "wetter": {\r\n      "command": "npx",\r\n      "args": ["-y", "wetter-ü"],\r\n      "env": {"KEY": "geheim"}\r\n    }\r\n  },\r\n  "preferences": {"sidebar": true}\r\n}\r\n'
  const f2 = put(join(p2.roaming, 'Claude', CFG), old2), r2 = await connectClaude('desktop', p2, want, '')
  const cut = old2.indexOf('\r\n  },\r\n  "preferences"')
  ok(r2.ok && read(f2).startsWith(old2.slice(0, cut) + ',') && read(f2).endsWith(old2.slice(cut)), 'fremder Server und Einstellungen Zeichen für Zeichen erhalten')
  ok(r2.backups.length === 1 && /_Sicherung_2026-12-25_14-03-07\.json$/.test(r2.backups[0]) && dirname(r2.backups[0]) === dirname(f2) && read(r2.backups[0]) === old2, 'alte Datei liegt mit Datum daneben, Inhalt gleich')
  const d2 = await disconnectClaude('desktop', p2, entryText(marked(want, 'desktop')))
  ok(d2.ok && read(f2) === old2 && d2.backups[0] !== r2.backups[0], 'getrennt: Datei wieder genau wie vorher, zweite Sicherung mit eigenem Namen')
  const d2b = await disconnectClaude('desktop', p2, '')
  ok(d2b.ok && !d2b.backups.length && read(f2) === old2, 'noch einmal trennen ändert nichts')

  console.log('Fremder und alter Eintrag')
  const p3 = profile(), f3 = put(join(p3.roaming, 'Claude', CFG), JSON.stringify({ mcpServers: { boardlab: { command: 'python', args: ['anderes.py'], env: { TOKEN: 'abc' } } } }, null, 2))
  const s3 = await claudeStatus(p3, want), before3 = read(f3)
  ok(s3.desktop.state === 'foreign' && s3.desktop.entry.startsWith('python anderes.py'), 'fremder Eintrag wird gezeigt: ' + s3.desktop.entry)
  const blind = await connectClaude('desktop', p3, want, '')
  ok(!blind.ok && read(f3) === before3, 'ohne dass der Nutzer ihn gesehen hat, wird er nicht ersetzt')
  ok(!(await disconnectClaude('desktop', p3, '')).ok && read(f3) === before3, '… und auch nicht entfernt')
  ok((await connectClaude('desktop', p3, want, s3.desktop.entry)).ok && judgeEntry(json(f3).mcpServers.boardlab, want) === 'ok' && json(f3).mcpServers.boardlab.env.TOKEN === undefined, 'nach dem Klick ersetzt')

  console.log('Freigegebene Ordner')
  const po = profile(), fo = put(join(po.roaming, 'Claude', CFG), '{}'), docs = join(po.home, 'Documents', 'BoardLab'), envOf = () => json(fo).mcpServers.boardlab.env
  await connectClaude('desktop', po, want, '')
  const so = await claudeStatus(po, want)
  ok(so.desktop.dirs.join() === docs && envOf().BOARDLAB_MCP_DIRS === undefined, 'ohne Angabe: Dokumente\\BoardLab')
  const ro = await connectClaude('desktop', po, want, so.desktop.entry, [docs, 'D:\\Kunden Aufträge']), so2 = await claudeStatus(po, want)
  ok(ro.ok && envOf().BOARDLAB_MCP_DIRS === docs + ';D:\\Kunden Aufträge' && so2.desktop.state === 'ok' && so2.desktop.dirs.length === 2, 'zweiter Ordner steht im Eintrag, der Stand bleibt „verbunden"')
  ok((await connectClaude('desktop', po, { ...want, command: join(app, 'BoardLab.exe').toUpperCase() }, so2.desktop.entry)).ok && envOf().BOARDLAB_MCP_DIRS.includes('Kunden'), 'erneutes Verbinden behält die Freigabe')
  ok(!(await connectClaude('desktop', po, want, so2.desktop.entry, [])).ok && !(await connectClaude('desktop', po, want, so2.desktop.entry, ['a;b'])).ok, 'leere Liste und Strichpunkt im Namen werden abgelehnt')
  ok((await connectClaude('desktop', po, want, so2.desktop.entry, [docs])).ok && envOf().BOARDLAB_MCP_DIRS === undefined && envOf().ELECTRON_RUN_AS_NODE === '1', 'Freigabe zurückgenommen')

  console.log('Kaputte Dateien')
  for (const [name, bytes, re] of [
    ['Komma zu viel', '{\n  "mcpServers": {\n    "a": {"command": "x"},\n  }\n}', /Zeile 4, Zeichen 3/],
    ['abgeschnitten', '{"mcpServers": {"a": ', /kein gültiges JSON/],
    ['Kommentar', '// meine Einstellungen\n{}', /Zeile 1, Zeichen 1/],
    ['falsche Form', '{"mcpServers": []}', /unbekannte Form/],
    ['UTF-16', Buffer.from('\uFEFF{}', 'utf16le'), /UTF-8/],
    ['Latin-1', Buffer.from('{"name": "Müller"}', 'latin1'), /UTF-8/]
  ] as [string, string | Uint8Array, RegExp][]) {
    const p = profile(), f = put(join(p.roaming, 'Claude', CFG), bytes), raw = readFileSync(f), s = await claudeStatus(p, want), r = await connectClaude('desktop', p, want, ''), d = await disconnectClaude('desktop', p, '')
    ok(s.desktop.state === 'blocked' && re.test(s.desktop.problem ?? '') && !r.ok && re.test(r.text) && !d.ok && readFileSync(f).equals(raw) && readdirSync(dirname(f)).length === 1, `${name}: abgelehnt, Datei unberührt – „${r.text.slice(0, 100)}…"`)
  }
  const pe = profile(), fe = put(join(pe.roaming, 'Claude', CFG), '  \n')
  ok((await connectClaude('desktop', pe, want, '')).ok && !!json(fe).mcpServers.boardlab, 'leere Datei (0 Zeichen Inhalt) gilt als leere Einstellungen')

  console.log('UTF-8 mit BOM')
  const p4 = profile(), old4 = '\uFEFF{\n  "mcpServers": {\n    "größe": {"command": "ü"}\n  }\n}\n', f4 = put(join(p4.roaming, 'Claude', CFG), old4), r4 = await connectClaude('desktop', p4, want, '')
  ok(r4.ok && !read(f4).startsWith('\uFEFF') && json(f4).mcpServers['größe'].command === 'ü' && read(f4).startsWith(old4.slice(1, 50)) && /BOM/.test(r4.notes.join()), 'Eintrag gesetzt, Kennung entfernt und genannt')
  ok(read(r4.backups[0]) === old4, 'die Sicherung hat die Kennung noch')

  console.log('Store-Fassung')
  const pkg = (p: { local: string }) => join(p.local, 'Packages', 'Claude_pzs8sxrjxfjjc', 'LocalCache', 'Roaming', 'Claude', CFG)
  const p5 = profile(); mkdirSync(join(p5.local, 'Packages', 'Claude_pzs8sxrjxfjjc'), { recursive: true }); mkdirSync(join(p5.local, 'Packages', 'Andere.App_1'), { recursive: true })
  ok((await connectClaude('desktop', p5, want, '')).ok && !!json(pkg(p5)).mcpServers.boardlab && !existsSync(join(p5.roaming, 'Claude')), 'ohne Datei: im Ordner des Store-Pakets angelegt')
  const p6 = profile(); put(pkg(p6), '{"mcpServers":{"a":{"command":"x"}}}'); put(join(p6.roaming, 'Claude', CFG), '{"rest":1}')
  ok((await connectClaude('desktop', p6, want, '')).ok && Object.keys(json(pkg(p6)).mcpServers).join() === 'a,boardlab' && read(join(p6.roaming, 'Claude', CFG)) === '{"rest":1}', 'eigene Datei des Pakets gilt; der Rest der alten Fassung bleibt liegen')
  const p7 = profile(); mkdirSync(dirname(pkg(p7)), { recursive: true }); put(join(p7.roaming, 'Claude', CFG), '{"mcpServers":{"a":{"command":"x"}}}')
  ok((await desktopFiles(p7)).join() === join(p7.roaming, 'Claude', CFG), 'Paket ohne eigene Datei: die gewöhnliche, damit deren andere Server sichtbar bleiben')
  const p8 = profile(); put(pkg(p8), '{}'); put(join(p8.roaming, 'Claude', CFG), '{"mcpServers":{"a":{},}}'); mkdirSync(join(p8.local, 'AnthropicClaude'))
  const r8 = await connectClaude('desktop', p8, want, '')
  ok((await desktopFiles(p8)).length === 2 && !r8.ok && read(pkg(p8)) === '{}', 'zwei Fassungen, eine Datei kaputt: auch die andere bleibt unberührt')
  put(join(p8.roaming, 'Claude', CFG), '{}')
  ok((await connectClaude('desktop', p8, want, '')).ok && !!json(pkg(p8)).mcpServers.boardlab && !!json(join(p8.roaming, 'Claude', CFG)).mcpServers.boardlab, 'zwei Fassungen: in beiden eingetragen')

  console.log('Gleichzeitig')
  const p9 = profile(), f9 = put(join(p9.roaming, 'Claude', CFG), old2)
  const many = await Promise.all([connectClaude('desktop', p9, want, ''), connectClaude('desktop', p9, want, ''), connectClaude('desktop', p9, want, '')])
  ok(many.some(r => r.ok) && many.every(r => r.ok || /inzwischen geändert/.test(r.text)) && Object.keys(json(f9).mcpServers).join() === 'wetter,boardlab' && readdirSync(dirname(f9)).filter(x => /Sicherung/.test(x)).length === 1, 'drei Klicks zugleich: ein Schreibvorgang, eine Sicherung')
  const lock = f9 + '.boardlab-sperre'; writeFileSync(lock, '')
  const t9 = read(f9), blockedBy = await disconnectClaude('desktop', p9, entryText(marked(want, 'desktop')))
  ok(!blockedBy.ok && /anderes BoardLab-Fenster/.test(blockedBy.text) && read(f9) === t9 && existsSync(lock), 'Sperre eines anderen Fensters wird geachtet')
  // Liegengeblieben: wird übernommen. Räumen zwei Fenster zugleich auf, darf das zweite die neue Sperre des ersten nicht wegnehmen
  const longAgo = new Date(Date.now() - 120e3); utimesSync(lock, longAgo, longAgo)
  ok((await disconnectClaude('desktop', p9, entryText(marked(want, 'desktop')))).ok && !existsSync(lock), 'liegengebliebene Sperre: übernommen und danach weg')
  writeFileSync(lock, 'alt'); utimesSync(lock, longAgo, longAgo)
  ok(await clearStale(lock, async () => { rmSync(lock); writeFileSync(lock, 'neu') }) && read(lock) === 'neu' && !(await clearStale(lock)) && readdirSync(dirname(lock)).filter(x => x.startsWith(CFG + '.boardlab-sperre')).length === 1, 'frische Sperre eines anderen Fensters bleibt, auch wenn sie eben erst die alte ersetzt hat')
  rmSync(lock)

  console.log('Fehlendes Programm')
  const gone: ServerEntry = { ...want, args: [join(app, 'weg.js')] }
  const pg = profile(); mkdirSync(join(pg.roaming, 'Claude'))
  ok(!!(await claudeStatus(pg, gone)).launchProblem && !(await connectClaude('desktop', pg, gone, '')).ok && !existsSync(join(pg.roaming, 'Claude', CFG)), 'fehlt der Server im Programmordner, wird nichts eingetragen')

  if (WIN) {
    console.log('Claude Code (nachgebaute Kommandozeile)')
    // wie bei npm: claude.cmd mit einem Skript dahinter – JSON mit Anführungszeichen muss heil ankommen
    const cli = join(root, 'npm global'), shim = put(join(cli, 'claude.cmd'), '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n)\r\nendLocal & "%_prog%"  "%dp0%\\cli.js" %*\r\n')
    put(join(cli, 'cli.js'), `const fs=require('fs'),path=require('path');const f=path.join(process.env.CLAUDE_CONFIG_DIR,'.claude.json');const [m,op,name,...rest]=process.argv.slice(2)
fs.appendFileSync(path.join(process.env.CLAUDE_CONFIG_DIR,'aufrufe.txt'),[op,name,rest.at(-2),rest.at(-1)].join(' ')+'\\n')
const j=fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):{};j.mcpServers??={}
if(process.env.FAKE_FAIL===op){console.error('kaputt '+op);process.exit(1)}
if(op==='add-json'&&process.env.FAKE_ONLY){const e=JSON.parse(rest[0]);if(e.type!=='stdio'||e.command!=='python'){console.error('nein');process.exit(1)}}
if(op==='add-json'){if(j.mcpServers[name]){console.error('MCP server '+name+' already exists in user config');process.exit(1)}j.mcpServers[name]=JSON.parse(rest[0])}
else if(op==='remove'){if(!j.mcpServers[name]){console.error('No MCP server found');process.exit(1)}delete j.mcpServers[name]}
fs.writeFileSync(f,JSON.stringify(j,null,2))`)
    const c = profile({ claudeExe: shim }), cf = join(c.home, '.claude.json')
    ok((await claudeStatus(c, want)).code.state === 'free' && (await claudeStatus(c, want)).code.found, 'gefunden, noch nichts eingetragen')
    const c1 = await connectClaude('code', c, want, '')
    ok(c1.ok && judgeEntry(json(cf).mcpServers.boardlab, want) === 'ok' && read(join(c.home, 'aufrufe.txt')) === 'add-json boardlab --scope user\n', 'eingetragen über die Kommandozeile, Pfade mit Umlauten und Leerzeichen heil')
    ok((await claudeStatus(c, want)).code.state === 'ok' && (await connectClaude('code', c, want, entryText(marked(want, 'code')))).ok && read(join(c.home, 'aufrufe.txt')).split('\n').length === 2, 'schon verbunden: kein weiterer Aufruf')
    ok((await disconnectClaude('code', c, entryText(marked(want, 'code')))).ok && json(cf).mcpServers.boardlab === undefined, 'wieder entfernt')
    writeFileSync(cf, JSON.stringify({ oauthAccount: { mail: 'x' }, mcpServers: { boardlab: { command: 'python', args: ['a.py'] }, b: { command: 'z' } }, projects: { 'X:/a': { mcpServers: { boardlab: { command: 'q' } } } } }))
    const cs = (await claudeStatus(c, want)).code
    ok(cs.state === 'foreign' && cs.notes.length === 1 && /Projektordner/.test(cs.notes[0]) && !(await connectClaude('code', c, want, '')).ok, 'fremder Eintrag und Eintrag eines Projektordners werden genannt, nicht blind ersetzt')
    const kept = read(cf), bad = await connectClaude('code', { ...c, env: { ...c.env, FAKE_FAIL: 'add-json' } }, want, cs.entry)
    ok(!bad.ok && /kaputt add-json/.test(bad.text) && bad.backups.length === 1 && json(bad.backups[0]).mcpServers.boardlab.command === 'python' && !read(bad.backups[0]).includes('oauth'), 'scheitert das Eintragen, sagt BoardLab es; der alte Eintrag liegt gesichert, ohne Anmeldedaten')
    writeFileSync(cf, kept)
    // Nur der neue Eintrag scheitert, und ohne Angabe der Art nimmt die Kommandozeile auch den alten nicht zurück
    const again = await connectClaude('code', { ...c, env: { ...c.env, FAKE_ONLY: 'stdio-python' } }, want, cs.entry)
    ok(!again.ok && /wieder da/.test(again.text) && json(cf).mcpServers.boardlab.command === 'python', 'der alte Eintrag ist wieder da, auch wenn er die Art nennen muss')
    writeFileSync(cf, kept)
    ok((await connectClaude('code', c, want, cs.entry)).ok && judgeEntry(json(cf).mcpServers.boardlab, want) === 'ok' && json(cf).mcpServers.b.command === 'z' && json(cf).oauthAccount.mail === 'x', 'nach dem Klick ersetzt, der Rest bleibt')
    const d1 = await disconnectClaude('code', c, entryText(marked(want, 'code'))), old = readdirSync(c.dataDir)
    ok(d1.ok && new Set([...bad.backups, ...d1.backups]).size === 2 && old.length === 5, 'mehrere Sicherungen in derselben Sekunde überschreiben sich nicht')
  }

  console.log('Verbindung prüfen')
  const fake = put(join(root, 'Prüf Server', 'server ü.cjs'), `let b='';process.stdin.on('data',d=>{b+=d;for(let i;(i=b.indexOf('\\n'))>=0;b=b.slice(i+1)){const m=JSON.parse(b.slice(0,i));const say=r=>console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,result:r}))
if(m.method==='initialize')say({protocolVersion:m.params.protocolVersion,capabilities:{},serverInfo:{name:process.env.NAME}});if(m.method==='tools/list')say(m.params.cursor?{tools:[{name:'c'}]}:{tools:[{name:'a'},{name:'b'}],nextCursor:'2'})}})`)
  const t = await testServer({ command: process.execPath, args: [fake], env: { NAME: 'x' } }, process.env, root)
  ok(t.ok && t.tools === 3 && t.ms > 0, 'Werkzeuge über mehrere Seiten gezählt: ' + t.text)
  const crash = await testServer({ command: process.execPath, args: ['-e', 'console.error("Bibliothek fehlt");process.exit(3)'] }, process.env, root), mute = await testServer({ command: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'] }, process.env, root, 1200)
  ok(!crash.ok && /Rückgabe 3/.test(crash.text) && /Bibliothek fehlt/.test(crash.text) && !mute.ok && /Keine Antwort nach 1 s/.test(mute.text), 'Absturz und Schweigen werden erklärt')
  ok(/nicht gefunden/.test((await testServer({ command: join(root, 'fehlt.exe'), args: [] }, process.env, root)).text) && /noch nicht/.test((await testClaude('desktop', p1.home === p2.home ? p1 : p2)).text), 'fehlendes Programm, kein Eintrag')
  // der echte Startbefehl der Entwicklung, eingetragen in ein erfundenes Profil und aus einem fremden Ordner gestartet
  const pd = profile(); mkdirSync(join(pd.roaming, 'Claude'))
  const rd = await connectClaude('desktop', pd, dev, ''), td = await testClaude('desktop', pd)
  ok(rd.ok && td.ok && td.tools >= 20, 'eingetragener Befehl gestartet: ' + td.text)
} finally { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }
console.log(failed ? `\n${failed} FEHLER` : '\nalles in Ordnung')
process.exit(failed ? 1 : 0)
