import type { Board } from '../model'
import { distToLoop, pointInPoly } from '../geom'
import { mainsOf } from '../safety/mains'

/** Teile der Stückliste, von denen kein Pad auf der Platine liegt: Nutzen aus mehreren Platinen, von denen BoardLab nur eine
 *  führt, oder noch nicht gesetzte Teile. Stückliste und Bestückung zählen sie mit – das darf nicht still geschehen.
 *  others: weitere geschlossene Konturen in der Datei. */
export function besideNote(b: Board, others: number): string[] {
  // der Rand zählt mit, sonst gälte ein Randstecker rechts als „daneben" und links nicht
  const rim = b.outline[0]; if (!rim) return []
  const list = b.footprints.filter(f => f.pads.length && !(f.excludeFromBom && f.excludeFromPos)), out = list.filter(f => f.pads.every(p => !pointInPoly(p.at.x, p.at.y, rim) && distToLoop(p.at, rim) >= 0.01)), n = out.length
  if (!n) return []
  const panel = others > 0 && n > list.length / 2
  return [`${n} von ${list.length} Bauteilen ${n === 1 ? 'liegt' : 'liegen'} vollständig neben der Platine (${out.slice(0, 8).map(f => f.ref || '?').join(', ')}${n > 8 ? ' …' : ''}). ${panel ? 'Vermutlich ist die Datei ein Nutzen aus mehreren Platinen, und der Umriss gilt nur für eine davon. ' : ''}Stückliste, Bestückungsdaten und Preise zählen diese Teile mit – ${panel ? 'bitte besser die Datei der einzelnen Platine öffnen' : 'bitte prüfen'}.`]
}

/** Aufdruck, der auf Netzspannung hinweist. „ACIN" allein zählt nicht: So heißt an Ladereglern auch der Eingang vom Netzteil. */
const DANGER = /high ?voltage|hochspannung|netzspannung|lebensgefahr|\bmains\b|\bAC[ _-]?(line|mains|hot|neutral|live)\d*\b/i, VOLTS = /\b(230|240|400|415|110|120)\s?V\s?(ac|~)?\b/i
/** Nennwert eines Bauteils („470nF/400V"): sagt, was das Teil aushält, nicht was anliegt */
const RATING = /\d\s?[pnuµμ]F?\b|\d\s?(k|M|R|Ω|ohm)\b/i
/** Netzspannung erkennt BoardLab an den Netznamen. Steht nur ein Hinweis auf der Platine, darf Schweigen nicht „in Ordnung" heißen. */
export function mainsNote(b: Board): string[] {
  const sign = [...b.texts, ...b.footprints.flatMap(f => f.texts.filter(t => t.text !== f.value && t.text !== f.props['Part Type']))].find(t => DANGER.test(t.text) || (VOLTS.test(t.text) && !RATING.test(t.text)))
  return sign && !mainsOf(b).hot.size ? [`Auf der Platine steht „${sign.text.replace(/\s+/g, ' ').trim().slice(0, 40)}", aber kein Netzname nennt Netzspannung (z. B. L, N, 230V_L). Luft- und Kriechstrecken sind deshalb NICHT geprüft – bitte die betroffenen Netze passend umbenennen.`] : []
}
