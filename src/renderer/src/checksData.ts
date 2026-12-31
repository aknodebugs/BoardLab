// Befunde des Schritts „Prüfung" zusammenstellen: Regelprüfung, Schaltungsregeln, Bauteilwerte, Fertigung und Wärme, dazu die Freigaben.
// Ohne Oberfläche, damit große Platinen im Hintergrund rechnen können (heavyJob.ts).
import type { Point } from '@core/easyeda/wechsel'
import { safeDrc } from './safeDrc'
import type { Board } from '@core/model'
import type { PartLibrary } from '@core/parts/resolve'
import { partChecks } from '@core/parts/partChecks'
import type { ThermalResult } from '@core/thermal/solver'
import { runChecks, type Finding } from '@core/checks'
import { drcWaivable, type DrcKind, type Violation } from '@core/drc'
import { sortFindings } from '@core/checkList'
import { dfmReport, dfmFindings, type DfmFinding } from '@core/dfm/findings'
import { coveredByReview } from '@core/review/derating'
import { designReviewSplit, reviewWaivable, reviewedRules, REVIEW_RULE_DATASHEET } from '@core/review/review'
import { splitWaived, type Waivable } from '@core/review/waivers'
import { ercIssues, ercWaivable, waiverEntries } from '@core/review/waiverReport'
import { areaOfDrc, type MarkId } from './statusJob'
import { tjState } from './thermalText'
import { fmt } from './util'
import type { Pkgs } from './panelParts'

export type CheckRow = Finding & { /** Häkchen der Kopfleiste, zu dem der Befund zählt; ohne: Bauteile, Wärme, EMV, Daten */ area?: MarkId; /** Ort liegt im Schaltplan */ sch?: true; /** konnte nicht geprüft werden, zählt nicht als in Ordnung */ unknown?: boolean; /** was geprüft wurde, Grenze in Worten */ checked?: string; limit?: string; /** Verstöße der Regelprüfung hinter der Zeile */ hits?: Violation[]; /** Freigabe dieses Befunds (nur Warnungen) */ w?: Waivable; /** Sammelzeile der Regelprüfung: Freigabe über die einzelnen Verstöße */ bulk?: Waivable[] }
/** Befund → Freigabe-Objekt für die Befunde des Bereichs „Prüfung" (Finding aus checks.ts, EMV, Bauteilprüfung, Thermik) */
export function findingWaivable(f: { severity: Waivable['severity']; category: string; title: string; refs?: string[]; at?: { x: number; y: number } }): Waivable {
  return { area: 'check', kind: f.category, severity: f.severity, title: f.title, objs: f.refs?.length ? f.refs : [f.title] }
}
export interface ChecksInput { board: Board; result: Pick<ThermalResult, 'parts' | 'model'> | null; pkgs: Pkgs; lib: PartLibrary; powers: Record<string, number>; extra: Finding[] }
export interface ChecksData { /** Grund, warum gar nicht geprüft werden konnte */ failed: string; findings: CheckRow[]; waived: { title: string; detail?: string; waiver: ReturnType<typeof splitWaived>['waived'][number]['waiver'] }[]; entries: ReturnType<typeof waiverEntries> }

export function checksData({ board, result, pkgs, lib, powers, extra }: ChecksInput): ChecksData {
  const drc = safeDrc(board)
  // Ohne Regelprüfung wäre jede weitere Zahl hier halb: ein Fehler mit dem Grund, sonst nichts
  if (drc.failed) return { failed: drc.failed, findings: [{ severity: 'error', category: 'Daten', title: 'Platine nicht geprüft', detail: drc.failed } as CheckRow], waived: [], entries: [] }
  const rv = designReviewSplit(board), dfm = dfmReport(board, drc), erc = splitWaived(ercIssues(board), board.waivers, ercWaivable)
  const partRef = (s: string) => /\b[A-Z]{1,4}\d+\b/.exec(s)?.[0]
  const gen: CheckRow[] = [...extra.filter(x => x.severity !== 'ok'), ...partChecks(board, pkgs, lib, powers), ...runChecks(board, drc)]
  if (result) for (const p of result.parts) {
    if (p.steadyJunction > p.tMax) gen.unshift({ severity: 'error', category: 'Thermik', title: `${p.ref} wird zu heiß: ${fmt(p.steadyJunction, 0)} °C`, detail: `Grenze ${p.tMax} °C bei ${fmt(p.power, 2)} W. Kühlkörper, mehr Kupfer oder Lüfter nötig.`, refs: [p.ref] })
    else if (tjState(p).cls === 'warn') gen.unshift({ severity: 'warn', category: 'Thermik', title: `${p.ref} ist thermisch grenzwertig: ${fmt(p.steadyJunction, 0)} °C`, detail: `${p.steadyJunction > p.tMax - 20 ? `Nur ${fmt(p.tMax - p.steadyJunction, 0)} °C Reserve bis ${p.tMax} °C` : tjState(p).why}.`, refs: [p.ref] })
  }
  // 2D-Modell: zu kühl gerechnet und ohne Bereich – das darf hier nicht still als „in Ordnung" durchgehen
  if (result?.model === '2d' && result.parts.length) gen.unshift({ severity: 'warn', category: 'Thermik', title: 'Wärme nur im 2D-Modell gerechnet', detail: 'Unter Bauteilen ist die Platine in Wirklichkeit wärmer. Im Schritt „Strom & Wärme" unter Umgebung „Lagen getrennt" wählen und neu rechnen.' })
  // Befunde der Regelprüfung: Sammelzeilen, freigegeben wird je Verstoß; übrige Befunde des Bereichs „Prüfung" einzeln
  const own = gen.filter(x => !x.drc), sp = splitWaived(own, board.waivers, findingWaivable)
  const open: CheckRow[] = [
    ...erc.open.map((x): CheckRow => ({ severity: x.level, category: 'Schaltung', title: x.text, detail: 'Steht im Schaltplan.', area: 'circuit', sch: true, w: ercWaivable(x), ...(x.at ? { at: x.at } : {}), ...(partRef(x.text) ? { refs: [partRef(x.text)!] } : {}) })),
    ...rv.open.map(x => ({ ...x, area: 'circuit', w: reviewWaivable(x) }) as CheckRow),
    // Je Regel eine Zeile, darin jede Stelle mit ihrem Text
    ...gen.filter(x => x.drc).map(x => ({ ...x, area: areaOfDrc(x.drc as DrcKind), hits: drc.violations.filter(v => v.kind === x.drc), detail: '', bulk: drc.violations.filter(v => v.kind === x.drc && v.severity === 'warn').map(drcWaivable) })),
    // Dieselbe Überlastung nennt die Entwurfsprüfung genauer; Fehler bleiben immer stehen
    ...sp.open.filter(x => x.severity === 'error' || !coveredByReview([...rv.open, ...rv.waived.map(q => q.item)], x)).map(x => ({ ...x, w: findingWaivable(x) })),
    ...dfmFindings(dfm).map(x => ({ ...x, area: 'fab' as const, bulk: (x as DfmFinding).waive }))
  ]
  if (!open.some(x => x.category === 'Schaltung' && !x.sch)) open.push({ severity: 'ok', category: 'Schaltung', title: 'Schaltungsregeln ohne Befund', area: 'circuit', detail: 'Geprüft: ' + [...reviewedRules(board), ...(board.datasheets ? [REVIEW_RULE_DATASHEET] : [])].join(', ') + '.' })
  const waived = [
    ...erc.waived.map(x => ({ title: x.item.text, detail: undefined as string | undefined, waiver: x.waiver })),
    ...drc.waived.map(x => ({ title: x.item.text, detail: undefined as string | undefined, waiver: x.waiver })),
    ...rv.waived.map(x => ({ title: x.item.title, detail: x.item.detail, waiver: x.waiver })),
    ...sp.waived.map(x => ({ title: x.item.title, detail: x.item.detail, waiver: x.waiver })),
    ...dfm.waived.map(x => ({ title: x.item.title, detail: undefined as string | undefined, waiver: x.waiver }))
  ]
  const entries = waiverEntries(board, { check: own.map(findingWaivable), drc: [...drc.violations, ...drc.waived.map(x => x.item)].map(drcWaivable), review: [...rv.open, ...rv.waived.map(x => x.item)].map(reviewWaivable) })
  return { failed: '', findings: sortFindings(open), waived, entries }
}

/** Fehler und Warnungen einzeln, so wie der Schritt „Prüfung" sie zählt: für den Vergleich zweier Runden (quelle.ts) */
export const checkPoints = (d: ChecksData): Point[] => d.findings.flatMap((f): Point[] => f.unknown ? [] : f.hits ? f.hits.flatMap((v): Point[] => v.severity === 'error' || v.severity === 'warn' ? [{ from: 'Regelprüfung', level: v.severity, text: v.text, at: v.at }] : [])
  : f.severity === 'error' || f.severity === 'warn' ? [{ from: f.category, level: f.severity, text: f.title, ...(f.at ? { at: f.at } : {}) }] : [])
