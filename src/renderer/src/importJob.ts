// Lesen einer Platinendatei in einem Hintergrund-Thread (importWorker.ts). Startet er nicht, liest das Fenster selbst.
import { importBoard, listBoards, type SideFiles } from '@core/importBoard'
import type { BoardItem } from '@core/import/archive'
import type { Board } from '@core/model'
import type { BoardFacts, ImportReply, ImportRequest } from './importWorker'

/** Datei mit allem, was dazugehört (Projektdatei, eigene Regeln, gewählte Platine) */
export interface ImportFile extends SideFiles { name: string; bytes: Uint8Array }
export type ImportResult = { board: Board } | { choice: BoardItem[] }
/** Der Nutzer hat abgebrochen oder inzwischen eine andere Datei geöffnet */
export class ImportStopped extends Error { constructor() { super('Öffnen abgebrochen.'); this.name = 'ImportStopped' } }

const start = () => new Worker(new URL('./importWorker.ts', import.meta.url), { type: 'module' })
const sideOf = ({ project, rules, schematic, board }: ImportFile): SideFiles => ({ ...(project ? { project } : {}), ...(rules ? { rules } : {}), ...(schematic ? { schematic } : {}), ...(board !== undefined ? { board } : {}) })
const request = (id: number, op: ImportRequest['op'], f: ImportFile, items?: BoardItem[]): ImportRequest => ({ id, op, name: f.name, bytes: f.bytes, side: sideOf(f), ...(items ? { items } : {}) })

let worker: Worker | null = null, running: ((e: Error) => void) | null = null, seq = 0, idle = 0
const drop = () => { worker?.terminate(); worker = null }
/** Thread schon starten, während der Nutzer noch die Datei auswählt */
export function warmImport() { try { worker ??= start() } catch { /* dann liest das Fenster selbst */ } rest() }
/** Nach einer Weile ohne Auftrag gibt der Thread seinen Speicher frei */
function rest() { window.clearTimeout(idle); idle = window.setTimeout(() => { if (!running) drop() }, 60_000) }

/** Laufendes Lesen abbrechen (der Thread endet sofort, auch mitten in der Rechnung) */
export function stopImport() { const r = running; if (!r) return; running = null; drop(); r(new ImportStopped()) }

function run(op: 'open' | 'list', f: ImportFile): Promise<ImportResult> {
  stopImport()
  const here = (): ImportResult => { const l = f.board === undefined ? listBoards(f.name, f.bytes) : []; return op === 'list' || l.length > 1 ? { choice: l } : { board: importBoard(f.name, f.bytes, sideOf(f)) } }
  return new Promise<ImportResult>((resolve, reject) => {
    const id = ++seq, end = () => { running = null; rest() }
    // ohne Thread: erst zeichnen lassen, damit die Anzeige „wird gelesen" steht
    const direct = () => window.setTimeout(() => { if (running !== reject) return; end(); try { resolve(here()) } catch (e) { reject(e as Error) } }, 60)
    running = reject; window.clearTimeout(idle)
    let w: Worker
    try { w = worker ??= start() } catch { direct(); return }
    w.onmessage = (e: MessageEvent<ImportReply>) => {
      const m = e.data; if (m.id !== id || running !== reject) return
      end()
      if ('error' in m) reject(new Error(m.error)); else if ('board' in m) resolve({ board: m.board }); else if ('choice' in m) resolve({ choice: m.choice })
    }
    w.onerror = w.onmessageerror = () => { if (running !== reject) return; drop(); direct() }
    try { w.postMessage(request(id, op, f)) } catch { drop(); direct() }
  })
}
/** Platine lesen; enthält die Datei mehrere und ist keine gewählt, kommt die Liste zurück */
export const readImport = (f: ImportFile) => run('open', f)
/** Neben dem Öffnen her lesen, mit eigenem Thread: Beides bricht sich nicht gegenseitig ab */
export function readAside(f: ImportFile): Promise<ImportResult> {
  return new Promise((resolve, reject) => {
    let w: Worker; try { w = start() } catch (e) { reject(e as Error); return }
    const end = (run: () => void) => { window.clearTimeout(late); w.terminate(); run() }, late = window.setTimeout(() => end(() => reject(new Error('Das Lesen dauert zu lange.'))), 120_000)
    w.onmessage = (e: MessageEvent<ImportReply>) => { const m = e.data; end(() => { if ('error' in m) reject(new Error(m.error)); else if ('board' in m) resolve({ board: m.board }); else if ('choice' in m) resolve({ choice: m.choice }); else reject(new Error('Unerwartete Antwort.')) }) }
    w.onerror = w.onmessageerror = () => end(() => reject(new Error('Der Lesevorgang ist ausgefallen.')))
    try { w.postMessage(request(0, 'open', f)) } catch (e) { end(() => reject(e as Error)) }
  })
}
/** Nur nachsehen, welche Platinen in der Datei liegen */
export const findBoards = async (f: ImportFile): Promise<BoardItem[]> => { const r = await run('list', f); return 'choice' in r ? r.choice : [] }

/** Kenndaten der Platinen einer Datei nach und nach nachreichen (Bauteile, Maße); Rückgabe beendet das */
export function peekBoards(f: ImportFile, items: BoardItem[], onFact: (x: BoardFacts) => void): () => void {
  let w: Worker
  try { w = start() } catch { return () => undefined }
  let left = items.length
  w.onmessage = (e: MessageEvent<ImportReply>) => { if ('fact' in e.data) { onFact(e.data.fact); if (!--left) w.terminate() } }
  w.onerror = w.onmessageerror = () => w.terminate()
  try { w.postMessage(request(0, 'peek', f, items)) } catch { w.terminate() }
  return () => w.terminate()
}
