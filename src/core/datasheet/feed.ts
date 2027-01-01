// Gelesene Datenblattwerte in die Bauteildaten der Rechnungen geben. Rangfolge: Eingabe des Nutzers, Datenblatt, eingebaute Teiledaten, Katalog,
// Schätzung. Gemischt wird nur hier, benutzt von parts/resolve.ts und review/derating.ts; ohne gemeldete Blätter kommt genau der eingebaute Eintrag zurück.
// Regeln: Als Grenze zählt nur die Spalte max (bzw. min), nie ein typischer Wert. Eine Messbedingung, die nicht zur Schaltung passt, macht den Wert
// unbrauchbar oder lässt ihn nur in die ungünstige Richtung gelten. Weicht das Blatt stark von den eingebauten Daten oder vom Katalog ab, wird mit dem
// ungünstigeren Wert gerechnet und die Abweichung genannt (clash): Eines von beiden beschreibt vermutlich eine andere Ausführung. Einen strengeren
// vorhandenen Wert lockert das Blatt nur, wenn Größe, Bedingung und Art (Betrieb, Grenzwert, Dauer, Kurzzeit, Kupferfläche) nachweislich dieselben sind.
import { isPin, type Footprint } from '../model'
import { seedOrigin, type PartData } from '../parts/db'
import { factOf, sheetOf, sheetsKnown, sheetsVersion, type SheetFacts } from './facts'
import type { DsValue, Quantity } from './values'

export interface SheetClash { field: keyof PartData; label: string; unit: string; /** Wert im Datenblatt und in den anderen Daten */ sheet: number; other: number; used: 'sheet' | 'other'; from: string; /** geringer Unterschied: Das Blatt nennt den günstigeren Wert, belegt aber nicht, dass er dasselbe meint */ near?: true; /** Betriebsangabe, die nach der Umgebung aussieht: der Grenzwert der Sperrschicht im selben Blatt */ ambient?: number }
type Part = Pick<Footprint, 'ref' | 'value' | 'props' | 'lib'> & Partial<Pick<Footprint, 'pads'>>
/** Ab diesem Verhältnis gilt eine Abweichung als stark. Spannungsklassen liegen dicht beieinander, dort ist schon ein Drittel ein anderer Typ */
const FAR = { V: 1.3, other: 2 }
/** So heißen Versorgungsanschlüsse eines Bausteins */
export const SUPPLY_PIN = /^([AD]?V(CC|DD)[A-Z]?\d{0,2}|VDD_?IO\d?|VCC_?IO|IOVDD|VCC[AB12]|P?VIN\d?|V?IN|V\+|VS\+?|VM|VBAT|VSUP|PVCC\d?|AVCC)$/
const ADDRESSABLE = /WS28[12]\d|SK68\d\d|APA10[2-6]|SK98\d\d|NEOPIXEL/i
export const addressable = (f: Pick<Footprint, 'value' | 'lib'>): boolean => ADDRESSABLE.test(`${f.value} ${f.lib}`)

const prefix = (r: string) => (r.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase(), abs = (x: number | undefined) => x === undefined ? undefined : Math.abs(x)
const cool = (v: DsValue) => { const t = v.at?.tj ?? v.at?.tc ?? v.at?.ta; return t === undefined || Math.abs(t) <= 40 }
const textOf = (v: DsValue) => `${v.cond ?? ''} ${v.quote}`
/** Gate-Spannung der Messbedingung: ausgelesen oder als Text („VGS=10V“, „VGS = 0 to 10 V“) */
const vgsOf = (v: DsValue): number | undefined => {
  if (v.at?.vgs !== undefined) return Math.abs(v.at.vgs) || undefined
  const m = /V\s?\(?GS\)?\s*=\s*[-–−]?\s*(?:0\s*(?:V\s*)?(?:to|\.\.\.?|…|-|–)\s*)?[-–−]?\s*(\d+(?:\.\d+)?)\s*V/i.exec(v.cond ?? ''); return m && +m[1] > 0 ? +m[1] : undefined
}
const ampsOf = (v: DsValue) => abs(v.at?.if ?? v.at?.ic ?? v.at?.id ?? v.at?.iout)

type Kind = 'mosfet' | 'bjt' | 'diode' | 'schutz' | 'led' | 'aled' | 'u'
function kindOf(f: Part, s: SheetFacts, base: Partial<PartData> | undefined): Kind | undefined {
  if (addressable(f)) return 'aled'
  const p = prefix(f.ref), t = `${f.value} ${f.lib}`, c = base?.cls, has = (...q: Quantity[]) => s.values.some(v => q.includes(v.q))
  if (c === 'mosfet' || c === 'bjt') return c
  if (c === 'diode' || c === 'led' || /^(D|CR|ZD|DZ|TVS|LED|LD)$/.test(p)) return c === 'led' || /^LED|^LD$/.test(p) || /LED/i.test(t) ? 'led' : /TVS|ESD|SM[ABCDF]J|SMF\d|P6KE|P4SMA|PESD|USBLC|ZENER|BZ[TXVG]\d|MM[SB]Z/i.test(t) ? 'schutz' : 'diode'
  if (/^(Q|T|M)$/.test(p)) return has('vds', 'rds_on', 'qg', 'id') ? has('vceo', 'ic', 'hfe') ? undefined : 'mosfet' : has('vceo', 'ic', 'hfe') ? 'bjt' : undefined
  return /^(U|IC|N|VR|PS|REG|A|MOD)$/.test(p) || c && ['ldo', 'switcher', 'psu', 'ic', 'mcu', 'module'].includes(c) ? 'u' : undefined
}

let memo = new Map<string, PartData | undefined>(), at = -1
/** Eingebauter Eintrag, ergänzt und berichtigt um das Datenblatt des Bauteils. catalog dient nur dem Vergleich; eingetragen wird er vom Aufrufer */
export function withSheet(f: Part, seed: PartData | undefined, catalog?: Partial<PartData>): PartData | undefined {
  if (!sheetsKnown()) return seed
  const s = sheetOf(f); if (!s || s.match.open || !s.values.length) return seed
  if (at !== sheetsVersion()) { memo = new Map(); at = sheetsVersion() }
  const pins = (f.pads ?? []).filter(isPin).map(p => (p.pin ?? '').trim().toUpperCase()), rails = new Set((f.pads ?? []).filter(p => isPin(p) && p.net && SUPPLY_PIN.test((p.pin ?? '').trim().toUpperCase())).map(p => p.net)).size
  const key = JSON.stringify([s.key, prefix(f.ref), f.value, f.lib, seed?.mpn, seed?.like, catalog, pins, rails]); let d = memo.get(key)
  if (!memo.has(key)) { if (memo.size > 4000) memo.clear(); memo.set(key, d = feed(f, s, seed, catalog, pins, rails)) }
  return d ? { ...d } : undefined
}
function feed(f: Part, s: SheetFacts, seed: PartData | undefined, catalog: Partial<PartData> | undefined, pins: string[], rails: number): PartData | undefined {
  const base: Partial<PartData> = { ...Object.fromEntries(Object.entries(catalog ?? {}).filter(([k]) => !seed || seed[k as keyof PartData] === undefined)), ...seed }, kind = kindOf(f, s, base); if (!kind) return seed
  const out: Record<string, unknown> = {}, marks: Record<string, string> = {}, clash: SheetClash[] = []
  /** Zeilen einer Größe, die für dieses Bauteil gelten: bei Werten, die am Gehäuse hängen, nur mit genannter Bauform (facts.ts) */
  const rows = (q: Quantity) => factOf({ ...s, values: s.values.filter(v => v.q === q).slice(0, 1) }, q) ? s.values.filter(v => v.q === q && cool(v)) : []
  /** Nur ein Blatt, das genau diese Teilenummer und, soweit bekannt, diese Bauform nennt, darf eine vorhandene Grenze lockern */
  const exact = s.match.level === 'genau' && s.match.pkg?.named !== false
  const from = (v: DsValue) => `Datenblatt ${s.match.found || s.mpn}, S. ${v.page}, automatisch gelesen${v.cond ? ` (${v.cond.slice(0, 60)})` : ''}`
  /** Wert eintragen. worse nennt die ungünstige Richtung für den Fall einer starken Abweichung; ohne sie wird nicht verglichen */
  const put = (field: keyof PartData, v: DsValue, x: number, o: { worse?: 'min' | 'max'; label?: string; unit?: string; /** dieselbe Größe unter derselben Bedingung: Dann darf der Wert auch günstiger sein */ same?: boolean } = {}) => {
    const other = base[field], n = typeof other === 'number' ? Math.abs(other) : undefined
    if (o.worse && n && x) {
      const far = Math.max(n / x, x / n) >= (o.unit === 'V' ? FAR.V : FAR.other), mine = o.worse === 'min' ? x <= n : x >= n, keep = !mine && (far || !o.same || !exact)
      if (far || keep) clash.push({ field, label: o.label ?? field, unit: o.unit ?? '', sheet: x, other: n, used: keep ? 'other' : 'sheet', from: from(v), ...(far ? {} : { near: true as const }) })
      if (keep) return
    }
    out[field] = x; marks[field] = from(v)
  }
  const least = (l: DsValue[], get: (v: DsValue) => number | undefined) => l.filter(v => get(v) !== undefined).sort((a, b) => get(a)! - get(b)!)[0], most = (l: DsValue[], get: (v: DsValue) => number | undefined) => l.filter(v => get(v) !== undefined).sort((a, b) => get(b)! - get(a)!)[0]
  const max = (v: DsValue) => abs(v.max), min = (v: DsValue) => abs(v.min)
  /** strengster Grenzwert */
  const limit = (field: keyof PartData, q: Quantity, label: string, unit: string, l = rows(q), same = false) => { const v = least(slow(l), max); if (v) put(field, v, max(v)!, { worse: 'min', label, unit, same }) }

  // Sperrschicht: Es zählt die Betriebsgrenze. Bei Bausteinen steht sie bei den empfohlenen Bedingungen; einzelne Halbleiter nennen „operating junction
  // temperature“ unter den Grenzwerten und dürfen so warm betrieben werden. Ein absoluter Grenzwert allein senkt eine Grenze, hebt aber keine
  {
    const single = kind !== 'u' && kind !== 'aled' && kind !== 'led', op = least([...rows('tj_op'), ...(single && !rows('tj_op').length ? rows('tj_max').filter(v => /operat/i.test(`${v.name} ${v.quote}`)) : [])], max), top = least(rows('tj_max'), max), label = 'höchste Sperrschichttemperatur'
    // Manche Blätter schreiben den Bereich der Umgebung als „TJ“ in die Tabelle (LM339: 0 bis 70 °C bei einem Grenzwert von 150 °C): nennen, nicht danach rechnen
    const air = op && top && !single && max(op)! < 100 && max(top)! >= 150
    // Angehoben wird die bisherige Grenze nur, wenn das Blatt neben der Betriebsgrenze einen höheren Grenzwert nennt. Fehlt er oder ist er gleich, ist die Zeile womöglich selbst der Grenzwert.
    // Einzelne Halbleiter nennen ihre Betriebsgrenze nur dort: Das gilt, solange keine eingebaute Grenze strenger ist
    const t = op && Math.min(max(op)!, top ? max(top)! : Infinity), firm = exact && (single && !base.tjMax || !!op && !!top && max(top)! > max(op)!)
    if (air) clash.push({ field: 'tjMax', label, unit: '°C', sheet: max(op)!, other: base.tjMax ?? 125, used: 'other', from: from(op), ambient: max(top)! })
    if (op && !air && (firm || base.tjMax || t! <= 125)) put('tjMax', op, t!, { worse: 'min', label, unit: '°C', same: firm })
    else if (op && !air) { out.tjAbs = t; marks.tjAbs = from(op) }
    else if (top && base.tjMax) put('tjMax', top, max(top)!, { worse: 'min', label: `${label} (im Blatt nur als absoluter Grenzwert)`, unit: '°C' })
    else if (top) { out.tjAbs = max(top); marks.tjAbs = from(top) }
  }
  // Wärmewiderstände sind keine Grenzwerte, genannt ist meist nur eine Zahl. Kurzzeitwerte und Werte mit viel Kupfer oder Luftstrom gelten hier nicht; von den übrigen zählt der größte
  const rth = (v: DsValue) => v.max ?? v.typ
  for (const [field, q, label] of [['rthJA', 'rth_ja', 'RθJA'], ['rthJC', 'rth_jc', 'RθJC']] as const) { const v = most(slow(rows(q)).filter(v => field === 'rthJC' || !COPPER.test(textOf(v)) || BARE.test(textOf(v))), rth); if (v) put(field, v, rth(v)!, { worse: 'max', label, unit: 'K/W' }) }
  if (kind === 'u' && !rows('rth_jc').length && base.rthJC === undefined) { const v = most(slow(rows('rth_jb')), rth); if (v) put('rthJB', v, rth(v)!) }
  // Verlustleistung nur für 25 °C Umgebung: Die Angabe bei 25 °C Gehäusetemperatur erreicht keine Platine
  { const v = least(rows('pd').filter(v => v.at?.tc === undefined && !/T\s?C\b|case/i.test(textOf(v)) && (v.at?.ta !== undefined ? Math.abs(v.at.ta - 25) <= 5 : (v.max ?? 99) <= 3)), max); if (v) put('ptot', v, max(v)!, { worse: 'min', label: 'Verlustleistung', unit: 'W' }) }

  if (kind === 'mosfet') {
    limit('vdsMax', 'vds', 'Sperrspannung', 'V', undefined, true); limit('vgsMax', 'vgs_max', 'höchste Gate-Spannung', 'V', undefined, true)
    // Negative Spannungen am Gate nennt nur das Blatt eines P-Kanal-Typs; positive nennen manche auch dort
    if (!base.channel) {
      const has = (q: Quantity, k: (v: DsValue) => number | undefined, sign: 1 | -1) => s.values.some(v => v.q === q && sign * (k(v) ?? 0) > 0), top = (v: DsValue) => v.max ?? v.typ, vg = (v: DsValue) => v.at?.vgs
      if (has('vgs_th', top, -1) || has('rds_on', vg, -1)) out.channel = 'P'
      // Positive Schwelle und positive Messspannung, und nichts spricht für einen P-Kanal-Typ: Er wäre mit Minuszeichen oder im Text zu erkennen
      else if (has('vgs_th', top, 1) && has('rds_on', vg, 1) && !has('vds', top, -1) && !has('id', top, -1) && !/P[- ]?(?:CH\b|CHANNEL|KANAL)/i.test(`${f.value} ${f.lib} ${Object.values(f.props ?? {}).join(' ')} ${s.match.found ?? ''} ${s.values.map(v => v.quote).join(' ')}`)) out.channel = 'N'
    }
    // Dauerstrom: bei 25 °C Gehäuse, sonst ohne Bedingung, sonst bei 25 °C Umgebung. Ein Umgebungswert ersetzt keinen eingebauten Gehäusewert, beide meinen Verschiedenes
    const id = slow(rows('id')), tc = id.filter(v => v.at?.tc !== undefined), ta = id.filter(v => v.at?.ta !== undefined), amb = least(ta, max), l = tc.length ? tc : id.filter(v => v.at?.tc === undefined && v.at?.ta === undefined)
    if (l.length) limit('idMax', 'id', 'Dauerstrom', 'A', l); else if (amb && !(base.idMax && base.rthJC !== undefined)) limit('idMax', 'id', 'Dauerstrom', 'A', ta)
    if (tc.length && marks.idMax) out.idCase = true
    if (amb) out.idAmb = Math.min(max(amb)!, (out.idMax ?? base.idMax ?? Infinity) as number)
    // Mehrere Gate-Spannungen: je Spannung eine Zeile, die der Schaltung wählt atGate. Ein vorhandener strengerer Wert bleibt die Obergrenze
    const used = l.length ? l : ta, gates = [...new Set(used.map(vgsOf))]
    if (marks.idMax && gates.length > 1 && gates.every(Boolean)) out.idAt = (gates as number[]).sort((a, b) => a - b).map(vgs => { const v = least(used.filter(r => vgsOf(r) === vgs), max)!, q = least(ta.filter(r => vgsOf(r) === vgs), max), a = Math.min(max(v)!, base.idMax ?? Infinity); return { vgs, a, ...(q ? { amb: Math.min(max(q)!, a) } : {}), from: from(v) } })
    // Durchlasswiderstand: eine Zeile je Gate-Spannung. Solange niemand die der Schaltung kennt, gilt die ungünstigste (atGate)
    const by = new Map<number, DsValue>(); for (const v of rows('rds_on')) { const u = vgsOf(v); if (u && v.max !== undefined && Math.abs(by.get(u)?.max ?? 0) < Math.abs(v.max)) by.set(u, v) }
    const list = [...by].sort((a, b) => a[0] - b[0]).map(([vgs, v]) => ({ vgs, mohm: Math.abs(v.max!) * 1000, from: from(v), v }))
    if (list.length) {
      const same = base.rdsOn && base.vgsDrive ? list.find(r => Math.abs(r.vgs - base.vgsDrive!) <= 0.05 * base.vgsDrive!) : undefined, k = same ? Math.max(same.mohm / base.rdsOn!, base.rdsOn! / same.mohm) : 1
      if (same && k >= FAR.other) clash.push({ field: 'rdsOn', label: `Rds(on) bei ${same.vgs} V`, unit: 'mΩ', sheet: same.mohm, other: base.rdsOn!, used: same.mohm > base.rdsOn! ? 'sheet' : 'other', from: same.from })
      const odd = same && k >= FAR.other && base.rdsOn! > same.mohm
      // Der eingebaute Wert bleibt eine eigene Zeile, wenn das Blatt seine Gate-Spannung nicht nennt oder dort stark abweicht. Bei kleinerer Gate-Spannung ist der Widerstand nie kleiner
      const old = base.rdsOn && base.vgsDrive && (!same || odd) ? [{ vgs: base.vgsDrive, mohm: base.rdsOn, from: seedOrigin(base, 'rdsOn').source, old: true as const }] : [], all = [...list.filter(r => !odd || r !== same).map(({ v: _v, ...r }) => r), ...old].sort((a, b) => b.vgs - a.vgs); let peak = 0
      out.rdsAt = all.map(r => { peak = Math.max(peak, r.mohm); return { ...r, mohm: peak } }).reverse()
      const w = (out.rdsAt as NonNullable<PartData['rdsAt']>)[0]; out.rdsOn = w.mohm; out.vgsDrive = w.vgs; if (!w.old) marks.rdsOn = marks.vgsDrive = w.from; if (!base.rdsOn) out.rdsOnly = true
    }
    // Gate-Ladung: höchstens, sonst typisch; ohne die Gate-Spannung der Messung nicht zu gebrauchen
    const qg = most(rows('qg').filter(v => vgsOf(v) !== undefined), v => vgsOf(v)), th = rows('vgs_th')[0], ci = rows('ciss')[0], co = rows('coss')[0], gd = rows('qgd')[0], gs = rows('qgs')[0]
    if (qg) out.gate = { qg: Math.abs((qg.max ?? qg.typ)!), typ: Math.abs((qg.typ ?? qg.max)!), at: vgsOf(qg), ...(ci?.typ ? { ciss: Math.abs(ci.typ) } : {}), ...(th?.typ ? { vth: Math.abs(th.typ) } : {}), from: from(qg) }
    // Beim Umschalten fließen die Miller-Ladung und der Teil der Gate-Source-Ladung oberhalb der Schwelle, etwa die Hälfte (Richtwert)
    if (gd && (gd.max ?? gd.typ) !== undefined) out.swing = { nC: 1e9 * Math.abs((gd.max ?? gd.typ)!) + 0.5e9 * Math.abs(gs?.max ?? gs?.typ ?? 0), whole: !!gs, ...(gd.max !== undefined ? { firm: true as const } : {}), from: from(gd) }
    if (co?.typ !== undefined) out.cossPf = { v: 1e12 * Math.abs(co.max ?? co.typ), from: from(co) }
  } else if (kind === 'bjt') { limit('vceMax', 'vceo', 'Kollektor-Emitter-Spannung', 'V', undefined, true); limit('icMax', 'ic', 'Kollektorstrom', 'A') }
  else if (kind === 'diode' || kind === 'led') {
    limit('vrrm', 'vrrm', 'Sperrspannung', 'V', undefined, true); limit('ifMax', 'if_av', 'Durchlassstrom', 'A')
    const vf = rows('vf').filter(v => ampsOf(v) !== undefined && v.max !== undefined)
    if (kind === 'led') { const v = vf.length === 1 ? vf[0] : undefined, nom = v && (v.typ ?? (v.min !== undefined ? (v.min + v.max!) / 2 : v.max)); if (v && nom) { put('vf', v, nom); out.vfBand = [v.min ?? 0.85 * nom, v.max] } }
    else if (vf.length) {
      // Flussspannung bei dem Strom, für den die Diode gebaut ist, oder bei mehr. Weniger sagt über den Nennstrom nichts
      const list = vf.map(v => ({ i: ampsOf(v)!, v: Math.abs(v.max!), from: from(v), row: v })).sort((a, b) => a.i - b.i), rated = (out.ifMax ?? base.ifMax) as number | undefined, hit = rated ? list.find(r => r.i >= rated * 0.98) : undefined
      if (hit) { put('vf', hit.row, hit.v, { worse: 'max', label: 'Flussspannung', unit: 'V', same: true }); if (marks.vf) out.vfAt = list.map(({ row: _r, ...r }) => r) }
    }
  } else if (kind === 'u' || kind === 'aled') {
    // Zwei getrennte Bereiche („3 bis 3,6 V“ und „4,5 bis 5,5 V“): Welcher gilt, hängt von der Beschaltung ab und bleibt offen
    const fits = (l: DsValue[]) => { const a = most(l, min), b = least(l, max); return a && b && min(a)! > max(b)! ? [] : l }, rec = (v: DsValue) => v.sec === 'rec', over = least(rows('vin_abs'), max)
    // Wie bei der Temperatur: Ein eingebauter Höchstwert steigt nur, wenn das Blatt darüber noch einen Grenzwert nennt
    const proven = (v: DsValue) => rec(v) && !!over && max(over)! > max(v)!
    const vin = fits(rows('vin')), hi = least(vin, max), lo = most(vin, min), one = rails === 1 || kind === 'aled'
    // Mehrere Versorgungen: Welche die Zeile meint, ist nicht zu erkennen. Am Regler zählt der Eingang (derating.ts nimmt vinMax nur dort)
    if (kind === 'u') { if (hi) put('vinMax', hi, max(hi)!, { worse: 'min', label: 'größte Eingangsspannung', unit: 'V', same: proven(hi) }); if (lo) put('vinMin', lo, min(lo)!, { worse: 'max', label: 'kleinste Eingangsspannung', unit: 'V', same: rec(lo) }) }
    // „Input voltage“ meint bei Logikbausteinen die Signaleingänge, die oft mehr vertragen als die Versorgung: Hier zählt nur, was Versorgung heißt
    const feedRow = vin.filter(v => /suppl|operating|\bV\s?(CC|DD|S|M|BAT)\d?\b/i.test(`${v.name} ${v.quote.trim().split(/\s+/)[0]}`)), top = least(feedRow, max), low = most(feedRow, min)
    if (one && !seed?.supplyPin) { if (top) put('vccMax', top, max(top)!, { worse: 'min', label: 'höchste Versorgungsspannung', unit: 'V', same: proven(top) }); if (low) put('vccMin', low, min(low)!, { worse: 'max', label: 'kleinste Versorgungsspannung', unit: 'V', same: rec(low) }) }
    const ab = least(rows('vin_abs'), max); if (ab && kind === 'u' && one && max(ab)! >= ((out.vccMax ?? base.vccMax ?? 0) as number)) put('vPeak', ab, max(ab)!, { worse: 'min', label: 'Grenzwert der Versorgung', unit: 'V', same: true })
    limit('ioutMax', 'iout', 'höchster Ausgangsstrom', 'A')
    const io = (out.ioutMax ?? base.ioutMax) as number | undefined, drop = io ? least(rows('vdo').filter(v => (ampsOf(v) ?? 0) >= 0.98 * io), max) : undefined
    if (drop) put('dropout', drop, max(drop)!, { worse: 'max', label: 'Spannungsabfall', unit: 'V', same: true })
    const ref = rows('vref'); if (ref.length === 1 && ref[0].typ && (!pins.some(Boolean) || pins.some(p => /^(V?FB\d?|ADJ|FEEDBACK|V?SENSE|VO?SNS|INV|COMP)$/.test(p)))) out.vref = { typ: ref[0].typ, ...(ref[0].min !== undefined && ref[0].max !== undefined ? { min: ref[0].min, max: ref[0].max } : {}), from: from(ref[0]) }
    // Schaltfrequenz nur, wenn sie fest ist: kein Anschluss zum Einstellen. Von mehreren Betriebspunkten zählt der langsamste (größte Welligkeit)
    const fs = least(rows('fsw'), v => v.min ?? v.typ); if (fs && pins.some(Boolean) && !pins.some(p => /^(RT|FREQ|FSET|FSW|SYNC|RON|TON|MODE|R?OSC|CT|RFREQ|CLK)/.test(p))) out.fswHz = { v: fs.min ?? fs.typ, from: from(fs) }
    const iq = most(rows('iq'), v => v.max ?? v.typ); if (iq && kind === 'u') out.iqMa = { typ: 1000 * Math.abs((iq.typ ?? iq.max)!), ...(iq.max !== undefined ? { max: 1000 * Math.abs(iq.max) } : {}), load: ampsOf(iq) ?? 0, from: from(iq) }
    if (kind === 'aled') { const c = rows('iled')[0]; if (c) out.ledAmps = ledAmps(f, c, iq, from(c)) }
  }
  if (!Object.keys(out).length && !clash.length) return seed
  const cls = base.cls ?? (kind === 'mosfet' || kind === 'bjt' || kind === 'diode' ? kind : undefined)
  return { ...seed, ...(cls && !seed?.cls ? { cls } : {}), ...out, ...(seed?.read ? { read: seed.read.filter(k => !(k in marks)) } : {}), sheet: marks, ...(clash.length ? { clash } : {}) } as PartData
}
/** Höchststrom einer adressierbaren LED (A): alle Farben voll an. Nennt das Blatt nur den typischen Kanalstrom, kommt ein Viertel für die Streuung dazu (Richtwert, SK6812: 12 mA typisch, 14,5 mA höchstens) */
function ledAmps(f: Part, c: DsValue, iq: DsValue | undefined, from: string): { a: number; from: string } {
  const n = /WS281\d/i.test(f.value) && !/RGBW/i.test(f.value) ? 3 : /RGB(?!W)/i.test(f.value) ? 3 : 4, one = c.max ?? 1.25 * c.typ!
  return { a: n * one + Math.max(0.0015, abs(iq?.max ?? iq?.typ) ?? 0), from: `${n} Farben zu ${c.max === undefined ? 'typisch' : 'höchstens'} ${(1000 * (c.max ?? c.typ!)).toFixed(1).replace(/\.0$/, '').replace('.', ',')} mA${c.max === undefined ? ', ein Viertel Streuung dazu' : ''}: ${from}` }
}

/**
 * Durchlasswiderstand und Dauerstrom für die Gate-Spannung der Schaltung: die Zeile mit gleicher oder kleinerer Spannung. undefined = Spannung nicht bekannt, dann bleibt
 * die ungünstigste Zeile. below: Die Schaltung liegt unter allen Zeilen, oder die Gate-Spannung ist nicht bekannt und allein das Blatt nennt Werte. Der Wert
 * ist dann nur eine Untergrenze; er kann ein „zu heiß“ belegen, nie ein „in Ordnung“.
 */
export function atGate<T extends Partial<PartData>>(p: T, vgs: number | undefined): T & { below?: true } {
  const i = vgs !== undefined && !p.own?.includes('idMax') && p.idAt ? p.idAt.filter(r => r.vgs <= vgs * 1.02).at(-1) ?? p.idAt[0] : undefined
  const d = i ? { ...p, idMax: i.a, ...(i.amb !== undefined ? { idAmb: i.amb } : {}), sheet: { ...p.sheet, idMax: i.from } } : p
  if (!d.rdsAt?.length || d.own?.includes('rdsOn')) return d
  if (vgs === undefined) return d.rdsOnly ? { ...d, below: true as const } : d
  const ok = d.rdsAt.filter(r => r.vgs <= vgs * 1.02), r = ok.at(-1) ?? d.rdsAt[0]
  const { rdsOn: _r, vgsDrive: _v, ...rest } = d.sheet ?? {}
  return { ...d, rdsOn: r.mohm, vgsDrive: r.vgs, sheet: r.old ? rest : { ...rest, rdsOn: r.from, vgsDrive: r.from }, ...(ok.length ? {} : { below: true as const }) }
}
/** Größte Flussspannung (V) beim Strom i aus den Zeilen des Datenblatts; undefined = keine Zeile mit so viel Strom */
export const vfRow = (d: Partial<PartData> | undefined, i: number): number | undefined => d?.vfAt && !d.own?.includes('vf') ? d.vfAt.find(r => r.i >= i * 0.98)?.v : undefined
/** Zeitlich begrenzte Angaben („t<10s“, „pulse“) gelten im Dauerbetrieb nicht. Das kleine t ist die Zeit: „TA=25°C“ ist keine Dauer */
const slow = (l: DsValue[]): DsValue[] => l.filter(v => !/\bt\s?[pA]?\s?[≤<=]\s?\d/.test(textOf(v)) && !/[≤<]\s?\d+(?:\.\d+)?\s?(?:s|sec|ms|µs|us)\b|\bpulse|transient|surge|single\s+shot/i.test(textOf(v)))
/** Messung mit großer Kupferfläche, Kühlkörper oder Luftstrom; mit der kleinsten Lötfläche ist sie wieder brauchbar */
const COPPER = /inch|\d\s?(?:in\b|″|")|[cm]m\s?(?:²|2|\^2)|\bsq\b|copper|pad\s+(?:area|size)|heat\s?sink|air\s?flow|LFM|\bm\/s\b/i, BARE = /minimum|min\.?\s+(?:pad|foot)|no\s+(?:copper|heat)|without|footprint|JESD\s?51|JEDEC/i
const num = (v: number) => String(+v.toPrecision(3)).replace('.', ',')
export const clashText = (c: SheetClash): string => c.ambient ? `Das Datenblatt nennt für den Betrieb höchstens ${num(c.sheet)} °C Sperrschicht bei einem Grenzwert von ${num(c.ambient)} °C (${c.from}). Das ist vermutlich der Bereich der Umgebung: Gerechnet wird mit der bisherigen Grenze der Sperrschicht, die Luft am Bauteil sollte unter ${num(c.sheet)} °C bleiben` : `${c.label}: Datenblatt ${num(c.sheet)} ${c.unit}, BoardLab bzw. Katalog ${num(c.other)} ${c.unit}; gerechnet wird mit ${num(c.used === 'sheet' ? c.sheet : c.other)} ${c.unit} (${c.from})`
