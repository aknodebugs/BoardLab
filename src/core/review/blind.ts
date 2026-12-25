// Was die Entwurfsprüfung grundsätzlich nicht sieht – als Daten, damit Oberfläche und Bericht dieselbe Liste zeigen. Punkte, die nur auf der
// geöffneten Platine offen bleiben, stehen dagegen als Befund mit `unknown` in der Prüfung selbst.
export interface BlindSpot { id: string; text: string }
export const REVIEW_BLIND_TITLE = 'Was diese Prüfung nicht sieht'
export const REVIEW_BLIND: readonly BlindSpot[] = [
  { id: 'funktion', text: 'Ob die Schaltung tut, was sie soll: Geprüft werden bekannte Fehlerbilder, nicht die Funktion.' },
  { id: 'firmware', text: 'Ob Pins und Schnittstellen zur Software passen, zum Beispiel welcher GPIO welche Aufgabe hat.' },
  { id: 'pinnamen', text: 'Vertauschte Anschlüsse an Bausteinen, deren Pinnamen weder in der Datei stehen noch hinterlegt sind.' },
  { id: 'symbol', text: 'Falsche Pinnamen in der Datei selbst: Das Datenblatt wird nur bei bekannten Typen und Gehäusen verglichen.' },
  { id: 'stecker', text: 'Die Belegung an der Gegenseite eines Steckers: Kabel, Akku, Display oder Modul können anders belegt sein als die Platine.' },
  { id: 'seriell', text: 'Vertauschtes TXD und RXD, außer zwischen einem USB-Seriell-Wandler und einem Controller mit bekannten Pinnamen.' },
  { id: 'rs485', text: 'Vertauschte Leitungen A und B bei RS-485: Die Hersteller benennen sie nicht einheitlich.' },
  { id: 'ladestrom', text: 'Ob der Akku den eingestellten Ladestrom verträgt, solange seine Kapazität nicht im Wert steht; andere Ladebausteine als TP4056, TP4054, MCP73831/2 und bq21040.' },
  { id: 'gatewiderstand', text: 'Gate-Widerstände: Ob das Schalten zu schnell, zu langsam oder für den Ausgang zu stromstark ist.' },
  { id: 'basisstrom', text: 'Zu große Basiswiderstände: Dafür müsste der Laststrom bekannt sein. Gemeldet werden nur zu kleine und fehlende.' },
  { id: 'laststrom', text: 'Ob Sicherung, Regler und Leiterbahn zum wirklichen Strom passen, wenn für das Netz kein Strom eingetragen ist.' },
  { id: 'regler-en', text: 'Offene Freigabe-Eingänge von Reglern, wenn nicht hinterlegt ist, ob der Baustein sie selbst hochzieht.' },
  { id: 'kompensation', text: 'Regelschleifen: Kompensation von Schaltreglern, Anlaufzeit, Schwingneigung, Wahl der Drossel.' },
  { id: 'analog', text: 'Verstärker, Filter und Messschaltungen: Verstärkung, Arbeitspunkt, Offset und Rauschen.' },
  { id: 'zeit', text: 'Zeitverhalten: Reihenfolge der Versorgungen, Takt- und Laufzeiten, Watchdog.' },
  { id: 'netzspannung', text: 'Schutz gegen elektrischen Schlag und Brand: Abstände prüft die Regelprüfung, die Auslegung nach Norm bleibt Aufgabe einer Fachkraft.' },
  { id: 'nachbau', text: 'Abweichende Grenzwerte und Belegungen von Nachbauten mit gleicher Typenbezeichnung.' }
]
