// Aufteilung eines Wunsches, der über den Baukasten hinausgeht: was BoardLab selbst baut, was die KI danach mit den Werkzeugen ergänzt, was
// nur der Nutzer beantwortet und was gar nicht geht. Eine Sackgasse („nicht baubar") wird so zu einem Weg, ohne etwas zu versprechen.
import type { DesignPlan } from './plan'

export const NOT_POSSIBLE = 'Geht mit BoardLab nicht'
export interface Division { /** baut build_design; fehlt, solange Pflichtfragen offen sind */ built?: string[]; /** ergänzt die KI danach, mit dem Weg */ add: { what: string; how: string }[]; /** erst mit dem Nutzer klären */ clarify: string[]; not_possible: { what: string; why: string }[]; steps: string }
/** undefined: Alles steckt im Baukasten, es gibt nichts aufzuteilen */
export function divide(plan: Pick<DesignPlan, 'blocks'>, byHand: readonly { what: string; how: string }[], /** Pflichtfragen offen: Bausteine stehen noch nicht fest */ draft = false): Division | undefined {
  if (!byHand.length) return undefined
  const no = byHand.filter(h => h.how.startsWith(NOT_POSSIBLE)), ask = byHand.filter(h => h.how.startsWith('Den Nutzer fragen')), add = byHand.filter(h => !no.includes(h) && !ask.includes(h))
  const count = new Map<string, number>(); for (const b of plan.blocks) count.set(b.block.title, (count.get(b.block.title) ?? 0) + 1)
  return {
    ...(draft ? {} : { built: [...count].map(([t, n]) => n > 1 ? `${n} × ${t}` : t) }), add: add.map(({ what, how }) => ({ what, how })), clarify: ask.map(h => h.what), not_possible: no.map(h => ({ what: h.what, why: h.how })),
    steps: `${draft ? 'Zuerst die offenen Fragen klären, danach steht hier auch, was BoardLab selbst baut. ' : ''}Dem Nutzer diese Aufteilung zeigen und fragen, ob er so weitermachen will. Erst danach plan_design mit drop_missing für die Punkte unter add${no.length ? ' und not_possible' : ''} und build_design.${add.length ? ' Dann jeden Punkt aus add einzeln ergänzen, jedes Teil mit Datenblatt und Bestand, und danach run_checks. Was so ergänzt ist, hat niemand außer dir geprüft: Das dem Nutzer sagen.' : ''}`
  }
}
