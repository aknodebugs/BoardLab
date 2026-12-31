// Leitet aus der Platine (Bauteile, Pads, Netze) eine simulierbare Schaltung ab.
// Bauteilmodelle kommen aus Wert, Gehäuse und Bauteildatenbank; was nicht modelliert werden kann,
// wird ausgewiesen statt stillschweigend weggelassen.
import { isPin } from '../model'
import type { Board, Footprint } from '../model'
import type { PkgInfo } from '../packages'
import { resolvePart, type PartLibrary } from '../parts/resolve'
import { coreNets } from '../parts/corePins'
import { pinoutFor, seedOrigin, type PartData } from '../parts/db'
import { mainsNets } from '../safety/mains'
import { GND_RE, isEarthName, netLeaf } from '../netNames'
import { dc, runTransient, type Circuit, type Elem, type SimResult, type Wave } from './sim'
import { netIndex, regulatorSeed } from '../review/voltages'
import { describeConnectors, railOf, type ConnInfo, type PinRole } from './connectors'
import { fmtValue, isNotFitted, parseOhm, partValue } from './values'
import { regulatorOf } from './regulator'
import { arrayPairs, isEsdArray, isSwitchPart, jumperOf, partDcr, passiveOf, R_FERRITE, R_FUSE, switchOf } from './kinds'
import { boardDivider } from './feedback'
import type { Basis, Input } from '../calc/basis'
import { simPartOf, supplyNet, transistorOf } from '../sim/translate'
import { brettOf, gpioOfPart } from './gpio'
import { istZusatz } from '../firmware/target'
import { bjtModel, dcrModel, icLoad, regElec, regRow, diodeModel, ledModel, mosfetModel, PROTECT_RE, shuntModel, shuntRef, zenerModel, ZENER_RE, type Par } from '../sim/models'

export { parseOhm, parseFarad, parseHenry } from './values'

/** Pinnamen des Bauteils im Schaltplan (Pin-Nummer → Name in Großbuchstaben), leer ohne Schaltplan */
function schRoles(board: Board, ref: string): Map<string, string> {
  const m = new Map<string, string>(), s = board.schematic
  if (s) for (const y of s.symbols) if (y.ref === ref) for (const p of s.defs[y.def]?.pins ?? []) if (p.unit === 0 || p.unit === y.unit) m.set(p.num, p.name.toUpperCase().replace(/~\{|\}|[\s_]/g, ''))
  return m
}
export type { ConnInfo, ConnPin, PinRole } from './connectors'

export interface PinCfg { mode: 'in' | 'low' | 'high' | 'pwm'; f: number; duty: number }
export interface ExtCfg { role: 'none' | 'source' | 'load'; value: number } // Quelle: Volt, Last: Ohm
/** Einstellung eines einzelnen Steckerpins (Expertenmodus). Überschreibt die Vorgabe seines Netzes. */
export interface ConnPinCfg {
  role: 'none' | 'source' | 'load' | 'signal' | 'gnd'
  v: number                 // Quelle: Spannung; Signal: High-Pegel (V)
  ri: number                // Innenwiderstand von Quelle und Signal (Ω)
  load: 'ohm' | 'amp'       // Last als Widerstand oder als Konstantstrom
  r: number                 // Last in Ω
  i: number                 // Last in A
  lo: number                // Signal: Low-Pegel (V)
  f: number; duty: number   // Signal: Frequenz (Hz), Tastgrad (0…1)
}
export const connPinDefault = (v = 5): ConnPinCfg => ({ role: 'none', v, ri: 0.02, load: 'ohm', r: 100, i: 0.1, lo: 0, f: 1000, duty: 0.5 })
/** Mindestspannung, ab der eine Konstantstromlast ihren Strom zieht; darunter verhält sie sich wie ein Widerstand U/I (geschätzt, typisch für elektronische Lasten). */
export const CC_LOAD_VMIN = 0.5
export interface CircuitConfig {
  ext: Record<string, ExtCfg>          // je Netz
  pins: Record<string, PinCfg>         // je "REF.PAD"
  closed: Record<string, boolean>      // Taster/Schalter
  flip: Record<string, boolean>        // Diode/LED umgekehrt gepolt
  pinmap: Record<string, string>       // z. B. "GDS" für die Pads 1,2,3
  gpio: Record<string, number>         // GPIO-Nummer je "REF.PAD" (überschreibt die automatische Zuordnung); schreiben nur über setzeGpio()
  gpioNr?: 2                           // Zählweise der Nummern in gpio; fehlt sie, stammen sie aus einer Version vor 0.22 (circuit/gpio.ts, alteNummern)
  gpioWeg?: string[]                   // dabei weggefallene Zuordnungen; stehen im Prüfstand, bis der Nutzer sie bestätigt
  connPins?: Record<string, Partial<ConnPinCfg>> // je Steckerpin "REF.PAD" (Expertenmodus); fehlt in älteren Speicherständen
  /** Controller, auf dem die Firmware läuft, wenn mehrere auf der Platine sitzen; ohne Angabe der erste */
  fwRef?: string
  connExpert?: boolean                 // Expertenmodus: Steckerpins einzeln statt je Netz
  gnd?: string                         // Massenetz, wenn keins nach Masse benannt ist (Netzname)
}
export const emptyConfig = (): CircuitConfig => ({ ext: {}, pins: {}, closed: {}, flip: {}, pinmap: {}, gpio: {}, connPins: {}, connExpert: false })

export interface PartSim {
  ref: string; value: string
  model: string                // Klartext: „N-Kanal-MOSFET", „Widerstand 10 kΩ" …
  status: 'ok' | 'assumed' | 'none'
  note?: string                // Annahme oder Grund, warum nicht simuliert
  elems: number[]
  lossFactor?: number          // Verlust = Faktor × abgegebene Leistung (Netzteile)
  pins?: string                // erkannte Pinbelegung, z. B. „1=G 2=D 3=S"
  kind?: 'diode' | 'transistor' | 'switch'
  basis?: Basis                // Herkunft der Bauteilwerte, offene Angaben als Fragen
}
export interface PinInfo { key: string; ref: string; pad: string; net: string; vio: number; gpio?: number; guessed?: boolean; elem?: number; node: number }
export interface ExtNet {
  net: string; refs: string[]; applied: ExtCfg; suggested: boolean; why: string
  roles: PinRole[]          // Rollen der Steckerpins an diesem Netz (VBUS, CC1 …)
  byPins?: string[]         // Expertenmodus: Pins mit eigener Einstellung, die Netz-Vorgabe ruht
}
/** Wirksame Einstellung eines Steckerpins im Expertenmodus. */
export interface ConnPinState { key: string; ref: string; pad: string; net: string; cfg: ConnPinCfg; elem?: number; conflict?: boolean }
export interface BuiltCircuit {
  circuit: Circuit
  parts: PartSim[]
  netNode: Map<string, number>
  ground: string
  pins: PinInfo[]
  /** Controller, für den eine Firmware gilt */
  controller?: string
  switches: string[]
  ext: ExtNet[]
  conns: ConnInfo[]               // Steckverbinder als Schnittstelle mit Pinrollen
  connPins: ConnPinState[]        // Expertenmodus: Pins mit eigener Einstellung
  plugged: string[]               // Steckverbinder, an denen etwas eingespeist wird (Gegenstecker zeigen)
  warnings: string[]
}

const num = (s: string) => parseFloat(s.replace(',', '.'))
/** Z-Dioden: nur die Flussrichtung ist gerechnet, der Durchbruch nicht */
const parVal = (p: Par) => `${String(+p.typ.toPrecision(3)).replace('.', ',')} ${p.unit}`
/** Kennwerte eines Bauteilmodells als Herkunftsliste */
const PAR_NAME: Record<string, string> = { Vf: 'Flussspannung', Vz: 'Zenerspannung', Rz: 'Zenerwiderstand', Vth: 'Schwellspannung', C: 'Eingangskapazität', hFE: 'Stromverstärkung', Vbe: 'Basis-Emitter-Spannung', Kanal: 'Kanalart' }
const parInputs = (par: Record<string, Par>, ref: string): Input[] => Object.entries(par).map(([k, p]) => ({ name: `${PAR_NAME[k] ?? (k.startsWith('Rds') ? 'Einschaltwiderstand' : k)} ${ref}`, value: parVal(p), trust: p.trust, source: p.src, ref }))
/** Netze mit einer Spannung im Namen, die nur ein Signal dazu tragen (Freigabe, Meldung, Messung, Bus): „EN1V8", „5V_PG", „SCL_5V0" */
const NO_SUPPLY = /(^|[^A-Z])(EN|ENABLE|PG|PGOOD|PWRGD|SENSE|SNS|FB|ADC|DIS|CTRL|MON|MEAS|DET|OK|FAULT|FLT|SCL|SDA|TXD?|RXD?|CLK|IRQ|INT|RST|NRST|RESET|GPIO|CEC|HPD|PWM|PMW|TACH|ALERT|[A-Z]*WAKE)([^A-Z]|$)/

/** Standard-Pinbelegung dreipoliger Halbleiter (Reihenfolge der Pads 1, 2, 3). */
function defaultPinout(mpn: string, cls: 'mosfet' | 'bjt', pk: PkgInfo, f: Footprint): string {
  const m = mpn.toUpperCase()
  const smd3 = f.pads.every(p => p.type === 'smd') && new Set(f.pads.map(p => p.num)).size === 3 && pk.kind !== 'dpak'
  if (cls === 'mosfet') {
    if (/2N7000/.test(m)) return 'SGD'
    if (/BS170/.test(m)) return 'DGS'
    return smd3 ? 'GSD' : 'GDS'
  }
  if (/2N3904|2N3906|2N2222|PN2222|2N4401|2N4403|S8050|S8550|SS8050|SS8550/.test(m) && !smd3) return 'EBC'
  if (/BD13|BD14/.test(m)) return 'ECB'
  if (/TIP|BD2|MJE/.test(m)) return 'BCE'
  return smd3 ? 'BEC' : 'CBE'
}

/** Pad-Nummer → GPIO beim verbreiteten ESP32 DevKit V1 (30 Pins): 1–15 linke Reihe ab EN, 16–30 rechte Reihe ab 3V3. */
const DEVKIT30: Record<number, number> = { 2: 36, 3: 39, 4: 34, 5: 35, 6: 32, 7: 33, 8: 25, 9: 26, 10: 27, 11: 14, 12: 12, 13: 13, 18: 15, 19: 2, 20: 4, 21: 16, 22: 17, 23: 5, 24: 18, 25: 19, 26: 21, 27: 3, 28: 1, 29: 22, 30: 23 }

/** Massenetz einer Platine ohne benannte Masse: das Netz, an dem die meisten Anschlüsse mit Namen GND/VSS liegen (Pad, Schaltplan, USB-C, Batterie −). */
function guessGround(board: Board): { net: number; why: string } | undefined {
  const votes = new Map<number, string[]>(), size = new Map<number, number>()
  for (const f of board.footprints) {
    const role = schRoles(board, f.ref), usbc = f.pads.some(p => /^A\d{1,2}(B\d{1,2})?$/.test(p.num)) && f.pads.some(p => /^B\d{1,2}(A\d{1,2})?$/.test(p.num))
    const mod = [...role.values()].some(n => /^(5V|3V3|VIN|VCC|VDD)$/.test(n)) || f.pads.some(p => /^(5V|3V3|VIN|VCC)$/i.test(p.num))   // Module kürzen Masse zu „G" ab
    const seen = new Set<number>()
    for (const p of f.pads) {
      if (!p.net) continue
      size.set(p.net, (size.get(p.net) ?? 0) + 1)
      const is = (s: string) => /^([ADP]?GND\d*|VSS\w?|MASSE|0V)$/i.test(s) || (mod && s === 'G')
      if (!seen.has(p.net) && (is(p.num) || is(role.get(p.num) ?? '') || (usbc && /^(A1|B1|A12|B12)([AB]\d+)?$/.test(p.num)) || (p.num === '-' && /^BT/i.test(f.ref)))) { seen.add(p.net); votes.set(p.net, [...(votes.get(p.net) ?? []), `${f.ref}.${p.num}`]) }
    }
  }
  const best = [...votes].sort((a, b) => b[1].length - a[1].length || (size.get(b[0]) ?? 0) - (size.get(a[0]) ?? 0))[0]
  return best && { net: best[0], why: `der Masseanschluss von ${best[1].slice(0, 3).join(', ')}` }
}
/** Warum ein Bauteil in der Rechnung fehlt – in einem Satz, den man ohne Vorwissen versteht. */
function whyNot(f: Footprint, prefix: string, nets: number, known: boolean, cls: string): string {
  if (known && cls === 'ic') return 'Logikfunktion dieses Bausteins wird noch nicht simuliert; seine Ausgänge sind offen.'
  if (nets < 2) return 'Nur ein Netz angeschlossen – es fließt kein Strom.'
  if (/^(D|LED|DZ|ZD|CR)$/.test(prefix)) return 'Mehrere Dioden in einem Gehäuse: die Innenschaltung steht nicht in den Platinendaten.'
  if (/^(Q|T|V|M|TR)$/.test(prefix)) return `Transistor „${f.value}" ist nicht in der Teileliste: Typ und Anschlussbelegung sind unbekannt.`
  if (/^(U|IC|N|A|VR|REG)$/.test(prefix)) return `Baustein „${f.value}" ist nicht in der Teileliste: Funktion und Stromaufnahme sind unbekannt, seine Ausgänge sind offen.`
  if (/^(L|T|TR|TRF)$/.test(prefix)) return 'Bauteil mit mehreren Wicklungen: Kopplung und Belegung sind unbekannt.'
  if (/^C$/.test(prefix)) return 'Kondensator mit mehr als zwei Anschlüssen an verschiedenen Netzen: die Belegung ist unbekannt.'
  return 'Für dieses Bauteil gibt es noch kein Simulationsmodell.'
}

/** fwPins: alle Controller-Pins als schaltbare Quellen anlegen (für die Firmware-Simulation). */
export function buildCircuit(board: Board, pkgs: Map<string, PkgInfo>, lib: PartLibrary, cfg: CircuitConfig, fwPins = false): BuiltCircuit {
  const warnings: string[] = []
  const mains = mainsNets(board)
  // Masse nur nach dem Namen (GND, VSS, 0V, PE …), nie aus einer als 0 gelesenen Spannung („0V9", „5,0V"): das wäre ein Kurzschluss
  const gndName = (n: string) => GND_RE.test(n) || isEarthName(n)
  let gndIdx = cfg.gnd ? board.nets.indexOf(cfg.gnd) : -1
  if (gndIdx <= 0) gndIdx = board.nets.findIndex((n, i) => i > 0 && GND_RE.test(n))
  if (gndIdx <= 0) gndIdx = board.nets.findIndex((n, i) => i > 0 && isEarthName(n))
  if (gndIdx <= 0) {
    const g = guessGround(board)
    if (!g) throw new Error('Kein Massenetz gefunden (GND, VSS, 0V …). Ohne Bezugspotential lässt sich die Schaltung nicht simulieren. Abhilfe: das Massenetz im Schaltplan GND nennen.')
    gndIdx = g.net
    warnings.push(`Kein Netz heißt GND. ${board.nets[g.net]} ist als Masse angenommen, weil ${g.why} daran liegt. Zur Sicherheit im Schaltplan GND nennen.`)
  }
  const ground = board.nets[gndIdx]
  const isGnd = (n: number) => n > 0 && (n === gndIdx || gndName(board.nets[n]))
  const nodes = ['0']
  const netNode = new Map<string, number>()
  const nodeOfNet = (n: number, ref: string, pad: string): number => {
    if (isGnd(n)) return 0
    const name = n > 0 ? board.nets[n] : `~${ref}.${pad}`
    let k = netNode.get(name)
    if (k === undefined) { k = nodes.length; nodes.push(name); netNode.set(name, k) }
    return k
  }
  const elems: Elem[] = []
  const parts: PartSim[] = []
  const pins: PinInfo[] = []
  const switches: string[] = []
  const driven = new Set<string>()           // Netze, die bereits eine Quelle haben
  const connNets = new Map<string, string[]>() // Netze an Steckverbindern
  const connFps: { f: Footprint; pk: PkgInfo }[] = []
  const add = (e: Elem) => { elems.push(e); return elems.length - 1 }
  /** Knoten im Inneren eines Bauteils (hinter einem Bahnwiderstand) */
  const inner = (ref: string, what: string) => { nodes.push(`~${ref}:${what}`); return nodes.length - 1 }
  const rv = (n: number) => n > 0 ? railOf(board.nets[n]) : undefined

  for (const f of board.footprints) {
    const pk = pkgs.get(f.ref)
    const pads = f.pads.filter(p => isPin(p))
    if (!f.ref || !pk || f.noBody || !pads.length) continue
    const part = (model: string, status: PartSim['status'], el: number[], extra: Partial<PartSim> = {}) => parts.push({ ref: f.ref, value: f.value, model, status, elems: el, ...extra })
    if (f.dnp || isNotFitted(f.value)) { part('nicht bestückt', 'none', [], { note: `Laut Projekt nicht bestückt${f.dnp ? '' : ` („${f.value}")`} – fehlt deshalb auch in der Rechnung.` }); continue }
    if (pads.length < 2) {
      // Ein einzelner Anschluss kann ein Lötpunkt für die Versorgung sein; Messpunkte bleiben außen vor
      const p = pads[0]
      if (/^(J|X|CN|P|CON|BT|W|E|PAD)\d*$/i.test(f.ref) && p.net && !isGnd(p.net) && !mains.has(p.net)) {
        const n = board.nets[p.net], l = connNets.get(n) ?? []
        if (!l.includes(f.ref)) l.push(f.ref)
        connNets.set(n, l); connFps.push({ f, pk })
        part('Anschluss, einpolig', 'ok', [], { note: 'Quelle oder Last unter „Anschlüsse" einstellbar.' })
      }
      continue
    }
    if (pads.some(p => mains.has(p.net)) && !/^PS|IRM|HLK/i.test(f.ref + f.value)) { part('an Netzspannung', 'none', [], { note: 'Die Netzspannungsseite wird nicht simuliert.' }); continue }
    const r = resolvePart(f, pk, lib)
    const d = r.data
    const prefix = (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
    const N = (p: typeof pads[number]) => nodeOfNet(p.net, f.ref, p.num)
    const distinct = [...new Set(pads.map(p => p.net))]
    const two = pads.length === 2 || (distinct.length === 2 && pads.every(p => p.net))
    // Pad 1 = das mit der kleinsten Bezeichnung (die Reihenfolge in der Datei ist beliebig)
    const byNum = [...pads].sort((x, y) => x.num.localeCompare(y.num, undefined, { numeric: true }))
    // Art des Bauteils: dieselbe Erkennung wie im Prüfstand (kinds.ts), die Kennung ist nur ein Hinweis
    const sp = simPartOf(board, f, pk), passive = passiveOf(sp), cls = passive === 'R' ? 'resistor' : passive === 'C' ? 'capacitor' : passive ? 'other' : r.cls
    const padOf = (q: { num: string; net: string }) => pads.find(p => p.num === q.num && (board.nets[p.net] ?? '') === q.net) ?? pads.find(p => p.num === q.num)!
    const pa = byNum[0], pb = byNum.find(p => p !== pa && (p.net !== pa.net || pads.length === 2)) ?? byNum[1]

    // ---------- Versorgung ----------
    if (d?.cls === 'psu') {
      const g = pads.find(p => isGnd(p.net))
      const rails = [...new Set(pads.filter(p => p.net && !isGnd(p.net) && !mains.has(p.net)).map(p => p.net))]
      const el: number[] = []
      for (const n of rails) {
        const v = rv(n) ?? num((f.value.match(/-(\d+(?:\.\d+)?)\s*$/) ?? [])[1] ?? '')
        if (!(v > 0) || !g) continue
        el.push(add({ t: 'V', ref: f.ref, a: nodeOfNet(n, f.ref, ''), b: 0, wave: dc(v), rs: 0.05 })); driven.add(board.nets[n])
      }
      if (el.length) part(`Netzteil ${rails.map(n => board.nets[n]).join(', ')}`, 'ok', el, { lossFactor: 1 / (d.efficiency ?? 0.85) - 1, note: `Wirkungsgrad ${Math.round((d.efficiency ?? 0.85) * 100)} %` })
      else part('Netzteil', 'none', [], { note: 'Ausgangsspannung nicht erkennbar – Netz nach der Spannung benennen (z. B. +12V).' })
      continue
    }
    const rd = d?.cls === 'ldo' || d?.cls === 'switcher' ? d : d ? undefined : regulatorSeed(sp)
    if (rd) {
      const g = regulatorOf(board, f, rd, isGnd)
      if ('why' in g) { part(rd.desc || 'Spannungsregler', 'none', [], { note: g.why }); continue }
      if (g.foot !== undefined) { part(rd.desc || 'Spannungsregler', 'none', [], { note: 'Der Regler arbeitet gegen eine negative Schiene; das rechnet die Simulation nicht.' }); continue }
      const sw = rd.cls === 'switcher', V = (v: number) => `${String(+v.toPrecision(4)).replace('.', ',')} V`
      const row = regRow(`${f.value} ${f.props.LibRef ?? ''}`), own = r.source === 'eigene' && rd.dropout !== undefined && rd.dropout !== sp.seed?.dropout
      const el = regElec(row, rd, sw, g.topo === 'boost'), { eff, iq, rout } = el, dropout = own ? rd.dropout! : el.drop, rdrop = own ? 0 : el.rdrop
      const e = add({ t: 'REG', ref: f.ref, in: nodeOfNet(g.inp, f.ref, ''), out: nodeOfNet(g.out, f.ref, ''), gnd: 0, vset: g.vset, dropout, ...(rdrop ? { rdrop } : {}), rout, iq, eff, switching: sw, ...(g.topo === 'boost' ? { boost: rd.vinMin ?? row?.uvlo ?? 2, ...(g.bb ? { bb: true } : {}) } : {}) })
      driven.add(board.nets[g.out])
      if (g.warn) warnings.push(`${f.ref}: ${g.warn}`)
      const inputs: Input[] = [{ name: 'Ausgangsspannung', value: V(g.vset), trust: g.vsetFrom === 'Datenblatt' ? 'datenblatt' : /Richtwert/.test(g.vsetFrom) ? 'richtwert' : 'platine', source: g.vsetFrom, ref: f.ref }]
      if (sw) inputs.push({ name: 'Wirkungsgrad', value: `${Math.round(eff * 100)} %`, trust: rd.efficiency !== undefined ? 'richtwert' : 'geschaetzt', source: 'fest, unabhängig vom Laststrom', ref: f.ref })
      if (g.topo !== 'boost') inputs.push({ name: 'Mindestabstand Eingang – Ausgang', value: rdrop ? `${V(dropout)} + ${fmtValue(rdrop, 'Ω')} · Strom` : V(dropout), ...(!own && row?.drop0 !== undefined ? { trust: row.trust, source: row.src } : rd.dropout !== undefined ? seedOrigin(rd, 'dropout') : { trust: 'geschaetzt' as const }), ref: f.ref })
      const label = g.bb ? 'Auf-/Abwärtswandler' : g.topo === 'boost' ? 'Aufwärtswandler' : sw ? 'Schaltregler' : 'Linearregler'
      part(`${label} ${board.nets[g.inp]} → ${V(g.vset)}`, g.warn ? 'assumed' : 'ok', [e], {
        pins: `Eingang ${board.nets[g.inp]}, Ausgang ${board.nets[g.out]} (${g.how})`,
        note: [g.warn, g.coil ? `Als fertiger Wandler gerechnet: ${g.coil} und Schaltknoten führen in dieser Rechnung keinen Strom, ihre Verluste stecken im Wirkungsgrad.` : ''].filter(Boolean).join(' ') || undefined,
        basis: { method: sw ? 'Mittelwertmodell: Eingangsleistung = Ausgangsleistung ÷ Wirkungsgrad' : 'Linearregler: Eingangsstrom = Ausgangsstrom + Eigenverbrauch', inputs, limits: ['keine Strombegrenzung, kein Einschaltverlauf, keine Restwelligkeit'] }
      })
      continue
    }
    const brett = d ? undefined : brettOf(board, f)
    if (d?.cls === 'module' || d?.cls === 'mcu' || brett) {
      // Bei aufgesteckten Platinen steht der Name am Pin, die Pads sind durchnummeriert
      const heisst = (re: RegExp) => pads.find(p => re.test(p.num)) ?? (brett ? pads.find(p => p.net && !isGnd(p.net) && re.test(p.pin ?? '')) : undefined)
      const vinP = heisst(/^(5V|VIN|VBUS|VUSB|V5|\+5V|VSYS)$/i), v33P = heisst(/^(3V3|3\.3V|3V|VDD|VCC)$/i)
      const el: number[] = []
      const inner = coreNets(board, f)
      let vio = 3.3, supply = 0
      if (brett) {
        const eigen = v33P && !vinP && brett.vio < 4 ? v33P : vinP ?? v33P; if (eigen) supply = N(eigen)
        vio = brett.vio
        // Der Wandler auf dem Modul versorgt eine Schiene der Platine mit
        if (vinP && v33P && vinP.net !== v33P.net && brett.vio < 4) { el.push(add({ t: 'REG', ref: f.ref, in: N(vinP), out: N(v33P), gnd: 0, vset: 3.3, dropout: 0.3, iq: 0.002, eff: 1, switching: false })); driven.add(board.nets[v33P.net]) }
      } else if (d!.cls === 'module' && vinP && vinP.net && v33P) {
        supply = nodeOfNet(v33P.net, f.ref, v33P.num)
        el.push(add({ t: 'REG', ref: f.ref, in: N(vinP), out: supply, gnd: 0, vset: 3.3, dropout: 0.3, iq: 0.002, eff: 1, switching: false }))
        if (v33P.net) driven.add(board.nets[v33P.net])
      } else {
        const rails = pads.filter(p => p.net && !inner.has(p.net) && (rv(p.net) ?? 0) > 0)
        const best = rails.sort((a, b) => rv(a.net)! - rv(b.net)!)[0]
        if (best) { supply = N(best); vio = rv(best.net)! }
      }
      // unter 80 % der Versorgung wie ein Widerstand: Ein fester Strom zöge eine unversorgte Schiene beliebig weit ins Negative
      const use = icLoad(`${f.value} ${f.lib} ${f.props.LibRef ?? ''} ${f.props.Description ?? ''}`, d as PartData, vio)?.i ?? { typ: 100 / vio, unit: 'mA', trust: 'geschaetzt' as const, src: 'Aufnahme unbekannt, 0,1 W angenommen' }
      if (supply) el.push(add({ t: 'I', ref: f.ref, a: supply, b: 0, i: use.typ / 1000, vmin: 0.8 * vio }))
      const gpios = gpioOfPart(board, f)
      for (const p of pads) {
        if (!p.net || isGnd(p.net) || inner.has(p.net) || rv(p.net) !== undefined || p === vinP || p === v33P) continue
        const key = `${f.ref}.${p.num}`
        // GPIO-Nummer: aus dem Pin- oder Pad-Namen (IO5, GPIO5, D5) – bei DevKit-Boards mit durchnummerierten Pads aus der Belegungstabelle
        const devkit = /DEVKIT/i.test(f.value + f.lib) && pads.length === 30 && pads.every(q => /^\d+$/.test(q.num))
        const auto = devkit ? gpios.get(p.num) ?? DEVKIT30[+p.num] : gpios.get(p.num)
        const info: PinInfo = { key, ref: f.ref, pad: p.num, net: board.nets[p.net], vio, gpio: cfg.gpio?.[key] ?? auto, guessed: cfg.gpio?.[key] === undefined && devkit && !gpios.has(p.num), node: N(p) }
        pins.push(info)
        const pc = cfg.pins[key]
        if (fwPins) { info.elem = add({ t: 'V', ref: key, a: N(p), b: 0, wave: dc(0), rs: 1e9 }); continue }
        if (!pc || pc.mode === 'in') continue
        const wave: Wave = pc.mode === 'pwm' ? { kind: 'pwm', v0: 0, v1: vio, f: pc.f, duty: pc.duty, tr: Math.min(20e-9 * 50, 0.01 / pc.f) } : dc(pc.mode === 'high' ? vio : 0)
        add({ t: 'V', ref: key, a: N(p), b: 0, wave, rs: 30 }) // Pin-Treiber: zählt nicht zur Verlustleistung des Bausteins
      }
      part(!d || d.cls === 'module' ? 'Controller-Modul' : 'Mikrocontroller', supply && !/^Aufnahme unbekannt/.test(use.src) ? 'ok' : 'assumed', el, { note: `Versorgungsstrom ${parVal(use)} (${use.trust === 'datenblatt' ? 'Datenblatt' : use.trust === 'richtwert' ? 'Richtwert' : 'geschätzt'}: ${use.src}), Pins einzeln einstellbar.`, basis: { method: 'Konstantstromlast an der Versorgung', inputs: parInputs({ Versorgungsstrom: use }, f.ref) } })
      continue
    }

    // ---------- Halbleiter ----------
    // Typ nicht in der Teileliste, aber als Transistor erkennbar (Pinnamen, Typnummer): dieselbe Erkennung wie in sim/translate.ts
    const tr = !d && /^(Q|T|VT)$/.test(prefix) ? transistorOf(sp) : undefined
    const tCls = d?.cls === 'mosfet' || d?.cls === 'bjt' ? d.cls : tr ? tr.bjt ? 'bjt' : 'mosfet' : undefined
    if (tCls && new Set(pads.map(p => p.num)).size >= 3) {
      const names = [...new Set(pads.map(p => p.num))]
      const letters = names.every(n => /^[GDSBCE]$/i.test(n))
      // Belegung: Vorgabe des Nutzers, sonst Datenblatt-Belegung für dieses Gehäuse, sonst Standard der Bauform
      const known = d ? pinoutFor(d as PartData, `${f.lib} ${pk.label}`)?.pins.join('') : undefined, auto = cfg.pinmap[f.ref] ? undefined : tr
      const order = (cfg.pinmap[f.ref] ?? (known?.length === 3 ? known : defaultPinout(d?.mpn ?? f.value, tCls, pk, f))).toUpperCase()
      const sure = auto ? !auto.how : letters || !!cfg.pinmap[f.ref] || known?.length === 3
      const sorted = [...names].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      const nodeOf = (term: string): number => {
        const name = auto ? auto.pins[(tCls === 'bjt' ? 'BCE' : 'GDS').indexOf(term)] : letters ? names.find(n => n.toUpperCase() === term) : sorted[order.indexOf(term)]
        const p = pads.find(q => q.num === name)
        return p ? N(p) : 0
      }
      const pinTxt = auto ? [...(tCls === 'bjt' ? 'BCE' : 'GDS')].map((t, i) => `${auto.pins[i]}=${t}`).join(' ') : letters ? 'Pads nach Namen' : sorted.slice(0, 3).map((n, i) => `${n}=${order[i]}`).join(' ')
      const text = `${f.value} ${f.lib} ${f.props.LibRef ?? ''} ${f.props.Description ?? ''}`, assumedPins = !sure && 'Pinbelegung nach Standard des Gehäuses angenommen.'
      if (tCls === 'mosfet') {
        const m = mosfetModel(text, d as PartData), dn = nodeOf('D'), g = nodeOf('G'), s = nodeOf('S'), di = m.el.r0 > 0 ? inner(f.ref, 'd') : dn
        const el = [add({ t: 'M', ref: f.ref, d: di, g, s, p: m.pmos, vth: m.el.vt0, kp: m.el.k, lambda: m.el.lambda, nvt: m.el.nvt })]
        if (di !== dn) el.push(add({ t: 'R', ref: f.ref, a: dn, b: di, r: m.el.r0 }))
        for (const [c, x, y] of [[m.cgs, g, s], [m.cgd, g, dn], [m.cds, dn, s]]) if (c > 0) el.push(add({ t: 'C', ref: f.ref, a: x, b: y, c }))
        const rds = Object.entries(m.par).find(([k]) => k.startsWith('Rds'))![1]
        part(`${m.pmos ? 'P' : 'N'}-Kanal-MOSFET, ${parVal(rds)}`, sure && d && rds.trust !== 'geschaetzt' ? 'ok' : 'assumed', el, {
          pins: pinTxt, kind: 'transistor', note: [rds.trust === 'geschaetzt' && 'Einschaltwiderstand nicht bekannt, geschätzt.', assumedPins].filter(Boolean).join(' ') || undefined,
          basis: { method: 'MOSFET mit quadratischer Kennlinie, Bahnwiderstand, Body-Diode und festen Kapazitäten; folgt der wirklichen Gate-Spannung', inputs: parInputs(m.par, f.ref), limits: ['typische Werte bei 25 °C: Heiß (100 °C) ist der Einschaltwiderstand etwa 1,3- bis 1,7-mal so groß', ...(m.cgs ? [] : ['ohne Kapazitäten, Schaltverluste fehlen'])] }
        })
      } else {
        const m = bjtModel(text, d as PartData), cn = nodeOf('C'), b = nodeOf('B'), en = nodeOf('E'), ci = inner(f.ref, 'c'), q = { t: 'Q' as const, ref: f.ref, c: ci, pnp: m.pnp, is: m.el.is, bf: m.el.bf, br: m.el.br, vaf: m.el.vaf, ikf: m.el.ikf }
        const el: number[] = []
        if (m.darl) { // Darlington: zwei Transistoren mit den üblichen Ableitwiderständen 8 kΩ und 120 Ω
          const mid = inner(f.ref, 'm')
          el.push(add({ ...q, b: mid, e: en }), add({ ...q, b, e: mid }), add({ t: 'R', ref: f.ref, a: b, b: mid, r: 8000 }), add({ t: 'R', ref: f.ref, a: mid, b: en, r: 120 }))
        } else el.push(add({ ...q, b, e: en }))
        el.push(add({ t: 'R', ref: f.ref, a: cn, b: ci, r: m.rc }))
        part(`${m.pnp ? 'PNP' : 'NPN'}-Transistor`, sure && d ? 'ok' : 'assumed', el, { pins: pinTxt, kind: 'transistor', note: assumedPins || undefined, basis: { method: 'Transportmodell mit Early-Spannung und Rückgang der Stromverstärkung bei großem Strom', inputs: parInputs(m.par, f.ref), limits: ['ohne Kapazitäten und Schaltzeiten'] } })
      }
      continue
    }
    // ESD-Schutzdioden mit mehreren Leitungen im Gehäuse, meist als U oder D bezeichnet
    if (!two && isEsdArray(sp)) { part('Schutzdiode (TVS/ESD)', 'none', [], { note: 'Leitet im Normalbetrieb nicht – nicht simuliert.' }); continue }
    // Einstellbare Z-Diode (TL431): Teiler von der eigenen Kathode am REF-Pin
    const shunt = pads.length >= 3 ? shuntRef(`${f.value} ${f.props.LibRef ?? ''}`) : undefined
    if (shunt) {
      const at = (re: RegExp) => { const q = sp.pads.find(q => q.net && re.test(sp.roles?.[q.num] ?? '')); return q && padOf(q) }, rf = at(/^(REF|R|VREF|ADJ)$/), ka = at(/^(K|C|CATHODE|KATHODE)$/), an = at(/^(A|ANODE)$/)
      const dv = !rf || !ka || !an ? undefined : rf.net === ka.net ? { k: 1, rth: 0 } : boardDivider(board, rf.net, ka.net, n => n === an.net, n => n !== ka.net && n !== rf.net && (rv(n) !== undefined || board.footprints.some(q => q !== f && !q.dnp && !/^R\d/.test(q.ref) && q.pads.some(z => z.net === n))))
      if (!dv) { part(`Referenz ${shunt.name}`, 'none', [], { note: !rf || !ka || !an ? 'Anschlüsse REF, Kathode und Anode sind an den Pinnamen nicht zu erkennen.' : 'REF hängt nicht an einem Teiler von der eigenen Kathode, der Baustein schaltet als Komparator. Das rechnet nur die Zeitsimulation (sim_run); hier ist alles, was er schaltet, nicht geprüft.' }); continue }
      const m = shuntModel(shunt, dv.k, dv.rth)
      part(m.name, 'assumed', [add({ t: 'D', ref: f.ref, a: N(an!), k: N(ka!), ...m.el })], { note: 'Als Z-Diode gerechnet, ohne Regelschwingen.', basis: { method: 'Z-Diode mit der am Teiler eingestellten Spannung', inputs: parInputs(m.par, f.ref) } })
      continue
    }
    const isLed = r.cls === 'led' || pk.kind === 'chipLED' || pk.kind === 'ledTHT' || pk.kind === 'led5050'
    if (two && !isLed && r.cls === 'diode' && PROTECT_RE.test(`${f.value} ${f.lib}`)) { part('Schutzdiode (TVS/ESD)', 'none', [], { note: 'Leitet im Normalbetrieb nicht – nicht simuliert.' }); continue }
    if (two && (r.cls === 'diode' || isLed) && d?.cls !== 'led') {
      // Polung: Pad-Namen A/K/+/− haben Vorrang, dann die Pinnamen aus Schaltplan oder Platinendatei (Pin-Nummer = Pad-Nummer, z. B. aus dem
      // EasyEDA-Schaltplanimport); sonst KiCad und EasyEDA (LCSC-Bibliothek) 1 = Kathode, andere Quellen 1 = Anode.
      // Die Regel gilt nicht überall: Bei der LED KT-0603R aus der EasyEDA-Bibliothek ist Pad 1 die Anode (Schaltplan-Pin 1 = A).
      const role = new Map(Object.entries(sp.roles ?? {}))
      const byName = pads.find(p => /^(A|\+|ANODE)$/i.test(p.num)) ?? pads.find(p => /^(A|\+|ANODE)$/i.test(role.get(p.num) ?? ''))
      const kName = pads.find(p => /^(K|C|-|CATHODE|KATHODE)$/i.test(p.num)) ?? pads.find(p => /^(K|C|-|CATHODE|KATHODE)$/i.test(role.get(p.num) ?? ''))
      let a = byName ?? (kName ? pads.find(p => p !== kName)! : sp.anodeFirst ? pa : pb)
      let k = pads.find(p => p.net !== a.net || p !== a) ?? pb
      if (a === k) k = a === pa ? pb : pa
      // Polung nur geraten und ein Anschluss an Masse: Eine Diode von der Schiene nach Masse wäre ein Kurzschluss, die Kathode liegt an der
      // Schiene (Freilauf- und Schutzdioden), an negativen Schienen umgekehrt. Gleiche Regel wie in sim/translate.ts.
      let byGnd = ''
      if (!byName && !kName && !isLed && isGnd(a.net) !== isGnd(k.net)) {
        const g = isGnd(a.net) ? a : k, o = g === a ? k : a, neg = (rv(o.net) ?? 0) < 0
        a = neg ? o : g; k = neg ? g : o
        byGnd = `Polung angenommen: ${neg ? 'Anode' : 'Kathode'} an ${o.net ? board.nets[o.net] : 'dem freien Anschluss'}, weil der andere Anschluss an Masse liegt – falls falsch herum, hier umdrehen.`
      }
      if (cfg.flip[f.ref]) { const t = a; a = k; k = t }
      const text = `${f.value} ${f.lib}`, isZ = !isLed && ZENER_RE.test(text), z = isZ ? zenerModel(f.value) ?? zenerModel(text) : undefined
      const m = z ?? (isLed ? ledModel(text) : diodeModel(text, d?.cls === 'diode' ? d as PartData : undefined))
      const e = add({ t: 'D', ref: f.ref, a: N(a), k: N(k), ...m.el })
      const sure = !!(byName || kName), blind = isZ && !z
      part(blind ? 'Z-Diode' : m.kind === 'zener' ? m.name : `${m.name}${m.name.includes('Diode') || isLed ? '' : m.kind === 'schottky' ? ' (Schottky-Diode)' : ' (Siliziumdiode)'}`, sure && !blind && !Object.values(m.par).some(x => x.trust === 'geschaetzt') ? 'ok' : 'assumed', [e], {
        kind: 'diode', pins: `Anode an ${a.net ? board.nets[a.net] : 'offen'}`,
        note: [blind && 'Zenerspannung aus dem Wert nicht lesbar: Nur die Flussrichtung ist gerechnet, nicht der Durchbruch.', !sure && (byGnd || 'Polung aus der Pad-Nummer angenommen – falls falsch herum, hier umdrehen.')].filter(Boolean).join(' ') || undefined,
        basis: { method: `Kennlinie nach Shockley mit Bahnwiderstand${m.el.bv ? ' und Durchbruch' : ''}`, inputs: parInputs(m.par, f.ref), limits: ['25 °C, ohne Sperrschichtkapazität und Erwärmung', ...(m.el.bv ? [] : ['ohne Durchbruch in Sperrrichtung'])] }
      })
      continue
    }

    // ---------- Passive ----------
    /** Bauteilwert mit Fundstelle für die Herkunftsliste */
    const src = (name: string, x: ReturnType<typeof partValue>, val: string): Input => ({ name, value: val, trust: 'platine', source: x.from ?? (x.value?.how === 'bestellnummer' ? `Bestellnummer „${f.value}"` : `Wertfeld „${f.value}"`), ref: f.ref })
    const guessR = (what: string, ohm: number): Input => ({ name: `Gleichstromwiderstand ${f.ref}`, value: fmtValue(ohm, 'Ω'), trust: 'geschaetzt', source: 'nicht angegeben, geschätzt', ask: `Gleichstromwiderstand (DCR) von ${what} ${f.ref} laut Datenblatt?`, ref: f.ref })
    // Brücken: Lötbrücke, Steckbrücke, Netzverbinder
    const jump = passive ? undefined : jumperOf(sp)
    if (jump) {
      const nets = distinct.filter(Boolean)
      if (jump.join) {
        const js = jump.join.map(n => pads.find(p => p.num === n)).filter((p): p is typeof pads[number] => !!p && p.net > 0)
        part('Brücke, geschlossen', 'ok', js.slice(1).map(p => add({ t: 'R', ref: f.ref, a: N(js[0]), b: N(p), r: 1e-3 })), { note: `${jump.why}.` })
      } else if (nets.length === 2 && two) {
        const closed = !!cfg.closed[f.ref]
        switches.push(f.ref)
        part(closed ? 'Brücke (geschlossen)' : 'Brücke (offen)', jump.open ? 'ok' : 'assumed', [add({ t: 'SW', ref: f.ref, a: N(pa), b: N(pb), closed, ron: 0.02 })], { kind: 'switch', note: jump.open ? `${jump.why} – unter „Taster" umschaltbar.` : 'Ob die Brücke gesteckt oder gelötet ist, steht nicht in den Platinendaten. Als offen gerechnet, unter „Taster" umschaltbar.' })
      } else part('Brücke', 'none', [], { note: 'Stellung der mehrpoligen Brücke steht nicht in den Platinendaten – als offen gerechnet.' })
      continue
    }
    // „RV" ist je nach Bibliothek ein Einstellwiderstand oder ein Varistor
    const isPot = pk.kind === 'pot' || (prefix === 'RV' && (pads.length === 3 || /POT|TRIM/i.test(f.lib)) && !/VARISTOR|MOV|VDR/i.test(`${f.value} ${f.lib}`))
    const isCoil = passive === 'L' || passive === 'FB' || !passive && (pk.kind === 'chipL' && pk.style !== 'antenna')
    if ((cls === 'resistor' || prefix === 'RN' || /^(RP|RA|RR|RNET)$/.test(prefix) || (prefix === 'RV' && isPot)) && !isCoil) {
      const x = partValue(f, 'Ω'), ohm = x.value?.hz ? undefined : x.value?.v
      const pairs = isPot && pads.length > 2 ? undefined : two ? [[pa, pb]] : arrayPairs(pads, pk)
      if (!pairs) {
        part(isPot || pads.length === 3 ? 'Einstellwiderstand' : 'Widerstandsnetzwerk', 'none', [], { note: isPot || pads.length === 3 ? 'Die Schleiferstellung ist nicht bekannt – nicht simuliert.' : 'Welche Anschlüsse über welchen Widerstand verbunden sind, steht nicht in den Platinendaten – nicht simuliert.' })
        continue
      }
      if (ohm === undefined) { part('Widerstand', 'none', [], { note: `${x.value?.hz ? `„${f.value}" ist ein Scheinwiderstand bei hoher Frequenz, kein Widerstandswert` : x.why} – ohne Wert offen gerechnet.`, basis: { method: 'nicht gerechnet', inputs: [{ name: `Widerstand ${f.ref}`, value: '', trust: 'fehlt', ask: `Welchen Widerstand hat ${f.ref}?`, ref: f.ref }] } }); continue }
      const ntc = x.value!.ntc || /^(NTC|PTC|TH|RT)$/.test(prefix) || pk.label.includes('NTC')
      const note = [x.conflict, x.from && `Wert aus ${x.from}`, ntc && 'Temperaturabhängig: der Wert gilt bei 25 °C.', !two && 'Vier getrennte Widerstände, Paare nach der Lage der Anschlüsse angenommen.'].filter(Boolean).join(' · ')
      part(`${two ? 'Widerstand' : 'Widerstandsnetzwerk 4 ×'} ${fmtValue(ohm, 'Ω')}`, x.conflict || ntc || !two ? 'assumed' : 'ok', pairs.map(([a, b]) => add({ t: 'R', ref: f.ref, a: N(a), b: N(b), r: Math.max(ohm, 1e-4) })), { ...(note ? { note } : {}), basis: { method: 'Ohmsches Gesetz', inputs: [src('Widerstand', x, fmtValue(ohm, 'Ω'))] } })
      continue
    }
    if (two && cls === 'capacitor' && !isCoil) {
      const x = partValue(f, 'F')
      if (!x.value) { part('Kondensator', 'none', [], { note: `${x.why} – ohne Wert offen gerechnet.`, basis: { method: 'nicht gerechnet', inputs: [{ name: `Kapazität ${f.ref}`, value: '', trust: 'fehlt', ask: `Welche Kapazität hat ${f.ref}?`, ref: f.ref }] } }); continue }
      const note = [x.conflict, x.from && `Wert aus ${x.from}`].filter(Boolean).join(' · ')
      part(`Kondensator ${fmtValue(x.value.v, 'F')}`, x.conflict ? 'assumed' : 'ok', [add({ t: 'C', ref: f.ref, a: N(pa), b: N(pb), c: x.value.v })], { ...(note ? { note } : {}), basis: { method: 'Idealer Kondensator mit Nennwert', inputs: [src('Kapazität', x, fmtValue(x.value.v, 'F'))], limits: ['ohne ESR, ohne Kapazitätsverlust durch Gleichspannung und Alterung'] } })
      continue
    }
    if (two && isCoil) {
      const h = passive === 'FB' ? undefined : partValue(f, 'H'), z = h?.value ? undefined : partValue(f, 'Ω')
      const dcr = h?.value?.dcr ?? z?.value?.dcr ?? partDcr(f), rs = dcr ?? (h?.value ? dcrModel(h.value.v).typ : R_FERRITE)
      const rTxt = dcr !== undefined ? '' : `Drahtwiderstand nicht bekannt, als ${fmtValue(rs, 'Ω')} geschätzt.`
      const rIn: Input = dcr !== undefined ? { name: 'Gleichstromwiderstand', value: fmtValue(dcr, 'Ω'), trust: 'platine', source: 'Datenfelder des Bauteils', ref: f.ref } : guessR(h?.value ? 'Spule' : 'Ferrit', rs)
      if (h?.value) part(`Induktivität ${fmtValue(h.value.v, 'H')}`, 'ok', [add({ t: 'L', ref: f.ref, a: N(pa), b: N(pb), l: h.value.v, rs })], { ...(rTxt || h.from ? { note: [h.from && `Wert aus ${h.from}.`, rTxt].filter(Boolean).join(' ') } : {}), basis: { method: 'Ideale Spule mit Drahtwiderstand', inputs: [src('Induktivität', h, fmtValue(h.value.v, 'H')), rIn], limits: ['ohne Sättigung und Kernverluste'] } })
      else if (z?.value && z.value.v === 0) part('Brücke 0 Ω', 'ok', [add({ t: 'R', ref: f.ref, a: N(pa), b: N(pb), r: 1e-3 })], { note: 'An einem Spulenplatz ist laut Wert eine Brücke bestückt.' })
      else part(z?.value ? `Ferrit ${fmtValue(z.value.v, 'Ω')}${z.value.hz ? ` bei ${fmtValue(z.value.hz, 'Hz')}` : ''}` : 'Ferrit / Drossel', dcr !== undefined ? 'ok' : 'assumed', [add({ t: 'R', ref: f.ref, a: N(pa), b: N(pb), r: Math.max(rs, 1e-4) })],
        { note: `${z?.value ? 'Der Ohmwert gilt bei hoher Frequenz; bei Gleichstrom wirkt nur der Drahtwiderstand.' : `${h?.why ?? z?.why}.`} ${rTxt}`.trim(), basis: { method: 'Gleichstromwiderstand, ohne Hochfrequenzverhalten', inputs: [rIn] } })
      continue
    }
    if (two && (passive === 'F' || pk.kind === 'fuseTHT' || pk.kind === 'chipF')) { part('Sicherung', 'assumed', [add({ t: 'R', ref: f.ref, a: N(pa), b: N(pb), r: R_FUSE })], { note: `Widerstand als ${fmtValue(R_FUSE, 'Ω')} geschätzt, das Auslösen wird nicht gerechnet.`, basis: { method: 'fester Widerstand', inputs: [guessR('Sicherung', R_FUSE)] } }); continue }
    const swt = switchOf(sp)
    if (swt) {
      const closed = !!cfg.closed[f.ref]
      switches.push(f.ref)
      if (swt.type === 'umschalter') {
        const com = N(padOf(swt.com)), arm = (q: { num: string; net: string }, on: boolean) => q.net ? [add({ t: 'SW', ref: f.ref, a: com, b: N(padOf(q)), closed: on, ron: 0.05 })] : []
        part(`Umschalter (Stellung ${closed ? 2 : 1})`, swt.how ? 'assumed' : 'ok', [...arm(swt.a, !closed), ...arm(swt.b, closed)], { kind: 'switch', pins: `${swt.com.net || swt.com.num} an ${closed ? swt.b.net || 'offen' : swt.a.net || 'offen'}`, ...(swt.how ? { note: `${swt.how.replace(/^geschätzt: /, '')} (geschätzt).` } : {}) }); continue
      }
      const word = swt.type === 'taster' ? 'Taster' : 'Schalter'
      part(closed ? `${word} (${swt.type === 'taster' ? 'gedrückt' : 'geschlossen'})` : `${word} (offen)`, 'ok', [add({ t: 'SW', ref: f.ref, a: N(padOf(swt.a)), b: N(padOf(swt.b)), closed, ron: 0.05 })], { kind: 'switch' }); continue
    }
    if (isSwitchPart(sp)) { part('Schalter', 'none', [], { note: distinct.filter(Boolean).length < 2 ? 'Nur ein Netz angeschlossen – es fließt kein Strom.' : 'Schalter mit mehreren Kontakten: Welche Anschlüsse zusammengehören, steht nicht in den Platinendaten – alle Kontakte gelten als offen.' }); continue }
    if (pk.kind === 'mech') { part(pk.label, 'ok', [], { note: 'Mechanisches Teil ohne elektrische Funktion.' }); continue }
    if (pk.kind === 'crystalSMD' || pk.kind === 'crystalTHT' || /^(Y|XTAL|QZ)$/.test(prefix)) { part(pk.style === 'osc' ? 'Oszillator' : 'Quarz', 'none', [], { note: 'Der Takt wird nicht nachgebildet – für Gleichspannungen und Ströme ohne Einfluss.' }); continue }
    if (pk.kind === 'relay' || (/^(K|RLY?|REL)$/.test(prefix) && /RELAY|RELAIS|SRD-|G5[LQV]|HF\d|JQC|OMRON/i.test(`${f.value} ${f.lib}`))) { part('Relais', 'none', [], { note: 'Spule und Kontakte werden nicht simuliert. Spulenstrom ersatzweise als Last eintragen, wenn die Spule an einem Stecker liegt.' }); continue }
    if (pk.style === 'transformer' || /^(T|TR|TRF)$/.test(prefix) && /TRAFO|TRANSFORM|ETHERNET|BALUN/i.test(`${f.value} ${f.lib}`)) { part('Übertrager', 'none', [], { note: 'Übertrager und Transformatoren werden nicht simuliert.' }); continue }
    if (/^(J|X|CN|P|BT|CON|K|TP)$/.test(prefix) || ['connector', 'terminal', 'header', 'socket', 'usb', 'jack', 'rj45', 'xt', 'sdcard', 'battery'].includes(pk.kind) || (pk.kind === 'none' && pads.length <= 6)) {
      for (const p of pads) if (p.net && !isGnd(p.net) && !mains.has(p.net)) { const n = board.nets[p.net]; const l = connNets.get(n) ?? []; if (!l.includes(f.ref)) l.push(f.ref); connNets.set(n, l) }
      if (!pads.some(p => mains.has(p.net))) connFps.push({ f, pk })
      part('Anschluss', 'ok', [], { note: 'Quelle oder Last unter „Anschlüsse" einstellbar.' }); continue
    }
    // Baustein ohne Funktionsmodell: wenigstens sein Versorgungsstrom, wenn er bekannt ist (gleiche Werte wie in sim/translate.ts)
    if (/^(U|IC)$/.test(prefix) && pads.some(p => isGnd(p.net))) {
      const volts = (n: string) => railOf(n), net = supplyNet(sp, n => isGnd(board.nets.indexOf(n)), volts)?.net, v = net ? volts(net) : undefined
      const m = net ? icLoad(`${f.value} ${f.lib} ${f.props.LibRef ?? ''} ${f.props.Description ?? ''}`, sp.seed, v) : undefined
      if (net && m) {
        const i = m.i.typ / 1000, e = add({ t: 'I', ref: f.ref, a: nodeOfNet(board.nets.indexOf(net), f.ref, ''), b: 0, i, vmin: 0.8 * (v && v > 0.5 ? v : 3.3) })
        part(d?.desc ?? pk.label, 'assumed', [e], { note: `Nur der Versorgungsstrom ist gerechnet (${parVal(m.i)} an ${net}); die Funktion wird nicht simuliert, seine Ausgänge sind offen.`, basis: { method: 'Konstantstromlast', inputs: parInputs({ Versorgungsstrom: m.i }, f.ref) } })
        continue
      }
    }
    if (/^(RV|VDR|MOV|TVS|GDT)$/.test(prefix)) { part('Schutzbauteil', 'none', [], { note: 'Im Normalbetrieb ohne Einfluss – nicht simuliert.' }); continue }
    part(d?.desc ?? pk.label, 'none', [], { note: whyNot(f, prefix, distinct.filter(Boolean).length, !!d, r.cls) })
  }

  // ---------- Externe Quellen und Lasten an Steckverbindern ----------
  const conns = describeConnectors(board, connFps, isGnd, parseOhm)
  const pinsOfNet = new Map<string, ConnInfo['pins']>()
  for (const c of conns) for (const p of c.pins) if (p.net && !p.gnd) { const l = pinsOfNet.get(p.net) ?? []; l.push(p); pinsOfNet.set(p.net, l) }
  // Expertenmodus: Pins mit eigener Einstellung (gespeicherte Teilangaben mit den Vorgaben ergänzt)
  const expert = !!cfg.connExpert
  const pinCfg = new Map<string, ConnPinCfg>()
  if (expert) for (const [key, c] of Object.entries(cfg.connPins ?? {})) if (c && c.role) pinCfg.set(key, { ...connPinDefault(), ...c } as ConnPinCfg)
  const onBoard = new Set(driven)             // Netze, die eine Quelle auf der Platine haben (vor den Einspeisungen)
  const plugged = new Set<string>()
  const ext: ExtNet[] = []
  const basis = new Map<string, 'user' | 'name' | 'iface'>() // Herkunft der Quelle je Netz
  const given = new Map(Object.entries(board.netVolts ?? {}).map(([k, x]) => [board.nets[netIndex(board, k)], x] as const))
  for (const [net, refs] of connNets) {
    const v = railOf(net)
    const cps = pinsOfNet.get(net) ?? []
    const roles = [...new Set(cps.map(p => p.role))]
    const byPins = cps.filter(p => pinCfg.has(p.key)).map(p => p.key)
    let applied = cfg.ext[net], suggested = false, why = ''
    if (applied?.role === 'source') basis.set(net, 'user')
    if (!applied) {
      // Batterie nur mit genau einem Pluspol gegen Masse: bei Zellenhaltern in Reihe hat jeder Abgriff eine andere Spannung
      const bat = conns.find(c => c.battery && c.pins.some(p => p.gnd) && new Set(c.pins.filter(p => p.role === 'bat').map(p => p.net)).size === 1 && cps.some(p => p.ref === c.ref && p.role === 'bat'))?.battery
      const signal = NO_SUPPLY.test(netLeaf(net))
      const usb = cps.find(p => p.role === 'vbus' && conns.find(c => c.ref === p.ref && (c.type === 'usb' || c.type === 'usb-c')))
      const via = cps.find(p => p.role === 'power' && p.via && (railOf(p.via) ?? 0) > 0)
      const said = given.get(net)
      if (said && said.nom > 0 && !driven.has(net)) { applied = { role: 'source', value: said.nom }; suggested = true; basis.set(net, 'user'); why = `${said.source === 'plan' ? 'Entwurfsplan' : 'Angabe des Nutzers'}: ${net} führt ${String(said.nom).replace('.', ',')} V – als Einspeisung angenommen.` }
      else if (v !== undefined && v > 0 && !signal && !driven.has(net)) { applied = { role: 'source', value: v }; suggested = true; basis.set(net, 'name'); why = `Netz heißt ${net} und hat sonst keine Quelle – als Einspeisung mit ${String(v).replace('.', ',')} V angenommen.` }
      else if (v === undefined && usb && !driven.has(net)) { applied = { role: 'source', value: 5 }; suggested = true; basis.set(net, 'iface'); why = `VBUS an ${usb.ref} (${net}) – als Einspeisung mit 5 V angenommen (USB 2.0 Spec 7.2.1, Tab. 7-7: 4,75–5,25 V am Host-Port).` }
      else if (v === undefined && via && !driven.has(net) && !driven.has(via.via!)) { const vv = railOf(via.via!)!; applied = { role: 'source', value: vv }; suggested = true; basis.set(net, 'name'); why = `${via.key} führt ${via.detail} – als Einspeisung mit ${String(vv).replace('.', ',')} V angenommen.` }
      else if (v === undefined && bat && !driven.has(net)) { applied = { role: 'source', value: bat.v }; suggested = true; basis.set(net, 'iface'); why = `Batterie an ${refs.join(', ')} (${net}) – ${bat.why}.` }
      else applied = { role: 'none', value: v && v > 0 ? v : 10 }
    }
    if (byPins.some(k => pinCfg.get(k)!.role === 'source' || pinCfg.get(k)!.role === 'signal')) basis.set(net, 'user')
    ext.push({ net, refs, applied, suggested, why, roles, ...(byPins.length ? { byPins } : {}) })
  }
  // Ein Netz hinter einer Sicherung, einem Ferrit oder einer Drossel wird schon vom Netz davor versorgt: Dessen eigene, nur aus
  // dem Netznamen abgeleitete Einspeisung entfällt, wenn davor eine eingestellte oder aus der Schnittstelle (USB, Batterie) folgt.
  const series = new Map<string, string[]>()
  for (const f of board.footprints) {
    const ps = f.pads.filter(p => isPin(p))
    if (ps.length !== 2 || !/^(F|FB|L)\d/i.test(f.ref) || !ps[0].net || !ps[1].net || ps[0].net === ps[1].net) continue
    const [a, b] = [board.nets[ps[0].net], board.nets[ps[1].net]]
    series.set(a, [...(series.get(a) ?? []), `${b}|${f.ref}`]); series.set(b, [...(series.get(b) ?? []), `${a}|${f.ref}`])
  }
  for (const x of ext) {
    if (!x.suggested || basis.get(x.net) !== 'name') continue
    const feed = (series.get(x.net) ?? []).map(s => s.split('|')).find(([n]) => basis.get(n) === 'user' || basis.get(n) === 'iface')
    if (feed) { x.applied = { role: 'none', value: x.applied.value }; x.suggested = false; x.why = `wird über ${feed[1]} aus ${feed[0]} versorgt`; basis.delete(x.net) }
  }
  // Hinter einer Diode an einer anderen Einspeisung: wird von dort gespeist, eine zweite Quelle an dieser Stelle überdeckte Diode und Spannungsabfall
  const sourced = new Map(ext.filter(x => x.applied.role === 'source' && x.applied.value > 0).map(x => [netNode.get(x.net), x.net]))
  for (const x of ext) {
    if (!x.suggested || basis.get(x.net) !== 'name') continue
    const k = netNode.get(x.net), e = elems.find(e => e.t === 'D' && e.k === k && e.a > 0 && !e.bv && (sourced.has(e.a) || driven.has(nodes[e.a])))
    if (e?.t === 'D') { x.applied = { role: 'none', value: x.applied.value }; x.suggested = false; x.why = `wird über ${e.ref} aus ${nodes[e.a]} versorgt`; basis.delete(x.net); sourced.delete(k) }
  }
  for (const x of ext) {
    const node = netNode.get(x.net)
    if (x.byPins || node === undefined) continue
    if (x.applied.role === 'source' && x.applied.value > 0) { add({ t: 'V', ref: `Quelle ${x.net}`, a: node, b: 0, wave: dc(x.applied.value), rs: 0.02 }); driven.add(x.net); x.refs.forEach(r => plugged.add(r)) }
    if (x.applied.role === 'load' && x.applied.value > 0) add({ t: 'R', ref: `Last ${x.net}`, a: node, b: 0, r: x.applied.value })
  }

  // ---------- Expertenmodus: jeder Steckerpin einzeln ----------
  const connPins: ConnPinState[] = []
  const de = (x: number) => String(+x.toPrecision(4)).replace('.', ',')
  const sigOf = (c: ConnPinCfg) => c.role === 'source' ? `Quelle ${de(c.v)} V` : c.role === 'signal' ? `Signal ${de(c.lo)}/${de(c.v)} V ${de(c.f)} Hz ${Math.round(c.duty * 100)} %` : c.role === 'gnd' ? 'GND' : c.role === 'load' ? (c.load === 'amp' ? `Last ${de(c.i)} A` : `Last ${de(c.r)} Ω`) : 'offen'
  for (const c of conns) for (const p of c.pins) {
    const pc = pinCfg.get(p.key)
    if (!pc || !p.net || p.gnd) continue
    const st: ConnPinState = { key: p.key, ref: p.ref, pad: p.pad, net: p.net, cfg: pc }
    const node = netNode.get(p.net)
    if (node !== undefined) {
      const ri = Math.max(1e-3, pc.ri)
      if (pc.role === 'source' && pc.v > 0) { st.elem = add({ t: 'V', ref: `Quelle ${p.key}`, a: node, b: 0, wave: dc(pc.v), rs: ri }); driven.add(p.net); plugged.add(p.ref) }
      if (pc.role === 'signal' && pc.f > 0) {
        const duty = Math.min(0.99, Math.max(0.01, pc.duty))
        st.elem = add({ t: 'V', ref: `Signal ${p.key}`, a: node, b: 0, wave: { kind: 'pwm', v0: pc.lo, v1: pc.v, f: pc.f, duty, tr: Math.min(20e-9 * 50, 0.01 / pc.f) }, rs: ri }); driven.add(p.net); plugged.add(p.ref)
      }
      if (pc.role === 'gnd') st.elem = add({ t: 'R', ref: `GND ${p.key}`, a: node, b: 0, r: 0.01 })
      if (pc.role === 'load' && pc.load === 'ohm' && pc.r > 0) st.elem = add({ t: 'R', ref: `Last ${p.key}`, a: node, b: 0, r: pc.r })
      if (pc.role === 'load' && pc.load === 'amp' && pc.i > 0) st.elem = add({ t: 'I', ref: `Last ${p.key}`, a: node, b: 0, i: pc.i, vmin: CC_LOAD_VMIN })
    }
    connPins.push(st)
  }
  // Widersprüche: mehrere treibende Vorgaben (Quelle, Signal, GND) mit verschiedenen Werten am selben Netz
  const byNet = new Map<string, ConnPinState[]>()
  for (const s of connPins) { const l = byNet.get(s.net) ?? []; l.push(s); byNet.set(s.net, l) }
  for (const [net, l] of byNet) {
    const drivers = l.filter(s => s.cfg.role === 'source' || s.cfg.role === 'signal' || s.cfg.role === 'gnd')
    const kinds = new Set(drivers.map(s => sigOf(s.cfg)))
    if (kinds.size > 1) {
      drivers.forEach(s => { s.conflict = true })
      warnings.push(`Widersprüchliche Pin-Vorgaben am Netz ${net}: ${drivers.map(s => `${s.key} ${sigOf(s.cfg)}`).join(', ')}. Die Pins liegen auf demselben Netz – zwei verschiedene Quellen gegeneinander treiben einen Ausgleichsstrom, der nur durch die Innenwiderstände begrenzt ist.`)
    }
    const g = l.find(s => s.cfg.role === 'gnd')
    if (g && onBoard.has(net)) warnings.push(`${g.key} ist mit GND verbunden, das Netz ${net} wird aber auf der Platine versorgt – das ist ein Kurzschluss der Versorgung.`)
  }
  if (![...driven].length) warnings.push('Die Schaltung hat keine Spannungsquelle. Unter „Anschlüsse" eine Einspeisung wählen (z. B. am Versorgungsstecker).')
  const none = parts.filter(p => p.status === 'none' && !/Anschluss|Netzspannung|Schutzbauteil|Schutzdiode|Quarz|nicht bestückt/.test(p.model))
  if (none.length) warnings.push(`${none.length} ${none.length === 1 ? 'Bauteil' : 'Bauteile'} ohne Simulationsmodell: ${none.slice(0, 8).map(p => p.ref).join(', ')}${none.length > 8 ? ' …' : ''}.`)
  const controller = pins.find(p => p.ref === cfg.fwRef)?.ref ?? pins.find(p => !istZusatz(board.footprints.find(f => f.ref === p.ref)?.value ?? ''))?.ref ?? pins[0]?.ref
  return { circuit: { nodes, elems }, parts, netNode, ground, pins, ...(controller ? { controller } : {}), switches, ext, conns, connPins, plugged: [...plugged], warnings }
}

export interface BoardSim { built: BuiltCircuit; result: SimResult; duration: number; power: Record<string, number>; basis?: Basis }
/** Verfahren und Grenzen der Zeitrechnung (für die Anzeige) */
export const SIM_BASIS: Basis = {
  method: 'Knotenanalyse im Zeitverlauf (Trapezregel, Schrittfehler höchstens 0,2 %), Start im Gleichstrom-Arbeitspunkt',
  limits: ['Leiterbahnen ohne Widerstand und Induktivität', 'Kondensatoren mit Nennwert, ohne Serienwiderstand und Kapazitätsverlust bei Gleichspannung', 'Spulen ohne Sättigung', 'Regler ohne Strombegrenzung, Anlauf und Restwelligkeit', 'Bauteilwerte typisch bei 25 °C']
}

/** Zeitfenster und Schrittweite passend zu den eingestellten PWM-Signalen wählen. */
export function simWindow(cfg: CircuitConfig, duration?: number): { duration: number; maxStep: number; samples: number } {
  const fs = Object.values(cfg.pins).filter(p => p.mode === 'pwm' && p.f > 0).map(p => p.f)
  if (cfg.connExpert) for (const c of Object.values(cfg.connPins ?? {})) if (c?.role === 'signal' && (c.f ?? 0) > 0) fs.push(c.f!)
  const fmax = fs.length ? Math.max(...fs) : 0, fmin = fs.length ? Math.min(...fs) : 0
  const dur = duration ?? (fmin ? Math.min(0.5, 4 / fmin) : 0.02)
  const samples = 1600
  const maxStep = fmax ? Math.max(dur / 40000, 1 / (fmax * 50)) : dur / samples
  return { duration: dur, maxStep, samples }
}

export function simulateBoard(board: Board, pkgs: Map<string, PkgInfo>, lib: PartLibrary, cfg: CircuitConfig, duration?: number, onProgress?: (f: number) => void): BoardSim {
  const built = buildCircuit(board, pkgs, lib, cfg)
  const w = simWindow(cfg, duration)
  const result = runTransient(built.circuit, { ...w, mean: true }, onProgress)
  const power: Record<string, number> = {}
  for (const p of built.parts) {
    let s = 0
    for (const e of p.elems) s += result.pAvg[e] * (p.lossFactor ?? 1)
    if (s > 1e-6) power[p.ref] = s
  }
  return { built, result, duration: w.duration, power, basis: SIM_BASIS }
}
