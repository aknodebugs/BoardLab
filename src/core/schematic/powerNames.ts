// Versorgungsnetze am Namen erkennen – für Vorschläge beim Verdrahten und für die Schaltplan-Prüfungen. Die Regeln stehen in
// netNames.ts, damit Schaltplan und Platine denselben Namen gleich verstehen.
import { isGround, isSupplyRail } from '../netNames'

export const isGnd = (n: string) => isGround(n)
/** Versorgungsschiene (ohne Masse) */
export const isSupplyName = (n: string) => isSupplyRail(n)
