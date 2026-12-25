// Freigaben in der Kopfleiste: fünf Schritte mit Stand, dazu die Karte zum Freigeben und die Erinnerung vor dem Bestellen.
import type { Board } from '@core/model'
import { approve, changeText, revoke, type ApprovalState, type ApprovalStep } from '@core/review/approvals'
import { Dot } from './electricPanel'
import './approvals.css'

export const when = (at: number) => { const d = new Date(at), today = d.toDateString() === new Date().toDateString(), t = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }); return today ? `heute, ${t} Uhr` : `${d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })}, ${t} Uhr` }
const CLS = { ok: 'ok', changed: 'warn', none: 'open' } as const
export const approvalText = (s: ApprovalState) => s.state === 'ok' ? `freigegeben ${/^heute/.test(when(s.at!)) ? '' : 'am '}${when(s.at!)}` : s.state === 'changed' ? 'geändert seit der Freigabe' : s.missing ?? 'noch nicht freigegeben'
export const APPROVAL_KEY = 'Strg+Umschalt+F'

export function ApprovalStrip({ states, open, setOpen }: { states: ApprovalState[]; open: boolean; setOpen(o: boolean): void }) {
  const done = states.filter(s => s.state === 'ok').length, changed = states.some(s => s.state === 'changed')
  return <button className={open ? 'apstrip on' : 'apstrip'} data-help="head-bar" aria-expanded={open} aria-label={`Freigaben: ${done} von ${states.length} gültig`} title={`${states.map(s => `${s.label}: ${approvalText(s)}`).join('\n')}\n(${APPROVAL_KEY})`} onClick={() => setOpen(!open)}>
    <span className="long"><i>Freigaben</i>{states.map(s => <span key={s.step} className={'apseg ' + s.state}><Dot cls={CLS[s.state]} />{s.label}</span>)}</span>
    <span className="short"><Dot cls={changed ? 'warn' : done === states.length ? 'ok' : 'open'} />Freigaben {done}/{states.length}</span>
  </button>
}

export function ApprovalPanel({ board, states, onChange, findings, readOnly }: { board: Board; states: ApprovalState[]; onChange(b: Board): void; /** offene Befunde je Schritt, als Hinweis neben dem Knopf */ findings: Partial<Record<ApprovalStep, string>>; readOnly?: boolean }) {
  return <div className="appanel" data-help="head-bar">
    <div className="pophead"><div><b>Freigaben</b><small>Du bestätigst einen Stand. Ändert sich daran später etwas, zeigt BoardLab, was. Gesperrt wird nichts.</small></div></div>
    <ol>{states.map(s => <li key={s.step} className={s.state}>
      <Dot cls={CLS[s.state]} />
      <div><b>{s.label}</b><span className={'apst ' + s.state}>{approvalText(s)}</span>
        <small>{s.about}</small>
        {s.state === 'changed' && <ul title={`Freigegeben ${when(s.at!)}`}>{changeText(s.changes).map(t => <li key={t}>{t}</li>)}</ul>}
        {s.state !== 'ok' && findings[s.step] && <small className="apfind">{findings[s.step]}</small>}</div>
      <div className="apact">{s.state !== 'ok' && <button className={s.state === 'changed' ? 'primary' : ''} disabled={!!s.missing || readOnly} title={s.missing} onClick={() => onChange(approve(board, s.step))}>{s.state === 'changed' ? 'Neu freigeben' : 'Freigeben'}</button>}
        {s.state !== 'none' && <button className="link" disabled={readOnly} aria-label={`Freigabe ${s.label} zurücknehmen`} onClick={() => onChange(revoke(board, s.step))}>Zurücknehmen</button>}</div>
    </li>)}</ol>
  </div>
}

/** Vor dem Bestellen: welche Freigaben fehlen. Nur eine Erinnerung, sperrt nichts. */
export function ApprovalReminder({ states, open }: { states: ApprovalState[]; open(): void }) {
  const none = states.filter(s => s.state === 'none').map(s => s.label), old = states.filter(s => s.state === 'changed').map(s => s.label)
  if (!none.length && !old.length) return <div className="apremind ok"><Dot cls="ok" /><div><b>Alle Schritte freigegeben</b></div></div>
  return <div className="apremind"><Dot cls={old.length ? 'warn' : 'open'} /><div><b>Freigaben vor dem Bestellen</b>{old.length > 0 && <span>Geändert seit der Freigabe: {old.join(', ')}</span>}{none.length > 0 && <span>Noch nicht freigegeben: {none.join(', ')}</span>}<button className="link" onClick={open}>Ansehen und freigeben</button></div></div>
}
