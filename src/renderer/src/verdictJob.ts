// Gesamturteil und Kritik im Hintergrund: Eine Rechnung für Prüfung, Schrittleiste und Bestellansicht, damit nirgends ein anderes Urteil
// steht. Auf großen Platinen dauert sie einige Sekunden; solange stünde sonst das Fenster.
import { feed } from './partData'
import { safeDrc } from './safeDrc'
import { useEffect, useRef, useState } from 'react'
import type { Board } from '@core/model'
import { orderCheck, type OrderExtra, type PartInfo } from '@core/export/order'
import { catalogNotes, learnCatalog, type CatalogNote } from '@core/parts/catalog'
import { critique, type CritiqueItem } from '@core/quality/critique'
import { gutachten, type Gutachten } from '@core/quality/gutachten'
import { OPINION } from '@core/quality/opinionLines'
import { windowText } from '@core/quality/critiqueText'
import { boardRelease, riskOpen, wishOpen } from '@core/quality/verdict'
import type { OpenPoint, ReleaseState } from '@core/quality/release'

/** Was die Bestellansicht zusätzlich weiß: Stückzahl, Bestand, geprüfte Dateien, nur blanke Platine */
export interface OrderFacts { parts?: Record<string, PartInfo | null>; /** wann der Bestand abgefragt wurde (ms seit 1970) */ at?: number; qty: number; files?: OrderExtra['files']; assembly?: boolean }
export interface VerdictInput { board: Board; order: OrderFacts; checks?: OrderExtra['checks']; current?: OrderExtra['current']; /** Katalogtexte, die das Fenster schon kennt */ notes?: CatalogNote[] }
export interface VerdictView {
  verdict: ReleaseState['verdict']; text: string
  task: ReleaseState['task']; blockers: { title: string; detail: string }[]
  /** Abweichungen vom Wunsch, die sich im Fenster freigeben lassen */
  wish: string[]
  /** Gefahren und nicht bestandene Proben, die sich mit Begründung hinnehmen lassen */
  risks: string[]
  /** was sich mit Begründung freigeben lässt, einzeln */
  points: OpenPoint[]
  /** Stand der Prüfung durch eine KI */ ai: ReleaseState['ai']
  score: number | null; parts: { key: string; label: string; score: number | null; detail: string }[]; cappedBy?: string
  todo: string[]; confirm: string[]; notChecked: string[]; /** Angaben, ohne die sich die Schaltung nicht beurteilen lässt */ asks?: string[]; judged: string[]; pending: string[]; taken: ReleaseState['taken']
  items: CritiqueItem[]; rest: number
  /** Gutachten zu Anordnung und Verlegung; fehlt, wenn die Rechnung ausgefallen ist */
  opinion?: Gutachten
}
export function verdictView({ board, order: o, checks, current, notes }: VerdictInput): VerdictView {
  learnCatalog(notes ?? [])
  // Nicht prüfbar: kein Urteil (und nicht erst lange an unmöglichen Maßen rechnen)
  const no = safeDrc(board).failed; if (no) throw new Error(no)
  const s = boardRelease(board, { qty: o.qty, order: orderCheck(board, o.parts, o.qty, { checks, current, files: o.files, assembly: o.assembly }) }), { items, rest } = critique(board, s)
  let opinion: Gutachten | undefined; try { opinion = gutachten(board) } catch { /* die übrige Prüfung gilt trotzdem */ }
  // Das Gutachten hat im Fenster eine eigene Karte mit Stelle, Folge und Vorschlag: Im Urteil steht davon nur, worum es geht
  const brief = (t: string) => opinion && t.startsWith(OPINION) ? `${OPINION}${opinion.points.find(p => t.startsWith(OPINION + p.title.replace(/\.$/, '')))?.title ?? t.slice(OPINION.length)}` : t, own = (t: string) => !opinion || !t.replace(/^Ansehen: /, '').startsWith(OPINION.slice(0, -2))
  return {
    verdict: s.verdict, text: windowText(s.text), task: s.task, blockers: s.blockers.map(g => ({ title: g.title, detail: windowText(g.detail) })), wish: wishOpen(board, s.decide).map(windowText), risks: riskOpen(s.decide).map(t => windowText(brief(t))), points: s.decide, ai: s.ai,
    score: s.layout.score, parts: s.layout.parts.map(p => ({ key: p.key, label: p.label, score: p.score, detail: p.detail })), ...(s.layout.cappedBy ? { cappedBy: s.layout.cappedBy } : {}),
    todo: s.todo.map(t => windowText(brief(t))), confirm: s.confirm.filter(own).map(windowText), notChecked: s.notChecked.filter(own).map(windowText), ...(s.verdict === 'nicht beurteilt' ? { asks: s.coverage.unjudged ?? [] } : {}), judged: s.judged, pending: s.pending, taken: s.taken.map(x => ({ ...x, text: windowText(x.text) })), items, rest, ...(opinion ? { opinion } : {})
  }
}

export interface VerdictAnswer { out: VerdictView | null; why?: string }
export interface VerdictRun { data: VerdictView | null; /** wird gerade neu gerechnet; data ist dann der vorige Stand */ busy: boolean; failed: boolean; /** Grund, wenn die Rechnung ausgefallen ist */ why?: string }
/** Bestätigungen des Nutzers ändern am Urteil nichts */
const signOnly = (a: Board, b: Board) => (Object.keys({ ...a, ...b }) as (keyof Board)[]).every(k => k === 'signoff' || a[k] === b[k])
/** Rechnet kurz nach der letzten Änderung. key: was außer der Platine das Urteil ändert. */
export function useVerdict(now: Board | null, make: () => Omit<VerdictInput, 'board'>, key: unknown[]): VerdictRun {
  const kept = useRef(now); if (now && kept.current && now !== kept.current && signOnly(kept.current, now)) { /* gleiche Platine */ } else kept.current = now
  const board = kept.current
  const [st, setSt] = useState<VerdictRun & { nets?: string[] }>({ data: null, busy: false, failed: false }), input = useRef(make); input.current = make
  useEffect(() => {
    if (!board) { setSt({ data: null, busy: false, failed: false }); return }
    let w: Worker | null = null, over = false
    setSt(s => ({ ...s, busy: true }))
    const end = (data: VerdictView | null, why?: string) => { w?.terminate(); w = null; if (!over) setSt({ data, busy: false, failed: !data, ...(data ? {} : { why }), nets: board.nets }) }
    const t = window.setTimeout(() => {
      try {
        w = new Worker(new URL('./verdictWorker.ts', import.meta.url), { type: 'module' })
        w.onerror = e => end(null, e.message); w.onmessageerror = () => end(null)
        w.onmessage = (e: MessageEvent<VerdictAnswer>) => end(e.data.out, e.data.why)
        feed(w).postMessage({ ...input.current(), board: { ...board, stepData: undefined, models3d: undefined }, notes: catalogNotes() } satisfies VerdictInput)
      } catch (e) { end(null, e instanceof Error ? e.message : String(e)) }
    }, 900)
    return () => { over = true; window.clearTimeout(t); w?.terminate() }
  }, [board, ...key]) // eslint-disable-line react-hooks/exhaustive-deps
  // Das Urteil der vorigen Platine nie unter der neuen zeigen
  return st.data && board && st.nets !== board.nets ? { data: null, busy: true, failed: false } : st
}
