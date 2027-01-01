// Einheitliches Board-Modell. Alle Importer (KiCad, später Altium, EasyEDA) liefern dieses Format.
import type { Want } from './design/built'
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
  vAlign?: 'middle' | 'bottom' | 'top'
  /** Breite je Höhe bei Texten aus KiCad, EasyEDA und Altium: Zeichen mit eigener Breite wie dort. Fehlt der Wert, gilt
   *  die feste Zeichenbreite der BoardLab-Schrift. */
  wscale?: number
  /** Zeilenabstand je Schrifthöhe bei mehrzeiligen Texten (fehlt = 1,6) */
  pitch?: number
  italic?: boolean
  /** Negativschrift: gefüllter Kasten mit ausgesparter Schrift; der Wert ist der Rand um die Schrift in mm */
  knockout?: number
  /** von build_design gesetzt (Klemmenbelegung, Name …): wird nach dem Umräumen neu gesetzt */
  auto?: boolean
  /** Umrisse aus einer TrueType-Schrift der Quelldatei, je mm Schrifthöhe, bezogen auf den Anker (x in Leserichtung,
   *  y nach unten, nicht gespiegelt). Gelten nur, solange der Text derselbe ist – sonst zeichnet die Strichschrift. */
  glyphs?: { text: string; polys: Vec2[][]; face?: string }
  /** gesperrt: lässt sich nicht verschieben, drehen oder löschen, bis die Sperre aufgehoben ist */
  locked?: boolean
}
/** Eingefügtes Logo: Quelle bleibt erhalten, damit Größe, Drehung und Seite sauber neu berechnet werden können. */
export interface LogoItem { src: string; name: string; width: number; rot: number; locked?: boolean }

export interface Track { layer: string; a: Vec2; b: Vec2; m?: Vec2; w: number; net: number }
/** tentTop/tentBottom: false = Via ist auf dieser Seite vom Lötstopp freigestellt (Standard: abgedeckt).
 *  span: erste und letzte Kupferlage eines Sacklochs oder verdeckten Vias; fehlt = geht durch die ganze Platine. */
export interface Via { at: Vec2; d: number; drill: number; net: number; tentTop?: boolean; tentBottom?: boolean; span?: [string, string]; /** automatisch gesetztes Verbindungs-Via einer Fläche (Via-Stitching) */ stitch?: boolean; /** Kupferlagen ohne Restring: dort nicht angeschlossen, es bleibt nur die Hülse (edit/barrels.ts) */ bare?: string[] }
/** holes[i] = Aussparungen innerhalb von polys[i] (optional). pour: Index der Kupferfläche (Board.pours), aus der diese Füllung stammt. */
export interface Zone { layer: string; net: number; polys: Vec2[][]; holes?: Vec2[][][]; filled: boolean; pour?: number; /** automatisch erzeugter Übergang Leiterbahn → Pad/Via (Teardrop) */ tear?: boolean }
/** Was in einem Bereich verboten sein kann: Leiterbahn, Via, Pad, gegossene Fläche, Bauteil */
export type Ban = 'track' | 'via' | 'pad' | 'pour' | 'part'
/** Bereich mit Verboten (layer '*' = alle Lagen). Ohne weitere Angabe wird hier nur keine Kupferfläche gegossen. */
export interface Cutout {
  layer: string; poly: Vec2[]
  /** Sperrbereich: auch Leiterbahnen, Vias und Pads verboten */
  keepout?: boolean
  /** genaue Liste der Verbote (KiCad und EasyEDA trennen sie einzeln); geht keepout vor */
  bans?: Ban[]
  /** aus einer Skizze erzeugt: Lage#Feature */
  sketch?: string
  /** Bezeichner des Bauteils, zu dem der Bereich gehört (z. B. Antennenfeld eines Moduls): Sein Verbot für Bauteile gilt nicht für es selbst */
  part?: string
  /** gilt nicht für dieses Netz: die Ebene selbst, solange der Router sie für andere sperrt (edit/route/planes.ts) */
  own?: number
}
export const isBanned = (c: Cutout, what: Ban) => c.bans ? c.bans.includes(what) : what === 'pour' || (!!c.keepout && what !== 'part')
/** Kupferfläche als Vorgabe: Umriss und Regeln, aus denen die Füllung (Zone) berechnet wird. */
export interface Pour {
  layer: string; net: number; outline: Vec2[]
  clearance: number                       // Abstand zu Kupfer anderer Netze
  netClearance?: Record<number, number>   // abweichender Abstand zu einzelnen Netzen
  edgeClearance: number                   // Abstand zur Platinenkante
  minWidth: number                        // schmalere Stege werden entfernt
  connect: 'relief' | 'solid' | 'none'    // Anschluss eigener Pads
  /** SMD-Pads anders anschließen als Durchsteckpads (fehlt = wie connect) */
  connectSmd?: 'relief' | 'solid' | 'none'
  thermalGap: number; spokeWidth: number
  removeIslands: boolean
  /** Inseln nur entfernen, wenn sie kleiner sind als diese Fläche in mm² (fehlt = alle nicht angeschlossenen) */
  islandMin?: number
  priority: number                        // höher = wird zuerst gefüllt
  /** aus einer Skizze erzeugt (Lage#Feature) – Umriss folgt der Skizze */
  sketch?: string
  /** Leistungsfläche (Strompfad): Leiterbahnen und Vias fremder Netze halten Abstand zur Füllung, statt sie zu zerschneiden;
   *  Leiterbahnen des eigenen Netzes gelten als Abgriffe (die Fläche trägt den Strom). */
  firm?: boolean
  /** vom Verlegen um eine Versorgungsbahn gelegt – verschwindet, wenn das Netz neu verlegt wird */
  trunk?: boolean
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
  /** Bohrung: d = Ausdehnung entlang der x-Achse des Pads, w entlang y (nur Langloch); off = Versatz zur Pad-Mitte im Pad-System */
  drill?: { d: number; w?: number; off?: Vec2 }
  /** Eigene Umrissform (shape 'custom'): geschlossener Kantenzug im Pad-System – relativ zu `at`, vor der Drehung.
   *  size ist dann das um `at` symmetrische Hüllrechteck, damit Abschätzungen über size auf der sicheren Seite bleiben. */
  poly?: Vec2[]
  layers: string[]  // aufgelöst, z.B. ['F.Cu','F.Mask','F.Paste']
  /** eigener Rand der Lotpasten-Öffnung in mm je Seite (negativ = kleiner als das Pad) */
  pasteMargin?: number
  /** dazu ein Anteil der Pad-Breite bzw. -Höhe je Seite (KiCad „Verhältnis", z. B. −0,05 = je Seite 5 % kleiner) */
  pasteRatio?: number
  /** Anschluss an Kupferflächen, wenn er von der Vorgabe der Fläche abweicht; gap/width: eigene Maße der Wärmefalle */
  join?: { how?: 'relief' | 'solid' | 'none'; gap?: number; width?: number }
  maskGrow?: number // eigene Lötstopp-Aufweitung dieses Pads (sonst gilt die der Platine)
  /** eigener Mindestabstand zu fremdem Kupfer in mm (z. B. Passermarke); gilt als max(Netzregel, dieser Wert) */
  clearance?: number
  /** clearance gilt an Stelle der Netzregel, auch wenn er kleiner ist – so rechnet KiCad mit dem Abstand am Pad oder Bauteil */
  clearanceOnly?: boolean
  net: number
  /** Name des Pins, wie ihn der Verfasser der Quelldatei nennt („VIN", „SW", „1Y", ~{RESET} mit Überstrich); mehrere Pins am selben Pad
   *  mit Schrägstrich. Nie die Pad-Nummer und nie geraten: Nennt die Datei keinen Namen, fehlt das Feld (Regeln: pinNames.ts) */
  pin?: string
  /** Kupferlagen, auf denen der Restring fehlt, weil das Pad dort nicht angeschlossen ist (stehen nicht in layers) */
  bare?: string[]
}

export interface ModelRef { path: string; offset: [number, number, number]; scale: [number, number, number]; rotate: [number, number, number]; /** in der Quelldatei ausgeblendet */ hide?: boolean }

/** Einfacher Körper aus der Quelldatei (Altium: extrudierter Umriss, Zylinder). pts im Bauteilsystem wie `local` der Pads,
 *  z0/z1 = Unter- und Oberkante in mm über der Seite, auf der das Bauteil sitzt. */
export interface SolidBody { pts: Vec2[]; z0: number; z1: number; color?: string; opacity?: number }

/** 3D-Modell, wie es die Quelldatei beschreibt, ohne die Modelldatei selbst (EasyEDA Pro): Kennung beim Hersteller, Name, Maße des
 *  ungedrehten Modells (z = 0: steht nicht in der Datei), Drehung um x, y, z – angewendet z, dann x, dann y – und Lage der Mitte der
 *  Grundfläche; mm und Grad, y nach oben wie bei ModelRef. Ausgewertet in library/modelSpec.ts. */
export interface ModelSpec { id: string; title: string; size: [number, number, number]; rotate: [number, number, number]; offset: [number, number, number] }

export interface Footprint {
  ref: string; value: string; lib: string
  /** Beschreibung und Suchwörter aus der Bibliothek (Hinweis für die Gehäuseerkennung) */
  descr?: string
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
  /** Körper aus der Quelldatei; gezeigt, wenn es kein echtes 3D-Modell gibt */
  solids?: SolidBody[]
  /** Angaben der Quelldatei zum 3D-Modell, falls sie es nur beschreibt und nicht enthält */
  model3d?: ModelSpec
  /** 3D-Modell aus der automatischen Suche. Gilt statt `models`, wenn deren Dateien hier fehlen – die Verweise selbst bleiben für den Rückweg nach KiCad stehen */
  found?: ModelRef & { src: 'kicad' | 'easyeda' }
  /** Der gezeichnete Körper genügt: kein 3D-Modell suchen und nicht als fehlend melden */
  drawn?: boolean
  /** Am geladenen 3D-Modell gemessene Hülle im Bauteilsystem wie bei den Pads, z0/z1 über der Seite des Bauteils (modelBody.ts). Gilt nur, solange sig zu den Modellen passt */
  body?: { sig: string; minX: number; minY: number; maxX: number; maxY: number; z0: number; z1: number }
  /** festgesetzt: Werkzeuge verschieben, drehen und entfernen es nicht, bis die Sperre gelöst ist */
  locked?: boolean
  /** Netzbrücke: verbindet ihre Netze mit Absicht (kein Kurzschluss) */
  netTie?: boolean
  /** Sonderteil nur auf der Platine: Prüfpunkt oder Passermarke (nicht in Stückliste und Bestückungsliste) */
  role?: 'test' | 'fiducial'
  /** Vorlage der ganzen Platine (Umriss und Anschlüsse eines Modulformats) – kein Teil mit eigenem Körper */
  noBody?: boolean
  /** Angaben für die Verlustrechnung dieses Bauteils (Schaltfrequenz, Schaltzeiten, DCR, Ruhestrom …), siehe core/thermal/partPower.ts */
  loss?: import('./thermal/losses').LossData
}

/** Platziertes 3D-Modell (STEP). Winkel in Grad; rx/ry/rz drehen das Modell selbst, rot dreht es auf der Platine. */
export interface Model3D {
  key: string; name: string
  at: Vec2; rot: number; rx: number; ry: number; rz: number; dz: number
  side: Side
  ref?: string        // zugehöriges Bauteil (dessen generiertes Modell wird dann ausgeblendet)
  sum?: string        // Prüfsumme, die KiCad zu eingebetteten Dateien verlangt (nur für den Rückweg)
  fp?: number         // Platz des Bauteils in Board.footprints, wenn der Bezeichner mehrfach vorkommt (nur in der Ansicht, nie gespeichert)
}

/** Hingenommener Punkt des Urteils. marks: wie schlimm es beim Freigeben war (größer = schlimmer) – wird es schlechter, ist der Punkt wieder offen */
export interface Settled { key: string; reason: string; text?: string; way?: 'wish' | 'risk'; marks?: Record<string, number>; /** gleichbedeutender Punkt, der mit diesem Schlüssel steht und fällt */ of?: string; /** Zeile bei den Annahmen */ note?: string }

/** Zeitstempel und je Feld der gespeicherte Text (JSON) */
export interface SavedInputs { t: number; v: Record<string, string>; /** Herkunft: gleich über alle Änderungen einer Platine hinweg */ g?: string }
/** Freier 3D-Körper der Quelldatei, der an keinem Bauteil hängt: Umriss, über der Platine von z0 bis z1 hochgezogen (mm) */
export interface FreeBody { side: Side; outline: Vec2[]; z0: number; z1: number; /** „#rrggbb" */ color: string }

export interface Board {
  /** Lötstopp-Aufweitung je Seite um jedes Pad in mm, aus den Regeln der Quelldatei. */
  maskExpansion?: number
  /** Aussehen der fertigen Platine: Farbe des Lötstopplacks (green, blue, black …) und Oberfläche der Pads */
  look?: { mask?: string; finish?: 'enig' | 'hasl'; /** Kantenmetallisierung bestellt (KiCad, Lagenaufbau): Kupfer darf über die Kante */ edgePlating?: boolean }
  models3d?: Model3D[]
  freeBodies?: FreeBody[]
  /** STEP-Dateien je Schlüssel, zlib-komprimiert wie in der Quelldatei. */
  stepData?: Record<string, Uint8Array>
  name: string
  /** Herkunft der Datei; 'eagle' auch für Fusion Electronics */
  source: 'kicad' | 'altium' | 'easyeda' | 'eagle' | 'pads' | 'pcad' | 'boardlab'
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
  /** Bereiche, in denen keine Kupferfläche gegossen wird, und Sperrbereiche */
  pourCutouts?: Cutout[]
  footprints: Footprint[]
  nets: string[]
  warnings: string[]
  /** Im Layout-Editor verändert (Kupferflächen sind dann nicht neu gefüllt). */
  edited?: boolean
  /** Aus einem Wunsch entworfen: der Wunsch, freigegebene Annahmen und was nicht umgesetzt ist (mit Weg von Hand) */
  design?: { wish: string; assumptions: string[]; open: string[]; /** Annahmen, die noch niemand bestätigt hat; fehlt = alle bestätigt */ unseen?: string[]; /** prüfbare Forderungen für den Abgleich mit der Platine (design/built.ts) */ want?: Want[] }
  /** Offene Punkte des Urteils, die der Nutzer mit Begründung hingenommen hat (quality/release.ts, pointKey) – auch bei Platinen ohne Wunsch */
  settled?: Settled[]
  /** Fertigstellen steht aus: auto_place hat Texte, Prüfpunkte und Passermarken entfernt, nach dem Verlegen kommen sie wieder */
  refinish?: boolean
  /** Schaltplan zu dieser Platine (Schritt „Schaltplan"); wird mit dem Projekt gespeichert. */
  schematic?: import('./schematic/schematic').Schematic
  /** Entwurfsregeln und Netzklassen; fehlen sie, gelten die Vorgaben des passenden Fertigungsprofils. */
  rules?: import('./rules').DesignRules
  /** Lagenaufbau (Dicken und εr zwischen den Kupferlagen) für den Impedanzrechner; fehlt er, gilt ein angenommener Standard. */
  stackup?: import('./stackup').StackupRef
  /** Zielimpedanz je Differenzpaar in Ω (Name wie in den Regeln), tol als Anteil; fehlt ein Eintrag, gilt nur, was die Norm am Netznamen vorgibt */
  pairTargets?: Record<string, { ohm: number; tol?: number }>
  /** Spannung je Netz (Netzname → V), die nicht im Netznamen steht: aus dem Entwurfsplan oder vom Nutzer. Geht jeder Herleitung vor (review/voltages.ts) */
  netVolts?: Record<string, { min: number; nom: number; max: number; source: 'plan' | 'nutzer' }>
  /** Was an den Steckern anliegt (Netzname → Versorgung oder Last); daraus rechnet der Leistungsbaum alle Ströme (current/tree.ts). Die Spannung steht in netVolts */
  plugs?: Record<string, import('./current/plugInput').PlugInput>
  /** Betriebsfälle: Last in Prozent, Tastgrad, Dauer (current/plugInput.ts) */
  loadCases?: import('./current/plugInput').LoadCase[]
  /** Eigene Drehkorrektur für die JLC-Bestückungsliste je Footprint-Name (Grad, ersetzt den Tabellenwert). */
  cplRot?: Record<string, number>
  /** Nulllage in der Bestückungsliste aus dem Abgleich mit der Katalog-Bauform: 'LCSC-Nummer|Footprintname' → Grad (export/jlc.ts) */
  cplZero?: Record<string, number>
  /** Skizzen wie im CAD je Lage (Edge.Cuts = Umriss, F.SilkS/B.SilkS = Bestückungsdruck) */
  sketches?: Record<string, import('./sketch/sketch').Sketch>
  /** Benutzerparameter wie in Fusion (Name, Formel), nutzbar in jeder Bemaßung */
  params?: import('./sketch/params').Param[]
  /** Textvariablen der KiCad-Datei (Name → Wert); in den Texten sind sie schon eingesetzt, sie gehen nur mit zurück nach KiCad */
  textVars?: Record<string, string>
  /** Schriftfeld des Schaltplans beim Drucken: Projektname, Revision, Bearbeiter und Datum, soweit eingetragen */
  titleBlock?: { title?: string; rev?: string; author?: string; date?: string }
  /** Gehäuse-Einstellungen (Schritt „Gehäuse"); Abgeleitetes wird aus der Platine neu berechnet */
  case?: import('./case/types').CaseSettings
  /** Stand der Inbetriebnahme-Checkliste (abgehakte Schritte, eigene Messwerte) */
  bringup?: import('./bringup/checklist').BringupState
  /** Soll/Ist-Prüfungen (Messen → Prüfungen): Erwartung an Netz, Pin oder Bauteil, gegen die Simulation geprüft */
  checks?: import('./review/expect').SimCheck[]
  /** Prüfstand (Messen): Ausgangszustand mit Einspeisung, Lasten und Umgebungstemperatur */
  bench?: import('./review/benchState').BenchState
  /** Eingaben neben der Platine (Leistungen, Ströme, Kühlkörper, Schalter), siehe renderer/boardInputs.ts */
  inputs?: SavedInputs
  /** Freigegebene Warnungen mit Begründung (Fehler lassen sich nie freigeben) */
  waivers?: import('./review/waivers').Waiver[]
  /** Urteile des geführten Prüfdurchgangs (KI oder Mensch), getrennt von den eigenen Befunden (review/guided.ts) */
  judged?: import('./review/guided').Judged[]
  /** Funde aus einer früheren Fassung dieser Datei, die zu einem anderen Projekt gehören kann: offen, bis übernommen oder verworfen (review/reviewTrail.ts) */
  former?: import('./review/reviewTrail').Former[]
  /** Engste Stellen und zu heiße Teile aus „Strom & Wärme“, für das Gesamturteil (current/measured.ts) */
  measured?: import('./current/measured').Measured
  /** Freigaben der Arbeitsschritte durch den Nutzer: Zeitpunkt und Prüfsummen des freigegebenen Stands (review/approvals.ts) */
  approvals?: import('./review/approvals').Approvals
  /** Datenblätter je Bauteiltyp (Schlüssel: Teilenummer in Großbuchstaben und Ziffern): automatisch gelesener Auszug mit Seiten und Zitaten, nicht das PDF */
  datasheets?: Record<string, import('./datasheet/types').DsEntry>
  /** Fertiger vergleichen (Stückliste & Export): eigene Preise/Grenzen je Fertiger und Auswahl (Oberfläche, Lieferzeit, Bestückung) */
  fabCompare?: import('./export/fabCompare').FabCompareState
  /** Wärme: Messpunkte (Wärmebildkamera), Wärmebild als Hintergrund und übernommene Kalibrierung des Wärmemodells */
  thermalMeasure?: import('./thermal/measure').ThermalMeasureState
  /** Stand des zuletzt gespeicherten Freigabebündels (Revision, Bauteile, Prüfsummen) – Grundlage für „Unterschied zum vorigen Bündel" */
  release?: import('./export/release').ReleaseState
  /** Bestätigungen des Nutzers vor dem Bestellen, je mit der Prüfsumme des Stands (export/signoff.ts) */
  signoff?: import('./export/signoff').Signoff
  /** Steckverbinder zu anderen Platinen: Verweis auf die Gegenplatine (Pfad) und Pin-Zuordnung */
  mates?: import('./review/mate').MateRef[]
}

export const isTop = (layer: string) => layer.startsWith('F.')
export const isBottom = (layer: string) => layer.startsWith('B.')
/** Elektrischer Anschluss? Löcher ohne Kupfer und Pads, die es nur in Lack, Lotpaste oder als Markierung gibt, sind keiner. */
/** Bauteile ohne Angaben (Stand aus einem fremden Programm): leere Angaben statt eines Absturzes. Ergänzt an Ort und Stelle, damit Zwischenspeicher je Platine gültig bleiben */
export const withProps = (board: Board): void => { for (const f of board.footprints) if (!f.props) f.props = {} }
export const isPin = (p: Pad) => p.type === 'thru' || (p.type !== 'np_thru' && p.layers.some(l => l.endsWith('.Cu')))
/** Kupferlagen, durch die ein Via geht: alle, beim Sackloch oder verdeckten Via nur die seiner Spanne. */
export function viaLayers(v: Via, copperLayers: string[]): string[] {
  if (!v.span) return copperLayers
  const a = copperLayers.indexOf(v.span[0]), b = copperLayers.indexOf(v.span[1])
  return a < 0 || b < 0 ? copperLayers : copperLayers.slice(Math.min(a, b), Math.max(a, b) + 1)
}
export const viaOn = (v: Via, layer: string, b: Pick<Board, 'copperLayers'>) => !v.span || viaLayers(v, b.copperLayers).includes(layer)
/** Lagenspanne für ein neues Via; geht es durch die ganze Platine (oder ist eine Lage unbekannt), entfällt sie. */
export function viaSpan(from: string, to: string, copperLayers: string[]): { span?: [string, string] } {
  const a = copperLayers.indexOf(from), b = copperLayers.indexOf(to), n = copperLayers.length - 1
  return a < 0 || b < 0 || a === b || Math.min(a, b) === 0 && Math.max(a, b) === n ? {} : { span: a < b ? [from, to] : [to, from] }
}
/** höchstens ein Netz an allen Anschlüssen zusammen */
export const oneNet = (f: Pick<Footprint, 'pads'>): boolean => { let n = 0; for (const p of f.pads) if (p.net && isPin(p)) { if (n && n !== p.net) return false; n = p.net } return true }
/** Buchstaben des Bezeichners. Löcher, Prüfpunkte und Passermarken übergehen viele Regeln; was so heißt, aber an zwei Netzen liegt, ist ein Teil mit Funktion:
 *  H ist in EasyEDA der übliche Bezeichner für Stiftleisten und zählt dann wie J, der Rest gilt als unbekannt */
export function kindPrefix(f: Pick<Footprint, 'ref' | 'pads' | 'lib'>): string {
  const k = (/^[A-Za-z]+/.exec(f.ref)?.[0] ?? '').toUpperCase(); if (!/^(H|MH|TP|FID)$/.test(k) || oneNet(f)) return k
  return k === 'H' && (/HDR|HEADER|CONN|TERMINAL|KLEMME|SOCKET|STIFT|BUCHSE/i.test(f.lib) || f.pads.filter(isPin).every(p => p.type !== 'smd')) ? 'J' : ''
}
/** Passermarke – auch ohne role erkannt (ältere Projekte, Importe): Bibliothek „Fiducial" oder Bezeichner FIDn. */
export const isFiducial = (f: Footprint) => f.role === 'fiducial' || (!f.role && (/^Fiducial:/i.test(f.lib) || /^FID\d+$/i.test(f.ref) && oneNet(f)))
/**
 * Lötstopp-Aufweitung eines Pads in mm je Seite; `std` ist der Wert der Platine. Pads ohne Kupfer (nur auf der Masken- oder
 * Pastenlage) beschreiben schon die fertige Öffnung und werden nicht aufgeweitet – so rechnet auch KiCad.
 */
export const maskGrowOf = (p: Pad, std: number) => p.maskGrow ?? (p.type !== 'smd' || p.layers.some(l => l.endsWith('.Cu')) ? std : 0)
/** Prüfpunkt – auch ohne role erkannt: Bibliothek „TestPoint" oder Bezeichner TPn. */
export const isTestPoint = (f: Footprint) => f.role === 'test' || (!f.role && (/^TestPoint:/i.test(f.lib) || /^TP\d+$/i.test(f.ref) && oneNet(f)))
