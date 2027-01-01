// Jede Warnung einer Prüfung steht auch im Gesamturteil. Was sperrt oder zu klären ist, hat dort schon seinen eigenen Punkt; der Rest – kleine
// Reserven, Ratschläge, Hinweise zum Schaltplan – kommt hier je Bereich in einer Zeile dazu. So kennt nie nur ein einzelnes Werkzeug einen Befund.
import type { Board } from '../model'
import { runChecks, type Finding } from '../checks'
import { runDrc } from '../drc'
import type { EmcResult } from '../emc/analyze'
import { classify } from '../packages'
import { autoPowers } from '../thermal/autoPower'
import { buildNetlist } from '../schematic/schematic'
import type { OrderItem } from '../export/order'

const SHOW = 4
const line = (area: string, l: string[]): string[] => { const u = [...new Set(l)]; return u.length ? [`${area} (${u.length === 1 ? '1 Warnung' : `${u.length} Warnungen`}): ${u.slice(0, SHOW).join('; ')}${u.length > SHOW ? `; ${u.length - SHOW} weitere` : ''}`] : [] }
/** shown: alles, was das Urteil schon einzeln nennt. Verglichen wird die Überschrift ohne Zahlen, sonst stünde dieselbe Stelle zweimal da */
export function leftovers(b: Board, o: { shown: readonly string[]; review: readonly Finding[]; emc?: Pick<EmcResult, 'findings' | 'stackVerdict'>; order: readonly OrderItem[] }): string[] {
  const all = o.shown.join('\n'), open = (t: string) => !all.includes(t), warn = (l: readonly Finding[]) => l.filter(f => (f.severity === 'warn' || f.severity === 'error') && open(f.title)).map(f => f.title)
  const nl = b.schematic ? buildNetlist(b.schematic).issues.filter(i => !i.lone || open(`${i.lone.ref} Pin ${i.lone.num}`)).filter(i => open(i.text)).map(i => i.text) : []
  // Zu schmale Bahnen nennt das Urteil schon mit ihren Netzen
  const narrow = all.split('\n').filter(t => /zu schmal|Leiterbahnbreite/.test(t)).join('\n'), plain = (f: Finding) => !(/zu schmal für|Engstelle/.test(f.title) && narrow.includes(/^(?:Versorgungsnetz )?([^:]+):/.exec(f.title)?.[1] ?? '\0'))
  // Die eigene Rechnung der Verlustleistung gegen die Nennleistung; steht das Teil schon mit seiner Leistung da, genügt das
  const heat = autoPowers({ board: b, pkgs: new Map(b.footprints.map(f => [f.ref, classify(f)])) }).filter(p => p.w !== undefined && p.pMax !== undefined && p.w > p.pMax && !new RegExp(`(?<![A-Z0-9])${p.ref}(?!\\d).*(?:Leistung|Verlust|\\d m?W)`).test(all)).map(p => `${p.ref}: ${p.w!.toFixed(2).replace('.', ',')} W, erlaubt ${p.pMax!.toFixed(2).replace('.', ',')} W`)
  const { stackVerdict: st, findings = [] } = o.emc ?? {}
  return [
    ...line('Entwurfsprüfung', warn(o.review)), ...line('EMV', [...warn(findings), ...(st && st.level !== 'ok' && open(st.title) ? [st.title] : [])]), ...line('Wärme', heat), ...line('Platine', warn(runChecks(b, runDrc(b)).filter(f => !f.drc && plain(f)))), ...line('Schaltplan', nl),
    ...line('Regelprüfung und Bestellung', o.order.filter(i => i.level === 'warn' && open(i.title) && !i.id?.startsWith('review-')).map(i => i.id === 'drc-warn' ? `${i.title}: ${i.detail.replace(/\.$/, '')}` : i.title))
  ].map(t => `Ansehen: ${t}`)
}
