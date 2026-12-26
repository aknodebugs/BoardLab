// Der eigenständige MCP-Server arbeitet am Projekt des BoardLab-Fensters mit, sobald der Nutzer zugestimmt hat (net/gemeinsam.ts).
// Ohne Fenster, ohne Zustimmung und mit einem älteren Fenster bleibt es bei der eigenen Kopie. Grundsätze: Nie ohne Zustimmung etwas an
// einem Projekt des Nutzers ändern, nie Arbeit verlieren, und Claude erfährt jeden Wechsel zwischen Fenster und eigener Kopie.
import { resolve } from 'node:path'
import { NotTaken, together, type TogetherSet, type TogetherState } from '../assistant/together'
import { loadProject, saveProject } from '../core/edit/project'
import type { Board } from '../core/model'
import type { Asked, DeskDone, DeskPick, DeskPut, DeskState, JoinAnswer, Refused } from '../net/gemeinsam'
import type { Session } from './session'

/** So lange wartet ein Werkzeug auf die Zustimmung (ms); danach sagt es Claude, dass der Nutzer klicken muss */
export const CONSENT_MS = Math.max(200, Number(process.env.BOARDLAB_ZUSTIMMUNG_MS) || 20_000)
/** Werkzeuge, mit denen Arbeit an einem Projekt beginnt: Dafür geht BoardLab von selbst auf */
const OPENERS = new Set(['open_project', 'new_project', 'build_design'])

/** Antwort auf „join": dazu, ob es überhaupt ein Fenster gibt. keins = keins offen, alt = nur ältere, die bloß zusehen können */
export type Joined = (JoinAnswer | { state: 'keins' | 'alt'; free: false; name: '' }) & { /** dafür gestartet */ started?: boolean; /** warum BoardLab nicht aufging */ why?: string }
export type DeskCall = (op: Asked['op'], a: object, ms?: number) => Promise<unknown>
export class Away extends Error { constructor(readonly kind: 'gone' | 'slow' | 'fail' | 'denied' | 'other', message: string, readonly project = '') { super(message); this.name = 'Away' } }

export class Mitarbeit {
  /** arbeitet gerade am Projekt des Fensters */
  on = false
  /** „Eigene Kopie" gewählt: nicht noch einmal fragen, außer Claude ruft open_boardlab auf */
  private declined = false
  private told = false
  private quietUntil = 0
  private news: string[] = []
  private readonly core
  constructor(private readonly s: Session, private readonly call: DeskCall) {
    this.core = together(s, { get: have => this.get(have), set: (b, i) => this.put(b, i) }, true)
  }
  /** Version des Fensters, aus der gerade gerechnet wird */
  get version() { return this.core.version }
  takeNews() { return this.news.splice(0) }

  // ---------- Leitung ----------
  private async ask<T>(op: Asked['op'], a: object, ms?: number): Promise<T> {
    const r = await this.call(op, a, ms) as T | Refused
    if (r && typeof r === 'object' && 'denied' in r) throw new Away('denied', 'Der Nutzer hat die gemeinsame Arbeit beendet.')
    if (r && typeof r === 'object' && 'other' in r) throw new Away('other', 'Der Nutzer hat ein anderes Projekt geöffnet.', (r as { other: string }).other)
    return r as T
  }
  private async get(have: number): Promise<TogetherState> {
    const r = await this.ask<DeskState | { none: true }>('get', { have })
    if ('none' in r) return { version: -1, board: null }
    const { text, ...rest } = r
    return { ...rest, ...(text !== undefined ? { board: loadProject(text) } : {}) }
  }
  private async put(b: Board, i: { tool: string; fresh: boolean; base?: number }): Promise<TogetherSet> {
    const s = this.s, first = !i.tool
    const r = await this.ask<DeskDone>('put', { text: saveProject(b), tool: i.tool, fresh: i.fresh, ...(i.base !== undefined ? { base: i.base } : {}), first, file: (first || i.fresh) && /\.boardlab$/i.test(s.file) ? s.file : '', source: first || i.fresh ? s.file : '', saved: s.savedBoard === b, clean: s.untouched(b) } satisfies DeskPut)
    s.shared = b
    return r as TogetherSet
  }

  // ---------- Dazukommen ----------
  /** hard = den Nutzer fragen und, wenn kein Fenster offen ist, BoardLab starten (launch) */
  private async join(tool: string, hard: boolean, launch: boolean, force = false): Promise<Joined['state']> {
    const s = this.s
    if (!hard && Date.now() < this.quietUntil) return 'voll'
    let r: Joined
    try { r = await this.call('join', { soft: !hard, tool, wait: hard ? CONSENT_MS : 0, launch, force }) as Joined }
    // Ein Fenster, das nicht antwortet, hält die Arbeit an der eigenen Kopie nicht auf
    catch (e) { if (!(e instanceof Away) || e.kind === 'other' || e.kind === 'denied') throw e; this.quietUntil = Date.now() + 60_000; if (hard) this.news.push(`${e.message} Es geht mit einer eigenen Kopie weiter, das Fenster zeigt sie nicht von selbst.`); return 'keins' }
    if (r.state === 'ja') {
      this.on = true
      // Nach einem Neustart des Servers oder einer kurzen Unterbrechung: Es ist noch dasselbe Projekt
      const same = !!r.was && !r.free && !!s.board && s.shared === s.board
      this.core.begin(same)
      if (r.started) this.news.push('BoardLab ist aufgegangen. Der Nutzer sieht dort jeden Schritt und kann mitarbeiten.')
      try {
        if (r.free) { if (s.board) await this.core.first() }
        else {
          if (s.board && !same) { const left = s.leave().previous_project; if (left) this.news.push(left); s.switched() }
          await this.core.pull()
          if (!same) this.news.push(`Du arbeitest jetzt am Projekt „${r.name}" im BoardLab-Fenster. Jede Änderung ist dort ein Rückgängig-Schritt; der Nutzer kann gleichzeitig selbst ändern.`)
        }
      } catch (e) { this.off(); throw e }
      return 'ja'
    }
    if (r.state === 'nein') { if (!this.declined) this.news.push('Der Nutzer möchte, dass du an einer eigenen Kopie arbeitest. Sein Projekt im BoardLab-Fenster bleibt unberührt; gespeichert wird mit save_project.'); this.declined = true }
    if (r.state === 'keins' && r.why && !this.told) { this.told = true; this.news.push(`BoardLab ist nicht aufgegangen (${r.why}). Es geht ohne Fenster weiter, gespeichert wird mit save_project. Dem Nutzer sagen, dass er BoardLab selbst öffnen kann.`) }
    if (r.state === 'offen') throw new Error(`${tool} wurde noch nicht ausgeführt: Im BoardLab-Fenster ist ${r.name ? `„${r.name}"` : 'schon etwas'} offen, und der Nutzer muss dort oben in der Leiste zustimmen („Erlauben") oder „Eigene Kopie" wählen. Es wurde nichts geändert. Sag ihm das und ruf ${tool} danach noch einmal auf.`)
    return r.state
  }
  private off() { this.on = false; this.s.shared = null }
  /** Das Fenster gehört nicht mehr dazu. ran = das Werkzeug hat schon gerechnet; sonst wirft es, wenn Claude erst Bescheid wissen muss. */
  private lost(e: unknown, tool: string, ran: boolean) {
    if (!(e instanceof Away) || e.kind === 'slow' || e.kind === 'fail') throw e
    const name = this.s.board?.name ?? '', file = this.s.file
    const copy = name ? ` „${name}" hast du mit dem letzten Stand als eigene Kopie${ran ? `, samt dem Ergebnis von ${tool}` : ''}. Sie ist ${this.s.savedBoard && this.s.savedBoard === this.s.board ? `in ${file} gespeichert` : 'noch nicht gespeichert (save_project)'}.` : ''
    this.off()
    if (e.kind === 'gone') { this.news.push(`Das BoardLab-Fenster ist zu.${copy} Es geht ohne Fenster weiter; dem Nutzer sagen. open_boardlab öffnet es wieder.`); return }
    if (e.kind === 'denied') { this.declined = true; this.news.push(`Der Nutzer hat die gemeinsame Arbeit im Fenster beendet.${copy} Das Fenster zeigt weitere Änderungen nicht.`); return }
    const now = e.project ? `Der Nutzer hat im BoardLab-Fenster ein anderes Projekt geöffnet („${e.project}")` : 'Im BoardLab-Fenster ist das Projekt nicht mehr offen'
    const text = `${now}; dort wurde nichts geändert.${copy} Frag ihn, womit es weitergeht: ${e.project ? `open_boardlab bittet ihn um Mitarbeit an „${e.project}", ` : ''}weitere Aufrufe arbeiten an deiner Kopie.`
    if (ran) this.news.push(text); else throw new Error(`${tool} wurde nicht ausgeführt: ${text}`)
  }

  // ---------- um jedes Werkzeug ----------
  /** Vor dem Werkzeug: Stand des Fensters holen oder dazukommen */
  async before(tool: string): Promise<void> {
    if (tool === 'open_boardlab') return
    if (this.on) { try { await this.core.pull(); return } catch (e) { this.lost(e, tool, false) } }
    const opens = OPENERS.has(tool)
    // Ohne eigenes Projekt gibt es noch nichts zu zeigen; braucht das Werkzeug eines, fragt needed() nach dem des Fensters
    if (this.declined || !opens && !this.s.board) return
    try { await this.join(tool, opens, opens) } catch (e) { this.lost(e, tool, false) }
  }
  /** Das Werkzeug braucht ein Projekt, und es ist keines offen: nach dem im Fenster fragen. true = jetzt ist eines da */
  async needed(tool: string): Promise<boolean> {
    if (this.on || this.declined) return false
    return await this.join(tool, true, false) === 'ja' && !!this.s.board
  }
  /** Nach dem Werkzeug: Ergebnis ins Fenster */
  async after<T>(tool: string, changes: boolean, before: Board | null, docs: number, out: T): Promise<T> {
    if (!this.on) return out
    if (tool === 'project_summary' && out && typeof out === 'object') return { ...out, window: 'im BoardLab-Fenster des Nutzers offen', ...await this.picked() }
    if (!changes || !this.s.board || this.s.board === before) return out
    try { return await this.core.push(tool, before, docs, out) } catch (e) {
      if (e instanceof Away && (e.kind === 'slow' || e.kind === 'fail')) {
        // Ob es noch ankommt, ist offen: Das Ergebnis bleibt als Zwischenstand, der nächste Aufruf holt, was im Fenster gilt
        const kept = this.s.keepResult(tool); this.s.board = before; this.core.begin(true)
        throw new NotTaken(`${e.message} Ob das Ergebnis von ${tool} dort angekommen ist, zeigt project_summary; es liegt auch als Zwischenstand „${kept}" bereit.`)
      }
      this.lost(e, tool, true)
      return out
    }
  }
  /** save_project: in die Datei des Fensters, damit Datei, Sperre und „gespeichert" dort stimmen */
  async save(a: { path?: string; overwrite?: boolean }): Promise<unknown> {
    const s = this.s
    if (!this.on) return s.saveProject(a)
    const here = /\.boardlab$/i.test(s.file) ? s.file : '', own = !!here && (!a.path?.trim() || resolve(s.files.home(), a.path.trim()).toLowerCase() === resolve(here).toLowerCase())
    const to = own ? '' : s.saveTarget(a)
    let r: { file: string } | { why: string }
    try { r = await this.ask('save', { path: to }) } catch (e) {
      this.lost(e, 'save_project', false)
      throw new Error('Nicht gespeichert: Das BoardLab-Fenster gehört nicht mehr dazu. save_project noch einmal aufrufen, dann wird deine Kopie gespeichert.')
    }
    if ('why' in r) throw new Error(`Nicht gespeichert: ${r.why}`)
    s.savedAs(r.file, s.need()); this.core.savedTo(r.file)
    return { saved: r.file, hint: 'Im BoardLab-Fenster gespeichert; Strg+S des Nutzers schreibt in dieselbe Datei.' }
  }
  private async picked(): Promise<{ selected_parts?: string[]; selected_nets?: string[] }> {
    try { const p = await this.ask<DeskPick>('pick', {}, 3000); return { ...(p.refs?.length ? { selected_parts: p.refs } : {}), ...(p.nets?.length ? { selected_nets: p.nets } : {}) } } catch { return {} }
  }
  /** open_boardlab */
  async open(): Promise<unknown> {
    this.declined = false; this.told = false; this.quietUntil = 0
    if (this.on) try { await this.core.pull() } catch (e) { this.lost(e, 'open_boardlab', true) }
    let st: Joined['state'] = 'ja'
    if (!this.on) try { st = await this.join('open_boardlab', true, true, true) } catch (e) { this.lost(e, 'open_boardlab', true); st = 'keins' }
    if (st !== 'ja' && st !== 'keins') { try { await this.call('show', {}, 3000) } catch { /* nur Komfort */ } }
    if (!this.on) return { window: false, note: st === 'nein' ? 'Der Nutzer möchte, dass du an einer eigenen Kopie arbeitest.' : st === 'alt' ? 'Das offene BoardLab-Fenster ist eine ältere Fassung: Es kann nur zusehen.' : 'Es ist kein BoardLab-Fenster dabei; gearbeitet wird an einer eigenen Kopie.' }
    try { await this.call('show', {}, 3000) } catch { /* nur Komfort */ }
    const s = this.s
    return { window: true, project: s.board ? { name: s.board.name, file: s.file || null, components: s.board.footprints.filter(f => f.ref).length, saved: s.savedBoard === s.board } : null, ...await this.picked(), hint: s.board ? 'Alle Werkzeuge arbeiten jetzt an diesem Projekt.' : 'Das Fenster ist leer: open_project, new_project oder build_design zeigt dort das Projekt.' }
  }
}
