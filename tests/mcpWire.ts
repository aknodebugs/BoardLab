// MCP-Server auf der Leitung:  npx tsx tests/mcpWire.ts
// Bündelt den Server in EINE Datei, startet sie als eigenen Prozess mit reinem Node und mit der Laufzeit von Electron –
// ohne tsx, ohne node_modules daneben, aus einem Ordner mit Umlaut und Leerzeichen – und spielt übliche Abläufe durch.
// Geprüft wird jede Zeile auf stdout (nur JSON-RPC), die Länge der Antworten, das Bild und das Verhalten bei Fehlern.
import './fixtures/heim'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { inflateSync } from 'node:zlib'
import { build } from 'esbuild'
import { MAX_CHARS } from '../src/mcp/fit'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
type Msg = { jsonrpc?: string; id?: number | string; method?: string; result?: Record<string, unknown>; error?: { message: string }; params?: Record<string, unknown> }
type Content = { type: string; text?: string; data?: string; mimeType?: string }

const root = mkdtempSync(join(tmpdir(), 'boardlab-wire-')), home = join(root, 'Prüfling Ä'), app = join(root, 'Claude Paket ü'), work = join(home, 'Documents', 'BoardLab')
mkdirSync(work, { recursive: true }); mkdirSync(join(app, 'server'), { recursive: true }); mkdirSync(join(app, 'resources'))

console.log('Bündeln')
const bundle = join(app, 'server', 'index.mjs')
await build({
  entryPoints: ['src/mcp/server.ts'], outfile: bundle, bundle: true, platform: 'node', format: 'esm', target: 'node20', minify: true, charset: 'utf8', logLevel: 'error',
  define: { __BOARDLAB_VERSION__: '"9.8.7"' }, banner: { js: "import{createRequire as __cr}from'node:module';const require=__cr(import.meta.url);" }
})
copyFileSync('resources/demo.kicad_pcb', join(app, 'resources', 'demo.kicad_pcb'))
ok(readdirSync(join(app, 'server')).length === 1, `eine Datei, ${(statSync(bundle).size / 1e6).toFixed(1)} MB`)

class Client {
  bad: string[] = []; notes: Msg[] = []; longest = { name: '', size: 0 }; slowest = { name: '', ms: 0 }; err = ''
  private wait = new Map<number | string, (m: Msg) => void>(); private n = 0; private buf = ''
  /** Antwort auf eine Anfrage des Servers (Formular) */
  answer: (m: Msg) => object = () => ({ action: 'cancel' })
  readonly p: ChildProcessWithoutNullStreams
  readonly done: Promise<number | null>
  constructor(cmd: string, args: string[], env: Record<string, string> = {}) {
    this.p = spawn(cmd, args, {
      cwd: tmpdir(), windowsHide: true,
      env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', TEMP: root, TMP: root, USERPROFILE: home, HOME: home, APPDATA: join(home, 'AppData'), BOARDLAB_LIB: resolve('resources/grundbibliothek'), ...env }
    })
    this.done = new Promise(r => this.p.on('exit', c => r(c)))
    this.p.stderr.on('data', d => { this.err += d })
    this.p.stdout.setEncoding('utf8').on('data', (d: string) => {
      this.buf += d
      for (let i = this.buf.indexOf('\n'); i >= 0; i = this.buf.indexOf('\n')) {
        const l = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1)
        try { const m = JSON.parse(l) as Msg; if (m.jsonrpc !== '2.0') throw 0; if (m.method) { this.notes.push(m); if (m.id !== undefined) this.raw(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: this.answer(m) })) } else { this.wait.get(m.id!)?.(m); this.wait.delete(m.id!) } } catch { this.bad.push(l.slice(0, 120)) }
      }
    })
  }
  raw(line: string) { this.p.stdin.write(line + '\n') }
  ask(method: string, params?: object, ms = 100_000): Promise<Msg> {
    const id = ++this.n
    return new Promise((res, rej) => { const t = setTimeout(() => rej(new Error(`${method}: keine Antwort. ${this.err.slice(-600)}`)), ms); this.wait.set(id, m => { clearTimeout(t); res(m) }); this.raw(JSON.stringify({ jsonrpc: '2.0', id, method, params })) })
  }
  async hello(capabilities: object = {}) { const r = await this.ask('initialize', { protocolVersion: '2025-06-18', capabilities, clientInfo: { name: 'test', version: '1' } }); this.raw('{"jsonrpc":"2.0","method":"notifications/initialized"}'); return r.result! }
  async tool(name: string, args: object = {}): Promise<{ error: boolean; content: Content[]; text: string; json: any }> {
    const t = Date.now(), m = await this.ask('tools/call', { name, arguments: args, _meta: { progressToken: name } }), ms = Date.now() - t
    if (m.error) return { error: true, content: [], text: m.error.message, json: null }
    const content = m.result!.content as Content[], text = content.find(c => c.type === 'text')?.text ?? ''
    if (text.length > this.longest.size) this.longest = { name, size: text.length }
    if (ms > this.slowest.ms) this.slowest = { name, ms }
    let json: any = null; try { json = JSON.parse(text) } catch { /* Fehlertext */ }
    return { error: !!m.result!.isError, content, text, json }
  }
  async close() { this.p.stdin.end(); return Promise.race([this.done, new Promise<string>(r => setTimeout(() => { this.p.kill(); r('hängt') }, 8000))]) }
}
/** PNG prüfen: Größe aus dem Kopf und Zahl verschiedener Farben */
function png(b64: string) {
  const b = Buffer.from(b64, 'base64'); if (b.subarray(1, 4).toString() !== 'PNG') return { w: 0, h: 0, colors: 0, size: 0, has: () => false }
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20), idat: Buffer[] = []
  for (let i = 8; i < b.length;) { const n = b.readUInt32BE(i); if (b.toString('latin1', i + 4, i + 8) === 'IDAT') idat.push(b.subarray(i + 8, i + 8 + n)); i += 12 + n }
  const raw = inflateSync(Buffer.concat(idat)), s = w * 3, px = Buffer.alloc(s * h)
  for (let y = 0; y < h; y++) for (let i = 0; i < s; i++) px[y * s + i] = raw[y * (s + 1) + 1 + i] + (y ? px[(y - 1) * s + i] : 0)
  const set = new Set<number>(); for (let i = 0; i < px.length; i += 3) set.add(px.readUIntBE(i, 3))
  const has = (r: number, g: number, bl: number, tol = 24) => { let n = 0; for (let i = 0; i < px.length; i += 3) if (Math.abs(px[i] - r) < tol && Math.abs(px[i + 1] - g) < tol && Math.abs(px[i + 2] - bl) < tol) n++; return n > 200 }
  return { w, h, colors: set.size, size: b.length, has }
}

console.log('Reines Node, nur die gebündelte Datei')
const c = new Client(process.execPath, [bundle], { BOARDLAB_MCP_BEAT: '60' })
try {
  const hi = await c.hello() as { serverInfo: { name: string; version: string }; instructions: string }
  ok(hi.serverInfo.name === 'boardlab' && hi.serverInfo.version === '9.8.7', `initialize: ${hi.serverInfo.name} ${hi.serverInfo.version}`)
  ok(hi.instructions.length < 2000, `Anleitung kurz: ${hi.instructions.length} Zeichen`)
  type Tool = { name: string; description: string; inputSchema: { properties?: Record<string, unknown> }; annotations: { readOnlyHint?: boolean; destructiveHint?: boolean } }
  const tools = (await c.ask('tools/list')).result!.tools as Tool[], names = tools.map(t => t.name)
  ok(new Set(names).size === names.length && names.length >= 65, `${names.length} Werkzeuge, keins doppelt`)
  const long = tools.filter(t => t.description.length > 480 || t.description.length < 30)
  ok(!long.length, `Beschreibungen kurz (längste ${Math.max(...tools.map(t => t.description.length))} Zeichen)${long.length ? ': ' + long.map(t => t.name).join(', ') : ''}`)
  // Die Werkzeuge für den Wechsel mit EasyEDA kommen nur dazu, wo EasyEDA Pro installiert ist; sie haben ihre eigene Grenze
  const own = JSON.stringify(tools.filter(t => !t.name.startsWith('easyeda_'))).length, extra = JSON.stringify(tools).length - own
  ok(own < 46_800 && extra < 4000, `ganze Werkzeugliste ${own} Zeichen (höchstens 46 800), dazu EasyEDA ${extra} (höchstens 4 000)`)
  // readOnlyHint false ist nach dem MCP-Protokoll der Standard und steht darum nicht in der Liste
  ok(tools.find(t => t.name === 'view_board')?.annotations.readOnlyHint === true && ['export_fab', 'save_project'].every(n => { const a = tools.find(t => t.name === n)?.annotations; return !!a && a.readOnlyHint !== true && a.destructiveHint !== undefined }), 'nur lesende Werkzeuge sind so gekennzeichnet; Speichern und Export nicht')

  console.log('Platine öffnen und ansehen')
  const demo = await c.tool('open_project', { path: 'demo' })
  ok(!demo.error && demo.json.board.components > 20, `Beispielplatine neben dem Bündel gefunden: ${demo.json?.board?.components} Bauteile`)
  ok(!(await c.tool('project_summary')).error, 'project_summary')
  const drc = await c.tool('run_drc')
  ok(!drc.error && typeof drc.json.errors === 'number' && !!drc.json.fab, `run_drc: ${drc.json?.errors} Fehler, ${drc.json?.warnings} Hinweise`)
  ok((await c.tool('net_overview')).json.nets.length > 10, 'net_overview')
  const all = await c.tool('view_board'), img = png(all.content[0].data ?? '')
  ok(all.content[0].type === 'image' && all.content[0].mimeType === 'image/png' && img.w === 1400 && img.h > 400 && img.size < 750_000, `view_board: PNG ${img.w} × ${img.h}, ${(img.size / 1024).toFixed(0)} KB`)
  ok(img.has(200, 62, 57) && img.has(60, 105, 200) && all.json.colors['F.Cu'] === 'rot' && all.json.colors['B.Cu'] === 'blau', 'oberes Kupfer rot, unteres blau, Farben im Text erklärt')
  const net = await c.tool('view_board', { layer: 'top', nets: ['GND'], size: 600 }), ni = png(net.content[0].data ?? '')
  ok(ni.w === 600 && ni.has(235, 207, 40), 'eine Lage mit gelb hervorgehobenem Netz')
  const close = await c.tool('view_board', { around: 'U1', margin: 2, errors: true, mirror: true })
  ok(!close.error && close.json.shown_mm.width < 20 && close.json.mirrored === true && Array.isArray(close.json.drc_errors), `Ausschnitt um U1: ${close.json?.shown_mm?.width} × ${close.json?.shown_mm?.height} mm`)
  const bad = await c.tool('view_board', { layer: 'In7.Cu' })
  ok(bad.error && /gibt es nicht/.test(bad.text), 'unbekannte Lage: verständliche Meldung')
  ok((await c.tool('snapshot', { action: 'save' })).json.saved === 'vorher', 'snapshot save')

  console.log('Fehler bleiben Fehler des Werkzeugs')
  for (const [name, args, re] of [
    ['gibt_es_nicht', {}, /gibt_es_nicht/], ['run_drc', { limit: 'viele' }, /limit/], ['run_drc', { grenze: 3 }, /grenze/], ['list_components', { ref: 'XX99' }, /XX99/], ['open_project', { path: join(work, 'fehlt.kicad_pcb') }, /nicht gefunden/],
    ['hot_loop', { ref: 'R1' }, /kein erkannter Schaltregler/], ['sim_run', { nets: ['GIBTSNICHT'] }, /GIBTSNICHT/], ['connector_check', { ref: 'J1', other_path: 'demo.txt' }, /Dateiart/], ['calc_trace', { current: 1, temp_rise: 0 }, /temp_rise/]
  ] as [string, object, RegExp][]) { const r = await c.tool(name, args); ok(r.error && re.test(r.text), `${name} ${JSON.stringify(args).slice(0, 60)}: ${r.text.replace(/\s+/g, ' ').slice(0, 90)}`) }
  c.raw('das ist kein JSON'); c.raw(''); c.raw('{"jsonrpc":"2.0","method":"notifications/unbekannt"}')
  ok(!!(await c.ask('ping')).result, 'unlesbare Zeile und unbekannte Nachricht überstanden')
  // Zeile über der Grenze: Auch ihr Rest gehört noch dazu, selbst wenn er wie eine Nachricht aussieht
  let rest = false; (c as unknown as { wait: Map<number, () => void> }).wait.set(9001, () => { rest = true })
  await new Promise(r => c.p.stdin.write(Buffer.alloc(64e6 + 1, 0x20), r)); for (let i = 0; i < 300 && !/Zeile zu lang/.test(c.err); i++) await new Promise(r => setTimeout(r, 50))
  c.raw('{"jsonrpc":"2.0","id":9001,"method":"ping"}'); const next = await c.ask('ping')
  ok(/Zeile zu lang/.test(c.err) && !rest && !!next.result, 'überlange Zeile: ganz verworfen, die nächste gilt wieder')
  writeFileSync(join(work, 'kaputt.kicad_pcb'), '(kicad_pcb (version 2023'); writeFileSync(join(work, 'geheim.json'), '{"passwort": "streng-geheim-123"')
  const k = await c.tool('open_project', { path: join(work, 'kaputt.kicad_pcb') }), g = await c.tool('open_project', { path: 'geheim.json' })
  ok(k.error && /enthält keine Platine/.test(k.text), 'abgeschnittene Datei: Meldung statt leerer Platine')
  ok(g.error && !/streng|passwort/.test(g.text), `fremde JSON-Datei: Meldung verrät keinen Inhalt (${g.text.slice(0, 80)})`)
  ok((await c.tool('project_summary')).json.board.components > 20, 'das vorher offene Projekt ist noch da')

  console.log('Gleichzeitige Aufrufe')
  const both = await Promise.all([c.tool('set_net_current', { net: 'GND', current: 2 }), c.tool('add_test_point', { net: 'GND' }), c.tool('set_rules', { clearance: 0.2 }), c.tool('get_rules')])
  ok(both.every(r => !r.error) && both[3].json.rules.clearance === 0.2 && both[3].json.rules.netCurrent.GND === 2, 'laufen nacheinander, keine Änderung geht verloren')

  console.log('Neuer Entwurf')
  ok(!(await c.tool('new_project', { name: 'Leitungstest', width: 60, height: 40 })).error, 'new_project')
  const blocks = (await c.tool('list_blocks')).json, list = (Array.isArray(blocks) ? blocks : blocks.blocks) as { id: string }[]
  const id = list.find(b => /ldo|ams1117/i.test(b.id))?.id ?? list[0].id
  const pb = await c.tool('place_block', { id }); ok(!pb.error, `place_block ${id}`)
  const sy = await c.tool('sync_to_board'); ok(!sy.error && sy.json.placed.length >= 2, `sync_to_board: ${sy.json?.placed?.length} Bauteile`)
  const out = await c.tool('view_board', { size: 500 }); ok(!out.error && out.json.shown_mm.width > 60 && out.json.open_connections > 0, 'Bild zeigt auch Bauteile neben der Platine und offene Verbindungen')
  ok(!(await c.tool('auto_place')).error, 'auto_place')
  const ra = await c.tool('route_all'); ok(!ra.error && ra.json.open_after === 0, `route_all: ${ra.json?.open_before} → ${ra.json?.open_after} offen in ${ra.json?.seconds} s`)
  const sc = await c.tool('score_design'); ok(!sc.error && (sc.json.score > 0 || sc.json.score === null && /nicht bewertbar/.test(sc.json.score_note) && sc.json.grade !== 'bestellfertig'), `score_design: ${sc.json?.score ?? 'nicht bewertbar'} (${sc.json?.grade}) – nie 0 für „nicht gemessen"`)
  const cr = await c.tool('critique_board'); ok(!cr.error && Array.isArray(cr.json.items), `critique_board: ${cr.json?.items?.length} Punkte`)
  const rel = await c.tool('release_check'); ok(!rel.error && rel.json.verdict === sc.json.grade && rel.json.not_checked.length > 0 && rel.json.user_must_confirm.length > 0, `release_check: ${rel.json?.verdict}, dasselbe Urteil wie score_design`)
  const sv = await c.tool('save_project')
  ok(!sv.error && sv.json.saved === join(work, 'Leitungstest.boardlab') && existsSync(sv.json.saved), 'save_project ohne Pfad: Dokumente/BoardLab/<Name>.boardlab')
  const ex = await c.tool('export_fab'); ok(!ex.error && existsSync(ex.json.zip), `export_fab: ${ex.json?.files} Dateien`)
  const re = await c.tool('open_project', { path: 'Leitungstest.boardlab' }); ok(!re.error && re.json.name === 'Leitungstest', 'relativer Name wird im BoardLab-Ordner gefunden')

  console.log('Ganzer Entwurf aus einem Satz')
  const plan = await c.tool('plan_design', { text: 'ESP32-C3 mit I2C und einer LED, Versorgung über USB-C' }); ok(!plan.error, 'plan_design')
  const bd = await c.tool('build_design', { answers: Object.fromEntries((plan.json.open_questions ?? []).map((q: { field: string; options: string[] }) => [q.field, q.options[0]])), approval: 'confirmed' })
  ok(!bd.error || /blocking|Frage/.test(bd.text), `build_design: ${bd.error ? bd.text.slice(0, 80) : 'gebaut'}`)

  // pdf.js braucht seinen Rechenteil – im Bündel gibt es keine zweite Datei
  console.log('Datenblatt im Bündel')
  writeFileSync(join(work, 'TEST1234.pdf'), smallPdf('TEST1234 Datasheet  Absolute Maximum Ratings  VIN 6 V'))
  const ds = await c.tool('datasheet_import', { path: 'TEST1234.pdf', mpn: 'TEST1234' })
  ok(!ds.error && ds.json.pages === 1, `datasheet_import: ${ds.error ? ds.text.slice(0, 200) : ds.json.pages + ' Seite'}`)
  const fd = await c.tool('datasheet_search', { query: 'Maximum' }); ok(!fd.error && fd.json.hits.length === 1, 'datasheet_search findet den Text')

  ok(c.bad.length === 0, `stdout enthält nur JSON-RPC${c.bad.length ? ': ' + c.bad[0] : ''}`)
  ok(c.longest.size <= MAX_CHARS * 1.2, `längste Antwort: ${c.longest.name} mit ${c.longest.size} Zeichen`)
  ok(c.slowest.ms < 60_000, `langsamster Aufruf: ${c.slowest.name} mit ${(c.slowest.ms / 1000).toFixed(1)} s`)
  const pr = c.notes.filter(n => n.method === 'notifications/progress' && n.params?.progressToken === 'build_design').map(n => n.params as { progress: number; message: string })
  ok(pr.length > 1 && pr.every((p, i) => !i || p.progress > pr[i - 1].progress) && /rechnet seit/.test(pr[0].message), `lange Rechnung meldet Fortschritt, während sie läuft (${pr.length} Meldungen)`)
  ok(await c.close() === 0, 'Server endet, sobald Claude die Leitung schließt')
} catch (e) { ok(false, (e as Error).stack ?? String(e)); c.p.kill() }

console.log('Rückfragen als Formular (Elicitation) und Vorlagen')
{
  const names = async (x: Client) => ((await x.ask('tools/list')).result!.tools as { name: string }[]).map(t => t.name)
  const plain = new Client(process.execPath, [bundle])
  try {
    await plain.hello()
    ok(!(await names(plain)).includes('ask_user'), 'Programm ohne Formulare: ask_user ist nicht angemeldet')
    const texts: string[] = []
    for (const [n, a] of [['plan_design', { text: 'Steuerung für mein Garagentor' }], ['build_design', {}], ['design_status', {}], ['list_capabilities', {}], ['suggest_design', { text: 'Steuerung für mein Garagentor' }]] as [string, object][]) texts.push((await plain.tool(n, a)).text)
    ok(texts.every(t => t && !/ask_user|critique_board|release_check/.test(t)) && /im Chat/.test(texts[0]), 'keine Antwort nennt ein nicht angemeldetes Werkzeug, gefragt wird im Chat')
    const pr = (await plain.ask('prompts/list')).result!.prompts as { name: string }[]
    ok(['neue_platine', 'platine_pruefen', 'fertigungsfreigabe'].every(n => pr.some(p => p.name === n)), `Vorlagen: ${pr.map(p => p.name).join(', ')}`)
    const known = new Set(await names(plain)), used = new Set<string>()
    for (const p of pr) { const r = await plain.ask('prompts/get', { name: p.name, arguments: p.name === 'neue_platine' ? { wunsch: 'Garagentor' } : {} }); for (const m of JSON.stringify(r.result).match(/\b[a-z]+_[a-z_]+\b/g) ?? []) used.add(m) }
    ok([...used].filter(n => !known.has(n) && !/^(?:neue_platine|platine_pruefen)$/.test(n)).length === 0, `Vorlagen nennen nur angemeldete Werkzeuge (${[...used].join(', ')})`)
    await plain.close()
  } catch (e) { ok(false, (e as Error).message); plain.p.kill() }
  const f = new Client(process.execPath, [bundle])
  try {
    await f.hello({ elicitation: { form: {} } })
    ok((await names(f)).includes('ask_user'), 'Programm mit Formularen: ask_user ist da')
    const forms: { message: string; requestedSchema: { properties: Record<string, { enum?: string[]; default?: string }> } }[] = []
    let act: 'accept' | 'decline' = 'decline'
    f.answer = m => { const p = m.params as unknown as typeof forms[number]; forms.push(p); return act === 'decline' ? { action: 'decline' } : { action: 'accept', content: Object.fromEntries(Object.entries(p.requestedSchema.properties).filter(([, v]) => v.enum).map(([k, v]) => [k, v.default ?? v.enum![0]])) } }
    const text = 'Steuerung für mein Garagentor'
    const p1 = await f.tool('plan_design', { text }); ok(/ask_user/.test(p1.json.next), 'plan_design verweist auf das Formular')
    const no = await f.tool('ask_user'); ok(/keine Zustimmung/.test(no.text) && (await f.tool('build_design')).error, 'abgelehnt: keine Zustimmung, nichts gebaut')
    act = 'accept'
    await f.tool('ask_user'); ok(forms.at(-1)!.requestedSchema.properties['relais.aufgabe']?.default !== undefined, 'alle Fragen in einem Formular, mit Vorschlag vorbelegt')
    const p2 = await f.tool('plan_design', { text }); ok(!p2.json.open_questions.length && !p2.json.ready, 'Antworten übernommen, Freigabe steht aus')
    const yes = await f.tool('ask_user'); ok(/freigegeben/.test(yes.text) && /So würde gebaut/.test(forms.at(-1)!.message), 'Annahmen im Formular freigegeben')
    const b = await f.tool('build_design', { route: false }); ok(!b.error && b.json.parts > 5, `danach gebaut (${b.json?.parts} Bauteile)`)
    ok(f.bad.length === 0 && await f.close() === 0, 'nur JSON-RPC, sauber beendet')
  } catch (e) { ok(false, (e as Error).message); f.p.kill() }
}

console.log('Absturz des Werkzeugs')
{ // sehr große Platine bei wenig Speicher: Der Arbeits-Thread stirbt, der Server antwortet weiter
  const seg = Array.from({ length: 220_000 }, (_, i) => `(segment (start ${i % 400} ${i % 300}) (end ${i % 400 + 1} ${i % 300}) (width 0.2) (layer "F.Cu") (net 0))`).join('\n')
  writeFileSync(join(work, 'riesig.kicad_pcb'), `(kicad_pcb (version 20221018) (layers (0 "F.Cu" signal) (31 "B.Cu" signal)) (net 0 "") ${seg})`)
  // Unter hoher Last beendet V8 bei so wenig Speicher manchmal den ganzen Prozess statt nur den Thread (die Speicherbereinigung
  // kommt nicht nach) – das lässt sich nicht abfangen. Geprüft wird der abfangbare Fall, dafür gibt es drei Versuche.
  for (let go = 1; go <= 3; go++) {
  const x = new Client(process.execPath, ['--max-old-space-size=60', bundle])
  try {
    await x.hello(); const r = await x.tool('open_project', { path: 'riesig.kicad_pcb' })
    ok(r.error && /open_project ist abgebrochen \(der Speicher reicht nicht\)/.test(r.text), `Meldung statt Verbindungsende: ${r.text.slice(0, 90)}`)
    ok(!(await x.tool('open_project', { path: 'demo' })).error && x.bad.length === 0, 'danach geht es mit einer anderen Platine weiter'); await x.close(); break
  } catch (e) { x.p.kill(); if (go < 3) console.log('  –   ganzer Prozess beendet, neuer Versuch'); else ok(false, (e as Error).message) }
  }
}

const electron = join('node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron')
if (existsSync(electron)) {
  console.log('Laufzeit von Electron (ELECTRON_RUN_AS_NODE), Ordner als Startargument')
  const e = new Client(resolve(electron), [bundle, join(root, 'Freigabe ß')], { ELECTRON_RUN_AS_NODE: '1' })
  try {
    await e.hello(); ok(((await e.ask('tools/list')).result!.tools as unknown[]).length >= 65, 'Werkzeugliste')
    ok(!(await e.tool('open_project', { path: 'demo' })).error && !(await e.tool('run_drc')).error && (await e.tool('view_board')).content[0].type === 'image', 'öffnen, prüfen, ansehen')
    const s = await e.tool('save_project'); ok(!s.error && s.json.saved.startsWith(join(root, 'Freigabe ß')), 'gespeichert im Ordner aus dem Startargument')
    ok(e.bad.length === 0 && await e.close() === 0, 'nur JSON-RPC, sauber beendet')
  } catch (x) { ok(false, (x as Error).message); e.p.kill() }
} else console.log('  (Electron nicht vorhanden – übersprungen)')

/** kleinstes PDF mit einer Textzeile */
function smallPdf(text: string): string {
  const s = `BT /F1 12 Tf 40 700 Td (${text}) Tj ET`, objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', `<</Length ${s.length}>>stream\n${s}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
  let out = '%PDF-1.4\n'; const at: number[] = []
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj${o}endobj\n` })
  const x = out.length
  return out + `xref\n0 6\n0000000000 65535 f \n${at.map(a => String(a).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`
}
try { rmSync(root, { recursive: true, force: true }) } catch { /* Datei noch offen */ }
console.log(failed ? `\n${failed} Fehler` : '\nMCP-Server auf der Leitung: alles in Ordnung'); process.exit(failed ? 1 : 0)
