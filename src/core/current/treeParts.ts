// Kleine Helfer des Leistungsbaums ohne eigene Abhängigkeiten
import { isPin, type Board, type Footprint } from '../model'
import { padRoles } from '../review/voltages'

/** Kathoden- und Anodennetz einer Diode: Pinnamen, sonst Pad 1 = Kathode */
export function diodeNetsOf(board: Board, f: Footprint): { k: number; a: number } {
  const roles = padRoles(board, f), pads = f.pads.filter(isPin), k = pads.find(p => /^(K|C|-|CATHODE|KATHODE)$/.test(roles.get(p.num) ?? '')) ?? pads.find(p => p.num === '1')
  return { k: k?.net ?? 0, a: pads.find(p => p.net !== k?.net && p.net)?.net ?? 0 }
}
/** Kürzel, hinter denen kein übliches Schaltungsteil steckt: Motor, Lüfter, Heizer, Lampe, Ventil … */
export const LOAD_PART = /^(?!(R|L|DR|F|FU|FB|NT|D|CR|LED|Q|T|TR|K|RE|BZ|SW|S|JP|RT|NTC|PTC|RV|Z|X|BR|C|EC|CE|TP|H|MH|FID|XTAL|ANT|AE|LOGO|MOV|U|IC|A|MOD|N)$)[A-Z]+$/
