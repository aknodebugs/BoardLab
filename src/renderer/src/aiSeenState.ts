// Rechenteil zu aiSeen.ts, ohne Fenster prüfbar
import type { LiveMeta } from '../../net/liveView'
import { CLIENT_IDS, clientOf } from '../../net/kiProgramme'
import { aiName } from './aiName'

export interface Seen { name: string; /** gerade verbunden */ on: boolean; /** zuletzt gemeldet (ms seit 1970) */ at: number; /** laufende Sitzungen */ ids?: number[] }
export type SeenBy = Partial<Record<ReturnType<typeof clientOf>, Seen>>
/** boardlab-…: die eigene Verbindungsprüfung, kein Programm des Nutzers. Neuer Stand aus der Liste der Sitzungen; wer fehlt, bleibt mit seiner letzten Zeit stehen */
export function seenFrom(was: SeenBy, list: readonly (Pick<LiveMeta, 'who' | 'at' | 'away'> & { id?: number })[], now: number): SeenBy {
  const next: SeenBy = {}
  for (const k of [...CLIENT_IDS, 'other'] as const) {
    const l = list.filter(m => !/^boardlab-/.test(m.who) && clientOf(m.who) === k), live = l.filter(m => !m.away), m = (live.length ? live : l).reduce<typeof list[number] | null>((a, b) => !a || b.at > a.at ? b : a, null)
    const old = was[k]; if (m) next[k] = { name: m.who.trim() ? aiName(m.who) : 'KI-Programm ohne Namen', on: live.length > 0, at: old?.on && live.length ? old.at : m.at || now, ids: live.flatMap(x => x.id ?? []) }; else if (old) next[k] = { ...old, on: false, ids: [] }
  }
  return next
}
/** Uhrzeit, an einem anderen Tag mit Datum */
export const seenSince = (s: Seen, now = Date.now()) => new Date(s.at).toLocaleString('de-DE', { ...(new Date(s.at).toDateString() === new Date(now).toDateString() ? {} : { day: '2-digit', month: '2-digit' }), hour: '2-digit', minute: '2-digit' })
