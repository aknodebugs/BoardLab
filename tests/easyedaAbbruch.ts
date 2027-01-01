// Abbruch, Verbindungsabriss und Absturz, während BoardLab in EasyEDA etwas ändert: Danach ist die Platine heil, oder der nächste Aufruf sagt, was
// unterbrochen wurde, und stellt es wieder her. Gegen den echten MCP-Server und ein nachgestelltes EasyEDA mit eigenem Stand.
//   npx tsx tests/easyedaAbbruch.ts [Durchgänge] [andere = nur die übrigen Werkzeuge]
import './fixtures/heim'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runDrc } from '../src/core/drc'
import { newKey, startHttp } from '../src/main/httpAnschluss'
import { loadBoardFile } from '../src/mcp/boardFile'
import { boardIn } from '../src/mcp/easyedaHeil'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const tmp = mkdtempSync(join(tmpdir(), 'boardlab-abbruch-')), sleep = (ms: number) => new Promise(r => setTimeout(r, ms)), ROUNDS = Number(process.argv[2]) || 20
let seed = 11; const rnd = (n: number) => (seed = seed * 1103515245 + 12345 & 0x7fffffff) % n

/** Nachgestelltes EasyEDA: ein Stand in zustand.json, die Platinendatei folgt ihm. Jeder Eingriff braucht Zeit und wirkt in deren Mitte; bricht die Leitung vorher ab, geschieht er nicht. */
const FAKE = String.raw`
const fs = require('fs'), path = require('path'), dir = path.dirname(process.env.BOARDLAB_EASYEDA), f = path.join(dir, 'zustand.json'), pcb = path.join(dir, 'M', 'pcb', 'PCB1.epcb2')
const load = () => JSON.parse(fs.readFileSync(f, 'utf8')), put = (p, t) => { fs.writeFileSync(p + '.x', t); for (let i = 0; ; i++) try { fs.renameSync(p + '.x', p); return } catch (e) { if (i > 50) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10) } }
let tick = 0; const row = (type, id, d) => JSON.stringify({ type, id, ticket: ++tick }) + '||' + JSON.stringify(d) + '|', head = (docType, uuid) => JSON.stringify({ type: 'DOCHEAD' }) + '||' + JSON.stringify({ docType, uuid, client: '' }) + '|'
const pad = (num, x) => row('PAD', 'p' + num, { layerId: 1, num, centerX: x, centerY: 0, padAngle: 0, hole: null, defaultPad: { padType: 'RECT', width: 30, height: 30, radius: 0 } })
const part = p => [row('COMPONENT', 'c' + p.ref, { layerId: 1, x: p.x, y: p.y, angle: 0 }), row('ATTR', p.ref + 'f', { parentId: 'c' + p.ref, key: 'Footprint', value: 'fp' }), row('ATTR', p.ref + 'd', { parentId: 'c' + p.ref, key: 'Designator', value: p.ref }), ...p.nets.map((n, i) => row('PAD_NET', '["PAD_NET","c' + p.ref + '","' + (i + 1) + '","p' + (i + 1) + '"]', { padNet: n }))]
const file = s => [head('FOOTPRINT', 'fp'), pad('1', -40), pad('2', 40), head('PCB', 'pc'), ...[[1, 'TOP'], [2, 'BOTTOM'], [11, 'OUTLINE'], [12, 'MULTI']].map(([i, t]) => row('LAYER', '["LAYER",' + i + ']', { layerId: i, layerType: t, use: true })), row('POLY', 'rand', { layerId: 11, width: 10, path: ['R', 0, 0, s.w, 1400, 0, 0] }), row('NET', '["NET","A"]', {}), row('NET', '["NET","B"]', {}), ...s.parts.flatMap(part), ...s.lines.map((l, i) => row('LINE', 'l' + i, { netName: l[0], layerId: l[1], startX: l[2], startY: l[3], endX: l[4], endY: l[5], width: l[6] }))].join('\n')
const save = s => { put(f, JSON.stringify(s)); if (!s.zu) put(pcb, file(s)) }
if (process.argv[2] === 'neu') { put(pcb, file(load())); process.exit(0) }
const say = (id, o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(o) }] } }) + '\n'), yes = (id, data) => say(id, { ok: true, data }), no = (id, message) => say(id, { ok: false, error: { code: 'X', message } })
const view = s => ({ parts: s.parts.map(p => ({ ref: p.ref, x: p.x, y: p.y, rot: 0, layer: 1, box: [p.x - 60, p.y - 20, p.x + 60, p.y + 20] })), tracks: s.lines.length, vias: 0, pours: [], inner: [], edge: [0, -1400, s.w, 0] })
/** Ergebnis des Autorouters: beide Netze zwischen R1 und R2 */
const routed = s => { const [a, b] = s.parts, y = Math.min(a.y, b.y) - 200; return [['B', 1, a.x + 40, a.y, b.x - 40, b.y, 10], ['A', 1, a.x - 40, a.y, a.x - 40, y, 10], ['A', 1, a.x - 40, y, b.x + 40, y, 10], ['A', 1, b.x + 40, y, b.x + 40, b.y, 10]] }
const same = (l, c) => l[0] === c[0] && l[1] === c[1] && [2, 3, 4, 5].every(i => Math.abs(l[i] - c[i]) < 0.5)
const due = s => { if (s.job && !s.job.done && Date.now() >= s.job.at) { s.job.done = true; s.lines = [...s.lines, ...routed(s).filter(l => !s.lines.some(x => same(x, l)))]; return true } return false }
const wait = ms => new Promise(r => setTimeout(r, ms)); let q = Promise.resolve()
const act = async m => {
  const { path: what, input } = m.params.arguments, c = input && input.code || '', a = input && input.args || {}, s0 = load(), ms = s0.ms
  const log = x => fs.appendFileSync(path.join(dir, 'log.txt'), x + '\n')
  if (what === 'session.list') return yes(m.id, s0.zu ? [] : [{ sessionId: 's1', status: 'alive', headless: false, origin: 'desktop', path: path.join(dir, 'M', 'M.eprj3'), title: '' }])
  if (what === 'session.close') { const s = load(); if (input.session === 's1') { log('zu'); s.zu = true; s.job = null; put(f, JSON.stringify(s)) } return yes(m.id, {}) }
  if (what === 'open') { const s = load(); if (/boardlab-pruefung-/.test(input.path || '')) return yes(m.id, { sessionId: 'kopie' }); if (s.zu) { s.zu = false; const t = fs.readFileSync(pcb, 'utf8'), at = r => t.split('\n').map(l => l.split('||')).filter(([h]) => JSON.parse(h).type === r).map(([, d]) => JSON.parse(d.slice(0, -1))); s.lines = at('LINE').map(l => [l.netName, l.layerId, l.startX, l.startY, l.endX, l.endY, l.width]); at('COMPONENT').forEach((p, i) => { s.parts[i].x = p.x; s.parts[i].y = p.y }); s.w = at('POLY')[0].path[3]; put(f, JSON.stringify(s)) } return yes(m.id, { sessionId: 's1' }) }
  if (what !== 'invoke') return yes(m.id, {})
  if (c.includes('return { boards: boards.map')) return yes(m.id, { boards: [{ name: 'Board1', schematic: true, pcb: true }] })
  if (c.includes('const r = { erc: null')) { await wait(ms); return yes(m.id, { erc: [], drc: [], drcTotal: 0, notes: [] }) }
  await wait(ms / 2); const s = load(), new_ = due(s)
  const end = async (r, t) => { save(s); if (t) log(t); await wait(ms / 2); yes(m.id, r) }
  if (c.includes('setTheNumberOfCopperLayers')) return end(true, 'lagen')
  if (c.includes('if (A.save &&')) return end(view(s))
  if (c.includes('const out = { removed: []')) { s.sch = (s.sch || 0) + 1; put(path.join(dir, 'M', 'sch', 'S1.esch2'), 'Fassung ' + s.sch); return end({ removed: [], placed: [], connected: 1, unchanged: 0, renamed: [], problems: [], parts: [], erc: [] }, 'schaltplan') }
  if (c.includes('const nets = A.clear ===')) { if (a.clear) s.lines = a.clear === true ? [] : s.lines.filter(l => !a.clear.includes(l[0])); for (const p of a.place || []) { const x = s.parts.find(q => q.ref === p.ref); if (x) { x.x = p.x; x.y = p.y } } if (a.outline) s.w = a.outline.w; return end({ ...view(s), ...(a.clear ? { cleared: 1 } : {}) }, 'platine' + (a.clear ? ' leer' : '')) }
  if (c.includes('const place = await put(A.parts')) { for (const p of a.parts) { const x = s.parts.find(q => q.ref === p.ref); if (x) { x.x = p.x; x.y = p.y } } if (a.copper) s.lines = a.lines; return end({ place: { moved: a.parts.length, missing: [], locked: [] }, removed: 1, created: a.lines.length, tracks: s.lines.length, vias: 0 }, 'zurück') }
  if (c.includes('drop(eda.pcb_PrimitiveLine')) { s.lines = [...s.lines.filter(l => !a.cut.lines.some(x => same(l, x))), ...a.lines]; return end({ cut: a.cut.lines.length, made: a.lines.length, tracks: s.lines.length, vias: 0 }, 'zeichnen') }
  if (c.includes('let job = A.job')) {
    if (a.start) { if (s.job && !s.job.done) return no(m.id, 'Der Autorouter von EasyEDA ist nicht angelaufen. Vielleicht rechnet in EasyEDA schon einer.'); if (s.kaputt) return no(m.id, 'Der Autorouter von EasyEDA ist nicht angelaufen (kein Umriss).'); s.job = { id: 'j' + Date.now(), at: Date.now() + s.dauer }; save(s); log('verlegen'); const j = s.job.id; await wait(ms / 2); return yes(m.id, { job: j, state: 'läuft', progress: 1 }) }
    if (a.stop) { if (s.job && !s.job.done) s.job = null; return end({ job: a.job, state: 'abgebrochen' }, 'halt') }
    if (!s.job || s.job.id !== a.job) return yes(m.id, { job: a.job, state: 'unbekannt' })
    if (new_) save(s); for (const t0 = Date.now(); Date.now() - t0 < (a.wait || 0);) { const n = load(); if (due(n)) { save(n); break } if (!n.job || n.job.done) break; await wait(50) }
    const n = load(); return yes(m.id, { job: a.job, state: n.job && n.job.done ? 'completed' : 'läuft', progress: 50 }) }
  return no(m.id, 'unbekannter Code') }
require('readline').createInterface({ input: process.stdin }).on('line', l => { const m = JSON.parse(l); if (m.method === 'initialize') return process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 'x', version: '1' } } }) + '\n'); if (m.id !== undefined) q = q.then(() => act(m)).catch(e => no(m.id, 'Fehler im Nachbau: ' + e.message)) }).on('close', () => process.exit(0))`

type Answer = { text: string; json: Record<string, unknown>; error: boolean }
/** Ein Projekt mit eigenem EasyEDA. Vorher liegt altes Kupfer, das beide Netze verbindet */
class Place {
  static n = 0
  readonly dir = join(tmp, 'p' + ++Place.n); readonly fake = join(this.dir, 'easyeda.cjs'); readonly path = join(this.dir, 'M', 'M.eprj3'); readonly env: NodeJS.ProcessEnv
  constructor(o: object = {}) {
    for (const d of ['M/pcb', 'M/sch', 'r', 'l', 'heim']) mkdirSync(join(this.dir, d), { recursive: true })
    this.env = { ...process.env, BOARDLAB_EASYEDA: this.fake, BOARDLAB_HOME: join(this.dir, 'heim'), APPDATA: join(this.dir, 'r'), LOCALAPPDATA: join(this.dir, 'l'), BOARDLAB_APP: 'aus', BOARDLAB_LIVE_FILE: 'aus', BOARDLAB_MCP_DIRS: this.dir }
    writeFileSync(this.fake, FAKE); writeFileSync(this.path, JSON.stringify({ name: 'M', format: 'folder', profile: { boards: { b: { title: 'Board1', pcb: 'pc' } }, pcbs: { pc: { title: 'PCB1' } } } })); writeFileSync(join(this.dir, 'M', 'sch', 'S1.esch2'), 'Fassung 0')
    const y = -900; writeFileSync(join(this.dir, 'zustand.json'), JSON.stringify({ ms: 120, dauer: 900, w: 2000, parts: [{ ref: 'R1', x: 500, y: -500, nets: ['A', 'B'] }, { ref: 'R2', x: 1000, y: -500, nets: ['B', 'A'] }], lines: [['B', 1, 540, -500, 960, -500, 12], ['A', 1, 460, -500, 460, y, 12], ['A', 1, 460, y, 1040, y, 12], ['A', 1, 1040, y, 1040, -500, 12]], ...o }))
    execFileSync(process.execPath, [this.fake, 'neu'], { env: this.env })
  }
  set(o: object) { const f = join(this.dir, 'zustand.json'); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), ...o })) }
  get log() { try { return readFileSync(join(this.dir, 'log.txt'), 'utf8').trim().split('\n') } catch { return [] } }
  board() { return loadBoardFile(this.path) }
  /** alle Netze verbunden, und es liegt überhaupt Kupfer */
  whole() { const b = this.board(); return b.tracks.length > 0 && !runDrc(b).airwires.length }
  get state() { return JSON.parse(readFileSync(join(this.dir, 'zustand.json'), 'utf8')) as { parts: { ref: string; x: number; y: number }[]; lines: (string | number)[][] } }
  /** Der Nutzer arbeitet in EasyEDA weiter: R1 versetzt, eigene Bahn */
  user() { const s = this.state; s.parts[0].x = 700; s.lines.push(['A', 2, 200, -200, 300, -200, 33]); this.set({ parts: s.parts, lines: s.lines }); execFileSync(process.execPath, [this.fake, 'neu'], { env: this.env }) }
  /** liegt sein Werk noch da? */
  get kept() { return this.state.parts[0].x === 700 && this.state.lines.some(l => l[6] === 33) }
  sch() { return readFileSync(join(this.dir, 'M', 'sch', 'S1.esch2'), 'utf8') }
}
/** Der echte Server über stdio */
class Client {
  readonly p: ChildProcess; private n = 0; private wait = new Map<number, (a: Answer) => void>(); gone: Promise<void>
  /** Antwort auf ein Formular; leer = das Programm kann keines zeigen */ form = ''; asked: string[] = []
  constructor(at: Place, session = '') {
    this.p = spawn(process.execPath, ['--import', 'tsx', resolve('src/mcp/server.ts')], { env: { ...at.env, ...(session ? { BOARDLAB_SITZUNG: session } : {}) }, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    let buf = ''; this.gone = new Promise(r => this.p.on('exit', () => { for (const w of this.wait.values()) w({ text: 'beendet', json: {}, error: true }); r() })); this.p.stdin!.on('error', () => undefined)
    this.p.stdout!.setEncoding('utf8').on('data', d => { buf += d; for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) { const m = JSON.parse(buf.slice(0, i)), w = this.wait.get(m.id); if (m.method === 'elicitation/create') { this.asked.push(m.params.message); this.p.stdin!.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: this.form === 'nein' ? { action: 'decline' } : { action: 'accept', content: { antwort: this.form } } }) + '\n'); continue } if (!w || m.method) continue; this.wait.delete(m.id); w(answerOf(m)) } })
  }
  send(method: string, params: object) { const id = ++this.n; return { id, done: new Promise<Answer>(r => { this.wait.set(id, r); this.p.stdin!.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n') }) } }
  async hello(form = '') { this.form = form; await this.send('initialize', { protocolVersion: '2025-06-18', capabilities: form ? { elicitation: { form: {} } } : {}, clientInfo: { name: 'probe', version: '1' } }).done; this.p.stdin!.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n'); return this }
  tool(name: string, a: object = {}) { return this.send('tools/call', { name, arguments: a }) }
  call(name: string, a: object = {}) { return this.tool(name, a).done }
  cancel(id: number) { this.p.stdin!.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason: 'x' } }) + '\n') }
  async end() { this.p.stdin!.end(); await Promise.race([this.gone, sleep(20_000)]); this.p.kill() }
}
const answerOf = (m: { result?: { isError?: boolean; content?: { text?: string }[] }; error?: { message?: string } }): Answer => { const text = m.result?.content?.map(c => c.text ?? '').join('\n') ?? m.error?.message ?? ''; let json = {}; try { json = JSON.parse(m.result?.content?.[0]?.text ?? '') } catch { /* Fehlertext */ } return { text, json, error: !!m.result?.isError || !!m.error } }
/** mehrere Durchgänge zugleich, höchstens drei */
const each = async <T>(l: T[], run: (x: T, i: number) => Promise<void>) => { let i = 0; await Promise.all([0, 1, 2].map(async () => { while (i < l.length) { const k = i++; await run(l[k], k) } })) }
const ONLY = process.argv[3] ?? '', ROUTE = { route: {} }
/** Bis das Verlegen fertig ist, wie eine KI den Aufruf wiederholt */
const finish = async (call: (n: string, a: object) => Promise<Answer>, a: object = ROUTE) => { let r = await call('easyeda_board', a); for (let i = 0; i < 12 && r.json.unfinished; i++) r = await call('easyeda_board', ROUTE); return r }
/** Zurückspielen, nötigenfalls mit dem Ja des Nutzers im Gespräch */
const back = async (c: Client) => { const r = await c.call('easyeda_project', { action: 'restore' }), code = /confirm "(\d+)"/.exec(r.text)?.[1]; return code ? c.call('easyeda_project', { action: 'restore', confirm: code }) : r }
const SAYS = /unterbrochen|im Hintergrund weiter|abgebrochen|getrennt|fortsetzen|zu Ende/i

async function main() {
  try {
    console.log('Ohne Störung')
    { const p = new Place(), c = await new Client(p).hello(); await c.call('easyeda_project', { action: 'open', path: p.path }); const t0 = Date.now(), r = await finish((n, a) => c.call(n, a)); ok(r.json.routing === 'fertig' && p.whole() && !SAYS.test(r.text), `verlegt in ${Date.now() - t0} ms: ` + r.text.slice(0, 200)); await c.end() }

    console.log('Zurückspielen löscht nie, was der Nutzer inzwischen gemacht hat')
    {
      const open = async (p: Place, form = '') => { const c = await new Client(p).hello(form), o = await c.call('easyeda_project', { action: 'open', path: p.path }); return { c, o } }
      const crash = async (p: Place) => { const { c } = await open(p); void c.tool('easyeda_board', ROUTE); while (!p.log.includes('verlegen')) await sleep(10); await sleep(300); c.p.kill('SIGKILL'); await c.gone; await sleep(200) }
      const restore = (c: Client, more = {}) => c.call('easyeda_project', { action: 'restore', ...more }), known = (t: string) => new Set((t.replace(/\\\\/g, '\\').match(/[^\s"]+\.zip/g) ?? []).filter(f => existsSync(f))).size
      // A: unterbrochen, der Nutzer arbeitet weiter
      const a = new Place({ dauer: 60_000 }); await crash(a); a.user(); const A = await open(a), a1 = await restore(A.c); ok(a1.error && a.kept && /R1 liegt anders/.test(a1.text) && /Nutzer/.test(a1.text) && known(a1.text) === 2, 'A nach einem Absturz: abgelehnt, die Änderung und beide Sicherungen sind genannt: ' + a1.text.slice(0, 700))
      const a2 = await restore(A.c, { confirm: '1' }); ok(a2.error && a.kept, 'eine erfundene Zahl gilt nicht'); const code = /confirm "(\d+)"/.exec(a2.text)?.[1]; a.set({ lines: [...a.state.lines, ['B', 2, 200, -300, 300, -300, 33]] }); const a3 = await restore(A.c, { confirm: code }); ok(a3.error && a.kept, 'auch die richtige nicht, wenn der Nutzer danach noch etwas ändert')
      const a4 = await restore(A.c, { confirm: /confirm "(\d+)"/.exec(a3.text)?.[1] }); ok(!a4.error && !a.kept && a.whole() && existsSync(String(a4.json.before_restore)), 'mit seinem Ja geht es, der Stand davor ist gesichert ' + a4.text.slice(0, 300)); await A.c.end()
      // B: längst fertig; mit Formular entscheidet der Nutzer selbst
      const b = new Place(); { const { c } = await open(b); await finish((n, x) => c.call(n, x)); await c.end() } b.user(); const B = await open(b, 'nein'), b1 = await restore(B.c); ok(b1.error && b.kept && B.c.asked.length === 1 && /längst fertig/.test(B.c.asked[0]) && known(b1.text) === 2, 'B fertiger Auftrag, der Nutzer lehnt im Formular ab: nichts geändert ' + b1.text.slice(0, 300))
      const b3 = await restore(B.c, { confirm: '1234' }); ok(b3.error && b.kept && !/confirm "/.test(b3.text), 'mit Formular genügt keine Zahl der KI'); B.c.form = 'Ja, die Sicherung zurückspielen'; const b2 = await restore(B.c); ok(!b2.error && !b.kept && b.whole(), 'stimmt er zu, wird zurückgespielt ' + b2.text.slice(0, 200)); await B.c.end()
      // C: Das KI-Programm geht zu, während verlegt wird
      const c = new Place({ dauer: 120_000 }), C = await open(c); void C.c.tool('easyeda_board', ROUTE); while (!c.log.includes('verlegen')) await sleep(20); await sleep(300); c.user(); C.c.p.stdin!.end(); await Promise.race([C.c.gone, sleep(60_000)]); const C2 = await open(c); ok(c.kept && /R1 liegt anders/.test(C2.o.text) && known(C2.o.text) === 2, 'C beim Ende des Programms: nichts angerührt, das nächste Gespräch erfährt es: ' + C2.o.text.slice(-900)); await C2.c.end()
      // D: ein anderes Projekt am selben Ort, in EasyEDA zu
      const d = new Place({ dauer: 60_000 }); await crash(d); d.set({ lines: [['B', 1, 540, -300, 960, -300, 44]], w: 1600, job: null }); writeFileSync(join(d.dir, 'M', 'sch', 'S1.esch2'), 'fremder Schaltplan'); writeFileSync(d.path, readFileSync(d.path, 'utf8').replaceAll('"pc"', '"anders"')); execFileSync(process.execPath, [d.fake, 'neu'], { env: d.env }); d.set({ zu: true })
      const D = await open(d), d1 = await restore(D.c); ok(d1.error && /anderes Projekt/.test(d1.text) && d.sch() === 'fremder Schaltplan', 'D anderes Projekt am selben Ort: abgelehnt ' + d1.text.slice(0, 200)); await D.c.end()
      // Fortsetzen statt zurück: Auch das löscht nichts ungesichert
      const e = new Place({ ms: 1200 }), E = await open(e); void E.c.tool('easyeda_board', ROUTE); while (!e.log.includes('platine leer')) await sleep(10); E.c.p.kill('SIGKILL'); await E.c.gone; e.set({ ms: 120 }); e.user(); const E2 = await open(e), f = await finish((n, x) => E2.c.call(n, x)); ok(f.json.routing === 'fertig' && !!f.json.older_backup && existsSync(String(f.json.backup)) && boardIn(String(f.json.backup), e.path)!.tracks.some(t => t.layer === 'B.Cu'), 'neu verlegt nach einer Unterbrechung: Das Werk des Nutzers liegt in der genannten Sicherung ' + f.text.slice(0, 200)); await E2.c.end()
    }
    if (ONLY !== 'andere') {
    console.log('Das Programm bricht den Aufruf ab')
    const times = Array.from({ length: ROUNDS }, (_, i) => Math.round((i + rnd(100) / 100) * 3600 / ROUNDS)), bad: string[] = [], quiet: string[] = [], lost: string[] = []; let began = 0
    await each(times, async (ms, i) => {
      const p = new Place(), c = await new Client(p).hello(); await c.call('easyeda_project', { action: 'open', path: p.path })
      const r = c.tool('easyeda_board', ROUTE); await sleep(ms); c.cancel(r.id); if (i % 2) await sleep(2500)
      const touched = p.log.includes('platine leer'); if (touched) began++
      // Mal fragt die KI gleich nach, mal später, mal verlegt sie weiter, mal will sie zurück
      const next = i % 4 === 0 ? await c.call('easyeda_project', { action: 'status' }) : i % 4 === 1 ? await c.call('easyeda_check') : i % 4 === 2 ? await c.call('easyeda_board', ROUTE) : await back(c)
      if (/Noch kein EasyEDA-Projekt|Programmfehler/.test(next.text)) lost.push(`${ms} ms: ${next.text.slice(0, 120)}`)
      if (touched && i % 4 < 2 && !p.whole() && !SAYS.test(next.text)) quiet.push(`${ms} ms: ${next.text.slice(0, 160)}`)
      if (i % 4 !== 3) { const f = await finish((n, a) => c.call(n, a)); if (f.error) quiet.push(`${ms} ms weiter: ${f.text.slice(0, 160)}`) }
      if (!p.whole()) bad.push(`${ms} ms: ${p.board().tracks.length} Bahnen, zuletzt ${p.log.slice(-3).join(' > ')} | ${next.text.slice(0, 100)}`); await c.end()
    })
    ok(began >= ROUNDS / 3, `${ROUNDS} Abbrüche, ${began} davon mitten im Eingriff`); ok(!lost.length, 'das Projekt bleibt verbunden ' + lost.join(' || ')); ok(!quiet.length, 'nie stillschweigend unfertig ' + quiet.join(' || ')); ok(!bad.length, 'danach ist die Platine immer wieder heil ' + bad.join(' || '))
    { // Fragt niemand nach, bringt BoardLab es selbst zu Ende
      const p = new Place(), c = await new Client(p).hello(); await c.call('easyeda_project', { action: 'open', path: p.path }); const r = c.tool('easyeda_board', ROUTE); while (!p.log.includes('platine leer')) await sleep(20); c.cancel(r.id); for (let i = 0; i < 100 && !p.whole(); i++) await sleep(100)
      ok(p.whole(), 'fragt niemand nach, verlegt BoardLab trotzdem fertig'); await sleep(2500); const s = await c.call('easyeda_project', { action: 'status' }); ok(/zu Ende/.test(s.text) && !/zu Ende/.test((await c.call('easyeda_project', { action: 'status' })).text), 'der nächste Aufruf erfährt es, einmal: ' + s.text.slice(-300)); const n = p.log.length, g = await c.call('easyeda_board', ROUTE); ok(g.json.routing === 'fertig' && p.log.length === n, 'fragt die KI danach wie gewohnt weiter, bekommt sie das Ergebnis, ohne dass neu verlegt wird'); await c.end() }
    { // Und hat der Nutzer danach weitergearbeitet, gilt das Ergebnis nicht mehr
      const p = new Place(), c = await new Client(p).hello(); await c.call('easyeda_project', { action: 'open', path: p.path }); const r = c.tool('easyeda_board', ROUTE); while (!p.log.includes('platine leer')) await sleep(20); c.cancel(r.id); for (let i = 0; i < 100 && !p.whole(); i++) await sleep(100)
      const whole = p.whole(); await sleep(2500); p.user(); const n = p.log.length, g = await c.call('easyeda_board', ROUTE); ok(whole && g.json.routing === 'nicht neu verlegt' && /verworfen/.test(g.text) && p.log.length === n && p.kept, 'danach geändert: Das alte Ergebnis ist verworfen, nichts wird ungefragt neu verlegt: ' + g.text.slice(0, 200))
      const r2 = await finish((k, a) => c.call(k, a)); ok(r2.json.routing === 'fertig' && p.state.parts[0].x === 700, 'derselbe Aufruf noch einmal verlegt mit dem Stand des Nutzers: ' + String(r2.json.routing)); await c.end() }

    console.log('Verbindung über die Adresse reißt ab')
    {
      const p = new Place(), was = { ...process.env }; for (const k of Object.keys(p.env)) process.env[k] = p.env[k]
      const key = newKey(), s = await startHttp({ entry: { command: process.execPath, args: ['--import', 'tsx', resolve('src/mcp/server.ts')] }, env: p.env, cwd: resolve('.'), key, port: 0 }); let sid = '', n = 0
      const rpc = (method: string, params: object, tear = 0) => new Promise<string>(res => { let t = ''; const q = request({ host: '127.0.0.1', port: s.port, path: '/mcp', method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: 'Bearer ' + key, ...(sid ? { 'mcp-session-id': sid } : {}) } }, r => { sid ||= String(r.headers['mcp-session-id'] ?? ''); r.setEncoding('utf8').on('data', d => { t += d }).on('end', () => res(t)).on('error', () => res('ab')) }); q.on('error', () => res('ab')); q.end(JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params })); if (tear) setTimeout(() => q.destroy(), tear) })
      const call = async (name: string, a: object) => answerOf(JSON.parse(/^data: (.*)$/m.exec(await rpc('tools/call', { name, arguments: a }))![1]))
      await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'probe', version: '1' } }); await call('easyeda_project', { action: 'open', path: p.path }); const off: string[] = []
      for (const ms of [500, 900, 1300, 1700, 2400]) { await rpc('tools/call', { name: 'easyeda_board', arguments: ROUTE }, ms); const x = await call('easyeda_project', { action: 'status' }), f = await finish(call); if (f.error || !p.whole() || /Noch kein/.test(x.text)) off.push(`${ms}: ${f.text.slice(0, 160)}`) }
      ok(!off.length, 'fünf Abrisse nacheinander: Es geht jedes Mal weiter ' + off.join(' || '))
      { const r = rpc('tools/call', { name: 'easyeda_board', arguments: ROUTE }); const at = p.log.length; while (!p.log.slice(at).includes('platine leer')) await sleep(20); await s.close(); const t = await r; ok(/error/.test(t) && /ausgeschaltet oder geändert/.test(t), 'Adresse geschlossen: Der offene Aufruf bekommt eine Antwort ' + t.slice(0, 200)); for (let i = 0; i < 150 && !p.whole(); i++) await sleep(100); const c = await new Client(p).hello(), o = await c.call('easyeda_project', { action: 'open', path: p.path }), f = p.whole() ? null : await finish((n, a) => c.call(n, a)); ok(p.whole() && (f === null || SAYS.test(o.text)), 'und die Platine ist danach heil ' + o.text.slice(0, 160)); await c.end() }
      for (const k of Object.keys(p.env)) if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]
    }

    console.log('Absturz')
    {
      const hits = [300, 700, 1000, 1300, 1600, 1900, 2300, 2800], off: string[] = []; let empty = 0
      await each(hits, async (ms, i) => {
        const p = new Place(), id = `probe-absturz-${i}`, c = await new Client(p, id).hello(); await c.call('easyeda_project', { action: 'open', path: p.path }); const r = c.tool('easyeda_board', ROUTE); await sleep(ms); c.p.kill('SIGKILL'); await c.gone; void r; await sleep(300)
        const left = !p.whole(); if (left) empty++
        // Derselbe Vermittler startet den Server neu, oder ein neues Gespräch beginnt
        const d = await new Client(p, i % 2 ? id : '').hello(); if (!(i % 2)) { const s = await d.call('easyeda_project', { action: 'status' }); if (left && !s.text.includes('M.eprj3')) off.push(`${ms}: neues Gespräch erfährt nichts: ${s.text.slice(0, 200)}`); await d.call('easyeda_project', { action: 'open', path: p.path }) }
        const s = await d.call('easyeda_project', { action: 'status' }); if (left && !SAYS.test(s.text)) off.push(`${ms}: nicht gesagt: ${s.text.slice(0, 200)}`)
        if (left && i % 3 === 0) { const t = await d.call('easyeda_board', { texts: [] }); if (!t.error) off.push(`${ms}: ändert weiter, als wäre nichts`) }
        const f = i % 4 < 2 ? await back(d) : await finish((n, a) => d.call(n, a)); if (left && f.error || !p.whole()) off.push(`${ms}: ${f.text.slice(0, 260)}`); await d.end()
      })
      ok(empty > 0 && !off.length, `acht Abstürze, ${empty} davon mit leerer Platine: immer angekündigt und wiederhergestellt ` + off.join(' || '))
    }

    }
    console.log('Die anderen Werkzeuge')
    {
      const off: string[] = []
      const jobs: [string, string, object, (p: Place) => boolean][] = [
        ['einrichten und verlegen', 'easyeda_board', { clear: true, layers: 4, place: [{ ref: 'R2', x: 30, y: 12.7 }], route: {} }, p => p.board().footprints.some(f => f.ref === 'R2' && Math.abs(f.at.x - 30) < 0.01)],
        ['Lagen und Umriss', 'easyeda_board', { layers: 4, outline: { width: 60, height: 40 } }, p => p.log.includes('platine')],
        ['Schaltplan', 'easyeda_schematic', { nets: { A: ['R1.1'] } }, p => p.sch() === 'Fassung 1'],
        ['einzelne Bahn', 'easyeda_board', { tracks: [{ net: 'A', layer: 'B.Cu', points: [[5, 25], [10, 30]] }] }, p => p.board().tracks.some(t => t.layer === 'B.Cu')]]
      let early = 0; await each(jobs.flatMap(j => [150, 250, 350, 450, 600].map(ms => [j, ms] as const)), async ([[what, tool, a, whole], ms]) => {
        const p = new Place(), c = await new Client(p).hello(); await c.call('easyeda_project', { action: 'open', path: p.path }); const before = p.log.length, r = c.tool(tool, a); let told = false; void r.done.then(() => { told = true }); await sleep(ms); const known = told; c.cancel(r.id); await sleep(300); if (known) early++
        const began = p.log.length > before, s = await c.call('easyeda_project', { action: 'status' }), later = p.log.length > before
        if (/Noch kein/.test(s.text)) off.push(`${what} ${ms}: Verbindung weg`)
        if (!began && !later) { if (!p.whole()) off.push(`${what} ${ms}: nicht begonnen und doch anders`) } else { if (!known && !SAYS.test(s.text) && !s.json.running) off.push(`${what} ${ms}: nicht gesagt ${s.text.slice(0, 160)}`); if (/verlegen/.test(what)) await finish((n, x) => c.call(n, x)); if (!whole(p) || !p.whole()) off.push(`${what} ${ms}: halb geschehen (${p.log.slice(before).join(' > ')}), ${p.board().tracks.length} Bahnen`) }
        await c.end()
      })
      ok(!off.length, 'Einrichten, Umriss, Schaltplan, einzelne Bahnen: ganz oder gar nicht, und immer gesagt (' + early + ' von 20 waren schon fertig) ' + off.join(' || '))
      {
        // Der Abbruch trifft genau das Ende: Die Antwort ist schon unterwegs, das Programm liest sie aber nicht mehr
        const late: string[] = []; await each([['easyeda_schematic', { nets: { A: ['R1.1'] } }], ['easyeda_board', { layers: 4, outline: { width: 60, height: 40 } }], ['easyeda_board', { tracks: [{ net: 'A', layer: 'B.Cu', points: [[5, 25], [10, 30]] }] }], ['easyeda_board', ROUTE]] as [string, object][], async ([tool, a]) => {
          const p = new Place({ dauer: 100 }), c = await new Client(p).hello(); await c.call('easyeda_project', { action: 'open', path: p.path }); const r = c.tool(tool, a); await r.done; const normal = (await c.call('easyeda_project', { action: 'status' })).text; if (SAYS.test(normal)) late.push(`${tool}: gelesene Antwort und doch gemeldet`)
          const q = c.tool(tool, a); await q.done; c.cancel(q.id); const s = await c.call('easyeda_project', { action: 'status' }); if (!/zu Ende/.test(s.text)) late.push(`${tool} ${JSON.stringify(a).slice(0, 30)}: nicht gesagt`)
          // Auch die Antwort, in der es stand, kann verloren gehen
          const z = c.tool(tool, a); await z.done; c.cancel(z.id); const t = c.tool('easyeda_project', { action: 'status' }); await t.done; c.cancel(t.id); if (!/zu Ende/.test((await c.call('easyeda_project', { action: 'status' })).text)) late.push(`${tool}: Hinweis ging mit der verworfenen Antwort verloren`); await c.end() })
        ok(!late.length, 'Abbruch im Augenblick des Fertigwerdens: gesagt, und nur dann ' + late.join(' || '))
      }
      // Absturz zwischen zwei Eingriffen: Zurückspielen holt auch, was nicht Kupfer ist
      const p = new Place({ ms: 500, zu: true }), c = await new Client(p).hello(); await c.call('easyeda_project', { action: 'open', path: p.path }); void c.tool('easyeda_schematic', { nets: { A: ['R1.1'] } }); while (!p.log.includes('schaltplan')) await sleep(10); c.p.kill('SIGKILL'); await c.gone
      const d = await new Client(p).hello(), o = await d.call('easyeda_project', { action: 'open', path: p.path }); ok(/unterbrochen/.test(String(o.json.interrupted)), 'Absturz im Schaltplan: gesagt ' + o.json.interrupted); const b = await back(d); ok(!b.error && p.sch() === 'Fassung 0' && p.whole(), 'Sicherung zurückgespielt, samt Schaltplan ' + b.text.slice(0, 200)); const again = await back(d); ok(!again.error && p.sch() === 'Fassung 1', 'noch einmal holt den Stand von eben zurück ' + again.text.slice(0, 100)); await d.end()
      const q = new Place(), u1 = await new Client(q).hello(); await u1.call('easyeda_project', { action: 'open', path: q.path }); await u1.call('easyeda_schematic', { nets: { A: ['R1.1'] } }); const no = await back(u1); ok(no.error && /schließen/.test(no.text) && q.sch() === 'Fassung 1' && !q.log.includes('zu'), 'ein Fenster des Nutzers schließt BoardLab nicht, es sagt, was zu tun ist'); q.set({ zu: true }); const yes = await back(u1); ok(!yes.error && q.sch() === 'Fassung 0', 'danach geht es ' + yes.text.slice(0, 200)); await u1.end()
      const e = new Place(), k = await new Client(e).hello(); await k.call('easyeda_project', { action: 'open', path: e.path }); e.set({ kaputt: true }); const x = await k.call('easyeda_board', ROUTE); ok(x.error && /nicht angelaufen/.test(x.text) && /liegen wieder/.test(x.text) && e.whole(), 'läuft der Autorouter nicht an, liegen die alten Bahnen wieder da: ' + x.text.slice(0, 220)); await k.end()
      const h = new Place({ dauer: 60_000 }), m = await new Client(h).hello(); await m.call('easyeda_project', { action: 'open', path: h.path }); const w = m.tool('easyeda_board', ROUTE); await sleep(2500); m.cancel(w.id); const t0 = Date.now(), n = await m.call('project_summary'); ok(Date.now() - t0 < 9000, `lange Rechnung abgebrochen: Der nächste Aufruf wartet nicht darauf (${Date.now() - t0} ms) ` + n.text.slice(0, 60)); const u = await m.call('easyeda_project', { action: 'restore' }); ok(!u.error && h.whole() && h.log.includes('halt'), 'Zurückspielen hält den Autorouter an und bringt die alten Bahnen ' + u.text.slice(0, 200)); await m.end()
    }
    console.log('Neustart des Rechenteils und Ende des Programms')
    {
      // Ein anderer Aufruf wird hart beendet, während das Verlegen im Hintergrund läuft: Der neue Rechenteil macht dort weiter
      const p = new Place({ dauer: 5000 }), c = await new Client(p).hello(); await c.call('easyeda_project', { action: 'open', path: p.path }); const r = c.tool('easyeda_board', ROUTE); while (!p.log.includes('verlegen')) await sleep(20); c.cancel(r.id); await sleep(400)
      const from = Number(JSON.parse(readFileSync(join(p.dir, 'zustand.json'), 'utf8')).ms); p.set({ ms: 4000 }); const k = c.tool('easyeda_check'); await sleep(1500); c.cancel(k.id); await sleep(1500); p.set({ ms: from }); for (let i = 0; i < 200 && !p.whole(); i++) await sleep(100)
      ok(p.whole() && p.log.filter(x => x === 'verlegen').length === 1, 'das Verlegen geht nach dem Neustart weiter, ohne von vorn zu beginnen: ' + p.log.join(' > ')); const s = await c.call('easyeda_project', { action: 'status' }); ok(s.text.includes('M.eprj3') && !/Noch kein/.test(s.text), 'das Projekt ist noch verbunden'); await c.end()
      // Das KI-Programm geht zu, der Autorouter bräuchte noch lange
      const q = new Place({ dauer: 120_000 }), d = await new Client(q).hello(); await d.call('easyeda_project', { action: 'open', path: q.path }); void d.tool('easyeda_board', ROUTE); while (!q.log.includes('verlegen')) await sleep(20); const t0 = Date.now(); d.p.stdin!.end(); await Promise.race([d.gone, sleep(60_000)])
      ok(d.p.exitCode !== null && q.whole() && q.log.includes('halt'), `Programm beendet, während verlegt wird: Die alten Bahnen liegen wieder da, der Server ist nach ${Math.round((Date.now() - t0) / 1000)} s weg`); d.p.kill()
      const e = await new Client(q).hello(), o = await e.call('easyeda_project', { action: 'open', path: q.path }); ok(/Ende von BoardLab.*liegen wieder da/.test(o.text), 'das nächste Gespräch erfährt es: ' + o.text.slice(-260)); await e.end()
    }
  } finally { await sleep(300); try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch { console.log('Rest: ' + readdirSync(tmp).length) } }
  console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
}
void main()
