// Betriebs-Verlustleistung je bestücktem Bauteil, aus der Schaltung gerechnet – als Vorbelegung für die Thermik und die Ströme.
// Reine Funktion ohne React: Platine, Gehäusedaten und bekannte Netzspannungen bzw. -ströme hinein, je Bauteil Wert, Bereich,
// Herkunft jeder Eingabe und Grenze heraus.
//
// Reihenfolge je Bauteil:
//   1. Simulation (simulateBoard → power), falls sie gelaufen ist und das Bauteil erfasst hat   → 'simulation'
//   2. Formel aus Netzspannungen (voltages.ts), Netzströmen (Vorgabe in den Regeln, ampacity.ts netCurrents)
//      und Datenblattwerten (PartData, losses.ts)                                              → 'berechnet'
//   3. typische Eigenverlustleistung pTyp der Bauteildatenbank, Schutzdioden 0 W                → 'typisch'
//   4. Obergrenze aus Spannungen und Strömen der Nachbarn, Richtwert je Bausteinart (rough.ts)   → 'grob'
//   5. sonst leer mit einer Frage: Strom, Spannung oder Datenblattwert unbekannt                → 'offen'
// Gefragt wird nur, was die Temperatur des Bauteils um mehr als ASK_K ändern kann.
//
// Regeln: Keine stille Annahme – jede Eingabe steht mit ihrer Herkunft in basis.inputs, Fehlendes mit einer Frage. Ein Netzstrom gilt
// für ein Bauteil nur, wenn er wirklich hindurch muss (einziger Weg im Netz) oder das Bauteil ihn tragen kann; sonst bleibt der Wert offen.
//
// Formeln (losses.ts, geprüft in tests/autoPower.ts):
//   Linearregler        P = (Uein − Uaus) · Iaus + Uein · Iq            Akkulader mit 3,7 V am Akku, Bereich 3,0 … 4,2 V
//   Schaltregler        P = Uaus · Iaus · (1/η − 1), abzüglich der Verluste von Diode und Spule, die eigene Bauteile sind
//   Widerstand          P = U²/R, wenn die Spannungen beider Anschlüsse bekannt sind; in Reihenschaltungen und LED-Ketten I²·R
//   LED                 P = Uf · I; I = (U − Summe der Flussspannungen)/Summe der Widerstände der Kette, sonst aus dem Netzstrom
//   MOSFET              P = I² · Rds(on) bei 125 °C · D, bei PWM dazu ½ · U · I · (tr + tf) · f
//   Diode               P = Uf(I) · I; am Schaltregler mit Leitanteil 1 − D, im Brückengleichrichter zweimal Uf
//   Spule               P = I² · DCR
import { kindPrefix } from '../model'
import { farAmps, indicator, smallDiode } from '../current/loadPath'
import { isConnector } from '../design/place'
import { isBar } from '../current/viaShare'
import { addressable, atGate, vfRow } from '../datasheet/feed'
import { catalogLimits, catalogNote } from '../parts/catalog'
import { roughModel } from './rough'
import { isoModule, isSenseTrafo, isTrafo, ntcOhm, trafoVA } from './decode'
import { seedOrigin, type PartData } from '../parts/db'
import { plugInput } from '../current/plugs'
import { gateSay, gateUse, mayRegulate, type GateUse } from '../current/gateUse'
import { channelByName } from '../review/voltages'
import { isPin, withProps } from '../model'
import type { Board, Footprint } from '../model'
import type { PkgInfo } from '../packages'
import { libKey, faradOf, ohmOf, partRails, resolvePart, resistorRating, type PartLibrary, type ResolvedPart } from '../parts/resolve'
import { driveVolts, limitCtx, type LimitCtx } from '../review/derating'
import { netVoltages, padRoles, regulatorNets, regulatorOut, regulatorSeed, type NetVoltage, type RegulatorNets } from '../review/voltages'
import { netCurrents } from '../current/ampacity'
import { isEsdArray } from '../circuit/kinds'
import { connPinDefault, type ConnPinCfg } from '../circuit/build'
import { mpnOf } from '../export/jlc'
import { regRow, SCHOTTKY } from '../sim/models'
import { calibSettings, cleanLoss, partPowers } from './partPower'
import { bareRise, hottest } from './skipCheck'
import type { Basis, Input } from '../calc/basis'
import { VF_LO, IQ_UNKNOWN, buckSwitchLoss, coilLoss, dcdcOf, diodeVf, etaAt, icLoss, fetConduction, fetSwitching, gateTimes, iqOf, lossFields, rdsHot, type LossData } from './losses'

export type PowerHow = 'simulation' | 'berechnet' | 'typisch' | 'grob' | 'offen'
/** Wie aus einem Strom (A) die Leistung wird: W = p0 + v·I + r·I²; kind nennt den Hauptanteil. Für die Eingabe in Ampere. */
export type AmpModel = ({ kind: 'i2r'; r: number; v?: number } | { kind: 'vi'; v: number; r?: number }) & { what: string; /** Verlust ohne Strom (Ruhestrom), W */ p0?: number }

export interface AutoPower {
  ref: string
  /** Verlustleistung in W; fehlt bei 'offen' */
  w?: number
  how: PowerHow
  /** Rechenweg bzw. Grund, warum offen (Klartext für die Oberfläche) */
  note: string
  /** Verfahren, Bereich (W), Eingaben mit Herkunft und Fragen */
  basis?: Basis
  /** Grenze aus Datenblattdaten (W): Ptot, Nennleistung des Widerstands oder (Tj,max − Tamb)/RθJA */
  pMax?: number
  /** woher die Grenze stammt */
  pMaxFrom?: string
  /** Umrechnung Strom → Leistung für dieses Bauteil, soweit bekannt */
  amp?: AmpModel
  /** Strom, mit dem gerechnet wurde (A) */
  current?: number
  /** Netz (Index), in dessen Strom current schon enthalten ist: aus seiner Vorgabe, bei der Spule eines Aufwärtswandlers das Eingangsnetz */
  currentNet?: number
  /** So viel kann die Unsicherheit der Leistung an der Temperatur dieses Bauteils ändern (K); fehlt, wenn es keine Obergrenze gibt */
  effectK?: number
  /** Die eingetragene Angabe widerspricht dem Bauteil (mehr Strom, als es verträgt, auf seinem einzigen Weg): keine Schätzung stattdessen */
  clash?: true
  /** Nur durch die Nennleistung begrenzt, die Schaltung sagt nichts: 'klein' bei kleinen Bauformen, nach denen nicht gefragt wird. Kein Grund für ein „in Ordnung" */
  vague?: 'klein' | 'offen'
  /** Die Leistung ist nur eine übliche Größe; was höchstens entsteht, ist nicht bekannt. Nach ihr wird immer gefragt */
  usual?: true
  /** Grund, warum nach einer fehlenden oder ungenauen Angabe nicht gefragt wird: Keine Antwort könnte am Ergebnis etwas ändern */
  skip?: string
  /** Netze, nach deren Spannung gefragt wird */
  nets?: string[]
  /** Schaltregler/Netzteil: Ausgangsspannung und Wirkungsgrad – für den Eingangsstrom (Paus + Verlust)/Uein */
  supply?: { vOut: number; eta: number }
}
type Est = Omit<AutoPower, 'ref' | 'pMax' | 'pMaxFrom'>
/** Leistung, auf die sich kein Urteil stützen darf: unbekannt oder nur durch die Nennleistung begrenzt */
export const unproven = (a: AutoPower): boolean => a.how === 'offen' || a.vague !== undefined
/** Kleinere Änderungen der Bauteiltemperatur (K) sind keine Frage wert: So genau ist die Wärmerechnung ohnehin nicht (Richtwert) */
export const ASK_K = 10

export interface AutoPowerInput {
  board: Board
  /** Gehäusedaten je Bezeichner (packages.ts classify) */
  pkgs: Map<string, PkgInfo>
  lib?: PartLibrary
  /** Netzspannungen (Standard: netVoltages(board)) */
  volts?: Map<number, NetVoltage>
  /** Netzströme (Standard: netCurrents(board) – Vorgaben je Netz bzw. Netzklasse) */
  currents?: Map<number, { current: number; from?: 'net' | 'class' | 'schaltung'; how?: string; /** nur ein Mindestwert: Es kann mehr fließen, er darf nirgends als Obergrenze dienen */ least?: true; /** größter möglicher Strom, wenn current der erwartete ist */ most?: number }>
  /** Spannung, die im Betrieb am Transistor liegt (V), soweit sie aus den Angaben zur Last folgt */
  drops?: Record<string, { v: number; how: string }>
  /** Leistungen aus der Schaltungssimulation (simulateBoard().power), haben Vorrang */
  sim?: Record<string, number> | null
  /** Anschlüsse der Simulation je Netzname: Quelle (V) oder Last (Ω) – eine Last-Vorgabe liefert den Strom am Stecker */
  ext?: Record<string, { role: 'none' | 'source' | 'load'; value: number }>
  /** Einstellungen einzelner Steckerpins (Expertenmodus der Simulation, Schlüssel „REF.PAD"). Wirken nur mit connExpert;
   *  ein Pin mit eigener Einstellung setzt – wie in der Simulation – die Vorgabe seines Netzes (ext) außer Kraft. */
  connPins?: Record<string, Partial<ConnPinCfg> | undefined>
  /** Expertenmodus eingeschaltet */
  connExpert?: boolean
  /** Umgebungstemperatur für die Grenzen, °C (Standard 25) */
  ambient?: number
  /** Verlustangaben je Bezeichner (Schaltfrequenz, Schaltzeiten, DCR, Wirkungsgrad …); gehen vor denen am Bauteil (Footprint.loss), Bibliothek und Bauteilfeldern */
  loss?: Record<string, LossData | undefined>
  /** Eingetragene Leistungen je Bezeichner (W): Ihre Wärme zählt mit, wenn es darum geht, ob eine Frage entfallen darf */
  user?: Record<string, number>
}

/** Sperrschichttemperatur, mit der Rds(on) gerechnet wird, °C: warmer Betrieb, sichere Seite */
const TJ_HOT = 125
/** Rds(on)-Faktor bei 125 °C für MOSFETs bis 60 V (losses.ts rdsHot; darüber 2,0) */
export const RDS_HOT = rdsHot(30, TJ_HOT)
/** Restwiderstand einer 0-Ω-Brücke, höchstens 50 mΩ (Datenblatt Yageo RC-Reihe, Jumper). */
const JUMPER_R = 0.05
/** Verstärker, deren Wärme an der Lautstärke hängt */
const CLASS_D = /TPA3[12]\d\d|TAS5\d\d\d|TPA2\d\d\d|MAX98\d\d\d|PAM8\d\d\d|CLASS.D|KLASSE.D/i
/** Funkmodule: Was sie aufnehmen, hängt davon ab, wie oft sie senden. Das weiß nur, wer das Programm kennt */
const RADIO = /ESP32|ESP8266|ESP-?(12|07)/i
/** So nennt sich ein Linearregler in Typ, Footprint oder Beschreibung */
const LINEAR = /(?<![A-Z])U?LDO|LINEAR|LOW.?DROP/i
/** Wandler, Schalter und Module: Pins VIN und VOUT, aber kein Linearregler */
const NOT_LINEAR = /DC-?DC|STEP.?(UP|DOWN)|BUCK|BOOST|SWITCH|CONVERTER|WANDLER|MODUL|SCHALTREGLER|ISOLAT/i
/**
 * Ruhestrom eines Linearreglers: Tabelle, sonst Datenblatt des Bauteils. Der Wert ohne Last ist unter Last keine Obergrenze (bei älteren Typen steigt er auf
 * das Vielfache): Dann gilt oben weiter der größte übliche Wert. Nennen Tabelle und Blatt beide einen, zählt der größere.
 */
function iqRow(t: { typ: number; max: number; src: string } | undefined, s: PartData['iqMa'], load?: number): { typ: number; max: number; src: string; open?: true } | undefined {
  const firm = !!s && s.max !== undefined && load !== undefined && s.load >= 0.5 * load
  if (t) return s && firm && s.max! > t.max ? { typ: Math.max(t.typ, s.typ), max: s.max!, src: s.from } : t
  return s && { typ: s.typ, max: firm ? s.max! : Math.max(IQ_UNKNOWN, s.max ?? s.typ), src: s.from, ...(firm ? {} : { open: true as const }) }
}
/** Plusausgang eines isolierten Wandlers */
const ISO_OUT = /^(\+V?O(UT)?|V?OUT\+|\+VOUT|VO\+|\+OUT)$/i, ISO_NEG = /^([-−]V?O(UT)?|V?OUT[-−]|[-−]VOUT|VO[-−]|[-−]OUT)$/i
/** Leistung (W), unter der ein Bauteil die Platine nicht messbar erwärmt: kein Nachfragen */
const SMALL = 0.01
/** Toleranz der Versorgungsspannungen im Bereich */
const VTOL = 0.05
const VTOL_TEXT = 'Versorgungsspannungen im Bereich mit ± 5 % (Richtwert).'
/**
 * Flussspannung von LEDs nach Halbleitermaterial, wenn die Datenbank keine nennt (Schätzung, Bereich): AlGaInP (rot, orange,
 * gelb) ≈ 2,0 V, InGaN (grün, blau, weiß) ≈ 3,0 V – typische Werte bei Nennstrom laut Herstellerdatenblättern.
 */
const LED_VF: [RegExp, [number, number, number], string][] = [
  [/\b(rot|red|orange|amber|gelb|yellow)\b|[-_ ](R|Y|O)$/i, [2.0, 1.7, 2.6], 'rot/gelb'],
  [/\b(gr(ü|ue)n|green|blau|blue|wei(ß|ss)|white|ws|cw|ww)\b|[-_ ](G|B|W)$/i, [3.0, 2.6, 3.6], 'grün/blau/weiß']
]
const LED_ANY: [number, number, number] = [2.5, 1.6, 3.6]
/**
 * Flussspannung einer Diode ohne Datenbankeintrag (Schätzung, Bereich): Schottky 0,5 V (30 V warm 0,3 V … 100 V 0,85 V), Silizium
 * 1,0 V (warm 0,6 V … ultraschnelle Typen 1,7 V) – Werte aus parts/db.ts und den Kennlinien in losses.ts.
 */
const DIODE_VF = { schottky: [0.5, 0.3, 0.85], si: [1.0, 0.6, 1.7] }
/** Schutzdioden (TVS/ESD): leiten im Betrieb nicht – 0 W */
/** Bipolartransistoren, die im Projekt nur Q heißen */
/** Lader mit eigenem Weg vom Netzteil zur Last: Alles, was hereinkommt und nicht als Spannung weitergeht, wird im Baustein warm */
const POWER_PATH = /BQ2407[2-9]|BQ2423[02]|MCP7387[1-3]/i
const BJT = /^(BC[PVWX]?\d|BD\d|BF\d|2N[2-5]\d{3}|[MPS]*MBT|SS?[89]0[1-5]\d|ZXT|FZT|FMMT|MJ[DE]?\d|TIP\d|DT[ABCD]\d|UMH|PBSS|D45|D44|KSC|KSA)/i
const PROTECTION = /TVS|ESD|SMAJ|SMBJ|SMCJ|SMF\d|P6KE|P4SMA|PESD|USBLC|TPD\d|PRTR|SRV05|ESD\d/i
const ZENER = /zener|BZX|BZT|MMSZ|\bZ\d/i
const BRIDGE = /\bMB\d+[SMF]\b|\bDB1[05]\d|\bABS\d|KBP|KBU|KBL|GBU|GBJ|bridge|br(ü|ue)cke/i
const CHARGER = /TP405[46]|MCP7383|LTC4054|BQ2404|charger|lader/i
const CONNECTOR_KINDS = new Set(['header', 'socket', 'usb', 'connector', 'terminal', 'jack', 'rj45', 'xt', 'battery'])
const CONNECTOR_REF = /^(J|P|X|CN|CON|USB)\d/i
const prefix: (f: Footprint) => string = kindPrefix
const de = (v: number, d = 2) => (Math.round(v * 10 ** d) / 10 ** d).toString().replace('.', ',')
const fmtA = (a: number) => a < 1 ? `${de(a * 1000, 1)} mA` : `${de(a, 2)} A`
const fmtW = (w: number) => w < 1 ? `${de(w * 1000, 1)} mW` : `${de(w, 2)} W`

/** Strom eines Netzes, der durch ein Bauteil fließt */
interface Series { i: number; net: number; /** nur ein Mindestwert */ least?: true; /** er muss hindurch: einziger Weg im Netz */ forced: boolean; /** Anteil bei parallelen gleichen Bauteilen */ share: number }
interface Vf { nom: number; lo: number; hi: number; trust: Input['trust']; why: string; /** Herkunft aus der Bauteildatenbank */ src?: string }
/** Reihenschaltung zwischen zwei bekannten Spannungen */
interface Chain { i: number; lo: number; hi: number; /** Strom fließt dauernd (kein Schalter, kein IC-Pin am Ende) */ sure: boolean; vf: Vf[]; how: string; inputs: Input[] }
/** Schaltregler mit äußerer Spule */
/**
 * Sperrstrom (A) heißer Schottky-Dioden bei der Sperrspannung u. SBR8U60P5: Diodes DS31731 Rev. 8-2, Bild 2 (typisch bei 125 °C: 10 mA bei kleiner
 * Spannung, 19 mA bei 60 V) und Tabelle (höchstens 100 mA bei 60 V, 125 °C) – der Höchstwert ist auf andere Spannungen mit der Kurve umgerechnet.
 */
function hotLeak(text: string, u: number): { typ: number; max: number; src: string } | undefined {
  if (!/SBR8U60P5/i.test(text)) return undefined
  const typ = 0.010 + 0.009 * (u / 60) ** 2
  return { typ, max: typ * 100 / 19, src: 'Diodes DS31731, Bild 2 und Tabelle' }
}
interface Conv { kind: 'buck' | 'boost'; /** Auf-/Abwärtswandler: Die Spule liegt zwischen zwei Schaltknoten */ both?: true; f: Footprint; coil: Footprint; diode?: Footprint; sw: number; inNet: number; outNet: number }

export function autoPowers(input: AutoPowerInput): AutoPower[] {
  const { board, pkgs, lib = {}, sim } = input; withProps(board)
  const ambient = input.ambient ?? 25
  const volts = input.volts ?? netVoltages(board)
  const currents: NonNullable<AutoPowerInput['currents']> = new Map<number, { current: number; from?: 'net' | 'class' | 'schaltung'; how?: string; least?: true; most?: number }>(input.currents ?? netCurrents(board))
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
  /** Ausgänge isolierter Wandler mit fester Spannung, gegen ihre eigene Masse: die höchste, die der Nennwert zulässt (ungeregelt, wenig Last), ist nicht enthalten */
  const isoOut = new Map<number, number>()
  for (const f of board.footprints) { const m = f.dnp ? undefined : isoModule(f); if (!m) continue; const r = padRoles(board, f); for (const p of f.pads) { const x = r.get(p.num) || p.pin || ''; if (p.net && ISO_OUT.test(x)) isoOut.set(p.net, m.vOut); else if (p.net && m.dual && ISO_NEG.test(x)) isoOut.set(p.net, -m.vOut) } }
  const vOf = (n: number): number | undefined => {
    if (!n) return undefined
    if (pinV.has(n)) return pinV.get(n)
    const e = ext[board.nets[n]]
    if (e?.role === 'source' && e.value) return e.value
    return volts.get(n)?.v ?? isoOut.get(n)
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
  /** Strom eines Netzes als Obergrenze: Ein Mindestwert ist keine */
  const iTop = (n: number) => currents.get(n)?.least ? undefined : n ? currents.get(n)?.most ?? iOf(n) : undefined
  /** In die Rechnung des laufenden Bauteils ist ein Mindeststrom eingegangen */
  let floor = false
  const isGnd = (n: number) => !n || vOf(n) === 0
  // Bestückte Bauteile je Netz; Stecker je Netz (für den Grund „offen")
  const plugs = new Map<number, string[]>(), onNet = new Map<number, Footprint[]>()
  for (const f of board.footprints) {
    if (!f.ref) continue
    if (!f.dnp && !f.noBody) for (const n of new Set(f.pads.filter(p => p.net && isPin(p)).map(p => p.net))) { const l = onNet.get(n); if (l) l.push(f); else onNet.set(n, [f]) }
    if (!(CONNECTOR_KINDS.has(pkgs.get(f.ref)?.kind ?? '') || CONNECTOR_REF.test(f.ref))) continue
    for (const p of f.pads) if (p.net && !isGnd(p.net)) { const l = plugs.get(p.net) ?? []; if (!l.includes(f.ref)) l.push(f.ref); plugs.set(p.net, l) }
  }
  const netsOf = (f: Footprint) => [...new Set(f.pads.filter(p => p.net && isPin(p)).map(p => p.net))]
  /** Bauteile an einem Netz, die Gleichstrom führen können: ohne Kondensatoren, Messpunkte und Befestigungen */
  const dcOn = (n: number, not?: Footprint) => (onNet.get(n) ?? []).filter(g => g !== not && !/^(C|TP|FID|MP|H|MH)$/.test(prefix(g)))
  const netName = (n: number) => board.nets[n]?.replace(/^\//, '') || `Netz ${n}`
  /** Höchste bekannte Spannung der Platine (V), 0 = keine bekannt */
  const uBoard = Math.max(0, ...board.nets.map((_, n) => Math.abs(vOf(n) ?? 0)))
  const inV = (n: number): Input => {
    const nv = volts.get(n), mine = pinV.has(n) || ext[board.nets[n]]?.role === 'source'
    return { name: `Spannung ${netName(n)}`, value: `${de(vOf(n) ?? 0)} V`, trust: mine ? 'eingabe' : nv?.how === 'Netzname' ? 'platine' : 'gerechnet', ...(mine ? {} : { source: nv?.how }), net: board.nets[n] }
  }
  const inI = (s: Series, branch = false): Input => (floor ||= !!currents.get(s.net)?.least, {
    name: `Strom ${netName(s.net)}`, value: fmtA(s.i), trust: currents.get(s.net)?.from === 'schaltung' ? 'gerechnet' : 'eingabe', source: currents.get(s.net)?.how ?? (currents.get(s.net)?.from === 'class' ? 'Vorgabe der Netzklasse' : 'Vorgabe für das Netz'), net: board.nets[s.net],
    ...(branch ? {} : currents.get(s.net)?.from === 'class' ? { ask: `Wie groß ist der Betriebsstrom von ${netName(s.net)}? Bisher zählt der Strom der ganzen Netzklasse.` } : {})
  })
  const given = (n: number) => `${currents.get(n)?.from === 'schaltung' ? 'aus der Schaltung' : 'Vorgabe'} für ${netName(n)}`
  /** Grund für einen fehlenden Strom: offener Stecker an einem der Netze oder schlicht keine Vorgabe */
  const noCurrent = (nets: number[], what = 'Strom'): string => {
    const open = nets.filter(n => !isGnd(n) && plugs.has(n))
    if (open.length) return `hängt über ${netName(open[0])} an ${plugs.get(open[0])!.join(', ')} – Stecker ohne Vorgabe der Last. ${what} für ${netName(open[0])} in den Regeln vorgeben (Layout, Strom je Leiterbahn) oder hier eintragen.`
    const named = nets.filter(n => !isGnd(n)).map(netName)
    return `${what} unbekannt${named.length ? ` (keine Vorgabe für ${named.join(', ')})` : ''} – in den Regeln vorgeben (Layout, Strom je Leiterbahn) oder hier eintragen.`
  }
  /** Strom durch ein Bauteil in Reihe. Hängt am Netz außer ihm nur ein weiteres Bauteil, fließt der Netzstrom sicher hindurch (forced);
   *  sonst gilt der kleinste vorgegebene Strom seiner Netze als Obergrenze. Gleiche Bauteile parallel teilen sich den Strom, Widerstände im Verhältnis ihrer Leitwerte. */
  const seriesCurrent = (nets: number[], f: Footprint): Series | undefined => {
    const twins = nets.length < 2 ? [] : (onNet.get(nets[0]) ?? []).filter(g => g !== f && prefix(g) === prefix(f) && (g.value === f.value || /^R/.test(prefix(f)) && !!ohmOf(f) && !!ohmOf(g)) && nets.every(n => g.pads.some(p => p.net === n)))
    const own = /^R/.test(prefix(f)) ? 1 / (ohmOf(f) || Infinity) : 0, part = own > 0 ? own / twins.reduce((s, g) => s + 1 / (ohmOf(g) || Infinity), own) : 1 / (twins.length + 1)
    let best: Series | undefined
    for (const n of nets) {
      const i = isGnd(n) && !nets.every(isGnd) ? undefined : iOf(n)
      if (i === undefined || !(i > 0)) continue
      // Ein vollständig bekannter Strom geht vor: Er begrenzt nach oben, ein Mindestwert nicht
      const forced = dcOn(n, f).filter(g => !twins.includes(g)).length === 1, least = !!currents.get(n)?.least, rank = (forced ? 1 : 0) + (least ? 0 : 2), was = best ? (best.forced ? 1 : 0) + (best.least ? 0 : 2) : -1
      if (rank > was || rank === was && (least ? i > best!.i : i < best!.i)) best = { i, net: n, forced, share: part, ...(least ? { least: true as const } : {}) }
    }
    return best
  }
  /** Blick der Grenzwertprüfung auf dieselbe Platine, nur für die Gate-Spannung: erst, wenn ein Datenblatt mehrere Rds(on)-Zeilen nennt */
  let view: LimitCtx | undefined
  const gateAt = (f: Footprint): number | undefined => { view ??= limitCtx(board, { volts, lib }); return driveVolts(view, view.parts.find(q => q.ref === f.ref) ?? f) }
  const LOSS_KEYS: (keyof LossData)[] = ['iq', 'efficiency', 'dcr', 'fsw', 'duty', 'vds', 'tr', 'tf', 'qgd', 'rg', 'vdrive', 'vpl', 'coss']
  /** Verlustangaben: Felder des Bauteils < eigene Bibliothek < am Bauteil gespeichert < Eingabe je Bauteil */
  const lossOf = (f: Footprint): LossData => {
    const own = lib[libKey(f.value)] ?? {}, dcr = isCoil(f) ? catalogLimits(f)?.dcr : undefined, coss = part(f)?.data?.cossPf?.v
    return { ...(dcr ? { dcr } : {}), ...(coss ? { coss } : {}), ...lossFields(f.props ?? {}), ...Object.fromEntries(LOSS_KEYS.filter(k => own[k] !== undefined).map(k => [k, own[k]])), ...cleanLoss(f.loss), ...input.loss?.[f.ref] }
  }
  const isCoil = (f: Footprint) => (prefix(f) === 'L' || pkgs.get(f.ref)?.kind === 'chipL' && prefix(f) !== 'FB') && netsOf(f).length === 2
  const dcrAsk = (f: Footprint): Input => ({ name: `DCR ${f.ref}`, value: '', trust: 'fehlt', ref: f.ref, ask: `Welchen Gleichstromwiderstand (DCR) nennt das Datenblatt der Spule ${f.value ? `${f.ref} (${f.value})` : f.ref}?` })
  const ledVf = (f: Footprint, r?: ResolvedPart): Vf => {
    if (r?.data?.vf !== undefined) return { nom: r.data.vf, lo: r.data.vfBand?.[0] ?? 0.85 * r.data.vf, hi: r.data.vfBand?.[1] ?? 1.15 * r.data.vf, trust: seedOrigin(r.data, 'vf').trust, why: '', src: seedOrigin(r.data, 'vf').source }
    const text = `${f.value} ${f.lib} ${f.props.Description ?? ''} ${mpnOf(f.props)}`, c = LED_VF.find(([re]) => re.test(text)), [nom, lo, hi] = c?.[1] ?? LED_ANY
    return { nom, lo, hi, trust: 'geschaetzt', why: `geschätzt (${c ? c[2] : 'Farbe nicht erkannt'})` }
  }
  const diodeInfo = (f: Footprint, r?: ResolvedPart): Vf & { at: (i: number) => number } => {
    const d = r?.data, sch = SCHOTTKY.test(`${f.value} ${f.lib} ${f.props.Description ?? ''}`)
    if (d?.vf !== undefined) return { nom: d.vf, lo: VF_LO * d.vf, hi: d.vf, trust: seedOrigin(d, 'vf').trust, why: '', src: seedOrigin(d, 'vf').source, at: i => vfRow(d, i) ?? diodeVf(d.vf!, d.ifMax, i, sch) }
    const [nom, lo, hi] = sch ? DIODE_VF.schottky : DIODE_VF.si
    return { nom, lo, hi, trust: 'geschaetzt', why: 'geschätzt', at: () => nom }
  }
  const vfIn = (f: Footprint, v: Vf): Input => ({
    name: `Flussspannung ${f.ref}`, value: `${de(v.nom)} V`, trust: v.trust, ref: f.ref,
    ...(v.trust !== 'geschaetzt' ? { source: `${v.src}, bei Nennstrom und 25 °C` } : { source: v.why, ask: `Welche Flussspannung nennt das Datenblatt von ${f.value ? `${f.ref} (${f.value})` : f.ref}?` })
  })
  /** Kathoden- und Anodennetz: Pinnamen, sonst Pad 1 = Kathode */
  const diodeNets = (f: Footprint): { k: number; a: number } => {
    const roles = padRoles(board, f), pads = f.pads.filter(isPin)
    const k = pads.find(p => /^(K|C|-|CATHODE|KATHODE)$/.test(roles.get(p.num) ?? '')) ?? pads.find(p => p.num === '1')
    return { k: k?.net ?? 0, a: pads.find(p => p.net !== k?.net && p.net)?.net ?? 0 }
  }
  /** Bauteildaten, ergänzt um das, was der Katalogtext des bestellten Teils eindeutig nennt (Richtwert) */
  const enrich = (f: Footprint, r: ResolvedPart): ResolvedPart => {
    const k = catalogLimits(f), old = r.data as Record<string, unknown> | undefined, more = k?.part && Object.fromEntries(Object.entries(k.part).filter(([x, v]) => x !== 'cls' && v !== undefined && old?.[x] === undefined)), pins = [...padRoles(board, f).values()]
    // Bipolar- und Feldeffekttransistor heißen beide Q: Es entscheiden Katalog, Pinnamen und die bekannten Reihen
    const cls = r.data?.cls || r.cls !== 'mosfet' ? r.cls : k?.part?.cls === 'bjt' || pins.some(x => /^(B|BASE|C|COLLECTOR)\d?$/.test(x)) && !pins.some(x => /^(G|GATE)\d?$/.test(x)) || BJT.test(f.value) ? 'bjt' : r.cls
    return more && Object.keys(more).length ? { ...r, cls, data: { ...r.data, ...more, cat: Object.keys(more) as never, catCode: k!.code } } : cls === r.cls ? r : { ...r, cls }
  }
  const known = new Map<Footprint, ResolvedPart | undefined>()
  const part = (f: Footprint) => { if (!known.has(f)) { const pk = pkgs.get(f.ref); const r = pk && pk.kind !== 'none' ? enrich(f, resolvePart(f, pk, lib)) : undefined; known.set(f, r?.data?.rdsAt || r?.data?.idAt ? { ...r, data: atGate(r.data, gateAt(f)) } : r) } return known.get(f) }

  // Ein- und Ausgang der Regler: dieselbe Zuordnung wie für Spannungen und Simulation
  const regs = new Map<Footprint, RegulatorNets | undefined>()
  const regOf = (f: Footprint): RegulatorNets => { if (!regs.has(f)) regs.set(f, regulatorNets(board, f, isGnd)); return regs.get(f) ?? {} }
  // Schaltregler mit äußerer Spule: Schaltknoten, Ausgang, Freilauf- bzw. Ausgangsdiode
  const convs: Conv[] = []
  for (const f of board.footprints) {
    if (!f.ref || f.dnp || !/^(U|IC|N|VR|REG)$/.test(prefix(f))) continue
    const roles = padRoles(board, f), role = (re: RegExp) => f.pads.find(p => p.net && re.test(roles.get(p.num) ?? ''))?.net ?? 0
    const swRole = role(/^(SW|LX|PH|PHASE|SWITCH|L1|SW1|LX1)$/)
    if (!swRole && part(f)?.cls !== 'switcher') continue
    const mine = netsOf(f).filter(n => !isGnd(n)), at = (n: number) => dcOn(n, f).filter(g => isCoil(g))
    // Schaltknoten: Pinname, sonst das Netz an der Spule, das keine Versorgungsschiene ist und an dem die wenigsten Bauteile hängen
    const rail = (n: number) => volts.get(n)?.how === 'Netzname' ? 1 : 0
    const sw = swRole && at(swRole).length ? swRole : mine.filter(n => at(n).length).sort((a, b) => rail(a) - rail(b) || onNet.get(a)!.length - onNet.get(b)!.length)[0]
    if (!sw || at(sw).length !== 1) continue
    const coil = at(sw)[0], far = netsOf(coil).find(n => n !== sw)!, vinPin = regOf(f).inp ?? role(/^(IN|VIN|VI|INPUT|PVIN|VCC|VDD|VIN1)$/)
    const diode = (hit: (d: { k: number; a: number }) => boolean) => dcOn(sw, f).find(g => prefix(g) === 'D' && netsOf(g).length === 2 && hit(diodeNets(g)))
    const up = diode(d => d.a === sw && !isGnd(d.k)), two = mine.includes(far) && f.pads.some(p => p.net === far && /^(SW2?|LX2?|L2|PH2)$/.test(roles.get(p.num) ?? '')), to = two ? regOf(f).out ?? role(/^(OUT|VOUT|VO|OUTPUT)$/) : 0
    // Spule zwischen zwei Schaltknoten desselben Bausteins: Der Ausgang liegt am Anschluss VOUT, nicht hinter der Spule
    if (two && to && vinPin) convs.push({ kind: (vOf(vinPin) ?? 0) >= (vOf(to) ?? 0) ? 'buck' : 'boost', both: true, f, coil, sw, inNet: vinPin, outNet: to })
    else if (up || vinPin && vinPin === far) {
      const outNet = up ? diodeNets(up).k : regOf(f).out ?? role(/^(OUT|VOUT|VO|OUTPUT)$/)
      if (outNet) convs.push({ kind: 'boost', f, coil, diode: up, sw, inNet: far, outNet })
    } else {
      const inNet = vinPin || mine.filter(n => n !== sw && n !== far).sort((a, b) => (vOf(b) ?? 0) - (vOf(a) ?? 0))[0] || 0
      convs.push({ kind: 'buck', f, coil, diode: diode(d => d.k === sw && isGnd(d.a)), sw, inNet, outNet: far })
    }
  }
  const convOf = (f: Footprint) => convs.find(c => c.f === f)
  /** Betriebspunkt eines Wandlers: Ausgangsstrom, Spulenstrom, Tastverhältnis (ideal, stetiger Spulenstrom) */
  const operating = (c: Conv): { io?: number; il?: number; duty?: number; why: string; ask: string; /** Netz, dessen Strom die Frage beantwortet */ net?: string; inputs: Input[] } => {
    const io = iOf(c.outNet), vi = vOf(c.inNet), vo = vOf(c.outNet), vf = c.diode ? diodeInfo(c.diode, part(c.diode)).nom : 0
    const inputs = [...(io ? [inI({ i: io, net: c.outNet, forced: true, share: 1 })] : []), ...[c.inNet, c.outNet].filter(n => vOf(n) !== undefined).map(inV)]
    if (!io) return { why: noCurrent([c.outNet], 'Ausgangsstrom'), ask: `Welcher Strom fließt aus ${c.f.ref} (Netz ${netName(c.outNet)})?`, net: board.nets[c.outNet], inputs }
    if (!vi || !vo) return { io, ...(c.kind === 'buck' ? { il: io } : {}), why: `${vi ? 'Ausgangs' : 'Eingangs'}spannung unbekannt`, ask: `Welche ${vi ? 'Ausgangs' : 'Eingangs'}spannung hat ${c.f.ref}?`, inputs }
    const duty = c.kind === 'buck' ? Math.min(1, (vo + vf) / (vi + vf)) : Math.max(0, 1 - vi / (vo + vf))
    return { io, duty, il: c.kind === 'buck' ? io : io / Math.max(0.05, 1 - duty), why: '', ask: '', inputs }
  }

  /** Von einem Bauteil über ein Netz weiter, bis eine bekannte Spannung kommt: nur über Netze mit genau einem weiteren Bauteil */
  interface End { r: number; vf: { f: Footprint; v: Vf }[]; rs: string[]; v?: number; /** offener IC-Pin: Versorgung des ICs */ pin?: { f: Footprint; vcc?: number }; via?: Footprint; net: number }
  const walk = (from: Footprint, start: number): End | undefined => {
    const e: End = { r: 0, vf: [], rs: [], net: start }
    for (let cur = from, n = start, k = 0; k < 30; k++) {
      e.net = n
      const v = vOf(n)
      if (v !== undefined) return { ...e, v }
      const next = dcOn(n, cur)
      if (next.length !== 1) return undefined
      const g = next[0], p = prefix(g), r = part(g), ns = netsOf(g)
      if (r && (r.cls === 'mosfet' || r.cls === 'bjt')) {
        // Schalter in Reihe: eingeschaltet liegt das Netz auf der anderen Seite der Schaltstrecke
        const roles = padRoles(board, g), role = g.pads.filter(x => x.net === n).map(x => roles.get(x.num) ?? '')
        if (role.some(x => /^(G|B)$/.test(x))) return undefined
        const other = g.pads.find(x => x.net && x.net !== n && (/^(D|S|C|E)$/.test(roles.get(x.num) ?? '') || !roles.size && isGnd(x.net)))
        const vo = other && vOf(other.net)
        return vo === undefined ? undefined : { ...e, v: vo, via: g }
      }
      if (ns.length !== 2) return r && (r.cls === 'mcu' || r.cls === 'ic' || r.cls === 'module' || /^(U|IC)$/.test(p)) ? { ...e, pin: { f: g, vcc: partRails(board, g, volts).max } } : undefined
      if (p === 'R') { const R = ohmOf(g); if (R === undefined) return undefined; e.r += R; e.rs.push(g.ref) }
      else if (r?.cls === 'led') e.vf.push({ f: g, v: ledVf(g, r) })
      else if (r?.cls === 'diode' && !PROTECTION.test(`${g.value} ${g.lib}`) && !ZENER.test(`${g.value} ${g.lib}`)) e.vf.push({ f: g, v: diodeInfo(g, r) })
      else if (!/^(L|F|FB|JP)$/.test(p)) return undefined
      cur = g; n = ns.find(x => x !== n)!
    }
    return undefined
  }
  const chainOf = (f: Footprint, nets: number[]): Chain | undefined => {
    if (nets.length !== 2) return undefined
    const [a, b] = nets.map(n => walk(f, n))
    if (!a || !b || a.pin && b.pin) return undefined
    const self = part(f), R0 = self?.cls === 'resistor' ? ohmOf(f) ?? 0 : 0
    const own = self?.cls === 'led' ? [{ f, v: ledVf(f, self) }] : self?.cls === 'diode' ? [{ f, v: diodeInfo(f, self) }] : []
    const r = a.r + b.r + R0, vf = [...a.vf, ...own, ...b.vf]
    if (!(r > 0)) return undefined
    // IC-Pin am Ende: ungünstigster Pegel, damit Strom fließt (Masse gegen Versorgung und umgekehrt)
    const pinV2 = (e: End, o: End) => e.v ?? (o.v! > 0 ? 0 : e.pin!.vcc)
    const va = pinV2(a, b), vb = pinV2(b, a)
    // Gleiche abgeleitete Spannung an beiden Enden (Shunt, Brücke): der Strom folgt daraus nicht
    if (va === undefined || vb === undefined || va === vb) return undefined
    // Zwei Quellen nur über einen Messwiderstand verbunden: Die Differenz ihrer Nennspannungen sagt nichts über den Strom
    if (r <= 0.5 && va !== 0 && vb !== 0) return undefined
    const sum = (k: 'nom' | 'lo' | 'hi') => vf.reduce((s, x) => s + x.v[k], 0), u = Math.abs(va - vb), du = VTOL * (Math.abs(va) + Math.abs(vb))
    const cur = (x: number) => Math.max(0, x) / r, i = cur(u - sum('nom')), sure = !a.pin && !b.pin && !a.via && !b.via
    const end = a.pin ?? b.pin, sw = a.via ?? b.via, lamp = vf[0]?.f.ref ?? f.ref, rs = [...a.rs, ...(R0 ? [f.ref] : []), ...b.rs]
    return {
      i, lo: cur(u - du - sum('hi')), hi: cur(u + du - sum('lo')), sure, vf: vf.map(x => x.v),
      how: `über ${rs.join(' + ')} ${de(r, 0)} Ω an ${de(Math.max(va, vb))} V: (${de(Math.max(va, vb))}${Math.min(va, vb) ? ` − ${de(Math.min(va, vb))}` : ''}${vf.map(x => ` − ${de(x.v.nom)}`).join('')}) V / ${de(r, 0)} Ω${end ? `, ${end.f.ref} eingeschaltet` : sw ? `, ${sw.ref} eingeschaltet` : ''}`,
      inputs: [
        ...[a, b].filter(e => e.v !== undefined && !e.via).map(e => inV(e.net)), ...(end ? [{ name: `Pegel an ${end.f.ref}`, value: `${de(a.pin ? va : vb)} V`, trust: 'geschaetzt' as const, source: 'Pin voll durchgeschaltet', ref: end.f.ref }] : []),
        ...vf.map(x => vfIn(x.f, x.v)), ...(sure ? [] : [{ name: `Einschaltdauer ${lamp}`, value: 'dauernd ein', trust: 'geschaetzt' as const, ref: lamp, ask: `Ist ${lamp} dauernd eingeschaltet? Sonst sinkt die Leistung mit dem Einschaltanteil.` }])
      ]
    }
  }

  /** Linearregler, der nicht in der Teileliste steht: bekannte Reihe, oder Pins VIN, VOUT und GND (voltages.ts, regulatorSeed) und ein Name,
   *  der ihn verrät. Wandlermodule und Ladungspumpen haben dieselben Pins, setzen aber ganz anders um; ohne solchen Namen bleibt der Baustein offen */
  const isLinear = (f: Footprint): boolean => {
    if (CHARGER.test(f.value) || NOT_LINEAR.test(`${f.value} ${f.lib} ${f.props.Description ?? ''} ${f.descr ?? ''}`) || f.pads.filter(isPin).length > 10) return false
    if (regRow(`${f.value} ${f.props.LibRef ?? ''}`)?.kind !== 'ldo' && !LINEAR.test(`${f.value} ${f.lib} ${f.props.Description ?? ''} ${f.descr ?? ''}`)) return false
    const g = regOf(f); if (g.topo !== 'linear' || g.inp === undefined || g.out === undefined) return false
    return regulatorSeed({ ref: f.ref, value: f.value, lib: f.lib, props: f.props, roles: Object.fromEntries(padRoles(board, f)), pads: f.pads.filter(isPin).map(p => ({ num: p.num, net: board.nets[p.net] ?? '' })) })?.cls === 'ldo'
  }

  // Strom hinter einem Transistor: Fließt er nur durch Schaltstrecken herein und nur über kleine Messwiderstände nach Masse, ist er so groß wie davor
  for (let k = 0; k < 2; k++) for (const [n, l] of onNet) {
    if (currents.has(n) || isGnd(n) || vOf(n) !== undefined || volts.get(n)?.how === 'Netzname') continue
    const q = l.filter(f => part(f)?.cls === 'mosfet' && padRoles(board, f).size && f.pads.some(p => p.net === n && /^S\d?$/.test(padRoles(board, f).get(p.num) ?? ''))), rs = l.filter(f => /^R/.test(prefix(f)) && (ohmOf(f) ?? 9) <= 0.1 && netsOf(f).some(isGnd))
    if (!q.length || !rs.length || l.some(f => !q.includes(f) && !rs.includes(f) && !/^(C|TP|U|IC)$/.test(prefix(f)) && !(/^R/.test(prefix(f)) && (ohmOf(f) ?? 0) >= 1))) continue
    const from = [...new Set(q.flatMap(f => f.pads.filter(p => p.net && /^D\d?$/.test(padRoles(board, f).get(p.num) ?? '')).map(p => p.net)))], i = from.map(iOf); if (!from.length || i.some(x => x === undefined)) continue
    currents.set(n, { ...(from.some(m => currents.get(m)?.least) ? { least: true as const } : {}), current: i.reduce<number>((s, x) => s + x!, 0), from: 'schaltung', how: `aus der Schaltung: Strom von ${from.map(netName).join(' und ')} fließt über ${q.length > 3 ? `${q.length} Transistoren` : q.map(f => f.ref).join(', ')} hierher` })
  }
  // Verpolschutz in der Masseleitung: Zwischen zwei Massenetzen fließt zurück, was die Einspeisung liefert
  for (const f of board.footprints) if (!f.dnp && part(f)?.cls === 'mosfet') {
    const l = [...new Set(f.pads.filter(p => p.net && !/^(G|GATE)\d?$/.test(padRoles(board, f).get(p.num) ?? '')).map(p => p.net))]; if (l.length !== 2 || !l.every(isGnd) || l.some(n => currents.has(n))) continue
    const n = l.find(n => (onNet.get(n) ?? []).some(isConnector)), top = n === undefined ? undefined : [...currents].filter(([k, x]) => !isGnd(k) && x.from !== 'schaltung' && (onNet.get(k) ?? []).some(isConnector)).sort((a, b) => b[1].current - a[1].current)[0]
    if (n !== undefined && top) currents.set(n, { ...(top[1].least ? { least: true as const } : {}), current: top[1].current, from: 'schaltung', how: `Rückstrom der Einspeisung ${netName(top[0])}` })
  }
  const roleMemo = new Map<Footprint, Map<string, string>>(), rolesOf = (f: Footprint) => { let r = roleMemo.get(f); if (!r) roleMemo.set(f, r = padRoles(board, f)); return r }
  const uses = new Map<Footprint, GateUse>()
  /** Schaltet der Transistor? Ein eingetragener oder aus der Stufe bekannter Takt oder Einschaltanteil belegt es */
  const against = new Map<string, string>()
  const useOf = (f: Footprint): GateUse => {
    let u = uses.get(f); if (u) return u; const l = lossOf(f)
    u = gateUse({ on: n => onNet.get(n) ?? [], nets: netsOf, roles: rolesOf, text: g => `${g.value} ${g.props.LibRef ?? ''} ${mpnOf(g.props)}`, name: netName, volts: vOf, gnd: isGnd, cls: g => part(g)?.cls, channel: g => part(g)?.data?.channel ?? channelByName(g) }, f)
    // Ein eingetragener Takt oder Einschaltanteil gilt. Spricht die Schaltung dagegen, steht das dabei, und der Wert ist nicht belegt
    if (l.fsw !== undefined || l.duty !== undefined) { if (u.state === 'linear' && l.duty !== 1) against.set(f.ref, `Eingetragen ist ein Schaltbetrieb, aber ${u.by}. Im Linearbetrieb ist der Verlust die Spannung am Transistor mal Strom, viel mehr als hier`); u = { state: 'schaltet', by: 'Takt oder Einschaltanteil ist bekannt' } }
    uses.set(f, u); return u
  }
  const limits = roughModel({ board, vOf, iOf: iTop, least: n => !!currents.get(n)?.least, gate: useOf, on: n => onNet.get(n) ?? [], roles: rolesOf, cls: f => part(f)?.cls, diode: diodeNets, info: f => {
    const r = part(f), d = r?.data, k = catalogLimits(f), n = catalogNote(f); return { qg: d?.gate ? d.gate.typ * 1e9 : k?.qg, ...(d?.gate ? { qgFrom: d.gate.from } : {}), vf: d?.vf, rHot: d?.rdsOn ? d.rdsOn / 1000 * rdsHot(d.vdsMax, TJ_HOT) : undefined, iMax: d?.ifMax ?? d?.idMax ?? d?.icMax, pTyp: d?.pTyp, text: `${f.value} ${mpnOf(f.props)}`, category: n?.category, hz: (lossOf(f).fsw ?? 0) * 1000 || undefined }
  } })
  /** Schaltfrequenz und Ansteuerung, die sich aus dem Taktgeber der Platine ergeben */
  const drive = (f: Footprint): { loss: LossData; src: string } | undefined => {
    const c = limits.clocked.get(f), sw = part(f)?.data?.swing, qg = catalogLimits(f)?.qg, q = Math.max(sw?.nC ?? 0, qg && !sw?.firm ? 0.35 * qg : 0) || undefined; if (!c) return undefined
    const v = Math.min(20, Math.max(0, (partRails(board, c.driver, volts).max ?? 0) - Math.min(0, partRails(board, c.driver, volts).min ?? 0)))
    return { src: c.src, loss: { fsw: c.hz / 1000, ...(q && v > 6 ? { qgd: q, rg: c.r + 2, vdrive: v, vpl: 5 } : {}) } }
  }
  /** Temperatur je Watt (K/W) für die Frage, ob eine Angabe etwas ändert: RθJA, bei SMD höchstens Gehäuse plus 40 K/W kleine Platine (Richtwert) */
  const perWatt = (r: ResolvedPart) => r.path === 'air' ? r.sink ? r.ra : r.rthJA ?? 60 : Math.min(r.data?.rthJA ?? Infinity, r.rb + 40)

  type Grob = { w: number; hi: number; note: string; basis: Basis; clockOf?: string[]; /** Schätzwert, nicht nur Obergrenze */ firm?: true; /** Grund, warum die Obergrenze nicht belegt ist */ open?: string; /** nur eine übliche Größe, keine Obergrenze */ usual?: true; /** beruht auf einem geschätzten Verbraucher */ soft?: true }
  /** Unsicherheit (W), unter der nicht gefragt wird: Die Platine merkt sie nicht */
  const SMALL_W = 0.25
  const out: AutoPower[] = []
  /** Fragen, die nur entfallen, wenn auch die Wärmerechnung unter der Grenze bleibt: Stand mit Frage und größte Leistung */
  const maybe: { f: Footprint; k: number; asked: AutoPower; hi: number; lim: number; rise: number }[] = []
  /** Transistoren ohne belegten Schaltbetrieb, durch die nachweislich so viel Strom fließt, dass sie im Linearbetrieb überlastet wären: danach wird auch bei kleiner Bauform gefragt */
  const strong = new Set<string>()
  for (const f of board.footprints) {
    if (!f.ref || f.dnp) continue
    const pk = pkgs.get(f.ref)
    if (!pk || pk.kind === 'none') continue
    const r = part(f)!
    // Kupferschiene oder Lasche: Leiter, kein Bauteil mit eigenem Verlustmodell; ihr Widerstand steckt in der Stromrechnung
    if (/^(CU|BB|SCH)$/.test(prefix(f)) || isBar(f, f.pads.find(p => p.net)?.net ?? 0)) continue
    const coil = isCoil(f), cls = /^(T|TR|L|CT|VT|PT)$/.test(prefix(f)) && netsOf(f).length > 2 && isTrafo(f) ? 'trafo' : coil ? 'coil' : r.cls === 'ic' && convOf(f) ? 'switcher' : r.cls === 'ic' && isLinear(f) ? 'ldo' : r.cls
    if (!['resistor', 'led', 'diode', 'mosfet', 'bjt', 'ldo', 'switcher', 'psu', 'ic', 'mcu', 'module', 'coil', 'trafo'].includes(cls)) continue
    const limit = pMaxOf(f, pk, r, ambient)
    const base = { ref: f.ref, ...limit }
    const nets = [...new Set(f.pads.filter(p => isPin(p) && p.net).map(p => p.net))]
    floor = false; let res = estimate(f, r, cls, nets); const under = floor && (res.how === 'berechnet' || res.how === 'grob')
    // Teilt sich der Netzstrom auf, zählt die Grenze aus der Schaltung, wenn sie enger ist: Eine Klemmdiode führt nicht den Strom des Hauptwegs
    if (res.how === 'berechnet' && res.basis?.lo === 0 && res.w !== undefined && ['diode', 'resistor', 'mosfet', 'bjt'].includes(cls)) {
      let g = grob(f, r, cls, res)
      // Ist die Spannung dahinter nicht bekannt, zählt, was die Widerstände auf der anderen Seite aushalten
      const far = cls === 'diode' && g?.open ? Math.min(...nets.map(n => farAmps(board, f, n))) : Infinity, vf = far < 1e8 ? diodeInfo(f, r).hi : 0
      if (far < 1e8) g = { w: vf * far / 2, hi: vf * far, note: `Uf · I: ${de(vf)} V mal höchstens ${fmtA(far)}, mehr halten die Widerstände dahinter nicht aus`, basis: { method: 'Uf · I mit dem Nennstrom der Widerstände dahinter', lo: 0, hi: vf * far, inputs: [{ name: `Strom durch ${f.ref}`, value: `höchstens ${fmtA(far)}`, trust: 'geschaetzt', ref: f.ref, source: 'Nennleistung der Widerstände' }] } }
      if (g && !g.open && g.hi < res.w) res = { ...res, how: 'grob', w: g.w, current: undefined, currentNet: undefined, note: `grob geschätzt: ${g.note}`, basis: g.basis }
    }
    // Ein Mindeststrom ergibt einen Mindestverlust: Der Wert wird angesetzt, belegt ist er nicht
    if (under) { const { hi: _hi, ...basis } = res.basis ?? { method: res.note }
      // Es fehlt der Strom, nicht der Datenblattwert: Gefragt wird im Leistungsbaum nach der Last
      res = { ...res, vague: 'offen', note: `${res.note} (Mindestwert: Der Strom ist nicht vollständig bekannt)`, basis: { ...basis, ...(basis.inputs ? { inputs: basis.inputs.map(({ ask, ...o }) => o.trust === 'fehlt' ? { ask, ...o } : o) } : {}) } } }
    useOf(f); const odd = against.get(f.ref); if (odd && ['mosfet', 'bjt'].includes(cls) && res.how !== 'offen') res = { ...res, vague: 'offen', note: `${res.note}. ${odd}` }
    if (res.how === 'offen' && !res.clash) {
      const rough = grob(f, r, cls, res), g = held(f, rough, limit.pMax, r)
      if (!g && rough?.open && !res.note.startsWith(rough.open)) res = { ...res, note: `${res.note}; ${rough.open}` }
      if (g) res = { ...res, how: 'grob', ...(g.vague ? { vague: g.quiet ? 'klein' as const : 'offen' as const } : {}), ...(g.usual ? { usual: true as const } : {}), w: g.w, note: `grob geschätzt: ${g.note}`, basis: { ...g.basis, inputs: [...(res.basis?.inputs ?? []).filter(i => i.trust === 'fehlt' && i.ask).map(i => { const { ask, ...o } = i; return { ...o, ...(g.quiet ? {} : { ask }), trust: 'geschaetzt' as const, value: `höchstens ${fmtW(g.hi)}` } }), ...(g.basis.inputs ?? [])] } }
    }
    // Ein typischer Wert der Bauteildaten sagt nicht, was höchstens entsteht, auch nicht verdoppelt. Kennt die Schaltung eine Obergrenze, gilt sie; sonst bleibt die Frage
    // 0 W „typisch“ (Freilaufdiode ohne PWM) bei unbekanntem Strom ist ebenfalls keine Grenze: Die Leistung bleibt ungeprüft
    if (res.how === 'typisch' && res.w !== undefined && res.basis?.hi === undefined) { const g = grob(f, r, cls, res); res = g && !g.open && !g.usual && g.hi > 0 ? { ...res, basis: { ...res.basis!, lo: 0, hi: Math.max(g.hi, res.w) } } : { ...res, usual: true, ...(res.w ? {} : { vague: 'offen' as const }) } }
    let held0: { asked: Est; hi: number; rise: number } | undefined
    // Was die Temperatur kaum ändert, ist keine Frage wert
    if (res.how !== 'offen' && res.w !== undefined) {
      const lo = res.basis?.lo ?? (res.how === 'typisch' ? res.w / 2 : res.w), hi = res.basis?.hi ?? (res.how === 'typisch' ? res.w * 2 : res.w), k = Math.max(hi - res.w, res.w - lo, 0) * perWatt(r), pwmW = res.basis?.inputs?.some(i => i.ask && /^Schalt/.test(i.name)) ? pwmGuess(f, res) : 0, clocked = pwmW !== undefined, pwm = (pwmW ?? 0) * perWatt(r)
      res = { ...res, ...(hi > 0 || res.basis?.hi !== undefined || res.how !== 'typisch' ? { effectK: Math.max(k, pwm) } : {}) }
      const near = Math.max(hi - res.w!, res.w! - lo) < SMALL_W && !pwm
      // Eine übliche Leistung ist keine Obergrenze, wenn ein Ausgang an eine unbekannte Last führt; die Nennleistung schließt nur bei kleinen Bauformen die Frage
      const ends = res.basis?.hi !== undefined || !res.basis?.inputs?.some(i => i.ask), free = !ends || !clocked || res.vague === 'offen' || !!res.usual || res.how === 'typisch' && ['ic', 'module', 'psu'].includes(cls) && !!limits.openOut(f)
      const calm = !free && !pwm && !res.vague && cls !== 'coil' ? harmless(r, hi, res.w!) : false
      if (!free && (hi < SMALL || (res.effectK ?? Infinity) < ASK_K || near) || calm) {
        const asked = res.basis?.inputs?.some(i => i.ask), rise = bareRise(board, f, pk, Number.isFinite(r.rb) ? r.rb : 0, r.uRb), worst = r.path === 'air' ? res.effectK! : Math.max(hi - res.w!, res.w! - lo, 0) * rise + pwm / perWatt(r) * rise
        if (asked && worst >= ASK_K) held0 = { asked: res, hi: hi + pwm / perWatt(r), rise: r.path === 'air' ? perWatt(r) : rise }
        const skip = `${hi < 0.0005 ? 'unter 1 mW' : `höchstens ${fmtW(hi)}`}, eine genauere Angabe ändert die Temperatur um höchstens ${de(worst, worst < 10 ? 1 : 0)} K`
        res = { ...res, ...(asked ? { skip } : {}), basis: res.basis && { ...res.basis, inputs: res.basis.inputs?.map(({ ask: _ask, ...i }) => i), ...(asked ? { limits: [...(res.basis.limits ?? []), `Nicht gefragt: ${skip}.`] } : {}) } }
      }
    }
    if (sim && sim[f.ref] !== undefined && sim[f.ref] >= 0) {
      const w = sim[f.ref]
      out.push({
        ...base, w, how: 'simulation', note: `aus der Schaltungssimulation (Mittelwert)${res.w !== undefined ? `; gerechnet wären ${fmtW(res.w)}` : ''}`,
        ...(res.amp ? { amp: res.amp, current: ampsFromWatts(res.amp, w) } : {}), ...(res.supply ? { supply: res.supply } : {}),
        basis: { method: 'Mittelwert aus der Schaltungssimulation', inputs: [{ name: 'Schaltungssimulation', value: fmtW(w), trust: 'gerechnet', ref: f.ref }], limits: ['Gilt für die simulierte Zeit mit den dort eingestellten Quellen, Lasten und Bauteilmodellen.'] }
      })
      continue
    }
    if (held0 && res.skip) maybe.push({ f, k: out.length, asked: { ...base, ...held0.asked }, hi: held0.hi, lim: Math.min(r.tMax, 125), rise: held0.rise })
    out.push({ ...base, ...res })
  }
  confirm()
  return out

  /** Entfällt eine Frage, weil nichts zu heiß werden kann, muss das auch die Wärmerechnung der Platine zeigen: alle Bauteile mit ihrer größten Leistung, mit Unsicherheit */
  function confirm(): void {
    if (!maybe.length) return
    const top = out.map((a, i): AutoPower => { const m = maybe.find(m => m.k === i); return m ? { ref: a.ref, how: 'berechnet', note: '', w: m.hi } : a }), eff = effectivePowers(top, input.user ?? {}), res = new Map(board.footprints.filter(f => f.ref && known.get(f)).map(f => [f.ref, known.get(f)!]))
    const t = hottest(board, partPowers(eff, input.user ?? {}, top, res), ambient, maybe.map(m => ({ ref: m.f.ref, rise: m.rise, lim: m.lim })), calibSettings)
    for (const m of maybe) {
      const x = t?.get(m.f.ref); if (t && (x === undefined || x > m.lim)) { out[m.k] = m.asked; continue }
      const a = out[m.k], skip = x === undefined ? `höchstens ${fmtW(m.hi)}; genauer entscheidet die Wärmerechnung, sobald der Umriss der Platine steht` : `selbst mit ${fmtW(m.hi)}, der geschätzten Obergrenze, bliebe das Bauteil mit den bekannten Nachbarn unter ${de(Math.ceil(x), 0)} °C (Grenze ${de(m.lim, 0)} °C)`
      out[m.k] = { ...a, skip, basis: a.basis && { ...a.basis, limits: [...(a.basis.limits ?? []).filter(l => !/^Nicht gefragt: /.test(l)), `Nicht gefragt: ${skip}.`] } }
    }
  }

  /**
   * Bleibt das Bauteil selbst mit der Obergrenze seiner Leistung weit unter seiner Grenze, ändert keine Antwort das Urteil. 40 K bleiben für die Wärme der
   * Nachbarn; gerechnet ist mit dem größeren der bekannten Wärmewiderstände. Das ist nur die Vorauswahl, entschieden wird in confirm.
   */
  function harmless(r: ResolvedPart, hi: number, w: number): boolean {
    return hi - w <= 0.5 && ambient + hi * Math.max(r.rthJA ?? 0, r.data?.rthJA ?? 0, perWatt(r), 60) <= Math.min(r.tMax, 125) - 40
  }
  /** Schaltverlust, der bei PWM dazukäme (undefined = Strom oder Spannung nicht bekannt, also auch keine Grenze): ½ · U · I · 100 ns · 100 kHz (Größenordnung eines Leistungs-MOSFETs), nur für die Entscheidung, ob gefragt wird */
  function pwmGuess(f: Footprint, res: Est): number | undefined { return res.current === undefined || !uBoard ? undefined : 0.5 * Math.min(uBoard, part(f)?.data?.vdsMax ?? uBoard) * res.current * 100e-9 * 100e3 }
  /**
   * Eine Schätzung schließt eine Frage nur, wenn ihre Obergrenze belegt ist: aus der Schaltung (rough.ts, ohne open) oder aus der Nennleistung eines
   * kleinen Bauteils, dessen Bauform bekannt ist. Der Nennwert sagt nur, was das Bauteil aushält, nicht dass es passt: Darauf stützt sich kein Urteil (vague).
   * Alles andere bleibt offen; steht die Leistung im Wert, nennt die Schätzung sie als Grenze.
   */
  function held(f: Footprint, g: Grob | undefined, pMax: number | undefined, r: ResolvedPart): Grob & { quiet?: boolean; vague?: true } | undefined {
    // Schalter und Dioden vor einer unbekannten Last (kein Strom herleitbar) und Messwiderstände bis 1 Ω, Spulen mit eingetragenem Strom: Dort kann viel fließen, auch im kleinen Gehäuse
    const wide = r.cls === 'resistor' ? (ohmOf(f) ?? 0) <= 1 && !(g && !g.open && g.hi <= (pMax ?? 0)) : ['diode', 'bjt', 'mosfet'].includes(r.cls) && (!g || !!g.open && ['bjt', 'mosfet'].includes(r.cls) && (mayRegulate(useOf(f)) || strong.has(f.ref))) || isCoil(f) && netsOf(f).some(n => !isGnd(n) && (iOf(n) ?? 0) > 0.15)
    const small = wide ? undefined : smallWatts(f, r), top = Math.min(pMax ?? Infinity, small ?? Infinity, small === undefined ? Infinity : (TJ_HOT + 25 - ambient) / perWatt(r)), fits = !!g && !g.open
    // Kommt die Nennleistung erst durch das Datenblatt dazu, darf sie die Rechnung aus der Schaltung nicht verdrängen: Liegt diese darüber, ist das Teil womöglich überlastet
    const mark = r.data?.sheet, read = !!mark && !!(mark.ptot || mark.rthJA || mark.tjMax), cap = pMax === undefined || read ? Math.max(pMax ?? 0, 100 / perWatt(r)) : pMax
    if (g && fits && (g.hi <= cap || g.firm || g.clockOf)) return { ...g, quiet: !!g.clockOf || smallWatts(f, r) !== undefined, ...(g.soft ? { vague: true as const } : {}) }
    if (small === undefined) {
      // Ein bedrahtetes Leistungsgehäuse sitzt oft am Kühlkörper: Dort begrenzt nur die Schaltung. Bei über 300 K Erwärmung sagt die Grenze nichts
      if (g && fits && r.path === 'air' && g.hi * perWatt(r) <= 300) return g
      if (pMax === undefined || r.cls !== 'resistor') return undefined
    }
    const w = Math.min(g?.w ?? Infinity, (small === undefined ? 0.3 : 0.1) * top)
    return { w, hi: top, quiet: small !== undefined, vague: true, note: `höchstens ${fmtW(top)}, mehr hält das Bauteil nicht aus; ${g?.open ?? 'die Schaltung grenzt den Strom nicht enger ein'}`, basis: { ...g?.basis, method: 'Nennleistung des Bauteils als Obergrenze', hi: top, inputs: [{ name: 'Nennleistung', value: `höchstens ${fmtW(top)}`, trust: 'geschaetzt' }], limits: [...(g?.basis.limits ?? []), 'Ob das Bauteil überlastet ist, zeigt diese Schätzung nicht.'] } }
  }
  /** Nennleistung kleiner Bauformen (W, höchstens 0,5), wenn Bauteilart und Bauform sicher erkannt sind; undefined = größer oder nicht erkannt */
  function smallWatts(f: Footprint, r: ResolvedPart): number | undefined {
    if (r.cls === 'resistor') { const w = resistorRating(f, pkgs.get(f.ref)!); return /(?<!\d)(0201|0402|0603|0805|1206)(?!\d)|MELF|DIN0204|DIN0207/i.test(f.lib) && w <= 0.5 && !/\d\s*W\b/i.test(f.value.replace(/\d\s*mW/gi, '')) || w <= 0.5 && /\d\s*m?W\b|1\/\d+\s*W/i.test(f.value) ? w : undefined }
    if (r.cls === 'led' && !indicator(f)) return undefined
    if (!['diode', 'led', 'bjt', 'mosfet', 'coil', 'other'].includes(r.cls)) return undefined
    return /SOT-?(23|323|353|363|416|457|523|543|553|563|883)(?!\d)|SC-?(59|70|74|75|88|89)(?!\d)|SOD-?(80|123|323|523|882|923)(?!\d)|DO-?35(?!\d)|MINI-?MELF|LL-?34|(?<!\d)(0402|0603|0805|1206)(?!\d)|LED_D[35]/i.test(f.lib) ? 0.5 : undefined
  }
  function grob(f: Footprint, r: ResolvedPart, cls: string, res: Est): Grob | undefined {
    if (cls === 'resistor') { const n = ntcOhm(f); return n ? limits.thermistor(f, n) : limits.resistor(f) }
    if (cls === 'coil') {
      const hf = convs.some(x => x.coil === f) ? undefined : limits.coil(f); if (hf) return hf
      // Der Nennstrom einer Spule ist der, bei dem sie sich um etwa 40 K erwärmt (übliche Angabe der Hersteller): Die Wärme steigt mit dem Quadrat des Stroms
      const cv = convs.find(x => x.coil === f), i = cv ? operating(cv).il : ((s?: Series) => s && s.i * s.share)(seriesCurrent(netsOf(f), f)), rated = catalogLimits(f)?.amps ?? ratedAmps(f.value); if (i === undefined || !rated || (cv ? [cv.outNet] : netsOf(f)).some(n => currents.get(n)?.least)) return undefined
      const hi = (i / rated) ** 2 * 40 / perWatt(r); return { firm: true, w: hi / 2, hi, note: `${fmtA(i)} von ${fmtA(rated)} Nennstrom, bei dem sich eine Spule üblicherweise um 40 K erwärmt`, basis: { method: 'Anteil am Nennstrom im Quadrat mal 40 K (Richtwert)', lo: 0, hi, inputs: [{ name: `Nennstrom ${f.ref}`, value: fmtA(rated), trust: 'richtwert', source: 'Katalogtext des bestellten Teils', ref: f.ref }], limits: ['Kernverluste sind nicht enthalten.'] } }
    }
    if (cls === 'switcher' || cls === 'psu') {
      // Üblicher Wandler: 88 %, zwischen 75 und 95 %
      const lo = res.basis?.lo, hi = res.basis?.hi; if (lo === undefined || hi === undefined || !(hi > 0)) return undefined
      const p = hi / (1 / 0.75 - 1); return { firm: true, w: p * (1 / 0.88 - 1), hi, note: `Ausgangsleistung ${fmtW(p)} mit 88 % Wirkungsgrad, übliche Wandler liegen zwischen 75 und 95 %`, basis: { method: 'Paus · (1/η − 1) mit üblichem Wirkungsgrad', lo, hi, inputs: [{ name: `Wirkungsgrad ${f.ref}`, value: '88 %, zwischen 75 und 95 %', trust: 'geschaetzt', ref: f.ref, source: 'übliche Wandler, nicht für diesen Typ' }, ...(res.basis?.inputs ?? []).filter(i => i.trust !== 'fehlt')] } }
    }
    if (cls === 'diode') return PROTECTION.test(f.value) ? undefined : limits.diode(f, diodeInfo(f, r).hi)
    if (cls === 'mosfet' || cls === 'bjt') return limits.transistor(f)
    if (cls === 'ldo') {
      const g = regOf(f), vi = g.inp !== undefined ? vOf(g.inp) : undefined, vo = g.out !== undefined ? vOf(g.out) : undefined, l = g.out !== undefined ? limits.load(g.out, f) : undefined; if (vi === undefined || vo === undefined || !l || Math.abs(vi) <= Math.abs(vo) || vi * vo < 0) return undefined
      const u = Math.abs(vi) - Math.abs(vo), iq = iqRow(iqOf(`${f.value} ${r.data?.mpn ?? ''}`), r.data?.iqMa, l.max), w = u * l.typ + Math.abs(vi) * (iq?.typ ?? 1) / 1000, hi = u * 1.05 * Math.min(l.max, r.data?.ioutMax ?? Infinity) + Math.abs(vi) * (iq?.max ?? IQ_UNKNOWN) / 1000
      return { ...(l.usual ? { usual: true as const } : {}), ...(l.soft ? { soft: true as const } : {}), w: Math.min(w, hi), hi, note: `(${de(vi)} − ${de(vo)}) V · ${fmtA(l.typ)}, ${l.usual ? 'üblich bis' : 'höchstens'} ${fmtA(l.max)}: Summe der Verbraucher an ${netName(g.out!)}${l.who.length ? ` (${l.who.slice(0, 6).join(', ')})` : ''}`, basis: { method: '(Uein − Uaus) · Iaus, Iaus aus der üblichen Stromaufnahme aller Verbraucher', lo: 0, hi, inputs: [inV(g.inp!), inV(g.out!), { name: `Ausgangsstrom ${f.ref}`, value: `${fmtA(l.typ)}, höchstens ${fmtA(l.max)}`, trust: 'geschaetzt', ref: f.ref, source: 'Summe der Verbraucher, Richtwerte je Bausteinart' }] } }
    }
    return cls === 'ic' || cls === 'mcu' || cls === 'module' ? limits.chip(f) : undefined
  }
  /** Kein Treiber kann dieses Gate schnell umladen: kein Baustein und kein Transistor über höchstens 1 kΩ, oder ein Kondensator ab 10 nF bremst es (Verpolschutz, Lastschalter) */
  function still(f: Footprint): boolean {
    const g = f.pads.find(p => p.net && /^(G|GATE)\d?$/.test(padRoles(board, f).get(p.num) ?? ''))?.net; if (!g) return false
    const l = (onNet.get(g) ?? []).filter(x => x !== f); if (!l.length) return false; if (isGnd(g) || vOf(g) !== undefined || l.some(x => prefix(x) === 'C' && (faradOf(x) ?? 0) >= 1e-8)) return true
    const near = (n: number) => (onNet.get(n) ?? []).some(x => x !== f && (/^(U|IC|J|K|T)$/.test(prefix(x)) || part(x)?.cls === 'bjt' || part(x)?.cls === 'mosfet' && !x.pads.some(p => p.net === n && /^G/.test(padRoles(board, x).get(p.num) ?? ''))))
    return !near(g) && !l.some(x => /^R/.test(prefix(x)) && (ohmOf(x) ?? 0) <= 1000 && netsOf(x).some(n => n !== g && !isGnd(n) && vOf(n) === undefined && near(n)))
  }
  /** Nennstrom aus dem Wert einer Spule: „0,5 µH, 163 A eff.", „22uH 5A"; ein Spitzenstrom sagt nichts über die Erwärmung */
  function ratedAmps(v: string): number | undefined { const m = /(\d+(?:[.,]\d+)?)\s*A(?![a-zA-Z])\s*(eff|rms|spitze|peak|sat)?/i.exec(v); return m && !/spitze|peak|sat/i.test(m[2] ?? '') ? +m[1].replace(',', '.') : undefined }
  /** Transistor ohne Beleg für Schaltbetrieb: Spannung am Transistor mal Strom, wenn beides bekannt ist, sonst offen mit der Frage nach der Spannung an der Last */
  function regulated(f: Footprint, path: number[], me: string): Est | undefined {
    const use = useOf(f); if (use.state === 'schaltet') return undefined
    const live = path.filter(n => !isGnd(n)), low = (n: number) => isGnd(n) || vOf(n) === undefined && dcOn(n, f).some(g => prefix(g) === 'R' && (ohmOf(g) ?? 9) <= 1 && netsOf(g).some(isGnd)), at = (n: number) => vOf(n) ?? (low(n) ? 0 : undefined)
    const s = seriesCurrent(path, f), v = path.length === 2 ? path.map(at) : [], known = input.drops?.[f.ref], span = known?.v ?? (v[0] !== undefined && v[1] !== undefined && Math.abs(v[0] - v[1]) > 0.05 ? Math.abs(v[0] - v[1]) : undefined)
    // Ohne sichtbaren Treiber kann er auch schalten: Die volle Spannung ist dann nur die Obergrenze
    const u = known || use.state === 'linear' ? span : undefined
    const why = gateSay(use), uIn: Input = { name: `Spannung an ${f.ref}`, value: u === undefined ? '' : `${de(u)} V`, trust: 'gerechnet', source: known?.how ?? 'aus den Spannungen beider Anschlüsse', ref: f.ref }
    if (u !== undefined && s) { const i = s.i * s.share, w = u * i; return { w, how: 'berechnet', note: `U · I: ${de(u)} V am Transistor mal ${fmtA(i)} (${given(s.net)}). ${why}`, amp: { kind: 'vi', v: u, what: `${de(u)} V am Transistor` }, current: i, currentNet: s.net, basis: { method: 'Spannung am Transistor mal Strom', lo: s.forced ? 0.85 * w : 0, hi: 1.15 * w, inputs: [uIn, inI(s, !s.forced)], limits: ['Schwankt die Spannung an der Last, schwankt der Verlust mit. Beim Anlauf und bei Kurzschluss ist er größer.'] } } }
    // Gefragt wird nach dem Netz zwischen Transistor und Last: nicht nach einer bekannten Schiene
    const ask = live.find(n => vOf(n) === undefined && !low(n)) ?? live.find(n => volts.get(n)?.how !== 'Netzname'), // Senke: Liegt der Transistor zwischen einer Klemme und Masse, kommt die Spannung von außen und kann höher sein als jede auf der Platine
      outer = live.filter(n => vOf(n) === undefined && !low(n)), sink = span === undefined && path.every(n => low(n) || outer.includes(n)) ? outer.filter(n => dcOn(n, f).some(g => /^(J|P|X|CN|CON|TB|KL)$/.test(prefix(g)) && !netsOf(g).some(m => m !== n && !isGnd(m) && vOf(m) !== undefined))) : [],
      uTop = span ?? (sink.length ? plugInput(board, sink[0])?.volts : Math.max(uBoard, 0)), top = s && !s.least && uTop !== undefined ? uTop * s.i * s.share : undefined; if (s && (s.forced || vOf(s.net) === undefined) && (top ?? 0) > 0.5) strong.add(f.ref)
    const q = u !== undefined ? `Welcher Strom fließt im Betrieb durch ${me}?` : `Welche Spannung bleibt im Betrieb an ${me}, und welche Leistung ist das? Spannung am Transistor (Versorgung minus Last) mal Strom, in Watt. Schaltet er nur ganz ein und aus, reicht der Einschaltanteil.`
    return { how: 'offen', note: `${why}${top ? `, höchstens ${fmtW(top)}` : ''}`, ...(u === undefined && ask !== undefined ? { nets: [board.nets[ask]] } : {}), basis: { method: 'nicht berechenbar, Angaben fehlen', ...(top ? { lo: 0, hi: top } : {}), inputs: [{ name: `Leistung ${f.ref}`, value: '', trust: 'fehlt', ref: f.ref, ask: q }, ...(u !== undefined ? [uIn] : []), ...(s ? [inI(s, true)] : [])] } }
  }
  function estimate(f: Footprint, r: ResolvedPart, cls: string, nets: number[]): Est {
    const d = r.data, typed = lossOf(f), auto = cls === 'mosfet' && typed.fsw === undefined ? drive(f) : undefined, ld: LossData = { ...auto?.loss, ...typed }, me = f.value ? `${f.ref} (${f.value})` : f.ref
    const text = `${f.value} ${f.lib} ${f.props.Description ?? ''} ${mpnOf(f.props)}`
    const typ = (): Est | undefined => d?.pTyp !== undefined ? {
      w: d.pTyp, how: 'typisch', note: `typische Eigenverlustleistung laut Bauteildatenbank (${d.mpn})`,
      basis: { method: 'typischer Wert der eingebauten Bauteildaten, nicht aus dieser Schaltung', inputs: [{ name: `Leistung ${f.ref}`, value: fmtW(d.pTyp), trust: 'richtwert', ref: f.ref, ask: RADIO.test(text) ? `Sendet ${me} im Betrieb dauernd per Funk? Dann etwa 1 W eintragen; gerechnet ist mit gelegentlichem Senden.` : `Welche Leistung nimmt ${me} im Betrieb auf? In Watt: Versorgungsspannung mal Strom.` }] }
    } : undefined
    /** offen: Grund für die Anzeige und die Frage, die den Wert liefert */
    const open = (note: string, name: string, ask: string, x: Partial<Est> & { inputs?: Input[]; lo?: number; hi?: number } = {}): Est => {
      const { inputs = [], lo, hi, ...rest } = x
      return { how: 'offen', note, ...rest, basis: { method: 'nicht berechenbar, Angaben fehlen', ...(hi !== undefined ? { lo: lo ?? 0, hi } : {}), inputs: [{ name, value: '', trust: 'fehlt', ref: f.ref, ask }, ...inputs] } }
    }
    /** Dieselbe Frage nach dem Strom eines Reglers stellt sich für Spule und Diode: einmal fragen, als Vorgabe für das Netz */
    const byNet = (e: Est, net: string | undefined): Est => net ? { ...e, basis: { ...e.basis!, inputs: e.basis!.inputs!.map((i, k) => k ? i : { name: i.name, value: '', trust: 'fehlt', net, ask: i.ask }) } } : e
    const roles = padRoles(board, f)
    const netsOfRole = (re: RegExp) => [...new Set(f.pads.filter(p => p.net && re.test(roles.get(p.num) ?? '')).map(p => p.net))]
    const askI = (what: string, n?: number): string => `Welcher ${what} fließt im Betrieb durch ${me}${n ? ` (Netz ${netName(n)})` : ''}?`
    /** Strom über den Grenzwert: durch einen Zweig des Netzes fließt nicht der ganze Netzstrom */
    const tooMuch = (s: Series, iMax: number | undefined, what: string): string | undefined => iMax !== undefined && s.i * s.share > iMax && !s.forced
      ? `Vorgabe ${fmtA(s.i)} für ${netName(s.net)} liegt über ${what} ${fmtA(iMax)}: so viel kann nicht durch ${f.ref} fließen, der Netzstrom teilt sich auf` : undefined

    // Schutzdioden mit mehreren Leitungen im Gehäuse sind meist als U bezeichnet und stünden sonst als Baustein ohne bekannte Leistung da
    const guard: Est = { w: 0, how: 'typisch', note: 'Schutzdiode (TVS/ESD): leitet im Betrieb nicht', basis: { method: 'Schutzdioden leiten nur bei Überspannung', inputs: [] } }
    if (isEsdArray(f)) return guard
    const iso = isoModule(f)
    if (iso) {
      // Verlust = Pab · (1/η − 1): isolierte 1- bis 3-W-Wandler liegen unter Last zwischen 65 und 90 %, dazu bis 0,1 W im Leerlauf (Richtwerte; F0505S-1WR3: 85 bis 88 %)
      // Zwei Ausgänge (±): Beide Lasten erwärmen den Wandler; gefragt wird nach der, die nicht bekannt ist
      const outs = [...new Set(f.pads.filter(p => p.net && (ISO_OUT.test(roles.get(p.num) || p.pin || '') || iso.dual && ISO_NEG.test(roles.get(p.num) || p.pin || '') && dcOn(p.net, f).length)).map(p => p.net))]
      const ls = outs.map(n => { const i = iOf(n); return i !== undefined ? { typ: i, max: i, who: [] as string[] } : limits.load(n, f) }), o = outs[Math.max(0, ls.findIndex(x => !x))], i = outs.every(n => iOf(n) !== undefined) ? 1 : undefined; floor ||= outs.some(n => currents.get(n)?.least)
      const l = ls.length && ls.every(Boolean) ? { typ: ls.reduce((s, x) => s + x!.typ, 0), max: ls.reduce((s, x) => s + x!.max, 0) } : undefined
      if (!l) return open(o === undefined ? 'Ausgang des Wandlers nicht erkennbar' : noCurrent([o], 'Ausgangsstrom'), `Ausgangsstrom ${f.ref}`, askI('Ausgangsstrom', o), { amp: { kind: 'vi', v: iso.vOut * 0.25, p0: 0.05, what: '80 % Wirkungsgrad, üblich für diese Wandler' } })
      const hi = l.max * iso.vOut * (1 / 0.65 - 1) + 0.1, w = l.typ * iso.vOut * 0.25 + 0.05, over = l.max * iso.vOut > iso.watts * 1.05
      return { w: Math.min(w, hi), how: 'grob', note: `grob geschätzt: isolierter Wandler mit ${fmtA(l.typ)}, höchstens ${fmtA(l.max)} an ${iso.dual ? '±' : ''}${de(iso.vOut)} V${outs.length > 1 ? ' (beide Ausgänge zusammen)' : ''}, üblicher Wirkungsgrad 65 bis 90 %`, ...(ls.some(x => x && 'usual' in x && x.usual) ? { usual: true as const } : {}), amp: { kind: 'vi', v: iso.vOut * 0.25, p0: 0.05, what: '80 % Wirkungsgrad, üblich für diese Wandler' }, basis: { method: 'Pab · (1/η − 1) mit üblichem Wirkungsgrad, dazu Leerlauf', lo: 0, hi, inputs: [{ name: `Ausgangsstrom ${f.ref}`, value: `${fmtA(l.typ)}, höchstens ${fmtA(l.max)}`, trust: i !== undefined ? 'eingabe' : 'geschaetzt', ref: f.ref, source: i !== undefined ? 'Vorgabe für das Netz' : 'Summe der Verbraucher, Richtwerte je Bausteinart', ...(over ? { ask: askI('Ausgangsstrom', o) } : {}) }], ...(over ? { limits: [`Das kann mehr sein als die Nennleistung von ${de(iso.watts)} W.`] } : {}) } }
    }
    if (POWER_PATH.test(text)) {
      const at = (re: RegExp) => netsOfRole(re)[0], inN = at(/^(IN|VIN|VBUS)$/), bat = at(/^(BAT|VBAT)$/), vi = inN ? vOf(inN) : undefined, i = inN ? iOf(inN) : undefined; floor ||= !!inN && !!currents.get(inN)?.least
      if (inN && bat && vi !== undefined && vi > 3.7) {
        const amp: AmpModel = { kind: 'vi', v: vi - 3.7, what: `Uein − Akku = ${de(vi)} − 3,7 V` }
        if (i === undefined) return { ...open(noCurrent([inN], 'Eingangsstrom'), `Eingangsstrom ${f.ref}`, `Welcher Strom fließt in den Lader ${me} (Netz ${netName(inN)})?`, { amp }), basis: { method: 'nicht berechenbar, Angaben fehlen', inputs: [{ name: `Eingangsstrom ${f.ref}`, value: '', trust: 'fehlt', net: board.nets[inN], ask: `Welcher Strom fließt in den Lader ${me} (Netz ${netName(inN)})?` }] } }
        return { w: (vi - 3.7) * i, how: 'berechnet', note: `Lader mit Weg zur Last: (Uein − Akku) · Iein = (${de(vi)} − 3,7) V · ${fmtA(i)} (${given(inN)}), solange geladen wird`, amp, current: i, currentNet: inN, basis: { method: '(Uein − Uakku) · Iein', lo: 0, hi: (vi * (1 + VTOL) - 3) * i, inputs: [inV(inN), { name: `Strom ${netName(inN)}`, value: fmtA(i), trust: 'eingabe', source: 'Vorgabe für das Netz', net: board.nets[inN] }, { name: `Akkuspannung an ${f.ref}`, value: '3,7 V, am Anfang 3 V', trust: 'richtwert', source: 'Li-Ion lädt zwischen 3,0 und 4,2 V', ref: f.ref }], limits: ['Bei voller Batterie und kleiner Last ist es weniger. Wird der Baustein zu heiß, lädt er langsamer.'] } }
      }
    }
    switch (cls) {
      case 'resistor': {
        const R = ohmOf(f), ntc = ntcOhm(f)
        if (ntc) return open(`Heißleiter ${de(ntc / 1000, 1)} kΩ: Strom unbekannt`, `Strom durch ${f.ref}`, askI('Strom'))
        if (R === undefined || R < 0) return open(`Widerstandswert „${f.value}" nicht lesbar`, `Widerstandswert ${f.ref}`, `Welchen Widerstand hat ${f.ref}?`)
        if (R === 0) {
          // 0-Ω-Brücke: Restwiderstand höchstens 50 mΩ (Datenblatt Yageo RC-Reihe, „Jumper ≤ 50 mΩ")
          const s = seriesCurrent(nets, f), amp: AmpModel = { kind: 'i2r', r: JUMPER_R, what: `0-Ω-Brücke, höchstens ${de(JUMPER_R * 1000, 0)} mΩ` }
          const rIn: Input = { name: `Widerstand ${f.ref}`, value: `höchstens ${de(JUMPER_R * 1000, 0)} mΩ`, trust: 'datenblatt', source: 'Yageo RC-Reihe, Jumper', ref: f.ref }
          if (!s) return { w: 0, how: 'typisch', note: '0-Ω-Brücke: ohne Stromvorgabe vernachlässigbar', amp, basis: { method: 'I²R einer 0-Ω-Brücke, Strom nicht vorgegeben', inputs: [rIn, { name: `Strom durch ${f.ref}`, value: '', trust: 'fehlt', ref: f.ref }] } }
          const i = s.i * s.share, w = i * i * JUMPER_R
          return { w, how: 'berechnet', note: `I²R mit ${fmtA(i)} (${given(s.net)}) und höchstens ${de(JUMPER_R * 1000, 0)} mΩ einer 0-Ω-Brücke`, amp, current: i, currentNet: s.net, basis: { method: 'I²R', lo: 0, hi: w, inputs: [rIn, inI(s)] } }
        }
        const amp: AmpModel = { kind: 'i2r', r: R, what: `R = ${de(R, 3)} Ω` }
        if (nets.length !== 2) return open('nicht genau zwei Anschlussnetze', `Strom durch ${f.ref}`, askI('Strom'), { amp })
        const [va, vb] = nets.map(vOf)
        // Kleine Widerstände (Shunt, Brücke) haben auf beiden Seiten dieselbe Spannung; weichen die Angaben ab, stammen sie aus zwei Quellen (Netzteil und Akku). Dort zählt der Strom
        if (va !== undefined && vb !== undefined && (R > 0.5 || va !== vb && nets.some(isGnd))) {
          const u = Math.abs(va - vb), du = VTOL * (Math.abs(va) + Math.abs(vb))
          return {
            w: u * u / R, how: 'berechnet', note: `U²/R: ${de(u)} V über ${de(R, 3)} Ω (${netName(nets[0])} ${de(va)} V, ${netName(nets[1])} ${de(vb)} V; höchste zu erwartende Spannung)`, amp, current: u / R,
            basis: { method: 'U²/R aus den Spannungen beider Anschlüsse', lo: Math.max(0, u - du) ** 2 / R, hi: (u + du) ** 2 / R, inputs: nets.map(inV), limits: [VTOL_TEXT] }
          }
        }
        const c = chainOf(f, nets)
        if (c && (c.vf.length || c.sure)) return {
          w: c.i * c.i * R, how: 'berechnet', note: `I²R mit ${c.vf.length ? 'dem LED-Strom ' : ''}${fmtA(c.i)} (${c.how})`, amp, current: c.i,
          basis: { method: 'I²R, Strom aus der Reihenschaltung zwischen zwei bekannten Spannungen', lo: c.sure ? c.lo ** 2 * R : 0, hi: c.hi ** 2 * R, inputs: c.inputs, limits: [VTOL_TEXT] }
        }
        // Netzstrom nur, wenn er wirklich durch den Widerstand muss: einziger Weg, oder Shunt mit glaubhaftem Spannungsabfall
        const s = seriesCurrent(nets, f), uMax = Math.max(...nets.map(n => Math.abs(vOf(n) ?? 0)))
        if (s) {
          const i = s.i * s.share, u = i * R
          // Auch auf dem einzigen Weg gilt U = I·R: mehr Spannung, als die Platine kennt (ohne bekannte Spannung 50 V), fällt dort nicht ab
          if (s.forced ? u <= (uMax || uBoard || 50) : R <= 0.5 && u <= Math.max(0.5, 0.1 * uMax)) return {
            w: i * i * R, how: 'berechnet', note: `I²R mit ${fmtA(i)} (${given(s.net)})${s.forced ? '' : ' (ganzer Netzstrom angenommen)'}${s.share < 1 ? ', aufgeteilt auf parallele Widerstände' : ''}`, amp, current: i, currentNet: s.net,
            basis: { method: s.forced ? 'I²R, der Netzstrom fließt vollständig durch den Widerstand' : 'I²R mit dem ganzen Netzstrom', lo: s.forced ? i * i * R : 0, hi: i * i * R, inputs: [inI(s, !s.forced)] }
          }
        }
        // Sonst eine sichere Obergrenze: mehr als die höchste bekannte Spannung kann nicht am Widerstand liegen
        const top = uMax || uBoard, hi = top > 0 ? (top * (1 + VTOL)) ** 2 / R : undefined
        if (hi !== undefined && hi <= SMALL) return {
          w: 0, how: 'berechnet', note: `vernachlässigbar, höchstens ${fmtW(hi)} = U²/R mit ${de(top)} V, der ${uMax ? 'Spannung an einem Ende' : 'höchsten bekannten Spannung der Platine'}`, amp,
          basis: { method: 'Obergrenze U²/R mit der höchsten möglichen Spannung', lo: 0, hi, inputs: [{ name: `Spannung an ${f.ref}`, value: `höchstens ${de(top)} V`, trust: 'gerechnet', ref: f.ref }] }
        }
        const why = s && !s.forced ? `Vorgabe ${fmtA(s.i)} für ${netName(s.net)} gilt für das ganze Netz, nicht für diesen Widerstand (das wären ${de(s.i * R, 1)} V an ${de(R, 3)} Ω)` : s ? `Vorgabe ${fmtA(s.i)} für ${netName(s.net)} passt nicht zu ${de(R, 3)} Ω: das wären ${de(s.i * R, 1)} V` : va === undefined || vb === undefined ? noCurrent(nets) : 'Spannung an beiden Enden gleich – Strom unbekannt'
        return open(why, `Strom durch ${f.ref}`, `${askI('Strom')} Leitet er nur Signale, trage 0 W ein.`, { amp, hi, ...(s?.forced ? { clash: true as const } : {}) })
      }
      case 'led': {
        if (d?.ledAmps && addressable(f)) {
          // Eingebauter Treiber: höchstens alle Farben voll an. Ohne bekannte Spannung zählt die höchste, für die die LED gebaut ist
          const u = partRails(board, f, volts).max || d.vccMax || 5.5, hi = u * d.ledAmps.a; return { w: 0.6 * hi, how: 'berechnet', note: `höchstens ${de(u)} V · ${fmtA(d.ledAmps.a)} mit allen Farben voll an, üblich gut die Hälfte`, basis: { method: 'Versorgungsspannung mal Höchststrom aller Farben', lo: 0, hi, inputs: [{ name: `Höchststrom ${f.ref}`, value: fmtA(d.ledAmps.a), trust: 'datenblatt', source: d.ledAmps.from, ref: f.ref }], limits: ['Abgestrahltes Licht ist als Wärme mitgezählt; der wahre Wert liegt etwas tiefer.'] } }
        }
        if (d?.vf === undefined && d?.pTyp !== undefined) return typ()!
        const v = ledVf(f, r), amp: AmpModel = { kind: 'vi', v: v.nom, what: `Uf = ${de(v.nom)} V${v.trust !== 'geschaetzt' ? '' : ` (${v.why})`}` }
        const est = v.trust !== 'geschaetzt' ? '' : `; Uf ${v.why}`
        const c = nets.length === 2 ? chainOf(f, nets) : undefined, light = 'Abgestrahltes Licht ist als Wärme mitgezählt; der wahre Wert liegt etwas tiefer.'
        if (c) return {
          w: v.nom * c.i, how: 'berechnet', note: `Uf · I = ${de(v.nom)} V · ${fmtA(c.i)} (${c.how})${est}`, amp, current: c.i,
          basis: { method: 'Uf · I, Strom aus der Reihenschaltung mit dem Vorwiderstand', lo: c.sure ? v.lo * c.lo : 0, hi: v.hi * c.hi, inputs: c.inputs, limits: [VTOL_TEXT, light] }
        }
        const s = seriesCurrent(nets, f)
        if (s) {
          const i = s.i * s.share, bad = tooMuch(s, d?.ifMax, 'dem Höchststrom')
          if (bad) return open(bad, `Strom durch ${f.ref}`, askI('LED-Strom'), { amp })
          return { w: v.nom * i, how: 'berechnet', note: `Uf · I = ${de(v.nom)} V · ${fmtA(i)} (${given(s.net)})${est}`, amp, current: i, currentNet: s.net, basis: { method: 'Uf · I', lo: s.forced ? v.lo * i : 0, hi: v.hi * i, inputs: [vfIn(f, v), inI(s, !s.forced)], limits: [light] } }
        }
        return open(noCurrent(nets, 'LED-Strom'), `Strom durch ${f.ref}`, askI('LED-Strom'), { amp, inputs: [vfIn(f, v)] })
      }
      case 'diode': {
        if (PROTECTION.test(text)) return guard
        if (ZENER.test(text)) return open('Z-Diode: Verlust Uz · I – Strom unbekannt, Leistung eintragen', `Strom durch ${f.ref}`, askI('Strom'))
        const v = diodeInfo(f, r), amp: AmpModel = { kind: 'vi', v: v.nom, what: `Uf = ${de(v.nom)} V${v.trust !== 'geschaetzt' ? '' : ' (geschätzt)'}` }
        const est = v.trust !== 'geschaetzt' ? '' : '; Uf geschätzt'
        const cv = convs.find(x => x.diode === f)
        if (cv) {
          const o = operating(cv)
          if (o.io === undefined || o.duty === undefined) return byNet(open(`${cv.kind === 'buck' ? 'Freilaufdiode' : 'Ausgangsdiode'} von ${cv.f.ref}: ${o.why}`, `Ausgangsstrom ${cv.f.ref}`, o.ask, { amp }), o.net)
          const share = cv.kind === 'buck' ? 1 - o.duty : 1, vf = v.at(o.il!), ur = vOf(cv.kind === 'buck' ? cv.inNet : cv.outNet) ?? 0, ir = hotLeak(text, ur), pr = ir ? ur * ir.typ * (1 - share) : 0, wf = vf * o.io * share, w = wf + pr
          return {
            w, how: 'berechnet', note: `Uf · I = ${de(vf)} V · ${fmtA(o.io)}${cv.kind === 'buck' ? ` · ${de(share)} (leitet nur, solange ${cv.f.ref} ausgeschaltet ist)` : ''}${pr ? ` + Sperrstrom heiß ${de(ir!.typ * 1000)} mA · ${de(ur)} V · ${de(1 - share)}` : ''}${est}`, amp: { kind: 'vi', v: vf * share, what: `Uf · Leitanteil = ${de(vf)} V · ${de(share)}, Strom am Ausgang` }, current: o.io, currentNet: cv.outNet,
            basis: { method: cv.kind === 'buck' ? 'Uf · Iaus · (1 − D), D = (Uaus + Uf)/(Uein + Uf)' : 'Uf · Iaus', lo: v.lo / v.nom * wf, hi: v.hi / vf * wf + (ir ? ur * ir.max * (1 - share) : 0), inputs: [vfIn(f, v), ...o.inputs], limits: [ir ? `Sperrstrom bei 125 °C: ${ir.src}. Sperrverzugsverluste sind nicht enthalten.` : 'Sperrverzugsverluste und Sperrstrom sind nicht enthalten.'] }
          }
        }
        // Brückengleichrichter: immer zwei Dioden im Strompfad
        const bridge = nets.length === 4 || BRIDGE.test(text)
        if (!bridge && nets.length === 2) {
          const { k, a } = diodeNets(f), vk = k ? vOf(k) : undefined, vaa = a ? vOf(a) : undefined
          if (vk !== undefined && vaa !== undefined && vk >= vaa && !(vk === 0 && vaa === 0)) return { w: 0, how: 'berechnet', note: `sperrt: Kathode (${netName(k)}) ${de(vk)} V, Anode (${netName(a)}) ${de(vaa)} V`, amp, basis: { method: 'Diode in Sperrrichtung', lo: 0, inputs: [inV(k), inV(a)], limits: ['Gilt im Dauerbetrieb; beim Abschalten einer Spule leitet sie kurz.'] } }
          if (vk !== undefined && vk > 0 && vaa === undefined && dcOn(a, f).some(g => /^(Q|T)$/.test(prefix(g)))) {
            const s = seriesCurrent([a], f)
            return { w: 0, how: 'typisch', note: `Freilaufdiode an ${netName(a)}: leitet nur beim Abschalten der Last, im Dauerbetrieb 0 W`, amp, basis: { method: 'Freilaufdiode ohne PWM', lo: 0, ...(s && !s.least ? { hi: v.hi * s.i } : {}), inputs: [{ name: `Betriebsart der Last an ${netName(a)}`, value: 'Dauerbetrieb ohne PWM', trust: 'geschaetzt', ref: f.ref, ask: `Wird die Last an ${netName(a)} mit PWM geschaltet? Dann leitet ${me} in jeder Pause: Leistung = Uf · Laststrom · (1 − Tastgrad).` }] } }
          }
          // High-Side mit PWM: Anode an Masse, Kathode am geschalteten Plus – leitet nur in der Pause. Den Tastgrad kennt die Platine nicht: 50 % angenommen
          if (a && isGnd(a) && vk === undefined && dcOn(k, f).some(g => /^(Q|T)$/.test(prefix(g)))) {
            const s = seriesCurrent([k], f)
            if (s) { const vf = v.at(s.i); return { w: vf * s.i / 2, how: 'berechnet', note: `Freilaufdiode an ${netName(k)}: Uf · I · 0,5 = ${de(vf)} V · ${fmtA(s.i)} · 0,5 (Tastgrad 50 % angenommen, induktive Last)${est}`, amp, current: s.i, currentNet: k, basis: { method: 'Uf · I · (1 − Tastgrad)', lo: 0, hi: v.hi * s.i, inputs: [vfIn(f, v), inI(s, !s.forced), { name: `Tastgrad an ${netName(k)}`, value: '50 %', trust: 'geschaetzt', ref: f.ref, ask: `Mit welchem kleinsten Tastgrad wird die Last an ${netName(k)} geschaltet, und ist sie induktiv? Ohne Spule und ohne PWM bleibt ${me} kalt.` }] } } }
          }
          const c = chainOf(f, nets)
          if (c) { const vf = v.at(c.i); return { w: vf * c.i, how: 'berechnet', note: `Uf · I = ${de(vf)} V · ${fmtA(c.i)} (${c.how})${est}`, amp, current: c.i, basis: { method: 'Uf · I, Strom aus der Reihenschaltung', lo: c.sure ? v.lo * c.lo : 0, hi: v.hi * c.hi, inputs: c.inputs, limits: [VTOL_TEXT] } } }
        }
        // Gleichrichter an einer Schiene mit bekanntem Strom: Alle gleichen Dioden, die mit derselben Seite daran hängen, teilen ihn sich
        for (const side of [/^(K|C|CATHODE|KATHODE)\d?$/, /^(A|ANODE)\d?$/]) {
          const at = (g: Footprint) => [...new Set(g.pads.filter(p => p.net && side.test(padRoles(board, g).get(p.num) ?? '')).map(p => p.net))], n = at(f); if (n.length !== 1 || !iOf(n[0]) || !((vOf(n[0]) ?? 0) * (side.test('K') ? 1 : -1) > 0) || nets.some(x => x !== n[0] && (isGnd(x) || vOf(x) !== undefined))) continue
          const l = (onNet.get(n[0]) ?? []).filter(g => part(g)?.cls === 'diode' && at(g).length === 1 && at(g)[0] === n[0] && smallDiode(g) >= iOf(n[0])! / 10); if (l.length < 2 || !l.includes(f) || l.some(g => g.value !== f.value)) continue
          const i = iOf(n[0])! / l.length, vf = v.at(i)
          return { w: vf * i, how: 'berechnet', note: `Gleichrichter an ${netName(n[0])}: Uf · I = ${de(vf)} V · ${fmtA(i)}, der Schienenstrom geteilt durch ${l.length} gleiche Dioden${est}`, amp, current: i, basis: { method: 'Uf · I mit dem Anteil am Schienenstrom', lo: 0.7 * v.lo / v.nom * vf * i, hi: 1.3 * v.hi / v.nom * vf * i, inputs: [vfIn(f, v), inI({ i: iOf(n[0])!, net: n[0], forced: true, share: 1 })], limits: ['Aufteilung auf gleiche Dioden angenommen, mit ±30 % Unterschied. Sperrverzugsverluste sind nicht enthalten.'] } }
        }
        const s = seriesCurrent(nets, f)
        if (s) {
          const small = smallDiode(f), bad = tooMuch(s, d?.ifMax ?? (small < 100 ? small : undefined), 'dem Höchststrom')
          if (bad) return open(bad, `Strom durch ${f.ref}`, askI('Strom'), { amp })
          const n = bridge ? 2 : 1, i = s.i * s.share, vf = v.at(i), w = n * vf * i
          return {
            w, how: 'berechnet', note: `${bridge ? '2 · ' : ''}Uf · I = ${bridge ? '2 · ' : ''}${de(vf)} V · ${fmtA(i)} (${given(s.net)}${s.forced ? '' : ', ganzer Netzstrom'})${bridge ? ', immer zwei Dioden im Strompfad' : ''}${est}`, amp: n === 1 ? amp : { kind: 'vi', v: n * v.nom, what: `2 · Uf = ${de(n * v.nom)} V` }, current: i, currentNet: s.net,
            basis: { method: bridge ? '2 · Uf · I (Brückengleichrichter)' : 'Uf · I', lo: s.forced ? n * v.lo * i : 0, hi: n * v.hi * i, inputs: [vfIn(f, v), inI(s, !s.forced)], ...(i > (d?.ifMax ?? Infinity) ? { limits: [`Strom über dem Höchststrom ${fmtA(d!.ifMax!)} der Diode.`] } : {}) }
          }
        }
        return open(noCurrent(nets), `Strom durch ${f.ref}`, askI('Strom'), { amp, inputs: [vfIn(f, v)] })
      }
      case 'mosfet': {
        const dsNets = netsOfRole(/^(D|S)$/), path = dsNets.length ? dsNets : nets.filter(n => !netsOfRole(/^G$/).includes(n))
        const u = regulated(f, path, me); if (u) return u
        if (!d?.rdsOn) return open('Rds(on) unbekannt – in der Bauteilkarte eintragen oder Leistung eintragen', `Rds(on) ${f.ref}`, `Welchen Rds(on) nennt das Datenblatt von ${me} bei der vorhandenen Gate-Spannung?`)
        const k = rdsHot(d.vdsMax, TJ_HOT), r25 = d.rdsOn / 1000, rHot = r25 * k, duty = ld.duty ?? 1
        const amp: AmpModel = { kind: 'i2r', r: rHot * duty, what: `Rds(on) ${de(d.rdsOn, 1)} mΩ × ${de(k, 1)}` }
        const rIn: Input = { name: `Rds(on) ${f.ref}`, value: `${de(d.rdsOn, 1)} mΩ bei 25 °C${d.vgsDrive ? ` und UGS ${de(d.vgsDrive)} V` : ''}, × ${de(k, 1)} bei ${TJ_HOT} °C`, trust: lib[r.key]?.rdsOn !== undefined ? 'eingabe' : seedOrigin(d, 'rdsOn').trust, source: seedOrigin(d, 'rdsOn').source + '; Temperaturgang aus Datenblättern vergleichbarer Typen', ref: f.ref }
        const s = seriesCurrent(path, f)
        const bad = s && tooMuch(s, d.idMax, 'Id,max')
        if (!s || bad) return open(bad ?? noCurrent(path, 'Drainstrom'), `Drainstrom ${f.ref}`, askI('Drainstrom', path.find(n => !isGnd(n))), { amp, inputs: [rIn] })
        const i = s.i * s.share, cond = fetConduction(i, rHot, duty), inputs: Input[] = [rIn, inI(s, !s.forced)], low = !!(d as { below?: true }).below, limits: string[] = low ? ['Die Gate-Spannung der Schaltung ist nicht bekannt oder liegt unter der kleinsten, für die das Datenblatt den Widerstand nennt: Der wahre Verlust kann viel höher sein.'] : []
        // Mehr als die ganze Spannung mal dem Strom kann er nie umsetzen. Ist auch das wenig, genügt es als Obergrenze
        const most = low ? (Math.max(0, ...path.map(n => Math.abs(vOf(n) ?? 0))) || uBoard || Infinity) * i : 0, weak = low && most > 0.1
        if (weak) inputs[0] = { ...rIn, trust: 'fehlt', ask: `Welchen Rds(on) nennt das Datenblatt von ${me} bei der vorhandenen Gate-Spannung?` }
        if (ld.duty !== undefined) inputs.push({ name: `Einschaltanteil ${f.ref}`, value: `${de(ld.duty * 100, 0)} %`, trust: 'eingabe', ref: f.ref })
        if (useOf(f).inrush) limits.push('Dauerbetrieb. Beim Einschalten lädt der Transistor die Kondensatoren dahinter im Linearbetrieb: gegen den sicheren Arbeitsbereich (SOA) im Datenblatt prüfen.')
        if (s.share < 1) limits.push(`Der Strom teilt sich gleichmäßig auf ${Math.round(1 / s.share)} parallele Transistoren auf.`)
        let sw = 0, swNote = ''
        if (ld.fsw) {
          const gate = ld.qgd && ld.rg && ld.vdrive && ld.vpl ? gateTimes(ld.qgd * 1e-9, ld.rg, ld.vdrive, ld.vpl) : undefined
          const t = ld.tr !== undefined && ld.tf !== undefined ? { tr: ld.tr * 1e-9, tf: ld.tf * 1e-9 } : gate
          const vd = ld.vds ?? Math.max(0, ...path.map(n => Math.abs(vOf(n) ?? 0))), u = vd || uBoard
          inputs.push({ name: `Schaltfrequenz ${f.ref}`, value: `${de(ld.fsw, 1)} kHz`, trust: auto ? 'gerechnet' : 'eingabe', ...(auto ? { source: auto.src } : {}), ref: f.ref })
          if (t && u) {
            sw = fetSwitching(u, i, t.tr, t.tf, ld.fsw * 1000, (ld.coss ?? 0) * 1e-12)
            inputs.push({ name: `Schaltzeiten ${f.ref}`, value: `${de(t.tr * 1e9, 0)} / ${de(t.tf * 1e9, 0)} ns`, trust: gate === t ? 'gerechnet' : 'eingabe', source: gate === t ? auto ? d.swing ? `Ladung beim Umschalten (Qgd${d.swing.whole ? ' und die Hälfte von Qgs' : ''}: ${d.swing.from}) durch den Strom über die Gate-Widerstände` : 'Gate-Ladung aus dem Katalogtext, davon 35 % beim Umschalten (Richtwert), durch den Strom über die Gate-Widerstände' : 'Schaltladung (Qsw oder Qgd) durch Gate-Strom' : undefined, ref: f.ref },
              { name: `Sperrspannung ${f.ref}`, value: `${de(u)} V`, trust: ld.vds !== undefined ? 'eingabe' : vd ? 'gerechnet' : 'geschaetzt', ref: f.ref, ...(ld.vds === undefined && !vd ? { source: 'höchste bekannte Spannung der Platine' } : {}) })
            swNote = `; Schalten ½ · ${de(u)} V · ${fmtA(i)} · ${de((t.tr + t.tf) * 1e9, 0)} ns · ${de(ld.fsw, 1)} kHz = ${fmtW(sw)}`
            limits.push('Hartes Schalten angenommen. Sperrverzug der Gegendiode und Gate-Verluste im Treiber sind nicht enthalten.' + (gate === t ? ' Mit Qgd statt Qsw ist die Schaltzeit zu kurz (es fehlt der Anteil zwischen Schwelle und Plateau).' : ''))
          } else {
            swNote = '; ohne Schaltverluste (Schaltzeiten fehlen)'
            limits.push('Der Transistor wird geschaltet, die Schaltverluste fehlen aber: Der Wert ist nur der Durchlassverlust, der wahre Verlust liegt höher als der angezeigte Bereich.')
            inputs.push({ name: `Schaltzeiten ${f.ref}`, value: '', trust: 'fehlt', ref: f.ref, ask: `Wie schnell schaltet ${me}? Anstiegs- und Abfallzeit laut Datenblatt oder Gate-Drain-Ladung, Gate-Widerstand und Treiberspannung.` })
          }
        } else if (still(f)) limits.push('Dauernd eingeschaltet gerechnet: Am Gate hängt kein Anschluss, der schnell schalten könnte.')
        else {
          swNote = '; ohne Schaltverluste bei PWM'
          inputs.push({ name: `Schaltfrequenz ${f.ref}`, value: 'dauernd ein', trust: 'geschaetzt', ref: f.ref, ask: `Wird ${me} mit PWM geschaltet? Dann fehlen die Schaltverluste: Frequenz und Schaltzeiten angeben.` })
          limits.push('Schaltverluste sind nicht enthalten; der Bereich gilt nur für dauernd eingeschalteten Betrieb.')
        }
        return {
          w: cond + sw, how: 'berechnet', ...(weak ? { vague: 'klein' as const } : {}), note: `${low ? 'mindestens ' : ''}I² · Rds(on): ${fmtA(i)} (${given(s.net)}) · ${de(d.rdsOn, 1)} mΩ × ${de(k, 1)} (heiß)${duty < 1 ? ` · ${de(duty)}` : ''}${sw ? ` = ${fmtW(cond)}` : ''}${swNote}`, amp: sw ? { ...amp, v: sw / i } : amp, current: i, currentNet: s.net,
          // unten: typischer statt höchster Rds(on) (AO3400A 18 statt 26,5 mΩ) bei 25 °C; oben: Sperrschicht 150 °C
          basis: { method: sw ? 'Durchlassverlust I² · Rds(on) · D plus Schaltverlust ½ · U · I · (tr + tf) · f' : 'Durchlassverlust I² · Rds(on), heiß', lo: s.forced ? 0.7 * fetConduction(i, r25, duty) + 0.5 * sw : 0, hi: Math.max(fetConduction(i, r25 * rdsHot(d.vdsMax, 150), duty) + 2 * sw, Number.isFinite(most) ? most : 0), inputs, limits }
        }
      }
      case 'ldo': {
        const rn = regOf(f), inN = rn.inp !== undefined ? [rn.inp] : netsOfRole(/^(IN|VIN|VI|INPUT|VCC|VDD)$/), outN = rn.out !== undefined ? [rn.out] : netsOfRole(/^(OUT|VOUT|VO|OUTPUT|BAT|VBAT)$/)
        let vOut = (outN.length ? vOf(outN[0]) : undefined) ?? d?.vout ?? regulatorOut(f.value) ?? regulatorOut(f.props.LibRef ?? '') ?? rn.v
        const rails = partRails(board, f, volts)
        const vIn = (inN.length ? vOf(inN[0]) : undefined) ?? (vOut !== undefined && vOut < 0 ? rails.min : rails.max)
        const batt = nets.filter(n => /^Akku/.test(volts.get(n)?.how ?? '')), oNets = outN.length ? outN : vOut === undefined ? batt : nets.filter(n => vOf(n) === vOut)
        // Linearlader: der Akku liegt beim Laden unter der Ladeschlussspannung, am Anfang um 3 V – dann ist der Verlust am größten
        const charger = CHARGER.test(text) || oNets.some(n => batt.includes(n)), vOutLo = charger ? 3 : vOut, vOutHi = charger ? 4.2 : vOut
        if (charger) vOut = 3.7
        if (vIn === undefined || vOut === undefined || Math.abs(vIn) <= Math.abs(vOut) || vIn * vOut < 0) {
          // Nur eine Spannung aus dem Netz selbst zählt als bekannt; gleiche Werte an Ein- und Ausgang widersprechen dem Regler
          const vi = inN.length ? vOf(inN[0]) : undefined, vo = oNets.length ? vOf(oNets[0]) : undefined, same = vi !== undefined && vo !== undefined, need = [...(vi === undefined || same ? inN : []), ...(vo === undefined || same ? oNets : [])]
          return typ() ?? open(same ? `Ein- und Ausgang liegen laut den bekannten Spannungen auf ${de(vi)} und ${de(vo)} V, damit kann er nicht regeln` : `Spannung am ${vi === undefined ? vo === undefined ? 'Ein- und Ausgang' : 'Eingang' : 'Ausgang'} nicht bekannt`, `Spannungen ${f.ref}`, `Welche Spannung liegt an ${need.map(netName).join(' und ') || `Ein- und Ausgang`} von ${me}?`, need.length ? { nets: need.map(n => board.nets[n]) } : {})
        }
        const u = Math.abs(vIn) - Math.abs(vOut), table = iqOf(`${f.value} ${d?.mpn ?? ''}`), row = iqRow(table, d?.iqMa, seriesCurrent(oNets, f)?.i), iqTyp = ld.iq ?? row?.typ ?? 0, iqHi = ld.iq ?? row?.max ?? IQ_UNKNOWN, p0 = Math.abs(vIn) * iqTyp / 1000
        const amp: AmpModel = { kind: 'vi', v: u, what: `Uein − Uaus = ${de(vIn)} − ${de(vOut)} V${p0 ? `, dazu Ruhestrom ${de(iqTyp, 3)} mA` : ''}`, ...(p0 ? { p0 } : {}) }
        const inputs: Input[] = [
          ...(inN.length ? [inV(inN[0])] : [{ name: `Eingangsspannung ${f.ref}`, value: `${de(vIn)} V`, trust: 'gerechnet' as const, source: 'höchste bekannte Spannung an den Anschlüssen', ref: f.ref }]),
          charger ? { name: `Akkuspannung an ${f.ref}`, value: '3,7 V beim Laden', trust: 'richtwert' as const, source: 'Li-Ion lädt zwischen 3,0 und 4,2 V', ref: f.ref } : oNets.length && vOf(oNets[0]) !== undefined ? inV(oNets[0]) : { name: `Ausgangsspannung ${f.ref}`, value: `${de(vOut)} V`, trust: 'gerechnet' as const, source: 'aus der Typenbezeichnung', ref: f.ref },
          ld.iq !== undefined ? { name: `Ruhestrom ${f.ref}`, value: `${de(iqTyp, 3)} mA`, trust: 'eingabe' as const, ref: f.ref } : row ? { name: `Ruhestrom ${f.ref}`, value: `${de(row.typ, 3)} mA, höchstens ${de(row.max, 3)} mA${row.open ? ' unter Last angesetzt' : ''}`, trust: 'datenblatt' as const, source: row.src, ref: f.ref }
            : { name: `Ruhestrom ${f.ref}`, value: '', trust: 'fehlt' as const, source: `Obergrenze ${IQ_UNKNOWN} mA (AMS1117) im Bereich enthalten`, ref: f.ref, ask: `Welchen Ruhestrom (Quiescent bzw. Ground pin current) nennt das Datenblatt von ${me}?` }]
        const limits = [VTOL_TEXT]
        if (d?.dropout !== undefined && u < d.dropout) limits.push(`Uein − Uaus = ${de(u)} V liegt unter dem nötigen Spannungsabfall ${de(d.dropout)} V: Der Regler hält die Ausgangsspannung bei vollem Strom nicht.`)
        const s = seriesCurrent(oNets, f)
        if (!s) return open(`${noCurrent(oNets, 'Ausgangsstrom').replace(/\.$/, '')}. Überschlag: (${de(vIn)} − ${de(vOut)}) V · Iaus, je 100 mA ${fmtW(u * 0.1)}`, `Ausgangsstrom ${f.ref}`, askI('Ausgangsstrom', oNets[0]), { amp, inputs })
        if (d?.ioutMax !== undefined && s.i > d.ioutMax) return open(`Vorgabe ${fmtA(s.i)} für ${netName(s.net)} liegt über dem Höchststrom ${fmtA(d.ioutMax)} des Reglers: so viel kann er nicht liefern`, `Ausgangsstrom ${f.ref}`, askI('Ausgangsstrom', s.net), { amp, inputs, clash: true as const })
        const vi = Math.abs(vIn), dv = VTOL * vi
        return {
          w: u * s.i + p0, how: 'berechnet', note: `(Uein − Uaus) · Iaus = (${de(vIn)} − ${de(vOut)}) V · ${fmtA(s.i)} (${given(s.net)})${p0 ? ` + Ruhestrom ${de(vi)} V · ${de(iqTyp, 3)} mA` : row || ld.iq !== undefined ? '' : '; Ruhestrom unbekannt'}`, amp, current: s.i, currentNet: s.net,
          basis: { method: '(Uein − Uaus) · Iaus + Uein · Iq', lo: Math.max(0, vi - dv - Math.abs(vOutHi!)) * s.i, hi: Math.max(0, vi + dv - Math.abs(vOutLo!)) * s.i + (vi + dv) * iqHi / 1000, inputs: [inI(s), ...inputs], limits }
        }
      }
      case 'switcher': case 'psu': {
        const cv = convOf(f), row = dcdcOf(`${f.value} ${d?.mpn ?? ''}`)
        const rn = regOf(f), outN = cv ? [cv.outNet] : rn.out !== undefined ? [rn.out] : netsOfRole(/^(OUT|VOUT|VO|OUTPUT|\+?V\+?|\+VO)$/)
        const vOut = Math.abs((outN.length ? vOf(outN[0]) : undefined) ?? d?.vout ?? regulatorOut(f.value) ?? regulatorOut(f.props.LibRef ?? '') ?? rn.v ?? 0)
        if (!vOut) return typ() ?? open('Ausgangsspannung unbekannt', `Ausgangsspannung ${f.ref}`, `Welche Ausgangsspannung hat ${me}?`)
        // Ausgangsnetz: Pin OUT, sonst ein Anschlussnetz mit der Ausgangsspannung, sonst (Abwärtswandler hinter der Spule)
        // das einzige Netz der Platine mit dieser Spannung und einer Stromvorgabe
        let oNets = outN.length ? outN : nets.filter(n => vOf(n) === vOut)
        if (!oNets.some(n => iOf(n))) {
          const cand: number[] = []
          board.nets.forEach((_, n) => { if (n && vOf(n) === vOut && iOf(n)) cand.push(n) })
          if (cand.length === 1) oNets = cand
        }
        const s = seriesCurrent(oNets, f), vIn = cv ? vOf(cv.inNet) : undefined
        const tab = row && etaAt(row, vOut), own = ld.efficiency
        const eta = own ?? tab ?? d?.efficiency
        const at = `${vIn !== undefined ? `${de(vIn)} V → ` : ''}${de(vOut)} V${s ? ` und ${fmtA(s.i)}` : ''}`, ask = `Welchen Wirkungsgrad zeigt das Diagramm im Datenblatt von ${me} bei ${at}?`
        if (!eta || eta <= 0 || eta >= 1) {
          // Kein erfundener Wirkungsgrad: nur die Spanne üblicher Wandler (75 … 95 %) als Bereich
          const p = s ? vOut * s.i : undefined
          return typ() ?? open('Wirkungsgrad unbekannt – aus dem Datenblatt eintragen oder die Leistung eintragen', `Wirkungsgrad ${f.ref}`, ask, { inputs: s ? [inI(s)] : [], ...(p ? { lo: p * (1 / 0.95 - 1), hi: p * (1 / 0.75 - 1) } : {}) })
        }
        const mine = own !== undefined
        const w0 = tab && row?.span, inSpan = !!w0 && !!s && vIn !== undefined && vIn >= w0.v[0] && vIn <= w0.v[1] && s.i >= w0.i[0] && s.i <= w0.i[1]
        // Ablesegenauigkeit eines eigenen Werts ± 2 Punkte; Datenblattwert in einem anderen Betriebspunkt ± 5; Richtwert ohne Betriebspunkt + 5/− 10
        const [e1, e2] = mine ? [eta - 0.02, eta + 0.02] : inSpan ? [eta - 0.03, eta + 0.05] : tab ? [eta - 0.05, eta + 0.05] : [eta - 0.1, eta + 0.05], loss = (e: number) => 1 / Math.min(0.99, e) - 1
        const inputs: Input[] = [mine ? { name: `Wirkungsgrad ${f.ref}`, value: `${de(eta * 100, 0)} %`, trust: 'eingabe', ref: f.ref } : tab ? { name: `Wirkungsgrad ${f.ref}`, value: `${de(eta * 100, 0)} % bei ${row!.at}`, trust: 'datenblatt', source: row!.src, ref: f.ref, ...(inSpan ? {} : { ask }) }
          : { name: `Wirkungsgrad ${f.ref}`, value: `${de(eta * 100, 0)} %`, trust: 'richtwert', source: 'eingebaute Bauteildaten, ohne Betriebspunkt', ref: f.ref, ask }]
        const supply = { vOut, eta }
        const amp: AmpModel = { kind: 'vi', v: vOut * loss(eta), what: `Uaus · (1/η − 1) = ${de(vOut)} V · (1/${de(eta)} − 1)` }
        if (!s) { const t = typ(); return t ? { ...t, amp, supply } : byNet(open(noCurrent(oNets.length ? oNets : nets, 'Ausgangsstrom'), `Ausgangsstrom ${f.ref}`, cv ? `Welcher Strom fließt aus ${f.ref} (Netz ${netName(cv.outNet)})?` : askI('Ausgangsstrom', oNets[0]), { amp, supply, inputs: inputs.map(({ ask: _ask, ...i }) => i) }), cv && board.nets[cv.outNet]) }
        if (d?.ioutMax !== undefined && s.i > d.ioutMax) return open(`Vorgabe ${fmtA(s.i)} für ${netName(s.net)} liegt über dem Höchststrom ${fmtA(d.ioutMax)} des Wandlers: so viel kann er nicht liefern`, `Ausgangsstrom ${f.ref}`, askI('Ausgangsstrom', s.net), { amp, supply, inputs, clash: true as const })
        const pOut = vOut * s.i, all = pOut * loss(eta), trust = mine ? 'η eigener Wert' : tab ? 'η laut Datenblatt' : 'η laut Bauteildatenbank, Richtwert'
        inputs.push(inI(s))
        const limits = ['Der Wirkungsgrad hängt von Eingangsspannung und Last ab; bei kleiner Last ist er schlechter.']
        // Der Wirkungsgrad zählt auch Diode und Spule: was dort als Wärme steht, gehört nicht noch einmal in den Baustein
        let ext = 0, lo = pOut * loss(e2)
        const split: string[] = []
        if (cv) {
          const o = operating(cv), v = cv.diode && diodeInfo(cv.diode, part(cv.diode)), dcr = lossOf(cv.coil).dcr
          if (v && o.duty !== undefined) { const p = v.at(o.il!) * s.i * (cv.kind === 'buck' ? 1 - o.duty : 1); ext += p; split.push(`${cv.diode!.ref} ${fmtW(p)}`) }
          else if (cv.diode) limits.push(`Der Verlust der Diode ${cv.diode.ref} steckt mit im Wert, weil ${o.why || 'die Eingangsspannung fehlt'}.`)
          if (dcr && o.il !== undefined) { const p = coilLoss(o.il, dcr / 1000); ext += p; split.push(`${cv.coil.ref} ${fmtW(p)}`) }
          else { limits.push(`Der Verlust der Spule ${cv.coil.ref} steckt mit im Wert, weil ihr Gleichstromwiderstand fehlt.`); inputs.push(dcrAsk(cv.coil)) }
          lo = cv.kind === 'buck' && row?.vsat && vIn ? Math.min(lo, 0.8 * buckSwitchLoss(vIn, vOut, s.i, row.vsat, row.iq ?? 0)) : dcr ? Math.max(0, lo - ext) : 0.5 * Math.max(0, lo - ext)
        }
        // Verlust des Bausteins allein aus dem Datenblatt: genauer als der ganze Wirkungsgrad, in dem die Spule steckt
        const alone = !mine && row && vIn ? icLoss(row, vIn, vOut, s.i) : undefined
        if (alone !== undefined) return {
          w: alone, how: 'berechnet', note: `Baustein allein laut Datenblatt ${de(alone / s.i, 3)} W je Ampere bei ${de(vIn!)} V Eingang · ${fmtA(s.i)} (${given(s.net)}); Spule und Kondensatoren getrennt`,
          amp: { kind: 'vi', v: alone / s.i, what: 'Verlust des Bausteins allein laut Datenblatt' }, current: s.i, currentNet: s.net, supply,
          basis: { method: 'Verlust des Bausteins aus der Strom-Temperatur-Kurve', lo: 0.8 * alone, hi: Math.max(1.2 * alone, all), inputs: inputs.filter(x => !/^DCR|Gleichstromwiderstand/.test(x.name)), limits: ['Gemessen vom Hersteller im Dauerbetrieb bei 2 A; bei kleinerem Strom liegt der Verlust eher darunter.'] }
        }
        const w = Math.max(lo, all - ext)
        return {
          w, how: 'berechnet', note: `Paus · (1/η − 1) = ${de(vOut)} V · ${fmtA(s.i)} · (1/${de(eta)} − 1)${split.length ? ` = ${fmtW(all)}, davon ${split.join(' und ')} in eigenen Bauteilen` : ''} (${given(s.net)}, ${trust})`, amp: ext ? { kind: 'vi', v: w / s.i, what: `${amp.what}, ohne ${split.map(x => x.split(' ')[0]).join(' und ')}` } : amp, current: s.i, currentNet: s.net, supply,
          basis: { method: ext ? 'Paus · (1/η − 1) ohne die Verluste von Diode und Spule' : 'Paus · (1/η − 1)', lo, hi: Math.max(w, pOut * loss(e1) - (split.length ? 0.6 * ext : 0)), inputs, limits }
        }
      }
      case 'coil': {
        const cv = convs.find(x => x.coil === f), o = cv && operating(cv), s = cv ? undefined : seriesCurrent(nets, f), dcr = ld.dcr
        const i = o ? o.il : s && s.i * s.share
        const amp: AmpModel | undefined = dcr ? { kind: 'i2r', r: dcr / 1000, what: `DCR ${de(dcr, 1)} mΩ` } : undefined
        if (i === undefined) return byNet(open(o ? `Spule von ${cv!.f.ref}: ${o.why}` : noCurrent(nets), o ? `Ausgangsstrom ${cv!.f.ref}` : `Strom durch ${f.ref}`, o?.ask ?? askI('Strom'), { ...(amp ? { amp } : {}), inputs: dcr ? [] : [dcrAsk(f)] }), o?.net)
        if (!dcr) return open('Gleichstromwiderstand (DCR) unbekannt', `DCR ${f.ref}`, dcrAsk(f).ask!, { inputs: o?.inputs ?? [inI(s!, !s!.forced)] })
        // Welligkeit: höchstens Uaus · (1 − D)/(L · f); ohne Angaben 0 … 40 % vom Mittelwert, das ändert I² um höchstens 1,3 %
        const w = coilLoss(i, dcr / 1000)
        return {
          w, how: 'berechnet', note: `I²R mit ${fmtA(i)} (${cv ? `${cv.kind === 'buck' ? 'Ausgangsstrom' : 'Eingangsstrom'} von ${cv.f.ref}` : `Vorgabe für ${netName(s!.net)}`}) und DCR ${de(dcr, 1)} mΩ`, amp: amp!, current: i, currentNet: cv ? (cv.kind === 'boost' ? cv.inNet : cv.outNet) : s!.net,
          basis: { method: 'I² · DCR', lo: cv || s!.forced ? 0.8 * w : 0, hi: 1.4 * w, inputs: [{ name: `DCR ${f.ref}`, value: `${de(dcr, 1)} mΩ`, ...(Math.abs(dcr - (catalogLimits(f)?.dcr ?? -1)) < 1e-6 ? { trust: 'richtwert' as const, source: 'Katalogtext des bestellten Teils' } : { trust: 'eingabe' as const }), ref: f.ref }, ...(o?.inputs ?? [inI(s!, !s!.forced)])], limits: ['Kernverluste durch die Welligkeit sind nicht enthalten.', 'Kupfer hat bei 125 °C rund 40 % mehr Widerstand als bei 25 °C.'] }
        }
      }
      case 'trafo':
        // Nur bekannte Reihen, und nur ohne eingetragenen Strom: Durch die Primärseite eines Stromwandlers fließt die ganze Last
        if (isSenseTrafo(f) && !nets.some(n => iOf(n))) return { w: 0.005, how: 'grob', note: 'Messwandler: überträgt nur wenige Milliampere', basis: { method: 'Messwandler übertragen ein Signal, keine Leistung', lo: 0, hi: 0.05, inputs: [{ name: `Leistung ${f.ref}`, value: 'höchstens 50 mW', trust: 'richtwert', ref: f.ref, source: 'übliche Messwandler mit einigen Milliampere' }] } }
        { const va = trafoVA(f); if (va) return { w: 0.3 * va, how: 'grob', vague: 'offen', note: `Netztrafo mit ${de(va)} VA: kleine Trafos setzen etwa ein Drittel ihrer Nennleistung in Wärme um, auch im Leerlauf einen großen Teil davon (Richtwert)`, basis: { method: 'Anteil der Nennleistung (Richtwert)', lo: 0, hi: va, inputs: [{ name: `Leistung ${f.ref}`, value: `etwa ${fmtW(0.3 * va)}`, trust: 'geschaetzt', ref: f.ref, source: 'Nennleistung aus Wert oder Beschreibung', ask: `Welche Verluste (Kupfer und Kern) hat der Trafo ${me} im Betrieb? Aus dem Datenblatt, in Watt.` }] } } }
        return open('Übertrager: Kupfer- und Kernverlust nicht bekannt', `Leistung ${f.ref}`, `Welche Verluste (Kupfer und Kern) hat der Übertrager ${me} im Betrieb? Aus der Auslegung oder dem Datenblatt, in Watt.`)
      default:
        if (cls === 'bjt' && input.drops?.[f.ref]) { const u = regulated(f, nets.filter(n => !netsOfRole(/^B$/).includes(n)), me); if (u) return u }
        return typ() ?? open(cls === 'bjt' ? 'Transistor: Verlust Uce · Ic – Strom unbekannt, Leistung eintragen' : 'keine typische Leistung bekannt – Leistung eintragen', `Leistung ${f.ref}`,
          cls === 'bjt' ? `Welche Leistung setzt ${me} im Betrieb um? In Watt: Kollektorstrom mal Uce (voll durchgeschaltet rund 0,2 V, im linearen Bereich mehr).` : CLASS_D.test(text) ? `Wie viel Wärme entsteht im Verstärker ${me}? In Watt; bei Klasse D rund ein Zehntel der Leistung an den Lautsprechern.` : `Welche Leistung nimmt ${me} im Betrieb auf? In Watt: Versorgungsspannung mal Strom.`)
    }
  }
}

/**
 * Grenze der Verlustleistung aus Datenblattdaten: Ptot (Transistoren), Nennleistung (Widerstände: aus der Wertangabe,
 * sonst typische Nennleistung der Baugröße – resolve.ts resistorRating) und (Tj,max − Tamb)/RθJA. Gilt mehr als eine,
 * zählt die kleinste. Ohne Datenblattwerte keine Grenze.
 */
export function pMaxOf(f: Footprint, pk: PkgInfo, r: ResolvedPart, ambient = 25): { pMax?: number; pMaxFrom?: string } {
  const c: { p: number; from: string }[] = []
  const d = r.data
  /** Lastminderung: ab der Temperatur, für die der Nennwert gilt, geradlinig auf 0 bei der Höchsttemperatur */
  const derate = (from: number, to: number) => ambient <= from ? 1 : Math.max(0, (to - ambient) / (to - from)), warm = (k: number) => k < 1 ? `, gemindert auf ${de(k * 100, 0)} % bei ${de(ambient, 0)} °C` : ''
  if (r.cls === 'resistor') {
    const fromValue = /\d\s*m?W\b|\d\/\d\s*W/i.test(f.value)
    // Nennleistung gilt bis 70 °C, danach geradlinig auf 0 bei 155 °C (Dickschicht, IEC 60115-8)
    const k = derate(70, 155)
    c.push({ p: resistorRating(f, pk) * k, from: (fromValue ? 'Nennleistung laut Wertangabe' : 'typische Nennleistung der Baugröße (geschätzt)') + warm(k) })
  }
  if (d?.ptot) { const k = derate(25, d.tjMax ?? 150); c.push({ p: d.ptot * k, from: 'Ptot laut Datenblatt (25 °C)' + warm(k) }) }
  if (d?.rthJA && d.tjMax !== undefined && d.tjMax > ambient) c.push({ p: (d.tjMax - ambient) / d.rthJA, from: `(Tj,max ${de(d.tjMax, 0)} − ${de(ambient, 0)} °C) / RθJA ${de(d.rthJA, 0)} K/W` })
  if (!c.length) return {}
  const m = c.reduce((a, b) => b.p < a.p ? b : a)
  return { pMax: m.p, pMaxFrom: m.from }
}

/** Leistung aus einem Strom für das Bauteil (Eingabe in Ampere). */
export const wattsFromAmps = (m: AmpModel, a: number): number => (m.p0 ?? 0) + (m.v ?? 0) * a + (m.r ?? 0) * a * a
/** Strom zu einer Leistung (Anzeige in Ampere). */
export function ampsFromWatts(m: AmpModel, w: number): number {
  const p = Math.max(0, w - (m.p0 ?? 0)), v = m.v ?? 0, r = m.r ?? 0
  return !r ? v ? p / v : 0 : (Math.sqrt(v * v + 4 * r * p) - v) / (2 * r)
}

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

/** Nur, was belegt oder eng genug geschätzt ist: ohne Werte, die allein die Nennleistung begrenzt. Für Vorschläge, die ein warmes Bauteil voraussetzen */
export const knownPowers = (auto: AutoPower[], user: Record<string, number>): Record<string, number> => effectivePowers(auto.filter(a => a.vague !== 'offen'), user)

/** Eigene Werte nach einer Änderung der wirksamen Liste (z. B. aus der Gehäuse-Wärme): nur Abweichungen vom automatischen Wert werden eigene. */
export function userFromEffective(next: Record<string, number>, auto: AutoPower[], user: Record<string, number>): Record<string, number> {
  const a = new Map(auto.filter(x => x.w !== undefined).map(x => [x.ref, x.w!]))
  const out = { ...user }
  for (const [ref, w] of Object.entries(next)) {
    if (ref in user) out[ref] = w
    else if (a.get(ref) === undefined || Math.abs(a.get(ref)! - w) > 1e-9) out[ref] = w
  }
  for (const ref of Object.keys(user)) if (!(ref in next)) delete out[ref]
  return out
}
