// Entwurfsprüfung auf Schaltungsebene: typische Beschaltungsfehler aus der Netzliste der Platine erkennen.
// Jede Regel nennt ihre Quelle (Norm, Spezifikation oder Datenblatt), damit sich der Befund nachprüfen lässt.
// Arbeitet auf Bezeichnern, Werten, Pad-Nummern und Netznamen – Pin-Namen kommen aus dem Schaltplan, falls vorhanden.
import { kindPrefix } from '../model'
import { isPin, withProps } from '../model'
import type { Board, Footprint, Pad, Vec2 } from '../model'
import type { Finding } from '../checks'
import { faradOf, ohmOf } from '../parts/resolve'
import { findSeed, pinoutFor } from '../parts/db'
import { mpnOf } from '../export/jlc'
import { classify } from '../packages'
import { mainsName, negativeRail, netLeaf, netRole, netShown } from '../netNames'
import { unitPins } from '../schematic/schematic'
import { netVoltages, padRoles, regulatorNets, regulatorOut, withNetNames } from './voltages'
import { fetChannel, fetNets, isFet, limitCtx } from './derating'
import { antennaRules } from './antenna'
import { esp32Rules, espChip, usbSign } from './esp32'
import { datasheetFindings } from '../datasheet/limits'
import { pinSupplies } from '../parts/corePins'
import { isRead } from '../parts/origin'
import { inputFamily, physicsRules } from './physics'
import { limitRules } from './power'
import { strapRules } from './strapping'
import { splitWaived, type Waived } from './waivers'
import { diodeRules } from './diodes'
import { regRow, vrefOf } from '../sim/models'
import { parseHenry } from '../circuit/values'
import { wiringRules } from './wiring'
import { isSolidState } from './coil'
import { printedOnly } from '../drawnParts'
import { chipReview } from './chipReview'
import { VALUE_INFO, valueRules } from './valueRules'
import { GATE_INFO, gateRules } from './gateRules'
import { GUARD_INFO, guardRules } from './guardRules'
import { STAGE_INFO, stageRules } from './stageRules'
import { THRESHOLD_INFO, thresholds } from './thresholds'
import { PLUG_INFO, plugRules } from './plugRules'
import { PIN_INFO, pinRules } from './pinRules'
import { SYSTEM_INFO, systemRules } from './systemRules'
import { INTERPLAY, INTERPLAY_INFO } from './interplay'
export { REVIEW_BLIND, REVIEW_BLIND_TITLE, type BlindSpot } from './blind'

/** Was bei der Beschaltung offen blieb, ungekürzt: Punkt mit Grund und seine Teile (guided.ts) */
export const openPoints = new WeakMap<Board, [string, string[]][]>()
/** Zusammenspiel-Regeln, die auf dieser Platine nichts vorfanden oder etwas offen ließen: Sie dürfen nicht unter „geprüft" stehen */
const idleRules = new WeakMap<Board, Set<string>>()
export interface ReviewFinding extends Finding {
  rule: string; source: string
  /** was geprüft wurde und womit verglichen wird – für jede Regel gesetzt (RULE_INFO) */
  checked?: string; limit?: string
  /** Es fehlt eine Angabe: ein eigener Zustand, nie „in Ordnung" */
  unknown?: boolean
  /** So viele Punkte fasst der offene Befund zusammen */
  points?: number
}

type Kind = 'R' | 'C' | 'L' | 'LED' | 'ALED' | 'D' | 'Q' | 'IC' | 'XTAL' | 'CONN' | 'SW' | 'F' | 'other'
export interface Part { f: Footprint; kind: Kind; ohm?: number; farad?: number; nets: number[] }
interface Pin { part: Part; pad: Pad }

const prefix: (f: Footprint) => string = kindPrefix
const text = (f: Footprint) => `${f.value} ${f.lib} ${f.props.LibRef ?? ''} ${f.props.Description ?? ''}`
const CRYSTAL = /crystal|quarz|xtal|resonator|HC-?49|\d\s*[MK]HZ/i
const MODULE_RE = /ESP32|ESP8266|ESP-?\d\d|STM32|ATMEGA|ATTINY|RP2\d{3}|NRF5\d|SAM[DE]\d|CH32|GD32/i
/** Mikrocontroller, Logik und Port-Expander: Ihre Ausgänge sind im Reset hochohmig bzw. nicht definiert. Gate-Treiber halten das Gate dagegen selbst. */
const PORT_RE = /ESP|STM32|STM8|ATMEGA|ATTINY|ATSAM|SAMD|RP2\d{3}|PICO|NRF5|CH32|GD32|APM32|MSP43|LPC\d|DSPIC|PIC\d|MCU|ARDUINO|TEENSY|74\w*(HC|LV|AHC|AC)|PCF857|PCA95|MCP230/i
/** Versorgungsanschluss nach Namen */
const SUP_ROLE = /^([ADP]?V(CC|DD|S|M|BAT|SUP)(?!NS|EN|S)[A-Z]{0,2}\d?|V\+|VCC[AB])$/
/** Schutzbauteile an einer Leitung sind keine Teilnehmer */
const ESD_RE = /USBLC|USB6B|TPD\d|ESD|SRV05|RCLAMP|SP05|PUSB|IP42|PRTR|TVS|NUP\d/i
function kindOf(f: Footprint): Kind {
  const p = prefix(f), t = text(f)
  if (/WS281[1-5]|SK6812|SK6805|APA10[2-6]|NEOPIXEL/i.test(t)) return 'ALED'
  if (p === 'R' || p === 'RN') return 'R'
  if (/^(C|CE|EC|TC|CP|CV|CT|VC)$/.test(p)) return 'C'
  if (p === 'L' || p === 'FB') return 'L'
  if (p === 'LED' || (p === 'D' && /LED/i.test(t))) return 'LED'
  if (p === 'D' || p === 'ZD') return 'D'
  if (p === 'Q' || p === 'T') return 'Q'
  // „X" steht in vielen Bibliotheken auch für Buchsen und Module: Quarz nur mit einem Hinweis in Wert oder Gehäuse
  if (p === 'Y' || p === 'XTAL' || /crystal|quarz|resonator/i.test(f.lib) || p === 'X' && CRYSTAL.test(t) && !/USB|conn|header|jack|socket/i.test(t)) return 'XTAL'
  if (p === 'X' && MODULE_RE.test(t)) return 'IC'
  if (p === 'J' || p === 'P' || p === 'CN' || p === 'USB' || p === 'X' || p === 'JP' && f.pads.length > 3) return 'CONN'
  if (p === 'SW' || p === 'S' || p === 'BTN') return 'SW'
  if (p === 'F') return 'F'
  if (p === 'U' || p === 'IC' || p === 'A' || p === 'M' || /^(MOD|MODULE|VR)$/.test(p)) return 'IC'
  return 'other'
}
const fmtR = (o: number) => o >= 1e6 ? `${+(o / 1e6).toFixed(2)} MΩ` : o >= 1e3 ? `${+(o / 1e3).toFixed(2)} kΩ` : `${+o.toFixed(1)} Ω`
const de = (v: number, d = 1) => v.toFixed(d).replace('.', ',')
/** Pin-Name aus dem Symbol auf eine Rolle abbilden (G/D/S, B/C/E, IN/OUT/GND/EN); unbekannt → undefined. */
export function pinRole(name: string): string | undefined {
  const n = name.toUpperCase().replace(/~\{|\}|[\s_]/g, '')
  if (/^(G|GATE)$/.test(n)) return 'G'
  if (/^(D|DRAIN)$/.test(n)) return 'D'
  if (/^(S|SOURCE)$/.test(n)) return 'S'
  if (/^(B|BASE)$/.test(n)) return 'B'
  if (/^(C|COL|COLLECTOR)$/.test(n)) return 'C'
  if (/^(E|EMIT|EMITTER)$/.test(n)) return 'E'
  if (/^(IN|VIN|VI|INPUT|VCC)$/.test(n)) return 'IN'
  if (/^(OUT|VOUT|VO|OUTPUT)$/.test(n)) return 'OUT'
  if (/^(GND|VSS|ADJ|GND\/ADJ|ADJ\/GND|COM|COMMON)$/.test(n)) return 'GND'
  if (/^(EN|CE|ON\/?OFF|SHDN|ENABLE)$/.test(n)) return 'EN'
  return undefined
}

/** SOT-23: Pads in der Reihenfolge der Gehäusepins 1, 2, 3 nach ihrer Lage. Eigene Footprints („SOT23EBC") nummerieren die Pads anders;
 *  gelötet wird, was an der Stelle liegt. Pin 3 steht allein, 1 und 2 folgen gegen den Uhrzeigersinn. */
function sot23Pads(f: Footprint): string[] | undefined {
  const l = f.pads.filter(p => isPin(p)); if (l.length !== 3) return undefined
  const at = l.map(p => ({ num: p.num, x: p.local.x, y: f.side === 'bottom' ? -p.local.y : p.local.y })), d = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y)
  const three = [0, 1, 2].find(i => { const [a, b] = at.filter((_, k) => k !== i); return d(a, b) < Math.min(d(at[i], a), d(at[i], b)) - 0.05 }); if (three === undefined) return undefined
  const [a, b] = at.filter((_, k) => k !== three), c = at[three], z = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  return Math.abs(z) < 0.1 ? undefined : z < 0 ? [a.num, b.num, c.num] : [b.num, a.num, c.num]
}
/** Mikrocontroller mit eingebautem Pull-up am Reset-Eingang */
const RESET_PULL = [
  { re: /STM32/i, r: '25–55 kΩ, je nach Reihe', src: 'RPU an NRST: STM32F103x8/xB 30–50 kΩ, typ. 40 kΩ (Datenblatt, „I/O static characteristics", nachgelesen 2026-12-25); für andere Reihen allgemeine Kenntnis, Datenblatt nicht nachgelesen' },
  { re: /ATMEGA(48|88|168|328)/i, r: '30–60 kΩ', src: 'Atmel ATmega328P (7810D), „DC Characteristics": Reset pull-up resistor 30–60 kΩ (nachgelesen 2026-12-25)' }
]
/** Abbildung eines Befunds auf den Schlüssel einer Freigabe: Regel + Bauteile, sonst Position bzw. Text ohne Zahlen */
export const reviewWaivable = (f: ReviewFinding) => ({ area: 'review' as const, kind: f.rule, severity: f.severity, title: f.title, objs: f.refs, at: f.at })
/** Befunde der Entwurfsprüfung: offene und – getrennt – freigegebene Warnungen (Board.waivers) */
export function designReviewSplit(board: Board): { open: ReviewFinding[]; waived: Waived<ReviewFinding>[] } {
  withProps(board)
  return splitWaived(designReviewRaw(board), board.waivers, reviewWaivable)
}
/** Offene Befunde der Entwurfsprüfung; freigegebene Warnungen fehlen hier (siehe designReviewSplit). */
export function designReview(board: Board): ReviewFinding[] { return designReviewSplit(board).open }

function designReviewRaw(raw: Board): ReviewFinding[] {
  const board = withNetNames(raw)
  const out: ReviewFinding[] = []
  const name = (n: number) => board.nets[n] ?? ''
  const bare = (n: number) => name(n).replace(/^\//, '')
  // Spannungen: Netznamen plus Herleitung über Regler, USB, Akku, Sicherungen, Dioden und Teiler
  const volts = netVoltages(board)
  const volt = (n: number) => n ? volts.get(n)?.v : undefined
  const isGnd = (n: number) => volt(n) === 0
  const isRail = (n: number) => { const v = volt(n); return v !== undefined && v > 0 || /^(VCC|VDD|VIN|VBUS|VBAT|VSYS|VOUT|V\+|\+\w+)/i.test(bare(n)) }
  const parts: Part[] = board.footprints.filter(f => f.ref && f.pads.some(p => isPin(p))).map(f => {
    const kind = kindOf(f)
    return { f, kind, ohm: kind === 'R' ? ohmOf(f) : undefined, farad: kind === 'C' ? faradOf(f) : undefined, nets: [...new Set(f.pads.map(p => p.net).filter(Boolean))] }
  })
  const pins = new Map<number, Pin[]>()
  for (const part of parts) for (const pad of part.f.pads) if (pad.net) { const l = pins.get(pad.net) ?? []; l.push({ part, pad }); pins.set(pad.net, l) }
  const on = (n: number) => pins.get(n) ?? []
  /** Netze auf der anderen Seite eines Zweipols. */
  const other = (p: Part, n: number) => p.nets.filter(x => x !== n)
  /** Widerstände am Netz, die an ein Netz mit der Eigenschaft test führen. */
  const resTo = (n: number, test: (m: number) => boolean) => on(n).filter(x => x.part.kind === 'R' && other(x.part, n).some(test)).map(x => x.part)
  const leaves = new Set(board.nets.map(x => netLeaf(x ?? ''))), minus = (n: number) => { const u = volt(n); return u !== undefined ? u < 0 : negativeRail(board.nets[n] ?? '', x => leaves.has(x)) }
  const capsToGnd = (n: number) => on(n).filter(x => x.part.kind === 'C' && other(x.part, n).some(isGnd)).map(x => x.part)
  const partsOn = (n: number, k: Kind) => [...new Set(on(n).filter(x => x.part.kind === k).map(x => x.part))]
  // Pin-Namen: Schaltplan, sonst Pinname aus der Platinendatei (Bezeichner.Padnummer → Name)
  const pinName = new Map<string, string>()
  for (const p of parts) for (const pad of p.f.pads) if (pad.pin) pinName.set(`${p.f.ref}.${pad.num}`, pad.pin)
  if (board.schematic) for (const s of board.schematic.symbols) { const d = board.schematic.defs[s.def]; if (d) for (const p of unitPins(d, s.unit)) pinName.set(`${s.ref}.${p.num}`, p.name) }
  /** Prüfungen, denen eine Angabe fehlt: eine Sammelzeile am Ende, damit „nicht geprüft" nie wie „in Ordnung" aussieht */
  const open: { what: string; why: string; ref: string }[] = []
  /** Netz samt allem, was über Widerstände bis max Ω daran hängt (0-Ω-Brücken, Serienwiderstände) */
  const reachOf = (n: number, max: number) => {
    const seen = new Set([n])
    for (const m of seen) for (const x of on(m)) if (x.part.kind === 'R' && x.part.ohm !== undefined && x.part.ohm <= max && x.part.nets.length === 2) for (const k of other(x.part, m)) if (!isGnd(k) && !isRail(k)) seen.add(k)
    return [...seen]
  }
  /** Versorgungsspannungen eines Bausteins; ein geteiltes Messsignal (0,3 V) ist keine */
  const supplies = (p: Part) => pinSupplies(board, p.f, p.nets).filter(n => (volt(n) ?? 0) > 0 && !volts.get(n)!.sources.every(q => q.kind === 'teiler')).map(n => volt(n)!)
  const isEsd = (p: Part) => ESD_RE.test(`${text(p.f)} ${mpnOf(p.f.props)}`)
  const add = (severity: Finding['severity'], rule: string, title: string, detail: string, source: string, refs: string[], at?: Vec2) => out.push({ severity, category: 'Schaltung', rule, title, detail, source, refs, at })

  /** Teilprüfung: Bricht sie mit einem Programmfehler ab, laufen die anderen weiter, und sie selbst steht als nicht geprüft da */
  const guard = (label: string, run: () => ReviewFinding[] | void) => {
    try { out.push(...run() ?? []) }
    catch (e) { out.push({ severity: 'warn', category: 'Schaltung', rule: 'pruefung-offen', unknown: true, title: `${label}: nicht geprüft`, detail: `Diese Prüfung ist mit einem Programmfehler abgebrochen (${(e as Error)?.message ?? e}). Das heißt nicht „in Ordnung". Die übrigen Prüfungen sind gelaufen.`, source: 'Meldung des Programms', refs: [] }) }
  }

  // ---------- USB-C: CC-Abschluss ----------
  for (const p of parts) {
    // Nur USB-C-Buchsen: ein vielpoliger Stecker mit den Pads A5 und B5 ist keine
    const nm = (x: Pad) => (pinName.get(`${p.f.ref}.${x.num}`) ?? '').toUpperCase()
    const cc = [1, 2].map(k => p.f.pads.find(x => new RegExp(`^CC${k}$`).test(nm(x)) || x.num.toUpperCase() === `CC${k}`) ?? p.f.pads.find(x => x.num.toUpperCase().split(/[_/ -]/).includes(k === 1 ? 'A5' : 'B5')))
    if (!cc[0] || !cc[1] || p.kind === 'IC' || p.f.pads.some(x => /^[AB](1[3-9]|[2-9]\d)$/i.test(x.num))) continue
    if (!/USB|type-?c/i.test(`${text(p.f)} ${mpnOf(p.f.props)} ${p.f.ref}`) && !cc.every(x => /^CC\d$/.test(nm(x!)))) continue
    const src = 'USB Type-C Cable and Connector Specification, Abschnitt 4.11: Gerät (Sink) Rd = 5,1 kΩ ± 10 % je CC-Pin nach GND; Quelle Rp nach 5 V 56 kΩ/22 kΩ/10 kΩ bzw. nach 3,3 V 36 kΩ/12 kΩ/4,7 kΩ (Grundstrom/1,5 A/3 A) – Werte aus allgemeiner Kenntnis, Spezifikation nicht nachgelesen'
    const [a, b] = cc as Pad[]
    if (!a.net && !b.net) { add('error', 'usbc-cc', `${p.f.ref}: USB-C ohne CC-Widerstände`, 'CC1 (A5) und CC2 (B5) sind nicht beschaltet. An C-auf-C-Kabeln und USB-C-Netzteilen liegt dann keine Spannung an – nur A-auf-C-Kabel funktionieren. Je CC-Pin 5,1 kΩ nach GND vorsehen.', src, [p.f.ref], a.at); continue }
    const ends = (n: number) => reachOf(n, 100)
    const chip = (n: number) => ends(n).some(m => on(m).some(x => x.part.kind === 'IC' && !isEsd(x.part)))
    if (a.net && a.net === b.net && !chip(a.net)) { add('error', 'usbc-cc', `${p.f.ref}: CC1 und CC2 sind verbunden`, `Beide CC-Pins liegen am Netz ${name(a.net)}. Mit einem gemeinsamen Widerstand sieht ein Kabel mit Elektronik (E-Marker) den falschen Wert – jeder CC-Pin braucht seinen eigenen 5,1-kΩ-Widerstand.`, src, [p.f.ref], a.at); continue }
    for (const pad of [a, b]) {
      const label = pad === a ? 'CC1 (A5)' : 'CC2 (B5)'
      if (!pad.net) { add('error', 'usbc-cc', `${p.f.ref}: ${label} offen`, 'Dieser CC-Pin ist nicht beschaltet. In einer Steckrichtung wird das Gerät dann nicht versorgt.', src, [p.f.ref], pad.at); continue }
      if (chip(pad.net)) continue // Controller übernimmt die Erkennung
      const down = ends(pad.net).flatMap(m => resTo(m, isGnd)), up = ends(pad.net).flatMap(m => resTo(m, isRail))
      if (!down.length && !up.length) {
        // Q, Stecker, Jumper oder ein unbekanntes Bauteil: Der Abschluss kann dahinter sitzen
        const far = [...new Set(ends(pad.net).flatMap(m => on(m)).filter(x => x.part !== p && !isEsd(x.part) && !['D', 'C'].includes(x.part.kind) && !/^(TP|MP|H)$/.test(prefix(x.part.f))).map(x => x.part.f.ref))]
        if (far.length) open.push({ what: `USB-C-Abschluss an ${label}`, why: `führt nur zu ${far.slice(0, 3).join(', ')}`, ref: p.f.ref })
        else add('error', 'usbc-cc', `${p.f.ref}: ${label} ohne Abschlusswiderstand`, `Am Netz ${name(pad.net)} hängt weder ein Widerstand nach GND noch ein Controller.`, src, [p.f.ref], pad.at)
      }
      for (const r of down) if (r.ohm && Math.abs(r.ohm - 5100) > 510) add('warn', 'usbc-cc', `${r.f.ref}: ${fmtR(r.ohm)} an ${label} statt 5,1 kΩ`, `Der Abschluss an ${p.f.ref} weicht vom vorgeschriebenen Wert ab; die Quelle erkennt das Gerät dann womöglich nicht oder falsch.`, src, [r.f.ref, p.f.ref], r.f.at)
      if (!down.length) for (const r of up) {
        const u = Math.max(0, ...r.nets.map(m => volt(m) ?? 0)), rp: [number, number][] = Math.abs(u - 5) <= 0.5 ? [[56e3, 0.2], [22e3, 0.05], [10e3, 0.05]] : Math.abs(u - 3.3) <= 0.17 ? [[36e3, 0.2], [12e3, 0.05], [4.7e3, 0.05]] : []
        if (!r.ohm || !rp.length) open.push({ what: `USB-C-Abschluss an ${label}`, why: 'Wert oder Spannung des Rp nicht bekannt', ref: r.f.ref })
        else if (!rp.some(([o, t]) => Math.abs(r.ohm! - o) <= o * t * 1.001)) add('warn', 'usbc-cc', `${r.f.ref}: Rp ${fmtR(r.ohm)} an ${label} passt zu keiner Stromstufe`, `${p.f.ref} ist als Quelle beschaltet (Rp nach ${de(u)} V). Vorgesehen sind ${rp.map(([o]) => fmtR(o)).join(', ')}; mit einem anderen Wert liest das angeschlossene Gerät eine falsche Stromstufe oder erkennt die Quelle nicht.`, src, [r.f.ref, p.f.ref], r.f.at)
      }
    }
  }

  // ---------- I²C: Pull-ups ----------
  // SDA/SCL als eigenes Wort im Netznamen (I2C1_SCL, SDA_3V3); I²S und SPI-Anzeigen benutzen die Namen anders
  const i2c = [...pins.keys()].filter(n => { const s = bare(n).split('/').pop()!; return /(^|[^A-Z])(SDA|SCL)\d*($|[^A-Z0-9])/i.test(s) && !/I2S|SPI|TFT|LCD|SAI|(^|[^A-Z])([TR]XD?|MOSI|MISO|NSS|SCK|CS)\d*($|[^A-Z])/i.test(s) })
  const i2cDone = new Set<number>()
  for (const n of i2c) {
    if (i2cDone.has(n)) continue
    const src = 'NXP UM10204 (I²C-Bus-Spezifikation) Abschnitt 7.1: Rp(min) = (VDD − 0,4 V) / 3 mA, bis VDD 2 V 0,8 · VDD / 2 mA; Rp(max) aus Anstiegszeit und Buskapazität'
    const bus = reachOf(n, 330); bus.forEach(m => i2cDone.add(m))
    const up = [...new Set(bus.flatMap(m => resTo(m, isRail)))]
    if (!up.length) {
      const all = [...new Set(bus.flatMap(m => on(m)).map(x => x.part))].filter(p => !isEsd(p)), ics = all.filter(p => p.kind === 'IC'), refs = all.map(x => x.f.ref).slice(0, 6), at = on(n)[0].pad.at
      if (all.filter(p => p.kind === 'IC' || p.kind === 'CONN' || p.kind === 'other').length < 2) continue
      if (ics.some(p => /TXS010|LTC4311|TCA39306/i.test(text(p.f)))) continue // Pull-ups bzw. Stromquellen im Baustein
      // Widerstand zu einem Netz, das keine erkennbare Schiene ist (Lötbrücke, geschaltete Versorgung)
      const maybe = bus.flatMap(m => on(m).filter(x => x.part.kind === 'R' && (x.part.ohm ?? 0) > 330 && !other(x.part, m).some(isGnd)).map(x => ({ r: x.part, to: other(x.part, m)[0] }))).find(x => x.to)
      if (maybe) { open.push({ what: `Pull-up an ${name(n)}`, why: `${maybe.r.f.ref} führt an ${name(maybe.to)}, dessen Spannung nicht bekannt ist`, ref: maybe.r.f.ref }); continue }
      const lead = 'I²C-Leitungen sind Open-Drain und brauchen je einen Widerstand zur Versorgung (üblich 2,2–10 kΩ). '
      // Hat die andere Leitung desselben Busses hier ihren Pull-up, fehlt dieser und kommt nicht von der Gegenstelle
      const twin = name(n).replace(/SDA|SCL/gi, s => ({ SDA: 'SCL', SCL: 'SDA', sda: 'scl', scl: 'sda' })[s] ?? s), tn = twin === name(n) ? -1 : board.nets.indexOf(twin), half = tn > 0 ? [...new Set(reachOf(tn, 330).flatMap(m => resTo(m, isRail)))] : []
      if (ics.length < 2 && half.length) add('warn', 'i2c-pullup', `${name(n)}: Pull-up fehlt`, `${lead}${twin} hat ihn auf dieser Platine (${half.map(r => r.f.ref).join(', ')}), ${name(n)} nicht. Beide Leitungen brauchen einen.`, src, refs, at)
      else if (ics.length < 2) add('info', 'i2c-pullup', `${name(n)}: kein Pull-up auf dieser Platine`, `${lead}Hier führt die Leitung nur von ${refs.slice(0, 3).join(', ')} nach außen. Die Gegenstelle muss die Pull-ups mitbringen.`, src, refs, at)
      else add('warn', 'i2c-pullup', `${name(n)}: kein Pull-up erkennbar`, `${lead}Ohne ihn bleibt der Bus auf Low. In Ordnung nur, wenn ein angestecktes Modul die Pull-ups mitbringt.`, src, refs, at)
      continue
    }
    const sum = up.every(r => r.ohm) ? 1 / up.reduce((s, r) => s + 1 / r.ohm!, 0) : undefined, v = Math.max(...up.flatMap(r => r.nets.map(m => volt(m) ?? 0)))
    if (sum === undefined || !v) { open.push({ what: `Pull-up an ${name(n)}`, why: sum === undefined ? 'Widerstandswert nicht lesbar' : 'Busspannung nicht bekannt', ref: up[0].f.ref }); continue }
    const min = v > 2 ? (v - 0.4) / 0.003 : 0.8 * v / 0.002, who = up.map(r => r.f.ref)
    if (sum < min * 0.98) add('warn', 'i2c-pullup', `${who.join(' ∥ ')}: Pull-up ${fmtR(sum)} an ${name(n)} zu klein`, `Bei ${de(v)} V dürfen es${up.length > 1 ? ' zusammen' : ''} nicht weniger als ${fmtR(min)} sein, sonst kann ein Teilnehmer den Pegel nicht sicher auf Low ziehen.`, src, who, up[0].f.at)
    else if (sum > 60000) add('warn', 'i2c-pullup', `${who.join(' ∥ ')}: Pull-up ${fmtR(sum)} an ${name(n)} zu groß`, `Die Anstiegszeit 0,85 · R · C darf bei 100 kHz höchstens 1 µs betragen. Mit ${fmtR(sum)} bleiben nur ${Math.round(1e-6 / (0.8473 * sum) * 1e12)} pF, schon zwei Bausteine mit kurzer Leitung haben mehr (geschätzt 20 pF). Üblich sind 2,2–10 kΩ.`, src, who, up[0].f.at)
    else if (sum > 20000) add('info', 'i2c-pullup', `${who.join(' ∥ ')}: Pull-up ${fmtR(sum)} an ${name(n)} ist hochohmig`, `Die Anstiegszeit 0,85 · R · C darf bei 100 kHz 1 µs betragen, das erlaubt hier rund ${Math.round(1e-6 / (0.8473 * sum) * 1e12)} pF Buskapazität. Für 400 kHz sind 2,2–4,7 kΩ üblich.`, src, who, up[0].f.at)
  }

  // ---------- LEDs: Vorwiderstand und Strom ----------
  for (const p of parts) {
    if (p.kind !== 'LED' || p.nets.length < 2) continue
    const src = 'Abschätzung I = (U − Uf) / R mit Uf ≈ 2,0 V (rot, gelb, grün klassisch) bzw. 3,0 V (blau, weiß, reingrün); genauen Uf und Maximalstrom aus dem LED-Datenblatt nehmen'
    // Mehrfarbige LED: gemeinsamer Pin an Schiene oder Masse, jede Farbe für sich
    const common = p.nets.length > 2 ? p.nets.filter(n => isRail(n) || isGnd(n)) : []
    if (p.nets.length > 2 && common.length !== 1) { open.push({ what: 'LED-Vorwiderstand', why: 'gemeinsamer Anschluss der mehrfarbigen LED nicht erkennbar', ref: p.f.ref }); continue }
    const ufOf = /blau|blue|wei[sß]|white|uv|pink|rgb/i.test(text(p.f)) ? 3.0 : 2.0
    for (const [a, b] of p.nets.length > 2 ? p.nets.filter(n => n !== common[0]).map(n => [common[0], n]) : [p.nets]) {
    // eine 0-Ω-Brücke begrenzt keinen Strom
    const real = (r: Part) => r.ohm === undefined || r.ohm > 1
    const series = [...resTo(a, () => true), ...resTo(b, () => true)].filter(real)
    const rail = isRail(a) && isGnd(b) ? a : isRail(b) && isGnd(a) ? b : 0
    if (rail) {
      const u = volt(rail)
      if (u !== undefined && u <= ufOf) add('warn', 'led-resistor', `${p.f.ref}: LED ohne Vorwiderstand an ${de(u)} V`, `Zwischen ${name(a)} und ${name(b)} liegt kein Widerstand. ${de(u)} V liegen nicht über der angenommenen Flussspannung von ${de(ufOf)} V: Die LED leuchtet schwach oder gar nicht, und der Strom hängt allein an Exemplar und Temperatur.`, src, [p.f.ref], p.f.at)
      else add('error', 'led-resistor', `${p.f.ref}: LED direkt zwischen ${name(a)} und ${name(b)}`, 'Ohne Vorwiderstand begrenzt nichts den Strom – die LED brennt durch.', src, [p.f.ref], p.f.at)
      continue
    }
    if (!series.length) { if (!on(a).concat(on(b)).some(x => x.part.kind === 'IC' || x.part.kind === 'Q' || x.part.kind === 'CONN')) add('warn', 'led-resistor', `${p.f.ref}: kein Vorwiderstand erkennbar`, 'An keinem der beiden LED-Netze hängt ein Widerstand.', src, [p.f.ref], p.f.at); continue }
    // Strom, wenn LED + Widerstand zwischen einer Schiene und Masse liegen
    for (const r of series) {
      if (!r.ohm) continue
      const mid = [a, b].find(n => r.nets.includes(n))!, ledFar = mid === a ? b : a, resFar = other(r, mid)[0]
      const vs = [volt(ledFar), volt(resFar)]
      if (vs[0] === undefined || vs[1] === undefined || vs[0] === vs[1]) continue
      const u = Math.abs(vs[0] - vs[1]), uf = ufOf, i = (u - uf) / r.ohm * 1000
      if (i <= 0) add('warn', 'led-resistor', `${p.f.ref}: ${de(u)} V reichen für diese LED kaum`, `Bei angenommenen ${de(uf)} V Flussspannung bleibt an ${r.f.ref} nichts übrig.`, src, [p.f.ref, r.f.ref], p.f.at)
      else if (i > 25) add('warn', 'led-resistor', `${p.f.ref}: etwa ${de(i, 0)} mA über ${r.f.ref} (${fmtR(r.ohm)})`, `An ${de(u)} V fließen rund ${de(i, 0)} mA. Übliche Anzeige-LEDs vertragen 20 mA; moderne sind bei 1–5 mA hell genug.`, src, [p.f.ref, r.f.ref], p.f.at)
    }
    }
  }

  // ---------- Adressierbare LEDs (WS2812 und Verwandte) ----------
  {
    const leds = parts.filter(p => p.kind === 'ALED')
    if (leds.length) {
      const supply = (p: Part) => p.nets.filter(n => (volt(n) ?? 0) > 0 || isRail(n))
      const vdd = new Set(leds.flatMap(supply))
      for (const n of vdd) {
        const caps = capsToGnd(n), cnt = leds.filter(l => l.nets.includes(n)).length
        if (!caps.length) add('warn', 'aled-cap', `${cnt} adressierbare LED${cnt === 1 ? '' : 's'} an ${name(n)} ohne Stützkondensator`, 'Das Datenblatt verlangt 100 nF dicht an jeder LED zwischen VDD und GND (Ausnahme: Typen mit eingebautem Kondensator). Ohne sie flackern die LEDs oder übernehmen falsche Daten.', 'Worldsemi WS2812B, „Typical Application Circuit": 100 nF (104) je LED an VDD', leds.filter(l => l.nets.includes(n)).map(l => l.f.ref).slice(0, 8), leds.find(l => l.nets.includes(n))!.f.at)
      }
      // Pegel am Dateneingang: Signalnetz der Kette, das (ggf. über einen Widerstand) an einem 3,3-V-Baustein hängt
      const vled = Math.max(0, ...[...vdd].map(n => volt(n) ?? 0))
      const sig = new Set(leds.flatMap(l => l.nets.filter(n => !isGnd(n) && !vdd.has(n))))
      const seen = new Set<string>()
      for (const n of sig) {
        const reach = [n, ...resTo(n, () => true).flatMap(r => other(r, n))]
        for (const m of reach) for (const x of on(m)) {
          if (x.part.kind !== 'IC' || seen.has(x.part.f.ref)) continue
          // Pegelwandler: TTL-Schwellen (HCT, AHCT) oder zwei Versorgungen. „SN74" allein sagt das nicht (SN74HC125, SN74LVC1G17)
          if (/74\w*HCT|74LV1T|74\w*(LVC|AVC)\w*\d?T\d|TXS0|TXB0|LSF0|level.?(shift|transl)|pegelwandler/i.test(text(x.part.f))) continue
          const rails = supplies(x.part)
          const vio = rails.length ? Math.min(...rails) : undefined
          if (vio === undefined || vled < 4.5) continue
          if (vio >= 0.7 * vled) {
            // Puffer an der LED-Spannung: Sein eigener Eingang braucht den Pegel genauso
            const fam = inputFamily(`${x.part.f.value} ${x.part.f.props.LibRef ?? ''} ${mpnOf(x.part.f.props)}`, vio); if (!fam) continue
            for (const q of x.part.nets) {
              if (q === m || volt(q) !== undefined) continue
              const from = reachOf(q, 1000).flatMap(on).find(y => y.part.kind === 'IC' && y.part !== x.part && (l => l.length > 0 && Math.min(...l) < fam.vih)(supplies(y.part)))
              if (!from) continue
              seen.add(x.part.f.ref)
              const vs = Math.min(...supplies(from.part))
              add('warn', 'aled-level', `${de(vs)}-V-Signal von ${from.part.f.ref} an ${x.part.f.ref} (${fam.fam} an ${de(vio)} V)`, `${x.part.f.ref} (${x.part.f.value}) ist kein Pegelwandler: ${fam.fam} erkennt High an ${de(vio)} V erst ab ${de(fam.vih, 2)} V, ${from.part.f.ref} liefert höchstens ${de(vs)} V. Abhilfe: Baustein mit TTL-Schwellen (74AHCT1G125, 74HCT125; High ab 2,0 V).`, fam.src, [from.part.f.ref, x.part.f.ref], x.pad.at)
              break
            }
            continue
          }
          seen.add(x.part.f.ref)
          add('warn', 'aled-level', `${de(vio)}-V-Signal von ${x.part.f.ref} an ${de(vled, 0)}-V-LEDs`, `Die Datenleitung ${name(n)} kommt von einem Baustein an ${de(vio)} V. Die LEDs an ${de(vled, 0)} V erkennen High erst ab ${de(0.7 * vled, 2)} V. Das funktioniert oft trotzdem, ist aber außerhalb der Spezifikation und fällt bei Kälte, langen Leitungen oder anderen Chargen aus. Abhilfe: Pegelwandler (74AHCT1G125/74HCT245) oder die erste LED über eine Diode mit etwa 4,3 V versorgen.`, 'Worldsemi WS2812B, Electrical Characteristics: VIH min. = 0,7 · VDD', [x.part.f.ref, ...leds.slice(0, 3).map(l => l.f.ref)], x.pad.at)
        }
      }
    }
  }

  // ---------- Quarze: Lastkondensatoren ----------
  for (const p of parts) {
    if (p.kind !== 'XTAL') continue
    const sigs = p.nets.filter(n => !isGnd(n))
    // Oszillator mit eigener Versorgung (EN, OUT, VDD) statt Quarz
    if (sigs.length < 2 || /oscillator|TCXO|MEMS/i.test(text(p.f)) || sigs.some(isRail) || p.f.pads.some(x => /^(V(DD|CC)|OUT(PUT)?|OE|EN|E\/D|ST(AND)?BY)$/i.test(pinName.get(`${p.f.ref}.${x.num}`) ?? ''))) continue
    const ic = (n: number) => reachOf(n, 1e4).flatMap(on).find(x => x.part.kind === 'IC')?.part
    // Ein Ende am Baustein, das andere über einen Kondensator an Masse: Oszillator mit einem Anschluss, ein zweiter Lastkondensator gehört nicht dazu
    if (sigs.filter(ic).length === 1 && sigs.some(n => !ic(n) && capsToGnd(n).length)) continue
    // reachOf: Der Kondensator darf hinter dem Dämpfungswiderstand sitzen
    const missing = sigs.filter(n => !reachOf(n, 1e4).some(m => capsToGnd(m).length))
    const chip = sigs.map(ic).find(Boolean)
    // Lastkondensatoren liegen bei wenigen Pikofarad; ab 100 pF schwingt der Quarz nicht mehr an (nF statt pF eingetragen)
    const big = [...new Set(sigs.flatMap(capsToGnd))].filter(c => (c.farad ?? 0) > 100.5e-12)
    if (big.length) add('error', 'xtal-caps', `${big.map(c => c.f.ref).join(', ')}: ${big[0].farad! >= 1e-9 ? `${de(big[0].farad! * 1e9)} nF` : `${de(big[0].farad! * 1e12, 0)} pF`} am Quarz ${p.f.ref}`, 'Lastkondensatoren haben üblicherweise 6 bis 33 pF. Mit diesem Wert schwingt der Quarz nicht an – vermutlich ist die Einheit verwechselt.', 'Quarz-Datenblatt, Lastkapazität CL: C1 = C2 = 2 · (CL − Cstreu), Cstreu etwa 3–5 pF', [...big.map(c => c.f.ref), p.f.ref], big[0].f.at)
    if (missing.length && chip && /STM32W[BL]/i.test(text(chip.f)) && /32\s*MHZ/i.test(text(p.f))) { add('ok', 'xtal-caps', `${p.f.ref}: Lastkondensatoren in ${chip.f.ref} eingebaut`, `${chip.f.ref} (${chip.f.value}) stellt die Lastkapazität des 32-MHz-Quarzes intern ein. Die Einstellung muss zur Lastkapazität des Quarzes passen.`, 'ST AN5042: Abgleich des HSE-Quarzes mit den internen Lastkapazitäten der STM32WB/WL', [p.f.ref, chip.f.ref], p.f.at); continue }
    if (missing.length) add('warn', 'xtal-caps', `${p.f.ref}: Lastkondensator fehlt an ${missing.map(name).join(', ')}`, 'Ein Quarz braucht an beiden Anschlüssen einen Kondensator nach GND, sonst schwingt er nicht an oder auf der falschen Frequenz. In Ordnung nur, wenn der angeschlossene Baustein die Lastkapazität eingebaut hat.', 'Quarz-Datenblatt, Lastkapazität CL: C1 = C2 = 2 · (CL − Cstreu), Cstreu etwa 3–5 pF', [p.f.ref], p.f.at)
  }

  // ---------- Spannungsregler: Kondensatoren an Ein- und Ausgang ----------
  const seenRegs = new Set<string>()
  for (const p of parts) {
    if (['R', 'C', 'L', 'LED', 'ALED', 'D', 'Q', 'XTAL', 'CONN', 'SW', 'F'].includes(p.kind)) continue
    const g = regulatorNets(board, p.f, isGnd); if (!g) continue
    seenRegs.add(p.f.ref)
    if (g.inp === undefined && g.out === undefined) { open.push({ what: 'Kondensatoren am Regler', why: 'Ein- und Ausgang nicht erkennbar', ref: p.f.ref }); continue }
    const linear = g.topo ? g.topo === 'linear' : g.sw === undefined
    const bareNets = ([[g.inp, 'Eingang'], [g.out, 'Ausgang']] as const).filter(([n]) => n !== undefined && !isGnd(n) && !reachOf(n, 1).concat(n).some(m => capsToGnd(m).length || on(m).some(x => x.part.kind === 'C' && other(x.part, m).some(k => k !== g.inp && k !== g.out && minus(k)))))
    for (const [n, w] of [[g.inp, 'Eingangskondensator'], [g.out, 'Ausgangskondensator']] as const) if (n === undefined) open.push({ what: `${w} am Regler`, why: 'Anschluss nicht erkennbar', ref: p.f.ref })
    if (bareNets.length) add('warn', 'reg-caps', `${p.f.ref} (${p.f.value}): kein Kondensator an ${bareNets.map(([n, w]) => `${name(n!)} (${w})`).join(', ')}`,
      linear ? 'Linearregler brauchen an Ein- und Ausgang einen Kondensator nach GND, sonst schwingen sie. Art und Mindestwert (oft 1–22 µF, teils mit ESR-Vorgabe) stehen im Datenblatt des Reglers.'
        : 'Ein Schaltregler zieht und liefert seinen Strom in Pulsen. Ohne Kondensator nach GND direkt am Ein- und Ausgang entstehen Spannungsspitzen, und die Regelung wird instabil. Mindestwerte stehen im Datenblatt des Reglers.',
      'Datenblatt des Reglers, Abschnitt „Application Information"/„Capacitor Selection" (z. B. AMS1117: 22 µF Tantal am Ausgang)', [p.f.ref], p.f.at)
  }

  // ---------- MOSFET-Gates: Ableitwiderstand ----------
  const lc = limitCtx(board, { volts })
  for (const p of parts) {
    if (p.kind !== 'Q' || !isFet(lc, p.f)) continue
    const n = fetNets(lc, p.f).g ?? p.f.pads.find(x => x.num === '1')?.net
    if (!n || isGnd(n) || isRail(n)) continue
    // Nur bis zum Treiber: Über Masse und Schienen hängt jedes Bauteil der Platine am Gate. Ein Widerstand dorthin legt das Gate fest, auch ein kleiner
    const reach = [n, ...resTo(n, () => true).filter(r => (r.ohm ?? 0) <= 1000).flatMap(r => other(r, n)).filter(m => !isGnd(m) && !isRail(m) && !p.nets.includes(m))]
    const bleed = reach.some(m => on(m).some(x => x.part.kind === 'R' && other(x.part, m).some(k => isGnd(k) || isRail(k) || k !== n && p.nets.includes(k))))
    if (bleed) continue
    const drivers = [...new Set(reach.flatMap(m => on(m).filter(x => x.part.kind === 'IC' && !isEsd(x.part))))]
    if (!drivers.length) continue
    // Gate-Treiber und Schaltregler halten das Gate selbst; hochohmig im Reset sind Mikrocontroller und Logik mit Freigabe
    const port = drivers.find(x => PORT_RE.test(`${x.part.f.value} ${x.part.f.props.LibRef ?? ''} ${mpnOf(x.part.f.props)}`) || /^(GPIO|IO|GP|P[A-K])_?\d/i.test(pinName.get(`${x.part.f.ref}.${x.pad.num}`) ?? ''))
    if (!port) { if (!/driver|treiber|IR2\d{3}|IRS2|LM5\d{3}|UCC2|DRV8|TC4[24]|MCP14|regulator|controller|converter|wandler/i.test(text(drivers[0].part.f))) open.push({ what: 'Ableitwiderstand am Gate', why: `Verhalten des Treibers ${drivers[0].part.f.ref} im Reset nicht bekannt`, ref: p.f.ref }); continue }
    add('info', 'gate-bleed', `${p.f.ref}: Gate ohne Ableitwiderstand`, `Das Gate (${name(n)}) wird von ${port.part.f.ref} getrieben, hat aber keinen Widerstand nach Source/GND. Während Reset und Programmieren ist der Ausgang hochohmig – das Gate schwebt und der MOSFET kann halb durchschalten. Üblich sind 10–100 kΩ.`, 'Allgemeine Auslegungsregel; Verhalten der GPIOs im Reset im Datenblatt des Mikrocontrollers (z. B. ESP32: Pins beim Start hochohmig oder mit Pull-up)', [p.f.ref], p.f.pads.find(x => x.net === n)?.at)
  }

  // ---------- Reset- und Enable-Leitungen ----------
  for (const n of pins.keys()) {
    if (!/^(N?RST|N?RESET|RESET_?N|EN|CHIP_?EN|CHIP_PU|CE|SHDN|N?SHUTDOWN)$/i.test(netLeaf(name(n)))) continue
    const ics = partsOn(n, 'IC')
    if (!ics.length || resTo(n, () => true).length) continue
    if (ics.some(i => espChip(i.f))) continue   // EN eines ESP32: prüfen die ESP32-Pinregeln, genauer
    // eingebauter Pull-up am Reset-Eingang (nicht am EN eines ESP32-Moduls)
    const own = /RST|RESET/i.test(name(n)) ? ics.map(i => ({ i, h: RESET_PULL.find(r => r.re.test(`${i.f.value} ${i.f.props.LibRef ?? ''} ${mpnOf(i.f.props)}`)) })).find(x => x.h) : undefined
    if (own) { add('ok', 'reset-pull', `${name(n)}: Pull-up in ${own.i.f.ref} eingebaut`, `${own.i.f.ref} (${own.i.f.value}) zieht seinen Reset-Eingang selbst hoch (${own.h!.r}).${capsToGnd(n).length ? '' : ' Ein Kondensator von 100 nF nach GND macht die Leitung gegen Störungen fester.'}`, own.h!.src, [own.i.f.ref], on(n)[0].pad.at); continue }
    if (on(n).some(x => x.part.kind !== 'IC' && x.part.kind !== 'C' && x.part.kind !== 'SW' && x.part.kind !== 'CONN')) continue
    add('info', 'reset-pull', `${name(n)}: kein Pull-Widerstand erkennbar`, `Die Leitung an ${ics.map(i => i.f.ref).join(', ')} hat keinen Widerstand zu einer Schiene. Viele Bausteine brauchen hier einen definierten Pegel (z. B. 10 kΩ nach VDD, oft mit 100 nF bis 1 µF nach GND); manche haben ihn eingebaut.${ics.length > 1 ? ' Treibt einer der Bausteine die Leitung dauerhaft, ist sie ebenfalls definiert.' : ''}`, 'Datenblatt des Bausteins, Beschreibung des Reset-/Enable-Pins (z. B. Espressif ESP32-WROOM: RC-Glied an EN empfohlen)', ics.map(i => i.f.ref), on(n)[0].pad.at)
  }

  // ---------- Anschlussbelegung: Schaltplansymbol gegen Datenblatt ----------
  for (const p of parts) {
    const fp = p.f.lib.split(':').pop() ?? p.f.lib
    const d = findSeed(p.f.value, p.f.props.LibRef ?? '')
    const po = pinoutFor(d, fp)
    if (!d || !po) continue
    const bad: string[] = []
    let known = 0
    const real = sot23Pads(p.f)
    po.pins.forEach((want, i) => {
      const num = po.pkgName === 'SOT-23' && real ? real[i] : String(i + 1), raw = pinName.get(`${p.f.ref}.${num}`)
      const got = raw === undefined ? undefined : pinRole(raw)
      if (!got || want === 'NC') return
      known++
      // Rollen auf beiden Seiten gleich lesen: VCC/V+ = Versorgung, COM/VSS/V− = Masse, C kann auch die Kathode sein
      const is = want === 'V+' ? 'IN' : want === 'V-' ? 'GND' : pinRole(want) ?? want
      // „OUT" für OUT1 oder „E" für einen Kanalnamen ist kein Widerspruch, Masse oder Versorgung auf einem Signalpin schon
      if (want !== 'V+' && want !== 'V-' && !pinRole(want) && got !== 'GND' && !/^(VCC|VDD|V\+)$/i.test(raw!)) return
      // Bei Treiberfeldern heißt der Masseanschluss auch „E" (gemeinsamer Emitter); COM ist dort die Kathode der Freilaufdioden, nicht Masse
      const same = want === 'COM' ? /^COM/i.test(raw!.trim()) || got !== 'GND' : got === is || want === 'K' && got === 'C' || want === 'GND' && got === 'E' && d.cls === 'ic'
      if (!same) bad.push(`Pin ${i + 1}${num !== String(i + 1) ? ` (Pad ${num})` : ''}: Symbol „${raw}", Bauteil ${want}`)
    })
    const src = `Bauteildatenbank ${d.mpn}, Gehäuse ${po.pkgName}: Pin 1–${po.pins.length} = ${po.pins.join(', ')}; ${po.src}`
    // Reihen teilen sich einen Eintrag (AP63200 und AP63203): Der Typ auf der Platine steht vorn, der Eintrag dahinter
    const who = d.like ? `${d.like}, geprüft mit den Daten von ${d.mpn}` : d.mpn
    if (bad.length) add('error', 'pinout', `${p.f.ref} (${who}): Anschlussbelegung passt nicht zum Bauteil`, `${bad.join('; ')}. Das Schaltplansymbol verbindet die Pads anders, als das bestückte Bauteil sie belegt – die Platine funktioniert so nicht. Ein Symbol mit passender Pin-Reihenfolge wählen (z. B. Q_NMOS_GSD statt _GDS) oder das Bauteil aus der LCSC-Suche mit eigenem Symbol nehmen.`, src, [p.f.ref], p.f.at)
    else if (known >= 2) add('ok', 'pinout', `${p.f.ref} (${who}): Anschlussbelegung passt`, `Die Pin-Namen des Schaltplansymbols stimmen mit der ${isRead(po.src) ? 'im Datenblatt nachgelesenen' : 'üblichen, nicht im Datenblatt nachgelesenen'} Belegung überein (${po.pkgName}).`, src, [p.f.ref], p.f.at)
  }

  // ---------- Versorgungspins, Regler, Polung: Fehler, die nur an der Pinrolle zu sehen sind ----------
  const rolesOf = new Map(parts.map(p => [p, padRoles(board, p.f)]))
  const role = (p: Part, pad: Pad) => rolesOf.get(p)!.get(pad.num) || pad.num.toUpperCase()
  /** höchste bekannte Spannung an den Bausteinen, die an einem der Netze hängen */
  const above = (nets: number[]) => Math.max(0, ...nets.flatMap(m => on(m)).flatMap(x => x.part.nets.map(k => volt(k) ?? 0)))
  const RULE_PIN = 'Pinnamen der Platine bzw. Pinbelegung im Datenblatt des Bausteins'
  for (const p of parts) {
    if (p.kind !== 'IC' && p.kind !== 'ALED' || p.f.dnp) continue
    const named = p.f.pads.filter(x => isPin(x) && x.num && rolesOf.get(p)!.get(x.num)), at = (re: RegExp) => named.filter(x => re.test(rolesOf.get(p)!.get(x.num)!))
    const gnd = at(/^([APD]?GND\d?|[AD]?VSS\d?A?|EP_?GND)$/), sup = at(/^([ADP]?V(CC|DD)[A-Z]?\d?|VDDIO|IOVDD|VIN|PVIN|REGIN)$/), who = (x: Pad) => `${rolesOf.get(p)!.get(x.num)} (Pin ${x.num})`
    if (named.length < 3) continue
    // USB: beide Leitungen am Baustein über Kreuz (ESP32: esp32.ts)
    const usb = named.map(x => ({ x, pin: usbSign(rolesOf.get(p)!.get(x.num)!), net: usbSign(name(x.net)) })).filter(q => q.pin && q.net), cross = usb.filter(q => q.pin !== q.net)
    if (cross.length === 2 && usb.length === 2 && cross[0].pin !== cross[1].pin) add('error', 'power-pin', `${p.f.ref}: USB D+ und D− vertauscht`, `${cross.map(q => `${who(q.x)} liegt an ${name(q.x.net)}`).join(', ')}. Der Rechner erkennt das Gerät so nicht.`, RULE_PIN, [p.f.ref], cross[0].x.at)
    const high = gnd.filter(x => (volt(x.net) ?? 0) > 0.5), low = sup.filter(x => x.net && isGnd(x.net))
    if (high.length) add('error', 'power-pin', `${p.f.ref}: ${who(high[0])} liegt an ${name(high[0].net)}`, `Der Masse-Anschluss von ${p.f.value || p.f.ref} führt ${de(volt(high[0].net)!)} V. Versorgung und Masse sind vertauscht, oder das Symbol passt nicht zum Bauteil – der Baustein geht beim Einschalten kaputt.`, RULE_PIN, [p.f.ref], high[0].at)
    // Liegen alle Versorgungspins an Masse, kann das Teil nicht laufen; ein einzelner ist oft ein absichtlich abgeschalteter Block
    if (low.length && low.length === sup.length) add('error', 'power-pin', `${p.f.ref}: ${who(low[0])} liegt an Masse`, `Der Versorgungs-Anschluss von ${p.f.value || p.f.ref} hängt an ${name(low[0].net)}. Der Baustein bekommt keine Spannung; sind Plus und Masse vertauscht, geht er kaputt.`, RULE_PIN, [p.f.ref], low[0].at)
    if (p.nets.length < 3) continue
    if (gnd.length && gnd.every(x => !x.net || on(x.net).length < 2) && !p.f.pads.some(x => x.net && isGnd(x.net))) add('error', 'power-pin', `${p.f.ref}: Masse nicht angeschlossen`, `${gnd.slice(0, 4).map(who).join(', ')} von ${p.f.value || p.f.ref} ${gnd.length === 1 ? 'hängt' : 'hängen'} an keinem anderen Bauteil. Ohne Masse arbeitet der Baustein nicht.`, RULE_PIN, [p.f.ref], gnd[0].at)
    else if (gnd.some(x => !x.net) && gnd.some(x => x.net) && gnd.length <= 4) add('warn', 'power-pin', `${p.f.ref}: ein Masse-Anschluss offen`, `${gnd.filter(x => !x.net).map(who).join(', ')} von ${p.f.value || p.f.ref} ist nicht angeschlossen, andere Masse-Pins schon. Datenblätter verlangen in der Regel alle.`, RULE_PIN, [p.f.ref], gnd.find(x => !x.net)!.at)
    if (sup.length && sup.every(x => !x.net || on(x.net).length < 2)) add('error', 'power-pin', `${p.f.ref}: Versorgung nicht angeschlossen`, `${sup.slice(0, 4).map(who).join(', ')} von ${p.f.value || p.f.ref} ${sup.length === 1 ? 'hängt' : 'hängen'} an keinem anderen Bauteil.`, RULE_PIN, [p.f.ref], sup[0].at)
  }
  for (const p of parts) {
    if (p.f.dnp || ['R', 'C', 'L', 'LED', 'ALED', 'D', 'Q', 'XTAL', 'CONN', 'SW', 'F'].includes(p.kind)) continue
    // Ein- und Ausgang getauscht: nach Pinnamen, mit Spannungen, die nicht vom Regler selbst kommen. Aufwärts- und Auf-/Abwärtswandler dürfen am Ausgang höher liegen.
    const seed = findSeed(p.f.value, p.f.props.LibRef ?? '', p.f.lib)
    if (seed && (seed.cls === 'ldo' || seed.cls === 'switcher') && !/aufw(ä|ae)rts|boost|negativ|auf-/i.test(seed.desc ?? '') && !/TPS6303/i.test(p.f.value)) {
      const one = (re: RegExp) => { const l = [...new Set(p.f.pads.filter(x => x.net && isPin(x) && re.test(rolesOf.get(p)!.get(x.num) ?? '')).map(x => x.net))]; return l.length === 1 ? l[0] : undefined }
      const fed = (n?: number) => { const l = n === undefined ? [] : (volts.get(n)?.sources ?? []).filter(q => !q.doubt && !q.refs?.includes(p.f.ref) && q.kind !== 'teiler' && q.kind !== 'schaltknoten'); return l.length ? Math.max(...l.map(q => q.v)) : undefined }
      const i = one(/^(IN|VIN|VI|INPUT|PVIN)$/), o = one(/^(OUT|VOUT|VO|OUTPUT)$/), vi = fed(i), vo = fed(o), want = seed.vout ?? regulatorOut(p.f.value)
      if (vi !== undefined && vo !== undefined && vi > 0 && vo > vi + 0.3 && (want === undefined || vo > 1.1 * want)) {
        add('error', 'reg-swapped', `${p.f.ref} (${p.f.value}): Eingang und Ausgang vertauscht`, `Der Eingang liegt an ${name(i!)} (${de(vi)} V), der Ausgang an ${name(o!)} (${de(vo)} V). ${/ldo/.test(seed.cls) ? 'Ein Linearregler' : 'Ein Abwärtswandler'} kann keine höhere Spannung abgeben, als er bekommt; rückwärts betrieben leitet er unkontrolliert durch und geht kaputt.`, 'Pinnamen des Reglers und Spannungen der beiden Netze (Netzname, USB, Akku)', [p.f.ref], p.f.at)
        continue
      }
    }
    const g = regulatorNets(board, p.f, isGnd); if (!g) continue
    const nm = g.out === undefined ? undefined : volts.get(g.out)?.sources.find(q => q.kind === 'name' && !q.doubt)?.v
    if (g.v && nm && nm > 0 && Math.abs(g.v - nm) > Math.max(0.25, 0.1 * nm)) add(regulatorOut(p.f.value) !== undefined || vrefOf(p.f.value)?.trust === 'datenblatt' ? 'error' : 'warn', 'reg-type', `${p.f.ref} (${p.f.value}) liefert ${de(g.v, 2)} V, das Netz heißt ${name(g.out!)}`, `Nach Typ bzw. Rückkopplungsteiler kommen ${de(g.v, 2)} V aus dem Regler, der Netzname verspricht ${de(nm, 2)} V. Falsche Ausführung des Reglers, falscher Teiler oder ein alter Netzname. Alle Teile an diesem Netz hängen davon ab.`, 'Typbezeichnung des Reglers (Spannungskennzeichen) bzw. Vref · (1 + Ro/Ru), verglichen mit dem Netznamen', [p.f.ref], p.f.at)
    // Drossel des Abwärtswandlers: Welligkeit aus Ein- und Ausgang, Schaltfrequenz und Wert
    const row = regRow(p.f.value), coil = g.topo === 'buck' && row?.fsw && g.sw !== undefined ? parts.find(q => q.kind === 'L' && !q.f.dnp && q.nets.includes(g.sw!) && q.nets.includes(g.out!)) : undefined, ind = coil && parseHenry(coil.f.value), vi = g.inp === undefined ? undefined : volt(g.inp), vo = g.v ?? nm, most = findSeed(p.f.value)?.ioutMax
    if (coil && ind && vi && vo && most && vi > vo) {
      const swing = vo * (1 - vo / vi) / (row!.fsw! * ind)
      if (swing > most) add('warn', 'coil-value', `${coil.f.ref}: ${coil.f.value} ist für ${p.f.ref} zu klein`, `Der Drosselstrom schwankt damit um ${de(swing)} A, der Regler (${p.f.value}) liefert höchstens ${de(most)} A. Üblich sind 20 bis 40 % davon. Der Wandler läuft in die Strombegrenzung.`, 'Welligkeit = Uaus · (1 − Uaus/Uein) / (f · L); Schaltfrequenz aus der Reglertabelle, Richtwert', [coil.f.ref, p.f.ref], coil.f.at)
    }
    // nur ein als „EN" bezeichneter Anschluss: /EN, ON/OFF und SHDN haben je nach Typ den umgekehrten Pegel
    const en = p.f.pads.find(x => x.net && isGnd(x.net) && /^(EN|ENABLE)$/.test(rolesOf.get(p)!.get(x.num) ?? ''))
    if (en && !/~/.test(pinName.get(`${p.f.ref}.${en.num}`) ?? '')) add('warn', 'reg-type', `${p.f.ref} (${p.f.value}): EN liegt an Masse`, `Der Freigabe-Eingang (Pin ${en.num}) hängt fest an ${name(en.net)}. Bei fast allen Reglern heißt das: dauernd ausgeschaltet, am Ausgang liegt keine Spannung. EN an den Eingang legen oder im Datenblatt nachsehen, ob der Pin bei diesem Typ mit Low einschaltet.`, 'Datenblatt des Reglers, Beschreibung des Pins EN', [p.f.ref], en.at)
  }
  // Modul im Wert und Modul des Footprints: Ein ESP32-C3 passt nicht auf den Platz eines S3, die Pins liegen anders
  const family = (t: string) => /ESP32-?(S2|S3|C2|C3|C5|C6|H2|P4)/i.exec(t)?.[1].toUpperCase() ?? (/ESP32/i.test(t) ? 'ESP32' : /ESP-?(?:8266|12|07)/i.test(t) ? 'ESP8266' : undefined)
  for (const p of parts) if (!p.f.dnp && /^(U|IC|M|MOD)\d/i.test(p.f.ref)) {
    const want = family(p.f.value), have = family(p.f.props.FootprintId ?? '') ?? family(p.f.lib)
    if (want && have && want !== have) add('error', 'module-body', `${p.f.ref}: ${p.f.value} passt nicht auf den Footprint für ${have === 'ESP32' || have === 'ESP8266' ? have : 'ESP32-' + have}`, `Footprint ${p.f.props.FootprintId ?? p.f.lib}. Die Module haben verschiedene Anschlüsse. Modul neu auswählen, nicht nur den Wert ändern.`, 'Typbezeichnung im Wert gegen Footprint-Namen', [p.f.ref], p.f.at)
  }
  // LED und Diode: Kathode und Anode nur nach Pinname oder Padname, nie nach Padnummer
  for (const p of parts) {
    if (p.kind !== 'LED' && p.kind !== 'D' || p.nets.length !== 2 || p.f.dnp || /bidir|SM[ABCF]J?\d+(\.\d+)?CA|P6KE\d+CA|1\.5KE\d+CA/i.test(`${text(p.f)} ${mpnOf(p.f.props)}`)) continue
    const pick = (re: RegExp) => { const l = [...new Set(p.f.pads.filter(x => x.net && isPin(x) && re.test(role(p, x))).map(x => x.net))]; return l.length === 1 ? l[0] : undefined }
    const k = pick(/^(K\d?|KK|C|CATHODE|KATHODE)$/), a = pick(/^(A\d?|ANODE)$/); if (!k || !a || k === a) continue
    const vk = volt(k), va = volt(a), src = 'Pin- bzw. Padname der Diode (K = Kathode, A = Anode)'
    if (p.kind === 'D') {
      // ESD-Schutz gibt es als Einweg- und als Zweiwegtyp mit demselben Symbol (ESD5B5.0 wirkt in beide Richtungen): nur bei SMAJ…A und Verwandten eindeutig
      if (isEsd(p) && !/(SM[ABCF]J?|P[46]KE|1\.5KE)\d+(\.\d+)?A(?![A-Z])/i.test(`${p.f.value} ${mpnOf(p.f.props)}`)) continue
      if (vk === 0 && (va ?? 0) > 1 && resTo(a, () => true).length < on(a).length - 1) add('error', 'diode-polarity', `${p.f.ref}: Diode liegt in Durchlassrichtung zwischen ${name(a)} und ${name(k)}`, `Die Anode hängt an ${de(va!)} V, die Kathode an Masse. Die Diode schließt die Versorgung kurz (auch eine Zener- oder Schutzdiode gehört mit der Kathode an Plus).`, src, [p.f.ref], p.f.at)
      continue
    }
    const farA = [a, ...resTo(a, () => true).flatMap(r => other(r, a))], farK = [k, ...resTo(k, () => true).flatMap(r => other(r, k))]
    const plusK = Math.max(0, ...farK.map(n => volt(n) ?? 0)), backwards = farA.some(isGnd) && plusK > 0 && !farK.some(isGnd)
    // Kathode fest an der höchsten Spannung: Von der Anodenseite kann nichts Höheres kommen
    const blocked = (vk ?? 0) > 0 && !farA.some(n => (volt(n) ?? 0) > vk!) && above(farA) <= vk! + 0.1
    // Anode fest an Masse: Ohne negative Spannung auf der Platine kann die Kathode nie darunter liegen
    const grounded = isGnd(a) && !farK.some(isGnd) && ![...volts].some(([n, x]) => x.v < 0 && on(n).length > 1) && !board.nets.some(n => mainsName(n)?.sure)
    if (backwards || blocked || grounded) add('error', 'diode-polarity', `${p.f.ref}: LED ist verpolt`, `Die Kathode (Pad ${p.f.pads.find(x => x.net === k)!.num}) liegt ${volt(k) !== undefined ? `an ${name(k)}` : plusK > 0 ? 'über den Widerstand an Plus' : `an ${name(k)}`}, die Anode (Pad ${p.f.pads.find(x => x.net === a)!.num}) ${farA.some(isGnd) ? 'an Masse' : `an ${name(a)}`}. So leuchtet sie nie.`, src, [p.f.ref], p.f.at)
  }
  // Relaisspule an einem Transistor: ohne Freilaufdiode zerstört die Abschaltspitze den Transistor
  for (const p of parts) {
    if (p.f.dnp || !/^(K|RL|RLY|REL|RELAY|RELAIS)$/.test(prefix(p.f)) && !/relay|relais/i.test(`${p.f.value} ${p.f.lib}`) || p.kind === 'IC' || isSolidState(p.f) || /opto/i.test(text(p.f))) continue
    const src = 'Relaishersteller, Hinweise zur Spulenbeschaltung: Freilaufdiode parallel zur Spule, Kathode an Plus'
    for (const n of p.nets) {
      if (volts.get(n)?.sources.some(q => q.kind !== 'diode') || !on(n).some(x => x.part.kind === 'Q' && !/^(B\d?|G\d?|BASE|GATE)$/.test(role(x.part, x.pad))) || resTo(n, () => true).length && !p.nets.some(m => (volt(m) ?? 0) > 0)) continue
      const rails = p.nets.filter(m => m !== n && (isRail(m) || (volt(m) ?? 0) > 0)); if (!rails.length) continue
      const guard = on(n).filter(x => x.part.kind === 'D' || /^(RV|VR|MOV)$/.test(prefix(x.part.f)) || x.part.kind === 'C' || x.part.kind === 'IC'), dio = guard.filter(x => x.part.kind === 'D' && other(x.part, n).some(m => rails.includes(m)))
      if (!guard.length) add('warn', 'relay-diode', `${p.f.ref}: Relaisspule ohne Freilaufdiode`, `An ${name(n)} schaltet ${on(n).find(x => x.part.kind === 'Q')!.part.f.ref} die Spule, parallel dazu sitzt keine Diode. Beim Abschalten entsteht eine Spitze von oft über 100 V, die den Transistor zerstört. Abhilfe: Diode (z. B. 1N4148W oder 1N4007) parallel zur Spule, Kathode an ${name(rails[0])}.`, src, [p.f.ref], p.f.at)
      for (const d of dio) if (/^(K\d?|C|CATHODE|KATHODE)$/.test(role(d.part, d.pad))) add('error', 'relay-diode', `${d.part.f.ref}: Freilaufdiode verkehrt herum`, `Die Kathode liegt an ${name(n)} statt an ${name(rails[0])}. Schaltet der Transistor ein, schließt die Diode die Versorgung gegen Masse kurz.`, src, [d.part.f.ref, p.f.ref], d.part.f.at)
    }
  }
  // Freilaufdiode an anderen Lasten (Lüfter, Ventil, Motor): Anode an Plus und Kathode am Schalttransistor nach Masse ist ein Kurzschluss, sobald er einschaltet
  for (const p of parts) {
    if (p.kind !== 'D' || p.f.dnp || p.nets.length !== 2 || out.some(f => f.rule === 'relay-diode' && f.refs?.includes(p.f.ref))) continue
    const pick = (re: RegExp) => { const l = [...new Set(p.f.pads.filter(x => x.net && isPin(x) && re.test(role(p, x))).map(x => x.net))]; return l.length === 1 ? l[0] : undefined }
    const k = pick(/^(K\d?|KK|C|CATHODE|KATHODE)$/), a = pick(/^(A\d?|ANODE)$/), va = a && volt(a); if (!k || !a || k === a || !va || va < 1 || isGnd(k)) continue
    const sw = on(k).find(x => {
      if (x.part.kind !== 'Q' || x.part.f.dnp) return false
      if (isFet(lc, x.part.f)) { const t = fetNets(lc, x.part.f); return fetChannel(lc, x.part.f) !== 'P' && t.d === k && !!t.s && isGnd(t.s) }
      return /^(C|COLLECTOR)$/.test(role(x.part, x.pad)) && x.part.f.pads.some(q => q.net && isGnd(q.net) && /^(E|EMITTER)$/.test(role(x.part, q)))
    })
    if (sw) add('error', 'relay-diode', `${p.f.ref}: Freilaufdiode verkehrt herum`, `Die Anode liegt an ${name(a)} (${de(va)} V), die Kathode am Schaltausgang ${name(k)}. Schaltet ${sw.part.f.ref} ein, schließt die Diode die Versorgung gegen Masse kurz. Die Kathode gehört an ${name(a)}.`, 'Freilaufdiode parallel zur Last: Kathode an Plus, sie sperrt im Betrieb', [p.f.ref, sw.part.f.ref], p.f.at)
  }
  // Ladestrom, Seriendiode, MOSFET-Richtung, LED am Ausgang, Basiswiderstand, gekreuzte Leitungen, Relaisspule, Stecker
  guard('Beschaltung (Ladestrom, Dioden, Transistoren, Busleitungen)', () => wiringRules({ board, parts, volts, limits: lc, on, isGnd, isRail, reachOf, isEsd, add, open, role: (p, pad) => rolesOf.get(p)!.get(pad.num) ?? '',
    isPort: p => PORT_RE.test(`${p.f.value} ${p.f.props.LibRef ?? ''} ${mpnOf(p.f.props)}`) }))
  // Werte und Typen: Kanalart, Bauform, Einstellwiderstände, Regler- und Optokopplerbeschaltung, Abblockung
  const wx = { limits: lc, add, open, isEsd: (f: Footprint) => ESD_RE.test(`${text(f)} ${mpnOf(f.props)}`) }
  guard('Werte und Typen', () => valueRules(wx))
  guard('Schaltstufen und Verpolschutz', () => gateRules(wx))
  guard('Nennwerte, Leistungspfad und Ausgänge', () => stageRules(wx))
  guard('Schutzschaltungen, Logikpegel und Kühlpads', () => guardRules(wx))
  guard('Schwellen und Teiler', () => thresholds(wx))
  guard('Steckmodule, Lüfter, Servos und Fühler', () => plugRules(wx))
  guard('Pinfunktionen und Betriebsart', () => pinRules(wx))
  guard('Zugang zum Controller, Quarz, HF-Weg, Baugröße, Motorversorgung', () => systemRules(wx))
  const idle = new Set<string>(INTERPLAY.map(([name]) => name)); idleRules.set(raw, idle)
  for (const [name, rule] of INTERPLAY) guard(name, () => { const r = rule(wx); if (!r.open.length && (r.fine.length || r.found.length)) idle.delete(name) })
  // Richtung aller übrigen Dioden und LEDs, auch nach Bibliotheksregel und Bestückungsdruck
  guard('Richtung der Dioden', () => {
    const told = new Set(out.filter(f => /^(diode-polarity|series-diode|relay-diode)$/.test(f.rule)).flatMap(f => f.refs ?? [])), d = diodeRules(lc)
    for (const w of d.wrong) if (!told.has(w.f.ref)) add(w.severity, 'diode-polarity', w.title, w.detail, 'Kathode aus Pinname, Bibliotheksregel oder Bestückungsdruck gegen die Spannungen der Schaltung', [w.f.ref], w.f.at)
    for (const o of d.open) if (!told.has(o.ref)) open.push({ what: 'Richtung der Diode', why: o.why, ref: o.ref })
  })
  // Versorgungsnetz mit Bausteinen, aber ohne einen einzigen Kondensator nach Masse (Module bringen ihre mit, Controller prüft strapping.ts je Pin)
  for (const n of pins.keys()) {
    if (isGnd(n) || !isRail(n) || volts.get(n)?.sources.every(q => q.kind === 'teiler')) continue
    const ics = [...new Set(on(n).filter(x => x.part.kind === 'IC' && !x.part.f.dnp && !isEsd(x.part) && x.part.nets.length >= 3 && x.part.nets.some(isGnd) && !MODULE_RE.test(text(x.part.f)) && classify(x.part.f).kind !== 'module' && !/MODUL|OLED|LCD|DISPLAY/i.test(text(x.part.f)) && !seenRegs.has(x.part.f.ref)
      && (rolesOf.get(x.part)!.size ? SUP_ROLE.test(rolesOf.get(x.part)!.get(x.pad.num) ?? '') : x.part.nets.filter(m => (volt(m) ?? 0) > 0).length === 1)).map(x => x.part))]
    if (!ics.length || partsOn(n, 'C').length || reachOf(n, 10).some(m => capsToGnd(m).length) || on(n).some(x => (x.part.kind === 'L' || x.part.kind === 'F') && other(x.part, n).some(m => capsToGnd(m).length))) continue
    add('warn', 'supply-cap', `${name(n)}: ${ics.length === 1 ? 'Baustein' : `${ics.length} Bausteine`} ohne Stützkondensator`, `An der Versorgung ${name(n)} von ${ics.slice(0, 6).map(i => i.f.ref).join(', ')} hängt auf dieser Platine kein einziger Kondensator nach Masse. Üblich und in fast jedem Datenblatt verlangt sind 100 nF dicht an jedem Versorgungspin. In Ordnung nur, wenn der Hersteller ausdrücklich keinen braucht.`, 'Datenblätter der Bausteine, Abschnitt „Power Supply Recommendations" bzw. „Decoupling"', ics.slice(0, 8).map(i => i.f.ref), ics[0].f.at)
  }

  // ---------- Versorgungen, die nur fast gleich heißen ----------
  {
    const groups = new Map<string, number[]>(), sheet = (n: number) => (name(n).match(/\//g)?.length ?? 0) > 1
    for (const n of pins.keys()) { const r = netRole(name(n)).role; if (n && name(n) && (isGnd(n) || r === 'gnd' || r === 'rail')) { const k = netLeaf(name(n)).replace(/\s+/g, ''); groups.set(k, [...groups.get(k) ?? [], n]) } }
    // Über Brücke, Ferrit, Drossel oder kleinen Widerstand bewusst verbunden: Dann ist die Trennung gewollt
    const tied = (a: number, b: number) => on(a).some(x => (/^(NT|JP|SJ|SB|FB|L|F|FU)$/.test(prefix(x.part.f)) || x.part.kind === 'R' && (x.part.ohm ?? 1e9) <= 10) && x.part.nets.includes(b))
    for (const [k, l] of groups) {
      // VOUT oder VIN auf zwei Blättern sind oft zwei gleiche Kanäle; 3V3, GND und VCC meinen die ganze Platine
      if (l.length < 2 || l.every(sheet) && !/\d/.test(k) && !/GND|VSS|VCC|VDD|VBUS|VBAT/.test(k)) continue
      const apart = l.filter((n, i) => !l.some((m, j) => j < i && tied(n, m))); if (apart.length < 2) continue
      const say = apart.slice(0, 4).map(n => netShown(board, n)), who = apart.slice(1).flatMap(n => on(n).map(x => x.part.f.ref)), refs = [...new Set(who)].filter(Boolean)
      add('warn', 'net-twin', `${say.slice(0, -1).join(', ')} und ${say[say.length - 1]} sind getrennte Netze, gewollt?`, `Die Namen unterscheiden sich nur durch Schrägstrich, Blattpfad, Groß- und Kleinschreibung oder Leerzeichen, verbunden sind die Netze nicht. ${apart.slice(0, 4).map(n => `An ${netShown(board, n)}: ${[...new Set(on(n).map(x => x.part.f.ref))].slice(0, 6).join(', ')}`).join('. ')}. Gehören sie zusammen, im Schaltplan denselben Namen vergeben; ein örtliches Label verbindet in KiCad nicht mit einem Versorgungssymbol.`, 'Plausibilitätsprüfung der Netzliste', refs.slice(0, 8), on(apart[1])[0]?.pad.at)
    }
  }

  // ---------- Netze mit nur einem Anschluss ----------
  {
    const lone: { n: number; pin: Pin }[] = []
    for (const [n, l] of pins) if (l.length === 1 && !isRail(n) && !isGnd(n) && !/^(NC|N\.C\.|unconnected|Net-?\(|\$)/i.test(netLeaf(name(n))) && bare(n) && !/^(\/)?(NC$|unconnected|Net-?\()/i.test(bare(n)) && !/^Net[A-Z]+\d+_/i.test(bare(n))) lone.push({ n, pin: l[0] })
    // Ein freier Portpin mit seinem eigenen Namen als Netz (/IO11 an IO11) und offene Kontakte an Steckern und Modulen sind kein Tippfehler
    const key = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')
    const spare = (x: { n: number; pin: Pin }) => { const k = key(netLeaf(name(x.n))), q = key(pinName.get(`${x.pin.part.f.ref}.${x.pin.pad.num}`) ?? ''); return x.pin.part.kind === 'CONN' || /^MOD/.test(prefix(x.pin.part.f)) || k === q || /^(GP)?IO\d+$|^GP\d+$|^P[A-K]\d+$/.test(k) && x.pin.part.kind === 'IC' }
    const odd = lone.filter(x => !spare(x)), free = lone.filter(spare)
    const list = (l: typeof lone) => `${l.slice(0, 10).map(x => `${name(x.n)} (${x.pin.part.f.ref}.${x.pin.pad.num})`).join(', ')}${l.length > 10 ? ' …' : ''}`
    if (odd.length) add('warn', 'single-pin', `${odd.length} benannte${odd.length === 1 ? 's Netz' : ' Netze'} mit nur einem Anschluss`, `${list(odd)}. Ein benanntes Netz, das nirgends hinführt, ist oft ein Tippfehler im Netznamen oder eine vergessene Verbindung.`, 'Plausibilitätsprüfung der Netzliste', [...new Set(odd.map(x => x.pin.part.f.ref))], odd[0].pin.pad.at)
    if (free.length) add('info', 'single-pin', `${free.length} ${free.length === 1 ? 'freier Anschluss' : 'freie Anschlüsse'} mit eigenem Netznamen`, `${list(free)}. Portpins, Stecker- und Modulkontakte ohne Gegenstelle: meist Absicht, hier nur zur Durchsicht.`, 'Plausibilitätsprüfung der Netzliste', [...new Set(free.map(x => x.pin.part.f.ref))], free[0].pin.pad.at)
  }

  // ---------- ESP32: Strapping, Flash, Eingänge, ADC2, Pegel ----------
  guard('ESP32-Pinregeln', () => esp32Rules(board, volts))
  guard('Antennenfeld der Funkmodule', () => antennaRules(board))

  // ---------- Bauteil-Physik: MLCC-Gleichspannung, Rückspeisung, Logikpegel, Widerstandslast, Schottky, Tantal ----------
  guard('Bauteil-Physik (Keramikkondensatoren, Pegel, Rückspeisung)', () => physicsRules(board, volts))

  // ---------- Datenblatt-Grenzwerte: Absolute-Maximum-Spannungen aus dem automatisch gelesenen Datenblatt-Auszug ----------
  guard('Datenblatt-Grenzwerte', () => datasheetFindings(board, volts))

  // ---------- Auslastung der Bauteile und Energiepfad: Wert gegen Grenze mit Reserve, Einstecken, Rückspeisung, Verpolung ----------
  guard('Auslastung der Bauteile und Energiepfad', () => limitRules(board, volts, out))

  // ---------- Controller außer ESP32: Boot-Pins, Reset, Versorgungspins, Reglerausgänge, Quarz, Pegel ----------
  guard('Startpins und Beschaltung der Controller', () => strapRules(board, volts, out))

  // ---------- Chip für Chip: jeder Anschluss gegen die Regel für seine Funktion (Tabelle: chipReview.ts) ----------
  guard('Prüfung Chip für Chip', () => chipReview(board, { volts, done: out }).findings)

  // ---------- Teile, die nur im Bestückungsdruck stehen: Bisher wusste keine Prüfung von ihnen ----------
  guard('Nur aufgedruckte Teile', () => {
    for (const d of printedOnly(board)) {
      const bar = d.what === 'bar', name = bar ? `„${d.text[0]}"` : d.ref
      add('info', 'print-only', `${name} ist nur aufgedruckt, kein Bauteil`, `${name}${bar ? '' : ` („${d.text.join(' · ')}")`} fehlt in Stückliste, Prüfung und Wärmerechnung${d.unsized ? `. ${bar ? 'Der Querschnitt steht nicht dabei' : 'Wie viele Kerne gestapelt sind, ist nicht eindeutig'}, darum fehlt das Teil auch in der 3D-Ansicht` : '; die 3D-Ansicht zeigt eine Ersatzdarstellung mit geschätzter Höhe'}. Im Schaltplan als Bauteil anlegen${bar ? '' : ', mit Anschlüssen und Wert,'} oder bei der Bestellung von Hand ergänzen.`, 'Bestückungsdruck', [], d.at)
    }
  })

  // ---------- Spannungen: was hergeleitet wurde (zum Nachprüfen) ----------
  {
    const derived = [...volts].filter(([, x]) => x.derived), vt = (v: number) => `${(Math.round(v * 100) / 100).toString().replace('.', ',')} V`
    // z. B. eine 0-Ω-Brücke zwischen +5V und +3V3: Der Name gilt, der Widerspruch wird genannt
    const odd = [...volts].flatMap(([n, x]) => x.sources.filter(q => q.doubt && q.kind !== 'name').map(q => `${name(n)}: ${vt(q.v)} ${q.how}`))
    if (derived.length) add('info', 'voltages', `Spannung an ${derived.length} Netz${derived.length === 1 ? '' : 'en'} hergeleitet`,
      derived.slice(0, 14).map(([n, x]) => `${name(n)} ≈ ${vt(x.v)} (${x.how}${x.v - x.nom > 0.1 ? `; Nennwert ${vt(x.nom)}` : ''})`).join('; ') + (derived.length > 14 ? ' …' : '') + '. Diese Werte nutzen alle Prüfungen (Spannungsfestigkeit, Pegel, Grenzwerte). Stimmt einer nicht, das Netz eindeutig benennen (z. B. „+5V", „3V3").' + (odd.length ? ` Nicht übernommen, weil der Netzname widerspricht: ${odd.slice(0, 6).join('; ')}${odd.length > 6 ? ' …' : ''}. Ist die Verbindung wirklich bestückt?` : ''),
      'Herleitung aus Netznamen, USB-VBUS (5 V), Akkus (Li-Ion 4,2 V, LiFePO4 3,65 V je Zelle), Reglerausgängen (Typbezeichnung), Sicherungen/Ferriten/0 Ω, Dioden (−0,3 V Schottky, −0,7 V Si) und Spannungsteilern',
      [...new Set(derived.flatMap(([, x]) => x.refs ?? []))].slice(0, 10))
  }

  // ---------- was bei der Beschaltung offen blieb ----------
  if (open.length) {
    const g = new Map<string, Set<string>>()
    for (const o of open) { const k = `${o.what} – ${o.why}`; (g.get(k) ?? g.set(k, new Set()).get(k)!).add(o.ref) }
    const rows = [...g].sort((a, b) => b[1].size - a[1].size); openPoints.set(raw, rows.map(([k, r]) => [k, [...r]]))
    out.push({ severity: 'info', category: 'Schaltung', rule: 'review-offen', unknown: true, points: g.size, title: `Beschaltung: ${g.size === 1 ? '1 Punkt' : `${g.size} Punkte`} nicht geprüft`, detail: `Dafür fehlen Angaben, das heißt nicht „in Ordnung". ${rows.slice(0, 6).map(([k, r]) => `${k}: ${[...r].slice(0, 6).join(', ')}${r.size > 6 ? ` und ${r.size - 6} weitere` : ''}`).join('; ')}${rows.length > 6 ? `; ${rows.length - 6} weitere` : ''}.`, source: 'Bauteilwerte, Pinnamen und Netznamen der Platine', refs: [...new Set(open.map(o => o.ref))] })
  }
  for (const f of out) { const i = RULE_INFO[f.rule]; f.checked ??= i?.[0] ?? (/-(offen|ok)$/.test(f.rule) ? f.title.split(':')[0] : undefined); f.limit ??= i?.[1] ?? (/-(offen|ok)$/.test(f.rule) ? 'je Punkt, siehe Einzelprüfung' : undefined); if (/-offen$/.test(f.rule) || f.severity === 'info' && /nicht geprüft/.test(f.title)) f.unknown = true }

  const order = { error: 0, warn: 1, info: 2, ok: 3 }
  return out.sort((a, b) => order[a.severity] - order[b.severity])
}

/** Je Regel: was verglichen wird und mit welcher Grenze; die Quelle steht am Befund */
export const RULE_INFO: Record<string, [checked: string, limit: string]> = {
  'print-only': ['Umrisse mit Bezeichner und Kernform sowie Stromschienen im Bestückungsdruck', 'jedes davon ist auch als Bauteil angelegt'],
  ...VALUE_INFO, ...STAGE_INFO, ...GUARD_INFO, ...THRESHOLD_INFO, ...GATE_INFO, ...PLUG_INFO, ...PIN_INFO, ...SYSTEM_INFO, ...INTERPLAY_INFO,
  'usbc-cc': ['Abschluss der beiden CC-Pins jeder USB-C-Buchse', 'Rd 5,1 kΩ ± 10 % je Pin nach GND, als Quelle Rp nach Tabelle, oder ein Controller'],
  'i2c-pullup': ['Widerstände von SDA und SCL zur Versorgung', 'mindestens (VDD − 0,4 V) / 3 mA; Hinweis ab 20 kΩ'],
  'led-resistor': ['Strombegrenzung der LEDs', 'Vorwiderstand vorhanden, höchstens 25 mA'],
  'aled-cap': ['Stützkondensator an der Versorgung der adressierbaren LEDs', 'mindestens ein Kondensator an der Schiene; das Datenblatt verlangt 100 nF je LED'],
  'aled-level': ['High-Pegel am Dateneingang der adressierbaren LEDs', 'mindestens 0,7 · VDD der LED bzw. VIH des Puffers'],
  'xtal-caps': ['Kondensator nach GND an jedem Quarzanschluss', 'einer je Anschluss (oder im Baustein eingebaut)'],
  'reg-caps': ['Kondensator nach GND am Ein- und Ausgang jedes Reglers', 'mindestens einer je Anschluss; der Wert wird hier nicht geprüft'],
  'gate-bleed': ['Ableitwiderstand am Gate, wenn ein hochohmig startender Ausgang treibt', 'ein Widerstand über 1 kΩ nach Source, GND oder Schiene'],
  'reset-pull': ['Fester Pegel an Reset- und Enable-Leitungen', 'ein Widerstand an der Leitung oder ein eingebauter Pull-up'],
  'power-pin': ['Masse- und Versorgungspins der Bausteine', 'Masse an 0 V, Versorgung an Plus, beide angeschlossen'],
  'reg-type': ['Ausgangsspannung laut Typ bzw. Teiler gegen den Netznamen, Freigabe-Eingang', 'höchstens 10 % Abweichung; EN nicht an Masse'],
  'coil-value': ['Drossel des Abwärtswandlers: Schwankung des Stroms', 'höchstens der größte Ausgangsstrom des Reglers, mindestens 1 % davon (Richtwert); Auf-/Abwärtsregler: Bereich des Datenblatts'],
  'module-body': ['Funkmodul: Typ im Wert gegen den Typ des Footprints', 'dieselbe Bauform'],
  'diode-polarity': ['Anode und Kathode der LEDs und Dioden an bekannten Spannungen', 'LED nicht in Sperrrichtung, Diode nicht über der Versorgung'],
  'relay-diode': ['Freilaufdiode an Relaisspulen und anderen geschalteten Lasten', 'eine Diode parallel zur Spule, Kathode an Plus'],
  'reg-swapped': ['Ein- und Ausgang der Linearregler und Abwärtswandler nach Pinnamen', 'Ausgang nicht höher als der Eingang'],
  'pruefung-offen': ['Teilprüfung mit Programmfehler abgebrochen', 'keine – nicht geprüft'],
  'supply-cap': ['Stützkondensator an jedem Versorgungsnetz mit Bausteinen', 'mindestens einer nach Masse; Zahl und Abstand werden hier nicht geprüft'],
  'charge-current': ['Ladestrom aus dem Widerstand am Ladebaustein', 'höchster Ladestrom des Bausteins; höchstens 1 C, wenn die Akkukapazität bekannt ist'],
  'enable-open': ['offener Freigabe-Eingang am Regler', 'angeschlossen, oder laut Datenblatt offen zulässig'],
  'boot-cap': ['Bootstrap-Kondensator am Abwärtswandler', 'ein Kondensator von BOOT/BST zum Schaltknoten, Wert laut Datenblatt'],
  'series-diode': ['Richtung der Diode zwischen Anschluss und Verbraucher', 'Anode zur Quelle, Kathode zum Verbraucher'],
  'fet-direction': ['Drain und Source von MOSFET-Schaltern und Verpolschutz', 'Body-Diode darf im gesperrten Zustand nicht leiten'],
  'base-resistor': ['Widerstand vor der Basis eines Transistors', 'höchstens 25 mA Basisstrom; zu große Werte werden nicht erkannt'],
  'bus-crossed': ['I²C-, SPI-, CAN- und serielle Leitungen: Pinname gegen Netzname und Gegenstelle', 'kein Widerspruch'],
  'i2c-address': ['gleiche I²C-Bausteine an einem Bus', 'verschiedene Beschaltung der Adresspins'],
  'pull-level': ['Pull-ups an Pins von 3,3-V-Bausteinen ohne 5-V-feste Eingänge', 'höchstens 4,3 V'],
  'onewire-pullup': ['Pull-up der 1-Wire-Leitung', 'ein Widerstand zur Versorgung'],
  shunt: ['Messwiderstand am INA219/INA226', 'höchstens 5 Ω (Richtwert), Messbereich als Strom'],
  'relay-coil': ['Spulenspannung im Wert des Relais gegen die Versorgung', '75 bis 135 % der Nennspannung (Richtwert)'],
  'connector-polarity': ['Beschriftung von Plus und Minus am Stecker gegen die Netze', 'kein Widerspruch'],
  pinout: ['Pinnamen des Symbols gegen die Gehäusebelegung im Datenblatt', 'jeder bekannte Pin gleich'],
  'net-twin': ['Namen der Versorgungs- und Massenetze', 'jede Versorgung ein Netz'],
  'single-pin': ['Netze mit eigenem Namen', 'mindestens zwei Anschlüsse'],
  'mlcc-dc-bias': ['Wirksame Kapazität der Keramikkondensatoren unter Gleichspannung', 'mindestens 50 % der Nennkapazität (Richtwert)'],
  backfeed: ['Pins eines abgeschalteten Bausteins an einer Dauerversorgung', 'keine Spannung über VCC + 0,3 … 0,5 V am Pin'],
  'logic-level': ['High-Pegel des Senders gegen Eingangsschwelle und Eingangsgrenze des Empfängers', 'VIH min. und höchste Eingangsspannung der Logikfamilie'],
  'jumper-current': ['Strom durch 0-Ω-Brücken', 'Nennstrom der Bauform'], 'resistor-power': ['Verlustleistung der Widerstände', '50 % der Nennleistung bei 70 °C, Fehler über 100 %'],
  'schottky-leak': ['Schottky-Dioden an hochohmigen Knoten und am Akku', 'unter 100 kΩ am Knoten (Richtwert)'], 'tantal-hotplug': ['MnO2-Tantal hinter einem Stecker', 'höchstens 50 % der Nennspannung'],
  esp32: ['Pinregeln des ESP32', 'Strapping-, Flash-, Eingangs-, ADC- und Pegelregeln der Variante'], 'esp32-strap': ['Pegel an Strapping-Pins beim Einschalten', 'High ab 0,75 · VDD, Low bis 0,25 · VDD'],
  'esp32-flash': ['Pins des eingebauten Speichers', 'keine eigene Beschaltung'], 'esp32-input': ['Nur-Eingang-Pins', 'kein Ausgang, kein eingebauter Pull-up'], 'esp32-usb': ['Pins des eingebauten USB', 'nur USB D+/D−'],
  'esp32-adc': ['Spannung am Analogeingang', 'Messbereich der Variante'], 'esp32-adc2': ['Analogeingänge an ADC2', 'nicht zusammen mit WLAN'], 'esp32-en': ['Beschaltung von EN', 'Pull-up und Kondensator'], 'esp32-level': ['Versorgung und Pegel am ESP32', '3,0–3,6 V, Eingänge bis VDD + 0,3 V'],
  'antenna-copper': ['Kupfer und Bauteile im Antennenfeld der Funkmodule', 'keine Bahn, kein Via, keine Lötfläche; Flächen unter 3 % des Felds'],
  'datasheet-offen': ['gelesene Datenblattgrenzen, für die eine Angabe auf der Platine fehlt', 'nicht geprüft'],
  'datasheet-limit': ['Netzspannung am Pin gegen den gelesenen Datenblattauszug', 'Absolute Maximum des Pins'],
  'vbus-backfeed': ['Spannung an VBUS der USB-Buchse, solange kein Kabel steckt', 'höchstens 0,8 V (vSafe0V)'], 'input-open': ['Eingänge von CMOS-Logik und Gate-Treibern', 'keiner offen'],
  'opamp-open': ['Eingänge ungenutzter Operationsverstärker', 'keiner offen'], 'control-open': ['Freigabe-, Reset- und Schlafeingänge ohne eigenen Pull', 'angeschlossen'], 'pin-max': ['Spannung am Freigabe-Eingang', 'Absolute Maximum des Pins'],
  'pin-cap': ['Kondensatoren an Hilfsspannungs-Anschlüssen (VINT, VCP, V3 …)', 'Wert laut Datenblatt, Warnung unter der Hälfte'], 'fb-open': ['Rückführpin der Regler', 'mit dem Ausgang verbunden'], 'analog-supply': ['Analogversorgung digital versorgter Bausteine', 'angeschlossen'],
  'level-5v': ['Ausgänge an 5 V vor Bausteinen ohne 5-V-feste Eingänge', 'Versorgung des Empfängers + 0,3 V'], 'i2c-rail': ['Schienen der I²C-Pull-ups', 'eine gemeinsame'], 'gate-open': ['Ruhepegel am Gate der MOSFETs', 'ein treibender Baustein oder ein Widerstand'],
  voltages: ['Spannungen der Netze', 'keine – Grundlage der anderen Prüfungen'], 'review-offen': ['Beschaltungsregeln, denen eine Angabe fehlt', 'keine – nicht geprüft']
}
/** Zahl der Regeln, die auf dieser Platine überhaupt etwas zu prüfen hatten – für die „ohne Befund"-Zeile. */
export const REVIEW_RULES = [...INTERPLAY.map(([name]) => name), 'Spannungen', 'Zugang zum Controller', 'Dämpfung am Quarz', 'HF-Weg zur Antenne', 'Versorgung der HF-Verstärker', 'Baugröße gegen Footprint', 'Kapazität am Motortreiber', 'Chip für Chip', 'ESP32-Pinregeln', 'Antennenfeld der Funkmodule', 'Relais, Motoren und Summer am Controller', 'Startpins und Beschaltung der Controller', 'USB-C-Abschluss', 'I²C-Pull-ups', 'LED-Vorwiderstände', 'adressierbare LEDs', 'Quarz-Lastkondensatoren', 'Reglerkondensatoren', 'MOSFET-Gates', 'Reset/Enable', 'Anschlussbelegung', 'Versorgungspins', 'Reglertyp und Freigabe', 'Polung von LEDs und Dioden', 'Freilaufdioden an geschalteten Lasten', 'Ein- und Ausgang der Regler', 'Ladestrom', 'offene Freigabe-Eingänge', 'Bootstrap-Kondensator', 'Kanalart der MOSFETs', 'Gate-Spannung', 'Freilaufdiode an Lastklemmen', 'Z-Diode am Gate', 'Pinfunktionen des Controllers', 'Betriebsart-Pins', 'Bauform gegen Typ', 'Einstellwiderstände und Beschaltung der Regler und Lader', 'Freilaufdiode des Reglers', 'Abblockung am Baustein', 'Nennspannung im Wert gegen das bestellte Teil', 'Verlust im Dämpfungsglied', 'Bootstrap-Diode', 'Umladekondensator der Ladungspumpe', 'Ausgang an Ausgang', 'Sicherung am Netzeingang', 'Reglerausgang mit Toleranz gegen die Verbraucher', 'Einschaltschwelle am Freigabe-Eingang', 'Ansprechschwelle von Komparatoren', 'Begrenzung und Leistung der Z-Dioden', 'Optokoppler', 'Busabschluss', 'Mindestspannung der Bausteine', 'Richtung der Seriendiode', 'Drain und Source von MOSFET-Schaltern', 'Basiswiderstände', 'gekreuzte I²C-, SPI-, CAN- und serielle Leitungen', 'doppelte I²C-Adressen', 'Pull-ups an zu hoher Spannung', '1-Wire-Pull-up', 'Messwiderstand', 'Spulenspannung von Relais', 'Plus und Minus an Steckern', 'Stützkondensatoren je Netz', 'Netze mit einem Anschluss', 'MLCC-Kapazität unter Gleichspannung', 'Rückspeisung über Schutzdioden', 'Logikpegel zwischen Versorgungen', 'ESP32-ADC-Bereich', '0-Ω-Brücken und Widerstandslast', 'Schottky-Sperrstrom', 'Tantal an Steckereingängen', 'Auslastung der Bauteile (Spannung, Strom, Leistung, Gate, Polung)', 'Energiepfad (Einstecken, Sicherungen, Kontakte, Rückspeisung, Verpolung, Reglerreserve)']
/** Regeln, die auf dieser Platine wirklich etwas geprüft haben; vor der ersten Prüfung alle */
export const reviewedRules = (b: Board): string[] => REVIEW_RULES.filter(n => !idleRules.get(b)?.has(n))
/** Nur geprüft, wenn dem Projekt Datenblätter zugeordnet sind (Reiter „Datenblätter“) */
export const REVIEW_RULE_DATASHEET = 'Datenblatt-Grenzwerte (Absolute Maximum)'
