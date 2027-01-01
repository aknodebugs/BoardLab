// Bauteil-Physik als Prüfregeln: Effekte, die im Schaltplan nicht zu sehen sind, aber Prototypen zerstören oder
// Akkus leeren – MLCC-Kapazitätsverlust unter Gleichspannung, Rückspeisung über Eingangs-Schutzdioden, Logikpegel
// zwischen Versorgungen, Belastbarkeit von 0-Ω-Brücken und kleinen Widerständen, Schottky-Sperrstrom über
// Temperatur, MnO2-Tantal an Steckereingängen.
// Grundsatz: nur melden, was sich aus Werten, Footprints, Feldern, Pin-Namen und Netzspannungen sicher ableiten
// lässt; was fehlt, wird übersprungen. Jeder Grenzwert trägt seine Quelle, Schätzungen heißen im Text „Richtwert".
import { kindPrefix } from '../model'
import { isPin } from '../model'
import type { Board, Footprint, Pad, Vec2 } from '../model'
import type { Finding } from '../checks'
import { ratedVolts } from '../parts/capVolts'
import { ioNets, pinSupplies } from '../parts/corePins'
import { findSeed, pinoutFor } from '../parts/db'
import { capRating, faradOf, ohmOf } from '../parts/resolve'
import { unitPins } from '../schematic/schematic'
import { mpnOf } from '../export/jlc'
import { netCurrents } from '../current/ampacity'
import { capNeed } from './regCaps'
import { padRoles, regulatorNets, type NetVoltage } from './voltages'

/** unknown: Es fehlt eine Angabe – das ist ein eigener Zustand und heißt nie „in Ordnung" */
export interface PhysFinding extends Finding { /** So viele Punkte fasst ein offener Befund zusammen */ points?: number; rule: string; source: string; unknown?: boolean; /** was geprüft wurde */ checked?: string; /** Grenze in Worten */ limit?: string }

const prefix: (f: Footprint) => string = kindPrefix
const de = (v: number, d = 1) => v.toFixed(d).replace('.', ',')
const sig = (v: number) => String(+v.toPrecision(3)).replace('.', ',')
const fmtC = (f: number) => f >= 1e-6 ? `${sig(f * 1e6)} µF` : `${sig(f * 1e9)} nF`
const fmtR = (o: number) => o >= 1e6 ? `${sig(o / 1e6)} MΩ` : o >= 1e3 ? `${sig(o / 1e3)} kΩ` : `${sig(o)} Ω`
const fmtI = (a: number) => a >= 1 ? `${de(a, 2)} A` : a >= 1e-3 ? `${sig(a * 1e3)} mA` : `${sig(a * 1e6)} µA`
const allText = (f: Footprint) => `${f.value} ${f.lib} ${Object.values(f.props).join(' ')}`

// ---------------------------------------------------------------- Bauform
export type CaseSize = '0201' | '0402' | '0603' | '0805' | '1206' | '1210'
const METRIC: Record<string, CaseSize> = { '0603': '0201', '1005': '0402', '1608': '0603', '2012': '0805', '3216': '1206', '3225': '1210' }
// Murata GRM/GCM: Stellen 4–5 = Baugröße (03, 15, 18, 21, 31, 32); Samsung CL: Stellen 3–4 (03, 05, 10, 21, 31, 32)
const MURATA: Record<string, CaseSize> = { '03': '0201', '15': '0402', '18': '0603', '21': '0805', '31': '1206', '32': '1210' }
const SAMSUNG: Record<string, CaseSize> = { '03': '0201', '05': '0402', '10': '0603', '21': '0805', '31': '1206', '32': '1210' }

/** Zoll-Baugröße eines Chip-Bauteils aus Footprint-Namen (KiCad „C_0603_1608Metric"), Hersteller-Teilenummer oder Wert. */
export function caseSize(f: Footprint): CaseSize | undefined {
  const fp = f.lib.split(':').pop() ?? ''
  let m = fp.match(/^[A-Z]+_(0201|0402|0603|0805|1206|1210)_/i); if (m) return m[1] as CaseSize
  const mpn = mpnOf(f.props).toUpperCase().replace(/\s/g, '')
  m = mpn.match(/^G[RC]M(\d\d)/); if (m && MURATA[m[1]]) return MURATA[m[1]]
  m = mpn.match(/^CL(\d\d)[A-Z]/); if (m && SAMSUNG[m[1]]) return SAMSUNG[m[1]]
  m = mpn.match(/^C(\d{4})[A-Z]/); if (m && METRIC[m[1]]) return METRIC[m[1]] // TDK C1608X5R…
  m = mpn.match(/^(?:RC|AC|CC|RT)(0201|0402|0603|0805|1206|1210)/); if (m) return m[1] as CaseSize // Yageo
  m = `${f.value} ${fp}`.match(/(?:^|[^0-9])(0201|0402|0603|0805|1206|1210)(?![0-9])/); if (m) return m[1] as CaseSize
  return undefined
}

// ---------------------------------------------------------------- 1) MLCC-Gleichspannungsverlust
export type Dielectric = 'X5R' | 'X7R' | 'X6S' | 'X7S' | 'X7T'
/**
 * Richtwert-Modell für den Kapazitätsverlust unter Gleichspannung (25 °C):
 *   R = C(U) / C(0) = 1 / (1 + (E* / E0)^n),   E* = U · √(C / V_Gehäuse)   [U in V, C in µF, V in mm³]
 * Konstanten aus switchmode.io „MLCC DC Bias Derating: Estimating the Capacitance Left at Your Voltage"
 * (Anpassung an die Gleichspannungskennlinien von 8 453 Murata- (SimSurfing, gemessen) und KYOCERA-AVX-Teilen
 * (SpiCAT); X5R/X6S/X7S/X7T nur Murata; gültig ab 100 nF, 25–100 % der Nennspannung; Abweichung p80 ≈ 0,07–0,10).
 * Gegenprobe dort: 4,7 µF X7R bei 12 V, Median aus Murata-Daten 0805 0,47 / 1206 0,80 / 1210 0,90.
 * TDK- und Samsung-Teile sind in der Anpassung nicht enthalten; ihre Kennlinien liegen in derselben Größenordnung,
 * der genaue Wert steht in der Kennlinie des Herstellers (TDK SEAT, Samsung Component Library).
 */
export const DC_BIAS: Record<Dielectric, { e0: number; n: number }> = {
  X7R: { e0: 13.34, n: 1.77 }, X5R: { e0: 12.36, n: 1.58 }, X6S: { e0: 12.92, n: 1.61 }, X7S: { e0: 15.81, n: 1.54 }, X7T: { e0: 19.17, n: 1.38 }
}
/** Gehäusemaße L × B × größte Standarddicke in mm (Murata GRM-Reihe, Maßtabellen je Baugröße). Die größte Dicke
 *  ergibt das größte Volumen und damit den günstigsten Wert – lieber zu wenig warnen als zu viel. */
const MLCC_DIM: Partial<Record<CaseSize, [number, number, number]>> = {
  '0402': [1.0, 0.5, 0.5], '0603': [1.6, 0.8, 0.8], '0805': [2.0, 1.25, 1.25], '1206': [3.2, 1.6, 1.6], '1210': [3.2, 2.5, 2.5]
}
const BIGGER: Partial<Record<CaseSize, CaseSize>> = { '0402': '0603', '0603': '0805', '0805': '1206', '1206': '1210' }

/** Anteil der Nennkapazität, der bei U übrig bleibt (Richtwert, 25 °C); undefined außerhalb des Modells. */
export function mlccRetention(farad: number, size: CaseSize, diel: Dielectric, u: number): number | undefined {
  const dim = MLCC_DIM[size]
  if (!dim || farad < 100e-9 || u <= 0) return undefined
  const e = u * Math.sqrt(farad * 1e6 / (dim[0] * dim[1] * dim[2])), k = DC_BIAS[diel]
  return 1 / (1 + Math.pow(e / k.e0, k.n))
}

/** Dielektrikum aus Wert, Feldern oder Hersteller-Teilenummer. 'C0G' = Klasse 1 (kein Gleichspannungsverlust). */
export function dielectricOf(f: Footprint): Dielectric | 'C0G' | 'other' | undefined {
  const t = allText(f).toUpperCase()
  const m = t.match(/(X5R|X7R|X6S|X7S|X7T|X8R|X6T|Y5V|Z5U|C0G|COG|NP0)/)
  if (m) return /C0G|COG|NP0/.test(m[1]) ? 'C0G' : (['X5R', 'X7R', 'X6S', 'X7S', 'X7T'] as string[]).includes(m[1]) ? m[1] as Dielectric : 'other'
  const mpn = mpnOf(f.props).toUpperCase().replace(/\s/g, '')
  // Murata: GRM188R61A106 → „R6" = X5R, „R7" = X7R, „C8" = X6S, „C7" = X7S, „D7" = X7T, „5C" = C0G (Murata-Teilenummernschlüssel)
  const mu = mpn.match(/^G[RC]M\d\d.(R6|R7|C8|C7|D7|5C)/)
  if (mu) return ({ R6: 'X5R', R7: 'X7R', C8: 'X6S', C7: 'X7S', D7: 'X7T', '5C': 'C0G' } as const)[mu[1] as 'R6']
  // Samsung: CL10A475… → A = X5R, B = X7R, C = C0G (Samsung-Teilenummernschlüssel)
  const sa = mpn.match(/^CL\d\d([ABC])/)
  if (sa) return ({ A: 'X5R', B: 'X7R', C: 'C0G' } as const)[sa[1] as 'A']
  return undefined
}

/** Tantal-Teilenummern. KYOCERA AVX schreibt Reihe + Bauform + drei Ziffern Kapazität + Toleranz (TPSD107K010R0050), die Radialreihe TAP ohne
 *  Bauform. So trifft „TPS" nicht die gleichnamigen Regler und Schalter von TI (TPS61088). */
export const isTantalMpn = (mpn: string) => /^((TAJ|TPS|TCJ|TCM|TCQ|TCN)[A-Z]\d{3}[JKM]|TAP\d{3}[JKM]|T49\d|T52\d|T53\d|T54\d|293D|593D|T55)/i.test(mpn.replace(/\s/g, ''))
const isTantal = (f: Footprint) => /tantal|CP_Tantalum/i.test(`${f.value} ${f.lib}`) || isTantalMpn(mpnOf(f.props))
const isElko = (f: Footprint) => /CP_Elec|CP_Radial|CP_Axial|Elko|electrolytic|polymer/i.test(`${f.value} ${f.lib}`)

// ---------------------------------------------------------------- 6) Widerstände
/** Yageo RC_L-Reihe (Datenblatt V.12, 02.08.2022, Tabellen 2/3 und „Power rating"): Nennleistung bei 70 °C
 *  (linear auf 0 bei 155 °C), Brücke (< 50 mΩ) Nennstrom und Höchststrom. 0201: nur Brückenwerte übernommen. */
export const YAGEO_RC: Record<CaseSize, { p?: number; jRated: number; jMax: number }> = {
  '0201': { jRated: 0.5, jMax: 1.0 },
  '0402': { p: 1 / 16, jRated: 1.0, jMax: 2.0 },
  '0603': { p: 1 / 10, jRated: 1.0, jMax: 2.0 },
  '0805': { p: 1 / 8, jRated: 2.0, jMax: 5.0 },
  '1206': { p: 1 / 4, jRated: 2.0, jMax: 10.0 },
  '1210': { p: 1 / 2, jRated: 2.0, jMax: 10.0 }
}
const YAGEO_SRC = 'Yageo RC_L-Reihe, Datenblatt V.12 (08/2022, nachgelesen 2026-12-25): Nennleistung bei 70 °C Umgebung, linear auf 0 bei 155 °C; Brücke < 50 mΩ: Nennstrom/Höchststrom 0201 0,5/1 A, 0402 1/2 A, 0603 1/2 A, 0805 2/5 A, 1206 2/10 A, 1210 2/10 A. Auslastung höchstens 50 % als Richtwert nach NASA EEE-INST-002 (Widerstände, Leistungs-Derating 50 %). Andere Hersteller und Hochlast-Reihen weichen ab – Datenblatt des bestückten Teils maßgeblich.'
/** Leistung aus dem Wert („0,25W", „1/4W"), sonst undefined. */
function ratedFromValue(v: string): number | undefined {
  const m = v.replace(',', '.').match(/(\d+(?:\.\d+)?)\s*(m?)W\b/i); if (m) return +m[1] * (m[2] ? 1e-3 : 1)
  const q = v.match(/(\d+)\/(\d+)\s*W/i); return q ? +q[1] / +q[2] : undefined
}

// ---------------------------------------------------------------- 3) Logikfamilien (Eingangsschwellen)
interface InFamily { fam: string; vih: number; maxIn?: number; src: string }
/** V_IH min und zulässige Eingangsspannung eines erkennbaren Eingangs bei Versorgung vcc; undefined = nicht sicher bekannt. */
export function inputFamily(text: string, vcc: number): InFamily | undefined {
  const t = text.toUpperCase().replace(/\s/g, '')
  const within = (a: number, b: number) => vcc >= a - 1e-6 && vcc <= b + 1e-6
  if (/74AHCT\d|74AHCT1G/.test(t)) return within(4.5, 5.5) ? { fam: '74AHCT', vih: 2.0, src: 'Nexperia 74AHCT-Datenblätter: VIH min. 2,0 V bei VCC 4,5–5,5 V; Eingänge bis 7 V zulässig – allgemeine Kenntnis, Datenblatt nicht nachgelesen' } : undefined
  if (/74HCT\d/.test(t)) return within(4.5, 5.5) ? { fam: '74HCT', vih: 2.0, maxIn: vcc + 0.5, src: 'Nexperia 74HCT-Datenblätter: VIH min. 2,0 V bei VCC 4,5–5,5 V; Eingangsklemmstrom IIK ab VI > VCC + 0,5 V – allgemeine Kenntnis, Datenblatt nicht nachgelesen' } : undefined
  if (/74AHC(?!T)\d|74AHC1G/.test(t)) return within(3.0, 5.5) ? { fam: '74AHC', vih: 0.7 * vcc, src: 'Nexperia 74AHC-Datenblätter: VIH min. 0,7 · VCC (3,0 V: 2,1 V; 5,5 V: 3,85 V); Eingänge bis 7 V zulässig – allgemeine Kenntnis, Datenblatt nicht nachgelesen' } : undefined
  if (/74HC(?!T)\d/.test(t)) return within(4.5, 6.0) ? { fam: '74HC', vih: 0.7 * vcc, maxIn: vcc + 0.5, src: 'Nexperia 74HC-Datenblätter: VIH min. 3,15 V bei VCC 4,5 V, 4,2 V bei 6,0 V (= 0,7 · VCC); Eingangsklemmstrom IIK ab VI > VCC + 0,5 V – allgemeine Kenntnis, Datenblatt nicht nachgelesen' } : undefined
  if (/74LVC(?!\d?T)\d|74LVC1G|74LVC2G/.test(t)) return within(2.7, 3.6) ? { fam: '74LVC', vih: 2.0, src: 'Nexperia 74LVC-Datenblätter: VIH min. 2,0 V bei VCC 2,7–3,6 V, Eingänge bis 5,5 V – allgemeine Kenntnis, Datenblatt nicht nachgelesen' } : within(4.5, 5.5) ? { fam: '74LVC', vih: 0.7 * vcc, src: 'Nexperia 74LVC-Datenblätter: VIH min. 0,7 · VCC bei VCC 4,5–5,5 V – allgemeine Kenntnis, Datenblatt nicht nachgelesen' } : undefined
  if (/(?:CD|HEF)4\d{3}|MC14\d{3}/.test(t)) {
    const at = [[5, 3.5], [10, 7], [15, 11]].find(([v]) => Math.abs(vcc - v) <= v * 0.1)
    return at ? { fam: 'CMOS 4000B', vih: at[1], maxIn: vcc + 0.5, src: 'TI CD4000B-Reihe, „Electrical Characteristics": VIH min. 3,5 V / 7 V / 11 V bei VDD 5 / 10 / 15 V; Eingänge −0,5 V bis VDD + 0,5 V – allgemeine Kenntnis, Datenblatt nicht nachgelesen' } : undefined
  }
  if (/ATMEGA(48|88|168|328)(PB?|A|PA)?(?![0-9])/.test(t)) return within(2.4, 5.5) ? { fam: 'ATmega328P', vih: 0.6 * vcc, maxIn: vcc + 0.5, src: 'Atmel ATmega328P (7810D), Kap. 28.2 „DC Characteristics" (nachgelesen 2026-12-25): VIH min. 0,6 · VCC bei VCC 2,7–5,5 V (außer XTAL1/RESET), höchstens VCC + 0,5 V' } : undefined
  return undefined
}
const LEVEL_SHIFTER = /TXS0|TXB0|LSF0|PCA9306|74LVC\dT|74AVC\dT|74LVC1T|74LVC2T|level|shifter|pegelwandler|BSS138/i
const SUPPLY_NAME = /^(VCC|VDD|VDDIO|IOVDD|VIO|VCCIO|DVDD|VDD\d|VCC\d|3V3|VDD3P3\w*|VDDA|AVCC|AVDD)$/
/** Zweite Wahl: Diese Pins versorgen den Baustein nur, wenn er keinen VCC-/VDD-Pin hat. VBAT eines Mikrocontrollers speist sonst nur die Uhr. */
const SUPPLY_ALT = /^(VSYS|VBAT\d?|BAT\+?|VBUS|VIN\d?|PVIN|VS|V\+|\+?\d+V\d*|\+?\d+\.\d+V)$/
const CATHODE = /^(K\d?|C|KA|CATHODE|KATHODE)$/, ANODE = /^(A\d?|ANODE)$/
const DRIVES = new Set(['output', 'tri_state', 'bidirectional'])

export function physicsRules(board: Board, volts: Map<number, NetVoltage>): PhysFinding[] {
  const out: PhysFinding[] = []
  const name = (n: number) => board.nets[n] ?? ''
  const v = (n: number) => n ? volts.get(n)?.v : undefined
  const isGnd = (n: number) => v(n) === 0
  const parts = board.footprints.filter(f => f.ref && f.pads.some(p => isPin(p)))
  const onNet = new Map<number, { f: Footprint; pad: Pad }[]>()
  for (const f of parts) for (const pad of f.pads) if (pad.net) { const l = onNet.get(pad.net) ?? []; l.push({ f, pad }); onNet.set(pad.net, l) }
  const on = (n: number) => onNet.get(n) ?? []
  const netsOf = (f: Footprint) => [...new Set(f.pads.map(p => p.net).filter(Boolean))]
  const other = (f: Footprint, n: number) => netsOf(f).filter(x => x !== n)
  const ohm = (f: Footprint) => ohmOf(f)
  const pin = new Map<string, { name: string; type: string }>()
  if (board.schematic) for (const s of board.schematic.symbols) { const d = board.schematic.defs[s.def]; if (d) for (const p of unitPins(d, s.unit)) pin.set(`${s.ref}.${p.num}`, { name: p.name.toUpperCase().replace(/~\{|\}|[\s_]/g, ''), type: p.type }) }
  // Name aus dem Schaltplan, sonst aus der Platinendatei (dann ohne Typ)
  const pinOf = (f: Footprint, pad: Pad) => pin.get(`${f.ref}.${pad.num}`) ?? (pad.pin ? { name: pad.pin.toUpperCase().replace(/~\{|\}|[\s_]/g, ''), type: '' } : undefined)
  const isIC = (f: Footprint) => /^(U|IC)$/.test(prefix(f))
  const isReg = (f: Footprint) => { const s = findSeed(f.value, f.props.LibRef ?? '', f.lib); return s?.cls === 'ldo' || s?.cls === 'switcher' || /regulator|regler|LDO/i.test(`${f.lib} ${f.props.Description ?? ''}`) }
  /** Regler je Netz: nur Ein- und Ausgang (auch hinter der Drossel), nicht Masse, Enable oder Rückführung */
  const regAt = new Map<number, string[]>(), needAt = new Map<number, { f: number; ref: string; real?: true; src: string }>()
  for (const f of parts) if (isReg(f) || isIC(f) && capNeed(`${f.value} ${mpnOf(f.props)}`.toUpperCase())) {
    const g = regulatorNets(board, f, isGnd, padRoles(board, f)), known = [g?.inp, g?.out].filter((n): n is number => n !== undefined)
    for (const n of new Set(known.length ? known : netsOf(f).filter(n => !isGnd(n)))) regAt.set(n, [...(regAt.get(n) ?? []), f.ref])
    const need = capNeed(`${f.value} ${mpnOf(f.props)}`.toUpperCase())
    for (const [n, x] of [[g?.inp, need?.inp], [g?.out, need?.out]] as const) if (n && x && x > (needAt.get(n)?.f ?? 0)) needAt.set(n, { f: x, ref: f.ref, ...(need!.real ? { real: true as const } : {}), src: need!.src })
  }
  /** Versorgungsnetze eines ICs aus den Pin-Namen (VCC, VDD, …) bzw. Pin-Typ power_in mit Spannung > 0. */
  const supplies = (f: Footprint) => {
    const ours = new Set(pinSupplies(board, f, netsOf(f)))
    const by = (t: (i: { name: string; type: string }, n: number) => boolean) => [...new Set(f.pads.filter(p => { const i = pinOf(f, p); return p.net && i && !isGnd(p.net) && ours.has(p.net) && t(i, p.net) }).map(p => p.net))]
    const main = by(i => SUPPLY_NAME.test(i.name))
    return main.length ? main : by((i, n) => SUPPLY_ALT.test(i.name) || i.type === 'power_in' && (v(n) ?? 0) > 0)
  }
  const add = (severity: Finding['severity'], rule: string, title: string, detail: string, source: string, refs: string[], at?: Vec2) => out.push({ severity, category: 'Schaltung', rule, title, detail, source, refs, at })

  // ---------- 1) MLCC: wirksame Kapazität unter Gleichspannung ----------
  {
    const groups = new Map<string, { refs: string[]; at: Vec2; c: number; size: CaseSize; diel: Dielectric; assumed: boolean; u: number; r: number; rated?: number; reg: string[]; nets: string; nn: number[] }>()
    for (const f of parts) {
      if (prefix(f) !== 'C' || isTantal(f) || isElko(f)) continue
      const c = faradOf(f), size = caseSize(f), nets = netsOf(f)
      // Unter 1 µF stützt der Kondensator nur schnelle Störungen, dort zählt der genaue Wert nicht
      if (!c || c < 0.9e-6 || !size || nets.length !== 2) continue
      const d = dielectricOf(f)
      if (d === 'C0G' || d === 'other') continue
      const va = v(nets[0]), vb = v(nets[1])
      if (va === undefined || vb === undefined) continue
      const u = Math.abs(va - vb), diel = d ?? 'X5R', r = mlccRetention(c, size, diel, u)
      if (r === undefined || r >= 0.5) continue
      const reg = [...new Set(nets.flatMap(n => regAt.get(n) ?? []))]
      // Der Bedarf eines Reglers gilt für sein Netz: Dort zählt jedes Netz für sich
      const pair = [...nets].sort((p, q) => p - q), key = `${c}|${size}|${diel}|${d ? '' : '?'}|${u.toFixed(2)}|${reg.join(',')}|${nets.some(n => needAt.has(n)) ? pair.join() : ''}`, where = nets.map(name).join('–')
      const g = groups.get(key) ?? { refs: [], at: f.at, c, size, diel, assumed: !d, u, r, rated: ratedVolts(f)?.v, reg, nets: where, nn: nets }
      if (!g.nets.split(', ').includes(where)) g.nets += `, ${where}`
      g.refs.push(f.ref); groups.set(key, g)
    }
    /** wirksame Kapazität aller Kondensatoren von n nach Masse oder zum Fuß end des Reglers; undefined, wenn eine davon nicht zu beurteilen ist */
    const eff = (n: number, end: number) => {
      let sum = 0
      for (const f of new Set(on(n).map(x => x.f))) {
        const m = netsOf(f); if (prefix(f) !== 'C' || m.length !== 2) continue
        const o = m.find(x => x !== n)!; if (o !== end && !isGnd(o)) continue
        const c = faradOf(f), size = caseSize(f), d = dielectricOf(f); if (!c) return undefined
        sum += isTantal(f) || isElko(f) || d === 'C0G' || d === 'other' || !size ? c : c * (mlccRetention(c, size, d ?? 'X5R', Math.abs((v(n) ?? 0) - (v(o) ?? 0))) ?? 1)
      }
      return sum
    }
    for (const g of groups.values()) {
      const need = g.nn.map(n => needAt.get(n) && { ...needAt.get(n)!, have: eff(n, g.nn.find(m => m !== n)!) }).find(x => x), short = need?.have !== undefined && need.have < (need.real ? need.f : need.f / 2)
      const who = g.refs.length > 1 ? `${g.refs.slice(0, 4).join(', ')}${g.refs.length > 4 ? ' …' : ''}` : g.refs[0]
      const pct = Math.round(g.r * 100), bigger = BIGGER[g.size]
      const big = bigger ? mlccRetention(g.c, bigger, g.diel, g.u) : undefined
      // Gewarnt wird, wenn der bekannte Bedarf des Reglers verfehlt ist. Ist er nicht hinterlegt, sagt der Hinweis das; ein Verlust allein ist kein Fehler
      add(short ? 'warn' : 'info', 'mlcc-dc-bias', `${who}: ${fmtC(g.c)} ${g.size} behält bei ${de(g.u)} V nur etwa ${pct} %`,
        `Keramikkondensatoren der Klasse 2 verlieren unter Gleichspannung Kapazität. Richtwert für ${g.size} ${g.diel}${g.assumed ? ' (Dielektrikum nicht angegeben – X5R angenommen, ungünstigster der üblichen Typen)' : ''}${g.rated ? `, ${de(g.rated, 1)} V Nennspannung` : ''} an ${g.nets}: wirksam etwa ${fmtC(g.c * g.r)} statt ${fmtC(g.c)} (bei 25 °C, ohne Toleranz und Alterung).` +
        (need?.have !== undefined ? ` Der Regler ${need.ref} braucht dort ${fmtC(need.f)} (${need.src}); mit allen Kondensatoren des Netzes sind etwa ${fmtC(need.have)} wirksam${short ? `, ${need.real ? 'also weniger als verlangt.' : 'also weniger als die Hälfte: Die Regelung kann schwingen.'}` : '.'}`
          : g.reg.length ? ` Der Kondensator sitzt am Regler ${g.reg.join(', ')}. Dessen Mindestkapazität ist hier nicht hinterlegt und nicht geprüft; sie muss nach dem Verlust noch erreicht werden.` : ` In einem Filter steigt die Eckfrequenz im selben Verhältnis (hier etwa auf das ${de(1 / g.r, 1)}-Fache).`) +
        ` Abhilfe: größere Bauform${bigger && big ? ` (${bigger}: Richtwert etwa ${Math.round(big * 100)} %)` : ''}, höhere Nennspannung, mehrere Kondensatoren parallel – und den genauen Wert in der Gleichspannungskennlinie des Herstellers (Murata SimSurfing, TDK SEAT, Samsung) für die Teilenummer nachsehen.`,
        'Richtwert-Modell R = 1/(1 + (E*/E₀)ⁿ), E* = U·√(C/V_Gehäuse), angepasst an Gleichspannungskennlinien von Murata (SimSurfing) und KYOCERA AVX (SpiCAT) – switchmode.io „MLCC DC Bias Derating"; Gehäusemaße Murata GRM (größte Standarddicke). Schwelle 50 % Restkapazität.',
        g.refs, g.at)
    }
  }

  // ---------- 2) Rückspeisung über Eingangs-Schutzdioden (geschaltete Versorgung) ----------
  {
    const switched = new Map<number, string>()
    const driverOn = (n: number, not: Footprint) => on(n).some(x => x.f !== not && (isIC(x.f) || prefix(x.f) === 'Q') && (() => { const i = pinOf(x.f, x.pad); return !i?.type || DRIVES.has(i.type) })())
    for (const f of parts) {
      // Regler mit EN-Pin, den ein anderer Baustein treibt
      if (isReg(f)) {
        const en = f.pads.find(p => /^(EN|CE|ON\/?OFF|SHDN|ENABLE)$/.test(pinOf(f, p)?.name ?? ''))
        const outs = f.pads.filter(p => p.net && /^(OUT|VOUT|VO|OUTPUT)$/.test(pinOf(f, p)?.name ?? '')).map(p => p.net)
        if (en?.net && v(en.net) === undefined && outs.length && driverOn(en.net, f)) for (const n of outs) switched.set(n, `${f.ref} wird über EN (${name(en.net)}) geschaltet`)
      }
      // P-Kanal-MOSFET als High-Side-Schalter mit getriebenem Gate
      if (prefix(f) === 'Q' || prefix(f) === 'T') {
        const seed = findSeed(f.value, f.props.LibRef ?? '', f.lib)
        const pch = seed?.cls === 'mosfet' ? seed.channel === 'P' : /PMOS|P-?CH|P-?Kanal/i.test(`${f.value} ${f.lib}`)
        if (!pch) continue
        let g = f.pads.find(p => /^(G|GATE)$/.test(pinOf(f, p)?.name ?? '')), s = f.pads.find(p => /^(S|SOURCE)$/.test(pinOf(f, p)?.name ?? '')), d = f.pads.find(p => /^(D|DRAIN)$/.test(pinOf(f, p)?.name ?? ''))
        // Pins ohne Namen (Symbol nummeriert nur 1/2/3): Belegung aus der Bauteildatenbank, bei drei Pads sonst SOT-23: 1 = G, 2 = S, 3 = D
        if (!g && !s && !d && seed && f.pads.every(p => { const nm = pinOf(f, p)?.name ?? ''; return !nm || nm === p.num || /^\d+$/.test(nm) })) {
          const po = pinoutFor(seed, f.lib.split(':').pop() ?? '')?.pins ?? (f.pads.length === 3 ? ['G', 'S', 'D'] : [])
          ;[g, s, d] = ['G', 'S', 'D'].map(k => f.pads.find(p => p.num === String(po.indexOf(k) + 1)))
        }
        if (!g?.net || !s?.net || !d?.net || s.net === d.net || !((v(s.net) ?? 0) > 0) || v(g.net) !== undefined) continue
        if (on(g.net).some(x => x.f !== f && (isIC(x.f) || prefix(x.f) === 'Q'))) switched.set(d.net, `${f.ref} (P-Kanal) schaltet ${name(s.net)} durch`)
      }
    }
    // Weitergabe über Sicherungen, Ferrite, Spulen, 0-Ω-Brücken und nachgeschaltete Regler
    for (let changed = true, pass = 0; changed && pass < 20; pass++) {
      changed = false
      for (const f of parts) {
        const ns = netsOf(f)
        const two = ns.length === 2 && (/^(F|FB|L)$/.test(prefix(f)) || ((prefix(f) === 'R' || prefix(f) === 'JP') && (ohm(f) ?? 1) <= 0.5))
        if (two) for (const [a, b] of [[ns[0], ns[1]], [ns[1], ns[0]]]) if (switched.has(a) && !switched.has(b) && !isGnd(b)) { switched.set(b, switched.get(a)!); changed = true }
        if (isReg(f)) {
          const ins = f.pads.filter(p => p.net && /^(IN|VIN|VI|INPUT)$/.test(pinOf(f, p)?.name ?? '')).map(p => p.net)
          const from = ins.find(n => switched.has(n))
          if (from) for (const p of f.pads) if (p.net && /^(OUT|VOUT|VO|OUTPUT)$/.test(pinOf(f, p)?.name ?? '') && !switched.has(p.net)) { switched.set(p.net, switched.get(from)!); changed = true }
        }
      }
    }
    const alwaysOn = (n: number) => (v(n) ?? 0) > 0 && !switched.has(n)
    if (switched.size) for (const x of parts) {
      if (!isIC(x) || isReg(x) || LEVEL_SHIFTER.test(allText(x))) continue
      const xs = supplies(x)
      if (!xs.length || !xs.every(n => switched.has(n))) continue
      if (/74LVC|74AUP|LVC1G|AUP1G/i.test(allText(x))) continue // Eingänge mit Ioff (partial power-down) sind dafür ausgelegt
      const hits: string[] = [], refs = new Set<string>([x.ref])
      for (const p of x.pads) {
        const i = pinOf(x, p)
        if (!p.net || !i || xs.includes(p.net) || v(p.net) !== undefined || /power/.test(i.type) || i.type === 'no_connect') continue
        for (const y of on(p.net)) {
          if (y.f === x) continue
          if (isIC(y.f) && !isReg(y.f) && !LEVEL_SHIFTER.test(allText(y.f))) {
            const ys = supplies(y.f), yi = pinOf(y.f, y.pad)
            if (ys.length && ys.every(alwaysOn) && yi && DRIVES.has(yi.type)) { hits.push(`${name(p.net)} (${x.ref} Pin ${i.name || p.num}) wird von ${y.f.ref} an ${name(ys[0])} getrieben`); refs.add(y.f.ref) }
          } else if (prefix(y.f) === 'R') {
            const r = ohm(y.f), up = other(y.f, p.net).find(alwaysOn)
            if (r && r > 0.5 && up) { hits.push(`${name(p.net)} (${x.ref} Pin ${i.name || p.num}) hat ${y.f.ref} (${fmtR(r)}) nach ${name(up)} – höchstens ${fmtI(v(up)! / r)}`); refs.add(y.f.ref) }
          }
        }
      }
      if (hits.length) add('warn', 'backfeed', `${x.ref}: Rückspeisung über Eingangs-Schutzdioden möglich`,
        `${x.ref} wird nur aus ${xs.map(name).join(', ')} versorgt; ${switched.get(xs[0])}. Ist diese Versorgung aus, liegt an Pins von ${x.ref} trotzdem Spannung: ${[...new Set(hits)].slice(0, 6).join('; ')}. Der Strom fließt über die Schutzdioden der Eingänge in die abgeschaltete Versorgung – der Baustein läuft halb an, die Schiene „schwebt" und der Akku wird im Aus-Zustand belastet. Abhilfe: treibende Pins bei abgeschalteter Versorgung auf Low oder als Eingang schalten, Pull-ups an die geschaltete Schiene legen, Serienwiderstände so wählen, dass der Strom unter dem im Datenblatt zulässigen Klemmstrom bleibt, oder einen Baustein mit Ioff-Eingängen (z. B. 74LVC) dazwischen setzen.`,
        'Absolute Grenzwerte der Datenblätter: Eingangsspannung höchstens VCC + 0,3…0,5 V, darüber leiten die Klemmdioden (z. B. Microchip ATmega328P: −0,5 V bis VCC + 0,5 V; Nexperia 74HC: Klemmstrom IIK ab VI > VCC + 0,5 V); Logik mit „Ioff/partial power-down" ist für abgeschaltete Versorgung ausgelegt (Nexperia/TI 74LVC).',
        [...refs], x.at)
    }
  }

  // ---------- 3) Logikpegel zwischen unterschiedlichen Versorgungen ----------
  {
    const seen = new Set<string>()
    for (const [n, list] of onNet) {
      if (v(n) !== undefined) continue
      for (const rx of list) {
        if (!isIC(rx.f) || LEVEL_SHIFTER.test(allText(rx.f))) continue
        const ri = pinOf(rx.f, rx.pad)
        if (!ri || !(ri.type === 'input' || ri.type === 'bidirectional') || /^(RESET|XTAL\d?|AREF)$/.test(ri.name)) continue
        const rs = supplies(rx.f).map(m => v(m)!).filter(x => x > 0)
        if (rs.length !== 1) continue
        const fam = inputFamily(`${rx.f.value} ${rx.f.props.LibRef ?? ''} ${mpnOf(rx.f.props)}`, rs[0])
        if (!fam) continue
        for (const dr of list) {
          if (dr.f === rx.f || !isIC(dr.f) || LEVEL_SHIFTER.test(allText(dr.f))) continue
          const di = pinOf(dr.f, dr.pad)
          if (!di || !DRIVES.has(di.type) || (ri.type === 'bidirectional' && di.type !== 'output')) continue
          // Hat der Treiber eine eigene Versorgung für seine Pins, bestimmt sie den High-Pegel, nicht der Analogteil
          const io = ioNets(board, dr.f), ds = (io.size ? [...io] : supplies(dr.f)).map(m => v(m) ?? 0).filter(x => x > 0)
          if (!ds.length) continue
          const vd = Math.max(...ds), key = `${dr.f.ref}>${rx.f.ref}@${n}`
          if (seen.has(key)) continue
          const pullUp = list.some(x => prefix(x.f) === 'R' && other(x.f, n).some(m => (v(m) ?? 0) >= fam.vih))
          if (vd < fam.vih && !pullUp) {
            seen.add(key)
            add('warn', 'logic-level', `${dr.f.ref} (${de(vd)} V) → ${rx.f.ref} (${fam.fam} an ${de(rs[0])} V): High wird nicht sicher erkannt`,
              `Auf ${name(n)} treibt ${dr.f.ref} (Pin ${di.name}) einen Eingang von ${rx.f.ref} (Pin ${ri.name}). ${dr.f.ref} wird mit ${de(vd)} V versorgt – sein High-Pegel kann nicht höher liegen. ${fam.fam} an ${de(rs[0])} V verlangt für High mindestens ${de(fam.vih, 2)} V. Das kann im Labor funktionieren, liegt aber außerhalb der Spezifikation und fällt mit Temperatur, Last oder Charge aus. Abhilfe: Pegelwandler bzw. einen Baustein mit TTL-Schwellen (z. B. 74HCT/74AHCT, VIH 2,0 V) an ${de(rs[0])} V dazwischen, oder ${rx.f.ref} mit der niedrigeren Spannung versorgen.`,
              fam.src, [dr.f.ref, rx.f.ref], rx.pad.at)
          } else if (fam.maxIn !== undefined && vd > fam.maxIn) {
            seen.add(key)
            add('warn', 'logic-level', `${dr.f.ref} (${de(vd)} V) → ${rx.f.ref} (${fam.fam} an ${de(rs[0])} V): Eingang über VCC + 0,5 V`,
              `Auf ${name(n)} kann ${dr.f.ref} bis ${de(vd)} V ausgeben; der Eingang von ${rx.f.ref} (Pin ${ri.name}) verträgt höchstens ${de(fam.maxIn, 1)} V, darüber leitet die Schutzdiode in dessen Versorgung. Abhilfe: Pegelwandler, Spannungsteiler oder ein Baustein mit 5-V-toleranten Eingängen (z. B. 74LVC, 74AHC).`,
              fam.src, [dr.f.ref, rx.f.ref], rx.pad.at)
          }
        }
      }
    }
  }

  // ---------- 6) 0-Ω-Brücken und Verlustleistung kleiner Widerstände ----------
  {
    const cur = netCurrents(board)
    for (const f of parts) {
      if (prefix(f) !== 'R') continue
      const r = ohm(f), size = caseSize(f), ns = netsOf(f)
      if (r === undefined || !size || ns.length !== 2) continue
      const y = YAGEO_RC[size]
      const ia = cur.get(ns[0])?.current, ib = cur.get(ns[1])?.current
      const i = ia !== undefined && ib !== undefined ? Math.min(ia, ib) : undefined // nur wenn beide Seiten einen Strom tragen
      const byClass = cur.get(ns[0])?.from === 'class' || cur.get(ns[1])?.from === 'class'
      if (r <= 0.05) { // Brücke (Yageo: Jumper < 50 mΩ)
        if (i === undefined) continue
        if (i > y.jRated) add(i > y.jMax && !byClass ? 'error' : 'warn', 'jumper-current', `${f.ref}: 0-Ω-Brücke ${size} mit ${de(i, 2)} A`, `${f.ref} verbindet ${name(ns[0])} und ${name(ns[1])}; für beide Netze sind mindestens ${de(i, 2)} A angegeben${byClass ? ' (aus der Netzklasse – ob dieser Strom wirklich über die Brücke fließt, bitte prüfen)' : ''}. Eine ${size}-Brücke ist für ${de(y.jRated, 1)} A Dauerstrom ausgelegt (Höchststrom ${de(y.jMax, 1)} A). Abhilfe: größere Bauform (${size === '0805' || size === '1206' || size === '1210' ? 'Hochstrom-Brücke, z. B. Yageo PA-Reihe' : '0805: 2 A, 1206: 2 A'}), zwei Brücken parallel oder eine Lötbrücke bzw. Kupferverbindung.`, YAGEO_SRC, [f.ref], f.at)
        continue
      }
      const pr = ratedFromValue(f.value) ?? y.p
      if (!pr) continue
      const va = v(ns[0]), vb = v(ns[1])
      let p: number | undefined, how = '', guess = false
      // Ein Schaltknoten springt: Seine höchste Spannung ist keine Dauerspannung am Widerstand
      const pulsed = ns.some(n => volts.get(n)?.sources.some(q => q.kind === 'schaltknoten'))
      if (pulsed) continue   // steht in derating.ts unter „nicht geprüft"
      if (va !== undefined && vb !== undefined && va !== vb) { const u = Math.abs(va - vb); p = u * u / r; how = `${de(u, 2)} V über ${fmtR(r)}: P = U²/R` }
      else if (i !== undefined) {
        // Der Strom steht am Netz, nicht am Widerstand. Er gilt nur für einen Messwiderstand in der Leitung: höchstens 1 Ω und ein
        // Spannungsfall bis 10 % der Schiene (ohne bekannte Spannung bis 0,5 V). Ein Pull-up an einer 5-A-Schiene führt diesen Strom nie.
        const rail = Math.max(Math.abs(va ?? 0), Math.abs(vb ?? 0))
        if (r <= 1 && i * r <= (rail > 0 ? 0.1 * rail : 0.5)) { p = i * i * r; guess = true; how = `${de(i, 2)} A (Strom der beiden Netze) durch ${fmtR(r)}: P = I²·R` }
      }
      if (p === undefined) continue
      if (p > pr && guess) add('warn', 'resistor-power', `${f.ref}: bis ${sig(p * 1e3)} mW bei ${sig(pr * 1e3)} mW Nennleistung (${size})`, `${how} = ${sig(p * 1e3)} mW. Fließt der ganze Strom der Netze durch ${f.ref}, ist er überlastet. Abhilfe: größere Bauform oder mehrere Widerstände parallel.`, YAGEO_SRC, [f.ref], f.at)
      else if (p > pr) add('error', 'resistor-power', `${f.ref}: ${sig(p * 1e3)} mW bei ${sig(pr * 1e3)} mW Nennleistung (${size})`, `${how} = ${sig(p * 1e3)} mW. Der Widerstand ist überlastet und brennt durch oder driftet. Abhilfe: größere Bauform, höherer Widerstandswert oder mehrere Widerstände in Reihe/parallel.`, YAGEO_SRC, [f.ref], f.at)
      else if (p > pr * 0.5) add('warn', 'resistor-power', `${f.ref}: zu ${Math.round(p / pr * 100)} % ausgelastet (${size})`, `${how} = ${sig(p * 1e3)} mW bei ${sig(pr * 1e3)} mW Nennleistung (gilt bis 70 °C Umgebung, darüber weniger). Richtwert für Dauerbetrieb: höchstens 50 %. Abhilfe: nächstgrößere Bauform oder Wert anpassen.`, YAGEO_SRC, [f.ref], f.at)
    }
  }

  // ---------- 7) Schottky-Sperrstrom über Temperatur ----------
  {
    const schottky = (f: Footprint) => prefix(f) === 'D' && f.pads.filter(p => isPin(p)).length === 2 && /SS\d|1N58|BAT\d|MBR|SB\d|SK\d|B5819|PMEG|RB\d|schottky/i.test(`${f.value} ${f.lib}`)
    const batt = new Set<number>()
    for (const f of parts) if (prefix(f) === 'BT' || /battery|akku|li-?ion|lipo|18650/i.test(`${f.value} ${f.lib}`)) {
      const plus = f.pads.find(p => /^\+|POS/.test(pinOf(f, p)?.name ?? '')) ?? f.pads.find(p => p.num === '1')
      if (plus?.net) batt.add(plus.net)
    }
    board.nets.forEach((nm, n) => { if (n && /^\/?(VBAT|V_BAT|BAT\+?|BATT\+?|AKKU\+?)$/i.test(nm)) batt.add(n) })
    const known = (f: Footprint) => /1N581[789]/i.test(f.value) ? ' Vishay 1N5817–1N5819 (Dok. 88525, nachgelesen 2026-12-25): bis 1 mA bei 25 °C und 10 mA bei 100 °C, jeweils bei Nennsperrspannung.' : /BAT54/i.test(f.value) ? ' BAT54 (Nexperia, allgemeine Kenntnis, Datenblatt nicht nachgelesen): bis 2 µA bei 25 V und 25 °C.' : ''
    const src = 'Richtwert: Sperrstrom von Schottky-Dioden verdoppelt sich etwa alle 10 K (25 → 65 °C ≈ Faktor 16); maßgeblich ist die Kurve IR über Temperatur im Datenblatt der Diode. Vergleich Silizium: 1N4148 IR ≤ 25 nA bei 20 V, 25 °C (Vishay-Datenblatt).'
    for (const f of parts) {
      if (!schottky(f)) continue
      const two = f.pads.filter(p => isPin(p)), named = (re: RegExp) => two.find(p => re.test(pinOf(f, p)?.name ?? '') || re.test(p.num.toUpperCase()))
      let k = named(CATHODE), a = named(ANODE)
      const assumed = !k && !a   // Pad 1 = Kathode gilt für KiCad-Footprints, nicht für jede Bibliothek
      if (assumed) { k = two.find(p => p.num === '1'); a = two.find(p => p.num === '2') } else { k ??= two.find(p => p !== a); a ??= two.find(p => p !== k) }
      if (!k?.net || !a?.net || k.net === a.net) continue
      // a) hochohmiger Knoten an einem MOSFET-Gate (z. B. Selbsthaltung/Power-Latch)
      for (const n of [k.net, a.net]) {
        if (v(n) !== undefined) continue
        const rs = on(n).filter(x => prefix(x.f) === 'R').map(x => ohm(x.f) ?? 0)
        const gate = on(n).some(x => (prefix(x.f) === 'Q' || prefix(x.f) === 'T') && (pinOf(x.f, x.pad)?.name === 'G' || x.pad.num === '1'))
        if (!gate || !rs.length || Math.min(...rs) < 100e3 || on(n).some(x => isIC(x.f))) continue
        const rmax = Math.max(...rs)
        add('warn', 'schottky-leak', `${f.ref}: Schottky an hochohmigem Gate-Knoten ${name(n)}`,
          `${f.ref} (${f.value}) hängt an ${name(n)}, das nur über ${fmtR(Math.min(...rs))}${rs.length > 1 ? ` bis ${fmtR(rmax)}` : ''} festgelegt ist und ein MOSFET-Gate steuert. Schon ${fmtI(1 / rmax)} Sperrstrom verschieben den Knoten über ${fmtR(rmax)} um 1 V. Schottky-Sperrströme steigen mit der Temperatur stark an (Richtwert: Faktor 16 von 25 auf 65 °C).${known(f)} Bei Sommerhitze kann der MOSFET so ungewollt einschalten. Abhilfe: Silizium-Kleinsignaldiode (z. B. 1N4148) statt Schottky, Widerstände am Knoten verkleinern, oder den Sperrstrom bei der höchsten Betriebstemperatur aus dem Datenblatt nachrechnen.`,
          src, [f.ref], f.at)
      }
      // b) Kathode am Akku, Anode an einer Quelle, die wegfallen kann → Sperrstrom entlädt den Akku
      if (batt.has(k.net) && !batt.has(a.net) && !isGnd(a.net))
        add('info', 'schottky-leak', `${f.ref}: Schottky-Sperrstrom entlädt ${name(k.net)}`,
          `${f.ref} (${f.value}) speist den Akku an ${name(k.net)} aus ${name(a.net)}${assumed ? ' (Pad 1 als Kathode angenommen, die Anschlüsse haben keine Namen)' : ''}. Fehlt die Quelle (Nacht, Stecker gezogen), ist die Diode gesperrt und ihr Sperrstrom fließt dauerhaft aus dem Akku – bei Wärme rund 16-mal so viel wie bei 25 °C (Richtwert).${known(f)} Für Geräte mit langer Standzeit: Sperrstrom bei der höchsten Betriebstemperatur aus dem Datenblatt mit der Akku-Kapazität verrechnen, sonst Diode mit kleinem Sperrstrom oder idealen Dioden-Baustein (MOSFET-Steuerung) wählen.`,
          src, [f.ref], f.at)
    }
  }

  // ---------- 8) Tantal an Steckereingängen ----------
  {
    const isConn = (f: Footprint) => /^(J|P|CN|USB|X)$/.test(prefix(f)) && !/crystal|quarz|resonator/i.test(f.lib)
    const hop = (n: number) => [n, ...on(n).filter(x => netsOf(x.f).length === 2 && (/^(F|FB|L)$/.test(prefix(x.f)) || (prefix(x.f) === 'R' && (ohm(x.f) ?? 1) <= 0.5))).flatMap(x => other(x.f, n))]
    for (const f of parts) {
      if (prefix(f) !== 'C' || !isTantal(f) || /polymer|T52\d|T53\d|T54\d|TCJ|TCM|TCQ|TCN|POSCAP|TPE|T55/i.test(`${allText(f)} ${mpnOf(f.props)}`)) continue
      const ns = netsOf(f), plus = ns.find(n => (v(n) ?? 0) > 0), minus = ns.find(n => n !== plus)
      if (!plus || minus === undefined || !isGnd(minus)) continue
      const conn = hop(plus).flatMap(n => on(n).filter(x => isConn(x.f)).map(x => x.f.ref))
      if (!conn.length) continue
      const u = v(plus)!, rated = ratedVolts(f)?.v
      if (rated && u <= rated * 0.5) continue
      add('warn', 'tantal-hotplug', `${f.ref}: MnO2-Tantal am Steckereingang ${name(plus)}`,
        `${f.ref} (${f.value}) liegt an ${name(plus)} (${de(u)} V) direkt hinter ${[...new Set(conn)].join(', ')}. Beim Einstecken lädt ihn ein Stromstoß, den nur Kabel und Stecker begrenzen – MnO2-Tantal fällt dabei bevorzugt mit Kurzschluss aus, oft mit Brand. ${rated ? `Nennspannung ${de(rated, 1)} V, also ${Math.round(u / rated * 100)} % ausgenutzt; empfohlen sind höchstens 50 %.` : 'Die Nennspannung steht nicht im Wert – ob die geforderte Halbierung eingehalten ist, lässt sich nicht prüfen.'} Kein Polymer-Typ erkannt (Teilenummer oder „Polymer" im Wert fehlt). Abhilfe: Tantal-Polymer, Keramik oder Aluminium-Elko; bleibt es MnO2-Tantal, mindestens die doppelte Nennspannung wählen und den Einschaltstrom begrenzen.`,
        'KYOCERA AVX, J. Gill/T. Zednicek: „Voltage Derating Rules for Solid Tantalum and Niobium Capacitors" (MnO2-Tantal in niederohmigen Schaltungen: mindestens 50 % Spannungsderating); KEMET „Application Notes for Tantalum Capacitors" (Spannungsderating und Einschaltstrom). Polymer-Erkennung über Teilenummern KEMET T52x/T53x/T54x, AVX TCJ/TCM/TCQ/TCN, Panasonic POSCAP/TPE, Vishay T55.',
        [f.ref, ...new Set(conn)], f.at)
    }
  }
  return out
}
