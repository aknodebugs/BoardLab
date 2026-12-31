// Layout-Editor, Verlegen im Hintergrund: Web Worker starten, Fortschritt und Zwischenstand mitführen, Abbrechen und „Stoppen und behalten“
import { feed } from '../partData'
import { useEffect, useRef, useState } from 'react'
import type { Board } from '@core/model'
import type { RouteAllResult, RouteNetsResult, RouteProgress } from '@core/edit/routeAll'
import { sameState } from '../quiet'
import type { RouteJob } from '../routeWorker'

/** Laufende Rechnung, wie sie das Fortschrittsfenster zeigt */
export type JobState = { title: string; p: RouteProgress | null; t0: number; keep: boolean; stopping: boolean }

export function useRouteJob({ board, onChange, commit, setAutoInfo, onNotice }: {
  board: Board; onChange(b: Board, o?: { view?: boolean }): void; commit(b: Board): void; setAutoInfo(s: string): void
  /** Meldung an die Anwendung, wenn der Editor mitten in einer Rechnung verschwindet (anderer Schritt, anderes Projekt) */
  onNotice?: (text: string) => void
}) {
  // Verlegen im Hintergrund (Web Worker) mit Fortschritt, Abbrechen und „Stoppen und behalten“. Solange gerechnet wird, ist die
  // Platine gesperrt (Fenster davor, Tasten abgefangen); hat sie sich bis zum Ende trotzdem geändert, wird das Ergebnis verworfen.
  type JobRes = RouteAllResult | RouteNetsResult
  interface Job { title: string; start: Board; stop?: Int32Array; snap?: { res: JobRes; changed: boolean }; done(res: JobRes, changed: boolean): void; sync(): void; cancelled(): void; failed(text: string): void }
  const [job, setJob] = useState<{ title: string; p: RouteProgress | null; t0: number; keep: boolean; stopping: boolean } | null>(null)
  const [, setTick] = useState(0)
  const routeW = useRef<Worker | null>(null)
  const jobRef = useRef<Job | null>(null)
  const boardNow = useRef(board); boardNow.current = board
  const live = useRef({ onChange, commit }); live.current = { onChange, commit }
  const notice = useRef(onNotice); notice.current = onNotice
  // Der Editor wird ausgehängt (anderer Schritt oder anderes Projekt, z. B. über Strg+K): Die Rechnung endet – nicht still
  useEffect(() => () => {
    const J = jobRef.current
    routeW.current?.terminate(); routeW.current = null; jobRef.current = null
    if (J) notice.current?.(`„${J.title.replace(/\s*…$/, '')}" abgebrochen, weil das Layout verlassen wurde – die Platine ist unverändert.`)
  }, [])
  useEffect(() => {
    if (!job) return
    const t = setInterval(() => setTick(x => x + 1), 500)
    // Tasten (Entf, Strg+Z …) wirken während der Rechnung nicht; Esc bricht ab. Ausgenommen: was App.tsx schon behandelt hat
    // (F1, Strg+K, Strg+S, Esc bei offener Hilfe) und Eingaben in allem, was über dem Fortschrittsfenster liegt und
    // bedienbar bleibt: Hilfe, Befehlspalette, Rechner und Assistent (dort tippt man weiter, Esc gehört ihnen).
    // Ändert so etwas die Platine, verwirft finishJob das Ergebnis mit Meldung.
    const block = (e: KeyboardEvent) => {
      if (e.defaultPrevented || (e.target as Element | null)?.closest?.('.cpback, .helpview, .calcpanel, .assist')) return
      e.preventDefault(); e.stopImmediatePropagation(); if (e.key === 'Escape') cancelJob()
    }
    window.addEventListener('keydown', block, true)
    return () => { clearInterval(t); window.removeEventListener('keydown', block, true) }
  }, [!!job]) // eslint-disable-line react-hooks/exhaustive-deps
  const endJob = (terminate: boolean) => { if (terminate) { routeW.current?.terminate(); routeW.current = null } jobRef.current = null; setJob(null) }
  /** Ergebnis übernehmen – nur, wenn die Platine noch dieselbe ist wie beim Start. Inzwischen gefundene 3D-Modelle zählen nicht als Änderung (quiet.ts). */
  const finishJob = (J: Job, res: JobRes, changed: boolean, terminate = false) => {
    endJob(terminate)
    if (!sameState(boardNow.current, J.start)) { J.failed('Die Platine wurde während des Verlegens geändert – Ergebnis verworfen.'); return }
    J.done(res, changed)
  }
  const cancelJob = () => { const J = jobRef.current; if (!J) return; endJob(true); J.cancelled() }
  /** Stoppen und behalten: mit geteiltem Speicher hält die Rechnung nach dem laufenden Netz an, sonst gilt der letzte Zwischenstand */
  const keepJob = () => {
    const J = jobRef.current; if (!J) return
    if (J.stop) { Atomics.store(J.stop, 0, 1); setJob(j => j && { ...j, stopping: true }) }
    else if (J.snap) finishJob(J, J.snap.res, J.snap.changed, true)
  }
  /** failed: Fehler der Rechnung oder verworfenes Ergebnis (Platine inzwischen geändert); ohne Angabe steht der Text unter „Offene Verbindungen" */
  const runJob = <R extends JobRes>(title: string, msg: RouteJob, done: (res: R, changed: boolean) => void, sync: () => void, cancelled = () => setAutoInfo('Verlegen abgebrochen – die Platine ist unverändert.'), failed: (text: string) => void = setAutoInfo) => {
    if (jobRef.current) return
    let w = routeW.current
    if (!w) {
      try { w = new Worker(new URL('../routeWorker.ts', import.meta.url), { type: 'module' }) } catch { sync(); return }
      routeW.current = w
    }
    // STEP-Daten (groß, fürs Verlegen unnötig) bleiben hier und kommen ans Ergebnis wieder dran
    const step = msg.board.stepData
    const back = (r: JobRes): R => (step ? { ...r, board: { ...r.board, stepData: step } } : r) as R
    const sab = typeof SharedArrayBuffer !== 'undefined' && self.crossOriginIsolated ? new SharedArrayBuffer(4) : undefined
    const J: Job = { title, start: board, stop: sab ? new Int32Array(sab) : undefined, done: (r, c) => done(back(r), c), sync, cancelled, failed }
    jobRef.current = J
    setJob({ title, p: null, t0: Date.now(), keep: !!sab, stopping: false })
    w.onmessage = (e: MessageEvent) => {
      if (jobRef.current !== J) return
      const d = e.data
      if (d.type === 'progress') setJob(j => j && { ...j, p: d.p })
      else if (d.type === 'snapshot') { J.snap = { res: d.res, changed: d.changed }; setJob(j => j && { ...j, keep: true }) }
      else if (d.type === 'done') finishJob(J, d.res, d.changed)
      else if (d.type === 'error') { endJob(true); J.failed('Verlegen fehlgeschlagen: ' + d.message) }
    }
    // Hintergrund-Faden lässt sich nicht laden (sollte nicht vorkommen): dann wie früher im Vordergrund rechnen
    w.onerror = (e: ErrorEvent) => { e.preventDefault(); if (jobRef.current !== J) return; endJob(true); if (sameState(boardNow.current, J.start)) J.sync() }
    // Lässt sich der Auftrag nicht übergeben (etwa Speicher voll), muss das Fortschrittsfenster wieder weg – es sperrt die Platine
    try { feed(w).postMessage({ ...msg, board: step ? { ...msg.board, stepData: undefined } : msg.board, stop: sab }) } catch (e) { endJob(true); J.failed('Verlegen nicht gestartet: ' + (e as Error).message) }
  }
  return { job, jobRef, live, runJob, cancelJob, keepJob }
}
