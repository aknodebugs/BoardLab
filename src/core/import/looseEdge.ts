import type { Vec2 } from '../model'

/** Meldung über Linienzüge der Umrisslage, die chainLoops keiner Kontur zuordnen kann (`rest`). Vielleicht war dort ein
 *  Schlitz gemeint: Ohne Hinweis fehlte er still in Ansicht und Fertigungsdaten. */
export function looseEdge(rest: Vec2[][], where = 'auf der Umrisslage'): string[] {
  const n = rest.length
  return n ? [`${n} offene Linie(n) ${where} gehören zu keiner geschlossenen Kontur und sind weggelassen. Soll dort gefräst werden (Schlitz, Ausschnitt), fehlt das auch in den Fertigungsdaten – bitte prüfen.`] : []
}
