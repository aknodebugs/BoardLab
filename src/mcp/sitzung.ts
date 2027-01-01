// Sitzungssicherung des eigenständigen MCP-Servers: Nach jedem Werkzeug, das etwas geändert hat, liegt der Stand auf der Platte,
// bevor Claude die Antwort bekommt. Beendet ein Update, ein Absturz oder Windows den Server, öffnet der nächste ihn wieder.
//
//   %USERPROFILE%\.boardlab\sitzungen\<id>\   je Sitzung ein Ordner, nie von zweien benutzt
//     lage.json     was offen ist; nennt die Dateien, die dazu gehören, und wird zuletzt in einem Zug getauscht
//     b<n>.gz       Platine (Projektdatei, gepackt); auch die Zwischenstände von snapshot
//     halt          vom Nutzer pausiert oder angehalten (pause, stop)
//     lebt          Prozessnummer, jede Minute berührt
//     laedt         zählt Ladeversuche: Bringt ein Stand den Server zweimal beim Laden um, wird er beiseitegelegt
//
// Die id gibt der Vermittler mit (BOARDLAB_SITZUNG, native/bruecke); nur dann gehört ein vorhandener Stand zu diesem Gespräch und
// wird von selbst geöffnet. Sonst wird er nur genannt und mit open_project path "letzte" geholt.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { loadProject, saveProject } from '../core/edit/project'
import type { Board } from '../core/model'
import { alive, homeDir, readJson, replaceFile } from '../net/heim'
import { plainName } from '../net/namen'
import type { Kept, Session, Snap } from './session'

const DAYS = 14, MAX_BYTES = 500e6, SNAPS = 5, BEAT = 60_000
/** von selbst gesicherte Stände alle, eigene die jüngsten */
const keep = (l: Kept['snaps']) => { const own = l.filter(([, x]) => !x.auto).slice(-SNAPS); return l.filter(e => e[1].auto || own.includes(e)) }
/** Gepackte Projektdatei lesen, höchstens so groß wie beim Öffnen (files.ts): Ein kaputtes Archiv darf den Speicher nicht füllen */
const MAX_PLAIN = 400e6
const unzip = (f: string) => {
  try { return gunzipSync(readFileSync(f), { maxOutputLength: MAX_PLAIN }).toString('utf8') }
  catch (e) { throw (e as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ? new Error(`ausgepackt größer als ${MAX_PLAIN / 1e6} MB`) : e }
}
export const sessionsDir = (env?: NodeJS.ProcessEnv) => join(homeDir(env), 'sitzungen')
/** Kennung vom Vermittler oder eine neue */
export const sessionId = (env: NodeJS.ProcessEnv = process.env) => /^[a-z0-9-]{8,60}$/.test(env.BOARDLAB_SITZUNG ?? '') ? env.BOARDLAB_SITZUNG! : `${Date.now().toString(36)}-${randomBytes(6).toString('hex')}`

type Plain = Omit<Kept, 'board' | 'savedBoard' | 'snaps'>
interface Lage { v: 1; version: string; zeit: number; werkzeug: string; name: string; teile: number; board: string; gespeichert: boolean; /** nur geöffnet oder leer angelegt, noch nichts daran getan */ neu: boolean; snaps: ({ name: string; board: string } & Omit<Snap, 'board'>)[]; rest: Plain }

// Map und Set überstehen JSON sonst nicht
const pack = (v: unknown) => JSON.stringify(v, (_k, x: unknown) => x instanceof Map ? { $map: [...x] } : x instanceof Set ? { $set: [...x] } : x)
const unpack = <T>(t: string) => JSON.parse(t, (_k, x) => x && typeof x === 'object' ? Array.isArray(x.$map) ? new Map(x.$map) : Array.isArray(x.$set) ? new Set(x.$set) : x : x) as T

const when = (t: number) => new Date(t).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const mtime = (f: string) => { try { return statSync(f).mtimeMs } catch { return 0 } }
/** Arbeitet gerade ein Server damit? Prozessnummern werden neu vergeben, darum zählt auch das letzte Lebenszeichen. */
export function inUse(dir: string): boolean {
  const f = join(dir, 'lebt')
  try { return Date.now() - mtime(f) < 2.5 * BEAT && alive(Number(readFileSync(f, 'utf8'))) } catch { return false }
}
/** Von selbst gesicherte Projekte, die seitdem niemand gespeichert hat (je Projekt der jüngste Stand) */
const loose = (l: Lage) => [...new Map(l.snaps.filter(x => x.auto && !x.done && (x.doc !== l.rest.docs || l.gespeichert || !l.board)).sort((a, b) => a.at - b.at).map(x => [x.doc ?? x.name, x])).values()]
/** Hält der Ordner Arbeit, die in keiner Datei steht? */
const holds = (l: Lage | null): l is Lage => !!l && (!!l.board && !l.gespeichert && !l.neu || loose(l).length > 0)
/** Lage, als wäre dieses beiseitegelegte Projekt zuletzt offen gewesen */
const asOpen = (l: Lage, x: Lage['snaps'][number]): Lage => ({ ...l, name: x.name.replace(/^nicht gespeichert: /, ''), zeit: x.at, werkzeug: 'dem Projektwechsel', board: x.board, gespeichert: false, neu: false,
  rest: { ...l.rest, docs: x.doc ?? l.rest.docs, file: x.file ?? '', project: x.project ?? '', questions: [], assumptions: [], builtAnswers: new Map(), builtUnseen: [], builtGuess: [], rounds: 0, score: null, ready: false, plan: null, planFor: null, built: null, planDropped: [], builtDropped: [] } })
const readLage = (dir: string): Lage | null => { try { const l = unpack<Lage>(readFileSync(join(dir, 'lage.json'), 'utf8')); return l?.v === 1 && typeof l.board === 'string' && l.rest ? l : null } catch { return null } }

export class Sitzung {
  readonly dir: string
  /** Meldung für Claude, geht mit der nächsten Antwort hinaus */
  private news: string[] = []
  private files = new WeakMap<Board, string>()
  private seq = 0
  private last: { board: Board | null; sig: string } = { board: null, sig: '' }
  private warned = false
  private fresh = false
  constructor(private readonly s: Session, readonly id: string, private readonly version: string, private readonly root = sessionsDir()) { this.dir = join(root, id) }

  takeNews() { return this.news.splice(0) }

  /** Stand dieser Sitzung wieder öffnen, falls es einen gibt (Neustart nach Update oder Absturz) */
  resume() {
    const l = readLage(this.dir)
    if (l) this.beat(); else { if (existsSync(join(this.dir, 'lage.json'))) this.aside('Der gesicherte Stand war nicht lesbar'); return }
    const mark = join(this.dir, 'laedt'), tries = Number(readJson<number>(mark)) || 0
    if (tries >= 2) { this.aside(`„${plainName(l.name)}" hat BoardLab beim Öffnen zweimal beendet`); return }
    try {
      writeFileSync(mark, String(tries + 1))
      this.adopt(this.dir, l)
      if (l.rest.window) this.s.window = l.rest.window
      this.s.easy = l.rest.easy
      rmSync(mark, { force: true })
    } catch (e) { console.error('[BoardLab] Sitzung:', e); this.aside(`„${plainName(l.name)}" ließ sich nicht wieder öffnen (${(e as Error).message})`); return }
    this.last = { board: this.s.board, sig: this.sig() }; this.fresh = l.neu
    if (!this.s.board) return
    this.news.push(`BoardLab wurde neu gestartet${l.version !== this.version ? ` (Update von ${l.version} auf ${this.version})` : ''}. „${plainName(l.name)}" ist wieder geöffnet, Stand ${when(l.zeit)} nach ${l.werkzeug}. ${this.state(l)} Was danach noch lief, ist nicht enthalten.`)
  }
  private state(l: Lage) {
    return (l.gespeichert ? `Dieser Stand ist in ${l.rest.file} gespeichert.` : 'Er ist noch nicht mit save_project gespeichert.') + (l.snaps.length ? ` Zwischenstände: ${l.snaps.map(x => plainName(x.name)).join(', ')}.` : '')
  }
  private adopt(dir: string, l: Lage) {
    const boards = new Map<string, Board>()
    const get = (f: string) => {
      if (!/^b\d+\.gz$/.test(f)) throw new Error('unbekannte Datei')
      let b = boards.get(f)
      if (!b) { b = loadProject(unzip(join(dir, f))); boards.set(f, b); if (dir === this.dir) { this.files.set(b, f); this.seq = Math.max(this.seq, Number(f.slice(1, -3))) } }
      return b
    }
    const board = l.board ? get(l.board) : null, snaps: Kept['snaps'] = []
    for (const x of l.snaps) try { { const { name, board: f, ...more } = x; snaps.push([name, { ...more, board: get(f) }]) } } catch (e) { console.error('[BoardLab] Zwischenstand ' + x.name + ':', e) }
    this.s.reset({ ...l.rest, board, savedBoard: l.gespeichert ? board : null, snaps })
  }
  /** Unbrauchbaren Stand weglegen statt löschen */
  private aside(why: string) {
    const to = `${this.dir}-defekt-${Date.now().toString(36)}`
    try { renameSync(this.dir, to) } catch { try { rmSync(join(this.dir, 'lage.json'), { force: true }) } catch { /* bleibt liegen */ } }
    this.news.push(`BoardLab wurde neu gestartet. ${why}; es ist kein Projekt offen. Der Stand liegt noch in ${to}. Das Projekt aus der zuletzt gespeicherten Datei öffnen und dem Nutzer das sagen.`)
  }

  private sig() {
    const { board: _b, savedBoard: _s, snaps, ...rest } = this.s.mark()
    return pack([rest, snaps.map(([n, x]) => [n, x.at, x.doc]), !!this.s.board && this.s.savedBoard === this.s.board])
  }
  /** Stand sichern, falls sich etwas geändert hat. Scheitert das, arbeitet das Werkzeug trotzdem weiter – gesagt wird es einmal. */
  save(tool: string) {
    try {
      const k = this.s.mark(), sig = this.sig()
      if (k.board === this.last.board && sig === this.last.sig) return
      if (!existsSync(join(this.dir, 'lebt'))) this.beat()
      const file = (b: Board) => {
        let f = this.files.get(b)
        if (!f) { f = `b${++this.seq}.gz`; replaceFile(join(this.dir, f), gzipSync(saveProject(b, this.version), { level: 1 })); this.files.set(b, f) }
        return f
      }
      const { board, savedBoard, snaps, ...rest } = k
      const l: Lage = {
        v: 1, version: this.version, zeit: Date.now(), werkzeug: tool, name: board?.name ?? '', teile: board?.footprints.length ?? 0, board: board ? file(board) : '', gespeichert: !!board && savedBoard === board, neu: this.fresh = /^(open|new)_project$/.test(tool) || (this.fresh && board === this.last.board),
        snaps: keep(snaps).map(([name, x]) => ({ ...x, name, board: file(x.board) })), rest
      }
      replaceFile(join(this.dir, 'lage.json'), pack(l))
      this.last = { board, sig }; this.warned = false
      if (l.gespeichert) for (const [f, d] of rest.homes ?? []) if (d === rest.docs && /^b\d+\.gz$/.test(basename(f)) && dirname(f) !== this.dir) this.settle(dirname(f), basename(f))
      const need = new Set([l.board, ...l.snaps.map(x => x.board)])
      for (const f of readdirSync(this.dir)) if (/^b\d+\.gz$/.test(f) && !need.has(f)) rmSync(join(this.dir, f), { force: true })
      // eine Platine, deren Datei weg ist, muss beim nächsten Mal neu geschrieben werden
      this.files = new WeakMap([...(board ? [[board, l.board] as const] : []), ...keep(snaps).map(([, x], i) => [x.board, l.snaps[i].board] as const)])
    } catch (e) {
      console.error('[BoardLab] Sitzungssicherung:', e)
      if (!this.warned) this.news.push(`Die Sicherung gegen Abstürze ist gerade nicht möglich (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}). Öfter mit save_project speichern.`)
      this.warned = true
    }
  }

  /** Aus einer früheren Sitzung geholt und hier gespeichert: Dort wird es nicht mehr angeboten */
  private settle(dir: string, board: string) {
    const l = readLage(dir); if (!l || inUse(dir) || !(l.board === board && !l.gespeichert || l.snaps.some(x => x.board === board && !x.done))) return
    replaceFile(join(dir, 'lage.json'), pack({ ...l, gespeichert: l.gespeichert || l.board === board, snaps: l.snaps.map(x => x.board === board ? { ...x, done: true } : x) }))
  }

  // ---------- Stände früherer Sitzungen ----------
  private earlier(): { dir: string; l: Lage }[] {
    let names: string[] = []; try { names = readdirSync(this.root) } catch { return [] }
    return names.filter(n => n !== this.id && !/-defekt-/.test(n)).map(n => join(this.root, n)).filter(d => !inUse(d)).flatMap(dir => { const l = readLage(dir); return holds(l) ? [...(l.board && !l.gespeichert && !l.neu ? [{ dir, l }] : []), ...loose(l).map(x => ({ dir, l: asOpen(l, x) }))] : [] }).sort((a, b) => b.l.zeit - a.l.zeit)
  }
  hint(): string {
    const all = this.earlier(), list = all.slice(0, 3)
    return list.length ? ` Aus früheren Gesprächen gibt es nicht gespeicherte Stände: ${list.map((x, i) => `„${plainName(x.l.name)}" vom ${when(x.l.zeit)} (path "letzte${i ? ' ' + (i + 1) : ''}")`).join(', ')}${all.length > 3 ? ` und ${all.length - 3} ältere` : ''}. Nur öffnen, wenn der Nutzer daran weiterarbeiten will.` : ''
  }
  open(which: string): string {
    const x = this.earlier()[Number(which) - 1]
    if (!x) throw new Error('Einen solchen nicht gespeicherten Stand gibt es nicht.' + this.hint())
    const docs = this.s.docs, files = this.s.mark(), taken = new Set(files.snaps.map(([n]) => n))
    const free = (n: string) => { let to = n; for (let i = 1; taken.has(to); i++) to = `${n} (früher${i > 1 ? ' ' + i : ''})`; taken.add(to); return to }
    // Zwischenstände zählen nach den Projekten jener Sitzung: die des geöffneten bekommen dessen neue Nummer, die übrigen eine eigene
    const l = { ...x.l, snaps: x.l.snaps.map(y => ({ ...y, name: free(y.name), doc: y.doc === undefined ? undefined : y.doc === x.l.rest.docs ? docs + 1 : -1 - y.doc })) }
    this.adopt(x.dir, l); this.s.docs = docs + 1; this.s.keepHomes(files, x.l.rest, join(x.dir, l.board))
    return `„${plainName(l.name)}", Stand ${when(l.zeit)} nach ${l.werkzeug}. ${this.state(l)}`
  }

  // ---------- Lebenszeichen und Aufräumen ----------
  private beat() { try { mkdirSync(this.dir, { recursive: true }); writeFileSync(join(this.dir, 'lebt'), String(process.pid)) } catch { /* nur Hilfe */ } }
}

type Hold = '' | 'pause' | 'stop'
/** Pause oder Anhalten merken: Ein Neustart ist kein „Fortsetzen" */
export function keepHold(id: string, on: Hold, root = sessionsDir()) {
  const f = join(root, id, 'halt')
  try { if (on) { mkdirSync(join(root, id), { recursive: true }); writeFileSync(f, on) } else rmSync(f, { force: true }) } catch (e) { console.error('[BoardLab] Anhalten merken:', e) }
}
export function keptHold(id: string, root = sessionsDir()): Hold { try { const v = readFileSync(join(root, id, 'halt'), 'utf8'); return v === 'pause' || v === 'stop' ? v : '' } catch { return '' } }
/** Im Haupt-Thread: Lebenszeichen, damit niemand sonst den Stand für verwaist hält */
export function keepAlive(id: string, root = sessionsDir()) {
  const f = join(root, id, 'lebt')
  setInterval(() => { try { writeFileSync(f, String(process.pid)) } catch { /* Ordner fehlt noch */ } }, BEAT).unref()
}
/** Ordentliches Ende: Ist nichts Ungespeichertes offen, braucht den Ordner niemand mehr */
export function closeSession(id: string, root = sessionsDir()) {
  const dir = join(root, id), l = readLage(dir)
  try { if (!holds(l)) rmSync(dir, { recursive: true, force: true }); else for (const f of ['lebt', 'halt']) rmSync(join(dir, f), { force: true }) } catch { /* räumt der nächste auf */ }
}
/** Alte Stände löschen: nach 14 Tagen, und ab 500 MB die ältesten zuerst; nie einen, mit dem gerade jemand arbeitet */
export function tidy(root = sessionsDir(), now = Date.now(), maxBytes = MAX_BYTES): string[] {
  const gone: string[] = []
  let names: string[] = []; try { names = readdirSync(root) } catch { return gone }
  const all = names.map(n => {
    const dir = join(root, n); let size = 0, at = 0, bare = true
    try { for (const f of readdirSync(dir)) { const s = statSync(join(dir, f)); size += s.size; if (f !== 'lebt') { at = Math.max(at, s.mtimeMs); bare = false } } } catch { /* kein Ordner */ }
    return { n, dir, size, bare, at: at || mtime(dir), kept: !holds(readLage(dir)) }
  }).filter(x => !inUse(x.dir)).sort((a, b) => Number(b.kept) - Number(a.kept) || a.at - b.at)
  let sum = all.reduce((s, x) => s + x.size, 0)
  for (const x of all) if (now - x.at > DAYS * 864e5 || sum > maxBytes || (x.bare && now - x.at > 864e5)) try { rmSync(x.dir, { recursive: true, force: true }); gone.push(x.n); sum -= x.size } catch { /* gesperrt: nächstes Mal */ }
  return gone
}
