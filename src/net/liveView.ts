// Live zusehen: Der MCP-Server, den Claude startet (src/mcp/server.ts), arbeitet an einer eigenen Kopie. Läuft daneben das
// BoardLab-Fenster, schickt er ihm jeden neuen Stand – nur zum Ansehen, das Fenster ändert daran nichts.
// Weg: Das Fenster lauscht auf einer Leitung mit zufälligem Namen (Windows: Named Pipe, sonst Unix-Socket; nichts im Netz) und
// legt Name und Schlüssel in %APPDATA%\BoardLab\live.json ab. Wer die Datei lesen darf, ist derselbe Benutzer.
// Je Zeile eine JSON-Nachricht. Nur für Node/Electron, ohne Electron-Teile, damit es sich testen lässt (tests/liveView.ts).
import { randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect, createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { sameSecret } from './incoming'
import { defaultSettingsFile } from './settings'

/** BOARDLAB_LIVE_FILE: anderer Ort für Tests; leer oder „aus" = abgeschaltet */
export const liveFile = (env: NodeJS.ProcessEnv = process.env) => { const f = env.BOARDLAB_LIVE_FILE; return f === undefined ? join(dirname(defaultSettingsFile()), 'live.json') : f === 'aus' ? '' : f }

/** Ein Stand der Platine: text = Projektdatei (saveProject), doc zählt hoch, wenn ein anderes Projekt geöffnet oder begonnen wurde */
export interface LiveFrame { doc: number; name: string; parts: number; text: string }
/** Was gerade läuft; saved = Datei, in der genau der letzte Stand steht ('' = nicht gespeichert) */
export interface LiveState { tool: string; running: boolean; step: string; saved: string }
export interface LiveMeta extends LiveState { id: number; who: string; doc: number; name: string; parts: number; /** letzte Regung (ms seit 1970) */ at: number }
type Wire = { t: 'hello'; key: string; who: string } | ({ t: 'board' } & LiveFrame) | ({ t: 'state' } & LiveState)

const MAX_LINE = 100e6, MAX_CLIENTS = 24, HELLO_MS = 5000
const str = (v: unknown, n: number) => typeof v === 'string' ? v.slice(0, n) : ''
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : 0

/** Zeilen aus einer Leitung; limit() = längste erlaubte Zeile. Bei Überlänge wird die Leitung getrennt. */
function lines(s: Socket, limit: () => number, on: (line: string) => void) {
  const dec = new StringDecoder('utf8')
  let parts: string[] = [], size = 0
  s.on('data', (d: Buffer) => {
    let rest = dec.write(d)
    for (let i = rest.indexOf('\n'); i >= 0 && !s.destroyed; i = rest.indexOf('\n')) { parts.push(rest.slice(0, i)); rest = rest.slice(i + 1); const l = parts.join(''); parts = []; size = 0; if (l.length > limit()) { s.destroy(); return } on(l) }
    if (rest) { parts.push(rest); size += rest.length }
    if (size > limit()) s.destroy()
  })
}

// ---------- Fenster ----------
export interface LiveReceiver { list(): LiveMeta[]; /** letzter Stand einer Sitzung */ frame(id: number): LiveFrame | null; close(): void }
/** Lauschen. changed(id, was) nach jeder Nachricht: 'board' = neuer Stand liegt bereit, 'state' = Anzeige, 'gone' = Sitzung beendet */
export async function startLiveReceiver(file: string, changed: (id: number, what: 'board' | 'state' | 'gone') => void): Promise<LiveReceiver> {
  const rnd = randomBytes(12).toString('hex'), key = randomBytes(24).toString('hex')
  const pipe = process.platform === 'win32' ? '\\\\.\\pipe\\boardlab-' + rnd : join(tmpdir(), `boardlab-${rnd}.sock`)
  const all = new Map<number, { meta: LiveMeta; frame: LiveFrame | null }>(), socks = new Set<Socket>()
  let seq = 0
  const server = createServer(s => {
    if (socks.size >= MAX_CLIENTS) { s.destroy(); return }
    socks.add(s)
    let id = 0
    const late = setTimeout(() => s.destroy(), HELLO_MS)
    s.on('error', () => undefined)
    s.on('close', () => { clearTimeout(late); socks.delete(s); if (id && all.delete(id)) changed(id, 'gone') })
    lines(s, () => id ? MAX_LINE : 4096, line => {
      let m: Partial<Wire> & Record<string, unknown>
      try { m = JSON.parse(line) } catch { s.destroy(); return }
      if (!m || typeof m !== 'object') { s.destroy(); return }
      if (!id) {
        if (m.t !== 'hello' || !sameSecret(str(m.key, 200), key)) { s.destroy(); return }
        clearTimeout(late); id = ++seq
        all.set(id, { meta: { id, who: str(m.who, 60), doc: 0, name: '', parts: 0, at: Date.now(), tool: '', running: false, step: '', saved: '' }, frame: null })
        s.write('ok\n')
        return
      }
      const e = all.get(id)!
      e.meta.at = Date.now()
      if (m.t === 'board' && typeof m.text === 'string') {
        e.frame = { doc: num(m.doc), name: str(m.name, 200), parts: num(m.parts), text: m.text }
        Object.assign(e.meta, { doc: e.frame.doc, name: e.frame.name, parts: e.frame.parts })
        changed(id, 'board')
      } else if (m.t === 'state') { Object.assign(e.meta, { tool: str(m.tool, 60), running: m.running === true, step: str(m.step, 200), saved: str(m.saved, 1000) }); changed(id, 'state') }
    })
  })
  await new Promise<void>((res, rej) => { server.once('error', rej); server.listen(pipe, () => { server.off('error', rej); server.on('error', e => console.error('Live-Ansicht:', e)); res() }) })
  if (process.platform !== 'win32') chmodSync(pipe, 0o600)
  const mine = JSON.stringify({ pipe, key })
  mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, mine, { mode: 0o600 })
  return {
    list: () => [...all.values()].map(e => ({ ...e.meta })),
    frame: id => all.get(id)?.frame ?? null,
    close: () => {
      // ein zweites BoardLab kann die Datei inzwischen übernommen haben – die gehört dann ihm
      try { if (readFileSync(file, 'utf8') === mine) rmSync(file, { force: true }) } catch { /* schon weg */ }
      server.close(); for (const s of socks) s.destroy()
    }
  }
}

// ---------- MCP-Server ----------
/**
 * Verbindung zum Fenster, sobald eines da ist. Fehler sind nie ein Grund, ein Werkzeug scheitern zu lassen: Ohne Fenster
 * geht einfach nichts hinaus. online(true/false) meldet, ob jemand zusieht.
 */
export class LiveSender {
  private s: Socket | null = null
  private ready = false
  private busy = false
  private next: LiveFrame | null = null
  private state: LiveState = { tool: '', running: false, step: '', saved: '' }
  private last = ''
  who = ''
  constructor(private readonly file: string, private readonly online: (on: boolean) => void) {}
  /** Nach einem Fenster sehen (billig: eine kleine Datei lesen) */
  look() {
    if (this.s || !this.file) return
    let to: { pipe?: unknown; key?: unknown }
    try { to = JSON.parse(readFileSync(this.file, 'utf8')) } catch { return }
    // nur eine Leitung von BoardLab auf diesem Rechner, nie eine Adresse im Netz
    if (typeof to?.pipe !== 'string' || typeof to.key !== 'string' || !/^(\\\\\.\\pipe\\boardlab-[0-9a-f]{24}|\/.*\/boardlab-[0-9a-f]{24}\.sock)$/.test(to.pipe)) return
    const s = this.s = connect(to.pipe)
    s.unref()
    s.on('error', () => undefined)
    s.on('close', () => { if (this.s !== s) return; this.s = null; this.busy = false; this.next = null; this.last = ''; if (this.ready) { this.ready = false; this.online(false) } })
    s.on('drain', () => { this.busy = false; const f = this.next; this.next = null; if (f) this.board(f) })
    s.once('connect', () => { s.write(JSON.stringify({ t: 'hello', key: to.key, who: this.who } satisfies Wire | object) + '\n') })
    s.once('data', () => { this.ready = true; this.send(); this.online(true) })
  }
  /** Neuer Stand; kommt das Fenster nicht nach, gilt nur der jüngste */
  board(f: LiveFrame) {
    if (!this.ready || !this.s) return
    if (this.busy) { this.next = f; return }
    this.busy = !this.s.write(JSON.stringify({ t: 'board', ...f } satisfies Wire) + '\n')
  }
  tell(p: Partial<LiveState>) { this.state = { ...this.state, ...p }; this.send() }
  private send() {
    if (!this.ready || !this.s) return
    const l = JSON.stringify({ t: 'state', ...this.state } satisfies Wire)
    if (l !== this.last) { this.last = l; this.s.write(l + '\n') }
  }
  close() { this.s?.destroy() }
}
