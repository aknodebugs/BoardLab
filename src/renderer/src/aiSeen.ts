// Welche KI-Programme sich bei diesem Fenster gemeldet haben: Der Dialog „KI verbinden" zeigt damit, ob die Verbindung wirklich steht.
import { useSyncExternalStore } from 'react'
import type { LiveMeta } from '../../net/liveView'
import { seenFrom, type Seen, type SeenBy } from './aiSeenState'
import { viewApi } from './platform'

export { assistDot, seenSince, wayText, type Seen } from './aiSeenState'
let now: SeenBy = {}
/** Sitzungen, die beim Ändern des Eintrags schon liefen; bleibt über das Schließen des Dialogs hinaus gemerkt */
const before = new Map<keyof SeenBy, number[]>()
const wait = new Set<() => void>(), take = (l: LiveMeta[]) => { const n = seenFrom(now, l, Date.now()); if (JSON.stringify(n) !== JSON.stringify(now)) { now = n; for (const [k, old] of before) if (n[k]?.ids?.some(i => !old.includes(i))) before.delete(k); for (const f of wait) f() } }
// Ab dem Start mithören, nicht erst bei offenem Dialog
if (viewApi) { viewApi.onList(take); viewApi.list().then(take, () => undefined) }
/** Der Eintrag eines Programms wurde geändert: Bis zur nächsten neuen Sitzung läuft es mit dem alten */
export const entryChanged = (client: keyof SeenBy) => { before.set(client, now[client]?.ids ?? []) }
/** Läuft bisher nur, was vor der Änderung da war? */
export const needsRestart = (client: keyof SeenBy, s?: Seen): boolean => before.has(client) && !s?.ids?.some(i => !before.get(client)!.includes(i))
export const useSeen = (): SeenBy => useSyncExternalStore(f => { wait.add(f); return () => wait.delete(f) }, () => now, () => now)
