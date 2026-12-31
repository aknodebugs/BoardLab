// Gehäuseerkennung: aus Namen, Referenz und Anordnung der Anschlüsse werden Bauform und Körpermaße.
// Grundlage für 3D-Darstellung, STEP-Export, Gehäusebau und thermisches Modell.
//
// Reihenfolge der Quellen für den Körper: Umriss aus der Datei (geprüft) → Maße im Namen → Normgehäuse → Pads.
// Bauhöhen: Datei → Name → Norm → Schätzung. Woher ein Maß stammt, steht in `from` und `hFrom`.
// Abgeglichen mit den 3D-Modellen der KiCad-Bibliothek (rund 7.400 Bauformen).
import type { Footprint } from './model'
import { emptyBBox, shapeBBox } from './geom'
import { boxAt, boxH, boxOk, boxW, grown, pinLayout, type Box, type PinLayout } from './pkgLayout'
import { chipCode, CHIPS, nameDims, normName, type NameDims } from './pkgNames'
import { guessedModel, heightUnsaid, measuredBelow, measuredBody } from './modelBody'

export type PkgKind =
  | 'chipR' | 'chipC' | 'chipL' | 'chipLED' | 'chipF' | 'diode' | 'tantal'
  | 'gullwing' | 'qfn' | 'bga' | 'dpak' | 'to220'
  | 'elecSMD' | 'elecTHT' | 'crystalSMD' | 'crystalTHT'
  | 'header' | 'socket' | 'usb' | 'connector' | 'terminal' | 'module'
  | 'switch' | 'axial' | 'radial' | 'tht' | 'none' | 'generic'
  | 'ledTHT' | 'to92' | 'fuseTHT' | 'xt'
  | 'led5050' | 'battery' | 'buzzer' | 'pot' | 'jack' | 'rj45' | 'sdcard' | 'relay'
  /** mechanisches Teil ohne elektrische Funktion: Abstandsbolzen, Schraube, Schirmblech, Kühlkörper, Prüföse */
  | 'mech'

/** Aussehen innerhalb einer Bauform (nur für die Darstellung) */
export type PkgStyle =
  | 'melf' | 'array' | 'power' | 'drum' | 'plcc' | 'dome' | 'side'
  | 'film' | 'disc' | 'toroid' | 'choke' | 'box' | 'can'
  | 'cement' | 'glass'
  | 'to220' | 'to247' | 'to126' | 'to251' | 'to264' | 'full'
  | 'dip' | 'sip' | 'dipSocket' | 'bridge' | 'psu' | 'transformer' | 'display' | 'seg7' | 'opto' | 'metal'
  | 'tab' | 'jlead' | 'lga'
  | 'jst' | 'fpc' | 'hdmi' | 'dsub' | 'rj' | 'audio' | 'sma' | 'ufl' | 'bnc' | 'b2b' | 'card' | 'sata' | 'din' | 'iec' | 'pogo' | 'blade'
  | 'shroud' | 'screw' | 'spring' | 'plug'
  | 'tact' | 'slide' | 'dipSwitch' | 'key' | 'toggle' | 'rotary'
  | 'trim' | 'knob' | 'fader' | 'encoder'
  | 'hc49' | 'cylinder' | 'ceramic' | 'osc'
  | 'holder' | 'clip' | 'coin' | 'cell' | 'castellated' | 'antenna'
  | 'standoff' | 'shield' | 'heatsink' | 'loop'
  /** Schraubanschluss aus gebogenem Blech oder Vollmetall, eingelötet (Bolzenklemme für hohe Ströme) */
  | 'bolt'

/** Herkunft eines Maßes: am geladenen 3D-Modell gemessen, Datei (Umriss, Höhe, 3D-Körper), Name der Bauform, Normgehäuse/Baureihe, Schätzung */
export type PkgFrom = 'model' | 'file' | 'name' | 'std' | 'est'
export const PKG_FROM: Record<PkgFrom, string> = { model: 'aus 3D-Modell', file: 'aus der Datei', name: 'aus dem Namen der Bauform', std: 'Normmaß', est: 'geschätzt' }

export interface PkgInfo {
  kind: PkgKind
  /** Körper in Footprint-Koordinaten (unrotiert): Mitte + Länge (x) × Breite (y). */
  cx: number; cy: number; l: number; w: number
  h: number          // Höhe über der Platine in mm
  theta: number      // Wärmewiderstand Hotspot/Sperrschicht → Platine in K/W (Schätzwert)
  label: string
  pitch?: number
  style?: PkgStyle
  /** liegend bzw. rechtwinklig montiert */
  flat?: boolean
  /** offene Seite (Steckrichtung) in Footprint-Koordinaten: Grad, 0 = +x, 90 = −y (oben im Bild); fehlt bei Steckern nach oben */
  open?: number
  from?: PkgFrom
  hFrom?: PkgFrom
}

// ---------- Normgehäuse mit zwei Reihen ----------

interface Row2 { name: string; pitch: number; span: number; body: number; h: number; len: Record<number, number>; add?: number }
/** Körperbreite quer zu den Beinen, Spanne über die Beine, größte Höhe, Länge je Polzahl (JEDEC MS-012/013, MO-137/150/153/178/187/203 u. a.). */
const ROWS2: Row2[] = [
  { name: 'SOT-23', pitch: 0.95, span: 2.4, body: 1.3, h: 1.12, len: { 3: 2.9 } },
  { name: 'SOT-23', pitch: 0.95, span: 2.8, body: 1.6, h: 1.45, len: { 3: 2.9, 5: 2.9, 6: 2.9 } },
  { name: 'SOT-23-8', pitch: 0.65, span: 2.8, body: 1.6, h: 1.45, len: { 8: 2.9 } },
  { name: 'SC-70', pitch: 0.65, span: 2.1, body: 1.25, h: 1.1, len: { 3: 2.0, 4: 2.0, 5: 2.0, 6: 2.0 } },
  { name: 'SOT-523', pitch: 0.5, span: 1.6, body: 0.8, h: 0.9, len: { 3: 1.6 } },
  { name: 'SOT-563', pitch: 0.5, span: 1.6, body: 1.2, h: 0.6, len: { 5: 1.6, 6: 1.6, 8: 2.1 } },
  { name: 'SC-70', pitch: 0.5, span: 2.1, body: 1.25, h: 1.1, len: { 8: 2.0 } },
  { name: 'SOT-723', pitch: 0.4, span: 1.2, body: 0.8, h: 0.5, len: { 3: 1.2 } },
  { name: 'SOT-963', pitch: 0.35, span: 1.0, body: 0.8, h: 0.5, len: { 6: 1.0 } },
  { name: 'SOIC', pitch: 1.27, span: 6.0, body: 3.9, h: 1.75, len: { 8: 4.9, 14: 8.65, 16: 9.9 } },
  { name: 'SOP', pitch: 1.27, span: 6.4, body: 4.4, h: 2.0, len: { 4: 2.6, 8: 5.0, 14: 10.0, 16: 10.0 } },
  { name: 'SOP', pitch: 1.27, span: 7.9, body: 5.3, h: 2.1, len: { 8: 5.3, 14: 10.2, 16: 10.2, 20: 12.6, 24: 15.0 } },
  { name: 'SOIC', pitch: 1.27, span: 10.3, body: 7.5, h: 2.65, len: { 8: 5.9, 14: 9.0, 16: 10.3, 18: 11.55, 20: 12.8, 24: 15.4, 28: 17.9 } },
  { name: 'SOP', pitch: 1.27, span: 11.8, body: 8.4, h: 2.8, len: { 28: 18.2 } },
  { name: 'SOP', pitch: 1.27, span: 14.1, body: 11.3, h: 3.0, len: { 32: 20.5, 44: 28.2 } },
  { name: 'MSOP', pitch: 0.65, span: 4.9, body: 3.0, h: 1.1, len: { 8: 3.0 } },
  { name: 'MSOP', pitch: 0.5, span: 4.9, body: 3.0, h: 1.1, len: { 10: 3.0, 12: 4.0, 16: 4.0 } },
  { name: 'TSSOP', pitch: 0.65, span: 6.4, body: 4.4, h: 1.2, len: { 8: 3.0, 14: 5.0, 16: 5.0, 20: 6.5, 24: 7.8, 28: 9.7, 30: 11.0 } },
  { name: 'TSSOP', pitch: 0.5, span: 6.4, body: 4.4, h: 1.2, len: { 20: 5.0, 24: 6.5, 28: 7.8, 30: 7.8, 38: 9.7, 44: 11.0, 50: 12.5 } },
  { name: 'TSSOP', pitch: 0.5, span: 8.1, body: 6.1, h: 1.2, len: { 48: 12.5, 56: 14.0, 64: 17.0 } },
  { name: 'SSOP', pitch: 0.65, span: 7.8, body: 5.3, h: 2.0, len: { 8: 3.0, 14: 6.2, 16: 6.2, 18: 7.2, 20: 7.2, 24: 8.2, 28: 10.2, 30: 10.2 } },
  { name: 'QSOP', pitch: 0.635, span: 6.0, body: 3.9, h: 1.75, len: { 16: 4.9, 20: 8.65, 24: 8.65, 28: 9.9 } },
  { name: 'SSOP', pitch: 0.635, span: 10.3, body: 7.5, h: 2.7, len: { 28: 10.3, 48: 15.9, 56: 18.4 } },
  { name: 'VSSOP', pitch: 0.5, span: 3.1, body: 2.3, h: 0.9, len: { 8: 2.0 } },
  { name: 'SMDIP', pitch: 2.54, span: 9.4, body: 6.4, h: 3.7, len: { 4: 4.6, 6: 7.2, 8: 9.7, 14: 19.0, 16: 19.6 } },
  { name: 'SOP', pitch: 2.54, span: 7.0, body: 4.4, h: 2.1, len: { 4: 4.1, 6: 7.3 }, add: 2 }
]
/** Vierseitige Gehäuse: übliche Kantenlängen des Körpers */
const QFP_BODY = [4, 5, 6, 7, 10, 12, 14, 16, 18, 20, 24, 28, 32, 40]

/** Dioden- und Zweipol-Gehäuse: Körper längs der Pads × quer, Höhe */
const DIODES: [RegExp, number, number, number, string, PkgStyle?][] = [
  [/DO-?214-?AB|(?:^|[^A-Z])SMC(?![A-Z0-9])/, 6.9, 5.9, 2.4, 'SMC'],
  [/DO-?214-?AA|(?:^|[^A-Z])SMB(?![A-Z0-9])|DO-?214(?!-?A)/, 4.4, 3.6, 2.4, 'SMB'],
  [/SMAF|DO-?221-?AC|SMA-?F(?![A-Z])|SMA-?FL|SMBF|DO-?221-?AA/, 4.3, 2.6, 1.1, 'SMAF'],
  [/DO-?214-?AC|(?:^|[^A-Z])SMAJ?(?![A-Z0-9])/, 4.3, 2.6, 2.4, 'SMA'],
  [/DO-?219-?AB|(?:^|[^A-Z])SMF(?![A-Z0-9])/, 2.8, 1.8, 1.0, 'SMF'],
  [/DO-?220-?AA|(?:^|[^A-Z])SMP(?![A-Z0-9])/, 3.6, 2.1, 1.15, 'SMP'],
  [/POWERDI-?123|SOD-?123(?:FL|F|W|H)|CFP3/, 2.7, 1.7, 1.05, 'SOD-123F'],
  [/SOD-?123/, 2.7, 1.6, 1.25, 'SOD-123'],
  [/SOD-?128|CFP5/, 3.8, 2.5, 1.0, 'SOD-128'],
  [/SOD-?323(?:FL|F|HE)|SC-?90/, 1.7, 1.25, 0.8, 'SOD-323F'],
  [/SOD-?323|SC-?76|(?:^|[^A-Z])USC(?![A-Z])/, 1.7, 1.25, 1.1, 'SOD-323'],
  [/SOD-?523|SC-?79|(?:^|[^A-Z])ESC(?![A-Z])/, 1.2, 0.8, 0.7, 'SOD-523'],
  [/SOD-?923/, 0.8, 0.6, 0.4, 'SOD-923'],
  [/SOD-?882|DFN-?1006|X1-?DFN/, 1.0, 0.6, 0.5, 'SOD-882'],
  [/SOD-?962|DFN-?0603|SG-?WLL/, 0.6, 0.3, 0.3, 'SOD-962'],
  [/DFN-?1610/, 1.6, 1.0, 0.55, 'DFN1610'],
  [/POWERMITE|DO-?216/, 1.9, 1.9, 1.1, 'Powermite'],
  [/MICRO-?MELF|MMU-?0102|(?:^|_)MMU/, 2.2, 1.1, 1.15, 'MicroMELF', 'melf'],
  [/MINI-?MELF|SOD-?80|LL-?34|MMA-?0204|DO-?213-?AA/, 3.6, 1.45, 1.5, 'MiniMELF', 'melf'],
  [/MELF|LL-?41|SM-?1(?![0-9])|MMB-?0207|DO-?213-?AB/, 5.0, 2.5, 2.6, 'MELF', 'melf']
]
/** Tantal/Polymer: Bauform nach EIA 535BAAC – Länge, Breite, größte Höhe */
const TANTAL: [RegExp, number, number, number, string][] = [
  [/7361|7360|CASE[-_ ]?E(?![A-Z])/, 7.3, 6.1, 4.1, 'E'], [/7343|CASE[-_ ]?D(?![A-Z])|TANT_D|SM[CB]_D(?![A-Z0-9])/, 7.3, 4.3, 3.1, 'D'],
  [/6032|CASE[-_ ]?C(?![A-Z])|TANT_C|SM[CB]_C(?![A-Z0-9])/, 6.0, 3.2, 2.8, 'C'],
  [/3528|CASE[-_ ]?B(?![A-Z])|TANT_B|SM[CB]_B(?![A-Z0-9])|EIA[-_]B/, 3.5, 2.8, 2.1, 'B'], [/3216|CASE[-_ ]?A(?![A-Z])|TANT_A|SM[CB]_A(?![A-Z0-9])/, 3.2, 1.6, 1.8, 'A'],
  [/2012/, 2.05, 1.3, 1.2, 'R'], [/1608/, 1.6, 0.85, 0.85, 'J']
]
/** SMD-Elko: übliche Höhe je Becherdurchmesser */
const ELEC_SMD_H: [number, number][] = [[3.2, 5.4], [4.2, 5.4], [5.2, 5.4], [6.6, 5.8], [8.3, 10.2], [10.5, 10.2], [12.8, 13.5], [16.5, 16.5], [99, 17.5]]
/** Radial-Elko: übliche Höhe der kleinsten gängigen Bauhöhe je Durchmesser */
const ELEC_THT_H: [number, number][] = [[4.2, 7], [5.2, 11], [6.5, 11.2], [8.3, 11.5], [10.3, 16], [13.2, 20], [16.3, 25], [18.3, 35.5], [22.5, 30], [25.5, 35], [30.5, 40], [99, 45]]
const byLimit = (t: [number, number][], v: number) => (t.find(e => v <= e[0]) ?? t[t.length - 1])[1]

const COIN = /(?:^|[^A-Z0-9])(?:CR|LIR|BR|ML|MS|VL)[-_ ]?(?:412|414|421|518|614|621|626|920|927|1025|1212|1216|1220|1225|1616|1620|1632|2012|2016|2025|2032|2045|2320|2325|2330|2354|2412|2430|2450|2477|3032)(?![0-9])/
const LEADLESS = /QFN|QFPN|DFN|LGA|LCSP|(?:^|[^A-Z])[UVWXH]{0,2}\d?SON(?![A-Z])|MLF|MLP|LFCSP|MICROPAK|POWERPAK|PQFN|LFPAK|TDSON|TSDSON|TOLL|HSOF|SUPERSO-?8|POWERDI|DIRECTFET|TO-?277|ECH8|X2QFN|QFND|SOT-?(?:833|88[134679]|89[1-9](?=\D|$)|902|996|10\d\d|111\d|12\d\d|13\d\d|14\d\d)(?![0-9])/

interface Ctx {
  f: Footprint
  /** „BIBLIOTHEK:NAME" in Großschreibung */
  full: string
  lib: string
  name: string
  value: string
  ref: string
  lay: PinLayout
  /** geprüfter Umriss aus der Datei */
  file?: Box
  /** Umriss aus Bestückungsdruck bzw. Courtyard (großzügiger als der Körper) */
  hint?: Box
  dim: NameDims
}

function layerBox(f: Footprint, suffix: string): Box {
  const bb = emptyBBox(), all = f.localGraphics.filter(g => g.layer.endsWith(suffix)).map(g => g.shape)
  // Pin-1-Punkte liegen oft neben dem Körper und gehören nicht zum Umriss
  const body = all.filter(s => !(s.t === 'circle' && s.r + s.w / 2 <= 0.5))
  for (const s of body.length ? body : all) shapeBBox(s, bb)
  return bb
}

/**
 * Zwei Rechtecke ineinander auf derselben Lage: Bauform-Generatoren nach IPC zeichnen außen den Platzbedarf und innen den Körper.
 * Sicher ist das nur bei zwei SMD-Pads, die das äußere umschließt und die aus dem inneren herausragen – bei einem Sockel oder
 * Wannenstecker ist das äußere Rechteck der Körper und das innere seine Öffnung.
 */
function innerBox(f: Footprint, suffix: string, o: Box, lay: PinLayout): Box | undefined {
  const lines = f.localGraphics.flatMap(g => g.layer.endsWith(suffix) && g.shape.t === 'line' ? [g.shape] : []), p = lay.outer, eq = (a: number, b: number) => Math.abs(a - b) < 0.03
  if (lines.length < 8 || lay.form !== 'two' || lay.smd !== 2 || p.minX - o.minX < 0.05 || o.maxX - p.maxX < 0.05 || p.minY - o.minY < 0.05 || o.maxY - p.maxY < 0.05) return undefined
  const onX = (x: number) => lines.filter(l => eq(l.a.x, x) && eq(l.b.x, x)), onY = (y: number) => lines.filter(l => eq(l.a.y, y) && eq(l.b.y, y))
  const closed = (b: Box) => [onX(b.minX), onX(b.maxX)].every(s => s.reduce((n, l) => n + Math.abs(l.a.y - l.b.y), 0) > boxH(b) * 0.5) && [onY(b.minY), onY(b.maxY)].every(s => s.reduce((n, l) => n + Math.abs(l.a.x - l.b.x), 0) > boxW(b) * 0.5)
  const rim = new Set([...onX(o.minX), ...onX(o.maxX), ...onY(o.minY), ...onY(o.maxY)]), b = emptyBBox()
  for (const l of lines) if (!rim.has(l)) for (const q of [l.a, l.b]) { b.minX = Math.min(b.minX, q.x); b.maxX = Math.max(b.maxX, q.x); b.minY = Math.min(b.minY, q.y); b.maxY = Math.max(b.maxY, q.y) }
  const out = p.minX < b.minX - 0.05 && p.maxX > b.maxX + 0.05 || p.minY < b.minY - 0.05 && p.maxY > b.maxY + 0.05
  return out && closed(o) && closed(b) && plausible(b, lay) ? b : undefined
}

/**
 * Umriss um beide Pads eines Chip-Bauteils herum: Das ist der Druck oder der Platzbedarf. Die Lötflächen stehen immer über den
 * Körper hinaus – nennt der Name die Baugröße („0603") und passt sie zu den Pads, zählt sie.
 */
function aroundChip(o: Box, name: string, lay: PinLayout): boolean {
  const code = lay.form === 'two' && lay.smd === 2 && lay.inner ? chipCode(name) : undefined, p = lay.outer
  if (!code || p.minX - o.minX < 0.05 || o.maxX - p.maxX < 0.05 || p.minY - o.minY < 0.05 || o.maxY - p.maxY < 0.05) return false
  const [l, w] = CHIPS[code], along = lay.axis === 'x' ? [boxW(o), boxW(p), boxW(lay.inner!)] : [boxH(o), boxH(p), boxH(lay.inner!)], across = lay.axis === 'x' ? boxH(o) : boxW(o)
  return l > along[2] + 0.05 && l < along[1] + 0.1 && along[1] < l * 1.3 + 1.5 && along[0] > l * 1.25 && across > w * 1.25
}

/** Taugt der Umriss als Körper? Pin-1-Punkte, Hilfslinien und leere Lagen fallen durch. */
function plausible(b: Box, lay: PinLayout): boolean {
  if (!boxOk(b)) return false
  const l = boxW(b), w = boxH(b)
  if (l < 0.15 || w < 0.1) return false
  if (!lay.pins.length) return true
  const pl = Math.max(boxW(lay.outer), 0.1), pw = Math.max(boxH(lay.outer), 0.1)
  if (l < pl * 0.3 && w < pw * 0.3) return false
  if (l * w < pl * pw * 0.05) return false
  // bedrahtete Teile sind nie dünner als 1 mm: Dann ist es ein Schaltzeichen oder es sind die Pins selbst (EAGLE, Lage tDocu)
  if (lay.thru >= 2 && !lay.smd && Math.min(l, w) < 1) return false
  // ein Strich über den Pins (nur die Beinchen gezeichnet) ist kein Körper
  if (lay.pins.length > 2 && Math.min(l, w) < 1 && (l < pl * 0.2 || w < pw * 0.2)) return false
  if (lay.form === 'two') {
    // Zweipoler: der Körper überbrückt die Lücke zwischen den Pads
    const [long, gap, across, width] = lay.axis === 'x' ? [l, boxW(lay.inner!), w, pw] : [w, boxH(lay.inner!), l, pl]
    if (lay.smd === 2 && (long < gap * 0.9 || across < width * 0.25)) return false
  }
  // Mitte darf nicht weit außerhalb liegen (liegende Teile ragen über die Pads hinaus, aber nicht weg davon)
  const g = grown(lay.outer, 0.5)
  return b.minX < g.maxX && b.maxX > g.minX && b.minY < g.maxY && b.maxY > g.minY
}

export function classify(f: Footprint): PkgInfo {
  const colon = f.lib.indexOf(':')
  const lib = normName(colon >= 0 ? f.lib.slice(0, colon) : ''), name = normName(f.lib.slice(colon + 1))
  const lay = pinLayout(f)
  const c: Ctx = {
    f, lib, name, full: lib + ':' + name, value: normName(f.value), ref: (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase(), lay, dim: nameDims(name)
  }
  if (c.dim.h === undefined) {
    // EasyEDA nennt die Höhe oft nur im Namen des 3D-Modells („CAP-TH_D12.5-H20.0-P5.00")
    const t = f.props['3D Model Title']
    if (t) { const d = nameDims(t); if (d.h && (d.d || d.l)) { c.dim.h = d.h; c.dim.d ??= d.d } }
  }
  const fab = layerBox(f, '.Fab'), mech = layerBox(f, '.Mech')
  if (plausible(fab, lay)) c.file = innerBox(f, '.Fab', fab, lay) ?? fab
  else if (plausible(mech, lay)) c.file = innerBox(f, '.Mech', mech, lay) ?? mech
  if (c.file && aroundChip(c.file, name, lay)) c.file = undefined
  const silk = layerBox(f, '.SilkS'), crt = layerBox(f, '.CrtYd')
  if (plausible(silk, lay)) c.hint = silk
  else if (boxOk(crt) && plausible(grown(crt, -0.25), lay)) c.hint = grown(crt, -0.25)
  const r = boltTerminal(c, recognise(c))
  return r.kind === 'none' ? r : fromModel(f, withHeight(c, r))
}

/**
 * Eingelöteter Schraubanschluss („PCB Welding Terminal"): Die Bauform nennt nur Maße und Beine. Ohne Angabe der Bibliothek zählt, dass ein
 * bedrahtetes Teil mit drei und mehr großen Beinen, die alle am selben Netz liegen, nichts anderes sein kann als ein Stück Metall. Die
 * Art (Stecker oder unbekannt) bleibt, es ändert sich nur das Aussehen.
 */
function boltTerminal(c: Ctx, r: PkgInfo): PkgInfo {
  if (r.kind !== 'tht' && r.kind !== 'connector' && r.kind !== 'generic' || r.style && r.style !== 'box' || r.flat || c.lay.smd || !c.lay.pins.length) return r
  const pins = c.lay.pins.map(p => p.p), told = /WELD(?:ING)? TERMINAL|SOLDER(?:ING)? TERMINAL|SCREW LUG|THREADED TERMINAL/.test(normName(`${c.f.props.Description ?? ''} ${c.f.descr ?? ''}`).replace(/[-_]/g, ' '))
  const one = pins.length >= 3 && pins[0].net > 0 && pins.every(p => p.net === pins[0].net) && pins.every(p => (p.drill?.w ?? p.drill?.d ?? 0) >= 1.4 || (p.drill?.d ?? 0) >= 1.4) && /^(?:J|X|P|CN|TB|KL|K)[A-Z]{0,2}$/.test(c.ref)
  return told || one ? { ...r, style: 'bolt', label: 'Schraubanschluss', h: Math.min(12, Math.max(4, Math.min(r.l, r.w) * 0.85)), hFrom: 'est' } : r
}

/**
 * Am echten 3D-Modell gemessen geht vor. Ausgenommen: Bei Beinen, die seitlich überstehen, misst die Hülle mehr als den
 * Körper – dann zählt nur die Höhe. Und ein nur über die Pads gefundenes Modell widerlegt keine Angabe aus der Datei.
 */
function fromModel(f: Footprint, r: PkgInfo): PkgInfo {
  const b = measuredBody(f)
  if (!b || measuredBelow(b)) return r
  // stehender Elko mit Einheitsmodell: Angabe aus Datei oder Name, sonst die übliche Bauhöhe – nie weniger, als das Modell zeigt
  const unsaid = r.kind === 'elecTHT' && !r.flat && heightUnsaid(f)
  const guess = guessedModel(f), out = (guess || unsaid) && (r.hFrom === 'file' || r.hFrom === 'name') || unsaid && r.h > b.z1 ? { ...r } : { ...r, h: round(b.z1), hFrom: 'model' as const }
  if (r.kind === 'gullwing' || r.kind === 'axial' || r.style === 'dip' || guess && r.from === 'file') return out
  return { ...out, cx: round((b.minX + b.maxX) / 2), cy: round((b.minY + b.maxY) / 2), l: round(b.maxX - b.minX), w: round(b.maxY - b.minY), from: 'model' }
}

/** Bauhöhen von Baureihen, die keine Formel aus der Grundfläche trifft: gemessen an den STEP-Modellen der KiCad-Bibliothek, samt Standfläche */
const SERIES_H: [RegExp, number][] = [
  [/(?:^|[:_-])IRM-0[23].*SMD/, 16.1], [/(?:^|[:_-])IRM-0[23]/, 15.1], [/(?:^|[:_-])IRM-20/, 24.1], [/(?:^|[:_-])IRM-60/, 29.6],
  [/HLK-10M/, 22.1], [/HLK-2M/, 19.1], [/HLK-5M/, 18.1], [/HLK-[23]0M/, 23.9], [/HLK-PM/, 15.1],
  [/(?:^|[:_-])R-78HB[\d.-]*L/, 8.6], [/(?:^|[:_-])R-78H?B/, 17.6], [/(?:^|[:_-])R-78[ES]/, 10.5],
  [/(?:^|[:_-])DHT-?11(?!\d)/, 15.5], [/(?:^|[:_-])LTSR/, 24], [/LA25-NP/, 16.3], [/LA25-P/, 27.2], [/LEM_HO8-NP/, 12]
]
/** Höhe aus der Datei oder aus dem Namen hat Vorrang vor Norm und Schätzung. */
function withHeight(c: Ctx, r: PkgInfo): PkgInfo {
  const out = { ...r, l: round(r.l), w: round(r.w), h: round(r.h), theta: Math.round(r.theta) }
  const own = c.f.height
  // Buchsen- und Stiftleisten, USB: „H7.45" im Namen ist dort ein Einbaumaß, und Quelldaten nennen oft die Pinlänge
  const loose = r.kind === 'header' || r.kind === 'socket' || r.kind === 'usb' || r.kind === 'xt' || r.kind === 'mech' || r.style === 'b2b'
  if (own && own > 0.1 && own < 90 && (!loose || own > r.h * 0.6 && own < r.h * 1.8)) return { ...out, h: round(own), hFrom: 'file' }
  // „TO-220AB-3_L10.4-W4.6-H9.2" misst den Kunststoff, nicht die Höhe des stehenden Teils
  const upright = r.kind === 'to220' && !r.flat && (c.dim.h ?? 0) < r.h * 0.8
  if (c.dim.h && c.dim.h > 0.1 && c.dim.h < 90 && !loose && !upright) return { ...out, h: round(c.dim.h), hFrom: 'name' }
  // Feld „Height" vieler Bibliotheken: ersetzt nur eine Schätzung und nur in ihrer Größenordnung (es gibt dort grobe Tippfehler)
  const told = r.hFrom === 'est' ? toldHeight(c.f) : 0
  if (told > r.h * 0.55 && told < r.h * 1.8) return { ...out, h: round(told), hFrom: 'file' }
  // Stromwandler sehen mit ihren zwei Pinreihen wie ein DIP aus, sind aber viel höher
  const lem = c.full.includes('LEM_') && r.style === 'dip', series = r.hFrom === 'est' || lem ? SERIES_H.find(([re]) => re.test(c.full))?.[1] : undefined
  return series ? { ...out, h: series, hFrom: 'std' } : lem ? { ...out, hFrom: 'est' } : out
}
function toldHeight(f: Footprint): number {
  for (const [k, v] of Object.entries(f.props)) if (/^(?:component)?[ _]?height$/i.test(k)) { const m = /^\s*(\d+(?:[.,]\d+)?)\s*(mm|in|inch|mil)?\s*$/i.exec(v); if (m) return parseFloat(m[1].replace(',', '.')) * (/^in/i.test(m[2] ?? '') ? 25.4 : /^mil/i.test(m[2] ?? '') ? 0.0254 : 1) }
  return 0
}
const round = (v: number) => Math.round(v * 1000) / 1000

function recognise(c: Ctx): PkgInfo {
  const { f, full, name, lib, value, ref, lay, dim } = c
  const has = (re: RegExp) => re.test(full)
  const n = lay.pins.length
  const cx = n ? (lay.mid.minX + lay.mid.maxX) / 2 : 0, cy = n ? (lay.mid.minY + lay.mid.maxY) / 2 : 0
  const area = (b: Box) => Math.max(0.2, boxW(b) * boxH(b))
  const long = (b: Box) => Math.max(boxW(b), boxH(b)), short = (b: Box) => Math.min(boxW(b), boxH(b))

  /** Umriss: Datei, sonst Druck/Courtyard, sonst Pads (mit Zugabe) */
  const outline = (pad = 0.5): Box => c.file ?? c.hint ?? (n ? grown(lay.outer, pad) : boxAt(0, 0, 1, 1))
  /** bedrahteter Zweipoler (Scheibe, Folie, Becher): Datei, sonst Maße im Namen, sonst Druck oder Pads */
  const outlineTH = (pad: number): Box => c.file ?? (n !== 2 || dim.leads ? outline(pad)
    : dim.l && dim.w ? along(dim.l, dim.w) : dim.d && dim.w ? along(dim.d, dim.w) : dim.d ? boxAt(cx, cy, dim.d, dim.d) : outline(pad))
  const src = (): PkgFrom => c.file ? 'file' : 'est'
  const mk = (kind: PkgKind, b: Box, h: number, theta: number, label: string, extra: Partial<PkgInfo> = {}): PkgInfo => ({
    kind, cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2, l: boxW(b), w: boxH(b), h, theta, label, from: src(), hFrom: 'est', ...extra
  })
  /** Körper mit Maßen „längs × quer" an der Achse der Anschlüsse ausrichten */
  const along = (l: number, w: number, at?: Box): Box => {
    const x = at ? (at.minX + at.maxX) / 2 : cx, y = at ? (at.minY + at.maxY) / 2 : cy
    return lay.axis === 'x' ? boxAt(x, y, l, w) : boxAt(x, y, w, l)
  }
  const standing = has(/VERTICAL|STRAIGHT|UPRIGHT|STEHEND/) && !has(/VERTICALRIGHTANGLE/)
  const lying = has(/HORIZONTAL|RIGHT-?_?ANGLE|ANGLED|LYING|LAYDOWN|LAY-?DOWN|LIEGEND|(?:^|[-_ ])(?:RA|90D|R\/A|WI)(?=$|[-_ ])/) && !standing
  const isDio = /^DIODE/.test(lib) || has(/(?:^|[:_-])(?:D_|D(?:0402|0603|0805|1206|1210|2010|2512)(?![0-9])|DIO|DIOM|DIOC|DIODE|DO-?(?:15|27|34|35|41|201|204)|A-405|P600|R-6|T-1(?:_|$))/) || /^(?:D|ZD|TVS|CR|DZ|VD)$/.test(ref)
  /** Steckrichtung: die Seite, auf der der Körper am weitesten über die Anschlüsse hinausragt */
  const opening = (b: Box): number | undefined => {
    if (!n) return undefined
    const over = [b.maxX - lay.outer.maxX, lay.outer.minY - b.minY, lay.outer.minX - b.minX, b.maxY - lay.outer.maxY]
    // Halteanker liegen oft in der Mitte oder vorn: maßgeblich ist der Schwerpunkt der kleinen Signalpads
    const areas = lay.pins.map(p => p.w * p.h).sort((p, q) => p - q), typical = areas[Math.floor(areas.length / 2)]
    const small = lay.pins.filter(p => p.w * p.h <= typical * 1.6)
    const sx = small.reduce((s, p) => s + p.x, 0) / small.length, sy = small.reduce((s, p) => s + p.y, 0) / small.length
    const dx = (b.minX + b.maxX) / 2 - sx, dy = (b.minY + b.maxY) / 2 - sy
    const score = [dx, -dy, -dx, dy].map((d, i) => d + over[i] * 0.5)
    const best = score.indexOf(Math.max(...score))
    return score[best] > 0.3 ? best * 90 : undefined
  }

  // ---------- ohne Körper ----------
  const bare = (): PkgInfo => ({ ...mk('none', n ? grown(lay.outer, 0) : boxAt(0, 0, 1, 1), 0, 0, 'ohne Körper') })
  if (f.noBody) return bare()
  const mechPart = mechanical()
  if (mechPart) return mechPart
  const cellName = lib === 'BATTERY' && !!c.file
  if (!n && !cellName) return bare()
  if (lib === 'MOUNTINGHOLE' || has(/MOUNTING_?-?HOLE/) && (n <= 1 || /^MOUNTING/.test(name)) || n === 1 && has(/MT_?HOLE|(?:^|[:_-])MTG(?:[-_]?\d|_)/) || edgeFingers()) return bare()
  if (has(/CASTEL/) && !has(/CASTEL.*(?:MODULE|ESP)|RASPBERRY[_ ]PI[_ ]/) || has(/(?:^|[:_-])M\d(?:\.\d)?[-_ ]?(?:MOUNT|HOLE)|(?:^|[:_ -])MH[-_]?(?:M?\d|$)|FIDUCIAL|TEST_?-?(?:POINT|PAD)|(?:^|[:_])LOGO|SOLDER_?-?(?:JUMPER|BRIDGE)|NET_?-?TIE|STITCH|TAG-?CONNECT|(?:^|[:_])TC20[35]0|(?:^|:)BUS_?PC|PCI(?:E|EXPRESS)?_?(?:X\d+)?_?(?:EDGE|FINGER)|EDGE_?FINGER|(?:^|[:_])DEC_(?:SINGLE|DUAL|DOUBLE|QUAD)|\bTP_|(?:^|[:_ ])(?:\d+)?PADS?_\d|PCB_?TRACE|SOLDER_?WIRE|SOLDER_?PAD|WIRE_?PAD|(?:^|[:_])MARK-?POINT|PLACEHOLDER|SPADE_?PAD|MOUSE_?-?BITE|TOOLING_?HOLE|TOUCH_?(?:PAD|SLIDER|WHEEL)|^SYMBOL:|PANELIZATION/)) return bare()
  // Lötpunkte, Lochfelder und Schraublöcher mit Kupferring: „LOETPUNKT_2MM", „VIA_ARRAY_7X32", „PADPAD", „M3-星月孔" mit Wert „Holes"
  if (has(/(?:^|[:_-])(?:VIA_?ARRAY|LOE?TPUNKT|LÖTPUNKT|SOLDER_?LANDS?\d*(?:$|[-_])|PADPAD)/) || /^HOLES?$/.test(value) && n <= 12 && !c.file) return bare()
  if (n <= 2 && has(/_PADS?(?:_|$)/) || /MOUNTING_?-?HOLE|BEFESTIGUNGSLOCH/.test(value) && n <= 12 && !c.file || ref === 'NT') return bare()
  if (/^(?:TP|FID|MH|LOGO|NT|JP|SJ)$/.test(ref) && (n <= 1 || lay.thru === 0 && n <= 3 && !c.file || has(/HOLE|FID|TEST|JUMPER|LOGO|PAD/))) return bare()
  if (n === 1 && /^(?:H|G|TP|PAD|P|E|X|J)?$/.test(ref) && !c.file && has(/HOLE|(?:^|[:_ ])\d*PIN\d*$|PAD|SPADE|VIA|(?:^|:)\d+P-/)) return bare()

  // ---------- eindeutig am Namen: Batterien, Schallgeber, Anzeigen, Relais, Trafos, Netzteile ----------
  const text = full + ' ' + value
  if (lib === 'BATTERY' || !/COAX/.test(lib) && has(/BATTERY|BATTERIE|(?:^|[:_-])BAT(?:[-_]|$)|COIN_?-?CELL|BATT?_?HOLDER|(?:^|[^0-9])(?:18650|21700|16340|14500|26650)(?![0-9])/) || COIN.test(name) || (ref === 'BT' || ref === 'BAT') && n <= 4 && !has(/JST|MOLEX|HEADER|HDR|CONN|TERMINAL|SCREW|XT[369]0/)) {
    const o = outline()
    if (n <= 8 && !has(/CHARGER|MANAGE|GAUGE/)) {
      // Halter offen: Höhe folgt dem Durchmesser der Zelle
      const cell = [[/AAA(?!A)/, 11.5], [/(?:^|[^A-Z])AA(?!A)|\d[XC]AA(?!A)|LR0?6(?![0-9])|14500/, 15.5], [/18650|18500/, 19.5], [/21700|20700/, 22.5], [/16340|CR123/, 18], [/26650|\dXC(?![A-Z])/, 27], [/\dXD(?![A-Z])/, 35]].find(e => (e[0] as RegExp).test(text)) as [RegExp, number] | undefined
      if (cell) return mk('battery', o, cell[1], 40, 'Batteriehalter', { style: 'cell' })
      const vertical = has(/VERTICAL/)
      return mk('battery', o, vertical ? long(o) * 0.95 : Math.max(2.4, Math.min(8, long(o) * 0.2)), 40, 'Knopfzelle', { style: 'coin' })
    }
  }
  if (lib === 'BUZZER_BEEPER' || has(/BUZZER|BEEPER|PIEZO|(?:^|[:_-])BUZ[-_]|MAGNETIC_?TRANSDUCER|SPEAKER/) || ref === 'BZ' || ref === 'LS' || ref === 'BUZ') {
    const o = outline()
    return mk('buzzer', o, long(o) >= 20 ? 14 : has(/SMD|SMT|_CST/) || lay.thru === 0 ? Math.min(4, Math.max(1.8, long(o) * 0.25)) : long(o) >= 10 ? 9.5 : 5.5, 60, 'Summer', { style: Math.abs(boxW(o) - boxH(o)) < 0.15 * long(o) ? undefined : 'box' })
  }
  if (lib === 'DISPLAY_7SEGMENT' || has(/7-?_?SEG|SEG-?(?:TH|SMD)|(?:^|[:_])(?:SC|SA|CC|CA|DC|DA)\d{2}-\d\d|(?:^|[:_])(?:HDSP-?[A-Z\d]|MAN\d{4}|LT[CS]-?\d{4}|KC[SP][CAD]\d|(?:FJ)?5\d{3}[AB][SHGB](?:$|[-_]))/)) return mk('tht', outline(1), lay.thru ? 8 : 3.8, 50, '7-Segment-Anzeige', { style: 'seg7' })
  if (lib === 'DISPLAY' || has(/OLED|(?:^|[:_-])(?:LCD|TFT|EPAPER|E-?PAPER)(?:[-_ ]|$)|SSD13\d\d|(?:^|[:_])DISPLAY(?!_?-?PORT)/) && n >= 3 && lay.thru) {
    const o = outline(1)
    return mk('tht', o, long(o) > 60 ? 11 : long(o) > 30 ? 5 : 3.5, 50, 'Anzeige', { style: 'display' })
  }
  // Bibliotheksnamen sagen bei Relais oft nichts (oder lassen an eine Taste denken: „MX5_4PIN"): beim Kennbuchstaben K zählt die Typnummer im Wert
  const relayNo = /^(?:K|RL?Y?|REL)$/.test(ref) && /^(?:G[2567][A-Z]{1,3}\d?L?[-_ ]?\d|SRD-|JQC|JZC|HF[DE]?\d|HK\d{4}F|TQ2|APA[N3]|ALQ\d|DSP\d|V23\d{3}|FINDER)/.test(value)
  if (/^RELAY/.test(lib) || relayNo || !/^CONNECTOR/.test(lib) && has(/(?:^|[:_-])(?:RELAY|RLY_)|RELAIS|(?:^|[:_])SRD-|G5LE|(?:^|[:_])G5[QV]|G6K|(?:^|[:_])HF\d{2,3}F|(?:^|[:_])TQ2|HFD4/) || /^K$|^RL?Y?$|^REL$/.test(ref) && ref !== 'R' && /RELA[IY]/.test(value)) {
    if (n >= 4) {
      const o = outline(1)
      // flache Signalrelais · Finder-Steckrelais · schmale Kopplungsrelais · Printrelais
      const flat = has(/G6K|TQ2|HFD4|G6H|IM0|IMSERIES|FRT5|TXS|MEDER|REED/), slim = short(o) < 7.6
      return mk('relay', o, flat ? 5.8 : has(/FINDER_(?:4[0-9]|5[0-9])|G2R/) ? 25.3 : /G6D/.test(text) ? 12.5 : slim ? (long(o) > 16 ? 15 : 10) : has(/G6A/) ? 8.2 : has(/HORIZONTAL/) && has(/34\.51/) ? 5 : lay.thru === 0 ? 9.5 : short(o) < 10.6 ? 11 : 15.5, 20, 'Relais')
    }
  }
  if (/^TRANSFORMER/.test(lib) || has(/(?:^|[:_-])(?:TRANSFORMER|TRANS-TH|TRAFO)|AUTOTRANSFORMER/)) {
    const o = outline(1)
    return mk(lay.thru ? 'tht' : 'gullwing', o, lay.thru ? Math.max(6, Math.min(40, short(o) * 0.72)) : Math.min(12, Math.max(2.5, short(o) * 0.55)), 12, 'Übertrager', { style: 'transformer' })
  }
  if (/^CONVERTER_(?:ACDC|DCDC)/.test(lib) || has(/(?:^|[:_-])PWRM|(?:^|[:_-])IRM-\d|HLK[-_ ]?\d*[A-Z]*M\d|HLK-|(?:^|[:_])(?:AC-?DC|DC-?DC)(?:[-_]|$)|MEANWELL|TRACO|RECOM/) && n >= 3) {
    const o = outline(1), s = short(o)
    const h = lay.thru === 0 ? Math.min(12, Math.max(2.5, s * 0.6)) : lay.form === 'row' && s < 12 ? (has(/HORIZONTAL/) ? 8 : 10.3) : /ACDC|IRM|HLK|AC-?DC/.test(full) ? Math.max(15, Math.min(30, s * 0.72)) : Math.max(8, Math.min(13, s * 0.6))
    return mk('tht', o, h, 12, 'Netzteilmodul', { style: 'psu' })
  }

  // Chip-Antennen haben zwei Pads wie ein Widerstand und oft eine Frequenz im Wert: Bibliothek zuerst
  if ((/^RF_ANTENNA/.test(lib) || has(/(?:^|[:_-])ANT(?:ENNA)?(?:[-_ ]|$)/) && /^(?:X|Y|E|AE|ANT|A)$/.test(ref)) && lay.thru === 0 && n <= 6) return antenna()

  // ---------- Quarze und Oszillatoren ----------
  const xtalName = lib === 'CRYSTAL' || lib === 'OSCILLATOR' || has(/CRYSTAL|XTAL|HC-?(?:18|33|35|49|50|51|52)|(?:^|[:_ -])(?:OSC|OSCILLATOR|TCXO|VCXO|SPXO|RESONATOR|QUARZ|QUARTZ|ABLS|ABM\d|TSX-?\d|FA-?\d{3}|NX\d{4}|MC-?306|FC-?135|SG-?\d{3}|CSTC|CSTN|CSTLS|DSC\d|SIT\d)/) && !/^(?:J|P|CN)$/.test(ref)
  const mhz = /\d\s*[MK]HZ|(?:^|[\s-])\d+(?:\.\d+)?M(?:$|[\sA-LN-Z])/.test(value)
  if (xtalName || /^(?:Y|XTAL|QZ)$/.test(ref) && n >= 2 && n <= 6
    || /^(?:X|XT|OSC)$/.test(ref) && n <= 8 && (mhz || lay.thru === 0 && n <= 4 && long(outline(0)) < 8.5 && !has(/CONN|JST|TERMINAL|HDR|HEADER/))
    || /^(?:Q|CR|U|IC)$/.test(ref) && mhz && n <= 6 && !/^RF_ANTENNA/.test(lib) && !has(/(?:^|[^A-Z])[A-Z]{0,3}(?:SO|SOT|SC|SOIC|SOP|QFN|DFN|SON|QFP|LGA|DIP)[A-Z]?-?_?\d/)) {
    const osc = /OSC|TCXO|VCXO|SPXO|SG-?\d{3}|DSC\d|SIT\d/.test(full)
    if (lay.thru >= 2) {
      const o = outline(0.5)
      if (has(/DIP/) || osc) return mk('crystalTHT', o, 5.9, 80, 'Oszillator', { style: 'osc' })
      if (has(/RESONATOR|CSTLS|CSA|ZTA|ZTT/)) return mk('crystalTHT', o, 9.5, 80, 'Keramikresonator', { style: 'ceramic' })
      if (has(/ROUND|AT310|C(?:26|38)-LF|DS\d\d|TUNING|CYLINDER|_D\d(?:\.\d)?MM/) || dim.d) {
        const d = dim.d ?? Math.min(3.1, short(o)), len = dim.l ?? (d > 2.5 ? 8 : 6)
        const flat = lying || long(o) > d * 1.8
        const { h: _h, ...rest } = dim; void _h; void rest
        return mk('crystalTHT', o, flat ? d : dim.l || d > 1.8 ? len + 1.2 : 5.5, 80, 'Quarz', { style: 'cylinder', flat: flat || undefined, hFrom: dim.d ? 'name' : 'est' })
      }
      if (lying) return mk('crystalTHT', o, has(/HC-?52/) ? 3.4 : has(/HC-?(?:33|51)/) ? 9 : 4.7, 80, 'Quarz', { style: 'hc49', flat: true })
      const low = has(/HC-?49[-_]?(?:S|US|4H|SMD)|HC49S|LOW/) || !has(/HC-?(?:18|33|49-?_?U|50|51|52)/)
      return mk('crystalTHT', o, has(/HC-?51|HC-?33/) ? 19.8 : has(/HC-?52/) ? 8.8 : low ? 4.1 : 13.1, 80, 'Quarz', { style: 'hc49', hFrom: 'std' })
    }
    const b = sized2(0.05)
    const s = short(b), hc = has(/HC-?49/) || long(b) > 10.5
    return mk('crystalSMD', b, hc ? 4.3 : osc ? (s > 4.5 ? 1.7 : s > 3 ? 1.2 : 0.95) : s > 4.5 ? 1.6 : s > 3 ? 1.1 : s > 2.3 ? 0.8 : s > 1.4 ? (long(b) > 5 ? 1.5 : 0.8) : 0.5, 80, osc ? 'Oszillator' : 'Quarz', { style: hc ? 'hc49' : has(/RESONATOR|CSTC|CSTN|CERAMIC/) ? 'ceramic' : undefined })
  }

  // ---------- Steckverbinder ----------
  const con = connector()
  if (con) return con

  // ---------- Schalter, Potis, Drehgeber ----------
  if (lib === 'ROTARY_ENCODER' || lay.thru >= 3 && has(/ENCODER|(?:^|[:_-])EC1[1-8](?![0-9]{2})|(?:^|[:_])PEC1\d/)) return mk('pot', outline(1), 6.5, 60, 'Drehgeber', { style: 'encoder' })
  // „Code SW-2-DIP-2.54": Codierschalter, kein Baustein im DIP-Gehäuse
  const dipSw = /^(?:SW?|DSW|DIP)$/.test(ref) && n >= 2 && n % 2 === 0 && has(/COD(?:E|ING)[-_ ]?SW/)
  if (dipSw || /^BUTTON_SWITCH/.test(lib) || /^(?:SW|S|DSW)$/.test(ref) && n > 8 && n % 2 === 0 && lay.form === 'dual' && !has(/SOT|SOIC|SOP|QFN|DFN|QFP/) || has(/(?:^|[:_-])(?:SW|KEY|SWITCH|BUTTON|TACT|TACTILE|PUSHBUTTON|PUSH_?BUTTON)(?:[-_ \d]|$)|TACT_?SWITCH|(?:^|[:_])(?:TL3\d{3}|EVQ|PTS\d{3}|KMR2|B3[FSU]-|SKRP|SKQG|MSK-?12|SS-?12|SK-?12|MK-?1\dC|KAILH|CHERRY_?MX|TS-?1\d{3})/) || /^(?:SW|S|BTN|KEY|KEYS|K)$/.test(ref) && !/^K-[A-Z]{3}/i.test(f.ref) && n <= 8 && !has(/SOT|SOIC|SOP|QFN|DFN|DIP-?\d/)) {
    const o = outline(0.3)
    if (dipSw || has(/(?:SW|SWITCH)[-_]?DIP|DIP_?-?SW|DIPSWITCH|SPSTX\d\d/) || n > 8 && lay.form === 'dual' && !has(/SLIDE|ROTARY|TOGGLE/)) return mk('switch', o, lay.thru ? (has(/LOWPROFILE/) ? 4 : has(/PIANO/) ? 10.2 : 6.8) : lay.pitch > 2 ? 4 : lay.pitch > 1.1 ? 2.6 : 1.6, 80, 'DIP-Schalter', { style: 'dipSwitch' })
    if (has(/REED/)) return mk('switch', o, 2.9, 80, 'Reedkontakt', { style: 'glass' })
    if (has(/KAILH|CHERRY|CHOC|MX_?-?\d|KEYBOARD/)) return mk('switch', c.file ?? boxAt(cx, cy, 14, 14), has(/CHOC/) ? 8 : 11.6, 80, 'Tastenschalter', { style: 'key' })
    if (has(/FSMRA/)) return mk('switch', o, 7.3, 80, 'Taster', { style: 'tact', flat: true, open: opening(o) })
    if (has(/ROTARY|(?<!F)SMR|CODED|NIDEC_COPAL|SH-70/)) return mk('switch', o, lay.thru ? 5 : 3.75, 80, 'Drehschalter', { style: 'rotary' })
    if (has(/TOGGLE|_E-SWITCH_100|M202|NKK_M/)) return mk('switch', o, 12, 80, 'Kippschalter', { style: 'toggle' })
    if (has(/SLIDE|SPDT|DPDT|SP3T|MSK|SS-?12|SK-?12|MK-?1\dC|PCM1|JS\d{6}|OS10|SSSS|EG12/)) return mk('switch', o, lay.thru ? 5.5 : 1.5, 80, 'Schiebeschalter', { style: 'slide', flat: lying || undefined, open: opening(o) })
    const s = short(o)
    const h = lay.thru ? (s > 10 ? 7.3 : 4.3) : has(/B3S/) ? 4.3 : has(/B3U|KMR|EVQP|PTS8|TL3[345]|SKRP|TS-?A/) ? 1.7 : s > 5.5 ? 4.3 : s > 4.4 ? 1.8 : 1.9
    return mk('switch', o, h, 80, 'Taster', { style: 'tact', flat: lying || undefined, open: lying ? opening(o) : undefined })
  }
  if (/^POTENTIOMETER/.test(lib) || has(/POTENTIOMETER|(?:^|[:_-])POT(?:[-_\d]|$)|TRIM_?POT|TRIMMER|RES-ADJ|(?:^|[:_])(?:RV0?9|RV16|RK0?9|RK163|3006|3296|3362|3386|3266|TC33|ST32|PT\d\d|PTV09|RS\d{2}1)/) && !has(/C_TRIMMER/) || ref === 'RV' && n === 3 && lay.form !== 'two' || /^(?:R|RV|P|POT|VR|U)$/.test(ref) && n >= 3 && lay.thru >= 3 && /(?:^|[^A-Z])(?:RK0?9|RK1[014]\d?|RK163|PTV09|3296|3386|3362)/.test(value)) {
    const o = outline(0.6)
    if (has(/SLIDE|FADER|RS60|PTA|(?:^|[:_])RS\d{2}1/)) return mk('pot', o, 7, 60, 'Schiebepotentiometer', { style: 'fader' })
    // „RES-ADJ-TH_RK09L…": verstellbar heißt auch das Poti mit Achse. Reicht sein Umriss weit über die Pads hinaus, liegt die Achse waagerecht
    const shaft = has(/(?:^|[:_])(?:RK0?9|RK1[0146]|RV0?9|RV16|PTV09)/) && lay.thru > 0, across = shaft && long(o) > short(o) * 1.7
    if (across) return mk('pot', o, 9.5, 60, 'Potentiometer', { style: 'knob', flat: true, open: opening(o) })
    if (!shaft && has(/TRIM|3362|3296|3386|3006|3266|3299|32\d\d|TC33|ST32|SMD|PT\d\d|BOURNS_3[23]|RES-ADJ|VISHAY_T|PIHER_T/) || lay.thru === 0) {
      return mk('pot', o, lay.thru === 0 ? (short(o) < 3.6 ? 1.6 : 3.5) : has(/3296|3299/) ? (lying ? 5 : 10) : has(/3006/) ? 4.8 : has(/3266/) ? 6.7 : has(/HORIZONTAL/) ? 8 : 5, 60, 'Trimmer', { style: 'trim' })
    }
    // stehend zählt die Achse: beim RK09K endet sie je nach Ausführung 15 bis 20 mm über der Platine
    return mk('pot', o, has(/RK163|RV16/) ? 12 : has(/(?:RK|RV)0?9|PTV09/) && !lying ? 20 : 9.5, 60, 'Potentiometer', { style: 'knob', flat: lying || undefined })
  }
  if (has(/C_TRIMMER|TRIM_?-?CAP|(?:^|[:_])TZ[BCRVWY]\d/) || ref === 'CV' || ref === 'VC' || ref === 'CT' && n <= 3) return mk('pot', outline(0.2), short(outline(0.2)) < 2.3 ? 0.95 : short(outline(0.2)) < 3.3 ? 1.5 : 2.9, 60, 'Trimmkondensator', { style: 'trim' })

  // ---------- Leuchtdioden ----------
  // „LED GREEN CLEAR 0805" in der Beschreibung – aber nicht „Schottky-Diode für LED-Treiber"
  const about = f.props.Description ?? '', ledAbout = /\bLEDS?\b|LEUCHTDIODE|LIGHT[- ]EMITTING/i.test(about) && !/DRIVER|TREIBER|SCHOTTKY|ZENER|TVS|\bESD\b|SUPPRESS|RECTIF|GLEICHRICHT/i.test(about)
  const ledName = /^LED_/.test(lib) || has(/(?:^|[:_ -])(?:CHIP-?)?LED(?:[-_ \d]|$)|(?:^|[:_-])(?:WS28|SK68|APA10|SK98|XL-\d|LTS?[STW]-|PLCC-?[246](?![0-9]))|SMD(?:2835|3528|5050|5730|3030)|(?:^|[^0-9])LED(?:0402|0603|0805|1206|2835|3528|5050)/)
  if (ledName || n === 2 && ledAbout && /^(?:D|LED)$/.test(ref) || /^(?:LED|DL|DS|LD)$/.test(ref) && n <= 8 && !/^(?:U|IC)/.test(ref) && !has(/SOT|SOIC|SOP|TSSOP|DIP|QFN/) || /WS281\d|SK6812|APA102|SK9822/.test(value) && n >= 4 && n <= 8 || n === 2 && /^(?:D|LED)$/.test(ref) && /(?:^|[^A-Z])(?:LED|TXLED|RXLED)(?![A-Z])|^[A-Z]{2,4}LED$|^(?:RED|GREEN|BLUE|YELLOW|ORANGE|WHITE|ROT|GR(?:Ü|UE)N|BLAU|GELB|WEI(?:SS|ß))$/.test(value)) {
    if (lay.thru >= 2 && lay.smd === 0) {
      const o = outline(1)
      const rect = has(/RECT|SQUARE|OVAL|VCCLITE|SIDEEMITTER/)
      const d = dim.d && /BD\d/.test(name) ? (dim.d < 4.4 ? 3 : dim.d < 6.6 ? 5 : dim.d < 9.6 ? 8 : 10) : dim.d ?? (rect ? short(o) : Math.max(1.8, Math.min(10, short(o) > 5.4 && short(o) < 6.6 ? 5 : short(o) > 3.2 && short(o) < 4.4 ? 3 : short(o))))
      const z = +(name.match(/_Z(\d+(?:\.\d+)?)MM/)?.[1] ?? 0)
      if (lying) return mk('ledTHT', o, z ? z + (rect ? 1 : (d + 0.9) / 2) : d + 1, 150, 'LED', { flat: true, open: opening(o), hFrom: z ? 'name' : 'est', style: rect ? 'box' : undefined })
      // manche Bibliotheken zeichnen vom Umriss nur einen Halbkreis: eine runde LED ist nie viel breiter als tief
      const whole = c.file && (rect || Math.abs(boxW(o) - boxH(o)) < 0.3 * long(o))
      return mk('ledTHT', whole ? o : boxAt(cx, cy, d + 0.8, d + 0.8), rect ? 11 : d <= 2 ? 6 : d <= 3.2 ? 5.3 + 3 : d <= 5.5 ? 8.6 + 3 : d <= 8.5 ? 11 + 3 : 13.5 + 3, 150, 'LED', { style: rect ? 'box' : undefined, hFrom: 'est' })
    }
    const o = sized2(0.05), s = short(o)
    if (has(/CREE|LUXEON|OSLON|XHP|XP-?[EGL]|XM-?L|HIGH_?POWER/) && s > 2.4) return mk('led5050', o, has(/HIGHINTENSITY|_HI(?:_|$)/) ? 1.1 : s > 4.5 ? 3 : 2, 12, 'Leistungs-LED', { style: 'dome' })
    if (n === 2 && !has(/PLCC|2835|3528|5730|3030|3535|5050/)) return chip('chipLED')
    if (n === 2) return mk('led5050', o, has(/2835|3030|5730/) ? 0.8 : 1.9, 60, 'LED', { style: 'plcc' })
    return mk('led5050', o, has(/2020|1010|1515/) || s < 2.4 ? 0.85 : has(/REVERSE/) ? 0.94 : s < 3.3 ? 1.5 : 1.6, 60, /RGB|WS28|SK68|APA|5050|SK98/.test(text) ? 'RGB-LED' : 'LED', { style: has(/SIDE/) ? 'side' : 'plcc' })
  }

  // ---------- Sicherungen ----------
  if (/^FUSE/.test(lib) || has(/(?:^|[:_-])FUSE|FUSEHOLDER|(?:^|[:_-])(?:F(?:0603|0805|1206|1210|1812|2010|2920)|PTC|MF-(?:R|SM|MSM|NSM|PSM|USM)|NANO2|TE5|TR5|OMNI-?BLOK)/) || /^(?:F|FU|FH)$/.test(ref) && n <= 4) {
    if (lay.thru >= 2) {
      const o = outline(1)
      if (has(/BLADE|ATO|MINI_KEYSTONE|3557|3568|35(?:44|57|68|22)/)) return mk('fuseTHT', o, has(/MINI|3568/) ? 16 : 20, 40, 'Kfz-Sicherungshalter', { style: 'blade' }) // mit gesteckter Sicherung; die Klemme allein ist 6,7 mm hoch
      if (has(/BELFUSE_0ZR|BOURNS_MF|PTC|MF-R|RXEF|POLYFUSE|PPTC/) || short(o) < 4.2 && n === 2) return mk('radial', outlineTH(1), Math.max(9, long(outlineTH(1)) * 1.33), 60, 'Rückstellende Sicherung', { style: 'disc' })
      if (has(/TR5|TE5/)) return mk('fuseTHT', o, has(/HOLDER/) ? 5.6 : 8.5, 40, 'Sicherung', { style: has(/HOLDER/) ? 'holder' : 'box' })
      if (has(/HOLDER|CLIP|5X20|6\.3X32|CYLINDER|SCHURTER_00|LITTELFUSE_(?:445|100|102)|FUSE-?TH/) || long(o) > 17 && short(o) > 5) return mk('fuseTHT', o, has(/VERTICAL/) && short(o) > 0.6 * long(o) ? 35 : short(o) > 12 ? 14.5 : 12, 40, 'Sicherungshalter', { style: has(/CLIP|OPEN/) ? 'clip' : 'holder' })
      return mk('fuseTHT', o, has(/LITTELFUSE_37|LITTELFUSE_38|SCHURTER_M/) ? 8.5 : Math.max(6, short(o) * 0.75), 40, 'Sicherung', { style: 'box' })
    }
    if (n === 2) return chip('chipF')
    if (long(outline()) > 14) return mk('fuseTHT', outline(), 7.5, 40, 'Sicherungshalter', { style: 'holder' })
  }

  // ---------- Kondensatoren ----------
  const isCap = /^CAPACITOR/.test(lib) || has(/(?:^|[:_-])(?:C_|CP_|CAP|CAPC|CAPAE|CAPMP|CAPP?R|CAPE)/) || ref === 'C' || ref === 'CP' || ref === 'EC'
  if (isCap && n >= 2 && n <= 5) {
    const uf = capMicro(value)
    if (lay.thru >= 2) {
      const o = outlineTH(0.6)
      const polar = has(/CP_|ELKO|CAP_?-?AL|ALU|ELECTROLYTIC|CAPPR|SNAP_?IN|PANASONIC_(?:FR|FC|EE)|(?:^|[:_])E\d(?:\.\d)?-|CAP-TH_BD|CAPPA/) || uf !== undefined && uf >= 4.7 && !has(/FILM|MKP|MKT|MKS|RECT|DISC|CERAMIC/)
      if (has(/TANTAL/)) { const d = dim.d ?? long(o); return mk('radial', o, d * 1.5 + 0.6, 60, 'Tantal bedrahtet', { style: 'disc', hFrom: dim.d ? 'name' : 'est' }) }
      if (has(/AXIAL|CAPAD|CAPPA/)) return axial(polar ? 'elecTHT' : 'axial', polar ? 'Elko axial' : 'Kondensator axial', dim.d ?? short(o))
      if (polar) {
        const d = dim.d ?? short(o)
        const b = c.file && !lying ? o : dim.d && !lying ? boxAt(cx, cy, d, d) : o
        if (lying) return mk('elecTHT', o, d, 25, 'Elko liegend', { flat: true, open: opening(o) })
        const big = has(/SNAP_?IN/) || d > 19
        return mk('elecTHT', b, dim.d && big ? Math.max(30, d * 1.1) : byLimit(ELEC_THT_H, d), 25, 'Elko', { from: c.file ? 'file' : dim.d ? 'name' : 'est' })
      }
      if (has(/DISC|DISK|CERAMIC|(?:^|[:_])CAP-TH_L\d+(?:\.\d+)?-W[1-4]/) || !c.file && short(o) < 3.4 && long(o) < 9) {
        return mk('radial', o, long(o) + 2, 60, 'Scheibenkondensator', { style: 'disc', hFrom: 'est' })
      }
      return mk('radial', o, filmHeight(o), 60, 'Folienkondensator', { style: 'film' })
    }
    if (has(/ELEC|_CAN|CAP_?-?ALU|CAPAE|BD\d|PANASONIC_[A-H](?:_|$)|(?:^|[:_])(?:EEE|UCM|UUD|VEJ|SMD_?ALU)/)) {
      const o = c.file ?? outline(0)
      const d = dim.d ?? (dim.l ? Math.max(dim.l, dim.w ?? 0) : Math.min(short(o), short(grown(lay.outer, -0.6)) + 6))
      const b = c.file ?? boxAt(cx, cy, d + 0.3, d + 0.3)
      // Umriss so lang wie die Bauhöhe im Namen: der Becher liegt, z. B. über die Platinenkante hinaus
      if (c.file && dim.d && dim.h && dim.h > dim.d * 1.3 && Math.abs(short(b) - dim.d) < 0.6 && Math.abs(long(b) - dim.h) < 1) { dim.h = undefined; return mk('elecSMD', b, dim.d, 20, 'Elko SMD liegend', { flat: true, open: opening(b), hFrom: 'name' }) }
      return mk('elecSMD', b, byLimit(ELEC_SMD_H, dim.d ?? short(b) - 0.3), 20, 'Elko SMD', { from: c.file ? 'file' : 'name', hFrom: 'std' })
    }
    const eia = /^CAPACITOR_TANTALUM/.test(lib) || has(/TANT|CAPMP|CAPCP|CP_EIA|C_POL_EIA|(?:^|[:_-])(?:CAP)?CASE[-_ ]?[A-EVXY](?:_|-|$)|(?:^|[:_])SM[CB]_[A-D]$|(?:^|[:_])(?:ELK)?(?:3528|6032|7343)(?:-\d\d)?$/) || /^TANTAL/.test(value)
    if (eia) {
      const t = TANTAL.find(e => e[0].test(name)) ?? (uf !== undefined ? undefined : undefined)
      const o = c.file ?? (t ? along(t[1], t[2]) : dim.l && dim.w ? along(Math.max(dim.l, dim.w), Math.min(dim.l, dim.w)) : chipBox())
      const hh = +(name.match(/EIA-\d{4}-(\d{2,3})(?![0-9])/)?.[1] ?? 0)
      const L = long(o)
      return mk('tantal', o, hh ? (hh >= 100 ? hh / 100 : hh / 10) : t?.[3] ?? (L > 6.8 ? 3.1 : L > 5 ? 2.8 : L > 3.35 ? 2.1 : 1.8), 150 / Math.sqrt(area(o)), 'Tantal', { from: c.file ? 'file' : t || dim.l ? 'std' : 'est', hFrom: hh ? 'name' : 'std' })
    }
    if (n === 2) {
      // schmale, lange Pads auf weitem Abstand: SMD-Elko (Chips dieser Länge haben breite Pads)
      const z = lay.axis === 'x' ? boxW(lay.outer) : boxH(lay.outer), x = lay.axis === 'x' ? boxH(lay.outer) : boxW(lay.outer)
      const round = c.file && Math.abs(boxW(c.file) - boxH(c.file)) < 0.06 * long(c.file) && long(c.file) > 3.6
      if (!chipCode(name) && !(dim.l && dim.w) && z > 5.5 && x < z * 0.36 && (!c.file || round)) {
        const d = c.file ? long(c.file) - 0.3 : Math.round(z * 0.73 * 2) / 2
        return mk('elecSMD', c.file ?? boxAt(cx, cy, d + 0.3, d + 0.3), byLimit(ELEC_SMD_H, d), 20, 'Elko SMD')
      }
      return chip('chipC')
    }
  }

  // ---------- Induktivitäten ----------
  const isInd = /^INDUCTOR|^FERRITE/.test(lib) || has(/(?:^|[:_-])(?:L_|IND|INDC|INDM|CHOKE|FERRITE|BEAD|FB_|CMC)|INDUCTOR/) || ref === 'L' || ref === 'FB' || ref === 'FL' && n === 2
  if (isInd && n >= 2 && n <= 8) {
    if (lay.thru >= 2) {
      const o = outlineTH(0.8)
      if (has(/AXIAL/)) return axial('axial', 'Drossel axial', dim.d ?? short(o))
      if (has(/TOROID|RING/)) { const up = has(/VERTICAL/); return mk('radial', o, up ? long(o) * 1.05 : Math.max(6, Math.min(20, long(o) * 0.45)), 60, 'Ringkerndrossel', { style: 'toroid', flat: up ? undefined : true }) }
      if (n === 4 || has(/CHOKE|COMMON_?MODE|CMC/)) return mk('radial', o, Math.max(8, short(o) * 0.85), 60, 'Stromkompensierte Drossel', { style: 'choke' })
      return mk('radial', o, Math.max(6, Math.min(38, long(o) <= 10 ? long(o) * 1.5 : long(o) <= 19 ? long(o) * 1.05 : long(o) * 0.75)), 60, 'Drossel', { style: Math.abs(boxW(o) - boxH(o)) < 0.12 * long(o) && has(/_D\d|RADIAL/) ? 'drum' : 'choke' })
    }
    const o = inductorBox()
    if (n === 2 && long(o) < 3.4) return chip('chipL', o)
    return mk('chipL', o, inductorHeight(o), 150 / Math.sqrt(area(o)), 'Induktivität', { style: has(/DRUM|SMDRI|SDR|CD\d\d|DO\d{4}/) ? 'drum' : 'power', from: c.file ? 'file' : 'est', hFrom: codeHeight(o) ? 'name' : 'est' })
  }

  // ---------- Dioden ----------
  const dio = (lay.thru === 0 || lay.smd === 2 && has(/UNIVERSAL/)) && n <= 4 ? DIODES.find(e => e[0].test(name)) : undefined
  if (dio && (n === 2 || lay.form === 'two' || has(/UNIVERSAL/))) {
    const b = c.file ?? along(dio[1], dio[2])
    return mk(ref === 'R' && dio[5] === 'melf' ? 'chipR' : 'diode', b, dio[3], 150 / Math.sqrt(area(b)), ref === 'R' ? 'Widerstand MELF' : 'Diode', { style: dio[5], from: c.file ? 'file' : 'std', hFrom: 'std' })
  }
  if (isDio) {
    if (has(/BRIDGE|(?:^|[:_-])(?:KBP|KBU|KBL|KBPC|GBU|GBJ|GBL|DB1\d\d|WOB|RB15|MB\d+[SMF]|ABS|DFS|WOM)/) && n >= 4) {
      const o = lay.thru ? outline(1) : gull2()
      if (lay.thru === 0) return mk('gullwing', o, has(/DFSFLAT|ABS|MBLS|MB\d+F/) ? 1.6 : 2.6, 250 / Math.sqrt(area(o)), 'Brückengleichrichter', { style: 'bridge' })
      return mk('tht', o, lay.form === 'row' ? (has(/KBP|_S?IP/) ? 14.5 : 19) : has(/DIP/) ? 3.5 : long(o) > 20 ? 11 : 6.5, 30, 'Brückengleichrichter', { style: 'bridge' })
    }
    if (has(/[TD]O-?(?:220|247|3P)/)) { const t2 = transistor(); if (t2) return t2 }
    if (lay.thru === 2) return axial('axial', 'Diode axial', dim.d ?? diodeBody()?.[1] ?? short(outline(0)))
    if (n === 2) return chip('diode')
  }

  // ---------- Widerstände, Varistoren, NTC ----------
  if (/^VARISTOR/.test(lib) || has(/(?:^|[:_-])(?:RV_DISC|VARISTOR|MOV|VAR-TH|VDR)/) || ref === 'RV' && n === 2) {
    if (lay.thru >= 2) { const o = outlineTH(0.8); return mk('radial', o, long(o) + 2.5, 60, 'Varistor', { style: 'disc' }) }
    if (n === 2) return chip('chipR')
  }
  const isRes = /^RESISTOR/.test(lib) || has(/(?:^|[:_-])(?:R_|RES[CMA-]|RES_|RESISTOR|SHUNT|NTC|PTC|RN\d|RN(?:[-_]|$)|MCR|CRCW)/) && !/^(?:PACKAGE|RF_|MODULE|SENSOR)/.test(lib) || /^(?:R|RN|RP|RS|RSH|TH|NTC|RT)$/.test(ref)
  if (isRes) {
    if (lay.thru >= 2) {
      const o = outlineTH(0.4)
      if (has(/SIP|ARRAY/) && lay.form === 'row' && n >= 4) return mk('tht', o, 5.3, 60, 'Widerstandsnetzwerk', { style: 'sip' })
      if (has(/AXIAL_SHUNT/)) return axial('axial', 'Shunt', dim.w ?? short(o))
      if (n === 2) {
        if (has(/LDR/)) return mk('tht', o, long(o) > 12 ? 5 : 4, 60, 'Fotowiderstand', { style: 'can', hFrom: 'est' })
        if (has(/RADIAL|BOX/)) return mk('radial', o, has(/BOX/) ? filmHeight(o) : Math.max(9, long(o) * 1.6), 60, 'Leistungswiderstand', { style: has(/BOX/) ? 'film' : 'box' })
        if (has(/BARE|SHUNT/)) return mk('axial', o, 6, 60, 'Shunt', { style: 'loop' })
        if (ref === 'TH' || ref === 'NTC' || ref === 'RT' || has(/NTC|THERM/)) return mk('radial', o, long(o) + 2, 60, 'Heißleiter', { style: 'disc' })
        if (has(/AXIAL|RESAD|(?:^|[:_])0[2-9]\d\d(?:\/|_)|RES-TH/) || !c.file || long(o) > 2.2 * short(o) || has(/VERTICAL/)) return axial('axial', has(/POWER|CEMENT/) || short(o) > 6 ? 'Leistungswiderstand' : 'Widerstand axial', dim.d ?? short(o))
      }
    }
    if (n === 2) return chip('chipR')
    if (lay.thru === 0 && n >= 3 && (has(/ARRAY|CAT16|CAY16|RESCA|RES-ARRAY|YC\d{3}|4D0|_[248]X0|(?:^|[:_-])RN/) || ref === 'RN' || ref === 'RP' || ref === 'R' && lay.form === 'dual' && n >= 4 && n % 2 === 0 && lay.pitch <= 1.3 && Math.max(...lay.pins.map(p => p.w * p.h)) < 1.6 * Math.min(...lay.pins.map(p => p.w * p.h)) && !/SHUNT|KELVIN/.test(full))) {
      const b = c.file ?? arrayBox()
      return mk('chipR', b, short(b) > 1.3 ? 0.55 : 0.4, 150 / Math.sqrt(area(b)), 'Widerstandsnetzwerk', { style: 'array' })
    }
    if (lay.thru === 0 && n === 4 && /SHUNT|LVK|WSK|WSL|KELVIN|4T|2512|2010|1206/.test(text)) {
      const b = c.file ?? sized2(0)
      return mk('chipR', b, 0.6, 150 / Math.sqrt(area(b)), 'Shunt', { style: 'power' })
    }
  }
  if (n === 2 && lay.thru === 0 && !LEADLESS.test(full)) {
    // Zweipoler ohne eindeutigen Hinweis: Einheit im Wert entscheidet
    if (/\d\s*[PNUµΜ]F?(?:$|[\s/])|\d\s*[PNUµ]\d/.test(value) && /F|[PNU]\d/.test(value)) return chip('chipC')
    if (/\d\s*[NUM]H(?:$|\s)/.test(value)) return chip('chipL')
    if (isDio) return chip('diode')
    return chip('chipR')
  }

  // ---------- Transistoren und ICs mit Namen, davor Module: ihre Stiftreihen sehen sonst wie ein DIP aus ----------
  const isModule = /^(?:MODULE|RF_MODULE|TRANSISTOR_POWER_MODULE)$/.test(lib) || /^RF_(?:GPS|GSM|WIFI)$/.test(lib) && long(outline(0.3)) > 8
  const modName = /ESP32|ESP-?\d|ESP8266|WROOM|WROVER|(?:^|[:_-])(?:WIFIM|WIRELM|BLE|BLUETOOTH|LORA|GPS|GNSS|ZIGBEE)[-_]|WIFI_?MOD|NRF5\d+.*MOD|RAK\d|MODULE|PICO_?W?(?:_|$)|RASPBERRY[_ ]PI[_ ]PICO|RP2040_ZERO|SUPERMINI|DEVKIT|ARDUINO|(?:^|[:_])NANO|D1_MINI|XIAO|RYLR|RFM\d\d|E22-|E32-|SIM\d{3}|QUECTEL|(?:^|[:_])L[78]6(?:$|[-_ ])|ATGM336|NEO-?[M678]|TEENSY|FEATHER|BLUEPILL/.test(text) && n > (/RYLR|ESP-?01|HC-?0[56]|NRF24/.test(text) ? 3 : 6)
  // „QFN60_ESP32-S2-MINI-1": Funkmodul mit Blechhaube – die Bausteine selbst sind höchstens 7 × 7 mm groß
  const espMini = /ESP32[-_ ]?[A-Z]?\d?[-_ ]?MINI/.test(text) && n > 20 && short(outline(0)) > 10
  if (espMini) return mk('module', outline(0), 2.4, 15, 'Funkmodul', { style: 'castellated', hFrom: 'std' })
  const ic = isModule && n > 6 ? undefined : transistor() ?? icPackage()
  if (ic && !(modName && ic.kind === 'tht' && !has(/DIP|SIP/))) return ic
  if (isModule || modName) {
    const o = outline(0.3), pcb = lay.thru > n / 2
    if (lib === 'TRANSISTOR_POWER_MODULE') return mk('module', o, 12, 2, 'Leistungsmodul', { style: 'box' })
    return mk('module', o, pcb ? (long(o) > 40 ? 8.5 : 6) : has(/PICO|XIAO|TEENSY|ZERO/) ? 3.7 : 3.1, 15, 'Modul', { style: pcb ? undefined : 'castellated' })
  }

  // ---------- Antennen, Filter, Sensoren ohne eigene Bauform ----------
  if (/^RF_ANTENNA/.test(lib) || has(/(?:^|[:_-])ANT(?:ENNA)?(?:[-_ ]|$)/) || ref === 'ANT' || ref === 'AE' && n <= 4) return antenna()

  if (lib === 'VALVE' || has(/(?:^|[:_])(?:VALVE|NOVAL|OCTAL)|(?:^|[:_ ])(?:ECC|EL|EF|ECF|PCL|ECL)\d\d/) && lay.thru >= 6) return mk('tht', outline(1), 56, 40, 'Elektronenröhre', { style: 'glass' })

  return byLayout()

  // ==================== Bausteine ====================

  /** Dioden-Normkörper (bedrahtet): Länge, Durchmesser */
  function diodeBody(): [number, number] | undefined {
    if (has(/DO-?41|DO-?204-?AL/)) return [5.2, 2.7]
    if (has(/DO-?35|DO-?204-?AH/)) return [4.0, 2.0]
    if (has(/DO-?34/)) return [3.0, 1.6]
    if (has(/A-?405/)) return [5.2, 2.7]
    if (has(/(?:^|[:_])T-1(?:_|$)/)) return [3.2, 2.6]
    if (has(/5KP/)) return [9.1, 9.1]
    if (has(/DO-?15|DO-?204-?AC/)) return [7.6, 3.6]
    if (has(/DO-?201|DO-?27/)) return [9.5, 5.3]
    if (has(/P600|R-?6/)) return [9.1, 9.1]
    return undefined
  }

  /** Bedrahtetes Bauteil mit Anschlüssen in der Achse, liegend oder stehend montiert */
  function axial(kind: PkgKind, label: string, d: number): PkgInfo {
    const o = c.file ?? c.hint ?? outline(0.2)
    const up = has(/VERTICAL|STEHEND/) || !lying && n === 2 && lay.pitch < Math.max(d * 1.7, 3.2) && (dim.l ?? diodeBody()?.[0] ?? 99) > lay.pitch
    const len = dim.l ?? diodeBody()?.[0] ?? (up ? d * 2.5 : long(o))
    if (up) return mk(kind, o, len + (isDio ? 2 : 3.2), 80, label, { style: 'can', hFrom: dim.l ? 'name' : 'est' })
    // der Umriss in der Datei enthält oft die Anschlussdrähte: Maße aus Name oder Norm sind genauer
    const b = dim.l || diodeBody() ? along(len, c.file ? short(c.file) : d, c.file) : o
    return mk(kind, b, d + 0.1, 80, label, { flat: true, style: isDio && d < 2.3 ? 'glass' : /Leistung/.test(label) && has(/POWER|CEMENT/) ? 'cement' : undefined, from: c.file ? 'file' : dim.l ? 'name' : diodeBody() ? 'std' : 'est', hFrom: dim.d ? 'name' : diodeBody() ? 'std' : 'est' })
  }

  /** Folienkondensatoren (WIMA MKS/MKP, MKT): die Höhe folgt aus Breite und Raster */
  function filmHeight(o: Box): number {
    const l = long(o)
    return Math.min(short(o) + (l < 8 ? 4.5 : l < 10.6 ? 5 : l < 13.6 ? 5.6 : l < 19.5 ? 7 : l < 28.6 ? 9.5 : l < 34 ? 11.5 : 14), l * 1.6)
  }

  /** Kontaktfinger am Platinenrand: SMD-Flächen auf beiden Seiten in einer Reihe */
  function edgeFingers(): boolean {
    if (lay.thru || n < 6 || ref && !/^(?:J|P|CN|X|BUS|U)$/.test(ref)) return false
    const back = lay.pins.filter(p => p.p.layers.includes('B.Cu') && !p.p.layers.includes('F.Cu')).length
    return back >= n * 0.3 && back <= n * 0.7 && !has(/SOCKET|SMA|CONN_.*EDGE|USB|HDMI|PLUG/)
  }

  /** Keramik-Antenne. Ohne Umriss, laut Namen oder ohne Eintrag in der Stückliste ist es eine Leiterbahn-Antenne: kein Körper. Höhe: Mittel aus 3,2 × 1,6 × 1,3 · 6 × 2 × 1,1 · 7 × 1,6 × 1,7 mm */
  function antenna(): PkgInfo {
    if (!c.file && !c.hint || f.excludeFromBom || has(/SWRA\d{3}|PCB_?-?ANT|TRACE|(?:^|[:_-])(?:MIFA|IFA|PIFA)(?:[-_]|$)|INVERTED_?F/)) return bare()
    const o = outline(0.1)
    return mk('chipL', o, lay.thru ? 7 : Math.min(1.5, Math.max(0.5, short(o) * 0.65)), 150 / Math.sqrt(area(o)), 'Antenne', { style: 'antenna' })
  }
  /** Körper eines zweipoligen SMD-Bauteils */
  function chipBox(): Box {
    if (c.file) return c.file
    if (lay.form !== 'two' || !lay.inner) return outline(0)
    const g = lay.axis === 'x' ? boxW(lay.inner) : boxH(lay.inner), z = lay.axis === 'x' ? boxW(lay.outer) : boxH(lay.outer), x = lay.axis === 'x' ? boxH(lay.outer) : boxW(lay.outer)
    const fits = (l: number) => l > g + 0.05 && l < z * 1.25 + 0.1
    if (dim.l && dim.w && !dim.leads) {
      const [a, b] = dim.ordered && fits(dim.l) ? [dim.l, dim.w] : [Math.max(dim.l, dim.w), Math.min(dim.l, dim.w)]
      return fits(a) ? along(a, b) : fits(b) ? along(b, a) : along(a, b)
    }
    const code = chipCode(name)
    if (code) { const [l, w] = CHIPS[code]; if (fits(l)) return along(l, w); if (fits(w)) return along(w, l) }
    // nächste Baugröße: IPC-Landmuster stehen je Seite rund 0,3–0,5 mm über, die Padbreite entspricht etwa der Bauteilbreite
    let best: [number, number] | undefined, cost = Infinity
    for (const [l, w] of Object.values(CHIPS)) {
      if (!fits(l) || l > z) continue
      const toe = l < 0.8 ? 0.35 : l < 1.3 ? 0.6 : 0.95
      const e = Math.abs(z - l - toe) + Math.abs(x - w * 1.08) * 0.8
      if (e < cost) { cost = e; best = [l, w] }
    }
    if (best && cost < 0.35 + z * 0.12) return along(best[0], best[1])
    return along(Math.max(g + 0.3, z - Math.min(0.9, z * 0.25)), Math.max(0.3, x * 0.95))
  }

  /** Chip-Bauteil samt üblicher Höhe je Baugröße */
  function chip(kind: 'chipR' | 'chipC' | 'chipL' | 'chipLED' | 'chipF' | 'diode', body?: Box): PkgInfo {
    const b = body ?? chipBox(), code = chipCode(name)
    const l = lay.axis === 'x' ? boxW(b) : boxH(b), w = lay.axis === 'x' ? boxH(b) : boxW(b)
    // Höhe der nächstliegenden Baugröße
    let size = CHIPS['0603'], e = Infinity
    for (const s of Object.values(CHIPS)) { const d = Math.abs(s[0] - l) + Math.abs(s[1] - w); if (d < e) { e = d; size = s } }
    const th = 150 / Math.sqrt(area(b))
    const from: PkgFrom = c.file ? 'file' : code || dim.l ? 'std' : 'est', hFrom: PkgFrom = e < 0.35 ? 'std' : 'est'
    const melf = has(/MELF/) ? 'melf' as const : undefined
    if (kind === 'chipR') return mk('chipR', b, melf ? w : e < 0.6 ? size[2] : 0.6, th, 'Widerstand', { from, hFrom, style: melf })
    if (kind === 'chipF') return mk('chipF', b, has(/PTC|MF-|POLYFUSE|1812|2920|PPTC/) ? Math.min(1.0, size[2] + 0.3) : size[2] + 0.1, th, 'Sicherung', { from, hFrom })
    if (kind === 'chipLED') return mk('chipLED', b, e < 0.6 ? size[4] : 1.1, th * 1.5, 'LED', { from, hFrom })
    if (kind === 'chipC') return mk('chipC', b, e < 0.6 ? size[3] : Math.min(2.5, w), th, 'Kondensator', { from, hFrom })
    if (kind === 'chipL') return mk('chipL', b, codeHeight(b) ?? (long(b) > 3.4 ? inductorHeight(b) : Math.min(2.0, w * 0.95)), th, 'Induktivität', { from, hFrom: codeHeight(b) ? 'name' : 'est', style: long(b) > 3.4 ? 'power' : undefined })
    // Diode ohne bekannte Bauform
    return mk('diode', b, melf ? w : code ? Math.min(1.05, w * 0.6) : l > 4 ? 2.3 : l > 2.4 ? 1.1 : l > 1.5 ? 0.9 : l > 0.9 ? 0.6 : 0.4, th, 'Diode', { from, hFrom: 'est', style: melf })
  }

  /** Maße aus dem Code der Baureihe: SRN6028 = 6,0 × 6,0 × 2,8 mm, 0630 = 6 × 6 × 3,0 mm, 1206 = 12 × 12 × 6 mm, 322510 = 3,2 × 2,5 × 1,0 mm.
   *  l und s: vermutete Länge und Breite, an denen sich entscheidet, welche Lesart gemeint ist. */
  function seriesCode(l: number, s: number | undefined, tol = 0.16): { l: number; w: number; h: number } | undefined {
    const near = (v: number, to: number, t: number) => Math.abs(v - to) <= t * to + 0.15
    /** die plausible Lesart der letzten beiden Ziffern: ganze oder Zehntelmillimeter */
    const read = (d: string, whole: boolean) => {
      const tenth = +d / 10, cand = whole ? [+d, tenth] : [tenth]
      return cand.find(h => h >= Math.max(0.35, l * 0.17) && h <= Math.max(l * 1.05, 1)) ?? (l < 3.6 && tenth > l ? +d / 100 : undefined)
    }
    const codes = name.replace(/_PAD.*$|_HANDSOLDER.*$/, '') + ' ' + value
    for (const m of codes.matchAll(/(?:^|[^0-9])0{0,3}(\d{2})(\d{2})(\d{2})(?![0-9])/g)) {
      for (const k of [10, 1]) {
        const a = +m[1] / k, b = +m[2] / k
        if (near(a, l, tol) && (s === undefined ? b > a * 0.4 && b <= a * 1.02 : near(b, s, tol))) { const h = read(m[3], false); if (h) return { l: a, w: b, h } }
      }
    }
    for (const m of codes.matchAll(/(?:^|[^0-9])(\d{2,3})(\d{2})(?![0-9])/g)) {
      const mm = +m[1] / 10
      // „2520" ohne Höhenangabe ist Länge × Breite
      const plain = s !== undefined && near(+m[2] / 10, s, 0.08) && !near(l, s, 0.12)
      if (near(mm, l, tol) && !plain && !CHIPS[chipCode(m[1] + m[2]) ?? '']) { const h = read(m[2], false); if (h) return { l: mm, w: mm, h } }
      if (m[1].length === 2 && near(+m[1], l, tol)) { const h = read(m[2], true); if (h) return { l: +m[1], w: +m[1], h } }
    }
    return undefined
  }
  function codeHeight(b: Box): number | undefined { return seriesCode(long(b), short(b))?.h }
  function inductorHeight(b: Box): number {
    const l = long(b), h = codeHeight(b)
    if (has(/(?:15|22|29)\d\dSQ/)) return has(/15\d\dSQ/) ? 3.73 : has(/22\d\dSQ/) ? 5.7 : 7.5
    if (has(/COMMONMODE|(?:^|[:_])(?:ACM|DLW|WCM)\d{4}/) && l < 5) return Math.min(2.4, Math.max(1.0, short(b) * 0.96))
    if (h) return h
    return l < 3.4 ? 1.2 : l < 4.6 ? 2.0 : l < 5.6 ? 3.0 : l < 7.8 ? 3.5 : l < 9 ? 4.2 : l < 11.5 ? 4.5 : l < 14 ? 5.8 : Math.min(12, l * 0.45)
  }
  /** Körper einer SMD-Drossel: Datei → Name → Baureihe → Bestückungsdruck → Pads */
  function inductorBox(): Box {
    if (c.file || n !== 2 || lay.form !== 'two') return n === 2 ? chipBox() : sized2(0.1)
    const z = lay.axis === 'x' ? boxW(lay.outer) : boxH(lay.outer), x = lay.axis === 'x' ? boxH(lay.outer) : boxW(lay.outer)
    const code = chipCode(name)
    // Baugröße nur, wenn die Pads auch so weit auseinanderliegen: „XFL4020" ist 4,0 mm lang, nicht 10,2 mm
    if (dim.l && dim.w || code && z < CHIPS[code][0] + 1.6 && z > CHIPS[code][0] * 0.75) return chipBox()
    const s = seriesCode(z - 0.3, undefined, 0.2)
    if (s && s.l > (lay.axis === 'x' ? boxW(lay.inner!) : boxH(lay.inner!))) return along(s.l, s.w)
    // der Druck begleitet den Körper an den Seiten ohne Pads
    if (c.hint) { const w = (lay.axis === 'x' ? boxH(c.hint) : boxW(c.hint)) - 0.2, l = (lay.axis === 'x' ? boxW(c.hint) : boxH(c.hint)) - 0.2; if (w > x * 0.9) return along(Math.max(l, z - 0.5), w) }
    // Leistungsdrosseln sind nahezu quadratisch; schmale Pads auf weitem Abstand verraten sie
    return z > 4.2 && x < z * 0.75 ? along(z - 0.4, z - 0.4) : chipBox()
  }
  /** Körper aus Datei, Name oder Pads für Teile, deren Pads unter dem Rand sitzen */
  function sized2(over: number): Box {
    if (c.file) return c.file
    if (dim.l && dim.w && !dim.leads) return oriented(dim.l, dim.w, dim.ordered)
    const code4 = name.match(/(?:^|[^0-9])(\d)(\d)(\d)(\d)(?![0-9])/)
    if (code4) {
      // „3225" = 3,2 × 2,5 mm
      const a = +(code4[1] + code4[2]) / 10, b = +(code4[3] + code4[4]) / 10
      if (a >= 1 && b >= 0.8 && Math.abs(a - Math.max(boxW(lay.outer), boxH(lay.outer))) < a * 0.35 + 0.4) return oriented(a, b, false)
    }
    return c.hint && !boxOk(lay.outer) ? c.hint : boxAt((lay.outer.minX + lay.outer.maxX) / 2, (lay.outer.minY + lay.outer.maxY) / 2, Math.max(0.3, boxW(lay.outer) + over * 2 - 0.2), Math.max(0.3, boxH(lay.outer) + over * 2 - 0.2))
  }
  /** a × b so drehen, dass es zur Anordnung der Pads passt */
  function oriented(a: number, b: number, ordered?: boolean): Box {
    const W = boxW(lay.outer), H = boxH(lay.outer)
    const cost = (x: number, y: number) => Math.abs(x - W) + Math.abs(y - H)
    const ox = (lay.outer.minX + lay.outer.maxX) / 2, oy = (lay.outer.minY + lay.outer.maxY) / 2
    // bei zwei Reihen: L läuft längs der Reihe
    if (ordered && n > 4 && lay.form === 'dual' && Math.abs(cost(a, b) - cost(b, a)) < 1.2) return lay.axis === 'x' ? boxAt(ox, oy, a, b) : boxAt(ox, oy, b, a)
    return cost(a, b) <= cost(b, a) + 1e-6 ? boxAt(ox, oy, a, b) : boxAt(ox, oy, b, a)
  }

  /** Widerstandsnetzwerk: Breite quer zu den Pads aus der Baugröße, Länge aus dem Raster */
  function arrayBox(): Box {
    const code = chipCode(name), across = code ? CHIPS[code][0] : lay.inner ? (lay.axis === 'y' ? boxW(lay.inner) : boxH(lay.inner)) + 0.7 : 1.6
    const len = lay.form === 'dual' ? (lay.axis === 'y' ? boxH(lay.outer) : boxW(lay.outer)) + 0.2 : long(lay.outer)
    return along(len, across)
  }

  /** Reihenabstand und Polzahl gegen die Normgehäuse halten */
  function row2(): { r: Row2; len: number; sure: boolean } | undefined {
    if (lay.form !== 'dual' || !lay.inner) return undefined
    const [gap, mid, out] = lay.axis === 'y'
      ? [boxW(lay.inner), boxW(lay.mid), boxW(lay.outer)] : [boxH(lay.inner), boxH(lay.mid), boxH(lay.outer)]
    // Spanne der Beine: Außenkanten abzüglich Lötkehle, abgesichert über die Padmitten (Beinmitte liegt rund 0,3 mm innen)
    const span = dim.leads && dim.span ? dim.span : dim.span ?? (out - 0.75 + mid + 0.62) / 2
    let best: Row2 | undefined, cost = Infinity
    const pitch = lay.pitch || dim.pitch || 0
    for (const r of ROWS2) {
      const p = n === 3 ? Math.min(Math.abs(pitch - r.pitch), Math.abs(pitch - 2 * r.pitch)) : Math.abs(pitch - r.pitch)
      if (p > 0.045) continue
      if (r.body > mid + 0.2 || r.body < gap - 1.6) continue
      const named = new RegExp(r.name.replace('-', '-?').replace(/^SOIC$/, 'SOIC|SO-?\\d')).test(name) ? -0.35 : 0
      const e = Math.abs(r.span - span) + (r.len[n] ? 0 : 0.25) + named
      if (e < cost) { cost = e; best = r }
    }
    const byName = best && new RegExp(best.name.replace('-', '-?').replace(/^SOIC$/, 'SOIC|SO-?\\d')).test(name)
    if (!best || cost > (byName ? 1.6 : 0.85)) return undefined
    const len = best.len[n] ?? (n / 2 - 1) * pitch + (best.pitch >= 1 ? 1.1 : 0.9)
    return { r: best, len, sure: !!best.len[n] && cost < 0.45 }
  }

  /** Körper eines zweireihigen Gehäuses mit Beinen (Beine stehen über) */
  function gull2(): Box {
    const std = row2()
    const mid = lay.axis === 'y' ? boxW(lay.mid) : boxH(lay.mid)
    if (c.file) {
      // Umrisse mancher Programme enthalten die Beine: dann quer auf den Körper kürzen
      const across = lay.axis === 'y' ? boxW(c.file) : boxH(c.file)
      if (lay.form !== 'dual') return c.file
      const own = dim.l && dim.w && !dim.leads ? acrossOf(dim.l, dim.w) : undefined
      if (across < (own ? own + 0.25 : mid - 0.12) || !own && !std) return c.file
      const w = own ?? std!.r.body
      return lay.axis === 'y' ? boxAt((c.file.minX + c.file.maxX) / 2, (c.file.minY + c.file.maxY) / 2, w, boxH(c.file)) : boxAt((c.file.minX + c.file.maxX) / 2, (c.file.minY + c.file.maxY) / 2, boxW(c.file), w)
    }
    if (lay.form === 'dual' && dim.l && dim.w && !dim.leads) { const w = acrossOf(dim.l, dim.w); return along(w === dim.w ? dim.l : dim.w, w) }
    if (std) return along(std.len, std.r.body)
    if (lay.form === 'dual' && lay.inner) {
      const gap = lay.axis === 'y' ? boxW(lay.inner) : boxH(lay.inner)
      return along((lay.axis === 'y' ? boxH(lay.outer) : boxW(lay.outer)) + 0.3, Math.max(0.6, gap > 2 ? gap - 0.1 : (gap + mid) / 2))
    }
    return dim.l && dim.w && !dim.leads ? oriented(dim.l, dim.w, dim.ordered) : outline(-0.4)
  }
  /** welches der beiden Maße liegt quer zu den Reihen? */
  function acrossOf(a: number, b: number): number {
    const mid = lay.axis === 'y' ? boxW(lay.mid) : boxH(lay.mid), run = lay.axis === 'y' ? boxH(lay.mid) : boxW(lay.mid)
    const ok = (across: number, len: number) => across <= mid + 0.25 && len >= run - 0.3
    // EasyEDA: L längs der Reihe, W quer · KiCad: „3.9x4.9" = quer × längs
    const [first, second] = dim.ordered ? [b, a] : [a, b]
    if (ok(first, second)) return first
    if (ok(second, first)) return second
    return Math.min(a, b)
  }

  /** Körper eines vierseitigen Gehäuses mit Beinen */
  function gull4(): Box {
    const spanX = dim.leads && dim.span ? dim.span : (boxW(lay.outer) - 0.8 + boxW(lay.mid) + 0.65) / 2
    const spanY = dim.leads && dim.span2 ? dim.span2 : (boxH(lay.outer) - 0.8 + boxH(lay.mid) + 0.65) / 2
    const snap = (v: number) => QFP_BODY.reduce((a, b) => Math.abs(b - v) < Math.abs(a - v) ? b : a)
    if (c.file) {
      if (boxW(c.file) < boxW(lay.mid) - 0.1 && boxH(c.file) < boxH(lay.mid) - 0.1) return c.file
      return boxAt((c.file.minX + c.file.maxX) / 2, (c.file.minY + c.file.maxY) / 2, snap(spanX - 2), snap(spanY - 2))
    }
    if (dim.l && dim.w && !dim.leads) return oriented(dim.l, dim.w, dim.ordered)
    return boxAt((lay.outer.minX + lay.outer.maxX) / 2, (lay.outer.minY + lay.outer.maxY) / 2, snap(spanX - 2), snap(spanY - 2))
  }

  /** Körper eines Gehäuses mit Kontakten unter dem Rand (QFN, DFN, SON, LGA) */
  function leadless(): Box {
    if (c.file) return c.file
    const ox = (lay.outer.minX + lay.outer.maxX) / 2, oy = (lay.outer.minY + lay.outer.maxY) / 2
    if (dim.l && dim.w && !dim.leads) {
      if (lay.form !== 'dual') return oriented(dim.l, dim.w, dim.ordered)
      // zwei Reihen: die Gehäusekante liegt kurz hinter der Mitte der Pads
      const edge = (lay.axis === 'y' ? boxW(lay.mid) : boxH(lay.mid)) + 0.15
      const across = Math.abs(dim.l - edge) < Math.abs(dim.w - edge) ? dim.l : dim.w, len = across === dim.l ? dim.w : dim.l
      return lay.axis === 'y' ? boxAt(ox, oy, across, len) : boxAt(ox, oy, len, across)
    }
    // Kontaktkante liegt nahe der Padmitte plus halbe Kontaktlänge; gängige Körper enden auf 0,5 mm
    const side = (mid: number, out: number, ends: boolean) => {
      const v = ends ? Math.min(mid + 0.13, out) : Math.max(out + 0.3, 1)
      const r = Math.round(v * 2) / 2
      return v >= 1.8 && Math.abs(r - v) < 0.2 ? r : v
    }
    const quad = lay.form === 'quad'
    const bw = side(boxW(lay.mid), boxW(lay.outer), quad || lay.axis === 'y'), bh = side(boxH(lay.mid), boxH(lay.outer), quad || lay.axis === 'x')
    // eine einzige Fläche je Seite (PowerPAK, SO-8FL): die Padmitten sagen nichts über den Rand, das Padfeld schon
    const safe = (v: number, out: number) => v < out * 0.6 ? Math.max(0.3, out - 0.25) : v
    return boxAt(ox, oy, safe(bw, boxW(lay.outer)), safe(bh, boxH(lay.outer)))
  }

  // ---------- mechanische Teile ----------
  function mechanical(): PkgInfo | undefined {
    if (/^MOUNTING_WUERTH/.test(lib) || has(/STAND_?-?OFF|SPACER|ABSTANDS|(?:^|[:_])WA-S[A-Z]{2,4}(?=-)|WP-SM[RS]|THREADED_?INSERT/)) {
      const o = outline(0)
      // von der Gegenseite bestückt: nur der Kragen steht über · Außengewinde ragt 6 mm darüber hinaus
      const len = +(name.match(/(?:_|-)(?:H|L)(\d+(?:\.\d+)?)MM/)?.[1] ?? 0)
      const h = lying ? Math.min(boxW(o), boxH(o)) : has(/REVERSE/) ? 1 : len && has(/EXTERNAL/) ? len + 6 : len
      return mk('mech', o, h || 5, 5, 'Abstandsbolzen', { style: 'standoff', hFrom: h ? 'name' : 'est' })
    }
    if (/^HEATSINK/.test(lib) || has(/HEAT_?-?SINK|KUEHLK|KÜHLK/)) {
      const o = outline(1), h = +(name.match(/_H(\d+(?:\.\d+)?)MM/)?.[1] ?? 0)
      return mk('mech', o, h || Math.max(10, Math.min(38, long(o) * 0.8)), 5, 'Kühlkörper', { style: 'heatsink', hFrom: h ? 'name' : 'est' })
    }
    if (/^RF_SHIELD/.test(lib) || has(/(?:^|[:_-])SHIELD(?:ING)?(?:[-_ ]|$)|SHIELD_?(?:CAN|FRAME|CABINET)|(?:^|[:_])EMI_?-?SHIELD/) && !has(/USB|CONN|RJ45/) && !/ARDUINO|FEATHER/.test(full)) {
      const o = outline(0.2)
      return mk('mech', o, long(o) > 30 ? 5 : 3, 5, 'Schirmblech', { style: 'shield' })
    }
    if (has(/TESTPOINT_(?:LOOP|KEYSTONE|BRIDGE)|TEST_?LOOP|(?:^|[:_-])S175\d|KEYSTONE_?50(?:0\d|1\d)|RCU-0C/)) return mk('mech', outline(0.1), has(/SMD|50(?:15|16|19)|S1751|RCU/) ? 1.6 : has(/BRIDGE/) ? Math.max(1.5, (lay.pitch || 2.54) * 0.7) : has(/LOWPROFILE/) ? 2.4 : 6, 100, 'Prüföse', { style: 'loop' })
    if (/^M\d(?:\.\d)?\s*(?:SCHRAUBE|SCREW|螺丝|BOLT)/.test(value) || has(/(?:^|[:_])(?:SCREW|BOLT)_?M\d|M\d(?:\.\d)?螺丝/) && !/TERMINAL|CONNECTOR/.test(lib)) {
      const m = +(text0().match(/M(\d(?:\.\d)?)/)?.[1] ?? 3)
      return mk('mech', boxAt(0, 0, m * 1.9, m * 1.9), m * 0.8, 5, 'Schraube', { style: 'screw' })
    }
    return undefined
  }
  function text0() { return full + ' ' + value }

  // ---------- Steckverbinder ----------
  function connector(): PkgInfo | undefined {
    if (!/^CONNECTOR/.test(lib) && /ATGM336|(?:^|[:_])L[78]6(?:$|[-_ ])|WROOM|WROVER|(?:^|[:_ -])ESP-?(?:01|07|12)|RYLR|(?:^|[:_ -])RFM\d\d|(?:^|[:_ -])NEO-?[678]M|QUECTEL/.test(text)) return undefined
    const conLib = /^(?:CONNECTOR|TERMINALBLOCK|SOCKET|PINHEADER|PINSOCKET)/.test(lib)
    const conName = /^(?:CONN|HDR|IDC|FPC|FFC|USB|RJ45|AUDIO|DC-IN|PWRJACK|TF|SIM|CARD|BAT-CONN|CONNECTOR)[-_]/.test(name)
    const conRef = conName || /^(?:J|P|CN|CON|X|JP|USB|USBC|TB|K|KL|ST|BU|PL|SK|H|HDR|DC|RJ|PJ|SD|TF|SIM|CARD|AUDIO|ANT|RF)$/.test(ref)
    const o = outline(0.6)
    const up = (b: Box) => standing ? undefined : opening(b)
    /** Bibliothek oder Referenz weist das Teil als Stecker aus – erst dann gelten kurze Kürzel wie „PH", „SM02B" oder „1x05" */
    const plug = conLib || conRef && !/^(?:PACKAGE|INDUCTOR|RESISTOR|CAPACITOR|DIODE|MODULE|RF_|SENSOR|RELAY|TRANSFORMER|CONVERTER|CRYSTAL|LED)/.test(lib) && !has(/(?:^|[:_-])(?:SOT|SOIC|T?SSOP|[LT]?QFP|V?QFN|DFN)-?\d/)
    /** Umriss des aufgesteckten Moduls statt des Steckers: zwei Kontaktreihen am Rand einer viel tieferen Fläche */
    const strip = (b: Box): Box => {
      const x = lay.axis === 'x', deep = (q: Box) => x ? boxH(q) : boxW(q)
      if (c.file || lay.form !== 'dual' || n < 16 || deep(b) < deep(lay.outer) * 2.2) return b
      const l = (x ? boxW(lay.outer) : boxH(lay.outer)) + 2.8, w = deep(lay.mid) + 0.2
      return x ? boxAt(cx, cy, l, w) : boxAt(cx, cy, w, l)
    }
    const con = (kind: PkgKind, b: Box, h: number, label: string, style?: PkgStyle, extra: Partial<PkgInfo> = {}) => mk(kind, b, h, kind === 'terminal' ? 40 : 60, label, { style, pitch: lay.pitch || undefined, ...extra })

    if (has(/(?:^|[^A-Z])USB(?![A-Z]*(?:LC|ESD|HUB|PHY|UART|LDO))|CONN_?USB|TYPE-?C[-_ ]?(?:\d|SMD|TH)|(?:^|[:_-])(?:MICRO|MINI)-?_?USB|UX60/) && (conLib || conRef || ref === '' || has(/CONN|RECEPT|PLUG|TYPE-?C|USB[-_ ]?(?:A|B|C|MICRO|MINI|SMD|TH)/)) && n >= 4) {
      const A = has(/USB[-_ ]?(?:2\.0|3\.\d)?[-_ ]?A(?![A-Z0-9])|USB3_A|USB_A|USB-A|A-TYPE|TYPE-?A/), B = has(/USB_B|USB-B(?![A-Z])|USB3_B|TYPE-?B(?![A-Z])/) && !has(/MICRO|MINI/)
      const h = B ? 11 : A ? (standing ? 14 : has(/DUAL|STACKED|2X/) ? 15.6 : 7.1) : has(/MICRO/) ? 2.7 : has(/MINI|UX60/) ? 4 : standing ? 7 : 3.3
      // „USB4120" und „16PLT-H10.0": Buchse steht senkrecht, die Höhe nennt der Wert
      const tall = /USB4(?:120|125_VERT)|16PLT?-H\d/.test(text), told = +(/(?:^|[-_ ])H(\d{1,2}(?:\.\d+)?)(?:$|[-_ ])/.exec(value)?.[1] ?? 0)
      if (tall) return con('usb', o, told > 5 && told < 25 ? told : 10, 'USB-Buchse stehend', undefined, { hFrom: told > 5 && told < 25 ? 'name' : 'est' })
      if (c.file) {
        const open = up(c.file)
        // USB-C, deren Körper quer zur Steckrichtung schmaler ist als die Öffnung lang: Buchse steht auf der Schmalseite
        if (!A && !B && !has(/MICRO|MINI|UX60/) && open !== undefined && (open % 180 ? boxW(c.file) : boxH(c.file)) < 6 && long(c.file) > 7) return con('usb', c.file, 9.1, 'USB-Buchse hochkant', undefined, { open, flat: true })
        return con('usb', c.file, h, 'USB-Buchse', undefined, { open, flat: standing ? undefined : true })
      }
      // Gehäuse reicht von den Signalpads zur Steckseite; dorthin zeigen auch die Haltelaschen
      const [w, len] = B ? [12.1, 16.4] : A ? [14.5, 14] : has(/MICRO/) ? [7.5, 5.6] : has(/MINI|UX60/) ? [7.7, 9.2] : [8.94, 7.35]
      const areas = lay.pins.map(p => p.w * p.h).sort((p, q) => p - q), med = areas[Math.floor(areas.length / 2)]
      const sig = lay.pins.filter(p => p.w * p.h <= med * 1.5), lug = lay.pins.filter(p => p.w * p.h > med * 1.5)
      const mean = (v: typeof sig, k: 'x' | 'y') => v.reduce((q, p) => q + p[k], 0) / Math.max(1, v.length)
      const alongX = Math.max(...sig.map(p => p.x)) - Math.min(...sig.map(p => p.x)) >= Math.max(...sig.map(p => p.y)) - Math.min(...sig.map(p => p.y))
      const box = c.hint && opening(c.hint) !== undefined ? c.hint : undefined
      const dir = box ? opening(box)! : alongX ? (mean(lug, 'y') >= mean(sig, 'y') ? 270 : 90) : mean(lug, 'x') >= mean(sig, 'x') ? 0 : 180
      if (standing) return con('usb', alongX ? boxAt(cx, cy, w, h > 10 ? 6 : 3.3) : boxAt(cx, cy, h > 10 ? 6 : 3.3, w), h, 'USB-Buchse')
      const sx = mean(sig, 'x'), sy = mean(sig, 'y'), back = 0.4
      const b = dir === 270 ? boxAt(cx, sy - back + len / 2, w, len) : dir === 90 ? boxAt(cx, sy + back - len / 2, w, len) : dir === 0 ? boxAt(sx - back + len / 2, cy, len, w) : boxAt(sx + back - len / 2, cy, len, w)
      return con('usb', b, h, 'USB-Buchse', undefined, { open: dir, flat: true, from: 'std' })
    }
    if (has(/HDMI|DISPLAY_?-?PORT|(?:^|[:_])DP_|(?:^|[:_])DVI/) && n >= 10 || plug && lay.smd === 19 && lay.thru === 4) return con('connector', o, has(/MICRO/) ? 2.9 : has(/MINI/) ? 3.2 : has(/VERTICALRIGHTANGLE/) ? 16.4 : has(/DVI/) ? 9.9 : 6, has(/DVI/) ? 'DVI-Buchse' : has(/DISPLAY_?-?PORT|(?:^|[:_])DP_/) ? 'DisplayPort' : 'HDMI-Buchse', 'hdmi', { open: up(o), flat: true })
    if (has(/D-?SUB|(?:^|[:_-])DB-?(?:9|15|25|37|50)(?![0-9])|(?:^|[:_-])DE-?9|HD-?15|(?:^|[:_])VGA/) && n >= 9) return con('connector', o, standing ? 11.5 : 12.5, 'D-Sub', 'dsub', { open: up(o), flat: standing ? undefined : true })
    if (has(/RJ-?(?:9|1[0-4]|2[0-5]|45|50)(?![0-9])|8P8C|[46]P[246]C|MAGJACK|HR911|MODULAR_?JACK|MJ88|ETHERNET/) && n >= 4) return con('rj45', o, standing ? 16 : has(/RJ-?(?:9|1[0-4]|2[0-5])/) ? 12 : 13.5, has(/RJ-?(?:9|1[0-4]|2[0-5])/) ? 'RJ-Buchse' : 'RJ45-Buchse', 'rj', { open: up(o), flat: standing ? undefined : true })
    if (has(/BARREL|DC_?-?JACK|DCJ\d|JACK_DC|DC-?0\d\d[A-Z]?|DC-?IN|POWER_?JACK|PWR_?JACK|FC68\d+|PJ-?0\d\d|MJ-?179|KLDX|(?:^|[:_])DC-(?:TH|SMD)/) && n >= 2 && n <= 8) return con('jack', o, has(/SMD|SMT/) ? 6.5 : standing ? 12 : 11, 'Hohlbuchse', undefined, { open: up(o), flat: true })
    /** Speicherkarte: was über den Bestückbereich hinaus gezeichnet ist, ist die gesteckte Karte – dort sitzt der Schlitz */
    const cardSlot = (): { b: Box; open?: number } => {
      const cr = layerBox(f, '.CrtYd')
      if (boxOk(cr)) for (const l of ['.Fab', 'Dwgs.User']) {
        const d = layerBox(f, l); if (!boxOk(d)) continue
        const over = [d.maxX - cr.maxX, cr.minY - d.minY, cr.minX - d.minX, d.maxY - cr.maxY], best = over.indexOf(Math.max(...over))
        if (over[best] < 0.8) continue
        const g = grown(cr, -0.25)
        return { open: best * 90, b: { minX: Math.max(o.minX, best === 2 ? g.minX : -Infinity), minY: Math.max(o.minY, best === 1 ? g.minY : -Infinity), maxX: Math.min(o.maxX, best === 0 ? g.maxX : Infinity), maxY: Math.min(o.maxY, best === 3 ? g.maxY : Infinity) } }
      }
      return { b: o, open: up(o) }
    }
    if ((lib === 'CONNECTOR_CARD' || !has(/JST|MOLEX/)) && (lib === 'CONNECTOR_CARD' && !has(/MECF|MM70|FMC/) || has(/MICRO_?-?SD|SD_?-?CARD|(?:^|[:_])TF(?:_|-|$)|TFCARD|TF_?CARD|SIM_?-?(?:CARD|SMD|HOLDER)|(?:NANO|MICRO|MINI)-?SIM|(?:^|[:_-])SD(?:_|-|$)|CF_?-?CARD|SMART_?CARD|HYC\d\d-TF|DM3/)) && n >= 6) { const s = cardSlot(); return con('sdcard', s.b, has(/MICRO|TF|NANO|DM3/) ? 1.7 : has(/CF|SMART/) ? 4 : 2.8, 'Speicherkarte', 'card', { open: s.open, flat: true }) }
    if ((lib === 'CONNECTOR_AUDIO' || has(/AUDIO|PHONE_?JACK|JACK_?(?:2\.5|3\.5|6\.35)|PJ-?(?:3|2)\d\d|(?:^|[:_])SJ-?\d?-?\d{3,}|35RA|NMJ|WQP|TRRS|NEUTRIK_N[JMR]|THONK/) && (plug || has(/THONK/)) && !/TERMINAL|PHOENIX/.test(lib)) && n >= 2 && n <= 14) {
      const big = has(/6\.35|NMJ|NJ\d|XLR/) || long(o) > 20
      return con('connector', o, big ? 16 : lay.thru === 0 ? 5 : has(/WQP|THONK|VERTICAL/) ? 9 : 6, 'Klinkenbuchse', 'audio', { open: has(/WQP|THONK/) ? undefined : up(o), flat: has(/WQP|THONK/) || standing ? undefined : true })
    }
    if (/^CONNECTOR_COAXIAL/.test(lib) || has(/U\.?FL|(?:^|[:_-])(?:IPEX|IPX|MHF|SMA|BNC|MMCX|MCX|SMP|SMPM|LEMO|FAKRA|RF-SMD|RF-TH)(?:[-_ ]|$)|COAX|HFL|SMA-?\d{4,}|SUBCLICK/) && (conLib || conRef || /^(?:E|U)?$/.test(ref)) && n >= 1 && (plug || !DIODES[3][0].test(name.replace(/SMA[-_]?\d{4,}/, '')))) {
      if (has(/U\.?FL|IPEX|IPX|MHF|HFL|W\.FL/)) return con('connector', c.file ?? boxAt(cx, cy, Math.min(3.1, boxW(lay.outer)), Math.min(3.0, boxH(lay.outer))), 1.25, 'U.FL-Buchse', 'ufl', { hFrom: 'std' })
      if (has(/BNC/)) return con('connector', o, standing ? 22 : 13.1, 'BNC-Buchse', 'bnc', { open: up(o), flat: standing ? undefined : true })
      const edge = has(/EDGE/)
      return con('connector', o, standing || !lying && !edge && Math.abs(boxW(o) - boxH(o)) < 1 ? (has(/MMCX|MCX/) ? 4.4 : 9.6) : edge ? 3.7 : has(/MMCX|MCX/) ? 2.1 : 7.5, 'Koaxbuchse', 'sma', { open: standing || !lying && !edge && Math.abs(boxW(o) - boxH(o)) < 1 ? undefined : up(o) })
    }
    // „Bus_DDR4_SODIMM…" steht manchmal nur im Wert, die Bauform heißt dann nach der Bestellnummer
    const ram = n > 100 && /SO-?DIMM|DDR\d/.test(value)
    if ((ram || has(/SODIMM|(?:^|[:_-])DIMM|SIMM|(?:^|[:_])SIM(?:30|72)|M\.?2[-_ ]|NGFF|MINI_?-?PCI|PCIE?_|PCIEXPRESS/)) && n > 20) return con('connector', o, has(/M\.?2|NGFF/) ? +(/MDT(\d{3})M/.exec(text + ' ' + Object.values(f.props).join(' ').toUpperCase())?.[1] ?? 420) / 100 : has(/MINI/) ? 4 : ram || has(/SODIMM/) ? +(value.match(/H(\d+(?:\.\d+)?)MM/)?.[1] ?? 5.2) : 11, ram || has(/DIMM|SIM/) ? 'Speichersockel' : 'Kartensockel', 'b2b', { flat: true })
    if (has(/(?:^|[:_-])(?:SATA|SAS)(?:[-_ ]|$)/)) return con('connector', o, 5.4, 'SATA', 'sata', { open: up(o) })
    if (has(/DIN_?41612|MINI-?DIN|DIN-?[3-8](?:P|_|$)|DIN41612/)) return con('connector', o, 11, 'DIN-Steckverbinder', 'din', { open: up(o) })
    if (plug && has(/(?:^|[:_-])C14(?:$|[-_])|IEC_?60?320|KALTGER/)) return con('connector', o, 28, 'Kaltgerätebuchse', 'iec', { open: up(o), flat: true })
    if (has(/BANANA|(?:^|[:_])BU-?\d{4}/)) return con('connector', o, 12, 'Bananenbuchse', 'din', { open: up(o), flat: true })
    if (has(/XT[369]0|AMASS|(?:^|[:_-])MR\d0|MT[36]0/) && n <= 6) { const h = has(/PW|HORIZONTAL|RIGHT|ANGLE/) || lay.thru === 0; return con('xt', o, h ? (has(/[XM][TR]30/) ? 5.2 : has(/XT90/) ? 10.5 : 8.2) : has(/XT90/) ? 20 : 16.5, has(/XT30/) ? 'XT30' : has(/XT90/) ? 'XT90' : has(/XT60|AMASS/) ? 'XT60' : 'Rundkontakt', undefined, { theta: 30, open: h ? up(o) : undefined, flat: h || undefined }) }
    if (has(/POGO|SPRING_?-?(?:PIN|CONTACT)/)) return con('connector', o, 4, 'Federkontakt', 'pogo')
    if (has(/FPC|FFC|(?:^|[:_])(?:HIROSE_)?FH(?:12|19|26|34|35|41|52)|0\.5K-|AFC\d\d|TE_[0-9-]*84953|502250|505110|200528|52271|687\d{9}|TF31/) && n >= 4) {
      const v = has(/VERTICAL|(?:^|[^A-Z])ZIF_?V/)
      const fine = has(/FH26|FH35|FH41|502250|0\.3(?:MM|SH|$)/) || lay.pitch > 0 && lay.pitch < 0.35
      return con('connector', o, v ? 5.5 : fine ? 1 : has(/84953|TE_/) ? 2.6 : lay.pitch >= 0.9 ? 2.5 : 2, 'FFC/FPC', 'fpc', { open: v ? undefined : foilSide(o), flat: v ? undefined : true })
    }
    // Klemmen und Stecksysteme
    if (/^(?:TERMINALBLOCK|CONNECTOR_PHOENIX)/.test(lib) || has(/TERMINAL_?-?BLOCK|SCREW_?-?TERMINAL|(?:^|[:_])CON_\d+_SCREW|(?:^|[:_-])(?:KF|DG|WJ|MX|HB|JM|XY|LW)-?\d{3,4}|PHOENIX|MKDS|MSTB|(?:^|[:_])MC[V0]?[-_ ]?1\.5|MCV_|PT-1\.5|SPT_|AK\d{3}|WAGO|(?:^|[:_])23[56]-|(?:^|[:_])260\d-|2EDG|15EDG|MC0000\d\d/) && n >= 1 || conTerminal()) {
      if (has(/REDCUBE|M\d_?SCREW/)) return con('terminal', o, 7, 'Schraubanschluss', 'screw')
      if (has(/MSTB|(?:^|[:_])MC[V0]?[-_ ]?1\.5|MCV|CONTACT_MC|EDG|KF2EDG|CONNECTOR_PHOENIX_M/)) {
        const v = has(/MSTBVA?|MCVW?|VERTICAL|EDGV|EDGVC/), small = has(/MC[V0]?[-_ ]|CONTACT_MC|3\.81|3\.5(?:0|_|$)/)
        return con('terminal', o, small ? (v ? 9.2 : 7.6) : v ? 12 : 8.6, 'Steckklemme', 'plug', { open: v ? undefined : up(o), flat: v ? undefined : true, hFrom: 'std' })
      }
      const spring = has(/WAGO|SPT|SPRING|PTSA|KF235|KF236|DG235|DG236|(?:^|[:_])23[56]-|260\d|KF141|PUSH/)
      const p = lay.pitch || 5
      const h = has(/SPT/) ? (/_5(?:_|-)/.test(name) ? 24 : 14.4) : spring ? (p < 3 ? 6 : 13) : has(/ALTECH|AK300/) ? 12.6 : has(/HB9500/) ? 16.8 : has(/MKDS[-_ ]?5(?![.,]?0?8)(?:$|[-_/ ])/) ? 21.5 : p > 7 ? 15 : p < 4 ? (has(/MPT|PT-/) ? 8.5 : 9) : has(/PT-|MKDS-3/) ? 13 : 10.2
      return con('terminal', o, h, spring ? 'Federklemme' : 'Schraubklemme', spring ? 'spring' : 'screw', { open: has(/SPT_[0-9.]+_\d+-V-/) ? undefined : openSide(o) })
    }
    // Wannenstecker vor den Stiftleisten: sie heißen ebenfalls „Header"
    if (has(/(?:^|[:_-])IDC|BOX_?-?HEADER|SHROUDED|(?:^|[:_-])(?:DC3|BH-|BHR-|MINITEK)/) && n >= 6) return con('header', o, lay.pitch > 0 && lay.pitch < 1.6 ? 5.6 : 9.1, 'Wannenstecker', 'shroud', { flat: lying || undefined, open: lying ? up(o) : undefined })
    if (has(/DIP_?-?SOCKET|SOCKET_?DIP|IC_?-?SOCKET/) && n >= 6) return mk('tht', o, 4.3, 60, 'IC-Sockel', { style: 'dipSocket' })
    if (has(/PLCC/) && (has(/SOCKET/) || lay.thru > 8)) return mk('tht', o, 4.5, 60, 'PLCC-Sockel', { style: 'dipSocket' })
    if (/^SOCKET/.test(lib) || has(/(?:^|[:_])(?:PGA|ZIF)/) && lay.thru > 8) return mk('tht', o, has(/ZIF/) ? 12 : 5, 60, 'Sockel', { style: 'dipSocket' })
    // Teilenummer oder Beschreibung sagen Buchse, auch wenn die Bauform nur „HEADER" heißt (Sullins PPPC/PPTC, Samtec SSW/SSQ/ESQ)
    const about = Object.entries(f.props).filter(([k]) => /^(?:DESCRIPTION|MPN|MANUFACTURER.?PART.*|PART.?NUMBER|MFR.*)$/i.test(k)).map(([, v]) => v.toUpperCase()).join('|')
    const socketNo = has(/HDR|HEADER/) && !has(/PIN_?-?HEADER|PINHD/) && /(?:^|\|)(?:PPPC|PPTC|SSW-|SSQ-|ESQ-)|(?:HEADER|HDR) (?:FMAL|FEMALE)|(?:^|\|)FEMALE/.test(about + '|' + value)
    if (/^CONNECTOR_PINSOCKET/.test(lib) || has(/PIN_?-?SOCKET|SOCKET_?STRIP|FEMALE|(?:^|[:_-])HDR-?F|(?:^|[:_-])FH-?\d|SAMTEC_(?:HLE|SSW|SSQ|CLP|SMM)|PM254-|HEADER-?F|(?:^|[:_])HDR-(?:TH|SMD)_.*-F(?:[-_]|$)|(?:^|[:_])HDR\d+X\d+-F$/) || socketNo) return pins(true)
    if (/^CONNECTOR_PINHEADER/.test(lib) || has(/PIN_?-?HEADER|(?:^|[:_-])HDR|(?:^|[:_ -])HEADER|(?:^|[:_])(?:PIN_?ARRAY|PINHEAD|PINHD|MA\d\d-\d|PLS-|PH1-|CONN_\d\dX\d\d)|SAMTEC_(?:TSW|TSM|FTS|FTSH|TMM|LTMM|HTSW)|WR-PHD|HARWIN_M20-|(?:^|[:_])2\.54-?\d?[\*X]\d+P?/) && !has(/JST|MOLEX|SHROUD|WR-MM|HIROSE|HARWIN_(?!M20)|HARTING/)) return pins(false)
    // Rast- und Steckersysteme
    const jst = has(/JST|MOLEX|PICOBLADE|PICO-?(?:CLASP|LOCK|SPOX)|MICRO-?FIT|MINI-?FIT|STOCKO|TJC3|WAFER|QWIIC|STEMMA|GROVE|HIROSE_DF(?!12|17|30|40)|MATE-?N-?LOK|(?:^|[:_])JWT_|HPM-/) || /^CONNECTOR_(?:TE|JAE|JST|HARWIN|STOCKO|ZHAOXING|JUSHUO)/.test(lib) && lay.thru > 0 || plug && has(/(?:^|[:_-])(?:XH|PH|ZH|GH|SH|EH|VH|SUR|PUD|ACH|XA)(?:[-_ ]?\d|[-_ ]?(?:AW?|K|SM|TB|SRSS)?(?:[-_]|$))|(?:^|[:_-])(?:B|S|BM|SM)\d+B[-_A-Z]|(?:^|[:_])KK[-_ ]?\d|HX\d{5}|(?:^|[:_-])HC-(?:0\.8|1\.0|1\.25|1\.5|2\.0)|1\.25-\d+P|A?\d{4}-?WR?(?:[-_]|$)|(?:^|[:_-])WTB|A2501|A2001|A1251|A1001|SEEED|HOLTEK|HARTING|HARWIN/)
    if (jst && (n >= 2 || has(/HPM-/)) && !has(/SLIMSTACK/)) {
      const v = standing || has(/(?:^|[:_])B\d+B|BM\d+B|53398|22-?27-?20|KK/) || !lying && !has(/(?:^|[:_])S\d+B|SM\d+B|53261|WR(?:_|$)/) && opening(o) === undefined
      const p = lay.pitch
      const h = has(/MINI-?FIT/) ? (v ? 13 : 9.8) : has(/MICRO-?FIT/) ? (v ? 9.9 : 7) : has(/KK/) ? 11.7 : has(/PICOBLADE|A1251|53398|53261/) ? (v ? 4.7 : 3.4) : has(/STOCKO/) ? 14.4 : has(/SLIMSTACK/) ? 1.15 : has(/PICOFLEX/) ? 7
        : has(/JST_EH|(?:^|[:_-])EH[-_]?\d?/) ? (v ? 7 : 4.2) : has(/HPM-/) ? 14.5
        : has(/(?:^|[:_-])VH/) || p > 3.5 ? (v ? 9.5 : 9.5) : p > 2.2 ? (v ? 7 : 6.1) : p > 1.7 ? (v ? 6 : 4.9) : p > 1.3 ? (v ? 4.5 : 3.7) : p > 1.1 ? 4.25 : p > 0.9 ? (v ? 4.3 : 2.95) : 1.5
      return con('connector', o, h, has(/JST|(?:^|[:_-])(?:XH|PH|ZH|GH|SH|EH|VH)/) ? 'JST-Stecker' : has(/MOLEX|PICO|KK|FIT/) ? 'Molex-Stecker' : 'Wire-to-Board', p && p < 0.75 ? 'b2b' : 'jst', { flat: v ? undefined : true, open: v ? undefined : up(o) })
    }
    if (has(/BOARD_?-?TO_?-?BOARD|(?:^|[:_-])(?:B2B|BTB|MEZZ)|DF40|DF12|(?:^|[:_])FX\d|AXK|AXT|HSEC|MECF|MM70|(?:^|[:_-])FMC|SLIMSTACK|SEAM|SEAF|EDGERATE|MICROMATE|MICROPOWER|LSHM|QSH|QTH|ERM8|ERF8|WP7B|GB042|TANG_?PRIMER/) && n >= 6) return con('connector', strip(o), +(name.match(/DF40[A-Z]*[_(](\d\.\d)[_)]/)?.[1] ?? 0) || has(/DF40|AXK|AXT|SLIMSTACK|WP7B|GB042/) ? +(name.match(/DF40[A-Z]*[_(](\d\.\d)[_)]/)?.[1] ?? 1.3) : has(/HSEC|SEAM/) ? 8 : 4.5, 'Board-to-Board', 'b2b')
    if (/^CONNECTOR_PIN$/.test(lib) || has(/(?:^|[:_])PIN_D\d/)) return con('connector', o, 6.3, 'Lötstift', 'pogo')
    if (has(/FASTON|BLADE|FLACHSTECKER|SPADE|6\.35X0\.8|KEYSTONE_12\d\d/) && !has(/FUSE/)) return con('connector', o, 8, 'Flachstecker', 'blade')

    // „1X05", „2x10" allein sagt nur bei Rastermaß 2,54 / 2,0 / 1,27 mm etwas aus
    const loose = !/^CONNECTOR_/.test(lib) && plug && [2.54, 2, 1.27].some(p => Math.abs(p - lay.pitch) < 0.06) && has(/(?:^|[:_-])\d{1,2}X\d{1,2}(?:$|[-_/P])/)
    if (loose) return pins(false)
    if (!conLib && !(conRef && !LEADLESS.test(full) && !has(/SOT|SOIC|SOP|QFP|(?:^|[:_-])DIP/))) return undefined
    if (!conLib && !conName && !/^(?:J|P|CN|CON|X|JP|USB|TB|KL|ST|BU|PL|HDR|H)$/.test(ref)) return undefined
    // ---- Stecker ohne sprechenden Namen: erst die Beschreibung aus Schaltplan oder Bibliothek … ----
    const says = conLib ? '' : normName(`${f.props.Description ?? ''} ${f.descr ?? ''}`)
    if (/RJ-?45|MAGJACK|ETHERNET (?:JACK|CONN)/.test(says) && n >= 8 && Math.min(boxW(o), boxH(o)) > 12) return con('rj45', o, 13.5, 'RJ45-Buchse', 'rj', { open: up(o), flat: true })
    if (/HDMI/.test(says) && n >= 19) return con('connector', o, 6, 'HDMI-Buchse', 'hdmi', { open: up(o), flat: true })
    // ---- … dann Anordnung und Raster ----
    const drill = medianDrill()
    if (lay.thru === n && (lay.form === 'row' || lay.form === 'dual' || lay.form === 'two' || lay.form === 'grid')) {
      const p = lay.pitch
      const grid254 = Math.abs(p - 2.54) < 0.06 || Math.abs(p - 2) < 0.04 || Math.abs(p - 1.27) < 0.04
      if (grid254 && drill <= 1.25 && (!c.file || short(o) < p * 2.6)) return pins(false)
      if (p > 2.2 && p < 2.6) return con('connector', o, 7, 'Steckverbinder', 'jst')
      if (p > 1.4 && p < 2.2) return con('connector', o, 6, 'Steckverbinder', 'jst')
    }
    if (lay.smd === n && lay.pitch > 0 && lay.pitch < 0.75 && n > 12) {
      const both = lay.form === 'dual' && lay.pins.filter(p => (lay.axis === 'y' ? p.x : p.y) < (lay.axis === 'y' ? cx : cy)).length > n * 0.3
      return con('connector', o, both ? 2 : 2.2, 'Steckverbinder', both ? 'b2b' : 'fpc', both ? {} : { flat: true, open: up(o) })
    }
    return con('connector', o, lay.thru ? Math.max(5, Math.min(12, short(o) * 0.9)) : 3, 'Steckverbinder', 'box', { open: up(o) })
  }
  /** Reihe mit weitem Raster und großen Bohrungen: Klemme */
  function conTerminal(): boolean {
    if (!/^(?:J|P|CN|CON|X|TB|KL|K)$/.test(ref) || lay.form !== 'row' && lay.form !== 'two' || lay.thru !== n || n > 24) return false
    // K steht für Klemme, aber auch für Taste (Key) und Relais
    if (/^(?:CONNECTOR_(?!PHOENIX|WAGO)|BUTTON_SWITCH|RELAY)/.test(lib) || has(/(?:^|[:_-])(?:SW|KEY|SWITCH|TACT)(?:[-_ ]|$)|CHERRY|KAILH/)) return false
    return lay.pitch >= 3.45 && lay.pitch <= 10.3 && medianDrill() >= 0.95 && !has(/JST|MOLEX|HEADER|HDR|USB|JACK|DF\d\d|MATE-?N-?LOK|HPM-|JWT|VH3|XT\d0/)
  }
  function medianDrill(): number {
    const d = lay.pins.map(p => p.p.drill ? Math.min(p.p.drill.d, p.p.drill.w ?? p.p.drill.d) : 0).filter(v => v > 0).sort((a, b) => a - b)
    return d.length ? d[Math.floor(d.length / 2)] : 0
  }
  /** Drahteinführung einer Klemme. In der KiCad-Bibliothek zeigt sie immer nach unten (+y der Draufsicht; an allen STEP-Modellen
   *  nachgemessen). Sonst die Seite, auf der der Körper deutlich weiter über die Pins steht; bei fast mittigen Pins bleibt sie
   *  offen – dann entscheidet beim Gehäuse die nächste Platinenkante. */
  function openSide(b: Box): number | undefined {
    if (/^(?:TERMINALBLOCK|CONNECTOR_PHOENIX|CONNECTOR_WAGO)/.test(lib)) return f.side === 'bottom' ? 90 : 270
    const o = lay.mid, [p, m] = lay.axis === 'x' ? [b.maxY - o.maxY, o.minY - b.minY] : [b.maxX - o.maxX, o.minX - b.minX]
    return Math.abs(p - m) < 1.5 ? undefined : lay.axis === 'x' ? (p > m ? 270 : 90) : p > m ? 0 : 180
  }
  /** Folienstecker: die Folie steckt quer zur Kontaktreihe, auf der Seite der (größeren) Haltepads */
  function foilSide(b: Box): number | undefined {
    const areas = lay.pins.map(p => p.w * p.h).sort((p, q) => p - q), med = areas[Math.floor(areas.length / 2)]
    const sig = lay.pins.filter(p => p.w * p.h <= med * 1.4), lug = lay.pins.filter(p => p.w * p.h > med * 1.4)
    const mean = (v: typeof sig, k: 'x' | 'y') => v.reduce((q, p) => q + p[k], 0) / v.length
    const span = (k: 'x' | 'y') => Math.max(...sig.map(p => p[k])) - Math.min(...sig.map(p => p[k]))
    const k = span('x') >= span('y') ? 'y' : 'x', d = lug.length ? mean(lug, k) - mean(sig, k) : 0
    if (Math.abs(d) > 0.15) return k === 'y' ? (d > 0 ? 270 : 90) : d > 0 ? 0 : 180
    const g = opening(b)
    return g === undefined || (g % 180 === 90) === (k === 'y') ? g : undefined
  }
  /** Stift- und Buchsenleisten */
  function pins(female: boolean): PkgInfo {
    const smd = lay.thru === 0, m = name.match(/(?:^|[^0-9])(\d{1,2})X(\d{1,3})(?![0-9])/)
    const grid = [2.54, 2, 1.27, 1]
    // das Raster im Namen gilt für die ganze Leiste; versetzte SMD-Pads liegen je Seite doppelt so weit auseinander
    const named = dim.pitch !== undefined ? grid.find(g => Math.abs(g - dim.pitch!) < 0.05) : undefined
    const p = named ?? (lay.pitch || 2.54)
    const count = m && +m[1] * +m[2] === n ? [Math.min(+m[1], +m[2]), Math.max(+m[1], +m[2])] : undefined
    const rows = count ? count[0] : lay.form === 'row' || lay.form === 'two' ? 1 : 2
    // Richtung der Leiste: bei zwei Pads entscheidet, in welcher Richtung ihr Abstand dem Raster entspricht
    let axis = lay.axis
    if (n === 2 && smd) axis = rows === 2 ? (lay.axis === 'x' ? 'y' : 'x') : Math.abs(boxH(lay.mid) - p) < 0.1 ? 'y' : Math.abs(boxW(lay.mid) - p) < 0.1 ? 'x' : lay.axis
    if (n === 2 && !smd && m && +m[1] === 2 && +m[2] === 1) axis = lay.axis === 'x' ? 'y' : 'x'
    const step = p > 2.3 ? 0 : p > 1.6 ? 1 : p > 1.1 ? 2 : 3
    // Buchsenleiste, deren Körper nur auf einer Seite weit über die Stifte hinausragt: sie liegt, auch wenn der Name es nicht sagt
    const lies = (): boolean => {
      if (!female || smd || standing || !c.file) return false
      const [q1, q2] = axis === 'x' ? [lay.outer.minY - c.file.minY, c.file.maxY - lay.outer.maxY] : [lay.outer.minX - c.file.minX, c.file.maxX - lay.outer.maxX]
      return Math.max(q1, q2) > 4.5 && Math.min(q1, q2) < 1.5
    }
    const flat = lying || lies()
    const h = female
      ? smd ? [7.4, 4.4, 4.5, 2.25][step] : flat ? p * rows : [8.5, 5.6, 4.4, 2.1][step]
      : smd && !flat ? [9.3, 6.0, 4.1, 3.8][step] : flat ? [p * rows, p * rows, rows > 1 ? 3.4 : 2.1, rows > 1 ? 2.3 : 1.3][step] : [8.54, 6.0, 4.0, 4.8][step]
    const put = (l: number, w: number) => axis === 'x' ? boxAt(cx, cy, l, w) : boxAt(cx, cy, w, l)
    const run = (axis === 'x' ? boxW(lay.mid) : boxH(lay.mid)) + p, cross = axis === 'x' ? boxH(lay.mid) : boxW(lay.mid)
    let b = put(Math.max(p, run), smd ? p * rows : Math.max(p * rows, cross + p))
    if ((c.file || flat && c.hint) && (female || flat)) b = c.file ?? c.hint!
    let open: number | undefined
    if (flat) {
      open = opening(c.file ?? c.hint ?? b)
      // abgewinkelt: die Stifte beginnen in den Bohrungen und ragen vorn aus dem Körper
      if (!female) {
        const reach = [10.04, 7.2, 5.4, 3.2][step], o = lay.mid, t = p * 0.13
        const dir = open ?? (axis === 'x' ? 270 : 0)
        const inner = { minX: o.minX - t, maxX: o.maxX + t, minY: o.minY - t, maxY: o.maxY + t }
        const across = (rows - 1) * p
        if (dir === 0) b = { ...inner, maxX: o.minX + across + reach }
        else if (dir === 180) b = { ...inner, minX: o.maxX - across - reach }
        else if (dir === 90) b = { ...inner, minY: o.maxY - across - reach }
        else b = { ...inner, maxY: o.minY + across + reach }
        if (axis === 'y') { b.minY = o.minY - p / 2; b.maxY = o.maxY + p / 2 } else { b.minX = o.minX - p / 2; b.maxX = o.maxX + p / 2 }
        open = dir
      }
    }
    return mk(female ? 'socket' : 'header', b, h, 60, female ? 'Buchsenleiste' : 'Stiftleiste', { pitch: p, flat: flat || undefined, open, from: 'std', hFrom: smd && flat ? 'est' : 'std' })
  }

  // ---------- Transistorgehäuse ----------
  function transistor(): PkgInfo | undefined {
    const o = outline(0.2)
    if (lay.thru >= 2) {
      const flat = lying || has(/TABDOWN|TABUP/) || undefined
      if (has(/TO-?92|SOT-?54|(?:^|[:_])SOD-70|TO-?226|TO-?237|E-?LINE/) && n <= 4) return mk('to92', o, flat ? 3.8 : has(/TO-?92L|MOD/) ? 10.5 : has(/MINI|FLAT|E-?LINE/) ? 5 : 7.3, 200, 'TO-92', { flat, hFrom: 'std' })
      if (has(/[TD]O-?(?:220|262|273|281)|(?:^|[:_])(?:SOT-?(?:78|186)|PENTAWATT|MULTIWATT|TO-?220)/)) return mk('to220', o, flat ? 4.6 : has(/262/) ? 13.4 : 18.8, 3, 'TO-220', { style: has(/220F|FP|FULL|SOT-?186/) ? 'full' : 'to220', flat, hFrom: 'std' })
      if (has(/[TD]O-?(?:247|3P|218|268|274)|SOT-?(?:93|199|429)|MAX247/)) return mk('to220', o, flat ? 5 : has(/3P|218|SOT-?(?:93|199)/) ? 22.5 : 25.3, 1.5, has(/3P/) ? 'TO-3P' : 'TO-247', { style: 'to247', flat, hFrom: 'std' })
      if (has(/TO-?264|SOT-?340/)) return mk('to220', o, flat ? 5 : 28.5, 1, 'TO-264', { style: 'to264', flat, hFrom: 'std' })
      if (has(/TO-?(?:126|225)|SOT-?32(?![0-9])|SOT-?82/)) return mk('to220', o, flat ? 3 : 14, 10, 'TO-126', { style: 'to126', flat, hFrom: 'std' })
      if (has(/TO-?251|IPAK|SOT-?533/)) return mk('to220', o, flat ? 2.3 : 9, 3, 'TO-251', { style: 'to251', flat, hFrom: 'std' })
      if (has(/TO-?3(?![0-9P])|SOT-?3_/) && !has(/TO-?3P/)) return mk('tht', o, 9, 2, 'TO-3', { style: 'can', hFrom: 'std' })
      if (has(/TO-?(?:5|8|11|12|18|33|38|39|46|52|72|78|99|100)(?![0-9])/)) return mk('tht', o, has(/TO-?(?:18|72)(?![0-9])/) ? 10.3 : has(/TO-?46/) ? 7.2 : has(/TO-?52/) ? 8.8 : has(/TO-?8(?![0-9])/) ? 13.2 : 11.5, 100, name.match(/TO-?\d+/)?.[0] ?? 'Metallgehäuse', { style: 'can', hFrom: 'est' })
    }
    if (lay.thru === 0) {
      const d2 = has(/TO-?263|D2-?PAK|SOT-?404|SOT-?426|DDPAK/), d3 = has(/TO-?268|D3-?PAK/)
      const tab = d2 || d3 || n < 3 || n > 8 || !/^(?:Q|T|U|D|IC|VR|V|M)$/.test(ref) || LEADLESS.test(full) || has(/SOT|SOIC|SOP/) ? undefined : powerTab()
      if (tab) return dpak(tab > 8.3 ? [14.95, 10.0, 4.5] : [9.9, 6.5, 2.35], tab > 8.3 ? 'D2PAK' : 'DPAK')
      if (d2 || d3 || has(/TO-?252|(?:^|[^A-Z0-9])D-?PAK|SOT-?428|ATPAK|TO-?228|HRP7/) && !has(/TO-?263/)) return dpak(d3 ? [18.9, 15.9, 5.0] : d2 ? [14.95, 10.0, 4.5] : [9.9, 6.5, 2.35], d3 ? 'D3PAK' : d2 ? 'D2PAK' : 'DPAK')
    }
    return undefined
  }

  /** große Fahne auf einer Seite, kleine Beine auf der anderen: Breite der Fahne */
  function powerTab(): number | undefined {
    const s = [...lay.pins].sort((p, q) => q.w * q.h - p.w * p.h), big = s[0], rest = s.slice(1)
    if (big.w * big.h < 5 * rest[0].w * rest[0].h || Math.min(big.w, big.h) < 4.5) return undefined
    const side = (v: (p: typeof big) => number, half: number) => rest.every(p => v(p) > v(big) + half) || rest.every(p => v(p) < v(big) - half)
    return side(p => p.x, big.w / 2) ? big.h : side(p => p.y, big.h / 2) ? big.w : undefined
  }

  /** DPAK-Familie: der Umriss reicht vom Ende der Beine bis zur Fahne */
  function dpak([len, wid, h]: [number, number, number], label: string): PkgInfo {
    let b = c.file
    if (!b) {
      const big = [...lay.pins].sort((p, q) => q.w * q.h - p.w * p.h)[0]
      // Fahne steht vorn etwa 0,2 mm im großen Pad; von dort reicht das Teil bis zum Ende der Beine
      if (lay.axis === 'y') b = big.x > cx ? { minX: big.x + big.w / 2 - 0.3 - len, maxX: big.x + big.w / 2 - 0.3, minY: big.y - wid / 2, maxY: big.y + wid / 2 } : { minX: big.x - big.w / 2 + 0.3, maxX: big.x - big.w / 2 + 0.3 + len, minY: big.y - wid / 2, maxY: big.y + wid / 2 }
      else b = big.y > cy ? { minY: big.y + big.h / 2 - 0.3 - len, maxY: big.y + big.h / 2 - 0.3, minX: big.x - wid / 2, maxX: big.x + wid / 2 } : { minY: big.y - big.h / 2 + 0.3, maxY: big.y - big.h / 2 + 0.3 + len, minX: big.x - wid / 2, maxX: big.x + wid / 2 }
    }
    return mk('dpak', b, h, 3, label, { from: c.file ? 'file' : 'std', hFrom: 'std' })
  }

  // ---------- IC-Gehäuse ----------
  function icPackage(): PkgInfo | undefined {
    if (lay.thru === 0 && n >= 3) {
      if (has(/BGA|WLCSP|(?:^|[^A-Z])CSP|WLP|DSBGA|(?:^|[:_])PGA|UCSP/) && !has(/LFCSP/)) {
        const own = /BGA(\d{1,2}(?:\.\d)?)X(\d{1,2}(?:\.\d)?)-\d{2,}/.exec(name)
        const b = c.file ?? (dim.l && dim.w ? oriented(dim.l, dim.w, dim.ordered) : own && +own[1] > boxW(lay.mid) ? boxAt(cx, cy, +own[1], +own[2]) : boxAt(cx, cy, boxW(lay.outer) + (lay.pitch || 0.5) * 0.7, boxH(lay.outer) + (lay.pitch || 0.5) * 0.7))
        const chipScale = has(/CSP|WLP|DSBGA/) || lay.pitch > 0 && lay.pitch <= 0.45
        return mk('bga', b, has(/(?:LINEAR|ANALOG)_(?:F?C?)BGA|LTM\d{4}/) ? 4.9 : has(/WLCSP|DSBGA|WLP|UCSP|X2?CSP/) ? 0.6 : has(/FCB?GA|FCPBGA/) ? 2.5 : has(/[UVW]FBGA|UCBGA/) || chipScale ? 1.0 : has(/TFBGA/) ? 1.2 : area(b) > 350 ? 2.0 : area(b) < 40 ? 1.1 : 1.4, 80 / Math.sqrt(area(b)), 'BGA')
      }
      if (has(/SOT-?223|SC-?73|TO-?261/)) return tabbed('SOT-223', [6.5, 3.5], 1.8, 30)
      if (has(/SOT-?89|SC-?62|TO-?243/)) return tabbed('SOT-89', [4.5, 2.5], 1.6, 30)
      if (has(/PLCC|QFJ|(?:^|[^A-Z])LCC(?![A-Z])/) && !has(/SOCKET/) && n >= 18) { const b = c.file ?? boxAt(cx, cy, boxW(lay.outer) - 0.6, boxH(lay.outer) - 0.6); return mk('gullwing', b, 4.4, 250 / Math.sqrt(area(b)), 'PLCC', { style: 'jlead' }) }
      if (has(/SOJ/)) { const b = gull2(); return mk('gullwing', b, 3.5, 250 / Math.sqrt(area(b)), 'SOJ', { style: 'jlead' }) }
      if (has(/SMDIP|DIP.*SMD|SMD_?-?DIP|(?:^|[:_-])DIP-?\d+.*(?:SMD|SURFACE)/)) { const b = gull2(); return mk('gullwing', b, 3.7, 250 / Math.sqrt(area(b)), 'SMD-DIP', { style: 'dip' }) }
      // flache Leistungsgehäuse mit Anschlüssen bündig am Körper
      if (has(/LFPAK|POWERPAK|(?:^|[^A-Z])PQFN|TDSON|TSDSON|SUPERSO-?8|HSOF|TOLL|TO-?277|DIRECTFET|POWERDI-?(?:5|3333)|(?:^|[^A-Z])PDFN|DFN-?5X6|SO-?8FL|WDFN8|POWER33|POWER56|SON-?5X6|SOP-?ADVANCE|(?:^|[:_])TPH[1-9R][R\d]\d{2,3}[A-Z]/)) {
        const b = c.file ?? leadless()
        return mk('qfn', b, has(/HSOF|TOLL/) ? 2.3 : has(/LFPAK88/) ? 1.65 : has(/DIRECTFET/) ? 0.65 : has(/TO-?277/) ? 1.25 : 1.05, 10, has(/LFPAK/) ? 'LFPAK' : has(/TOLL|HSOF/) ? 'TOLL' : has(/DIRECTFET/) ? 'DirectFET' : 'Leistungs-SMD', { style: has(/DIRECTFET/) ? 'metal' : 'power', from: c.file ? 'file' : dim.l ? 'name' : 'est', hFrom: 'std' })
      }
      if (LEADLESS.test(full)) {
        const b = leadless()
        const h = has(/X[12]?[QD]FN|X[12]?SON|XSON|SOT-?(?:8|9|1)\d\d/) ? 0.5 : has(/U[QD]FN|USON|HUSON|MICROPAK|UTDFN/) ? 0.6 : has(/W[QD]FN|WSON|TQFN|TDFN/) ? 0.8 : has(/LGA/) ? 1.0 : 0.95
        return mk('qfn', b, h, 60 / Math.sqrt(area(b)), name.match(/([UVWXTLHP]{0,2}[QD]FN|[UVWX]?SON|LGA|LFCSP)-?\d*/)?.[0] ?? 'QFN', { style: has(/LGA/) ? 'lga' : undefined, from: c.file ? 'file' : dim.l ? 'name' : 'est', hFrom: 'std' })
      }
      if (has(/QFP/)) {
        const b = gull4(), low = has(/TQFP|VQFP/), old = has(/(?:^|[^A-Z])[PMH]?QFP/) && !has(/[LTVH]QFP/)
        return mk('gullwing', b, low ? 1.2 : old ? (long(b) <= 14.5 ? 2.45 : long(b) <= 20.5 ? 3.2 : 4.1) : 1.6, (lay.ep.length ? 120 : 250) / Math.sqrt(area(b)), name.match(/[A-Z]{0,2}QFP-?\d*/)?.[0] ?? 'QFP', { from: c.file ? 'file' : dim.l ? 'name' : 'std', hFrom: 'std' })
      }
      const so = name.match(/(?:^|[^A-Z])((?:[HE]?T?S?SOP|E?TSSOP|HTSSOP|HSOP|HSOIC|SOIC|SOP|MSOP|VSSOP|QSOP|TSOP|PSOP|SO|SOT|TSOT|SC|MICRO|SUPERSOT|SOT-?CN|DSO|PG-DSO|SSOT|VSOF|HVSOF|SOTFL|USV|UF6|ES6|SMT\d|TSMT\d|SM8|MINI-?SO)-?_?\d+[A-Z]?(?:-\d+)?)/)
      if (so && n <= 100 || has(/^PACKAGE_(?:SO|TO_SOT_SMD):/)) {
        if (lay.form === 'dual' || lay.form === 'other' || lay.form === 'grid' || lay.form === 'quad') return gullwing(so?.[1].replace(/_/g, '-'))
      }
    }
    // DIP: zwei Reihen im Abstand 7,62 mm und mehr
    if (lay.thru >= 4 && lay.thru >= n - 1 && (has(/(?:^|[^A-Z])(?:P|C|S|E)?DIP(?![A-Z])|PDIP|DIL/) || /^(?:U|IC|OK|Q|N|A|VO|ISO)$/.test(ref) && lay.form === 'dual' && Math.abs(lay.pitch - 2.54) < 0.06)) {
      const row = lay.axis === 'y' ? boxW(lay.mid) : boxH(lay.mid)
      if (row > 5) {
        // Sockel plus Baustein: etwa 5 mm Sockel und 3,5 mm Gehäuse
        if (has(/SOCKET/)) return mk('tht', c.file ?? along((n / 2) * (lay.pitch || 2.54), row + 2.5), 8.5, 60, 'DIP im Sockel', { style: 'dipSocket', from: c.file ? 'file' : 'std' })
        const b = c.file ?? along((n / 2 - 1) * (lay.pitch || 2.54) + 2.2, Math.max(4, row - 1.3))
        return mk('tht', b, has(/ESIP|SIP/) ? 11 : 3.9, 60, 'DIP', { style: 'dip', from: c.file ? 'file' : 'std', hFrom: 'std' })
      }
    }
    if (lay.thru >= 3 && (has(/(?:^|[^A-Z])(?:E|Z)?SIP-?\d|^PACKAGE_SIP/) || lay.form === 'row' && /^(?:U|IC)$/.test(ref))) return mk('tht', outline(0.4), has(/STK/) ? 40 : has(/ESIP/) ? 11.4 : has(/SSR/) ? 31.6 : n > 11 && long(outline(0.4)) > 22 ? 22 : n > 9 ? 12 : 7.7, 50, 'SIP', { style: 'sip' })
    return undefined
  }

  function tabbed(label: string, size: [number, number], h: number, th: number): PkgInfo {
    let b = c.file ?? along(size[0], size[1])
    // enthält der Umriss die Beine, zählt quer die Norm
    if (lay.form === 'dual') {
      const x = (b.minX + b.maxX) / 2, y = (b.minY + b.maxY) / 2
      if (lay.axis === 'y' && boxW(b) > size[1] + 0.9) b = boxAt(x, y, size[1], boxH(b))
      else if (lay.axis === 'x' && boxH(b) > size[1] + 0.9) b = boxAt(x, y, boxW(b), size[1])
    }
    return mk('gullwing', b, h, th, label, { style: 'tab', from: c.file ? 'file' : 'std', hFrom: 'std' })
  }

  function gullwing(label?: string): PkgInfo {
    const b = lay.form === 'quad' ? gull4() : gull2(), std = row2(), a = area(b)
    const w = lay.form === 'dual' ? (lay.axis === 'y' ? boxW(b) : boxH(b)) : short(b)
    const h = has(/TSOT|SOT-?23.*(?:THIN|TSOT)|WSOF/) ? 1.0 : has(/TSSOP|TSOP|VSSOP/) ? 1.2 : has(/MSOP|MICRO-?8|DGK|DGS/) ? 1.1 : has(/SOT-?(?:5[4-9]3|66|72)|SOT-?563|HVSOF|VSOF/) ? 0.6 : has(/HSOP|HTSOP|SO-?POWERPAD/) ? 1.7
      : std && Math.abs(std.r.body - w) < 0.5 ? std.r.h : a < 6 ? 1.2 : a < 20 ? 1.6 : a < 45 ? 1.75 : 2.65
    const theta = lay.ep.length || has(/HSOP|HTSSOP|POWERPAD|POWERSO/) ? 30 : 250 / Math.sqrt(a)
    return mk('gullwing', b, h, theta, label ?? std?.r.name ?? 'SMD-IC', { from: c.file ? 'file' : dim.l && !dim.leads ? 'name' : std ? 'std' : 'est', hFrom: std ? 'std' : 'est' })
  }

  // ---------- nur nach Anordnung ----------
  function byLayout(): PkgInfo {
    const o = outline(0.3)
    if (lay.thru && lay.thru >= lay.smd) {
      if (n === 2 && has(/(?:^|[:_-])AXIAL/)) return axial('axial', 'Bauteil axial', dim.d ?? short(o))
      if (n === 2) return mk('radial', o, Math.max(5, Math.min(20, long(o) * 0.9)), 60, 'Bauteil radial', { style: 'box' })
      if (n === 3 && lay.form === 'row' && /^(?:Q|T|VT|V)$/.test(ref) && Math.abs(lay.pitch - 2.54) < 0.1 && long(o) > 8.5) return mk('to220', o, short(o) > 7 ? 4.6 : 18.8, 3, 'TO-220', { style: 'to220', flat: short(o) > 7 || undefined })
      if (n === 3 && /^(?:Q|T|VT|V)$/.test(ref) && long(o) < 7) return mk('to92', o, 7.3, 200, 'TO-92')
      // Fertigplatine auf einer Stiftleiste (Wandler, Verstärker, Anzeige): eine Reihe im 2,54-mm-Raster am Rand einer viel tieferen Fläche
      const deepSide = lay.axis === 'y' ? boxW(o) : boxH(o), offAxis = lay.axis === 'y' ? Math.abs((o.minX + o.maxX) / 2 - cx) : Math.abs((o.minY + o.maxY) / 2 - cy)
      if (lay.form === 'row' && n >= 4 && !c.file && Math.abs(lay.pitch - 2.54) < 0.05 && deepSide > 8.5 && offAxis > 1 && !/^(?:Q|T|VT|V|J|P|CN|CON|X|RN|RP|L)$/.test(ref)) return mk('module', o, 8.5, 15, 'Modul auf Stiftleiste')
      if (lay.form === 'row') return mk('tht', o, Math.max(5, Math.min(12, short(o) * 1.4)), 50, 'THT-Bauteil', { style: 'sip' })
      return mk('tht', o, Math.max(4, Math.min(16, short(o) * 0.55)), 50, 'THT-Bauteil', { style: 'box' })
    }
    if (n === 1) return c.file ? mk('generic', o, 1.2, 150 / Math.sqrt(area(o)), 'Bauteil') : bare()
    if (n >= 3) {
      if (lay.form === 'grid' && n >= 9 && lay.smd === n && lay.pitch <= 1.3) { const b = c.file ?? boxAt(cx, cy, boxW(lay.outer) + lay.pitch * 0.7, boxH(lay.outer) + lay.pitch * 0.7); return mk('bga', b, 1.4, 80 / Math.sqrt(area(b)), 'BGA') }
      const known = c.file ?? (dim.l && dim.w && !dim.leads ? oriented(dim.l, dim.w, dim.ordered) : undefined)
      // Beine oder Kontakte unter dem Rand? Mit Körper: liegen die Padmitten außerhalb? Ohne: lange Pads gehören zu Beinen.
      const outside = known ? lay.pins.filter(p => p.x < known.minX - 0.05 || p.x > known.maxX + 0.05 || p.y < known.minY - 0.05 || p.y > known.maxY + 0.05).length : 0
      const leads = known ? outside >= n * 0.5
        : lay.form === 'quad' ? lay.reach >= 1.15 || lay.reach / Math.max(lay.pitch, 0.3) > 2.4
          : lay.form === 'dual' ? !!row2() && (!lay.ep.length || lay.reach >= 1.15) || lay.reach >= 1.15 : false
      const so = lay.form === 'dual' && lay.reach >= 1.4 ? row2() : undefined
      if (leads || so?.sure) return gullwing()
      const b = known ?? (lay.form === 'dual' || lay.form === 'quad' ? leadless() : outline(0.1))
      if (lay.form === 'other' || lay.form === 'row') return mk('generic', b, Math.max(0.8, Math.min(6, short(b) * 0.35)), 150 / Math.sqrt(area(b)), 'Bauteil')
      return mk('qfn', b, 0.95, 60 / Math.sqrt(area(b)), 'QFN')
    }
    return mk('generic', o, 1.2, 150 / Math.sqrt(area(o)), 'Bauteil')
  }
}

/** Kapazität in µF aus „100nF", „4u7", „10µ", „0.1UF 50V" */
function capMicro(v: string): number | undefined {
  const m = v.match(/(\d+(?:\.\d+)?)\s*([PNUµΜM])(\d*)\s*F?/)
  if (!m) return undefined
  const x = m[3] && !m[1].includes('.') ? parseFloat(`${m[1]}.${m[3]}`) : parseFloat(m[1])
  return x * ({ P: 1e-6, N: 1e-3, U: 1, 'µ': 1, 'Μ': 1, M: 1000 } as Record<string, number>)[m[2]]
}
