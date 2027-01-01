// Spannungen durch die Schaltung verfolgen: Ausgehend von eindeutigen Quellen (Netznamen wie 3V3/+5V/GND,
// USB-VBUS, Akku, Reglerausgänge) wird jedem erreichbaren Netz eine Spannung zugeordnet – über Sicherungen,
// Ferrite, Spulen, 0-Ω-Brücken und Dioden (abzüglich Flussspannung) sowie über Spannungsteiler.
// Ein Netz kann mehrere Quellen haben (USB und Akku über zwei Dioden): Alle werden mit Herkunft gesammelt. Für Grenzwerte zählt die
// höchste (v), für die Anzeige die Nennspannung (nom). Was nicht herleitbar ist, bleibt ohne Eintrag – nie eine Vermutung.
import { kindPrefix } from '../model'
import { isPin } from '../model'
import type { Board, Footprint } from '../model'
import { mpnOf } from '../export/jlc'
import { cellText } from '../parts/battery'
import { catalogLimits } from '../parts/catalog'
import { railVoltage } from '../parts/resolve'
import { findSeed, pinoutFor, type PartData } from '../parts/db'
import { partValue } from '../circuit/values'
import { FB_PIN } from '../circuit/feedback'
import { fixedVout, regulatorOf } from '../circuit/regulator'
import { netLeaf, netRole } from '../netNames'
import { regRow, ZENER_RE, zenerModel } from '../sim/models'
import { unitPins } from '../schematic/schematic'

export type SourceKind = 'vorgabe' | 'name' | 'usb' | 'batterie' | 'regler' | 'weiter' | 'diode' | 'umschalter' | 'schaltknoten' | 'teiler'
/** Eine Quelle, die ein Netz speist */
export interface VoltSource {
  /** höchste Spannung, die diese Quelle liefert */
  v: number
  /** Nennspannung (Akku 3,7 statt 4,2 V; Schaltknoten: Mittelwert) */
  nom: number
  /** kleinste Spannung im Betrieb, nur bei einer Vorgabe bekannt */
  min?: number
  how: string
  kind: SourceKind
  refs?: string[]
  /** widerspricht dem Netznamen um mehr als 15 % (z. B. wahlweise bestückte 0-Ω-Brücke) und zählt darum nicht */
  doubt?: boolean
}
export interface NetVoltage {
  /** höchste zu erwartende Spannung – für Grenzwertprüfungen */
  v: number
  /** Nennspannung – für die Anzeige */
  nom: number
  /** kleinste Spannung im Betrieb, soweit vorgegeben */
  min?: number
  /** Wie die Spannung zustande kommt, z. B. „Netzname", „Ausgang U2 (AMS1117-3.3)", „über F1", „Teiler R3/R4". */
  how: string
  /** abgeleitet (nicht direkt am Namen ablesbar) */
  derived: boolean
  refs?: string[]
  /** alle Quellen, die höchste zuerst */
  sources: VoltSource[]
}

const prefix: (f: Footprint) => string = kindPrefix
const de = (v: number) => (Math.round(v * 100) / 100).toString().replace('.', ',')

/** Zwei Ziffern hinter der Reihe = Ausgangsspannung in Zehntelvolt (ME6211C33, HT7533, MCP1700-3302, TLV75733P, LD1117S33, AP1117E33) */
const CODE2 = /(?:HT7[1358]|XC62\d\dP|XC62\d\dB|ME6211[A-Z]?|MCP170[023]T?-?|RT90(?:13|80)-?|RT9193-?|AP2112K-?|AP7361C-?|AP7333-?|AP2127K?-?|AP2204K-?|XC6220[A-Z]|XC6210[A-Z]|LP2985[A-Z]*-?|TLV70[02]|TLV733|TLV75[57]|TLV1117LV|TPS7A(?:0[2-8]|2\d)|TPS795|(?:AMS|LD|NCP|TLV|LM|AZ|AP|SPX)1117[A-Z]{0,3}-?)(\d)(\d)(?=\D|\d[A-Z]|\d?$|\d{2}[A-Z])/
/** Fest eingestellte Schaltregler, deren Spannung nur am Typ hängt. Quellen: Diodes AP63200/1/3/5, TI TPS6303x, jeweils „Ordering Information" */
const FIXED: [RegExp, number][] = [[/AP63203/, 3.3], [/AP63205/, 5], [/TPS63031/, 3.3]]

/** Printnetzteile nennen ihre Spannung am Ende: IRM-10-12, IRM-03-3.3, HLK-PM12, HLK-5M05; Hi-Link führt 5 V als PM01 und 3,3 V als PM03 */
function psuOut(t: string): number | undefined {
  const m = /IRM-?\d{1,2}-(\d{1,2}(?:\.\d)?)(?!\d)/.exec(t) ?? /HLK-?\d{0,2}(?:PM|M)(\d{2})(?!\d)/.exec(t); if (!m) return undefined
  return /HLK/.test(t) && m[1] === '01' ? 5 : /HLK/.test(t) && m[1] === '03' ? 3.3 : +m[1] || undefined
}
/** Ausgangsspannung eines Festspannungsreglers aus Wert/Typ: AMS1117-3.3, LM7805, HT7333, XC6206P332, ME6211C33, MCP1700-3302, AP2112K-3.3, 3V3 …
 *  Eine Zahl am Ende zählt nur bei Reihen, die ihre Spannung so angeben (LM2596S-12) – sonst ist sie ein Verpackungs- oder Gurtcode (AP63205WU-7). */
export function regulatorOut(text: string): number | undefined {
  const t = text.toUpperCase()
  if (/ADJ|LM317|LM337|\bADJUST/.test(t)) return undefined
  const f = FIXED.find(x => x[0].test(t)); if (f) return f[1]
  const x = psuOut(t) ?? fixedVout(t); if (x !== undefined) return x
  let m = t.match(/(?:^|[^0-9])(\d{1,2})V(\d{1,2})(?![0-9])/); if (m) return +`${m[1]}.${m[2]}`
  m = t.match(CODE2); if (m && +m[1] > 0) return +`${m[1]}.${m[2]}`
  m = t.match(/[-_ ](\d{1,2}\.\d{1,2})V?(?![0-9A])/); if (m) return +m[1]
  // TI TPS736xx, TPS795xx …: die letzten zwei Ziffern sind Zehntelvolt, „01“ heißt einstellbar. ST LF33, LF50, LF80
  m = t.match(/TPS7\d\d(\d)(\d)(?!\d)/) ?? t.match(/(?<![A-Z0-9])LF(3|5|8)([03])(?=[AC])/); if (m && +m[1] > 0) return +`${m[1]}.${m[2]}`
  m = t.match(/(?:LM|LD|LT|L|MIC|NCV|CS)(?:2596|2575|2576|2574|2595|2594|2940|2937|29150|29300|1085|1086|1084)[A-Z]*[-_ ](\d{1,2})V?$/); if (m) return +m[1]
  return undefined
}

/** Kanalart eines MOSFETs nach Typenreihe oder Beschreibung, wenn die Bauteildatenbank ihn nicht kennt; undefined = nicht zu erkennen */
export const channelByName = (f: Footprint): 'N' | 'P' | undefined => { const t = `${f.value} ${f.lib.split(':').pop()}`; return /P-?MOS|P-?CH|P-?FET|MOSFET_P|P-?Kanal|^(BSS8[34]|SU[DMP]\d+P|IRF9|DMP|AO34(01|07|15)|FDN3(38|60))|^BSC\d+P/i.test(t) ? 'P' : /N-?MOS|N-?CH|N-?FET|MOSFET_N|N-?Kanal/i.test(t) ? 'N' : catalogLimits(f)?.part?.channel }
/** Footprint nach KiCad-Muster (D_SMA, LED_0603, Diode_SMD:…), dort ist Pad 1 die Kathode. EasyEDA und LCSC benutzen ähnliche Namen mit eigener Zählung */
export const padOneIsK = (lib: string) => /(^|:)(D|LED)_/.test(lib) && !/^(easyeda|lcsc)/i.test(lib)

const cleanPin = (n: string) => n.toUpperCase().replace(/[_^]\{([^}]*)\}/g, '$1').replace(/~\{|\}|[\s_]/g, '')
/** Pin-Rolle je Pad-Nummer: Schaltplan, sonst Pinname aus der Platinendatei; nur wenn beides fehlt, die Gehäusebelegung der Datenbank. */
export function padRoles(board: Board, f: Footprint): Map<string, string> {
  const roles = new Map<string, string>()
  const sym = board.schematic?.symbols.filter(s => s.ref === f.ref) ?? []
  for (const s of sym) { const d = board.schematic!.defs[s.def]; if (d) for (const p of unitPins(d, s.unit)) roles.set(p.num, cleanPin(p.name)) }
  for (const p of f.pads) if (p.pin && !roles.get(p.num)) roles.set(p.num, cleanPin(p.pin))
  if (!roles.size) {
    const po = pinoutFor(findSeed(f.value, f.props.LibRef ?? '', f.lib), f.lib.split(':').pop() ?? '')
    po?.pins.forEach((r, i) => roles.set(String(i + 1), r))
  }
  return roles
}

const SW_ROLE = /^(SW|LX|PH|PHASE|VSW)\d?$/
/** Ladebausteine regeln am Akku, Lastschalter reichen die Spannung nur durch: beide haben VIN und VOUT, sind aber keine Regler */
const NO_REG = /TP405[46]|MCP7383|TP5100|BQ2\d{3}|CN3\d{3}|LTC40\d\d|TPS2\d{3}|AP21[4-9]\d|AP228\d|AP23[03]\d|SY628|MIC20\d\d|FPF\d|STMPS|RT97\d\d|LOAD.?SWITCH|LASTSCHALTER|LADEBAU|LADEREG|CHARGER/i
/** Flussspannung einer Diode in der Versorgung (Richtwerte): Schottky 0,2 … 0,45 V, Silizium 0,5 … 1,0 V, je nach Strom und Temperatur */
export const diodeDrop = (f: Footprint): { min: number; typ: number; max: number } => /SS\d|1N58|BAT|MBR|SB\d|SK\d|B58\d\d|PMEG|RB\d|schottky/i.test(`${f.value} ${f.lib} ${f.descr ?? ''}`) ? { min: 0.2, typ: 0.3, max: 0.45 } : { min: 0.5, typ: 0.7, max: 1 }
/**
 * Bauteildaten eines Spannungsreglers, auch wenn er nicht in der Teileliste steht: bekannte Reglerreihe (sim/models.ts), sonst Anschlüsse VIN, VOUT
 * und GND mit fester Spannung im Typ. Fehlt sie, reicht ein Ausgangsnetz mit Spannung im Namen, wenn der Eingang höher liegt. Eine Stelle für beide Simulationen,
 * Spannungsverfolgung und Inbetriebnahme. undefined = kein Regler.
 */
export function regulatorSeed(p: { ref: string; value: string; lib?: string; props?: Record<string, string>; roles?: Record<string, string>; pads: { num: string; net: string }[]; seed?: PartData }): Partial<PartData> & { cls: 'ldo' | 'switcher'; desc: string } | undefined {
  if (p.seed) return p.seed.cls === 'ldo' || p.seed.cls === 'switcher' ? { ...p.seed, cls: p.seed.cls, desc: p.seed.desc ?? '' } : undefined
  if (!/^(U|IC|VR|PS|REG|N|A)$/.test((p.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()) || NO_REG.test(`${p.value} ${p.props?.Description ?? ''}`)) return undefined
  const text = `${p.value} ${p.props?.LibRef ?? ''}`, row = regRow(text), v = regulatorOut(p.value) ?? regulatorOut(p.props?.LibRef ?? ''), vout = v !== undefined && v > 0 ? { vout: v } : {}
  if (row) return { cls: row.kind === 'ldo' ? 'ldo' : 'switcher', desc: row.bb ? 'Auf-/Abwärtswandler' : row.kind === 'boost' ? 'Aufwärtswandler' : row.kind === 'buck' ? 'Abwärtswandler' : 'Linearregler', ...vout }
  const at = (re: RegExp) => [...new Set(p.pads.filter(q => q.net && re.test(p.roles?.[q.num] ?? '')).map(q => q.net))], ins = at(/^P?V?IN\d?$|^VI$/), outs = at(/^V?OUT\d?$|^VO$|^OUTPUT$/), named = (n: string) => railVoltage(n)
  if (ins.length !== 1 || outs.length !== 1 || ins[0] === outs[0] || !p.pads.some(q => named(q.net) === 0)) return undefined
  const rail = named(outs[0]), vin = named(ins[0])
  if (v === undefined ? !(rail && rail > 0 && vin && vin > 1.05 * rail) : v <= 0) return undefined
  // Schaltregler: ein Schaltknoten am Baustein. Sonst Linearregler, der häufigere Fall bei drei bis fünf Anschlüssen
  return Object.values(p.roles ?? {}).some(r => SW_ROLE.test(r)) ? { cls: 'switcher', desc: 'Schaltregler', ...vout } : { cls: 'ldo', desc: 'Linearregler', ...vout }
}
export interface RegulatorNets { inp?: number; out?: number; topo?: 'linear' | 'buck' | 'boost'; /** Netz des Schaltknotens */ sw?: number; /** Ausgangsspannung laut Typ */ v?: number }
/**
 * Ein- und Ausgang eines Spannungsreglers (undefined = kein Regler). Darüber entscheidet circuit/regulator.ts – für Simulation, Wärme und
 * Prüfungen gleich. Was es ablehnt (Regler für negative Spannungen), geht hier nur nach eindeutigen Pinnamen; sonst bleibt es offen.
 */
export function regulatorNets(board: Board, f: Footprint, isGnd = (n: number) => railVoltage(board.nets[n]) === 0, roles = padRoles(board, f)): RegulatorNets | undefined {
  const own = findSeed(f.value, f.props.LibRef ?? '', f.lib), seed = own ?? regulatorSeed({ ref: f.ref, value: f.value, lib: f.lib, props: f.props, roles: Object.fromEntries(roles), pads: f.pads.filter(x => isPin(x)).map(x => ({ num: x.num, net: board.nets[x.net] ?? '' })) })
  // Unbekannter Typ: Ein Rückführpin mit Drossel am Schaltknoten verrät den Schaltregler auch ohne Eintrag in der Teileliste
  const isBridge = [...roles.values()].includes('L1') && [...roles.values()].includes('L2')   // Auf-/Abwärtsregler: Drossel zwischen zwei Schaltknoten
  const looks = () => /regulator|regler|LDO/i.test(`${f.lib} ${f.props.Description ?? ''}`) || [...roles.values()].some(r => FB_PIN.test(r)) && ([...roles.values()].some(r => SW_ROLE.test(r)) || isBridge)
  if (seed ? seed.cls !== 'ldo' && seed.cls !== 'switcher' : !looks()) return undefined
  const pick = (re: RegExp) => [...new Set(f.pads.filter(x => x.net && !isGnd(x.net) && re.test(roles.get(x.num) ?? '')).map(x => x.net))], one = (l: number[]) => l.length === 1 ? l[0] : undefined
  const v = seed?.vout ?? regulatorOut(f.value) ?? regulatorOut(f.props.LibRef ?? ''), swPin = one(pick(SW_ROLE))
  // regulator.ts liest Anschlussnamen vom Pad: die Pinnamen der Platinendatei an die Stelle der Nummer setzen
  const g = f.pads.some(x => x.pin) ? { ...f, pads: f.pads.map(x => x.pin && /^[A-Z]{2,}/i.test(cleanPin(x.pin)) ? { ...x, num: cleanPin(x.pin) } : x) } : f
  const x = regulatorOf(board, g, { cls: swPin !== undefined || isBridge ? 'switcher' : 'ldo', desc: isBridge ? 'Auf-/Abwärtsregler' : '', ...seed, ...(v !== undefined ? { vout: v } : {}) }, isGnd)
  if ('why' in x) return { inp: one(pick(/^(IN|VIN|VI|INPUT|PVIN)$/)), out: one(pick(/^(OUT|VOUT|VO|OUTPUT)$/)), sw: swPin, v }
  const coil = x.coil ? board.footprints.find(q => q.ref === x.coil!.replace(/^Drossel /, '')) : undefined, far = x.topo === 'boost' ? x.inp : x.out
  return { inp: x.inp, out: x.out, topo: x.topo, sw: coil?.pads.find(q => q.net && q.net !== far)?.net ?? swPin, v: /^Netzname/.test(x.vsetFrom) ? undefined : x.vset }
}

// ---------------------------------------------------------------- Umschalter (Power-Mux)

/**
 * Umschalter mit zwei Eingängen und einem Ausgang (Power-Mux): Der Ausgang folgt der höheren Eingangsspannung bzw. nach
 * Priorität (Schwelle am PR-Pin), abzüglich des Spannungsfalls im Schalter. Nur Typen, deren Funktion ich aus der
 * Funktionsbeschreibung kenne; der Abfall ist ein Richtwert (Schalter im Milliohmbereich), kein Datenblattwert.
 */
const MUX = [
  { re: /TPS212[01]/i, name: 'TPS2121' }, { re: /TPS211[67]/i, name: 'TPS2116/TPS2117' }, { re: /TPS211[0-5]/i, name: 'TPS211x' }
]
/** geschätzter Spannungsfall im Umschalter bei Inbetriebnahme-Strömen (V) – Richtwert, nicht aus dem Datenblatt */
export const MUX_DROP = 0.05
export interface Mux { f: Footprint; name: string; ins: number[]; out: number; drop: number }
const isPassive = (f: Footprint) => /^(R|C)$/.test(prefix(f))

/**
 * Eingänge und Ausgang eines Umschalters: aus den Pinnamen (IN1, IN2, OUT), sonst aus der Beschaltung –
 * der Ausgang ist das Netz an mehreren Pins des Bausteins, ein Eingang ein weiteres Netz, an dem etwas anderes als nur
 * Widerstände und Kondensatoren hängt (Steuerpins wie PR1/PR2, ILM, CT enden in Teilern und Kondensatoren).
 */
export function findMuxes(board: Board): Mux[] {
  const res: Mux[] = []
  for (const f of board.footprints) {
    if (!f.ref || f.dnp) continue
    const m = MUX.find(e => e.re.test(`${f.value} ${f.props.LibRef ?? ''} ${mpnOf(f.props)}`))
    if (!m) continue
    const pads = f.pads.filter(x => isPin(x) && x.net)
    const roles = padRoles(board, f)
    const byRole = (re: RegExp) => [...new Set(pads.filter(x => re.test(roles.get(x.num) ?? '')).map(x => x.net))]
    let ins = byRole(/^V?IN[12]$/), outs = byRole(/^V?OUT$/)
    if (!ins.length || outs.length !== 1) {
      const count = new Map<number, number>()
      for (const x of pads) if (railVoltage(board.nets[x.net]) !== 0) count.set(x.net, (count.get(x.net) ?? 0) + 1)
      outs = [...count].filter(([, k]) => k >= 2).map(([n]) => n)
      ins = [...count.keys()].filter(n => !outs.includes(n) && (railVoltage(board.nets[n]) !== undefined || board.footprints.some(g => g !== f && g.ref && !g.dnp && !isPassive(g) && g.pads.some(x => x.net === n))))
    }
    if (outs.length !== 1 || !ins.length) continue
    res.push({ f, name: m.name, ins, out: outs[0], drop: MUX_DROP })
  }
  return res
}

// ---------------------------------------------------------------- Akku

/** Ladeschluss- und Nennspannung je Zelle. Li-Ion 4,20/3,7 V (übliche Zellen); LiFePO4 3,65/3,2 V: Zellen-Datenblätter 26650 und 18650, „Charge Voltage" 3,65 V ± 0,05 V */
const CELL = { li: { v: 4.2, nom: 3.7 }, lfp: { v: 3.65, nom: 3.2 } }
/** Höchst- und Nennspannung eines Akkus aus seinem Text; note nennt eine Annahme */
export function batteryVolts(text: string): { v: number; nom: number; li: boolean; note: string } | undefined {
  const t = text.replace(/(\d),(\d)/g, '$1.$2'), said = +(t.match(/(?<![\d.])(\d{1,2}(?:\.\d+)?)\s*V(?![A-Z0-9])/i)?.[1] ?? 0)
  const lfp = /LiFePO?4?|(?<![A-Z])LFP|IFR\s?\d{5}/i.test(t), li = lfp || /(?<![A-Z])Li(?![A-Z])|Li-?(ion|po|poly|polymer)|lithium-?(ion|poly)|LIR\d{4}|(?<!\d)(18650|21700|14500|16340|26650)(?!\d)/i.test(t) || /(?<!\d)(3\.[67]|7\.[24]|11\.1|14\.[48])(?!\d)/.test(said ? String(said) : '')
  if (!li) return said > 0 ? { v: said, nom: said, li: false, note: '' } : undefined
  const c = lfp ? CELL.lfp : CELL.li, s = +(t.match(/(?<![A-Z0-9])(\d{1,2})S(?:\d{1,2}P)?(?![A-Z0-9])/i)?.[1] ?? 0)
  if (s > 0) return { v: c.v * s, nom: c.nom * s, li: true, note: '' }
  // ohne „2S" aus der Nennspannung: 7,4 V = 2 Zellen. Passt sie zu keiner Zellenzahl (Lithium-Batterie 3 V), gilt sie selbst
  if (said > 0) { const n = Math.round(said / c.nom); return n >= 1 && Math.abs(said - n * c.nom) <= 0.15 * n ? { v: c.v * n, nom: c.nom * n, li: true, note: '' } : { v: said, nom: said, li: false, note: '' } }
  return { v: c.v, nom: c.nom, li: true, note: ', 1 Zelle angenommen' }
}

// ---------------------------------------------------------------- Netzspannungen

type Src = VoltSource & { key: string }
const RANK: Record<SourceKind, number> = { vorgabe: -1, name: 0, usb: 1, regler: 1, batterie: 1, umschalter: 2, weiter: 3, diode: 3, schaltknoten: 3, teiler: 4 }
const PROTECT = /zener|Z\d|TVS|ESD|SMAJ|SMBJ|SMF\d|P6KE|PESD|USBLC|SRV05|BZX|BZT/i
const SW_NAME = /(^|[^A-Z])(SW|LX|PHASE|PH)(_?NODE)?\d*([^A-Z]|$)/
/** Namen einer Schiene, die sich um mehr als 15 % unterscheiden, meinen nicht dieselbe Spannung (3,7 und 4,2 V eines Akkus schon) */
const agree = (a: number, b: number) => Math.abs(a - b) <= 0.15 * Math.max(Math.abs(a), Math.abs(b))

/** Pads mit einer Netznummer, zu der die Datei keinen Namen nennt: Das Netz bekommt einen leeren Namen, damit die Prüfungen weiterlaufen */
export function withNetNames(board: Board): Board {
  let top = 0; for (const f of board.footprints) for (const p of f.pads) if (p.net > top) top = p.net
  return top < board.nets.length && board.nets.every(n => typeof n === 'string') ? board : { ...board, nets: Array.from({ length: Math.max(top + 1, board.nets.length) }, (_, i) => board.nets[i] ?? '') }
}

/** Netznummer zu einem Namen, mit oder ohne führenden Schrägstrich; genaue Schreibweise zuerst. −1 = gibt es nicht */
export function netIndex(board: Board, name: string): number {
  const i = board.nets.indexOf(name), p = (s: string) => s.replace(/^\//, '').toUpperCase(); return i > 0 ? i : name ? board.nets.findIndex((n, k) => k > 0 && p(n) === p(name)) : -1
}
/** Zenerspannung aus Typ oder Wert (BZT52C10, BZX84C5V1, MMSZ5231, 5V1); undefined, wenn es keine Z-Diode oder nicht lesbar ist */
export function zenerVolts(f: Footprint): number | undefined {
  const t = `${f.value} ${f.lib.split(':').pop() ?? ''}`
  return !ZENER_RE.test(t) && !/^\s*\d+([.,]\d+)?V\d*\s*$/i.test(f.value) ? undefined : zenerModel(f.value)?.el.bv ?? zenerModel(f.props?.LibRef ?? '')?.el.bv
}

export function netVoltages(raw: Board): Map<number, NetVoltage> {
  const board = withNetNames(raw)
  const at = new Map<number, Map<string, Src>>()
  const named = new Map<number, number>()
  board.nets.forEach((name, n) => { const v = n ? railVoltage(name) : undefined; if (v !== undefined) named.set(n, v) })
  // Der Eintrag im Projekt geht dem Namen vor, auch an VSS (negative Schiene eines Treibers) und an einem Bezug, der nicht GND heißt
  const said = new Map(Object.entries(board.netVolts ?? {}).map(([k, x]) => [netIndex(board, k), x] as const).filter(([n]) => n > 0))
  // 0 V mit Bereich nach beiden Seiten ist der Schaltknoten einer Endstufe an ± Versorgung, keine Masse
  const swings = (x: { min: number; max: number }) => x.min < 0 && x.max > 0
  for (const [n, x] of said) if (!x.nom && !swings(x)) named.set(n, 0); else if (named.get(n) === 0) named.delete(n)
  const how0 = new Map<number, { how: string; refs?: string[] }>()
  // P12 und N12: ±12 V, wenn an beiden ein Stützkondensator nach Masse hängt. Allein heißen so auch Pins und Leiter
  const byLeaf = new Map(board.nets.map((s, n) => [netLeaf(s), n] as const)), zero = (n: number) => named.get(n) === 0
  const backed = (n: number) => board.footprints.some(f => /^C\d/.test(f.ref) && !f.dnp && f.pads.some(p => p.net === n) && f.pads.some(p => p.net !== n && zero(p.net)) && (partValue(f, 'F').value?.v ?? 0) >= 0.9e-7)
  for (const [leaf, n] of byLeaf) {
    const m = /^N(\d{1,2})$/.exec(leaf), p = m ? byLeaf.get(`P${m[1]}`) : undefined
    if (m && p !== undefined && +m[1] >= 3 && !named.has(n) && !named.has(p) && backed(n) && backed(p)) { named.set(n, -m[1]); named.set(p, +m[1]); for (const x of [n, p]) how0.set(x, { how: 'Netzname, als Schienenpaar gelesen' }) }
  }
  // VSS neben GND mit einer Z-Diode dazwischen, Kathode an GND: VSS liegt um deren Spannung unter Masse
  for (const [n, u] of named) if (u === 0 && !said.has(n) && /^[ADP]?VSS/.test(netLeaf(board.nets[n]))) for (const f of board.footprints) {
    const z = !f.dnp && /^(D|ZD|DZ|Z)\d/.test(f.ref) && f.pads.some(p => p.net === n) ? zenerVolts(f) : undefined; if (!z) continue
    const r = padRoles(board, f), at = (re: RegExp) => f.pads.find(p => p.net && re.test(r.get(p.num) ?? ''))?.net, k = at(/^(K|C|CATHODE|KATHODE)$/)
    if (at(/^(A|ANODE)$/) === n && k && k !== n && zero(k)) { named.set(n, -z); how0.set(n, { how: `Z-Diode ${f.ref} nach ${board.nets[k]}`, refs: [f.ref] }) }
  }
  const isGnd = (n: number) => named.get(n) === 0
  const put = (n: number, key: string, s: VoltSource): boolean => {
    if (!(n > 0) || isGnd(n) && s.kind !== 'name') return false
    const l = at.get(n) ?? new Map<string, Src>(), old = l.get(key)
    if (old && Math.abs(old.v - s.v) < 1e-6 && Math.abs(old.nom - s.nom) < 1e-6) return false
    l.set(key, { ...s, key }); at.set(n, l); return true
  }
  /** maßgebende Quelle: die höchste; liegen mehrere fast gleichauf, die mit der besseren Herkunft. except = nicht zurück über dasselbe Bauteil */
  const best = (n: number, except?: string): Src | undefined => {
    const l = [...(at.get(n)?.values() ?? [])].filter(s => s.key !== except && !s.doubt); if (!l.length) return undefined
    const given = l.find(s => s.kind === 'vorgabe'); if (given) return given
    const nm = l.find(s => s.kind === 'name'), same = nm && nm.v < 0 ? l.filter(s => s.v <= 0) : l
    const top = Math.max(...same.map(s => Math.abs(s.v)))
    return same.filter(s => Math.abs(s.v) >= top - 0.05 - 0.01 * top).sort((a, b) => RANK[a.kind] - RANK[b.kind] || Math.abs(b.v) - Math.abs(a.v))[0]
  }
  // 1) Netznamen
  for (const [n, v] of named) put(n, 'name', { v, nom: v, how: 'Netzname', kind: 'name', ...how0.get(n) })
  // Eintrag im Projekt (Entwurfsplan oder Nutzer): geht Namen und Herleitung vor
  for (const [n, x] of said) {
    if (!x.nom && !swings(x)) continue
    const low = Math.abs(x.min) > Math.abs(x.max), nm = at.get(n)?.get('name')
    put(n, 'vorgabe', { v: low ? x.min : x.max, nom: x.nom, min: low ? x.max : x.min, how: x.source === 'plan' ? 'Entwurfsplan' : 'Angabe des Nutzers', kind: 'vorgabe' })
    if (nm && !agree(nm.v, x.nom)) nm.doubt = true
  }

  const parts = board.footprints.filter(f => f.ref && !f.dnp)
  const on = new Map<number, { f: Footprint; num: string }[]>()
  for (const f of parts) for (const p of f.pads) if (p.net && isPin(p)) { const l = on.get(p.net); if (l) l.push({ f, num: p.num }); else on.set(p.net, [{ f, num: p.num }]) }
  const rolesOf = new Map<Footprint, Map<string, string>>()
  const roles = (f: Footprint) => { let r = rolesOf.get(f); if (!r) rolesOf.set(f, r = padRoles(board, f)); return r }

  // 2) Quellen: USB-VBUS, Akku, Reglerausgänge
  const regs: ({ f: Footprint } & RegulatorNets)[] = [], switchNets = new Set<number>()
  for (const f of parts) {
    const p = prefix(f), text = `${f.value} ${f.lib}`
    // USB: VBUS-Pins (Typ C A4/B4/A9/B9, Micro/Mini Pin 1, oder Pinname VBUS)
    if ((p === 'J' || p === 'USB' || p === 'CN' || p === 'P') && /USB/i.test(text)) {
      const typeC = f.pads.some(x => /^[AB]5$/i.test(x.num)), r = roles(f)
      for (const pad of f.pads) {
        const nm = r.get(pad.num) ?? ''
        if (pad.net && (/^VBUS\d?$/.test(nm) || (typeC ? /^[AB](4|9)([AB](4|9))?$/i.test(pad.num) : pad.num === '1' && !r.size))) put(pad.net, f.ref, { v: 5, nom: 5, how: `USB-VBUS an ${f.ref}`, kind: 'usb', refs: [f.ref] })
      }
    }
    const cell = p === 'BT' || /battery|akku|li-?ion|lipo|18650/i.test(text) ? '' : cellText(board, f)
    if (cell !== undefined) {
      // Pluspol: benannter Pin, sonst benanntes Netz (BAT+), sonst Pad 1 – aber nie ein Netz, das Masse ist oder „minus" heißt
      const minus = (n: number) => isGnd(n) || /(-|NEG|MINUS)$/.test(netLeaf(board.nets[n])), r = roles(f), pads = f.pads.filter(x => x.net && isPin(x))
      const plus = pads.find(x => /^(\+.*|V?BAT\+|P\+|POS(ITIVE)?|PLUS)$/i.test(r.get(x.num) ?? '') || x.num === '+') ?? pads.find(x => /^\+?V?BAT(T(ERY)?)?\d?\+$|^BAT(T)?_?(POS|PLUS)$/.test(netLeaf(board.nets[x.net])))
        ?? pads.find(x => x.num === '1' && !minus(x.net)) ?? (pads.some(x => x.num === '1' && minus(x.net)) ? pads.find(x => x.num === '2' && !minus(x.net)) : undefined)
      const b = batteryVolts(cell || cellText(board, f) || `${f.value} ${f.lib.split(':').pop() ?? ''} ${f.props.Description ?? ''}`)
      if (plus && b) put(plus.net, f.ref, { v: b.v, nom: b.nom, how: `Akku/Batterie ${f.ref}${b.li ? ` (voll geladen${b.note})` : ''}`, kind: 'batterie', refs: [f.ref] })
    }
    const seed = findSeed(f.value, f.props.LibRef ?? '', f.lib)
    if (seed?.cls === 'psu') {
      const v = regulatorOut(f.value) ?? 0, o = f.pads.filter(x => x.net && /^(\+V?O(UT)?|\+V|VO\+?|VOUT\+?|\+)$/.test(roles(f).get(x.num) ?? ''))
      if (v > 0) for (const x of o) put(x.net, f.ref, { v, nom: v, how: `Ausgang ${f.ref} (${f.value})`, kind: 'regler', refs: [f.ref] })
    } else {
      const g = regulatorNets(board, f, isGnd, roles(f)); if (!g) continue
      regs.push({ f, ...g }); if (g.sw) switchNets.add(g.sw)
      if (g.out !== undefined && g.v !== undefined) put(g.out, f.ref, { v: g.v, nom: g.v, how: `Ausgang ${f.ref} (${f.value})`, kind: 'regler', refs: [f.ref] })
    }
  }
  // „5V_VIN" kann der Eingang des 5-V-Wandlers sein (Spannung unbekannt) oder eine 5-V-Schiene am Eingang der Platine. Die Schiene gilt nur, wenn
  // ein Abwärts- oder Linearregler für eine kleinere Spannung daran hängt und keiner, der diese Spannung erst erzeugt
  board.nets.forEach((name, n) => {
    const m = n && !named.has(n) ? /^\+?(\d{1,3})V(\d*)[-_]VIN$/.exec(netLeaf(name)) : null; if (!m) return
    const v = +`${m[1]}.${m[2] || 0}`, fed = regs.filter(r => r.inp === n)
    const low = fed.find(r => r.topo !== 'boost' && r.v !== undefined && r.v > 0 && r.v < 0.9 * v)
    if (v > 0 && low && fed.every(r => r.v !== undefined && Math.abs(r.v - v) > 0.1 * v)) put(n, 'name', { v, nom: v, how: `Netzname, als Schiene gelesen, weil ${low.f.ref} daraus ${de(low.v!)} V macht`, kind: 'name', refs: [low.f.ref] })
  })
  // „LED_5V", „FAN_12V": Versorgung des Verbrauchers oder das geschaltete Ende hinter Widerstand und Transistor? Als Schiene gilt der Name
  // nur mit Beleg: Reglerausgang, Stützkondensator ab 100 nF nach Masse oder der Versorgungspin eines Bausteins daran
  board.nets.forEach((name, n) => {
    const r = n && !named.has(n) ? netRole(name) : undefined; if (!r?.load || r.volts === undefined) return
    const why = regs.find(x => x.out === n)?.f.ref ?? (on.get(n) ?? []).find(x => prefix(x.f) === 'C' ? (partValue(x.f, 'F').value?.v ?? 0) >= 0.9e-7 && x.f.pads.some(q => q.net !== n && isGnd(q.net))
      : /^(U|IC|D|LED)$/.test(prefix(x.f)) && /^[ADP]?V(DD|CC|IN|S|M)[A-Z]?\d?$|^V\+$/.test(roles(x.f).get(x.num) ?? ''))?.f.ref
    if (why) put(n, 'name', { v: r.volts, nom: r.volts, how: `Netzname, als Schiene gelesen, weil ${why} daran hängt`, kind: 'name', refs: [why] })
  })
  // „5V_SW" an der Drossel ist der Schaltknoten des 5-V-Wandlers: Der Name nennt dessen Ausgang, nicht die Spannung am Knoten
  for (const [n, v] of named) if (v && SW_NAME.test(netLeaf(board.nets[n])) && (switchNets.has(n) || (on.get(n) ?? []).some(x => prefix(x.f) === 'L'))) { at.get(n)!.get('name')!.doubt = true; switchNets.add(n) }

  // 3) Verbindungen: verlustlose Zweipole, Dioden, Umschalter
  const muxes = findMuxes(board), ohms = new Map<Footprint, number | undefined>()
  const ohm = (f: Footprint) => { if (!ohms.has(f)) ohms.set(f, partValue(f, 'Ω').value?.v); return ohms.get(f) }
  const netsOf = (f: Footprint) => [...new Set(f.pads.filter(x => isPin(x) && x.net).map(x => x.net))]
  /** Schaltknoten: so benannt, am SW-Pin eines Reglers oder Drossel an Halbbrücke bzw. Transistor mit Freilaufdiode nach Masse */
  const isSwitch = (n: number) => {
    if (switchNets.has(n)) return true
    if (named.has(n)) return false
    const l = on.get(n) ?? [], nm = SW_NAME.test(netLeaf(board.nets[n]))
    if (l.some(x => /^(U|IC)$/.test(prefix(x.f)) && SW_ROLE.test(roles(x.f).get(x.num) ?? ''))) return true
    if (!l.some(x => prefix(x.f) === 'L')) return false
    const q = new Set(l.filter(x => prefix(x.f) === 'Q').map(x => x.f)).size, u = l.some(x => /^(U|IC)$/.test(prefix(x.f)))
    return nm || q >= 2 || (q > 0 || u) && l.some(x => prefix(x.f) === 'D' && !PROTECT.test(`${x.f.value} ${x.f.lib}`) && netsOf(x.f).some(m => m !== n && isGnd(m)))
  }
  /** Bootstrap-Netz: über einen Kondensator an einen Schaltknoten oder an die Mitte einer Halbbrücke gehängt, liegt also zeitweise weit über seiner Speisung */
  const isBoot = (n: number) => (on.get(n) ?? []).some(x => /^(BOOT|BST|CBOOT|CB|HB|VB|VBST)\d?$/.test(roles(x.f).get(x.num) ?? '') || prefix(x.f) === 'C' && netsOf(x.f).some(m => m !== n && !named.has(m)
    && (isSwitch(m) || new Set((on.get(m) ?? []).filter(y => prefix(y.f) === 'Q').map(y => y.f)).size >= 2)))
  /** Drain und Source eines P-Kanal-MOSFETs, dessen Gate direkt oder über einen Widerstand an Masse liegt */
  function passFet(f: Footprint): { a: number; b: number } | undefined {
    if ((findSeed(f.value, f.props.LibRef ?? '', f.lib)?.channel ?? channelByName(f)) !== 'P') return undefined
    const r = roles(f), by = (re: RegExp) => f.pads.find(x => x.net && isPin(x) && re.test(r.get(x.num) || x.num.toUpperCase()))?.net, g = by(/^(G|GATE)$/), a = by(/^(D\d?|DRAIN)$/), b = by(/^(S\d?|SOURCE)$/)
    if (!g || !a || !b || a === b || isGnd(a) || isGnd(b)) return undefined
    return isGnd(g) || (on.get(g) ?? []).some(x => prefix(x.f) === 'R' && netsOf(x.f).some(isGnd)) ? { a, b } : undefined
  }
  const links: { f: Footprint; a: number; b: number; oneWay?: boolean }[] = [], diodes: { f: Footprint; a: number; k: number; drop: number }[] = []
  for (const f of parts) {
    const p = prefix(f), nets = netsOf(f)
    if (nets.length === 2) {
      const [a, b] = nets
      if (p === 'F' || p === 'FB' || (p === 'L' && !/coupled|trafo|transformer/i.test(f.lib) && !isSwitch(a) && !isSwitch(b)) || (p === 'R' || p === 'JP') && (ohm(f) ?? 1) <= 0.5) { links.push({ f, a, b }); continue }
    }
    // Verpolschutz: P-Kanal-MOSFET, Drain am Eingang, Gate nach Masse. Eingeschaltet reicht er die Spannung an die Source weiter
    if ((p === 'Q' || p === 'T') && nets.length === 3) { const l = passFet(f); if (l) links.push({ f, ...l, oneWay: true }); continue }
    if (p !== 'D' || nets.length < 2 || nets.length > 3 || /LED/i.test(`${f.value} ${f.lib}`) || PROTECT.test(`${f.value} ${f.lib}`)) continue
    // Diode: Anode → Kathode nach Pinnamen. Ohne Namen gilt „Pad 1 = Kathode" nur bei Footprints nach KiCad-Muster (D_SMA, Diode_SMD:…);
    // andere Bibliotheken zählen auch andersherum, dort bleibt die Richtung offen
    const r = roles(f), pads = f.pads.filter(x => isPin(x) && x.net), kc = padOneIsK(f.lib) || /^Diode_/.test(f.lib)
    const role = (x: { num: string }) => { const t = r.get(x.num) || x.num; return /^(K\d?|KK|C|-|CATHODE|KATHODE)$/i.test(t) ? 'K' : /^(A\d?|\+|ANODE)$/i.test(t) ? 'A' : kc && !r.size && nets.length === 2 ? x.num === '1' ? 'K' : 'A' : '' }
    const side = (w: string) => [...new Set(pads.filter(x => role(x) === w).map(x => x.net))], com = [...new Set(pads.filter(x => /^COM$/i.test(r.get(x.num) || x.num)).map(x => x.net))]
    let ks = side('K'), as = side('A')
    // Der gemeinsame Anschluss einer Doppeldiode ist das Gegenstück der anderen: Kathode bei BAT54C, Anode bei BAT54A. In Reihe (BAT54S) bleibt es offen
    if (com.length) { if (ks.length && as.length) continue; if (ks.length) as = com; else ks = com }
    if (!ks.length || !as.length || ks.length > 1 && as.length > 1 || as.some(a => ks.includes(a))) continue
    const drop = diodeDrop(f).typ
    for (const a of as) for (const k of ks) diodes.push({ f, a, k, drop })
  }
  /** Quelle über einen verlustlosen Zweipol; dem Namen des Zielnetzes widersprechende Werte zählen nicht */
  const over = (t: { f: Footprint }, from: number, to: number): boolean => {
    const s = best(from, t.f.ref), nm = named.get(to)
    if (!s || !s.v) return false
    if ([...(at.get(to)?.values() ?? [])].some(x => x.key !== t.f.ref && !['weiter', 'diode', 'teiler'].includes(x.kind) && Math.abs(x.v - s.v) < 0.05)) return false
    return put(to, t.f.ref, { v: s.v, nom: s.nom, ...(s.min !== undefined ? { min: s.min } : {}), how: `über ${t.f.ref} von ${board.nets[from]}`, kind: 'weiter', refs: [t.f.ref], ...(nm !== undefined && !agree(nm, s.v) ? { doubt: true } : {}) })
  }
  const run = (): boolean => {
    let any = false
    for (let k = 0, ch = true; ch && k < 200; k++) {
      ch = false
      for (const t of links) { ch = over(t, t.a, t.b) || ch; if (!t.oneWay) ch = over(t, t.b, t.a) || ch }
      for (const t of diodes) {
        const s = best(t.a, t.f.ref); if (!s || s.v <= 0 || isBoot(t.k) || isSwitch(t.k)) continue
        ch = put(t.k, `${t.f.ref}.${t.a}`, { v: Math.max(0, s.v - t.drop), nom: Math.max(0, s.nom - t.drop), how: `${de(s.v)} V über ${t.f.ref} (−${de(t.drop)} V)`, kind: 'diode', refs: [t.f.ref] }) || ch
      }
      any ||= ch
    }
    // Umschalter: Ausgang = höchste bekannte Eingangsspannung − Abfall (Eingänge ohne bekannte Spannung bleiben unberücksichtigt)
    for (const mx of muxes) {
      const known = mx.ins.map(n => ({ n, s: best(n) })).filter(x => x.s && x.s.v > 0).sort((x, y) => y.s!.v - x.s!.v)
      if (!known.length) continue
      const unknown = mx.ins.filter(n => !known.some(x => x.n === n)), top = known[0].s!
      const how = `Umschalter ${mx.f.ref} (${mx.f.value}): Ausgang = höhere Eingangsspannung bzw. nach Priorität, abzüglich Abfall – ${de(top.v)} V an ${board.nets[known[0].n]} − ${de(mx.drop)} V`
        + (unknown.length ? `; ${unknown.map(n => board.nets[n]).join(', ')} ohne bekannte Spannung (gilt, solange dort nicht mehr anliegt)` : '')
        + `; Quelle: Funktionsbeschreibung, Abfall geschätzt`
      any = put(mx.out, mx.f.ref, { v: Math.max(0, top.v - mx.drop), nom: Math.max(0, top.nom - mx.drop), how, kind: 'umschalter', refs: [mx.f.ref] }) || any
    }
    // Schaltknoten: Spitze = Eingang (Abwärtswandler) bzw. Ausgang (Aufwärtswandler), im Mittel die Spannung hinter der Drossel
    for (const g of regs) {
      if (!g.sw || !g.topo || g.topo === 'linear') continue
      const [top, low] = g.topo === 'boost' ? [g.out, g.inp] : [g.inp, g.out], hi = top === undefined ? undefined : best(top), mid = low === undefined ? undefined : best(low)
      if (hi && hi.v > 0) any = put(g.sw, `sw ${g.f.ref}`, { v: hi.v, nom: mid?.nom ?? hi.nom, how: `Schaltknoten ${g.f.ref}: taktet zwischen 0 V und ${de(hi.v)} V`, kind: 'schaltknoten', refs: [g.f.ref] }) || any
    }
    return any
  }
  for (let pass = 0; pass < 20; pass++) { const a = run(), b = dividers(); if (!a && !b) break }

  // ---- Spannungsteiler: unbekannte Netze, an denen nur Widerstände, Kondensatoren, IC-Eingänge und Schutzdioden hängen, als Widerstandsnetz lösen
  function dividers(): boolean {
    const free = (n: number) => ![...(at.get(n)?.values() ?? [])].some(s => s.kind !== 'teiler' && !s.doubt)
    const isR = (f: Footprint) => prefix(f) === 'R' && netsOf(f).length === 2
    const clamps = new Map<number, { v: number; ref: string }>(), below = new Map<number, { v: number; ref: string }>()
    /** Taugt das Netz als Knoten? Alles, was Strom liefern oder ziehen kann, schließt es aus */
    const node = (n: number): boolean => (on.get(n) ?? []).every(({ f, num }) => {
      const p = prefix(f), role = roles(f).get(num) ?? ''
      if (p === 'R') return isR(f) && ohm(f) !== undefined
      if (/^(C|TP|SW|S|BTN|FID)$/.test(p)) return true
      if (/^(U|IC|A|M)$/.test(p)) return !/^(V?OUT\w*|VO|V?SW\d?|LX\d?|PH(ASE)?|VREF|REF)$/.test(role)
      if (p !== 'D' || !PROTECT.test(`${f.value} ${f.lib}`) && !/BAT54S|BAV99/i.test(f.value) || /LED/i.test(`${f.value} ${f.lib}`)) return false
      // Schutzdiode: sperrt im Betrieb. Eine Z-Diode nach Masse mit lesbarer Spannung und eine Klemmdiode an eine Schiene begrenzen das Netz
      const far = netsOf(f).filter(m => m !== n); if (!far.length || !far.every(m => best(m))) return false
      const hi = Math.max(...far.map(m => best(m)!.v)), z = zenerVolts(f)
      // Kathode an Masse: begrenzt nach unten, an einer negativen Schiene ist das die Stabilisierung
      if (z && !hi && /^(A|ANODE)$/.test(role)) { below.set(n, { v: -z, ref: f.ref }); return true }
      const c = hi > 0 ? hi + 0.3 : z || undefined
      if (c !== undefined && !(clamps.get(n)?.v! <= c)) clamps.set(n, { v: c, ref: f.ref })
      return true
    })
    const seen = new Set<number>(); let any = false
    for (let n0 = 1; n0 < board.nets.length; n0++) {
      if (seen.has(n0) || !free(n0) || !(on.get(n0) ?? []).some(x => prefix(x.f) === 'R') || !node(n0)) { seen.add(n0); continue }
      const comp = [n0], rs = new Set<Footprint>(), bound = new Map<number, Src>(); let open = false
      seen.add(n0)
      for (let i = 0; i < comp.length && !open; i++) for (const { f } of on.get(comp[i]) ?? []) if (isR(f) && !rs.has(f)) {
        rs.add(f)
        const m = netsOf(f).find(x => x !== comp[i])!; if (comp.includes(m) || bound.has(m)) continue
        const s = free(m) ? undefined : best(m)
        if (s) bound.set(m, s); else if (free(m) && node(m) && comp.length < 32) { comp.push(m); seen.add(m) } else open = true
      }
      const bv = [...bound.values()].map(s => s.v)
      if (open || !bv.length || !(Math.max(...bv) > 0 && Math.min(...bv) <= 0 || Math.min(...bv) < 0 && comp.some(n => below.has(n)))) continue
      const solve = (key: 'v' | 'nom'): number[] => {
        const N = comp.length, M = comp.map(() => new Float64Array(N + 1))
        for (const f of rs) {
          const [a, b] = netsOf(f), g = 1 / Math.max(1e-3, ohm(f)!)
          for (const [x, y] of [[a, b], [b, a]]) { const i = comp.indexOf(x); if (i < 0) continue; M[i][i] += g; const j = comp.indexOf(y); if (j >= 0) M[i][j] -= g; else M[i][N] += g * bound.get(y)![key] }
        }
        for (let i = 0; i < N; i++) { let p = i; for (let r = i + 1; r < N; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r; [M[i], M[p]] = [M[p], M[i]]; for (let r = 0; r < N; r++) if (r !== i) { const q = M[r][i] / M[i][i]; if (q) for (let c = i; c <= N; c++) M[r][c] -= q * M[i][c] } }
        return comp.map((_, i) => M[i][N] / M[i][i])
      }
      const v = solve('v'), nom = solve('nom'), at0 = (n: number) => comp.includes(n) ? v[comp.indexOf(n)] : bound.get(n)!.v, top = Math.max(...bv) || Math.min(...bv)
      // stromdurchflossene Widerstände: Ein Zweig, der nur zu einem IC-Eingang führt, ändert nichts
      const live = [...rs].filter(f => { const [a, b] = netsOf(f); return Math.abs(at0(a) - at0(b)) > 1e-6 * Math.abs(top) || comp.some(n => below.has(n)) })
      const text = (n: number, via: string[] = []): { how: string; refs: string[] } | undefined => {
        const own = live.filter(f => netsOf(f).includes(n)), far = (f: Footprint) => netsOf(f).find(x => x !== n)!
        if (!own.length) { const r = [...rs].find(f => netsOf(f).includes(n) && !via.includes(f.ref) && comp.includes(far(f))); if (!r) return undefined; const t = text(far(r), [...via, r.ref]); return t && { how: `${t.how}, über ${r.ref}`, refs: t.refs } }
        const l = [...own].sort((a, b) => at0(far(b)) - at0(far(a)))
        if (own.length === 2 && bound.has(far(l[0])) && bound.has(far(l[1]))) return { how: `Teiler ${l[0].ref}/${l[1].ref} an ${de(at0(far(l[0])))} V`, refs: [l[0].ref, l[1].ref] }
        const refs = live.map(f => f.ref); return { how: `Teiler ${refs.slice(0, 6).join('/')}${refs.length > 6 ? '/…' : ''} an ${de(top)} V`, refs }
      }
      comp.forEach((n, i) => {
        const c = clamps.get(n), t = text(n); if (!t || !Number.isFinite(v[i])) return
        const lo = below.get(n); if (lo && v[i] < lo.v) { any = put(n, 'teiler', { v: lo.v, nom: lo.v, how: `${t.how}, begrenzt durch ${lo.ref} auf ${de(lo.v)} V`, kind: 'teiler', refs: [...t.refs, lo.ref] }) || any; return }
        const cut = c && v[i] > c.v; any = put(n, 'teiler', { v: cut ? c.v : v[i], nom: cut ? Math.min(c.v, nom[i]) : nom[i], how: t.how + (cut ? `, begrenzt durch ${c.ref} auf ${de(c.v)} V` : ''), kind: 'teiler', refs: t.refs }) || any
      })
    }
    return any
  }

  const out = new Map<number, NetVoltage>()
  for (const [n, l] of at) {
    const b = best(n); if (!b) continue
    const nm = l.get('name')
    out.set(n, {
      v: b.v, nom: b.kind !== 'vorgabe' && nm && !nm.doubt ? nm.nom : b.nom, ...(b.min !== undefined ? { min: b.min } : {}), how: b.how, derived: b.kind !== 'name' && b.kind !== 'vorgabe', ...(b.refs ? { refs: b.refs } : {}),
      sources: [...l.values()].map(({ key: _key, ...s }) => s).sort((x, y) => Number(!!x.doubt) - Number(!!y.doubt) || Math.abs(y.v) - Math.abs(x.v) || RANK[x.kind] - RANK[y.kind])
    })
  }
  return out
}
