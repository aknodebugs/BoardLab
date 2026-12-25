// Formulare und Zurufe am echten Server, wenn zwei Dinge zugleich passieren: Die Freigabe gilt für die gezeigte Liste, eine späte
// Antwort trifft keine andere Frage, Anhalten übersteht einen Neustart, ein abgebrochenes Warten verschluckt keinen Hinweis.
//   npx tsx tests/formular.ts
import './fixtures/heim'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { FormIds } from '../src/mcp/askForm'
import { LiveSender, startLiveReceiver } from '../src/net/liveView'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const until = async (f: () => boolean, ms = 15_000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await wait(15) } return f() }
const home = mkdtempSync(join(tmpdir(), 'boardlab-formular-')), work = join(home, 'Projekte'), live = join(home, 'live', 'live.json')
mkdirSync(work, { recursive: true })

type Msg = { id?: number; method?: string; params?: any; result?: any; error?: unknown }
class Server {
  private buf = ''; private n = 0; private open = new Map<number, (m: Msg) => void>(); replies = new Map<number, Msg>(); forms: Msg[] = []; notes: Msg[] = []; err = ''
  readonly p: ChildProcess; readonly gone: Promise<unknown>
  constructor(id: string, file = 'aus') {
    this.p = spawn(process.execPath, ['--import', 'tsx', resolve('src/mcp/server.ts'), work], { windowsHide: true, env: { ...process.env, BOARDLAB_HOME: home, BOARDLAB_SITZUNG: id, BOARDLAB_LIVE_FILE: file, BOARDLAB_LIB: resolve('resources/grundbibliothek') } })
    this.gone = new Promise(r => this.p.on('exit', r)); this.p.stdin!.on('error', () => undefined); this.p.stderr!.on('data', d => { this.err += d })
    this.p.stdout!.setEncoding('utf8').on('data', (d: string) => { this.buf += d; for (let i; (i = this.buf.indexOf('\n')) >= 0;) { const m = JSON.parse(this.buf.slice(0, i)) as Msg; this.buf = this.buf.slice(i + 1); if (m.method) { (m.id !== undefined ? this.forms : this.notes).push(m); continue } this.replies.set(m.id!, m); this.open.get(m.id!)?.(m) } })
  }
  send(o: object) { this.p.stdin!.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n') }
  ask(method: string, params: object) { const id = ++this.n, r = new Promise<Msg>(res => { this.open.set(id, res) }); this.send({ id, method, params }); return Object.assign(r, { id }) }
  async hello(form = true) { await this.ask('initialize', { protocolVersion: '2025-06-18', capabilities: form ? { elicitation: { form: {} } } : {}, clientInfo: { name: 'claude-ai', version: '1' } }); this.send({ method: 'notifications/initialized' }); await this.ask('tools/list', {}); return this }
  tool(name: string, args: object = {}) {
    const a = this.ask('tools/call', { name, arguments: args })
    return Object.assign(a.then(m => { const t = (m.result.content as { type: string; text: string }[]).filter(c => c.type === 'text').map(c => c.text); let json: any = null; try { json = JSON.parse(t[0]) } catch { /* Meldung */ } return { error: !!m.result.isError, text: t[0], more: t.slice(1).join(' | '), json } }), { id: a.id })
  }
  async form(n: number) { if (!await until(() => this.forms.length >= n)) throw new Error('Formular ' + n + ' kam nicht: ' + this.err.slice(-300)); return this.forms[n - 1] }
  fill(f: Msg, content: object) { this.send({ id: f.id, result: { action: 'accept', content } }) }
  withdrawn(f: Msg) { return this.notes.some(n => n.method === 'notifications/cancelled' && n.params.requestId === f.id) }
  cancel(id: number) { this.send({ method: 'notifications/cancelled', params: { requestId: id } }) }
  kill() { this.p.kill('SIGKILL'); return this.gone }
  end() { this.p.stdin!.end(); return this.gone }
}
const A = 'LED-Blinker mit ESP32-S3, USB-C, 1 Taster', B = '4 Lastausgänge mit je 2 A, 24 V, ESP32-S3, CAN und RS-485'
/** Planen und jede Rückfrage mit dem Vorschlag beantworten */
const plan = async (s: Server, text: string) => { for (let i = 0; i < 6; i++) { const p = await s.tool('plan_design', { text }); if (!p.json.open_questions.length) return p.json; await s.tool('plan_design', { text, answers: Object.fromEntries(p.json.open_questions.map((q: any) => [q.field, q.suggest || q.options[0]])) }) } throw new Error('Fragen enden nicht') }

try {
  console.log('Nummern der Formulare')
  {
    const x = new FormIds(), y = new FormIds(), a = x.out({ id: 0, method: 'elicitation/create' })!, b = y.out({ id: 0, method: 'elicitation/create' })!
    ok(a.id !== b.id && Number.isSafeInteger(a.id) && y.back({ id: a.id, result: {} } as never) === null && y.back({ id: b.id })?.id === 0 && y.back({ id: b.id }) === null, 'je Lauf eigene, eine fremde oder zweite Antwort gilt nicht')
    ok((x.out({ method: 'notifications/cancelled', params: { requestId: 0 } })!.params as any).requestId === a.id && x.back({ id: a.id }) === null && x.drop().length === 0, 'zurückgezogen: späte Antwort gilt nicht')
  }

  console.log('Freigabe gilt für die gezeigte Liste')
  let s = await new Server('formular-1').hello()
  let r = await s.tool('build_design', { text: A, approval: 'confirmed', route: false })
  ok(r.error && /vorher gesehen/.test(r.text) && /ask_user/.test(r.text), 'approval "confirmed" als erster Aufruf: nicht gebaut, Verweis auf ask_user')
  r = await s.tool('build_design', { text: A, approval: 'confirmed', route: false }); ok(r.error, 'auch beim zweiten Mal nicht – im Formular hat der Nutzer noch nichts gesehen')
  await plan(s, B); await plan(s, A)
  let job = s.tool('ask_user'), f = await s.form(1); ok(/Taster/.test(f.params.message), 'Formular zeigt Entwurf A')
  ok(!(await plan(s, B)).ready, 'währenddessen wird B geplant'); s.fill(f, { freigabe: 'Ja, so bauen' }); r = await job
  ok(/freigegeben/.test(r.text) && /LED-Blinker/.test(r.text) && /plan_design/.test(r.text), 'die Antwort sagt, wofür die Freigabe gilt')
  ok(!(await s.tool('plan_design', { text: B })).json.ready && (await s.tool('plan_design', { text: A })).json.ready, 'freigegeben ist A, nicht B')
  await s.tool('plan_design', { text: B }); r = await s.tool('build_design', { route: false }); ok(r.error && /nicht freigegeben/.test(r.text), 'B wird nicht gebaut')
  const auto = await s.tool('plan_design', { text: 'ESP32-C3 mit einer LED, USB-C, entscheide selbst' }); ok(auto.json.ready, '„entscheide selbst" im Satz des Nutzers gilt weiter')
  job = s.tool('ask_user'); f = await s.form(2); s.send({ id: f.id, result: { action: 'decline' } }); await job

  console.log('Antwort auf eine Frage trifft die Frage, zu der sie gehört')
  const q0 = (await s.tool('plan_design', { text: 'Steuerung für mein Garagentor' })).json.open_questions
  job = s.tool('ask_user'); f = await s.form(3); await s.tool('plan_design', { text: 'USB-Hub mit 4 Ports' })
  s.fill(f, Object.fromEntries(Object.entries(f.params.requestedSchema.properties as Record<string, { enum?: string[]; default?: string }>).filter(([, v]) => v.enum).map(([k, v]) => [k, v.default ?? v.enum![0]]))); r = await job
  ok(/Garagentor/.test(r.text) && !(await s.tool('plan_design', { text: 'Steuerung für mein Garagentor' })).json.open_questions.some((q: any) => q0.some((x: any) => x.field === q.field)), 'Antworten gelten für den gefragten Wunsch, obwohl inzwischen ein anderer geplant wurde')

  console.log('Abgebrochenes Formular')
  job = s.tool('ask_user', { question: 'Darf ich die Datei löschen?', options: ['Ja', 'Nein'] }); const alt = await s.form(4); s.cancel(job.id)
  ok(await until(() => s.withdrawn(alt)), 'Claude bricht ab: Das Formular wird zurückgezogen')
  job = s.tool('ask_user', { question: 'Welche Spannung?', options: ['Ja', '24 V'] }); f = await s.form(5); s.fill(alt, { antwort: 'Ja' }); let da = false; void job.then(() => { da = true }); await wait(400)
  ok(f.id !== alt.id && !da, 'die späte Antwort auf die alte Frage beantwortet die neue nicht'); s.fill(f, { antwort: '24 V' }); ok(/24 V/.test((await job).text), 'die richtige schon')
  await plan(s, 'ESP32-C3 mit 2 LEDs, USB-C'); job = s.tool('ask_user'); f = await s.form(6); s.cancel(job.id); await until(() => s.withdrawn(f)); s.fill(f, { freigabe: 'Ja, so bauen' }); await wait(200)
  ok(!(await s.tool('plan_design', { text: 'ESP32-C3 mit 2 LEDs, USB-C' })).json.ready && !s.replies.has(job.id), 'Ja nach dem Abbruch gibt nichts frei')
  job = s.tool('ask_user', { question: 'Alte Frage?', options: ['Ja', 'Nein'] }); const vor = await s.form(7); await s.kill()
  s = await new Server('formular-1').hello(); job = s.tool('ask_user', { question: 'Neue Frage?', options: ['Ja', 'Nein'] }); f = await s.form(1); s.fill(vor, { antwort: 'Ja' }); da = false; void job.then(() => { da = true }); await wait(400)
  ok(f.id !== vor.id && !da, 'Serverneustart: Antwort auf das alte Formular gilt nicht für das neue'); s.fill(f, { antwort: 'Nein' }); ok(/Nein/.test((await job).text), 'das neue wird richtig beantwortet')
  await s.end()

  console.log('Ohne Formular')
  s = await new Server('formular-2').hello(false)
  r = await s.tool('build_design', { text: A, approval: 'confirmed', route: false }); ok(r.error && /vorher gesehen/.test(r.text) && !/ask_user/.test(r.text), 'erste Ausgabe der Liste: noch nicht gebaut')
  r = await s.tool('build_design', { approval: 'confirmed', route: false }); ok(!r.error && r.json.parts > 5, 'nach der Ausgabe gilt die Freigabe')
  await s.end()

  console.log('Fenster und Formular')
  const rx = await startLiveReceiver(live, () => undefined, { away: 60_000 })
  s = await new Server('formular-3', live).hello(); await s.tool('new_project', { name: 'X' }); await until(() => rx.list().length === 1); const me = rx.list()[0].id
  job = s.tool('ask_user', { question: 'Was?' }); f = await s.form(1); let t = Date.now(); rx.send(me, { t: 'hold', on: 'stop' }); r = await job
  ok(r.error && /angehalten/.test(r.text) && Date.now() - t < 3000 && await until(() => s.withdrawn(f)), `Anhalten bei offenem Formular: Antwort nach ${Date.now() - t} ms, Formular zurückgezogen`)
  await s.kill(); s = await new Server('formular-3', live).hello()
  r = await s.tool('new_project', { name: 'Z' }); ok(r.error && /nicht ausgeführt/.test(r.text), 'Angehalten übersteht den Neustart, auch für den ersten Aufruf')
  ok(await until(() => rx.list()[0].away === 0 && rx.list()[0].hold === 'stop'), 'und steht im Fenster'); rx.send(me, { t: 'hold', on: '' }); await until(() => rx.list()[0].hold === '')
  ok(!(await s.tool('new_project', { name: 'Z' })).error, 'Fortsetzen gilt'); await s.kill(); s = await new Server('formular-3', live).hello(); ok(!(await s.tool('new_project', { name: 'Y' })).error, 'auch nach einem weiteren Neustart')
  await until(() => rx.list()[0].away === 0)
  job = s.tool('get_user_feedback', { wait_s: 30 }); await wait(300); s.cancel(job.id); await wait(200); rx.send(me, { t: 'note', note: { id: 'n1', text: 'J1 bitte nach links' } }); await wait(400)
  ok(rx.list()[0].waiting === 1 && !s.replies.has(job.id), 'abgebrochenes Warten: Der Hinweis gilt nicht als abgeholt'); ok(/nutzer_hinweis/.test((await s.tool('project_summary')).more), 'er steht als Vermerk in der nächsten Antwort')
  r = await s.tool('get_user_feedback'); ok(r.json.notes[0]?.text === 'J1 bitte nach links' && await until(() => rx.list()[0].waiting === 0), 'und kommt beim nächsten Abholen an')
  // zugleich offen: abgebrochen wird nur das eine
  job = s.tool('get_user_feedback', { wait_s: 30 }); const two = s.tool('get_user_feedback', { wait_s: 30 }); await wait(200); s.cancel(job.id); await wait(100); rx.send(me, { t: 'note', note: { id: 'n2', text: 'zweiter' } }); ok((await two).json.notes[0].text === 'zweiter', 'ein zweites Warten läuft weiter')

  console.log('Zu große Platine')
  const file = join(home, 'gross', 'live.json'), rg = await startLiveReceiver(file, () => undefined); let ons = 0
  const snd = new LiveSender(file, on => { if (on) ons++ }, 2000); snd.look(); await until(() => snd.watched)
  snd.board({ doc: 1, name: 'klein', parts: 1, text: 'x'.repeat(100) }); await until(() => rg.list()[0]?.name === 'klein'); snd.board({ doc: 1, name: 'gross', parts: 1, text: 'x'.repeat(3000) })
  ok(await until(() => rg.list()[0].big) && rg.list()[0].name === 'klein' && rg.list()[0].away === 0 && ons === 1, 'wird nicht geschickt, das Fenster erfährt es, die Leitung bleibt'); snd.board({ doc: 1, name: 'klein2', parts: 1, text: 'y' }); ok(await until(() => !rg.list()[0].big && rg.list()[0].name === 'klein2'), 'danach geht es weiter')
  await snd.close(); rg.close(); rx.close(); await s.end(); ok(!existsSync(join(home, 'sitzungen', 'formular-3', 'halt')), 'ordentliches Ende lässt nichts Angehaltenes zurück')
} catch (e) { ok(false, (e as Error).stack ?? String(e)) }
rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
console.log(failed ? `\n${failed} Fehler` : '\nFormulare und Zurufe: alles in Ordnung')
process.exit(failed ? 1 : 0)
