// Die vier Häkchen über der Ansicht und die Punkte in der Schrittleiste: Beide kommen aus derselben Zählung, damit nie zwei
// verschiedene Urteile zu sehen sind. Gerechnet wird in einem Hintergrund-Thread; ist er noch beschäftigt, wartet nur der
// jüngste Stand. Startet der Thread nicht, rechnet das Fenster selbst.
import { feed } from './partData'
import { safeDrc } from './safeDrc'
import { DRC_LABEL, DRC_ORDER, type DrcKind, type Violation } from '@core/drc'
import { dfmReport } from '@core/dfm/findings'
import { DFM_LABEL } from '@core/dfm'
import type { Board, Vec2 } from '@core/model'
import { catalogNotes } from '@core/parts/catalog'
import { designReviewSplit } from '@core/review/review'
import { splitWaived } from '@core/review/waivers'
import { ercIssues, ercWaivable } from '@core/review/waiverReport'

export type MarkId = 'conn' | 'circuit' | 'rules' | 'fab'
export interface MarkRow { sev: 'error' | 'warn' | 'open'; title: string; detail?: string; at?: Vec2; ref?: string; /** Ort liegt im Schaltplan statt auf der Platine */ sch?: true }
export interface Mark {
  id: MarkId
  /** ok nur, wenn alles geprüft und nichts gefunden ist; part = nichts gefunden, aber nicht alles prüfbar; open = nichts zu prüfen */
  state: 'ok' | 'part' | 'warn' | 'bad' | 'open'
  errors: number; warns: number
  /** Prüfungen, denen eine Angabe fehlt */
  unknown: number
  waived: number
  text: string
  /** Befunde, Fehler zuerst; bei sehr vielen gekürzt (more = nicht gezeigte) */
  rows: MarkRow[]; more: number
}
/** Fehler und Warnungen je Bereich (Punkte der Schrittleiste) und die vier Häkchen */
export interface StepCounts { drc: [number, number]; review: [number, number]; circuit: [number, number]; dfm: [number, number]; marks: Mark[]; /** Grund, warum gar nicht geprüft werden konnte */ failed?: string }

/** Befunde der Regelprüfung, die an der Fertigung hängen: Bohren, Fräsen, Lötstopp, Paste und Druck. Der Rest sind Regeln. */
const FAB_KINDS = new Set<DrcKind>(['via', 'ring', 'drill', 'holes', 'holeCu', 'edge', 'outside', 'mask', 'paste', 'silk', 'board'])
/** Bereich (Häkchen), zu dem ein Verstoß der Regelprüfung gehört */
export const areaOfDrc = (k: DrcKind): MarkId => k === 'short' || k === 'open' ? 'conn' : FAB_KINDS.has(k) ? 'fab' : 'rules'
const MAX_ROWS = 200
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const RANK = { error: 0, warn: 1, open: 2 }

function mark(id: MarkId, rows: MarkRow[], o: { waived: number; ok: string; open?: string; note?: string }): Mark {
  const n = (s: MarkRow['sev']) => rows.filter(r => r.sev === s).length, errors = n('error'), warns = n('warn'), unknown = n('open')
  const state = o.open ? 'open' : errors ? 'bad' : warns ? 'warn' : unknown || o.note ? 'part' : 'ok'
  const text = o.open ?? ([errors ? `${errors} Fehler` : '', warns ? count(warns, 'Warnung', 'Warnungen') : '', !errors && !warns ? unknown ? `Kein Befund, aber ${count(unknown, 'Prüfung', 'Prüfungen')} unvollständig` : o.note ? 'Kein eigener Befund' : o.ok : unknown ? `${count(unknown, 'Prüfung', 'Prüfungen')} unvollständig` : ''].filter(Boolean).join(', ') + (o.note ? `. ${o.note}` : ''))
  const l = [...rows].sort((a, b) => RANK[a.sev] - RANK[b.sev])
  return { id, state, errors, warns, unknown, waived: o.waived, text, rows: l.slice(0, MAX_ROWS), more: Math.max(0, l.length - MAX_ROWS) }
}

export function stepCounts(board: Board): StepCounts {
  const n = (l: { severity: string }[]): [number, number] => [l.filter(x => x.severity === 'error').length, l.filter(x => x.severity === 'warn').length]
  const drc = safeDrc(board)
  if (drc.failed) {
    const no = (id: MarkId): Mark => ({ id, state: 'bad', errors: 1, warns: 0, unknown: 0, waived: 0, text: 'Nicht geprüft', rows: [{ sev: 'error', title: 'Nicht geprüft', detail: drc.failed }], more: 0 })
    return { failed: drc.failed, drc: [1, 0], review: [0, 0], circuit: [0, 0], dfm: [0, 0], marks: (['conn', 'circuit', 'rules', 'fab'] as MarkId[]).map(no) }
  }
  const rv = designReviewSplit(board), dfm = dfmReport(board, drc), erc = splitWaived(ercIssues(board), board.waivers, ercWaivable)
  const row = (v: Violation): MarkRow => ({ sev: v.severity, title: v.text, detail: DRC_LABEL[v.kind], at: v.at, ...(v.refs?.[0] ? { ref: v.refs[0] } : {}) })
  const by = (ok: (k: DrcKind) => boolean) => drc.violations.filter(v => ok(v.kind)).sort((a, b) => DRC_ORDER.indexOf(a.kind) - DRC_ORDER.indexOf(b.kind)).map(row)
  const freed = (ok: (k: DrcKind) => boolean) => drc.waived.filter(w => ok(w.item.kind)).length
  const conn = (k: DrcKind) => k === 'short' || k === 'open', fab = (k: DrcKind) => FAB_KINDS.has(k), rest = (k: DrcKind) => !conn(k) && !fab(k)
  const pads = board.footprints.some(f => f.pads.length), copper = board.tracks.length > 0 || board.zones.length > 0, nets = board.footprints.some(f => f.pads.some(p => p.net > 0))
  // Unter der Grenze des Fertigers liegt auch ein Teil von „Regeln" – dann wäre ein grünes „Fertigung" falsch
  const under = drc.violations.filter(v => v.severity === 'error' && (v.kind === 'clearance' || v.kind === 'width')).length
  const review: MarkRow[] = rv.open.filter(x => x.severity === 'error' || x.severity === 'warn' || x.unknown).map(x => ({ sev: x.severity === 'error' ? 'error' : x.severity === 'warn' ? 'warn' : 'open', title: x.title, detail: x.detail, ...(x.at ? { at: x.at } : {}), ...(x.refs?.[0] ? { ref: x.refs[0] } : {}) }))
  const plan: MarkRow[] = erc.open.map(x => { const ref = /\b[A-Z]{1,4}\d+\b/.exec(x.text)?.[0]; return { sev: x.level, title: x.text, detail: 'Schaltplan', ...(x.at ? { at: x.at } : {}), ...(ref ? { ref } : {}), sch: true } })
  const marks = [
    mark('conn', by(conn), { waived: freed(conn), ok: 'Alle Netze verbunden, kein Kurzschluss', open: !pads ? 'Noch keine Bauteile auf der Platine' : !nets ? 'Die Platine hat keine Netze, Verbindungen lassen sich nicht prüfen' : !copper ? 'Noch nichts verlegt' : undefined }),
    mark('circuit', [...plan, ...review], { waived: rv.waived.length + erc.waived.length, ok: 'Schaltungsregeln ohne Befund', open: !pads && !board.schematic?.symbols.length ? 'Noch keine Bauteile' : undefined }),
    mark('rules', by(rest), { waived: freed(rest), ok: 'Abstände, Breiten und Sperrbereiche eingehalten', open: !pads && !copper ? 'Noch nichts zu prüfen' : undefined }),
    mark('fab', [...by(fab), ...dfm.warnings.map((w): MarkRow => ({ sev: w.severity === 'error' ? 'error' : 'warn', title: w.title, detail: w.detail, ...(w.spots[0] ? { at: w.spots[0].at } : w.at ? { at: w.at } : {}), ...(w.refs?.[0] ? { ref: w.refs[0] } : {}) })),
      ...dfm.open.map((i): MarkRow => ({ sev: 'open', title: DFM_LABEL[i.id], detail: i.text }))],
    { waived: freed(fab) + dfm.waived.length, ok: `Grenzen von ${dfm.fab} eingehalten`, open: !board.outline.length ? 'Die Platine hat keinen Umriss' : !pads && !copper ? 'Noch nichts zu prüfen' : undefined,
      note: under ? `${count(under, 'Stelle', 'Stellen')} bei Abstand und Breite ${under === 1 ? 'liegt' : 'liegen'} unter der Grenze des Fertigers, siehe Regeln` : undefined })
  ]
  const c = marks[1]
  return { drc: n(drc.violations), review: n(rv.open), circuit: [c.errors, c.warns], dfm: [dfm.warnings.filter(w => w.severity === 'error').length, dfm.warnings.filter(w => w.severity !== 'error').length], marks }
}

type Job = { board: Board; done: (c: StepCounts | null) => void }
let worker: Worker | null = null, broken = false, id = 0, now: Job | null = null, next: Job | null = null
const local = (j: Job) => { let c: StepCounts | null = null; try { c = stepCounts(j.board) } catch { /* siehe statusWorker.ts */ } j.done(c) }
function begin(j: Job) {
  if (broken) { local(j); return }
  now = j
  const fail = () => { broken = true; worker?.terminate(); worker = null; const l = [now, next]; now = next = null; for (const x of l) if (x) local(x) }
  try {
    if (!worker) {
      worker = new Worker(new URL('./statusWorker.ts', import.meta.url), { type: 'module' })
      worker.onerror = worker.onmessageerror = fail
      worker.onmessage = (e: MessageEvent<{ id: number; counts: StepCounts | null }>) => {
        if (e.data.id !== id || !now) return
        const j = now, n = next; now = next = null
        if (n) { j.done(null); begin(n) } else j.done(e.data.counts)
      }
    }
    // Eingebettete 3D-Modelle (oft viele MB) spielen für die Prüfung keine Rolle
    feed(worker).postMessage({ id: ++id, board: { ...j.board, stepData: undefined }, notes: catalogNotes() })
  } catch { fail() }
}
/** null: Der Stand ist überholt oder nicht prüfbar */
export const countFindings = (board: Board) => new Promise<StepCounts | null>(done => {
  const j = { board, done }
  // eine andere Platine (eigene Netzliste): Auf die bisherige wartet niemand mehr – an einer kaputten Datei hinge sonst jede folgende
  if (now && now.board.nets !== board.nets) { worker?.terminate(); worker = null; now.done(null); next?.done(null); now = next = null }
  if (now) { next?.done(null); next = j } else begin(j)
})
