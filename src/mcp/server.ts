// BoardLab als MCP-Server (stdio): Claude kann Projekte öffnen, ansehen, prüfen, entwerfen und Fertigungsdaten erzeugen.
// Start:  node server.mjs [freigegebener Ordner …]     im Projekt:  npx tsx src/mcp/server.ts
//   BOARDLAB_MCP_DIRS    weitere freigegebene Ordner, mit ; getrennt (ohne Angabe: Dokumente/BoardLab)
//   BOARDLAB_RESOURCES   Ordner mit grundbibliothek/ und demo.kicad_pcb (sonst neben der Datei gesucht)
//   BOARDLAB_LIB         volle KiCad-Bauteilbibliothek
//   BOARDLAB_LIVE_FILE   Anmeldung am BoardLab-Fenster zum Zusehen (src/net/liveView.ts); „aus" schaltet es ab
//   BOARDLAB_MCP_BEAT    Abstand der Fortschrittsmeldungen in ms (Standard 2500, für Tests)
// Gerechnet wird in einem Arbeits-Thread: Der Haupt-Thread bleibt frei, meldet bei langen Rechnungen den Fortschritt,
// beantwortet „ping" und übersteht einen Absturz des Werkzeugs (voller Speicher) mit einer Fehlermeldung statt mit dem Ende.
// In der laufenden App gibt es dieselben Werkzeuge „live" am offenen Projekt (src/main/assistant.ts).
import { wire } from './quiet'
import { StringDecoder } from 'node:string_decoder'
import { fileURLToPath } from 'node:url'
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js'
import { Files, rootsFrom } from './files'
import { appVersion } from './resources'
import { onPdf, Session } from './session'
import { INSTRUCTIONS, registerTools } from './tools'
import { formAsk } from './askForm'
import { registerPrompts } from './prompts'
import { saveProject } from '../core/edit/project'
import type { Board } from '../core/model'
import { liveFile, LiveSender, type LiveFrame } from '../net/liveView'

type Msg = { id?: string | number; method?: string; params?: { name?: string; clientInfo?: { name?: string }; _meta?: { progressToken?: string | number } }; result?: unknown; error?: unknown }
type FromWorker = { t: 'ready' } | { t: 'msg'; m: Msg } | { t: 'step'; text: string } | { t: 'board'; f: LiveFrame } | { t: 'saved'; file: string }
type ToWorker = Msg | { t: 'show' }

/** Server über einer beliebigen Leitung: gibt die Funktion zurück, die ankommende Nachrichten annimmt */
async function serve(roots: string[], post: (m: FromWorker) => void, watched: Int32Array): Promise<(m: ToWorker) => void> {
  // Meldungen zu falschen Angaben auf Deutsch
  z.config(z.locales.de())
  // pdf.js lädt sonst eine zweite Datei nach, die es neben der gebündelten Datei nicht gibt
  onPdf(() => import('pdfjs-dist/legacy/build/pdf.worker.mjs' as string).catch(() => undefined))
  const server = new McpServer({ name: 'boardlab', title: 'BoardLab', version: appVersion() }, { instructions: INSTRUCTIONS(false) })
  const session = new Session()
  session.files = new Files(roots, true)
  session.step = text => post({ t: 'step', text })
  // Zusehen im BoardLab-Fenster: Während eines Werkzeugs höchstens alle 300 ms ein Stand (große Platinen seltener, damit das
  // Mitschicken die Rechnung nicht bremst), nach jedem Werkzeug immer der letzte. Ohne Zuschauer kostet es nichts.
  let shown: Board | null = null, due = 0
  const show = (b: Board | null, now: boolean) => {
    if (!b || b === shown || !Atomics.load(watched, 0)) return
    const t = Date.now()
    if (!now && t < due) return
    try { post({ t: 'board', f: { doc: session.docs, name: b.name, parts: b.footprints.length, text: saveProject(b) } }); shown = b } catch (e) { console.error('[BoardLab] Live-Ansicht:', e) }
    due = Date.now() + Math.max(300, 8 * (Date.now() - t))
  }
  session.onBoard = b => show(b, false)
  registerTools(server, session, { form: formAsk(server) })
  registerPrompts(server, session)
  const transport: Transport = { start: async () => undefined, close: async () => undefined, send: async m => {
    if (!('method' in m)) { show(session.board, true); post({ t: 'saved', file: session.board && session.savedBoard === session.board ? session.file : '' }) }
    post({ t: 'msg', m: m as Msg })
  } }
  await server.connect(transport)
  return m => { if ('t' in m) { shown = null; show(session.board, true) } else transport.onmessage?.(m as JSONRPCMessage) }
}

function main() {
  const roots = rootsFrom(process.argv.slice(2))
  /** laufende Werkzeugaufrufe */
  const open = new Map<string | number, { name: string; token?: string | number; t0: number; n: number }>()
  const out = (m: object) => wire(JSON.stringify({ jsonrpc: '2.0', ...m }))
  const RESTART = 'boardlab-neustart'
  let hello: Msg | null = null, step = '', deaths: number[] = [], ended = false
  let send: (m: ToWorker) => void = () => undefined
  /** 1, solange ein Fenster zusieht – gemeinsamer Speicher, damit es auch mitten in einer langen Rechnung ankommt */
  const watched = new Int32Array(new SharedArrayBuffer(4))
  const live = new LiveSender(liveFile(), on => { Atomics.store(watched, 0, on ? 1 : 0); if (on) send({ t: 'show' }) })
  let runs = 0

  const receive = (m: FromWorker) => {
    if (m.t === 'step') { step = m.text; live.tell({ step }); return }
    if (m.t === 'board') { live.board({ ...m.f, doc: runs * 1e6 + m.f.doc }); return }
    if (m.t === 'saved') { live.tell({ saved: m.file }); return }
    if (m.t !== 'msg' || m.m.id === RESTART) return
    if (m.m.id !== undefined && !m.m.method && open.delete(m.m.id)) { step = ''; live.tell({ step, running: open.size > 0 }) }
    wire(JSON.stringify(m.m))
    if (ended && !open.size) process.exit(0)
  }
  const start = (again: boolean) => {
    const wait: ToWorker[] = []
    runs++
    let ready = false, over = false
    send = m => { wait.push(m) }
    const go = (f: (m: ToWorker) => void) => { send = f; if (again && hello) { f({ ...hello, id: RESTART }); f({ jsonrpc: '2.0', method: 'notifications/initialized' } as Msg) } for (const m of wait.splice(0)) f(m) }
    /** ohne Arbeits-Thread: im Haupt-Thread, dann ohne Fortschrittsmeldung */
    const here = (why: string) => { over = true; console.error('[BoardLab] kein Arbeits-Thread: ' + why); void serve(roots, receive, watched).then(go, e => { console.error(e); process.exit(1) }) }
    let w: Worker
    // Bündel als CommonJS kennt import.meta.url nicht – dann gilt die gestartete Datei
    let file = process.argv[1]; try { if (import.meta.url) file = fileURLToPath(import.meta.url) } catch { /* CommonJS */ }
    try { w = new Worker(file, { workerData: { boardlabMcp: { roots, watched } }, stdout: true, name: 'boardlab-mcp' }) } catch (e) { here((e as Error).message); return }
    w.stdout.on('data', d => process.stderr.write(d))
    w.on('message', (m: FromWorker) => { if (m.t === 'ready') { ready = true; go(x => w.postMessage(x)) } else receive(m) })
    let why = ''
    w.on('error', e => { why = (e as NodeJS.ErrnoException).code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'der Speicher reicht nicht' : (e as Error).message; console.error('[BoardLab] Arbeits-Thread:', e) })
    w.on('exit', code => {
      if (over || ended) return
      over = true
      if (!ready) { here(why || 'Ende mit Code ' + code); return }
      for (const [id, c] of open) out({ id, result: { isError: true, content: [{ type: 'text', text: `${c.name} ist abgebrochen (${why || 'Code ' + code}). BoardLab wurde neu gestartet: Das Projekt muss mit open_project neu geöffnet werden, nicht gespeicherte Änderungen sind verloren.` }] } })
      open.clear(); live.tell({ running: false, step: '' })
      deaths = [...deaths.filter(t => Date.now() - t < 60_000), Date.now()]
      if (deaths.length > 3) { console.error('[BoardLab] zu viele Abstürze, Server beendet'); process.exit(1) }
      start(true)
    })
  }
  start(false)
  setInterval(() => { if (hello) live.look() }, 2000).unref()

  // Lebenszeichen bei langen Rechnungen – nur, wenn der Aufrufer es wünscht (progressToken)
  const beat = Math.max(20, Number(process.env.BOARDLAB_MCP_BEAT) || 2500)
  setInterval(() => {
    const now = Date.now()
    for (const c of open.values()) if (c.token !== undefined && now - c.t0 > beat * 0.8) out({ method: 'notifications/progress', params: { progressToken: c.token, progress: ++c.n, message: `${c.name} rechnet seit ${Math.round((now - c.t0) / 1000)} s${step ? ' – ' + step : ''}` } })
  }, beat).unref()

  const take = (line: string) => {
    if (!line.trim()) return
    let j: unknown
    try { j = JSON.parse(line) } catch { console.error('[BoardLab] unlesbare Zeile übergangen (' + line.length + ' Zeichen)'); return }
    for (const m of (Array.isArray(j) ? j : [j]) as Msg[]) {
      if (!m || typeof m !== 'object') continue
      if (m.method === 'ping' && m.id !== undefined) { out({ id: m.id, result: {} }); continue }
      if (m.method === 'initialize') { hello = m; live.who = String(m.params?.clientInfo?.name ?? ''); live.look() }
      // abgebrochene Aufrufe beantwortet der Server nicht mehr – auch kein Fortschritt mehr
      if (m.method === 'notifications/cancelled') { open.delete((m.params as { requestId?: string | number } | undefined)?.requestId ?? ''); live.tell({ running: open.size > 0, step: '' }) }
      if (m.method === 'tools/call' && m.id !== undefined) open.set(m.id, { name: String(m.params?.name ?? 'Werkzeug'), token: m.params?._meta?.progressToken, t0: Date.now(), n: 0 })
      if (m.method === 'tools/call') { live.look(); live.tell({ tool: String(m.params?.name ?? ''), running: true }) }
      send(m)
    }
  }
  const dec = new StringDecoder('utf8')
  let buf = ''
  process.stdin.on('data', (d: Buffer) => {
    buf += dec.write(d)
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) { const l = buf.slice(0, i); buf = buf.slice(i + 1); take(l) }
    if (buf.length > 64e6) { console.error('[BoardLab] Zeile zu lang, verworfen'); buf = '' }
  })
  // Claude beendet die Verbindung: laufende Aufrufe (Speichern) noch höchstens 5 s zu Ende führen, dann schließen
  const stop = () => { if (ended) return; ended = true; if (!open.size) process.exit(0); setTimeout(() => process.exit(0), 5000) }
  process.stdin.on('end', stop); process.stdin.on('close', stop); process.stdout.on('error', () => process.exit(0))
  process.on('uncaughtException', e => console.error('[BoardLab]', e)); process.on('unhandledRejection', e => console.error('[BoardLab]', e))
  console.error(`[BoardLab] MCP-Server ${appVersion()} bereit, Ordner: ${roots.join('; ')}`)
}

const job = (workerData as { boardlabMcp?: { roots: string[]; watched: Int32Array } } | null)?.boardlabMcp
if (!isMainThread && parentPort && job) {
  const port = parentPort, early: ToWorker[] = []
  let take = (m: ToWorker) => { early.push(m) }
  port.on('message', (m: ToWorker) => take(m))
  process.on('unhandledRejection', e => console.error('[BoardLab]', e))
  void serve(job.roots, m => port.postMessage(m), job.watched).then(f => { take = f; for (const m of early.splice(0)) f(m); port.postMessage({ t: 'ready' }) }, e => { console.error('[BoardLab] Start gescheitert:', e); process.exit(1) })
} else main()
