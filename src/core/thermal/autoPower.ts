// Betriebs-Verlustleistung je bestücktem Bauteil, aus der Schaltung geschätzt – als Vorbelegung für die Thermik
// (und später für Strom/Thermik gemeinsam). Reine Funktion ohne React: Platine, Gehäusedaten und bekannte Netzspannungen
// bzw. -ströme hinein, je Bauteil Wert, Herkunft und Grenze heraus.
//
// Reihenfolge je Bauteil:
//   1. Simulation (simulateBoard → power), falls sie gelaufen ist und das Bauteil erfasst hat   → 'simulation'
//   2. Formel aus Netzspannungen (voltages.ts), Netzströmen (Vorgabe in den Regeln, ampacity.ts netCurrents)
//      und Datenblattwerten (PartData)                                                         → 'berechnet'
//   3. typische Eigenverlustleistung pTyp der Bauteildatenbank, Schutzdioden 0 W                → 'typisch'
//   4. sonst leer: Strom oder Spannung unbekannt, oder das Bauteil hängt an einem Stecker,
//      dessen Last nicht vorgegeben ist – der Nutzer trägt den Wert ein                         → 'offen'
// Alle Werte außer eigenen Eingaben sind Schätzungen; die Oberfläche kennzeichnet sie so.
//
// Formeln:
//   Linearregler        P = (Uein − Uaus) · Iaus                    (Ruhestrom vernachlässigt)
//   Schaltregler/Netzteil P = Paus · (1/η − 1), Paus = Uaus · Iaus    (η aus der Bauteildatenbank)
//   Widerstand          P = U²/R, wenn die Spannungen beider Anschlüsse bekannt sind, sonst P = I²·R
//   LED                 P = Uf · I; I aus dem Vorwiderstand (Uversorgung − Uf)/R, sonst aus dem Netzstrom
//   MOSFET              P = I² · Rds(on) · 1,5 (Rds(on) steigt bis zur heißen Sperrschicht, siehe RDS_HOT)
//   Diode               P = Uf · I
import type { Board, Footprint } from '../model'
import type { PkgInfo } from '../packages'
import { partRails, resolvePart, resistorRating, type PartLibrary, type ResolvedPart } from '../parts/resolve'
import { netVoltages, padRoles, regulatorOut, type NetVoltage } from '../review/voltages'
import { netCurrents } from '../current/ampacity'
import { connPinDefault, parseOhm, type ConnPinCfg } from '../circuit/build'

export type PowerHow = 'simulation' | 'berechnet' | 'typisch' | 'offen'
/** Wie aus einem Strom (A) die Leistung wird: W = r·I² oder W = v·I. Für die Eingabe in Ampere. */
export type AmpModel = { kind: 'i2r'; r: number; what: string } | { kind: 'vi'; v: number; what: string }

export interface AutoPower {
  ref: string
  /** geschätzte Verlustleistung in W; fehlt bei 'offen' */
  w?: number
  how: PowerHow
  /** Rechenweg bzw. Grund, warum offen (Klartext für die Oberfläche) */
  note: string
  /** Grenze aus Datenblattdaten (W): Ptot, Nennleistung des Widerstands oder RθJA·(Tj,max − Tamb) */
  pMax?: number
  /** woher die Grenze stammt */
  pMaxFrom?: string
  /** Umrechnung Strom → Leistung für dieses Bauteil, soweit bekannt */
  amp?: AmpModel
  /** Strom, mit dem gerechnet wurde (A) */
  current?: number
  /** Netz (Index), aus dessen Stromvorgabe current stammt */
  currentNet?: number
  /** Schaltregler/Netzteil: Ausgangsspannung und Wirkungsgrad – für den Eingangsstrom (Paus + Verlust)/Uein */
  supply?: { vOut: number; eta: number }
}

export interface AutoPowerInput {
  board: Board
  /** Gehäusedaten je Bezeichner (packages.ts classify) */
  pkgs: Map<string, PkgInfo>
  lib?: PartLibrary
  /** Netzspannungen (Standard: netVoltages(board)) */
  volts?: Map<number, NetVoltage>
  /** Netzströme (Standard: netCurrents(board) – Vorgaben je Netz bzw. Netzklasse) */
  currents?: Map<number, { current: number }>
  /** Leistungen aus der Schaltungssimulation (simulateBoard().power), haben Vorrang */
  sim?: Record<string, number> | null
  /** Anschlüsse der Simulation je Netzname: Quelle (V) oder Last (Ω) – eine Last-Vorgabe liefert den Strom am Stecker */
  ext?: Record<string, { role: 'none' | 'source' | 'load'; value: number }>
  /** Einstellungen einzelner Steckerpins (Expertenmodus der Simulation, Schlüssel „REF.PAD"). Wirken nur mit connExpert;
   *  ein Pin mit eigener Einstellung setzt – wie in der Simulation – die Vorgabe seines Netzes (ext) außer Kraft. */
  connPins?: Record<string, Partial<ConnPinCfg> | undefined>
  /** Expertenmodus eingeschaltet */
  connExpert?: boolean
  /** Umgebungstemperatur für die Grenze RθJA·(Tj,max − Tamb), °C (Standard 25) */
  ambient?: number
}

/**
 * Rds(on) bei heißer Sperrschicht: Faktor 1,5 auf den 25-°C-Wert. Quelle: Datenblattkurven „Normalized On-Resistance
 * vs. Temperature" gängiger MOSFETs (z. B. IRLZ44N, AO3400: rund 1,5 bei Tj ≈ 100–125 °C); derselbe Faktor wie im
 * Leistungsrechner der Bauteilkarte.
 */
export const RDS_HOT = 1.5
/** Restwiderstand einer 0-Ω-Brücke, höchstens 50 mΩ (Datenblatt Yageo RC-Reihe, Jumper). */
const JUMPER_R = 0.05
/**
 * Flussspannung von LEDs nach Halbleitermaterial, wenn die Datenbank keine nennt (Schätzung): AlGaInP (rot, orange,
 * gelb) ≈ 2,0 V, InGaN (grün, blau, weiß) ≈ 3,0 V – typische Werte bei Nennstrom laut Herstellerdatenblättern.
 */
const LED_VF: [RegExp, number, string][] = [
  [/\b(rot|red|orange|amber|gelb|yellow)\b|[-_ ](R|Y|O)$/i, 2.0, 'rot/gelb'],
  [/\b(gr(ü|ue)n|green|blau|blue|wei(ß|ss)|white|ws|cw|ww)\b|[-_ ](G|B|W)$/i, 3.0, 'grün/blau/weiß']
]
/**
 * Flussspannung einer Diode ohne Datenbankeintrag (Schätzung, eher hoch für die Wärme): Schottky 0,5 V wie SS14
 * (Datenblatt 0,5 V bei 1 A), Silizium 1,0 V wie 1N4007/M7 (1,1 V bei 1 A) – Werte aus parts/db.ts.
 */
const DIODE_VF = { schottky: 0.5, si: 1.0 }
const SCHOTTKY = /SS\d|1N58|BAT|MBR|SB\d|SK\d|B5819|PMEG|RB\d|schottky/i
/** Schutzdioden (TVS/ESD): leiten im Betrieb nicht – 0 W */
const PROTECTION = /TVS|ESD|SMAJ|SMBJ|SMCJ|SMF\d|P6KE|P4SMA|PESD|USBLC|TPD\d|PRTR|SRV05|ESD\d/i
const ZENER = /zener|BZX|BZT|MMSZ|\bZ\d/i
const CONNECTOR_KINDS = new Set(['header', 'socket', 'usb', 'connector', 'terminal'])
const CONNECTOR_REF = /^(J|P|X|CN|CON|USB)\d/i
const prefix = (f: Footprint) => (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
const de = (v: number, d = 2) => (Math.round(v * 10 ** d) / 10 ** d).toString().replace('.', ',')
const fmtA = (a: number) => a < 1 ? `${de(a * 1000, 1)} mA` : `${de(a, 2)} A`
const fmtW = (w: number) => w < 1 ? `${de(w * 1000, 1)} mW` : `${de(w, 2)} W`

export function autoPowers(input: AutoPowerInput): AutoPower[] {
  const { board, pkgs, lib = {}, sim } = input
  const ambient = input.ambient ?? 25
  const volts = input.volts ?? netVoltages(board)
  const currents = new Map(input.currents ?? netCurrents(board))
  // Expertenmodus: Pin-Einstellungen je Steckerpin (wie circuit/build.ts) – Quelle/Signal/GND legen die Netzspannung fest,
  // Lasten den Strom; das Netz eines solchen Pins verliert seine Netz-Vorgabe (ext)
  const pinV = new Map<number, number>(), pinLoads = new Map<number, ConnPinCfg[]>(), rested = new Set<string>()
  if (input.connExpert) for (const [key, part] of Object.entries(input.connPins ?? {})) {
    if (!part?.role) continue
    const dot = key.lastIndexOf('.'), f = board.footprints.find(x => x.ref === key.slice(0, dot))
    const pad = f?.pads.find(p => p.num === key.slice(dot + 1))
    if (!pad?.net) continue
    const c = { ...connPinDefault(), ...part } as ConnPinCfg
    rested.add(board.nets[pad.net])
    if ((c.role === 'source' || c.role === 'signal') && c.v > 0) pinV.set(pad.net, Math.max(pinV.get(pad.net) ?? 0, c.v))
    else if (c.role === 'gnd') pinV.set(pad.net, 0)
    else if (c.role === 'load') { const l = pinLoads.get(pad.net) ?? []; l.push(c); pinLoads.set(pad.net, l) }
  }
  const ext = Object.fromEntries(Object.entries(input.ext ?? {}).filter(([name]) => !rested.has(name)))
  const vOf = (n: number): number | undefined => {
    if (!n) return undefined
    if (pinV.has(n)) return pinV.get(n)
    const e = ext[board.nets[n]]
    if (e?.role === 'source' && e.value) return e.value
    return volts.get(n)?.v
  }
  // Last-Vorgabe der Simulation an einem Stecker: I = U/R, sofern die Netzspannung bekannt ist
  board.nets.forEach((name, n) => {
    const e = ext[name], v = vOf(n)
    if (n && !currents.has(n) && e?.role === 'load' && e.value > 0 && v) currents.set(n, { current: v / e.value })
  })
  // Lasten einzelner Pins (Expertenmodus): Widerstand → U/R, Konstantstrom → I; mehrere Pins am Netz addieren sich
  for (const [n, loads] of pinLoads) {
    if (currents.has(n)) continue
    const v = vOf(n)
    const i = loads.reduce((s, c) => s + (c.load === 'amp' ? Math.max(0, c.i) : v && c.r > 0 ? v / c.r : 0), 0)
    if (i > 0) currents.set(n, { current: i })
  }
  const iOf = (n: number) => n ? currents.get(n)?.current : undefined
  const isGnd = (n: number) => !n || vOf(n) === 0
  // Stecker je Netz (für den Grund „offen")
  const plugs = new Map<number, string[]>()
  for (const f of board.footprints) {
    if (!f.ref || !(CONNECTOR_KINDS.has(pkgs.get(f.ref)?.kind ?? '') || CONNECTOR_REF.test(f.ref))) continue
    for (const p of f.pads) if (p.net && !isGnd(p.net)) { const l = plugs.get(p.net) ?? []; if (!l.includes(f.ref)) l.push(f.ref); plugs.set(p.net, l) }
  }
  const netName = (n: number) => board.nets[n]?.replace(/^\//, '') || `Netz ${n}`
  /** Grund für einen fehlenden Strom: offener Stecker an einem der Netze oder schlicht keine Vorgabe */
  const noCurrent = (nets: number[], what = 'Strom'): string => {
    const open = nets.filter(n => !isGnd(n) && plugs.has(n))
    if (open.length) return `hängt über ${netName(open[0])} an ${plugs.get(open[0])!.join(', ')} – Stecker ohne Vorgabe der Last. ${what} für ${netName(open[0])} in den Regeln vorgeben (Layout, Strom je Leiterbahn) oder hier eintragen.`
    const named = nets.filter(n => !isGnd(n)).map(netName)
    return `${what} unbekannt${named.length ? ` (keine Vorgabe für ${named.join(', ')})` : ''} – in den Regeln vorgeben (Layout, Strom je Leiterbahn) oder hier eintragen.`
  }
  /** Strom durch ein Bauteil in Reihe: kleinster vorgegebener Strom seiner Netze (ohne Masse). Ungünstiger Fall: der
   *  ganze Netzstrom fließt durch das Bauteil – bei verzweigten Netzen zu hoch. */
  const seriesCurrent = (nets: number[]): { i: number; net: number } | undefined => {
    let best: { i: number; net: number } | undefined
    for (const n of nets) { if (isGnd(n)) continue; const i = iOf(n); if (i !== undefined && i > 0 && (!best || i < best.i)) best = { i, net: n } }
    return best
  }

  const out: AutoPower[] = []
  for (const f of board.footprints) {
    if (!f.ref || f.dnp) continue
    const pk = pkgs.get(f.ref)
    if (!pk || pk.kind === 'none') continue
    const r = resolvePart(f, pk, lib)
    const cls = r.cls
    if (!['resistor', 'led', 'diode', 'mosfet', 'bjt', 'ldo', 'switcher', 'psu', 'ic', 'mcu', 'module'].includes(cls)) continue
    const limit = pMaxOf(f, pk, r, ambient)
    const base = { ref: f.ref, ...limit }
    const nets = [...new Set(f.pads.filter(p => p.type !== 'np_thru' && p.net).map(p => p.net))]
    const res = estimate(f, r, nets)
    if (sim && sim[f.ref] !== undefined && sim[f.ref] >= 0) {
      out.push({ ...base, w: sim[f.ref], how: 'simulation', note: `aus der Schaltungssimulation (Mittelwert)${res.w !== undefined ? `; gerechnet wären ${fmtW(res.w)}` : ''}`, ...(res.amp ? { amp: res.amp } : {}) })
      continue
    }
    out.push({ ...base, ...res })
  }
  return out

  function estimate(f: Footprint, r: ResolvedPart, nets: number[]): Omit<AutoPower, 'ref' | 'pMax' | 'pMaxFrom'> {
    const d = r.data
    const text = `${f.value} ${f.lib} ${f.props.Description ?? ''} ${f.props.MPN ?? ''}`
    const typ = (why: string) => d?.pTyp !== undefined ? { w: d.pTyp, how: 'typisch' as const, note: `typische Eigenverlustleistung laut Bauteildatenbank (${d.mpn})${why ? '; ' + why : ''}` } : undefined
    const roles = padRoles(board, f)
    const netsOfRole = (re: RegExp) => [...new Set(f.pads.filter(p => p.net && re.test(roles.get(p.num) ?? '')).map(p => p.net))]

    switch (r.cls) {
      case 'resistor': {
        const R0 = parseOhm(f.value)
        if (R0 === undefined || R0 < 0) return { how: 'offen', note: `Widerstandswert „${f.value}" nicht lesbar` }
        if (R0 === 0) {
          // 0-Ω-Brücke: Restwiderstand höchstens 50 mΩ (Datenblatt Yageo RC-Reihe, „Jumper ≤ 50 mΩ")
          const s = seriesCurrent(nets), amp: AmpModel = { kind: 'i2r', r: JUMPER_R, what: `0-Ω-Brücke, höchstens ${de(JUMPER_R * 1000, 0)} mΩ` }
          if (s) return { w: s.i * s.i * JUMPER_R, how: 'berechnet', note: `I²R mit ${fmtA(s.i)} (Vorgabe für ${netName(s.net)}) und höchstens ${de(JUMPER_R * 1000, 0)} mΩ einer 0-Ω-Brücke`, amp, current: s.i, currentNet: s.net }
          return { w: 0, how: 'typisch', note: '0-Ω-Brücke: ohne Stromvorgabe vernachlässigbar', amp }
        }
        const R = R0
        const amp: AmpModel = { kind: 'i2r', r: R, what: `R = ${de(R, 3)} Ω` }
        if (nets.length !== 2) return { how: 'offen', note: 'nicht genau zwei Anschlussnetze', amp }
        const [va, vb] = nets.map(vOf)
        // Kleine Widerstände (Shunt, Brücke) haben auf beiden Seiten dieselbe abgeleitete Spannung: dort zählt der Strom
        if (va !== undefined && vb !== undefined && R > 0.5) {
          const u = Math.abs(va - vb)
          return { w: u * u / R, how: 'berechnet', note: `U²/R: ${de(u)} V über ${de(R, 3)} Ω (${netName(nets[0])} ${de(va)} V, ${netName(nets[1])} ${de(vb)} V; höchste zu erwartende Spannung)`, amp, current: u / R }
        }
        // LED-Vorwiderstand: Strom aus der Kette Versorgung – R – LED – Masse
        const led = ledChain(f, nets)
        if (led) return { w: led.i * led.i * R, how: 'berechnet', note: `I²R mit dem LED-Strom ${fmtA(led.i)} (${led.how})`, amp, current: led.i }
        const s = seriesCurrent(nets)
        if (s) return { w: s.i * s.i * R, how: 'berechnet', note: `I²R mit ${fmtA(s.i)} aus der Vorgabe für ${netName(s.net)} (ganzer Netzstrom angenommen)`, amp, current: s.i, currentNet: s.net }
        return { how: 'offen', note: va === undefined || vb === undefined ? noCurrent(nets) : 'Spannung an beiden Enden gleich – Strom unbekannt', amp }
      }
      case 'led': {
        const vf = d?.vf ?? LED_VF.find(([re]) => re.test(text))?.[1]
        const color = LED_VF.find(([re]) => re.test(text))?.[2]
        if (vf === undefined) return typ('') ?? { how: 'offen', note: 'Flussspannung unbekannt (Farbe nicht erkannt) – Leistung eintragen' }
        const amp: AmpModel = { kind: 'vi', v: vf, what: `Uf = ${de(vf)} V${d?.vf === undefined ? ` (geschätzt, ${color})` : ''}` }
        const ch = ledThroughResistor(f, nets, vf)
        if (ch) return { w: vf * ch.i, how: 'berechnet', note: `Uf · I = ${de(vf)} V · ${fmtA(ch.i)} (${ch.how})${d?.vf === undefined ? `; Uf geschätzt (${color})` : ''}`, amp, current: ch.i }
        const s = seriesCurrent(nets)
        if (s) return { w: vf * s.i, how: 'berechnet', note: `Uf · I = ${de(vf)} V · ${fmtA(s.i)} (Vorgabe für ${netName(s.net)})`, amp, current: s.i, currentNet: s.net }
        return typ('') ?? { how: 'offen', note: noCurrent(nets, 'LED-Strom'), amp }
      }
      case 'diode': {
        if (PROTECTION.test(text)) return { w: 0, how: 'typisch', note: 'Schutzdiode (TVS/ESD): leitet im Betrieb nicht' }
        if (ZENER.test(text)) return { how: 'offen', note: 'Z-Diode: Verlust Uz · I – Strom unbekannt, Leistung eintragen' }
        const vf = d?.vf ?? (SCHOTTKY.test(text) ? DIODE_VF.schottky : DIODE_VF.si)
        const amp: AmpModel = { kind: 'vi', v: vf, what: `Uf = ${de(vf)} V${d?.vf === undefined ? ' (geschätzt)' : ''}` }
        const s = seriesCurrent(nets)
        if (s) return { w: vf * s.i, how: 'berechnet', note: `Uf · I = ${de(vf)} V · ${fmtA(s.i)} (Vorgabe für ${netName(s.net)}, ganzer Netzstrom)${d?.vf === undefined ? '; Uf geschätzt' : ''}`, amp, current: s.i, currentNet: s.net }
        return { how: 'offen', note: noCurrent(nets), amp }
      }
      case 'mosfet': {
        if (!d?.rdsOn) return { how: 'offen', note: 'Rds(on) unbekannt – in der Bauteilkarte eintragen oder Leistung eintragen' }
        const rHot = d.rdsOn / 1000 * RDS_HOT
        const amp: AmpModel = { kind: 'i2r', r: rHot, what: `Rds(on) ${de(d.rdsOn, 1)} mΩ × ${de(RDS_HOT, 1)}` }
        const dsNets = netsOfRole(/^(D|S)$/)
        const path = dsNets.length ? dsNets : nets.filter(n => !netsOfRole(/^G$/).includes(n))
        const s = seriesCurrent(path)
        if (s) return { w: s.i * s.i * rHot, how: 'berechnet', note: `I² · Rds(on): ${fmtA(s.i)} (Vorgabe für ${netName(s.net)}) · ${de(d.rdsOn, 1)} mΩ × ${de(RDS_HOT, 1)} (heiß); ohne Schaltverluste bei PWM`, amp, current: s.i, currentNet: s.net }
        return { how: 'offen', note: noCurrent(path, 'Drainstrom'), amp }
      }
      case 'ldo': {
        const inN = netsOfRole(/^(IN|VIN|VI|INPUT|VCC|VDD)$/), outN = netsOfRole(/^(OUT|VOUT|VO|OUTPUT|BAT|VBAT)$/)
        const vOut = (outN.length ? vOf(outN[0]) : undefined) ?? d?.vout ?? regulatorOut(f.value) ?? regulatorOut(f.props.LibRef ?? '')
        const rails = partRails(board, f, volts)
        const vIn = (inN.length ? vOf(inN[0]) : undefined) ?? rails.max
        if (vIn === undefined || vOut === undefined || vIn <= vOut) return typ('') ?? { how: 'offen', note: `Ein- oder Ausgangsspannung unbekannt (Ein ${vIn === undefined ? '?' : de(vIn) + ' V'}, Aus ${vOut === undefined ? '?' : de(vOut) + ' V'})` }
        const amp: AmpModel = { kind: 'vi', v: vIn - vOut, what: `Uein − Uaus = ${de(vIn)} − ${de(vOut)} V` }
        const oNets = outN.length ? outN : nets.filter(n => vOf(n) === vOut)
        const s = seriesCurrent(oNets)
        if (s) return { w: (vIn - vOut) * s.i, how: 'berechnet', note: `(Uein − Uaus) · Iaus = (${de(vIn)} − ${de(vOut)}) V · ${fmtA(s.i)} (Vorgabe für ${netName(s.net)})`, amp, current: s.i, currentNet: s.net }
        return { how: 'offen', note: noCurrent(oNets, 'Ausgangsstrom'), amp }
      }
      case 'switcher': case 'psu': {
        const eta = d?.efficiency
        const outN = netsOfRole(/^(OUT|VOUT|VO|OUTPUT|\+?V\+?|\+VO)$/)
        const vOut = (outN.length ? vOf(outN[0]) : undefined) ?? d?.vout ?? regulatorOut(f.value) ?? regulatorOut(f.props.LibRef ?? '')
        if (!eta || eta <= 0 || eta >= 1) return typ('') ?? { how: 'offen', note: 'Wirkungsgrad unbekannt – Leistung eintragen' }
        if (vOut === undefined || vOut <= 0) return typ('') ?? { how: 'offen', note: 'Ausgangsspannung unbekannt' }
        const k = 1 / eta - 1
        const amp: AmpModel = { kind: 'vi', v: vOut * k, what: `Uaus · (1/η − 1) = ${de(vOut)} V · (1/${de(eta)} − 1)` }
        // Ausgangsnetz: Pin OUT, sonst ein Anschlussnetz mit der Ausgangsspannung, sonst (Abwärtswandler hinter der Spule)
        // das einzige Netz der Platine mit dieser Spannung und einer Stromvorgabe
        let oNets = outN.length ? outN : nets.filter(n => vOf(n) === vOut)
        if (!oNets.some(n => iOf(n))) {
          const cand: number[] = []
          board.nets.forEach((_, n) => { if (n && vOf(n) === vOut && iOf(n)) cand.push(n) })
          if (cand.length === 1) oNets = cand
        }
        const s = seriesCurrent(oNets), supply = { vOut, eta }
        if (s) {
          const pOut = vOut * s.i
          return { w: pOut * k, how: 'berechnet', note: `Paus · (1/η − 1) = ${de(vOut)} V · ${fmtA(s.i)} · (1/${de(eta)} − 1) (Vorgabe für ${netName(s.net)}, η laut Bauteildatenbank)`, amp, current: s.i, currentNet: s.net, supply }
        }
        const t = typ('')
        return t ? { ...t, amp, supply } : { how: 'offen', note: noCurrent(oNets.length ? oNets : nets, 'Ausgangsstrom'), amp, supply }
      }
      default:
        return typ('') ?? { how: 'offen', note: r.cls === 'bjt' ? 'Transistor: Verlust Uce · Ic – Strom unbekannt, Leistung eintragen' : 'keine typische Leistung bekannt – Leistung eintragen' }
    }
  }

  /** Vorwiderstand f einer LED: Kette Versorgung – R – Netz mit nur R und LED – LED – Masse. */
  function ledChain(f: Footprint, nets: number[]): { i: number; how: string } | undefined {
    for (const mid of nets) {
      const on = board.footprints.filter(g => g !== f && !g.dnp && g.pads.some(p => p.net === mid))
      if (on.length !== 1) continue
      const pk = pkgs.get(on[0].ref)
      if (!pk) continue
      const lr = resolvePart(on[0], pk, lib)
      if (lr.cls !== 'led') continue
      const text = `${on[0].value} ${on[0].lib} ${on[0].props.Description ?? ''}`
      const vf = lr.data?.vf ?? LED_VF.find(([re]) => re.test(text))?.[1]
      if (vf === undefined) continue
      const c = ledThroughResistor(on[0], [...new Set(on[0].pads.filter(p => p.net).map(p => p.net))], vf)
      if (c) return c
    }
    return undefined
  }
  /** Strom einer LED über ihren Vorwiderstand: (Uversorgung − Uf − Uunten)/R. */
  function ledThroughResistor(led: Footprint, nets: number[], vf: number): { i: number; how: string } | undefined {
    if (nets.length !== 2) return undefined
    for (const [mid, low] of [[nets[0], nets[1]], [nets[1], nets[0]]]) {
      const vLow = vOf(low)
      if (vLow === undefined) continue
      const rs = board.footprints.filter(g => g !== led && !g.dnp && g.pads.some(p => p.net === mid))
      if (rs.length !== 1 || prefix(rs[0]) !== 'R') continue
      const R = parseOhm(rs[0].value)
      const far = rs[0].pads.find(p => p.net && p.net !== mid)?.net ?? 0
      const vHigh = vOf(far)
      if (!R || vHigh === undefined) continue
      const i = (vHigh - vLow - vf) / R
      if (i > 0) return { i, how: `über ${rs[0].ref} ${de(R, 0)} Ω an ${de(vHigh)} V: (${de(vHigh)} − ${de(vf)}${vLow ? ` − ${de(vLow)}` : ''}) V / ${de(R, 0)} Ω` }
    }
    return undefined
  }
}

/**
 * Grenze der Verlustleistung aus Datenblattdaten: Ptot (Transistoren), Nennleistung (Widerstände: aus der Wertangabe,
 * sonst typische Nennleistung der Baugröße – resolve.ts resistorRating) und RθJA·(Tj,max − Tamb). Gilt mehr als eine,
 * zählt die kleinste. Ohne Datenblattwerte keine Grenze.
 */
export function pMaxOf(f: Footprint, pk: PkgInfo, r: ResolvedPart, ambient = 25): { pMax?: number; pMaxFrom?: string } {
  const c: { p: number; from: string }[] = []
  const d = r.data
  if (r.cls === 'resistor') {
    const fromValue = /\d\s*m?W\b|\d\/\d\s*W/i.test(f.value)
    c.push({ p: resistorRating(f, pk), from: fromValue ? 'Nennleistung laut Wertangabe' : 'typische Nennleistung der Baugröße (geschätzt)' })
  }
  if (d?.ptot) c.push({ p: d.ptot, from: 'Ptot laut Datenblatt (25 °C)' })
  if (d?.rthJA && d.tjMax !== undefined && d.tjMax > ambient) c.push({ p: (d.tjMax - ambient) / d.rthJA, from: `RθJA ${de(d.rthJA, 0)} K/W · (Tj,max ${de(d.tjMax, 0)} − ${de(ambient, 0)} °C)` })
  if (!c.length) return {}
  const m = c.reduce((a, b) => b.p < a.p ? b : a)
  return { pMax: m.p, pMaxFrom: m.from }
}

/** Leistung aus einem Strom für das Bauteil (Eingabe in Ampere). */
export const wattsFromAmps = (m: AmpModel, a: number): number => m.kind === 'i2r' ? m.r * a * a : m.v * a
/** Strom zu einer Leistung (Anzeige in Ampere). */
export const ampsFromWatts = (m: AmpModel, w: number): number => m.kind === 'i2r' ? Math.sqrt(Math.max(0, w) / m.r) : w / m.v

/**
 * Leistungen für die Thermik: eigene Werte (Speicherformat wie bisher: Record<ref, W>, auch 0 als ausdrücklicher Wert)
 * gehen vor, sonst der automatische Wert. 'offen' ohne eigenen Wert fehlt.
 */
export function effectivePowers(auto: AutoPower[], user: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const a of auto) if (a.w !== undefined) out[a.ref] = a.w
  for (const [ref, w] of Object.entries(user)) if (Number.isFinite(w) && w >= 0) out[ref] = w
  return out
}

/** Eigene Werte nach einer Änderung der wirksamen Liste (z. B. aus der Gehäuse-Wärme): nur Abweichungen vom automatischen Wert werden eigene. */
export function userFromEffective(next: Record<string, number>, auto: AutoPower[], user: Record<string, number>): Record<string, number> {
  const a = new Map(auto.filter(x => x.w !== undefined).map(x => [x.ref, x.w!]))
  const out = { ...user }
  for (const [ref, w] of Object.entries(next)) {
    if (ref in user) out[ref] = w
    else if (a.get(ref) === undefined ? w > 0 : Math.abs(a.get(ref)! - w) > 1e-9) out[ref] = w
  }
  for (const ref of Object.keys(user)) if (!(ref in next)) delete out[ref]
  return out
}
