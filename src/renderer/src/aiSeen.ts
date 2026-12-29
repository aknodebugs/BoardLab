// Welche KI-Programme sich bei diesem Fenster gemeldet haben: Der Dialog „KI verbinden" zeigt damit, ob die Verbindung wirklich steht.
import { useSyncExternalStore } from 'react'
import type { LiveMeta } from '../../net/liveView'
import { seenFrom, type SeenBy } from './aiSeenState'
import { viewApi } from './platform'

export { seenSince, type Seen } from './aiSeenState'
let now: SeenBy = {}
const wait = new Set<() => void>(), take = (l: LiveMeta[]) => { const n = seenFrom(now, l, Date.now()); if (JSON.stringify(n) !== JSON.stringify(now)) { now = n; for (const f of wait) f() } }
// Ab dem Start mithören, nicht erst bei offenem Dialog
if (viewApi) { viewApi.onList(take); viewApi.list().then(take, () => undefined) }
export const useSeen = (): SeenBy => useSyncExternalStore(f => { wait.add(f); return () => wait.delete(f) }, () => now)
