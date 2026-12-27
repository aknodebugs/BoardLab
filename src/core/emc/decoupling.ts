// Abblockkondensatoren: Weg vom Versorgungspin durch das wirkliche Kupfer zum nächsten geeigneten Kondensator und von dessen
// Masse zurück zum Baustein. Was sich nicht beurteilen lässt, steht mit Grund in `skipped` – nie stillschweigend als „in Ordnung".
import type { Board, Footprint, Pad, Vec2 } from '../model'
import type { Finding } from '../checks'
import { isPin } from '../model'
import { parseFarad } from '../circuit/values'
import { pointInPoly } from '../geom'
import { netLeaf } from '../netNames'
import { findSeed } from '../parts/db'
import { railVoltage } from '../parts/resolve'
import { padRoles } from '../review/voltages'
import { copperNearest, type CopperPath } from './copperPath'
import { isSwitcher } from './hotLoop'

export interface DecapInfo {
  ref: string; value: string; rail: string; pad: string; at: Vec2; cap?: string; capAt?: Vec2; capValue?: string
  /** Weg im Kupfer Pin → Kondensator, Pad-Mitte bis Pad-Mitte samt Vias (mm); ohne verlegte Verbindung die Luftlinie */
  distance: number
  bulkOnly: boolean
  /** true = distance ist der Weg im Kupfer, false = Luftlinie (Netz dort noch nicht verlegt oder Weg länger als DECAP_REACH) */
  routed?: boolean
  /** Luftlinie Pad-Mitte zu Pad-Mitte (mm) */
  air?: number
  /** Anteil von distance, der in einer Kupferfläche des Netzes liegt (mm) */
  inPlane?: number
  /** Lagenwechsel auf dem Weg */
  vias?: number
  /** Rückweg Masse-Pad des Kondensators → nächstes Masse-Pad des Bausteins im Kupfer (mm); fehlt = keine Verbindung gefunden */
  back?: number
  /** Versorgungspins dieser Schiene am Baustein */
  pins?: number
  /** Urteil; 'offen' = nicht beurteilt */
  level?: 'ok' | 'info' | 'warn' | 'error' | 'offen'
}
export interface DecapResult { decaps: DecapInfo[]; skipped: { ref: string; value: string; why: string }[]; findings: Finding[] }

/** Höchster Weg Pin → Kondensator in mm */
export const DECAP_MAX_MM = 6
export const DECAP_SOURCE = 'Leiterbahnlänge laut Microchip-Datenblatt dsPIC33FJ32GP302/304, „Decoupling Capacitors"; für andere Bausteine Richtwert'
/** So weit wird im Kupfer gesucht (mm) */
export const DECAP_REACH = 25

const f1 = (v: number, d = 1) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d })
// Ohne Beschreibungstext: „Unpolarized capacitor" oder „ESD protected" sagen nichts über die Bauart
const textOf = (f: Footprint) => `${f.value} ${f.props.LibRef ?? ''} ${f.lib.split(':').pop() ?? ''}`

const MODULE = /ESP(32|8266|-?\d\d)|DEVKIT|SUPERMINI|MODUL|ARDUINO|NANO|PICO\b|WROOM|WROVER|D1.?MINI|K78\d\d|IRM-/i
const REGULATOR = /TLV7\d\d|TLV1117|AP2112|AMS1117|[LM][DM]1117|XC6[12]|ME6\d{3}|HT7[35]\d\d|RT9\d{3}|LP2985|LP5907|MIC5\d{3}|TPS7\d\d|MCP170\d|\bLDO\b|REGULATOR|REGLER/i
const SWITCH = /TPS2[0-9]\d{2,3}|TPS211\d|AP22\d{2}|SY628\d|MIC20\d\d|LTC441\d|LM6620\d|LOAD ?SWITCH|LASTSCHALTER|POWER ?MUX/i
const PASSIVE = /\bTVS\b|\bESD|USBLC|TPD\d|PRTR|RCLAMP|SRV05|SP05\d|PC8\d7|EL8\d7|LTV-?8|MOC30|TL431|ULN2\d{3}|OPTO/i
/** Steuer- und Messnetze tragen oft eine Spannung im Namen (EN1V8, 3V3_PG), versorgen aber nichts */
const CONTROL = /(^|[^A-Z])N?(EN|ENA|ENABLE|PG|PGOOD|GOOD|SENSE|SNS|FB|MEAS|ADC|DET|DETECT|MON|FAULT|FLT|RST|RESET|SEL|BOOT|CTRL|STAT|ON|OFF)(?![A-Z])/
/** Eigene Masse eines Schaltungsteils, z. B. Akku-Minus an einem Schutzbaustein */
const LOCAL_GND = /^(B(AT)?|P(ACK)?|V|HV|LV)-$|^(VSS|VEE|RTN|COM)/
const RAIL = /^(VCC|VDD|VBUS|VIN|VBAT|VSYS|VAA|VIO|VPP|AVCC|AVDD|DVDD|DVCC|VREF|\+)/
/** Pinnamen, die eine Versorgung sind */
const SUPPLY_PIN = /^[ADPV]?V(DD|CC|IN|BAT|IO|PP|BUS|SYS|AA|S|M|L|CCA|CCB|REF|\d|$)|^[ADP]V(DD|CC)|^\+|^VDD|^VCC|^V\+/

/** Versorgungsnetze: am Namen erkannt oder weil mindestens zwei Kondensatoren ab 100 nF nach Masse daran hängen */
export function supplyNets(board: Board, ret: Set<number>, skip: (n: number) => boolean): Set<number> {
  const out = new Set<number>(), caps = new Map<number, number>(), pads = new Map<number, number>()
  for (const f of board.footprints) {
    for (const p of f.pads) if (p.net > 0) pads.set(p.net, (pads.get(p.net) ?? 0) + 1)
    if (!/^C\d/i.test(f.ref) || f.dnp || !((parseFarad(f.value) ?? 0) >= 0.9e-7)) continue
    const g = f.pads.some(p => ret.has(p.net)), o = f.pads.find(p => p.net > 0 && !ret.has(p.net))
    if (g && o) caps.set(o.net, (caps.get(o.net) ?? 0) + 1)
  }
  board.nets.forEach((name, n) => {
    if (!n || !name || ret.has(n) || skip(n)) return
    const leaf = netLeaf(name)
    if (CONTROL.test(leaf)) return
    if ((railVoltage(name) ?? 0) > 0 || RAIL.test(leaf) || (caps.get(n) ?? 0) >= 2 && (pads.get(n) ?? 0) >= 4) out.add(n)
  })
  return out
}

interface Cap { f: Footprint; rail: Pad; gnd: Pad; hf: boolean }
/**
 * Taugt der Kondensator für schnelle Stromspitzen? Bei Keramik bestimmt die Bauform die Induktivität, nicht der Wert: auch 10 µF
 * im Gehäuse 0603 wirkt am Pin. Elko, Tantal und bedrahtete große Werte nicht.
 */
function fast(f: Footprint, farad: number | undefined): boolean {
  if (/(^|[^A-Z])CP[-_]|ELECTROLYT|_ELEC|ELKO|TANT|(?<!UN)POLARI|RADIAL|CAP-SMD_BD|CASE-?[A-EVX]\b/i.test(textOf(f))) return false
  if (farad === undefined || farad <= 2.2e-6) return true
  return farad <= 4.7e-5 && /(^|[^0-9])(0201|0402|0603|0805|1206|1210)(?![0-9])/.test(f.lib.split(':').pop() ?? '')
}

type SeedClass = NonNullable<ReturnType<typeof findSeed>>['cls'] | undefined
const seedClass = (f: Footprint): SeedClass => findSeed(f.value, f.props.LibRef ?? '', f.lib.split(':').pop() ?? '')?.cls
const isModule = (f: Footprint, cls: SeedClass) => MODULE.test(textOf(f)) || cls === 'module'
function isRegulator(f: Footprint, cls: SeedClass, roles: Map<string, string>): boolean {
  const names = [...roles.values()]
  return cls === 'ldo' || cls === 'switcher' || cls === 'psu' || REGULATOR.test(textOf(f)) || /voltage regulator|spannungsregler/i.test(f.props.Description ?? '') || isSwitcher(f) || names.some(n => /^V?IN$/.test(n)) && names.some(n => /^V?OUT$/.test(n))
}
/** Bausteine, die diese Prüfung auslässt (Module, Regler) – ihre Kondensatoren misst quality/layoutChecks.ts als Luftlinie */
export const isModuleOrRegulator = (board: Board, f: Footprint) => { const cls = seedClass(f); return isModule(f, cls) || isRegulator(f, cls, padRoles(board, f)) }

export function analyzeDecaps(board: Board, ret: Set<number>, mains: (n: number) => boolean): DecapResult {
  const rails = supplyNets(board, ret, mains), findings: Finding[] = [], skipped: DecapResult['skipped'] = [], decaps: DecapInfo[] = []
  const caps: Cap[] = []
  for (const f of board.footprints) {
    if (!/^C\d/i.test(f.ref) || f.dnp) continue
    const pads = f.pads.filter(isPin), rail = pads.find(p => rails.has(p.net)), gnd = pads.find(p => ret.has(p.net)) ?? pads.find(p => p !== rail && LOCAL_GND.test(netLeaf(board.nets[p.net] ?? '')))
    if (rail && gnd && new Set(pads.map(p => p.net)).size === 2) caps.push({ f, rail, gnd, hf: fast(f, parseFarad(f.value)) })
  }
  const laid = new Set([...board.tracks.map(t => t.net), ...board.zones.map(z => z.net)])
  const zones = (net: number) => board.zones.filter(z => z.net === net && !z.tear)
  /** Anteil des Wegs, der in einer Fläche des Netzes liegt */
  const planePart = (net: number, p: CopperPath) => {
    const zs = zones(net); let s = 0
    if (zs.length) for (let k = 1; k < p.pts.length; k++) {
      const a = p.pts[k - 1], b = p.pts[k], l = Math.hypot(b.x - a.x, b.y - a.y), n = Math.ceil(l / 0.25), on = zs.filter(z => z.layer === p.layers[k])
      for (let i = 0; i < n; i++) {
        const x = a.x + (b.x - a.x) * (i + 0.5) / n, y = a.y + (b.y - a.y) * (i + 0.5) / n
        if (on.some(z => z.polys.some((q, j) => pointInPoly(x, y, q) && !z.holes?.[j]?.some(h => pointInPoly(x, y, h))))) s += l / n
      }
    }
    return s
  }

  for (const f of board.footprints) {
    if (!/^(U|IC|A|MOD)\d/i.test(f.ref) || f.pads.length < 4) continue
    const t = textOf(f), cls = findSeed(f.value, f.props.LibRef ?? '', f.lib.split(':').pop() ?? '')?.cls, roles = padRoles(board, f)
    const skip = (why: string) => skipped.push({ ref: f.ref, value: f.value, why })
    if (f.dnp) { skip('nicht bestückt'); continue }
    if (isModule(f, cls)) { skip('fertiges Modul, eigene Kondensatoren angenommen'); continue }
    if (isRegulator(f, cls, roles)) { skip('Regler: Ein- und Ausgangskondensatoren nach Datenblatt prüfen'); continue }
    if (SWITCH.test(t)) { skip('Schalter im Versorgungsweg: Kondensatoren nach Datenblatt prüfen'); continue }
    if (PASSIVE.test(t)) { skip('Schutzbauteil, Optokoppler oder Treiberfeld ohne schnelle Eigenversorgung'); continue }
    const gnds = f.pads.filter(p => isPin(p) && p.net > 0)
    const pins = f.pads.filter(p => isPin(p) && rails.has(p.net) && (!roles.get(p.num) || SUPPLY_PIN.test(roles.get(p.num)!)))
    if (!pins.length) { skip('kein Versorgungsnetz an diesem Baustein erkannt'); continue }
    const known = cls === 'mcu' || cls === 'ic'
    for (const net of new Set(pins.map(p => p.net))) {
      const own = pins.filter(p => p.net === net), mine = caps.filter(c => c.rail.net === net), rail = board.nets[net]
      const hf = mine.filter(c => c.hf), pool = hf.length ? hf : mine
      const base = { ref: f.ref, value: f.value, rail, pins: own.length, bulkOnly: !hf.length && mine.length > 0 }
      if (!pool.length) {
        // Zweiter Eingang wie VBUS neben einer eigenen Versorgung ist oft nur eine Erkennung
        const other = pins.some(p => p.net !== net), level = known && !other ? 'error' : other && /^(VBUS|VIN|VBAT)/.test(netLeaf(rail)) ? 'info' : 'warn'
        decaps.push({ ...base, pad: own[0].num, at: own[0].at, distance: Infinity, level })
        findings.push({ severity: level, category: 'EMV', title: `${f.ref}: kein Abblockkondensator an ${rail}`, at: own[0].at, refs: [f.ref], detail: `Geprüft: Im ganzen Netz ${rail} liegt kein bestückter Kondensator gegen Masse (Pin ${own[0].num} von ${f.value || f.ref}). ${known ? 'Je Versorgungspin 100 nF Keramik direkt am Pin vorsehen.' : `Den Bausteintyp kennt BoardLab nicht: Ob ${other ? 'dieser Pin versorgt wird und ' : ''}ein Kondensator nötig ist, steht im Datenblatt (üblich sind 100 nF je Versorgungspin).`}` })
        continue
      }
      const hits = copperNearest(board, net, own, pool.map(c => c.rail), DECAP_REACH)
      // ungünstigster Pin zählt; ein Pin ohne Weg im Kupfer ist ungünstiger als jeder mit
      let worst: DecapInfo | undefined, cap: Cap | undefined
      own.forEach((p, k) => {
        const h = hits[k], c = h ? pool[h.to] : pool.reduce((a, b) => Math.hypot(b.rail.at.x - p.at.x, b.rail.at.y - p.at.y) < Math.hypot(a.rail.at.x - p.at.x, a.rail.at.y - p.at.y) ? b : a)
        const air = Math.hypot(c.rail.at.x - p.at.x, c.rail.at.y - p.at.y)
        const d: DecapInfo = { ...base, pad: p.num, at: p.at, cap: c.f.ref, capAt: c.rail.at, capValue: c.f.value, distance: h ? h.path.length : air, air, routed: !!h, ...(h ? { inPlane: planePart(net, h.path), vias: h.path.changes.length } : {}) }
        if (!worst || +!d.routed > +!worst.routed || d.routed === worst.routed && d.distance > worst.distance) { worst = d; cap = c }
      })
      const d = worst!, c = cap!, sameGnd = gnds.filter(p => p.net === c.gnd.net)
      if (d.routed && sameGnd.length) d.back = copperNearest(board, c.gnd.net, [c.gnd], sameGnd, DECAP_REACH)[0]?.path.length
      const over = (v: number) => Math.round(v * 10) / 10 > DECAP_MAX_MM // wie angezeigt, damit „6,0 mm" nicht über 6 mm liegt
      const track = d.distance - (d.inPlane ?? 0), name = roles.get(d.pad), pin = `Pin ${d.pad}${name ? ` (${name})` : ''} an ${rail}${own.length > 1 ? `, ungünstigster von ${own.length}` : ''}`
      const way = d.routed ? `Weg im Kupfer ${f1(d.distance)} mm${d.vias ? ` über ${d.vias} Lagenwechsel` : ''}${d.inPlane! > 0.5 ? `, davon ${f1(d.inPlane!)} mm in einer Fläche` : ''}, Luftlinie ${f1(d.air!)} mm; ${d.back !== undefined ? `Masse zurück zum Baustein ${f1(d.back)} mm` : sameGnd.length ? `Masse zurück zum Baustein: kein Kupferweg unter ${DECAP_REACH} mm` : 'Masse des Kondensators ist ein anderes Netz als die des Bausteins'}`
        : laid.has(net) ? `Luftlinie ${f1(d.air!)} mm, im Kupfer kein Weg unter ${DECAP_REACH} mm gefunden` : `Luftlinie ${f1(d.air!)} mm, das Netz ist noch nicht verlegt`
      const note = `Grenze ${DECAP_MAX_MM} mm (${DECAP_SOURCE}). Gemessen von Pad-Mitte zu Pad-Mitte.${name ? '' : ' Pinname unbekannt: Ist der Pin kein Versorgungspin, gilt der Befund nicht.'}`
      // Ohne Pinnamen sieht ein fest auf Versorgung gelegter Eingang (OE, WP) wie ein Versorgungspin aus; beim Controller ist das selten
      const unsure = !name && cls !== 'mcu' && hits.some(h => h && h.path.length <= DECAP_MAX_MM)
      const hit = (severity: 'info' | 'warn', title: string, more: string) => { d.level = severity; findings.push({ severity, category: 'EMV', title, at: d.at, refs: [f.ref, d.cap!], detail: `${pin}. ${way}. ${more} ${note}` }) }
      if (d.bulkOnly) hit('warn', `${f.ref}: an ${rail} nur ein großer Kondensator`, `Nächster ist ${d.cap} (${d.capValue}). Elko und Tantal wirken bei hohen Frequenzen kaum – zusätzlich 100 nF Keramik direkt am Pin.`)
      else if (unsure && (d.routed ? over(track) : laid.has(net))) hit('info', `${f.ref}: Pin ${d.pad} an ${rail} ohne nahen Kondensator`, 'Ein anderer Pin des Bausteins an diesem Netz liegt nah an einem Kondensator. Ist dieser Pin nur ein fest angeschlossener Eingang oder eine Messleitung, ist nichts zu tun; ist er ein Versorgungspin, braucht er einen eigenen Kondensator.')
      else if (d.air! > DECAP_REACH) hit('warn', `${f.ref}: kein Abblockkondensator an ${rail} im Umkreis von ${DECAP_REACH} mm`, `Der nächste ist ${d.cap}. Einen eigenen Kondensator direkt an den Pin setzen.`)
      else if (!d.routed && laid.has(net)) hit('warn', `${f.ref}: Abblockkondensator ${d.cap} ohne kurzen Kupferweg`, 'Entweder fehlt die Verbindung oder sie läuft einen weiten Umweg.')
      else if (over(d.distance) && !over(track) && d.routed) hit('info', `${f.ref}: Abblockkondensator ${d.cap} nur über die Fläche, ${f1(d.distance)} mm`, `Die Bahnstücke bleiben mit ${f1(track)} mm unter der Grenze, der Rest läuft in der Fläche. Wie gut das wirkt, hängt vom Abstand zur Masselage ab und ist nicht gerechnet.`)
      else if (over(d.distance)) hit('warn', `${f.ref}: Abblockkondensator ${d.cap} ist ${f1(d.distance)} mm entfernt`, 'Die Zuleitung wirkt als Spule und nimmt dem Kondensator bei hohen Frequenzen die Wirkung – näher an den Pin setzen.')
      else d.level = d.routed ? 'ok' : 'offen'
      decaps.push(d)
    }
  }
  decaps.sort((a, b) => b.distance - a.distance)
  const chips = (n: number) => n === 1 ? '1 Baustein' : `${n} Bausteinen`
  const good = decaps.filter(d => d.level === 'ok'), open = decaps.filter(d => d.level === 'offen')
  if (good.length) findings.push({ severity: 'ok', category: 'EMV', title: `Abblockkondensatoren an ${chips(new Set(good.map(d => d.ref)).size)} nah genug`, detail: `Geprüft: Weg im Kupfer vom ungünstigsten Versorgungspin je Baustein und Netz zum nächsten Kondensator, höchstens ${f1(Math.max(...good.map(d => d.distance)))} mm bei ${good.length} Paaren. Grenze ${DECAP_MAX_MM} mm (${DECAP_SOURCE}). Nicht geprüft: Kapazität gegen Datenblatt, ob mehrere Pins sich einen Kondensator teilen.` })
  if (open.length) findings.push({ severity: 'info', category: 'EMV', title: `Abblockkondensatoren an ${chips(new Set(open.map(d => d.ref)).size)} nur nach Luftlinie geprüft`, detail: `${open.slice(0, 8).map(d => `${d.ref}/${d.rail} ${f1(d.distance)} mm`).join(', ')}. Die Netze sind noch nicht verlegt; nach dem Verlegen neu analysieren.`, refs: open.map(d => d.ref) })
  if (skipped.length) {
    const by = new Map<string, string[]>()
    for (const s of skipped) by.set(s.why, [...(by.get(s.why) ?? []), s.ref])
    findings.push({ severity: 'info', category: 'EMV', title: `Abblockkondensatoren an ${chips(skipped.length)} nicht geprüft`, detail: [...by].map(([why, r]) => `${why}: ${r.join(', ')}`).join('. ') + '.', refs: skipped.map(s => s.ref) })
  }
  return { decaps, skipped, findings }
}
