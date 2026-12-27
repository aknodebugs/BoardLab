// Wie ein Bauteil auf die Platine kommt. Eigene Datei, weil Preis, Bestellprüfung und Urteil sie brauchen: Über order.ts zöge schon die
// Preisrechnung alle Prüfungen nach sich, und die Module warteten beim Laden im Kreis aufeinander.
import { isFiducial, isPin, type Footprint } from '../model'
import { isPlaced } from './cplZero'

/** Was der Bestücker setzt (SMD und gemischte Teile, in der Bestückungsliste), was von Hand bleibt (bedrahtet) und was gar nicht bestückt wird. */
export type AssemblyKind = 'smd' | 'hand' | 'none'
export function assemblyKind(f: Footprint): AssemblyKind {
  if (isFiducial(f)) return 'none'
  if (!f.ref || f.dnp || !f.pads.some(p => isPin(p))) return 'none'
  if (!f.excludeFromPos && isPlaced(f)) return 'smd'
  return f.excludeFromBom ? 'none' : 'hand'
}
