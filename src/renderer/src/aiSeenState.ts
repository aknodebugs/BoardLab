// Rechenteil zu aiSeen.ts, ohne Fenster prüfbar
import type { LiveMeta } from '../../net/liveView'
import { aiName, clientOf } from './aiName'

export interface Seen { name: string; /** gerade verbunden */ on: boolean; /** zuletzt gemeldet (ms seit 1970) */ at: number }
export type SeenBy = Partial<Record<ReturnType<typeof clientOf>, Seen>>
/** Neuer Stand aus der Liste der Sitzungen; wer fehlt, bleibt mit seiner letzten Zeit stehen */
export function seenFrom(was: SeenBy, list: readonly Pick<LiveMeta, 'who' | 'at' | 'away'>[], now: number): SeenBy {
  const next: SeenBy = {}
  for (const k of ['desktop', 'code', 'antigravity', 'other'] as const) {
    const l = list.filter(m => clientOf(m.who) === k), live = l.filter(m => !m.away), m = (live.length ? live : l).reduce<typeof list[number] | null>((a, b) => !a || b.at > a.at ? b : a, null)
    const old = was[k]; if (m) next[k] = { name: aiName(m.who), on: live.length > 0, at: old?.on && live.length ? old.at : m.at || now }; else if (old) next[k] = { ...old, on: false }
  }
  return next
}
export const seenSince = (s: Seen) => new Date(s.at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
