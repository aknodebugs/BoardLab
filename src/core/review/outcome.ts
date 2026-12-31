// Drei Ausgänge je Gegenstand, für jede Zusammenspiel-Regel an einer Stelle erzwungen: Befund, geprüft und in Ordnung oder „nicht geprüft, weil …".
// Voreinstellung ist „nicht geprüft". „In Ordnung" gibt es nur mit einem Nachweis: einer Liste von Voraussetzungen, die alle erfüllt sind. Fehlt eine, steht
// genau dieser Grund da. Was eine Prüfung hätte ansehen müssen, bestimmt subjects.ts nach Bezeichner, Pins und Lage im Netz, unabhängig davon, was die Regel erkennt.
import type { Footprint } from '../model'
import type { ValueCtx } from './valueRules'

/** Voraussetzung für „in Ordnung" und der Grund, der dasteht, wenn sie fehlt */
export type Need = [met: unknown, why: string]
/** Gegenstand einer Prüfung: ein Teil, bei mehreren Gegenständen je Teil (Netz, Transistor im Doppelgehäuse) mit eigener Kennung */
export interface Subject { ref: string; id?: string }
export interface Topic { what: string; /** Befunde, die dieses Thema beantworten */ rules: string[]; /** Gegenstände, bei denen ein Nutzer diese Prüfung erwartet */ of: (x: ValueCtx) => (Footprint | Subject)[] }
export interface RuleCtx extends ValueCtx {
  open: { what: string; why: string; ref: string; id?: string }[]
  /** „In Ordnung", wenn jede Voraussetzung erfüllt ist, sonst offen mit dem ersten fehlenden Punkt; what nur bei Regeln mit mehreren Themen */
  prove(s: string | Subject, needs: Need[], what?: string): void
  /** Zu diesem Gegenstand steht ein Befund da; nur nötig, wenn seine Kennung kein Teil ist */
  hit(id: string, what?: string): void
}
export interface RuleResult { /** Teile mit Befund */ found: string[]; /** geprüft und in Ordnung */ fine: string[]; /** nicht geprüft */ open: string[] }
export type Rule = (x: ValueCtx) => RuleResult

/** Mehr Gründe nennt ein gebündelter Punkt nicht */
const REASONS = 6
export const SILENT = 'Beschaltung oder Lage ließ sich nicht verfolgen'

/** @param run Rechnet und meldet über add, open und prove. Wozu es schweigt, obwohl ein Thema es erwartet, wird von selbst ein offener Punkt */
export function judged(topics: Topic[], run: (x: RuleCtx) => void): Rule {
  return x => {
    const found = new Set<string>(), hit = new Set<string>(), proved = new Map<string, string>(), open: RuleCtx['open'] = [], key = (what: string, id: string) => `${what}|${id}`
    run({
      ...x, open,
      add: (s, rule, title, detail, src, refs, at) => { refs.forEach(r => { found.add(r); topics.forEach(t => { if (t.rules.includes(rule)) hit.add(key(t.what, r)) }) }); x.add(s, rule, title, detail, src, refs, at) },
      hit: (id, what = topics[0].what) => { hit.add(key(what, id)) },
      prove: (s, needs, what = topics[0].what) => { const { ref, id = ref } = typeof s === 'string' ? { ref: s } as Subject : s, lack = needs.find(([met]) => !met); if (lack) open.push({ what, why: lack[1], ref, id }); else proved.set(key(what, id), ref) }
    })
    const told = new Set(open.flatMap(o => [key(o.what, o.ref), key(o.what, o.id ?? o.ref)]))
    for (const t of topics) for (const q of t.of(x)) { const id = 'id' in q && q.id ? q.id : q.ref; if (!hit.has(key(t.what, q.ref)) && !hit.has(key(t.what, id)) && !proved.has(key(t.what, id)) && !told.has(key(t.what, id))) { told.add(key(t.what, id)).add(key(t.what, q.ref)); open.push({ what: t.what, why: SILENT, ref: q.ref }) } }
    // Ein Punkt je Thema: Die Gründe stehen darin mit ihren Teilen
    for (const what of new Set(open.map(o => o.what))) {
      const by = new Map<string, Set<string>>(); for (const o of open) if (o.what === what) (by.get(o.why) ?? by.set(o.why, new Set()).get(o.why)!).add(o.ref)
      const rows = [...by].sort((a, b) => b[1].size - a[1].size), some = (r: Set<string>) => [...r].slice(0, 6).join(', ') + (r.size > 6 ? ` und ${r.size - 6} weitere` : '')
      const why = rows.length === 1 ? rows[0][0] : rows.slice(0, REASONS).map(([w, r]) => `${w} (${some(r)})`).join('; ') + (rows.length > REASONS ? `; ${rows.length - REASONS} weitere Gründe` : '')
      for (const ref of new Set(rows.flatMap(([, r]) => [...r]))) x.open.push({ what, why, ref })
    }
    // Hat ein Teil zu demselben Thema auch einen Befund oder einen offenen Punkt, ist es nicht „in Ordnung"
    const fine = [...proved].filter(([k, ref]) => { const what = k.slice(0, k.indexOf('|')); return !told.has(k) && !told.has(key(what, ref)) && !hit.has(k) && !hit.has(key(what, ref)) }).map(([, ref]) => ref)
    return { found: [...found], fine: [...new Set(fine)], open: [...new Set(open.map(o => o.ref))] }
  }
}
