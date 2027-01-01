// Automatische Platzierung (Entwurf, Phase 4): Gruppen aus den Schaltungsbausteinen starr setzen, Steckverbinder an
// die Kante, die Antenne des Funkmoduls an die Oberkante, den Rest dicht packen und danach durch Umsetzen und Tauschen
// die Gesamtbewertung senken (Fläche mit Zug zum Seitenverhältnis + gewichtete Netz-Halbumfänge (HPWL) + Zug der
// Stromkette nach links; bei fit:false zusätzlich Strafe fürs Überschreiten der Platine). Unter der Antenne entsteht ein
// Sperrbereich auf allen Kupferlagen. Rein und deterministisch: gleiche Platine + gleiche Optionen = gleiches Ergebnis
// (seed ändert nur die Startreihenfolge – für „andere Anordnung" in den Verbesserungsrunden).
import { kindPrefix } from '../model'
import type { Board, Footprint, Shape, Vec2 } from '../model'
import { isFiducial, isTestPoint } from '../model'
import { footprintBox, moveFootprint, rotateFootprint } from '../edit/edit'
import { padOutline, pointInPoly, rotate } from '../geom'
import { bareOutline } from '../contour'
import { isGround } from '../netNames'
import { setBoardRect } from '../schematic/toBoard'

/**
 * Mehrere Gruppen als ein starres Kantenteil setzen (Leistungsteil: Klemmen in einer Reihe, Schalter davor – die Lage
 * zueinander hat powerStage.ts vorher festgelegt). reserve: Rechtecke in Platinenkoordinaten, die zum Teil gehören und
 * frei bleiben (dort entstehen die Leistungsflächen); side: nur an diese Kante.
 */
export interface PlaceJoin { groups: string[]; reserve?: [number, number, number, number][]; side?: 'top' | 'right' | 'bottom' | 'left' }
export interface PlaceOptions { gap?: number; margin?: number; fit?: boolean; aspect?: number; seed?: number; join?: PlaceJoin[] }
export interface PlaceResult { board: Board; w: number; h: number; groups: { id: string; refs: string[]; x: number; y: number; edge?: string }[]; outside: string[] }

type Box = [number, number, number, number]
export type Side = 'top' | 'right' | 'bottom' | 'left'
const SIDES: Side[] = ['top', 'right', 'bottom', 'left']

/**
 * Gruppen aus board.schematic (place.group), Einzelteile einzeln. Passermarken und Prüfpunkte setzen eigene Werkzeuge
 * (fiducials.ts, Prüfpunkte); autoPlace packt sie nicht mit, sondern hält sie an ihrer Ecke der Platine (gleicher
 * Abstand zur nächsten Ecke wie vorher, bei fit:false also unverändert) und meldet sie in `outside`, wenn sie danach
 * außerhalb liegen oder ein platziertes Bauteil berühren – dann mit ihrem Werkzeug neu setzen.
 */
export function placeGroups(board: Board): Map<string, string[]> {
  const of = new Map<string, string>()
  for (const y of board.schematic?.symbols ?? []) if (y.place && y.ref) of.set(y.ref, y.place.group)
  const m = new Map<string, string[]>()
  for (const f of board.footprints) {
    if (!f.ref || isFiducial(f) || isTestPoint(f)) continue
    const id = of.get(f.ref) ?? f.ref, g = m.get(id) ?? []
    if (!g.includes(f.ref)) g.push(f.ref)
    m.set(id, g)
  }
  return m
}

// ── Bauteilarten ──
export const fpId = (f: Footprint) => f.props.FootprintId ?? f.lib
// Steckmodule mit eigener USB-Buchse (Raspberry Pi Pico) zählen wie ein Steckverbinder: die Buchse gehört an die Kante
// (fremde Bibliotheken: am Bezeichner CN/CON/USB oder am Namen der Bauform; Lötbrücken JP/SJ und Lötpunkte zählen nicht)
export const isConnector = (f: Footprint) => /^J(?!P)/i.test(f.ref) || /^H\d/i.test(f.ref) && kindPrefix(f) === 'J' || /Connector|TerminalBlock|USB(?!LC)/i.test(fpId(f)) || /^Module:RaspberryPi_Pico/i.test(fpId(f))
  // Stiftleisten heißen oft JP oder P: ab drei Durchsteckpins ist es keine Lötbrücke mehr
  || (f.pads.length > 2 && f.pads.every(p => p.type !== 'smd') && (/^(JP|P)\d/i.test(f.ref) || /(?:^|[:_-])[12]X\d{1,2}(?!\d)/i.test(fpId(f))) && !/Relay|Relais|^K\d/i.test(f.ref + fpId(f)))
  || (f.pads.length > 1 && !/^(JP|SJ|SW|Y|U|IC|Q|D|R|C|L|K)\d/i.test(f.ref) && (/^(CN|CONN?|USB)\d*$/i.test(f.ref) || /JST|Barrel|DC[-_ ]?(?:Jack|Socket)|RJ-?(?:11|12|45)|Pin_?Header|Pin_?Socket|Screw_?Terminal|Phoenix/i.test(fpId(f))))
const fpName = (f: Footprint) => { const id = fpId(f); return id.slice(id.indexOf(':') + 1) }
/** Funkmodul mit Leiterplattenantenne: die Antenne gehört an die Kante (Datenblatt Espressif: Kupfer unter ihr frei).
 *  Die „U"-Varianten (…-1U, -32U, -32UE, -02U) haben einen Antennenstecker statt der Leiterplattenantenne. */
const isRfLib = (f: Footprint) => /^RF_Module:/i.test(fpId(f))
const U_ANT = /(?:\d|WROOM|WROVER|MINI)-?\d*UE?(?![A-Z0-9])|ESP-?07S/i
/** Bluetooth- und nRF-Module mit Leiterplatten- oder Keramikantenne auf dem Modul (Bauart allgemein bekannt, nicht je Typ nachgelesen). LoRa-Module wie RFM95,
 *  Ra-02 oder E22 haben nur einen Anschluss für eine äußere Antenne und fehlen hier zu Recht. „U" bei Raytac, SC bei Laird und die geraden NINA-Typen: Antenne außen */
const RADIO = /MDBT(?:42|50)Q(?!-?U)|\bB[MC]83[23]\b|\bBL65[234](?!-?SC)|NINA-?B(?:112|302|306|312|406)|\bE73-?2G4|\bHC-?0[56]\b|\bHM-?1[01]\b|\bJDY-?\d\d|\bRN487[01](?!U)/i
export const isAntenna = (f: Footprint) => { const t = fpName(f) + ' ' + f.value
  if (U_ANT.test(t)) return false
  return isRfLib(f) && /ESP32|ESP-|WROOM|WROVER/i.test(fpId(f)) || f.pads.length >= 14 && !/DEV|KIT|BOARD|BREAKOUT/i.test(t)
    // fremde Bibliotheken: am Modulnamen; Entwicklungsplatinen (DevKit) und Module mit Antennenstecker nicht
    && (/WROOM|WROVER|ESP32-?[CSH]\d[A-Z0-9]*-MINI|ESP32-MINI|\bESP-?(?:12[EFS]?|07)\b/i.test(t) || RADIO.test(t.replace(/_/g, ' '))) }
// Stromkette links → rechts: Eingang, Schutz, Regler, MCU, Peripherie (Kennung des Bausteins vor dem Doppelpunkt)
const RANK: Record<string, number> = { usbc: 0, pwr_in: 0, lipo: 1, revpol: 1, j_bat: 0, bat_guard: 1, bat_rev: 1, bat_fuse: 1, bat_watch: 2, buckboost3v3: 3, buck5v: 2, buck3v3: 3, ldo3v3: 3, vsys_feed: 3, esp32s3: 4, esp32wroom32: 4, esp32c3: 4, esp8266: 4, pico: 4, picow: 4, atmega328: 4, stm32f103: 4, stm32g431: 4, rp2040: 4, esp32c6: 4 }
export const POWER_IN = /^(VBUS|VIN|V_IN|VCC_IN|PWR_IN|\+?VBAT|BAT\+?|VBATT)$/i

const shapeBox = (s: Shape, e: (p: Vec2) => void) => {
  if (s.t === 'line') { e(s.a); e(s.b) } else if (s.t === 'arc') { e(s.a); e(s.m); e(s.b) }
  else if (s.t === 'circle') { e({ x: s.c.x - s.r, y: s.c.y - s.r }); e({ x: s.c.x + s.r, y: s.c.y + s.r }) } else s.pts.forEach(e)
}
function boxOf(fill: (e: (p: Vec2) => void) => void): Box | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  fill(p => { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y })
  return x0 > x1 ? null : [x0, y0, x1, y1]
}
export const fabBox = (f: Footprint) => {
  const b = boxOf(e => { for (const g of f.graphics) if (/\.Fab$/.test(g.layer)) shapeBox(g.shape, e) })
  if (!b || !CARD.test(fpName(f))) return b
  // gezeichnet ist auch die eingesteckte Karte: Der Halter steht mit seinem Hof an der Kante, die Karte ragt darüber hinaus und lässt sich greifen
  const c = boxOf(e => { for (const g of f.graphics) if (/\.CrtYd$/.test(g.layer)) shapeBox(g.shape, e) })
  return c && [Math.max(b[0], c[0]), Math.max(b[1], c[1]), Math.min(b[2], c[2]), Math.min(b[3], c[3])] as Box
}
const CARD = /^microSD_HC_Molex_104031-0811/i
export const isCardHolder = (f: Footprint) => CARD.test(fpName(f))
const padsBox = (f: Footprint) => boxOf(e => { for (const p of f.pads) padOutline(p).forEach(e) })
const sideVal = (b: Box, s: Side) => s === 'left' ? b[0] : s === 'top' ? b[1] : s === 'right' ? b[2] : b[3]

/**
 * Steckseite in Footprint-Koordinaten (unrotiert, y nach unten), geprüft an den KiCad-Footprints der Bibliothek:
 * - TerminalBlock_Phoenix_MKDS*: Drahteinführung unten (+y). Die Fab-/Druck-Linien bei y≈2,6/4,1 zeichnen die
 *   Klemmenöffnung, der Pin-1-Pfeil des Drucks sitzt auf dieser Seite; die Linie bei −2,3 ist die Stufe der Schrauben.
 *   Die Überstand-Regel läge hier falsch (Körper ragt nach −y 5,2 mm, nach +y nur 4,6 mm über die Pads).
 * - USB_C_Receptacle_*: Steckerschacht unten (+y); alle Footprints mit „PCB Edge"-Markierung (Dwgs.User) haben sie
 *   bei +y. Ausgenommen die stehenden Buchsen (GCT USB4115, G-Switch GT-USB-7051, JAE DX07S024WJ): keine Steckseite.
 * - BarrelJack: Gehäuseform je Hersteller – BarrelJack_Horizontal, Kycon KLDX und Switchcraft RAPC10U öffnen nach
 *   links (−x; Querlinie der Frontbuchse bei x=−10,2 bzw. Edge.Cuts bei −18,67), CUI PJ-063AH/PJ-102AH, GCT DCJ200 und
 *   Würth 6941xx301002 nach unten (+y; Gehäuse lang nach +y, Querlinie der Front bei y≈10,2). Übrige: Überstand-Regel.
 * - RF_Module ESP32 mit Leiterplattenantenne: Antenne oben (−y), Fab-Körper reicht dort über die Pads hinaus
 *   (S3-WROOM-1: Antennenfeld y −12,75…−6,75, Sperrzone des Footprints bei y<−6,75).
 * - RF_Module ESP-12E/ESP-12F/ESP-07 (ESP8266): Antenne oben (−y); Fab-Körper y −12…12, Pads erst ab y −3,5.
 * - Module:RaspberryPi_Pico_*: Micro-USB-Buchse oben (−y, über Pin 1/40; Fab-Körper reicht bis y −2,67 bei Pin 1 = 0).
 */
const MATING: { re: RegExp; side: Side | null; /** Bibliothek, für die der Eintrag gilt (Vorgabe bei „top“: RF_Module) */ lib?: RegExp }[] = [
  { re: /^TerminalBlock_Phoenix_MKDS/i, side: 'bottom' },
  { re: /^USB_C_Receptacle_(GCT_USB4115|G-Switch_GT-USB-7051|JAE_DX07S024WJ)/i, side: null },
  { re: /^USB_C_Receptacle_/i, side: 'bottom' },
  { re: /^BarrelJack_(Horizontal|Kycon_KLDX|SwitchcraftConxall_RAPC10U)/i, side: 'left' },
  { re: /^BarrelJack_(CUI_PJ-063AH|CUI_PJ-102AH|GCT_DCJ200|Wuerth_6941xx301002)/i, side: 'bottom' },
  { re: /^ESP32-.*(?<!\dUE?)$/i, side: 'top' },
  { re: /^ESP-(?:12[EFS]?|07S?)$/i, side: 'top' },
  { re: /^RaspberryPi_Pico/i, side: 'top', lib: /^Module:/i },
  { re: CARD, side: 'top', lib: /^Connector_Card:/i } // Kartenöffnung an der Seite der acht Kontakte
]
/** Eintrag der Tabelle (undefined = kein Eintrag, null = ausdrücklich keine Steckseite) */
export function matingSide(f: Footprint): Side | null | undefined {
  const id = fpId(f), name = fpName(f)
  for (const m of MATING) if (m.re.test(name) && (m.lib ? m.lib.test(id) : m.side !== 'top' || /^RF_Module:/i.test(id))) return m.side
  return undefined
}
/** Spiegelt der Footprint (Unterseite)? Aus einem Pad ermittelt: at = f.at + rotate(local mit/ohne Spiegelung, rot). */
function mirrored(f: Footprint): boolean {
  const p = f.pads.find(q => q.local && Math.abs(q.local.x) > 1e-3)
  if (!p) return f.side === 'bottom'
  const a = rotate(p.local, f.rot), b = rotate({ x: -p.local.x, y: p.local.y }, f.rot)
  const da = Math.hypot(f.at.x + a.x - p.at.x, f.at.y + a.y - p.at.y), db = Math.hypot(f.at.x + b.x - p.at.x, f.at.y + b.y - p.at.y)
  return db < da - 1e-6
}
/** Footprint-lokaler Punkt → Platinenkoordinaten */
function toBoard(f: Footprint, p: Vec2, mir = mirrored(f)): Vec2 {
  const r = rotate(mir ? { x: -p.x, y: p.y } : p, f.rot)
  return { x: f.at.x + r.x, y: f.at.y + r.y }
}
const DIR: Record<Side, Vec2> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } }
/** lokale Seite → Seite auf der Platine (Drehung, Spiegelung der Unterseite) */
function boardSide(f: Footprint, s: Side): Side {
  const d0 = DIR[s], mir = mirrored(f), d = rotate(mir ? { x: -d0.x, y: d0.y } : d0, f.rot)
  return Math.abs(d.x) >= Math.abs(d.y) ? (d.x > 0 ? 'right' : 'left') : (d.y > 0 ? 'bottom' : 'top')
}

/**
 * Steckseite: zuerst die Tabelle MATING; ohne Eintrag die Regel „der Körper (Fab-Lage) ragt dort am weitesten über die
 * Pads hinaus". Ohne klaren Überstand (Stiftleiste) keine.
 */
export function mouthOf(f: Footprint): Side | undefined {
  const t = matingSide(f)
  if (t !== undefined) return t === null ? undefined : boardSide(f, t)
  const body = fabBox(f) ?? footprintBox(f), pads = padsBox(f)
  if (!pads) return undefined
  const ext = SIDES.map(s => ({ s, d: s === 'left' || s === 'top' ? sideVal(pads, s) - sideVal(body, s) : sideVal(body, s) - sideVal(pads, s) })).sort((a, b) => b.d - a.d)
  return ext[0].d >= 0.5 && ext[0].d - ext[1].d >= 0.4 ? ext[0].s : undefined
}
/** Platzbedarf auf der Platine: footprintBox, an der Steckseite aber nur bis zum Körper – der Rest (Hof der Buchse,
 *  Sperrfläche der Antenne jenseits des Moduls) liegt außerhalb der Kante. */
function placeBox(f: Footprint, mouth: Side | undefined): Box {
  const b = footprintBox(f).slice() as Box, fb = fabBox(f)
  if (!mouth || !fb) return b
  if (mouth === 'left') b[0] = Math.max(b[0], fb[0]); else if (mouth === 'top') b[1] = Math.max(b[1], fb[1])
  else if (mouth === 'right') b[2] = Math.min(b[2], fb[2]); else b[3] = Math.min(b[3], fb[3])
  return b
}
/** Platzbedarf, mit dem autoPlace rechnet: Kantenteile (Steckverbinder, Funkmodul) ohne den Teil jenseits der Steckseite. */
export function placeBoxOf(f: Footprint): Box {
  return placeBox(f, isAntenna(f) || isConnector(f) ? mouthOf(f) : undefined)
}

/**
 * Sperrfläche unter der Antenne des Raspberry Pi Pico W (Modulende gegenüber der USB-Buchse) in Platinenkoordinaten.
 * Das Vieleck stammt aus dem KiCad-Footprint Module:RaspberryPi_Pico_Common_THT (Zone „Antenna Copper Keep Out") –
 * nicht geschätzt. Der Pico ohne Funk hat keine Antenne (gleicher Footprint, unterschieden am Wert des Bauteils).
 */
const PICO_W_KEEP: [number, number][] = [[6.49, 49.12], [1.79, 45.47], [1.79, 41.13], [15.99, 41.13], [15.99, 45.47], [11.29, 49.12], [11.29, 50.13], [6.49, 50.13]]
export function picoAntennaArea(f: Footprint): Vec2[] | null {
  if (!/^Module:RaspberryPi_Pico/i.test(fpId(f)) || !/pico[ _-]?w\b/i.test(f.value)) return null
  const mir = mirrored(f)
  return PICO_W_KEEP.map(([x, y]) => { const q = toBoard(f, { x, y }, mir); return { x: r3(q.x), y: r3(q.y) } })
}
/**
 * Antennenfeld eines Funkmoduls in Platinenkoordinaten (Viereck), oder null. Lokal: Fab-Körper von der Antennenseite
 * (oben, −y) bis zur Trennlinie Antenne/Abschirmung (waagrechte Fab-Linie über fast die ganze Breite, außerhalb der Pads);
 * fehlt sie, bis 1 mm vor die obersten Pads. Die Pads des Moduls liegen damit nie im Sperrbereich.
 */
export function antennaArea(f: Footprint): Vec2[] | null {
  if (!isAntenna(f)) return null
  if (matingSide(f) !== 'top') {
    // Schräg gedreht: am ungedrehten Modul bestimmen und mitdrehen, sonst wäre das Feld das viel zu große Rechteck um den schrägen Körper
    const skew = Math.abs(f.rot / 90 - Math.round(f.rot / 90)) > 1e-3
    if (skew && f.pads.every(p => p.local) && f.localGraphics?.length) {
      const flat = antennaArea({ ...f, at: { x: 0, y: 0 }, rot: 0, side: 'top', graphics: f.localGraphics, pads: f.pads.map(p => ({ ...p, at: p.local, rot: p.rot - f.rot })) }), mir = mirrored(f)
      return flat && flat.map(p => { const q = toBoard(f, p, mir); return { x: r3(q.x), y: r3(q.y) } })
    }
    // fremde Bauform: von der Antennenseite des Körpers bis 1 mm vor die ersten Pads
    const m = mouthOf(f), b = (fabBox(f) ?? footprintBox(f)).slice() as Box, p = padsBox(f)
    if (!m || !p) return null
    if (m === 'top') b[3] = p[1] - 1; else if (m === 'bottom') b[1] = p[3] + 1; else if (m === 'left') b[2] = p[0] - 1; else b[0] = p[2] + 1
    return b[2] - b[0] > 1 && b[3] - b[1] > 1 ? [{ x: b[0], y: b[1] }, { x: b[2], y: b[1] }, { x: b[2], y: b[3] }, { x: b[0], y: b[3] }].map(q => ({ x: r3(q.x), y: r3(q.y) })) : null
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity
  const lines: [Vec2, Vec2][] = []
  if (f.pads.some(p => !p.local)) return null
  for (const g of f.localGraphics ?? []) {
    if (!/\.Fab$/.test(g.layer)) continue
    shapeBox(g.shape, p => { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y) })
    if (g.shape.t === 'line') lines.push([g.shape.a, g.shape.b])
  }
  let py = Infinity
  for (const p of f.pads) for (const q of padOutline({ ...p, at: p.local, rot: p.rot - f.rot })) py = Math.min(py, q.y)
  if (!(x1 > x0) || !(py > y0 + 1)) return null
  let sep = -Infinity
  for (const [a, b] of lines) {
    if (Math.abs(a.y - b.y) > 1e-3 || Math.abs(a.x - b.x) < 0.9 * (x1 - x0)) continue
    // Liegt die Linie genau auf der Grenze (ESP32-C6-MINI-1), darf die Rundung der Kommazahlen sie nicht verwerfen
    if (a.y > y0 + 0.5 && a.y <= py - 0.3 + 1e-6) sep = Math.max(sep, a.y)
  }
  const yb = sep > -Infinity ? sep : py - 1
  const mir = mirrored(f)
  return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: yb }, { x: x0, y: yb }].map(p => { const q = toBoard(f, p, mir); return { x: r3(q.x), y: r3(q.y) } })
}

// ── Raster: Innengruppen liegen auf 0,05 mm (das erste Bauteil jeder Gruppe dadurch auch). Kantengruppen liegen entlang
//    der Kante auf dem Raster; senkrecht dazu sitzen sie bündig an der Kante (settle und Schritt 3 verschieben sie um
//    den ungerundeten Abstand), denn bündig geht vor Raster. ──
const G = 0.05
const gUp = (v: number) => Math.ceil(v / G - 1e-6) * G, gDown = (v: number) => Math.floor(v / G + 1e-6) * G, gRound = (v: number) => Math.round(v / G) * G
export const r3 = (v: number) => Math.round(v * 1000) / 1000

interface Variant {
  deg: number
  /** Platzbedarf je Bauteil relativ zum Gruppenursprung */
  boxes: Box[]
  u: Box
  pads: { net: number; x: number; y: number }[]
  /** Verschiebung je Bauteil nach dem Drehen um den eigenen Mittelpunkt, ohne Lage der Gruppe */
  moves: Vec2[]
  mouth?: Side
}
interface Group { id: string; refs: string[]; fis: number[]; anchor: number; edge: boolean; antenna: boolean; rank: number; vars: Variant[]; nets: number[]; area: number; /** nur an diese Kante (zusammengefasstes Leistungsteil) */ side?: Side }
interface Pl { g: number; v: number; x: number; y: number; side?: Side }

/** Gruppe starr um ihre Mitte drehen; Pads, Platzbedarf und Steckseite aus der gedrehten Geometrie. */
function makeVariant(board: Board, fis: number[], deg: number, anchor: number, c: Vec2, reserve: Box[] = []): Variant {
  let mb: Board = { ...board, footprints: fis.map(i => board.footprints[i]), models3d: undefined }
  const moves0: Vec2[] = []
  fis.forEach((_, k) => {
    const at0 = mb.footprints[k].at, r = rotate({ x: at0.x - c.x, y: at0.y - c.y }, deg)
    const d = { x: c.x + r.x - at0.x, y: c.y + r.y - at0.y }
    if (deg) mb = rotateFootprint(mb, k, deg)
    mb = moveFootprint(mb, k, d); moves0.push(d)
  })
  const mouth = anchor >= 0 ? mouthOf(mb.footprints[anchor]) : undefined
  // in einem zusammengefassten Teil (reserve) zeigen alle Steckverbinder zur selben Kante: jeder nur bis zum Körper
  const abs = mb.footprints.map((f, k) => placeBox(f, k === anchor || (reserve.length && isConnector(f) && mouthOf(f) === mouth) ? mouth : undefined))
  // frei zu haltende Rechtecke drehen mit, ragen aber nie über die Bauteile hinaus (die Kante bestimmen die Klemmen)
  if (reserve.length) {
    const hull: Box = [Math.min(...abs.map(b => b[0])), Math.min(...abs.map(b => b[1])), Math.max(...abs.map(b => b[2])), Math.max(...abs.map(b => b[3]))]
    for (const r of reserve) {
      const p = rotate({ x: r[0] - c.x, y: r[1] - c.y }, deg), q = rotate({ x: r[2] - c.x, y: r[3] - c.y }, deg)
      const bx: Box = [Math.max(hull[0], c.x + Math.min(p.x, q.x)), Math.max(hull[1], c.y + Math.min(p.y, q.y)), Math.min(hull[2], c.x + Math.max(p.x, q.x)), Math.min(hull[3], c.y + Math.max(p.y, q.y))]
      if (bx[2] > bx[0] && bx[3] > bx[1]) abs.push(bx)
    }
  }
  let ux = Math.min(...abs.map(b => b[0])), uy = Math.min(...abs.map(b => b[1]))
  // Ursprung so wählen, dass das erste Bauteil auf dem Raster landet
  const a0 = mb.footprints[0].at
  ux -= gUp(a0.x - ux) - (a0.x - ux); uy -= gUp(a0.y - uy) - (a0.y - uy)
  const boxes = abs.map(b => [b[0] - ux, b[1] - uy, b[2] - ux, b[3] - uy] as Box)
  const u: Box = [Math.min(...boxes.map(b => b[0])), Math.min(...boxes.map(b => b[1])), Math.max(...boxes.map(b => b[2])), Math.max(...boxes.map(b => b[3]))]
  const pads = mb.footprints.flatMap(f => f.pads.filter(p => p.net > 0 && p.type !== 'np_thru').map(p => ({ net: p.net, x: p.at.x - ux, y: p.at.y - uy })))
  return { deg, boxes, u, pads, moves: moves0.map(m => ({ x: m.x - ux, y: m.y - uy })), mouth }
}

/** Fläche mit sanftem Zug zum Seitenverhältnis: halbe Strafe für die Fläche, die zum gewünschten Format fehlt. */
function areaCost(R: Box, aspect: number) {
  const w = R[2] - R[0], h = R[3] - R[1], a = w * h
  return a + 0.5 * (Math.max(w, h * aspect) * Math.max(h, w / aspect) - a)
}
const M31 = 2147483647
/** Startwert des Zufallsfolgers aus seed: ganzzahlig, in 1 … 2³¹−2; 0/fehlend/nicht endlich = keine Umordnung.
 *  Negative Werte ergeben eine eigene Folge (−3 ≠ 3), große werden modulo 2³¹−1 genommen. */
export function seedOf(seed: number | undefined): number {
  if (seed === undefined || !Number.isFinite(seed)) return 0
  const n = Math.trunc(seed)
  if (!n) return 0
  const m = ((n % M31) + M31) % M31
  return Number((BigInt(m) * 2654435761n) % BigInt(M31)) || 1
}
const W_HPWL = 8      // 1 mm kürzere Netze sind 8 mm² Fläche wert
const K_OUT = 1000    // fit:false: Strafe je mm, um den der Platzbedarf (mit Rand) die vorgegebene Platine überschreitet
const K_BIAS = 1.5    // Zug der Stromkette nach links (je Rangstufe und mm)

export function autoPlace(board: Board, o: PlaceOptions = {}): PlaceResult {
  const gap = o.gap ?? 1.5, margin = o.margin ?? 3, fit = o.fit ?? true
  const bb0 = board.bbox, W0 = bb0.maxX - bb0.minX, H0 = bb0.maxY - bb0.minY
  const aspect = o.aspect ?? (fit ? 1.4 : Math.max(0.2, (bb0.maxX - bb0.minX) / Math.max(1, bb0.maxY - bb0.minY)))
  const byRef = new Map<string, number[]>()
  board.footprints.forEach((f, i) => { if (f.ref) byRef.set(f.ref, [...(byRef.get(f.ref) ?? []), i]) })
  // Flächen-Netze (Masse) verlegt die Fläche – ihr Halbumfang zählt nur wenig
  const plane = new Set((board.pours ?? []).map(p => p.net))
  const wNet = board.nets.map((n, i) => i === 0 ? 0 : plane.has(i) || isGround(n) ? 0.25 : 1)

  // ── Gruppen und ihre Lagen (Drehungen) ──
  const groups: Group[] = []
  // zusammengefasste Gruppen (join): die erste genannte Gruppe gibt Kennung und Platz in der Reihenfolge
  const raw = placeGroups(board), joined = new Map<string, PlaceJoin>(), list: [string, string[]][] = []
  for (const j of o.join ?? []) {
    const ids = j.groups.filter(id => raw.has(id))
    if (ids.length < 2) continue
    joined.set(ids[0], j)
    raw.set(ids[0], ids.flatMap(id => raw.get(id)!))
    for (const id of ids.slice(1)) raw.delete(id)
  }
  for (const e of raw) list.push(e)
  for (const [id, refs] of list) {
    const fis = refs.flatMap(r => byRef.get(r) ?? [])
    if (!fis.length) continue
    const join = joined.get(id)
    const fps = fis.map(i => board.footprints[i])
    let anchor = fps.findIndex(isAntenna)
    const antenna = anchor >= 0
    if (!antenna) anchor = fps.findIndex(isConnector)
    const edge = anchor >= 0
    const bx = fps.map(footprintBox)
    const c = { x: (Math.min(...bx.map(b => b[0])) + Math.max(...bx.map(b => b[2]))) / 2, y: (Math.min(...bx.map(b => b[1])) + Math.max(...bx.map(b => b[3]))) / 2 }
    // innen höchstens 90° (die Anordnung des Bausteins bleibt erkennbar); an der Kante alle vier, damit die Steckseite nach außen zeigt
    const vars = (edge ? [0, 90, 180, 270] : [0, 90]).map(d => makeVariant(board, fis, d, anchor, c, join?.reserve))
    const nets = [...new Set(vars[0].pads.map(p => p.net))]
    const block = id.includes(':') ? id.slice(0, id.indexOf(':')) : ''
    let rank = RANK[block] ?? 5
    if (!(block in RANK) && edge && !antenna && nets.some(n => POWER_IN.test(board.nets[n] ?? ''))) rank = 0
    const u = vars[0].u
    groups.push({ id, refs, fis, anchor, edge, antenna, rank, vars, nets, area: (u[2] - u[0]) * (u[3] - u[1]), ...(join?.side && edge ? { side: join.side } : {}) })
  }
  if (!groups.length) return { board, w: bb0.maxX - bb0.minX, h: bb0.maxY - bb0.minY, groups: [], outside: [] }
  const hasAntenna = groups.some(g => g.antenna)

  // ── Reihenfolge: Antenne (oder die meistverbundene Gruppe) zuerst, dann jeweils die am stärksten angebundene ──
  const netGroups = new Map<number, number[]>()
  groups.forEach((g, gi) => { for (const n of g.nets) if (wNet[n] >= 1) netGroups.set(n, [...(netGroups.get(n) ?? []), gi]) })
  const conn = groups.map(() => new Float64Array(groups.length))
  for (const gs of netGroups.values()) if (gs.length > 1) for (const a of gs) for (const b of gs) if (a !== b) conn[a][b] += 1 / (gs.length - 1)
  const total = conn.map(r => r.reduce((s, v) => s + v, 0))
  const better = (a: number, b: number, ka: number, kb: number) => ka !== kb ? ka > kb : groups[a].rank !== groups[b].rank ? groups[a].rank < groups[b].rank : groups[a].area !== groups[b].area ? groups[a].area > groups[b].area : a < b
  // ohne Funkmodul beginnt die Stromkette am Eingang: Eingangsbuchse zuerst, an die linke Kante
  let first = groups.findIndex(g => g.antenna)
  if (first < 0) first = groups.findIndex(g => g.edge && g.rank === 0)
  if (first < 0) { first = 0; for (let i = 1; i < groups.length; i++) if (better(i, first, total[i], total[first])) first = i }
  const order = [first], used = new Set(order)
  while (order.length < groups.length) {
    let best = -1, bk = -1
    for (let i = 0; i < groups.length; i++) {
      if (used.has(i)) continue
      let k = 0; for (const j of order) k += conn[i][j]
      if (best < 0 || better(i, best, k, bk)) { best = i; bk = k }
    }
    order.push(best); used.add(best)
  }
  const seed = seedOf(o.seed)
  if (seed && order.length > 2) {
    // andere Startreihenfolge: Nachbarn nach einem festen Zufallsfolger tauschen (der erste bleibt)
    let s = seed
    const rnd = () => { s = (s * 16807) % M31; return s / M31 }
    for (let k = 0; k < order.length; k++) {
      const i = Math.min(order.length - 2, Math.max(1, 1 + Math.floor(rnd() * (order.length - 2))))
      ;[order[i], order[i + 1]] = [order[i + 1], order[i]]
    }
  }

  // ── Bewertung eines Stands ──
  const absBoxes = (p: Pl) => groups[p.g].vars[p.v].boxes.map(b => [b[0] + p.x, b[1] + p.y, b[2] + p.x, b[3] + p.y] as Box)
  const absU = (p: Pl): Box => { const u = groups[p.g].vars[p.v].u; return [u[0] + p.x, u[1] + p.y, u[2] + p.x, u[3] + p.y] }
  /** Platinenrechteck: Kantenteile bündig an ihrer Seite, alles andere mit Rand. */
  const rectOf = (pls: Pl[]): Box => {
    const R: Box = [Infinity, Infinity, -Infinity, -Infinity]
    for (const p of pls) {
      const u = absU(p)
      R[0] = Math.min(R[0], p.side === 'left' ? u[0] : u[0] - margin); R[1] = Math.min(R[1], p.side === 'top' ? u[1] : u[1] - margin)
      R[2] = Math.max(R[2], p.side === 'right' ? u[2] : u[2] + margin); R[3] = Math.max(R[3], p.side === 'bottom' ? u[3] : u[3] + margin)
    }
    return R
  }
  /** Kantenteile an die (gewachsene) Kante nachziehen; gibt die verschobenen Indizes zurück. */
  const settle = (pls: Pl[]): { pls: Pl[]; R: Box; moved: number[] } => {
    let R = rectOf(pls)
    const moved: number[] = []
    const out = pls.map((p, i) => {
      if (!p.side) return p
      const u = absU(p), d = sideVal(R, p.side) - sideVal(u, p.side)
      if (Math.abs(d) < 1e-9) return p
      moved.push(i)
      return p.side === 'left' || p.side === 'right' ? { ...p, x: p.x + d } : { ...p, y: p.y + d }
    })
    if (moved.length) R = rectOf(out)
    return { pls: out, R, moved }
  }
  const hit = (a: Box, b: Box) => a[0] < b[2] + gap - 1e-6 && a[2] + gap - 1e-6 > b[0] && a[1] < b[3] + gap - 1e-6 && a[3] + gap - 1e-6 > b[1]
  const clashes = (pls: Pl[], which: number[]) => {
    const boxes = pls.map(absBoxes), us = pls.map(absU)
    for (const i of which) for (let j = 0; j < pls.length; j++) {
      if (j === i || (which.includes(j) && j < i)) continue
      if (!hit(us[i], us[j])) continue
      for (const a of boxes[i]) for (const b of boxes[j]) if (hit(a, b)) return true
    }
    return false
  }
  const nN = board.nets.length
  const nx0 = new Float64Array(nN), ny0 = new Float64Array(nN), nx1 = new Float64Array(nN), ny1 = new Float64Array(nN)
  const hpwl = (pls: Pl[]) => {
    nx0.fill(Infinity); ny0.fill(Infinity); nx1.fill(-Infinity); ny1.fill(-Infinity)
    for (const p of pls) for (const q of groups[p.g].vars[p.v].pads) {
      const x = q.x + p.x, y = q.y + p.y
      if (x < nx0[q.net]) nx0[q.net] = x; if (x > nx1[q.net]) nx1[q.net] = x; if (y < ny0[q.net]) ny0[q.net] = y; if (y > ny1[q.net]) ny1[q.net] = y
    }
    let s = 0
    for (let n = 1; n < nN; n++) if (nx1[n] >= nx0[n]) s += wNet[n] * (nx1[n] - nx0[n] + ny1[n] - ny0[n])
    return s
  }
  const cost = (pls: Pl[], R: Box) => {
    const ref = pls.find(p => p.g === first) ?? pls[0], ru = absU(ref), xr = (ru[0] + ru[2]) / 2
    let bias = 0
    for (const p of pls) { const u = absU(p); bias += K_BIAS * (4 - groups[p.g].rank) * ((u[0] + u[2]) / 2 - xr) }
    // feste Platine: R enthält den Rand (Kantenteile bündig) – was über die Platine hinausgeht, liegt über Kontur − Rand
    const over = fit ? 0 : Math.max(0, R[2] - R[0] - W0) + Math.max(0, R[3] - R[1] - H0)
    return areaCost(R, aspect) + W_HPWL * hpwl(pls) + bias + K_OUT * over
  }
  /** Schwerpunkt der schon gesetzten Pads, die mit der Gruppe verbunden sind (Ziel fürs Anlegen). */
  const target = (pls: Pl[], g: Group): Vec2 | null => {
    let sx = 0, sy = 0, k = 0
    const mine = new Set(g.nets.filter(n => wNet[n] >= 1))
    for (const p of pls) for (const q of groups[p.g].vars[p.v].pads) if (mine.has(q.net)) { sx += q.x + p.x; sy += q.y + p.y; k++ }
    return k ? { x: sx / k, y: sy / k } : null
  }
  const padC = (v: Variant, g: Group) => {
    const ps = v.pads.filter(q => wNet[q.net] >= 1 && g.nets.includes(q.net)), all = ps.length ? ps : v.pads
    return all.length ? { x: all.reduce((s, q) => s + q.x, 0) / all.length, y: all.reduce((s, q) => s + q.y, 0) / all.length } : { x: (v.u[0] + v.u[2]) / 2, y: (v.u[1] + v.u[3]) / 2 }
  }

  /** Beste Lage für Gruppe gi zum Stand pls (ohne gi). */
  const bestFor = (pls: Pl[], gi: number): { pls: Pl[]; c: number } | null => {
    const g = groups[gi]
    const cands: Pl[] = []
    const seen = new Set<string>()
    const push = (p: Pl) => { const k = `${p.v}|${p.side ?? ''}|${p.x.toFixed(3)}|${p.y.toFixed(3)}`; if (!seen.has(k)) { seen.add(k); cands.push(p) } }
    if (!pls.length) {
      let v = 0
      if (g.antenna) v = Math.max(0, g.vars.findIndex(x => x.mouth === 'top'))
      else if (g.edge) { const k = g.vars.findIndex(x => x.mouth === (g.side ?? 'left')); v = k >= 0 ? k : g.vars.findIndex(x => x.u[3] - x.u[1] >= x.u[2] - x.u[0] - 1e-6) }
      push({ g: gi, v: Math.max(0, v), x: 0, y: 0, ...(g.edge ? { side: g.antenna ? 'top' : g.side ?? 'left' } : {}) })
    } else {
      const R = rectOf(pls), boxes = pls.flatMap(absBoxes), tg = target(pls, g)
      if (g.edge) {
        // Kantenteil: Steckseite nach außen, an die heutige Kante, entlang der Kante an Nachbarn oder Ziel ausgerichtet
        const sides: Side[] = g.antenna ? ['top'] : g.side && !(hasAntenna && g.side === 'top') ? [g.side] : hasAntenna ? ['left', 'right', 'bottom'] : SIDES
        for (const s of sides) {
          const withMouth = g.vars.some(v => v.mouth)
          for (let vi = 0; vi < g.vars.length; vi++) {
            const v = g.vars[vi], w = v.u[2] - v.u[0], h = v.u[3] - v.u[1]
            if (withMouth ? v.mouth !== s : (v.deg >= 180 || (s === 'top' || s === 'bottom' ? w < h - 1e-6 : h < w - 1e-6))) continue
            const horiz = s === 'top' || s === 'bottom', u = v.u, pc = padC(v, g)
            const along = horiz
              ? [R[0] + margin - u[0], R[2] - margin - u[2], ...(tg ? [tg.x - pc.x] : []), ...boxes.flatMap(b => [b[2] + gap - u[0], b[0] - gap - u[2]])]
              : [R[1] + margin - u[1], R[3] - margin - u[3], ...(tg ? [tg.y - pc.y] : []), ...boxes.flatMap(b => [b[3] + gap - u[1], b[1] - gap - u[3]])]
            for (const a0 of along) {
              const a = gRound(a0)
              let perp = s === 'left' ? R[0] - u[0] : s === 'top' ? R[1] - u[1] : s === 'right' ? R[2] - u[2] : R[3] - u[3]
              // so weit nach außen rücken, bis nichts mehr im Weg ist (die Kante wächst mit)
              for (let it = 0; it < 30; it++) {
                const x = horiz ? a : perp, y = horiz ? perp : a
                let need: number | null = null
                for (const cb of v.boxes) {
                  const c: Box = [cb[0] + x, cb[1] + y, cb[2] + x, cb[3] + y]
                  for (const b of boxes) if (hit(c, b)) {
                    const n = s === 'left' ? b[0] - gap - cb[2] : s === 'top' ? b[1] - gap - cb[3] : s === 'right' ? b[2] + gap - cb[0] : b[3] + gap - cb[1]
                    need = need === null ? n : s === 'left' || s === 'top' ? Math.min(need, n) : Math.max(need, n)
                  }
                }
                if (need === null) break
                perp = s === 'left' || s === 'top' ? Math.min(perp - G, gDown(need)) : Math.max(perp + G, gUp(need))
              }
              push({ g: gi, v: vi, x: horiz ? a : perp, y: horiz ? perp : a, side: s })
            }
          }
        }
      } else {
        for (let vi = 0; vi < g.vars.length; vi++) {
          const u = g.vars[vi].u
          for (const b of boxes) {
            for (const y of [gRound(b[1] - u[1]), gRound(b[3] - u[3])]) { push({ g: gi, v: vi, x: gUp(b[2] + gap - u[0]), y }); push({ g: gi, v: vi, x: gDown(b[0] - gap - u[2]), y }) }
            for (const x of [gRound(b[0] - u[0]), gRound(b[2] - u[2])]) { push({ g: gi, v: vi, x, y: gUp(b[3] + gap - u[1]) }); push({ g: gi, v: vi, x, y: gDown(b[1] - gap - u[3]) }) }
          }
          if (tg) { const pc = padC(g.vars[vi], g); push({ g: gi, v: vi, x: gRound(tg.x - pc.x), y: gRound(tg.y - pc.y) }) }
        }
      }
    }
    let best: { pls: Pl[]; c: number } | null = null
    for (const cand of cands) {
      const st = settle([...pls, cand])
      if (clashes(st.pls, [st.pls.length - 1, ...st.moved])) continue
      // 90° nur, wenn es wirklich hilft
      let c = cost(st.pls, st.R)
      if (!g.edge && g.vars[cand.v].deg) c += 5 + 0.005 * Math.abs(c)
      if (!best || c < best.c - 1e-9) best = { pls: st.pls, c }
    }
    return best
  }

  // ── 1. Aufbauen ──
  let pls: Pl[] = []
  for (const gi of order) {
    const r = bestFor(pls, gi)
    if (r) pls = r.pls
    else {
      // kein freier Platz gefunden (sollte nicht vorkommen): unter alles legen
      const R = rectOf(pls)
      pls = settle([...pls, { g: gi, v: 0, x: gUp(R[0] + margin - groups[gi].vars[0].u[0]), y: gUp(R[3] + gap - groups[gi].vars[0].u[1]) }]).pls
    }
  }
  // ── 2. Verbessern: einzeln neu setzen, dann Paare tauschen – solange die Gesamtbewertung cost (Fläche + HPWL +
  //    Stromkette, bei fit:false + Überschreitung) sinkt ──
  const totalCost = (p: Pl[]) => { const st = settle(p); return cost(st.pls, st.R) }
  let cur = totalCost(pls)
  for (let pass = 0; pass < 4; pass++) {
    let improved = false
    for (const gi of order) {
      const k = pls.findIndex(p => p.g === gi), rest = pls.filter((_, i) => i !== k)
      const r = bestFor(rest, gi)
      if (!r) continue
      // ohne Strafe für 90° vergleichen: neu gesetzt wird nur, was den Gesamtstand verbessert
      const c = totalCost(r.pls)
      if (c < cur - 1e-3) { pls = r.pls; cur = c; improved = true }
    }
    for (let i = 0; i < pls.length; i++) for (let j = i + 1; j < pls.length; j++) {
      const a = pls[i], b = pls[j]
      if (groups[a.g].edge || groups[b.g].edge) continue
      const ua = absU(a), ub = absU(b), va = groups[a.g].vars[a.v].u, vb = groups[b.g].vars[b.v].u
      const na: Pl = { ...a, x: gRound((ub[0] + ub[2]) / 2 - (va[0] + va[2]) / 2), y: gRound((ub[1] + ub[3]) / 2 - (va[1] + va[3]) / 2) }
      const nb: Pl = { ...b, x: gRound((ua[0] + ua[2]) / 2 - (vb[0] + vb[2]) / 2), y: gRound((ua[1] + ua[3]) / 2 - (vb[1] + vb[3]) / 2) }
      const trial = pls.map((p, k) => k === i ? na : k === j ? nb : p)
      const st = settle(trial)
      if (clashes(st.pls, [i, j, ...st.moved])) continue
      const c = cost(st.pls, st.R)
      if (c < cur - 1e-3) { pls = st.pls; cur = c; improved = true }
    }
    if (!improved) break
  }

  // ── 3. Auf die Platine übertragen ──
  const st = settle(pls)
  pls = st.pls
  const R = st.R
  let tx: number, ty: number, W: number, H: number, ox: number, oy: number
  if (fit) {
    // Kontur ab 0,0; Größe auf 0,5 mm aufgerundet
    ox = 0; oy = 0
    tx = -gDown(R[0]); ty = -gDown(R[1])
    W = Math.ceil((R[2] + tx) * 2 - 1e-6) / 2; H = Math.ceil((R[3] + ty) * 2 - 1e-6) / 2
  } else {
    ox = bb0.minX; oy = bb0.minY; W = bb0.maxX - bb0.minX; H = bb0.maxY - bb0.minY
    tx = gRound(ox + (W - (R[2] - R[0])) / 2 - R[0]); ty = gRound(oy + (H - (R[3] - R[1])) / 2 - R[1])
  }
  // Kantenteile genau an die Kante (Rundung, größere vorgegebene Platine); nur nach außen, sonst entstünden Überlappungen
  const edgeOf: Box = [ox, oy, ox + W, oy + H]
  pls = pls.map(p => {
    const q = { ...p, x: p.x + tx, y: p.y + ty }
    if (!p.side) return q
    const d = sideVal(edgeOf, p.side) - sideVal(absU(q), p.side)
    const outward = p.side === 'left' || p.side === 'top' ? d < 0 : d > 0
    if (!outward || Math.abs(d) < 1e-9) return q
    return p.side === 'left' || p.side === 'right' ? { ...q, x: q.x + d } : { ...q, y: q.y + d }
  })
  // alte Sperrbereiche dieser Funktion (Antennenfeld an der bisherigen Lage) erkennen, bevor die Module wandern
  const oldKeep = [...groups.filter(g => g.antenna).map(g => antennaArea(board.footprints[g.fis[g.anchor]])), ...board.footprints.map(picoAntennaArea)].filter((a): a is Vec2[] => !!a)
  let b = board
  for (const p of pls) {
    const g = groups[p.g], v = g.vars[p.v]
    g.fis.forEach((i, k) => {
      if (v.deg) b = rotateFootprint(b, i, v.deg)
      b = moveFootprint(b, i, { x: r3(v.moves[k].x + p.x), y: r3(v.moves[k].y + p.y) })
    })
  }
  if (fit) b = setBoardRect({ ...b, bbox: { minX: 0, minY: 0, maxX: W, maxY: H } }, W, H)
  // Drehungen auf 0 … 359° bringen (Footprint, Pads, Texte, 3D-Modell)
  const placed = new Set(groups.flatMap(g => g.fis))
  const n360 = (r: number) => { const v = ((r % 360) + 360) % 360; return Math.abs(v - 360) < 1e-9 ? 0 : v }
  const turned = new Set<string>()
  b = {
    ...b, footprints: b.footprints.map((f, i) => {
      if (!placed.has(i)) return f
      if (f.ref) turned.add(f.ref)
      return { ...f, rot: n360(f.rot), pads: f.pads.map(q => ({ ...q, rot: n360(q.rot) })), texts: f.texts.map(t => ({ ...t, rot: n360(t.rot) })) }
    }),
    models3d: b.models3d?.map(m => m.ref && turned.has(m.ref) ? { ...m, rot: n360(m.rot) } : m)
  }
  // Passermarken und Prüfpunkte: an ihrer Ecke halten (gleicher Abstand zur nächsten Ecke; fit:false = unverändert)
  const special = b.footprints.map((f, i) => i).filter(i => !placed.has(i) && (isFiducial(b.footprints[i]) || isTestPoint(b.footprints[i])))
  if (fit) for (const i of special) {
    const a = b.footprints[i].at
    const nx = a.x - bb0.minX <= bb0.maxX - a.x ? a.x - bb0.minX : W - (bb0.maxX - a.x)
    const ny = a.y - bb0.minY <= bb0.maxY - a.y ? a.y - bb0.minY : H - (bb0.maxY - a.y)
    b = moveFootprint(b, i, { x: r3(nx - a.x), y: r3(ny - a.y) })
  }
  // Sperrbereich unter der Antenne auf allen Kupferlagen (keine Fläche, keine Bahnen/Vias – Datenblatt Espressif)
  const same = (a: Vec2[], c: Vec2[]) => a.length === c.length && a.every((p, k) => Math.abs(p.x - c[k].x) < 1e-3 && Math.abs(p.y - c[k].y) < 1e-3)
  const keep = [...groups.filter(g => g.antenna).map(g => antennaArea(b.footprints[g.fis[g.anchor]])), ...b.footprints.map(picoAntennaArea)].filter((a): a is Vec2[] => !!a)
  if (keep.length || oldKeep.length) {
    const rest = (b.pourCutouts ?? []).filter(c => !(c.keepout && c.layer === '*' && !c.sketch && oldKeep.some(k => same(k, c.poly))))
    const cut = [...rest, ...keep.map(poly => ({ layer: '*', poly, keepout: true }))]
    b = { ...b, pourCutouts: cut.length ? cut : undefined }
  }

  // Lage gegen die echte Kontur prüfen (Außenkontur und Ausschnitte, nicht nur das umschließende Rechteck)
  const outside: string[] = [], edge = bareOutline(b)
  for (const p of pls) {
    const g = groups[p.g], v = g.vars[p.v]
    v.boxes.forEach((bx, k) => {
      if (k >= g.fis.length) return   // frei gehaltenes Rechteck eines zusammengefassten Teils, kein Bauteil
      if (!boxInOutline([bx[0] + p.x, bx[1] + p.y, bx[2] + p.x, bx[3] + p.y], edge)) outside.push(board.footprints[g.fis[k]].ref)
    })
  }
  const partBoxes = [...placed].map(i => placeBoxOf(b.footprints[i]))
  const touches = (x: Box, y: Box) => x[0] < y[2] && x[2] > y[0] && x[1] < y[3] && x[3] > y[1]
  b.footprints.forEach((f, i) => {
    if (placed.has(i) || !f.ref) return
    const fb = footprintBox(f)
    if (!boxInOutline(fb, edge) || ((isFiducial(f) || isTestPoint(f)) && partBoxes.some(x => touches(fb, x)))) outside.push(f.ref)
  })
  return {
    board: b, w: W, h: H, outside: [...new Set(outside)],
    groups: pls.map(p => { const g = groups[p.g], u = absU(p); return { id: g.id, refs: g.refs, x: r3(u[0]), y: r3(u[1]), ...(p.side ? { edge: p.side } : {}) } })
  }
}

/** Liegt das Rechteck (0,01 mm Toleranz) ganz in der Platine: Ecken in der Außenkontur, keine Konturkante schneidet es? */
export function boxInOutline(bx: Box, outline: Vec2[][]): boolean {
  const o = outline[0]
  if (!o || o.length < 3) return true
  const x0 = bx[0] + 0.01, y0 = bx[1] + 0.01, x1 = bx[2] - 0.01, y1 = bx[3] - 0.01
  if (x0 >= x1 || y0 >= y1) return pointInPoly((bx[0] + bx[2]) / 2, (bx[1] + bx[3]) / 2, o)
  for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) if (!pointInPoly(x, y, o)) return false
  for (const loop of outline) for (let i = 0; i < loop.length; i++) if (segHitsBox(loop[i], loop[(i + 1) % loop.length], x0, y0, x1, y1)) return false
  // keine Kante schneidet: das Rechteck liegt ganz in oder ganz neben jedem Ausschnitt – ein Punkt entscheidet
  for (const cut of outline.slice(1)) if (cut.length >= 3 && pointInPoly(x0, y0, cut)) return false
  return true
}
/** Schneidet die Strecke a–b das offene Rechteck? (Liang-Barsky) */
function segHitsBox(a: Vec2, b: Vec2, x0: number, y0: number, x1: number, y1: number): boolean {
  let t0 = 0, t1 = 1
  const dx = b.x - a.x, dy = b.y - a.y
  for (const [p, q] of [[-dx, a.x - x0], [dx, x1 - a.x], [-dy, a.y - y0], [dy, y1 - a.y]]) {
    if (p === 0) { if (q <= 0) return false; continue }
    const r = q / p
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r } else { if (r < t0) return false; if (r < t1) t1 = r }
  }
  return t0 < t1
}
