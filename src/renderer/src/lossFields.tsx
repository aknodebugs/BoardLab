// Verlustdaten eines Bauteils eintragen: Schaltfrequenz, Schaltzeiten, DCR, Ruhestrom, Wirkungsgrad. Die Werte hängen am Bauteil und
// liegen im Projekt (core/thermal/partPower.ts). Dazu DecField, ein Zahlenfeld mit Dezimalkomma, das erst beim Verlassen übernimmt.
import { useEffect, useId, useState } from 'react'
import type { Board, Footprint } from '@core/model'
import { libKey, type PartLibrary } from '@core/parts/resolve'
import { lossFields as propLoss } from '@core/thermal/losses'
import { LOSS_FIELDS, cleanLoss, lossKeys, setLoss, type LossKey } from '@core/thermal/partPower'
import { deNum, parseDe } from './numText'
import './lossFields.css'

/** Zahl mit Dezimalkomma: gilt nach Eingabetaste oder beim Verlassen des Feldes, Esc verwirft; leer löscht */
export function DecField({ value, onCommit, unit, label, placeholder, lo = -Infinity, hi = Infinity, title, width }: {
  value: number | undefined; onCommit: (v: number | undefined) => void; unit: string; label: string; placeholder?: string; lo?: number; hi?: number; title?: string; width?: number
}) {
  const shown = value === undefined ? '' : deNum(value)
  const [text, setText] = useState(shown), [bad, setBad] = useState(''), id = useId()
  useEffect(() => { setText(shown); setBad('') }, [shown])
  const commit = () => {
    if (text.trim() === shown) { setBad(''); return }
    if (!text.trim()) { setBad(''); onCommit(undefined); return }
    const v = parseDe(text)
    if (v === undefined) { setBad('Bitte eine Zahl eintragen, z. B. 12,5.'); return }
    if (v < lo || v > hi) { setBad(`Möglich sind ${deNum(lo)} bis ${deNum(hi)} ${unit}.`); return }
    setBad(''); onCommit(v)
  }
  return (
    <span className={bad ? 'decf bad' : 'decf'} title={title}>
      <span className="num"><input type="text" inputMode="decimal" style={width ? { width } : undefined} aria-label={`${label} in ${unit}`} aria-invalid={!!bad} aria-describedby={bad ? id : undefined} value={text} placeholder={placeholder ?? '?'}
        onChange={e => setText(e.target.value)} onBlur={commit}
        onKeyDown={e => { if (e.key === 'Enter' && !e.ctrlKey) commit(); else if (e.key === 'Escape' && text !== shown) { e.stopPropagation(); setText(shown); setBad('') } }} /><em>{unit}</em></span>
      {bad && <small id={id} role="alert">{bad}</small>}
    </span>
  )
}

/** Eingabefeld für eine Verlustangabe an einem oder mehreren Bauteilen */
export function LossInput({ board, refs, k, onChange, hint }: { board: Board; refs: string[]; k: LossKey; onChange: (b: Board) => void; hint?: string }) {
  const F = LOSS_FIELDS[k], v = cleanLoss(board.footprints.find(f => f.ref === refs[0])?.loss)?.[k]
  return <DecField label={`${F.label} ${refs[0]}`} unit={F.unit} value={v === undefined ? undefined : +(v * F.scale).toPrecision(9)} lo={F.lo * F.scale} hi={F.hi * F.scale} title={F.hint} placeholder={hint}
    onCommit={x => onChange(setLoss(board, refs, { [k]: x === undefined ? undefined : x / F.scale }))} />
}

/** Abschnitt „Verluste im Betrieb" unter der Bauteilkarte */
export function LossFields({ board, f, cls, lib, onChange }: { board: Board; f: Footprint; cls: string; lib: PartLibrary; onChange: (b: Board) => void }) {
  const { main, more } = lossKeys(f, cls), own = cleanLoss(f.loss) ?? {}
  const [open, setOpen] = useState(more.some(k => own[k] !== undefined))
  if (!main.length) return null
  const type = { ...propLoss(f.props ?? {}), ...lib[libKey(f.value)] }
  const twins = f.value ? board.footprints.filter(x => x.ref && x.ref !== f.ref && x.value === f.value && x.lib === f.lib).map(x => x.ref) : []
  const same = twins.every(r => JSON.stringify(cleanLoss(board.footprints.find(x => x.ref === r)?.loss) ?? {}) === JSON.stringify(own))
  const row = (k: LossKey) => {
    const F = LOSS_FIELDS[k], base = type[k]
    return <div className="lossrow" key={k} title={F.hint}><span>{F.label}{own[k] !== undefined && <i className="dot" title="eigener Wert" />}</span>
      <LossInput board={board} refs={[f.ref]} k={k} onChange={onChange} hint={base !== undefined ? deNum(base * F.scale) : '–'} /></div>
  }
  return (
    <section className="lossbox" aria-label={`Verluste von ${f.ref} im Betrieb`} data-help="losses">
      <h3>Verluste im Betrieb <small>nur {f.ref}, im Projekt gespeichert</small></h3>
      {main.map(row)}
      {more.length > 0 && (open ? <><p className="hint">Ohne Schaltzeiten: diese vier Werte ersetzen sie.</p>{more.map(row)}</> : <button className="link" onClick={() => setOpen(true)}>Schaltzeiten aus Gate-Ladung rechnen</button>)}
      {twins.length > 0 && Object.keys(own).length > 0 && (same ? <p className="hint">Gilt auch für {twins.length === 1 ? twins[0] : `die ${twins.length} gleichen Bauteile`}.</p>
        : <button className="link" title={twins.join(', ')} onClick={() => onChange(setLoss(board, twins, { ...Object.fromEntries(Object.keys(LOSS_FIELDS).map(k => [k, undefined])), ...own }))}>Auch für {twins.length === 1 ? twins[0] : `die ${twins.length} anderen ${f.value}`} übernehmen</button>)}
    </section>
  )
}
