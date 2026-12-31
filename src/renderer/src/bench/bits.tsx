// Kleine Bausteine des Prüfstands: Zustandspunkt, Zahlenfeld mit Dezimalkomma und Vorsatz, Tabellenkopf, Hintergrund-Rechnung.
import { feed } from '../partData'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { STATE_TEXT } from '@core/review/findings'
import type { RowState } from '@core/review/benchState'
import type { SimMsg } from '../simWorker'
import { parseNum } from './input'
import { sendJob } from '../workerJob'
import './bench.css'

export const de = (v: number, d = 4) => (+v.toPrecision(d)).toLocaleString('de-DE', { maximumFractionDigits: 9, useGrouping: false })
export const volt = (v: number | undefined) => v === undefined || !Number.isFinite(v) ? 'nicht bekannt' : `${v.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(v) < 0.1 && v !== 0 ? 4 : 2 })} V`
/** Zeichen und Wort, damit der Zustand nicht nur an der Farbe hängt */
const SIGN: Record<RowState, string> = { error: '!', warn: '!', unknown: '?', ok: '✓' }
export function Mark({ s, text, title }: { s: RowState; text?: boolean; title?: string }) {
  return <span className={`wbm ${s}`} title={title ?? STATE_TEXT[s]}><i aria-hidden>{SIGN[s]}</i>{text ? STATE_TEXT[s] : <span className="wbsr">{STATE_TEXT[s]}</span>}</span>
}
/** Zahl eingeben und mit Enter oder beim Verlassen übernehmen; Esc verwirft */
export function EditNum({ value, unit, scale = 1, onSet, label, min, max, empty, width = 74, title, autoFocus }: { value: number | undefined; unit: string; scale?: number; onSet: (v: number) => void; label: string; min?: number; max?: number; empty?: string; width?: number; title?: string; autoFocus?: boolean }) {
  const show = value === undefined ? '' : de(value / scale), [t, setT] = useState(show), [bad, setBad] = useState(''), dirty = useRef(false), pre = scale === 1e-3 ? 'm' : scale === 1e-6 ? 'µ' : ''
  useEffect(() => { setT(show); setBad(''); dirty.current = false }, [show])
  const commit = () => {
    if (!dirty.current) return
    const v = parseNum(t, unit, scale)
    if (v === undefined) { setBad(t.trim() ? 'Zahl eingeben, z. B. 0,25' : 'Zahl fehlt'); return }
    if ((min !== undefined && v < min) || (max !== undefined && v > max)) { setBad(`erlaubt: ${min !== undefined ? de(min / scale) : ''} bis ${max !== undefined ? de(max / scale) : 'beliebig'} ${pre}${unit}`); return }
    dirty.current = false; setBad(''); if (v !== value) onSet(v); else setT(show)
  }
  return <span className={`wbnum${bad ? ' bad' : ''}`} title={bad || title || 'Mit Enter übernehmen'}><input autoFocus={autoFocus} type="text" inputMode="decimal" aria-label={label} aria-invalid={!!bad} style={{ width }} value={t} placeholder={empty} onChange={e => { dirty.current = true; setT(e.target.value); setBad('') }} onBlur={commit}
    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit() } else if (e.key === 'Escape' && dirty.current) { e.stopPropagation(); dirty.current = false; setT(show); setBad('') } }} /><em>{pre}{unit}</em>{bad && <span role="alert" className="wbbad">{bad}</span>}</span>
}
export function Fold({ title, count, children, open, tone }: { title: ReactNode; count?: ReactNode; children: ReactNode; open?: boolean; tone?: RowState }) {
  return <details className="wbfold" open={open}><summary>{tone && <Mark s={tone} />}<b>{title}</b>{count !== undefined && <small>{count}</small>}</summary><div>{children}</div></details>
}
/** Eine Rechnung im Hintergrund; eine neue beendet die alte. */
export function useJob() {
  const w = useRef<Worker | null>(null), [busy, setBusy] = useState(''), [prog, setProg] = useState(0), [err, setErr] = useState('')
  useEffect(() => () => w.current?.terminate(), [])
  const stop = () => { w.current?.terminate(); w.current = null; setBusy('') }
  /** fail: statt der allgemeinen Meldung (job.err) */
  const run = <T,>(m: SimMsg, name: string, done: (r: T) => void, fail: (why: string) => void = setErr) => {
    w.current?.terminate()
    const k = new Worker(new URL('../simWorker.ts', import.meta.url), { type: 'module' }); w.current = k
    setBusy(name); setProg(0); setErr('')
    // erst aufräumen, dann melden: done darf gleich die nächste Rechnung beginnen
    const over = () => { setBusy(''); k.terminate(); w.current = null }
    k.onmessage = e => {
      const d = e.data as { kind: string; result?: unknown; message?: string; f?: number }
      if (w.current !== k) return
      if (d.kind === 'progress') { setProg(d.f ?? 0); return }
      over()
      if (d.kind === 'error') fail(d.message || 'unbekannter Rechenfehler'); else done(d.result as T)
    }
    sendJob(feed(k), m, why => { if (w.current !== k) return; over(); fail(why) })
  }
  return { run, stop, busy, prog, err, setErr }
}
