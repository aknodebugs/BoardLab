// Vermittler zwischen Claude und dem MCP-Server (native/bruecke): Die Verbindung übersteht das Ende des Servers.
//   npx tsx tests/bruecke.ts
import './fixtures/heim'
import { spawn, type ChildProcess } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { BRIDGE, chooseEntry, installBridge } from '../src/main/claudeConnect'
import { alive, maintenanceFile } from '../src/net/heim'

const { buildBridge, cargo } = await import('../tools/bruecke.mjs' as string) as { buildBridge: (o: { quiet: boolean }) => { exe: string; version: string }; cargo: () => string }
if (process.platform !== 'win32' || !cargo()) { console.log('Vermittler – Rust (cargo) fehlt, übersprungen'); process.exit(0) }
let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const until = async (f: () => boolean, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await wait(20) } return f() }
const root = mkdtempSync(join(tmpdir(), 'boardlab-brücke ')), home = join(root, 'Jörg Müller'), app = join(root, 'Programm'), work = join(home, 'Documents', 'BoardLab')
mkdirSync(work, { recursive: true }); mkdirSync(app)
const { exe, version } = buildBridge({ quiet: true }), bridge = join(home, 'boardlab-bruecke.exe'), script = join(app, 'index.mjs'), node = join(app, 'Probe-BoardLab.exe')
copyFileSync(exe, bridge); copyFileSync(process.execPath, node)
await build({ entryPoints: ['src/mcp/server.ts'], outfile: script, bundle: true, platform: 'node', format: 'esm', target: 'node20', minify: true, charset: 'utf8', logLevel: 'error', define: { __BOARDLAB_VERSION__: '"9.8.7"' }, banner: { js: "import{createRequire as __cr}from'node:module';const require=__cr(import.meta.url);" } })
console.log(`Vermittler ${version}`)

type Msg = { id?: number; method?: string; result?: any; error?: unknown }
class Claude {
  onForm?: (m: Msg) => void
  private buf = ''; private n = 0; private open = new Map<number, (m: Msg) => void>(); notes: Msg[] = []; replies: number[] = []; err = ''
  readonly p: ChildProcess; readonly gone: Promise<unknown>
  constructor(args = [node, script, '--type=boardlab-mcp'], env: Record<string, string> = {}) {
    this.p = spawn(bridge, args, { cwd: root, windowsHide: true, env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: process.env.TEMP, TMP: process.env.TEMP, USERPROFILE: home, APPDATA: join(home, 'AppData'), BOARDLAB_LIVE_FILE: 'aus', BOARDLAB_LIB: resolve('resources/grundbibliothek'), ...env } })
    this.gone = new Promise(r => this.p.on('exit', r)); this.p.stdin!.on('error', () => undefined); this.p.stderr!.setEncoding('utf8').on('data', d => { this.err += d })
    this.p.stdout!.setEncoding('utf8').on('data', (d: string) => { this.buf += d; for (let i; (i = this.buf.indexOf('\n')) >= 0;) { const m = JSON.parse(this.buf.slice(0, i)) as Msg; this.buf = this.buf.slice(i + 1); if (m.method) { this.notes.push(m); if (m.id !== undefined) this.onForm?.(m); continue } this.replies.push(m.id!); this.open.get(m.id!)?.(m) } })
  }
  send(o: object) { this.p.stdin!.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n') }
  ask(method: string, params: object = {}) { const id = ++this.n; const r = new Promise<Msg>((res, rej) => { this.open.set(id, res); setTimeout(() => rej(new Error(`${method} ${JSON.stringify(params).slice(0, 80)} ohne Antwort: ${this.err.slice(-500)}`)), 90_000).unref() }); this.send({ id, method, params }); return r }
  async hello() { await this.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-ai', version: '1' } }); this.send({ method: 'notifications/initialized' }); await this.ask('tools/list'); return this }
  async tool(name: string, args: object = {}) { const t = Date.now(), m = await this.ask('tools/call', { name, arguments: args }), texts = (m.result.content as { type: string; text: string }[]).filter(c => c.type === 'text').map(c => c.text); let json: any = null; try { json = JSON.parse(texts[0]) } catch { /* Meldung */ } return { error: !!m.result.isError, text: texts[0], more: texts.slice(1).join(' | '), json, ms: Date.now() - t } }
  /** Nummern der Server unter diesem Vermittler, aus dessen Kennung in der Sitzungssicherung */
  async server() { const d = join(home, '.boardlab', 'sitzungen'); for (const n of readdirSync(d)) try { const pid = Number(readFileSync(join(d, n, 'lebt'), 'utf8')); if (alive(pid) && !Claude.others.has(pid)) return pid } catch { /* beendet */ } return 0 }
  static others = new Set<number>()
}
try {
  console.log('Einrichten')
  const dir = join(home, '.boardlab'), env = { ...process.env, USERPROFILE: home, HOME: home, APPDATA: join(home, 'AppData') }, direct = { command: node, args: [script, '--type=boardlab-mcp'] }
  const pick = await chooseEntry(direct, exe, dir, env, root); ok(!pick.note && pick.entry.command === join(dir, BRIDGE) && pick.entry.args[0] === node, 'hingelegt, einmal gestartet, Eintrag über den Vermittler' + (pick.note ?? ''))
  const run = spawn(pick.entry.command, pick.entry.args, { env, windowsHide: true }), newer = join(root, 'neu.exe'); await wait(500)
  writeFileSync(newer, Buffer.concat([readFileSync(exe), Buffer.from('neuer')])); await installBridge(newer, dir)
  ok(readFileSync(join(dir, BRIDGE)).equals(readFileSync(newer)) && run.exitCode === null && readdirSync(dir).some(n => /\.alt-/.test(n)), 'neue Fassung hingelegt, während die alte noch läuft')
  run.stdin.end(); await new Promise(r => run.on('exit', r)); await wait(100); await installBridge(exe, dir); await installBridge(exe, dir); ok(readdirSync(dir).filter(n => /\.exe$/.test(n)).length === 1, 'die alte wird danach weggeräumt')

  console.log('Durchreichen')
  const c = await new Claude().hello()
  await c.tool('build_design', { text: '4 Lastausgänge mit je 2 A, 24 V, ESP32-S3, CAN und RS-485', approval: 'decide' }); const full = (await c.tool('project_summary')).json.board
  ok(full.components > 40, `Entwurf über den Vermittler: ${full.components} Bauteile`)
  ok((await c.ask('ping')).result !== undefined && !!(await c.ask('gibt/es-nicht')).error, 'ping und unbekannte Anfragen kommen durch')

  console.log('Server im Leerlauf beendet')
  let pid = await c.server(); process.kill(pid); let r = await c.tool('project_summary')
  ok(!r.error && r.json.board.tracks === full.tracks && /neu gestartet/.test(r.more) && r.ms < 8000, `nicht gespeicherter Entwurf nach ${r.ms} ms wieder da`)
  ok(c.notes.some(n => n.method === 'notifications/tools/list_changed'), 'Claude wird gesagt, dass es neue Werkzeuge geben kann')

  console.log('Mitten in der Arbeit beendet')
  // auto_place nimmt Prüfpunkte und Passermarken weg, bis wieder verlegt ist: Danach zählen weniger Bauteile
  await c.tool('auto_place'); const placed = (await c.tool('project_summary')).json.board
  let job = c.tool('route_all'); await wait(800); process.kill(await c.server()); r = await job
  ok(r.error && /route_all wurde unterbrochen/.test(r.text) && r.ms < 2500, `ändernder Aufruf: sofort Bescheid (${r.ms} ms), nicht wiederholt`)
  r = await c.tool('project_summary'); ok(r.json.board.tracks === 0 && /nach auto_place/.test(r.more), 'Stand vor dem unterbrochenen Schritt: ' + r.more.slice(0, 150))
  job = c.tool('get_user_feedback', { wait_s: 3 }); await wait(600); process.kill(await c.server()); r = await job; ok(!r.error && r.json.state === 'läuft', 'lesender Aufruf: von selbst wiederholt')

  console.log('Update: Installer läuft, Programm ist weg')
  const installer = spawn(process.execPath, ['-e', 'setTimeout(()=>{},4000)'], { windowsHide: true })
  mkdirSync(join(home, '.boardlab'), { recursive: true }); writeFileSync(maintenanceFile({ USERPROFILE: home }), JSON.stringify({ bis: Date.now() + 200_000, pid: installer.pid }))
  process.kill(await c.server()); await wait(300); renameSync(script, script + '.alt')
  setTimeout(() => renameSync(script + '.alt', script), 2500)
  const t0 = Date.now(), ping = await c.ask('ping'); ok(!!ping.result && Date.now() - t0 < 500, 'ping wird auch während des Updates beantwortet')
  r = await c.tool('project_summary'); ok(!r.error && r.ms > 2500 && r.ms < 12_000 && r.json.board.components === placed.components, `Aufruf wartet auf das Ende des Installers: ${r.ms} ms, dann geht es weiter`)

  console.log('Zwei Gespräche zugleich')
  Claude.others.add(await c.server()); const d = await new Claude().hello(); await d.tool('new_project', { name: 'Zweites', width: 31, height: 21 })
  const p2 = await d.server(); process.kill([...Claude.others][0]); process.kill(p2); Claude.others.clear()
  const [x, y] = await Promise.all([c.tool('project_summary'), d.tool('project_summary')]); ok(x.json.board.components === placed.components && y.json.board.width === 31, 'beide Server beendet, jedes Gespräch bekommt sein Projekt')

  console.log('Ende')
  d.p.stdin!.end(); await d.gone; pid = await c.server(); c.p.stdin!.end(); const t1 = Date.now(); await c.gone; ok(await until(() => !alive(pid), 5000), `Claude fertig: Vermittler und Server sind weg (${Date.now() - t1} ms)`)
  const e = await new Claude().hello(); await e.tool('new_project', { name: 'x' }); pid = await e.server(); e.p.kill(); await e.gone; ok(pid > 0 && await until(() => !alive(pid), 5000), 'Vermittler hart beendet: der Server bleibt nicht übrig')
  ok(new Set(c.replies).size === c.replies.length, `jede Anfrage genau einmal beantwortet (${c.replies.length})`)

  console.log('Formular beim Nutzer, Server beendet')
  {
    const h = new Claude(), forms: Msg[] = []; h.onForm = m => forms.push(m); await h.ask('initialize', { protocolVersion: '2025-06-18', capabilities: { elicitation: { form: {} } }, clientInfo: { name: 'claude-ai', version: '1' } }); h.send({ method: 'notifications/initialized' }); await h.ask('tools/list')
    // ohne Projekt gibt es noch keine Sitzung, aus der sich die Nummer des Servers lesen ließe
    await h.tool('new_project', { name: 'x' }); const was = await h.server(); if (!was) throw new Error('Server nicht gefunden')
    const a = h.tool('ask_user', { question: 'Alte oder neue Frage?', options: ['Ja', 'Nein'] }); await until(() => forms.length === 1); process.kill(was)
    ok(await until(() => h.notes.some(n => n.method === 'notifications/cancelled' && (n as any).params.requestId === forms[0].id)), 'das alte Formular wird zurückgezogen'); ok(await until(() => forms.length === 2) && forms[1].id !== forms[0].id, 'der neue Server fragt noch einmal, mit eigener Nummer')
    h.send({ id: forms[0].id, result: { action: 'accept', content: { antwort: 'Ja' } } }); await wait(300); h.send({ id: forms[1].id, result: { action: 'accept', content: { antwort: 'Nein' } } }); ok(/Nein/.test((await a).text), 'es gilt nur die Antwort auf das neue'); h.p.stdin!.end(); await h.gone
  }

  console.log('Deinstallation')
  {
    const un = join(app, 'Uninstall BoardLab.exe'); copyFileSync(process.execPath, un); const h = await new Claude().hello(); await h.tool('new_project', { name: 'x' }); const was = await h.server(), u = spawn(un, ['-e', 'setTimeout(()=>{},4000)'], { windowsHide: true }); await wait(400); process.kill(was); await wait(1800)
    ok(await h.server() === 0, 'solange sie läuft, startet kein neuer Server'); await new Promise(r => u.exitCode !== null ? r(0) : u.on('exit', r)); ok(!(await h.tool('project_summary')).error, 'danach (abgebrochen) geht es weiter'); h.p.stdin!.end(); await h.gone
  }

  console.log('Programm fehlt')
  { const h = new Claude([join(app, 'weg.exe'), script]), t = Date.now(), m = await h.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {} }); ok(/startet nicht/.test((m.error as { message?: string })?.message ?? '') && Date.now() - t < 15_000, `neues Gespräch: Grund statt Schweigen nach ${Date.now() - t} ms`); h.p.stdin!.end(); await h.gone }
  const f = new Claude([join(app, 'weg.exe'), script]); f.send({ id: 900, method: 'initialize', params: {} }); r = await f.tool('list_nets'); ok(r.error && /startet nicht/.test(r.text) && r.ms < 15_000, `Auskunft nach ${r.ms} ms: ${r.text.slice(0, 160)}`); f.p.stdin!.end(); await f.gone
  writeFileSync(join(app, 'kaputt.mjs'), 'process.exit(3)'); const g = new Claude([node, join(app, 'kaputt.mjs')]); r = await g.tool('list_nets'); ok(r.error && /Rückgabe 3/.test(r.text) && r.ms < 20_000, `Server stirbt jedes Mal: Auskunft nach ${r.ms} ms statt Endlosschleife`); g.p.stdin!.end(); await g.gone
} catch (e) { ok(false, (e as Error).stack ?? String(e)) }
await wait(300); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
console.log(failed ? `\n${failed} Fehler` : '\nVermittler: alles in Ordnung')
process.exit(failed ? 1 : 0)
