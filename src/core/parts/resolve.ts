// Führt Datenbank, eigene Bibliothek und Gehäuseschätzung zu einem thermischen Bauteilmodell zusammen.
//
// Jedes Bauteil hat zwei Wärmepfade ab der Sperrschicht:
//   rb: → Platine (Lötflächen, Anschlussbeine)      ra: → Umgebungsluft (Gehäuseoberfläche, Kühlkörper)
// SMD-Leistungsbauteile geben fast alles an die Platine ab (ra = ∞ ohne Kühlkörper).
// Stehende/bedrahtete Bauteile (TO-220, TO-92, axial …) kühlen an der Luft und über ihre Beine: RθJA aus dem Datenblatt, aufgeteilt
// nach dem, was der Körper allein an die Luft abgeben kann.
import { ratedVolts } from './capVolts'
import { ownSink } from './heatsink'
import { isPin, type Board, type Footprint } from '../model'
import type { PkgInfo, PkgKind } from '../packages'
import { withSheet } from '../datasheet/feed'
import { isTrafo } from '../thermal/decode'
import { catalogLimits } from './catalog'
import { findSeed, seedOrigin, withOwn, type PartClass, type PartData } from './db'
import { netRole } from '../netNames'
import { T_ABS, air, hRad } from '../thermal/film'
import type { Basis, Input } from '../calc/basis'
import type { LossData } from '../thermal/losses'
import { partValue, readValue } from '../circuit/values'

/** Datenbankwerte, eigene Werte und Angaben für die Verlustrechnung (Ruhestrom, DCR, Schaltzeiten …) */
export interface PartOverride extends Partial<PartData>, LossData {
  rthJB?: number
  path?: 'board' | 'air'
  datasheetUrl?: string
}
/** Eigene Bibliothek: Schlüssel = normalisierter Bauteilwert. */
export type PartLibrary = Record<string, PartOverride>
export const libKey = (value: string) => value.toUpperCase().replace(/\s+/g, '')

export interface Heatsink { id: string; name: string; rth: number; fits: 'to220' | 'smd' | 'ic'; size: [number, number, number] }
/** Typische Kühlkörper (freie Konvektion). Werte sind Richtwerte der jeweiligen Bauform. */
export const HEATSINKS: Heatsink[] = [
  { id: 'to220-s', name: 'TO-220 Aufsteckkühlkörper klein (19 × 13 × 10 mm)', rth: 24, fits: 'to220', size: [19, 13, 10] },
  { id: 'to220-m', name: 'TO-220 Fingerkühlkörper mittel (25 × 23 × 16 mm)', rth: 16, fits: 'to220', size: [25, 23, 16] },
  { id: 'to220-l', name: 'TO-220 U-Kühlkörper groß (35 × 30 × 13 mm)', rth: 11, fits: 'to220', size: [35, 30, 13] },
  { id: 'to220-xl', name: 'TO-220 Profilkühlkörper (50 × 42 × 25 mm)', rth: 5.5, fits: 'to220', size: [42, 50, 25] },
  { id: 'smd-s', name: 'SMD-Kühlkörper für DPAK (13 × 12 × 10 mm)', rth: 35, fits: 'smd', size: [13, 12, 10] },
  { id: 'smd-l', name: 'SMD-Kühlkörper für D²PAK (26 × 13 × 10 mm)', rth: 23, fits: 'smd', size: [26, 13, 10] },
  { id: 'ic-s', name: 'Klebekühlkörper 9 × 9 × 5 mm', rth: 60, fits: 'ic', size: [9, 9, 5] },
  { id: 'ic-m', name: 'Klebekühlkörper 14 × 14 × 6 mm', rth: 40, fits: 'ic', size: [14, 14, 6] },
  { id: 'ic-l', name: 'Klebekühlkörper 20 × 20 × 10 mm', rth: 24, fits: 'ic', size: [20, 20, 10] }
]
export const heatsinkById = (id: string | undefined) => HEATSINKS.find(h => h.id === id)

const AIR_KINDS: PkgKind[] = ['to92', 'axial', 'radial', 'elecTHT', 'ledTHT', 'fuseTHT', 'tht', 'crystalTHT', 'relay', 'buzzer', 'battery']
const T_MAX_KIND: Partial<Record<PkgKind, number>> = {
  chipR: 155, axial: 155, chipC: 125, radial: 105, elecSMD: 105, elecTHT: 105, tantal: 125, chipLED: 100, ledTHT: 100,
  module: 85, connector: 105, terminal: 105, usb: 85, header: 105, socket: 105, switch: 85, crystalSMD: 85, crystalTHT: 85, fuseTHT: 125, chipF: 125,
  led5050: 85, battery: 60, buzzer: 85, pot: 85, jack: 85, rj45: 85, sdcard: 85, relay: 85
}
/** Anzeigen (OLED/LCD) sind üblicherweise nur bis 70 °C zugelassen. */
const T_MAX_STYLE: Partial<Record<NonNullable<PkgInfo['style']>, number>> = { display: 70, seg7: 85 }
/** Wärmewiderstand Sperrschicht → Umgebung in K/W mit Bereich; ohne src geschätzt */
interface RthJA { v: number; lo: number; hi: number; src?: string }
/** Stehende Leistungsgehäuse ohne Kühlkörper. Datenblätter nennen Höchstwerte; darunter liegen vor allem Teile auf viel Kupfer. */
const RTH_JA_STAND: Partial<Record<NonNullable<PkgInfo['style']>, RthJA>> = {
  to220: { v: 62, lo: 50, hi: 65, src: 'TO-220: Vishay IRF540 62, ST L78 50 K/W' },
  full: { v: 65, lo: 60, hi: 70 },   // nur ein Datenblatt geprüft: ST L78 TO-220FP 60
  to247: { v: 40, lo: 32, hi: 42, src: 'TO-247: Vishay IRFP460 40, onsemi FDH055N15A 40 K/W' },
  to264: { v: 30, lo: 25, hi: 32, src: 'TO-264: onsemi FDL100N50F 30, FQL40N50 30 K/W' },
  to126: { v: 100, lo: 80, hi: 105, src: 'TO-126: onsemi BD135 100, ST BD135 100 K/W' },
  to251: { v: 110, lo: 90, hi: 115, src: 'TO-251: Vishay IRFU024 110, onsemi FQU13N06L 110 K/W' }
}
const TO92: RthJA = { v: 200, lo: 160, hi: 210, src: 'TO-92: onsemi 2N3904 200, TI LM4040-N 166 K/W' }
/** 5 mm: Vishay TLCR5800 300 K/W (ein Datenblatt), kleinere Körper und dünnere Beine schlechter */
const LED_THT: RthJA = { v: 300, lo: 250, hi: 400 }
/** Axiale Widerstände nach Körperlänge; je Baugröße aus Nennlast und Schichttemperatur (155 − 70 °C)/P70 bzw. Rth-Angabe */
const AXIAL_R: [maxLen: number, r: RthJA][] = [
  [4.6, { v: 215, lo: 180, hi: 260 }],   // nur Vishay MBA 0204: 85 K/0,4 W = 212
  [8, { v: 140, lo: 115, hi: 230, src: 'Bauform 0207: Vishay MBB 0207 142 (85 K bei 0,6 W), PR01 135 K/W' }],
  [Infinity, { v: 85, lo: 60, hi: 115, src: 'Bauform 0414 und größer: Vishay MBE 0414 85 (85 K bei 1 W), PR02 75 (Kupfer) bis 115 (Stahldraht), PR03 60 … 75 K/W' }]
]
/** kleine Glasdioden: Vishay 1N4148 (DO-35) 350 K/W bei 4 mm Beinlänge */
const DO35: RthJA = { v: 350, lo: 250, hi: 400 }

/** Was ein frei stehender Körper dieser Größe allein an die Luft abgibt, als Widerstand in K/W: freie Konvektion um beliebig geformte
 *  Körper Nu = 3,47 + 0,51·Ra^¼, Bezugslänge √Oberfläche (Lee, Yovanovich, Jafarpur, J. Thermophysics 5 (1991) 208), Strahlung mit ε 0,9;
 *  60 K wärmer als Luft von 40 °C. */
export function bodyToAir(pk: Pick<PkgInfo, 'l' | 'w' | 'h'>): number {
  const A = 2e-6 * ((pk.l + pk.w) * Math.max(0.5, pk.h) + pk.l * pk.w), L = Math.sqrt(A), a = air(70)
  const nu = 3.47 + 0.51 * (9.80665 * 60 * L ** 3 / ((70 + T_ABS) * a.nu * a.alpha)) ** 0.25
  return 1 / ((nu * a.k / L + hRad(0.9, 100, 40)) * A)
}
/** RθJA nach Bauform, wenn das Datenblatt fehlt. Unbekannte Bauformen: aus der Oberfläche. Dort nehmen die Beine einen Teil der Wärme
 *  mit: DIP-8 (LM2904B P 80,9 K/W) und DIP-16 (SN74HC595 N 67 K/W) kommen auf das 0,50- und 0,68-fache des Körpers allein,
 *  Widerstände der Baugröße 0207 auf ein Drittel. Bereich daher 0,35 bis 1,0. */
function rthDefault(pk: PkgInfo, cls: PartClass): RthJA {
  if (pk.kind === 'to220') return RTH_JA_STAND[pk.style ?? 'to220'] ?? RTH_JA_STAND.to220!
  if (pk.kind === 'to92') return TO92
  if (pk.kind === 'ledTHT') return LED_THT
  if (pk.kind === 'axial' && pk.style !== 'loop') { const len = Math.max(pk.l, pk.w); return cls === 'diode' && len < 4.6 ? DO35 : AXIAL_R.find(x => len <= x[0])![1] }
  const r = Math.max(3, Math.min(600, bodyToAir(pk)))
  return { v: 0.65 * r, lo: 0.35 * r, hi: r }
}
/** Grenzen der Schätzung von RθJB aus der Gehäuseform, am Vergleich mit 17 Datenblättern (tests/thermalJedec.ts): ohne Wärmefläche
 *  0,53- bis 1,43-fach, mit Wärmefläche liegt der wahre Wert bis herunter zum 0,14-fachen, also meist auf der sicheren Seite */
const RB_EST = { leads: [0.5, 1.5], pad: [0.14, 1.1] }

export interface ResolvedPart {
  ref: string
  key: string
  data: PartOverride | undefined        // zusammengeführte Datenblattwerte
  source: 'eigene' | 'datenblatt' | 'eingebaut' | 'geschätzt'
  cls: PartClass
  path: 'board' | 'air'
  rb: number                            // K/W Sperrschicht → Platine
  ra: number                            // K/W Sperrschicht → Luft (Infinity = kein Pfad)
  tMax: number
  rthJA?: number; rthJC?: number
  sink?: Heatsink
  sinkFits: Heatsink['fits'] | null
  ratedPower?: number                   // W (Widerstände)
  ratedVoltage?: number                 // V (Kondensatoren)
  thermalNote: string
  /** Herkunft und Bereich: von RθJA (path 'air') bzw. von rb (path 'board') in K/W */
  rth: Basis
  /** Unsicherheit von rb (±, relativ) für die Wärmerechnung (PartPower.uRb) */
  uRb: number
}

function classOf(f: Footprint, pk: PkgInfo, d?: PartOverride): PartClass {
  if (d?.cls) return d.cls
  const p = (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
  if (pk.kind === 'chipR' || p === 'R' && pk.kind === 'axial') return 'resistor'
  if (['chipC', 'elecSMD', 'elecTHT', 'tantal'].includes(pk.kind) || p === 'C') return 'capacitor'
  if (pk.kind === 'chipLED' || pk.kind === 'ledTHT' || pk.kind === 'led5050' && f.pads.filter(isPin).length <= 3) return 'led'
  // adressierbare und mehrfarbige LEDs sind keine Diode an zwei Netzen
  if (pk.kind === 'led5050') return 'other'
  if (pk.kind === 'diode' || p === 'D') return 'diode'
  if (pk.kind === 'module') return 'module'
  if (p === 'T' && (pk.style === 'transformer' || isTrafo(f))) return 'other'
  if (p === 'Q' || p === 'T') return 'mosfet'
  if (p === 'U' || p === 'IC') return 'ic'
  return 'other'
}

/** Nennleistung eines Widerstands aus Wertangabe („2W") oder Baugröße. */
export function resistorRating(f: Footprint, pk: PkgInfo): number {
  const m = f.value.replace(',', '.').match(/(\d+(?:\.\d+)?)\s*(m?)W\b/i) ?? f.value.match(/(\d)\/(\d)\s*W/i)
  if (m) return m[0].includes('/') ? +m[1] / +m[2] : +m[1] * (m[2] ? 1e-3 : 1)
  const long = Math.max(pk.l, pk.w)
  if (pk.kind === 'axial') return long <= 5 ? 0.125 : long <= 8 ? 0.25 : long <= 11 ? 0.5 : 1
  return long <= 0.7 ? 0.05 : long <= 1.2 ? 0.0625 : long <= 1.8 ? 0.1 : long <= 2.3 ? 0.125 : long <= 3.5 ? 0.25 : long <= 5.3 ? 0.5 : 1
}
/** Widerstand eines Bauteils in Ω aus Wertfeld, Datenfeldern oder Beschreibung; Ferrite (Ω bei Messfrequenz) sind keiner */
export const ohmOf = (f: Pick<Footprint, 'ref' | 'value' | 'props' | 'descr'>): number | undefined => { const v = partValue(f, 'Ω').value; return v && !v.hz ? v.v : undefined }
/** Kapazität eines Bauteils in F aus Wertfeld, Datenfeldern oder Beschreibung */
export const faradOf = (f: Pick<Footprint, 'ref' | 'value' | 'props' | 'descr'>): number | undefined => partValue(f, 'F').value?.v
/** Nennspannung aus einem Kondensator-Text („10µF/16V", „1 kV"); Bestellnummern liest die gemeinsame Werterkennung mit. */
export function capVoltage(value: string): number | undefined {
  const v = readValue(value, 'F').value?.volts; if (v !== undefined) return v
  const m = value.replace(/(\d),(\d)/g, '$1.$2').match(/(?<![\d.])(\d+(?:\.\d+)?)\s*(k?)V(?![A-Z0-9])/i)
  return m ? +m[1] * (m[2] ? 1000 : 1) : undefined
}
/** Nennspannung eines Kondensators: Wertfeld, dann Spannungsfeld der Bibliothek, dann Bestellnummer und Beschreibung. */
export function capRating(f: Pick<Footprint, 'ref' | 'value' | 'props' | 'descr'>): number | undefined {
  const own = partValue(f, 'F').value?.volts ?? capVoltage(f.value); if (own !== undefined) return own
  const props = Object.entries(f.props ?? {}).filter(([, v]) => v)
  for (const [k, v] of props) if (/^(voltage|rated voltage|voltage rat(ing|ed).*|spannung|nennspannung)$/i.test(k.trim())) { const x = capVoltage(/[a-z]\s*$/i.test(v) ? v : `${v}V`); if (x) return x }
  for (const [k, v] of [...props, ['Beschreibung', f.descr ?? ''] as [string, string]]) if (/value|comment|desc|beschreib|part|mpn|characteristics/i.test(k)) { const x = readValue(v, 'F').value?.volts; if (x) return x }
  return undefined
}

export function resolvePart(f: Footprint, pk: PkgInfo, lib: PartLibrary = {}, sinkId?: string): ResolvedPart {
  const key = libKey(f.value)
  const table = findSeed(f.value, f.props.LibRef ?? '', f.lib.split(':').pop() ?? ''), seed = withSheet(f, table, catalogLimits(f)?.part)
  const own = key ? lib[key] : undefined
  const data: PartOverride | undefined = withOwn(seed, own)
  const source: ResolvedPart['source'] = own && Object.keys(own).length ? 'eigene' : seed?.sheet && Object.keys(seed.sheet).length ? 'datenblatt' : seed ? 'eingebaut' : 'geschätzt'
  const cls = classOf(f, pk, data)
  const smd = f.pads.some(p => p.type === 'smd')
  const standingTo220 = pk.kind === 'to220' && !smd
  const raisedModule = pk.kind === 'module' && f.pads.some(p => p.type === 'thru')
  const path: 'board' | 'air' = data?.path ?? (standingTo220 || raisedModule || AIR_KINDS.includes(pk.kind) ? 'air' : 'board')
  const noTab = data?.cls === 'switcher' || data?.cls === 'psu' || data?.cls === 'module'
  const sinkFits: ResolvedPart['sinkFits'] = pk.kind === 'none' || noTab ? null : standingTo220 ? 'to220' : pk.kind === 'dpak' ? 'smd'
    : ['gullwing', 'qfn', 'bga', 'generic'].includes(pk.kind) && Math.min(pk.l, pk.w) >= 4 ? 'ic' : null
  // Ausgewählter Kühlkörper, sonst der am Bauteil eingetragene
  const given = sinkFits ? ownSink(f) : undefined, sink = sinkFits ? heatsinkById(sinkId) ?? (given ? { id: 'eigen', name: 'eingetragener Kühlkörper', rth: given, fits: sinkFits, size: [0, 0, 0] as [number, number, number] } : undefined) : undefined
  const tMax = data?.tjMax ?? Math.min((pk.style && T_MAX_STYLE[pk.style]) ?? T_MAX_KIND[pk.kind] ?? 125, data?.tjAbs ?? Infinity)
  let rb: number, ra: number, rthJA = data?.rthJA, note: string, rth: Basis, uRb: number
  const rthJC = data?.rthJC
  /** Herkunft eines Datenblattwerts: selbst eingetragen oder aus den eingebauten Daten */
  const from = (k: 'rthJA' | 'rthJB' | 'rthJC'): Pick<Input, 'trust' | 'source'> => own?.[k] !== undefined ? { trust: 'eingabe' } : seed && (k !== 'rthJB' || seed.sheet?.rthJB) ? seedOrigin(seed, k) : { trust: 'richtwert', source: 'eingebaute Bauteildaten' }
  const input = (name: string, v: number, x: Pick<Input, 'trust' | 'source' | 'ask'>): Input => ({ name, value: `${fmtR(v)} K/W`, ref: f.ref, ...x })
  const what = f.value ? `${f.ref} (${f.value})` : f.ref
  if (path === 'air') {
    const d = rthJA === undefined ? rthDefault(pk, cls) : { v: rthJA, lo: 0.75 * rthJA, hi: 1.25 * rthJA }, known = data?.rthJA !== undefined
    rthJA = d.v
    // RθJA teilt sich auf in den Körper (gibt an die Luft ab) und die Beine zur Platine. Messbar ist der Anteil der Beine an baugleichen
    // Widerständen mit Kupfer- und Stahldraht (Vishay PR02: 75 und 115 K/W) – bei Kupfer sind es mindestens 35 %.
    const share = Math.min(0.85, Math.max(0.15, rthJA / bodyToAir(pk)))
    rb = rthJA / (1 - share)
    ra = sink ? (rthJC ?? (standingTo220 ? 3 : rthJA * 0.3)) + 0.5 + sink.rth : rthJA / share
    note = sink ? `über Kühlkörper: RθJC ${fmtR(rthJC ?? (standingTo220 ? 3 : rthJA * 0.3))} + 0,5 + ${sink.rth} K/W` : `frei an der Luft: RθJA ${fmtR(rthJA)} K/W${known ? '' : ` (${d.src ? 'Richtwert' : 'geschätzt'}, ${fmtR(d.lo)} … ${fmtR(d.hi)})`}`
    uRb = (d.hi - d.lo) / 2 / d.v
    rth = {
      method: `RθJA aufgeteilt in Körper → Luft (${Math.round(share * 100)} %, aus der Oberfläche) und Beine → Platine`, lo: d.lo, hi: d.hi,
      inputs: [input('RθJA', d.v, known ? from('rthJA') : d.src ? { trust: 'richtwert', source: d.src } : { trust: 'geschaetzt', ask: `Welchen Wärmewiderstand RθJA nennt das Datenblatt von ${what}?` })],
      limits: ['RθJA gilt für die Prüfplatine des Herstellers; wie viel Wärme über die Beine geht, hängt von Beinlänge und Kupfer ab.']
    }
  } else {
    const areas = f.pads.filter(isPin).map(p => (p.size?.x ?? 0) * (p.size?.y ?? 0)).sort((a, b) => a - b), pad = pk.kind === 'dpak' || pk.kind === 'qfn' || areas.length > 2 && areas[areas.length - 1] >= 2 * areas[areas.length >> 1]
    const tab = pk.kind === 'dpak' || pk.kind === 'qfn' || (pk.kind === 'gullwing' && rthJC !== undefined && rthJC <= 20)
    const byJC = data?.rthJB === undefined && rthJC !== undefined && tab, known = data?.rthJB !== undefined || byJC
    rb = data?.rthJB ?? (byJC ? rthJC! + 1 : pk.theta)
    ra = sink ? (rthJC ?? pk.theta * 0.4) + 8 + sink.rth : Infinity
    note = `über die Platine: Rθ ${fmtR(rb)} K/W${data?.rthJB !== undefined ? own?.rthJB !== undefined ? ' (eigener Wert)' : seed?.sheet?.rthJB ? ' (Datenblatt)' : ' (Vergleichswert, gleiches Gehäuse)' : byJC ? ' (RθJC + Lötstelle)' : ' (Schätzwert Gehäuse)'}${sink ? `, zusätzlich Kühlkörper ${sink.rth} K/W` : ''}`
    // Vergleichswert eines anderen Bausteins im gleichen Gehäuse: Die Datenblätter streuen stark (TPS54302 je nach Ausgabe 14 und 35 K/W)
    const like = seed?.rthJB !== undefined && !seed.sheet?.rthJB && own?.rthJB === undefined
    const [lo, hi] = like ? [0.4, 1.5] : known ? [0.75, 1.25] : pad ? RB_EST.pad : RB_EST.leads
    uRb = known && !like ? 0.25 : 0.5
    rth = {
      method: byJC ? 'RθJC der Wärmefläche plus 1 K/W für die Lötstelle' : known ? 'Sperrschicht → Platine' : 'Sperrschicht → Platine, aus Bauform und Größe geschätzt', lo: lo * rb, hi: hi * rb,
      inputs: [known ? input(byJC ? 'RθJC' : 'RθJB', byJC ? rthJC! : rb, from(byJC ? 'rthJC' : 'rthJB')) : input('RθJB', rb, { trust: 'geschaetzt', ask: `Welchen Wärmewiderstand ${pad ? 'RθJC(bottom)' : 'RθJB'} nennt das Datenblatt von ${what}?` })]
    }
  }
  return {
    ref: f.ref, key, data, source, cls, path, rb, ra, tMax, rthJA, rthJC, sink, sinkFits,
    ratedPower: cls === 'resistor' ? resistorRating(f, pk) : undefined,
    ratedVoltage: cls === 'capacitor' ? ratedVolts(f)?.v : undefined,
    thermalNote: note, rth, uRb
  }
}
const fmtR = (v: number) => (v >= 10 ? v.toFixed(0) : v.toFixed(1)).replace('.', ',')

/** Kleinster Kühlkörper, mit dem das Bauteil unter (tMax − Reserve) bleibt. */
export function suggestHeatsink(r: ResolvedPart, power: number, ambient: number, boardTemp: number, reserve = 20): { sink: Heatsink; enough: boolean; tj: number } | undefined {
  if (!r.sinkFits || power <= 0) return undefined
  const cands = HEATSINKS.filter(h => h.fits === r.sinkFits).sort((a, b) => b.rth - a.rth)
  if (!cands.length) return undefined
  const tjWith = (h: Heatsink) => {
    const ra = r.path === 'air' ? (r.rthJC ?? (r.sinkFits === 'to220' ? 3 : (r.rthJA ?? 60) * 0.3)) + 0.5 + h.rth : (r.rthJC ?? r.rb * 0.4) + 8 + h.rth
    return (power + ambient / ra + boardTemp / r.rb) / (1 / ra + 1 / r.rb)
  }
  for (const h of cands) { const tj = tjWith(h); if (tj <= r.tMax - reserve) return { sink: h, enough: true, tj } }
  const best = cands[cands.length - 1]
  return { sink: best, enough: false, tj: tjWith(best) }
}

/** Spannung einer Versorgungsschiene aus dem Netznamen (+12V, 3V3, VCC_5V, +3.3V, +3,3V …), Masse = 0. Signale, die eine Spannung nur
 *  nennen (EN1V8, SDA_3V3, LED_5V, 5V_BOOT), haben hier keine – Regeln in netNames.ts. */
export function railVoltage(net: string | undefined): number | undefined {
  if (!net) return undefined   // Pad mit einer Netznummer, zu der es keinen Namen gibt
  const r = netRole(net)
  return r.role === 'signal' ? undefined : r.volts
}

/** Spannung eines Netzes, soweit sie feststeht, ohne die Schaltung zu verfolgen: Eintrag im Projekt (Board.netVolts), sonst Netzname */
export function statedVolts(board: Board): (n: number) => number | undefined {
  const plain = (s: string) => s.replace(/^\//, '').toUpperCase(), given = new Map(Object.entries(board.netVolts ?? {}).map(([k, x]) => [plain(k), x.nom] as const))
  return n => given.get(plain(board.nets[n] ?? '')) ?? railVoltage(board.nets[n])
}

/** Höchste und niedrigste bekannte Schienenspannung an den Anschlüssen eines Bauteils. */
export function partRails(board: Board, f: Footprint, volts?: Map<number, { v: number }>): { max?: number; min?: number; nets: string[] } {
  let max: number | undefined, min: number | undefined
  const nets: string[] = []
  for (const p of f.pads) {
    const n = board.nets[p.net]; if (!n) continue
    const v = volts ? volts.get(p.net)?.v : railVoltage(n); if (v === undefined) continue
    if (!nets.includes(n)) nets.push(n)
    if (max === undefined || v > max) max = v
    if (min === undefined || v < min) min = v
  }
  return { max, min, nets }
}

/** Widerstand eines Fühlers bei 25 °C aus dem Wert (Ω): „10k", „4k7", „10k3950", „100 kΩ". „1kW" ist eine Leistung, „B3950K" der B-Wert */
export function ntcOhm(value: string): number | undefined {
  // Bestellschlüssel: Widerstand, Buchstabe der Toleranz, B-Wert (100KF3950, 10KJ3435)
  const key = /(?<![\d.])(\d{1,3})K[FGHJK]\d{4}(?!\d)/i.exec(value); if (key) return +key[1] * 1000
  const m = /(?<![\d.,]|(?<![A-Z])B[\s=:]*)(\d+(?:[.,]\d+)?)\s*k(?:(\d{1,2})(?!\d))?(?!(?!ohm)[a-z])/i.exec(value); if (!m) return undefined
  return (m[2] && !/[.,]/.test(m[1]) ? +`${m[1]}.${m[2]}` : parseFloat(m[1].replace(',', '.'))) * 1000
}
