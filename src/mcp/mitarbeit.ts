// Der eigenständige MCP-Server arbeitet am Projekt des BoardLab-Fensters mit, sobald der Nutzer zugestimmt hat (net/gemeinsam.ts).
// Ohne Fenster, ohne Zustimmung und mit einem älteren Fenster bleibt es bei der eigenen Kopie. Grundsätze: Nie ohne Zustimmung etwas an
// einem Projekt des Nutzers ändern, nie Arbeit verlieren, und Claude erfährt jeden Wechsel zwischen Fenster und eigener Kopie.
import { resolve } from 'node:path'
import { NOTES } from './calcTools'
import { Blocked, blockedText, NotTaken, together, type TogetherSet, type TogetherState } from '../assistant/together'
import { loadProject, saveProject } from '../core/edit/project'
import type { Board } from '../core/model'
import type { Asked, DeskDone, DeskPick, DeskPut, DeskState, JoinAnswer, Refused } from '../net/gemeinsam'
import { plainName } from '../net/namen'
import type { Kept, Session } from './session'

/** So lange wartet ein Werkzeug auf die Zustimmung (ms); danach sagt es Claude, dass der Nutzer klicken muss */
export const CONSENT_MS = Math.max(200, Number(process.env.BOARDLAB_ZUSTIMMUNG_MS) || 20_000)
/** So lange darf das Fenster zum Antworten brauchen (ms) */
const ANSWER_MS = Math.max(200, Number(process.env.BOARDLAB_ANTWORT_MS) || 15_000)
/** Nahm das Fenster den Stand nicht an, wird es so lange nicht wieder versucht (ms); open_boardlab versucht es sofort */
const QUIET_MS = 5 * 60_000
/** Werkzeuge, mit denen Arbeit an einem Projekt beginnt: Dafür geht BoardLab von selbst auf */
const OPENERS = new Set(['open_project', 'new_project', 'build_design'])

/** Antwort auf „join": dazu, ob es überhaupt ein Fenster gibt. keins = keins offen, alt = nur ältere, die bloß zusehen können */
export type Joined = (JoinAnswer | { state: 'keins' | 'alt'; free: false; name: '' }) & { /** dafür gestartet */ started?: boolean; /** warum BoardLab nicht aufging */ why?: string }
export type DeskCall = (op: Asked['op'], a: object, ms?: number) => Promise<unknown>
/** gone = zu, slow = antwortet nicht, fail = meldet einen Fehler, big = Platine zu groß, stop = Aufruf abgebrochen; sonst Refused */
export class Away extends Error { constructor(readonly kind: 'gone' | 'slow' | 'fail' | 'big' | 'stop' | Refused['refused'], message: string) { super(message); this.name = 'Away' } }
const OVER: Record<Refused['refused'], string> = {
  nein: 'Der Nutzer hat die gemeinsame Arbeit im Fenster beendet.', neu: 'Das BoardLab-Fenster hat neu geladen oder die gemeinsame Arbeit beendet; das Projekt ist dort nicht mehr freigegeben.',
  absturz: 'Die Oberfläche von BoardLab ist abgestürzt. Der Nutzer sieht dort eine Meldung und kann „Oberfläche neu starten" wählen; was zuletzt gesichert wurde, bietet die Startseite danach an.',
  anderes: 'Der Nutzer hat im BoardLab-Fenster ein anderes Projekt geöffnet.', gespraech: 'Ein anderes Gespräch mit einer KI hat im BoardLab-Fenster ein anderes Projekt geöffnet.', zu: 'Im BoardLab-Fenster ist das Projekt nicht mehr offen.'
}
const CUT = 'open_boardlab versucht es noch einmal.'

class Refusal extends Error {}

export class Mitarbeit {
  /** arbeitet gerade am Projekt des Fensters */
  on = false
  private told = false
  /** Der Nutzer hat nur erlaubt, sein offenes Projekt zu ersetzen: Es wird nicht gelesen, und scheitert das Werkzeug, erlischt die Erlaubnis */
  private swapping = false
  private quietUntil = 0
  /** so oft nacheinander kam keine Antwort bzw. wurde ein Ergebnis nicht angenommen */
  private silent = 0
  private refused = 0
  private news: string[] = []
  /** Dateien, die Claude selbst ins Fenster gebracht oder dort angelegt hat */
  private readonly brought = new Set<string>()
  private readonly core
  constructor(private readonly s: Session, private readonly call: DeskCall) {
    this.core = together(s, { get: have => this.get(have), set: (b, i) => this.put(b, i) }, true)
  }
  /** „Eigene Kopie" gewählt: nicht noch einmal fragen, außer Claude ruft open_boardlab auf. Gilt auch nach einem Neustart des Servers */
  private get declined() { return this.s.window.declined }
  private set declined(v: boolean) { this.s.window.declined = v }
  /** Version des Fensters, aus der gerade gerechnet wird */
  get version() { return this.core.version }
  takeNews() { return this.news.splice(0) }

  // ---------- Leitung ----------
  private async ask<T>(op: Asked['op'], a: object, ms = ANSWER_MS): Promise<T> {
    const r = await this.call(op, a, ms) as T | Refused
    if (r && typeof r === 'object' && 'refused' in r) throw new Away(r.refused, OVER[r.refused] ?? OVER.neu)
    return r as T
  }
  private async get(have: number): Promise<TogetherState> {
    const r = await this.ask<DeskState | { none: true }>('get', { have })
    if ('none' in r) return { version: -1, board: null }
    const { text, ...rest } = r
    // Datei des Nutzers: Nach dem Ende der gemeinsamen Arbeit darf nichts mehr in sie geschrieben werden
    if (r.file && !this.brought.has(r.file.toLowerCase()) && !this.s.window.files.includes(r.file)) this.s.window.files.push(r.file)
    try { return { ...rest, ...(text !== undefined ? { board: loadProject(text) } : {}) } } catch (e) { throw new Away('fail', `Der Stand aus dem Fenster ließ sich nicht lesen (${(e as Error).message}).`) }
  }
  private async put(b: Board, i: { tool: string; fresh: boolean; base?: number }): Promise<TogetherSet> {
    const s = this.s, first = !i.tool, other = first || i.fresh, file = other && /\.boardlab$/i.test(s.file) ? s.file : ''
    let text: string; try { text = saveProject(b) } catch { throw new Away('big', 'Die Platine ist zu groß für die gemeinsame Arbeit im Fenster.') }
    const r = await this.ask<DeskDone>('put', { text, tool: i.tool, fresh: i.fresh, ...(i.base !== undefined ? { base: i.base } : {}), first, file, ...(file && s.stamp ? { stamp: s.stamp } : {}), source: other ? s.file : '', saved: s.savedBoard === b, clean: s.untouched(b) } satisfies DeskPut, 2 * ANSWER_MS)
    s.shared = b; if (file) this.brought.add(file.toLowerCase())
    return r as TogetherSet
  }

  // ---------- Dazukommen ----------
  /** hard = den Nutzer fragen und, wenn kein Fenster offen ist, BoardLab starten (launch) */
  private async join(tool: string, hard: boolean, launch: boolean, force = false, check?: () => void): Promise<Joined['state']> {
    const s = this.s, was = !!s.shared && s.shared === s.board
    if (!force && Date.now() < this.quietUntil) return 'voll'
    // Kann es ohnehin nicht gehen (falscher Pfad), wird der Nutzer nicht erst gefragt
    check?.()
    let r: Joined
    try { r = await this.call('join', { soft: !hard, tool, wait: hard ? CONSENT_MS : 0, launch, force }, ANSWER_MS) as Joined }
    // Ein Fenster, das nicht antwortet, hält die Arbeit an der eigenen Kopie nicht auf
    catch (e) { if (!(e instanceof Away) || e.kind === 'stop') throw e; this.quietUntil = Date.now() + 60_000; if (hard || was) this.news.push(`${e.message} Es geht mit einer eigenen Kopie weiter, das Fenster zeigt sie nicht von selbst.`); if (was) this.forget(); return 'keins' }
    if (r.state === 'ja' && r.swap) { if (was) this.forget(); this.swapping = true; return 'ja' }
    if (r.state === 'ja') {
      // Fenster und Server neu gestartet: Hier bleibt die Kopie, die Datei gehört dem Nutzer
      if (was && r.free && s.window.files.length) this.forget()
      this.on = true; this.silent = this.refused = 0
      // Nach einem Neustart des Servers oder einer kurzen Unterbrechung: Es ist noch dasselbe Projekt
      const same = !!r.was && !r.free && was
      this.core.begin(same)
      if (r.started) this.news.push('BoardLab ist aufgegangen. Der Nutzer sieht dort jeden Schritt und kann mitarbeiten.')
      const own = s.board
      try {
        if (r.free) { if (s.board) await this.core.first() }
        else {
          const left = s.board && !same ? s.leave().previous_project : ''
          await this.core.pull()
          if (!s.window.files.length) s.window.files.push('')   // Projekt des Nutzers, auch wenn es noch keine Datei hat
          if (left) this.news.push(left)
          if (own && !same) s.switched()
          if (!same) this.news.push(`Du arbeitest jetzt am Projekt „${plainName(s.board?.name)}" im BoardLab-Fenster. Jede Änderung ist dort ein Rückgängig-Schritt; der Nutzer kann gleichzeitig selbst ändern.`)
        }
      } catch (e) {
        if (e instanceof Away && e.kind === 'stop') { this.on = false; await this.call('leave', {}, 3000).catch(() => undefined); throw e }
        // Einmal sagen, dann in Ruhe an der eigenen Kopie weiter: Sonst scheiterte jeder Aufruf daran, auch save_project
        this.on = false; this.quietUntil = Date.now() + QUIET_MS
        if (same) this.forget(); else s.shared = null
        await this.call('leave', {}, 3000).catch(() => undefined)
        this.news.push(`${(e as Error).message} Das Fenster und du arbeiten darum nicht zusammen. ${s.board ? 'Es geht mit deiner eigenen Kopie weiter, gespeichert wird sie mit save_project.' : 'Der Nutzer kann sein Projekt speichern und dir die Datei nennen (open_project).'} Dem Nutzer sagen. ${CUT}`)
        return 'keins'
      }
      return 'ja'
    }
    // Der Server hat neu gestartet, und dazwischen endete die gemeinsame Arbeit
    if (was && (r.state !== 'keins' && r.state !== 'alt' || s.window.files.length)) { const file = s.file; this.forget(); if (file) this.news.push(`Die gemeinsame Arbeit im BoardLab-Fenster ist vorbei. ${this.copy('')} ${file} gehört dem Nutzer.`) }
    if (r.state === 'nein') { if (!this.declined) this.news.push('Der Nutzer möchte, dass du an einer eigenen Kopie arbeitest. Sein Projekt im BoardLab-Fenster bleibt unberührt; gespeichert wird mit save_project.'); this.declined = true }
    if (r.state === 'keins' && r.why && !this.told) { this.told = true; this.news.push(`BoardLab ist nicht aufgegangen (${r.why}). Es geht ohne Fenster weiter, gespeichert wird mit save_project. Dem Nutzer sagen, dass er BoardLab selbst öffnen kann.`) }
    if (r.state === 'offen') throw this.waits(tool)
    return r.state
  }
  private waits(tool: string) { return new Error(`${tool} wurde noch nicht ausgeführt: Im BoardLab-Fenster ist schon etwas offen oder wartet noch auf den Nutzer, und er muss dort oben in der Leiste zustimmen („Erlauben") oder „Eigene Kopie" wählen. Es wurde nichts geändert. Sag ihm das und ruf ${tool} danach noch einmal auf.`) }
  /** Bei bestehender Mitarbeit: Darf tool das offene Projekt ersetzen? Claudes eigenes ja, eines des Nutzers nur nach seinem Ja dazu */
  private async maySwap(tool: string): Promise<void> {
    const r = await this.ask<JoinAnswer>('join', { soft: false, tool, swap: true, wait: CONSENT_MS }, ANSWER_MS)
    if (r.state === 'ja') { this.swapping = !!r.swap; return }
    if (r.state === 'offen') throw this.waits(tool)
    throw new Refusal(`Der Nutzer möchte sein offenes Projekt behalten. Daran kannst du weiterarbeiten. Etwas Neues nur, wenn er es im Gespräch ausdrücklich will.`)
  }
  /** Ab jetzt eine eigene Kopie: Die Datei im Fenster gehört dem Nutzer */
  private forget() { this.on = false; this.silent = this.refused = 0; this.s.letGo() }
  private copy(tool: string) { const b = this.s.board; return b ? `„${plainName(b.name)}" hast du mit dem letzten Stand als eigene Kopie${tool ? `, samt dem Ergebnis von ${tool}` : ''}. Sie ist noch nicht gespeichert; save_project legt dafür eine neue Datei an.` : '' }
  /**
   * Das Fenster gehört nicht mehr dazu. ran = das Werkzeug hat schon gerechnet; sonst wirft es, wenn Claude erst Bescheid wissen muss.
   * Hat Claude das Projekt selbst begonnen und geht nur das Fenster zu, bleibt es bei seiner Datei.
   */
  private async lost(e: Away, tool: string, ran: boolean): Promise<void> {
    const s = this.s, file = s.file, keep = e.kind === 'gone' && !s.window.files.length, left = ran ? tool : ''
    let copy: string
    if (keep) {
      const saved = s.savedBoard && s.savedBoard === s.board
      this.on = false; s.shared = null
      copy = s.board ? `„${plainName(s.board.name)}" hast du mit dem letzten Stand als eigene Kopie${ran ? `, samt dem Ergebnis von ${tool}` : ''}. Sie ist ${saved ? `in ${file} gespeichert` : 'noch nicht gespeichert (save_project)'}.` : ''
    } else { this.forget(); copy = this.copy(left) + (file ? ` ${file} gehört dem Nutzer und bleibt, wie sie ist.` : '') }
    if (e.kind === 'gone') { this.news.push(`${e.message} ${copy} Es geht ohne Fenster weiter; dem Nutzer sagen. open_boardlab ${/abgerissen/.test(e.message) ? 'verbindet neu' : 'öffnet es wieder'}.`); return }
    if (e.kind === 'nein') { this.declined = true; this.news.push(`${e.message} ${copy} Das Fenster zeigt weitere Änderungen nicht.`); return }
    if (e.kind === 'slow' || e.kind === 'fail' || e.kind === 'big') {
      this.quietUntil = Date.now() + QUIET_MS
      await this.call('leave', {}, 3000).catch(() => undefined)
      this.news.push(`${e.message} Es geht jetzt ohne das Fenster weiter. ${copy} Das Fenster zeigt weitere Änderungen nicht. Dem Nutzer sagen. ${CUT}`); return
    }
    const text = `${e.message} Dort wurde nichts geändert. ${copy} Frag den Nutzer, womit es weitergeht: ${e.kind === 'zu' ? '' : 'open_boardlab bittet ihn um Mitarbeit an dem, was dort jetzt offen ist, '}${s.board ? 'weitere Aufrufe arbeiten an deiner Kopie' : 'ohne Fenster beginnt open_project oder new_project etwas Eigenes'}.`
    if (ran) this.news.push(text); else throw new Error(`${tool} wurde nicht ausgeführt: ${text}`)
  }

  // ---------- um jedes Werkzeug ----------
  /** Vor dem Werkzeug: Stand des Fensters holen oder dazukommen */
  async before(tool: string, check?: () => void): Promise<void> {
    if (tool === 'open_boardlab') return
    if (this.on) {
      try { await this.core.pull(); this.silent = 0; if (!OPENERS.has(tool)) return; check?.(); await this.maySwap(tool); return } catch (e) {
        if (e instanceof Refusal) throw new Error(`${tool} wurde nicht ausgeführt: ${e.message}`)
        if (!(e instanceof Away) || e.kind === 'stop') throw e
        // Hängt das Fenster, ist ein zweiter Versuch sinnvoll, ein dritter nicht. Speichern geht immer gleich
        if ((e.kind === 'slow' || e.kind === 'fail') && ++this.silent < 2 && tool !== 'save_project') throw new Error(`${tool} wurde nicht ausgeführt: ${e.message} Vielleicht rechnet es noch oder ein Dialog ist offen; dem Nutzer sagen. ${tool} noch einmal aufrufen: Antwortet das Fenster dann immer noch nicht, geht es mit einer eigenen Kopie des letzten Stands weiter. save_project speichert sie sofort.`)
        // Zum Speichern genügt die Kopie, auch wenn im Fenster inzwischen etwas anderes offen ist
        await this.lost(e, tool, tool === 'save_project')
        return
      }
    }
    // easyeda_check zeigt die Platine aus EasyEDA: Beim ersten Mal geht BoardLab dafür auf, danach ändert es das offene Projekt
    const opens = OPENERS.has(tool) || tool === 'easyeda_check' && !this.s.board
    // Ohne eigenes Projekt gibt es noch nichts zu zeigen; braucht das Werkzeug eines, fragt needed() nach dem des Fensters
    if (this.declined && !(this.s.shared && this.s.shared === this.s.board) || !opens && !this.s.board) return
    await this.join(tool, opens, opens, false, opens ? check : undefined)
  }
  /** Das Werkzeug braucht ein Projekt, und es ist keines offen: nach dem im Fenster fragen. true = jetzt ist eines da */
  async needed(tool: string): Promise<boolean> {
    if (this.on || this.declined) return false
    return await this.join(tool, true, false) === 'ja' && !!this.s.board
  }
  /** Nach dem Werkzeug: Ergebnis ins Fenster */
  async after<T>(tool: string, changes: boolean, before: Kept, out: T): Promise<T> {
    if (this.swapping && !this.on) return this.swap(tool, before, out)
    if (!this.on) return out
    if (tool === 'project_summary' && out && typeof out === 'object') return { ...out, window: 'im BoardLab-Fenster des Nutzers offen', ...await this.picked() }
    if (!changes || !this.s.board || this.s.board === before.board) return out
    // Ein Zwischenstand eines anderen Projekts: Dass er das offene ersetzt, zeigt sich erst jetzt
    if (!this.swapping && this.s.docs !== before.docs && !OPENERS.has(tool)) try { await this.maySwap(tool) } catch (e) { if (e instanceof Away && e.kind !== 'stop') { await this.lost(e, tool, true); return out } this.s.reset(before); this.core.begin(true); throw e instanceof Refusal ? new NotTaken(`${tool} wurde nicht ausgeführt: ${e.message}`) : e }
    this.swapping = false
    try { const r = await this.core.push(tool, before.board, before.docs, out); this.refused = 0; return r } catch (e) {
      if (NOTES.has(tool) && (e instanceof Blocked || e instanceof NotTaken)) { this.s.reset(before); this.core.begin(true); return out }
      if (e instanceof Blocked) { const kept = this.s.takeBack(tool, before); this.core.begin(true); throw new NotTaken(blockedText(e.message, tool, kept)) }
      if (!(e instanceof Away)) throw e
      if (e.kind === 'stop' || (e.kind === 'slow' || e.kind === 'fail') && ++this.refused < 2) {
        // Ob es noch ankommt, ist offen: Das Ergebnis bleibt als Zwischenstand, der nächste Aufruf holt, was im Fenster gilt
        const kept = this.s.takeBack(tool, before); this.core.begin(true)
        throw new NotTaken(`${e.message} Ob das Ergebnis von ${tool} dort angekommen ist, zeigt project_summary; es liegt auch als Zwischenstand „${kept}" bereit. Nimmt das Fenster noch einmal nichts an, geht es mit einer eigenen Kopie weiter.`)
      }
      await this.lost(e, tool, true)
      return out
    }
  }
  /** Nach dem Ja zum Ersetzen: das neue Projekt an die Stelle des offenen */
  private async swap<T>(tool: string, before: Kept, out: T): Promise<T> {
    const s = this.s
    if (!s.board || s.board === before.board) return out
    this.swapping = false; this.on = true; this.silent = this.refused = 0; this.core.begin()
    try { await this.core.first(tool); return out } catch (e) {
      this.on = false; await this.call('leave', {}, 3000).catch(() => undefined)
      if (e instanceof Blocked) { const kept = s.takeBack(tool, before); throw new NotTaken(blockedText(e.message, tool, kept)) }
      if (e instanceof Away && e.kind === 'stop') throw e
      s.shared = null; this.news.push(`${(e as Error).message} Im Fenster wurde nichts ersetzt. ${this.copy(tool)} open_boardlab fragt den Nutzer noch einmal.`)
      return out
    }
  }
  /** Der Aufruf ist vorbei: Eine nicht genutzte Erlaubnis zum Ersetzen gilt nicht weiter */
  async settle(): Promise<void> { if (!this.swapping) return; this.swapping = false; await this.call('leave', { swap: true, held: this.on }, 3000).catch(() => undefined) }
  /** save_project: in die Datei des Fensters, damit Datei, Sperre und „gespeichert" dort stimmen */
  async save(a: { path?: string; overwrite?: boolean }): Promise<unknown> {
    const s = this.s
    if (!this.on) return s.saveProject(a)
    const here = /\.boardlab$/i.test(s.file) ? s.file : '', own = !!here && (!a.path?.trim() || resolve(s.files.home(), a.path.trim()).toLowerCase() === resolve(here).toLowerCase())
    const to = own ? '' : s.saveTarget(a)
    let r: { file: string } | { why: string }
    try { r = await this.ask('save', { path: to }, 2 * ANSWER_MS) } catch (e) {
      if (!(e instanceof Away) || e.kind === 'stop') throw e
      // Die Arbeit muss sich immer sichern lassen: dann als eigene Datei
      await this.lost(e, 'save_project', true)
      return s.saveProject(a)
    }
    if ('why' in r) throw new Error(`Nicht gespeichert: ${r.why}`)
    this.brought.add(r.file.toLowerCase()); s.savedAs(r.file, s.need()); this.core.savedTo(r.file)
    const moved = !!here && resolve(here).toLowerCase() !== resolve(r.file).toLowerCase()
    return { saved: r.file, hint: moved ? `Das Projekt im BoardLab-Fenster gehört jetzt zu dieser Datei: Strg+S des Nutzers schreibt ab jetzt nach ${r.file}, nicht mehr nach ${here}. Das dem Nutzer sagen.` : 'Im BoardLab-Fenster gespeichert; Strg+S des Nutzers schreibt in dieselbe Datei.' }
  }
  private async picked(): Promise<{ selected_parts?: string[]; selected_nets?: string[] }> {
    try { const p = await this.ask<DeskPick>('pick', {}, 3000); return { ...(p.refs?.length ? { selected_parts: p.refs } : {}), ...(p.nets?.length ? { selected_nets: p.nets } : {}) } } catch { return {} }
  }
  /** open_boardlab */
  async open(): Promise<unknown> {
    this.declined = false; this.told = false; this.quietUntil = 0
    if (this.on) try { await this.core.pull() } catch (e) { if (!(e instanceof Away) || e.kind === 'stop') throw e; await this.lost(e, 'open_boardlab', true); if (e.kind === 'slow' || e.kind === 'fail') return { window: false, note: 'Das BoardLab-Fenster antwortet nicht; gearbeitet wird an einer eigenen Kopie.' } }
    let st: Joined['state'] = 'ja'
    if (!this.on) st = await this.join('open_boardlab', true, true, true)
    if (st !== 'ja' && st !== 'keins') { try { await this.call('show', {}, 3000) } catch { /* nur Komfort */ } }
    if (!this.on) return { window: false, note: st === 'nein' ? 'Der Nutzer möchte, dass du an einer eigenen Kopie arbeitest.' : st === 'alt' ? 'Das offene BoardLab-Fenster ist eine ältere Fassung: Es kann nur zusehen.' : Date.now() < this.quietUntil ? 'Das BoardLab-Fenster macht gerade nicht mit, der Grund steht dabei; gearbeitet wird an einer eigenen Kopie.' : 'Es ist kein BoardLab-Fenster dabei; gearbeitet wird an einer eigenen Kopie.' }
    try { await this.call('show', {}, 3000) } catch { /* nur Komfort */ }
    const s = this.s
    return { window: true, project: s.board ? { name: plainName(s.board.name), file: s.file || null, components: s.board.footprints.filter(f => f.ref).length, saved: s.savedBoard === s.board } : null, ...await this.picked(), hint: s.board ? 'Alle Werkzeuge arbeiten jetzt an diesem Projekt.' : 'Das Fenster ist leer: open_project, new_project oder build_design zeigt dort das Projekt.' }
  }
}
