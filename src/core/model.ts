// Einheitliches Board-Modell. Alle Importer (KiCad, später Altium, EasyEDA) liefern dieses Format.
// Einheiten: Millimeter, Grad. Koordinaten wie in KiCad: x nach rechts, y nach unten.

export interface Vec2 { x: number; y: number }
export type Side = 'top' | 'bottom'

export type Shape =
  | { t: 'line'; a: Vec2; b: Vec2; w: number }
  | { t: 'arc'; a: Vec2; m: Vec2; b: Vec2; w: number }
  | { t: 'circle'; c: Vec2; r: number; w: number; fill: boolean }
  | { t: 'poly'; pts: Vec2[]; w: number; fill: boolean }

/** sketch: aus einer Skizze erzeugt (wird beim erneuten Fertigstellen der Skizze ersetzt) */
export interface Graphic { layer: string; shape: Shape; sketch?: boolean; /** gehört zum Logo mit dieser Kennung (Board.logos) */ logo?: string }

export interface TextItem {
  layer: string; text: string; at: Vec2; rot: number; size: number; thickness: number
  mirror: boolean; justify?: 'left' | 'right' | 'center'
  vAlign?: 'middle' | 'bottom'
  /** gesperrt: lässt sich nicht verschieben, drehen oder löschen, bis die Sperre aufgehoben ist */
  locked?: boolean
}
/** Eingefügtes Logo: Quelle bleibt erhalten, damit Größe, Drehung und Seite sauber neu berechnet werden können. */
export interface LogoItem { src: string; name: string; width: number; rot: number; locked?: boolean }

export interface Track { layer: string; a: Vec2; b: Vec2; m?: Vec2; w: number; net: number }
/** tentTop/tentBottom: false = Via ist auf dieser Seite vom Lötstopp freigestellt (Standard: abgedeckt). */
export interface Via { at: Vec2; d: number; drill: number; net: number; tentTop?: boolean; tentBottom?: boolean; /** automatisch gesetztes Verbindungs-Via einer Fläche (Via-Stitching) */ stitch?: boolean }
/** holes[i] = Aussparungen innerhalb von polys[i] (optional). pour: Index der Kupferfläche (Board.pours), aus der diese Füllung stammt. */
export interface Zone { layer: string; net: number; polys: Vec2[][]; holes?: Vec2[][][]; filled: boolean; pour?: number; /** automatisch erzeugter Übergang Leiterbahn → Pad/Via (Teardrop) */ tear?: boolean }
/** Kupferfläche als Vorgabe: Umriss und Regeln, aus denen die Füllung (Zone) berechnet wird. */
export interface Pour {
  layer: string; net: number; outline: Vec2[]
  clearance: number                       // Abstand zu Kupfer anderer Netze
  netClearance?: Record<number, number>   // abweichender Abstand zu einzelnen Netzen
  edgeClearance: number                   // Abstand zur Platinenkante
  minWidth: number                        // schmalere Stege werden entfernt
  connect: 'relief' | 'solid' | 'none'    // Anschluss eigener Pads
  thermalGap: number; spokeWidth: number
  removeIslands: boolean
  priority: number                        // höher = wird zuerst gefüllt
  /** aus einer Skizze erzeugt (Lage#Feature) – Umriss folgt der Skizze */
  sketch?: string
  /** Leistungsfläche (Strompfad): Leiterbahnen und Vias fremder Netze halten Abstand zur Füllung, statt sie zu zerschneiden;
   *  Leiterbahnen des eigenen Netzes gelten als Abgriffe (die Fläche trägt den Strom). */
  firm?: boolean
  /** Durchsteckpads ab dieser Bohrung (mm) voll anbinden, auch bei connect 'relief' – Schraubklemmen, die Strom tragen */
  solidDrill?: number
}
export type PadShape = 'rect' | 'roundrect' | 'circle' | 'oval' | 'custom'
export interface Pad {
  num: string
  type: 'smd' | 'thru' | 'np_thru' | 'connect'
  shape: PadShape
  at: Vec2          // absolute Board-Koordinaten
  local: Vec2       // relativ zum Footprint (unrotiert)
  rot: number       // absolute Drehung
  size: Vec2
  rratio: number
  drill?: { d: number; w?: number }
  layers: string[]  // aufgelöst, z.B. ['F.Cu','F.Mask','F.Paste']
  maskGrow?: number // eigene Lötstopp-Aufweitung dieses Pads (sonst gilt die der Platine)
  /** eigener Mindestabstand zu fremdem Kupfer in mm (z. B. Passermarke); gilt als max(Netzregel, dieser Wert) */
  clearance?: number
  net: number
}

export interface ModelRef { path: string; offset: [number, number, number]; scale: [number, number, number]; rotate: [number, number, number] }

export interface Footprint {
  ref: string; value: string; lib: string
  at: Vec2; rot: number; side: Side
  pads: Pad[]
  graphics: Graphic[]      // absolute Koordinaten
  localGraphics: Graphic[] // Footprint-lokal (für Gehäuseerkennung)
  texts: TextItem[]
  models: ModelRef[]
  props: Record<string, string>
  dnp: boolean; excludeFromBom: boolean; excludeFromPos: boolean
  tht: boolean
  /** Bauteilhöhe aus den Quelldaten (z. B. Altium-3D-Körper), falls bekannt. */
  height?: number
  /** Sonderteil nur auf der Platine: Prüfpunkt oder Passermarke (nicht in Stückliste und Bestückungsliste) */
  role?: 'test' | 'fiducial'
}

/** Platziertes 3D-Modell (STEP). Winkel in Grad; rx/ry/rz drehen das Modell selbst, rot dreht es auf der Platine. */
export interface Model3D {
  key: string; name: string
  at: Vec2; rot: number; rx: number; ry: number; rz: number; dz: number
  side: Side
  ref?: string        // zugehöriges Bauteil (dessen generiertes Modell wird dann ausgeblendet)
}

export interface Board {
  /** Lötstopp-Aufweitung je Seite um jedes Pad in mm, aus den Regeln der Quelldatei. */
  maskExpansion?: number
  models3d?: Model3D[]
  /** STEP-Dateien je Schlüssel, zlib-komprimiert wie in der Quelldatei. */
  stepData?: Record<string, Uint8Array>
  name: string
  source: 'kicad' | 'altium' | 'easyeda' | 'boardlab'
  thickness: number
  copperLayers: string[]                 // von oben nach unten
  copperThickness: Record<string, number> // mm
  outline: Vec2[][]                       // [0] = Außenkontur, Rest = Ausschnitte
  bbox: { minX: number; minY: number; maxX: number; maxY: number }
  graphics: Graphic[]
  texts: TextItem[]
  /** Logos je Kennung; die Striche liegen als Grafik mit `logo` = Kennung in graphics */
  logos?: Record<string, LogoItem>
  tracks: Track[]
  vias: Via[]
  zones: Zone[]
  pours?: Pour[]
  /** Bereiche, in denen keine Kupferfläche gegossen wird (layer '*' = alle Lagen). */
  pourCutouts?: { layer: string; poly: Vec2[]; /** Sperrbereich: auch Leiterbahnen, Vias und Pads verboten (Regelprüfung) */ keepout?: boolean; /** aus einer Skizze erzeugt: Lage#Feature */ sketch?: string }[]
  footprints: Footprint[]
  nets: string[]
  warnings: string[]
  /** Im Layout-Editor verändert (Kupferflächen sind dann nicht neu gefüllt). */
  edited?: boolean
  /** Schaltplan zu dieser Platine (Reiter „Schaltplan"); wird mit dem Projekt gespeichert. */
  schematic?: import('./schematic/schematic').Schematic
  /** Entwurfsregeln und Netzklassen; fehlen sie, gelten die Vorgaben des passenden Fertigungsprofils. */
  rules?: import('./rules').DesignRules
  /** Lagenaufbau (Dicken und εr zwischen den Kupferlagen) für den Impedanzrechner; fehlt er, gilt ein angenommener Standard. */
  stackup?: import('./stackup').StackupRef
  /** Eigene Drehkorrektur für die JLC-Bestückungsliste je Footprint-Name (Grad, ersetzt den Tabellenwert). */
  cplRot?: Record<string, number>
  /** Skizzen wie im CAD je Lage (Edge.Cuts = Umriss, F.SilkS/B.SilkS = Bestückungsdruck) */
  sketches?: Record<string, import('./sketch/sketch').Sketch>
  /** Benutzerparameter wie in Fusion (Name, Formel), nutzbar in jeder Bemaßung */
  params?: import('./sketch/params').Param[]
  /** Gehäuse-Einstellungen (Schritt „Gehäuse"); Abgeleitetes wird aus der Platine neu berechnet */
  case?: import('./case/types').CaseSettings
  /** Stand der Inbetriebnahme-Checkliste (abgehakte Schritte, eigene Messwerte) */
  bringup?: import('./bringup/checklist').BringupState
  /** Soll/Ist-Prüfungen (Messen → Prüfungen): Erwartung an Netz, Pin oder Bauteil, gegen die Simulation geprüft */
  checks?: import('./review/expect').SimCheck[]
  /** Freigegebene Warnungen mit Begründung (Fehler lassen sich nie freigeben) */
  waivers?: import('./review/waivers').Waiver[]
  /** Datenblätter je Bauteiltyp (Schlüssel: Teilenummer in Großbuchstaben und Ziffern): automatisch gelesener Auszug mit Seiten und Zitaten, nicht das PDF */
  datasheets?: Record<string, import('./datasheet/types').DsEntry>
  /** Fertiger vergleichen (Stückliste & Export): eigene Preise/Grenzen je Fertiger und Auswahl (Oberfläche, Lieferzeit, Bestückung) */
  fabCompare?: import('./export/fabCompare').FabCompareState
  /** Wärme: Messpunkte (Wärmebildkamera), Wärmebild als Hintergrund und übernommene Kalibrierung des Wärmemodells */
  thermalMeasure?: import('./thermal/measure').ThermalMeasureState
  /** Steckverbinder zu anderen Platinen: Verweis auf die Gegenplatine (Pfad) und Pin-Zuordnung */
  mates?: import('./review/mate').MateRef[]
}

export const isTop = (layer: string) => layer.startsWith('F.')
export const isBottom = (layer: string) => layer.startsWith('B.')
/** Passermarke – auch ohne role erkannt (ältere Projekte, Importe): Bibliothek „Fiducial" oder Bezeichner FIDn. */
export const isFiducial = (f: Footprint) => f.role === 'fiducial' || (!f.role && (/^Fiducial:/i.test(f.lib) || /^FID\d+$/i.test(f.ref)))
/** Prüfpunkt – auch ohne role erkannt: Bibliothek „TestPoint" oder Bezeichner TPn. */
export const isTestPoint = (f: Footprint) => f.role === 'test' || (!f.role && (/^TestPoint:/i.test(f.lib) || /^TP\d+$/i.test(f.ref)))
