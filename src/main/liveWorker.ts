// Arbeits-Thread des Assistenten: hier läuft die Live-Brücke (MCP-Server samt Sitzung) und damit die ganze schwere
// Rechnung der Werkzeuge – build_design, auto_place, route_all, score_design, run_drc, export_fab … Der Hauptprozess
// bleibt frei für Fenster, Menüs, Fortschritt und „Abbrechen". Gestartet und angesprochen wird er von liveHost.ts.
// Was die Brücke von der Oberfläche braucht (Projekt holen/zurückgeben, Rückfrage, Wissensbasis), geht als Nachricht
// an den Hauptprozess; Platinen sind reine Daten und werden dabei strukturiert kopiert.
import { parentPort, workerData } from 'node:worker_threads'
import { startLiveServer, type LiveBridge } from '../assistant/live'
import { setAppLibraryDir } from '../mcp/session'
import { useOfflineFile } from '../net/offline'
import type { FromWorker, ToWorker, WorkerInit } from './liveHost'

const port = parentPort
if (!port) throw new Error('liveWorker läuft nur als Arbeits-Thread.')
const init = workerData as WorkerInit
if (init.libraryDir) setAppLibraryDir(init.libraryDir)
if (init.settingsFile) useOfflineFile(init.settingsFile)

const post = (m: FromWorker) => port.postMessage(m)
let seq = 0
const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
const request = <T>(op: 'get' | 'set' | 'ask' | 'knowledge', args: unknown[]) => new Promise<T>((resolve, reject) => {
  const id = ++seq
  waiting.set(id, { resolve: resolve as (v: unknown) => void, reject })
  post({ t: 'req', id, op, args })
})

port.on('message', (m: ToWorker) => {
  if (m.t === 'ping') { post({ t: 'pong', id: m.id }); return }
  if (m.t === 'res') {
    // der Bibliotheksordner des Fensters reist mit jeder Antwort mit („Bibliotheksordner wählen" gilt sofort)
    if (m.libraryDir) setAppLibraryDir(m.libraryDir)
    const w = waiting.get(m.id); waiting.delete(m.id)
    if (!w) return
    if (m.ok) w.resolve(m.value); else w.reject(new Error(m.error))
  }
})

const bridge: LiveBridge = {
  get: have => request('get', [have]),
  set: (board, info) => request('set', [board, info]),
  memo: m => post({ t: 'memo', memo: m }),
  ...(init.ask ? { ask: (question: string, options: string[]) => request<string>('ask', [question, options]) } : {}),
  ...(init.knowledge ? { knowledge: (query: string) => request<{ title: string; source: string; text: string }[]>('knowledge', [query]) } : {})
}

startLiveServer(bridge, { memo: init.memo }).then(
  s => post({ t: 'ready', url: s.url, token: s.token, design: s.design, port: s.port }),
  e => post({ t: 'fail', error: (e as Error).message })
)
