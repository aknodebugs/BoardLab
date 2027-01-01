// Sitzung des MCP-Servers: Sicherung und Wiederherstellen nach Absturz, Abbruch ohne Spuren, Zurufe des Nutzers.
//   npx tsx tests/sitzung.ts
import './fixtures/heim'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { gzipSync } from 'node:zlib'
import { join, resolve } from 'node:path'
import { Session } from '../src/mcp/session'
import { closeSession, Sitzung, tidy } from '../src/mcp/sitzung'
import { Zurufe } from '../src/mcp/zuruf'
import { startLiveReceiver } from '../src/net/liveView'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const until = async (f: () => boolean, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await wait(15) } return f() }
const home = mkdtempSync(join(tmpdir(), 'boardlab-sitzung-')), work = join(home, 'Projekte'), root = join(home, 'sitzungen'), live = join(home, 'live', 'live.json')
mkdirSync(work, { recursive: true }); process.env.BOARDLAB_HOME = home

type Answer = { result?: { isError?: boolean; content: { type: string; text?: string }[] }; error?: unknown }
class Server {
  private buf = ''; private n = 0; private open = new Map<number, (m: Answer) => void>(); private clocks = new Map<number, NodeJS.Timeout>(); seen = new Set<number>(); err = ''
  readonly p: ChildProcess; readonly gone: Promise<unknown>
  constructor(id = '', file = 'aus') {
    this.p = spawn(process.execPath, ['--import', 'tsx', resolve('src/mcp/server.ts'), work], { windowsHide: true, env: { ...process.env, BOARDLAB_SITZUNG: id, BOARDLAB_LIVE_FILE: file, BOARDLAB_LIB: resolve('resources/grundbibliothek') } })
    this.gone = new Promise(r => this.p.on('exit', r)); void this.gone.then(() => { for (const id of [...this.clocks.keys()]) this.forget(id) }); this.p.stdin!.on('error', () => undefined)
    this.p.stderr!.on('data', d => { this.err += d })
    this.p.stdout!.setEncoding('utf8').on('data', (d: string) => { this.buf += d; for (let i; (i = this.buf.indexOf('\n')) >= 0;) { const m = JSON.parse(this.buf.slice(0, i)); this.buf = this.buf.slice(i + 1); if (m.method) continue; this.seen.add(m.id); this.forget(m.id); this.open.get(m.id)?.(m) } })
  }
  send(o: object) { this.p.stdin!.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n') }
  /** Auf Abgebrochenes und auf einen beendeten Server wartet niemand mehr – die Uhr liefe sonst weiter und ließe einen langsamen Lauf scheitern */
  private forget(id: number) { clearTimeout(this.clocks.get(id)); this.clocks.delete(id) }
  cancel(id: number) { this.forget(id); this.send({ method: 'notifications/cancelled', params: { requestId: id } }) }
  ask(method: string, params: object) { const id = ++this.n, r = new Promise<Answer>((res, rej) => { this.open.set(id, res); this.clocks.set(id, setTimeout(() => rej(new Error(method + ' ohne Antwort ' + this.err.slice(-300))), 180_000).unref()) }); this.send({ id, method, params }); return Object.assign(r, { id }) }
  async hello() { await this.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-ai', version: '1' } }); this.send({ method: 'notifications/initialized' }); return this }
  tool(name: string, args: object = {}) {
    const a = this.ask('tools/call', { name, arguments: args })
    return Object.assign(a.then(m => { const texts = m.result!.content.filter(c => c.type === 'text').map(c => c.text!); let json: any = null; try { json = JSON.parse(texts[0]) } catch { /* Meldung */ } return { error: !!m.result!.isError, text: texts[0], more: texts.slice(1).join(' | '), json } }), { id: a.id })
  }
  kill() { this.p.kill('SIGKILL'); return this.gone }
  end() { this.p.stdin!.end(); return this.gone }
}
const counts = (s: { json: any; text: string }) => !s.json?.board ? 'FEHLT: ' + s.text : `${s.json.board.components}/${s.json.board.tracks}/${s.json.board.vias}`

console.log('Sicherung im Speicher und auf der Platte')
{
  const s = new Session(), k = new Sitzung(s, 'probe-0001', '1.0', root)
  s.newProject({ name: 'Ä Probe', width: 30, height: 20 }); k.save('new_project')
  const files = () => readdirSync(k.dir).filter(f => f !== 'lebt').sort().join()
  ok(files() === 'b1.gz,lage.json', 'ein Stand, eine Lage')
  const at = readFileSync(join(k.dir, 'lage.json'), 'utf8'); k.save('list_nets'); ok(readFileSync(join(k.dir, 'lage.json'), 'utf8') === at, 'ohne Änderung wird nichts geschrieben')
  s.snapshot({ action: 'save', name: 'leer' }); k.save('snapshot'); ok(files() === 'b1.gz,lage.json', 'ein Zwischenstand desselben Stands braucht keine zweite Datei')
  s.setBoardSize({ width: 44, height: 33 }); k.save('set_board_size'); ok(files() === 'b1.gz,b2.gz,lage.json', 'Stand und Zwischenstand')
  const t = new Session(), l = new Sitzung(t, 'probe-0001', '1.1', root); l.resume(); const news = l.takeNews().join()
  ok(t.summary().board.width === 44 && /Update von 1\.0 auf 1\.1/.test(news) && /noch nicht mit save_project/.test(news) && /leer/.test(news), 'neuer Server öffnet den Stand und sagt es: ' + news)
  t.snapshot({ action: 'restore', name: 'leer' }); ok(t.summary().board.width === 30, 'Zwischenstand ist wieder da')
  // ein Stand, der beim Laden zweimal den Server umbringt
  writeFileSync(join(k.dir, 'laedt'), '2'); const u = new Session(), v = new Sitzung(u, 'probe-0001', '1.1', root); v.resume()
  ok(!u.board && /zweimal/.test(v.takeNews().join()) && readdirSync(root).some(n => /^probe-0001-defekt-/.test(n)), 'Absturz beim Laden: beiseitegelegt statt Endlosschleife')
  const b = new Session(), c = new Sitzung(b, 'probe-0002', '1', root); b.newProject({ name: 'x' }); c.save('new_project'); b.setBoardSize({ width: 20, height: 20 }); c.save('x')
  writeFileSync(join(c.dir, readdirSync(c.dir).find(f => /^b/.test(f))!), 'kaputt'); const d = new Session(), e = new Sitzung(d, 'probe-0002', '1', root); e.resume(); ok(!d.board && /ließ sich nicht wieder öffnen/.test(e.takeNews().join()), 'beschädigter Stand: Meldung statt Absturz')
  // wenige Kilobyte, die sich auf mehr als jede erlaubte Projektdatei auspacken
  b.newProject({ name: 'y' }); c.save('new_project'); b.setBoardSize({ width: 20, height: 20 }); c.save('x'); const packed = gzipSync(Buffer.alloc(401e6, 0x20))
  for (const n of readdirSync(c.dir).filter(f => /^b/.test(f))) writeFileSync(join(c.dir, n), packed)
  const g = new Session(), h = new Sitzung(g, 'probe-0002', '1', root); h.resume(); const big = h.takeNews().join(); ok(!g.board && /ausgepackt größer als 400 MB/.test(big), `Archiv, das sich riesig auspackt: abgelehnt (${big.slice(0, 120)})`)
  rmSync(root, { recursive: true, force: true })
}

console.log('Antworten und Freigaben überstehen einen Neustart')
{
  const text = 'Steuerung für mein Garagentor', s = new Session(), k = new Sitzung(s, 'probe-0003', '1', root)
  s.planDesign({ text }); const before = s.openForms().questions
  s.recordAnswer({ field: before[0].field, answer: before[0].options[0] }); k.save('ask_user')
  const t = new Session(), l = new Sitzung(t, 'probe-0003', '1', root); l.resume()
  const after = t.openForms().questions, p = t.planDesign({ text }) as { open_questions?: { field: string }[] }
  ok(before.length > 1 && after.length > 0 && after.every(q => !!q.why && !!q.suggest), 'offene Fragen sind mit Grund und Vorschlag wieder da: ' + after.length)
  ok(!(p.open_questions ?? []).some(q => q.field === before[0].field), 'die beantwortete Frage kommt nicht noch einmal: ' + before[0].field)
  t.planDesign({ text, approval: 'decide' }); t.buildDesign({ text, approval: 'decide', route: false }); l.save('build_design')
  const open = JSON.stringify((t.releaseCheck({}) as { open_points?: unknown }).open_points)
  const u = new Session(), v = new Sitzung(u, 'probe-0003', '1', root); v.resume()
  ok(open === JSON.stringify((u.releaseCheck({}) as { open_points?: unknown }).open_points) && /Annahme/.test(open), 'nicht gesehene Annahmen bleiben in der Schlussprüfung')
  rmSync(root, { recursive: true, force: true })
}
console.log('Aufräumen')
{
  const mk = (id: string, days: number, w = 0, saved = false) => { const s = new Session(), k = new Sitzung(s, id, '1', root); s.newProject({ name: id }); s.setBoardSize({ width: 50 + w, height: 40 }); if (saved) s.savedBoard = s.board; k.save('set_board_size'); for (const f of readdirSync(k.dir)) utimesSync(join(k.dir, f), Date.now() / 1000 - days * 86400, Date.now() / 1000 - days * 86400); return k }
  mk('alt-00001', 15); mk('neu-00001', 1); mk('neu-00002', 2)
  const own = mk('lebt-0001', 20); writeFileSync(join(own.dir, 'lebt'), String(process.pid))
  ok(tidy(root).join() === 'alt-00001' && existsSync(own.dir), 'nach 14 Tagen weg, aber nie die laufende Sitzung')
  const size = ['neu-00001', 'neu-00002'].flatMap(n => readdirSync(join(root, n)).map(f => statSync(join(root, n, f)).size)).reduce((a, b) => a + b)
  ok(tidy(root, Date.now(), size - 1).join() === 'neu-00002', 'zu viel Platz: die älteste zuerst')
  mk('gut-00001', 0, 0, true); closeSession('gut-00001', root); closeSession('neu-00001', root); ok(!existsSync(join(root, 'gut-00001')) && existsSync(join(root, 'neu-00001')), 'ordentliches Ende: gespeichert = weg, ungespeichert = bleibt')
  rmSync(root, { recursive: true, force: true })
}
console.log('Zurufe')
{
  const got: string[] = [], z = new Zurufe({ got: i => got.push(...i) })
  ok(z.hint() === '' && (await z.feedback(0)).notes.length === 0, 'nichts offen, kein Vermerk')
  const t = Date.now(), w = z.feedback(20); setTimeout(() => { z.add({ id: 'a', text: 'USB nach links', refs: ['J1'] }); z.add({ id: 'a', text: 'doppelt' }) }, 60)
  const r = await w; ok(r.notes.length === 1 && r.notes[0].selected_parts?.[0] === 'J1' && Date.now() - t < 2000 && got.join() === 'a', 'Warten endet mit dem Hinweis, doppelte zählen einmal')
  z.setHold('pause'); ok(/pausiert/.test(z.hint()) && /nichts ändern/.test((await z.feedback(0.05)).next), 'Pause steht im Vermerk')
}

console.log('Echter Server: hart beendet und wieder da')
try {
  const id = 'wire-sitzung-1'
  let s = await new Server(id).hello()
  ok(/Zuerst open_project/.test((await s.tool('project_summary')).text), 'ohne Projekt die gewohnte Meldung')
  await s.tool('build_design', { text: '4 Lastausgänge mit je 2 A, 24 V, ESP32-S3, CAN und RS-485', approval: 'decide' })
  await s.tool('plan_design', { text: 'ESP32-S3 mit USB-C und LED' })
  const before = await s.tool('project_summary'); await s.kill()
  s = await new Server(id).hello()
  let r = await s.tool('project_summary')
  ok(counts(r) === counts(before) && /neu gestartet/.test(r.more) && /build_design|plan_design/.test(r.more), `nicht gespeicherter Entwurf wieder offen (${counts(r)}): ${r.more}`)
  ok(!(await s.tool('project_summary')).more, 'die Meldung kommt nur einmal')
  ok((await s.tool('score_design')).json.coverage?.length > 5, 'die Auftragserfüllung des Entwurfs ist noch bekannt')
  // jede beantwortete Änderung übersteht das Ende, egal wann es kommt
  let lost = 0
  for (let i = 0; i < 6; i++) {
    let w = 0
    const run = (async () => { for (let k = 0; ; k++) { const x = 200 + i * 20 + k; const a = await Promise.race([s.tool('set_board_size', { width: x, height: 150 }), s.gone.then(() => null)]); if (!a) return; if (!a.error) w = x } })()
    await wait(120 + Math.random() * 500); await s.kill(); await run
    s = await new Server(id).hello(); r = await s.tool('project_summary')
    if (w && r.json.board.width < w) { lost++; console.log(`    beantwortet ${w}, wieder da ${r.json.board.width}`) }
  }
  ok(!lost, 'sechsmal zu zufälliger Zeit beendet: keine beantwortete Änderung fehlt')

  console.log('Abbruch')
  await s.tool('auto_place', {}); const placed = await s.tool('project_summary')
  let job = s.tool('route_all', {}); await wait(900); s.cancel(job.id)
  let t = Date.now(); r = await s.tool('project_summary'); let ms = Date.now() - t
  ok(counts(r) === counts(placed) && ms < 1500, `Verlegen abgebrochen: nächste Antwort nach ${ms} ms, Platine unverändert (${counts(r)})`)
  const order = { text: '4 Lastausgänge mit je 2 A, 24 V, ESP32-S3, CAN und RS-485', approval: 'decide' }; job = s.tool('build_design', order); const behind = s.tool('list_nets'), skip = s.tool('set_board_size', { width: 10, height: 10 }); s.cancel(skip.id)
  await wait(500); s.cancel(job.id)
  t = Date.now(); const nets = await behind; ms = Date.now() - t; r = await s.tool('project_summary')
  // Auf einem ausgelasteten Rechner dauert alles länger: dann gilt das ungestörte Bauen unter derselben Last als Maß
  let full = 0; if (ms >= 2500) { const home = process.env.BOARDLAB_HOME; process.env.BOARDLAB_HOME = join(tmpdir(), `boardlab-mass-${process.pid}`); const q = new Server(id); if (home === undefined) delete process.env.BOARDLAB_HOME; else process.env.BOARDLAB_HOME = home; await q.hello(); t = Date.now(); await q.tool('build_design', order); full = Date.now() - t; await q.kill(); console.log(`    unter Last, ungestörtes Bauen ${full} ms`) }
  ok(nets.json.length > 5 && counts(r) === counts(placed) && r.json.board.width === placed.json.board.width && (ms < 2500 || ms < full / 4), `Bauen abgebrochen: der Aufruf dahinter kommt nach ${ms} ms, der andere abgebrochene lief nie`)
  await wait(300); ok(!s.seen.has(job.id) && !s.seen.has(skip.id), 'auf abgebrochene Aufrufe kommt keine Antwort')
  r = await s.tool('schematic_connect', { net: 'X', pins: ['GIBTESNICHT.1'] }); ok(r.error && counts(await s.tool('project_summary')) === counts(placed), 'Fehler in einem Werkzeug: Projekt unverändert')
  await s.end()

  console.log('Neues Gespräch')
  const a = await new Server().hello(), b = await new Server().hello()
  r = await a.tool('project_summary'); ok(r.error && /path "letzte"/.test(r.text), 'nichts öffnet sich von selbst, aber der Stand wird genannt')
  r = await a.tool('open_project', { path: 'letzte' }); ok(!r.error && counts(r) === counts(placed) && /Stand/.test(r.json.restored), 'open_project path "letzte"')
  await b.tool('new_project', { name: 'Zweites', width: 33, height: 22 }); await a.tool('set_board_size', { width: 211, height: 150 })
  ok((await b.tool('project_summary')).json.board.width === 33 && (await a.tool('project_summary')).json.board.width === 211, 'zwei Gespräche zugleich bleiben getrennt')
  await b.end()

  console.log('Zurufe aus dem Fenster')
  await a.end()
  const rx = await startLiveReceiver(live, () => undefined, { away: 60_000 })
  let c = await new Server('wire-sitzung-2', live).hello()
  await until(() => rx.list().length === 1); const me = rx.list()[0].id
  await c.tool('build_design', { text: '4 Lastausgänge mit je 2 A, 24 V, ESP32-S3, CAN und RS-485', approval: 'decide' }); await c.tool('auto_place', {}); const p0 = await c.tool('project_summary')
  rx.send(me, { t: 'note', note: { id: 'n1', text: 'CAN-Stecker bitte nach rechts', refs: ['J2'] } }); await wait(100)
  r = await c.tool('list_nets'); ok(/nutzer_hinweis: Ein neuer Hinweis/.test(r.more) && rx.list()[0].waiting === 1, 'Vermerk in der nächsten Antwort')
  r = await c.tool('get_user_feedback'); ok(r.json.notes[0].text.startsWith('CAN-Stecker') && r.json.notes[0].selected_parts[0] === 'J2' && await until(() => rx.list()[0].waiting === 0), 'get_user_feedback liefert ihn samt Auswahl, das Fenster erfährt es')
  ok(!(await c.tool('list_nets')).more, 'danach kein Vermerk mehr')
  job = c.tool('route_all', {}); await wait(700); t = Date.now(); rx.send(me, { t: 'hold', on: 'stop' }); r = await job; ms = Date.now() - t
  ok(r.error && /vom Nutzer im BoardLab-Fenster angehalten/.test(r.text) && ms < 1500, `Anhalten wirkt nach ${ms} ms`)
  r = await c.tool('set_board_size', { width: 90, height: 90 }); ok(r.error && /nicht ausgeführt/.test(r.text) && rx.list()[0].hold === 'stop', 'bis zum Fortsetzen wird nichts geändert')
  rx.send(me, { t: 'hold', on: '' }); await until(() => rx.list()[0].hold === ''); r = await c.tool('project_summary'); ok(counts(r) === counts(p0) && !r.more, 'Fortsetzen: Platine wie vorher')
  rx.send(me, { t: 'hold', on: 'pause' }); await until(() => rx.list()[0].hold === 'pause')
  let over = false; const late = c.tool('set_board_size', { width: 222, height: 160 }).then(x => { over = true; return x }); await wait(400); ok(!over, 'Pause: der nächste Schritt wartet')
  rx.send(me, { t: 'hold', on: '' }); ok(!(await late).error && (await c.tool('project_summary')).json.board.width === 222, 'und läuft nach dem Fortsetzen')
  // Server weg und wieder da: dieselbe Sitzung im Fenster, der Hinweis von zwischendurch kommt an
  await c.kill(); await until(() => rx.list()[0]?.away > 0); ok(rx.list()[0].away > 0 && rx.frame(me) !== null, 'abgerissen: Sitzung bleibt stehen')
  rx.send(me, { t: 'note', note: { id: 'n2', text: 'während der Pause' } })
  c = await new Server('wire-sitzung-2', live).hello(); ok(await until(() => rx.list()[0].away === 0) && rx.list().length === 1 && rx.list()[0].id === me, 'neuer Server, dieselbe Sitzung')
  await wait(200); ok((await c.tool('get_user_feedback', { wait_s: 5 })).json.notes[0]?.text === 'während der Pause', 'Hinweis von zwischendurch angekommen')
  rx.send(me, { t: 'hold', on: 'pause' }); await until(() => rx.list()[0].hold === 'pause'); rx.close(); const shut = await c.tool('set_board_size', { width: 223, height: 160 }); ok(shut.error && !(await c.tool('set_board_size', { width: 223, height: 160 })).error, 'Fenster in der Pause geschlossen: Claude soll erst fragen, danach geht es weiter')
  await c.end()
} catch (e) { ok(false, (e as Error).stack ?? String(e)) }
rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
console.log(failed ? `\n${failed} Fehler` : '\nSitzung: alles in Ordnung')
process.exit(failed ? 1 : 0)
