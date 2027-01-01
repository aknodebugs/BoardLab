// Rechenteil zu aiSeen.ts, ohne Fenster prüfbar
import type { LiveMeta } from '../../net/liveView'
import { CLIENT_IDS, clientOf, VIA_HTTP, type ClientId } from '../../net/kiProgramme'
import { aiName } from './aiName'

export interface Seen { name: string; /** gerade verbunden */ on: boolean; /** zuletzt gemeldet (ms seit 1970) */ at: number; /** laufende Sitzungen */ ids?: number[]; /** eine laufende Sitzung kommt nachweislich aus dem Eintrag dieses Programms */ own?: boolean; /** alle laufenden kommen über die Adresse */ http?: boolean; /** Werkzeug, das gerade läuft, mit seinem Stand */ work?: { tool: string; step: string } }
export type SeenBy = Partial<Record<ReturnType<typeof clientOf>, Seen>>
/**
 * Zu welchem Programm eine Sitzung gehört. Der Eintrag zählt vor dem Namen, den das Programm nennt, außer der Name gehört klar zu einem
 * anderen: Manche übernehmen die Einträge ihrer Nachbarn samt Kennung.
 */
const ownerOf = (m: { who: string; via?: string }): ClientId | 'other' => { const c = clientOf(m.who); return c === 'other' ? CLIENT_IDS.find(i => i === m.via) ?? c : c }
/** boardlab-…: die eigene Verbindungsprüfung, kein Programm des Nutzers. Neuer Stand aus der Liste der Sitzungen; wer fehlt, bleibt mit seiner letzten Zeit stehen */
export function seenFrom(was: SeenBy, list: readonly (Pick<LiveMeta, 'who' | 'via' | 'at' | 'away'> & Partial<Pick<LiveMeta, 'id' | 'running' | 'tool' | 'step'>>)[], now: number): SeenBy {
  const next: SeenBy = {}
  for (const k of [...CLIENT_IDS, 'other'] as const) {
    const l = list.filter(m => !/^boardlab-/.test(m.who) && ownerOf(m) === k), live = l.filter(m => !m.away), m = (live.length ? live : l).reduce<typeof list[number] | null>((a, b) => !a || b.at > a.at ? b : a, null)
    const old = was[k], busy = live.find(x => x.running && x.tool); if (m) next[k] = { name: m.who.trim() ? aiName(m.who) : 'KI-Programm ohne Namen', on: live.length > 0, at: old?.on && live.length ? old.at : m.at || now, ids: live.flatMap(x => x.id ?? []), own: live.some(x => x.via === k), http: live.length > 0 && live.every(x => x.via === VIA_HTTP), ...(busy ? { work: { tool: busy.tool!, step: busy.step ?? '' } } : {}) }; else if (old) next[k] = { ...old, on: false, ids: [], own: false, http: false, work: undefined }
  }
  return next
}
/** Was der Dialog zu einem Programm sagt, das gerade verbunden ist, aber nicht nachweislich über seinen Eintrag; '' = alles klar */
export const wayText = (s?: Seen) => !s?.on || s.own ? '' : s.http ? ' Es nutzt die Adresse auf diesem Rechner, nicht diesen Eintrag.' : ' Ob über diesen Eintrag oder auf einem anderen Weg, ist nicht zu erkennen.'
/** Uhrzeit, an einem anderen Tag mit Datum */
export const seenSince = (s: Seen, now = Date.now()) => new Date(s.at).toLocaleString('de-DE', { ...(new Date(s.at).toDateString() === new Date(now).toDateString() ? {} : { day: '2-digit', month: '2-digit' }), hour: '2-digit', minute: '2-digit' })
/** Punkt oben im Assistenten: grün, sobald hier geschrieben werden kann oder ein KI-Programm verbunden ist */
export const assistDot = (o: { ready: boolean; /** verbundenes Programm */ mate?: string; /** womit hier geantwortet wird */ how: string }): { on: boolean; text: string } =>
  o.ready ? { on: true, text: o.how } : o.mate ? { on: true, text: `${o.mate} ist über MCP verbunden` } : { on: false, text: 'Noch keine KI verbunden' }
