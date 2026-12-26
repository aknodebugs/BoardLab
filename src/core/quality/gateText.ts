// Eine Bedingung heißt nach dem Ziel („Alle Verbindungen verlegt"). Ist sie verletzt, stünde das Gegenteil dessen da, was los ist:
// Vor dem Befund steht deshalb, was nicht stimmt. Die Titel selbst bleiben, sie dienen als Kennung.
const FAILED: Record<string, string> = {
  'Alle Hauptfunktionen gebaut': 'Hauptfunktion fehlt', 'Platine entspricht dem Wunsch': 'Anders gebaut als gewünscht',
  'Alle Verbindungen verlegt': 'Verbindungen fehlen', 'Keine Kurzschlüsse': 'Kurzschluss', 'Regelprüfung ohne Fehler': 'Fehler in der Regelprüfung',
  'Anschlussbelegung passt': 'Anschlussbelegung passt nicht', 'Netzliste fehlerfrei': 'Fehler in der Netzliste', 'Schaltung ohne Fehler': 'Fehler in der Schaltung',
  'Fertigungsdaten erzeugbar': 'Fertigungsdaten nicht erzeugbar', 'Bestellampel ohne Sperre': 'Sperre beim Bestellen',
  'Leistungsflächen tragen den Strom': 'Leistungsflächen zu schwach', 'Vias tragen den Strom': 'Vias zu schwach', 'Schalter bleiben kühl genug': 'Schalter werden zu warm',
  'Alles liegt auf der Platine': 'Bauteile neben der Platine', 'Schaltplan und Platine stimmen überein': 'Schaltplan und Platine weichen voneinander ab', 'Bestellnummern passen zum Wert': 'Bestellnummer passt nicht zum Wert'
}
/** Überschrift einer verletzten Bedingung */
export const failedTitle = (title: string): string => FAILED[title] ?? `Nicht erfüllt: ${title}`
