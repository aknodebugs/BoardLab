// Vier Häkchen über der Ansicht: Verbindungen, Schaltung, Regeln, Fertigung. Sie zeigen nur den Stand; die Befunde stehen im Schritt „Prüfung“.
// Die Zahlen stammen aus statusJob.ts, wie die Punkte der Schrittleiste.
import type { Mark, MarkId, StepCounts } from './statusJob'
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
export const numOf = (m: Mark | undefined) => m && m.state !== 'open' ? m.errors || m.warns || m.unknown || 0 : 0

export function CheckMarks({ counts, open, go }: { counts: StepCounts | null; /** gerade in der Prüfung gezeigter Bereich */ open: string; go(k: MarkId): void }) {
  return <div className="marks" role="group" aria-label="Prüfungen" data-help="checks">{MARKS.map(d => { const m = counts?.marks.find(x => x.id === d.id), n = numOf(m), cls = m?.state ?? 'open'
    return <button key={d.id} className={open === d.id ? 'mark on' : 'mark'} aria-pressed={open === d.id} aria-label={`${d.label}: ${markText(m)}`} title={`${d.label}: ${markText(m)}\nGeprüft: ${d.about}. Klick zeigt die Befunde (${d.key})`} onClick={() => go(d.id)}><Dot cls={cls} /><span>{d.label}</span>{n > 0 && <em className={cls}>{n > 999 ? '999+' : n}</em>}</button> })}</div>
}
