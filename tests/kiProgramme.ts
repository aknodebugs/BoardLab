// KI-Programme außer Claude: finden, eintragen, prüfen, herausnehmen – in erfundenen Profilordnern, nie im echten Profil.
//   npx tsx tests/kiProgramme.ts
import './fixtures/heim'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CLIENT, CLIENT_IDS, CHATGPT_WEB, clientOf, type ClientId } from '../src/net/kiProgramme'
import { claudeStatus, connectClaude, disconnectClaude, editConfig, parseConfig, plainJson, testClaude, type Places, type ServerEntry } from '../src/main/claudeConnect'
import { editToml, readToml } from '../src/main/tomlEdit'

let failed = 0, n = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'boardlab-ki-')))
/** Leeres Profil, Leerzeichen und Umlaut im Namen; Suchpfad und Programmordner des echten Rechners bleiben draußen */
const profile = (extra: NodeJS.ProcessEnv = {}): Places & { local: string } => {
  const home = join(root, `Jörg Müller ${++n}`), roaming = join(home, 'AppData', 'Roaming'), local = join(home, 'AppData', 'Local')
  mkdirSync(roaming, { recursive: true }); mkdirSync(local, { recursive: true })
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(PATH|ProgramFiles|ProgramW6432|CODEX_HOME|COPILOT_HOME|GEMINI_CLI_HOME)$/i.test(k)))
  return { home, local, env: { ...env, PATH: '', USERPROFILE: home, HOME: home, APPDATA: roaming, LOCALAPPDATA: local, CLAUDE_CONFIG_DIR: home, ...extra }, claudeExe: null, dataDir: join(roaming, 'BoardLab'), now: () => new Date(2026, 11, 31, 14, 3, 7) }
}
const put = (file: string, text: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); return file }
const read = (f: string) => readFileSync(f, 'utf8'), plain = (v: unknown) => JSON.parse(JSON.stringify(v))
const want: ServerEntry = { command: put(join(root, 'Pro gramme', 'BoardLab.exe'), 'x'), args: [put(join(root, 'Pro gramme', 'mcp', 'server', 'index.js'), 'x'), '--type=boardlab-mcp'], env: { ELECTRON_RUN_AS_NODE: '1' } }

type Case = { id: ClientId; file: (h: string) => string; sign: (p: ReturnType<typeof profile>) => void; before: string; own: Record<string, unknown> }
const CASES: Case[] = [
  { id: 'codex', file: h => join(h, '.codex', 'config.toml'), sign: p => mkdirSync(join(p.home, '.codex')), own: { startup_timeout_sec: 60, tool_timeout_sec: 1800 },
    before: '# meins\nmodel = "gpt-5" # gut\n\n[mcp_servers.fremd]\ncommand = "npx"\nenv = { SCHLUESSEL = "geheim" }\n\n[projects.\'C:\\Platinen\']\ntrust_level = "trusted"\n' },
  { id: 'gemini', file: h => join(h, '.gemini', 'settings.json'), sign: p => put(join(p.home, '.gemini', 'settings.json'), '{}'), own: { timeout: 1800000 },
    before: '{\n  // Anmeldung\n  "security": { "auth": { "selectedType": "oauth-personal" } },\n  "mcpServers": {\n    "fremd": { "httpUrl": "http://localhost:1/mcp" } // bleibt\n    /* Ende */\n  }\n}\n' },
  { id: 'vscode', file: h => join(h, '.copilot', 'mcp-config.json'), sign: p => mkdirSync(join(p.local, 'Programs', 'Microsoft VS Code'), { recursive: true }), own: { type: 'stdio', tools: ['*'] },
    before: '{\n\t"mcpServers": {\n\t\t"fremd": {\n\t\t\t"type": "http",\n\t\t\t"url": "https://beispiel.invalid/mcp",\n\t\t\t"tools": ["*"]\n\t\t}\n\t},\n\t"unbekannt": [1, 2.50]\n}\n' },
  { id: 'cursor', file: h => join(h, '.cursor', 'mcp.json'), sign: p => mkdirSync(join(p.local, 'Programs', 'cursor'), { recursive: true }), own: { type: 'stdio' }, before: '{"mcpServers":{"fremd":{"command":"node","args":["a b"]}}}' },
  { id: 'lmstudio', file: h => join(h, '.lmstudio', 'mcp.json'), sign: p => mkdirSync(join(p.home, '.lmstudio')), own: { timeout: 1800000 }, before: '{\n  "mcpServers": {}\n}' }
]
try {
  console.log('Finden')
  {
    const p = profile(), s = await claudeStatus(p, want)
    ok(CLIENT_IDS.every(id => !s[id].found && s[id].state === 'free'), 'leeres Profil: kein Programm gefunden')
    ok((await Promise.all(CLIENT_IDS.map(id => connectClaude(id, p, want, '')))).every(r => !r.ok && /nicht gefunden/.test(r.text)) && readdirSync(p.home).join() === 'AppData', 'nicht Gefundenes wird nicht eingetragen und nichts angelegt')
    const ag = profile(); mkdirSync(join(ag.home, '.gemini', 'antigravity'), { recursive: true }); const a = await claudeStatus(ag, want)
    ok(a.antigravity.found && !a.gemini.found, 'der Ordner .gemini von Antigravity gilt nicht als Gemini CLI')
    const bin = join(root, 'npm'), names = process.platform === 'win32' ? ['codex.cmd', 'gemini.cmd', 'copilot.cmd'] : ['codex', 'gemini', 'copilot']; for (const f of names) put(join(bin, f), '')
    const b = await claudeStatus(profile({ PATH: bin }), want); ok(b.codex.found && b.gemini.found && b.vscode.found && !b.cursor.found, 'Kommandozeilen im Suchpfad werden gefunden')
    const far = join(root, 'woanders'), c = await claudeStatus(profile({ PATH: bin, CODEX_HOME: far, COPILOT_HOME: far, GEMINI_CLI_HOME: far }), want)
    ok(c.codex.files[0] === join(far, 'config.toml') && c.vscode.files[0] === join(far, 'mcp-config.json') && c.gemini.files[0] === join(far, '.gemini', 'settings.json'), 'verlegte Ordner laut Anleitung der Programme')
    const store = profile(); mkdirSync(join(store.local, 'Packages', 'OpenAI.ChatGPT-Desktop_abc'), { recursive: true }); ok((await claudeStatus(store, want)).codex.found, 'ChatGPT-App aus dem Store')
    const lm = profile(), own = join(lm.home, 'KI Modelle'); mkdirSync(own); put(join(lm.home, '.lmstudio-home-pointer'), own + '\n'); ok((await claudeStatus(lm, want)).lmstudio.files[0] === join(own, 'mcp.json'), 'LM Studio mit eigenem Ordner')
    const lo = profile(); mkdirSync(join(lo.home, '.cache', 'lm-studio'), { recursive: true }); ok((await claudeStatus(lo, want)).lmstudio.files[0] === join(lo.home, '.cache', 'lm-studio', 'mcp.json'), 'LM Studio, älterer Ordner')
  }
  for (const c of CASES) {
    console.log(CLIENT[c.id].name)
    const get = (t: string): any => plain(c.id === 'codex' ? readToml(t).root : parseConfig(t, true)), servers = (t: string) => get(t)[c.id === 'codex' ? 'mcp_servers' : 'mcpServers'] ?? {}
    {
      const p = profile(); c.sign(p); const f = c.file(p.home), s = (await claudeStatus(p, want))[c.id]
      ok(s.found && s.state === 'free' && s.files.join() === f, 'gefunden, noch nicht verbunden')
      const r = await connectClaude(c.id, p, want, ''), e = servers(read(f)).boardlab
      ok(r.ok && e.command === want.command && e.args.join() === want.args.join() && e.env.ELECTRON_RUN_AS_NODE === '1' && Object.entries(c.own).every(([k, v]) => JSON.stringify(e[k]) === JSON.stringify(v)), 'eingetragen, mit den eigenen Angaben dieses Programms')
      ok(e.env.BOARDLAB_PROGRAMM === c.id && (await claudeStatus(p, want))[c.id].marked === true, 'der Eintrag trägt die Kennung dieses Programms, daran erkennt das Fenster seine Sitzungen')
      const bare = plain(e); delete bare.env.BOARDLAB_PROGRAMM; const q = profile(); c.sign(q); put(c.file(q.home), c.id === 'codex' ? editToml('', 'mcp_servers', 'boardlab', bare) : JSON.stringify({ mcpServers: { boardlab: bare } }))
      const old = (await claudeStatus(q, want))[c.id], up = await connectClaude(c.id, q, want, old.entry), now = (await claudeStatus(q, want))[c.id]
      ok(old.state === 'ok' && old.marked === false && up.ok && up.changed === true && now.state === 'ok' && now.marked === true, 'früherer Eintrag ohne Kennung bleibt gültig, ein Klick ergänzt sie')
      ok(r.text.includes('BoardLab ist') && r.next === CLIENT[c.id].next && !/claude/i.test(r.text + r.next), 'Meldung nennt dieses Programm, nicht Claude')
      ok((await claudeStatus(p, want))[c.id].state === 'ok' && (await connectClaude(c.id, p, want, (await claudeStatus(p, want))[c.id].entry)).changed === false, 'danach „verbunden“, ein zweites Mal ändert nichts')
    }
    const p = profile(); c.sign(p); const f = put(c.file(p.home), c.before), s = (await claudeStatus(p, want))[c.id], r = await connectClaude(c.id, p, want, s.entry), t = read(f), old = servers(c.before), now = servers(t); delete now.boardlab
    ok(r.ok && r.backups.length === 1 && read(r.backups[0]) === c.before && r.backups[0].endsWith(c.id === 'codex' ? '.toml' : '.json') && r.backups[0].includes('_Sicherung_2026-12-31'), 'alte Datei daneben gesichert')
    ok(JSON.stringify(now) === JSON.stringify(old) && ['# meins', '# gut', '// Anmeldung', '// bleibt', '/* Ende */', '2.50'].filter(x => c.before.includes(x)).every(x => t.includes(x)), 'fremde Server, Kommentare und unbekannte Angaben unverändert')
    const st = (await claudeStatus(p, want))[c.id], d = await disconnectClaude(c.id, p, st.entry), back = read(f)
    ok(d.ok && !/neu starten/.test(d.next ?? '') && (c.id === 'cursor' || c.id === 'lmstudio' ? JSON.stringify(get(back)) === JSON.stringify(get(c.before)) : back === c.before), 'herausgenommen: Datei wie vorher')
    // abgeschaltet
    const off = { ...want, ...(c.id === 'codex' ? { enabled: false } : { disabled: true }) }, g = profile(); c.sign(g)
    put(c.file(g.home), c.id === 'codex' ? `[mcp_servers.boardlab]\ncommand = '${want.command}'\nargs = ['${want.args[0]}', '${want.args[1]}']\nenabled = false\ntool_timeout_sec = 77\n[mcp_servers.boardlab.env]\nELECTRON_RUN_AS_NODE = "1"\nEIGEN = "x"\n` : JSON.stringify({ mcpServers: { boardlab: off } }))
    const o = (await claudeStatus(g, want))[c.id], on = await connectClaude(c.id, g, want, o.entry), e = servers(read(c.file(g.home))).boardlab
    ok(o.state === 'off' && on.ok && e.enabled === undefined && e.disabled === undefined && (c.id !== 'codex' || e.tool_timeout_sec === 77 && e.env.EIGEN === 'x'), 'dort abgeschaltet: wird erkannt und wieder eingeschaltet, eigene Angaben bleiben')
    // kaputt und fremd
    const k = profile(); c.sign(k); const kf = put(c.file(k.home), c.id === 'codex' ? 'a = \n' : '{ "mcpServers": { '), ks = (await claudeStatus(k, want))[c.id], kr = await connectClaude(c.id, k, want, '')
    ok(ks.state === 'blocked' && /Zeile \d/.test(ks.problem ?? '') && !kr.ok && read(kf) === (c.id === 'codex' ? 'a = \n' : '{ "mcpServers": { ') && readdirSync(dirname(kf)).length === 1, 'kaputte Datei: Stelle genannt, nichts geändert')
    const x = profile(); c.sign(x); put(c.file(x.home), c.id === 'codex' ? '[mcp_servers.boardlab]\ncommand = "anderes.exe"\n' : '{"mcpServers":{"boardlab":{"command":"anderes.exe"}}}'); const xs = (await claudeStatus(x, want))[c.id]
    ok(xs.state === 'foreign' && !(await connectClaude(c.id, x, want, '')).ok && /anderes\.exe/.test(read(c.file(x.home))) && (await connectClaude(c.id, x, want, xs.entry)).ok, 'fremder Eintrag gleichen Namens: nur ersetzt, wenn er gesehen wurde')
  }
  console.log('Prüfen')
  {
    // ein kleiner Server, der sich meldet und zwei Werkzeuge nennt
    const js = put(join(root, 'mini server.mjs'), `let b='';process.stdin.on('data',d=>{b+=d;for(let i;(i=b.indexOf('\\n'))>=0;){const m=JSON.parse(b.slice(0,i));b=b.slice(i+1);if(m.id)console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,result:m.id===1?{}:{tools:[1,2]}}))}})`)
    const p = profile(), run: ServerEntry = { command: process.execPath, args: [js] }; for (const c of CASES) c.sign(p)
    const none = await testClaude('codex', p); for (const c of CASES) await connectClaude(c.id, p, run, '')
    const all = await Promise.all(CASES.map(c => testClaude(c.id, p)))
    ok(!none.ok && /noch nicht eingetragen/.test(none.text) && all.every(t => t.ok && t.tools === 2), 'geprüft wird der wirklich eingetragene Befehl, bei allen fünf Programmen')
  }
  console.log('Gemini CLI: eigene Liste erlaubter Server')
  {
    const p = profile(); put(join(p.home, '.gemini', 'settings.json'), '{"mcp":{"allowed":["x"]}}'); const q = profile(); put(join(q.home, '.gemini', 'settings.json'), '{"mcp":{"allowed":["boardlab"]}}')
    ok(/ausschließt/.test((await claudeStatus(p, want)).gemini.notes.join()) && !(await claudeStatus(q, want)).gemini.notes.length, 'Hinweis nur, wenn die Liste BoardLab ausschließt')
  }
  console.log('JSON mit Kommentaren')
  {
    const e = { command: 'x', args: ['// kein Kommentar', '/* auch nicht */', ',}'] }
    {
      // Angaben ohne Gegenstück in JSON (Kommazahl, Datum) sind Werte, keine Abschnitte
      const p = profile(); mkdirSync(join(p.home, '.codex'), { recursive: true }); const f = join(p.home, '.codex', 'config.toml'), entry = `[mcp_servers.boardlab]\ncommand = '${want.command}'\nargs = ['${want.args[0]}', '${want.args[1]}']\n`
      writeFileSync(f, entry + 'env = 1.5\n'); const s = (await claudeStatus(p, want)).codex, r = await connectClaude('codex', p, want, s.entry), env = (readToml(read(f)).root as any).mcp_servers.boardlab.env
      ok(r.ok && env.toml === undefined && env.BOARDLAB_PROGRAMM === 'codex' && env.ELECTRON_RUN_AS_NODE === '1', 'unpassende Angabe env: durch die richtige ersetzt, nichts vermischt: ' + JSON.stringify(env))
      writeFileSync(f, 'mcp_servers = 1.5\n'); const b = (await claudeStatus(p, want)).codex, c = await connectClaude('codex', p, want, ''); ok(b.state === 'blocked' && /unbekannte Form/.test(b.problem ?? '') && !c.ok && read(f) === 'mcp_servers = 1.5\n', 'Abschnitt mit unbekannter Form: gesagt, nichts geändert')
      writeFileSync(f, '[mcp_servers]\nboardlab = 1.5\n'); const o = (await claudeStatus(p, want)).codex; ok(o.state === 'foreign' && /1\.5/.test(o.entry) && !/toml|object/.test(o.entry), 'unlesbarer Eintrag wird gezeigt, wie er dasteht: ' + o.entry)
    }
    const forms = ['{\n  // nur Kommentar\n}\n', '// Kopf\n{"a":1}', '{\n  "a": 1, // eins\n  "b": 2, // zwei\n}\n', '{\n  "mcpServers": { // hier\n    "a": {"command": "y"}, // a\n    // vor b\n    "b": {"command": "z"}, // b\n  }, // Ende\n  "z": "//"\n}', '{"mcpServers":{/*leer*/}}', '/* x */', '{\r\n\t"mcpServers": {\r\n\t\t"a": {} /* a */ , // c\r\n\t}\r\n}\r\n', '{"a":[1,2,],/*k*/"b":{},}']
    const words = (t: string) => (t.match(/\/\/[^\r\n]*|\/\*.*?\*\//g) ?? []).filter(x => !x.startsWith('//"')).join('|')
    let bad = 0
    for (const t of forms) {
      const a = editConfig(t, 'boardlab', e, true), b = editConfig(a, 'boardlab', undefined, true), o = parseConfig(t, true), r = plain(parseConfig(a, true)), q = plain(parseConfig(b, true)), had = words(t).split('|').filter(Boolean)
      if (JSON.stringify(r.mcpServers.boardlab) !== JSON.stringify(e)) bad++
      delete r.mcpServers.boardlab; for (const x of [r, q]) if (!(o as any).mcpServers) delete x.mcpServers
      if (JSON.stringify(r) !== JSON.stringify(o) || JSON.stringify(q) !== JSON.stringify(o) || had.some(x => !a.includes(x) || !b.includes(x))) { bad++; console.log(JSON.stringify([t, a, b])) }
      // Wer keine überzähligen Kommas hatte, bekommt keines (die Gemini CLI entfernt nur Kommentare)
      const strict = (x: string) => { try { JSON.parse(x.replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[^]*?\*\//g, m => m[0] === '"' ? m : '')); return true } catch { return false } }
      if (strict(t) && !(strict(a) && strict(b))) { bad++; console.log('Komma', JSON.stringify([t, a, b])) }
    }
    ok(!bad, `${forms.length} Formen: Kommentare und Kommas bleiben, wie sie waren`)
    const mid = editConfig(forms[3], 'boardlab', e, true); ok(/"b": \{"command": "z"\}, \/\/ b\r?\n\s+"boardlab"/.test(mid), 'der Kommentar in der Zeile bleibt bei seinem Server')
    ok(plainJson('{"a":"x,}"/*,*/,}') === '{"a":"x,}"      }' && plainJson('{ /* offen').includes('/* offen'), 'Text in Anführungszeichen bleibt unberührt')
    try { parseConfig('{\n  // k\n  "a" 1\n}', true); ok(false, 'Fehlerstelle') } catch (x) { ok(/Zeile 3/.test((x as Error).message), 'Fehlerstelle stimmt trotz Kommentar') }
    try { parseConfig('// k\n{}'); ok(false, 'streng') } catch { ok(true, 'wo keine Kommentare erlaubt sind, bleiben sie ein Fehler') }
  }
  console.log('Texte')
  {
    ok(clientOf('codex-mcp-client') === 'codex' && clientOf('gemini-cli-mcp-client') === 'gemini' && clientOf('cursor-vscode') === 'cursor' && clientOf('Visual Studio Code') === 'vscode' && clientOf('github-copilot-developer') === 'vscode' && clientOf('LM Studio') === 'lmstudio' && clientOf('claude-code') === 'code' && clientOf('claude-ai') === 'desktop' && clientOf('') === 'other' && clientOf('Eigenes') === 'other', 'Anmeldungen werden dem richtigen Programm zugeordnet')
    ok(CLIENT_IDS.every((id, i) => !i || CLIENT[CLIENT_IDS[i - 1]].name.localeCompare(CLIENT[id].name, 'de') < 0), 'Reihenfolge nach dem Alphabet, keines wird bevorzugt')
    ok(/Internet/.test(CHATGPT_WEB) && /Codex/.test(CHATGPT_WEB) && !/Tunnel/.test(CHATGPT_WEB), 'ChatGPT im Browser: gesagt, warum nicht und was stattdessen geht')
  }
  ok(!existsSync(join(root, '.codex')), 'nichts außerhalb der Probeprofile')
} finally { rmSync(root, { recursive: true, force: true }) }
console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
