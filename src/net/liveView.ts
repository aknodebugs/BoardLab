// Live zusehen: Der MCP-Server, den Claude startet (src/mcp/server.ts), arbeitet an einer eigenen Kopie. Läuft daneben ein
// BoardLab-Fenster, schickt er ihm jeden neuen Stand; zurück gehen Hinweise, Pause und Anhalten. Können beide Seiten es und stimmt der
// Nutzer zu, arbeitet er stattdessen am Projekt des Fensters: Dann stellt er Fragen, und das Fenster antwortet (gemeinsam.ts).
// Was das Gegenüber kann, steht in der Anmeldung: Der Server nennt `can`, das Fenster antwortet darauf mit einer Zeile „can".
// Ein älteres Gegenüber kennt beides nicht und übergeht es; dann bleibt es beim Zusehen.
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
import { type Asked, cleanAsk, type Consent, type DeskLog, type JoinAnswer, JOINT_VERSION, type LiveDesk, Seat } from './gemeinsam'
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
/** Zwischenstand einer laufenden Rechnung; base = Version des Projekts im Fenster, aus der gerechnet wird */
export interface LivePeek { base: number; text: string }
/** Was gerade läuft; saved = Datei, in der genau der letzte Stand steht ('' = nicht gespeichert); hold = vom Nutzer pausiert oder angehalten */
/** Runde im Wechsel mit EasyEDA: behobene, neue und offene Befunde */
export interface LiveRound { n: number; fixed: number; fresh: number; open: number }
export interface LiveState { /** nur, wenn gerade an einem EasyEDA-Projekt gearbeitet wird */ round?: LiveRound; tool: string; running: boolean; step: string; saved: string; hold: '' | 'pause' | 'stop'; /** Stufe des Entwurfs 1 bis 10 (mcp/stages.ts), 0 = unbekannt */ stage: number; /** der letzte Stand ist zu groß zum Mitschicken */ big: boolean }
export interface LiveMeta extends LiveState {
  id: number; who: string; /** aus welchem Eintrag der Server gestartet wurde (VIA in kiProgramme.ts); fehlt bei Einträgen ohne Kennung */ via?: string; doc: number; name: string; parts: number; /** letzte Regung (ms seit 1970) */ at: number
  /** Verbindung ohne Abschied abgerissen (Update, Absturz): seit wann; 0 = verbunden */
  away: number
  /** Hinweise aus diesem Fenster, die Claude noch nicht abgeholt hat */
  waiting: number
  /** Mitarbeit am Projekt dieses Fensters; ask = Werkzeug und Projekt, um die es in der Frage geht */
  joint: Consent; /** nur: das offene Projekt einmal ersetzen */ swap: boolean; ask: { /** Nummer der Frage */ n: number; /** geht es ums Ersetzen des offenen Projekts? */ swap: boolean; /** daran arbeitet Claude schon mit */ held: boolean; tool: string; name: string; /** nicht wiederhergestellte Arbeit auf der Startseite */ kept: string }
}
/** Hinweis des Nutzers an Claude, mit dem, was er gerade ausgewählt hat */
export interface LiveNote { id: string; text: string; refs?: string[]; nets?: string[]; at?: { x: number; y: number } }
/** Was vom Fenster zum Server geht */
export type LiveOrder = { t: 'note'; note: LiveNote; /** Kennung des offenen Projekts, zu dem Text und Auswahl gehören; ohne: der gezeigte Stand von Claude selbst */ doc?: string } | { t: 'hold'; on: '' | 'pause' | 'stop' } | /** Antwort auf die Frage nach der Mitarbeit; bleibt im Fenster */ { t: 'join'; on: 'ja' | 'nein'; /** Nummer der beantworteten Frage */ n?: number }
type ToServer = Exclude<LiveOrder, { t: 'join' }>
/** Nur an einen Server, der es kann: used = wann der Nutzer dieses Fenster zuletzt benutzt hat, joint = diese Sitzung arbeitet hier schon mit */
type Reply = { t: 'can'; v: number; used: number; joint: boolean } | { t: 'used'; at: number } | { t: 'ans'; n: number; ok: boolean; value?: unknown; error?: string; big?: boolean }
type Wire = { t: 'hello'; key: string; who: string; via?: string; sid: string; can?: number } | { t: 'ask'; n: number; op: Asked['op']; a: object } | /** Zwischenstand im gemeinsamen Fenster, nur zum Zeigen; text '' = vorbei */ ({ t: 'peek' } & LivePeek) | ({ t: 'board' } & LiveFrame) | ({ t: 'state' } & LiveState) | { t: 'got'; ids: string[] } | { t: 'bye' }

const TOO_BIG = 'Die Platine ist zu groß für die gemeinsame Arbeit im Fenster (Grenze 100 MB).'
const MAX_LINE = 100e6, MAX_CLIENTS = 24, HELLO_MS = 5000, AWAY_MS = 90_000, TWIN_MS = 400, NOTE_MAX = 2000, NOTES_MAX = 50
const str = (v: unknown, n: number) => typeof v === 'string' ? v.slice(0, n) : ''
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : 0
const hold = (v: unknown): LiveState['hold'] => v === 'pause' || v === 'stop' ? v : ''
const roundOf = (v: unknown): LiveRound | undefined => { const r = v as LiveRound | null | undefined; return r && typeof r === 'object' && num(r.n) > 0 ? { n: num(r.n), fixed: num(r.fixed), fresh: num(r.fresh), open: num(r.open) } : undefined }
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
  /** Zwischenstand der gemeinsamen Arbeit; null = keiner (mehr) */
  peek(id: number): LivePeek | null
  /** Hinweis, Pause oder Anhalten an eine Sitzung; false = sie ist gerade nicht verbunden (ein Hinweis geht dann mit, sobald sie wieder da ist) */
  send(id: number, o: LiveOrder): boolean
  /** Der Nutzer benutzt dieses Fenster gerade */
  touch(): void
  /** Im Fenster ist jetzt dieses Projekt offen ('' = keins) */
  opened(doc: string, by?: number): void
  /** Die Oberfläche hat neu geladen oder ist abgestürzt: Keine Zustimmung gilt weiter */
  reloaded(why?: 'neu' | 'absturz'): void
  close(): void
}
/**
 * Lauschen. changed(id, was) nach jeder Nachricht: 'board' = neuer Stand liegt bereit, 'state' = Anzeige, 'gone' = Sitzung beendet, 'peek' = Zwischenstand neu oder vorbei.
 * Reißt die Leitung ohne Abschied ab (Update, Absturz), bleibt die Sitzung noch away ms stehen: Meldet sich ein Server mit derselben
 * Kennung (Vermittler), geht sie unter ihrer Nummer weiter. Solange die alte Leitung steht, erbt niemand ihre Zustimmung.
 */
export async function startLiveReceiver(file: string, changed: (id: number, what: 'board' | 'state' | 'gone' | 'peek') => void, o: { away?: number; look?: number; /** ohne: nur zusehen */ desk?: LiveDesk } = {}): Promise<LiveReceiver> {
  const rnd = randomBytes(12).toString('hex'), key = randomBytes(24).toString('hex')
  // Unix-Socket in einem eigenen Ordner, den nur dieser Benutzer betreten darf: So ist er auch zwischen Anlegen und chmod nicht offen
  const box = process.platform === 'win32' ? '' : mkdtempSync(join(tmpdir(), 'bl-'))
  const pipe = box ? join(box, `boardlab-${rnd}.sock`) : '\\\\.\\pipe\\boardlab-' + rnd
  interface Entry { meta: LiveMeta; frame: LiveFrame | null; sid: string; sock: Socket | null; notes: LiveNote[]; timer?: NodeJS.Timeout; seat: Seat | null; able: boolean; peek: LivePeek | null }
  const all = new Map<number, Entry>(), socks = new Set<Socket>()
  const log: DeskLog = { swaps: new Map() }
  let seq = 0, closed = false, used = Date.now()
  /** Zwischenstand gilt nicht mehr (fertig, abgebrochen, Leitung weg, Zustimmung zurückgenommen) */
  const calm = (id: number) => { const e = all.get(id); if (!e?.peek) return; e.peek = null; if (!closed) changed(id, 'peek') }
  const seatOf = (id: number) => !o.desk ? null : new Seat(id, o.desk, p => { const e = all.get(id); if (!e) return; Object.assign(e.meta, { joint: e.seat!.consent, swap: e.seat!.swap, ask: { n: e.seat!.n, swap: e.seat!.swaps, held: e.seat!.held, tool: e.seat!.tool, name: e.seat!.asked, kept: e.seat!.kept }, ...p }); if (e.seat!.consent !== 'ja') calm(id); if (!closed) changed(id, 'state') }, log)
  const drop = (id: number) => { calm(id); const e = all.get(id); clearTimeout(e?.timer); e?.seat?.end(); if (all.delete(id) && !closed) changed(id, 'gone') }
  const server = createServer(s => {
    if (socks.size >= MAX_CLIENTS) { s.destroy(); return }
    socks.add(s)
    let id = 0, met = false
    const late = setTimeout(() => s.destroy(), HELLO_MS)
    s.on('error', () => undefined)
    s.on('close', () => {
      clearTimeout(late); socks.delete(s)
      const e = all.get(id); if (!e || e.sock !== s) return
      if (!e.sid || closed) { drop(id); return }
      calm(id); e.seat?.unask(); e.sock = null; Object.assign(e.meta, { away: Date.now(), running: false, step: '' })
      e.timer = setTimeout(() => drop(id), o.away ?? AWAY_MS); e.timer.unref?.()
      changed(id, 'state')
    })
    lines(s, () => id ? MAX_LINE : 4096, line => {
      let m: Partial<Wire> & Record<string, unknown>
      try { m = JSON.parse(line) } catch { s.destroy(); return }
      if (!m || typeof m !== 'object') { s.destroy(); return }
      if (!id) {
        if (met) return
        if (m.t !== 'hello' || !sameSecret(str(m.key, 200), key)) { s.destroy(); return }
        clearTimeout(late); met = true
        const sid = str(m.sid, 80), find = () => sid ? [...all].find(([, e]) => e.sid === sid) : undefined, live = () => { const x = find()?.[1].sock; return !!x && !x.destroyed }
        const enter = () => {
          if (s.destroyed || closed) return
          // Zwei Server mit derselben Kennung: Der zweite ist ein eigener Gast und erbt nichts, solange der erste verbunden ist
          const twin = live(), old = twin ? undefined : find()
          const able = !!o.desk && num(m.can) >= JOINT_VERSION
          // in einem Zug: Mit dem „ok" weiß der Server auch schon, ob er hier mitarbeiten kann
          s.write('ok\n' + (able ? JSON.stringify({ t: 'can', v: JOINT_VERSION, used, joint: old?.[1].seat?.consent === 'ja' } satisfies Reply) + '\n' : ''))
          if (old) {
            const e = old[1]; id = old[0]
            clearTimeout(e.timer)
            calm(id); e.sock = s; e.able = able; Object.assign(e.meta, { away: 0, at: Date.now() })
            // Angehalten bleibt angehalten: Der neue Server weiß davon nichts, solange es ihm niemand sagt
            s.write(JSON.stringify({ t: 'hold', on: e.meta.hold } satisfies LiveOrder) + '\n')
            for (const note of e.notes) s.write(JSON.stringify({ t: 'note', note } satisfies LiveOrder) + '\n')
            changed(id, 'state')
          } else { id = ++seq; all.set(id, { meta: { id, who: str(m.who, 60), ...(m.via ? { via: str(m.via, 20) } : {}), doc: 0, name: '', parts: 0, at: Date.now(), tool: '', running: false, step: '', saved: '', hold: '', stage: 0, big: false, away: 0, waiting: 0, joint: '', swap: false, ask: { n: 0, swap: false, held: false, tool: '', name: '', kept: '' } }, frame: null, sid: twin ? '' : sid, sock: s, notes: [], able, seat: seatOf(id), peek: null }) }
        }
        // Nach einem Neustart des Servers kann das Ende der alten Leitung einen Augenblick später ankommen als die neue
        const until = Date.now() + TWIN_MS, again = () => { if (live() && Date.now() < until && !s.destroyed) setTimeout(again, 25); else enter() }
        again()
        return
      }
      const e = all.get(id)
      if (!e || e.sock !== s) return
      e.meta.at = Date.now()
      if (m.t === 'board' && typeof m.text === 'string') {
        e.frame = { doc: num(m.doc), name: str(m.name, 200), parts: num(m.parts), text: m.text }
        Object.assign(e.meta, { doc: e.frame.doc, name: e.frame.name, parts: e.frame.parts })
        changed(id, 'board')
      } else if (m.t === 'state') { Object.assign(e.meta, { tool: str(m.tool, 60), running: m.running === true, step: str(m.step, 200), saved: str(m.saved, 1000), hold: hold(m.hold), stage: Math.max(0, Math.min(10, Math.round(num(m.stage)))), big: m.big === true, round: roundOf(m.round) }); changed(id, 'state') }
      else if (m.t === 'got' && Array.isArray(m.ids)) { const ids = m.ids as unknown[]; e.notes = e.notes.filter(n => !ids.includes(n.id)); e.meta.waiting = e.notes.length; changed(id, 'state') }
      else if (m.t === 'peek' && e.seat && e.able && typeof m.text === 'string') { if (!m.text) calm(id); else if (e.seat.consent === 'ja') { e.peek = { base: num(m.base), text: m.text }; changed(id, 'peek') } }
      else if (m.t === 'ask' && e.seat && e.able) {
        const n = num(m.n), a = cleanAsk(m.op, m.a), say = (r: Omit<Extract<Reply, { t: 'ans' }>, 't' | 'n'>) => {
          if (e.sock !== s || s.destroyed) return
          let line = ''; try { line = JSON.stringify({ t: 'ans', n, ...r } satisfies Reply) } catch { /* länger als ein Text sein kann */ }
          // Eine zu lange Zeile risse die Leitung ab, und der Server hielte das Fenster für geschlossen
          s.write((line && line.length < MAX_LINE ? line : JSON.stringify({ t: 'ans', n, ok: false, big: true, error: TOO_BIG } satisfies Reply)) + '\n')
        }
        void (a ? e.seat.answer(a) : Promise.reject(new Error('Diese Frage kennt das Fenster nicht.'))).then(value => say({ ok: true, value }), (x: Error) => say({ ok: false, error: x.message }))
      }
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
    peek: id => all.get(id)?.peek ?? null,
    send: (id, order) => {
      const e = all.get(id); if (!e) return false
      if (order.t === 'join') { if (!e.seat || (order.on !== 'ja' && order.on !== 'nein')) return false; void e.seat.decide(order.on, order.n).catch(x => console.error('Mitarbeit:', x)); return true }
      if (order.t === 'note') { if (order.doc !== undefined && !e.seat?.covers(order.doc)) return false; const note = cleanNote(order.note); if (!note || e.notes.length >= NOTES_MAX) return false; e.notes.push(note); e.meta.waiting = e.notes.length; order = { t: 'note', note }; changed(id, 'state') }
      // Ein Hinweis liegt bereit und geht nach dem Wiederverbinden hinaus
      if (!e.sock) return order.t === 'note'
      e.sock.write(JSON.stringify(order) + '\n'); return true
    },
    touch: () => { used = Date.now(); for (const e of all.values()) if (e.able) e.sock?.write(JSON.stringify({ t: 'used', at: used } satisfies Reply) + '\n') },
    opened: (doc, by) => { for (const e of all.values()) void e.seat?.opened(doc, by).catch(x => console.error('Mitarbeit:', x)) },
    reloaded: why => { log.swaps.clear(); log.put = undefined; for (const [id, e] of all) { calm(id); e.seat?.clear(why) } },
    close: () => {
      closed = true; clearInterval(watch); rmSync(own, { force: true })
      server.close(); for (const s of socks) s.destroy(); for (const e of all.values()) { clearTimeout(e.timer); e.seat?.end() }
      if (box) try { rmSync(box, { recursive: true, force: true }) } catch { /* Temp-Ordner, räumt das System auf */ }
    }
  }
}

// ---------- MCP-Server ----------
/** Das Fenster ist zu (gone), antwortet nicht (slow), oder die Platine passt nicht durch die Leitung (big) */
export class DeskError extends Error { constructor(readonly kind: 'gone' | 'slow' | 'fail' | 'big', message: string) { super(message); this.name = 'DeskError' } }
/** Ein Fenster nimmt seine Anmeldung mit, wenn es zugeht. Steht sie noch da, ist nur die Leitung weg */
const goneText = (file: string) => existsSync(file) ? 'Die Verbindung zum BoardLab-Fenster ist abgerissen.' : 'Das BoardLab-Fenster ist zu.'
/** Leitung zu einem Fenster */
class Link {
  readonly s: Socket
  ready = false
  private busy = false
  private next: string | null = null
  private last = ''
  /** kann gemeinsam arbeiten; used = wann der Nutzer das Fenster zuletzt benutzt hat; joint = hat hier schon zugestimmt */
  able = false; used = 0; joint = false
  private n = 0
  private open = new Map<number, { done: (v: unknown) => void; fail: (e: Error) => void }>()
  constructor(to: { pipe: string; key: string; /** Anmeldedatei des Fensters */ file: string }, from: { who: string; via: string }, sid: string, on: { open: (l: Link) => void; close: (l: Link) => void; order: (m: ToServer) => void }) {
    const s = this.s = connect(to.pipe)
    s.unref()
    s.on('error', () => undefined)
    s.on('close', () => { this.able = this.ready && this.able; const gone = () => new DeskError('gone', goneText(to.file)); for (const w of [...this.open.values()]) w.fail(gone()); on.close(this) })
    s.on('drain', () => { this.busy = false; const f = this.next; this.next = null; if (f) this.board(f) })
    s.once('connect', () => { s.write(JSON.stringify({ t: 'hello', key: to.key, who: from.who, ...(from.via ? { via: from.via } : {}), sid, can: JOINT_VERSION } satisfies Wire) + '\n') })
    lines(s, () => this.able ? MAX_LINE : 20_000, line => {
      // Erst die Zusage des Fensters („ok") öffnet die Leitung; antwortet etwas anderes, ist es kein BoardLab
      if (!this.ready) { if (line === 'ok') { this.ready = true; on.open(this) } else s.destroy(); return }
      let m: { t?: unknown; note?: unknown; on?: unknown } & Record<string, unknown>
      try { m = JSON.parse(line) } catch { return }
      if (m?.t === 'note') { const note = cleanNote(m.note); if (note) on.order({ t: 'note', note }) }
      else if (m?.t === 'hold') on.order({ t: 'hold', on: hold(m.on) })
      else if (m?.t === 'can') { this.able = num(m.v) >= JOINT_VERSION; this.used = num(m.used); this.joint = m.joint === true }
      else if (m?.t === 'used') this.used = num(m.at)
      else if (m?.t === 'ans') { const w = this.open.get(num(m.n)); if (w) { if (m.ok === true) w.done(m.value); else w.fail(new DeskError(m.big === true ? 'big' : 'fail', str(m.error, 500) || 'BoardLab meldet einen Fehler.')) } }
    })
  }
  /** Frage an das Fenster; keine Antwort in ms = DeskError „slow" */
  ask(op: Asked['op'], a: object, ms: number): Promise<unknown> {
    if (!this.able || this.s.destroyed) return Promise.reject(new DeskError('gone', 'Das BoardLab-Fenster ist zu.'))
    let line = ''; const n = ++this.n; try { line = JSON.stringify({ t: 'ask', n, op, a } satisfies Wire) + '\n' } catch { /* länger als ein Text sein kann */ }
    if (op === 'put') this.next = null
    if (!line || line.length >= MAX_LINE) return Promise.reject(new DeskError('big', TOO_BIG))
    return new Promise((res, rej) => {
      const off = () => { clearTimeout(t); this.open.delete(n) }, t = setTimeout(() => { off(); rej(new DeskError('slow', 'Das BoardLab-Fenster antwortet gerade nicht.')) }, ms)
      this.open.set(n, { done: v => { off(); res(v) }, fail: e => { off(); rej(e) } })
      this.s.write(line)
    })
  }
  /** Neuer Stand; kommt das Fenster nicht nach, gilt nur der jüngste */
  board(f: string) {
    if (!this.ready) return
    if (this.busy) { this.next = f; return }
    this.busy = !this.s.write(f)
  }
  private peeked = false
  /** Zwischenstand; beim nächsten Ergebnis oder Ende fällt ein noch nicht verschickter weg */
  peek(p: LivePeek) {
    if (!p.text) { this.next = null; if (this.peeked) this.s.write(JSON.stringify({ t: 'peek', ...p } satisfies Wire) + '\n'); this.peeked = false; return }
    const line = JSON.stringify({ t: 'peek', ...p } satisfies Wire) + '\n'
    if (line.length <= MAX_LINE) { this.peeked = true; this.board(line) }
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
  /** Eintrag, aus dem dieser Server gestartet wurde ('' = unbekannt) */
  via = ''
  /** Kennung der Sitzung: Unter ihr geht sie nach einem Neustart im Fenster weiter */
  sid = ''
  /** Hinweis, Pause oder Anhalten aus einem Fenster */
  order: (m: ToServer) => void = () => undefined
  constructor(private readonly file: string, private readonly online: (on: boolean) => void, private readonly most = MAX_LINE) {}
  /** offene und versuchte Verbindungen (Tests) */
  get tries() { return this.links.size }
  get watched() { return [...this.links.values()].some(l => l.ready) }
  /** Fenster, an dessen Projekt gemeinsam gearbeitet wird */
  private partner: Link | null = null
  /** Fenster, die gemeinsames Arbeiten können: das mit bestehender Zustimmung zuerst, dann das zuletzt benutzte */
  private get able() { return [...this.links.values()].filter(l => l.ready && l.able).sort((a, b) => Number(b.joint) - Number(a.joint) || b.used - a.used) }
  get canJoin() { return this.able.length > 0 }
  /** Warten, bis jede begonnene Verbindung steht oder gescheitert ist */
  async settled(ms: number) { const until = Date.now() + ms; while ([...this.links.values()].some(l => !l.ready) && Date.now() < until) await new Promise(r => setTimeout(r, 20)) }
  /** Um Mitarbeit bitten; null = kein Fenster, das es kann */
  async join(a: { soft: boolean; tool: string; wait: number; swap?: boolean }): Promise<JoinAnswer | null> {
    const l = this.partner ?? this.able[0]
    if (!l) return null
    this.asking = l
    const r = await l.ask('join', a, a.wait + 5000) as JoinAnswer
    l.joint = r.state === 'ja' || !!r.held
    this.partner = l.joint && !l.s.destroyed ? l : null
    return r
  }
  private asking: Link | null = null
  /** Nur die Frage oder das Ja zum Ersetzen zurückziehen; besteht eine Mitarbeit, geht sie weiter */
  async unswap(held: boolean): Promise<void> { const l = this.partner ?? this.asking; if (!l) return; if (!held) { this.partner = null; l.joint = false } try { await l.ask('leave', { swap: true }, 3000) } catch { /* zu oder hängt */ } }
  /** Anmeldedatei des Fensters, dessen Leitung zuletzt weg war */
  private was = ''
  /** Nicht mehr mitarbeiten oder die offene Frage zurückziehen; die Leiste im Fenster behauptet es sonst weiter */
  async leave(): Promise<void> {
    const l = this.partner ?? this.asking; if (!l) return
    this.partner = null; l.joint = false
    try { await l.ask('leave', {}, 3000) } catch { /* zu oder hängt */ }
    l.joint = false; if (this.partner === l) this.partner = null
  }
  /** Frage an das Fenster, an dem gemeinsam gearbeitet wird */
  async ask(op: Asked['op'], a: object, ms: number): Promise<unknown> {
    const l = this.partner ?? (op === 'show' ? this.able[0] : null)
    if (!l) throw new DeskError('gone', this.was ? goneText(this.was) : 'Das BoardLab-Fenster ist zu.')
    const r = await l.ask(op, a, ms)
    if (r && typeof r === 'object' && 'refused' in r) { l.joint = false; this.partner = null }
    return r
  }
  /** Nach Fenstern sehen (billig: ein kleiner Ordner) */
  look() {
    if (this.file) for (const f of liveFiles(this.file)) if (!this.links.has(f)) this.open(f)
  }
  private open(f: string) {
    let to: { pipe?: unknown; key?: unknown }
    try { to = JSON.parse(readFileSync(f, 'utf8')) } catch { return }
    // nur eine Leitung von BoardLab auf diesem Rechner, nie eine Adresse im Netz
    if (typeof to?.pipe !== 'string' || typeof to.key !== 'string' || !/^(\\\\\.\\pipe\\boardlab-[0-9a-f]{24}|\/.*\/boardlab-[0-9a-f]{24}\.sock)$/.test(to.pipe)) return
    this.links.set(f, new Link({ pipe: to.pipe, key: to.key, file: f }, { who: this.who, via: this.via }, this.sid, {
      open: l => { l.state(this.st); this.online(true) },
      close: l => { if (this.links.get(f) !== l) return; this.links.delete(f); if (this.partner === l) { this.partner = null; this.was = f } if (l.ready && !this.watched) this.online(false) },
      order: m => this.order(m)
    }))
  }
  /** Neuer Stand. Einen zu großen nähme das Fenster nicht an, die Leitung risse jedes Mal ab – dann erfährt es nur das. */
  board(f: LiveFrame, base?: number) {
    // Das gemeinsame Fenster hat den fertigen Stand selbst; während der Rechnung zeigt es die Zwischenstände
    if (base !== undefined) this.partner?.peek({ base, text: f.text })
    const line = JSON.stringify({ t: 'board', ...f } satisfies Wire) + '\n', big = line.length > this.most
    if (big !== this.st.big) this.tell({ big })
    if (!big) for (const l of this.links.values()) if (l !== this.partner) l.board(line)
  }
  /** Schritt vorbei, fertig oder nicht: Zwischenstand im gemeinsamen Fenster weg */
  calm() { this.partner?.peek({ base: 0, text: '' }) }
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
