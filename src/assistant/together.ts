// Arbeiten an einem Projekt, das einer Oberfläche gehört: vor jedem Werkzeug ihren Stand holen, nach jeder Änderung das Ergebnis
// zurückgeben. Hat der Nutzer währenddessen selbst etwas geändert, gilt seine Änderung, und das Ergebnis bleibt als Zwischenstand.
// Benutzt vom Assistenten in der App (live.ts) und vom MCP-Server, wenn er im Fenster mitarbeitet (mcp/mitarbeit.ts).
import { dirname, isAbsolute } from 'node:path'
import type { Board } from '../core/model'
import type { Session } from '../mcp/session'
import type { FileStamp } from '../net/gemeinsam'

export interface TogetherState { version: number; board?: Board | null; file?: string; doc?: string; /** nur vom Fenster des MCP-Servers: steht so in file bzw. seit dem Öffnen nicht geändert */ saved?: boolean; clean?: boolean; stamp?: FileStamp }
export interface TogetherInfo { tool: string; fresh: boolean; base?: number }
export type TogetherSet = number | /** nicht ersetzt, weil sich das offene Projekt nicht beiseitelegen ließ */ { blocked: string } | { conflict: true; by?: 'gespraech' } | { version: number; replaced: true; by?: 'gespraech' } | { version: number; doc: string; file: string; replaced?: true; by?: 'gespraech' }
export interface TogetherBridge {
  get(have: number): Promise<TogetherState>
  set(board: Board, info: TogetherInfo): Promise<TogetherSet>
}
/** Ergebnis nicht übernommen; es liegt als Zwischenstand bereit, die Sitzung hat schon den richtigen Stand (nichts zurücksetzen) */
export class NotTaken extends Error { constructor(message: string) { super(message); this.name = 'NotTaken' } }
/** Das Fenster hat nichts ersetzt; die Sitzung setzt der Aufrufer zurück (mitarbeit.ts) */
export class Blocked extends Error { constructor(message: string) { super(message); this.name = 'Blocked' } }
export const blockedText = (why: string, tool: string, kept: string) => `Nicht übernommen: ${why} Offen ist weiter das bisherige Projekt; das Ergebnis von ${tool} liegt als Zwischenstand „${kept}". Dem Nutzer sagen: erst das offene Projekt speichern, dann ${tool} noch einmal aufrufen.`
/** Werkzeuge, nach denen ein anderes Projekt offen sein kann, obwohl die Oberfläche es am Namen allein nicht erkennt */
const SWAPS = new Set(['snapshot', 'open_project'])

/** strict (MCP-Server): Was nicht übernommen wurde, bleibt auch in der Sitzung nicht stehen */
export function together(session: Session, bridge: TogetherBridge, strict = false) {
  let have = -1, file: string | undefined, doc: string | undefined, mine: Board | null | undefined
  const pull = async (): Promise<void> => {
    const cur = await bridge.get(have)
    if (cur.board !== undefined) session.board = cur.board
    else if (strict && mine !== undefined && session.board !== mine) session.board = mine
    // Der Nutzer hat ein anderes Projekt geöffnet: Zwischenstände des bisherigen gehören nicht hierher
    if (cur.board && cur.doc !== undefined) { if (doc !== undefined && cur.doc !== doc) session.switched(); doc = cur.doc }
    have = cur.version; mine = session.board
    // Im Ordner des offenen Projekts darf der Assistent lesen und schreiben, ohne nachzufragen (mcp/files.ts). Nur bei einem
    // Wechsel setzen: Ein Werkzeug, das selbst eine Datei öffnet, legt den Ordner ebenfalls fest.
    if (cur.file !== undefined && cur.file !== file) { file = cur.file; session.files.project = isAbsolute(file) ? dirname(file) : ''; if (cur.saved !== undefined) session.file = file }
    if (cur.saved !== undefined) { session.inWindow(cur.saved, !!cur.clean); if (cur.stamp) session.stamped(cur.stamp) }
  }
  return {
    pull,
    /** Version der Oberfläche, aus der gerade gerechnet wird */
    get version() { return have },
    /** von vorn beginnen; keep = dasselbe Projekt wie zuvor (Neustart des Servers), der Ordner einer importierten Datei bleibt */
    begin(keep = false) { have = -1; if (!keep) doc = undefined; mine = undefined; file = keep && !/\.boardlab$/i.test(session.file) ? '' : undefined },
    /** Stand der Sitzung als ersten in eine leere Oberfläche geben */
    async first(/** Werkzeug, das ein offenes ersetzt */ tool = ''): Promise<void> {
      const r = await bridge.set(session.need(), { tool, fresh: true })
      if (typeof r === 'object' && 'blocked' in r) throw new Blocked(r.blocked)
      if (typeof r === 'object' && 'conflict' in r) throw new Error('Das Fenster hat den Stand nicht übernommen.')
      have = typeof r === 'number' ? r : r.version; mine = session.board
      if (typeof r === 'object' && 'doc' in r) { doc = r.doc; file = r.file }
    },
    /** Nach dem Werkzeug name: neuen Stand zurückgeben. before, docs = Platine und Projektnummer davor. Liefert die Antwort, ggf. mit Vermerk. */
    async push<T>(name: string, before: Board | null, docs: number, out: T): Promise<T> {
      const swapped = session.docs !== docs
      const r = await bridge.set(session.need(), { tool: name, fresh: name === 'new_project' || SWAPS.has(name) && swapped, base: have })
      if (typeof r === 'object' && 'blocked' in r) {
        if (strict) throw new Blocked(r.blocked)
        const kept = session.keepResult(name); have = -1
        throw new NotTaken(blockedText(r.blocked, name, kept))
      }
      if (typeof r === 'object' && 'conflict' in r) {
        const kept = session.keepResult(name); have = -1
        if (strict) try { session.board = before; await pull() } catch { /* beim nächsten Aufruf */ }
        throw new NotTaken(`Nicht übernommen: ${r.by ? 'Ein anderes Gespräch, das hier auch mitarbeitet, hat die Platine geändert, während' : 'Der Nutzer hat die Platine geändert, während'} ${name} rechnete. ${r.by ? 'Diese' : 'Seine'} Änderung gilt. Das Ergebnis liegt als Zwischenstand „${kept}"; ihn zurückzuholen ersetzt ${r.by ? 'die andere Änderung' : 'die Änderung des Nutzers'}, also vorher fragen. Sonst ${name} noch einmal aufrufen, es rechnet dann mit dem neuen Stand.`)
      }
      have = typeof r === 'number' ? r : r.version; mine = session.board
      // Neues Projekt, während der Nutzer am alten arbeitete: Es bleibt über Rückgängig erreichbar, das muss er erfahren
      if (typeof r === 'object' && r.replaced && out && typeof out === 'object') out = { ...out, user_changes: `${r.by ? 'Ein anderes Gespräch' : 'Der Nutzer'} hat das bisherige Projekt geändert, während ${name} rechnete. Jetzt ist das neue offen; den bisherigen Stand holt Strg+Z zurück. Ihm das sagen.` }
      if (typeof r === 'object' && 'doc' in r) { doc = r.doc; file = r.file }
      else if (swapped && doc !== undefined) doc = (await bridge.get(-1)).doc ?? doc
      return out
    },
    /** gespeichert unter p (über das Fenster) */
    savedTo(p: string) { file = p }
  }
}
