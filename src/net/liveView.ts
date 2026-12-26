// Live zusehen: Der MCP-Server, den Claude startet (src/mcp/server.ts), arbeitet an einer eigenen Kopie. Läuft daneben ein
// BoardLab-Fenster, schickt er ihm jeden neuen Stand. Zurück gehen nur Hinweise, Pause und Anhalten – Änderungen an der Platine nie.
// Weg: Jedes Fenster lauscht auf einer Leitung mit zufälligem Namen (Windows: Named Pipe, sonst Unix-Socket; nichts im Netz) und legt
// Name und Schlüssel in %USERPROFILE%\.boardlab\live\live-<Zufall>.json ab. Wer die Datei lesen darf, ist derselbe Benutzer. Je Fenster
// eine Datei: So stört ein zweites Fenster das erste nicht, und der Server verbindet sich mit allen.
// Je Zeile eine JSON-Nachricht. Nur für Node/Electron, ohne Electron-Teile, damit es sich testen lässt (tests/liveView.ts).
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { connect, createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { alive, homeDir } from './heim'
import { sameSecret } from './incoming'

/** Stamm der Anmeldedateien. BOARDLAB_LIVE_FILE: anderer Ort für Tests; leer oder „aus" = abgeschaltet */
export const liveFile = (env: NodeJS.ProcessEnv = process.env) => { const f = env.BOARDLAB_LIVE_FILE; return f === undefined ? join(homeDir(env), 'live', 'live.json') : f === 'aus' ? '' : f }
/** Anmeldungen aller Fenster zu diesem Stamm */
export function liveFiles(file: string): string[] {
  const stem = basename(file).replace(/\.json$/i, '')
  try { return readdirSync(dirname(file)).filter(n => n.startsWith(stem + '-') && /^-[0-9a-f]{24}\.json$/.test(n.slice(stem.length))).map(n => join(dirname(file), n)) } catch { return [] }
}

/** Ein Stand der Platine: text = Projektdatei (saveProject), doc zählt hoch, wenn ein anderes Projekt geöffnet oder begonnen wurde */
export interface LiveFrame { doc: number; name: string; parts: number; text: string }
/** Was gerade läuft; saved = Datei, in der genau der letzte Stand steht ('' = nicht gespeichert); hold = vom Nutzer pausiert oder angehalten */
export interface LiveState { tool: string; running: boolean; step: string; saved: string; hold: '' | 'pause' | 'stop'; /** Stufe des Entwurfs 1 bis 10 (mcp/stages.ts), 0 = unbekannt */ stage: number; /** der letzte Stand ist zu groß zum Mitschicken */ big: boolean }
export interface LiveMeta extends LiveState {
  id: number; who: string; doc: number; name: string; parts: number; /** letzte Regung (ms seit 1970) */ at: number
  /** Verbindung ohne Abschied abgerissen (Update, Absturz): seit wann; 0 = verbunden */
  away: number
  /** Hinweise aus diesem Fenster, die Claude noch nicht abgeholt hat */
  waiting: number
}
/** Hinweis des Nutzers an Claude, mit dem, was er gerade ausgewählt hat */
export interface LiveNote { id: string; text: string; refs?: string[]; nets?: string[]; at?: { x: number; y: number } }
/** Was vom Fenster zum Server geht */
export type LiveOrder = { t: 'note'; note: LiveNote } | { t: 'hold'; on: '' | 'pause' | 'stop' }
type Wire = { t: 'hello'; key: string; who: string; sid: string } | ({ t: 'board' } & LiveFrame) | ({ t: 'state' } & LiveState) | { t: 'got'; ids: string[] } | { t: 'bye' }

const MAX_LINE = 100e6, MAX_CLIENTS = 24, HELLO_MS = 5000, AWAY_MS = 90_000, NOTE_MAX = 2000, NOTES_MAX = 50
const str = (v: unknown, n: number) => typeof v === 'string' ? v.slice(0, n) : ''
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : 0
const hold = (v: unknown): LiveState['hold'] => v === 'pause' || v === 'stop' ? v : ''
const texts = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x).slice(0, 40).map(x => x.slice(0, 80)) : []
/** Hinweis prüfen und kürzen; null = leer */
export function cleanNote(v: unknown): LiveNote | null {
  const n = v as Partial<LiveNote> | null, text = str(n?.text, NOTE_MAX).trim(), id = str(n?.id, 40)
  if (!text || !id) return null
  const refs = texts(n!.refs), nets = texts(n!.nets), at = n!.at
  return { id, text, ...(refs.length ? { refs } : {}), ...(nets.length ? { nets } : {}), ...(at && Number.isFinite(at.x) && Number.isFinite(at.y) ? { at: { x: at.x, y: at.y } } : {}) }
}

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
export interface LiveReceiver {
  list(): LiveMeta[]
  /** letzter Stand einer Sitzung */
  frame(id: number): LiveFrame | null
  /** Hinweis, Pause oder Anhalten an eine Sitzung; false = sie ist gerade nicht verbunden (ein Hinweis geht dann mit, sobald sie wieder da ist) */
  send(id: number, o: LiveOrder): boolean
  close(): void
}
/**
 * Lauschen. changed(id, was) nach jeder Nachricht: 'board' = neuer Stand liegt bereit, 'state' = Anzeige, 'gone' = Sitzung beendet.
 * Reißt die Leitung ohne Abschied ab (Update, Absturz), bleibt die Sitzung noch away ms stehen: Meldet sich ein Server mit derselben
 * Kennung (Vermittler), geht sie unter ihrer Nummer weiter.
 */
export async function startLiveReceiver(file: string, changed: (id: number, what: 'board' | 'state' | 'gone') => void, o: { away?: number; look?: number } = {}): Promise<LiveReceiver> {
  const rnd = randomBytes(12).toString('hex'), key = randomBytes(24).toString('hex')
  // Unix-Socket in einem eigenen Ordner, den nur dieser Benutzer betreten darf: So ist er auch zwischen Anlegen und chmod nicht offen
  const box = process.platform === 'win32' ? '' : mkdtempSync(join(tmpdir(), 'bl-'))
  const pipe = box ? join(box, `boardlab-${rnd}.sock`) : '\\\\.\\pipe\\boardlab-' + rnd
  interface Entry { meta: LiveMeta; frame: LiveFrame | null; sid: string; sock: Socket | null; notes: LiveNote[]; timer?: NodeJS.Timeout }
  const all = new Map<number, Entry>(), socks = new Set<Socket>()
  let seq = 0, closed = false
  const drop = (id: number) => { const e = all.get(id); clearTimeout(e?.timer); if (all.delete(id) && !closed) changed(id, 'gone') }
  const server = createServer(s => {
    if (socks.size >= MAX_CLIENTS) { s.destroy(); return }
    socks.add(s)
    let id = 0
    const late = setTimeout(() => s.destroy(), HELLO_MS)
    s.on('error', () => undefined)
    s.on('close', () => {
      clearTimeout(late); socks.delete(s)
      const e = all.get(id); if (!e || e.sock !== s) return
      if (!e.sid || closed) { drop(id); return }
      e.sock = null; Object.assign(e.meta, { away: Date.now(), running: false, step: '' })
      e.timer = setTimeout(() => drop(id), o.away ?? AWAY_MS); e.timer.unref?.()
      changed(id, 'state')
    })
    lines(s, () => id ? MAX_LINE : 4096, line => {
      let m: Partial<Wire> & Record<string, unknown>
      try { m = JSON.parse(line) } catch { s.destroy(); return }
      if (!m || typeof m !== 'object') { s.destroy(); return }
      if (!id) {
        if (m.t !== 'hello' || !sameSecret(str(m.key, 200), key)) { s.destroy(); return }
        clearTimeout(late)
        const sid = str(m.sid, 80), old = sid ? [...all].find(([, e]) => e.sid === sid) : undefined
        s.write('ok\n')
        if (old) {
          const e = old[1]; id = old[0]
          clearTimeout(e.timer); if (e.sock) { const was = e.sock; e.sock = s; was.destroy() }
          e.sock = s; Object.assign(e.meta, { away: 0, at: Date.now() })
          // Angehalten bleibt angehalten: Der neue Server weiß davon nichts, solange es ihm niemand sagt
          s.write(JSON.stringify({ t: 'hold', on: e.meta.hold } satisfies LiveOrder) + '\n')
          for (const note of e.notes) s.write(JSON.stringify({ t: 'note', note } satisfies LiveOrder) + '\n')
          changed(id, 'state')
        } else { id = ++seq; all.set(id, { meta: { id, who: str(m.who, 60), doc: 0, name: '', parts: 0, at: Date.now(), tool: '', running: false, step: '', saved: '', hold: '', stage: 0, big: false, away: 0, waiting: 0 }, frame: null, sid, sock: s, notes: [] }) }
        return
      }
      const e = all.get(id)
      if (!e || e.sock !== s) return
      e.meta.at = Date.now()
      if (m.t === 'board' && typeof m.text === 'string') {
        e.frame = { doc: num(m.doc), name: str(m.name, 200), parts: num(m.parts), text: m.text }
        Object.assign(e.meta, { doc: e.frame.doc, name: e.frame.name, parts: e.frame.parts })
        changed(id, 'board')
      } else if (m.t === 'state') { Object.assign(e.meta, { tool: str(m.tool, 60), running: m.running === true, step: str(m.step, 200), saved: str(m.saved, 1000), hold: hold(m.hold), stage: Math.max(0, Math.min(10, Math.round(num(m.stage)))), big: m.big === true }); changed(id, 'state') }
      else if (m.t === 'got' && Array.isArray(m.ids)) { const ids = m.ids as unknown[]; e.notes = e.notes.filter(n => !ids.includes(n.id)); e.meta.waiting = e.notes.length; changed(id, 'state') }
      else if (m.t === 'bye') { e.sid = ''; drop(id) }
    })
  })
  await new Promise<void>((res, rej) => { server.once('error', rej); server.listen(pipe, () => { server.off('error', rej); server.on('error', e => console.error('Live-Ansicht:', e)); res() }) })
  if (box) chmodSync(pipe, 0o600)
  const own = file.replace(/(\.json)?$/i, `-${rnd}.json`), mine = JSON.stringify({ pipe, key, pid: process.pid })
  // daneben schreiben und tauschen: Ein Server, der gerade nachsieht, liest nie eine halbe Anmeldung
  const announce = () => {
    const tmp = own + '.tmp'
    try { mkdirSync(dirname(own), { recursive: true }); writeFileSync(tmp, mine, { mode: 0o600 }); renameSync(tmp, own) } catch (e) { rmSync(tmp, { force: true }); console.error('Live-Ansicht:', e) }
  }
  // Anmeldungen abgestürzter Fenster wegräumen
  for (const f of liveFiles(file)) try { if (!alive(Number(JSON.parse(readFileSync(f, 'utf8')).pid))) rmSync(f, { force: true }) } catch { /* gehört jemand anderem */ }
  announce()
  // Hat jemand die Anmeldung gelöscht (Aufräumprogramm), sähe kein neuer Server dieses Fenster mehr
  const watch = setInterval(() => { if (!existsSync(own)) announce() }, o.look ?? 5000); watch.unref()
  return {
    list: () => [...all.values()].map(e => ({ ...e.meta })),
    frame: id => all.get(id)?.frame ?? null,
    send: (id, order) => {
      const e = all.get(id); if (!e) return false
      if (order.t === 'note') { const note = cleanNote(order.note); if (!note || e.notes.length >= NOTES_MAX) return false; e.notes.push(note); e.meta.waiting = e.notes.length; order = { t: 'note', note }; changed(id, 'state') }
      if (!e.sock) return false
      e.sock.write(JSON.stringify(order) + '\n'); return true
    },
    close: () => {
      closed = true; clearInterval(watch); rmSync(own, { force: true })
      server.close(); for (const s of socks) s.destroy(); for (const e of all.values()) clearTimeout(e.timer)
      if (box) try { rmSync(box, { recursive: true, force: true }) } catch { /* Temp-Ordner, räumt das System auf */ }
    }
  }
}

// ---------- MCP-Server ----------
/** Leitung zu einem Fenster */
class Link {
  readonly s: Socket
  ready = false
  private busy = false
  private next: string | null = null
  private last = ''
  constructor(to: { pipe: string; key: string }, who: string, sid: string, on: { open: (l: Link) => void; close: (l: Link) => void; order: (m: LiveOrder) => void }) {
    const s = this.s = connect(to.pipe)
    s.unref()
    s.on('error', () => undefined)
    s.on('close', () => on.close(this))
    s.on('drain', () => { this.busy = false; const f = this.next; this.next = null; if (f) this.board(f) })
    s.once('connect', () => { s.write(JSON.stringify({ t: 'hello', key: to.key, who, sid } satisfies Wire) + '\n') })
    lines(s, () => 20_000, line => {
      // Erst die Zusage des Fensters („ok") öffnet die Leitung; antwortet etwas anderes, ist es kein BoardLab
      if (!this.ready) { if (line === 'ok') { this.ready = true; on.open(this) } else s.destroy(); return }
      let m: { t?: unknown; note?: unknown; on?: unknown }
      try { m = JSON.parse(line) } catch { return }
      if (m?.t === 'note') { const note = cleanNote(m.note); if (note) on.order({ t: 'note', note }) }
      else if (m?.t === 'hold') on.order({ t: 'hold', on: hold(m.on) })
    })
  }
  /** Neuer Stand; kommt das Fenster nicht nach, gilt nur der jüngste */
  board(f: string) {
    if (!this.ready) return
    if (this.busy) { this.next = f; return }
    this.busy = !this.s.write(f)
  }
  state(st: LiveState) {
    if (!this.ready) return
    const l = JSON.stringify({ t: 'state', ...st } satisfies Wire)
    if (l !== this.last) { this.last = l; this.s.write(l + '\n') }
  }
}
/**
 * Verbindung zu den Fenstern, sobald welche da sind. Fehler sind nie ein Grund, ein Werkzeug scheitern zu lassen: Ohne Fenster
 * geht einfach nichts hinaus. online(true) meldet jedes neue Fenster (es braucht den Stand), online(false), dass keines mehr zusieht.
 */
export class LiveSender {
  private links = new Map<string, Link>()
  private st: LiveState = { tool: '', running: false, step: '', saved: '', hold: '', stage: 0, big: false }
  who = ''
  /** Kennung der Sitzung: Unter ihr geht sie nach einem Neustart im Fenster weiter */
  sid = ''
  /** Hinweis, Pause oder Anhalten aus einem Fenster */
  order: (m: LiveOrder) => void = () => undefined
  constructor(private readonly file: string, private readonly online: (on: boolean) => void, private readonly most = MAX_LINE) {}
  /** offene und versuchte Verbindungen (Tests) */
  get tries() { return this.links.size }
  get watched() { return [...this.links.values()].some(l => l.ready) }
  /** Nach Fenstern sehen (billig: ein kleiner Ordner) */
  look() {
    if (this.file) for (const f of liveFiles(this.file)) if (!this.links.has(f)) this.open(f)
  }
  private open(f: string) {
    let to: { pipe?: unknown; key?: unknown }
    try { to = JSON.parse(readFileSync(f, 'utf8')) } catch { return }
    // nur eine Leitung von BoardLab auf diesem Rechner, nie eine Adresse im Netz
    if (typeof to?.pipe !== 'string' || typeof to.key !== 'string' || !/^(\\\\\.\\pipe\\boardlab-[0-9a-f]{24}|\/.*\/boardlab-[0-9a-f]{24}\.sock)$/.test(to.pipe)) return
    this.links.set(f, new Link({ pipe: to.pipe, key: to.key }, this.who, this.sid, {
      open: l => { l.state(this.st); this.online(true) },
      close: l => { if (this.links.get(f) !== l) return; this.links.delete(f); if (l.ready && !this.watched) this.online(false) },
      order: m => this.order(m)
    }))
  }
  /** Neuer Stand. Einen zu großen nähme das Fenster nicht an, die Leitung risse jedes Mal ab – dann erfährt es nur das. */
  board(f: LiveFrame) {
    const line = JSON.stringify({ t: 'board', ...f } satisfies Wire) + '\n', big = line.length > this.most
    if (big !== this.st.big) this.tell({ big })
    if (!big) for (const l of this.links.values()) l.board(line)
  }
  tell(p: Partial<LiveState>) { this.st = { ...this.st, ...p }; for (const l of this.links.values()) l.state(this.st) }
  /** Hinweise sind bei Claude angekommen */
  got(ids: string[]) { for (const l of this.links.values()) if (l.ready) l.s.write(JSON.stringify({ t: 'got', ids } satisfies Wire) + '\n') }
  /** Abschied: Das Fenster weiß dann, dass Claude fertig ist und nicht nur neu startet. Erfüllt sich, wenn er draußen ist. */
  async close(): Promise<void> {
    await Promise.all([...this.links.values()].map(l => new Promise<void>(r => {
      const t = setTimeout(() => { l.s.destroy(); r() }, 300)
      if (!l.ready) { clearTimeout(t); l.s.destroy(); r(); return }
      l.s.ref(); l.s.once('close', () => { clearTimeout(t); r() }); l.s.end(JSON.stringify({ t: 'bye' } satisfies Wire) + '\n')
    })))
  }
}
