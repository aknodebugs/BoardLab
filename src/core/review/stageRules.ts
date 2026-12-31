// Regeln für Nennwerte, Leistungspfad und Ausgänge: Teil im Wert gegen bestelltes Teil, Schalter in der Versorgung, Ausgang an Ausgang.
// Fehlt eine Angabe, steht der Punkt in „nicht geprüft" (open), nie in Ordnung.
import { capRating } from '../parts/resolve'
import { between, orderedVolts, show } from './derating'
import { tools, type ValueCtx } from './valueRules'

export function stageRules(x: ValueCtx): void {
  const { limits: c, add } = x, { isC } = tools(c)

  // ---------------------------------------------------------------- Wert und bestelltes Teil nennen verschiedene Spannungen
  const clash = new Map<string, { refs: string[]; f: typeof c.parts[number]; own: number; got: NonNullable<ReturnType<typeof orderedVolts>>; u?: number }>()
  for (const f of c.parts) {
    if (!isC(f)) continue
    const own = capRating(f), got = orderedVolts(f); if (!own || !got || got.v >= own * 0.98) continue
    const [a, b] = c.nets(f).map(c.v), u = a !== undefined && b !== undefined ? between(a, b) : undefined, short = u !== undefined && u > got.v, k = `${own}|${got.v}|${got.from}|${short}`, old = clash.get(k)
    if (old) old.refs.push(f.ref); else clash.set(k, { refs: [f.ref], f, own, got, u })
  }
  for (const { refs, f, own, got, u } of clash.values()) add(u !== undefined && u > got.v ? 'warn' : 'info', 'rating-clash', `${refs.join(', ')}: Wert nennt ${show(own, 'V')}, bestellt ist ein Teil für ${show(got.v, 'V')}`,
    `Im Wert steht „${f.value}“, die Nennspannung ${got.from} ist ${show(got.v, 'V')}. ${u === undefined ? 'Die Spannung am Kondensator ist nicht bekannt; hier zählt das bestellte Teil.' : u > got.v ? `Am Kondensator liegen ${show(u, 'V')}: Das bestellte Teil hält sie nicht aus.` : `Am Kondensator liegen ${show(u, 'V')}, das hält auch das bestellte Teil aus.`} Wert oder Teilenummer berichtigen.`,
    'Bestellschlüssel des Herstellers bzw. Katalogtext des bestellten Teils', refs, f.at)
}

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const STAGE_INFO: Record<string, [checked: string, limit: string]> = {
  'rating-clash': ['Nennspannung im Wert gegen das bestellte Teil', 'bestelltes Teil mindestens wie im Wert']
}
