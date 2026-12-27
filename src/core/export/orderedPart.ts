// Passt das bestellte Teil (LCSC-Nummer) zu dem, was auf der Platine steht? Wert, Bauform, Nennspannung, Dielektrikum, Toleranz,
// Leistung, Bestückungsart, Anschlussbelegung und Lebenszyklus – gegen die Katalogangaben von LCSC/JLCPCB.
// Es wird nur gemeldet, was beide Seiten nennen und was sich widerspricht. Was nicht vergleichbar war, steht in missing.
import { capVoltage } from '../parts/resolve'
import { findSeed } from '../parts/db'
import { netVoltages, regulatorOut } from '../review/voltages'
import { isPin } from '../model'
import type { Board, Footprint } from '../model'
import { catalogFit, isCatalogFootprint, type CatalogPin } from './cplZero'
import { fpName, mpnOf } from './jlc'
import { isPadVia } from '../drc'
import { baseMpn, bodyFamily, DIEL_RANK, dielOf, fmtSi, prefixOf, quantities, same, sizeOf, soWidth, specOf, tantalCase, tolOf, type OptKind } from './partSpec'
import { parseFarads } from './passiveValues'
import { partOhm } from '../circuit/values'

/** Katalogangaben zu einer LCSC-Nummer; alles wahlweise – was fehlt, wird nicht geprüft (und so gesagt). */
export interface CatalogPart {
  mpn?: string; descr?: string; pkg?: string; category?: string; params?: { name: string; value: string }[]
  /** Lebenszyklus, wie LCSC ihn nennt: 'normal', 'sold_out', 'stop_product' */
  cycle?: string
  /** nur vorbestellbar */
  preSale?: boolean
  /** kleinste Bestellmenge */
  minBuy?: number
  /** Katalog-Bauform (Draufsicht, unverdreht) und Pinnamen, wenn abgerufen */
  footprint?: Footprint; pins?: CatalogPin[]
}
export type PartIssueKind = 'value' | 'package' | 'voltage' | 'grade' | 'pinout' | 'mount' | 'mpn'
export interface PartIssue { kind: PartIssueKind; level: 'stop' | 'warn'; text: string }
export interface PartCheck { issues: PartIssue[]; /** Punkte, die sich nicht vergleichen ließen */ missing: PartIssueKind[] }

const UNIT: Record<Exclude<OptKind, 'teil'>, string> = { R: 'Ω', C: 'F', Tantal: 'F', L: 'H', Ferrit: 'Ω' }
/** Art des Teils: Katalogkategorie zuerst, sonst Bezeichner. Netzwerke und Potis bleiben 'teil'. */
function kindOf(f: Footprint, p: CatalogPart): OptKind {
  // JLCPCB und LCSC benennen dieselbe Kategorie verschieden („Multilayer Ceramic Capacitors MLCC" / „Ceramic Capacitors")
  const c = p.category
  if (c) {
    if (/array|network|variable|potentiometer|trimmer|thermistor|varistor|NTC|PTC|current sens/i.test(c)) return 'teil'
    return /resistor/i.test(c) ? 'R' : /tantal/i.test(c) ? 'Tantal' : /capacitor/i.test(c) ? 'C' : /ferrite|bead/i.test(c) ? 'Ferrit' : /inductor/i.test(c) ? 'L' : 'teil'
  }
  const pre = prefixOf(f.ref)
  return pre === 'R' ? 'R' : pre === 'C' ? 'C' : pre === 'L' ? 'L' : pre === 'FB' ? 'Ferrit' : 'teil'
}
/** Wert, den die Platine verlangt (in Ω, F oder H) */
function wanted(kind: OptKind, v: string): number | undefined {
  if (kind === 'R') return partOhm(v)
  if (kind === 'C' || kind === 'Tantal') return parseFarads(v)?.value
  if (kind === 'L') return quantities(v, 'H')[0]?.v
  if (kind === 'Ferrit') return quantities(v.replace(/R(?=\s*@)/i, 'Ω'), 'Ω').find(o => o.at)?.v
  return undefined
}
const PART_NAME: Record<Exclude<OptKind, 'teil'>, string> = { R: 'ein Widerstand', C: 'ein Kondensator', Tantal: 'ein Tantalkondensator', L: 'eine Drossel', Ferrit: 'ein Ferrit' }
/** Bedrahtete Reihen, deren angehängte Zahl die Beine zählt („TO-220-3", „TO-92-3L") */
const TO_THT = /^(?:TO)-?(?:92|126|220[A-Z]{0,2}|247[A-Z]{0,2}|251)-(\d)(?!\d)/
/** Polzahl aus dem Gehäusenamen („SOIC-8" → 8, „LQFP-48(7x7)" → 48, „SOT-23" → 3, „TO-220-3" → 3); nur bei Familien, deren Zahl die Pole nennt. */
export function polesOf(pkg: string): number | undefined {
  const t = pkg.toUpperCase().replace(/^.*:/, '')
  if (/^(TSOT|SOT)-?23(?![-_ ]?\d)/.test(t)) return 3
  const m = TO_THT.exec(t) ?? /^(?:TSOT|SOT)-?23[-_ ](\d)(?!\d)/.exec(t) ?? /^(?:P|C)?DIP-?(\d{1,2})(?!\d)/.exec(t) ?? /^(?:[HVTMQLEPUWXC]{0,3}(?:SOIC|SSOP|SOP|SO|QFN|DFN|SON|QFP|BGA|LGA))-?(\d{1,3})(?![\d.]*X|\d)/.exec(t)
  return m ? +m[1] : undefined
}
/** Abstand der äußersten Pad-Mitten, größeres Maß zuerst */
function extent(f: Footprint): [number, number] {
  const P = f.pads.filter(p => isPin(p)); if (!P.length) return [0, 0]
  const x = P.map(p => p.local.x), y = P.map(p => p.local.y), w = Math.max(...x) - Math.min(...x), h = Math.max(...y) - Math.min(...y)
  return w >= h ? [w, h] : [h, w]
}
const mm = (e: [number, number]) => `${e[0].toFixed(1)} × ${e[1].toFixed(1)} mm`.replace(/\./g, ',')
/** Bauform zweipoliger Dioden; SMAF, SOD-123F und Verwandte bleiben offen (Pads passen oft zu beiden) */
const diodeCase = (t: string): string | undefined => { const u = t.toUpperCase(); return /(^|[^A-Z])SMA(?![A-Z])|DO-?214AC/.test(u) ? 'SMA' : /(^|[^A-Z])SMB(?![A-Z])|DO-?214AA/.test(u) ? 'SMB' : /(^|[^A-Z])SMC(?![A-Z])|DO-?214AB/.test(u) ? 'SMC' : /SOD-?(123|323|523|923|80)(?![0-9A-Z])/.exec(u)?.[0].replace(/SOD-?/, 'SOD-') }
/** Sperrspannung, Kanal und Typ stecken in der Teilenummer: nur Werte, die wie eine aussehen („BSS84", „W25Q64JV") */
const PART_NO = /^(?=.*[A-Z])[A-Z0-9]*\d{2,}[A-Z0-9]*$/
const mhz = (t: string) => { const m = /(\d+(?:[.,]\d+)?)\s*([MK])HZ/i.exec(t); return m ? parseFloat(m[1].replace(',', '.')) * (/k/i.test(m[2]) ? 1e-3 : 1) : undefined }
export type NetVolts = ReturnType<typeof netVoltages>
/** Spannung zwischen den beiden Netzen eines Kondensators, wenn beide bekannt sind */
function netSpan(board: Board | undefined, f: Footprint, volts?: NetVolts): { v: number; net: string } | undefined {
  if (!board) return undefined
  const V = volts ?? netVoltages(board)
  const l = [...new Set(f.pads.filter(p => isPin(p) && p.net > 0).map(p => p.net))], v = l.map(n => V.get(n)?.v)
  if (l.length !== 2 || v[0] === undefined || v[1] === undefined) return undefined
  return { v: Math.abs(v[0] - v[1]), net: board.nets[Math.abs(v[0]) >= Math.abs(v[1]) ? l[0] : l[1]] }
}
const THT_PKG = /^(P?DIP|SIP|TO-?92|TO-?220|TO-?247|TO-?126|DO-?41|DO-?35|DO-?15|DO-?201)|through.?hole|plug-?in|插件/i
const SMD_PKG = /^(SMD|T?SOT|SC-?\d\d|SOIC|H?[TV]?S?SOP|MSOP|[UVWXT]?QFN|[UVWX]?DFN|[UVWX]?SON|[LTH]?QFP|PLCC|BGA|LGA|(?:WL|D)?CSP|WLCSP|SOD|SMA|SMB|SMC|(?:Mini)?MELF|LL-?34|D2?PAK|DO-?21[34]A?|TO-?252|TO-?263|01005|0201|0402|0603|0805|1008|1206|1210|1806|1812|2010|2512)(?![A-Z])/i
const THT_DESCR = /through.?hole|插件/i

/** Koaxbuchse (SMA, SMB, MCX …) an der Platinenkante. Dioden heißen in denselben Gehäusen SMA und SMB (Diode_SMD:D_SMA, SMAJ5.0A):
 *  Sie haben zwei Anschlüsse, eine Buchse neben dem Mittelleiter mindestens zwei für den Schirm. */
export function isCoaxJack(f: Footprint): boolean {
  if (/diode|(?:^|[:_])D[_-]/i.test(f.lib) || /^(?:D|Z|ZD|CR|VD|TVS|LED)$/.test(prefixOf(f.ref)) || f.pads.filter(isPin).length < 3) return false
  return /(?<![A-Z])(?:R?P?-?SMA|SMB|MM?CX|BNC)(?![A-Z]{2})/i.test(`${f.lib} ${f.value}`)
}

/** Speicherausbau eines Espressif-Moduls („-N8R8“ = 8 MB Flash, 8 MB PSRAM). Das PSRAM belegt eigene Pins, -N8 und -N8R8 sind also nicht dasselbe Teil */
const memoryOf = (t: string) => /^ESP32.*-([NH]\d+(?:R\d+V?)?)(?![A-Z0-9])/.exec(t.toUpperCase().trim())?.[1]

/** Vergleicht ein Bauteil der Platine mit den Katalogangaben seiner LCSC-Nummer. */
export function checkOrderedPart(board: Board | undefined, f: Footprint, p: CatalogPart, /** Netzspannungen, wenn der Aufrufer viele Teile prüft */ netV?: NetVolts): PartCheck {
  const issues: PartIssue[] = [], missing: PartIssueKind[] = []
  const add = (kind: PartIssueKind, level: PartIssue['level'], text: string) => { issues.push({ kind, level, text }) }
  const v = f.value.trim(), kind = kindOf(f, p), name = fpName(f.lib), pkg = (p.pkg ?? '').trim()
  const descr = [p.descr ?? '', ...(p.params ?? []).map(x => x.value)].join(' ')
  const spec = specOf(kind, descr, pkg)
  // Wert
  const w = wanted(kind, v), post = prefixOf(f.ref), slot = post === 'R' ? 'R' : post === 'C' ? 'C' : post === 'L' ? 'L' : post === 'FB' ? 'Ferrit' : undefined
  // Bauteilart: Ein Kondensator am Platz eines Widerstands bleibt falsch, auch wenn sich der Wert nicht vergleichen lässt. Drossel und
  // Ferrit gelten als verwandt, und ein Widerstand (0 Ω) am Platz einer Drossel ist gewollt, wenn er so im Wert steht.
  const group = (k: OptKind) => k === 'Tantal' ? 'C' : k === 'Ferrit' ? 'L' : k
  if (slot && kind !== 'teil' && group(kind) !== group(slot) && !(kind === 'R' && w !== undefined && spec.value !== undefined && same(w, spec.value))) add('value', 'stop', `${f.ref} (${v || 'ohne Wert'}) ist ${PART_NAME[slot]}, bestellt würde ${PART_NAME[kind]}${p.mpn ? ` (${p.mpn})` : ''}`)
  else if (kind !== 'teil') {
    if (w === undefined || spec.value === undefined) missing.push('value')
    else if (!same(w, spec.value)) {
      const off = Math.abs(w - spec.value) / Math.max(Math.abs(w), Math.abs(spec.value))
      add('value', off > 0.1 ? 'stop' : 'warn', `${fmtSi(w, UNIT[kind])} auf der Platine, bestellt würden ${fmtSi(spec.value, UNIT[kind])}`)
    }
  }
  // Nennspannung, Dielektrikum, Toleranz, Leistung – nur wenn der Wert auf der Platine sie nennt
  const volts = kind === 'C' || kind === 'Tantal' ? capVoltage(v) ?? parseFarads(v)?.volts : undefined
  if (volts !== undefined) { if (spec.volts === undefined) missing.push('voltage'); else if (spec.volts < volts * 0.999) add('voltage', 'stop', `${fmtSi(volts, 'V')} verlangt, das bestellte Teil hat ${fmtSi(spec.volts, 'V')}`) }
  // Der Wert nennt meist keine Spannung – dann zählt, was an den Netzen liegt
  else if ((kind === 'C' || kind === 'Tantal') && spec.volts !== undefined) { const n = netSpan(board, f, netV); if (n && n.v > spec.volts * 1.001) add('voltage', 'stop', `an ${n.net} liegen ${fmtSi(n.v, 'V')}, das bestellte Teil hält nur ${fmtSi(spec.volts, 'V')}`) }
  if (kind === 'C') { const a = dielOf(v), b = spec.diel; if (a && b && (DIEL_RANK[b] ?? 9) > (DIEL_RANK[a] ?? 0)) add('grade', 'warn', `${a} verlangt, das bestellte Teil ist ${b}`) }
  const tol = tolOf(v) ?? (kind === 'R' ? (/(?:^|[\s/,])(\d+(?:[.,]\d+)?)\s*%/.exec(v)?.[1] ? parseFloat(/(?:^|[\s/,])(\d+(?:[.,]\d+)?)\s*%/.exec(v)![1].replace(',', '.')) : undefined) : undefined)
  if (kind !== 'teil' && tol !== undefined && spec.tol !== undefined && spec.tol > tol * 1.001) add('grade', 'warn', `±${String(tol).replace('.', ',')} % verlangt, das bestellte Teil hat ±${String(spec.tol).replace('.', ',')} %`)
  if (kind === 'R') { const pw = quantities(v, 'W')[0]?.v; if (pw !== undefined && spec.power !== undefined && spec.power < pw * 0.999) add('grade', 'stop', `${fmtSi(pw, 'W')} verlangt, das bestellte Teil hat ${fmtSi(spec.power, 'W')}`) }
  // Bauform: Baugröße der Chips, Polzahl der ICs; mit Katalog-Bauform die Pads selbst
  const pins = new Set(f.pads.filter(x => isPin(x)).map(x => x.num)).size
  const sa = sizeOf(name), sb = pkg ? sizeOf(pkg) : undefined, ta = kind === 'Tantal' ? tantalCase(name) : undefined, tb = kind === 'Tantal' && pkg ? tantalCase(pkg) : undefined
  // Die Baugröße steht im Namen; der Vergleich der Pads allein merkt 0805 auf 0603 nicht (0,35 mm Unterschied)
  const chipSize = !(ta && tb) && kind !== 'teil' && !!sa && !!sb, chipOff = chipSize && sa !== sb
  const da = diodeCase(name), db = diodeCase(pkg)
  if (chipOff) add('package', 'stop', `Baugröße ${sa} auf der Platine, bestellt würde ${sb}`)
  else if (kind === 'teil' && da && db && da !== db) add('package', 'stop', `Bauform ${da} auf der Platine, bestellt würde ${db}`)
  else if (p.footprint) {
    const r = catalogFit(board, f, p.footprint, p.pins)
    if (r.pinout.length) add('pinout', 'stop', `Anschlüsse passen nicht: ${r.pinout.slice(0, 3).join('; ')}`)
    else if (!r.fit) {
      // andere Fassung derselben Bauform (längere Pads, anderes Wärmepad) ist kein Fehler – gemeldet wird erst, was nicht aufs Lot passt:
      // ein Pad-Feld, das in Länge oder Breite deutlich anders ist, oder fehlende Anschlüsse
      const n = new Set(p.footprint.pads.filter(x => isPin(x)).map(x => x.num)).size
      const A = extent(f), B = extent(p.footprint), far = (a: number, b: number) => Math.abs(a - b) > Math.max(0.5, 0.25 * Math.max(a, b))
      if (far(A[0], B[0]) || far(A[1], B[1])) add('package', 'stop', `Pad-Feld ${mm(A)} mit ${pins} Anschlüssen auf der Platine, Katalog-Bauform${pkg ? ' ' + pkg : ''} ${mm(B)} mit ${n}`)
      else if (Math.abs(n - pins) > 1) add('package', 'warn', `${name} hat ${pins} Anschlüsse, die Katalog-Bauform${pkg ? ' ' + pkg : ''} ${n}`)
    }
  } else if (!pkg || pkg === '-') missing.push('package')
  else {
    const n = polesOf(pkg), fa = bodyFamily(name), fb = bodyFamily(pkg), wa = soWidth(name), wb = soWidth(pkg)
    if (ta && tb) { if (ta.code !== tb.code) add('package', 'stop', `Bauform ${ta.code} auf der Platine, bestellt würde ${tb.code}`) }
    else if (chipSize || da && db) { /* gleich, siehe oben */ }
    else if (fa && fb && fa !== fb) add('package', 'stop', `Bauform ${fa} (${name}) auf der Platine, bestellt würde ${pkg}`)
    else if (fa === 'SOIC' && fb === 'SOIC' && wa && wb && wa !== wb) add('package', 'stop', `Gehäuse ${String(wa).replace('.', ',')} mm breit auf der Platine, bestellt würde ${pkg} mit ${String(wb).replace('.', ',')} mm`)
    // ein Wärmepad zählt mal mit, mal nicht; Wärme-Vias tragen oft eigene Nummern → nur melden, wenn Pole fehlen oder viele zu viel sind
    else if (n !== undefined) {
      // Dazwischen (SOIC-8 mit 10 gelöteten Pads) lässt sich nicht sagen, ob es Teile des Wärmepads sind: offen, nicht in Ordnung
      // Kleine Vias im Wärmepad sind keine Beine; bedrahtete TO-Reihen haben kein zusätzliches Pad, dort muss die Zahl stimmen
      const leads = new Set(f.pads.filter(x => isPin(x) && !isPadVia(f, x)).map(x => x.num)).size
      if (pins < n || TO_THT.test(pkg.toUpperCase()) && !f.pads.some(x => x.type === 'smd') && leads !== n || (pins > n + 1 && !isCatalogFootprint(board, f) && pins > n * 1.3)) add('package', 'stop', `${name} hat ${pins} Anschlüsse, bestellt würde ${pkg} mit ${n}`)
      else if (leads > n + 1 && !isCatalogFootprint(board, f)) missing.push('package')
    }
    else missing.push('package')
  }
  // Bestückungsart
  const smdOnly = f.pads.some(x => x.type === 'smd') && !f.pads.some(x => x.type === 'thru' && isPin(x)), thtOnly = !f.pads.some(x => x.type === 'smd') && f.pads.some(x => x.type === 'thru')
  // Koaxbuchsen für die Platinenkante führt der Katalog als „Plugin", gelötet werden sie auf Pads an beiden Seiten der Kante
  const edgeCoax = isCoaxJack(f) && /SMD|edge/i.test(f.lib)
  if (smdOnly && !edgeCoax && (THT_PKG.test(pkg) || THT_DESCR.test(descr)) && !/SMD|SMT|gull/i.test(pkg + ' ' + descr)) add('mount', 'stop', `bedrahtetes Teil (${pkg || 'laut Beschreibung'}) auf SMD-Pads`)
  if (thtOnly && SMD_PKG.test(pkg)) add('mount', 'stop', `SMD-Teil (${pkg}) auf Durchsteck-Pads`)
  // Herstellernummer: steht eine andere im Projekt, ist LCSC-Nummer oder MPN falsch
  // (bei Widerständen, Kondensatoren, Spulen ist ein gleichwertiges Teil eines anderen Herstellers üblich – dort zählen die Werte)
  const mpn = kind === 'teil' ? mpnOf(f.props) : ''
  const mem = memoryOf(mpn) ?? memoryOf(v), got = memoryOf(p.mpn ?? '')
  if (kind === 'teil' && mem && got && mem !== got) add('mpn', 'warn', `Speicherausbau ${mem} verlangt, bestellt würde ${p.mpn}`)
  else if (mpn && p.mpn) { const a = baseMpn(mpn), b = baseMpn(p.mpn); if (a.length >= 4 && b.length >= 4 && !a.startsWith(b) && !b.startsWith(a)) add('mpn', 'warn', `im Projekt steht ${mpn}, die LCSC-Nummer gehört zu ${p.mpn}`) }
  // Steht der Typ im Wertfeld, muss die bestellte Teilenummer dazu passen: Reglerspannung, Kanal, Quarzfrequenz, sonst der Name selbst
  if (kind === 'teil') {
    const want = v.toUpperCase().replace(/[\s_/-]/g, ''), have = (p.mpn ?? '').toUpperCase().replace(/[\s_/-]/g, ''), s1 = findSeed(v), s2 = have ? findSeed(p.mpn!) : undefined
    const u1 = s1?.cls === 'ldo' || s1?.cls === 'switcher' ? regulatorOut(v) : undefined, u2 = u1 !== undefined && have ? regulatorOut(p.mpn!) : undefined
    const ch = s2?.channel ?? (/\bN[- ]?ch/i.test(descr) && !/\bP[- ]?ch/i.test(descr) ? 'N' : /\bP[- ]?ch/i.test(descr) && !/\bN[- ]?ch/i.test(descr) ? 'P' : undefined), f1 = /^(Y|X|XTAL)$/.test(prefixOf(f.ref)) || /crystal|oscillator|resonator/i.test(p.category ?? '') ? mhz(`${v} ${f.props.Frequency ?? ''}`) : undefined, f2 = f1 ? mhz(descr) : undefined
    if (u1 && u2 && Math.abs(u1 - u2) > 0.05) add('value', 'stop', `Regler für ${fmtSi(u1, 'V')} auf der Platine, bestellt würde ${p.mpn} mit ${fmtSi(u2, 'V')}`)
    else if (s1?.channel && ch && s1.channel !== ch) add('value', 'stop', `${v} ist ein ${s1.channel}-Kanal-Typ, bestellt würde der ${ch}-Kanal-Typ ${p.mpn ?? ''}`.trim())
    else if (s1?.polarity && s2?.polarity && s1.polarity !== s2.polarity) add('value', 'stop', `${v} ist ein ${s1.polarity}-Transistor, bestellt würde der ${s2.polarity}-Transistor ${p.mpn}`)
    else if (f1 && f2 && Math.abs(f1 - f2) > 0.001 * f1) add('value', 'stop', `${fmtSi(f1 * 1e6, 'Hz')} auf der Platine, bestellt würden ${fmtSi(f2 * 1e6, 'Hz')}`)
    else if (!issues.some(i => i.kind === 'mpn') && want.length >= 5 && PART_NO.test(want) && have.length >= 5 && !have.includes(want) && !want.includes(baseMpn(p.mpn!).replace(/[\s_/-]/g, '')) && !(s1 && s2 && s1.mpn === s2.mpn && ['ldo', 'diode', 'bjt', 'mosfet'].includes(s1.cls) && s1.vrrm === s2.vrrm && s1.vceMax === s2.vceMax))
      add('mpn', 'warn', `auf der Platine steht ${v}, die LCSC-Nummer gehört zu ${p.mpn}`)
    if (!have && PART_NO.test(want)) missing.push('mpn')
  }
  return { issues, missing }
}

/** Meldung zum Lebenszyklus; '' = nichts Auffälliges, undefined = der Katalog nennt nichts dazu. */
export function lifecycleOf(p: CatalogPart): string | undefined {
  const t = (p.cycle ?? '').toLowerCase()
  if (/stop|discontinu|eol|obsolete/.test(t)) return 'abgekündigt'
  if (/nrnd|not.?recommended/.test(t)) return 'nicht mehr für neue Entwürfe empfohlen'
  if (/sold.?out/.test(t)) return 'bei LCSC ausverkauft, kein Nachschub gemeldet'
  if (/\b(EOL|NRND|discontinued|obsolete)\b|not recommended for new/i.test(p.descr ?? '')) return 'laut Beschreibung abgekündigt oder nicht mehr empfohlen'
  if (p.preSale) return 'nur vorbestellbar'
  return t ? '' : undefined
}
