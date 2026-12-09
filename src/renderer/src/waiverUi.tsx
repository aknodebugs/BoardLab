// Freigeben von Warnungen: Knopf mit Pflichtfeld Begründung, Liste der freigegebenen Warnungen und Verwaltung der Freigaben
// (mit verwaisten). Die Freigaben stehen im Projekt (Board.waivers); jede Änderung ist ein Rückgängig-Schritt.
import { useState } from 'react'
import type { Board } from '@core/model'
import { addWaiver, canWaive, makeWaiver, removeWaiver, WAIVER_AREA, type Waivable, type Waiver } from '@core/review/waivers'
import type { WaiverEntry } from '@core/review/waiverReport'

const day = (iso: string) => iso ? new Date(iso).toLocaleDateString('de-DE') : ''

/**
 * „Freigeben …" – nur für Warnungen (Fehler bekommen keinen Knopf). Ohne Begründung (mindestens ein paar Worte) geht es nicht.
 * Mit mehreren Befunden gilt eine Begründung für alle (z. B. alle Hinweise einer Art der Regelprüfung).
 */
export function WaiveButton({ items, board, onChange, label }: { items: Waivable[]; board: Board; onChange(b: Board): void; label?: string }) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')
  const ok = items.filter(canWaive)
  if (!ok.length) return null
  const close = () => { setOpen(false); setReason(''); setErr('') }
  if (!open) return <button className="link waive" title="Warnung bewusst hinnehmen – mit Begründung, im Projekt gespeichert. Fehler lassen sich nicht freigeben." onClick={e => { e.stopPropagation(); setOpen(true) }}>{label ?? (ok.length > 1 ? `Alle ${ok.length} freigeben …` : 'Freigeben …')}</button>
  const commit = () => {
    try {
      let list = board.waivers
      for (const it of ok) list = addWaiver(list, makeWaiver(it, reason))
      onChange({ ...board, waivers: list }); close()
    } catch (e) { setErr((e as Error).message) }
  }
  return (
    <span className="waiveform" onClick={e => e.stopPropagation()}>
      <input autoFocus value={reason} placeholder="Begründung (Pflicht)" aria-label="Begründung der Freigabe" onChange={e => { setReason(e.target.value); setErr('') }}
        onKeyDown={e => { if (e.key === 'Enter' && reason.trim().length >= 3) commit(); if (e.key === 'Escape') close() }} />
      <button disabled={reason.trim().length < 3} onClick={commit}>Freigeben</button>
      <button className="ghost" onClick={close}>Abbrechen</button>
      {err && <em className="err">{err}</em>}
    </span>
  )
}

/** Freigegebene Warnungen: grau, mit Begründung und Rückgängig */
export function WaivedList({ rows, board, onChange }: { rows: { title: string; detail?: string; waiver: Waiver }[]; board: Board; onChange(b: Board): void }) {
  if (!rows.length) return null
  return (
    <>
      <h2>Freigegebene Warnungen <small>{rows.length}</small></h2>
      <div className="findings">
        {rows.map((r, i) => (
          <div key={r.waiver.key + i} className="finding waived">
            <div className="fhead"><span className="chip">freigegeben</span><em>{WAIVER_AREA[r.waiver.area]}</em></div>
            <b>{r.title}</b>
            {r.detail && <p>{r.detail}</p>}
            <p className="reason">Begründung: {r.waiver.reason} <span className="when">({day(r.waiver.date)})</span> <button className="link" title="Die Warnung zählt wieder" onClick={() => onChange({ ...board, waivers: removeWaiver(board.waivers, r.waiver.key) })}>Rückgängig</button></p>
          </div>
        ))}
      </div>
    </>
  )
}

/** Alle Freigaben des Projekts: aktive mit Rückgängig, verwaiste mit Entfernen */
export function WaiverManager({ entries, board, onChange }: { entries: WaiverEntry[]; board: Board; onChange(b: Board): void }) {
  if (!entries.length) return null
  const orphans = entries.filter(e => e.state === 'verwaist')
  const drop = (keys: string[]) => { let l = board.waivers; for (const k of keys) l = removeWaiver(l, k); onChange({ ...board, waivers: l }) }
  return (
    <>
      <h2>Freigaben im Projekt <small>{entries.length}{orphans.length ? ` · ${orphans.length} verwaist` : ''}</small></h2>
      {orphans.length > 0 && <div className="advice"><b>{orphans.length} verwaiste Freigabe{orphans.length === 1 ? '' : 'n'}</b>Zu {orphans.length === 1 ? 'dieser Freigabe' : 'diesen Freigaben'} gibt es keinen Befund mehr (behoben, Bauteil umbenannt oder entfernt) – sie wirken nicht mehr.
        <div className="row"><button onClick={() => drop(orphans.map(o => o.waiver.key))}>{orphans.length === 1 ? 'Entfernen' : `Alle ${orphans.length} entfernen`}</button></div></div>}
      <table className="tbl waivers">
        <tbody>{entries.map(e => (
          <tr key={e.waiver.key} className={e.state === 'verwaist' ? 'orphan' : ''}>
            <td><span className={`chip ${e.state === 'verwaist' ? 'warn' : ''}`}>{e.state === 'verwaist' ? 'verwaist' : 'aktiv'}</span></td>
            <td><b>{e.waiver.title}</b><div className="sub">{WAIVER_AREA[e.waiver.area]}{e.waiver.objs?.length && e.waiver.area !== 'erc' ? ` · ${e.waiver.objs.join(', ')}` : ''} · Begründung: {e.waiver.reason} ({day(e.waiver.date)}){e.why ? ` · ${e.why}` : ''}</div>
              <button className="link" onClick={() => drop([e.waiver.key])}>{e.state === 'verwaist' ? 'Entfernen' : 'Rückgängig'}</button></td>
          </tr>
        ))}</tbody>
      </table>
    </>
  )
}

/** Befund → Freigabe-Objekt für die Befunde des Bereichs „Prüfung" (Finding aus checks.ts, EMV, Bauteilprüfung, Thermik) */
export function findingWaivable(f: { severity: Waivable['severity']; category: string; title: string; refs?: string[]; at?: { x: number; y: number } }): Waivable {
  return { area: 'check', kind: f.category, severity: f.severity, title: f.title, objs: f.refs?.length ? f.refs : [f.title] }
}
