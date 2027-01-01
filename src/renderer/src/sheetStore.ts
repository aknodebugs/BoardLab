// Datenblätter der offenen Platine im Fenster: Stand holen, Laden anstoßen, gelesene Werte bekannt machen. Geladen und gelesen wird im
// Hauptprozess (net/sheetLoader.ts); hier steht nur, was gilt. Ein Stand für alle Ansichten.
import { useSyncExternalStore } from 'react'
import type { Board } from '@core/model'
import { forgetSheets, learnSheets, sheetsVersion, type SheetFacts } from '@core/datasheet/facts'
import { sheetParts, type SheetPart, type SheetParts } from '@core/datasheet/parts'
import type { SheetSummary } from '../../net/sheetLoader'
import { post } from './partSource'

export type Sheets = SheetSummary & { /** null = der Hinweis beim ersten Mal steht noch aus */ auto: boolean | null }
export interface SheetView { title: string; sha: string; page: number; url?: string; note?: string }
interface State { sheets: Sheets | null; facts: ReadonlyMap<string, SheetFacts>; view: SheetView | null; error: string }
let state: State = { sheets: null, facts: new Map(), view: null, error: '' }
const seen = new Set<() => void>()
const set = (p: Partial<State>) => { state = { ...state, ...p }; for (const f of seen) f() }
export const useSheets = (): State => useSyncExternalStore(f => { seen.add(f); return () => { seen.delete(f) } }, () => state, () => state)
/** Stand der Werte, mit denen gerechnet wird. Ändert er sich, rechnet die Anzeige neu; gemerkte Ergebnisse gelten nicht mehr */
export const useSheetsVersion = (): number => useSyncExternalStore(f => { seen.add(f); return () => { seen.delete(f) } }, sheetsVersion, sheetsVersion)
export const showSheet = (view: SheetView | null) => set({ view })

let now: SheetParts = { parts: [], unnamed: [] }, fingerprint = '', timer = 0, round = 0
const body = (o: object) => ({ parts: now.parts, unnamed: now.unnamed.length, ...o })
/** Zur offenen Platine wechseln (null = keine). Ändert sich an den Bauteiltypen nichts, geschieht nichts */
export function watchSheets(board: Pick<Board, 'footprints'> | null): void {
  const next = board ? sheetParts(board) : { parts: [], unnamed: [] }, f = next.parts.map(p => `${p.key}:${p.refs.length}:${p.url ?? ''}:${p.guess ? 1 : 0}`).join() + '|' + next.unnamed.length
  if (f === fingerprint) return
  fingerprint = f; now = next; round++; window.clearTimeout(timer)
  if (!next.parts.length) set({ sheets: null, view: null, error: '' }); else void look(true)
}
async function look(start = false): Promise<void> {
  const mine = round; window.clearTimeout(timer)
  try { const s = await post<Sheets>('/ext/sheets/status', body({ start })); if (mine !== round) return; await take(s) } catch (e) { if (mine === round) set({ error: (e as Error).message }) }
  if (mine === round) timer = window.setTimeout(() => void look(), state.sheets?.running ? 1500 : 30_000)
}
/** Solange noch Blätter laden, kommen neue Werte höchstens in diesem Abstand (ms) in die Rechnungen: Sonst finge auf großen Platinen jede Prüfung mit jedem Blatt von vorn an */
const PACE = 15_000
let waiting: SheetFacts[] = [], learned = 0
function use(more: SheetFacts[], busy: boolean): boolean {
  waiting.push(...more); if (!waiting.length || busy && Date.now() - learned < PACE) return false
  const l = waiting; waiting = []; learned = Date.now(); return learnSheets(l) > 0
}
async function take(s: Sheets): Promise<void> {
  // Nicht mehr im Speicher (anderes Fenster, KI-Werkzeug, neuer Leser): Dessen Werte gelten auch hier nicht weiter
  const gone = s.list.filter(x => x.state === 'fehlt' && state.facts.has(x.key)).map(x => x.key)
  if (gone.length) { const m = new Map(state.facts); for (const k of gone) m.delete(k); waiting = waiting.filter(x => !gone.includes(x.key)); forgetSheets(gone); set({ facts: m }) }
  const mine = round, fresh = s.list.filter(x => x.state === 'da' && state.facts.get(x.key)?.at !== x.at).map(x => x.key), want = new Set(fresh)
  set({ sheets: s, error: '' })
  if (!fresh.length) { if (use([], s.running)) set({}); return }
  const r = await post<{ facts: SheetFacts[] }>('/ext/sheets/facts', { parts: now.parts.filter(p => want.has(p.key)) }); if (mine !== round) return
  use(r.facts, s.running)
  const m = new Map(state.facts); for (const x of r.facts) m.set(x.key, x); set({ facts: m })
}
export async function setSheetsAuto(on: boolean): Promise<void> { await post('/ext/sheets/auto', { on }); if (state.sheets) set({ sheets: { ...state.sheets, auto: on } }); await look(on) }
/** allow = Beschriftung oder Adresse, die der Nutzer genau so gesehen und angeklickt hat */
export async function loadSheets(keys?: string[], allow?: string): Promise<void> { const only = keys && new Set(keys); await post('/ext/sheets/load', { parts: only ? now.parts.filter(p => only.has(p.key)) : now.parts, force: true, ...(allow ? { allow } : {}) }); await look() }
export async function removeSheet(key: string): Promise<void> { await post('/ext/sheets/remove', { key }); const m = new Map(state.facts); m.delete(key); waiting = waiting.filter(x => x.key !== key); forgetSheets([key]); set({ facts: m }); await look() }

const toBase64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s) }
/** Hineingezogene PDFs (auch ein ganzer Ordner). key = genau dieses Bauteil, sonst sucht BoardLab die Teile, die das Blatt nennt */
export async function importSheets(files: readonly File[], key?: string, force = false): Promise<{ taken: string[]; missed: string[]; /** passt nicht, könnte aber auf Wunsch trotzdem gelten */ refused?: string }> {
  const taken: string[] = [], missed: string[] = []; let refused: string | undefined
  for (const f of files.filter(f => /\.pdf$/i.test(f.name) || f.type === 'application/pdf')) {
    try {
      const r = await post<{ taken: { mpn: string }[]; why?: string }>('/ext/sheets/import', { file: f.name, data: toBase64(new Uint8Array(await f.arrayBuffer())), parts: now.parts, ...(key ? { key, force } : {}) })
      if (r.taken.length) taken.push(...r.taken.map(t => t.mpn)); else { missed.push(`${f.name}: ${r.why ?? 'nicht übernommen'}`); if (key && !force) refused = r.why }
    } catch (e) { missed.push(`${f.name}: ${(e as Error).message}`) }
  }
  await look()
  return { taken: [...new Set(taken)], missed, ...(refused ? { refused } : {}) }
}
/** Alle Dateien aus einem Ziehvorgang, Ordner eingeschlossen (höchstens 500) */
export async function droppedFiles(d: DataTransfer): Promise<File[]> {
  const out: File[] = [], roots = [...d.items].map(i => i.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => !!e)
  if (!roots.length) return [...d.files]
  const walk = async (e: FileSystemEntry): Promise<void> => {
    if (out.length >= 500) return
    if (e.isFile) { out.push(await new Promise<File>((ok, no) => (e as FileSystemFileEntry).file(ok, no))); return }
    const rd = (e as FileSystemDirectoryEntry).createReader()
    for (;;) { const l = await new Promise<FileSystemEntry[]>((ok, no) => rd.readEntries(ok, no)); if (!l.length) break; for (const x of l) await walk(x) }
  }
  for (const e of roots) await walk(e).catch(() => undefined)
  return out
}
export const partInfo = (key: string | undefined): { part?: SheetPart } => ({ part: now.parts.find(p => p.key === key) })
