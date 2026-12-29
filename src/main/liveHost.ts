// Hauptprozess-Seite des Arbeits-Threads (liveWorker.ts): startet ihn, reicht die Anfragen der Live-Brücke an die
// Oberfläche weiter und kann ihn mitten in einer Rechnung beenden („Abbrechen"). Ohne Electron-Abhängigkeit, damit
// sich das Zusammenspiel auch außerhalb der App prüfen lässt.
import { Worker } from 'node:worker_threads'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { settingsNow } from '../net/offline'
import { startLiveServer, type LiveBridge, type LiveServer } from '../assistant/live'
import { libraryDir, type SessionMemo } from '../mcp/session'

export interface WorkerInit { libraryDir: string; /** Einstellungsdatei mit dem Online-Schalter */ settingsFile: string; ask: boolean; knowledge: boolean; memo?: SessionMemo | null }
/** Gedächtnis der letzten Sitzung: Ein neu gestarteter Arbeits-Thread (nach Anhalten oder Abbrechen) übernimmt es. */
let lastMemo: SessionMemo | null = null
export type ToWorker =
  | { t: 'res'; id: number; ok: true; value: unknown; libraryDir: string }
  | { t: 'res'; id: number; ok: false; error: string; libraryDir: string }
  | { t: 'ping'; id: number }
export type FromWorker =
  | { t: 'ready'; url: string; token: string; design: string; port: number }
  | { t: 'fail'; error: string }
  | { t: 'req'; id: number; op: 'get' | 'set' | 'ask' | 'knowledge'; args: unknown[] }
  | { t: 'pong'; id: number }
  | { t: 'memo'; memo: SessionMemo }

export interface LiveHost extends LiveServer {
  /** true = die Rechnung läuft im Arbeits-Thread, false = im Hauptprozess (Notbehelf, wenn der Thread nicht startet) */
  threaded: boolean
  /** Rechnet der Thread gerade (antwortet nicht binnen `ms`)? Wartet er nur auf die Oberfläche, antwortet er sofort. */
  busy(ms?: number): Promise<boolean>
  /** Erfüllt sich, wenn der Thread endet (close, Absturz) */
  exited: Promise<void>
}

/** Bibliotheksordner des Fensters; ohne Einrichtung (kein Index gefunden) leer – dann sucht der Thread selbst. */
const currentLibrary = () => { try { return libraryDir() } catch { return '' } }

/**
 * Live-Brücke im Arbeits-Thread starten. `file` ist die gebaute Thread-Datei (Vorgabe: liveWorker.js neben dem
 * Hauptprozess, out/main). Startet der Thread nicht, läuft die Brücke wie früher im Hauptprozess – das Programm
 * friert dann bei langen Rechnungen wieder ein, arbeitet aber.
 */
export async function startLiveWorker(bridge: LiveBridge, o: { file?: string; execArgv?: string[] } = {}): Promise<LiveHost> {
  const file = o.file ?? join(dirname(fileURLToPath(import.meta.url)), 'liveWorker.js')
  const inProcess = async (why: string): Promise<LiveHost> => {
    console.error('BoardLab: Arbeits-Thread des Assistenten nicht verfügbar (' + why + ') – Werkzeuge laufen im Hauptprozess.')
    const s = await startLiveServer({ ...bridge, memo: m => { lastMemo = m } }, { memo: lastMemo })
    let done!: () => void
    const exited = new Promise<void>(r => { done = r })
    return { ...s, threaded: false, busy: async () => false, exited, close: async () => { await s.close(); done() } }
  }
  if (!existsSync(file)) return inProcess('Datei fehlt: ' + file)

  const init: WorkerInit = { libraryDir: currentLibrary(), settingsFile: settingsNow(), ask: !!bridge.ask, knowledge: !!bridge.knowledge, memo: lastMemo }
  let worker: Worker
  try { worker = new Worker(file, { workerData: init, name: 'boardlab-live', ...(o.execArgv ? { execArgv: o.execArgv } : {}) }) }
  catch (e) { return inProcess((e as Error).message) }

  const send = (m: ToWorker) => worker.postMessage(m)
  const pings = new Map<number, () => void>()
  let pingSeq = 0, alive = true
  const exited = new Promise<void>(r => worker.once('exit', () => { alive = false; for (const p of pings.values()) p(); pings.clear(); r() }))
  const serve = async (m: Extract<FromWorker, { t: 'req' }>) => {
    try {
      const a = m.args
      const value = m.op === 'get' ? await bridge.get(a[0] as number)
        : m.op === 'set' ? await bridge.set(a[0] as Parameters<LiveBridge['set']>[0], a[1] as Parameters<LiveBridge['set']>[1])
        : m.op === 'ask' ? await (bridge.ask?.(a[0] as string, a[1] as string[]) ?? '')
        : await (bridge.knowledge?.(a[0] as string) ?? [])
      if (alive) send({ t: 'res', id: m.id, ok: true, value, libraryDir: currentLibrary() })
    } catch (e) { if (alive) send({ t: 'res', id: m.id, ok: false, error: (e as Error).message, libraryDir: currentLibrary() }) }
  }

  let info: { url: string; token: string; design: string; port: number }
  try {
    info = await new Promise((resolve, reject) => {
      worker.on('message', (m: FromWorker) => {
        if (m.t === 'ready') resolve({ url: m.url, token: m.token, design: m.design, port: m.port })
        else if (m.t === 'fail') reject(new Error(m.error))
        else if (m.t === 'pong') { pings.get(m.id)?.(); pings.delete(m.id) }
        else if (m.t === 'memo') lastMemo = m.memo
        else if (m.t === 'req') void serve(m)
      })
      worker.once('error', reject)
      worker.once('exit', code => reject(new Error('Arbeits-Thread beendet (Code ' + code + ')')))
    })
  } catch (e) {
    void worker.terminate()
    return inProcess((e as Error).message)
  }
  // ab jetzt: Fehler im Thread beenden ihn (exit folgt), sie sollen den Hauptprozess nicht mitreißen
  worker.on('error', e => console.error('BoardLab: Fehler im Arbeits-Thread des Assistenten: ' + (e as Error).message))

  return {
    ...info, threaded: true, exited,
    busy: (ms = 250) => new Promise<boolean>(resolve => {
      if (!alive) { resolve(false); return }
      const id = ++pingSeq
      const t = setTimeout(() => { pings.delete(id); resolve(alive) }, ms)
      pings.set(id, () => { clearTimeout(t); resolve(false) })
      send({ t: 'ping', id })
    }),
    // terminate bricht auch eine laufende Rechnung ab; offene HTTP-Anfragen enden mit einem Verbindungsfehler
    close: async () => { if (alive) await worker.terminate() }
  }
}
