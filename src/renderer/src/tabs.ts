// Arbeitsschritte der linken Leiste. Ohne React, damit Tests die Abbildung alter Kennungen prüfen können.

export type Tab = 'view' | 'case' | 'schematic' | 'layout' | 'measure' | 'flow' | 'emc' | 'checks' | 'bom'
/** Schritte, die Strg+Z und Strg+Y selbst behandeln; in allen anderen übernimmt es das Fenster (App.tsx) */
export const OWN_UNDO: ReadonlySet<Tab> = new Set<Tab>(['schematic', 'layout', 'view', 'measure', 'flow'])
/** Ansicht im Schritt „Strom & Wärme" */
export type FlowView = 'strom' | 'waerme' | 'beides'

/** Linke Leiste: die Arbeitsschritte in der Reihenfolge, in der eine Platine entsteht. */
export const STEPS: { group: string; items: [Tab, string, string][] }[] = [
  { group: 'Entwurf', items: [['schematic', 'Schaltplan', 'Schaltung zeichnen'], ['layout', 'Layout', 'Platzieren und verlegen'], ['view', 'Ansicht', 'Bestückt in 3D'], ['case', 'Gehäuse', 'Zum Drucken, mit Öffnungen']] },
  { group: 'Prüfen und simulieren', items: [['checks', 'Prüfung', 'Fertigung und Entwurf'], ['measure', 'Messen', 'Prüfstand, Oszilloskop'], ['flow', 'Strom & Wärme', 'Ströme, Verluste, Erwärmung'], ['emc', 'EMV', 'Rückstrom, Schleifen']] },
  { group: 'Fertigen', items: [['bom', 'Stückliste & Export', 'Gerber, Bestellung']] }
]
export const TAB_LABEL = Object.fromEntries(STEPS.flatMap(g => g.items.map(([k, l]) => [k, l]))) as Record<Tab, string>
export const TAB_HELP: Record<Tab, string> = { view: 'view', case: 'case', schematic: 'sch-basics', layout: 'layout', measure: 'measure', flow: 'flow', emc: 'emc', checks: 'checks', bom: 'bom-order' }
/** Suchbegriffe der Befehlspalette je Schritt (alte Namen finden den neuen Schritt) */
export const TAB_WORDS: Partial<Record<Tab, string>> = { measure: 'prüfstand simulation einschaltstrom lastsprung oszilloskop multimeter firmware versorgung toleranz frequenzgang', flow: 'thermik wärme temperatur strom stromdichte spannungsabfall leistung verlust' }

/** Frühere Kennungen: Thermik und Strom sind im Schritt „Strom & Wärme" zusammengefasst. */
const LEGACY: Record<string, { tab: Tab; view: FlowView }> = {
  thermal: { tab: 'flow', view: 'waerme' },
  current: { tab: 'flow', view: 'strom' }
}
const ALL = new Set<string>(STEPS.flatMap(g => g.items.map(i => i[0])))

/** Kennung eines Schritts – auch eine alte oder unbekannte – auf einen vorhandenen Schritt abbilden. */
export function normalizeTab(id: string | null | undefined, fallback: Tab = 'view'): Tab {
  if (id && ALL.has(id)) return id as Tab
  return (id && LEGACY[id]?.tab) || fallback
}
/** Ansicht, die eine alte Kennung meinte (Thermik → Wärme, Strom → Ströme); sonst undefined. */
export function legacyView(id: string | null | undefined): FlowView | undefined {
  return id ? LEGACY[id]?.view : undefined
}
/** Nummer eines Schritts in der Leiste (1-basiert) */
export function stepNumber(tab: Tab): number {
  let n = 0
  for (const g of STEPS) for (const [k] of g.items) { n++; if (k === tab) return n }
  return 0
}
