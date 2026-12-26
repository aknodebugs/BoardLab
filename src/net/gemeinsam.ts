// Gemeinsame Arbeit am offenen Projekt: was über die Leitung zwischen Fenster und MCP-Server (liveView.ts) gefragt und geantwortet
// wird, und die Zustimmung des Nutzers. Das Fenster besitzt das Projekt; der Server holt vor jedem Werkzeug den Stand und gibt das
// Ergebnis zurück. Gefragt wird nur ein Gegenüber, das das kann (JOINT_VERSION in der Anmeldung); mit allen anderen bleibt es beim Zusehen.

import { plainName } from './namen'

/** Ab dieser Fassung der Leitung geht gemeinsames Arbeiten */
export const JOINT_VERSION = 2

/** Werkzeuge, die ein anderes Projekt an die Stelle des offenen setzen: Ein Ja dazu gilt nur für dieses eine Mal */
export const SWAPS = /^(open_project|new_project|build_design)$/

/** Was im Fenster offen ist. open = dort liegt schon etwas des Nutzers (nicht: der gezeigte Stand genau dieser Sitzung) */
export interface DeskLook { open: boolean; /** lädt gerade eine Datei */ busy: boolean; name: string; /** Kennung des offenen Projekts, '' = keins */ doc: string; /** kein Projekt offen, obwohl `open` gilt (Dialog, Sicherung) */ empty?: boolean; /** nicht wiederhergestellte Arbeit auf der Startseite */ kept?: string }
/** Stand im Fenster; text fehlt, wenn sich seit Version `have` nichts geändert hat. saved = steht so in file, clean = seit dem Öffnen nicht geändert */
export interface DeskState { version: number; doc: string; name: string; parts: number; file: string; saved: boolean; clean: boolean; /** so sah file aus, als das Fenster sie zuletzt gelesen oder geschrieben hat */ stamp?: FileStamp; text?: string }
/** Neuer Stand von Claude. first = beim Dazukommen (das Fenster ist leer), file = Projektdatei, nur bei first und fresh (ein anderes Projekt) */
export interface DeskPut { text: string; tool: string; fresh: boolean; base?: number; first?: boolean; file?: string; /** Datei, aus der ein anderes Projekt geöffnet wurde (auch KiCad …): Neben ihr liegen seine 3D-Modelle */ source?: string; /** so sah `file` aus, als der Server sie gelesen oder geschrieben hat */ stamp?: FileStamp; saved?: boolean; clean?: boolean }
/** Stand einer Datei: Ändert sie danach jemand anderes, fällt es vor dem Überschreiben auf */
export interface FileStamp { mtime: number; size: number; hash: string }
export type DeskDone = { version: number; doc: string; name: string; parts: number; file: string; /** am ersetzten Projekt wurde inzwischen weitergearbeitet */ replaced?: true; by?: 'gespraech' } | { conflict: true; /** Version, die jetzt gilt */ version?: number; /** ein anderes Gespräch war es, nicht der Nutzer */ by?: 'gespraech' } | /** nichts ersetzt: Das offene Projekt ließ sich nicht beiseitelegen */ { blocked: string } | { other: string }
export interface DeskPick { refs: string[]; nets: string[] }
/** Das Fenster, wie die Leitung es braucht (Hauptprozess: src/main/liveView.ts; nachgebildet in tests/gemeinsam.ts). id = Sitzung */
export interface LiveDesk {
  look(id: number): Promise<DeskLook>
  /** null = kein Projekt offen */
  get(id: number, have: number): Promise<DeskState | null>
  /** doc = Projekt, dem der Nutzer zugestimmt hat; ist ein anderes offen, geschieht nichts */
  put(id: number, doc: string, p: DeskPut): Promise<DeskDone>
  pick(id: number, doc: string): Promise<DeskPick | { other: string }>
  /** in die Datei des Projekts schreiben oder in path (vom Server geprüft); had = deren Fassung davor ist unter dieser Zustimmung schon gesichert; why = warum nicht */
  save(id: number, doc: string, path: string, had: (file: string) => boolean): Promise<{ file: string } | { why: string } | { other: string }>
  /** nach vorn holen */
  show(): void
}

/** Zustimmung: '' = nicht gefragt, frage = Leiste wartet auf den Nutzer */
export type Consent = '' | 'frage' | 'ja' | 'nein'
export type JoinState = 'ja' | 'nein' | /** noch keine Antwort */ 'offen' | /** nicht gefragt, im Fenster liegt schon etwas */ 'voll'
export interface JoinAnswer { state: JoinState; /** im Fenster ist nichts offen */ free: boolean; name: string; /** die Zustimmung bestand schon */ was?: true; /** nur das offene Projekt ersetzen, einmal: lesen oder ändern darf der Server es damit nicht */ swap?: true; /** an dem Projekt, das dort offen ist, arbeitet er weiter mit */ held?: true }
export type Asked = { op: 'join'; soft: boolean; tool: string; wait: number; /** Es geht darum, das offene Projekt durch ein anderes zu ersetzen */ swap?: boolean } | { op: 'get'; have: number } | ({ op: 'put' } & DeskPut) | { op: 'pick' } | { op: 'save'; path: string } | { op: 'show' } | /** Der Server arbeitet hier nicht mehr mit oder fragt nicht mehr. swap: nur die Frage oder das Ja zum Ersetzen fällt weg, die Mitarbeit am offenen Projekt bleibt */ { op: 'leave'; swap?: boolean }
/**
 * Warum es nicht weitergeht: nein = der Nutzer hat beendet, neu = Oberfläche neu geladen, absturz = sie ist abgestürzt, anderes/gespraech = der Nutzer bzw. ein
 * anderes Gespräch hat ein anderes Projekt geöffnet, zu = dort ist keins mehr offen. Dessen Name geht nicht hinaus: Er ist nicht freigegeben.
 */
export type Refused = { refused: 'nein' | 'neu' | 'absturz' | 'anderes' | 'gespraech' | 'zu' }
/** Was alle Sitzungen eines Fensters gemeinsam wissen: von wem der offene Stand zuletzt kam */
export interface DeskLog { put?: { id: number; doc: string; version: number }; swaps: Map<string, number> }

const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

/** So lange gilt ein Ja zum Ersetzen, wenn Claude es nicht nutzt (ms) */
const SWAP_MS = 5 * 60_000

/** Zustimmung und Anfragen einer Sitzung im Fenster. Gilt für das Projekt, bei dem der Nutzer zugestimmt hat, samt dem, was Claude daraus macht. */
export class Seat {
  consent: Consent = ''
  /** Das Ja gilt nur dafür, das offene Projekt einmal zu ersetzen */
  swap = false
  /** Nummer der Frage: Ein Klick gilt nur für die, die der Nutzer gesehen hat */
  n = 0
  /** Werkzeug, für das gefragt wird, und Name des Projekts in der Frage */
  tool = ''; asked = ''; kept = ''
  private askedDoc = ''
  private doc = ''
  private waiters = new Set<() => void>()
  private gone = false
  private why: Refused['refused'] = 'nein'
  constructor(private readonly id: number, private readonly desk: LiveDesk, private readonly changed: (p?: { name: string; parts: number }) => void, private readonly log: DeskLog = { swaps: new Map() }) {}

  /**
   * Ist das Projekt doc für diese Sitzung freigegeben? Die einzige Stelle, die das entscheidet: für jede Anfrage des Servers, für die
   * Leiste und für Hinweise samt Auswahl.
   */
  covers(doc: string) { return (this.consent === 'ja' && !this.swap || this.held) && doc === this.doc }
  /** Die Mitarbeit an doc besteht, während zusätzlich gefragt ist, ob Claude es ersetzen darf (oder das erlaubt ist) */
  held = false
  /** Hat diese Sitzung doc selbst angelegt oder geöffnet? Dann ersetzt sie es ohne neue Frage; ein Projekt des Nutzers nie */
  private own = false
  /** Das Ja zum Ersetzen ist verbraucht oder zurückgezogen: zurück zu dem, was vorher galt */
  private over(why: Refused['refused'] = 'neu') { if (this.held) { this.held = false; this.swap = false; this.set('ja') } else this.clear(why) }
  private busy = false
  /** Im Fenster ist jetzt doc offen: Zustimmung und Frage folgen sofort, ohne auf die nächste Anfrage zu warten */
  async opened(doc: string, /** Sitzung, deren Projekt das ist; sonst hat es der Nutzer geöffnet */ by = 0) {
    if (this.busy) return
    // Das Fenster war so lange beschäftigt, dass die Antwort nicht mehr kam: Übernommen hat es das Projekt trotzdem
    if (by === this.id && doc && (this.consent === 'ja' || this.held)) { this.swap = this.held = false; this.own = true; this.log.swaps.set(doc, this.id); this.doc = doc; if (this.consent !== 'ja') this.set('ja'); return }
    if ((this.consent === 'ja' || this.held) && doc !== this.doc) { this.leftFor(doc); return }
    if (this.consent !== 'frage' || doc === this.askedDoc) return
    const now = await this.desk.look(this.id)
    if (this.consent !== 'frage' || now.doc === this.askedDoc) return
    if (now.open) this.ask(this.tool, now); else this.unask()
  }
  /** Dateien, deren Fassung vor Claude unter dieser Zustimmung schon gesichert ist */
  private backed = new Set<string>()
  private expire?: ReturnType<typeof setTimeout>
  private grant(doc: string, swap: boolean, own = false) {
    if (!swap || !this.held) this.backed.clear()
    if (!swap) { this.held = false; this.own = own }
    this.doc = doc; this.swap = swap; clearTimeout(this.expire); this.set('ja')
    if (swap) { this.expire = setTimeout(() => { if (this.swap) this.over() }, SWAP_MS); (this.expire as { unref?: () => void }).unref?.() }
  }
  private set(c: Consent) { if (c !== 'ja') this.swap = false; if (!this.swap) clearTimeout(this.expire); this.consent = c; for (const w of [...this.waiters]) w(); this.changed() }
  /** Zustimmung oder Frage gilt nicht mehr: Oberfläche neu geladen, oder der Server hat sich zurückgezogen */
  clear(why: Refused['refused'] = 'neu') { if (this.consent === 'nein') return; this.held = this.own = false; this.doc = this.askedDoc = ''; this.why = why; if (this.consent) this.set('') }
  /** Niemand wartet mehr auf die Antwort */
  unask() { if (this.consent === 'frage' && this.held) this.over(); else if (this.consent === 'frage') { this.why = 'neu'; this.set('') } }
  end() { this.gone = true; clearTimeout(this.expire); for (const w of [...this.waiters]) w() }
  /** Antwort des Nutzers aus der Leiste. „Erlauben" gilt nur für das Projekt und das Vorhaben, das in der Frage stand */
  async decide(on: 'ja' | 'nein', n?: number) {
    if (n !== undefined && this.consent === 'frage' && n !== this.n) return
    // Nein zum Ersetzen: An dem offenen Projekt darf Claude weiter mitarbeiten
    if (on === 'nein' && this.held) { this.no = true; this.over(); return }
    if (on === 'nein') { this.why = 'nein'; this.set('nein'); return }
    if (this.consent !== 'frage') return
    const asked = this.n, now = await this.desk.look(this.id)
    // inzwischen steht dort eine andere Frage
    if (this.consent !== 'frage' || this.gone || this.n !== asked) return
    if (now.open && now.doc !== this.askedDoc) { this.ask(this.tool, now); return }
    this.grant(now.doc, this.swaps && now.open && !now.empty, !now.open || !!now.empty)
  }
  private no = false
  /** Geht es in der Frage ums Ersetzen? */
  swaps = false
  private ask(tool: string, now: DeskLook, swaps = this.swaps) { this.held = swaps && this.covers(now.doc); this.swap = this.no = false; this.swaps = swaps; this.n++; this.tool = tool; this.asked = plainName(now.name); this.kept = plainName(now.kept ?? ''); this.askedDoc = now.doc; this.set('frage') }

  private async join(a: Extract<Asked, { op: 'join' }>): Promise<JoinAnswer> {
    const until = Date.now() + Math.max(0, Math.min(40_000, a.wait)), swaps = !!a.swap || SWAPS.test(a.tool)
    const at = (r: JoinAnswer): JoinAnswer => this.held ? { ...r, held: true } : r
    for (;;) {
      const now = await this.desk.look(this.id)
      if (this.gone) return { state: 'offen', free: false, name: '' }
      if (now.busy) { if (a.soft || Date.now() > until) return { state: a.soft ? 'voll' : 'offen', free: false, name: '' }; await wait(200); continue }
      if (this.consent === 'ja' && this.swap && now.doc === this.doc) { if (!a.soft && a.tool === this.tool) return at({ state: 'ja', free: false, name: '', swap: true }); if (a.soft && !this.held) return { state: 'voll', free: false, name: '' } }
      if (this.covers(now.doc) && (a.soft || !swaps || this.own || !now.open || now.empty)) { if (!a.soft && this.held) this.over(); return { state: 'ja', free: now.empty ?? !now.open, name: plainName(now.name), was: true } }
      if (!now.open) { this.grant(now.doc, false, true); return { state: 'ja', free: true, name: '' } }
      if (a.soft) return { state: this.consent === 'nein' ? 'nein' : 'voll', free: false, name: '' }
      if (this.consent !== 'frage' || this.askedDoc !== now.doc || this.tool !== a.tool) this.ask(a.tool, now, swaps)
      await new Promise<void>(done => { const end = () => { if (this.consent === 'frage' && !this.gone && Date.now() < until) return; clearTimeout(t); this.waiters.delete(end); done() }, t = setTimeout(end, Math.max(0, until - Date.now()) + 5); this.waiters.add(end) })
      const c = this.consent as Consent
      if (this.no) { this.no = false; return { state: 'nein', free: false, name: '', held: true } }
      if (!c && this.why === 'absturz') throw new Error('Die Oberfläche von BoardLab ist abgestürzt.')
      if (c === 'nein') return { state: 'nein', free: false, name: '' }
      if (c !== 'ja') return at({ state: 'offen', free: false, name: '' })
    }
  }
  /** Der Nutzer hat ein anderes Projekt geöffnet: Dafür hat er nicht zugestimmt */
  private async left(): Promise<Refused> { const now = await this.desk.look(this.id).catch(() => null); return this.leftFor(now?.doc ?? '') }
  private leftFor(doc: string): Refused {
    const by = doc ? this.log.swaps.get(doc) : undefined
    this.why = !doc ? 'zu' : by !== undefined && by !== this.id ? 'gespraech' : 'anderes'; this.doc = ''; this.held = this.own = false; this.set('')
    return { refused: this.why }
  }
  /** Hat zuletzt ein anderes Gespräch diesen Stand geschickt? Sonst war es der Nutzer */
  private others(doc: string, version?: number) { const p = this.log.put; return !!p && p.id !== this.id && p.doc === doc && p.version === version }

  async answer(a: Asked): Promise<unknown> {
    if (a.op !== 'put') return this.reply(a)
    this.busy = true; try { return await this.reply(a) } finally { this.busy = false }
  }
  private async reply(a: Asked): Promise<unknown> {
    if (a.op === 'join') return this.join(a)
    if (a.op === 'show') { this.desk.show(); return {} }
    if (a.op === 'leave' && a.swap) { if (this.swap || this.consent === 'frage') this.over(); return {} }
    if (a.op === 'leave') { this.held = this.own = false; if (this.consent && this.consent !== 'nein') { this.why = 'neu'; this.set('') } this.doc = ''; return {} }
    if (this.consent !== 'ja' && !this.held) return { refused: this.why } satisfies Refused
    const other = a.op === 'put' && (a.fresh || !!a.first || SWAPS.test(a.tool)), once = this.swap && other
    if (this.swap && !once && !this.held) return { refused: 'neu' } satisfies Refused
    // Ein Projekt des Nutzers ersetzt niemand ohne eigenes Ja dazu, auch nicht bei bestehender Mitarbeit
    if (other && !once && !this.own) return { blocked: 'Der Nutzer hat nicht erlaubt, sein offenes Projekt zu ersetzen.' } satisfies DeskDone
    if (once) this.why = 'neu'
    if (a.op === 'get') {
      const s = await this.desk.get(this.id, a.have)
      if (!this.covers(s?.doc ?? '')) return this.left()
      if (s) this.changed({ name: s.name, parts: s.parts })
      return s ?? { none: true }
    }
    if (a.op === 'put') {
      const { op: _, ...p } = a, doc = this.doc
      let r: DeskDone; try { r = await this.desk.put(this.id, doc, p) } catch (e) { if (once) this.over(); throw e }
      // Das eine Mal ist vorbei, ob es geklappt hat oder nicht. Hat es geklappt, gehört das neue Projekt zur gemeinsamen Arbeit
      if (once && this.consent === 'ja') { if ('version' in r) { this.swap = this.held = false; clearTimeout(this.expire) } else if (!('other' in r)) this.over() }
      if (other && 'version' in r) this.own = true
      if ('other' in r) return this.left()
      if ('blocked' in r) return r
      if ('conflict' in r) return this.others(doc, r.version) ? { ...r, by: 'gespraech' } : r
      const by = r.replaced && this.log.put && this.log.put.id !== this.id && this.log.put.doc === doc && this.log.put.version === r.version - 1 ? { by: 'gespraech' as const } : {}
      if (r.doc !== doc) { this.log.swaps.set(r.doc, this.id); for (const k of this.log.swaps.keys()) if (this.log.swaps.size > 50) this.log.swaps.delete(k); else break }
      this.log.put = { id: this.id, doc: r.doc, version: r.version }
      // Zwischen Antwort und jetzt beendet (Mitarbeit beendet, neu geladen): Die Kennung des neuen Stands gibt nichts mehr frei
      if (this.consent === 'ja' || this.held) { this.doc = r.doc; this.changed({ name: r.name, parts: r.parts }) }
      return { ...r, ...by }
    }
    if (a.op === 'save') { const r = await this.desk.save(this.id, this.doc, a.path, f => this.backed.has(f.toLowerCase())); if ('file' in r) this.backed.add(r.file.toLowerCase()); return 'other' in r ? this.left() : r }
    const r = await this.desk.pick(this.id, this.doc)
    // Die Auswahl gehört zu dem Projekt, das jetzt offen ist
    return 'other' in r || !this.covers((await this.desk.look(this.id)).doc) ? this.left() : r
  }
}

const str = (v: unknown, n: number) => typeof v === 'string' ? v.slice(0, n) : '', num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : 0
const stampOf = (v: unknown): FileStamp | null => { const s = v as FileStamp | null; return s && num(s.mtime) && Number.isFinite(s.size) && /^[0-9a-f]{40}$/.test(str(s.hash, 40)) ? { mtime: s.mtime, size: s.size, hash: s.hash } : null }
/** Anfrage vom Server prüfen; null = unbekannt */
export function cleanAsk(op: unknown, v: unknown): Asked | null {
  const a = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  switch (op) {
    case 'join': return { op, soft: a.soft === true, tool: str(a.tool, 60), wait: num(a.wait), swap: a.swap === true }
    case 'get': return { op, have: num(a.have) }
    case 'put': return typeof a.text === 'string' ? { op, text: a.text, tool: str(a.tool, 60), fresh: a.fresh === true, first: a.first === true, file: str(a.file, 1000), source: str(a.source, 1000), ...(stampOf(a.stamp) ? { stamp: stampOf(a.stamp)! } : {}), saved: a.saved === true, clean: a.clean === true, ...(typeof a.base === 'number' ? { base: a.base } : {}) } : null
    case 'save': return { op, path: str(a.path, 1000) }
    case 'leave': return { op, swap: a.swap === true }
    case 'pick': case 'show': return { op }
    default: return null
  }
}
