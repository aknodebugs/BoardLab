// Drei Ausgänge je Gegenstand, für jede Zusammenspiel-Regel an einer Stelle erzwungen: Befund, geprüft und in Ordnung oder „nicht geprüft, weil …".
// Eine Regel gibt zurück, was sie wirklich nachgerechnet hat. Was sie hätte ansehen müssen (subjects, unabhängig vom Rechenweg bestimmt) und wozu sie nichts
// sagt, wird von selbst ein offener Punkt. Still bleibt nur, was nachweislich stimmt oder auf der Platine nicht vorkommt.
import type { Footprint } from '../model'
import type { ValueCtx } from './valueRules'

/** Bezeichner der Teile, die geprüft und in Ordnung sind */
export type Fine = Iterable<string>
export interface RuleResult { /** Teile mit Befund */ found: string[]; /** geprüft und in Ordnung */ fine: string[]; /** nicht geprüft */ open: string[] }
export type Rule = (x: ValueCtx) => RuleResult

/** Mehr Gründe nennt ein gebündelter Punkt nicht */
const REASONS = 6

/**
 * @param topic Überschrift offener Punkte, wenn die Regel zu einem Gegenstand schweigt
 * @param subjects Teile, bei denen ein Nutzer diese Prüfung erwartet
 * @param run Rechnet, meldet über add und open und gibt zurück, was in Ordnung ist
 */
export function judged(topic: string, subjects: (x: ValueCtx) => Footprint[], run: (x: ValueCtx) => Fine): Rule {
  return x => {
    const found = new Set<string>(), open: ValueCtx['open'] = []
    const fine = new Set(run({ ...x, open, add: (s, rule, title, detail, src, refs, at) => { refs.forEach(r => found.add(r)); x.add(s, rule, title, detail, src, refs, at) } })), told = new Set(open.map(o => o.ref))
    for (const f of subjects(x)) if (!found.has(f.ref) && !fine.has(f.ref) && !told.has(f.ref)) { told.add(f.ref); open.push({ what: topic, why: 'Beschaltung oder Lage ließ sich nicht verfolgen', ref: f.ref }) }
    // Ein Punkt je Thema: Die Gründe stehen darin mit ihren Teilen
    for (const what of new Set(open.map(o => o.what))) {
      const by = new Map<string, Set<string>>(); for (const o of open) if (o.what === what) (by.get(o.why) ?? by.set(o.why, new Set()).get(o.why)!).add(o.ref)
      const rows = [...by].sort((a, b) => b[1].size - a[1].size), some = (r: Set<string>) => [...r].slice(0, 6).join(', ') + (r.size > 6 ? ` und ${r.size - 6} weitere` : '')
      const why = rows.length === 1 ? rows[0][0] : rows.slice(0, REASONS).map(([w, r]) => `${w} (${some(r)})`).join('; ') + (rows.length > REASONS ? `; ${rows.length - REASONS} weitere Gründe` : '')
      for (const ref of new Set(rows.flatMap(([, r]) => [...r]))) x.open.push({ what, why, ref })
    }
    return { found: [...found], fine: [...fine].filter(r => !told.has(r)), open: [...told] }
  }
}
