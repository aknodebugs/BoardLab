// Schalter „Online-Abfragen": Stand und Bedienung im Fenster. Gesperrt wird im Hauptprozess (net/offline.ts), hier steht nur, was gilt.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { announceSortiment } from '@core/export/bomPrice'
import { errText } from './asyncGuard'
import { api, post } from './partSource'

export const OFF_TEXT = 'Online-Abfragen sind ausgeschaltet'
let off = false, ready!: () => void
/** Erst wenn der Stand da ist, lohnt eine Abfrage: Sonst scheitert sie beim Start mit der falschen Begründung */
export const offlineKnown = new Promise<void>(r => { ready = r })
const seen = new Set<() => void>()
const take = (v: boolean) => { if (v === off) return; off = v; for (const f of seen) f(); if (!v) announceSortiment(window) }
const look = () => void api<{ offline?: boolean }>('/ext/status').then(s => take(!!s.offline), () => undefined).finally(ready)
if (typeof window !== 'undefined') { look(); window.addEventListener('focus', look); window.setInterval(() => { if (!document.hidden) look() }, 15_000) }   // ein zweites Fenster kann umgeschaltet haben
export async function setOffline(v: boolean): Promise<void> { take((await post<{ offline: boolean }>('/ext/settings', { offline: v })).offline) }
export const useOffline = (): boolean => useSyncExternalStore(f => { seen.add(f); return () => { seen.delete(f) } }, () => off, () => off)

export function OfflineSwitch() {
  const is = useOffline(), [err, setErr] = useState(''), [old, setOld] = useState('')
  // Ein älterer BoardLab-Server liest nur seine alte Einstellungsdatei und kann den Schalter übersehen
  useEffect(() => {
    if (!is) { setOld(''); return }
    let on = true; const c = (window as unknown as { boardlab?: { claude?: { status(): Promise<Record<string, { found?: boolean; state?: string } | undefined>> } } }).boardlab?.claude
    void c?.status().then(s => { if (on) setOld([['desktop', 'Claude'], ['code', 'Claude Code'], ['antigravity', 'Antigravity']].filter(([k]) => s[k]?.found && s[k]?.state === 'old').map(([, n]) => n).join(', ')) }, () => undefined)
    return () => { on = false }
  }, [is])
  return <div className="offsw" data-help="offline">
    <label className="ucheck"><input type="checkbox" checked={is} onChange={e => { setErr(''); void setOffline(e.target.checked).catch(x => setErr(errText(x))) }} /> Online-Abfragen ausschalten</label>
    <p className="hint">BoardLab fragt dann weder Teiledaten, Preise, Datenblätter und 3D-Modelle ab, noch sucht es nach Updates. Schon Geladenes bleibt nutzbar. Das gilt auch für Claude und andere Programme, die mit BoardLab arbeiten. Diese Programme selbst, der Claude-Assistent und angeklickte Links nutzen das Internet weiter.</p>
    {old && <p className="hint warn" role="status">Bei {old} ist ein älteres BoardLab eingetragen, das den Schalter womöglich nicht beachtet. Unter „KI verbinden (MCP)“ den Eintrag erneuern.</p>}
    {err && <p className="uerr">{err}</p>}
  </div>
}
/** Hinweis an Stellen, die ohne Internet leer bleiben */
export function OfflineNote({ what }: { what: string }) {
  const [err, setErr] = useState('')
  return useOffline() ? <p className="hint warn" role="status">{OFF_TEXT}: {what} <button className="link" onClick={() => void setOffline(false).catch(x => setErr(errText(x)))}>Einschalten</button>{err && ` ${err}`}</p> : null
}
