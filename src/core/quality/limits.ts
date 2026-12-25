// Grenzen des Urteils (release.ts), eigene Datei, damit der Assistent sie ohne die ganze Prüfung laden kann
/** Ab hier gilt ein Layout als gut genug: etwa die bessere Hälfte menschlicher Platinen (Mitte 66 bzw. 71 in zwei Stichproben, Richtwert) */
export const LAYOUT_READY = 75
/** Darunter ist das Layout so schlecht, dass „fast fertig" gelogen wäre */
export const LAYOUT_POOR = 55
/** Kein Teil der Layoutnote darf darunter liegen */
export const PART_READY = 45
