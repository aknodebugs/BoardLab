// Gemeinsame Arbeit am offenen Projekt: was über die Leitung zwischen Fenster und MCP-Server (liveView.ts) gefragt und geantwortet
// wird, und die Zustimmung des Nutzers. Das Fenster besitzt das Projekt; der Server holt vor jedem Werkzeug den Stand und gibt das
// Ergebnis zurück. Gefragt wird nur ein Gegenüber, das das kann (JOINT_VERSION in der Anmeldung); mit allen anderen bleibt es beim Zusehen.

/** Ab dieser Fassung der Leitung geht gemeinsames Arbeiten */
export const JOINT_VERSION = 2

/** Was im Fenster offen ist. open = dort liegt schon etwas des Nutzers (nicht: der gezeigte Stand genau dieser Sitzung) */
export interface DeskLook { open: boolean; /** lädt gerade eine Datei */ busy: boolean; name: string; /** Kennung des offenen Projekts, '' = keins */ doc: string }
/** Stand im Fenster; text fehlt, wenn sich seit Version `have` nichts geändert hat. saved = steht so in file, clean = seit dem Öffnen nicht geändert */
export interface DeskState { version: number; doc: string; name: string; parts: number; file: string; saved: boolean; clean: boolean; text?: string }
/** Neuer Stand von Claude. first = beim Dazukommen (das Fenster ist leer), file = Projektdatei, nur bei first und fresh (ein anderes Projekt) */
export interface DeskPut { text: string; tool: string; fresh: boolean; base?: number; first?: boolean; file?: string; /** Datei, aus der ein anderes Projekt geöffnet wurde (auch KiCad …): Neben ihr liegen seine 3D-Modelle */ source?: string; saved?: boolean; clean?: boolean }
export type DeskDone = { version: number; doc: string; name: string; parts: number; file: string; /** der Nutzer hatte am ersetzten Projekt weitergearbeitet */ replaced?: true } | { conflict: true } | { other: string }
export interface DeskPick { refs: string[]; nets: string[] }
/** Das Fenster, wie die Leitung es braucht (Hauptprozess: src/main/liveView.ts; nachgebildet in tests/gemeinsam.ts). id = Sitzung */
export interface LiveDesk {
  look(id: number): Promise<DeskLook>
  /** null = kein Projekt offen */
  get(id: number, have: number): Promise<DeskState | null>
  /** doc = Projekt, dem der Nutzer zugestimmt hat; ist ein anderes offen, geschieht nichts */
  put(id: number, doc: string, p: DeskPut): Promise<DeskDone>
  pick(id: number): Promise<DeskPick>
  /** in die Datei des Projekts schreiben oder in path (vom Server geprüft); why = warum nicht */
  save(id: number, doc: string, path: string): Promise<{ file: string } | { why: string } | { other: string }>
  /** nach vorn holen */
  show(): void
}

/** Zustimmung: '' = nicht gefragt, frage = Leiste wartet auf den Nutzer */
export type Consent = '' | 'frage' | 'ja' | 'nein'
export type JoinState = 'ja' | 'nein' | /** noch keine Antwort */ 'offen' | /** nicht gefragt, im Fenster liegt schon etwas */ 'voll'
export interface JoinAnswer { state: JoinState; /** im Fenster ist nichts offen */ free: boolean; name: string; /** die Zustimmung bestand schon */ was?: true }
export type Asked = { op: 'join'; soft: boolean; tool: string; wait: number } | { op: 'get'; have: number } | ({ op: 'put' } & DeskPut) | { op: 'pick' } | { op: 'save'; path: string } | { op: 'show' }
/** Antworten statt eines Ergebnisses: Zustimmung fehlt oder der Nutzer hat ein anderes Projekt geöffnet */
export type Refused = { denied: true } | { other: string }

const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

/** Zustimmung und Anfragen einer Sitzung im Fenster. Gilt für das Projekt, bei dem der Nutzer zugestimmt hat, samt dem, was Claude daraus macht. */
export class Seat {
  consent: Consent = ''
  /** Werkzeug, für das gefragt wird, und Name des Projekts in der Frage */
  tool = ''; asked = ''
  private askedDoc = ''
  private doc = ''
  private waiters = new Set<() => void>()
  private gone = false
  constructor(private readonly id: number, private readonly desk: LiveDesk, private readonly changed: (p?: { name: string; parts: number }) => void) {}

  private set(c: Consent) { this.consent = c; for (const w of [...this.waiters]) w(); this.changed() }
  end() { this.gone = true; for (const w of [...this.waiters]) w() }
  /** Antwort des Nutzers aus der Leiste. „Erlauben" gilt nur für das Projekt, das in der Frage stand */
  async decide(on: 'ja' | 'nein') {
    if (on === 'nein') { this.set('nein'); return }
    if (this.consent !== 'frage') return
    const now = await this.desk.look(this.id)
    if (this.consent !== 'frage' || this.gone) return
    if (now.open && now.doc !== this.askedDoc) { this.ask(this.tool, now); return }
    this.doc = now.doc; this.set('ja')
  }
  private ask(tool: string, now: DeskLook) { this.tool = tool; this.asked = now.name; this.askedDoc = now.doc; this.set('frage') }

  private async join(a: Extract<Asked, { op: 'join' }>): Promise<JoinAnswer> {
    const until = Date.now() + Math.max(0, Math.min(40_000, a.wait))
    for (;;) {
      const now = await this.desk.look(this.id)
      if (this.gone) return { state: 'offen', free: false, name: '' }
      if (now.busy) { if (a.soft || Date.now() > until) return { state: a.soft ? 'voll' : 'offen', free: false, name: now.name }; await wait(200); continue }
      if (this.consent === 'ja' && now.doc === this.doc) return { state: 'ja', free: !now.open, name: now.name, was: true }
      if (!now.open) { this.doc = now.doc; this.set('ja'); return { state: 'ja', free: true, name: '' } }
      if (a.soft) return { state: this.consent === 'nein' ? 'nein' : 'voll', free: false, name: now.name }
      if (this.consent !== 'frage' || this.askedDoc !== now.doc || this.tool !== a.tool) this.ask(a.tool, now)
      await new Promise<void>(done => { const end = () => { if (this.consent === 'frage' && !this.gone && Date.now() < until) return; clearTimeout(t); this.waiters.delete(end); done() }, t = setTimeout(end, Math.max(0, until - Date.now()) + 5); this.waiters.add(end) })
      const c = this.consent as Consent
      if (c === 'nein') return { state: 'nein', free: false, name: now.name }
      if (c !== 'ja') return { state: 'offen', free: false, name: this.asked }
    }
  }
  /** Der Nutzer hat ein anderes Projekt geöffnet: Dafür hat er nicht zugestimmt */
  private left(name: string): Refused { this.doc = ''; this.set(''); return { other: name } }

  async answer(a: Asked): Promise<unknown> {
    if (a.op === 'join') return this.join(a)
    if (a.op === 'show') { this.desk.show(); return {} }
    if (this.consent !== 'ja') return { denied: true } satisfies Refused
    if (a.op === 'get') {
      const s = await this.desk.get(this.id, a.have)
      if ((s?.doc ?? '') !== this.doc) return this.left(s?.name ?? '')
      if (s) this.changed({ name: s.name, parts: s.parts })
      return s ?? { none: true }
    }
    if (a.op === 'put') {
      const { op: _, ...p } = a, r = await this.desk.put(this.id, this.doc, p)
      if ('other' in r) return this.left(r.other)
      if ('version' in r) { this.doc = r.doc; this.changed({ name: r.name, parts: r.parts }) }
      return r
    }
    if (a.op === 'save') { const r = await this.desk.save(this.id, this.doc, a.path); return 'other' in r ? this.left(r.other) : r }
    return this.desk.pick(this.id)
  }
}

const str = (v: unknown, n: number) => typeof v === 'string' ? v.slice(0, n) : '', num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : 0
/** Anfrage vom Server prüfen; null = unbekannt */
export function cleanAsk(op: unknown, v: unknown): Asked | null {
  const a = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  switch (op) {
    case 'join': return { op, soft: a.soft === true, tool: str(a.tool, 60), wait: num(a.wait) }
    case 'get': return { op, have: num(a.have) }
    case 'put': return typeof a.text === 'string' ? { op, text: a.text, tool: str(a.tool, 60), fresh: a.fresh === true, first: a.first === true, file: str(a.file, 1000), source: str(a.source, 1000), saved: a.saved === true, clean: a.clean === true, ...(typeof a.base === 'number' ? { base: a.base } : {}) } : null
    case 'save': return { op, path: str(a.path, 1000) }
    case 'pick': case 'show': return { op }
    default: return null
  }
}
