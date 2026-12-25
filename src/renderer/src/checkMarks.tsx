// Vier Häkchen über der Ansicht: Verbindungen, Schaltung, Regeln, Fertigung – und die Liste ihrer Befunde mit Sprung zur Stelle.
// Die Zahlen stammen aus statusJob.ts, wie die Punkte der Schrittleiste.
import type { Vec2 } from '@core/model'
import type { Mark, MarkId, MarkRow, StepCounts } from './statusJob'
import { Dot } from './electricPanel'
import './checkMarks.css'

export const MARKS: { id: MarkId; label: string; about: string; key: string }[] = [
  { id: 'conn', label: 'Verbindungen', about: 'offene Verbindungen und Kurzschlüsse', key: 'Strg+Umschalt+1' },
  { id: 'circuit', label: 'Schaltung', about: 'Schaltplan und typische Beschaltungsfehler', key: 'Strg+Umschalt+2' },
  { id: 'rules', label: 'Regeln', about: 'Abstände, Leiterbahnen, Sperrbereiche, Netzspannung', key: 'Strg+Umschalt+3' },
  { id: 'fab', label: 'Fertigung', about: 'Bohren, Fräsen, Lötstopp, Druck und Bestücken beim Fertiger', key: 'Strg+Umschalt+4' }
]
const WAIT = 'Noch nicht geprüft'
export const markText = (m: Mark | undefined) => m ? m.text : WAIT
/** Zahl am Häkchen: Fehler, sonst Warnungen, sonst unvollständige Prüfungen */
const numOf = (m: Mark | undefined) => m && m.state !== 'open' ? m.errors || m.warns || m.unknown || 0 : 0

export function CheckMarks({ counts, open, setOpen }: { counts: StepCounts | null; open: string; setOpen(k: string): void }) {
  return <div className="marks" role="group" aria-label="Prüfungen" data-help="checks">{MARKS.map(d => { const m = counts?.marks.find(x => x.id === d.id), n = numOf(m), cls = m?.state ?? 'open'
    return <button key={d.id} className={open === d.id ? 'mark on' : 'mark'} aria-expanded={open === d.id} aria-label={`${d.label}: ${markText(m)}`} title={`${d.label}: ${markText(m)}\nGeprüft: ${d.about} (${d.key})`} onClick={() => setOpen(open === d.id ? '' : d.id)}><Dot cls={cls} /><span>{d.label}</span>{n > 0 && <em className={cls}>{n > 999 ? '999+' : n}</em>}</button> })}</div>
}

const SEV: Record<MarkRow['sev'], [string, string]> = { error: ['bad', 'Fehler'], warn: ['warn', 'Warnung'], open: ['part', 'unvollständig'] }
export function MarkList({ id, counts, show, goChecks }: { id: MarkId; counts: StepCounts | null; show(r: MarkRow & { at?: Vec2 }): void; goChecks(): void }) {
  const d = MARKS.find(x => x.id === id)!, m = counts?.marks.find(x => x.id === id)
  return <div className="marklist">
    <div className="pophead"><Dot cls={m?.state ?? 'open'} /><div><b>{d.label}: {markText(m)}</b><small>Geprüft: {d.about}{m?.waived ? ` · ${m.waived} freigegeben` : ''}</small></div></div>
    {!!m?.rows.length && <ul>{m.rows.map((r, i) => { const [cls, t] = SEV[r.sev], jump = !!(r.at || r.ref)
      return <li key={i}><button disabled={!jump} title={jump ? r.sch ? 'Im Schaltplan zeigen' : 'Im Layout zeigen' : undefined} onClick={() => show(r)}><Dot cls={cls} /><span className="vh">{t}</span><span><b>{r.title}</b>{r.detail && <small>{r.detail}</small>}</span></button></li> })}</ul>}
    <footer>{m?.more ? `${m.more} weitere stehen im Schritt „Prüfung“. ` : ''}<button className="link" onClick={goChecks}>Schritt „Prüfung“ öffnen</button></footer>
  </div>
}
