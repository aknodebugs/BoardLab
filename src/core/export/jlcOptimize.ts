// JLC-Optimierer: die EINE Quelle für „bessere Teile" in der Stückliste. Rein: rechnet nur auf übergebenen Daten
// (Sortiment, Teiledaten, Preise der Stückliste). Drei Fälle, alle mit denselben strengen Kriterien:
//   'extended'  Extended-Teil → gleichwertiges Basic-/Preferred-Teil. Spart die einmalige Rüstgebühr
//               (JLC_PRICES.extendedFee je Extended-Teil und Bestellung) und oft Bauteilkosten.
//   'none'      SMD-Position (R, C, …) ohne LCSC-Nummer → passendes Basic-/Preferred-Teil als Nummernvorschlag. Die Position
//               hat keine Angaben außer Wert und Bauform, also nie „gleichwertig", immer „prüfen" (Toleranz usw. selbst klären).
//   'cheaper'   Basic-/Preferred-Teil → gleichwertiges, deutlich günstigeres Teil derselben oder besserer Klasse (kein
//               Klassenwechsel zum Schlechteren). Nur „gleichwertig", nur ab CHEAPER_MIN.
//
// Grundsatz: „gleichwertig" nur, wenn die Daten es belegen – jedes Kriterium ist aus der Beschreibung des Sortiments bzw.
// des bisherigen Teils gelesen und erfüllt. Fehlt eine Angabe auf einer Seite, heißt der Vorschlag „prüfen". Verletzt ein
// Kandidat ein hartes Kriterium (Wert, Baugröße, geringere Spannung, schlechteres Dielektrikum, Y5V …), wird er verworfen.
//   Passive (R, MLCC, Tantal, Spule, Ferrit): gleicher Wert, gleiche Baugröße, Kenndaten gleich oder besser.
//   Alles andere (Halbleiter, ICs, Sicherungen, Stecker …): nur dieselbe Teilenummer im selben Gehäuse; gleichwertig nur
//   beim selben Hersteller, sonst „prüfen". Ohne gleiche Teilenummer kein Vorschlag.
import type { Board, Footprint } from '../model'
import type { OnlinePart } from '../library/online'
import { tierPrice, type BomPrice, type BomPriceLine, type JlcClass } from './bomPrice'
import { JLC_PRICES } from './price'
import { manufacturerOf, mpnOf } from './jlc'
import { parseFarads, parseOhms } from './passiveValues'
import { assemblyKind } from './order'
import { dielectricOf } from '../review/physics'
import { capVoltage, partRails } from '../parts/resolve'
import { netVoltages } from '../review/voltages'
import { applyFieldEdits, planFieldEdits, type FieldEdit } from '../schematic/fields'

export type OptStatus = 'gleichwertig' | 'prüfen'
/** Warum eine Position untersucht wird (siehe Kopf der Datei). */
export type OptReason = 'extended' | 'none' | 'cheaper'
/**
 * Schwelle für „günstiger" bei Basic-/Preferred-Positionen: mindestens so viel Ersparnis für die Bestellung und so viel Anteil
 * der Positionskosten. Eigene Festlegung gegen Rauschen durch Rundung und Centbruchteile – kein Datenblatt- oder JLC-Wert.
 */
export const CHEAPER_MIN = { usd: 0.1, share: 0.1 }
/** Art der Position, nach der verglichen wird. 'teil' = nur gleiche Teilenummer (Halbleiter, ICs, alles Übrige). */
export type OptKind = 'R' | 'C' | 'Tantal' | 'L' | 'Ferrit' | 'teil'
/** Ein Kriterium: ok true = erfüllt, null = nicht zu entscheiden (Angabe fehlt), false = schlechter (weiches Kriterium). */
export interface OptCheck { what: string; ok: boolean | null; text: string }
export interface OptCandidate {
  part: OnlinePart
  /** Klasse des neuen Teils (Basic oder Preferred) */
  jlc: Exclude<JlcClass, 'extended'>
  status: OptStatus
  checks: OptCheck[]
  /** Stückpreis neu bei der Bestellmenge; fehlt ohne Staffel */
  unit?: number
  /** Preisunterschied je Stück: bisher − neu (positiv = billiger); fehlt, wenn ein Preis unbekannt ist */
  unitDiff?: number
  /** Unterschied der Bauteilkosten für die Bestellung (order × unitDiff) */
  partsDelta?: number
  /** wegfallende Rüstgebühr: nur, wenn das alte Teil danach in keiner anderen Position mehr steht */
  feeSaved: number
  /** Ersparnis für die Bestellung: feeSaved + partsDelta (ohne bekannten Preisunterschied nur die Gebühr) */
  saving: number
}
export interface OptOld { code: string; mpn: string; manufacturer: string; pkg: string; descr: string }
export interface OptLine {
  line: BomPriceLine
  reason: OptReason
  kind: OptKind
  old: OptOld
  /** beste zuerst: gleichwertig vor prüfen, Basic vor Preferred, dann Ersparnis */
  candidates: OptCandidate[]
  /** verworfene Kandidaten mit Grund (für Prüfung und Anzeige „warum nichts") */
  rejected: { code: string; why: string }[]
  /** warum gar nicht gesucht wurde bzw. nichts passt */
  note?: string
}
export interface JlcOptimization {
  boards: number
  /** alle untersuchten Positionen: Extended (alle), SMD ohne Nummer (mit Vorschlag oder lesbarem Wert), günstigere (nur mit Vorschlag) */
  lines: OptLine[]
  /** Extended- und günstigere Positionen mit mindestens einem gleichwertigen Ersatz bzw. nur mit „prüfen"-Vorschlägen */
  withEqual: number
  withCheck: number
  /** SMD-Positionen ohne LCSC-Nummer, für die ein Nummernvorschlag da ist */
  withNumber: number
  /** Ersparnis für die Bestellung, wenn je Position der beste gleichwertige Ersatz genommen wird */
  saving: number
  /** davon wegfallende Rüstgebühren */
  feeSaved: number
}

// ---------------------------------------------------------------- Kenndaten aus Beschreibungen

const num = (s: string) => parseFloat(s.replace(',', '.'))
const SI: Record<string, number> = { '': 1, p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, 'μ': 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9 }
const same = (a: number, b: number) => a === b || Math.abs(a - b) <= 1e-3 * Math.max(Math.abs(a), Math.abs(b))
const SIZES = '01005|0201|0402|0603|0805|1008|1206|1210|1806|1812|2010|2512'
/** Zoll-Baugröße (0402 … 2512) aus Gehäuse- oder Footprint-Namen („0603", „C0603", „R_0603_1608Metric"). */
export function sizeOf(text: string): string {
  return new RegExp(`(?:^|[^0-9])(${SIZES})(?![0-9])`).exec(text.split(':').pop() ?? text)?.[1] ?? ''
}
/** Tantal-Gehäuse: metrischer Code (3216, 3528, 6032, 7343 …) und Höhe in Zehntel-mm, soweit genannt. */
const TANT_CASE: Record<string, string> = { A: '3216', B: '3528', C: '6032', D: '7343', E: '7343', V: '7343' }
export function tantalCase(text: string): { code: string; h?: number } | undefined {
  const t = text.toUpperCase()
  const m = /(3216|3528|6032|7343|7360|2012|1608)(?:-(\d{2}))?/.exec(t)
  if (m) return { code: m[1], ...(m[2] ? { h: +m[2] } : {}) }
  const c = /CASE[-_ ]?([A-EV])(?![A-Z0-9])/.exec(t)
  return c ? { code: TANT_CASE[c[1]] } : undefined
}
/** Alle Zahlen mit Einheit unit (Ω, F, H, V, A, W) samt Vorsatz; at = gefolgt von „@" (Impedanz bei Frequenz). */
function quantities(d: string, unit: string): { v: number; at: boolean }[] {
  const re = new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*([pnuµμmkKMG]?)${unit}(?![A-Za-z])(\\s*@)?`, 'g')
  const out: { v: number; at: boolean }[] = []
  for (const m of d.matchAll(re)) {
    // „±100ppm/℃" o. Ä. nicht als Wert lesen
    const before = d.slice(Math.max(0, (m.index ?? 0) - 1), m.index)
    if (before === '±' || before === '/') continue
    out.push({ v: num(m[1]) * SI[m[2]], at: !!m[3] })
  }
  return out
}
const tolOf = (d: string): number | undefined => { const m = /±\s*(\d+(?:[.,]\d+)?)\s*%/.exec(d); return m ? num(m[1]) : undefined }
const DIEL = /(C0G|COG|NP0|X7R|X7S|X6S|X7T|X8R|X5R|Y5V|Z5U)/i
/** Rang des Dielektrikums: kleiner = besser. C0G ≥ X7R/X8R ≥ X7S/X6S/X7T ≥ X5R; Y5V/Z5U nie als Ersatz. */
const DIEL_RANK: Record<string, number> = { C0G: 0, X8R: 1, X7R: 1, X7S: 2, X6S: 2, X7T: 2, X5R: 3, Y5V: 9, Z5U: 9 }
const dielOf = (d: string): string | undefined => { const m = DIEL.exec(d)?.[1].toUpperCase(); return m === 'COG' || m === 'NP0' ? 'C0G' : m }
const fmtNum = (v: number) => String(+v.toPrecision(3)).replace('.', ',')
const fmtSi = (v: number, unit: string) => {
  const a = Math.abs(v)
  const [f, p] = a === 0 ? [1, ''] : a >= 1e6 ? [1e-6, 'M'] : a >= 1e3 ? [1e-3, 'k'] : a >= 1 ? [1, ''] : a >= 1e-3 ? [1e3, 'm'] : a >= 1e-6 ? [1e6, 'µ'] : a >= 1e-9 ? [1e9, 'n'] : [1e12, 'p']
  return `${fmtNum(v * f)} ${p}${unit}`
}

/** Teilenummer für den Vergleich: groß, ohne Leerzeichen, ohne Verpackungsangabe nach „," oder „#". */
export const normMpn = (s: string) => s.toUpperCase().replace(/\s+/g, '').split(/[,#(]/)[0]
/** Grundtyp: zusätzlich ohne übliche Verpackungs-/Bleifrei-Endungen (-TR, /TR, -T1, -7-F, -13-F, -LF, -PBF …). */
export const baseMpn = (s: string) => normMpn(s).replace(/([-/](TR|T1|T|RL|REEL|LF|PBF|G4|GE3|E3|HF))+$/, '').replace(/-(7|13)-F$/, '')
/** Hersteller für den Vergleich: Kürzel und ausgeschriebene Namen auf einen Schlüssel. */
const MAKER_ALIAS: [RegExp, string][] = [
  [/^(ti|texasinstruments)/, 'ti'], [/^(aos|alphaomega)/, 'aos'], [/^(cj|jiangsuchangjing|changjiang|jcet)/, 'cj'],
  [/^(st|stmicro)/, 'st'], [/^(onsemi|onsemiconductor)/, 'onsemi'], [/^(nxp|nexperia)/, 'nexperia'], [/^(uniroyal|royalohm)/, 'uniroyal'],
  [/^(fh|guangdongfenghua|fenghua)/, 'fh'], [/^(samsung)/, 'samsung'], [/^(yageo)/, 'yageo'], [/^(murata)/, 'murata'], [/^(diodes)/, 'diodes'],
  [/^(vishay)/, 'vishay'], [/^(espressif)/, 'espressif'], [/^(worldsemi)/, 'worldsemi'], [/^(tdk)/, 'tdk'], [/^(bourns)/, 'bourns'], [/^(sunlord)/, 'sunlord']
]
export function makerKey(s: string): string {
  const k = s.toLowerCase().replace(/\(.*?\)|（.*?）/g, '').replace(/[^a-z]/g, '')
  for (const [re, key] of MAKER_ALIAS) if (re.test(k)) return key
  return k
}
/** Gehäuse für den Vergleich: groß, nur Buchstaben und Ziffern; SOT-23 = SOT-23-3 = SOT-23-3L, Maßangaben in Klammern weg. */
export function pkgKey(s: string): string {
  let k = s.toUpperCase().replace(/\(.*?\)/g, '').replace(/[^A-Z0-9]/g, '')
  if (/^SOT23(3L?|3)?$/.test(k)) k = 'SOT23'
  return k.replace(/^(SOT\d+)3L$/, '$1')
}
/** Gehäuse aus dem Footprint-Namen (EasyEDA „SOT-23-6_L2.9-W1.6…" → „SOT-23-6", KiCad „SOT-23-6" bleibt). */
const pkgFromFootprint = (fp: string) => (fp.split(':').pop() ?? fp).split('_')[0]

// ---------------------------------------------------------------- Art der Position

const prefixOf = (ref: string) => (/^[A-Za-z]+/.exec(ref)?.[0] ?? '').toUpperCase()
const CAT: Record<Exclude<OptKind, 'teil'>, RegExp> = {
  R: /Chip Resistor/i, C: /Multilayer Ceramic|MLCC/i, Tantal: /Tantalum/i, L: /^(?!.*Ferrite).*(Inductors \(SMD\)|Power Inductors|Molding Power Inductors)/i, Ferrit: /Ferrite Bead/i
}
function kindOf(line: BomPriceLine, f: Footprint | undefined, old: OptOld, category: string): OptKind {
  if (category) {
    for (const k of ['R', 'C', 'Tantal', 'Ferrit', 'L'] as const) if (CAT[k].test(category)) return k
    return 'teil'
  }
  const p = prefixOf(line.refs[0] ?? ''), text = `${line.value} ${line.footprint} ${old.mpn}`
  if (p === 'R' && parseOhms(line.value) !== undefined) return 'R'
  if (p === 'C') return /tantal|CASE-[A-E]\b|^(TAJ|TPS|CA45|T49)/i.test(text) ? 'Tantal' : /elec|elko|CP_/i.test(text) ? 'teil' : 'C'
  if (p === 'FB') return 'Ferrit'
  if (p === 'L') return 'L'
  return 'teil'
}

// ---------------------------------------------------------------- Vergleich je Art

interface Spec { value?: number; size: string; tol?: number; power?: number; volts?: number; diel?: string; current?: number; currents: number; dcr?: number; esr?: number; tcase?: { code: string; h?: number } }

function specOf(kind: OptKind, descr: string, pkg: string): Spec {
  const s: Spec = { size: sizeOf(pkg) || sizeOf(descr), currents: 0, tol: tolOf(descr) }
  const ohms = quantities(descr, 'Ω'), amps = quantities(descr, 'A')
  if (kind === 'R') { s.value = ohms[0]?.v; s.power = quantities(descr, 'W')[0]?.v }
  if (kind === 'C' || kind === 'Tantal') { s.value = quantities(descr, 'F')[0]?.v; s.volts = quantities(descr, 'V')[0]?.v; s.diel = dielOf(descr) }
  if (kind === 'Tantal') { s.tcase = tantalCase(pkg) ?? tantalCase(descr); s.esr = ohms.find(o => o.at)?.v }
  if (kind === 'L') { s.value = quantities(descr, 'H')[0]?.v; s.dcr = ohms.find(o => !o.at)?.v }
  if (kind === 'Ferrit') { s.value = ohms.find(o => o.at)?.v; s.dcr = ohms.find(o => !o.at)?.v }
  if (kind === 'L' || kind === 'Ferrit') { s.currents = amps.length; s.current = amps.length ? Math.min(...amps.map(a => a.v)) : undefined }
  return s
}

/** Kenndaten der bisherigen Position: Beschreibung des Teils (JLCPCB/LCSC), sonst Wert, Footprint und Felder des Bauteils. */
function oldSpec(kind: OptKind, line: BomPriceLine, f: Footprint | undefined, old: OptOld): Spec {
  const s = specOf(kind, old.descr, old.pkg)
  const v = line.value
  if (!s.size) s.size = sizeOf(line.footprint)
  if (s.tol === undefined) s.tol = tolOf(v)
  if (kind === 'R') { s.value ??= parseOhms(v); s.power ??= quantities(v, 'W')[0]?.v }
  if (kind === 'C' || kind === 'Tantal') {
    s.value ??= parseFarads(v)?.value
    s.volts ??= capVoltage(v)
    if (!s.diel && f && kind === 'C') { const d = dielectricOf(f); if (d && d !== 'other') s.diel = d }
  }
  if (kind === 'Tantal') s.tcase ??= tantalCase(line.footprint)
  if (kind === 'L') s.value ??= quantities(v, 'H')[0]?.v
  if (kind === 'Ferrit') s.value ??= quantities(v.replace(/R(?=\s*@)/i, 'Ω'), 'Ω').find(o => o.at)?.v
  return s
}

const UNIT: Record<Exclude<OptKind, 'teil'>, string> = { R: 'Ω', C: 'F', Tantal: 'F', L: 'H', Ferrit: 'Ω bei 100 MHz' }
/** Faktor für die Spannung am Kondensator, wenn die bisherige Nennspannung unbekannt ist (MLCC 1,5; MnO2-Tantal 2 nach AVX/KEMET). */
export const CAP_VOLT_FACTOR = { C: 1.5, Tantal: 2 }

/**
 * Prüft einen Kandidaten gegen die bisherigen Kenndaten. Rückgabe: Kriterien oder Grund zum Verwerfen.
 * hard = Verstoß verwirft den Kandidaten; weiche Verstöße und fehlende Angaben machen „prüfen".
 */
function comparePassive(kind: Exclude<OptKind, 'teil'>, o: Spec, c: Spec, railMax: number | undefined): { checks: OptCheck[] } | { why: string } {
  const checks: OptCheck[] = []
  // Wert und Baugröße: Pflicht
  if (o.value === undefined) return { why: 'Wert der bisherigen Position nicht lesbar' }
  if (c.value === undefined || !same(o.value, c.value)) return { why: `anderer Wert (${c.value === undefined ? '?' : fmtSi(c.value, UNIT[kind])})` }
  checks.push({ what: 'Wert', ok: true, text: `${fmtSi(c.value, UNIT[kind])} wie bisher` })
  if (kind === 'Tantal') {
    if (!o.tcase || !c.tcase || o.tcase.code !== c.tcase.code) return { why: `anderes Gehäuse (${c.tcase?.code ?? '?'} statt ${o.tcase?.code ?? '?'})` }
    const h = o.tcase.h !== undefined && c.tcase.h !== undefined ? c.tcase.h <= o.tcase.h : null
    checks.push({ what: 'Gehäuse', ok: h, text: `${c.tcase.code}${c.tcase.h ? `-${c.tcase.h}` : ''}${h === null ? ' – Bauhöhe nicht beidseitig bekannt' : h ? '' : ' – höher als bisher'}` })
  } else {
    if (!o.size || !c.size || o.size !== c.size) return { why: `andere Baugröße (${c.size || '?'} statt ${o.size || '?'})` }
    checks.push({ what: 'Baugröße', ok: true, text: c.size })
  }
  // Toleranz: Widerstand hart (≤ bisher), sonst weich
  if (o.tol !== undefined && c.tol !== undefined) {
    if (c.tol > o.tol && kind === 'R') return { why: `Toleranz ±${fmtNum(c.tol)} % statt ±${fmtNum(o.tol)} %` }
    checks.push({ what: 'Toleranz', ok: c.tol <= o.tol, text: `±${fmtNum(c.tol)} % (bisher ±${fmtNum(o.tol)} %)` })
  } else checks.push({ what: 'Toleranz', ok: null, text: c.tol === undefined ? 'Toleranz des Ersatzes unbekannt' : `±${fmtNum(c.tol)} %, bisher unbekannt` })
  if (kind === 'R') {
    if (o.power !== undefined && c.power !== undefined) {
      if (c.power < o.power) return { why: `Leistung ${fmtSi(c.power, 'W')} statt ${fmtSi(o.power, 'W')}` }
      checks.push({ what: 'Leistung', ok: true, text: `${fmtSi(c.power, 'W')} (bisher ${fmtSi(o.power, 'W')})` })
    } else checks.push({ what: 'Leistung', ok: null, text: c.power === undefined ? 'Leistung des Ersatzes unbekannt' : `${fmtSi(c.power, 'W')}, bisher unbekannt` })
  }
  if (kind === 'C' || kind === 'Tantal') {
    if (c.diel === 'Y5V' || c.diel === 'Z5U') return { why: `${c.diel} kommt als Ersatz nicht in Frage` }
    if (o.volts !== undefined && c.volts !== undefined) {
      if (c.volts < o.volts) return { why: `Nennspannung ${fmtNum(c.volts)} V statt ${fmtNum(o.volts)} V` }
      checks.push({ what: 'Spannung', ok: true, text: `${fmtNum(c.volts)} V (bisher ${fmtNum(o.volts)} V)` })
    } else if (c.volts !== undefined && railMax !== undefined && railMax > 0) {
      const need = railMax * CAP_VOLT_FACTOR[kind]
      if (c.volts < need) return { why: `Nennspannung ${fmtNum(c.volts)} V < ${fmtNum(need)} V (${fmtNum(railMax)} V am Netz × ${fmtNum(CAP_VOLT_FACTOR[kind])})` }
      checks.push({ what: 'Spannung', ok: null, text: `${fmtNum(c.volts)} V ≥ ${fmtNum(railMax)} V am Netz × ${fmtNum(CAP_VOLT_FACTOR[kind])} – bisherige Nennspannung unbekannt` })
    } else checks.push({ what: 'Spannung', ok: null, text: c.volts === undefined ? 'Nennspannung des Ersatzes unbekannt' : `${fmtNum(c.volts)} V, bisher und Netzspannung unbekannt` })
    if (kind === 'C') {
      if (o.diel && c.diel && DIEL_RANK[o.diel] !== undefined && DIEL_RANK[c.diel] !== undefined) {
        if (DIEL_RANK[c.diel] > DIEL_RANK[o.diel]) return { why: `Dielektrikum ${c.diel} schlechter als ${o.diel}` }
        checks.push({ what: 'Dielektrikum', ok: true, text: `${c.diel} (bisher ${o.diel})` })
      } else checks.push({ what: 'Dielektrikum', ok: null, text: c.diel ? `${c.diel}, bisher unbekannt` : 'Dielektrikum des Ersatzes unbekannt' })
    } else {
      if (o.esr !== undefined && c.esr !== undefined) checks.push({ what: 'ESR', ok: c.esr <= o.esr, text: `${fmtSi(c.esr, 'Ω')} (bisher ${fmtSi(o.esr, 'Ω')})${c.esr > o.esr ? ' – höher' : ''}` })
      else checks.push({ what: 'ESR', ok: null, text: 'ESR nicht beidseitig bekannt' })
    }
  }
  if (kind === 'L' || kind === 'Ferrit') {
    if (o.currents === 1 && c.currents === 1 && o.current !== undefined && c.current !== undefined) {
      if (c.current < o.current) return { why: `Nennstrom ${fmtSi(c.current, 'A')} statt ${fmtSi(o.current, 'A')}` }
      checks.push({ what: 'Strom', ok: true, text: `${fmtSi(c.current, 'A')} (bisher ${fmtSi(o.current, 'A')})` })
    } else if (o.current !== undefined && c.current !== undefined && c.current < o.current) return { why: `Nennstrom ${fmtSi(c.current, 'A')} unter ${fmtSi(o.current, 'A')}` }
    else checks.push({ what: 'Strom', ok: null, text: o.currents > 1 || c.currents > 1 ? 'mehrere Stromangaben (Sättigung/Erwärmung) – nicht eindeutig vergleichbar' : 'Nennstrom nicht beidseitig bekannt' })
    if (o.dcr !== undefined && c.dcr !== undefined) checks.push({ what: 'Gleichstromwiderstand', ok: c.dcr <= o.dcr, text: `${fmtSi(c.dcr, 'Ω')} (bisher ${fmtSi(o.dcr, 'Ω')})${c.dcr > o.dcr ? ' – höher' : ''}` })
    else checks.push({ what: 'Gleichstromwiderstand', ok: null, text: 'nicht beidseitig bekannt' })
  }
  return { checks }
}

// ---------------------------------------------------------------- Optimierer

export interface OptimizeInput {
  board: Board
  /** Preise der Stückliste (priceBom) – Klasse, Stückpreis bisher und Bestellmenge je Position */
  price: BomPrice
  /** Basic-/Preferred-Sortiment mit Beschreibung (parseJlcSearch der Datei bzw. von /ext/jlc/stock) */
  stock: OnlinePart[]
  /** Teiledaten des bisherigen Teils (JLCPCB online /ext/jlc/parts bzw. LCSC); fehlt = nur Wert, Footprint und Felder */
  info?: (code: string) => OnlinePart | undefined
  /** höchstens so viele Kandidaten je Position (Standard 3) */
  max?: number
}

const r4 = (v: number) => Math.round(v * 10000) / 10000
const cmpQuality = (a: number[] = [], b: number[] = []) => { for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] ?? 0) - (b[i] ?? 0); if (d) return d } return 0 }

export function optimizeJlc(inp: OptimizeInput): JlcOptimization {
  const { board, price } = inp
  const fee = JLC_PRICES.extendedFee, max = inp.max ?? 3
  const byRef = new Map(board.footprints.map(f => [f.ref, f]))
  // Sortiment: nur Basic und Preferred mit Lager; nach Art vorsortiert
  const pool = inp.stock.filter(p => (p.jlc === 'basic' || p.jlc === 'preferred') && /^C\d+$/.test(p.code))
  // Wie oft steht eine Nummer in der Bestellung (für die Staffel des neuen Teils, das schon in der Stückliste steht)
  const orderOf = new Map<string, number>()
  for (const l of price.lines) if (l.lcsc) orderOf.set(l.lcsc, (orderOf.get(l.lcsc) ?? 0) + l.order)
  let volts: ReturnType<typeof netVoltages> | undefined
  /** Größte bekannte Spannung an den Bauteilen der Position (Betrag gegen 0 V; Netze ohne bekannte Spannung zählen nicht). */
  const railMaxOf = (refs: string[]) => {
    volts ??= netVoltages(board)
    let m: number | undefined
    for (const r of refs) {
      const f = byRef.get(r); if (!f) continue
      const pr = partRails(board, f, volts)
      if (pr.max === undefined || pr.min === undefined) continue
      const span = Math.max(Math.abs(pr.max), Math.abs(pr.min), pr.max - pr.min)
      if (m === undefined || span > m) m = span
    }
    return m
  }

  const byCode = new Map(pool.map(p => [p.code, p]))
  // Kenndaten der Sortimentsteile je Art nur einmal lesen (viele Positionen vergleichen gegen dasselbe Sortiment)
  const specs = new Map<string, Spec>()
  const specFor = (kind: OptKind, p: OnlinePart) => {
    const key = kind + '|' + p.code
    let s = specs.get(key); if (!s) { s = specOf(kind, p.descr, p.pkg); specs.set(key, s) }
    return s
  }
  const out: OptLine[] = []
  for (const line of price.lines) {
    const f = byRef.get(line.refs[0])
    const reason: OptReason | undefined = !line.lcsc ? (f && assemblyKind(f) === 'smd' ? 'none' : undefined)
      : line.jlc === 'extended' ? 'extended'
      : (line.jlc === 'basic' || line.jlc === 'preferred') && line.unit !== undefined && line.lineOrder !== undefined ? 'cheaper' : undefined
    if (!reason) continue
    // Teiledaten des bisherigen Teils: Online-Abfrage, bei Basic/Preferred zur Not das Sortiment selbst
    const inf = line.lcsc ? inp.info?.(line.lcsc) ?? byCode.get(line.lcsc) : undefined
    const old: OptOld = {
      code: line.lcsc, mpn: inf?.mpn || (f ? mpnOf(f.props) : ''), manufacturer: inf?.manufacturer || (f ? manufacturerOf(f.props) : ''),
      pkg: inf?.pkg || pkgFromFootprint(line.footprint), descr: inf?.descr ?? ''
    }
    const kind = kindOf(line, f, old, inf?.category ?? '')
    // ohne Nummer nur Widerstände, Kondensatoren usw. (am Wert erkennbar); ICs und Halbleiter lassen sich nicht erraten
    if (reason === 'none' && kind === 'teil') continue
    const res: OptLine = { line, reason, kind, old, candidates: [], rejected: [] }
    const cands: OptCandidate[] = []
    const quality = new Map<OptCandidate, number[]>()
    const price1 = (p: OnlinePart): Omit<OptCandidate, 'part' | 'jlc' | 'status' | 'checks'> => {
      const t = tierPrice(p.prices, line.order + (orderOf.get(p.code) ?? 0))
      const unitDiff = t && line.unit !== undefined ? r4(line.unit - t.unit) : undefined
      const partsDelta = unitDiff !== undefined ? r4(unitDiff * line.order) : undefined
      // Rüstgebühr entfällt nur bei Extended und nur, wenn die alte Nummer in keiner anderen Position steht
      const feeSaved = reason === 'extended' && line.codeOrder === line.order ? fee : 0
      return { ...(t ? { unit: t.unit } : {}), ...(unitDiff !== undefined ? { unitDiff, partsDelta } : {}), feeSaved, saving: r4(feeSaved + (partsDelta ?? 0)) }
    }
    const stockCheck = (p: OnlinePart): OptCheck => p.stock >= line.order
      ? { what: 'Lager', ok: true, text: `${p.stock.toLocaleString('de-DE')} St. vorrätig` }
      : { what: 'Lager', ok: false, text: `nur ${p.stock.toLocaleString('de-DE')} St. für ${line.order} benötigt` }

    // Vergleich nicht möglich: Extended bleibt mit Hinweis in der Liste, die anderen Fälle fallen leise weg
    const skip = (why: string) => { if (reason === 'extended') { res.note = why; out.push(res) } }

    if (kind !== 'teil') {
      const o = oldSpec(kind, line, f, old)
      if (o.value === undefined) { skip('Wert nicht lesbar – kein Vergleich möglich'); continue }
      if (kind === 'Tantal' ? !o.tcase : !o.size) { skip('Baugröße nicht erkannt – kein Vergleich möglich'); continue }
      const railMax = kind === 'C' || kind === 'Tantal' ? railMaxOf(line.refs) : undefined
      for (const p of pool) {
        if (!CAT[kind].test(p.category) || p.code === line.lcsc) continue
        const c = specFor(kind, p)
        // schnelle Vorauswahl: gleicher Wert (sonst gar nicht erst als „verworfen" führen)
        if (c.value === undefined || !same(c.value, o.value)) continue
        if (p.stock <= 0) { res.rejected.push({ code: p.code, why: 'kein Lagerbestand' }); continue }
        const r = comparePassive(kind, o, c, railMax)
        if ('why' in r) { res.rejected.push({ code: p.code, why: r.why }); continue }
        const checks = [...r.checks, stockCheck(p)]
        const cand: OptCandidate = { part: p, jlc: p.jlc as 'basic' | 'preferred', status: checks.every(k => k.ok === true) ? 'gleichwertig' : 'prüfen', checks, ...price1(p) }
        // bei gleichem Rang: bessere Toleranz (R) bzw. besseres Dielektrikum und höhere Spannung (C) zuerst
        quality.set(cand, [kind === 'R' ? c.tol ?? 99 : kind === 'C' ? DIEL_RANK[c.diel ?? ''] ?? 4 : 0, kind === 'C' || kind === 'Tantal' ? -(c.volts ?? 0) : 0])
        cands.push(cand)
      }
      if (!cands.length && !res.rejected.length) res.note = 'kein Teil mit diesem Wert im Basic-/Preferred-Sortiment'
    } else {
      // Halbleiter, ICs und alles Übrige: nur dieselbe Teilenummer bzw. derselbe Grundtyp im selben Gehäuse
      if (!old.mpn) { skip('keine Hersteller-Teilenummer – ohne sie kein sicherer Ersatz'); continue }
      const exact = normMpn(old.mpn), base = baseMpn(old.mpn), opkg = pkgKey(old.pkg), omaker = makerKey(old.manufacturer)
      for (const p of pool) {
        if (p.code === line.lcsc) continue
        const isExact = normMpn(p.mpn) === exact, isBase = !isExact && base.length >= 4 && baseMpn(p.mpn) === base
        if (!isExact && !isBase) continue
        if (!opkg || pkgKey(p.pkg) !== opkg) { res.rejected.push({ code: p.code, why: `anderes Gehäuse (${p.pkg || '?'} statt ${old.pkg || '?'})` }); continue }
        if (p.stock <= 0) { res.rejected.push({ code: p.code, why: 'kein Lagerbestand' }); continue }
        const sameMaker = !!omaker && makerKey(p.manufacturer) === omaker
        const checks: OptCheck[] = [
          { what: 'Teilenummer', ok: isExact ? true : null, text: isExact ? `${p.mpn} wie bisher` : `${p.mpn} – gleicher Grundtyp wie ${old.mpn}, Endung abweichend (Datenblatt vergleichen)` },
          { what: 'Gehäuse', ok: true, text: p.pkg },
          { what: 'Hersteller', ok: sameMaker ? true : null, text: sameMaker ? `${p.manufacturer} wie bisher` : `${p.manufacturer || '?'} statt ${old.manufacturer || '?'} – Kennwerte laut Datenblatt vergleichen` },
          stockCheck(p)
        ]
        cands.push({ part: p, jlc: p.jlc as 'basic' | 'preferred', status: checks.every(k => k.ok === true) ? 'gleichwertig' : 'prüfen', checks, ...price1(p) })
      }
      if (!cands.length && !res.rejected.length) res.note = 'Teilenummer nicht im Basic-/Preferred-Sortiment – ohne gleiche Teilenummer kein Vorschlag'
    }
    let found = cands
    if (reason === 'cheaper') {
      // nur belegt gleichwertig, nicht in eine schlechtere Klasse (Basic bleibt Basic) und deutlich günstiger
      found = cands.filter(c => c.status === 'gleichwertig' && (line.jlc === 'preferred' || c.jlc === 'basic')
        && c.partsDelta !== undefined && c.partsDelta >= CHEAPER_MIN.usd && c.partsDelta >= CHEAPER_MIN.share * line.lineOrder!)
      if (!found.length) continue
    }
    const rank = (c: OptCandidate) => (c.status === 'gleichwertig' ? 0 : 2) + (c.jlc === 'basic' ? 0 : 1)
    found.sort((a, b) => rank(a) - rank(b) || b.saving - a.saving || cmpQuality(quality.get(a), quality.get(b)) || b.part.stock - a.part.stock)
    res.candidates = found.slice(0, max)
    out.push(res)
  }

  // Gesamtersparnis: je Position der beste gleichwertige Ersatz; die Rüstgebühr einer Nummer zählt einmal und nur, wenn
  // alle Positionen mit dieser Nummer einen gleichwertigen Ersatz haben. „Günstigere" und „ohne Nummer" kennen keine Gebühr.
  let saving = 0, feeSaved = 0
  const ext = out.filter(l => l.reason === 'extended')
  const codes = new Map<string, OptLine[]>()
  for (const l of ext) codes.set(l.line.lcsc, [...(codes.get(l.line.lcsc) ?? []), l])
  for (const [, ls] of codes) {
    const best = ls.map(l => l.candidates.find(c => c.status === 'gleichwertig'))
    for (const b of best) if (b) saving += b.partsDelta ?? 0
    if (best.every(Boolean)) { saving += fee; feeSaved += fee }
  }
  for (const l of out) if (l.reason === 'cheaper') saving += l.candidates[0]?.partsDelta ?? 0
  const gain = out.filter(l => l.reason !== 'none')
  return {
    boards: price.boards, lines: out,
    withEqual: gain.filter(l => l.candidates.some(c => c.status === 'gleichwertig')).length,
    withCheck: gain.filter(l => l.candidates.length && !l.candidates.some(c => c.status === 'gleichwertig')).length,
    withNumber: out.filter(l => l.reason === 'none' && l.candidates.length).length,
    saving: r4(saving), feeSaved
  }
}

// ---------------------------------------------------------------- Tausch

const CLASS_TEXT = { basic: 'Basic Part', preferred: 'Preferred Part' } as const

/** Feldänderungen für einen Tausch: LCSC-Nummer, Teilenummer, Hersteller und JLC-Klasse ('JLCPCB Part Class'). */
export function swapEdits(refs: string[], part: OnlinePart): FieldEdit[] {
  return [
    { refs, field: 'lcsc', value: part.code },
    { refs, field: 'mpn', value: part.mpn },
    { refs, field: 'manufacturer', value: part.manufacturer },
    { refs, field: 'prop:JLCPCB Part Class', value: CLASS_TEXT[part.jlc === 'preferred' ? 'preferred' : 'basic'] }
  ]
}

const SHEET = /^datasheet$/i
/** Ein Datenblatt-Verweis des alten Teils wäre nach dem Tausch falsch: dort, wo einer steht, auf das neue Teil setzen. */
function swapDatasheets(board: Board, sheets: Map<string, string>): Board {
  const fix = (props: Record<string, string> | undefined, ref: string) => {
    const url = sheets.get(ref), key = props && Object.keys(props).find(k => SHEET.test(k.trim()))
    return url && props && key && props[key] !== url ? { ...props, [key]: url } : undefined
  }
  let changed = false
  const footprints = board.footprints.map(f => { const p = fix(f.props, f.ref); if (!p) return f; changed = true; return { ...f, props: p } })
  const s = board.schematic
  const symbols = s?.symbols.map(y => { const p = fix(y.props, y.ref); if (!p) return y; changed = true; return { ...y, props: p } })
  return changed ? { ...board, footprints, ...(s && symbols ? { schematic: { ...s, symbols } } : {}) } : board
}

/**
 * Tausch anwenden – Schaltplan und Platine in einem neuen Stand (ein Rückgängig-Schritt über onChange/editBoard).
 * Gesetzt werden LCSC-Nummer, Teilenummer, Hersteller und Klasse, dazu ein vorhandener Datenblatt-Verweis.
 * Nur „gleichwertig" wird ohne Weiteres getauscht; „prüfen" nur mit force (Knopf je Zeile, bewusst gewählt).
 */
export function applySwaps(board: Board, swaps: { refs: string[]; candidate: OptCandidate }[], force = false): { board: Board; applied: number; skipped: number } {
  const ok = swaps.filter(s => force || s.candidate.status === 'gleichwertig')
  if (!ok.length) return { board, applied: 0, skipped: swaps.length }
  const plan = planFieldEdits(board, ok.flatMap(s => swapEdits(s.refs, s.candidate.part)))
  const r = applyFieldEdits(board, plan, new Map())
  const sheets = new Map(ok.flatMap(s => s.candidate.part.datasheet ? s.refs.map(ref => [ref, s.candidate.part.datasheet] as [string, string]) : []))
  return { board: swapDatasheets(r.board, sheets), applied: ok.length, skipped: swaps.length - ok.length }
}

/** Alle gleichwertigen Vorschläge (je Position der beste) – „prüfen" bleibt außen vor. */
export function equalSwaps(opt: JlcOptimization): { refs: string[]; candidate: OptCandidate }[] {
  return opt.lines.flatMap(l => { const c = l.candidates.find(x => x.status === 'gleichwertig'); return c ? [{ refs: l.line.refs, candidate: c }] : [] })
}
