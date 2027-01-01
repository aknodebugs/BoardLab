// Zahlenwerte aus Datenblatttabellen lesen: je Größe (Durchlasswiderstand, Wärmewiderstand, Versorgungsbereich …) mit Einheit, Messbedingung,
// min/typ/max, Seite und Zitat. Ein falscher Wert ist schlimmer als ein fehlender: Übernommen wird nur, was Tabellenkopf, Zeilenname, Einheit
// und Größenordnung gemeinsam belegen. Mehrdeutiges (mehrere Ausführungen, zwei gleich nahe Zeilen, fremder Typ im Tabellentitel) fällt weg.
import type { Line, Page, Tok } from './text'
import type { Fund } from './types'
import { ledCurrent } from './ledSheet'
import { isDash, isUnit, normUnit, numTok, toBase } from './units'
import { stemOf } from './sources'
import { dskey } from './store'
import { CASES, familyOf, onlyVariant, partlike, whose, type Family, type Whose } from './variants'

export type Quantity =
  | 'vds' | 'vgs_max' | 'id' | 'idm' | 'rds_on' | 'vgs_th' | 'qg' | 'qgs' | 'qgd' | 'ciss' | 'coss' | 'crss' | 'qrr' | 'trr' | 'vsd'
  | 'vrrm' | 'if_av' | 'ifsm' | 'vf' | 'ir' | 'vceo' | 'vebo' | 'ic' | 'vce_sat' | 'hfe' | 'pd' | 'tj_max' | 'tj_op'
  | 'rth_ja' | 'rth_jc' | 'rth_jc_top' | 'rth_jb' | 'rth_jl' | 'psi_jt' | 'psi_jb'
  | 'vin' | 'vin_abs' | 'iout' | 'iq' | 'vref' | 'vdo' | 'fsw' | 'ilim' | 'tsd' | 'iled'
export type Unit = 'V' | 'A' | 'Ω' | 'C' | 'F' | 's' | 'W' | 'Hz' | '°C' | 'K/W' | ''
interface Spec {
  label: string; unit: Unit
  name: RegExp; sym?: RegExp; not?: RegExp
  /** erlaubte Größenordnung in der Grundeinheit */
  lo: number; hi: number
  /** nur in diesen Abschnitten */
  sec?: Sec[]
  /** eine einzelne Zahl ohne min/typ/max ist die Obergrenze */
  limit?: true
}
type Sec = 'abs' | 'rec' | 'elec' | 'thermal' | 'other'

const S = (label: string, unit: Unit, lo: number, hi: number, name: RegExp, sym?: RegExp, o: Partial<Spec> = {}): Spec => ({ label, unit, lo, hi, name, sym, ...o })
export const QUANTITIES: Record<Quantity, Spec> = {
  vds: S('Drain-Source-Spannung, Grenzwert', 'V', 5, 2000, /drain[- ]*(?:to[- ]*)?source\s+(?:break\s*down\s+)?voltage/i, /^(?:-)?V\(?(?:BR\)?)?DSS?/i, { sec: ['abs'], limit: true, not: /clamp|transient|pulse|spike|repetitive|start-?up|switching/i }),
  vgs_max: S('Gate-Source-Spannung, Grenzwert', 'V', 3, 60, /gate[- ]*(?:to[- ]*)?source\s+voltage/i, /^V\(?GSS?/i, { sec: ['abs'], limit: true, not: /threshold|transient|pulse|dynamic|plateau|spike|AC\b/i }),
  id: S('Drain-Dauerstrom, Grenzwert', 'A', 0.02, 2000, /drain\s+current|continuous\s+drain/i, /^-?ID(?:\(?(?:cont|DC)\)?)?$/i, { sec: ['abs'], limit: true, not: /pulse|peak|avalanche|leakage|source|zero|body|diode|on[- ]?state/i }),
  idm: S('Drain-Impulsstrom, Grenzwert', 'A', 0.05, 5000, /puls\w*\s+drain\s+current|drain\s+(?:peak\s+|puls\w*\s+)current|drain\s+current.*puls/i, /^-?I(?:DM|D,?\s?pulse|DP)/i, { sec: ['abs'], limit: true, not: /avalanche|source|body|diode/i }),
  rds_on: S('Durchlasswiderstand', 'Ω', 1e-4, 200, /(?:drain[- ]*(?:to[- ]*)?source\s+)?\bon[- ]*(?:state\s+)?[- ]*resistance|R\s?DS\s?\(?on/i, /^-?R\s?DS/i, { sec: ['elec', 'other'], not: /isolation|insulation|normali[sz]ed|coefficient|flatness|match|switch|pull|discharge|high[- ]side|low[- ]side|output|temperature/i }),
  vgs_th: S('Gate-Schwellspannung', 'V', 0.2, 10, /gate[- ]*(?:to[- ]*)?(?:source\s+)?(?:threshold|cut[- ]?off)\s+voltage/i, /^V\(?GS\(?(?:th|TO)|^VTH$|^VGS\(?th/i, { sec: ['elec', 'other'], not: /coefficient|enable|logic|input|under|over|lockout|hysteresis|temperature/i }),
  qg: S('Gate-Ladung gesamt', 'C', 1e-10, 2e-6, /total\s+gate\s+charge|gate\s+charge\s+total/i, /^Q\s?G(?:\(?(?:TOT|T)\)?)?$/i, { sec: ['elec', 'other'], not: /sync|threshold|plateau|at\s+v?th/i }),
  qgs: S('Gate-Source-Ladung', 'C', 5e-11, 1e-6, /gate[- ]*(?:to[- ]*)?source\s+(?:gate\s+)?charge/i, /^Q\s?GS$/i, { sec: ['elec', 'other'] }),
  qgd: S('Gate-Drain-Ladung', 'C', 5e-11, 1e-6, /gate[- ]*(?:to[- ]*)?drain\s*(?:\(?["“]?miller["”]?\)?)?\s*(?:gate\s+)?charge/i, /^Q\s?GD$/i, { sec: ['elec', 'other'] }),
  ciss: S('Eingangskapazität', 'F', 1e-12, 1e-6, /input\s+capacitance/i, /^C\s?ISS/i, { sec: ['elec', 'other'], not: /^(?!input).*\binput\s+cap|reverse|output|transfer|differential|common/i }),
  coss: S('Ausgangskapazität', 'F', 5e-13, 1e-6, /output\s+capacitance/i, /^C\s?OSS/i, { sec: ['elec', 'other'], not: /effective|energy|time|stab/i }),
  crss: S('Rückwirkungskapazität', 'F', 1e-13, 1e-7, /reverse\s+transfer\s+capacitance/i, /^C\s?RSS/i, { sec: ['elec', 'other'] }),
  qrr: S('Sperrverzugsladung', 'C', 1e-10, 1e-4, /reverse[- ]*recover(?:y|ed)\s+charge/i, /^Q\s?RR/i, { sec: ['elec', 'other'] }),
  trr: S('Sperrverzugszeit', 's', 5e-10, 5e-5, /reverse[- ]*recovery\s+time/i, /^t\s?rr/i, { sec: ['elec', 'other', 'abs'] }),
  vsd: S('Flussspannung der Body-Diode', 'V', 0.2, 3, /(?:diode|source[- ]*drain).*forward\s+(?:on[- ]*)?voltage|source[- ]*(?:to[- ]*)?drain.*voltage/i, /^-?V\s?(?:SD|FSD)/i, { sec: ['elec', 'other'] }),
  vrrm: S('Sperrspannung, Spitze', 'V', 5, 5000, /repetitive\s+(?:peak\s+)?(?:reverse|peak)\s+(?:reverse\s+)?voltage/i, /^V\s?RRM/i, { limit: true, not: /non[- ]?repetitive|coefficient/i }),
  if_av: S('Durchlassstrom, Mittelwert', 'A', 0.01, 500, /average\s+(?:rectified\s+)?(?:forward\s+)?(?:rectified\s+)?(?:output\s+)?current|average\s+forward\s+(?:rectified\s+)?current|forward\s+rectified\s+current/i, /^I\s?(?:F|O)\(?(?:AV\)?)?$/i, { limit: true, not: /surge|peak|gate|reverse|^(?!.*(?:forward|rectif)).*output/i }),
  ifsm: S('Stoßstrom', 'A', 0.1, 20000, /(?:surge|non[- ]?repetitive).*(?:forward\s+)?(?:surge\s+)?current/i, /^I\s?FSM/i, { limit: true, not: /reverse|gate/i }),
  vf: S('Flussspannung', 'V', 0.1, 6, /(?<!drain\s)(?<!diode\s)forward\s+voltage/i, /^V\s?(?:F|FM)\d?$/i, { not: /body|source|drain|coefficient|base/i }),
  ir: S('Sperrstrom', 'A', 1e-10, 1, /reverse\s+(?:leakage\s+)?current/i, /^I\s?(?:R|RM)$/i, { sec: ['elec', 'other'], not: /recovery|surge|peak\s+reverse\s+recovery|gate|emitter|collector/i }),
  vceo: S('Kollektor-Emitter-Spannung, Grenzwert', 'V', 5, 2000, /collector[- ]*(?:to[- ]*)?emitter\s+voltage/i, /^-?V\s?(?:CEO|CES|\(BR\)CEO)/i, { sec: ['abs'], limit: true, not: /saturation|sustaining/i }),
  vebo: S('Emitter-Basis-Spannung, Grenzwert', 'V', 2, 40, /emitter[- ]*(?:to[- ]*)?base\s+voltage/i, /^-?V\s?EBO/i, { sec: ['abs'], limit: true }),
  ic: S('Kollektorstrom, Grenzwert', 'A', 0.005, 500, /collector\s+current/i, /^-?I\s?C(?:\(?DC\)?)?$/i, { sec: ['abs'], limit: true, not: /pulse|peak|cut|leakage|driver/i }),
  vce_sat: S('Kollektor-Emitter-Sättigungsspannung', 'V', 0.02, 5, /collector[- ]*(?:to[- ]*)?emitter\s+saturation/i, /^-?V\s?CE\s?\(?sat/i, { sec: ['elec', 'other'] }),
  hfe: S('Stromverstärkung', '', 5, 100000, /DC\s+current\s+(?:gain|transfer\s+(?:static\s+)?ratio)|\bhFE\b|static\s+forward\s+current/i, /^[hH]\s?FE/, { sec: ['elec', 'other'], not: /bandwidth|small|product|match|classification|series|group|rank|suffix|-\d\d\b/i }),
  pd: S('Verlustleistung, Grenzwert', 'W', 0.02, 2000, /(?:total\s+)?(?:device\s+)?(?:power\s+)?dissipation/i, /^P\s?(?:D|TOT|C|DM)$/i, { sec: ['abs'], limit: true, not: /derat|above|input|internal|pulse|peak|surge/i }),
  tj_max: S('Sperrschichttemperatur, Grenzwert', '°C', 70, 250, /junction\s+(?:and\s+storage\s+)?temp|junction.*temperature/i, /^T\s?(?:J|JMAX|J\(MAX\))(?:\s*,\s*T\s?S(?:TG|TJ)?)?$/i, { sec: ['abs'], limit: true, not: /solder|lead|^(?!.*operating).*storage|rise|shutdown|derat/i }),
  // Empfohlener Betrieb: nur in dieser Tabelle. „Operating junction temperature“ unter den absoluten Grenzwerten ist bei Bausteinen keine Betriebsgrenze
  tj_op: S('Sperrschichttemperatur, Betrieb', '°C', 70, 250, /junction\s+(?:and\s+storage\s+)?temp|junction.*temperature/i, /^T\s?(?:J|JMAX|J\(MAX\))$/i, { sec: ['rec'], limit: true, not: /solder|lead|storage|rise|shutdown|derat/i }),
  rth_ja: S('Wärmewiderstand Sperrschicht–Umgebung', 'K/W', 5, 1000, /junction[- ]*(?:to[- ]*)?(?:free[- ]*air|ambient|air)|thermal\s+resistance.*ambient/i, /^(?:R\s?)?(?:θ|th|Q|q)?\s?\(?J-?A\)?/i, { not: /characteri[sz]ation|parameter|case|board|lead|solder/i }),
  rth_jc: S('Wärmewiderstand Sperrschicht–Gehäuse', 'K/W', 0.05, 200, /junction[- ]*(?:to[- ]*)?(?:case|mounting\s+base|tab)/i, /^(?:R\s?)?(?:θ|th|Q|q)?\s?\(?J-?(?:C|MB)/i, { not: /characteri[sz]ation|top|ambient|lead|board/i }),
  rth_jc_top: S('Wärmewiderstand Sperrschicht–Gehäuseoberseite', 'K/W', 0.5, 300, /junction[- ]*to[- ]*case\s*\(?\s*top|junction\s*-\s*case,?\s*top/i, undefined, { not: /characteri[sz]ation/i }),
  rth_jb: S('Wärmewiderstand Sperrschicht–Platine', 'K/W', 0.5, 300, /junction[- ]*to[- ]*board\s+(?:thermal\s+)?resistance|thermal\s+resistance.*junction[- ]*to[- ]*board/i, undefined, { not: /characteri[sz]ation|parameter/i }),
  rth_jl: S('Wärmewiderstand Sperrschicht–Anschluss', 'K/W', 1, 500, /junction[- ]*(?:to[- ]*)?(?:lead|solder(?:ing)?\s*point|terminal|pin)/i, undefined, { not: /characteri[sz]ation|ambient/i }),
  psi_jt: S('Kennwert ψJT', 'K/W', 0.01, 100, /junction[- ]*to[- ]*top\s+characteri[sz]ation/i),
  psi_jb: S('Kennwert ψJB', 'K/W', 0.5, 200, /junction[- ]*to[- ]*board\s+characteri[sz]ation/i),
  vin: S('Versorgungsspannung, Betriebsbereich', 'V', 0.5, 150, /^(?:.*\b)?(?:(?:input|supply|operating(?:\s+(?:input|supply))?|power\s+supply|VIN|VCC|VDD)\s+)+voltage(?:\s+range)?/i, /^V\s?(?:IN|CC|DD|S|I|M|BAT|\+)$/i, { sec: ['rec', 'elec'], not: /backup|battery\s+backup|low|high|logic|differential|common|offset|threshold|lockout|UVLO|under|over|enable|\bEN\b|output|ripple|rejection|I\/O|digital|analog|reference|hysteresis|clamp|noise|bias|boot|ramp|slew|dropout|headroom|start|minimum|maximum|driver|receiver|control|bus|\bpin\b|external|sense|charge\s+pump|gate/i }),
  vin_abs: S('Versorgungsspannung, Grenzwert', 'V', 1.5, 200, /^(?:maximum\s+)?(?:(?:input|supply|power\s+supply|VIN|VCC|VDD)\s+)+voltage(?:\s+range)?(?:,?\s*V\s?(?:IN|CC|DD|S))?$/i, /^V\s?(?:IN|CC|DD|S)$/i, { sec: ['abs'], limit: true, not: /differential|logic|enable|output|I\/O|common|digital|any|other|control|driver|receiver|bus|\bpin\b|sense|boot|gate/i }),
  iout: S('Ausgangsstrom, Betriebsbereich', 'A', 0.001, 100, /^(?:continuous\s+|maximum\s+)?output\s+current/i, /^I\s?(?:O|OUT)$/i, { sec: ['rec'], not: /high|low|short|limit|sink|source|leak/i }),
  iq: S('Ruhestrom', 'A', 1e-8, 0.2, /quiescent\s+(?:supply\s+)?current|(?:operating|supply)\s+(?:supply\s+)?current|no[- ]load\s+(?:supply\s+)?current/i, /^I\s?(?:Q|CC|DD|S|GND)$/i, { sec: ['elec'], not: /shut-?\s?down|stand-?by|sleep|idle|disabled?|output|peak|limit|sink|source|input\s+bias|dynamic|short|leak|power[- ]down|additional|change|variation|low[- ]power|low\s+battery|UVLO|\bEN\b\s*=?\s*(?:0|low|GND)|hibernate|backup|transmi|receiv|DC\s+signal|AC\s+signal|charge\s+pump|gate\s+driv|alert/i }),
  vref: S('Referenzspannung', 'V', 0.1, 10, /(?:feedback|reference|FB)\s+(?:regulation\s+)?(?:voltage|reference)|voltage\s+reference|^V\s?(?:REF|FB)\b/i, /^V\s?(?:REF|FB|ADJ)$/i, { sec: ['elec'], not: /tracking|comparator|positive|external|range|current|accuracy|line|load|regulation(?!\s+voltage)|coefficient|threshold|over|under|UVLO|tolerance|drift|change|external|input|output|noise|dropout|PG|good|soft|divider|reference\s+input/i }),
  vdo: S('Spannungsabfall (Dropout)', 'V', 0.005, 5, /drop[- ]?out\s+voltage/i, /^V\s?(?:DO|DROP|DIF)/i, { sec: ['elec'], not: /threshold|hysteresis/i }),
  fsw: S('Schaltfrequenz', 'Hz', 1e4, 2e7, /(?:switching|oscillator|oscillation|operating)\s+frequency/i, /^[fF]\s?(?:SW|OSC|S)$/i, { sec: ['elec'], not: /range|sync|jitter|dither|spread|fold|minimum|programm|clock/i }),
  ilim: S('Strombegrenzung', 'A', 0.005, 200, /(?:current|switch)\s+(?:current\s+)?limit(?:\s+threshold)?/i, /^I\s?(?:LIM|CL|LIMIT)/i, { sec: ['elec'], not: /delay|sourc|\bV(?:CC|DD)\b|\bLDO\b|gate|low[- ]side|sink|negative|input|fold|short|hiccup|valley|PFM|soft|reverse|pre-?charge|average|burst|threshold\s+voltage/i }),
  tsd: S('Abschalttemperatur', '°C', 90, 250, /thermal\s+shut-?down(?:\s+(?:threshold|temperature))?|over[- ]?temperature\s+(?:shutdown|protection)/i, /^T\s?(?:SD|SHDN)/i, { sec: ['elec', 'abs'], not: /hysteresis|recovery|release/i }),
  // nur für adressierbare LEDs, gelesen in ledSheet.ts
  iled: S('Strom je Farbkanal', 'A', 1e-3, 0.1, /^(?!)/)
}

export interface DsValue extends Fund {
  q: Quantity
  /** in der Grundeinheit (V, A, Ω, C, F, s, W, Hz, °C, K/W) */
  min?: number; typ?: number; max?: number
  unit: Unit
  /** so steht die Größe im Datenblatt */
  name: string
  /** Messbedingung, wie sie dasteht */
  cond?: string
  /** ausgelesene Bedingungen in Grundeinheiten: vgs, id, if, tj, ta, tc, vin, vds */
  at?: Record<string, number>
  sec: Sec
  /** Spalte einer Ausführung, aus der der Wert stammt */
  variant?: string
}
export interface ReadFor { mpn: string; maker?: string; pkg?: string; level?: string; /** Titel des PDFs */ title?: string }

// ---------------------------------------------------------------- Kopfzeilen

type ColKind = 'min' | 'typ' | 'max' | 'value' | 'variant'
interface Col { kind: ColKind; x: number; /** Namen über der Spalte: Typen („ES1D“) oder Gehäuse („DDA (HSOIC)“) */ names?: string[]; group?: number }
interface Head { cols: Col[]; paramX: number; symX?: number; condX?: number; unitX?: number; /** erste und letzte Zeile des Kopfes */ from: number; to: number }
const HW: Record<string, string> = { MIN: 'min', MINIMUM: 'min', TYP: 'typ', TYPICAL: 'typ', NOM: 'typ', MAX: 'max', MAXIMUM: 'max', VALUE: 'value', VALUES: 'value', RATING: 'value', RATINGS: 'value', LIMIT: 'value', LIMITS: 'value', UNIT: 'unit', UNITS: 'unit', SYMBOL: 'sym', SYMBOLS: 'sym', SYM: 'sym', CONDITIONS: 'cond', CONDITION: 'cond', TEST: 'cond', NOTE: 'cond', NOTES: 'cond', PARAMETER: 'param', PARAMETERS: 'param', CHARACTERISTIC: 'param', CHARACTERISTICS: 'param', METRIC: 'param', THERMAL: 'param', DESCRIPTION: 'param', ITEM: 'param' }
const mid = (t: Tok) => (t.x + t.x2) / 2
const word = (s: string) => HW[s.replace(/[.:,()\/]/g, '').replace(/\d$/, '').toUpperCase()]

/** Kopf einer Tabelle: eine Zeile mit den üblichen Wörtern, dazu direkt anliegende Zeilen, die nur aus solchen bestehen („Values“ über „Min. Typ. Max.“) */
function headAt(L: Line[], i: number): Head | undefined {
  const hits = (l: Line) => l.toks.filter(t => word(t.s)).length
  const own = hits(L[i]); if (own < 2 || L[i].toks.length > 22) return undefined
  const kinds = new Set(L[i].toks.map(t => word(t.s)).filter(Boolean)), vars = L[i].toks.filter(t => partlike(t.s))
  if (own < L[i].toks.length * 0.45 && !(vars.length && kinds.has('unit') && (kinds.has('param') || kinds.has('sym')))) return undefined
  // „Absolute Maximum Ratings“ ist eine Überschrift, kein Tabellenkopf mit „Max“ und „Rating“
  if (!kinds.has('unit') && secOf(L[i])) return undefined
  let from = i, to = i
  const joins = (a: Line, b: Line) => Math.abs(a.y - b.y) <= Math.max(a.h, b.h) * 1.7, pure = (l: Line) => l.toks.length <= 14 && !secOf(l) && hits(l) >= Math.max(1, l.toks.length * 0.6)
  while (from > 0 && from > i - 2 && joins(L[from - 1], L[from]) && pure(L[from - 1])) from--
  while (to < L.length - 1 && to < i + 2 && joins(L[to], L[to + 1]) && pure(L[to + 1])) to++
  const toks = L.slice(from, to + 1).flatMap(l => l.toks), at = (k: string) => toks.filter(t => word(t.s) === k)
  // „Rating | Symbol | Value | Unit“: Hier ist „Rating“ die Spalte mit den Namen
  const both = at('value'), named = !at('param').length && both.length > 1 && /^ratings?$/i.test(both[0].s) && both[0].x < both[1].x ? both[0] : undefined
  let cols: Col[] = toks.flatMap((t): Col[] => { const k = word(t.s); return k === 'min' || k === 'typ' || k === 'max' ? [{ kind: k, x: mid(t) }] : [] })
  if (!cols.length) {
    const u = at('unit')[0], left = Math.max(0, ...['param', 'sym', 'cond'].flatMap(k => at(k)).concat(named ?? []).filter(t => !u || t.x < u.x).map(t => t.x2))
    if (both.length) cols = both.filter(t => t !== named).map(t => ({ kind: 'value' as const, x: mid(t) }))
    // Spalten je Typ oder Gehäuse: was zwischen Namen und Einheit steht, auch in den ein, zwei Zeilen darüber und darunter
    else if (u) {
      const inside = (k: number) => !!L[k] && L[k].toks.every(t => mid(t) > left && mid(t) < u.x + 20) && !L[k].toks.some(t => numTok(t.s) && !/pins?/i.test(L[k].text))
      const lines = [L.slice(from, to + 1)].flat()
      if (inside(from - 1) && joins(L[from - 1], L[from])) { lines.push(L[from - 1]); if (inside(from - 2) && joins(L[from - 2], L[from - 1])) lines.push(L[from - 2]) }
      for (const k of [to + 1, to + 2]) if (inside(k) && L[to].y - L[k].y <= L[to].h * 3.6) lines.push(L[k]); else break
      const names: Col[] = []
      for (const l of lines) {
        let prev: Tok | undefined, seg: Col | undefined
        for (const t of l.toks) {
          const x = mid(t); if (x <= left + 4 || x >= u.x - 4 || word(t.s) || numTok(t.s) || /^\d*pins?$/i.test(t.s)) { prev = undefined; continue }
          const name = t.s.replace(/[,;:()]/g, ''); if (!name) continue
          if (seg && prev && t.x - prev.x2 < l.h * 0.8 && !/,$/.test(prev.s)) { seg.names!.push(name); seg.x = (seg.x + x) / 2 } else names.push(seg = { kind: 'variant', x, names: [name] })
          prev = t
        }
      }
      for (const n of names.sort((a, b) => a.x - b.x)) { const c = cols.find(c => Math.abs(c.x - n.x) < 16); if (c) c.names!.push(...n.names!); else cols.push(n) }
      if (cols.some(c => c.names!.length > 6)) return undefined
    }
  }
  if (!cols.length) return undefined
  cols.sort((a, b) => a.x - b.x)
  // „TYP“ und „TYPE“, zwei Tabellen nebeneinander: Die Einheit steht rechts der Werte, der Name links
  const unit = at('unit'), units = unit.filter(t => mid(t) > cols[0].x), last = cols[cols.length - 1].x
  if (unit.length > 1 && Math.abs(mid(unit[0]) - mid(unit[unit.length - 1])) > 30) return undefined
  const param = named ? [named] : at('param'), sym = at('sym').filter(t => mid(t) < last), cond = at('cond')
  const condL = cond.filter(t => mid(t) < cols[0].x)
  let group = 0; cols.forEach((c, n) => { if (n && (c.kind === cols[n - 1].kind || (c.kind === 'min' && cols[n - 1].kind !== 'min'))) group++; c.group = group })
  return { cols, paramX: param.length ? mid(param[0]) : 0, ...(sym.length ? { symX: mid(sym[0]) } : {}), ...(condL.length ? { condX: condL.reduce((a, t) => a + mid(t), 0) / condL.length } : {}), ...(units.length ? { unitX: mid(units[0]) } : {}), from, to }
}

// ---------------------------------------------------------------- Abschnitte

const SECTION: [Sec, RegExp][] = [
  ['abs', /absolute\s+max\w*(?:\s+(?:ratings?|values?))?|maximum\s+ratings?|limiting\s+values|absolute\s+ratings?/i], ['rec', /(?:recommended\s+)?(?:dc\s+)?operating\s+(?:conditions?|ratings?|ranges?)\b/i],
  ['thermal', /thermal\s+(?:information|characteristics?|resistance|data|metric|properties)/i], ['elec', /^(?:mosfet\s+)?specifications\b|electrical\s+(?:characteristics?|specifications?|parameters?|properties)|electro-?optical|static\s+(?:characteristics|parameters)|dynamic\s+characteristics|(?:dc|ac|switching)\s+(?:electrical\s+)?characteristics/i]
]
/** Vor dem Stichwort einer Überschrift stehen höchstens ihre Nummer („6.3“, „Table 5-1.“, „[ 2 ]“) und bis zu drei großgeschriebene Wörter („General“, „TIP31C“) */
const LEAD = /^[*†]?\s*(?:(?:TABLE|Table|SECTION|Section)\s*)?[[(]?\s*(?:[A-Z]?[\d.\-–]*\d)?\s*[\])]?[.:]?\s*(?:[A-Z][\w/+-]*\s*){0,3}$/, PROSE = /\b(?:over|under|within|at|see|the|for|in|to|of|on|and|added|updated|changed)\b/i
/**
 * Ein neuer Abschnitt beginnt nur mit einer Überschrift. Sätze nennen dieselben Wörter: „over the recommended operating junction temperature range“ steht unter
 * „Absolute Maximum Ratings“, und was darunter folgt, sind Grenzwerte. Für Wärmeangaben reicht das Stichwort, dort heißen auch die Zeilen selbst so
 */
function heading(text: string, m: RegExpMatchArray): boolean {
  const before = text.slice(0, m.index).trim(), after = text.slice(m.index! + m[0].length).trim()
  if (!/^[^a-z]*[A-Z]/.test(text) || !LEAD.test(before) || PROSE.test(before)) return false
  // Dahinter: nichts, eine Klammer, ein Zusatz („for LM339B“, „Marking Diagram“), aber kein Satz und bei Betriebsbedingungen keine Werte („Operating range –40 125 °C“)
  return !after || !/^[.a-z]/.test(after) && !/^[-–−+]?\s*\d.*(?:°|\dV|\bV\b)/.test(after) || /^(?:and|for|at|unless|per|continued)\b/.test(after)
}
const secOf = (l: Line): Sec | undefined => l.toks.length > 22 || /(?:\.\s*){6}/.test(l.text) ? undefined : SECTION.find(([s, re]) => { const m = l.text.match(re); return !!m && m.index! < 25 && !/\b(?:may|can|should|exceed|beyond|see|refer)\b/i.test(l.text) && (s === 'thermal' || heading(l.text, m)) })?.[0]

// ---------------------------------------------------------------- Zeilen

interface Cell { /** hochgestellte Verweise „(1)“ neben der Zeile */ marks?: string; y: number; h: number; param: string; sym: string; cond: string; vals: { x: number; v: number; to?: number; pm?: boolean; col: Col }[]; unit?: string; unitX?: number; stray: number; text: string }
const isSub = (l: Line, body: number) => l.h <= body * 0.82
/** Tiefgestellte Zeichen („V“ mit „GS“ darunter) wieder an ihr Formelzeichen hängen: Sie stehen als eigene, etwas tiefere Zeile im PDF */
function joinSubs(lines: Line[]): Line[] {
  const out = lines.map(l => ({ ...l, toks: l.toks.map(t => ({ ...t })) }))
  for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length && out[i].y - out[j].y <= out[i].h * 0.65; j++) {
    const a = out[i], b = out[j]; if (a.y - b.y < 0.5) continue
    b.toks = b.toks.filter(t => {
      if (!/^\(?[A-Za-z][\w(),.]*(?:[=<>≤≥].*)?$/.test(t.s)) return true
      const m = a.toks.find(m => Math.abs(t.x - m.x2) <= a.h * 0.22 && /^[-–‑+(]?[A-Za-zθΘ]{1,2}$/.test(m.s)); if (!m) return true
      m.s += t.s; m.x2 = t.x2; return false
    })
  }
  return out.filter(l => l.toks.length).map(l => ({ ...l, text: l.toks.map(t => t.s).join(' '), x0: l.toks[0].x }))
}
const SYMTOK = /^[-–]?(?:[A-Za-zθψRQ]{1,3}[A-Za-z0-9()\/,.\-+θψ]{0,12}|[VITPRCQhft])$/

/** Eine Zeile unter dem Kopf in Name, Formelzeichen, Bedingung, Zahlen und Einheit zerlegen */
function cellOf(l: Line, hd: Head, sf: boolean): Cell {
  const gap = l.h * 0.95, first = hd.cols[0].x, last = hd.cols[hd.cols.length - 1].x
  const pitch = hd.cols.length > 1 ? Math.min(...hd.cols.slice(1).map((c, i) => c.x - hd.cols[i].x)) : 60, tol = Math.max(12, Math.min(30, pitch * 0.48))
  const c: Cell = { y: l.y, h: l.h, param: '', sym: '', cond: '', vals: [], stray: 0, text: l.text }
  const segs: Tok[][] = []
  l.toks.forEach((t, i) => {
    const p = segs[segs.length - 1]?.at(-1), n = l.toks[i + 1]
    // Vor „IF=5,7 A“ oder „TA = 25 °C“ beginnt die Bedingung, auch wenn der Name bis dicht heranreicht
    const cond = /^[A-Za-z][\w()\/]{0,8}[=≤≥<>]/.test(t.s) || (/^[=≤≥<>]/.test(n?.s ?? '') && /^[A-Za-z][\w()\/]{0,8}$/.test(t.s))
    if (p && t.x - p.x2 <= gap && !(cond && !segs[segs.length - 1].some(x => /[=≤≥<>]/.test(x.s)))) segs[segs.length - 1].push(t); else segs.push([t])
  })
  const condFrom = hd.condX !== undefined ? ((hd.symX !== undefined && hd.symX < hd.condX ? hd.symX : hd.paramX) + hd.condX) / 2 : Infinity
  for (const s of segs) {
    // Zahlen und Einheiten in den Spalten
    let k = 0, neg = false
    const rest: Tok[] = []
    while (k < s.length) {
      const t = s[k], x = mid(t), n0 = numTok(t.s), n = n0 && neg ? { ...n0, v: -n0.v } : n0, col = hd.cols.reduce((b, q) => Math.abs(q.x - x) < Math.abs(b.x - x) ? q : b)
      if (n && x > first - tol && x < last + tol && (Math.abs(col.x - x) <= tol || hd.cols[0].kind === 'variant') && !(rest.length && /[=<>≤≥@]$/.test(rest[rest.length - 1].s))) {
        neg = false
        const next = s[k + 1], nn = s[k + 2] && numTok(s[k + 2].s)
        // „-55 to +150“ über mehrere Spalten
        if (next && /^(?:to|~|…|\.\.\.|-|–)$/i.test(next.s) && nn && !n.unit) { c.vals.push({ x: (t.x + s[k + 2].x2) / 2, v: n.v, to: nn.v, col }); if (nn.unit) c.unit = nn.unit; k += 3; continue }
        c.vals.push({ x, v: n.v, ...(n.to !== undefined ? { to: n.to } : {}), ...(n.pm ? { pm: true } : {}), col }); if (n.unit) c.unit = n.unit
        k++; continue
      }
      const u = unitTok(t.s, sf)
      if (u && (hd.unitX !== undefined ? Math.abs(x - hd.unitX) < 22 : c.vals.length > 0 && x > last - tol)) { if (c.unit && c.unit !== u) c.stray++; c.unit = u; c.unitX = x; k++; continue }
      // „- 60“ mit abgesetztem Minus; ein Strich allein in seiner Spalte heißt „keine Angabe“
      const nx = s[k + 1] && numTok(s[k + 1].s)
      if (isDash(t.s) && x > first - tol && nx && s[k + 1].x - t.x2 < l.h * 0.6 && nx.v > 0 && nx.to === undefined) { neg = true; k++; continue }
      if (isDash(t.s) && x > first - tol) { k++; continue }
      rest.push(t); k++
    }
    if (!rest.length) continue
    const text = rest.map(t => t.s).join(' '), x0 = rest[0].x, cx = (rest[0].x + rest[rest.length - 1].x2) / 2
    // Zahlen zwischen Name und Spalten gehören zu Spalten, die der Kopf nicht nennt
    if (rest.every(t => numTok(t.s) && !numTok(t.s)!.unit) && x0 > hd.paramX) { c.stray++; continue }
    // „-55 to 150“, bei dem die Zahlen je an einem anderen Stück hängen
    if (/^(?:to|~)$/i.test(text) && c.vals.length) { c.stray++; continue }
    if (hd.symX !== undefined && Math.abs(cx - hd.symX) < 40 && rest.length <= 3 && rest.every(t => SYMTOK.test(t.s)) && !(hd.paramX && Math.abs(cx - hd.paramX) < Math.abs(cx - hd.symX))) { c.sym += (c.sym ? ' ' : '') + text; continue }
    // „Output Capacitance (VCB = 5 V, f = 1 MHz)“ in einer Zelle: Name und Bedingung
    const inline = !c.param && x0 < first && text.match(/^([A-Za-z][^=(@]{6,}?)\s*(\([^=]*=.*)$/)
    if (inline) { c.param = inline[1]; c.cond += (c.cond ? ' ' : '') + inline[2]; continue }
    if (/[=≤≥<>@]/.test(text) || x0 >= condFrom || (hd.condX !== undefined && Math.abs(cx - hd.condX) < Math.abs(cx - hd.paramX) && x0 > hd.paramX)) { c.cond += (c.cond ? ' ' : '') + text; continue }
    if (cx > first - tol) { c.stray++; continue }
    // rechts vom Namen, aber ohne Spalte: Bedingung in Worten („Steady State“)
    if (c.param && !c.sym && hd.condX === undefined && c.param.length <= 12 && SYMTOK.test(c.param) && /[a-z]{4}/i.test(text)) { c.sym = c.param; c.param = text; continue }
    if (c.param) c.cond += (c.cond ? ' ' : '') + text; else c.param = text
  }
  return c
}
/** Bedingungen, unter denen der Baustein aus ist */
const OFF = /shut-?\s?down|stand-?by|disabled?|sleep|\b(?:EN|ENABLE|ON\/OFF|SHDN|CE)\w*\s*(?:=|≤|<)\s*(?:0\b|GND|low|L\b|0?\.\d)|\bOFF\b|power[- ]good|\bPG\b/i
/** Die Zeile meint einen anderen Anschluss als die Versorgung („EN“, „RT to PGND“, „DIN“) */
function otherPin(text: string): boolean {
  const pins = text.replace(/\([^)]*note[^)]*\)/gi, '').split(/[\s,;()]+/).filter(t => /^[A-Z][A-Z0-9_/+-]{1,9}$/.test(t))
  return pins.some(t => !/^(?:[PAV]?V(?:IN|CC|DD|SS|S|BAT|M|I|SUP|BUS|EE|P)\d?|[PADS]?GND|COM|IN|VCCA|VCCB|BAT|TJ|TA|TC|DC|AC|MIN|MAX|TYP|IC|LDO|V\+|VS\+|RMS|IOUT|VOUT|VO|IO|IL|ILOAD|FULL|LOAD|NOTE|OR|AND|TO|FOR|SUPPLY|INPUT|VOLTAGE|OPERATING|RANGE|MAXIMUM|[A-Z]*\d{3,}[A-Z0-9]*)$/.test(t))
}
/** In manchen PDFs stehen µ und Ω in einer Symbolschrift und kommen als m und W an */
function unitTok(s: string, sf: boolean): string | undefined {
  const t = s.replace(/^\(|\)$/g, '')
  if (/^(?:°|º|℃|˚)?C\/W$|^K\/W$/i.test(t)) return 'K/W'
  if (/^n?C$/.test(t) && t === 'nC') return 'nC'
  if (/^[pnµμ]C$/.test(t)) return normUnit(t)
  if (/^(?:°|º|˚|o)C$/.test(t)) return '°C'
  if (sf && /^[mkM]?W$/.test(t)) return t + '!'
  if (sf && /^m[AsFVH]$/.test(t)) return t + '!'
  return isUnit(t) ? normUnit(t) : undefined
}
const CHARGE: Record<string, number> = { C: 1, µC: 1e-6, nC: 1e-9, pC: 1e-12 }
/** Wert in der Grundeinheit der Größe; undefined, wenn die Einheit nicht passt oder nicht sicher ist */
function base(v: number, unit: string | undefined, want: Unit): number | undefined {
  if (want === '') return unit === undefined || unit === '' ? v : undefined
  if (!unit) return undefined
  if (unit.endsWith('!')) {
    // W statt Ω ist bei einem Widerstand eindeutig; m statt µ bei einem Strom nicht
    const u = unit.slice(0, -1)
    return want === 'Ω' && u.endsWith('W') ? toBase(v, u.slice(0, -1) + 'Ω')?.v : want === 'W' ? toBase(v, u)?.v : u === 'mV' && want === 'V' ? v * 1e-3 : undefined
  }
  if (want === 'C') return unit in CHARGE ? v * CHARGE[unit] : undefined
  if (want === 'K/W') return unit === 'K/W' || unit === '°C/W' ? v : undefined
  const b = toBase(v, unit)
  return b?.base === want ? b.v : undefined
}

const COND: [string, RegExp, string][] = [
  ['vgs', /V?\s?GS\s*=\s*([-–+]?\d+(?:\.\d+)?)\s*(m?V)/i, 'V'], ['vds', /V?\s?DS\s*=\s*([-–+]?\d+(?:\.\d+)?)\s*(m?V)/i, 'V'], ['id', /I?\s?D\s*=\s*([-–+]?\d+(?:\.\d+)?)\s*([mµu]?A)/i, 'A'], ['if', /I\s?(?:F|FM|O)\s*=\s*([-–+]?\d+(?:\.\d+)?)\s*([mµu]?A)/i, 'A'],
  ['ic', /I\s?C\s*=\s*([-–+]?\d+(?:\.\d+)?)\s*([mµu]?A)/i, 'A'], ['iout', /I\s?(?:OUT|O|LOAD|L)\s*=\s*([-–+]?\d+(?:\.\d+)?)\s*([mµu]?A)/i, 'A'], ['vr', /V\s?(?:R|RRM|DC)\s*=\s*([-–+]?\d+(?:\.\d+)?)\s*(m?V)/i, 'V'], ['vin', /V\s?(?:IN|CC|DD|S|I)\s*=\s*([-–+]?\d+(?:\.\d+)?)\s*(m?V)/i, 'V'],
  ['tj', /T\s?J\s*=\s*([-–+]?\d+)\s*[°º˚]?\s?C/i, '°C'], ['ta', /T\s?(?:A|amb)\s*=\s*([-–+]?\d+)\s*[°º˚]?\s?C/i, '°C'], ['tc', /T\s?(?:C|case|mb)\s*=\s*([-–+]?\d+)\s*[°º˚]?\s?C/i, '°C']
]
export function condOf(raw: string, sf = false): Record<string, number> | undefined {
  // „VGS = - 10 V“: abgesetztes Minus anlegen
  const text = raw.replace(/=\s*[-–−‒]\s*(?=\d)/g, '=-')
  const out: Record<string, number> = {}
  for (const [k, re, want] of COND) {
    const m = text.match(re); if (!m) continue
    // „ID=250mA“ mit Symbolschrift meint µA: weglassen
    if (sf && /^m/.test(m[2] ?? '')) continue
    const v = Number(m[1].replace(/[–]/, '-')), b = m[2] ? toBase(v, m[2])?.v : want === '°C' ? v : undefined
    if (b !== undefined && Number.isFinite(b)) out[k] = +b.toPrecision(9)
  }
  return Object.keys(out).length ? out : undefined
}

// ---------------------------------------------------------------- Tabellen lesen

interface Group { cells: Cell[]; label: Cell[]; top: number; bot: number; name: string; sym: string; bound: Cell[] }
/** Zeilen einer Tabelle zu Größen bündeln: Der Name steht neben seinen Werten oder in der Mitte einer verbundenen Zelle */
function groupsOf(cells: Cell[]): Group[] {
  const out: Group[] = []
  for (const c of cells) {
    if (!c.param && !c.sym) continue
    const g = out[out.length - 1], prev = g?.label[g.label.length - 1]
    // dieselbe Zelle: enger Zeilenabstand, und nicht beide Zeilen tragen eigene Werte; ein Formelzeichen knapp neben seinem Namen gehört dazu
    const near = prev && prev.y - c.y <= Math.max(prev.h, c.h) * (!c.param || !prev.param ? 0.95 : 1.28)
    if (g && near && !(g.label.some(x => x.vals.length) && c.vals.length && c.param)) { g.label.push(c); g.bot = Math.min(g.bot, c.y) } else out.push({ cells: [], label: [c], top: c.y, bot: c.y, name: '', sym: '', bound: [] })
  }
  for (const g of out) { g.name = g.label.map(c => c.param).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim(); g.sym = g.label.map(c => c.sym).filter(Boolean).join(' ').trim(); g.bound = g.label.filter(c => c.vals.length) }
  // „Thermal resistance junction to ambient,“ und darunter „SO8“: Der Name geht weiter
  out.forEach((g, i) => { const n = out[i + 1]; if (n && /[,–-]$/.test(g.name) && !n.bound.length && n.name) g.name += ' ' + n.name })
  const free: Cell[] = []
  for (const c of cells) {
    if (!c.vals.length || c.param || c.sym) continue
    const g = out.find(g => c.y <= g.top + c.h * 0.35 && c.y >= g.bot - c.h * 0.35)
    if (g && !(g.bound.length && g.label.length === 1)) g.bound.push(c); else free.push(c)
  }
  // Steht jeder Name in der ersten Zeile seiner Zelle? Bewiesen ist das nur, wenn sich die Zeilen ohne Namen nicht auch gleichmäßig über und unter
  // die Namen verteilen ließen (Name in der Mitte einer verbundenen Zelle). Dann gehören sie zum Namen darüber. Zwischenüberschriften trennen
  const parts: Group[][] = [[]]
  for (const g of out) if (!g.bound.length && /characteristics|^(?:static|dynamic|switching)\b/i.test(g.name)) parts.push([g]); else parts[parts.length - 1].push(g)
  parts.forEach((all, n) => {
    const head = n > 0 ? all[0] : undefined, l = head ? all.slice(1) : all, floor = parts[n + 1]?.[0]?.top ?? -Infinity
    if (!l.length || l.some(g => g.label.length !== 1 || g.bound.length > 1)) return
    const mine = free.filter(c => c.y > floor && (!head || c.y < head.bot)); if (!mine.length) return
    const gaps = [mine.filter(c => c.y > l[0].top).length, ...l.map((g, i) => mine.filter(c => c.y < g.top && (i + 1 >= l.length || c.y > l[i + 1].top)).length)]
    let k = gaps[0], centred = k > 0 || !!l[0].bound.length
    for (let i = 1; i < gaps.length && centred; i++) { k = gaps[i] - k; if (k < 0 || (i < l.length ? k === 0 && !l[i].bound.length : k !== 0)) centred = false }
    // Zeilen zwischen einem Namen mit eigenen Werten und einem ohne könnten zu beiden gehören
    if (gaps[0] || centred || l.some((g, i) => (!g.bound.length && !gaps[i + 1]) || (gaps[i + 1] > 0 && !!g.bound.length && !!l[i + 1] && !l[i + 1].bound.length))) return
    // Gegenprobe an Einheit und Bedingung: Eine Folgezeile nennt dieselben Größen wie die erste, und nicht dieselben wie der nächste Name.
    // Widerspricht eine einzige Zeile, steht der Aufbau der Tabelle nicht fest
    const vars = (c: Cell) => [...new Set([...c.cond.matchAll(/\b([A-Za-z]{1,4})\s*(?=[=≤≥])/g)].map(m => m[1].toUpperCase()))].sort().join()
    const to = mine.map(c => ({ c, i: l.filter(g => g.top > c.y).length - 1 }))
    if (to.some(({ c, i }) => { const a = l[i]?.bound[0], b = l[i + 1]?.bound[0]; return !c.cond || (a ? (!!c.unit && !!a.unit && c.unit !== a.unit) || vars(c) !== vars(a) || (!!b && vars(b) === vars(a) && (!a.unit || !b.unit || a.unit === b.unit)) : false) })) return
    for (const { c, i } of to) { l[i].bound.push(c); free.splice(free.indexOf(c), 1) }
  })
  // Werte über und unter einem Namen, der selbst keine Zahl trägt
  const near = new Map<Group, Cell[]>()
  for (const c of free) {
    const open = out.filter(g => !g.bound.length), dist = (g: Group) => c.y > g.top ? c.y - g.top : g.bot - c.y
    const s = open.map(g => ({ g, d: dist(g) })).sort((a, b) => a.d - b.d)
    // Zwischen Wert und Name darf kein anderer Name stehen
    const g = s.find(({ g }) => !out.some(o => o !== g && ((o.bot < c.y && o.top > g.top && c.y > g.top && o.bot > g.top) || (o.top > c.y && o.bot < g.bot && c.y < g.bot && o.top < g.bot))))
    if (!g || g.d > c.h * 6 || (s[1] && s[1].g !== g.g && s[1].d < g.d * 1.25)) continue
    near.set(g.g, [...(near.get(g.g) ?? []), c])
  }
  for (const [g, all] of near) {
    // Eine Randzeile, die zum Nachbarn gehört, erkennt man an dessen Mitte: Auf seiner anderen Seite steht im selben Abstand auch eine Zeile
    const theirs = (c: Cell) => out.some(o => o !== g && o.bound.length && Math.abs(o.top - c.y) < Math.abs(g.top - c.y) && (o.top - c.y) * (c.y - g.top) > 0 && free.some(f => Math.abs(f.y - (2 * o.top - c.y)) < 1.5))
    const trimmed = all.filter(c => !theirs(c)), l = trimmed.length ? trimmed : all
    const centre = (g.top + g.bot) / 2, h = l[0].h, off = (c: Cell[]) => Math.abs(c.reduce((a, x) => a + x.y, 0) / c.length - centre)
    if (l.length === 1) { if (off(l) <= h * 0.75) g.bound.push(...l); continue }
    // Eine verbundene Zelle steht genau in der Mitte ihrer Zeilen. Ragt oben oder unten eine Zeile des Nachbarn herein, bleibt die eine Teilmenge, die passt
    if (off(l) <= h * 0.35) { g.bound.push(...l); continue }
    const sub = [l.slice(1), l.slice(0, -1)].filter(x => x.length > 1 && off(x) <= h * 0.2)
    if (sub.length === 1) g.bound.push(...sub[0])
  }
  for (const g of out) g.cells = cells.filter(c => c.y <= Math.max(g.top, ...g.bound.map(b => b.y)) + 0.5 && c.y >= Math.min(g.bot, ...g.bound.map(b => b.y)) - 0.5)
  return out
}

const ONE_CASE = new RegExp(CASES.source)
/** Spalte dieser Ausführung oder dieses Gehäuses; null = nicht zu entscheiden */
function pickVariant(cols: Col[], p: ReadFor, f: Family): Col | null {
  if (cols.length === 1 && !cols[0].names?.some(partlike)) return cols[0]
  const key = dskey(p.mpn), stem = dskey(stemOf(p.mpn)), score = new Map<Col, number>()
  // Stehen Gehäuse über den Spalten, ist ein Typname dort nur die Überschrift aller Spalten
  const cases = cols.filter(c => c.names?.some(n => ONE_CASE.test(n) || (/^[A-Z]{1,4}$/.test(n) && f.codes.has(n)))).length >= 2
  if (!cases) for (const c of cols) for (const n of c.names ?? []) {
    const k = dskey(n); if (!k) continue
    if (partlike(n)) { if (key === k || (key.startsWith(k) && k.length >= Math.min(5, stem.length))) score.set(c, Math.max(score.get(c) ?? 0, 100 + k.length)) }
  }
  if (!score.size) {
    if (!cases && cols.some(c => c.names?.some(n => partlike(n) && dskey(n).startsWith(stem.slice(0, 4))))) return null
    // Gehäusekürzel am Ende der Bestellnummer: TPS54360BDDAR → DDA, LM358DR → D
    const rest = key.slice(stem.length).replace(/(?:Q1)?$/, '').replace(/(?:RG4|G4|E4|TR|R|T)$/, '')
    for (const c of cols) for (const n of c.names ?? []) if (/^[A-Z]{1,4}\d?$/.test(n) && rest && rest.endsWith(n)) score.set(c, Math.max(score.get(c) ?? 0, n.length))
    const pk = p.pkg?.toUpperCase().match(/(?:[A-Z]{1,3})?SOIC|TSSOP|VSSOP|MSOP|SOP|PDIP|DIP|SOT-?\d+|SC-?70|WSON|VSON|WQFN|VQFN|QFN|LQFP|TO-?\d+|DFN/)?.[0].replace('-', '')
    if (!score.size && pk) for (const c of cols) if (c.names?.some(n => n.toUpperCase().replace(/-/g, '').startsWith(pk))) score.set(c, 1)
  }
  const best = Math.max(0, ...score.values()), top = [...score].filter(([, v]) => v === best)
  return top.length === 1 ? top[0][0] : null
}

/** Größe, die im Blatt steht, aber nicht sicher zu unserem Teil gehört */
export interface DsGap { q: Quantity; page: number; why: string }
/** Funktionsblöcke: „BUCK REGULATOR“ in einem Gatetreiber beschreibt nicht das Bauteil, sondern einen Zusatz, den nicht jede Ausführung hat */
const BLOCKS = [/regulator|converter|buck|boost|step-?(?:down|up)|switcher|LDO|SMPS|switching\s+controller/i, /charger|charging/i, /(?<!error\s)(?:amplifier|op-?amp|opamp)/i, /comparator/i, /charge\s+pump/i]
const PART_LEVEL = new Set<Quantity>(['vref', 'fsw', 'ilim', 'rds_on', 'iq', 'iout', 'vdo', 'hfe', 'vin', 'vin_abs', 'tsd'])
/** Ohne den Messstrom sagen diese Größen nichts */
const NEEDS_POINT = new Set<Quantity>(['hfe', 'vce_sat', 'vf', 'vsd', 'vdo'])

export const readValues = (pages: Page[], p: ReadFor): DsValue[] => readAll(pages, p).values
export function readAll(pages: Page[], p: ReadFor): { values: DsValue[]; gaps: DsGap[] } {
  const fam = familyOf(p.mpn, p.pkg, pages, p.title), gaps: DsGap[] = []
  const about = (p.title ?? '').length > 15 ? p.title! : (pages[0]?.lines ?? []).slice(0, 6).map(l => l.text).join(' ')
  const text1 = pages.slice(0, 40).map(pg => pg.lines.map(l => l.text).join('\n')).join('\n')
  const sf = !/[Ωµμ]/.test(text1) || /R[qQ]J[AC]/.test(text1)
  // Fehlt das µ im ganzen Blatt, obwohl Milli- und Nanowerte dastehen, ist es beim Schreiben des PDF verloren gegangen: „ID = 250 A“ meint dann 250 µA
  const noMicro = !/[µμ]/.test(text1) && /\bnA|\bmA/.test(text1) && /onsemi|on semiconductor|fairchild|semiconductor components industries|=\s*[-–−]?250\s*A\b/i.test(text1)
  const out: DsValue[] = []
  /** Wie fest ist eine Zeile unsere? „weak“ nur durch Ausschluss („Non-V devices“) */
  const sure = new Map<DsValue, 'mine' | 'weak' | ''>(), w0of = (m: Map<Cell, Whose>) => { const l = [...m.values()].map(w => w.s); return l.includes('mine') ? 'mine' : l.includes('weak') ? 'weak' : '' }
  let sec: Sec = 'other', secPage = 0, title = ''
  // Kopf- und Fußzeilen („MC7800, MC7800A, NCV7800“ auf jeder Seite) sind keine Tabellentitel
  const often = new Map<string, number>(); for (const pg of pages) for (const t of new Set(pg.lines.map(l => l.text))) often.set(t, (often.get(t) ?? 0) + 1)
  const running = (l: Line) => (often.get(l.text) ?? 0) >= Math.max(3, pages.length * 0.3) && !/characteristics|ratings|conditions/i.test(l.text)
  for (const pg of pages) {
    const heights = pg.lines.map(l => l.h).sort((a, b) => a - b), body = heights[Math.floor(heights.length / 2)] ?? 8
    const joined = joinSubs(pg.lines), L = joined.filter(l => !isSub(l, body)), marks = marksOf(joined.filter(l => isSub(l, body)), L)
    if (pg.page - secPage > 1) { sec = 'other'; title = '' }
    const notes = notesOf(pg)
    let floor = 0, titleAt = -1
    for (let i = 0; i < L.length; i++) {
      const s = secOf(L[i]); if (s) { sec = s; secPage = pg.page; const near = titleAt >= floor && i - titleAt <= 3; title = near || /continued|cont\W/i.test(L[i].text) ? `${title} ${L[i].text}`.slice(-500) : L[i].text; if (!near) titleAt = i }
      const hd = headAt(L, i); if (!hd) continue
      if (sec !== 'other') secPage = pg.page
      const upper = L.slice(Math.max(floor, titleAt, hd.from - 4), hd.from).filter(l => !running(l)).map(l => l.text).join(' ')
      let end = hd.to + 1
      const cells: Cell[] = []
      let secHere = sec
      const flush = () => { if (cells.length) take(cells.splice(0), hd, secHere, `${title} ${upper}`, pg.page, notes) }
      for (; end < L.length; end++) {
        const l = L[end], h2 = headAt(L, end); if (h2) break
        const prev = L[end - 1]; if (prev.y - l.y > l.h * 7) break
        if (/^(?:notes?\b|\(?1\)?[.)]\s+[A-Z]|copyright|rev\b)/i.test(l.text) && !/\d\s*(?:V|A|W|Ω|K\/W|°C\/W)\s*$/.test(l.text)) break
        const s2 = secOf(l)
        // Andere Art von Abschnitt: Dessen Tabelle hat einen eigenen Kopf, unsere Spalten gelten dort nicht
        if (s2 && s2 !== secHere && l.toks.length <= 12 && !cellOf(l, hd, sf).vals.length) break
        if (s2 && !cellOf(l, hd, sf).vals.length) { flush(); secHere = sec = s2; secPage = pg.page; title = l.text; continue }
        cells.push({ ...cellOf(l, hd, sf), ...(marks.has(l) ? { marks: marks.get(l) } : {}) })
      }
      flush()
      i = end - 1; floor = end
    }
  }
  // Hat das Blatt für uns eine eigene Zeile oder Tabelle, zählt die nur durch Ausschluss passende nicht mehr
  const values = settle(out.filter(v => sure.get(v) !== 'weak' || !out.some(o => o.q === v.q && sure.get(o) === 'mine')))
  const led = ledCurrent(pages, p.mpn); if (led) values.push(led)
  return { values, gaps: gaps.filter((g, i) => !values.some(v => v.q === g.q) && gaps.findIndex(x => x.q === g.q) === i).slice(0, 60) }

  function take(cells: Cell[], hd: Head, at: Sec, title: string, page: number, notes: Note[]): void {
    const above = whose(title, fam, true), foreign = above.s === 'other' ? above.what : ''
    const several = new Set(hd.cols.map(c => c.group)).size > 1 && hd.cols.some(c => c.kind !== 'variant' && c.kind !== 'value')
    const variants = hd.cols[0].kind === 'variant', picked = variants ? pickVariant(hd.cols, p, fam) : null
    const mine = picked && whose((picked.names ?? []).filter(partlike).join(', '), fam).s !== 'other' ? picked : null
    // Steht dort, wo sonst der Name steht, nur eine Ausführung („LM386N-4“, „V devices“), gehört die Zeile zum Namen darüber, darunter oder daneben
    for (const c of cells) if (c.param && c.vals.length && onlyVariant(c.param, fam)) { c.cond = `${c.param}${c.cond ? ' ' + c.cond : ''}`; c.param = '' }
    const groups = groupsOf(cells); let under = '', block = false
    for (const g of groups) {
      if (!g.bound.length && g.name && !/[=<>≤≥]/.test(g.name)) {
        // Zwischenüberschrift: gilt bis zur nächsten
        const h = whose(g.name, fam), b = BLOCKS.filter(b => b.test(g.name))
        if (h.s !== 'none' || b.length || !/[a-z]/.test(g.name) || /characteristics|parameters|supply|section/i.test(g.name)) { under = h.s === 'other' ? h.what : ''; block = b.length > 0 && !b.some(b => b.test(about)) }
      }
      if (!g.bound.length || (!g.name && !g.sym)) continue
      const spec = specFor(g.name, g.sym, at); if (!spec) continue
      const [q, sp] = spec
      const gap = (why: string) => { gaps.push({ q, page, why }) }
      if (foreign || under) { gap(`gilt für „${foreign || under}“`); continue }
      if (block && PART_LEVEL.has(q)) { gap('gehört zu einem Zusatzblock, den nicht jede Ausführung hat'); continue }
      // Ist der Name der Zeile nur ihre Ausführung, steht nicht fest, zu welcher Größe sie gehört
      if (onlyVariant(g.name, fam) || (q === 'rds_on' && /^R\s?DS\s?\(?on\)?$|^$/i.test(g.name) && groups.some(x => x !== g && /resistance/i.test(x.name) && Math.abs(x.top - g.top) < g.label[0].h * 10))) { gap('Name der Zeile nicht sicher'); continue }
      // Steht direkt darunter nur noch eine Bauform oder Ausführung („SO8“), gehört sie zu dieser Zeile
      const next = groups[groups.indexOf(g) + 1], tail = next && !next.bound.length && g.bot - next.top <= g.label[0].h * 1.7 && onlyVariant(next.name, fam) ? next.name : ''
      const label = whose(`${g.label.filter(c => !c.vals.length).map(c => c.param).join(' ')} ${g.sym} ${tail}`, fam)
      if (label.s === 'other') { gap(`gilt für „${label.what}“`); continue }
      const beside = around(g, groups, cells, fam), besideOf = beside.map(c => whose(c.text, fam)), rowOf = new Map(g.bound.map(c => { const w = noted(whose(c.text, fam), c, notes, fam); return [c, w.s === 'none' && label.s === 'mine' ? label : w] }))
      const depends = besideOf.some(x => x.s !== 'none') || [...rowOf.values()].some(x => x.s !== 'none'), strong = [...besideOf, ...rowOf.values()].some(x => x.s === 'mine')
      const units = new Set(g.cells.map(c => c.unit).filter((u): u is string => !!u))
      const rows: DsValue[] = []; let doubt = false
      for (const c of g.bound) {
        // Unterscheidet das Blatt diese Größe nach Ausführung, zählt nur die Zeile, die unsere nennt
        const w0 = rowOf.get(c)!
        if (depends && !(w0.s === 'mine' || (w0.s === 'weak' && !strong))) { gap(w0.what ? `gilt für „${w0.what}“` : `je Ausführung verschieden: „${besideOf.concat([...rowOf.values()]).find(x => x.what)?.what ?? ''}“`); continue }
        if (c.stray) { doubt = true; continue }
        let vals = c.vals, variant: string | undefined
        if (variants) {
          const mean = (hd.cols[0].x + hd.cols[hd.cols.length - 1].x) / 2
          if (vals.length <= 2 && Math.abs(vals.reduce((a, v) => a + v.x, 0) / vals.length - mean) < 12 && (vals.length === 1 || vals[0].to !== undefined)) { /* gilt für alle Spalten */ } else if (mine) { vals = vals.filter(v => v.col === mine); variant = mine.names?.join(' ') } else { doubt = true; continue }
        } else if (several) {
          // mehrere Gruppen Min/Typ/Max für verschiedene Ausführungen: nur, wenn sie alle dasselbe sagen
          const by = new Map<number, string>(); for (const v of vals) by.set(v.col.group!, (by.get(v.col.group!) ?? '') + `${v.col.kind}${v.v}/${v.to ?? ''} `)
          if (new Set(by.values()).size !== 1 || by.size < 2) { doubt = true; continue }
          vals = vals.filter(v => v.col.group === vals[0].col.group)
        }
        if (!vals.length) continue
        const unit = c.unit ?? (units.size === 1 ? [...units][0] : units.size ? undefined : merged(cells, c, hd))
        const w = bounds(vals, sp, at, g.name)
        if (!w) { doubt = true; continue }
        const v: DsValue = { q, unit: sp.unit, name: (g.name || g.sym).slice(0, 120), sec: at, page, quote: quoteOf(g, c), conf: c.unit && (c.param || g.label.length === 1) ? 'hoch' : 'mittel', ...(variant ? { variant } : {}) }
        let bad = false
        for (const k of ['min', 'typ', 'max'] as const) if (w[k] !== undefined) {
          const b = base(w[k]!, unit, sp.unit); if (b === undefined) { bad = true; break }
          const a = sp.unit === '°C' ? b : Math.abs(b)
          // Untergrenze 0 und PNP/P-Kanal mit Minuszeichen sind in Ordnung, eine falsche Größenordnung nicht
          if (!(a <= sp.hi && (a >= sp.lo || k === 'min')) && !(/^tj_/.test(q) && k === 'min')) { bad = true; break }
          v[k] = +b.toPrecision(7)
        }
        if (noMicro && sp.unit === 'A' && at === 'elec' && /^A/.test(unit ?? '')) { doubt = true; continue }
        // „- 55 to 150 °C“ mit abgesetztem Minus: Die Untergrenze einer Sperrschicht liegt nie über 0 °C
        if (/^tj_/.test(q) && v.min !== undefined && v.min > 0) v.min = -v.min
        if (bad || (v.min === undefined && v.typ === undefined && v.max === undefined)) { doubt = true; continue }
        if (v.min !== undefined && v.max !== undefined && Math.abs(v.max) < Math.abs(v.min) && v.max * v.min > 0 && v.max > 0) { doubt = true; continue }
        // „−0,3 V … 4 V“ ist ein Grenzwert, auch wenn die Überschrift davor nicht zu erkennen war: Kein Baustein arbeitet mit negativer Versorgung an diesem Pin
        if (q === 'vin' && v.min !== undefined && v.min < 0) { gap('Grenzwert, nicht der Betriebsbereich'); continue }
        let cond = condText(g, c, cells)
        // Beschriftung aus dem Bild daneben („= 6, 7, or 8“)
        if (/^=\s*\d+,\s*\d/.test(cond)) cond = ''
        // Aufdruck- und Fußnotentext, der neben der Tabelle steht, ist keine Bedingung
        if (/device\s+code|date\s+code|traceab|refer\s+to|assembly\s+loc|work\s+week/i.test(cond)) cond = ''
        // Symbolschrift ohne µ: „ID=250mA“ bei der Schwellspannung wären 250 µA. Lieber keine Angabe als eine falsche
        if (sf && /mA\b/.test(cond)) cond = cond.replace(/,?\s*\bI\s?[A-Z]{1,3}\s*=\s*[-–−]?\s*\d+(?:\.\d+)?\s*mA\b/g, '').replace(/^\(\s*,\s*/, '(').trim()
        // „Total Gate Charge (4.5V)“: Die Gate-Spannung steht im Namen, die Bedingung daneben gilt für die Zeile darüber
        const own = q === 'qg' ? g.name.match(/\(?\bV?G?S?\s*=?\s*[-–−]?(\d+(?:\.\d+)?)\s*V\)?/) : null
        if (own) cond = /GS\s*=/.test(cond) ? cond.replace(/(GS\s*=\s*[-–−]?\s*)\d+(?:\.\d+)?/, `$1${own[1]}`) : `${cond ? cond + ', ' : ''}VGS=${own[1]}V`
        if (noMicro && /=\s*[-–−]?\s*\d+(?:\.\d+)?\s*A(?:dc)?\b/.test(cond)) { if (q === 'hfe' || q === 'vce_sat' || q === 'vf') { doubt = true; continue } cond = cond.replace(/,?\s*\bI\s?[A-Z]{1,3}\s*=\s*[-–−]?\s*\d+(?:\.\d+)?\s*A(?:dc)?\b/g, '').trim() }
        if (/^vin/.test(q) && /V(?:CC|DD|EE|S)?\s?[-–−]\s*$|V(?:CC|DD)\s?[-–−](?:\s|$)/.test(`${g.sym} ${cond}`) ) { doubt = true; continue }
        // Abschaltstrom, Kleinsignalwert, anderer Pin: Das steht oft nur in der Bedingung
        if (sp.not && g.name.length < 8 && sp.not.test(cond)) { doubt = true; continue }
        if (/\bchange\b|variation|∆|Δ/i.test(`${c.text} ${g.sym}`)) { doubt = true; continue }
        if (OFF.test(cond) && (q === 'iq' || q === 'vref')) { doubt = true; continue }
        if ((q === 'vin' || q === 'vin_abs') && otherPin(`${g.name} ${g.sym} ${cond}`)) continue
        // Betriebsstrom beim Schalten („fIN = 20 kHz“) ist kein Ruhestrom
        if (q === 'iq' && /\bf\s?[A-Za-z]{0,3}\s*=\s*[\d.]+\s*[kM]Hz/.test(cond)) { gap('Betriebsstrom beim Schalten, nicht der Ruhestrom'); continue }
        if (q === 'iq' && /^I\s?(?:CC|DD)\s?[2-9A-Z]/.test(g.sym)) continue
        const extra = whose(cond, fam); if (extra.s === 'other') { gap(`gilt für „${extra.what}“`); continue }
        if (NEEDS_POINT.has(q) && !/\bI\s?[A-Z]{0,3}\s*[=@]\s*[-–−]?\s*\.?\d|(?<![A-Za-z0-9.])\d+(?:\.\d+)?\s*[mµu]?A(?:dc|mps?)?\b/i.test(`${cond} ${g.name}`)) { gap('Messbedingung nicht sicher gelesen'); doubt = true; continue }
        // Neben der Zeile stehen weitere Werte derselben Größe, die sich nicht zuordnen ließen: Eine allein ist dann nicht sicher
        if (!cond && !c.param && !c.sym && beside.length) { gap('mehrere Zeilen, die richtige steht nicht fest'); continue }
        if (cond) { v.cond = cond.slice(0, 160); const n = condOf(cond, sf); if (n) v.at = n }
        rows.push(v)
      }
      // Mehrere Zeilen einer Größe ohne unterscheidbare Bedingung: Welche gilt, steht nicht fest
      if (rows.length > 1 && new Set(rows.map(r => r.cond ?? '')).size < rows.length) continue
      if (doubt && rows.length && !rows.every(r => r.cond)) continue
      for (const r of rows) sure.set(r, w0of(rowOf) === 'weak' ? 'weak' : w0of(rowOf) === 'mine' || above.s === 'mine' ? 'mine' : '')
      out.push(...rows)
    }
  }
  function specFor(name: string, sym: string, at: Sec): [Quantity, Spec] | undefined {
    const hits = (Object.entries(QUANTITIES) as [Quantity, Spec][]).filter(([, s]) => (!s.sec || s.sec.includes(at)) && !(s.not?.test(name)) && (s.name.test(name) || (!!sym && !!s.sym?.test(sym.replace(/[\s_]/g, '')) && name.length < 4)))
    if (!hits.length) return undefined
    // Oberseite vor Gehäuse allgemein; sonst muss die Zuordnung eindeutig sein
    if (hits.length > 1) { const top = hits.find(([k]) => k === 'rth_jc_top'); if (top) return top; const bySym = hits.filter(([, s]) => sym && s.sym?.test(sym.replace(/[\s_]/g, ''))); return bySym.length === 1 ? bySym[0] : undefined }
    const [q, s] = hits[0]
    // Ein deutlich anderes Formelzeichen spricht gegen den Namen
    if (sym && s.sym && !s.sym.test(sym.replace(/[\s_]/g, '')) && Object.values(QUANTITIES).some(o => o !== s && o.sym?.test(sym.replace(/[\s_]/g, '')))) return undefined
    return [q, s]
  }
}
interface Note { mark: string; text: string }
/** Fußnoten einer Seite, die eine Ausführung nennen könnten: „(1) These values apply only to the D package.“ */
function notesOf(pg: Page): Note[] {
  const out: Note[] = []; let last: Note | undefined
  for (const l of pg.lines) {
    const m = l.text.match(/^(?:notes?:?\s*)?\(?(\d{1,2})(?:\)|\.|:)\s+(\S.{8,})/i)
    if (m) out.push(last = { mark: m[1], text: m[2] }); else if (last && last.text.length < 600 && l.toks.length > 4) last.text += ' ' + l.text; else last = undefined
  }
  return out
}
/** Hochgestellte Verweise „(1)“ stehen im PDF als eigene kleine Zeile; sie gehören zur Zeile dicht darunter */
function marksOf(small: Line[], L: Line[]): Map<Line, string> {
  const out = new Map<Line, string>()
  for (const s of small) {
    const m = s.text.match(/\(\d{1,2}\)/g); if (!m) continue
    const to = L.filter(l => s.y - l.y > -1 && s.y - l.y < l.h * 0.9).sort((a, b) => b.y - a.y)[0]; if (to) out.set(to, `${out.get(to) ?? ''} ${m.join(' ')}`)
  }
  return out
}
/** Verweist die Zeile auf eine Fußnote, gilt auch, was dort über Ausführungen steht */
function noted(w: Whose, c: Cell, notes: Note[], f: Family): Whose {
  if (w.s === 'other') return w
  for (const m of `${c.text} ${c.marks ?? ''}`.matchAll(/\((?:notes?\s*)?(\d{1,2})\)/gi)) for (const n of notes) if (n.mark === m[1]) { const x = whose(n.text, f); if (x.s === 'other') return x }
  return w
}
/** Zeilen mit Werten direkt über und unter einer Größe, die zu keiner anderen gehören – oder deren „Name“ nur eine Ausführung ist */
function around(g: Group, groups: Group[], cells: Cell[], f: Family): Cell[] {
  const own = new Set([...g.cells, ...g.label, ...g.bound]), at = cells.map((c, i) => own.has(c) ? i : -1).filter(i => i >= 0), out: Cell[] = []
  for (const step of [-1, 1]) {
    for (let i = (step < 0 ? at[0] : at[at.length - 1]) + step, n = 0; i >= 0 && i < cells.length && n < 8; i += step, n++) {
      const c = cells[i], o = groups.find(o => o !== g && (o.label.includes(c) || o.bound.includes(c)))
      if (o && !onlyVariant(o.name, f)) break
      if (!c.vals.length || /\bpins?\b/i.test(c.text)) continue
      // Deutlich näher an einer anderen Größe: Dann gehört die Zeile dorthin
      const far = (x: Group) => Math.max(0, c.y - x.top, x.bot - c.y)
      if (!groups.some(x => x !== g && x.name && !onlyVariant(x.name, f) && far(x) < far(g) * 0.8)) out.push(c)
    }
  }
  return out.concat(g.cells.filter(c => c.vals.length && !g.bound.includes(c)))
}
function quoteOf(g: Group, c: Cell): string {
  const label = g.label.includes(c) ? '' : g.label.map(x => x.text).join(' ') + ' … '
  const t = (label + c.text).replace(/\s+/g, ' ').trim()
  return t.length > 220 ? t.slice(0, 219) + '…' : t
}
function condText(g: Group, c: Cell, cells: Cell[]): string {
  const own = cells.filter(x => x === c || (!x.vals.length && !x.param && !x.sym && x.cond && Math.abs(x.y - c.y) <= c.h * 0.9)).map(x => x.cond).filter(Boolean)
  if (own.length) return own.join(' ')
  const all = g.cells.filter(x => x.cond && !x.vals.length)
  return all.length === 1 && g.bound.length === 1 ? all[0].cond : ''
}
/** Einheit einer Zelle, die über mehrere Zeilen reicht: nur wenn die nächste darüber und darunter dieselbe ist */
function merged(cells: Cell[], c: Cell, hd: Head): string | undefined {
  if (hd.unitX === undefined) return undefined
  const i = cells.indexOf(c), up = cells.slice(0, i).reverse().find(x => x.unit), down = cells.slice(i + 1).find(x => x.unit)
  return up?.unit && up.unit === down?.unit ? up.unit : undefined
}
/** Zahlen den Spalten zuordnen */
function bounds(vals: Cell['vals'], sp: Spec, at: Sec, name: string): { min?: number; typ?: number; max?: number } | null {
  const w: { min?: number; typ?: number; max?: number } = {}
  const set = (k: 'min' | 'typ' | 'max', v: number) => { if (w[k] !== undefined && w[k] !== v) return false; w[k] = v; return true }
  for (const v of vals) {
    if (v.to !== undefined) { if (!set('min', Math.min(v.v, v.to)) || !set('max', Math.max(v.v, v.to))) return null; continue }
    if (v.pm) { if (!sp.limit || /^Versorgung/.test(sp.label)) return null; if (!set('max', Math.abs(v.v))) return null; continue }
    const k = v.col.kind
    if (k === 'min' || k === 'typ' || k === 'max') { if (!set(k, v.v)) return null; continue }
    // eine Spalte „Value“ oder die einer Ausführung: Grenzwert oder das, was der Name sagt
    const what = /\bmax(?:imum)?\b/i.test(name) || sp.limit || at === 'abs' ? 'max' : /\btyp(?:ical)?\b/i.test(name) || at === 'thermal' || sp.unit === 'K/W' ? 'typ' : /\bmin(?:imum)?\b/i.test(name) ? 'min' : null
    if (!what || !set(what, v.v)) return null
  }
  // Grenzwerte stehen in „Max“; steht in „Min“ das Gegenstück (−20 … 20 V, −0,3 … 60 V), zählt der größere Betrag
  if (sp.limit && w.max === undefined && w.min !== undefined && sp.unit !== '°C') { if (w.typ !== undefined) return null; w.max = Math.abs(w.min); delete w.min }
  if (sp.limit && w.max === undefined) return null
  if (sp.limit && w.max !== undefined && sp.unit !== '°C') { w.max = Math.abs(w.max); delete w.min }
  return w
}

/** Dieselbe Angabe zweimal: einmal behalten. Widersprechen sich zwei Stellen bei gleicher Bedingung, gilt keine */
function settle(raw: DsValue[]): DsValue[] {
  // Bei Logik und Verstärkern ist „input voltage“ der Signaleingang; gibt es eine Zeile „supply voltage“, zählt nur sie
  const list = raw.filter(v => !((v.q === 'vin' || v.q === 'vin_abs') && !/supply|V(?:CC|DD)\b/i.test(v.name) && raw.some(o => (o.q === 'vin' || o.q === 'vin_abs') && /supply|V(?:CC|DD)\b/i.test(o.name))))
  const by = new Map<string, DsValue[]>()
  for (const v of list) { const k = `${v.q}|${v.sec === 'abs'}|${JSON.stringify(v.at ?? v.cond ?? '')}`; by.set(k, [...(by.get(k) ?? []), v]) }
  const same = (a: DsValue, b: DsValue) => (['min', 'typ', 'max'] as const).every(k => a[k] === undefined || b[k] === undefined || Math.abs(a[k]! - b[k]!) <= 0.02 * Math.abs(a[k]!) + 1e-15)
  const out: DsValue[] = []
  for (const l of by.values()) { if (l.every(v => same(v, l[0]))) out.push(l.reduce((a, b) => (b.min !== undefined ? 1 : 0) + (b.typ !== undefined ? 1 : 0) + (b.max !== undefined ? 1 : 0) > (a.min !== undefined ? 1 : 0) + (a.typ !== undefined ? 1 : 0) + (a.max !== undefined ? 1 : 0) ? b : a)) }
  return out.sort((a, b) => a.page - b.page).slice(0, 200)
}
