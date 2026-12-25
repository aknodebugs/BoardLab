// Datenblatt-Auszug: Was aus einem PDF-Datenblatt automatisch gelesen wurde – jeder Wert mit Seite, Textstelle und Konfidenz.
// Nichts davon ist gesichert: Die Erkennung arbeitet mit Textregeln, nicht mit Verstehen. Werte, die nicht eindeutig lesbar waren, fehlen.

/** Wie sicher die Erkennung ist: hoch = Spaltenüberschrift, Name und Einheit eindeutig; mittel = Zeile eindeutig, Spalte geraten; niedrig = nur Muster im Text */
export type Konfidenz = 'hoch' | 'mittel' | 'niedrig'
export type Art = 'spannung' | 'strom' | 'temperatur' | 'leistung' | 'frequenz' | 'sonst'

/** Fundstelle: Seite im PDF (1-basiert) und die gelesene Zeile als Zitat */
export interface Fund { page: number; quote: string; conf: Konfidenz }
/** Zahlenwerte einer Tabellenzeile in der Einheit des Datenblatts (unit), nicht umgerechnet */
export interface Werte { min?: number; typ?: number; max?: number; unit: string }

export interface DsRow extends Fund, Werte {
  /** Bezeichnung wie im Datenblatt, z. B. „VIN to GND“ oder „Input voltage“ */
  name: string
  /** Formelzeichen, falls als eigenes Wort erkannt (VIN, VDS, TJ …) */
  symbol?: string
  /** Überschrift der Gruppe darüber („Voltage ranges“), falls vorhanden */
  group?: string
  kind: Art
  /** Hinweis zur Zeile, z. B. mehrere Spaltengruppen (Varianten) – dann gilt die strengste Grenze */
  note?: string
  /** Obergrenze relativ zu einem anderen Pin („VIN + 0.3 V“): gilt zusätzlich zu max, sofern beides dasteht; add in unit */
  rel?: { pin: string; add: number }
}
export interface DsPin extends Fund { /** Pinnummer; bei mehreren Gehäusen die Nummern der Spalten, getrennt durch „ / “ */ num: string; name: string; type?: string; func?: string }
/** Referenz-/Rückkopplungsspannung (VREF, VFB, VADJ) */
export interface DsRef extends Fund, Werte { symbol: string; name: string }
export interface DsSpec extends Fund, Werte { key: 'vin' | 'vout' | 'iq' | 'fsw'; label: string }
export interface DsText extends Fund { text: string }

export interface DsExtract {
  title?: DsText
  /** erkannte Teilenummer (Titelzeile bzw. Dokumenteigenschaften) */
  part?: DsText
  abs: DsRow[]
  rec: DsRow[]
  pins: DsPin[]
  refs: DsRef[]
  specs: DsSpec[]
  /** Was nicht gefunden wurde, in Worten – damit niemand eine leere Liste für „kein Grenzwert“ hält */
  notes: string[]
}

/** Zugeordnetes Datenblatt im Projekt (Board.datasheets): Auszug mit Zitaten, nicht das PDF */
export interface DsEntry {
  /** Bauteiltyp bzw. Hersteller-Teilenummer, wie eingegeben (Schlüssel im Verzeichnis ist dskey(mpn)) */
  mpn: string
  /** Dateiname des PDFs */
  file: string
  /** SHA-256 des PDFs (hexadezimal) – zeigt, ob es dieselbe Datei ist */
  sha: string
  size: number
  pages: number
  /** Datum der Erkennung (JJJJ-MM-TT) */
  added: string
  extract: DsExtract
}
export type DsMap = Record<string, DsEntry>

/** Seite mit Text für die Suche */
export interface DsPageText { page: number; text: string }
