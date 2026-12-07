// Führt Datenbank, eigene Bibliothek und Gehäuseschätzung zu einem thermischen Bauteilmodell zusammen.
//
// Jedes Bauteil hat zwei Wärmepfade ab der Sperrschicht:
//   rb: → Platine (Lötflächen, Anschlussbeine)      ra: → Umgebungsluft (Gehäuseoberfläche, Kühlkörper)
// SMD-Leistungsbauteile geben fast alles an die Platine ab (ra = ∞ ohne Kühlkörper).
// Stehende/bedrahtete Bauteile (TO-220, TO-92, axial …) kühlen überwiegend an der Luft: RθJA aus dem Datenblatt.
import type { Board, Footprint } from '../model'
import type { PkgInfo, PkgKind } from '../packages'
import { findSeed, type PartClass, type PartData } from './db'

export interface PartOverride extends Partial<PartData> {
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

export interface ResolvedPart {
  ref: string
  key: string
  data: PartOverride | undefined        // zusammengeführte Datenblattwerte
  source: 'eigene' | 'eingebaut' | 'geschätzt'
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
}

function classOf(f: Footprint, pk: PkgInfo, d?: PartOverride): PartClass {
  if (d?.cls) return d.cls
  const p = (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
  if (pk.kind === 'chipR' || p === 'R' && pk.kind === 'axial') return 'resistor'
  if (['chipC', 'elecSMD', 'elecTHT', 'tantal'].includes(pk.kind) || p === 'C') return 'capacitor'
  if (pk.kind === 'chipLED' || pk.kind === 'ledTHT') return 'led'
  if (pk.kind === 'diode' || p === 'D') return 'diode'
  if (pk.kind === 'module') return 'module'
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
export function capVoltage(value: string): number | undefined {
  const m = value.replace(',', '.').match(/(\d+(?:\.\d+)?)\s*V\b/i)
  return m ? +m[1] : undefined
}

export function resolvePart(f: Footprint, pk: PkgInfo, lib: PartLibrary = {}, sinkId?: string): ResolvedPart {
  const key = libKey(f.value)
  const seed = findSeed(f.value, f.props.LibRef ?? '', f.lib.split(':').pop() ?? '')
  const own = key ? lib[key] : undefined
  const data: PartOverride | undefined = seed || own ? { ...(seed ?? {}), ...(own ?? {}) } : undefined
  const source: ResolvedPart['source'] = own && Object.keys(own).length ? 'eigene' : seed ? 'eingebaut' : 'geschätzt'
  const cls = classOf(f, pk, data)
  const area = Math.max(1, pk.l * pk.w)
  const smd = f.pads.some(p => p.type === 'smd')
  const standingTo220 = pk.kind === 'to220' && !smd
  const raisedModule = pk.kind === 'module' && f.pads.some(p => p.type === 'thru')
  const path: 'board' | 'air' = data?.path ?? (standingTo220 || raisedModule || AIR_KINDS.includes(pk.kind) ? 'air' : 'board')
  const noTab = data?.cls === 'switcher' || data?.cls === 'psu' || data?.cls === 'module'
  const sinkFits: ResolvedPart['sinkFits'] = pk.kind === 'none' || noTab ? null : standingTo220 ? 'to220' : pk.kind === 'dpak' ? 'smd'
    : ['gullwing', 'qfn', 'bga', 'generic'].includes(pk.kind) && Math.min(pk.l, pk.w) >= 4 ? 'ic' : null
  const sink = sinkFits ? heatsinkById(sinkId) : undefined
  const tMax = data?.tjMax ?? T_MAX_KIND[pk.kind] ?? 125
  let rb: number, ra: number, rthJA = data?.rthJA, note: string
  const rthJC = data?.rthJC
  if (path === 'air') {
    if (rthJA === undefined) rthJA = standingTo220 ? 62 : pk.kind === 'to92' ? 200 : pk.kind === 'ledTHT' ? 300 : pk.kind === 'axial' ? 160
      : Math.max(5, Math.min(250, 600 / Math.sqrt(area)))
    // RθJA teilt sich in Gehäuseoberfläche (≈ 85 %) und Anschlussbeine zur Platine (≈ 15 %)
    rb = rthJA / 0.15
    ra = sink ? (rthJC ?? (standingTo220 ? 3 : rthJA * 0.3)) + 0.5 + sink.rth : rthJA / 0.85
    note = sink ? `über Kühlkörper: RθJC ${fmtR(rthJC ?? (standingTo220 ? 3 : rthJA * 0.3))} + 0,5 + ${sink.rth} K/W` : `frei an der Luft: RθJA ${fmtR(rthJA)} K/W`
  } else {
    const tab = pk.kind === 'dpak' || pk.kind === 'qfn' || (pk.kind === 'gullwing' && rthJC !== undefined && rthJC <= 20)
    rb = data?.rthJB ?? (rthJC !== undefined && tab ? rthJC + 1 : pk.theta)
    ra = sink ? (rthJC ?? pk.theta * 0.4) + 8 + sink.rth : Infinity
    note = `über die Platine: Rθ ${fmtR(rb)} K/W${data?.rthJB !== undefined ? ' (eigener Wert)' : rthJC !== undefined && tab ? ' (RθJC + Lötstelle)' : ' (Schätzwert Gehäuse)'}${sink ? `, zusätzlich Kühlkörper ${sink.rth} K/W` : ''}`
  }
  return {
    ref: f.ref, key, data, source, cls, path, rb, ra, tMax, rthJA, rthJC, sink, sinkFits,
    ratedPower: cls === 'resistor' ? resistorRating(f, pk) : undefined,
    ratedVoltage: cls === 'capacitor' ? capVoltage(f.value) : undefined,
    thermalNote: note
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

/** Spannung einer Versorgungsschiene aus dem Netznamen (+12V, 3V3, VCC_5V, +3.3V …). */
export function railVoltage(net: string): number | undefined {
  const s = net.replace(/^\//, '').toUpperCase()
  if (/^(GND|AGND|DGND|PGND|VSS|0V|EARTH|PE)/.test(s)) return 0
  if (/AC|~|^L\d?$|^N$|MAINS|NETZ/.test(s)) return undefined
  let m = s.match(/(?:^|[^0-9.])([+-]?\d{1,3})V(\d{1,2})(?![0-9])/)
  if (m) return parseFloat(`${m[1]}.${m[2]}`)
  m = s.match(/(?:^|[^0-9.])([+-]?\d{1,3}(?:\.\d+)?)V(?![A-Z0-9])/)
  if (m) return parseFloat(m[1])
  return undefined
}

/** Höchste und niedrigste bekannte Schienenspannung an den Anschlüssen eines Bauteils. */
export function partRails(board: Board, f: Footprint, volts?: Map<number, { v: number }>): { max?: number; min?: number; nets: string[] } {
  let max: number | undefined, min: number | undefined
  const nets: string[] = []
  for (const p of f.pads) {
    const n = board.nets[p.net]; if (!n) continue
    const v = volts?.get(p.net)?.v ?? railVoltage(n); if (v === undefined) continue
    if (!nets.includes(n)) nets.push(n)
    if (max === undefined || v > max) max = v
    if (min === undefined || v < min) min = v
  }
  return { max, min, nets }
}
