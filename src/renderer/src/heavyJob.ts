// Regelprüfung, Befunde und Bestellprüfung großer Platinen im Hintergrund: Ab einigen Hundert Bauteilen dauern sie Sekunden, so lange stünde
// sonst das Fenster. Kleine Platinen rechnet das Fenster weiter selbst, dann ist das Ergebnis im selben Augenblick da. Der letzte Stand jeder
// Rechnung bleibt gemerkt: Ein Wechsel des Schritts zeigt ihn sofort wieder.
import { useSheetsVersion } from './sheetStore'
import { feed } from './partData'
import { useEffect, useMemo, useState } from 'react'
import type { Board } from '@core/model'
import { rulesOf } from '@core/rules'
import { stageFlow } from '@core/design/spreadPaths'
import { catalogNotes } from '@core/parts/catalog'
import { HEAVY, type HeavyIn, type HeavyKind, type HeavyOut } from './heavyRun'

/**
 * Aufwand der Regelprüfung: Kupferteile, und mit dem Abstand wächst die Zahl der Nachbarn. 2500 entsprechen auf einem üblichen Rechner
 * rund einer halben Sekunde je Prüfung (gemessen 27.12.2026).
 */
export function isBig(board: Board): boolean {
  const r = rulesOf(board), wide = Math.max(r.clearance, r.clearanceStd ?? 0), n = board.tracks.length + board.vias.length + board.footprints.reduce((s, f) => s + f.pads.length, 0)
  return n * (1 + wide * wide) > 2500
}

type Job = { input: unknown; nets: string[]; done(out: unknown, why?: string): void; /** Eine andere Platine hat den Auftrag verdrängt, ein Ergebnis kommt nicht mehr */ gone?(): void }
class Line {
  private w: Worker | null = null; private now: Job | null = null; private next: Job | null = null; private id = 0
  constructor(private kind: HeavyKind) {}
  /** Nur der jüngste Stand zählt: Läuft schon einer, wartet dieser und verdrängt den vorigen Wartenden */
  add(j: Job) {
    // eine andere Platine: auf die bisherige wartet niemand mehr
    if (this.now && this.now.nets !== j.nets) this.stop()
    if (this.now) { const old = this.next; this.next = j; if (old?.gone) queueMicrotask(() => old.gone!()); return }
    this.start(j)
  }
  drop(j: Job) { if (this.next === j) this.next = null }
  private stop() { this.w?.terminate(); this.w = null; const l = [this.now, this.next]; this.now = this.next = null; for (const j of l) if (j?.gone) queueMicrotask(() => j.gone!()) }
  private start(j: Job) {
    this.now = j; const id = ++this.id
    const end = (out: unknown, why?: string) => { if (id !== this.id) return; const n = this.next; this.now = this.next = null; j.done(out, why); if (n) this.start(n) }
    const dead = (why: string) => { this.w?.terminate(); this.w = null; end(null, why) }
    try {
      this.w ??= new Worker(new URL('./heavyWorker.ts', import.meta.url), { type: 'module' })
      this.w.onerror = e => { e.preventDefault(); dead(e.message || 'Der Hintergrund-Thread ist abgebrochen') }; this.w.onmessageerror = () => dead('Das Ergebnis ließ sich nicht übertragen')
      this.w.onmessage = (e: MessageEvent<{ id: number; out?: unknown; why?: string }>) => { if (e.data.id === id) end(e.data.out ?? null, e.data.why) }
      feed(this.w).postMessage({ id, kind: this.kind, input: j.input })
    } catch (e) { dead(e instanceof Error ? e.message : String(e)) }
  }
}
const lines = new Map<HeavyKind, Line>()
const lineOf = (k: HeavyKind) => lines.get(k) ?? lines.set(k, new Line(k)).get(k)!
/** Eingebettete 3D-Modelle (oft viele MB) spielen für die Prüfung keine Rolle; die Stromverteilung kennt nur das Fenster */
const pack = <K extends HeavyKind>(input: HeavyIn[K]) => ({ ...input, board: { ...input.board, stepData: undefined, models3d: undefined }, stage: stageFlow(input.board), notes: catalogNotes() })

export const GONE = 'von einer anderen Platine verdrängt'
/** Einmal im Hintergrund rechnen (auf Knopfdruck). Rückgabe: Abbruch */
export function runHeavy<K extends HeavyKind>(kind: K, input: HeavyIn[K], done: (out: HeavyOut[K] | null, why?: string) => void): () => void {
  let on = true
  const j: Job = { input: pack(input), nets: input.board.nets, done: (o, why) => { if (on) done(o as HeavyOut[K] | null, why) }, gone: () => { if (on) done(null, GONE) } }
  lineOf(kind).add(j); return () => { on = false; lineOf(kind).drop(j) }
}

export interface HeavyRun<T> { data: T | null; /** wird gerade gerechnet; data ist dann der vorige Stand oder leer */ busy: boolean; /** Grund, warum es nicht ging */ why?: string }
interface Kept { deps: unknown[]; nets: string[]; out: unknown; why?: string }
const kept = new Map<HeavyKind, Kept>()
const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((x, i) => Object.is(x, b[i]))

/** deps: alles, wovon das Ergebnis abhängt, die Platine eingeschlossen */
export function useHeavy<K extends HeavyKind>(kind: K, input: HeavyIn[K], given: unknown[]): HeavyRun<HeavyOut[K]> {
  const deps = [...given, catalogNotes().length, useSheetsVersion()] // neu gelernte Nennwerte und Datenblätter ändern die Prüfung
  const board = input.board, big = useMemo(() => typeof Worker !== 'undefined' && isBig(board), [board])
  const direct = useMemo(() => big ? null : (HEAVY[kind] as (i: HeavyIn[K]) => unknown)(input), [big, ...deps]) // eslint-disable-line react-hooks/exhaustive-deps
  const [, wake] = useState(0)
  useEffect(() => {
    if (!big || same(kept.get(kind)?.deps ?? [], deps)) return
    let on = true
    const j: Job = { input: pack(input), nets: board.nets, done: (out, why) => { kept.set(kind, { deps, nets: board.nets, out, ...(why ? { why } : {}) }); if (on) wake(n => n + 1) } }
    lineOf(kind).add(j)
    return () => { on = false; lineOf(kind).drop(j) }
  }, [big, ...deps]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!big) return { data: direct as HeavyOut[K], busy: false }
  const k = kept.get(kind), mine = k?.nets === board.nets, now = !!k && mine && same(k.deps, deps)
  return { data: mine ? k!.out as HeavyOut[K] | null : null, busy: !now, ...(now && k!.why ? { why: k!.why } : {}) }
}
