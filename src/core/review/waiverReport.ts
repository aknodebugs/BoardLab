// Freigaben im Überblick: welche sind noch zugeordnet („aktiv"), welche verwaist – und der Bericht dazu.
// Die Zuordnung rechnet die Prüfungen neu (Regelprüfung, Entwurfsprüfung, Schaltplanprüfung, Bestellampel) und legt
// jede Freigabe auf den passenden Befund. Prüfungen, die die Oberfläche selbst erzeugt (Bereich „Prüfung": EMV, Thermik,
// Bauteilprüfung), reicht sie als `check` mit; ohne diese Liste bleiben solche Freigaben unbeurteilt („aktiv").
import type { Board } from '../model'
import { drcAll, drcWaivable, runDrc } from '../drc'
import { dfmReport } from '../dfm/findings'
import { designReviewSplit, reviewWaivable } from './review'
import { orderCheck, orderWaivable, type OrderResult } from '../export/order'
import { buildNetlist } from '../schematic/schematic'
import { schematicLint } from '../schematic/connect'
import { lcscOf } from '../export/jlc'
import { canWaive, orphanReason, splitWaived, waiverKey, WAIVER_AREA, type Waivable, type Waiver } from './waivers'
import { checkName, resultText, targetText, bandText, type CheckResult, type SimCheck } from './expect'

export interface WaiverEntry {
  waiver: Waiver
  state: 'aktiv' | 'verwaist'
  /** bei verwaist: warum; bei aktiv ohne Prüfmöglichkeit: Hinweis */
  why?: string
}

/** Schaltplanbefund als Freigabe-Objekt: der Text nennt Bauteile und Pins, er ist der Schlüssel */
export const ercWaivable = (i: { level: 'error' | 'warn'; text: string }): Waivable => ({ area: 'erc', kind: 'erc', severity: i.level, title: i.text, objs: [i.text] })

/** Befunde des Schaltplans (Netzliste + Lint) */
export function ercIssues(board: Board) {
  const s = board.schematic
  if (!s) return []
  const nl = buildNetlist(s)
  return [...nl.issues, ...schematicLint(s, nl)]
}

/** Alle offenen Warnungen, die sich freigeben lassen (Regelprüfung, Entwurfsprüfung, Schaltplanprüfung, Bestellampel), mit Schlüssel. order: schon gerechnete Bestellampel mit Teiledaten und Soll/Ist-Prüfungen */
export function openWarnings(board: Board, order: Pick<OrderResult, 'items'> = orderCheck(board)): (Waivable & { key: string })[] {
  const all: Waivable[] = []
  const drc = runDrc(board)
  for (const v of drc.violations) all.push(drcWaivable(v))
  for (const f of dfmReport(board, drc).warnings) all.push(...f.waive)
  for (const f of designReviewSplit(board).open) all.push(reviewWaivable(f))
  for (const i of splitWaived(ercIssues(board), board.waivers, ercWaivable).open) all.push(ercWaivable(i))
  for (const it of order.items) all.push(orderWaivable(it))
  const seen = new Set<string>(), out: (Waivable & { key: string })[] = []
  for (const w of all) {
    if (!canWaive(w)) continue
    const key = waiverKey(w)
    if (!seen.has(key)) { seen.add(key); out.push({ ...w, key }) }
  }
  return out
}

/** Bestellpunkte, die ohne Teiledaten nicht entstehen (Objekte: Bestellnummern oder Bezeichner) – ihre Freigaben lassen sich dort nicht beurteilen */
const NEEDS_PARTS = /^(?:stock-short|lcsc-missing|part-.+)$/
/** Welche Angaben hinter der Bestellampel standen: Antworten zu Bestellnummern (undefined = keine) und gültige Ergebnisse der Soll/Ist-Prüfungen */
export interface OrderKnown { parts?: Readonly<Record<string, unknown>>; checks?: { stale?: boolean } }

export function waiverEntries(board: Board, extra: {
  check?: readonly Waivable[]; order?: readonly Waivable[]; known?: OrderKnown
  /** schon berechnete Befunde (spart das erneute Rechnen) */
  drc?: readonly Waivable[]; review?: readonly Waivable[]
} = {}): WaiverEntry[] {
  const list = board.waivers ?? []
  if (!list.length) return []
  const all: Record<string, Waivable[] | undefined> = {}
  if (list.some(w => w.area === 'drc')) all.drc = extra.drc ? [...extra.drc] : drcAll(runDrc(board)).map(drcWaivable)
  if (list.some(w => w.area === 'review')) { if (extra.review) all.review = [...extra.review]; else { const r = designReviewSplit(board); all.review = [...r.open, ...r.waived.map(x => x.item)].map(reviewWaivable) } }
  if (list.some(w => w.area === 'erc')) all.erc = ercIssues(board).map(ercWaivable)
  if (list.some(w => w.area === 'order')) { const o = orderCheck(board); all.order = [...o.items, ...o.waived.map(x => x.item)].map(orderWaivable); if (extra.order) all.order.push(...extra.order) }
  // Ohne Regelprüfung, damit eine Freigabe nicht verwaist, nur weil die Stelle auch dort steht
  if (list.some(w => w.area === 'dfm')) all.dfm = dfmReport(board).all
  if (extra.check) all.check = [...extra.check]
  const codeOf = new Map(board.footprints.flatMap(f => { const c = lcscOf(f.props); return c ? [[c, c], [f.ref, c]] as const : [] })), known = extra.known
  /** Fehlt für diesen Bestellpunkt eine Angabe? Nummern, die nicht mehr in der Stückliste stehen, und gelöschte Prüfungen fragt niemand mehr ab */
  const blindTo = (w: Waiver) => NEEDS_PARTS.test(w.kind) ? !known?.parts || !!w.objs?.some(o => { const c = codeOf.get(o); return !!c && known.parts![c] === undefined })
    : w.kind === 'sim-check' && !!w.objs?.some(id => board.checks?.some(c => c.id === id) && (!known?.checks || !!known.checks.stale || !!extra.order?.some(o => o.kind === 'sim-check-unknown' && o.objs?.includes(id))))
  return list.map((w): WaiverEntry => {
    const pool = all[w.area]
    if (!pool) return { waiver: w, state: 'aktiv', why: 'Hier nicht prüfbar – wird in der jeweiligen Ansicht zugeordnet.' }
    if (w.area === 'order' && blindTo(w) && !(extra.order && !orphanReason(w, extra.order))) return { waiver: w, state: 'aktiv', why: 'Nur mit abgerufenen Teiledaten bzw. Prüfergebnissen prüfbar.' }
    const why = orphanReason(w, pool)
    return why ? { waiver: w, state: 'verwaist', why } : { waiver: w, state: 'aktiv' }
  })
}

const day = (iso: string) => iso ? iso.slice(0, 10).split('-').reverse().join('.') : ''
const cell = (s: string) => s.replace(/\|/g, '/').replace(/\s+/g, ' ').trim()

/** Bericht der Freigaben als Markdown (für den Export) – leer, wenn es keine gibt. */
export function waiverMarkdown(board: Board, entries: readonly WaiverEntry[] = waiverEntries(board)): string {
  if (!entries.length) return ''
  const act = entries.filter(e => e.state === 'aktiv'), orp = entries.filter(e => e.state === 'verwaist')
  const L: string[] = [`# Freigegebene Warnungen – ${board.name}`, '', `${act.length} Warnung${act.length === 1 ? '' : 'en'} bewusst hingenommen${orp.length ? `, ${orp.length} Freigabe${orp.length === 1 ? '' : 'n'} ohne passenden Befund (verwaist)` : ''}. Fehler lassen sich nicht freigeben und stehen nie in dieser Liste.`, '']
  const table = (es: readonly WaiverEntry[]) => {
    L.push('| Bereich | Warnung | Begründung | Freigegeben |', '|---|---|---|---|')
    for (const e of es) L.push(`| ${WAIVER_AREA[e.waiver.area]} | ${cell(e.waiver.title)}${e.waiver.objs?.length && e.waiver.area !== 'erc' ? ` (${cell(e.waiver.objs.join(', '))})` : ''} | ${cell(e.waiver.reason)}${e.state === 'aktiv' && e.why ? ` **Nicht geprüft:** ${cell(e.why)}` : ''} | ${day(e.waiver.date)} |`)
    L.push('')
  }
  if (act.length) table(act)
  if (orp.length) { L.push('## Verwaiste Freigaben', '', 'Zu diesen Freigaben gibt es keinen Befund mehr (oder er ist inzwischen ein Fehler) – sie wirken nicht und können entfernt werden.', ''); table(orp) }
  return L.join('\n')
}

/** Soll/Ist-Prüfungen mit Ergebnis als Markdown (für den Export) – leer, wenn es keine gibt. */
export function checksMarkdown(checks: readonly SimCheck[], results: readonly CheckResult[]): string {
  if (!checks.length) return ''
  const by = new Map(results.map(r => [r.id, r]))
  const L = ['# Soll/Ist-Prüfungen', '', '| | Prüfung | Soll | Ist | Herkunft des Sollwerts |', '|---|---|---|---|---|']
  for (const c of checks) {
    const r = by.get(c.id)
    const mark = !r ? '?' : r.status === 'ok' ? '✓' : r.status === 'fail' ? '✗' : '?'
    L.push(`| ${mark} | ${cell(checkName(c))} (${cell(targetText(c.target))}) | ${cell(bandText(c))} | ${r ? cell(resultText(c, r)) : 'nicht geprüft'} | ${cell((c.source ?? 'vom Nutzer festgelegt') + (c.estimated ? ' (geschätzt)' : ''))} |`)
  }
  return L.join('\n') + '\n'
}
