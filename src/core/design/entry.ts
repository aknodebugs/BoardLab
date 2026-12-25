// Eingangsstufe hinter der Klemme: Verpolschutz und Schaltregler, die den Stoß hinter der Schutzdiode aushalten.
// Eine TVS begrenzt nicht auf ihre Sperrspannung, sondern auf die Klemmspannung (SMAJ28CA an 24 V: 45,4 V). Alles am Eingang muss
// diese Spannung vertragen; der Verpolschutz-MOSFET bei einem negativen Stoß sogar Klemmspannung plus Betriebsspannung, weil die
// Kondensatoren hinter ihm geladen sind. Hier wird danach ausgewählt und der Strom über die Erwärmung gerechnet.
import type { BlockPart, CircuitBlock } from '../schematic/blocks'
import { surgeVolts } from './extras'
import { COOL_CM2, DT_MAX, pfetRth, RDS_HOT } from './loads'

const R = 'Resistor_SMD:R_0603_1608Metric', C6 = 'Capacitor_SMD:C_0603_1608Metric', C12 = 'Capacitor_SMD:C_1210_3225Metric'
const de = (v: number, d = 1) => (Math.round(v * 10 ** d) / 10 ** d).toString().replace('.', ',')

// ---------- Verpolschutz ----------
export interface RevFet {
  type: string; symbol: string; footprint: string; lcsc: string
  /** Grenzen Drain-Source und Gate-Source (V, Betrag), RDS(on) höchstens bei 10 V und 4,5 V (Ω) */
  vds: number; vgs: number; rds10: number; rds45: number
  /** Sperrschicht–Umgebung (K/W) in dieser Anwendung */
  rth: number
  /** mehrere parallel erlaubt (nur im DPAK sinnvoll) */
  parallel: boolean
  source: string
}
const DPAK = 'Package_TO_SOT_SMD:TO-252-2'
/** P-Kanal-MOSFETs des Baukastens nach Spannung. Bestand bei LCSC am 25.12.2026: 1014, 3503 und 1606 Stück (die drei im DPAK). */
export const REV_FETS: RevFet[] = [
  { type: 'AO3401A', symbol: 'Transistor_FET:AO3401A', footprint: 'Package_TO_SOT_SMD:SOT-23', lcsc: 'C15127', vds: 30, vgs: 12, rds10: 0.05, rds45: 0.06, rth: 125, parallel: false, source: 'AOS AO3401A Rev. 3.1' },
  { type: 'SUD50P04-08', symbol: 'Transistor_FET:SUD50P04-08', footprint: DPAK, lcsc: 'C506582', vds: 40, vgs: 20, rds10: 0.0081, rds45: 0.0117, rth: pfetRth(), parallel: true, source: 'Vishay 65594 Rev. B' },
  { type: 'SQD50P06-15L', symbol: 'Transistor_FET:Q_PMOS_GDS', footprint: DPAK, lcsc: 'C3281500', vds: 60, vgs: 20, rds10: 0.0155, rds45: 0.02, rth: pfetRth(), parallel: true, source: 'Vishay 69098 Rev. E' },
  { type: 'SQD50P08-25L', symbol: 'Transistor_FET:Q_PMOS_GDS', footprint: DPAK, lcsc: 'C5334380', vds: 80, vgs: 20, rds10: 0.025, rds45: 0.031, rth: pfetRth(), parallel: true, source: 'Vishay 72217 Rev. B' }
]
/** Höchstens so viele MOSFETs parallel – darüber wird der Eingang geteilt oder extern geschützt. */
export const REV_PARALLEL = 4

export interface RevDesign {
  fet: RevFet; n: number
  /** Z-Diode 10 V zwischen Gate und Source */
  clamp: boolean
  /** höchste Spannung hinter der TVS und am gesperrten MOSFET (V) */
  surge: number; vds: number
  /** Strom gesamt und je MOSFET (A), RDS(on) am kleinsten Eingang (Ω), Verlust je MOSFET (W), Erwärmung (K) */
  amps: number; each: number; rds: number; loss: number; dT: number
  /** Dauerstrom, den die Anordnung trägt (A) */
  max: number
  /** Grund, warum es so nicht geht */
  problem?: string
}
/** Gate-Klemmung, RDS(on) am kleinsten Eingang und Dauerstrom eines MOSFETs bei DT_MAX Erwärmung */
function rate(fet: RevFet, vMin: number, surge: number) {
  const clamp = surge > fet.vgs, vgs = clamp ? Math.min(10, vMin) : vMin
  const rds = vgs >= 10 ? fet.rds10 : fet.rds45 - (fet.rds45 - fet.rds10) * Math.max(0, vgs - 4.5) / 5.5
  return { clamp, rds, one: Math.sqrt(DT_MAX / (fet.rth * rds * RDS_HOT)) }
}
/** Verpolschutz für einen Eingang vMin–vMax (V) und den ganzen Eingangsstrom amps (A). */
export function revpolDesign(vMin: number, vMax: number, amps: number): RevDesign {
  const surge = surgeVolts(vMax), vds = surge + vMax
  const calc = (fet: RevFet): RevDesign => {
    const { clamp, rds, one } = rate(fet, vMin, surge), n = fet.parallel ? Math.max(1, Math.ceil(amps / one - 1e-9)) : 1
    const each = amps / n, loss = each * each * rds * RDS_HOT
    return { fet, n, clamp, surge, vds, amps, each, rds, loss, dT: loss * fet.rth, max: one * (fet.parallel ? REV_PARALLEL : 1) }
  }
  const fit = REV_FETS.filter(f => f.vds >= vds).map(calc)
  const best = fit.find(d => d.n === 1 && d.amps <= d.max + 1e-9) ?? fit.filter(d => d.fet.parallel).sort((a, b) => a.n - b.n)[0]
  if (!best) return { ...calc(REV_FETS[REV_FETS.length - 1]), problem: `Verpolschutz: Bei ${de(vMax)} V Eingang müsste der MOSFET ${de(vds, 0)} V sperren (Klemmspannung der TVS plus Betriebsspannung); im Baukasten gibt es P-Kanal-Typen bis ${REV_FETS[REV_FETS.length - 1].vds} V.` }
  if (best.n > REV_PARALLEL) return { ...best, problem: `Verpolschutz: ${de(amps, 1)} A Eingangsstrom bei ${de(vMax)} V bräuchten ${best.n} MOSFETs ${best.fet.type} parallel; vorgesehen sind höchstens ${REV_PARALLEL} (zusammen ${de(best.max, 1)} A). Weniger Strom je Platine einplanen oder die Lasten auf zwei Einspeisungen aufteilen.` }
  return best
}
/** Größter Eingangsstrom (A), den der Verpolschutz bei diesem Eingang trägt. */
export const revpolMaxAmps = (vMin: number, vMax: number): number => {
  const surge = surgeVolts(vMax)
  return Math.max(0, ...REV_FETS.filter(f => f.vds >= surge + vMax).map(f => rate(f, vMin, surge).one * (f.parallel ? REV_PARALLEL : 1)))
}

export function revpolBlock(d: RevDesign): CircuitBlock {
  const f = d.fet, ks = Array.from({ length: d.n }, (_, i) => i ? `Q${i + 1}` : 'Q'), sot = f.type === 'AO3401A', pitch = 8
  const x = sot ? -3.5 : -8.6
  const parts: BlockPart[] = [
    ...ks.map((key, i): BlockPart => ({ key, symbol: f.symbol, value: f.type, footprint: f.footprint, lcsc: f.lcsc, at: [i * 10, 0], board: [0, i * pitch, 0] })),
    { key: 'R', symbol: 'Device:R', value: d.clamp ? '47k' : '10k', footprint: R, lcsc: d.clamp ? 'C25819' : 'C25804', at: [-6, 4], board: [x, 0, 90] },
    ...(d.clamp ? [{ key: 'D', symbol: 'Device:D_Zener', value: 'BZT52C10', footprint: 'Diode_SMD:D_SOD-123', lcsc: 'C19077408', at: [-10, 4], rot: 90, board: sot ? [0, 3.8, 0] : [x - 2, 0, 90] } as BlockPart] : [])
  ]
  const many = d.n > 1 ? `${d.n} × ` : ''
  return {
    id: d.clamp ? 'revpol_z' : 'revpol', title: `Verpolschutz (${many}P-MOSFET ${f.type}, ${f.vds} V)`,
    descr: `${d.n > 1 ? `${d.n} P-Kanal-MOSFETs parallel` : 'P-Kanal-MOSFET'} in der Plusleitung: bei richtiger Polung voll durchgeschaltet, bei Verpolung gesperrt.${d.clamp ? ' Eine Z-Diode (10 V) begrenzt die Gate-Source-Spannung.' : ''}`,
    parts,
    nets: [
      { name: 'VIN_RAW', kind: 'port', pins: ks.map(k => k + '.D'), descr: 'Eingang vom Stecker' },
      { name: 'VIN', kind: 'power', pins: [...ks.map(k => k + '.S'), ...(d.clamp ? ['D.K'] : [])], descr: 'geschützte Versorgung' },
      { name: 'GATE', kind: 'local', pins: [...ks.map(k => k + '.G'), 'R.1', ...(d.clamp ? ['D.A'] : [])] },
      { name: 'GND', kind: 'power', pins: ['R.2'] }
    ],
    notes: [
      'Drain zeigt zum Stecker, Source zur Schaltung – die Body-Diode leitet beim Einschalten, danach schaltet der MOSFET durch. Alle Verbraucher, auch die Lastausgänge, hängen dahinter.',
      `Sperrspannung: Die passende TVS klemmt bei ${de(d.surge)} V; ein negativer Stoß addiert die Betriebsspannung, zusammen ${de(d.vds)} V. Der ${f.type} sperrt ${f.vds} V (${f.source}).`,
      d.clamp ? 'Die Z-Diode hält UGS bei 10 V; der 47-kΩ-Widerstand begrenzt ihren Strom auf rund (UIN − 10 V) / 47 kΩ.' : `UGS bleibt auch beim Stoß unter ±${f.vgs} V, eine Z-Diode ist nicht nötig.`,
      `Verlust ${d.n > 1 ? 'je MOSFET ' : ''}bei ${de(d.each)} A: ${de(d.each)}² × ${de(d.rds * 1000)} mΩ × ${de(RDS_HOT)} (heiß, Annahme) = ${de(d.loss, 2)} W, rund ${de(d.dT, 0)} K über der Umgebung (${f.rth} K/W${sot ? '' : `, Annahme für ${de(COOL_CM2)} cm² Kupfer an der Kühlfahne`}).`
    ]
  }
}

// ---------- Schaltregler mit 60 V Eingang ----------
/** Darüber (V, beim Stoß) reicht der AP63203/AP63205 mit 32 V nicht mehr. */
export const BUCK_VMAX = 32
/** TPS54360B: Eingang (V) und Dauerstrom (A). */
export const BUCK_HV = { vMin: 4.5, vMax: 60, amps: 3.5 } as const
/**
 * Abwärtsregler TPS54360B (4,5–60 V, 3,5 A), TI SNVSB93 (12/2018), Kap. 8.2: Der 5-V-Baustein ist das Rechenbeispiel des Datenblatts
 * (600 kHz, 8,2 µH, 2 × 47 µF, 53,6 k/10,2 k, 13 k + 6,8 nF ∥ 39 pF), nur ohne Unterspannungsteiler: EN offen heißt an ab rund 4,3 V.
 * Für 3,3 V nach denselben Gleichungen 42 und 44–49: 31,6 k/10,2 k = 3,28 V, 10,7 k + 4,7 nF ∥ 47 pF. Spule FXL0630-8R2-M: 5 A Dauer-,
 * 6 A Sättigungsstrom (Strombegrenzung des Reglers typ. 5,5 A). LCSC-Nummern am 25.12.2026 am Lager (TPS54360BDDAR: 48 857).
 * Diode SBR8U60P5 statt der B560C des Datenblatts: Diodes DS31731 Rev. 8-2 (04/2013), gelesen 25.12.2026 – 60 V, 8 A, höchstens 0,53 V bei 8 A
 * (B560C 0,70 V bei 5 A), 60 K/W auf kleinster Kupferfläche, 150 °C; Kathode = große Fläche, beide kleinen Anschlüsse Anode. 5183 Stück.
 * Von 24 V auf 5 V bei 3,5 A leitet sie 79 % der Zeit: höchstens 1,4 W. Auf der kleinen Platine kommt die Wärme von Regler und Spule dazu –
 * gerechnet 152 °C bei 40 °C Umgebung mit 35 µm Kupfer, 128 °C mit 70 µm (B560C: 181 °C). build_design nimmt deshalb ab 2 A 70 µm.
 */
export function buckHvBlock(v: 5 | 3.3): CircuitBlock {
  const five = v === 5, out = five ? '+5V' : '+3V3', V = de(v)
  return {
    id: five ? 'buck5v' : 'buck3v3', title: `${V} V Abwärtsregler (TPS54360B, 3,5 A, 60 V)`,
    descr: `Schaltregler von ${five ? '5,6' : '4,5'}–60 V auf ${V} V mit Schottky-Diode, Spule und Regelkreis nach Datenblatt – für Eingänge, deren Stoßspannung über ${BUCK_VMAX} V liegt, oder Ströme über 2 A.`,
    parts: [
      { key: 'U', symbol: 'Regulator_Switching:TPS54360DDA', value: 'TPS54360BDDA', footprint: 'Package_SO:TI_SO-PowerPAD-8_ThermalVias', lcsc: 'C524806', at: [0, 0], board: [0, 0, 0] },
      { key: 'C1', symbol: 'Device:C', value: '2,2µF/100V', footprint: C12, lcsc: 'C76685', at: [-12, 0], board: [-5.6, -2, 90] },
      { key: 'C2', symbol: 'Device:C', value: '2,2µF/100V', footprint: C12, lcsc: 'C76685', at: [-16, 0], board: [-8.8, -2, 90] },
      { key: 'C3', symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at: [12, -4], board: [0, -4, 0] },
      { key: 'D', symbol: 'Device:D_Schottky', value: 'SBR8U60P5', footprint: 'Diode_SMD:D_PowerDI-5', lcsc: 'C460954', at: [16, 0], rot: 90, board: [-2.4, -7.6, 180] },
      { key: 'L', symbol: 'Device:L', value: '8,2µH', footprint: 'Inductor_SMD:L_Changjiang_FXL0630', lcsc: 'C167222', at: [20, 0], board: [8.4, -2.4, 0] },
      { key: 'C4', symbol: 'Device:C', value: '47µF/16V', footprint: C12, lcsc: 'C2918513', at: [24, 0], board: [14.7, -2, 90] },
      { key: 'C5', symbol: 'Device:C', value: '47µF/16V', footprint: C12, lcsc: 'C2918513', at: [28, 0], board: [17.9, -2, 90] },
      { key: 'R1', symbol: 'Device:R', value: five ? '53k6' : '31k6', footprint: R, lcsc: five ? 'C23074' : 'C25967', at: [12, 6], board: [6.4, 3.2, 180] },
      { key: 'R2', symbol: 'Device:R', value: '10k2', footprint: R, lcsc: 'C22772', at: [16, 6], board: [6.4, 4.8, 0] },
      { key: 'R3', symbol: 'Device:R', value: '162k', footprint: R, lcsc: 'C22815', at: [-12, 8], board: [-5.5, 3.2, 180] },
      { key: 'R4', symbol: 'Device:R', value: five ? '13k' : '10k7', footprint: R, lcsc: five ? 'C22797' : 'C22857', at: [20, 8], board: [2.2, 5.8, 180] },
      { key: 'C6', symbol: 'Device:C', value: five ? '6,8n' : '4,7n', footprint: C6, lcsc: five ? 'C107097' : 'C106218', at: [24, 8], board: [-1, 5.8, 180] },
      { key: 'C7', symbol: 'Device:C', value: five ? '39p' : '47p', footprint: C6, lcsc: five ? 'C107049' : 'C1671', at: [28, 8], board: [1.8, 4.1, 180] }
    ],
    nets: [
      { name: 'VIN', kind: 'power', pins: ['U.VIN', 'C1.1', 'C2.1'], descr: `Eingang ${five ? '5,6' : '4,5'}–60 V` },
      { name: out, kind: 'power', pins: ['L.2', 'C4.1', 'C5.1', 'R1.1'], descr: `Ausgang ${V} V, 3,5 A` },
      { name: 'GND', kind: 'power', pins: ['U.GND', 'U.GNDPAD', 'C1.2', 'C2.2', 'D.A', 'C4.2', 'C5.2', 'R2.2', 'R3.2', 'C6.2', 'C7.2'] },
      { name: 'SW', kind: 'local', pins: ['U.SW', 'L.1', 'D.K', 'C3.2'] },
      { name: 'BST', kind: 'local', pins: ['U.BOOT', 'C3.1'] },
      { name: 'FB', kind: 'local', pins: ['U.FB', 'R1.2', 'R2.1'] },
      { name: 'RT', kind: 'local', pins: ['U.RT/CLK', 'R3.1'] },
      { name: 'COMP', kind: 'local', pins: ['U.COMP', 'R4.1', 'C7.1'] },
      { name: 'COMP_Z', kind: 'local', pins: ['R4.2', 'C6.1'] }
    ],
    nc: ['U.EN'],
    notes: [
      'Dauerlast nahe 3,5 A: Die Diode wird nach der Rechnung bei 40 °C Umgebung rund 130 °C heiß (Grenze 150 °C, Unsicherheit bis darüber). Am Muster messen, für Luft sorgen, in engen Gehäusen höchstens etwa 2,5 A einplanen (geschätzt).',
      'Heiße Schleife: Eingangskondensator → VIN → SW → Diode → Masse so klein wie möglich; C1 und D dicht an den Regler.',
      'Das Netz SW schaltet hart: kurz und kompakt halten, nichts Empfindliches daneben.',
      'Wärmepad flächig an Masse mit Vias zur Unterseite. Die Schottky-Diode führt den Strom, solange der Schalter sperrt, und wird bei hohem Eingang wärmer als der Regler.',
      'EN bleibt offen: Der Regler startet ab rund 4,3 V. Rückkopplung am Ausgangskondensator abgreifen, FB und COMP vom SW-Netz fernhalten.'
    ]
  }
}
