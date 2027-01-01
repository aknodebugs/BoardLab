// Gesamturteil, Teilnoten, offene Annahmen und die Kritik mit nummerierten Stellen (Schritt „Prüfung"; das Urteil allein auch in „Stückliste & Export").
import { useState } from 'react'
import type { Board, Vec2 } from '@core/model'
import type { CritiqueItem } from '@core/quality/critique'
import type { GutachtenPoint } from '@core/quality/gutachten'
import { adviceLabel, critiqueAdvice, userCoords, windowText } from '@core/quality/critiqueText'
import { failedTitle } from '@core/quality/gateText'
import { LAYOUT_READY, PART_READY } from '@core/quality/limits'
import { FORMER, formerLines, settleFormer } from '@core/review/reviewTrail'
import { acceptPoints, confirmAssumptions, revokePoints } from '@core/quality/verdict'
import { TAKEN } from '@core/quality/release'
import type { VerdictRun, VerdictView } from './verdictJob'
import { boardOrigin, originFrame } from './layout/origin'
import './verdictPanel.css'

export const VERDICT_TONE: Record<VerdictView['verdict'], 'ok' | 'warn' | 'stop'> = { bestellfertig: 'ok', 'fast fertig': 'warn', 'nicht beurteilt': 'warn', 'nicht fertig': 'stop' }
const MEANS: Record<VerdictView['verdict'], string> = { bestellfertig: 'Bestellfertig, soweit sich das hier prüfen lässt', 'fast fertig': 'Nichts ist falsch, aber es ist noch etwas zu klären', 'nicht beurteilt': 'Die Fertigung ist geprüft, die Schaltung noch nicht', 'nicht fertig': 'So nicht bestellen' }
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
/** Stellen in der Zählung des Layouts: derselbe Nullpunkt wie in dessen Feldern und Statuszeile */
const inLayout = (b: Board) => { const { toUser } = originFrame(b, boardOrigin()); return (t: string) => userCoords(t, toUser) }

export function VerdictHead({ run }: { run: VerdictRun }) {
  const v = run.data
  if (!v) return <p className="hint" data-help="verdict">{run.failed ? `Gesamturteil: nicht geprüft, die Rechnung ist ausgefallen${run.why ? ` (${run.why})` : ''}.` : 'Gesamturteil wird gerechnet …'}</p>
  const n = v.blockers.length + v.todo.length
  // Während neu gerechnet wird, gilt ein grünes Urteil nicht mehr: Die letzte Änderung kann es umgeworfen haben
  if (run.busy && v.verdict === 'bestellfertig') return <div className="orderlight verdict warn" data-help="verdict" aria-busy="true"><i /><div><b>Wird neu geprüft</b><span>Vor der letzten Änderung war die Platine bestellfertig.</span></div></div>
  return <div className={`orderlight verdict ${VERDICT_TONE[v.verdict]}`} data-help="verdict" aria-busy={run.busy}><i /><div><b>{v.asks ? 'Schaltung nicht beurteilt' : cap(v.verdict)}</b><span>{MEANS[v.verdict]}. {!!v.asks?.length && `Es fehlen ${v.asks.join(' und ')}. `}{v.verdict === 'bestellfertig' && v.pending.length > 0 && `Vor dem Bestellen noch offen: ${v.pending.join(', ')}. `}{n ? count(n, 'offener Punkt', 'offene Punkte') + '. ' : ''}{v.taken.length > 0 && <strong>{TAKEN}. </strong>}Layoutnote {v.score === null ? 'nicht bewertbar' : `${v.score} von 100`}.{run.busy ? ' Wird neu gerechnet …' : ''}</span></div></div>
}

/** Unter demselben Dateinamen lag vorher etwas anderes: seine Funde ansehen, übernehmen oder verwerfen */
function FormerRow({ board, onChange }: { board: Board; onChange?(b: Board): void }) {
  const l = formerLines(board); if (!l.length) return null
  return <div className="advice" data-help="guided-review"><b>{FORMER} nicht übernommen ({l.length})</b><ul className="vlist">{l.map((t, i) => <li key={i}>{windowText(t)}</li>)}</ul>
    {onChange && <div className="waiveform"><button onClick={() => onChange(settleFormer(board, true))}>Übernehmen</button><button onClick={() => onChange(settleFormer(board, false))}>Verwerfen</button></div>}
    <p className="hint">Ist es dasselbe Projekt, übernehmen; was nicht mehr passt, heißt dann „Stelle geändert“. Gehören sie zu einem anderen Projekt, verwerfen. Gefragt wird nur einmal.</p></div>
}
/** Freigabe mit Pflichtbegründung: Abweichung vom Wunsch oder hingenommene Gefahr */
function WishRow({ board, points, risk, onChange }: { board: Board; points: VerdictView['points']; risk?: boolean; onChange(b: Board): void }) {
  // Angehakt ist zuerst nur kleinere Abweichung vom Wunsch. Fehlende Spannung, Strom, Hauptfunktion und jede Gefahr hakt der Nutzer selbst an. Abgewählte Punkte bleiben offen
  const [pickOff, setOff] = useState<string[] | null>(null), mine = points.filter((p, i, l) => p.way === (risk ? 'risk' : 'wish') && !p.key.startsWith(FORMER) && l.findIndex(q => q.key === p.key) === i), off = pickOff ?? (risk && mine.length > 1 ? mine : mine.filter(p => p.single)).map(p => p.key), chosen = mine.filter(p => !off.includes(p.key))
  const [open, setOpen] = useState(false), [why, setWhy] = useState(''), [err, setErr] = useState('')
  const go = () => { try { onChange(acceptPoints(board, chosen, why).board); setOpen(false); setWhy(''); setOff(null) } catch (e) { setErr((e as Error).message) } }
  return <div className="advice" data-help="design-wish"><b>{risk ? 'Risiken, die du entscheiden musst' : 'Anders gebaut als gewünscht'}</b>
    <ul className={open && mine.length > 1 ? 'pick' : ''}>{mine.map(p => <li key={p.key}>{open && mine.length > 1 ? <label className="check"><input type="checkbox" checked={!off.includes(p.key)} onChange={e => setOff(e.target.checked ? off.filter(k => k !== p.key) : [...off, p.key])} /><span>{windowText(p.text)}</span></label> : windowText(p.text)}</li>)}</ul>
    {!open ? <button onClick={() => setOpen(true)}>{risk ? 'Hinnehmen …' : 'So lassen …'}</button> : <div className="waiveform">
      <input autoFocus value={why} placeholder="Warum ist das so gewollt? (Pflicht)" aria-label="Begründung der Abweichung" onChange={e => { setWhy(e.target.value); setErr('') }} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && chosen.length && why.trim().length >= 3) go(); if (e.key === 'Escape') setOpen(false) }} />
      <button disabled={!chosen.length || why.trim().length < 3} onClick={go}>{mine.length > 1 ? `${chosen.length} von ${mine.length} freigeben` : 'Freigeben'}</button><button className="ghost" onClick={() => setOpen(false)}>Abbrechen</button>{err && <em className="err">{err}</em>}</div>}
    <p className="hint">Der Punkt gilt dann als entschieden; die Begründung steht im Projekt. Wird es später schlimmer, fragt BoardLab neu. Zurücknehmen geht unten bei „Hingenommen, nicht gelöst“.</p></div>
}

/** Offene Punkte, Annahmen und was ein Mensch bestätigen muss */
export function VerdictDetails({ run, board, onChange }: { run: VerdictRun; board: Board; onChange?(b: Board): void }) {
  const v = run.data, d = board.design, unseen = d?.unseen ?? [], at = inLayout(board); if (!v) return null
  // Die Annahmen stehen unten einzeln, der Wunsch und die Risiken haben ihre eigene Karte
  const todo = [...v.blockers.filter(g => !(v.wish.length && /Wunsch/.test(g.title) && !/ohne Gegenstelle/.test(g.detail))).map(g => ({ t: `${failedTitle(g.title)}: ${g.detail}`, bad: true })), ...v.todo.filter(t => !/^Annahme bestätigen lassen/.test(t) && !(onChange && v.risks.includes(t))).map(t => ({ t, bad: false }))]
  return <>
    <FormerRow board={board} onChange={onChange} />
    {onChange && v.wish.length > 0 && <WishRow board={board} points={v.points} onChange={onChange} />}
    {onChange && v.points.some(p => p.way === 'risk' && !p.key.startsWith(FORMER)) && <WishRow board={board} points={v.points} risk onChange={onChange} />}
    {todo.length > 0 && <details className="fold" open><summary>Offene Punkte ({todo.length})</summary><ul className="vlist">{todo.map((x, i) => <li key={i} className={x.bad ? 'bad' : ''}>{x.bad && <span className="chip error">sperrt</span>}{at(x.t)}</li>)}</ul></details>}
    {d && d.assumptions.length > 0 && <details className="fold" open={unseen.length > 0} data-help="design-wish"><summary>Annahmen des Entwurfs{unseen.length > 0 && <span className="chip warn">{unseen.length} unbestätigt</span>}</summary>
      <p className="hint">Auftrag: „{d.wish}“</p>
      <ul className="vlist">{d.assumptions.map((a, i) => <li key={i}>{windowText(a)}</li>)}</ul>
      {unseen.length > 0 && onChange && <button className="primary" onClick={() => onChange(confirmAssumptions(board))} title="Danach zählt das Urteil sie nicht mehr als offen">Annahmen stimmen</button>}</details>}
    {d && d.open.length > 0 && <details className="fold" open><summary>Gewünscht, aber nicht umgesetzt ({d.open.length})</summary><ul className="vlist">{d.open.map((a, i) => <li key={i}>{windowText(a)}</li>)}</ul></details>}
    {v.taken.length > 0 && <details className="fold"><summary>Hingenommen, nicht gelöst ({v.taken.length})</summary><ul className="vlist">{v.taken.map((x, i) => <li key={i}>{x.text} <small>Begründung: {x.reason}</small>{onChange && <> <button className="link" title="Der Punkt ist danach wieder offen" onClick={() => onChange(revokePoints(board, [x.key]).board)}>Zurücknehmen</button></>}</li>)}</ul></details>}
    <details className="fold"><summary>Vor dem Bestellen selbst bestätigen ({v.confirm.length})</summary><ul className="vlist">{v.confirm.map((x, i) => <li key={i}>{x}</li>)}</ul></details>
    {v.judged.length > 0 && <details className="fold" data-help="guided-review"><summary>Von der KI beurteilt ({v.judged.length})</summary><p className="hint">Urteile der geführten Prüfung. Ob ein Datenblattwert stimmt, hat BoardLab nicht nachgeprüft.</p><ul className="vlist">{v.judged.map((x, i) => <li key={i}>{x}</li>)}</ul></details>}
    <details className="fold"><summary>Hier nicht geprüft ({v.notChecked.length})</summary><ul className="vlist">{v.notChecked.map((x, i) => <li key={i}>{x}</li>)}</ul></details>
  </>
}

export function QualityBars({ run }: { run: VerdictRun }) {
  const v = run.data; if (!v) return null
  return <section data-help="score-layout"><h2>Layoutnote <small>{v.score === null ? 'nicht bewertbar' : `${v.score} von 100, nötig ${LAYOUT_READY}`}</small></h2>
    <div className="qbars">{v.parts.map(p => { const tone = p.score === null ? 'open' : p.score < PART_READY ? 'bad' : p.score < LAYOUT_READY ? 'warn' : 'ok'
      return <details key={p.key}><summary><span>{p.label}</span><i><em className={tone} style={{ width: `${p.score ?? 0}%` }} /></i><b>{p.score ?? (/nicht vorhanden|kein /.test(p.detail) ? 'entfällt' : 'offen')}</b></summary><p>{p.detail}</p></details> })}</div>
    {v.cappedBy && <p className="hint">Begrenzt durch {v.cappedBy}.</p>}
    <p className="hint">Bewertet nur Anordnung und Verlegung. Jeder Teil braucht mindestens {PART_READY}. Ob die Platine fertig ist, sagt das Urteil oben.</p></section>
}

const LEVEL = { wichtig: 'wichtig', empfehlung: 'Empfehlung', hinweis: 'Hinweis' } as const
/** Welche Nummern im Layout stehen: die der Kritik, die des Gutachtens oder keine */
export type MarkSet = '' | 'kritik' | 'gutachten'
/** Gutachten zu Anordnung und Verlegung: wenige Punkte mit Stelle, Folge und Vorschlag, dazu was gut gelöst ist */
export function OpinionCard({ run, board, onShow, marks, setMarks }: { run: VerdictRun; board: Board; onShow?(p: GutachtenPoint, spot: number): void; marks: boolean; setMarks?(on: boolean): void }) {
  const v = run.data, g = v?.opinion, at = inLayout(board); if (!v) return null
  if (!g) return <section data-help="layout-opinion"><h2>Anordnung und Verlegung</h2><p className="hint">Nicht beurteilt: Die Rechnung ist ausgefallen.</p></section>
  // Themen ganz ohne Urteil: Sie stehen neben dem Urteil, damit „sinnvoll" nicht mehr sagt, als geprüft ist
  const open = new Set(g.topics.filter(t => g.topics.every(o => o.topic !== t.topic || o.state === 'nicht beurteilt')).map(t => t.topic)).size
  const tone = g.verdict === 'nicht beurteilt' || g.verdict === 'Wichtiges offen' ? 'open' : g.verdict === 'sinnvoll' ? 'ok' : g.verdict === 'überarbeiten' ? 'error' : 'warn'
  return <section className="opinion" data-help="layout-opinion"><h2>Anordnung und Verlegung <span className={`chip ${tone}`}>{g.verdict}</span>{open > 0 && g.verdict !== 'Wichtiges offen' && <span className="chip open" title="Themen, die auf der Platine vorkommen und hier nicht beurteilt werden konnten">{open} offen</span>}</h2>
    <p>{g.text}</p>
    {g.fab && <p className="hint">{g.fab}.</p>}
    {g.points.length > 0 && setMarks && <label className="check line"><input type="checkbox" checked={marks} onChange={e => setMarks(e.target.checked)} />Nummern im Layout zeigen</label>}
    <ol className="crit">{g.points.map(p => <li key={p.key} className={p.level === 'wichtig' ? 'bad' : ''}>
      <button className="critnr" disabled={!onShow || !p.spots.length} title="Stelle im Layout zeigen" aria-label={`Punkt ${p.nr} im Layout zeigen`} onClick={() => onShow?.(p, 0)}>{p.nr}</button>
      <div><small>{p.part === 'anordnung' ? 'Anordnung' : 'Verlegung'} · {LEVEL[p.level]}</small><b>{p.title}</b><p>{at(p.what)}</p><p>{p.why}</p><p className="todo">Besser: {at(p.advice)}</p>
        {onShow && p.spots.length > 1 && <p className="spotrow">Stellen: {p.spots.map((s, k) => <button key={k} className="link" title={at(s.text)} onClick={() => onShow(p, k)}>{s.refs[0] || s.net || k + 1}</button>)}{p.count > p.spots.length && <span>und {p.count - p.spots.length} weitere</span>}</p>}</div></li>)}</ol>
    {g.notJudged.length > 0 && <details className="fold" open><summary>Nicht beurteilt ({g.notJudged.length})</summary><ul className="vlist">{g.notJudged.map(x => <li key={x}>{at(x)}</li>)}</ul></details>}
    {g.good.length > 0 && <details className="fold" open={!g.points.length && !g.notJudged.length}><summary>Gut gelöst ({g.good.length})</summary><ul className="vlist">{g.good.map(x => <li key={x}>{x}</li>)}</ul></details>}
    {g.minor.length > 0 && <details className="fold"><summary>Kleinigkeiten ({g.minor.length})</summary><ul className="vlist">{g.minor.map(x => <li key={x}>{at(x)}</li>)}</ul></details>}
    <p className="hint">Beurteilt nach Richtwerten aus guten Platinen. Das Gutachten sperrt die Bestellung nicht und gibt sie auch nicht frei.</p></section>
}

export function CritiqueCard({ run, board, onShow, marks, setMarks }: { run: VerdictRun; board: Board; onShow?(i: CritiqueItem): void; marks: boolean; setMarks?(on: boolean): void }) {
  const v = run.data, at = inLayout(board); if (!v) return null
  // Was sperrt, steht offen da. Die Stellen, die nur die Layoutnote drücken, sind eingeklappt: Das Wichtige daraus sagt schon das Gutachten
  const hard = v.items.filter(i => i.kind === 'sperre'), soft = v.items.filter(i => i.kind !== 'sperre')
  const rows = (l: CritiqueItem[]) => <ol className="crit">{l.map(i => <li key={i.nr} className={i.kind === 'sperre' ? 'bad' : ''}>
      <button className="critnr" disabled={!onShow} title="Stelle im Layout zeigen" aria-label={`Stelle ${i.nr} im Layout zeigen`} onClick={() => onShow?.(i)}>{i.nr}</button>
      <div><small>{i.topic}{i.kind === 'sperre' ? ' · sperrt' : ''}</small><b>{at(i.what)}</b><p>{at(i.why)}</p>{critiqueAdvice(i).map((a, k) => <p key={a} className="todo">{k ? '' : adviceLabel(i)}{at(a)}</p>)}{!!i.also?.length && <p>Dazu: {at(i.also.join('; '))}</p>}</div></li>)}</ol>
  return <section data-help="critique"><h2>Kritik <small>{v.items.length ? v.items.length + v.rest === 1 ? 'eine Stelle' : `${v.items.length + v.rest} Stellen, schlimmste zuerst` : 'keine Stelle auffällig'}</small></h2>
    {v.items.length > 0 && setMarks && <label className="check line"><input type="checkbox" checked={marks} onChange={e => setMarks(e.target.checked)} />Nummern im Layout zeigen</label>}
    {hard.length > 0 && rows(hard)}
    {soft.length > 0 && <details className="fold" open={!v.opinion}><summary>Was die Layoutnote drückt ({soft.length})</summary>{rows(soft)}</details>}
    {v.rest > 0 && <p className="hint">{count(v.rest, 'weitere Stelle', 'weitere Stellen')} mit kleinerer Wirkung.</p>}</section>
}
