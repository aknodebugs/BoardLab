// Leitet aus der Platine (Bauteile, Pads, Netze) eine simulierbare Schaltung ab.
// Bauteilmodelle kommen aus Wert, Gehäuse und Bauteildatenbank; was nicht modelliert werden kann,
// wird ausgewiesen statt stillschweigend weggelassen.
import type { Board, Footprint } from '../model'
import type { PkgInfo } from '../packages'
import { resolvePart, railVoltage, type PartLibrary } from '../parts/resolve'
import { mainsNets } from '../emc/analyze'
import { dc, runTransient, type Circuit, type Elem, type SimResult, type Wave } from './sim'
import { describeConnectors, type ConnInfo, type PinRole } from './connectors'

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
  gpio: Record<string, number>         // GPIO-Nummer je "REF.PAD" (überschreibt die automatische Zuordnung)
  connPins?: Record<string, Partial<ConnPinCfg>> // je Steckerpin "REF.PAD" (Expertenmodus); fehlt in älteren Speicherständen
  connExpert?: boolean                 // Expertenmodus: Steckerpins einzeln statt je Netz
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
  switches: string[]
  ext: ExtNet[]
  conns: ConnInfo[]               // Steckverbinder als Schnittstelle mit Pinrollen
  connPins: ConnPinState[]        // Expertenmodus: Pins mit eigener Einstellung
  plugged: string[]               // Steckverbinder, an denen etwas eingespeist wird (Gegenstecker zeigen)
  warnings: string[]
}

/** Schutzdioden (TVS, ESD-Arrays): im Normalbetrieb ohne Einfluss */
const PROTECTION = /TVS|ESD|SMAJ|SMBJ|SMCJ|SMF\d|P6KE|P4SMA|PESD|USBLC|TPD\d|PRTR|SRV05/i
const GND_RE = /^\/?(GND|AGND|DGND|PGND|SGND|VSS|0V|EARTH|MASSE)/i
const num = (s: string) => parseFloat(s.replace(',', '.'))

export function parseOhm(v: string): number | undefined {
  const s = v.trim()
  let m = s.match(/^(\d+)([RkKM])(\d+)/)                       // 4k7, 0R1
  if (m) return parseFloat(`${m[1]}.${m[3]}`) * ({ R: 1, k: 1e3, K: 1e3, M: 1e6 } as Record<string, number>)[m[2]]
  m = s.match(/^(\d+(?:[.,]\d+)?)\s*(mΩ|mR|mOhm|m(?=\s|$)|k|K|M|G|R|Ω|Ohm|E)?/)
  if (!m) return undefined
  const u = m[2] ?? ''
  const f = /^m/.test(u) ? 1e-3 : u === 'k' || u === 'K' ? 1e3 : u === 'M' ? 1e6 : u === 'G' ? 1e9 : 1
  const r = num(m[1]) * f
  return Number.isFinite(r) ? r : undefined
}
export function parseFarad(v: string): number | undefined {
  let m = v.match(/(\d+)([pnuµ])(\d+)/)
  const f = { p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, m: 1e-3 } as Record<string, number>
  if (m) return parseFloat(`${m[1]}.${m[3]}`) * f[m[2]]
  m = v.match(/(\d+(?:[.,]\d+)?)\s*([pnuµm])F?/)
  return m ? num(m[1]) * f[m[2]] : undefined
}
export function parseHenry(v: string): number | undefined {
  const m = v.match(/(\d+(?:[.,]\d+)?)\s*([nuµm])H/)
  return m ? num(m[1]) * ({ n: 1e-9, u: 1e-6, 'µ': 1e-6, m: 1e-3 } as Record<string, number>)[m[2]] : undefined
}
const eng = (v: number, unit: string) => {
  const a = Math.abs(v)
  const [f, p] = a >= 1e6 ? [1e6, 'M'] : a >= 1e3 ? [1e3, 'k'] : a >= 1 ? [1, ''] : a >= 1e-3 ? [1e-3, 'm'] : a >= 1e-6 ? [1e-6, 'µ'] : a >= 1e-9 ? [1e-9, 'n'] : [1e-12, 'p']
  return `${+(v / (f as number)).toPrecision(3)} ${p}${unit}`.replace('.', ',')
}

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

/** fwPins: alle Controller-Pins als schaltbare Quellen anlegen (für die Firmware-Simulation). */
export function buildCircuit(board: Board, pkgs: Map<string, PkgInfo>, lib: PartLibrary, cfg: CircuitConfig, fwPins = false): BuiltCircuit {
  const warnings: string[] = []
  const mains = mainsNets(board)
  const gndIdx = board.nets.findIndex((n, i) => i > 0 && (GND_RE.test(n) || railVoltage(n) === 0))
  if (gndIdx < 0) throw new Error('Kein Massenetz gefunden (GND, VSS, 0V …). Ohne Bezugspotential lässt sich die Schaltung nicht simulieren.')
  const ground = board.nets[gndIdx]
  const isGnd = (n: number) => n > 0 && (GND_RE.test(board.nets[n]) || railVoltage(board.nets[n]) === 0)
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
  const rv = (n: number) => n > 0 ? railVoltage(board.nets[n]) : undefined

  for (const f of board.footprints) {
    const pk = pkgs.get(f.ref)
    const pads = f.pads.filter(p => p.type !== 'np_thru')
    if (!f.ref || !pk || pads.length < 2) continue
    const part = (model: string, status: PartSim['status'], el: number[], extra: Partial<PartSim> = {}) => parts.push({ ref: f.ref, value: f.value, model, status, elems: el, ...extra })
    if (pads.some(p => mains.has(p.net)) && !/^PS|IRM|HLK/i.test(f.ref + f.value)) { part('an Netzspannung', 'none', [], { note: 'Die Netzspannungsseite wird nicht simuliert.' }); continue }
    const r = resolvePart(f, pk, lib)
    const d = r.data
    const prefix = (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
    const N = (p: typeof pads[number]) => nodeOfNet(p.net, f.ref, p.num)
    const distinct = [...new Set(pads.map(p => p.net))]
    const two = pads.length === 2 || (distinct.length === 2 && pads.every(p => p.net))
    // Pad 1 = das mit der kleinsten Bezeichnung (die Reihenfolge in der Datei ist beliebig)
    const byNum = [...pads].sort((x, y) => x.num.localeCompare(y.num, undefined, { numeric: true }))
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
    if (d?.cls === 'ldo' || d?.cls === 'switcher') {
      const g = pads.find(p => isGnd(p.net))
      const rails = [...new Set(pads.filter(p => p.net && !isGnd(p.net)).map(p => p.net))]
      let vset = d.vout
      const mv = f.value.toUpperCase().match(/78[LM]?(\d\d)|K78(\d\d)|1117[-_ ]?(\d[.V]\d|\d\d?)|-(\d\.\d)\b/)
      if (!vset && mv) { const s = mv[1] ?? mv[2] ?? mv[3] ?? mv[4]; vset = parseFloat(s.replace('V', '.')); if (/^\d\d$/.test(s) && (mv[1] || mv[2])) vset = +s }
      let out = rails.find(n => vset !== undefined && rv(n) !== undefined && Math.abs(rv(n)! - vset) < 0.05)
      if (out === undefined && rails.length === 2) out = (rv(rails[0]) ?? 1e9) <= (rv(rails[1]) ?? 1e9) ? rails[0] : rails[1]
      const inp = rails.find(n => n !== out)
      if (vset === undefined && out !== undefined) vset = rv(out)
      if (g && out !== undefined && inp !== undefined && vset) {
        const sw = d.cls === 'switcher'
        const e = add({ t: 'REG', ref: f.ref, in: nodeOfNet(inp, f.ref, ''), out: nodeOfNet(out, f.ref, ''), gnd: 0, vset, dropout: d.dropout ?? (sw ? 1.5 : 1.2), iq: sw ? 0.002 : 0.005, eff: d.efficiency ?? 0.88, switching: sw })
        driven.add(board.nets[out])
        part(`${sw ? 'Schaltregler' : 'Linearregler'} ${board.nets[inp]} → ${String(vset).replace('.', ',')} V`, 'ok', [e], { pins: `Eingang ${board.nets[inp]}, Ausgang ${board.nets[out]}` })
      } else part('Spannungsregler', 'none', [], { note: 'Eingang, Ausgang oder Masse nicht eindeutig – Netze nach ihrer Spannung benennen.' })
      continue
    }
    if (d?.cls === 'module' || d?.cls === 'mcu') {
      const vinP = pads.find(p => /^(5V|VIN|VBUS|VUSB|V5|\+5V)$/i.test(p.num)), v33P = pads.find(p => /^(3V3|3\.3V|3V|VDD|VCC)$/i.test(p.num))
      const el: number[] = []
      let vio = 3.3, supply = 0
      if (d.cls === 'module' && vinP && vinP.net && v33P) {
        supply = nodeOfNet(v33P.net, f.ref, v33P.num)
        el.push(add({ t: 'REG', ref: f.ref, in: N(vinP), out: supply, gnd: 0, vset: 3.3, dropout: 0.3, iq: 0.002, eff: 1, switching: false }))
        if (v33P.net) driven.add(board.nets[v33P.net])
      } else {
        const rails = pads.filter(p => p.net && (rv(p.net) ?? 0) > 0)
        const best = rails.sort((a, b) => rv(a.net)! - rv(b.net)!)[0]
        if (best) { supply = N(best); vio = rv(best.net)! }
      }
      if (supply) el.push(add({ t: 'I', ref: f.ref, a: supply, b: 0, i: (d.pTyp ?? 0.1) / vio }))
      for (const p of pads) {
        if (!p.net || isGnd(p.net) || rv(p.net) !== undefined || p === vinP || p === v33P) continue
        const key = `${f.ref}.${p.num}`
        // GPIO-Nummer: aus dem Pad-Namen (5, IO5, GPIO5, D5) – bei DevKit-Boards mit durchnummerierten Pads aus der Belegungstabelle
        const mNum = p.num.match(/^(?:IO|GPIO|GP|D|G|P)?(\d+)$/i)
        const devkit = /DEVKIT/i.test(f.value + f.lib) && pads.length === 30 && pads.every(q => /^\d+$/.test(q.num))
        const auto = devkit ? DEVKIT30[+p.num] : mNum ? +mNum[1] : undefined
        const info: PinInfo = { key, ref: f.ref, pad: p.num, net: board.nets[p.net], vio, gpio: cfg.gpio?.[key] ?? auto, guessed: cfg.gpio?.[key] === undefined && devkit, node: N(p) }
        pins.push(info)
        const pc = cfg.pins[key]
        if (fwPins) { info.elem = add({ t: 'V', ref: key, a: N(p), b: 0, wave: dc(0), rs: 1e9 }); continue }
        if (!pc || pc.mode === 'in') continue
        const wave: Wave = pc.mode === 'pwm' ? { kind: 'pwm', v0: 0, v1: vio, f: pc.f, duty: pc.duty, tr: Math.min(20e-9 * 50, 0.01 / pc.f) } : dc(pc.mode === 'high' ? vio : 0)
        add({ t: 'V', ref: key, a: N(p), b: 0, wave, rs: 30 }) // Pin-Treiber: zählt nicht zur Verlustleistung des Bausteins
      }
      part(d.cls === 'module' ? 'Controller-Modul' : 'Mikrocontroller', supply ? 'ok' : 'assumed', el, { note: `Versorgung mit typ. ${String(d.pTyp ?? 0.1).replace('.', ',')} W, Pins einzeln einstellbar. Firmware wird noch nicht ausgeführt.` })
      continue
    }

    // ---------- Halbleiter ----------
    if ((d?.cls === 'mosfet' || d?.cls === 'bjt') && new Set(pads.map(p => p.num)).size >= 3) {
      const names = [...new Set(pads.map(p => p.num))]
      const letters = names.every(n => /^[GDSBCE]$/i.test(n))
      const order = (cfg.pinmap[f.ref] ?? defaultPinout(d.mpn ?? f.value, d.cls, pk, f)).toUpperCase()
      const sorted = [...names].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      const nodeOf = (term: string): number => {
        const name = letters ? names.find(n => n.toUpperCase() === term) : sorted[order.indexOf(term)]
        const p = pads.find(q => q.num === name)
        return p ? N(p) : 0
      }
      const pinTxt = letters ? 'Pads nach Namen' : sorted.slice(0, 3).map((n, i) => `${n}=${order[i]}`).join(' ')
      if (d.cls === 'mosfet') {
        const drive = d.vgsDrive ?? 10
        const vth = drive <= 5 ? 1.0 : /^(IRL|AO|SI|FDS|NTD|PMV)/i.test(d.mpn ?? '') ? 1.8 : 3
        const kp = 1 / ((d.rdsOn ?? 50) * 1e-3 * (drive - vth))
        const e = add({ t: 'M', ref: f.ref, d: nodeOf('D'), g: nodeOf('G'), s: nodeOf('S'), p: d.channel === 'P', vth, kp, vovMax: drive - vth })
        part(`${d.channel}-Kanal-MOSFET, ${d.rdsOn} mΩ`, letters || cfg.pinmap[f.ref] ? 'ok' : 'assumed', [e], { pins: pinTxt, kind: 'transistor', note: letters ? undefined : 'Pinbelegung nach Standard des Gehäuses angenommen.' })
      } else {
        const e = add({ t: 'Q', ref: f.ref, c: nodeOf('C'), b: nodeOf('B'), e: nodeOf('E'), pnp: d.polarity === 'PNP', bf: /TIP12/.test(d.mpn ?? '') ? 1000 : 200, is: 1e-14 })
        part(`${d.polarity}-Transistor`, letters || cfg.pinmap[f.ref] ? 'ok' : 'assumed', [e], { pins: pinTxt, kind: 'transistor', note: letters ? undefined : 'Pinbelegung nach Standard des Gehäuses angenommen.' })
      }
      continue
    }
    const isLed = r.cls === 'led' || pk.kind === 'chipLED' || pk.kind === 'ledTHT'
    if (two && !isLed && r.cls === 'diode' && PROTECTION.test(`${f.value} ${f.lib}`)) { part('Schutzdiode (TVS/ESD)', 'none', [], { note: 'Leitet im Normalbetrieb nicht – nicht simuliert.' }); continue }
    if (two && (r.cls === 'diode' || isLed) && d?.cls !== 'led') {
      // Polung: Pad-Namen A/K/+/− haben Vorrang, dann die Pinnamen im Schaltplan (Pin-Nummer = Pad-Nummer, z. B. aus dem
      // EasyEDA-Schaltplanimport); sonst KiCad und EasyEDA (LCSC-Bibliothek) 1 = Kathode, andere Quellen 1 = Anode.
      // Die Regel gilt nicht überall: Im Projekt TC-PWR ist z. B. bei der LED KT-0603R Pad 1 die Anode (Schaltplan-Pin 1 = A).
      const role = schRoles(board, f.ref)
      const byName = pads.find(p => /^(A|\+|ANODE)$/i.test(p.num)) ?? pads.find(p => /^(A|\+|ANODE)$/i.test(role.get(p.num) ?? ''))
      const kName = pads.find(p => /^(K|C|-|CATHODE|KATHODE)$/i.test(p.num)) ?? pads.find(p => /^(K|C|-|CATHODE|KATHODE)$/i.test(role.get(p.num) ?? ''))
      let a = byName ?? (kName ? pads.find(p => p !== kName)! : board.source === 'kicad' || board.source === 'easyeda' ? pb : pa)
      let k = pads.find(p => p.net !== a.net || p !== a) ?? pb
      if (a === k) k = a === pa ? pb : pa
      if (cfg.flip[f.ref]) { const t = a; a = k; k = t }
      const txt = (f.value + ' ' + f.lib).toLowerCase()
      const model = isLed ? (/gr[uü]n|green|blau|blue|wei[sß]|white/.test(txt) ? { is: 1e-18, n: 3.1, name: 'LED (ca. 3,0 V)' } : { is: 1e-18, n: 1.95, name: 'LED (ca. 1,9 V)' })
        : /SS\d|1N58|B58|MBR|SCHOTTKY|BAT/i.test(f.value) ? { is: 1e-7, n: 1.3, name: 'Schottky-Diode' }
          : /1N4148|LL4148|1N914|BAV|BAS/i.test(f.value) ? { is: 2.5e-9, n: 1.75, name: 'Kleinsignaldiode' } : { is: 5e-9, n: 1.9, name: 'Gleichrichterdiode' }
      const e = add({ t: 'D', ref: f.ref, a: N(a), k: N(k), is: model.is, n: model.n, rs: 0 })
      part(model.name, byName || kName ? 'ok' : 'assumed', [e], { kind: 'diode', pins: `Anode an ${a.net ? board.nets[a.net] : 'offen'}`, note: byName || kName ? undefined : 'Polung aus der Pad-Nummer angenommen – falls falsch herum, hier umdrehen.' })
      continue
    }

    // ---------- Passive ----------
    if (two && (r.cls === 'resistor' || prefix === 'R')) {
      const ohm = parseOhm(f.value)
      if (ohm === undefined) { part('Widerstand', 'none', [], { note: `Wert „${f.value}" nicht lesbar.` }); continue }
      part(`Widerstand ${eng(ohm, 'Ω')}`, 'ok', [add({ t: 'R', ref: f.ref, a: N(pa), b: N(pb), r: Math.max(ohm, 1e-4) })]); continue
    }
    if (two && (r.cls === 'capacitor' || prefix === 'C')) {
      const far = parseFarad(f.value)
      if (far === undefined) { part('Kondensator', 'none', [], { note: `Wert „${f.value}" nicht lesbar.` }); continue }
      part(`Kondensator ${eng(far, 'F')}`, 'ok', [add({ t: 'C', ref: f.ref, a: N(pa), b: N(pb), c: far })]); continue
    }
    if (two && (prefix === 'L' || prefix === 'FB' || pk.kind === 'chipL')) {
      const h = parseHenry(f.value)
      if (h === undefined) part('Ferrit / Drossel', 'assumed', [add({ t: 'R', ref: f.ref, a: N(pa), b: N(pb), r: 0.05 })], { note: 'Als 50 mΩ angenommen.' })
      else part(`Induktivität ${eng(h, 'H')}`, 'ok', [add({ t: 'L', ref: f.ref, a: N(pa), b: N(pb), l: h, rs: 0.05 })])
      continue
    }
    if (two && (prefix === 'F' || pk.kind === 'fuseTHT' || pk.kind === 'chipF')) { part('Sicherung', 'ok', [add({ t: 'R', ref: f.ref, a: N(pa), b: N(pb), r: 0.05 })], { note: 'Als 50 mΩ gerechnet.' }); continue }
    if ((prefix === 'SW' || prefix === 'S' || prefix === 'BTN' || pk.kind === 'switch') && distinct.filter(Boolean).length === 2) {
      const closed = !!cfg.closed[f.ref]
      switches.push(f.ref)
      part(closed ? 'Taster (gedrückt)' : 'Taster (offen)', 'ok', [add({ t: 'SW', ref: f.ref, a: N(pa), b: N(pb), closed, ron: 0.05 })], { kind: 'switch' }); continue
    }
    if (/^(J|X|CN|P|BT|CON|K|TP)$/.test(prefix) || ['connector', 'terminal', 'header', 'socket', 'usb', 'jack', 'rj45', 'sdcard', 'battery'].includes(pk.kind) || (pk.kind === 'none' && pads.length <= 6)) {
      for (const p of pads) if (p.net && !isGnd(p.net) && !mains.has(p.net)) { const n = board.nets[p.net]; const l = connNets.get(n) ?? []; if (!l.includes(f.ref)) l.push(f.ref); connNets.set(n, l) }
      if (!pads.some(p => mains.has(p.net))) connFps.push({ f, pk })
      part('Anschluss', 'ok', [], { note: 'Quelle oder Last unter „Anschlüsse" einstellbar.' }); continue
    }
    if (/^(RV|VDR|MOV|Y|XTAL|TVS)$/.test(prefix)) { part(prefix === 'Y' ? 'Quarz' : 'Schutzbauteil', 'none', [], { note: 'Im Normalbetrieb ohne Einfluss – nicht simuliert.' }); continue }
    part(d?.desc ?? pk.label, 'none', [], { note: d?.cls === 'ic' ? 'Logikfunktion dieses Bausteins wird noch nicht simuliert; seine Ausgänge sind offen.' : 'Für dieses Bauteil gibt es noch kein Simulationsmodell.' })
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
  for (const [net, refs] of connNets) {
    const v = railVoltage(net)
    const cps = pinsOfNet.get(net) ?? []
    const roles = [...new Set(cps.map(p => p.role))]
    const byPins = cps.filter(p => pinCfg.has(p.key)).map(p => p.key)
    let applied = cfg.ext[net], suggested = false, why = ''
    if (applied?.role === 'source') basis.set(net, 'user')
    if (!applied) {
      const bat = conns.find(c => c.battery && cps.some(p => p.ref === c.ref && p.role === 'bat'))?.battery
      const usb = cps.find(p => p.role === 'vbus' && conns.find(c => c.ref === p.ref && (c.type === 'usb' || c.type === 'usb-c')))
      const via = cps.find(p => p.role === 'power' && p.via && (railVoltage(p.via) ?? 0) > 0)
      if (v !== undefined && v > 0 && !driven.has(net)) { applied = { role: 'source', value: v }; suggested = true; basis.set(net, 'name'); why = `Netz heißt ${net} und hat sonst keine Quelle – als Einspeisung mit ${String(v).replace('.', ',')} V angenommen.` }
      else if (v === undefined && usb && !driven.has(net)) { applied = { role: 'source', value: 5 }; suggested = true; basis.set(net, 'iface'); why = `VBUS an ${usb.ref} (${net}) – als Einspeisung mit 5 V angenommen (USB 2.0 Spec 7.2.1, Tab. 7-7: 4,75–5,25 V am Host-Port).` }
      else if (v === undefined && via && !driven.has(net) && !driven.has(via.via!)) { const vv = railVoltage(via.via!)!; applied = { role: 'source', value: vv }; suggested = true; basis.set(net, 'name'); why = `${via.key} führt ${via.detail} – als Einspeisung mit ${String(vv).replace('.', ',')} V angenommen.` }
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
    const ps = f.pads.filter(p => p.type !== 'np_thru')
    if (ps.length !== 2 || !/^(F|FB|L)\d/i.test(f.ref) || !ps[0].net || !ps[1].net || ps[0].net === ps[1].net) continue
    const [a, b] = [board.nets[ps[0].net], board.nets[ps[1].net]]
    series.set(a, [...(series.get(a) ?? []), `${b}|${f.ref}`]); series.set(b, [...(series.get(b) ?? []), `${a}|${f.ref}`])
  }
  for (const x of ext) {
    if (!x.suggested || basis.get(x.net) !== 'name') continue
    const feed = (series.get(x.net) ?? []).map(s => s.split('|')).find(([n]) => basis.get(n) === 'user' || basis.get(n) === 'iface')
    if (feed) { x.applied = { role: 'none', value: x.applied.value }; x.suggested = false; x.why = `wird über ${feed[1]} aus ${feed[0]} versorgt`; basis.delete(x.net) }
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
  const none = parts.filter(p => p.status === 'none' && !/Anschluss|Netzspannung|Schutzbauteil|Schutzdiode|Quarz/.test(p.model))
  if (none.length) warnings.push(`${none.length} Bauteil(e) ohne Simulationsmodell: ${none.slice(0, 8).map(p => p.ref).join(', ')}${none.length > 8 ? ' …' : ''}.`)
  return { circuit: { nodes, elems }, parts, netNode, ground, pins, switches, ext, conns, connPins, plugged: [...plugged], warnings }
}

export interface BoardSim { built: BuiltCircuit; result: SimResult; duration: number; power: Record<string, number> }

/** Zeitfenster und Schrittweite passend zu den eingestellten PWM-Signalen wählen. */
export function simWindow(cfg: CircuitConfig, duration?: number): { duration: number; maxStep: number; samples: number } {
  const fs = Object.values(cfg.pins).filter(p => p.mode === 'pwm' && p.f > 0).map(p => p.f)
  if (cfg.connExpert) for (const c of Object.values(cfg.connPins ?? {})) if (c?.role === 'signal' && (c.f ?? 0) > 0) fs.push(c.f!)
  const fmax = fs.length ? Math.max(...fs) : 0, fmin = fs.length ? Math.min(...fs) : 0
  const dur = duration ?? (fmin ? Math.min(0.5, 4 / fmin) : 0.02)
  const samples = 1600
  const maxStep = fmax ? Math.max(dur / 40000, 1 / (fmax * 150)) : dur / samples
  return { duration: dur, maxStep, samples }
}

export function simulateBoard(board: Board, pkgs: Map<string, PkgInfo>, lib: PartLibrary, cfg: CircuitConfig, duration?: number, onProgress?: (f: number) => void): BoardSim {
  const built = buildCircuit(board, pkgs, lib, cfg)
  const w = simWindow(cfg, duration)
  const result = runTransient(built.circuit, w, onProgress)
  const power: Record<string, number> = {}
  for (const p of built.parts) {
    let s = 0
    for (const e of p.elems) s += result.pAvg[e] * (p.lossFactor ?? 1)
    if (s > 1e-6) power[p.ref] = s
  }
  return { built, result, duration: w.duration, power }
}
