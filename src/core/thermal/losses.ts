// Verlustformeln und Datenblattwerte für die Verlustleistung je Bauteil (autoPower.ts). Nur Formeln und Tabellen, keine Platine.
//
// Geprüft in tests/autoPower.ts gegen das Rechenbeispiel im ROHM-Anwendungshinweis „Calculation of Power Loss (Synchronous)" (2016.10,
// Seite 3) und gegen die Datenblätter, die an den Tabellen stehen. Alle Tabellenwerte sind nachgeschlagen; was dort nicht steht,
// wird nicht geraten, sondern als Frage gemeldet.

/** Angaben für die Verlustrechnung, die über die Bauteildaten hinausgehen: eigene Bibliothek, Felder des Bauteils oder Eingabe je Bauteil */
export interface LossData {
  /** Ruhestrom eines Linearreglers über den Masse-Pin bei Last, mA */
  iq?: number
  /** Wirkungsgrad 0…1 aus dem Diagramm im Datenblatt für diese Spannungen und diesen Strom */
  efficiency?: number
  /** Gleichstromwiderstand einer Spule, mΩ */
  dcr?: number
  /** Schaltfrequenz bzw. PWM-Frequenz, kHz */
  fsw?: number
  /** Einschaltanteil 0…1 (fehlt = dauernd ein) */
  duty?: number
  /** Sperrspannung im Betrieb, V */
  vds?: number
  /** Anstiegs- und Abfallzeit des Stroms bzw. der Spannung beim Schalten, ns */
  tr?: number; tf?: number
  /** oder aus der Ansteuerung: Gate-Drain-Ladung nC, Gate-Widerstand gesamt Ω, Treiberspannung V, Plateauspannung V */
  qgd?: number; rg?: number; vdrive?: number; vpl?: number
  /** Ausgangskapazität pF */
  coss?: number
}

/**
 * Rds(on) steigt mit der Sperrschichttemperatur, etwa um denselben Faktor je Kelvin: Faktor = k^((Tj − 25)/100). k bei 125 °C:
 * bis 60 V 1,5 (AO3400A 18 → 28 mΩ, BSS138 0,7 → 1,1 Ω), darüber 2,0 (FDD86250 150 V 18,4 → 35,8 mΩ; FDP2532 150 V 14 → 40 mΩ
 * bei 175 °C; IRF840 500 V Bild 4: 1,7 bei 100 °C, 2,3 bei 150 °C).
 */
export const rdsHot = (vdsMax: number | undefined, tj: number): number => (vdsMax !== undefined && vdsMax > 60 ? 2 : 1.5) ** ((tj - 25) / 100)

/** Durchlassverlust: Strom im eingeschalteten Zustand (A), Rds(on) (Ω) bei Betriebstemperatur, Einschaltanteil */
export const fetConduction = (i: number, r: number, duty = 1): number => i * i * r * duty
/** Schaltverlust hart geschaltet: ½ · U · I · (tr + tf) · f, dazu die Ausgangskapazität ½ · C · U² · f (V, A, s, Hz, F) */
export const fetSwitching = (v: number, i: number, tr: number, tf: number, f: number, coss = 0): number => 0.5 * v * i * (tr + tf) * f + 0.5 * coss * v * v * f
/**
 * Umschaltzeit aus der Gate-Ansteuerung: Schaltladung (C) durch den Gate-Strom auf dem Plateau, ein und aus (s). Vollständig ist sie mit
 * Qsw = Qgd + Qgs2: Schon während der Strom ansteigt (Schwelle bis Plateau, Qgs2), entsteht Verlust (TI SLVAEQ9, Gl. 5 und 6).
 * Mit Qgd allein kommt die Zeit zu kurz heraus.
 */
export const gateTimes = (qgd: number, rg: number, vdrive: number, vpl: number): { tr: number; tf: number } | undefined =>
  rg > 0 && vpl > 0 && vdrive > vpl ? { tr: qgd * rg / (vdrive - vpl), tf: qgd * rg / vpl } : undefined

/**
 * Flussspannung bei kleinerem Strom als im Datenblatt: vf − s · log10(Iref/I). s ist die flachste Stelle der Kennlinien (sicher, der
 * wahre Wert liegt tiefer): Silizium 0,12 V je Dekade (1N4007 Bild 4: 0,13 … 0,145), Schottky 0,08 V je Dekade (SS34 Bild 3: 0,08 … 0,1).
 */
export function diodeVf(vf: number, iRef: number | undefined, i: number, schottky: boolean): number {
  if (!iRef || i >= iRef || i <= 0) return vf
  return Math.max(schottky ? 0.15 : 0.5, vf - (schottky ? 0.08 : 0.12) * Math.log10(iRef / i))
}
/** Eine warme Sperrschicht und typische statt höchster Werte senken die Flussspannung bis auf diesen Anteil (SS34: 0,31 statt 0,5 V bei
 *  150 °C und 3 A; 1N4007: typisch 0,9 statt 1,1 V bei 25 °C, warm noch 2 mV/K weniger) */
export const VF_LO = 0.6

/** Gleichstrom-Spulenverlust mit Welligkeit: I²·R · (1 + r²/12), r = Spitze-Spitze-Welligkeit bezogen auf den Mittelwert */
export const coilLoss = (i: number, r: number, ripple = 0): number => i * i * r * (1 + ripple * ripple / 12)

export interface IqRow { re: RegExp; typ: number; max: number; src: string }
/** Ruhestrom über den Masse-Pin bei Last, mA (typisch, höchstens). Einstellbare Typen ohne Masse-Pin: Strom des ADJ-Pins */
const IQ: IqRow[] = [
  { re: /LM[123]17(?!\d)|LM337/, typ: 0.05, max: 0.1, src: 'Datenblatt LM317 (TI), Adjustment pin current' },
  { re: /1117.*ADJ/, typ: 0.06, max: 0.12, src: 'Datenblatt AMS1117, Adjust Pin Current' },
  { re: /1117/, typ: 5, max: 11, src: 'Datenblatt AMS1117, Quiescent Current' },
  { re: /78L\d\d/, typ: 3.8, max: 6, src: 'Datenblatt µA78L (TI), Bias current' },
  { re: /79(05|06|08)(?!\d)/, typ: 1, max: 2, src: 'Datenblatt LM79xx (TI), Quiescent Current' },
  { re: /79(09|12|15|18|24)(?!\d)/, typ: 1.5, max: 3, src: 'Datenblatt LM79xx (TI), Quiescent Current' },
  { re: /78(05|06|08|09|10|12|15|18|24)(?!\d)/, typ: 4.3, max: 6, src: 'Datenblatt L78 (ST), Quiescent current' },
  { re: /LM2937/, typ: 10, max: 20, src: 'Datenblatt LM2937 (TI), Quiescent Current bei vollem Strom' },
  { re: /LP2985/, typ: 0.85, max: 1.2, src: 'Datenblatt LP2985 (TI), GND pin current bei 150 mA' },
  { re: /AP2112/, typ: 0.055, max: 0.08, src: 'Datenblatt AP2112 (Diodes), Quiescent Current' },
  { re: /MCP1700/, typ: 0.0016, max: 0.004, src: 'Datenblatt MCP1700 (Microchip), Input Quiescent Current' },
  { re: /TLV702/, typ: 0.37, max: 0.37, src: 'Datenblatt TLV702 (TI), Ground pin current bei 300 mA' }
]
/** Größter Ruhestrom in der Tabelle für Regler bis 1 A ohne PNP-Längstransistor: obere Grenze, wenn der Typ nicht bekannt ist (mA) */
export const IQ_UNKNOWN = 11
const norm = (t: string) => t.toUpperCase().replace(/\s+/g, '')
export const iqOf = (text: string): IqRow | undefined => { const t = norm(text); return IQ.find(r => r.re.test(t)) }

export interface DcdcRow { re: RegExp; eta: [number, number][]; at: string; src: string; /** Eingang (V) und Ausgangsstrom (A), über die die Kurve abgelesen ist: Darin liegt sie höchstens 3 Punkte unter dem Wert */ span?: { v: [number, number]; i: [number, number] }; /** Schalter mit Sättigungsspannung (V) und Eigenstrom (mA): Verlust des Bausteins allein */ vsat?: number; iq?: number; /** Verlust des Bausteins allein je Ampere (W/A) je Ausgangsspannung, bei 12 V und bei 24 V Eingang */ ic?: [number, number, number][] }
/** Wirkungsgrad laut Datenblatt je Ausgangsspannung; gilt im genannten Betriebspunkt */
const DCDC: DcdcRow[] = [
  // Baustein allein aus der Strom-Temperatur-Kurve (Bild 24, 12 V): Dort sind 125 °C erreicht, bei 5 V und 2 A ab 60 °C, bei 3,3 V ab 70 °C
  // Umgebung; mit RθJA 89 K/W sind das (125 − 60)/89 = 0,73 W und 0,62 W. Der Rest des Wirkungsgrads (Bild 4) steckt in Spule und
  // Kondensatoren. Mit 24 V Eingang (Bild 5: 87,6 und 84,8 %) kommen 0,43 und 0,31 W dazu, ganz dem Baustein zugerechnet.
  { re: /AP6320[0-5]/, eta: [[3.3, 0.883], [5, 0.91]], at: '2 A, Eingang 12 V', src: 'Datenblatt AP63200–AP63205 (Diodes DS41326 Rev. 2-2), Bild 4, 5 und 24', ic: [[3.3, 0.309, 0.465], [5, 0.365, 0.58]] },
  { re: /TPS54202/, eta: [[5, 0.9]], at: '0,1 bis 2 A, Eingang 24 V (bei 12 V: 90 bis 95 %)', src: 'Datenblatt TPS54202 (TI SLVSD26C), Bild 7-2, nachgelesen 2026-12-31', span: { v: [11, 26], i: [0.1, 2] } },
  { re: /TPS63802/, eta: [[3.3, 0.92]], at: '0,1 bis 1 A, Eingang 2,5 bis 4,2 V', src: 'Datenblatt TPS63802 (TI SLVSEU9D), Bild 10-5 bis 10-7, nachgelesen 2026-12-31', span: { v: [2.5, 4.4], i: [0.1, 1] } },
  { re: /LM2596/, eta: [[3.3, 0.73], [5, 0.8], [12, 0.9]], at: '3 A, Eingang 12 V (Ausgang 12 V: 25 V)', src: 'Datenblatt LM2596 (TI), System Parameters, Efficiency', vsat: 1.16, iq: 5 },
  { re: /LM2576/, eta: [[3.3, 0.75], [5, 0.77], [12, 0.88], [15, 0.88]], at: '3 A, Eingang 12 bis 18 V', src: 'Datenblatt LM2576 (TI), System Parameters, Efficiency', vsat: 1.4, iq: 5 },
  { re: /IRM-?10/, eta: [[3.3, 0.74], [5, 0.77], [12, 0.82], [15, 0.82], [24, 0.82]], at: 'typischem Betrieb laut Datenblatt', src: 'Datenblatt IRM-10 (Mean Well), Efficiency (Typ.)' }
]
export const dcdcOf = (text: string): DcdcRow | undefined => { const t = norm(text); return DCDC.find(r => r.re.test(t)) }
export const etaAt = (r: DcdcRow, vOut: number): number | undefined => r.eta.find(([v]) => Math.abs(v - vOut) <= 0.05 * v)?.[1]
/** Verlust des Bausteins allein (W) aus der Tabelle, zwischen 12 und 24 V Eingang geradlinig; darunter gilt der Wert bei 12 V */
export function icLoss(r: DcdcRow, vIn: number, vOut: number, i: number): number | undefined {
  const x = r.ic?.find(([v]) => Math.abs(v - vOut) <= 0.05 * v)
  return x && (x[1] + (x[2] - x[1]) * Math.max(0, vIn - 12) / 12) * i
}
/** Verlust eines Abwärtsreglers mit Bipolarschalter ohne Diode und Spule: Uein · Iq + (Uaus/Uein) · Iaus · Usat (Datenblatt LM2576, Gleichung 11) */
export const buckSwitchLoss = (vIn: number, vOut: number, i: number, vsat: number, iqMa: number): number => vIn * iqMa / 1000 + vOut / vIn * i * vsat

const FIELD: { key: 'dcr' | 'iq' | 'efficiency' | 'fsw'; re: RegExp; base: number }[] = [
  { key: 'dcr', re: /^(dcr|dc[ _-]?resistance.*|gleichstromwiderstand.*)$/i, base: 1000 },
  { key: 'iq', re: /^(iq|quiescent[ _-]?current.*|ruhestrom.*)$/i, base: 1000 },
  { key: 'efficiency', re: /^(efficiency.*|eta|wirkungsgrad.*)$/i, base: 1 },
  { key: 'fsw', re: /^(fsw|switching[ _-]?frequency.*|schaltfrequenz.*)$/i, base: 0.001 }
]
const PRE: Record<string, number> = { u: 1e-6, 'µ': 1e-6, 'μ': 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6 }
/** Verlustdaten aus den Feldern des Bauteils („DCR" = „45 mΩ", „Wirkungsgrad" = „88 %"). Zahlen ohne Einheit zählen als Ω, A bzw. Hz. */
export function lossFields(props: Record<string, string>): LossData {
  const out: LossData = {}
  for (const [k, raw] of Object.entries(props)) {
    const f = FIELD.find(x => x.re.test(k.trim()))
    const m = f && String(raw).replace(',', '.').match(/(\d+(?:\.\d+)?)\s*([uµμmkKM])?\s*(Ω|Ohm|R|A|Hz|%)?/i)
    if (!f || !m || !(+m[1] > 0)) continue
    if (f.key === 'efficiency') { const e = m[3] === '%' || +m[1] > 1 ? +m[1] / 100 : +m[1]; if (e > 0 && e < 1) out.efficiency = e }
    else out[f.key] = +(+m[1] * (m[2] ? PRE[m[2]] : 1) * f.base).toPrecision(9)
  }
  return out
}
