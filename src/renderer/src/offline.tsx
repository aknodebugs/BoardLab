// Schalter „Online-Abfragen": Stand und Bedienung im Fenster. Gesperrt wird im Hauptprozess (net/offline.ts), hier steht nur, was gilt.
import { useState, useSyncExternalStore } from 'react'
import { announceSortiment } from '@core/export/bomPrice'
import { errText } from './asyncGuard'
import { api, post } from './partSource'

export const OFF_TEXT = 'Online-Abfragen sind ausgeschaltet'
let off = false
const seen = new Set<() => void>()
const take = (v: boolean) => { if (v === off) return; off = v; for (const f of seen) f(); if (!v) announceSortiment(window) }
const look = () => void api<{ offline?: boolean }>('/ext/status').then(s => take(!!s.offline), () => undefined)
if (typeof window !== 'undefined') { look(); window.addEventListener('focus', look) }   // ein zweites Fenster kann umgeschaltet haben
export async function setOffline(v: boolean): Promise<void> { take((await post<{ offline: boolean }>('/ext/settings', { offline: v })).offline) }
export const useOffline = (): boolean => useSyncExternalStore(f => { seen.add(f); return () => { seen.delete(f) } }, () => off, () => off)

export function OfflineSwitch() {
  const is = useOffline(), [err, setErr] = useState('')
  return <div className="offsw" data-help="offline">
    <label className="ucheck"><input type="checkbox" checked={is} onChange={e => { setErr(''); void setOffline(e.target.checked).catch(x => setErr(errText(x))) }} /> Online-Abfragen ausschalten</label>
    <p className="hint">BoardLab fragt dann weder Teiledaten, Preise, Datenblätter und 3D-Modelle ab, noch sucht es nach Updates. Schon Geladenes bleibt nutzbar. Das gilt auch für Claude und andere Programme, die mit BoardLab arbeiten. Diese Programme selbst, der Claude-Assistent und angeklickte Links nutzen das Internet weiter.</p>
    {err && <p className="uerr">{err}</p>}
  </div>
}
/** Hinweis an Stellen, die ohne Internet leer bleiben */
export function OfflineNote({ what }: { what: string }) {
  const [err, setErr] = useState('')
  return useOffline() ? <p className="hint warn" role="status">{OFF_TEXT}: {what} <button className="link" onClick={() => void setOffline(false).catch(x => setErr(errText(x)))}>Einschalten</button>{err && ` ${err}`}</p> : null
}
