// Kleine Helfer des Leistungsbaums ohne eigene Abhängigkeiten
import { isPin, type Board, type Footprint } from '../model'
import { padRoles } from '../review/voltages'

/** Kathoden- und Anodennetz einer Diode: Pinnamen, sonst Pad 1 = Kathode */
export function diodeNetsOf(board: Board, f: Footprint): { k: number; a: number } {
  const roles = padRoles(board, f), pads = f.pads.filter(isPin), k = pads.find(p => /^(K|C|-|CATHODE|KATHODE)$/.test(roles.get(p.num) ?? '')) ?? pads.find(p => p.num === '1')
  return { k: k?.net ?? 0, a: pads.find(p => p.net !== k?.net && p.net)?.net ?? 0 }
}
