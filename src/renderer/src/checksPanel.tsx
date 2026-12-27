// Schritt „Prüfung": Befunde aus Regelprüfung, Schaltungsregeln, Bauteilwerten und Wärme an einer Stelle, mit Freigaben.
import { NotChecked, safeDrc } from './safeDrc'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as Keys } from 'react'
import type { Board } from '@core/model'
import type { PartLibrary } from '@core/parts/resolve'
import { partChecks } from '@core/parts/partChecks'
import type { ThermalResult } from '@core/thermal/solver'
import { runChecks, netStats, type Finding } from '@core/checks'
import { drcWaivable, type DrcKind, type Violation } from '@core/drc'
import { alikeFindings, sortFindings, groupFindings } from '@core/checkList'
import { dfmReport, dfmFindings, type DfmFinding } from '@core/dfm/findings'
import { coveredByReview } from '@core/review/derating'
import { designReviewSplit, reviewWaivable, REVIEW_BLIND, REVIEW_BLIND_TITLE, REVIEW_RULES, REVIEW_RULE_DATASHEET } from '@core/review/review'
import { splitWaived, type Waivable } from '@core/review/waivers'
import { waiverEntries } from '@core/review/waiverReport'
import { ercIssues, ercWaivable } from '@core/review/waiverReport'
import { areaOfDrc, type MarkId, type StepCounts } from './statusJob'
import { MARKS, markText, numOf } from './checkMarks'
import { Dot, ElectricPanel, type ElectricsRun } from './electricPanel'
import { findingWaivable, WaiveButton, WaivedList, WaiverManager } from './waiverUi'
import { GroupRow, Spots } from './dfmRows'
import { ReviewBrief } from './aiReview'
import { ImportNotes } from './importNotes'
import { ChipCard, StressCard } from './stressPanel'
import { CritiqueCard, QualityBars, VerdictDetails, VerdictHead } from './verdictPanel'
import type { VerdictRun } from './verdictJob'
import './viewPanel.css'
import { tjState } from './thermalText'
import { fmt, typing } from './util'
import type { Pkgs } from './panelParts'
import { arrangeRefs } from '@core/edit/labels'
import { bodyBoxes, partBodies } from '@core/edit/labelList'

const SEV: Record<Finding['severity'], string> = { error: 'Fehler', warn: 'Warnung', info: 'Hinweis', ok: 'In Ordnung' }
type CheckRow = Finding & { /** Häkchen der Kopfleiste, zu dem der Befund zählt; ohne: Bauteile, Wärme, EMV, Daten */ area?: MarkId; /** Ort liegt im Schaltplan */ sch?: true; /** konnte nicht geprüft werden, zählt nicht als in Ordnung */ unknown?: boolean; /** was geprüft wurde, Grenze in Worten */ checked?: string; limit?: string; /** Verstöße der Regelprüfung hinter der Zeile */ hits?: Violation[]; /** Freigabe dieses Befunds (nur Warnungen) */ w?: Waivable; /** Sammelzeile der Regelprüfung: Freigabe über die einzelnen Verstöße */ bulk?: Waivable[] }
export type ChecksTab = 'urteil' | 'befunde' | 'elektrik' | 'belastung' | 'chips'
const TABS: { k: ChecksTab; label: string; title: string; help: string }[] = [
  { k: 'urteil', label: 'Urteil', title: 'Gesamturteil, Annahmen, Teilnoten und Kritik', help: 'verdict' }, { k: 'befunde', label: 'Befunde', title: 'Alle Befunde aus Regeln, Schaltung, Bauteilen und Fertigung', help: 'checks' }, { k: 'elektrik', label: 'Elektrik', title: 'Ströme, Spannungsabfall, Erwärmung, Spannungen und Differenzpaare je Netz', help: 'head-bar' },
  { k: 'belastung', label: 'Belastung', title: 'Belastungsprobe: Kurzschluss, Verpolung, volle Last', help: 'stress-test' }, { k: 'chips', label: 'Chips', title: 'Chip für Chip: jeder Anschluss gegen seine Regel', help: 'chip-review' }
]
type Area = MarkId | 'more' | ''
/** Reiter, Bereich und zuletzt gezeigter Befund bleiben beim Sprung ins Layout und zurück stehen */
let lastTab: ChecksTab = 'urteil', lastArea: Area = '', lastCur = -1, lastBoard = ''
/** Reiter vorwählen, bevor der Schritt aufgeht (Karten der Kopfleiste, Bestellansicht) */
export const openChecksTab = (t: ChecksTab, area: Area = '') => { lastTab = t; if (area !== lastArea) lastCur = -1; lastArea = area; window.dispatchEvent(new CustomEvent('boardlab:checks-tab')) }
/** Verstöße einer Regel, jeder mit seinem Text und Sprung zur Stelle */
function Hits({ hits, onShow }: { hits: Violation[]; onShow(v: Violation): void }) {
  const [all, setAll] = useState(false), max = 6
  return <div className="hits" onClick={e => e.stopPropagation()}>
    {(all ? hits.slice(0, 500) : hits.slice(0, max)).map((v, i) => <button key={i} className="link" title="Im Layout zeigen" onClick={() => onShow(v)}>{v.text}</button>)}
    {hits.length > max && <button className="link more" aria-expanded={all} onClick={() => setAll(a => !a)}>{all ? 'Weniger' : `Alle ${hits.length} Stellen`}</button>}
    {all && hits.length > 500 && <small>Die ersten 500 von {hits.length}.</small>}
  </div>
}
export function ChecksPanel({ onFix, board, result, pkgs, lib, powers, extra, onShow, onChange, stale, verdict, flow, marks, setMarks, counts, electrics, netFocus, setNetFocus, onVolts, goFlow, onAt }: { board: Board; result: ThermalResult | null; pkgs: Pkgs; lib: PartLibrary; powers: Record<string, number>; extra: Finding[]; onShow?(f: Finding): void
  /** Gesamturteil (verdictJob.ts), Nummern der Kritik im Layout, Netzspannungen eintragen */
  /** wechselt, wenn der Hintergrund die Stromverteilung fertig hat (runChecks nutzt sie) */ flow?: unknown
  verdict: VerdictRun; marks: boolean; setMarks(on: boolean): void
  counts: StepCounts | null; electrics: ElectricsRun; netFocus: string; setNetFocus(n: string): void; onVolts(b: Board): void; goFlow(): void
  /** meldet, welcher Bereich gerade zu sehen ist (Knöpfe der Kopfleiste) */ onAt(a: MarkId | 'el' | ''): void
  /** Projekt ändern (Freigaben); fehlt es, gibt es keine Knöpfe zum Freigeben */
  onChange?(b: Board): void
  /** Platine selbst ändern (unbrauchbare Teile löschen) */
  onFix?(b: Board): void
  /** Rechenergebnisse, die eine Änderung verworfen hat: „veraltet – neu rechnen" statt „fehlt noch" */
  stale?: { thermal?: boolean; emc?: boolean } }) {
  const data = useMemo(() => {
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
    if (!open.some(x => x.category === 'Schaltung' && !x.sch)) open.push({ severity: 'ok', category: 'Schaltung', title: 'Schaltungsregeln ohne Befund', area: 'circuit', detail: 'Geprüft: ' + [...REVIEW_RULES, ...(board.datasheets ? [REVIEW_RULE_DATASHEET] : [])].join(', ') + '.' })
    const waived = [
      ...erc.waived.map(x => ({ title: x.item.text, detail: undefined as string | undefined, waiver: x.waiver })),
      ...drc.waived.map(x => ({ title: x.item.text, detail: undefined as string | undefined, waiver: x.waiver })),
      ...rv.waived.map(x => ({ title: x.item.title, detail: x.item.detail, waiver: x.waiver })),
      ...sp.waived.map(x => ({ title: x.item.title, detail: x.item.detail, waiver: x.waiver })),
      ...dfm.waived.map(x => ({ title: x.item.title, detail: undefined as string | undefined, waiver: x.waiver }))
    ]
    const entries = waiverEntries(board, { check: own.map(findingWaivable), drc: [...drc.violations, ...drc.waived.map(x => x.item)].map(drcWaivable), review: [...rv.open, ...rv.waived.map(x => x.item)].map(reviewWaivable) })
    return { failed: '', findings: sortFindings(open), waived, entries }
  }, [board, result, pkgs, lib, powers, extra, flow])
  const { waived, entries } = data
  const [area, setAreaRaw] = useState<Area>(lastArea)
  const findings = useMemo(() => !area ? data.findings : data.findings.filter(f => ((f as CheckRow).area ?? 'more') === area), [data.findings, area])
  const nets = useMemo(() => netStats(board).filter(n => Number.isFinite(n.minWidth)).sort((a, b) => Number(b.power) - Number(a.power) || a.minWidth - b.minWidth), [board])
  const notChecked = findings.filter(f => (f as CheckRow).unknown).length
  const count = (s: Finding['severity']) => findings.reduce((n, f) => (f as CheckRow).unknown ? n : (f as CheckRow).hits ? n + (f as CheckRow).hits!.filter(v => v.severity === s).length : n + Number(f.severity === s), 0)
  // Hinweise des Imports (oft zehn und mehr) als eine gegliederte Gruppe statt als lange Reihe gleicher Karten
  const isImport = (f: Finding) => f.category === 'Daten' && f.title === 'Import-Hinweis'
  const importRows = findings.filter(isImport), firstImport = findings.findIndex(isImport)
  // Befunde mit Ort: Klick zeigt die Stelle im Layout, F8 springt zum nächsten
  const where = (f: Finding) => !!onShow && (!!f.at || (f as CheckRow).sch && !!f.refs?.length || !!f.refs?.some(r => board.footprints.some(p => p.ref === r)))
  const [cur, setCurRaw] = useState(lastBoard === board.name ? lastCur : -1)
  /** gleich merken: Der Sprung ins Layout baut diese Ansicht im selben Zug ab */
  const setCur = (i: number) => { lastCur = i; lastBoard = board.name; setCurRaw(i) }
  const setArea = (a: Area) => { lastArea = a; lastCur = -1; setAreaRaw(a); setCur(-1) }
  const show = (i: number) => { setCur(i); onShow?.(findings[i]) }
  const groups = useMemo(() => groupFindings(findings), [findings]), alike = useMemo(() => alikeFindings(findings, groups), [findings, groups])
  const [tab, setTabRaw] = useState<ChecksTab>(lastTab), bar = useRef<HTMLDivElement>(null)
  const setTab = (k: ChecksTab) => { lastTab = k; setTabRaw(k); const a = bar.current?.closest('aside'); if (a) a.scrollTop = 0 }
  useEffect(() => { const on = () => { setTabRaw(lastTab); setAreaRaw(lastArea); setCur(lastCur) }; window.addEventListener('boardlab:checks-tab', on); return () => window.removeEventListener('boardlab:checks-tab', on) }, [])
  useEffect(() => { onAt(tab === 'elektrik' ? 'el' : tab === 'befunde' && area !== 'more' ? area : '') }, [tab, area]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onAt(''), []) // eslint-disable-line react-hooks/exhaustive-deps
  // Nach dem Rücksprung steht der zuletzt gezeigte Befund wieder im Blick
  useEffect(() => { if (cur >= 0) bar.current?.closest('aside')?.querySelector('.finding.cur, .finding-li.cur')?.scrollIntoView({ block: 'center' }) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const keys = (e: Keys) => {
    const i = TABS.findIndex(t => t.k === tab), n = TABS.length, to = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i + n - 1) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1
    if (to < 0) return
    e.preventDefault(); e.stopPropagation(); setTab(TABS[to].k); (bar.current?.children[to] as HTMLElement | undefined)?.focus()
  }
  /** Bezeichner auf Pads: gleich hier neben ihr Bauteil setzen. Nur die betroffenen; Gesperrte bleiben stehen */
  const [tidied, setTidied] = useState('')
  const tidy = (refs: string[]) => {
    const want = new Set(refs), r = arrangeRefs(board, board.footprints.flatMap((f, i) => want.has(f.ref) ? [i] : []), bodyBoxes(partBodies(board, f => pkgs.get(f.ref))))
    if (r.moved) onChange?.(r.board)
    const rest = [r.stuck.length ? `${r.stuck.length} ohne freien Platz (${r.stuck.slice(0, 5).join(', ')}${r.stuck.length > 5 ? ' …' : ''})` : '', r.locked ? `${r.locked} gesperrt` : ''].filter(Boolean).join(', ')
    setTidied(r.moved ? `${r.moved} Bezeichner neben ihr Bauteil gesetzt${rest ? `; ${rest}` : ''}. Strg+Z nimmt es zurück.` : rest ? `Nichts verschoben: ${rest}.` : 'Alle Bezeichner stehen schon richtig.')
  }
  /** einzelne Stellen eines Fertigungsbefunds */
  const spots = (f: Finding, i: number) => onShow && (f as CheckRow).hits ? <Hits hits={(f as CheckRow).hits!} onShow={v => { setCur(i); onShow({ ...f, at: v.at, refs: v.refs }) }} /> : onShow && (f as DfmFinding).spots && <Spots spots={(f as DfmFinding).spots} onShow={s => { setCur(i); onShow({ ...f, at: s.at, refs: s.refs }) }} />
  const jump = useRef<(e: KeyboardEvent) => void>(() => undefined)
  jump.current = e => {
      // nicht hinter einem offenen Dialog und nicht, während in einem Feld getippt wird (Begründung einer Freigabe)
      const el = e.target as HTMLElement | null
      if (e.key !== 'F8' || !onShow || e.defaultPrevented || document.querySelector('.dlgback') || typing(el)) return
      const idx = findings.map((f, i) => where(f) ? i : -1).filter(i => i >= 0)
      if (!idx.length) return
      e.preventDefault()
      const next = e.shiftKey ? [...idx].reverse().find(i => i < cur) ?? idx[idx.length - 1] : idx.find(i => i > cur) ?? idx[0]
      show(next)
  }
  useEffect(() => { const on = (e: KeyboardEvent) => jump.current(e); window.addEventListener('keydown', on); return () => window.removeEventListener('keydown', on) }, [])
  return (
    <>
      <div className="vptabs" role="tablist" aria-label="Prüfung" ref={bar} onKeyDown={keys}>{TABS.map(t => <button key={t.k} role="tab" data-help={t.help} aria-selected={tab === t.k} tabIndex={tab === t.k ? 0 : -1} className={tab === t.k ? 'on' : ''} title={`${t.title} (Pfeiltasten links und rechts)`} onClick={() => setTab(t.k)}>{t.label}</button>)}</div>
      {tab === 'urteil' && <>
        <VerdictHead run={verdict} />
        <VerdictDetails run={verdict} board={board} onChange={onChange} />
        <CritiqueCard run={verdict} board={board} marks={marks} setMarks={setMarks} onShow={onShow && (i => { setMarks(true); onShow({ severity: 'info', category: 'Layout', title: i.what, detail: i.why, refs: i.refs, at: i.at }) })} />
        <QualityBars run={verdict} />
      </>}
      {tab === 'belastung' && <StressCard board={board} lib={lib} onShow={onShow} />}
      {tab === 'chips' && <ChipCard board={board} onShow={onShow} />}
      {tab === 'elektrik' && <ElectricPanel board={board} run={electrics} focus={netFocus} setFocus={setNetFocus} onChange={b => onChange?.(b)} onVolts={onVolts} goFlow={goFlow} />}
      {tab === 'befunde' && <>
      <div className="areas" role="group" aria-label="Bereich">
        <button className={area ? '' : 'on'} aria-pressed={!area} onClick={() => setArea('')}>Alle</button>
        {MARKS.map(d => { const m = counts?.marks.find(x => x.id === d.id), n = numOf(m); return <button key={d.id} className={area === d.id ? 'on' : ''} aria-pressed={area === d.id} title={`${markText(m)}\nGeprüft: ${d.about}`} onClick={() => setArea(d.id)}><Dot cls={m?.state ?? 'open'} />{d.label}{n > 0 && <small>{n}</small>}</button> })}
        <button className={area === 'more' ? 'on' : ''} aria-pressed={area === 'more'} title="Bauteilwerte, Wärme, EMV und Hinweise zu den Daten" onClick={() => setArea('more')}>Weitere</button>
      </div>
      <h2>Prüfergebnis</h2>
      {data.failed && <NotChecked why={data.failed} board={board} onChange={onFix} />}
      {!data.failed && <div className="cards">
        <div className={`stat ${count('error') ? 'error' : 'ok'}`}><b>{count('error')}</b><span>Fehler</span></div>
        <div className={`stat ${count('warn') ? 'warn' : 'ok'}`}><b>{count('warn')}</b><span>Warnungen</span></div>
        <div className="stat"><b>{count('info')}</b><span>Hinweise</span></div>
        {notChecked > 0 && <div className="stat" title="Dafür fehlt eine Angabe. Das zählt nicht als in Ordnung."><b>{notChecked}</b><span>nicht geprüft</span></div>}
        {waived.length > 0 && <div className="stat"><b>{waived.length}</b><span>freigegeben</span></div>}
      </div>}
      <p className="hint">Diese Prüfung rechnet nach jeder Änderung sofort neu – Fehler blockieren immer, Warnungen lassen sich einzeln mit Begründung freigeben.</p>
      {!area || area === 'more' || findings.length ? null : <p className="hint">{markText(counts?.marks.find(x => x.id === area))}.</p>}
      {(!area || area === 'more') && !extra.length && (stale?.emc
        ? <p className="hint stale">EMV-Befunde veraltet – die Platine wurde geändert. Im Schritt „EMV" neu analysieren.</p>
        : <p className="hint">EMV-Befunde fehlen noch – im Schritt „EMV" analysieren, dann erscheinen sie hier.</p>)}
      {(!area || area === 'more') && !result && (stale?.thermal
        ? <p className="hint stale">Thermische Prüfung veraltet – die Platine wurde geändert. Im Schritt „Strom & Wärme" neu berechnen.</p>
        : <p className="hint">Thermische Prüfung fehlt noch – im Schritt „Strom & Wärme" berechnen, dann erscheinen Überhitzungen hier.</p>)}
      <div className="findings">
        {findings.map((f, i) => groups.has(i) ? groups.get(i) && <GroupRow key={'g' + i} g={groups.get(i)!} rows={findings} cur={cur} canShow={where} onPick={show} board={board} onChange={onChange} sub={spots} /> : alike.get(i) === null ? null : isImport(f) ? i === firstImport && <ImportNotes key="import" inList warnings={importRows.map(x => x.detail)} action={onChange ? n => <WaiveButton items={importRows.filter(x => n.raw.includes(x.detail)).flatMap(x => x.w ? [x.w] : [])} board={board} onChange={onChange} label="Freigeben …" /> : undefined} /> : (
          <div key={i} className={`finding ${f.severity}${where(f) ? ' jump' : ''}${cur === i ? ' cur' : ''}`} onClick={where(f) ? () => show(i) : undefined} title={where(f) ? 'Klick zeigt die Stelle im Layout (F8: nächster Befund)' : undefined} data-help={(f as { rule?: string }).rule?.startsWith('esp32') ? 'check-esp32' : (f as { rule?: string }).rule === 'voltages' ? 'check-voltages' : undefined}>
            <div className="fhead"><span className={`chip ${(f as CheckRow).unknown ? 'open' : f.severity}`}>{(f as CheckRow).unknown ? '? nicht geprüft' : SEV[f.severity]}</span><em>{(f as CheckRow).hits ? MARKS.find(m => m.id === (f as CheckRow).area)?.label : f.category}</em></div>
            <b>{f.title}</b>{f.detail && <p>{f.detail}</p>}{alike.get(i) && <p className="alike" onClick={e => e.stopPropagation()}>Ebenso: {alike.get(i)!.map(k => <button key={k} className={'link' + (cur === k ? ' on' : '')} title={findings[k].detail} onClick={() => show(k)}>{findings[k].refs![0]}</button>)}</p>}
            {(f as { rule?: string }).rule === 'voltages' && <button className="link" onClick={e => { e.stopPropagation(); setTab('elektrik') }}>Spannungen ansehen und eintragen …</button>}
            {(f.source || (f as CheckRow).checked && f.severity !== 'ok') && <details className="fsrc" onClick={e => e.stopPropagation()}><summary>Grenze und Quelle</summary>{(f as CheckRow).checked && f.severity !== 'ok' && <p className="fsource">Geprüft: {(f as CheckRow).checked}{(f as CheckRow).limit ? ` · Grenze: ${(f as CheckRow).limit}` : ''}</p>}{f.source && <p className="fsource">Quelle: {f.source}</p>}</details>}
            {spots(f, i)}
            {onChange && (f as CheckRow).hits?.some(v => v.labels) && (() => { const refs = [...new Set((f as CheckRow).hits!.flatMap(v => v.labels ?? []))]; return <button title="Setzt diese Bezeichner neben ihr Bauteil, wo sie keine Pads und keine andere Beschriftung überdecken" onClick={e => { e.stopPropagation(); tidy(refs) }}>Bezeichner ordnen ({refs.length})</button> })()}
            {tidied && (f as CheckRow).drc === 'silk' && <p className="hint" role="status">{tidied}</p>}
            {onChange && f.severity === 'warn' && (f.w || f.bulk?.length) && <WaiveButton items={f.w ? [f.w, ...(alike.get(i) ?? []).flatMap(k => (findings[k] as CheckRow).w ?? [])] : f.bulk!} board={board} onChange={onChange} />}
          </div>
        ))}
      </div>
      <details className="blind" data-help="check-open"><summary>{REVIEW_BLIND_TITLE} ({REVIEW_BLIND.length})</summary><ul>{REVIEW_BLIND.map(x => <li key={x.id}>{x.text}</li>)}</ul></details>
      {onChange ? <WaivedList rows={waived} board={board} onChange={onChange} /> : null}
      {onChange ? <WaiverManager entries={entries} board={board} onChange={onChange} /> : null}
      <ReviewBrief board={board} />
      <h2>Netze und Strombelastbarkeit</h2>
      <p className="hint">Dauerstrom, den die schwächste Leiterbahn des Netzes bei +10 °C Erwärmung trägt (IPC-2221). Innen ist das Kupfer dünner – die schwächste Bahn ist darum nicht immer die schmalste. Kupferflächen sind nicht eingerechnet.</p>
      <table className="tbl">
        <thead><tr><th>Netz</th><th>schmalste</th><th>max. Strom</th><th>Länge</th></tr></thead>
        <tbody>{nets.slice(0, 200).map(n => (
          <tr key={n.net}><td><b>{n.name || '–'}</b>{n.power && <span className="chip info">Versorgung</span>}</td><td>{fmt(n.minWidth, 2)} mm</td><td title={n.weak ? `schwächste Leiterbahn: ${fmt(n.weak.w, 2)} mm auf ${n.weak.layer}, bei x ${fmt(n.weak.at.x, 1)} / y ${fmt(n.weak.at.y, 1)} mm` : undefined}>{fmt(n.maxCurrent, 2)} A{n.weak && n.weak.w > n.minWidth + 1e-6 && <div className="sub">{fmt(n.weak.w, 2)} mm, {n.weak.layer}</div>}</td><td>{fmt(n.length, 0)} mm</td></tr>
        ))}</tbody>
      </table>
      <p className="hint">Bauteilprüfung: Datenblatt-Grenzwerte gegen die Spannungen der Versorgungsnetze (aus Netznamen wie +12V, 3V3) – erkennt u. a. zu knappe Spannungsfestigkeit, überlastete Widerstände und falsch herum beschaltete N-/P-Kanal-MOSFETs. Signalpegel und Ströme prüft erst die Schaltungssimulation.</p>
      </>}
    </>
  )
}
