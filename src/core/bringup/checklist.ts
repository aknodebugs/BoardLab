// Inbetriebnahme-Checkliste: Schritt für Schritt von der Sichtprüfung bis zu den Schnittstellen – für die erste
// bestückte Platine. Reine Funktion ohne React; baut auf dem auf, was BoardLab schon weiß:
//   - Spannungsverfolgung (review/voltages.ts): Netznamen, USB-VBUS, Akku, Reglerausgänge, Teiler
//   - Schaltungssimulation (circuit/build.ts): Einspeisungen an den Steckern, Gleichspannung je Netz, Quellenstrom
//   - Verlustleistung je Bauteil (thermal/autoPower.ts), optional die Temperaturen aus der Wärmesimulation
//   - Netzströme der Netzklassen (current/ampacity.ts), Steckerpins mit Rolle (circuit/connectors.ts), Prüfpunkte
// Jeder Sollwert trägt seine Herkunft. Was nicht aus dem Projekt oder einer genannten Quelle stammt, ist als
// „geschätzt" bzw. „Richtwert" gekennzeichnet (estimated = true).
import { isPin } from '../model'
import type { Board, Footprint, Pad, Side, Vec2 } from '../model'
import { isFiducial, isTestPoint } from '../model'
import { classify, type PkgInfo } from '../packages'
import { ohmOf, railVoltage, resolvePart, type PartLibrary } from '../parts/resolve'
import { findSeed } from '../parts/db'
import { diodeDrop, findMuxes, netIndex, netVoltages, padRoles, regulatorNets, regulatorOut, type NetVoltage } from '../review/voltages'
import { emptyConfig, parseOhm, simulateBoard, type CircuitConfig } from '../circuit/build'
import { regRow, vrefOf } from '../sim/models'
import { autoNet, describeConnectors, type ConnInfo } from '../circuit/connectors'
import { ampsFromWatts, autoPowers, effectivePowers, type AutoPower, unproven } from '../thermal/autoPower'
import { netCurrents } from '../current/ampacity'
import { fetNets, isFet, limitCtx } from '../review/derating'
import { polarityFet, switchedNets } from '../review/feeds'
import { isLatching, isSwitchPart, passiveOf } from '../circuit/kinds'
import { simPartOf } from '../sim/translate'
import { espChip, isMcuName } from '../parts/mcuPins'
import { GND_RE } from '../netNames'
import { datasheetVref, datasheetVrefConflict } from '../datasheet/limits'

// ---------------------------------------------------------------- Typen

export type StepStatus = 'open' | 'ok' | 'fail' | 'skip'
/** Gespeicherter Stand der Checkliste im Projekt (Board.bringup) */
export interface BringupState {
  status: Record<string, Exclude<StepStatus, 'open'>>
  /** eigene Messwerte bzw. Notizen je Schritt */
  notes?: Record<string, string>
  /** Zeitpunkt der letzten Änderung (ISO) */
  at?: string
}

/** Messort: Prüfpunkt, Pad oder Bauteilpin */
export interface BringupSpot {
  ref: string
  pad?: string
  net?: string
  /** Klartext, z. B. „TP3", „C12 Pin 1", „J1 Pin A4" */
  label: string
  at?: Vec2
  side?: Side
}
/** Sollwert mit Toleranz und Herkunft */
export interface BringupValue {
  /** Klartext, z. B. „3,30 V ± 5 %" */
  text: string
  nom?: number; min?: number; max?: number
  unit?: string
  /** Toleranz als Text, z. B. „± 5 %" oder „4,75–5,25 V" */
  tol?: string
  /** Herkunft: Simulation, Netzname, Spannungsteiler am Regler, USB-Spezifikation, Bauteilwert … */
  source: string
  /** true: Schätzung bzw. Richtwert (nicht aus Projekt oder Quelle belegt) */
  estimated: boolean
}
export interface BringupStep {
  id: string
  /** was tun */
  text: string
  /** wo messen bzw. hinschauen */
  where: BringupSpot[]
  /** Bezugspunkt (Masse) für Spannungs- und Widerstandsmessungen */
  ref?: BringupSpot
  expect?: BringupValue
  /** was tun bei Abweichung */
  onFail?: string
  /** Herleitung bzw. Zusatzinformation */
  detail?: string[]
  status: StepStatus
  note?: string
}
export interface BringupSection { id: string; title: string; intro?: string; steps: BringupStep[] }
export interface BringupChecklist {
  title: string
  sections: BringupSection[]
  /** Hinweise zur Grundlage (Simulation gelaufen, fehlende Masse …) */
  notes: string[]
  /** erkannte Versorgungsnetze in Versorgungsreihenfolge */
  rails: RailInfo[]
  /** Labornetzteil: Eingang, Spannung, erwarteter Strom, Strombegrenzung */
  supply: SupplyPlan[]
  done: number; total: number
}
/** Versorgungsnetz mit Sollspannung und Herkunft */
export interface RailInfo {
  net: string
  v?: number
  min?: number; max?: number
  source: string
  estimated: boolean
  /** Netz, aus dem es versorgt wird (Regler-Eingang, Sicherung …) */
  from?: string
  /** Bauteil dazwischen (Regler, Sicherung, Diode …) */
  via?: string
  /** Reihenfolge: 0 = Einspeisung von außen */
  depth: number
  /** Einspeisung von außen (Stecker, Batterie, USB) */
  entry: boolean
  /** Simulierte Gleichspannung (V), falls gelaufen */
  sim?: number
  /** Netzname mit Spannung (V), falls vorhanden */
  named?: number
}
export interface SupplyPlan {
  net: string
  v?: number
  vText: string
  vSource: string
  /** erwarteter Ruhestrom (A) */
  amps?: number
  ampsSource: string
  /** empfohlene Strombegrenzung (A) */
  limit?: number
  derivation: string[]
  estimated: boolean
}

export interface BringupOptions {
  pkgs?: Map<string, PkgInfo>
  lib?: PartLibrary
  /** Einstellungen des Messen-Tabs (Einspeisungen an den Steckern …); Standard: Vorschläge von BoardLab */
  cfg?: CircuitConfig
  /** Gleichspannungssimulation ausführen (Standard: ja) */
  simulate?: boolean
  /** eigene Leistungen je Bauteil (W) aus Strom & Wärme; gehen den geschätzten vor */
  powers?: Record<string, number>
  /** Ergebnis der Wärmesimulation je Bauteil (°C, stationär) */
  thermal?: { ref: string; steadyJunction: number; steadyBoard: number }[]
  ambient?: number
  /** gespeicherter Stand (Standard: board.bringup) */
  state?: BringupState
  /** höchstens so viele Bauteile in der Wärmeprüfung (Standard 6) */
  heatTop?: number
}

// ---------------------------------------------------------------- Bezugsspannung einstellbarer Regler
/** top: Bezugsspannung liegt zwischen Ausgang und ADJ (LM317, 1117-ADJ): U = Uref · (1 + Runten/Roben); sonst zwischen FB und GND: U = Uref · (1 + Roben/Runten) */
interface VrefEntry { vref: number; min?: number; max?: number; kind: 'ldo' | 'switcher'; src: string; top?: boolean; /** Aufwärtswandler: Der Eingang liegt unterhalb des Ausgangs */ boost?: boolean }
/** Aus der gemeinsamen Tabelle (sim/models.ts); Typen mit fester Spannung („AMS1117-3.3") haben hier keinen Eintrag */
function vrefEntry(vt: string): VrefEntry | undefined {
  const v = vrefOf(vt), r = regRow(vt); if (!v || !r || !/ADJ/i.test(vt) && regulatorOut(vt) !== undefined) return undefined
  return { vref: v.typ, min: v.min, max: v.max, kind: r.kind === 'ldo' ? 'ldo' : 'switcher', src: v.src + (v.trust === 'richtwert' && !/Richtwert/i.test(v.src) ? ' (Richtwert)' : ''), ...(v.iadj ? { top: true } : {}), ...(r.kind === 'boost' ? { boost: true } : {}) }
}
/** Richtwert, wenn das Datenblatt nicht ausgewertet ist: ± 5 % auf die Sollspannung */
const RAIL_TOL = 0.05
/** Richtwert für Widerstandstoleranz im Teiler, wenn nichts bekannt ist */
const R_TOL = 0.01
/** Richtwert Wirkungsgrad eines Schaltreglers ohne Datenbankeintrag */
const ETA_GUESS = 0.85
/** USB 2.0 Spec 7.2.1, Tab. 7-7: VBUS am Host-Port 4,75–5,25 V */
const USB_VBUS = { min: 4.75, max: 5.25, src: 'USB 2.0 Spec 7.2.1, Tab. 7-7 (4,75–5,25 V am Host-Port)' }

// ---------------------------------------------------------------- Hilfen

/** Netzname nach Versorgung (für einpolige Anschlüsse ohne Spannungsangabe) */
const SUPPLY_NAME = /(^|[_\/+])(V(IN|CC|DD|BAT\w*|BUS|SYS|M|S|SUPPLY|_\w*)|BAT\w*|PWR\w*|POWER\w*|SUPPLY|KL\d+|DC|AKKU|PLUS)([_+\d-]|$)|^\+/i
const prefixOf = (f: Footprint) => (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
const de = (v: number, d = 2) => (+v.toFixed(d)).toLocaleString('de-DE', { maximumFractionDigits: d })
/** Pinname der Kathode einer Diode (Schaltplan): K, C (EasyEDA/LCSC-Symbole), −, Cathode/Kathode */
const isCathodeName = (n: string | undefined) => /^(K|C|-|CATHODE|KATHODE)$/.test(n ?? '')
const rangeText = (x: { min: number; nom: number; max: number }) => x.min === x.max ? fmtV(x.nom) : `${fmtV(x.nom)} (${de(x.min)}–${de(x.max)} V)`
export function fmtV(v: number): string { return `${de(v, Math.abs(v) < 1 ? 3 : 2)} V` }
export function fmtA(a: number): string { return a >= 1 ? `${de(a, 2)} A` : a >= 1e-3 ? `${de(a * 1e3, a < 0.01 ? 1 : 0)} mA` : `${de(a * 1e6, 0)} µA` }
export function fmtW(w: number): string { return w >= 1 ? `${de(w, 2)} W` : `${de(w * 1e3, w < 0.01 ? 1 : 0)} mW` }
export function fmtOhm(o: number): string { return !Number.isFinite(o) ? '∞' : o >= 1e6 ? `${de(o / 1e6, 2)} MΩ` : o >= 1e3 ? `${de(o / 1e3, 2)} kΩ` : `${de(o, 1)} Ω` }
const padOrder = (a: Pad, b: Pad) => a.num.localeCompare(b.num, undefined, { numeric: true })
const realPads = (f: Footprint) => f.pads.filter(p => isPin(p))
const placed = (f: Footprint) => !!f.ref && !f.dnp && !isFiducial(f)

function isLed(f: Footprint, pk: PkgInfo): boolean {
  const t = `${f.value} ${f.lib}`
  return pk.kind === 'chipLED' || pk.kind === 'ledTHT' || pk.kind === 'led5050' && realPads(f).length <= 3 || prefixOf(f) === 'LED' || (prefixOf(f) === 'D' && /LED/i.test(t))
}
const isAddressable = (f: Footprint) => /WS281[1-5]|SK6812|SK6805|APA10[2-6]|NEOPIXEL/i.test(`${f.value} ${f.lib}`)
const isProtection = (f: Footprint) => /TVS|ESD|SMAJ|SMBJ|SMCJ|SMDJ|SMF\d|P6KE|P4SMA|PESD|USBLC|TPD\d|PRTR|SRV05/i.test(`${f.value} ${f.lib}`)
/** bidirektionale Schutzdiode: keine Polung */
const isBidirectional = (f: Footprint) => /\d+CA\b|\dCA$|PESD\w*BA\b|PESD\w*B$|bidirect/i.test(f.value) || /[-_]BI(\b|_|$)/i.test(f.lib)

function isPolarCap(f: Footprint, pk: PkgInfo): boolean {
  if (prefixOf(f) !== 'C' && prefixOf(f) !== 'CP' && prefixOf(f) !== 'TC' && prefixOf(f) !== 'EC') return false
  if (['tantal', 'elecSMD', 'elecTHT'].includes(pk.kind)) return true
  if (/(^|:)CP_|Elec|Tantal|TANT|CASE-[A-E]|POLAR|CAP-SMD_BD|ELKO/i.test(f.lib)) return true
  if (realPads(f).some(p => /^[+-]$/.test(p.num))) return true
  return /tant|elko|elec/i.test(f.value)
}

/** Lage eines Pads gegenüber der Bauteilmitte in Worten (Draufsicht; Unterseite von unten gesehen). */
function corner(f: Footprint, p: Pad): string {
  const ps = realPads(f), cx = ps.reduce((s, q) => s + q.at.x, 0) / ps.length, cy = ps.reduce((s, q) => s + q.at.y, 0) / ps.length
  const dx = (p.at.x - cx) * (f.side === 'bottom' ? -1 : 1), dy = p.at.y - cy
  const ax = Math.abs(dx), ay = Math.abs(dy), m = Math.max(ax, ay) || 1
  const h = ax / m > 0.35 ? (dx < 0 ? 'links' : 'rechts') : '', v = ay / m > 0.35 ? (dy < 0 ? 'oben' : 'unten') : ''
  const where = [h, v].filter(Boolean).join(' ') || 'Mitte'
  return `${where}${f.side === 'bottom' ? ' (Unterseite, von unten gesehen)' : ''}`
}
/** kleinster Mittenabstand benachbarter Pads (mm) */
function minPitch(f: Footprint): number {
  const ps = realPads(f).filter(p => p.type === 'smd')
  let m = Infinity
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
    const a = ps[i], b = ps[j]
    // freiliegendes Masse-Pad (deutlich größer) nicht mitzählen
    if (Math.max(a.size.x * a.size.y, b.size.x * b.size.y) > 4 * Math.min(a.size.x * a.size.y, b.size.x * b.size.y)) continue
    const d = Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y)
    if (d > 1e-3 && d < m) m = d
  }
  return m
}
const hasExposedPad = (f: Footprint) => {
  const ps = realPads(f).filter(p => p.type === 'smd')
  if (ps.length < 5) return false
  const areas = ps.map(p => p.size.x * p.size.y).sort((a, b) => a - b)
  return areas[areas.length - 1] > 6 * areas[Math.floor(areas.length / 2)]
}

// ---------------------------------------------------------------- Widerstandsnetz (nur Widerstände) zwischen Netz und GND

class UF {
  p: number[]
  constructor(n: number) { this.p = Array.from({ length: n }, (_, i) => i) }
  find(a: number): number { while (this.p[a] !== a) { this.p[a] = this.p[this.p[a]]; a = this.p[a] } return a }
  join(a: number, b: number) { this.p[this.find(a)] = this.find(b) }
}
/**
 * Widerstand der Widerstände der Platine zwischen einem Netz und Masse (Ω), wie ihn ein Ohmmeter ohne Halbleiter und
 * Kondensatoren sähe. Sicherungen, Ferrite, Spulen und 0-Ω-Brücken gelten als Verbindung. Infinity: kein Pfad über Widerstände.
 * 0: das Netz ist schon im Entwurf mit Masse verbunden.
 */
export function passiveResistance(board: Board, net: number, isGnd: (n: number) => boolean): number {
  const N = board.nets.length
  const uf = new UF(N + 1)
  const G = N // gemeinsamer Masseknoten
  for (let n = 1; n < N; n++) if (isGnd(n)) uf.join(n, G)
  const res: { a: number; b: number; r: number }[] = []
  for (const f of board.footprints) {
    if (!f.ref || f.dnp) continue
    const ps = realPads(f)
    const nets = [...new Set(ps.map(p => p.net).filter(Boolean))]
    if (nets.length !== 2) continue
    const p = prefixOf(f)
    const ohm = ohmOf(f)
    if (p === 'F' || p === 'FB' || p === 'JP' || (p === 'L' && !/coupled|trafo|transformer/i.test(f.lib)) || ((p === 'R' || p === 'RN') && ohm !== undefined && ohm <= 0.5)) uf.join(nets[0], nets[1])
    else if ((p === 'R') && ohm && ohm > 0.5) res.push({ a: nets[0], b: nets[1], r: ohm })
  }
  const s = uf.find(net), g = uf.find(G)
  if (s === g) return 0
  // Knoten = Wurzeln; nur die Komponente, die s mit Widerständen erreicht
  const adj = new Map<number, { o: number; g: number }[]>()
  for (const e of res) {
    const a = uf.find(e.a), b = uf.find(e.b)
    if (a === b) continue
    if (!adj.has(a)) adj.set(a, []); if (!adj.has(b)) adj.set(b, [])
    adj.get(a)!.push({ o: b, g: 1 / e.r }); adj.get(b)!.push({ o: a, g: 1 / e.r })
  }
  const seen = new Set([s]), q = [s]
  while (q.length) { const x = q.pop()!; for (const { o } of adj.get(x) ?? []) if (!seen.has(o)) { seen.add(o); q.push(o) } }
  if (!seen.has(g)) return Infinity
  const nodes = [...seen].filter(x => x !== g)
  const idx = new Map(nodes.map((x, i) => [x, i]))
  const n = nodes.length
  if (n > 600) return NaN
  const A = Array.from({ length: n }, () => new Float64Array(n + 1))
  for (const x of nodes) {
    const i = idx.get(x)!
    for (const { o, g: gg } of adj.get(x) ?? []) {
      A[i][i] += gg
      const j = idx.get(o)
      if (j !== undefined) A[i][j] -= gg
    }
  }
  A[idx.get(s)!][n] = 1 // 1 A einspeisen
  // Gauß mit Spaltenpivot; Knoten ohne Verbindung zur Masse (schwebend) bekommen eine winzige Ableitung
  for (let i = 0; i < n; i++) if (A[i][i] === 0) A[i][i] = 1e-12
  for (let c = 0; c < n; c++) {
    let piv = c
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r
    if (piv !== c) { const t = A[c]; A[c] = A[piv]; A[piv] = t }
    const d = A[c][c]
    if (Math.abs(d) < 1e-30) continue
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / d
      if (f) for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k]
    }
  }
  const x = new Float64Array(n)
  for (let r = n - 1; r >= 0; r--) {
    let sum = A[r][n]
    for (let k = r + 1; k < n; k++) sum -= A[r][k] * x[k]
    x[r] = A[r][r] ? sum / A[r][r] : 0
  }
  return x[idx.get(s)!]
}

// ---------------------------------------------------------------- Analyse

interface Reg {
  f: Footprint
  kind: 'ldo' | 'switcher' | 'psu' | 'unknown'
  out?: number          // Ausgangsnetz
  inp?: number          // Eingangsnetz
  v?: number
  min?: number; max?: number
  src: string
  estimated: boolean
  eta?: number
}

interface Ctx {
  board: Board
  pkgs: Map<string, PkgInfo>
  lib: PartLibrary
  isGnd: (n: number) => boolean
  volts: Map<number, NetVoltage>
  sim?: { volts: Map<string, number>; srcAmps: Map<string, number>; power: Record<string, number>; why: Map<string, string>; /** Spannung der Einspeisungen */ src: Map<string, number> }
  conns: ConnInfo[]
  regs: Reg[]
}

/** Messorte für ein Netz: Prüfpunkt vor Kondensatorpin (gegen GND) vor Reglerpin vor Steckerpin vor beliebigem Pad. */
function spotsFor(c: Ctx, net: number, near?: Footprint, max = 2): { where: BringupSpot[]; ref?: BringupSpot } {
  const b = c.board
  const name = b.nets[net]
  const spot = (f: Footprint, p: Pad, label?: string): BringupSpot => ({ ref: f.ref, pad: p.num, net: b.nets[p.net], label: label ?? `${f.ref} Pin ${p.num}`, at: p.at, side: f.side })
  const out: BringupSpot[] = []
  let ref: BringupSpot | undefined
  const tps = b.footprints.filter(f => isTestPoint(f) && f.pads.some(p => p.net === net))
  for (const f of tps) out.push(spot(f, f.pads.find(p => p.net === net)!, f.ref))
  const gndTp = b.footprints.find(f => isTestPoint(f) && f.pads.some(p => c.isGnd(p.net)))
  if (gndTp) ref = spot(gndTp, gndTp.pads.find(p => c.isGnd(p.net))!, gndTp.ref)
  // Kondensatoren direkt zwischen Netz und GND – der Gegenpin ist der beste Massebezug
  const caps = b.footprints.filter(f => placed(f) && prefixOf(f) === 'C' && realPads(f).length === 2 && realPads(f).some(p => p.net === net) && realPads(f).some(p => c.isGnd(p.net)))
  const dist = (f: Footprint) => near ? Math.hypot(f.at.x - near.at.x, f.at.y - near.at.y) : 0
  caps.sort((x, y) => dist(x) - dist(y) || x.ref.localeCompare(y.ref, undefined, { numeric: true }))
  if (out.length < max && caps.length) {
    const f = caps[0], p = realPads(f).find(q => q.net === net)!, g = realPads(f).find(q => c.isGnd(q.net))!
    out.push(spot(f, p))
    if (!ref) ref = spot(f, g, `${f.ref} Pin ${g.num} (GND)`)
  }
  if (out.length < max && near) {
    const p = realPads(near).filter(q => q.net === net).sort(padOrder)[0]
    if (p) out.push(spot(near, p))
  }
  if (out.length < max) {
    for (const cn of c.conns) {
      const pin = cn.pins.find(x => x.net === name)
      if (pin) { const f = b.footprints.find(x => x.ref === cn.ref); const p = f && f.pads.find(q => q.num === pin.pad); if (f && p) { out.push(spot(f, p, `${f.ref} Pin ${p.num}${pin.label && pin.label !== name ? ` (${pin.label})` : ''}`)); break } }
    }
  }
  if (!out.length) {
    const f = b.footprints.find(x => placed(x) && x.pads.some(p => p.net === net))
    const p = f?.pads.filter(q => q.net === net).sort(padOrder)[0]
    if (f && p) out.push(spot(f, p))
  }
  if (!ref) {
    const f = b.footprints.find(x => placed(x) && prefixOf(x) === 'C' && x.pads.some(p => c.isGnd(p.net)))
      ?? b.footprints.find(x => placed(x) && x.pads.some(p => c.isGnd(p.net)))
    const p = f?.pads.find(q => c.isGnd(q.net))
    if (f && p) ref = spot(f, p, `${f.ref} Pin ${p.num} (GND)`)
  }
  return { where: out.slice(0, max), ref }
}

/** Regler finden: Bauteildatenbank, Festspannung aus dem Typ, einstellbare über ihren Teiler an FB. */
function findRegulators(c: Ctx): Reg[] {
  const b = c.board
  const regs: Reg[] = []
  for (const f of b.footprints) {
    if (!placed(f) || !/^(U|IC|VR|PS|REG|N)$/.test(prefixOf(f))) continue
    const seed = findSeed(f.value, f.props.LibRef ?? '', f.lib)
    const vt = `${f.value} ${f.props.LibRef ?? ''}`
    let vref: VrefEntry | undefined = vrefEntry(vt)
    // Datenblatt-Auszug des Projekts (Reiter „Datenblätter“): eindeutig gelesene Referenzspannung ersetzt den Tabellenwert samt Herkunft
    const dsv = datasheetVref(b, f)
    if (dsv && (vref || (dsv.symbol === 'VFB' && (seed?.cls === 'switcher' || seed?.cls === 'ldo')))) {
      vref = { kind: vref?.kind ?? (seed?.cls === 'ldo' ? 'ldo' : 'switcher'), top: vref?.top, boost: vref?.boost, vref: dsv.vref, min: dsv.min, max: dsv.max, src: dsv.label }
    }
    const fixed = seed?.vout ?? (seed?.cls === 'ldo' || seed?.cls === 'switcher' || /regulator|regler|LDO/i.test(`${f.lib} ${f.props.Description ?? ''}`) ? regulatorOut(f.value) ?? regulatorOut(f.props.LibRef ?? '') : undefined)
    if (!seed || !['ldo', 'switcher', 'psu'].includes(seed.cls)) if (!vref && fixed === undefined) continue
    const kind: Reg['kind'] = seed && ['ldo', 'switcher', 'psu'].includes(seed.cls) ? seed.cls as Reg['kind'] : vref ? vref.kind : 'unknown'
    const roles = padRoles(b, f)
    // Ein- und Ausgang wie in Simulation, Wärme und Prüfungen; was dort offen bleibt, sucht die Liste über Teiler und Drossel
    const rn = regulatorNets(b, f, c.isGnd, roles)
    const pads = realPads(f)
    const touched = [...new Set(pads.map(p => p.net).filter(n => n && !c.isGnd(n)))]
    const reg: Reg = { f, kind, src: '', estimated: true, eta: seed?.efficiency }
    // Ausgang über die Pinrolle
    const outRole = pads.find(p => p.net && /^(OUT|VOUT|VO|OUTPUT)$/.test(roles.get(p.num) ?? ''))
    const inRole = pads.find(p => p.net && /^(IN|VIN|VI|INPUT)$/.test(roles.get(p.num) ?? ''))
    if (vref) {
      // Teiler: Netz an einem Pin, das genau zwei Widerstände hat – einer zum Ausgang, einer nach Masse
      // Pins mit FB/ADJ im Netz- oder Pinnamen zuerst; ohne solche muss der obere Widerstand an einer bekannten Spannung
      // oder hinter der Speicherdrossel liegen (sonst wäre es z. B. der Teiler am Freigabe-Pin EN)
      const fbNets = touched.filter(n => /FB|ADJ/i.test(b.nets[n]) || pads.some(p => p.net === n && /^(FB|VFB|ADJ)$/.test(roles.get(p.num) ?? '')))
      const viaL = (o: number) => b.footprints.some(x => placed(x) && prefixOf(x) === 'L' && realPads(x).some(p => p.net === o) && realPads(x).some(p => touched.includes(p.net)))
      for (const n of fbNets.length ? fbNets : touched) {
        const rs = b.footprints.filter(x => placed(x) && prefixOf(x) === 'R' && realPads(x).length === 2 && realPads(x).some(p => p.net === n))
        if (rs.length < 2) continue
        // mehrere Widerstände nebeneinander (Feinabgleich) zählen als Parallelschaltung; oben müssen alle am selben Netz liegen
        const far = (r: Footprint) => realPads(r).find(p => p.net !== n)?.net
        const bots = rs.filter(r => { const o = far(r); return !!o && c.isGnd(o) }), tops = rs.filter(r => { const o = far(r); return !!o && !c.isGnd(o) })
        const outNet = tops.length ? far(tops[0]) : undefined
        if (!bots.length || !outNet || tops.some(r => far(r) !== outNet)) continue
        const par = (list: Footprint[]) => { let g = 0; for (const r of list) { const o = ohmOf(r); if (!o) return undefined; g += 1 / o } return 1 / g }
        const top = { ref: tops.map(r => r.ref).join('‖') }, bot = { ref: bots.map(r => r.ref).join('‖') }
        const rt = par(tops), rb = par(bots)
        if (!outNet || !rt || !rb) continue
        if (!fbNets.length && !c.volts.has(outNet) && !viaL(outNet)) continue
        // Verhältnis über dem Bezug: FB-Typ Roben/Runten, ADJ-Typ (Bezug zwischen OUT und ADJ) Runten/Roben
        const [ra, rbb] = vref.top ? [rb, rt] : [rt, rb]
        const k = 1 + ra / rbb
        const v = vref.vref * k
        const kMin = 1 + ra * (1 - R_TOL) / (rbb * (1 + R_TOL)), kMax = 1 + ra * (1 + R_TOL) / (rbb * (1 - R_TOL))
        reg.out = outNet; reg.v = v
        if (vref.min !== undefined && vref.max !== undefined) { reg.min = vref.min * kMin; reg.max = vref.max * kMax }
        else { reg.min = v * (1 - 0.02) * kMin / k; reg.max = v * (1 + 0.02) * kMax / k }
        reg.src = `Spannungsteiler am Regler ${f.ref}: ${top.ref} ${fmtOhm(rt)} / ${bot.ref} ${fmtOhm(rb)} an ${vref.top ? 'ADJ' : 'FB'}, U = ${de(vref.vref, 3)} V · (1 + ${vref.top ? `${bot.ref}/${top.ref}` : `${top.ref}/${bot.ref}`}) = ${fmtV(v)}; ${vref.src}`
        reg.src += vref.min !== undefined ? `; Widerstände ± ${R_TOL * 100} % angenommen` : `; Toleranz Richtwert (± 2 % auf FB, Widerstände ± ${R_TOL * 100} % angenommen)`
        reg.estimated = true
        break
      }
    }
    if (reg.out === undefined && fixed !== undefined) {
      const out = rn?.out ?? outRole?.net ?? touched.find(n => { const nv = c.volts.get(n); return nv !== undefined && Math.abs(nv.v - fixed) < 0.06 }) ?? touched.find(n => railVoltage(b.nets[n]) !== undefined && Math.abs(railVoltage(b.nets[n])! - fixed) < 0.06)
      if (out) { reg.out = out; reg.v = fixed; reg.min = fixed * (1 - RAIL_TOL); reg.max = fixed * (1 + RAIL_TOL); reg.src = `Festspannungsregler ${f.ref} (${f.value}): ${fmtV(fixed)} aus der Typbezeichnung${seed?.vout ? ' bzw. Bauteildatenbank' : ''}; Toleranz ± 5 % Richtwert`; reg.estimated = true }
    }
    // Ausgang über eine Speicherdrossel (Schaltregler): Netz am Pin → L → benanntes Netz
    if (reg.out === undefined && kind === 'switcher' && rn?.out !== undefined && c.volts.has(rn.out)) reg.out = rn.out
    if (reg.out === undefined && kind === 'switcher') {
      for (const n of touched) {
        const l = b.footprints.find(x => placed(x) && prefixOf(x) === 'L' && realPads(x).some(p => p.net === n))
        const o = l && realPads(l).find(p => p.net !== n)?.net
        if (o && railVoltage(b.nets[o]) !== undefined) { reg.out = o; break }
      }
    }
    if (reg.out === undefined) continue
    // Eingang: Pinrolle, sonst ein berührtes Versorgungsnetz mit höherer bekannter Spannung, sonst ein Netz mit „IN"-artigem Namen
    const outV = reg.v ?? c.volts.get(reg.out)?.v
    // Aufwärtswandler: Eingang = Netz mit der höchsten bekannten Spannung unterhalb des Ausgangs, ohne Schaltknoten (über die Drossel erreicht)
    const boostIn = vref?.boost && outV !== undefined
      ? touched.filter(n => n !== reg.out && c.volts.get(n) && !/^(Teiler|Schaltknoten|über L)/.test(c.volts.get(n)!.how) && c.volts.get(n)!.v > 0 && c.volts.get(n)!.v < outV && !/FB|SW|LX|BOOT|BST|COMP|RT|SS|PG/i.test(b.nets[n])).sort((x, y) => c.volts.get(y)!.v - c.volts.get(x)!.v)[0]
      : undefined
    reg.inp = rn?.inp ?? inRole?.net ?? boostIn
      ?? touched.filter(n => n !== reg.out && (c.volts.get(n)?.v ?? -1) > (outV ?? 0) && !/FB|SW|LX|BOOT|BST|COMP|RT|SS|PG/i.test(b.nets[n])).sort((x, y) => (c.volts.get(y)?.v ?? 0) - (c.volts.get(x)?.v ?? 0))[0]
      ?? touched.find(n => n !== reg.out && /VIN|_IN|IN_|^IN|VCC|VBAT|VBUS|KL\d|PWR|SUPPLY|VSYS|VMUX|V_MUX/i.test(b.nets[n]) && !/FB|SW|LX|BOOT|BST|COMP|RT|SS|PG|EN$/i.test(b.nets[n]))
    if (reg.inp === reg.out) reg.inp = undefined
    regs.push(reg)
  }
  return regs
}

/** Gleichspannungssimulation: Spannung je Netz am Ende des Fensters, Strom je Einspeisung (Mittel des letzten Viertels). */
function runSim(board: Board, pkgs: Map<string, PkgInfo>, lib: PartLibrary, cfg: CircuitConfig): Ctx['sim'] | undefined {
  try {
    const s = simulateBoard(board, pkgs, lib, cfg)
    if (s.result.failed > 0) return undefined
    const last = s.result.t.length - 1
    const volts = new Map<string, number>()
    for (const [name, node] of s.built.netNode) if (!name.startsWith('~')) volts.set(name, s.result.v[node][last])
    volts.set(s.built.ground, 0)
    const srcAmps = new Map<string, number>()
    s.built.circuit.elems.forEach((e, k) => {
      if (e.t !== 'V' || !e.ref.startsWith('Quelle ')) return
      const a = s.result.i[k]; if (!a) return
      const from = Math.floor(a.length * 0.75)
      let sum = 0; for (let j = from; j < a.length; j++) sum += a[j]
      srcAmps.set(e.ref.slice(7), Math.abs(sum / Math.max(1, a.length - from)))
    })
    const why = new Map<string, string>(), src = new Map(s.built.ext.filter(x => x.applied.role === 'source').map(x => [x.net, x.applied.value]))
    for (const x of s.built.ext) if (x.applied.role === 'source') why.set(x.net, x.suggested ? x.why : `im Messen-Tab als Quelle mit ${fmtV(x.applied.value)} eingestellt`)
    if (!srcAmps.size) return undefined
    return { volts, srcAmps, power: s.power, why, src }
  } catch { return undefined }
}

// ---------------------------------------------------------------- Checkliste

export function bringupChecklist(board: Board, opts: BringupOptions = {}): BringupChecklist {
  const pkgs = opts.pkgs ?? new Map(board.footprints.map(f => [f.ref, classify(f)]))
  const lib = opts.lib ?? {}
  const vt = netVoltages(board)
  const isGnd = (n: number) => n > 0 && (GND_RE.test(board.nets[n]) || railVoltage(board.nets[n]) === 0)
  const notes: string[] = []
  const connFps = board.footprints.filter(f => placed(f) && pkgs.get(f.ref) && !isTestPoint(f) && (/^(J|X|CN|P|BT|CON|USB)$/.test(prefixOf(f)) || ['connector', 'terminal', 'header', 'socket', 'usb', 'jack', 'rj45', 'xt', 'battery'].includes(pkgs.get(f.ref)!.kind)))
  let conns: ConnInfo[] = []
  try { conns = describeConnectors(board, connFps.map(f => ({ f, pk: pkgs.get(f.ref)! })), isGnd, parseOhm) } catch { conns = [] }
  const c: Ctx = { board, pkgs, lib, isGnd, volts: vt, conns, regs: [] }
  if (!board.nets.some((n, i) => i > 0 && isGnd(i))) notes.push('Kein Massenetz gefunden (GND, VSS, 0V …) – Messungen gegen Masse lassen sich nicht zuordnen.')
  if (opts.simulate !== false) {
    c.sim = runSim(board, pkgs, lib, opts.cfg ?? emptyConfig())
    notes.push(c.sim ? `Gleichspannungssimulation gelaufen (Einspeisung: ${[...c.sim.srcAmps.keys()].join(', ')}). Simulierte Werte gelten für das Modell ohne Firmware und ohne angeschlossene Verbraucher.`
      : 'Keine Simulation verwertbar (keine Einspeisung erkannt oder Rechnung nicht konvergiert) – Sollwerte stammen aus Netznamen, Reglern und Teilern. Eine Einspeisung lässt sich im Messen-Tab unter „Anschlüsse" festlegen.')
  }
  c.regs = findRegulators(c)
  for (const g of c.regs) { const t = datasheetVrefConflict(board, g.f); if (t) notes.push(t) }

  // ---------- Versorgungsnetze ----------
  const rails = new Map<number, RailInfo>()
  const muxes = findMuxes(board), lc = limitCtx(board, { volts: vt, lib }), switched = switchedNets(lc)
  const given = new Map(Object.entries(board.netVolts ?? {}).map(([k, x]) => [netIndex(board, k), x] as const).filter(([n]) => n > 0))
  const seriesHow = (how: string) => /^über (F|FB|JP|R|Q|T)\w* von /.test(how)
  for (const [n, nv] of vt) {
    if (!n || isGnd(n) || nv.v <= 0) continue
    if (/^(Teiler|Schaltknoten) /.test(nv.how) || /^über L\d/i.test(nv.how)) continue // Rückkopplungs- und Schaltknoten sind keine Versorgung
    if (/(^|_)(SW|LX|BOOT|BST|FB)(\d|_|$)/i.test(board.nets[n]) && nv.how !== 'Netzname') continue
    const named = railVoltage(board.nets[n])
    const r: RailInfo = { net: board.nets[n], v: nv.v, source: '', estimated: true, depth: 99, entry: false, named }
    if (nv.how === 'Netzname') { r.source = `Netzname „${board.nets[n]}"`; r.min = nv.v * (1 - RAIL_TOL); r.max = nv.v * (1 + RAIL_TOL) }
    else if (given.has(n)) { const x = given.get(n)!; r.v = x.nom; r.min = x.min; r.max = x.max; r.estimated = false; r.source = `${x.source === 'plan' ? 'Entwurfsplan' : 'Angabe des Nutzers'}: ${rangeText(x)}` }
    else if (/^USB-VBUS/.test(nv.how)) { r.source = `${nv.how}; ${USB_VBUS.src}`; r.min = USB_VBUS.min; r.max = USB_VBUS.max; r.estimated = false; r.entry = true }
    else if (/^Akku/.test(nv.how)) { r.source = nv.how; r.entry = true; r.min = undefined; r.max = nv.v }
    else if (seriesHow(nv.how)) { const m = nv.how.match(/^über (\S+) von (.+)$/); r.source = `über ${m?.[1]} aus ${m?.[2]}`; r.from = m?.[2]; r.via = m?.[1]; if (nv.min !== undefined) { r.v = nv.nom; r.min = Math.min(nv.min, nv.v); r.max = Math.max(nv.min, nv.v) } else { r.min = nv.v * (1 - RAIL_TOL); r.max = nv.v * (1 + RAIL_TOL) } }
    else if (/^Umschalter /.test(nv.how)) {
      // Ausgang eines Power-Mux: folgt der höheren Eingangsspannung; Band nur als Richtwert, Eingang und Schalter im Quelltext
      const mx = muxes.find(m => m.out === n)
      const hi = mx && mx.ins.map(i => ({ i, v: vt.get(i)?.v ?? 0 })).sort((x, y) => y.v - x.v)[0]
      r.source = `${nv.how}; Toleranz Richtwert (± 5 %)`; r.via = mx?.f.ref; r.from = hi && hi.v > 0 ? board.nets[hi.i] : undefined
      r.min = nv.v * (1 - RAIL_TOL); r.max = nv.v * (1 + RAIL_TOL)
    }
    else if (/ über D/.test(nv.how)) { const d = nv.refs?.[0]; const fd = board.footprints.find(f => f.ref === d); const an = fd && realPads(fd).map(p => p.net).find(x => x !== n); r.source = `${nv.how.replace(/^.*? über /, 'über ')} (Flussspannung geschätzt)`; r.from = an ? board.nets[an] : undefined; r.via = d; r.min = Math.max(0, nv.v - 0.3); r.max = nv.v + 0.4 }
    else r.source = nv.how
    rails.set(n, r)
  }
  // Regler: Teiler oder Festspannung geht vor dem Netznamen (Herkunft beides)
  for (const g of c.regs) {
    if (g.out === undefined) continue
    const name = board.nets[g.out]
    const r = rails.get(g.out) ?? { net: name, source: '', estimated: true, depth: 99, entry: false, named: railVoltage(name) }
    if (g.v !== undefined) {
      const byName = r.named !== undefined ? ` · Netzname „${name}": ${fmtV(r.named)}` : ''
      r.v = g.v; r.min = g.min; r.max = g.max; r.source = g.src + byName; r.estimated = g.estimated
    } else if (!r.source) r.source = `Ausgang ${g.f.ref}`
    r.via = g.f.ref
    r.from = g.inp !== undefined ? board.nets[g.inp] : undefined
    rails.set(g.out, r)
    // Hinter dem Ausgang ohne Spannungsfall (0-Ω-Brücke, Sicherung, Ferrit): dieselbe Spannung. Der Wert aus dem Regler geht dem
    // Netznamen vor (der Name bleibt in der Herkunft); eine Abweichung über 5 % wird als Hinweis gemeldet.
    if (g.v === undefined) continue
    for (const f of board.footprints) {
      if (!placed(f)) continue
      const ps = realPads(f), nets = [...new Set(ps.map(p => p.net).filter(Boolean))]
      if (nets.length !== 2 || !nets.includes(g.out)) continue
      const pf = prefixOf(f), ohm = ohmOf(f)
      if (!(pf === 'F' || pf === 'FB' || pf === 'JP' || (pf === 'R' && ohm !== undefined && ohm <= 0.5))) continue
      const o = nets.find(x => x !== g.out)!
      const ro = rails.get(o)
      if (isGnd(o) || c.regs.some(h => h.out === o) || (ro && (ro.entry || !/^(Netzname|über )/.test(ro.source)))) continue
      const nm = railVoltage(board.nets[o])
      const byName = nm !== undefined ? ` · Netzname „${board.nets[o]}": ${fmtV(nm)}` : ''
      if (nm !== undefined && Math.abs(nm - g.v) > RAIL_TOL * g.v) notes.push(`Netzname „${board.nets[o]}" nennt ${fmtV(nm)}, der Regler ${g.f.ref} liefert laut Teiler ${fmtV(g.v)} (über ${f.ref}) – Netzname oder Teiler stimmt nicht.`)
      rails.set(o, { net: board.nets[o], v: g.v, min: g.min, max: g.max, source: `${g.src} · über ${f.ref} (${pf === 'R' ? 'Brücke' : pf === 'F' ? 'Sicherung' : 'Längsglied'} ohne Spannungsfall)${byName}`, estimated: g.estimated, depth: 99, entry: false, named: nm, via: f.ref, from: board.nets[g.out] })
    }
  }
  // Einspeisungen aus der Simulation (Stecker mit Quelle). Der Ausgang eines Reglers auf der Platine ist keine: Er wird gemessen, nicht gespeist
  const fedOnBoard = new Set(c.regs.map(g => g.out))
  if (c.sim) for (const [net, why] of c.sim.why) {
    const n = board.nets.indexOf(net); if (n <= 0) continue
    const r = rails.get(n) ?? { net, v: c.sim.volts.get(net), source: why, estimated: true, depth: 0, entry: true, named: railVoltage(net) }
    if ((switched.has(n) || fedOnBoard.has(n)) && !/eingestellt/.test(why)) continue
    r.entry = true; r.from = undefined; r.via = undefined
    if (r.v === undefined) r.v = c.sim.volts.get(net) ?? c.sim.src.get(net)
    if (/USB 2\.0/.test(why)) { r.min = USB_VBUS.min; r.max = USB_VBUS.max; r.estimated = false; r.source = `${why.replace(/ – als Einspeisung.*$/, '')}; ${USB_VBUS.src}` }
    else if (!given.has(n) && !/^Netzname/.test(r.source) || /eingestellt/.test(why)) r.source = why
    rails.set(n, r)
  }
  // Einspeisepunkte ohne bekannte Spannung: einpolige Anschlüsse (Bolzen), Steckerpins mit Versorgungsrolle, Netzklassen mit Strom
  const currents = netCurrents(board)
  for (const f of board.footprints) {
    if (!placed(f) || !/^(J|X|CN|P|BT|CON)$/.test(prefixOf(f))) continue
    const ps = realPads(f)
    // Bolzen und Lötösen: am Namen oder an der Größe erkennbar. Ein einzelner Messstift am Signal DA0 ist keine Einspeisung.
    if (ps.length === 1 && !(Math.min(ps[0].size.x, ps[0].size.y) >= 3 || SUPPLY_NAME.test(board.nets[ps[0].net] ?? ''))) continue
    if (ps.length === 1 && ps[0].net && !isGnd(ps[0].net) && !/^unconnected-/i.test(board.nets[ps[0].net]) && !rails.has(ps[0].net)) rails.set(ps[0].net, { net: board.nets[ps[0].net], source: `Einspeisepunkt ${f.ref} (${f.value}) – Spannung nicht im Projekt angegeben`, estimated: true, depth: 0, entry: true })
  }
  for (const cn of conns) for (const p of cn.pins) {
    const n = board.nets.indexOf(p.net)
    if (n > 0 && !isGnd(n) && (p.role === 'power' || p.role === 'bat' || p.role === 'vbus') && !rails.has(n) && !/^unconnected-/i.test(p.net)) {
      // Batteriehalter mit genau einem Pluspol gegen Masse: Nennspannung der Zelle (auch ohne Simulation)
      const bat = p.role === 'bat' && cn.pins.some(x => x.gnd) && new Set(cn.pins.filter(x => x.role === 'bat').map(x => x.net)).size === 1 ? cn.battery : undefined
      rails.set(n, { net: p.net, v: bat?.v, source: bat ? `Batterie an ${p.ref} – ${bat.why}` : `${p.label} an ${p.ref} – Spannung nicht im Projekt angegeben`, estimated: true, depth: 0, entry: true })
    }
  }
  for (const [n, cur] of currents) if (!isGnd(n) && !rails.has(n) && cur.current > 0 && board.nets[n]) rails.set(n, { net: board.nets[n], source: `Netzklasse mit ${de(cur.current, 2)} A Netzstrom – Spannung nicht im Projekt angegeben`, estimated: true, depth: 99, entry: false })
  // Reglereingänge ohne Spannung ebenfalls als Versorgung führen
  for (const g of c.regs) if (g.inp !== undefined && !rails.has(g.inp)) rails.set(g.inp, { net: board.nets[g.inp], source: `Eingang von ${g.f.ref} – Spannung nicht im Projekt angegeben`, estimated: true, depth: 99, entry: false })
  // Einspeisung: Netz am Stecker ohne Quelle auf der Platine (nur benannte Spannungen und solche ohne Herkunft)
  // Geschaltete Ausgänge (Drain, Kollektor, Treiberausgang) sind nie eine Einspeisung: Ein Netzteil dort treibt Strom rückwärts durch die Body-Diode
  for (const [n, r] of rails) {
    if (switched.has(n)) { if (!r.source.includes('eingestellt')) r.entry = false; continue }
    if (r.entry || r.from || fedOnBoard.has(n)) continue
    if (conns.some(cn => cn.pins.some(p => p.net === r.net))) r.entry = true
  }
  // Abgriff nur über Widerstände (Messteiler der Akkuspannung auf dem Stecker): gemessen wird dort, gespeist nicht
  for (const [n, r] of rails) {
    if (!r.entry || /eingestellt|USB/.test(r.source)) continue
    const at = board.footprints.filter(f => placed(f) && !isTestPoint(f) && !connFps.includes(f) && realPads(f).some(p => p.net === n) && !(prefixOf(f) === 'C' && realPads(f).some(p => isGnd(p.net))))
    const rs = at.filter(f => passiveOf(simPartOf(board, f, pkgs.get(f.ref))) === 'R' && (ohmOf(f) ?? 0) > 100 && realPads(f).length === 2), far = (f: Footprint) => realPads(f).find(p => p.net !== n)?.net ?? 0
    // Davor liegt eine bekannte Versorgung oder, bei einem Teiler nach Masse, ein Netz, das wie eine heißt (BAT hinter dem Verpolschutz)
    const split = r.named === undefined && rs.some(f => isGnd(far(f)))
    const top = rs.find(f => { const o = rails.get(far(f)); return !isGnd(far(f)) && (o ? o.entry || fedOnBoard.has(far(f)) : split && SUPPLY_NAME.test(board.nets[far(f)] ?? '')) })
    if (!top || at.length > rs.length) continue
    const up = rails.get(far(top)) ?? { net: board.nets[far(top)], v: undefined, min: undefined, max: undefined }, bot = rs.find(f => isGnd(far(f))), a = ohmOf(top)!, b = bot && ohmOf(bot)
    r.entry = false; r.from = up.net; r.via = top.ref; r.estimated = true
    r.source = b ? `Teiler ${top.ref}/${bot!.ref} an ${up.net}` : `über ${top.ref} an ${up.net}`
    if (b && up.v !== undefined) { const k = b / (a + b); r.v = up.v * k; r.min = up.min !== undefined ? up.min * k : undefined; r.max = up.max !== undefined ? up.max * k : undefined } else if (b) r.v = undefined
  }
  // Versorgungsreihenfolge: von den Einspeisungen aus über Längsglieder (Sicherung, Ferrit, 0 Ω, Diode in Flussrichtung) und Regler
  const edges: { a: number; b: number; via: string; dir: boolean }[] = []
  for (const f of board.footprints) {
    if (!placed(f)) continue
    const ps = realPads(f), nets = [...new Set(ps.map(p => p.net).filter(Boolean))]
    if (nets.length !== 2 || nets.some(isGnd)) continue
    const p = prefixOf(f), ohm = ohmOf(f)
    if (p === 'F' || p === 'FB' || p === 'JP' || ((p === 'R') && ohm !== undefined && ohm <= 0.5)) edges.push({ a: nets[0], b: nets[1], via: f.ref, dir: false })
    else if (p === 'D' && !isLed(f, pkgs.get(f.ref) ?? classify(f)) && !isProtection(f) && ps.length === 2) {
      const roles = padRoles(board, f)
      const k = ps.find(x => /^(K|C|-)$/i.test(x.num) || isCathodeName(roles.get(x.num))) ?? ps.slice().sort(padOrder)[0]
      const a = ps.find(x => x !== k)!
      if (a.net && k.net) edges.push({ a: a.net, b: k.net, via: f.ref, dir: true })
    }
  }
  for (const g of c.regs) if (g.inp !== undefined && g.out !== undefined) edges.push({ a: g.inp, b: g.out, via: g.f.ref, dir: true })
  for (const m of muxes) for (const i of m.ins) edges.push({ a: i, b: m.out, via: m.f.ref, dir: true })
  // Verpolschutz: von Drain nach Source; High-Side-Schalter: von der Versorgung an den geschalteten Ausgang
  for (const f of board.footprints) {
    if (!placed(f) || !isFet(lc, f)) continue
    const x = fetNets(lc, f); if (!x.d || !x.s || x.d === x.s || isGnd(x.d) || isGnd(x.s)) continue
    if (polarityFet(lc, f, x.d) !== undefined) edges.push({ a: x.d, b: x.s, via: f.ref, dir: true }); else if (switched.has(x.d)) edges.push({ a: x.s, b: x.d, via: f.ref, dir: true })
  }
  // Kette Klemme → Sicherung → Verpolschutz → Schiene: Eingespeist wird nur am Anfang. Was dahinter an einer Klemme liegt, ist ein Abgang.
  // USB, Akku und im Messen-Tab eingestellte Quellen bleiben eigene Einspeisungen.
  {
    const own = (n: number, r: RailInfo) => /eingestellt|USB 2\.0|USB-VBUS/.test(r.source) || !!vt.get(n)?.sources.some(s => s.kind === 'usb' || s.kind === 'batterie'), list = [...rails].filter(([, r]) => r.entry)
    const cut = new Set(board.footprints.filter(f => prefixOf(f) === 'JP' && /open|offen/i.test(`${f.value} ${f.lib}`)).map(f => f.ref)), way = edges.filter(e => !cut.has(e.via))
    // Die Klemme davor kann ein Netz ohne sprechenden Namen und ohne Spannung sein: von der Einspeisung aus rückwärts suchen, nicht über Regler
    const regRefs = new Set(c.regs.map(g => g.f.ref))
    for (const [n, r] of [...list]) {
      if (own(n, r)) continue
      const back = new Set([n])
      for (const x of back) for (const e of way) if (!regRefs.has(e.via)) { if (e.b === x) back.add(e.a); else if (!e.dir && e.a === x) back.add(e.b) }
      for (const m of back) if (!rails.has(m) && !switched.has(m) && !isGnd(m) && connFps.some(f => realPads(f).some(p => p.net === m) && realPads(f).some(p => isGnd(p.net)))) {
        const x: RailInfo = { net: board.nets[m], v: r.v, min: r.min, max: r.max, source: r.v === undefined ? `Anschluss vor ${r.net} – Spannung nicht im Projekt angegeben` : `wie ${r.net}: ${r.source}`, estimated: true, depth: 0, entry: true }
        rails.set(m, x); list.push([m, x])
      }
    }
    const reach = (n: number) => { const s = new Set([n]); for (const x of s) for (const e of way) { if (e.a === x) s.add(e.b); else if (!e.dir && e.b === x) s.add(e.a) } return s }
    /** Klemme mit Masse, die keinen geschalteten Ausgang führt, spricht für den Eingang */
    const rank = (n: number) => Math.min(9, ...connFps.filter(f => realPads(f).some(p => p.net === n)).map(f => realPads(f).some(p => switched.has(p.net)) ? 3 : realPads(f).some(p => isGnd(p.net)) ? 1 : 2)) - (given.has(n) ? 0.5 : 0) + (rails.get(n)!.v === undefined ? 5 : 0)
    const to = new Map(list.map(([n]) => [n, reach(n)]))
    for (const [n, r] of list) {
      if (own(n, r)) continue
      if (list.some(([m, q]) => m !== n && q.entry && to.get(m)!.has(n) && (!to.get(n)!.has(m) || own(m, q) || rank(m) < rank(n) || rank(m) === rank(n) && m < n))) r.entry = false
    }
  }
  const depth = new Map<number, number>()
  const queue: number[] = []
  for (const [n, r] of rails) if (r.entry) { depth.set(n, 0); queue.push(n); r.depth = 0 }
  while (queue.length) {
    const x = queue.shift()!
    for (const e of edges) {
      const y = e.a === x ? e.b : !e.dir && e.b === x ? e.a : -1
      if (y < 0 || depth.has(y)) continue
      depth.set(y, depth.get(x)! + 1); queue.push(y)
      const r = rails.get(y)
      if (r && !r.entry) { r.depth = depth.get(y)!; r.from = board.nets[x]; r.via = e.via; if (/^über \S+ aus /.test(r.source)) r.source = `über ${e.via} aus ${board.nets[x]}` }
    }
  }
  // Hinter einer Diode fehlt deren Flussspannung: Heißt das Netz wie die Spannung davor (5V hinter D1 aus A_5V), wäre eine gute Platine sonst „zu niedrig"
  {
    const list = [...rails.values()].sort((a, b) => a.depth - b.depth), lower = new Set<string>()
    for (const r of list) {
      const up = r.from && !r.entry ? rails.get(netIndex(board, r.from)) : undefined, f = r.via ? board.footprints.find(x => x.ref === r.via) : undefined
      if (!up || !f || up.v === undefined || r.v === undefined || !/^Netzname|^über /.test(r.source)) continue
      if (prefixOf(f) === 'D' && !/Flussspannung/.test(r.source) && r.v > up.v - 0.15 && r.v < up.v + 0.6) {
        const d = diodeDrop(f)
        r.source = `${up.net} (${fmtV(up.v)}) minus Flussspannung von ${f.ref} (${f.value}): ${de(d.min, 2)}–${de(d.max, 2)} V (Richtwert); ${r.source}`
        r.min = Math.max(0, (up.min ?? up.v) - d.max); r.max = (up.max ?? up.v) - d.min; r.v = up.v - d.typ; r.estimated = true; lower.add(r.net)
      } else if (lower.has(up.net) && /^(F|FB|JP|R)$/.test(prefixOf(f)) && r.v > up.v) { r.v = up.v; r.min = up.min; r.max = up.max; r.estimated = true; r.source = `über ${f.ref} aus ${up.net}: ${up.source}`; lower.add(r.net) }
    }
  }
  // nicht erreichte: Stufe aus der Herkunft, sonst nach der Spannung
  const byName = new Map([...rails.values()].map(r => [r.net, r]))
  for (let pass = 0; pass < 20; pass++) {
    let changed = false
    for (const r of rails.values()) {
      if (r.entry || r.depth < 99 || !r.from) continue
      const p = byName.get(r.from)
      if (p && p.depth < 99) { r.depth = p.depth + 1; changed = true }
    }
    if (!changed) break
  }
  // über Längsglieder an einem Reglerausgang (z. B. 0-Ω-Brücke hinter dem Regler)
  for (const [n, r] of rails) {
    if (r.entry || r.from || r.depth < 99) continue
    const e = edges.find(x => { if (x.dir || (x.a !== n && x.b !== n)) return false; const o = x.a === n ? x.b : x.a; const ro = rails.get(o); return !!ro && ro.from !== r.net && (fedOnBoard.has(o) || ro.depth < 99) })
    if (e) { const o = e.a === n ? e.b : e.a; r.from = board.nets[o]; r.via = e.via }
  }
  for (const r of rails.values()) if (r.depth >= 99 && !r.from) r.depth = 1
  for (let pass = 0; pass < 20; pass++) {
    let changed = false
    for (const r of rails.values()) {
      if (r.depth < 99 || !r.from) continue
      const p = byName.get(r.from)
      if (!p) { r.depth = 2; changed = true } else if (p.depth < 99) { r.depth = p.depth + 1; changed = true }
    }
    if (!changed) break
  }
  for (const r of rails.values()) if (r.depth >= 99) r.depth = 2
  // Simulierte Spannung dazu (nur, wo die Simulation das Netz versorgt sieht)
  if (c.sim) for (const r of rails.values()) { const v = c.sim.volts.get(r.net); if (v !== undefined) r.sim = v }
  /** weggelassenes Netz → Netz davor; series: Längsglieder, deren Strom schon mit der Schiene dahinter gezählt wird */
  const hop = new Map<string, string>(), series = new Set<string>()
  // Netze mit automatischem Namen, die nur über eine Sicherung bzw. 0 Ω an einem anderen hängen, nicht eigens führen
  for (const [n, r] of rails) if (!r.entry && autoNet(r.net) && !fedOnBoard.has(n) && r.via && /^(F|FB|JP|R)\d/i.test(r.via)) {
    if (r.from) { hop.set(r.net, r.from); series.add(r.via) }
    rails.delete(n)
  }
  // was dahinter hängt (Regler, Verbraucher), gehört dann zum Netz vor der Sicherung
  const upNet = (net: string): string => { for (let k = 0; k < 20 && hop.has(net); k++) net = hop.get(net)!; return net }
  for (const r of rails.values()) if (r.from) r.from = upNet(r.from)
  const railList = [...rails.values()].sort((a, b) => a.depth - b.depth || (b.v ?? 0) - (a.v ?? 0) || a.net.localeCompare(b.net))
  /** Anzeigename: automatische Netznamen mit Herkunft */
  const railLabel = (r: RailInfo) => autoNet(r.net) ? `${r.net} (${r.entry ? 'Einspeisung' : r.via ? `Ausgang ${r.via}` : 'ohne Namen'})` : r.net


  // ---------- Leistungen ----------
  let auto: AutoPower[] = []
  try { auto = autoPowers({ board, pkgs, lib, sim: c.sim?.power, ext: opts.cfg?.ext, connPins: opts.cfg?.connPins, connExpert: opts.cfg?.connExpert, ambient: opts.ambient }) } catch { auto = [] }
  const eff = effectivePowers(auto, opts.powers ?? {})
  const autoBy = new Map(auto.map(a => [a.ref, a]))

  // ---------- Abschnitte ----------
  const state = opts.state ?? board.bringup ?? { status: {} }
  const sections: BringupSection[] = []
  const mk = (s: Omit<BringupStep, 'status'>): BringupStep => ({ ...s, status: state.status[s.id] ?? 'open', ...(state.notes?.[s.id] ? { note: state.notes[s.id] } : {}) })
  const fSpot = (f: Footprint, p?: Pad, label?: string): BringupSpot => ({ ref: f.ref, pad: p?.num, net: p ? board.nets[p.net] : undefined, label: label ?? (p ? `${f.ref} Pin ${p.num}` : f.ref), at: p?.at ?? f.at, side: f.side })

  // 1) Sichtprüfung
  {
    const steps: BringupStep[] = []
    const fps = board.footprints.filter(placed).sort((a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true }))
    for (const f of fps) {
      const pk = pkgs.get(f.ref) ?? classify(f)
      const ps = realPads(f)
      const roles = padRoles(board, f)
      const p = prefixOf(f)
      if (isTestPoint(f)) continue
      if (isLed(f, pk) && !isAddressable(f) && ps.length === 2) {
        const k = ps.find(x => /^(K|C|-|CATHODE|KATHODE)$/i.test(x.num) || isCathodeName(roles.get(x.num)))
          ?? ps.find(x => isGnd(x.net)) ?? ps.find(x => /(_K|_KATH|CATHODE)$/i.test(board.nets[x.net] ?? '')) ?? ps.find(x => !/(_A|_ANODE)$/i.test(board.nets[x.net] ?? '') && ps.some(y => y !== x && /(_A|_ANODE)$/i.test(board.nets[y.net] ?? '')))
        const sure = !!k
        const kk = k ?? ps.slice().sort(padOrder)[0]
        const how = /^(K|C|-|CATHODE|KATHODE)$/i.test(kk.num) || isCathodeName(roles.get(kk.num)) ? 'Pinname' : isGnd(kk.net) ? 'Kathode liegt an Masse' : sure ? 'Netzname' : 'Footprint-Konvention Pad 1 = Kathode (geschätzt)'
        steps.push(mk({ id: `pol:${f.ref}`, text: `${f.ref} (LED ${f.value}): Kathodenmarkierung zur Markierung im Bestückungsdruck`, where: [fSpot(f, kk, `${f.ref} Pin ${kk.num}`)],
          expect: { text: `Kathode an Pad ${kk.num} (${board.nets[kk.net] || 'offen'})`, source: how, estimated: !sure && how.includes('geschätzt') },
          onFail: 'LED drehen; eine verpolte LED leuchtet nicht, schadet aber meist nicht.' }))
        continue
      }
      if ((p === 'D' || p === 'ZD' || p === 'TVS') && !isLed(f, pk)) {
        if (ps.length === 2 && isBidirectional(f)) { steps.push(mk({ id: `pol:${f.ref}`, text: `${f.ref} (${f.value}): bidirektionale Schutzdiode – keine Polung, nur Sitz prüfen`, where: [fSpot(f)], expect: { text: 'ohne Polung', source: `Typbezeichnung ${f.value} bzw. Footprint`, estimated: true } })); continue }
        if (ps.length === 2) {
          const k = ps.find(x => /^(K|C|-|CATHODE|KATHODE)$/i.test(x.num) || isCathodeName(roles.get(x.num)))
          const kk = k ?? ps.slice().sort(padOrder)[0]
          const how = k ? 'Pinname' : `Footprint-Konvention ${board.source === 'kicad' || board.source === 'easyeda' ? 'KiCad/LCSC' : ''} Pad 1 = Kathode`.replace('  ', ' ')
          steps.push(mk({ id: `pol:${f.ref}`, text: `${f.ref} (${isProtection(f) ? 'Schutzdiode' : 'Diode'} ${f.value}): Kathodenring zur Markierung im Bestückungsdruck`, where: [fSpot(f, kk, `${f.ref} Pin ${kk.num}`)],
            expect: { text: `Kathode an Pad ${kk.num} (${board.nets[kk.net] || 'offen'})`, source: how, estimated: !k },
            onFail: 'Diode umdrehen. Eine verpolte Diode an der Versorgung schließt diese kurz bzw. sperrt sie.' }))
          continue
        }
        if (ps.length >= 3) {
          const p1 = ps.find(x => x.num === '1') ?? ps.slice().sort(padOrder)[0]
          steps.push(mk({ id: `pol:${f.ref}`, text: `${f.ref} (${f.value}, ${ps.length}-polig): Gehäuse richtig herum – Pin 1 ${corner(f, p1)}`, where: [fSpot(f, p1, `${f.ref} Pin 1`)], expect: { text: `Pin 1 an ${board.nets[p1.net] || 'offen'}`, source: 'Footprint', estimated: false } }))
          continue
        }
      }
      if (isPolarCap(f, pk) && ps.length === 2) {
        const named = ps.find(x => x.num === '+' || /^(\+|POS|PLUS)$/.test(roles.get(x.num) ?? ''))
        const vOf = (x: Pad) => isGnd(x.net) ? 0 : vt.get(x.net)?.v
        const [a, b2] = ps
        const byV = vOf(a) !== undefined && vOf(b2) !== undefined && vOf(a) !== vOf(b2) ? (vOf(a)! > vOf(b2)! ? a : b2) : undefined
        const plus = named ?? byV ?? ps.slice().sort(padOrder)[0]
        const how = named ? 'Pinname' : byV ? 'höhere Netzspannung' : 'Footprint-Konvention Pad 1 = Plus (geschätzt)'
        steps.push(mk({ id: `pol:${f.ref}`, text: `${f.ref} (${pk.kind === 'tantal' || /tant/i.test(f.lib + f.value) ? 'Tantal' : 'Elko'} ${f.value}): Polung zur Markierung im Bestückungsdruck`, where: [fSpot(f, plus, `${f.ref} Pin ${plus.num}`)],
          expect: { text: `Plus an Pad ${plus.num} (${board.nets[plus.net] || 'offen'})`, source: how, estimated: !named && !byV },
          onFail: 'Kondensator tauschen (nicht nur umdrehen, wenn er schon verpolt unter Spannung war). Verpolte Elkos und Tantal erhitzen sich und können platzen bzw. brennen.' }))
        continue
      }
      const ic = /^(U|IC|N|A|VR)$/.test(p) && ps.length >= 3 && !['module'].includes(pk.kind) || (pk.kind === 'module' && ps.length >= 4)
      if (ic || isAddressable(f)) {
        const p1 = ps.find(x => x.num === '1' || /^A1$/i.test(x.num)) ?? ps.slice().sort(padOrder)[0]
        steps.push(mk({ id: `pol:${f.ref}`, text: `${f.ref} (${f.value}): Pin-1-Markierung des Bausteins zur Markierung im Bestückungsdruck`, where: [fSpot(f, p1, `${f.ref} Pin ${p1.num}`)],
          expect: { text: `Pin ${p1.num} ${corner(f, p1)}, an ${board.nets[p1.net] || 'offen'}`, source: 'Footprint (Lage des Pads)', estimated: false },
          onFail: 'Baustein auslöten und richtig herum einsetzen – nicht einschalten, ein verdrehter Baustein kann die Versorgung kurzschließen.' }))
        continue
      }
      if (/^(J|X|CN|P|USB|CON)$/.test(p) && ps.length >= 2) {
        const p1 = ps.find(x => x.num === '1' || /^A1$/i.test(x.num)) ?? ps.slice().sort(padOrder)[0]
        const cn = conns.find(x => x.ref === f.ref)
        const pins = (cn?.pins ?? []).filter(x => x.net).slice(0, 6).map(x => `${x.pad}=${x.label && x.label !== x.net ? `${x.label} (${x.net})` : x.net}`)
        steps.push(mk({ id: `pol:${f.ref}`, text: `${f.ref} (${cn?.title ?? f.value}): Stecker sitzt plan, Pin 1 ${corner(f, p1)}; Belegung vor dem Anstecken mit dem Gegenstück vergleichen`, where: [fSpot(f, p1, `${f.ref} Pin ${p1.num}`)],
          expect: { text: pins.length ? pins.join(', ') : `Pin ${p1.num} an ${board.nets[p1.net] || 'offen'}`, source: 'Netzliste der Platine', estimated: false },
          onFail: 'Stecker richtig einsetzen; Kabel bzw. Gegenstecker nach der Belegung oben konfektionieren.' }))
      }
    }
    // feine Raster und verdeckte Pads
    const fine = fps.filter(f => { const m = minPitch(f); return m <= 0.651 || hasExposedPad(f) || (pkgs.get(f.ref)?.kind === 'bga') })
    for (const f of fine) {
      const m = minPitch(f)
      const ep = hasExposedPad(f)
      const big = ep ? realPads(f).filter(p => p.type === 'smd').sort((x, y) => y.size.x * y.size.y - x.size.x * x.size.y)[0] : undefined
      const epNet = big?.net ? board.nets[big.net] : ''
      steps.push(mk({ id: `bridge:${f.ref}`, text: `${f.ref} (${f.value}): Lötbrücken zwischen benachbarten Pins mit Lupe/Mikroskop prüfen${ep ? `; das große Pad unten ist nicht einsehbar – Durchgang zu ${epNet || 'seinem Netz'} messen` : ''}`,
        where: [fSpot(f)], expect: { text: `keine Brücke${Number.isFinite(m) ? ` (Raster ${de(m, 2)} mm)` : ''}`, source: 'Footprint (Padabstand)', estimated: false },
        onFail: 'Brücke mit Flussmittel und Entlötlitze entfernen, danach erneut prüfen.' }))
    }
    const dnp = board.footprints.filter(f => f.ref && f.dnp)
    if (dnp.length) steps.push(mk({ id: 'dnp', text: `Nicht bestückte Teile fehlen wirklich: ${dnp.map(f => f.ref).join(', ')}`, where: dnp.slice(0, 12).map(f => fSpot(f)),
      expect: { text: 'Plätze leer', source: 'Stückliste (nicht bestücken)', estimated: false }, onFail: 'Bestückt ein DNP-Teil, mit der Stückliste klären, ob es weg muss (Variante).' }))
    steps.push(mk({ id: 'clean', text: 'Platine sauber: keine Lotkugeln, Drahtreste oder Flussmittelreste zwischen Pins; Stecker und Bohrungen frei', where: [],
      expect: { text: 'sauber', source: 'Sichtprüfung', estimated: false } }))
    sections.push({ id: 'visual', title: '1. Sichtprüfung vor dem Einschalten', intro: 'Polung gepolter Bauteile, Pin 1 der Bausteine, Stecker, Lötbrücken und nicht bestückte Teile – aus Stückliste und Footprints.', steps })
  }

  // 2) Widerstand ohne Spannung
  {
    const steps: BringupStep[] = []
    for (const r of railList) {
      const n = board.nets.indexOf(r.net)
      if (n <= 0) continue
      const reg = c.regs.find(g => g.out === n)
      const { where, ref } = spotsFor(c, n, reg?.f, 1)
      const rp = passiveResistance(board, n, isGnd)
      const detail: string[] = []
      let expect: BringupValue
      if (rp === 0) {
        expect = { text: '0 Ω laut Entwurf!', source: 'Netzliste: das Netz ist über Brücke/Sicherung/Spule mit Masse verbunden', estimated: false }
        detail.push('Das Netz hängt schon im Entwurf an Masse – Schaltplan prüfen, bevor eingeschaltet wird.')
      } else if (Number.isFinite(rp) && rp > 0) {
        expect = { text: `kein Kurzschluss; höchstens ≈ ${fmtOhm(rp)}`, max: rp, unit: 'Ω', source: `berechnet aus den Widerständen der Platine zwischen ${r.net} und GND (${fmtOhm(rp)}); ICs, LEDs und Kondensatoren senken den Messwert – Richtwert`, estimated: true }
        detail.push('Elkos laden sich mit dem Messstrom auf: Der Wert steigt langsam an – den Endwert ablesen.')
      } else expect = { text: 'kein Kurzschluss: > einige kΩ (geschätzt)', source: 'kein Widerstandspfad nach GND im Entwurf – Richtwert', estimated: true }
      steps.push(mk({ id: `short:${r.net}`, text: `Ohne Spannung: Widerstand ${railLabel(r)} gegen GND messen (Ohmmeter, beide Polungen)`, where, ref, expect,
        onFail: 'Unter etwa 10 Ω (Richtwert): Kurzschluss – nicht einschalten. Lötbrücken an den Bausteinen dieses Netzes und verpolte Bauteile suchen; ggf. Netz an Brücken/Sicherungen auftrennen und eingrenzen.', detail }))
    }
    // Versorgungsnetze gegeneinander
    const withV = railList.filter(r => r.v !== undefined && board.nets.indexOf(r.net) > 0)
    if (withV.length >= 2) steps.push(mk({ id: 'short:cross', text: `Versorgungsnetze gegeneinander: ${withV.map(r => r.net).join(', ')} – kein Durchgang zwischen verschiedenen Spannungen`, where: withV.slice(0, 6).flatMap(r => spotsFor(c, board.nets.indexOf(r.net), undefined, 1).where),
      expect: { text: 'kein Durchgang (Summer still)', source: 'Netzliste: verschiedene Netze', estimated: false }, onFail: 'Brücke zwischen den Netzen suchen (feine Bausteine, Durchkontaktierungen unter Bauteilen).' }))
    sections.push({ id: 'short', title: '2. Widerstandsmessung ohne Spannung', intro: 'Jedes Versorgungsnetz gegen GND, damit kein Kurzschluss vorliegt.', steps })
  }

  // 3) Labornetzteil
  const supply: SupplyPlan[] = []
  {
    const steps: BringupStep[] = []
    const entries = railList.filter(r => r.entry)
    // Strom je Versorgungsnetz aus den Leistungen der Verbraucher, nach oben über die Regler getragen (geschätzt)
    const amps = new Map<string, number>()
    const counted: string[] = [], skipped: string[] = [], noAmps: string[] = []
    const regRefs = new Set(c.regs.map(g => g.f.ref))
    for (const r of railList) if (r.via && r.from) series.add(r.via)
    for (const f of board.footprints) {
      if (!placed(f) || regRefs.has(f.ref) || series.has(f.ref)) continue
      const w = eff[f.ref], a = autoBy.get(f.ref)
      if (!(w > 0) || a && unproven(a) && opts.powers?.[f.ref] === undefined) { if (a && unproven(a) && /^(U|IC|M|A)\d/.test(f.ref)) skipped.push(f.ref); continue }
      if (a && a.how === 'berechnet' && a.currentNet !== undefined && opts.powers?.[f.ref] === undefined) continue // gilt nur mit Last
      // Versorgungsnetz: höchste bekannte Schiene an den Pads
      const rl = realPads(f).map(p => { const nm = upNet(board.nets[p.net]); return railList.find(r => r.net === nm && r.v) }).filter(Boolean) as RailInfo[]
      const rail = rl.sort((x, y) => (y.v ?? 0) - (x.v ?? 0))[0]
      if (!rail) continue
      // I = P / U gilt nur, wenn am Bauteil die ganze Schienenspannung liegt (Bausteine, Relais). Widerstand, Diode, Transistor und Spule
      // haben nur einen Teil davon: Strom aus dem Formelwert bzw. über das Modell des Bauteils aus der Leistung, sonst nicht zählen.
      const own = opts.powers?.[f.ref] !== undefined
      const viaModel = a?.amp ? ampsFromWatts(a.amp, w) : 0
      const i = !own && a?.current !== undefined ? a.current : viaModel > 0 ? viaModel : /^(R|RN|RV|L|F|FB|JP|D|LED|Q|T|C)$/.test(prefixOf(f)) ? undefined : w / rail.v!
      if (i === undefined) { noAmps.push(f.ref); continue }
      amps.set(rail.net, (amps.get(rail.net) ?? 0) + i)
      if (w >= 1e-3) counted.push(`${f.ref} ${fmtW(w)}${a ? ` (${own ? 'eigener Wert' : a.how})` : ' (eigener Wert)'}`)
    }
    // nach oben tragen
    const order = [...railList].sort((a, b) => b.depth - a.depth)
    const carried: string[] = []
    const railBy = new Map(railList.map(r => [r.net, r]))
    const reaches = (net: string | undefined, seen = new Set<string>()): boolean => { if (!net || seen.has(net)) return false; seen.add(net); const x = railBy.get(net); return !!x && (x.entry || reaches(x.from, seen)) }
    for (const r of order) {
      const i = amps.get(r.net); if (!i || !r.from || !reaches(r.from)) continue
      const reg = c.regs.find(g => g.out !== undefined && board.nets[g.out] === r.net)
      const up = railList.find(x => x.net === r.from)
      if (reg && (reg.kind === 'switcher' || reg.kind === 'psu') && up?.v && r.v) {
        const eta = reg.eta ?? ETA_GUESS
        const iin = r.v * i / (eta * up.v)
        amps.set(r.from, (amps.get(r.from) ?? 0) + iin)
        carried.push(`${r.net} ${fmtA(i)} → ${r.from} ${fmtA(iin)} über ${reg.f.ref} (Schaltregler, η = ${de(eta * 100, 0)} %${reg.eta ? ' laut Bauteildatenbank' : ' geschätzt'})`)
      } else {
        amps.set(r.from, (amps.get(r.from) ?? 0) + i)
        const why = !reg ? '' : reg.kind === 'ldo' ? ' (Linearregler: gleicher Strom)' : reg.kind === 'unknown' ? ' (Reglerart unbekannt: wie Linearregler gerechnet, obere Schranke)' : ' (Eingangsspannung unbekannt: Strom wie bei einem Linearregler übernommen, obere Schranke)'
        carried.push(`${r.net} ${fmtA(i)} → ${r.from} über ${r.via ?? '?'}${why}`)
      }
    }
    // Schienen, deren Versorgung nicht erkannt ist (Regler ohne Modell, Umschalter …): Leistung über η geschätzt der ersten Einspeisung mit Spannung zuschlagen
    const orphan = railList.filter(r => !r.entry && !reaches(r.from) && (amps.get(r.net) ?? 0) > 0 && r.v)
    const main = entries.find(e => e.v)
    const orphanW = orphan.reduce((sum, r) => sum + amps.get(r.net)! * r.v!, 0)
    let orphanText = ''
    if (orphanW > 0 && main?.v) {
      const add = orphanW / (ETA_GUESS * main.v)
      amps.set(main.net, (amps.get(main.net) ?? 0) + add)
      orphanText = `Versorgung nicht erkannt für ${orphan.map(r => `${r.net} (${fmtA(amps.get(r.net)!)})`).join(', ')}: ${fmtW(orphanW)} über η = ${ETA_GUESS * 100} % (geschätzt) aus ${main.net} gerechnet = ${fmtA(add)}.`
    }
    for (const e of entries) {
      const n = board.nets.indexOf(e.net)
      const deriv: string[] = []
      let v = e.v, vSource = e.source, vEst = e.estimated
      if (c.sim?.why.has(e.net)) { v = c.sim.volts.get(e.net) ?? c.sim.src.get(e.net) ?? v; vSource = c.sim.why.get(e.net)!; vEst = !/eingestellt/.test(vSource) && !/USB 2\.0/.test(vSource) }
      let vText = v !== undefined ? fmtV(v) : 'selbst festlegen (im Projekt nicht angegeben)'
      const gv = given.get(n); if (gv && v !== undefined && !/eingestellt/.test(vSource)) { v = gv.nom; vSource = e.source; vEst = false; vText = rangeText(gv) }
      if (e.min !== undefined && e.max !== undefined && /USB/.test(e.source)) vText = `${fmtV(5)} (${de(e.min)}–${de(e.max)} V)`
      if (v === undefined) {
        const down = c.regs.filter(g => g.inp === n)
        const seeds = down.map(g => findSeed(g.f.value, g.f.props.LibRef ?? '', g.f.lib)).filter(Boolean)
        const lim = seeds.find(s => s!.vinMax || s!.vinMin)
        deriv.push(`Die Spannung an ${e.net} steht nicht im Projekt (kein Netzname mit Spannung, keine Einspeisung im Messen-Tab). Selbst festlegen${lim ? ` – ${lim.mpn}: ${lim.vinMin ? `min. ${fmtV(lim.vinMin)}` : ''}${lim.vinMin && lim.vinMax ? ', ' : ''}${lim.vinMax ? `max. ${fmtV(lim.vinMax)}` : ''} laut Bauteildatenbank` : ''}.`)
      }
      // Strom
      let a: number | undefined, aSource = '', aEst = true
      const simA = c.sim?.srcAmps.get(e.net)
      const estA = amps.get(e.net)
      if (simA !== undefined && simA > 1e-6) { a = simA; aSource = 'Simulation (Strom der Einspeisung, Modell ohne Firmware und ohne Verbraucher)'; deriv.push(`Simulation: ${fmtA(simA)} aus ${e.net}.`) }
      if (estA !== undefined && estA > 0) {
        deriv.push(`Aus den Verlustleistungen (Strom & Wärme), Verbraucher ab 1 mW: ${counted.slice(0, 8).join(', ') || 'keine'}${counted.length > 8 ? ' …' : ''}; je Baustein I = P / U der versorgenden Schiene, bei Widerständen, Dioden und Transistoren aus deren eigener Spannung.`)
        if (carried.length) deriv.push(`Über die Regler nach oben getragen: ${carried.join('; ')}.`)
        if (orphanText && e === main) deriv.push(orphanText)
        deriv.push(`Summe an ${e.net}: ${fmtA(estA)} (geschätzt).`)
        if (a === undefined || estA > a) { if (a !== undefined) deriv.push('Gerechnet wird mit dem größeren Wert – die Simulation kennt nicht jedes Bauteil.'); a = estA; aSource = 'Summe der Verbraucher aus Strom & Wärme (geschätzt)' }
      }
      if (skipped.length) deriv.push(`Ohne Leistungsangabe und daher nicht mitgezählt: ${skipped.slice(0, 10).join(', ')}${skipped.length > 10 ? ' …' : ''} – im Schritt Strom & Wärme eintragen.`)
      if (noAmps.length) deriv.push(`Strom aus der Leistung nicht bestimmbar und daher nicht mitgezählt: ${noAmps.slice(0, 10).join(', ')}${noAmps.length > 10 ? ' …' : ''} (Spannung am Bauteil unbekannt).`)
      if (a === undefined) deriv.push('Kein Strom bestimmbar (keine Simulation mit dieser Einspeisung, keine Leistungsangaben).')
      // Strombegrenzung
      let limit: number | undefined
      const cls = currents.get(n)?.current
      if (a !== undefined) {
        limit = Math.ceil(Math.max(2 * a, 0.05) * 100) / 100
        deriv.push(`Strombegrenzung = 2 × erwarteter Strom, mindestens 50 mA, auf 10 mA aufgerundet = ${fmtA(limit)} (Richtwert, Faustregel).`)
      } else {
        limit = 0.05
        deriv.push('Ohne bekannten Strom mit 50 mA beginnen und langsam erhöhen (Richtwert).')
      }
      if (cls && limit > cls) { deriv.push(`Begrenzt auf den Netzstrom der Netzklasse: ${fmtA(cls)}.`); limit = cls }
      supply.push({ net: e.net, v, vText, vSource, amps: a, ampsSource: aSource, limit, derivation: deriv, estimated: aEst || vEst })
      const { where, ref } = spotsFor(c, n, undefined, 1)
      steps.push(mk({ id: `psu:${e.net}`, text: `Labornetzteil an ${e.net}${where[0] ? ` (${where[0].label})` : ''} und GND: Spannung ${v !== undefined ? `${vText} einstellen` : vText}, Strombegrenzung ${fmtA(limit)}, erst dann einschalten`, where, ref,
        expect: { text: `${vText}, Begrenzung ${fmtA(limit)}`, nom: v, unit: 'V', source: `Spannung: ${vSource}; Begrenzung: Richtwert aus dem erwarteten Strom`, estimated: true },
        onFail: 'Geht das Netzteil sofort in die Strombegrenzung (Spannung bricht ein): ausschalten, Schritt 2 wiederholen, Kurzschluss suchen.', detail: deriv }))
      if (a !== undefined) steps.push(mk({ id: `iq:${e.net}`, text: `Nach dem Einschalten: Strom am Netzteil ablesen (${e.net})`, where: [],
        expect: { text: `≈ ${fmtA(a)}`, nom: a, unit: 'A', source: aSource, estimated: aEst },
        onFail: 'Deutlich mehr (Faktor 2 und darüber): sofort aus, warme Bauteile suchen (Finger/Wärmebild). Deutlich weniger oder 0: Einspeisung, Sicherung, Verpolschutz prüfen.', detail: [] }))
    }
    if (!entries.length) steps.push(mk({ id: 'psu:none', text: 'Keine Einspeisung erkannt: Netz für das Labornetzteil im Messen-Tab unter „Anschlüsse" festlegen', where: [], expect: { text: '–', source: 'keine Einspeisung im Projekt', estimated: true } }))
    const off = [...switched].filter(([n]) => connFps.some(f => realPads(f).some(p => p.net === n)))
    const never = off.length ? ` Nie an geschalteten Ausgängen einspeisen: ${off.slice(0, 12).map(([n, why]) => `${board.nets[n].replace(/^\//, '')} (${why})`).join(', ')}${off.length > 12 ? ' …' : ''}. Der Strom flösse rückwärts durch Transistor oder Freilaufdiode.` : ''
    sections.push({ id: 'power', title: '3. Erstes Einschalten mit Strombegrenzung', intro: `Labornetzteil: erst Spannung und Strombegrenzung einstellen, dann anschließen und einschalten.${never}`, steps })
  }

  // 4) Spannungen je Regler in Versorgungsreihenfolge
  {
    const steps: BringupStep[] = []
    for (const r of railList) {
      const n = board.nets.indexOf(r.net)
      if (n <= 0 || r.v === undefined) continue
      const reg = c.regs.find(g => g.out === n)
      const { where, ref } = spotsFor(c, n, reg?.f ?? (r.via ? board.footprints.find(f => f.ref === r.via) : undefined), 2)
      const detail: string[] = []
      let src = r.source, est = r.estimated
      let tol = r.min !== undefined && r.max !== undefined ? `${de(r.min, 3)}–${de(r.max, 3)} V` : '± 5 % (Richtwert)'
      if (r.min === undefined || r.max === undefined) { r.min = r.v * (1 - RAIL_TOL); r.max = r.v * (1 + RAIL_TOL); tol = `${de(r.min, 3)}–${de(r.max, 3)} V (± 5 % Richtwert)`; est = true }
      else if (/Richtwert|geschätzt|angenommen/.test(src) || r.estimated) tol += ' (Richtwert)'
      if (r.sim !== undefined && r.sim < 0.05 * r.v) detail.push('In der Simulation nicht versorgt (Regler bzw. Baustein davor ohne Simulationsmodell) – der Sollwert stammt nicht aus der Simulation.')
      else if (r.sim !== undefined) {
        src += `; Simulation: ${fmtV(r.sim)}`
        if (Math.abs(r.sim - r.v) > Math.max(0.1, 0.1 * r.v)) detail.push(`Simulation (${fmtV(r.sim)}) und Sollwert (${fmtV(r.v)}) weichen voneinander ab – Einspeisung im Messen-Tab und Regler prüfen.`)
      }
      if (r.named !== undefined && Math.abs(r.named - r.v) > 0.06 && !src.includes('Netzname')) detail.push(`Netzname nennt ${fmtV(r.named)}.`)
      const stage = r.entry ? (autoNet(r.net) ? '' : 'Einspeisung') : r.via ? `${reg ? (reg.kind === 'switcher' ? 'Schaltregler' : reg.kind === 'ldo' ? 'Linearregler' : reg.kind === 'psu' ? 'Netzteil' : 'Regler') + ' ' : ''}${r.via}${r.from ? ` aus ${r.from}` : ''}` : ''
      steps.push(mk({ id: `volt:${r.net}`, text: `${stage ? r.net : railLabel(r)}${stage ? ` (${stage})` : ''}: Gleichspannung gegen GND messen`, where, ref,
        expect: { text: `${fmtV(r.v)}, ${tol}`, nom: r.v, min: r.min, max: r.max, unit: 'V', tol, source: src, estimated: est },
        onFail: r.entry ? 'Einspeisung, Verpolschutz und Sicherung prüfen.' : `${r.via ?? 'Regler'} prüfen: Eingangsspannung${r.from ? ` an ${r.from}` : ''}, Freigabe (EN), Lötstellen, Rückkopplungsteiler; zu hoch: sofort aus – Folgestufen gefährdet.`, detail }))
    }
    if (!steps.length) steps.push(mk({ id: 'volt:none', text: 'Keine Versorgungsspannung bekannt: Netze nach ihrer Spannung benennen (z. B. +3V3) oder im Messen-Tab eine Einspeisung festlegen', where: [], expect: { text: '–', source: 'keine Spannungsangabe im Projekt', estimated: true } }))
    sections.push({ id: 'volt', title: '4. Spannungen messen, Regler für Regler', intro: 'In Versorgungsreihenfolge: erst die Einspeisung, dann jede Reglerstufe. Weicht eine Stufe ab, die nächsten nicht weiter prüfen.', steps })
  }

  // 5) Wärme
  {
    const steps: BringupStep[] = []
    const ranked = Object.entries(eff).filter(([, w]) => w > 0.005).sort((a, b) => b[1] - a[1]).slice(0, opts.heatTop ?? 6)
    const amb = opts.ambient ?? 25
    for (const [ref, w] of ranked) {
      const f = board.footprints.find(x => x.ref === ref)
      if (!f || !placed(f)) continue
      const pk = pkgs.get(ref) ?? classify(f)
      const a = autoBy.get(ref)
      const th = opts.thermal?.find(t => t.ref === ref)
      const rp = resolvePart(f, pk, lib)
      const rth = rp.data?.rthJA
      const detail: string[] = []
      let expect: BringupValue
      if (th) expect = { text: `≈ ${de(th.steadyBoard, 0)} °C an der Platine, Sperrschicht ≈ ${de(th.steadyJunction, 0)} °C`, nom: th.steadyBoard, unit: '°C', source: `Wärmesimulation (Strom & Wärme) mit ${fmtW(w)}`, estimated: true }
      else if (rth) expect = { text: `≈ ${de(amb + w * rth, 0)} °C Sperrschicht (ΔT ≈ ${de(w * rth, 0)} K)`, nom: amb + w * rth, unit: '°C', source: `P ≈ ${fmtW(w)} (${a?.how ?? 'eigener Wert'}) × RθJA ${de(rth, 0)} K/W laut Bauteildatenbank (Standard-Testplatine) bei ${de(amb, 0)} °C – Richtwert`, estimated: true }
      else expect = { text: `≈ ${de(amb + w * pk.theta, 0)} °C (ΔT ≈ ${de(w * pk.theta, 0)} K)`, nom: amb + w * pk.theta, unit: '°C', source: `P ≈ ${fmtW(w)} (${a?.how ?? 'eigener Wert'}) × ${de(pk.theta, 0)} K/W (Schätzwert der Bauform ${pk.label}) bei ${de(amb, 0)} °C – geschätzt`, estimated: true }
      if (a?.note) detail.push(`Leistung: ${a.note}`)
      if (a?.pMax) detail.push(`Grenze: ${fmtW(a.pMax)}${a.pMaxFrom ? ` (${a.pMaxFrom})` : ''}.`)
      steps.push(mk({ id: `heat:${ref}`, text: `Nach einigen Minuten: Temperatur von ${ref} (${f.value}) messen (Thermometer, Wärmebild)`, where: [fSpot(f)], expect,
        onFail: 'Deutlich wärmer als erwartet: ausschalten; Bestückung, Polung und Last dieses Bauteils prüfen. Kalt, obwohl Leistung erwartet: Versorgung des Bauteils prüfen.', detail }))
    }
    if (!steps.length) steps.push(mk({ id: 'heat:none', text: 'Nach einigen Minuten: Platine abtasten bzw. Wärmebild – kein Bauteil auffällig warm', where: [], expect: { text: 'keine Erwärmung erwartet', source: 'keine Verlustleistung über 5 mW geschätzt (Strom & Wärme)', estimated: true } }))
    sections.push({ id: 'heat', title: '5. Wärmeprüfung nach einigen Minuten', intro: 'Bauteile mit der höchsten erwarteten Verlustleistung (Strom & Wärme). Werte gelten im Leerlauf ohne Verbraucher.', steps })
  }

  // 6) Funktion je Schnittstelle
  {
    const steps: BringupStep[] = []
    for (const cn of conns) {
      const f = board.footprints.find(x => x.ref === cn.ref)
      if (!f || !placed(f)) continue
      if (cn.type === 'usb' || cn.type === 'usb-c') {
        const vbus = cn.pins.find(p => p.role === 'vbus' && p.net)
        const fp = vbus && f.pads.find(p => p.num === vbus.pad)
        steps.push(mk({ id: `if:${cn.ref}:vbus`, text: `${cn.ref} (${cn.title}): an einen USB-Port bzw. ein USB-Netzteil anstecken und VBUS messen`, where: fp ? [fSpot(f, fp, `${cn.ref} Pin ${fp.num} (VBUS)`)] : [fSpot(f)],
          expect: { text: '4,75–5,25 V', nom: 5, min: USB_VBUS.min, max: USB_VBUS.max, unit: 'V', source: USB_VBUS.src, estimated: false },
          onFail: cn.type === 'usb-c' ? 'Kein VBUS an einer USB-C-Quelle: Rd an CC1/CC2 prüfen (siehe nächster Schritt).' : 'Kabel und Port prüfen, Lötstellen der Buchse nachsehen.' }))
        for (const p of cn.pins.filter(x => (x.role === 'cc1' || x.role === 'cc2') && x.net)) {
          const m = p.detail?.match(/Rd ([\d,]+) kΩ \((\w+)\)/)
          const fp2 = f.pads.find(q => q.num === p.pad)
          steps.push(mk({ id: `if:${cn.ref}:${p.role}`, text: `${cn.ref} ${p.label}: ohne Spannung Widerstand gegen GND messen`, where: fp2 ? [fSpot(f, fp2, `${cn.ref} Pin ${fp2.num} (${p.label})`)] : [],
            expect: m ? { text: `${m[1]} kΩ (${m[2]}), ± 20 %`, unit: 'Ω', source: `Bauteilwert ${m[2]}; Rd 5,1 kΩ ± 20 % nach USB Type-C Spec 4.11.1`, estimated: false } : { text: 'Rd 5,1 kΩ ± 20 % – im Entwurf nicht gefunden', source: 'USB Type-C Spec 4.11.1', estimated: false },
            onFail: 'Rd fehlt oder falsch: eine USB-C-Quelle schaltet VBUS nicht ein.' }))
        }
        if (cn.pins.some(p => (p.role === 'dp' || p.role === 'dn') && p.net)) steps.push(mk({ id: `if:${cn.ref}:data`, text: `${cn.ref}: am PC anstecken – das Gerät meldet sich an (Geräte-Manager bzw. lsusb), sofern die Firmware bzw. der Baustein USB bedient`, where: [fSpot(f)],
          expect: { text: 'neues USB-Gerät erscheint', source: 'D+/D− am Stecker angeschlossen (Netzliste)', estimated: false }, onFail: 'D+ und D− vertauscht? Serienwiderstände und ESD-Schutz prüfen.' }))
        continue
      }
      if (cn.type === 'battery') {
        steps.push(mk({ id: `if:${cn.ref}:bat`, text: `${cn.ref} (${cn.title}): Polung der Batterie bzw. des Akkus vor dem Einsetzen prüfen`, where: [fSpot(f)], expect: { text: cn.battery ? `${fmtV(cn.battery.v)}` : 'Plus an Pin 1 bzw. „+"', source: cn.battery?.why ?? 'Footprint', estimated: !cn.battery } }))
      }
    }
    // Programmierschnittstellen
    const netsU = board.nets.map(n => n.replace(/^\//, '').toUpperCase())
    // Netze an Reglern (U6_BOOT …) gehören nicht zur Programmierschnittstelle
    const has = (re: RegExp) => board.nets.map((n, i) => ({ n, i })).filter(x => x.i > 0 && re.test(netsU[x.i]) && !/^U\d+_/.test(netsU[x.i]))
    const prog: { id: string; name: string; nets: { n: string; i: number }[] }[] = []
    // jede Rolle muss vorkommen: zwei Sendeleitungen (TX und TXD) sind noch keine serielle Schnittstelle
    const swdio = has(/(^|_)SWDIO$|(^|_)SWD$/), swclk = has(/(^|_)SWCLK$|(^|_)SWCK$/), swd = [...swdio, ...swclk]
    if (swdio.length && swclk.length) prog.push({ id: 'swd', name: 'SWD', nets: [...swd, ...has(/(^|_)(NRST|RESET|RST)$/)] })
    const jtag = ['TCK', 'TMS', 'TDI', 'TDO'].map(s => has(new RegExp(`(^|_)(JTAG_)?${s}$`)))
    if (jtag.every(x => x.length)) prog.push({ id: 'jtag', name: 'JTAG', nets: jtag.flat() })
    const uart = has(/(^|_)(U\d?_?)?(TXD?|RXD?)(\d)?$|(^|_)UART\d?_(TX|RX)D?$/).filter(x => !/CAN|LIN|RS485|485/.test(netsU[x.i]))
    const uartRole = (r: 'T' | 'R') => uart.some(x => new RegExp(`(^|_)(U\\d?_?)?${r}XD?\\d?$`).test(netsU[x.i]))
    // Ohne Controller auf der Platine sind TXD/RXD nur Leitungen zu einem Treiber oder Stecker
    const isMcu = (f: Footprint) => placed(f) && (isMcuName(f) || !!espChip(f) || pkgs.get(f.ref)?.kind === 'module' || resolvePart(f, pkgs.get(f.ref) ?? classify(f), lib).cls === 'mcu')
    if (uartRole('T') && uartRole('R') && board.footprints.some(f => isMcu(f) && f.pads.some(p => uart.some(u => u.i === p.net)))) prog.push({ id: 'uart', name: 'UART', nets: [...uart, ...has(/(^|_)(BOOT|IO0|GPIO0)$/), ...has(/(^|_)(EN|CHIP_EN|RESET|RST|NRST)$/)] })
    const usbD = has(/(^|_)USB_?(DP|DN|DM|D\+|D-)$/)
    const mcu = board.footprints.find(f => placed(f) && (resolvePart(f, pkgs.get(f.ref) ?? classify(f), lib).cls === 'mcu' || pkgs.get(f.ref)?.kind === 'module') && f.pads.some(p => usbD.some(u => u.i === p.net)))
    if (usbD.some(x => /(DP|D\+)$/.test(netsU[x.i])) && usbD.some(x => /(DN|DM|D-)$/.test(netsU[x.i])) && mcu) prog.push({ id: 'usb', name: `USB direkt am Controller ${mcu.ref}`, nets: [...usbD, ...has(/(^|_)(BOOT|IO0|GPIO0|GPIO9)$/)] })
    for (const pg of prog) {
      const pins: BringupSpot[] = []
      for (const x of pg.nets) {
        for (const cn of conns) { const pin = cn.pins.find(p => p.net === x.n); if (pin) { const f = board.footprints.find(y => y.ref === cn.ref); const pd = f?.pads.find(p => p.num === pin.pad); if (f && pd) pins.push(fSpot(f, pd, `${f.ref} Pin ${pd.num} (${x.n})`)) } }
        if (!pins.some(s => s.net === x.n)) { const tp = board.footprints.find(f => isTestPoint(f) && f.pads.some(p => p.net === x.i)); if (tp) pins.push(fSpot(tp, tp.pads[0], `${tp.ref} (${x.n})`)) }
      }
      // ohne Stecker und Prüfpunkt: Pins des Controllers
      if (!pins.length) for (const x of pg.nets) {
        const f = board.footprints.find(y => placed(y) && /^(U|IC|A|M)\d/.test(y.ref) && y.pads.some(p => p.net === x.i) && ((pkgs.get(y.ref)?.kind === 'module') || resolvePart(y, pkgs.get(y.ref) ?? classify(y), lib).cls === 'mcu'))
        const pd = f?.pads.find(p => p.net === x.i)
        if (f && pd) pins.push(fSpot(f, pd, `${f.ref} Pin ${pd.num} (${x.n})`))
      }
      steps.push(mk({ id: `if:prog:${pg.id}`, text: `Programmierschnittstelle ${pg.name} (${[...new Set(pg.nets.map(x => x.n))].join(', ')}): Adapter anschließen (GND zuerst), Verbindung aufbauen und die Kennung des Controllers auslesen`, where: pins.slice(0, 6),
        expect: { text: 'Controller antwortet (Kennung lesbar)', source: `Netznamen ${[...new Set(pg.nets.map(x => x.n))].join(', ')}`, estimated: false },
        onFail: 'Keine Antwort: Versorgung und Reset des Controllers, Belegung des Adapters (TX↔RX gekreuzt bei UART), Boot-Pin prüfen.' }))
    }
    // Taster
    // K und S stehen auch für Relais und Schütze (Spule an GND): K nur mit eindeutigem Text, Relais nie
    const isButton = (x: Footprint) => { const t = `${x.value} ${x.lib}`; return /^(SW|S|BTN|K)$/.test(prefixOf(x)) && !/rel(ay|ais)|sch(ü|ue)tz|contactor/i.test(t) && (prefixOf(x) !== 'K' || /tast|button|switch|push|tact|(^|[^A-Z])SW[_\d]/i.test(t)) }
    for (const f of board.footprints.filter(x => placed(x) && (isButton(x) || !/^(K|RL|RLY|REL|RELAY)$/.test(prefixOf(x)) && isSwitchPart(simPartOf(board, x, pkgs.get(x.ref)))))) {
      const ps = realPads(f)
      const nets = [...new Set(ps.map(p => p.net).filter(Boolean))]
      if (nets.length !== 2 || !nets.some(isGnd)) continue
      const sig = nets.find(n => !isGnd(n))!
      const pu = board.footprints.find(r => placed(r) && prefixOf(r) === 'R' && realPads(r).length === 2 && realPads(r).some(p => p.net === sig) && realPads(r).some(p => (vt.get(p.net)?.v ?? 0) > 0))
      const pv = pu && realPads(pu).map(p => vt.get(p.net)?.v).find(v => (v ?? 0) > 0)
      const pad = ps.find(p => p.net === sig)!
      const slide = isLatching(simPartOf(board, f, pkgs.get(f.ref)))
      steps.push(mk({ id: `if:btn:${f.ref}`, text: `${f.ref} ${slide ? 'umlegen' : 'drücken'}: ${board.nets[sig]} gegen GND messen`, where: [fSpot(f, pad, `${f.ref} Pin ${pad.num} (${board.nets[sig]})`)],
        expect: { text: `${slide ? 'geschlossen 0 V; offen' : 'gedrückt 0 V; losgelassen'} ${pu && pv ? `≈ ${fmtV(pv)} (Pull-up ${pu.ref} ${pu.value})` : 'Pegel des internen Pull-ups (nicht aus dem Projekt bekannt)'}`, source: `${slide ? 'Schalter' : 'Taster'} gegen GND${pu ? `, Pull-up ${pu.ref} an ${fmtV(pv!)}` : ''} (Netzliste)`, estimated: !pu },
        onFail: 'Pegel ändert sich nicht: Lötstellen von Taster oder Schalter und Pull-up prüfen.' }))
    }
    // LEDs
    for (const f of board.footprints.filter(x => placed(x) && isLed(x, pkgs.get(x.ref) ?? classify(x)))) {
      const ps = realPads(f)
      if (isAddressable(f)) { steps.push(mk({ id: `if:led:${f.ref}`, text: `${f.ref} (${f.value}): adressierbare LED – ohne passende Firmware dunkel oder zufällig; Versorgung am Pin messen`, where: [fSpot(f)], expect: { text: 'kein festes Verhalten ohne Firmware', source: `Typ ${f.value}`, estimated: false } })); continue }
      if (ps.length !== 2) continue
      const gndPad = ps.find(p => isGnd(p.net)), other = ps.find(p => p !== gndPad)
      if (!gndPad || !other) { steps.push(mk({ id: `if:led:${f.ref}`, text: `${f.ref}: LED wird geschaltet (Transistor bzw. Controller) – leuchtet nur, wenn die Schaltung sie einschaltet`, where: [fSpot(f)], expect: { text: 'hängt von der Ansteuerung ab', source: 'Netzliste: kein Pin direkt an GND', estimated: false } })); continue }
      const rs = board.footprints.filter(r => placed(r) && prefixOf(r) === 'R' && realPads(r).length === 2 && realPads(r).some(p => p.net === other.net))
      const toRail = rs.map(r => ({ r, far: realPads(r).find(p => p.net !== other.net)?.net ?? 0 })).find(x => (vt.get(x.far)?.v ?? 0) > 0 && rails.has(x.far))
      if (toRail) {
        const u = vt.get(toRail.far)!.v, ohm = ohmOf(toRail.r)
        const blue = /blau|blue|wei[sß]|white|gr[uü]n.*(rein|true)|true.?green/i.test(f.value + ' ' + f.lib)
        const uf = blue ? 3.0 : 2.0
        const i = ohm ? Math.max(0, (u - uf) / ohm) : undefined
        steps.push(mk({ id: `if:led:${f.ref}`, text: `${f.ref} (${f.value}): leuchtet, sobald ${board.nets[toRail.far]} da ist (Betriebsanzeige über ${toRail.r.ref})`, where: [fSpot(f)],
          expect: { text: `leuchtet${i !== undefined ? `, ≈ ${fmtA(i)}` : ''}`, source: `${toRail.r.ref} ${toRail.r.value} an ${board.nets[toRail.far]} (${fmtV(u)}); Uf ≈ ${de(uf, 1)} V geschätzt`, estimated: true },
          onFail: 'Dunkel: Polung (Schritt 1), Vorwiderstand und Spannung prüfen.' }))
      } else steps.push(mk({ id: `if:led:${f.ref}`, text: `${f.ref} (${f.value}): wird von der Schaltung bzw. Firmware geschaltet – ohne Firmware nicht festgelegt`, where: [fSpot(f)], expect: { text: 'hängt von der Ansteuerung ab', source: 'Netzliste: kein Vorwiderstand direkt an einer Versorgung', estimated: false } }))
    }
    // übrige Stecker: Signale mit Gegenstück
    for (const cn of conns) {
      if (cn.type === 'usb' || cn.type === 'usb-c' || cn.type === 'battery') continue
      const f = board.footprints.find(x => x.ref === cn.ref)
      if (!f || !placed(f) || steps.some(s => s.where.some(w => w.ref === cn.ref))) continue
      const sig = cn.pins.filter(p => p.net && !p.gnd && !/^unconnected-/i.test(p.net))
      if (!sig.length || sig.every(p => railList.some(r => r.net === p.net))) continue // reine Einspeisung: schon in Schritt 3
      steps.push(mk({ id: `if:${cn.ref}`, text: `${cn.ref} (${cn.title}): Gegenstück anschließen und jedes Signal einzeln prüfen (${sig.slice(0, 6).map(p => p.net).join(', ')}${sig.length > 6 ? ' …' : ''})`, where: [fSpot(f)],
        expect: { text: 'Funktion wie im Schaltplan', source: 'Belegung aus der Netzliste', estimated: false }, onFail: 'Belegung und Lötstellen prüfen; Ausgänge zuerst mit kleiner Last testen.' }))
    }
    if (!steps.length) steps.push(mk({ id: 'if:none', text: 'Keine Schnittstelle erkannt – Funktion nach Schaltplan prüfen', where: [], expect: { text: '–', source: 'keine Stecker, LEDs oder Programmiernetze erkannt', estimated: true } }))
    sections.push({ id: 'func', title: '6. Funktion je Schnittstelle', intro: 'Allgemein formuliert, ohne Annahmen über die Firmware.', steps })
  }

  const all = sections.flatMap(s => s.steps)
  return { title: `Inbetriebnahme ${board.name}`, sections, notes, rails: railList, supply, done: all.filter(s => s.status !== 'open').length, total: all.length }
}

/** Stand eines Schritts setzen (für board.bringup); 'open' entfernt ihn. */
export function setStepStatus(state: BringupState | undefined, id: string, status: StepStatus, note?: string): BringupState {
  const s: BringupState = { status: { ...(state?.status ?? {}) }, notes: { ...(state?.notes ?? {}) }, at: new Date().toISOString() }
  if (status === 'open') delete s.status[id]; else s.status[id] = status
  if (note !== undefined) { if (note.trim()) s.notes![id] = note; else delete s.notes![id] }
  if (!Object.keys(s.notes!).length) delete s.notes
  return s
}

/** Gespeicherten Stand auf eine berechnete Checkliste legen (ohne neu zu rechnen). */
export function applyBringupState(c: BringupChecklist, state: BringupState | undefined): BringupChecklist {
  const st = state ?? { status: {} }
  const sections = c.sections.map(s => ({ ...s, steps: s.steps.map(x => { const { note: _n, ...rest } = x; const step: BringupStep = { ...rest, status: st.status[x.id] ?? 'open', ...(st.notes?.[x.id] ? { note: st.notes[x.id] } : {}) }; return step }) }))
  const all = sections.flatMap(s => s.steps)
  return { ...c, sections, done: all.filter(s => s.status !== 'open').length }
}
