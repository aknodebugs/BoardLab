// Anschlüsse für Anlagen und Bedienung: Analogeingänge, NTC-Fühler, 4-polige Lüfter, Drehgeber, Schrittmotormodule und Not-Aus.
// Jeder Baustein nennt seine Quelle; was nach außen geht, hat Schutz auf der Platine. plan.ts ruft nur planIo auf.
import type { BlockNet, BlockPart, CircuitBlock } from '../schematic/blocks'
import type { ControllerSpec } from './controllers'
import { inputBlock, inputFeedBlock, pickPtc, R0603, surgeVolts } from './extras'
import { loadCapBlock, loadCapFor } from './loads'
import type { Requirements } from './requirements'

export const IO_IDS = ['ana_in', 'ntc_in', 'fan4', 'encoder', 'stepper', 'estop'] as const
export type IoId = typeof IO_IDS[number]
export const IO_MAX: Record<IoId, number> = { ana_in: 8, ntc_in: 4, fan4: 4, encoder: 2, stepper: 4, estop: 1 }
export const IO_NAMES: Record<IoId, [string, string]> = {
  ana_in: ['Analogeingang', 'Analogeingänge'], ntc_in: ['NTC-Eingang', 'NTC-Eingänge'], fan4: ['Anschluss für 4-poligen Lüfter', 'Anschlüsse für 4-polige Lüfter'],
  encoder: ['Drehgeber', 'Drehgeber'], stepper: ['Schrittmotortreiber', 'Schrittmotortreiber'], estop: ['Not-Aus-Eingang', 'Not-Aus-Eingänge']
}
/** Pins am Controller je Stück; Schrittmotoren teilen sich die Freigabe */
const IO_PINS: Record<IoId, number> = { ana_in: 1, ntc_in: 1, fan4: 2, encoder: 3, stepper: 2, estop: 1 }
export const ioCount = (r: Pick<Requirements, 'extras' | 'counts'>, id: IoId): number => !r.extras?.includes(id) ? 0 : Math.max(1, Math.min(IO_MAX[id], Math.round(r.counts[id as 'ana_in'] ?? 1)))
export const ioPins = (r: Pick<Requirements, 'extras' | 'counts'>): number => IO_IDS.reduce((s, id) => s + ioCount(r, id) * IO_PINS[id], 0) + (r.extras?.includes('stepper') ? 1 : 0)

const de = (v: number, d = 1) => v.toFixed(d).replace(/\.?0+$/, '').replace('.', ',')
const kOhm = (v: number) => v >= 1000 ? de(v / 1000) + 'k' : String(v)
const R6 = 'Resistor_SMD:R_0603_1608Metric', C6 = 'Capacitor_SMD:C_0603_1608Metric', S23 = 'Package_TO_SOT_SMD:SOT-23', S235 = 'Package_TO_SOT_SMD:SOT-23-5'
const res = (key: string, value: string, lcsc: string, at: [number, number], board: [number, number, number], rot?: number): BlockPart => ({ key, symbol: 'Device:R', value, footprint: R6, lcsc, at, ...(rot ? { rot } : {}), board })
const cap = (key: string, value: string, lcsc: string, at: [number, number], board: [number, number, number]): BlockPart => ({ key, symbol: 'Device:C', value, footprint: C6, lcsc, at, board })
/** ESD-Diode an der Klemme, beidseitig, Sperrspannung 24 V: Nexperia PESDxL1BA, gelesen 26.12.2026; PESD24VL1BA,115, LCSC C69324, 41838 Stück */
const esd = (key: string, at: [number, number], board: [number, number, number]): BlockPart => ({ key, symbol: 'Device:D_TVS', value: 'PESD24VL1BA', footprint: 'Diode_SMD:D_SOD-323', lcsc: 'C69324', at, board })
/** Doppeldiode nach 3,3 V und Masse: Nexperia BAT54S v.6 (07/2022), Anschluss 1 = Anode, 2 = Kathode, 3 = Mitte; Durchlassspannung höchstens 240 mV bei 0,1 mA, 320 mV bei 1 mA. LCSC C47546, 474382 Stück */
const clamp = (key: string, at: [number, number], board: [number, number, number]): BlockPart => ({ key, symbol: 'Diode:BAT54S', value: 'BAT54S', footprint: S23, lcsc: 'C47546', at, board })

// ---------------------------------------------------------------- Analogeingang

/** Messbereiche (V) und ihr Reihenwiderstand; der Rest folgt aus dem Analogeingang des Controllers */
export type AnaRange = 3.3 | 5 | 10
const ANA_R1: Record<AnaRange, { r: number; lcsc: string }> = { 3.3: { r: 22000, lcsc: 'C31850' }, 5: { r: 47000, lcsc: 'C25819' }, 10: { r: 100000, lcsc: 'C25803' } }
/** Teiler: größter Widerstand der Reihe, mit dem der Bereichsendwert (+2 %) noch im Messbereich des Controllers bleibt */
export function anaDivider(range: AnaRange, vAdc: number): { r1: number; r2: number; l1: string; l2: string; ratio: number } {
  const a = ANA_R1[range], full = range * 1.02, fit = R0603.filter(([v]) => full * v / (v + a.r) <= vAdc), [r2, l2] = fit[fit.length - 1] ?? R0603[0]
  return { r1: a.r, r2, l1: a.lcsc, l2, ratio: r2 / (a.r + r2) }
}
export function anaInBlock(range: AnaRange, vAdc: number): CircuitBlock {
  const d = anaDivider(range, vAdc), rs = d.r1 * d.r2 / (d.r1 + d.r2), fault = 24, ma = (fault - 3.3) / d.r1 * 1000
  return {
    id: 'ana_in', title: `Analogeingang 0–${de(range)} V`, descr: `Teiler ${kOhm(d.r1)}/${kOhm(d.r2)} mit 100 nF, ESD-Diode an der Klemme und Klemmdioden vor dem Pin: ${de(range)} V ergeben ${de(range * d.ratio, 2)} V.`,
    parts: [
      esd('D1', [0, 6], [0, 0, 90]), res('R1', kOhm(d.r1), d.l1, [6, 0], [3, 0, 90], 90), res('R2', kOhm(d.r2), d.l2, [12, 6], [5, 0, 90]),
      cap('C', '100n', 'C14663', [16, 6], [7, 0, 90]), clamp('D2', [23, 5], [10.2, 0, 0])
    ],
    nets: [
      { name: 'AIN_X', kind: 'port', pins: ['D1.1', 'R1.1'], descr: `Signal 0–${de(range)} V von außen` },
      { name: 'AIN', kind: 'port', pins: ['R1.2', 'R2.1', 'C.1', 'D2.3'], descr: 'zum Analogeingang' },
      { name: '+3V3', kind: 'power', pins: ['D2.2'] }, { name: 'GND', kind: 'power', pins: ['D1.2', 'R2.2', 'C.2', 'D2.1'] }
    ],
    notes: [
      `Spannung = Messwert am Pin × ${de(1 / d.ratio, 3)}. Offene Leitung ergibt 0 V. Eingangswiderstand ${de((d.r1 + d.r2) / 1000, 0)} kΩ; ein Poti mit 10 kΩ wird in der Mitte um höchstens ${de(2500 / (d.r1 + d.r2) * 100)} % verfälscht.`,
      `Filter ${de(1 / (2 * Math.PI * rs * 1e-7), 0)} Hz: für langsame Messwerte. Versehentlich angelegte ${fault} V treiben nur ${de(ma, 2)} mA in die Klemmdiode (gerechnet).`,
      'R2, C und D2 dicht an den Controller, D1 an die Klemme.'
    ]
  }
}

/**
 * 3,3 V für Potis und Fühler an der Klemme, gegen Fremdspannung gesperrt: PTC, dann Schottky-Diode SS14 (40 V Sperrspannung), dann ESD-Diode.
 * Liegen versehentlich 24 V an der Klemme, sperrt die Diode – die 3,3-V-Schiene und der Controller sehen davon nichts.
 */
export function anaFeedBlock(): CircuitBlock {
  const p = pickPtc(3.3, 0.1)!
  return {
    id: 'ana_feed', title: 'Speisung der analogen Fühler (PTC, Rückstromdiode)', descr: '3,3 V für Potis und Fühler an der Klemme, kurzschlussfest und gegen Fremdspannung bis 24 V gesperrt.',
    parts: [
      { key: 'F', symbol: 'Device:Polyfuse', value: `PTC ${de(p.hold, 2)}A/${p.volts}V`, footprint: 'Fuse:Fuse_1812_4532Metric', lcsc: p.lcsc, at: [0, 0], rot: 90, board: [0, 0, 90] },
      { key: 'D', symbol: 'Diode:SS14', value: 'SS14', footprint: 'Diode_SMD:D_SMA', lcsc: 'C2480', at: [10, 0], rot: 180, board: [5, 0, 90] }, esd('D2', [18, 5], [8.5, 0, 90])
    ],
    nets: [
      { name: '+3V3', kind: 'power', pins: ['F.1'] }, { name: 'ANA_FUSED', kind: 'local', pins: ['F.2', 'D.A'] },
      { name: 'ANA_3V3', kind: 'port', pins: ['D.K', 'D2.1'], descr: 'rund 3 V für Fühler und Potis' }, { name: 'GND', kind: 'power', pins: ['D2.2'] }
    ],
    notes: [
      'An der Diode fallen rund 0,3 V ab (Richtwert): An der Klemme stehen etwa 3 V. Ein Poti endet deshalb bei rund 90 % des Messbereichs – den Endwert in der Firmware abgleichen.',
      'Bis 24 V an der Klemme sperrt die Diode; die Fühler selbst halten das nicht aus. Höhere Spannung und Wechselspannung bleiben verboten.'
    ]
  }
}

// ---------------------------------------------------------------- NTC

/** Widerstand eines NTC 10 kΩ, B = 3950 K bei t °C (Beta-Formel) */
export const ntcOhm = (t: number, r25 = 10000, b = 3950): number => r25 * Math.exp(b * (1 / (t + 273.15) - 1 / 298.15))
/** Fühlerwert bei 25 °C (Ω): 10 kΩ üblich, 100 kΩ bei 3D-Druckern und Heizbetten */
export type NtcR = 10000 | 100000
/** Kleinste Spannung (V), die noch als auswertbar gilt (Richtwert: darunter sind die eingebauten Wandler ungenau) */
const NTC_LOW = 0.1
/**
 * Vorwiderstand nach Fühler und Messbereich des Controllers: 10 kΩ soll ab −10 °C messbar sein, 100 kΩ (Heizungen) ab +5 °C.
 * min/max = messbarer Bereich (°C): kälter steht der Wandler am Anschlag, heißer bleiben unter 0,1 V.
 */
export function ntcPull(vAdc: number, r25: NtcR = 10000): { r: number; lcsc: string; min: number; max: number; cold: number; hot: number } | undefined {
  const at = (r: number, t: number) => 3.3 * ntcOhm(t, r25) / (r + ntcOhm(t, r25)), from = r25 === 10000 ? -10 : 5
  const p = ((r25 === 10000 ? [[10000, 'C25804'], [22000, 'C31850']] : [[22000, 'C31850'], [100000, 'C25803']]) as [number, string][]).find(([r]) => at(r, from) <= vAdc)
  if (!p) return undefined
  let min = from, max = 60; while (min > -40 && at(p[0], min - 1) <= Math.min(vAdc, 3.2)) min--; while (max < 300 && at(p[0], max + 1) >= NTC_LOW) max++
  return { r: p[0], lcsc: p[1], min, max, cold: at(p[0], min), hot: at(p[0], max) }
}
export function ntcInBlock(vAdc: number, r25: NtcR = 10000): CircuitBlock {
  const p = ntcPull(vAdc, r25) ?? { r: 22000, lcsc: 'C31850', min: -10, max: 100, cold: 0, hot: 0 }, v = (t: number) => 3.3 * ntcOhm(t, r25) / (p.r + ntcOhm(t, r25)), kind = r25 / 1000
  return {
    id: 'ntc_in', title: `NTC-Eingang (Fühler ${kind} kΩ)`, descr: `Spannungsteiler aus ${kOhm(p.r)}Ω 1 % und dem NTC, Filter, ESD-Diode und Klemmdioden; Fühler ${kind} kΩ bei 25 °C zwischen Eingang und Masse.`,
    parts: [
      esd('D1', [0, 6], [0, 0, 90]), res('R1', kOhm(p.r), p.lcsc, [5, -4], [3, 0, 90]), res('R2', '10k', 'C25804', [11, 0], [5, 0, 90], 90),
      cap('C', '100n', 'C14663', [16, 6], [7, 0, 90]), clamp('D2', [23, 5], [10.2, 0, 0])
    ],
    nets: [
      { name: 'NTC_X', kind: 'port', pins: ['D1.1', 'R1.2', 'R2.1'], descr: 'Fühler, anderes Ende an Masse' }, { name: 'NTC', kind: 'port', pins: ['R2.2', 'C.1', 'D2.3'], descr: 'zum Analogeingang' },
      { name: '+3V3', kind: 'power', pins: ['R1.1', 'D2.2'] }, { name: 'GND', kind: 'power', pins: ['D1.2', 'C.2', 'D2.1'] }
    ],
    notes: [
      `Spannung am Pin bei B = 3950 K: ${(r25 === 10000 ? [-10, 0, 25, 60, 100] : [10, 25, 60, 100, 150]).filter(t => t <= p.max).map(t => `${t} °C ${de(v(t), 2)} V`).join(', ')} (gerechnet; den B-Wert des Fühlers in die Firmware eintragen). Messbar von etwa ${p.min} bis ${p.max} °C.`,
      'Unterbrochener Fühler ergibt 3,3 V, Kurzschluss 0 V: Beides in der Firmware als Fehler behandeln und die Heizung abschalten.',
      `Nur für Fühler mit ${kind} kΩ bei 25 °C: Ein anderer Wert zeigt eine völlig falsche Temperatur. Ein PT100 oder PT1000 braucht eine andere Schaltung.`
    ]
  }
}

// ---------------------------------------------------------------- Lüfter

/**
 * Intel „4-Wire Pulse Width Modulation (PWM) Controlled Fans Specification", Rev. 1.3 (09/2005), gelesen 26.12.2026: 12 V ± 5 %, dauernd höchstens
 * 1,5 A, beim Anlauf 2,2 A für 1 s; Tacho Open-Collector mit zwei Impulsen je Umdrehung; PWM 25 kHz (21–28 kHz), Open-Drain, mindestens 5 mA,
 * empfohlen 8 mA, KEIN Pull-up auf der Platine (sitzt im Lüfter, höchstens 5,25 V). Tabelle 1: 1 GND, 2 +12 V, 3 Tacho, 4 PWM. Stecker Molex 47053-1000
 * (LCSC C240840, 39046 Stück). Der Transistor kehrt das Signal um; ist der Controller aus, läuft der Lüfter voll.
 */
export const FAN_A = 1.5
export function fan4Block(vMax: number): CircuitBlock {
  const p = pickPtc(vMax, FAN_A)!
  return {
    id: 'fan4', title: 'Anschluss für 4-poligen Lüfter (12 V, PWM, Tacho)', descr: 'Steckverbinder nach Intel-Spezifikation: 12 V über rückstellende Sicherung, Tacho mit Pull-up nach 3,3 V, PWM über Open-Drain.',
    parts: [
      { key: 'J', symbol: 'Connector_Generic:Conn_01x04', value: 'Lüfter 12 V', footprint: 'Connector:FanPinHeader_1x04_P2.54mm_Vertical', lcsc: 'C240840', at: [0, 0], board: [0, 0, 0] },
      { key: 'F', symbol: 'Device:Polyfuse', value: `PTC ${de(p.hold, 2)}A/${p.volts}V`, footprint: 'Fuse:Fuse_1812_4532Metric', lcsc: p.lcsc, at: [8, -6], rot: 90, board: [-5.5, 0, 90] },
      { key: 'C1', symbol: 'Device:C', value: '10µF/50V', footprint: 'Capacitor_SMD:C_1210_3225Metric', lcsc: 'C138687', at: [14, -4], board: [-1, 6, 0] },
      { key: 'Q', symbol: 'Transistor_FET:AO3400A', value: 'AO3400A', footprint: S23, lcsc: 'C20917', at: [14, 8], board: [10.5, 5.5, 0] },
      res('R1', '10k', 'C25804', [8, 10], [7, 5.5, 90]), res('R2', '10k', 'C25804', [22, -4], [4.5, 5.5, 90]), res('R3', '10k', 'C25804', [22, 2], [4.5, 9.5, 90], 90),
      cap('C2', '10n', 'C57112', [28, 6], [7, 9.5, 90]), clamp('D', [34, 5], [10.5, 9.5, 0])
    ],
    nets: [
      { name: '+12V', kind: 'power', pins: ['F.1'], descr: '12 V ± 5 %' }, { name: 'FAN_12V', kind: 'port', pins: ['F.2', 'J.2', 'C1.1'] },
      { name: 'GND', kind: 'power', pins: ['J.1', 'C1.2', 'Q.S', 'R1.2', 'C2.2', 'D.1'] },
      { name: 'FAN_CTRL', kind: 'port', pins: ['J.4', 'Q.D'] }, { name: 'FAN_PWM', kind: 'port', pins: ['Q.G', 'R1.1'], descr: '25 kHz, High = Lüfter langsamer' },
      { name: 'FAN_SENSE', kind: 'local', pins: ['J.3', 'R2.2', 'R3.1'] }, { name: 'FAN_TACH', kind: 'port', pins: ['R3.2', 'C2.1', 'D.3'], descr: 'zwei Impulse je Umdrehung' },
      { name: '+3V3', kind: 'power', pins: ['R2.1', 'D.2'] }
    ],
    notes: [
      'Belegung 1 Masse, 2 +12 V, 3 Tacho, 4 PWM. An Pin 4 kein Pull-up auf der Platine: Er sitzt im Lüfter (Intel-Spezifikation).',
      'PWM mit 25 kHz. Der Transistor kehrt um: 0 % Einschaltdauer am Controller = volle Drehzahl; ohne Firmware läuft der Lüfter voll.',
      'Drehzahl = Impulse je Sekunde × 30. Viele Lüfter halten unter etwa 20–30 % Ansteuerung eine Mindestdrehzahl (Richtwert).',
      `Dauernd höchstens ${de(FAN_A)} A; die Sicherung hält bei 20 °C ${de(p.hold)} A, bei 60 °C rund ein Viertel weniger.`
    ]
  }
}

// ---------------------------------------------------------------- Drehgeber

/**
 * Bourns PEC11R (REV. D 04/26), gelesen 26.12.2026: Filter nach „Suggested Filter Circuit" – 10 kΩ nach Plus, 10 kΩ in Reihe, 10 nF; Kontakte höchstens
 * 10 mA/5 V, Prellen höchstens 2 ms bei 15 1/min. Lochbild PEC11R-4xxxF-Sxxxx, S. 2: A, C, B im Raster 2,5 mm, Taster 14,5 mm gegenüber, Haltelaschen
 * 11,4 mm Mitte zu Mitte (13,2 mm außen) – das Lochbild Alps EC11E passt (11,2 mm, Schlitze). PEC11R-4215F-S0024, LCSC C143790, 1992 Stück.
 */
export function encoderBlock(): CircuitBlock {
  const ch = (k: string, y: number, x: number): BlockPart[] => [res(`RP${k}`, '10k', 'C25804', [18, y], [x, 12, 90]), res(`RS${k}`, '10k', 'C25804', [23, y + 2], [x + 1.8, 12, 90], 90), cap(`C${k}`, '10n', 'C57112', [28, y + 4], [x + 3.6, 12, 90])]
  const net = (k: string, pin: string, sig: string, descr: string): BlockNet[] => [{ name: `ENC_R${k}`, kind: 'local', pins: [`S.${pin}`, `RP${k}.2`, `RS${k}.1`] }, { name: sig, kind: 'port', pins: [`RS${k}.2`, `C${k}.1`], descr }]
  return {
    id: 'encoder', title: 'Drehgeber mit Taster', descr: 'Drehgeber mit 24 Rasten und Druckknopf, je Kontakt Pull-up 10 kΩ und Filter 10 kΩ/10 nF nach Datenblatt.',
    parts: [
      { key: 'S', symbol: 'Device:RotaryEncoder_Switch_MP', value: 'PEC11R-4215F-S0024', footprint: 'Rotary_Encoder:RotaryEncoder_Alps_EC11E-Switch_Vertical_H20mm', lcsc: 'C143790', at: [0, 0], board: [0, 0, 0] },
      ...ch('A', -10, -1), ...ch('B', 0, 5), ...ch('S', 10, 11)
    ],
    nets: [
      ...net('A', 'A', 'ENC_A', 'Spur A'), ...net('B', 'B', 'ENC_B', 'Spur B, 90° versetzt'), ...net('S', 'S1', 'ENC_SW', 'Taster, gedrückt = Low'),
      { name: '+3V3', kind: 'power', pins: ['RPA.1', 'RPB.1', 'RPS.1'] }, { name: 'GND', kind: 'power', pins: ['S.C', 'S.S2', 'S.MP', 'CA.2', 'CB.2', 'CS.2'] }
    ],
    notes: [
      'Der Filter dämpft Störspitzen (0,1 ms); das Prellen bis 2 ms fängt die Firmware ab: beide Spuren als Quadratur auswerten, nicht nur eine Flanke zählen.',
      'Von Hand oder als Durchsteckteil bestücken. Achse 6 mm mit Abflachung, Gewinde M7 zum Festschrauben an der Frontplatte.', 'Dreht die Anzeige falsch herum, in der Firmware A und B tauschen.'
    ]
  }
}

// ---------------------------------------------------------------- Schrittmotor

/**
 * Steckplatz für ein Schrittmotor-Treibermodul im Rastermaß 15,2 × 20,3 mm (16 Stifte). Belegungen gelesen am 26.12.2026:
 * - DRV8825: Pololu 2133 – 8,2–45 V, rund 1,5 A je Phase ohne Kühlung, 2,2 A mit; RESET und SLEEP müssen High sein, EN Low = ein; der Stift FAULT darf an die
 *   Logikversorgung (1,5 kΩ auf dem Modul). An VMOT mindestens 47 µF, sonst zerstören Überschwinger den Treiber.
 * - A4988: Pololu 1182 – 8–35 V, rund 1 A ohne Kühlung; an der Stelle von FAULT liegt VDD.
 * - TMC2209: Datenblatt (Analog Devices, Rev. 1.08/1.09): Der Takteingang CLK gehört an Masse, solange der eingebaute Takt gilt. Bei Modulen von BIGTREETECH liegt CLK auf Stift 14 und
 *   PDN_UART auf Stift 12 und 13 (Hersteller-Wiki global.bttwiki.com/TMC2209.html, 26.12.2026); bei Watterott sind 13 und 14 frei. Deshalb hier: 14 an Masse, 13 offen, kein Pull-up.
 * - TMC2209: Watterott SilentStepStick TMC2209 v2.0, Schaltplan vom 04.09.2019 – 5,5–28 V, Stift VIO an derselben Stelle, SPREAD statt M2, RESET/SLEEP unbeschaltet.
 *   Strom effektiv nach learn.watterott.com (FAQ und Vergleichstabelle): bis 1 A mit kleinem Kühlkörper, höchstens 1,7 A mit großem Kühlkörper und Lüfter.
 */
export type StepperType = 'DRV8825' | 'A4988' | 'TMC2209'
export const STEPPERS: Record<StepperType, { vMin: number; vMax: number; vAbs: number; amps: number; cooled: number; modes: [0 | 1, 0 | 1, 0 | 1]; step: string }> = {
  DRV8825: { vMin: 8.2, vMax: 45, vAbs: 47, amps: 1.5, cooled: 2.2, modes: [0, 0, 1], step: '1/16-Schritt' },
  A4988: { vMin: 8, vMax: 35, vAbs: 35, amps: 1, cooled: 2, modes: [1, 1, 1], step: '1/16-Schritt' },
  TMC2209: { vMin: 5.5, vMax: 28, vAbs: 28, amps: 1, cooled: 1.7, modes: [1, 1, 0], step: '1/16-Schritt, leiser Betrieb (stealthChop)' }
}
export function stepperBlock(type: StepperType = 'DRV8825'): CircuitBlock {
  const t = STEPPERS[type], pin = ['U.10', 'U.11', 'U.12'], on = pin.filter((_, i) => t.modes[i]), off = pin.filter((_, i) => !t.modes[i]), tmc = type === 'TMC2209'
  return {
    id: 'stepper', title: `Steckplatz für Schrittmotortreiber (${type})`, descr: `Steckplatz für ein Treibermodul ${type}: Schritt, Richtung, Freigabe, ${t.step}; Motorstrom am Modul einstellen.`,
    parts: [
      { key: 'U', symbol: 'Driver_Motor:Pololu_Breakout_A4988', value: `Modul ${type}`, footprint: 'Module:Pololu_Breakout-16_15.2x20.3mm', at: [0, 0], board: [0, 0, 0] },
      res('R1', '10k', 'C25804', [-16, -8], [16.5, 4, 90]), ...(tmc ? [] : [res('R2', '10k', 'C25804', [-20, -8], [16.5, 8, 90])]), cap('C', '100n', 'C14663', [16, -6], [-3.5, 4.6, 90])
    ],
    nets: [
      { name: 'VMOT', kind: 'port', pins: ['U.8'], descr: `${de(t.vMin)}–${de(t.vMax)} V` }, { name: 'GND', kind: 'power', pins: ['U.1', 'U.7', 'C.2', ...off, ...(tmc ? ['U.14'] : [])] },
      { name: '+3V3', kind: 'power', pins: ['U.2', 'R1.1', ...(tmc ? [] : ['R2.1']), 'C.1', ...on] }, ...(tmc ? [] : [{ name: 'RUN', kind: 'local' as const, pins: ['U.13', 'U.14', 'R2.2'] }]),
      { name: 'ST_NEN', kind: 'port', pins: ['U.9', 'R1.2'], descr: 'Low = Motor bestromt; ohne Ansteuerung aus' }, { name: 'STEP', kind: 'port', pins: ['U.15'] }, { name: 'DIR', kind: 'port', pins: ['U.16'] },
      { name: 'ST_A2', kind: 'port', pins: ['U.3'] }, { name: 'ST_A1', kind: 'port', pins: ['U.4'] }, { name: 'ST_B1', kind: 'port', pins: ['U.5'] }, { name: 'ST_B2', kind: 'port', pins: ['U.6'] }
    ],
    ...(tmc ? { nc: ['U.13'] } : {}),
    notes: [
      `Modul ${type} extra kaufen und in zwei Buchsenleisten 1 × 8 stecken. EN, GND und VMOT stehen auf der Platine neben den Stiften: Sie müssen mit dem Aufdruck des Moduls übereinstimmen – verdreht gesteckt ist es zerstört.`,
      `Vor dem ersten Lauf den Motorstrom am Poti des Moduls einstellen: ${type === 'TMC2209' ? 'mit kleinem Kühlkörper' : 'ohne Kühlung'} höchstens ${de(t.amps)} A je Phase, mit großem Kühlkörper und Luftstrom ${de(t.cooled)} A.`,
      'Motor nie unter Spannung an- oder abstecken: Das zerstört den Treiber.', `Schrittweite fest verdrahtet: ${t.step}. ${tmc ? 'Stift 13 bleibt frei, 14 liegt an Masse: passt zu Modulen von Watterott und BIGTREETECH; Module anderer Hersteller vorher vergleichen. DRV8825 und A4988 laufen auf diesem Platz nicht.' : 'Nur DRV8825 und A4988 passen auf diesen Platz, ein TMC2209 braucht eine andere Beschaltung.'}`
    ]
  }
}

// ---------------------------------------------------------------- Not-Aus

/**
 * Not-Aus als Öffner: Ruhestrom über den Kontakt, Optokoppler, Schmitt-Trigger. Unterbrechung, Drahtbruch und fehlende Speisung wirken gleich: ESTOP_OK = Low.
 * Der Schmitt-Trigger ist nötig, weil die Flanken des Optokopplers (einige 10 µs) für die Gatter zu langsam sind (TI SN74LVC1G08: höchstens 10 ns/V bei 3,3 V).
 */
export function estopBlock(volts: 5 | 12 | 24): CircuitBlock {
  const b = inputBlock(volts, true), name: Record<string, string> = { DI_IN: 'ESTOP_IN', DI: 'ESTOP_N', DI_A: 'ESTOP_A' }
  return {
    id: 'estop', title: 'Not-Aus-Eingang (Öffner, drahtbruchsicher)', descr: `Öffner zwischen Speisung und Eingang (${volts} V), Optokoppler und Schmitt-Trigger; geschlossen = Freigabe, offen oder Drahtbruch = Halt.`,
    parts: [
      ...b.parts, cap('C1', '10n', 'C57112', [24, 4], [17.8, 0, 90]),
      { key: 'V', symbol: '74xGxx:74LVC1G14', value: '74LVC1G14', footprint: S235, lcsc: 'C7835', at: [31, 0], board: [21, 0, 0] }, cap('C2', '100n', 'C14663', [38, 6], [24, 0, 90]),
      // Meldung an den Controller über 10 kΩ: Auch ein versehentlich als Ausgang gesetzter Pin zieht den Ausgang des Schmitt-Triggers nicht um (0,33 mA)
      res('R4', '10k', 'C25804', [44, 0], [25.8, 0, 90], 90)
    ],
    nets: [
      ...b.nets.map(n => ({ ...n, name: name[n.name] ?? n.name, pins: [...n.pins, ...(n.name === 'DI' ? ['C1.1', 'V.2'] : n.name === '+3V3' ? ['V.5', 'C2.1'] : n.name === 'GND' ? ['C1.2', 'V.3', 'C2.2'] : [])], ...(n.name === 'DI' ? { kind: 'local' as const } : {}) })),
      { name: 'ESTOP_OK', kind: 'port', pins: ['V.4', 'R4.1'], descr: 'High = Kreis geschlossen, Freigabe erlaubt; nur zu den Gattern' },
      { name: 'ESTOP_MCU', kind: 'port', pins: ['R4.2'], descr: 'Meldung an den Controller, High = geschlossen' }
    ],
    nc: ['V.1'],
    notes: [
      'KEINE zertifizierte Sicherheitsfunktion: einkanalig, ohne Überwachung. Ein Kurzschluss der beiden Leitungen oder ein defektes Bauteil wird nicht erkannt. Für Maschinen gehört ein Sicherheitsrelais nach EN ISO 13850/13849 in die Versorgung der Antriebe.',
      'Kontakt als Öffner anschließen. Reaktion unter 1 ms (gerechnet), ohne Firmware. Der Motor läuft aus, er wird nicht gebremst.', 'WIEDERANLAUF: Die Platine merkt sich den Halt nicht. Nach dem Entriegeln läuft der Antrieb sofort weiter, wenn die Firmware ihn nicht abgemeldet hat. Die Firmware muss bei ESTOP_MCU = Low die Ausgänge abschalten und auf einen neuen Startbefehl warten.'
    ]
  }
}
/**
 * Gatter in einer Steuerleitung. and: Ausgang folgt dem Controller nur bei ESTOP_OK = High (TI SN74LVC1G08, C7666, 255161 Stück); nand: für Freigaben mit
 * Low = ein (TI SN74LVC1G00, C7826, 34435 Stück). Beide: 1 = A, 2 = B, 3 = GND, 4 = Y, 5 = VCC. 10 kΩ halten den Eingang beim Start auf Low = aus.
 */
export function estopGateBlock(kind: 'and' | 'nand'): CircuitBlock {
  const t = kind === 'and' ? { s: '74LVC1G08', l: 'C7666' } : { s: '74LVC1G00', l: 'C7826' }
  return {
    id: 'gate_estop', title: `Not-Aus-Gatter (${t.s})`, descr: kind === 'and' ? 'Lässt das Steuersignal nur durch, solange der Not-Aus-Kreis geschlossen ist.' : 'Freigabe (Low = ein) nur bei geschlossenem Not-Aus-Kreis und Signal vom Controller.',
    parts: [{ key: 'U', symbol: `74xGxx:${t.s}`, value: t.s, footprint: S235, lcsc: t.l, at: [0, 0], board: [0, 0, 0] }, res('R', '10k', 'C25804', [-8, 6], [-3, 0, 90]), cap('C', '100n', 'C14663', [8, 6], [3, 0, 90])],
    nets: [
      { name: 'CTRL', kind: 'port', pins: ['U.1', 'R.1'], descr: 'vom Controller, High = ein' }, { name: 'ESTOP_OK', kind: 'port', pins: ['U.2'] }, { name: 'GATED', kind: 'port', pins: ['U.4'], descr: 'zur Leistungsstufe' },
      { name: '+3V3', kind: 'power', pins: ['U.5', 'C.1'] }, { name: 'GND', kind: 'power', pins: ['U.3', 'R.2', 'C.2'] }
    ],
    notes: ['Dicht an die Leistungsstufe setzen; der Kondensator gehört an VCC und GND des Gatters.']
  }
}
export const IO_BLOCKS = (): CircuitBlock[] => [
  ...([3.3, 5, 10] as AnaRange[]).flatMap(r => [1, 2.45, 2.5, 3.1, 3.3].map(v => anaInBlock(r, v))), ...([10000, 100000] as NtcR[]).flatMap(x => [3.1, 2.5, 2.45].map(v => ntcInBlock(v, x))), anaFeedBlock(), fan4Block(13.2), encoderBlock(),
  ...(Object.keys(STEPPERS) as StepperType[]).map(stepperBlock), estopBlock(5), estopBlock(12), estopBlock(24), estopGateBlock('and'), estopGateBlock('nand')
]

// ---------------------------------------------------------------- Plan

interface Signal { signal: string; why: string; adc?: boolean; need?: 'in' | 'out' | 'pwm' | 'adc' | 'cnt' }
export interface IoCtx {
  req: Requirements; spec?: ControllerSpec; mc: string; source: string; IN: string; inMin: number; inMax: number
  add: (b: CircuitBlock, why: string, rename?: Record<string, string>) => void
  connector: (id: string, title: string, kind: 'terminal' | 'header', nets: string[], notes?: string[], amps?: number) => CircuitBlock
  signals: Signal[]; currents: Record<string, number>; has: (id: string) => boolean
  decide: (d: { topic: string; choice: string; why: string; alternatives: string[]; risks: string[] }) => void
  warn: (t: string) => void; stop: (t: string) => void
}
/** Leitungen auf Klemmen zu höchstens vier Kanälen verteilen */
function terminals(c: IoCtx, id: string, title: string, nets: string[], lead: string[], notes: string[]) {
  for (let a = 0, j = 1; a < nets.length; a += 4, j++) c.add(c.connector(j > 1 ? `${id}${j}` : id, title, 'terminal', [...lead, ...nets.slice(a, a + 4), 'GND'], notes), `Klemme: ${title}`)
}
/** Setzt die gewünschten Anschlüsse ein; Rückgabe: zusätzlicher Strom aus dem Eingang (A) */
export function planIo(c: IoCtx): number {
  const n = (id: IoId) => ioCount(c.req, id), many = (id: IoId) => `${n(id)} ${IO_NAMES[id][n(id) === 1 ? 0 : 1]}`, vAdc = Math.min(3.3, c.spec?.adc.vMax ?? 3.3), dc = c.source === 'dc'
  let amps = 0
  if (n('ana_in')) {
    const range = c.req.anaRange ?? 3.3, d = anaDivider(range, vAdc), feed = range === 3.3
    for (let k = 1; k <= n('ana_in'); k++) {
      c.add(anaInBlock(range, vAdc), `Analogeingang ${k}`, { AIN_X: `AIN${k}_X`, AIN: `AIN${k}` })
      c.signals.push({ signal: `AIN${k}`, why: `Analogeingang ${k}: Eingangsspannung × ${de(d.ratio, 3)}`, adc: true, need: 'adc' })
    }
    if (feed) c.add(anaFeedBlock(), 'Speisung für Potis und Fühler an der Klemme')
    if (feed) c.currents.ANA_3V3 = 0.1
    terminals(c, 'j_ana', 'Analogeingänge', Array.from({ length: n('ana_in') }, (_, i) => `AIN${i + 1}_X`), feed ? ['ANA_3V3'] : [], [feed ? 'Pin 1 = rund 3 V für Fühler oder Poti, letzter Pin = Masse. Poti: Enden an Pin 1 und Masse, Schleifer an den Eingang.' : `Letzter Pin = Masse. Signal 0–${de(range)} V gegen diese Masse.`])
    c.decide({
      topic: 'Analogeingänge', choice: `${many('ana_in')} 0–${de(range)} V: Teiler ${kOhm(d.r1)}/${kOhm(d.r2)}, 100 nF, ESD-Diode und Klemmdioden${feed ? '; rund 3 V für Poti oder Fühler an der Klemme, gegen Fremdspannung gesperrt' : ''}`,
      why: `Der Analogeingang des ${c.mc || 'Controllers'} misst bis ${de(vAdc, 2)} V; ${de(range)} V außen ergeben ${de(range * d.ratio, 2)} V am Pin. Der hohe Reihenwiderstand begrenzt den Strom, wenn versehentlich 24 V anliegen.`,
      alternatives: ['Externer 16-Bit-Wandler (ADS1115) am I²C-Bus für genaue Messungen', ...(feed ? ['Bereich 0–10 V für Industriesignale (anaRange 10)'] : [])],
      risks: ['Der eingebaute Wandler ist ohne Abgleich nur einige Prozent genau.', 'Keine galvanische Trennung: Fühler mit eigener Versorgung an dieselbe Masse legen.', ...(feed ? ['Ein Fühler, der 5 V braucht oder liefert, passt hier nicht: Bereich 0–5 V wählen.'] : [])]
    })
  }
  if (n('ntc_in')) {
    const r25 = c.req.ntcR ?? 10000, p = ntcPull(vAdc, r25)
    if (!p) c.stop(`NTC-Eingang: Der ${c.mc} misst nur bis ${de(vAdc)} V, damit ist ein NTC nicht sinnvoll auszuwerten – Controller mit größerem Messbereich wählen.`)
    else {
      for (let k = 1; k <= n('ntc_in'); k++) {
        c.add(ntcInBlock(vAdc, r25), `Temperaturfühler ${k}`, { NTC_X: `NTC${k}_X`, NTC: `NTC${k}` })
        c.signals.push({ signal: `NTC${k}`, why: `NTC ${k}: Spannung sinkt mit der Temperatur`, adc: true, need: 'adc' })
      }
      terminals(c, 'j_ntc', 'NTC-Fühler', Array.from({ length: n('ntc_in') }, (_, i) => `NTC${i + 1}_X`), [], [`Fühler ${r25 / 1000} kΩ zwischen Eingang und Masse (letzter Pin), Polung egal.`])
      c.decide({
        topic: 'NTC-Fühler', choice: `${many('ntc_in')} für ${r25 / 1000}-kΩ-Fühler: ${kOhm(p.r)}Ω nach 3,3 V, Filter 10 kΩ/100 nF, Schutz an der Klemme`,
        why: `Mit ${kOhm(p.r)}Ω reicht die Spannung von ${de(p.cold, 2)} V bei ${p.min} °C bis ${de(p.hot, 2)} V bei ${p.max} °C; außerhalb ist nicht sinnvoll messbar (B = 3950 K, gerechnet) und bleibt im Messbereich des ${c.mc || 'Controllers'}.`,
        alternatives: ['DS18B20 (digital) bei langen Leitungen', 'PT1000 mit Messverstärker für genaue Werte'], risks: [`Der Fühler muss ${r25 / 1000} kΩ bei 25 °C haben: Mit einem anderen Wert zeigt die Firmware eine völlig falsche Temperatur, an einer Heizung ist das gefährlich. B-Wert prüfen.`, 'Eine Übertemperatursicherung ersetzt der Fühler nicht: Heizungen brauchen zusätzlich eine Thermosicherung.']
      })
    }
  }
  if (n('fan4')) {
    if (!dc || c.inMin < 10.8 - 0.01 || c.inMax > 13.2 + 0.01) c.stop(`4-poliger Lüfter: Er braucht 12 V (± 5 %) an der Versorgungsklemme, geplant ist ${dc ? `${de(c.inMin)}–${de(c.inMax)} V` : c.source === 'usb' ? '5 V aus USB' : 'eine Akkuzelle'}. Ein 12-V-Netzteil wählen; einen 12-V-Regler gibt es im Baukasten nicht.`)
    else {
      for (let k = 1; k <= n('fan4'); k++) {
        c.add(fan4Block(c.inMax), `Lüfter ${k}`, { '+12V': c.IN, FAN_12V: `FAN${k}_12V`, FAN_CTRL: `FAN${k}_CTRL`, FAN_PWM: `FAN${k}_PWM`, FAN_TACH: `FAN${k}_TACH` })
        c.signals.push({ signal: `FAN${k}_PWM`, why: `Lüfter ${k}: 25 kHz, umgekehrt (0 % = volle Drehzahl)`, need: 'pwm' }, { signal: `FAN${k}_TACH`, why: `Lüfter ${k}: Tacho, zwei Impulse je Umdrehung`, need: 'in' })
        c.currents[`FAN${k}_12V`] = FAN_A; c.currents[`FAN${k}_CTRL`] = 0.008
      }
      amps += FAN_A * n('fan4')
      c.decide({
        topic: 'Lüfter', choice: `${n('fan4')} × 4-poliger Lüfterstecker (Molex 47053-1000): 12 V über PTC, Tacho mit Pull-up, PWM 25 kHz über Open-Drain`,
        why: 'So verlangt es die Intel-Spezifikation für 4-polige Lüfter: Die 12 V liegen dauernd an, geregelt wird nur über die PWM-Leitung. Die Versorgung zu takten stört Tacho und Elektronik im Lüfter.',
        alternatives: ['3-poliger Lüfter am selben Stecker: läuft dann ungeregelt, der Tacho geht'], risks: ['Das Netzteil muss 11,4–12,6 V liefern (12 V ± 5 %).', `Gerechnet mit ${de(FAN_A)} A je Lüfter, dem Höchstwert der Spezifikation; übliche Gehäuselüfter ziehen 0,1–0,3 A (Richtwert).`, 'Der Transistor kehrt das PWM-Signal um.']
      })
    }
  }
  for (let k = 1; k <= n('encoder'); k++) {
    c.add(encoderBlock(), `Drehgeber ${k} zur Bedienung`, { ENC_A: `ENC${k}_A`, ENC_B: `ENC${k}_B`, ENC_SW: `ENC${k}_SW` })
    c.signals.push({ signal: `ENC${k}_A`, why: `Drehgeber ${k}, Spur A`, need: 'in' }, { signal: `ENC${k}_B`, why: `Drehgeber ${k}, Spur B`, need: 'in' }, { signal: `ENC${k}_SW`, why: `Drehgeber ${k}, Knopf: gedrückt = Low`, need: 'in' })
  }
  if (n('encoder')) c.decide({
    topic: 'Drehgeber', choice: `${n('encoder')} × Bourns PEC11R-4215F-S0024 (24 Rasten, mit Taster) auf der Platine, Filter nach Datenblatt`, why: 'Ein Drehgeber zählt endlos in beide Richtungen und behält keine Stellung; die Firmware speichert den Wert. Pull-up und Filter folgen der Schaltung im Datenblatt.',
    alternatives: ['Poti am Analogeingang, wenn die Stellung auch nach dem Ausschalten gelten soll', 'Drehgeber abgesetzt in der Frontplatte über eine Stiftleiste'], risks: ['Durchsteckteil: von Hand löten oder Bestückung anfragen.', 'Für Motoren (Positionsgeber mit vielen Impulsen) ist dieser Eingang zu langsam.']
  })
  if (n('stepper')) {
    const type = c.req.stepperType ?? 'DRV8825', t = STEPPERS[type], want = c.req.stepperCurrent ?? t.amps, stoss = surgeVolts(c.inMax)
    if (!dc || c.inMin < t.vMin - 0.01 || c.inMax > t.vMax + 0.01) c.stop(`Schrittmotor: Das Modul ${type} braucht ${de(t.vMin)}–${de(t.vMax)} V an der Versorgungsklemme, geplant ist ${dc ? `${de(c.inMin)}–${de(c.inMax)} V` : c.source === 'usb' ? '5 V aus USB' : 'eine Akkuzelle'}. Üblich sind 12 oder 24 V.`)
    else if (stoss > t.vAbs) c.stop(`Schrittmotor: Beim Stoß auf der ${de(c.inMax)}-V-Versorgung lässt die Schutzdiode am Eingang bis ${de(stoss)} V durch, das Modul ${type} hält nur ${de(t.vAbs)} V aus. ${stoss <= STEPPERS.DRV8825.vAbs ? 'Ein DRV8825-Modul (47 V) passt, oder' : 'Möglich ist'} ein Netzteil mit 12 V.`)
    else if (want > t.cooled + 0.01) c.stop(`Schrittmotor: ${de(want)} A je Phase schafft kein Steckmodul (${type} höchstens ${de(t.cooled)} A mit Kühlung) – ein externer Treiber mit Schritt- und Richtungseingang ist nötig.`)
    else {
      for (let k = 1; k <= n('stepper'); k++) {
        c.add(stepperBlock(type), `Schrittmotor ${k}`, { VMOT: c.IN, STEP: `STEP${k}`, DIR: `DIR${k}`, ST_A1: `ST${k}_A1`, ST_A2: `ST${k}_A2`, ST_B1: `ST${k}_B1`, ST_B2: `ST${k}_B2` })
        const buffer = loadCapFor(c.inMax); if (buffer) c.add({ ...loadCapBlock(buffer), title: `Pufferkondensator ${buffer.value} am Motortreiber` }, `Puffer direkt am Treiber ${k}: Ohne ihn zerstören Überschwinger das Modul`, { V_LOAD: c.IN })
        else c.warn(`Schrittmotor: Für ${de(c.inMax)} V fehlt ein passender Pufferkondensator – mindestens 47 µF direkt an VMOT ergänzen.`)
        c.add(c.connector(`j_st${k}`, `Schrittmotor ${k}`, 'terminal', [`ST${k}_A2`, `ST${k}_A1`, `ST${k}_B1`, `ST${k}_B2`], ['Pin 1 und 2 = Spule A, Pin 3 und 4 = Spule B. Spulen mit dem Ohmmeter suchen; dreht der Motor falsch, eine Spule umpolen.'], want), `Klemme für Schrittmotor ${k}`)
        c.signals.push({ signal: `STEP${k}`, why: `Schrittmotor ${k}: jeder Impuls ein Mikroschritt`, need: 'out' }, { signal: `DIR${k}`, why: `Schrittmotor ${k}: Drehrichtung`, need: 'out' })
        for (const o of ['A1', 'A2', 'B1', 'B2']) c.currents[`ST${k}_${o}`] = want
      }
      c.signals.push({ signal: 'ST_NEN', why: 'Freigabe aller Schrittmotoren, Low = bestromt; 10 kΩ halten sie beim Start aus', need: 'out' })
      amps += want * n('stepper')
      if (want > t.amps) c.warn(`Schrittmotor: ${de(want)} A je Phase gehen nur mit großem Kühlkörper und Luftstrom auf dem Modul (sonst ${de(t.amps)} A).`)
      c.decide({
        topic: 'Schrittmotoren', choice: `${n('stepper')} × Steckplatz für ein Treibermodul ${type}, ${t.step}, Klemme für zwei Spulen, ausgelegt für ${de(want)} A je Phase`,
        why: `Das Modul bringt Endstufe, Strommessung und Einstellpoti mit und lässt sich nach einem Defekt tauschen. Der Platz ist für das Modul ${type} beschaltet; die Platine liefert Versorgung, Puffer und Steuersignale. ${de(t.vMin)}–${de(t.vMax)} V sind zulässig.`,
        alternatives: ['TMC2209-Modul für leisen Lauf (an 12 V; für 24 V fehlt ihm die Reserve gegen Stöße)', 'Treiber fest auf der Platine – im Baukasten noch nicht vorhanden'],
        risks: ['Das Modul wird extra gekauft und gesteckt; es ist nicht in der Stückliste der Bestückung.', 'Der Strom wird am Modul eingestellt – ohne Einstellung überhitzen Motor oder Treiber.', 'Motor nie unter Spannung an- oder abstecken.', ...(c.req.stepperCurrent ? [] : [`Kein Motorstrom genannt: gerechnet mit ${de(want)} A je Phase.`])]
      })
    }
  }
  if (n('estop')) planEstop(c)
  return amps
}
/** Steuerleitungen, die der Not-Aus hardwareseitig trennt. Der DRV8833 hat eine gemeinsame Freigabe, alle anderen Stufen je Leitung. */
function planEstop(c: IoCtx) {
  const names = c.signals.map(s => s.signal), slept = names.includes('MOT_SLEEP')
  const cut = c.signals.filter(s => s.signal === 'ST_NEN' || s.signal === 'MOT_SLEEP' || /^(?:LOAD|RELAY)\d+$/.test(s.signal) || !slept && /^M\d+_(?:PWM|IN\d)$/.test(s.signal))
  const feedHi = c.source === 'battery' ? 3.3 : c.inMax, from = c.source === 'battery' ? '+3V3' : c.IN, volts: 5 | 12 | 24 = feedHi <= 6 ? 5 : feedHi <= 16 ? 12 : 24
  if (names.some(s => /^ESC\d/.test(s))) c.stop('Not-Aus: Die Anschlüsse für fertige Regler (ESC) haben keine Freigabe, die BoardLab trennen kann – der Not-Aus gehört dort in die Akku- oder Versorgungsleitung.')
  if (!c.has('di_feed')) c.add(inputFeedBlock(feedHi), 'Speisung des Not-Aus-Kreises', { V_FEED: from })
  c.add(estopBlock(volts), 'Not-Aus-Kreis: offen oder unterbrochen = Halt')
  c.add(c.connector('j_estop', 'Not-Aus', 'terminal', ['DI_FUSED', 'ESTOP_IN'], ['Öffner zwischen Pin 1 und Pin 2. Keine zertifizierte Sicherheitsfunktion.']), 'Klemme für den Not-Aus-Taster')
  c.currents.DI_FUSED = (c.currents.DI_FUSED ?? 0) + 0.01
  for (const s of cut) {
    const out = s.signal
    if (out === 'ST_NEN') { s.signal = 'ST_EN'; s.why = 'Freigabe aller Schrittmotoren, High = bestromt (über das Not-Aus-Gatter)' } else { s.signal = `${out}_REQ`; s.why += '; läuft über das Not-Aus-Gatter' }
    c.add(estopGateBlock(out === 'ST_NEN' ? 'nand' : 'and'), `Trennt ${out} beim Not-Aus`, { CTRL: s.signal, GATED: out })
  }
  c.signals.push({ signal: 'ESTOP_MCU', why: 'Not-Aus-Kreis: High = geschlossen, Low = Halt oder Drahtbruch', need: 'in' })
  if (!cut.length) c.warn('Not-Aus: Auf der Platine gibt es keine Leistungsstufe, die er abschalten könnte – er meldet nur an den Controller.')
  c.decide({
    topic: 'Not-Aus', choice: `Eingang für einen Öffner (Drahtbruch = Halt)${cut.length ? `, trennt ${cut.length === 1 ? 'eine Steuerleitung' : `${cut.length} Steuerleitungen`} ohne Firmware über Logikgatter` : ''}; Meldung an den Controller`,
    why: 'Ein Öffner führt im Betrieb Strom: Taster gedrückt, Draht ab oder Speisung weg wirken gleich. Die Gatter schalten die Leistungsstufen auch dann ab, wenn die Firmware hängt.',
    alternatives: ['Sicherheitsrelais oder Schütz in der Versorgung der Antriebe – bei Verletzungsgefahr Pflicht'],
    risks: ['Keine zertifizierte Sicherheitsfunktion (einkanalig, keine Überwachung, Querschluss unerkannt). Für Maschinen gilt EN ISO 13850.', 'Die Versorgung der Antriebe bleibt an; ein durchlegierter Leistungstransistor wird so nicht abgeschaltet.', 'Wiederanlauf: Es gibt keine Selbsthaltung auf der Platine. Nach dem Entriegeln läuft der Antrieb sofort weiter, wenn die Firmware ihn nicht abgemeldet hat – dort einen neuen Startbefehl verlangen.', 'Der Controller liest den Kreis über 10 kΩ mit; die Firmware kann die Freigabe nicht übersteuern.', ...(names.includes('ST_NEN') || cut.some(s => s.signal === 'ST_EN') ? ['Schrittmotoren verlieren beim Not-Aus ihr Haltemoment: Eine senkrechte Achse sackt ab und braucht eine Bremse.'] : [])]
  })
}

// ---------------------------------------------------------------- Wunsch lesen

const NUM_WORD: Record<string, number> = { ein: 1, eine: 1, einen: 1, einem: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8 }
const NUM = '(?<![\\wäöüß.,-])(\\d{1,4}|zwei|drei|vier|fünf|sechs|sieben|acht)(?:\\s*x\\s*|\\s*×\\s*|\\s+)'
/** Eigenschaftswörter zwischen Zahl und Anschluss („2 kleine analoge Eingänge“), keine Einheit und kein Bindewort („24 V und Poti“) */
const ADJ = '(?:(?!(?:und|oder|an|den|der|einen|einer|einem|eine)\\s)[a-zäöüß-]{2,}(?:e|en|er|es)\\s+){0,2}?'
export const ANA_KEY = 'analog\\w*[\\s-]*(?:(?:mess|fühler|sensor)?-?eing[aä]ng\\w*|inputs?|sensor\\w*|fühler\\w*|(?:boden)?feuchte\\w*)|analogeing[aä]ng\\w*|\\badc[\\s-]*(?:eing[aä]ng\\w*|inputs?|kan[aä]l\\w*)|(?:eing[aä]ng\\w*|inputs?)\\s+(?:für\\s+|mit\\s+)?0\\s*-\\s*(?:5|10)\\s*-?\\s*v|sensor\\w*\\s+(?:mit\\s+)?0\\s*-\\s*(?:5|10)\\s*-?\\s*v|0\\s*-\\s*(?:5|10)\\s*-?\\s*v[\\s-]*(?:eing[aä]ng\\w*|inputs?|signal\\w*|sensor\\w*)|\\bpotis?\\b|potentiometer\\w*|potenziometer\\w*|dreh-?(?:regler|kn[oö]pf)\\w*|schieberegler\\w*'
const FAN_KEY = '(?:pc-?\\s?)?lüfter\\w*[^.;,]{0,14}(?:4|vier)[- ]?(?:pol|pin)\\w*|(?:4|vier)[- ]?(?:pol|pin)\\w*[^.;,]{0,18}lüfter\\w*|pwm-?\\s?lüftern?(?![a-zäöüß])'
export const STEP_KEY = 'schrittmotor\\w*|stepper\\w*|\\bnema\\s?-?\\d+\\w*'
const KEYS: Record<IoId, string> = { ana_in: ANA_KEY, ntc_in: '(?:\\bntcs?\\b|thermistor\\w*|heißleiter\\w*)(?:[\\s-]*(?:eing[aä]ng|fühler|sensor|anschl[uü]ss)\\w*)?', fan4: FAN_KEY, encoder: 'drehgeber\\w*|dreh-?encoder\\w*|\\bencoder\\w*', stepper: STEP_KEY, estop: 'not-?\\s?(?:aus|halt|stopp?)(?![a-zäöüß])(?:[\\s-]*(?:eing[aä]ng|taster|kreis)\\w*)?|e-?stop\\b|emergency[- ]stop' }
/** Leerzeichen statt der Fundstellen; die Zahl davor geht mit, sonst zählte sie zum nächsten Wort */
function blank(t: string, ids: readonly IoId[]): string {
  let s = t
  for (const id of ids) s = s.replace(new RegExp(`(?:${NUM}${ADJ})?(?:${KEYS[id]})`, 'g'), m => ' '.repeat(m.length))
  return ids.includes('fan4') ? s.replace(/(?:pc-?\s?|gehäuse)?lüfter\w*/g, m => ' '.repeat(m.length)) : s
}
/** Wunschtext ohne diese Anschlüsse: für das Nachzählen von Lasten und Schalteingängen am Wortlaut */
export const withoutIo = (text: string): string => { const t = text.toLowerCase(); return blank(t, IO_IDS.filter(id => new RegExp(KEYS[id]).test(t))) }
/** Netze am Controller, an denen ein gebauter Anschluss zu erkennen ist */
export const IO_NET: Record<IoId, RegExp> = { ana_in: /^AIN\d+$/, ntc_in: /^NTC\d+$/, fan4: /^FAN\d+_PWM$/, encoder: /^ENC\d+_A$/, stepper: /^STEP\d+$/, estop: /^ESTOP_MCU$/ }
export interface IoWish { extras: IoId[]; counts: Partial<Record<IoId, number>>; known: string[]; /** genannte Anzahl über der Höchstzahl */ over: [IoId, number][]; anaRange?: AnaRange; stepperType?: StepperType; stepperCurrent?: number; ntcR?: NtcR; /** Text ohne die gefundenen Anschlüsse (gleich lang), damit sie nicht noch einmal als Last, Eingang oder Taster zählen */ rest: string }
/** Liest die Anschlüsse aus dem klein geschriebenen Wunsch. present = Vorkommen ohne Verneinung */
export function readIo(t: string, present: (t: string, re: string) => boolean): IoWish {
  const out: IoWish = { extras: [], counts: {}, known: [], over: [], rest: t }
  for (const id of IO_IDS) {
    if (!present(t, KEYS[id])) continue
    out.extras.push(id)
    const m = new RegExp(`${NUM}${ADJ}(?:${KEYS[id]})`).exec(t), n = m ? NUM_WORD[m[1]] ?? Number(m[1]) : 0
    if (n > 0 && id !== 'estop') { out.counts[id] = Math.min(n, IO_MAX[id]); out.known.push('counts.' + id); if (n > IO_MAX[id]) out.over.push([id, n]) }
  }
  if (out.extras.includes('ana_in')) { const v = /(?<![\d.,])0\s*-\s*(5|10)\s*-?\s*v/.exec(t); if (v) { out.anaRange = Number(v[1]) as AnaRange; out.known.push('anaRange') } }
  if (out.extras.includes('ntc_in')) {
    const m = /(?:ntcs?|thermistor\w*|heißleiter\w*)[^.;\d]{0,14}(100?)[\s-]*k|(?<![\d.,])(100?)[\s-]*k\s*(?:Ω|ohm)?[\s-]*(?:ntc|thermistor|heißleiter)/.exec(t.toLowerCase())
    if (m) { out.ntcR = Number(m[1] ?? m[2]) * 1000 as NtcR; out.known.push('ntcR') }
    // 3D-Drucker und Heizbetten haben üblicherweise 100 kΩ: angenommen und als Annahme genannt
    else if (/3-?d-?druck|heizbett|druckbett|hot-?end|extruder/.test(t)) out.ntcR = 100000
  }
  if (out.extras.includes('stepper')) {
    if (/tmc\s?-?22\d\d/.test(t)) out.stepperType = 'TMC2209'; else if (/a4988/.test(t)) out.stepperType = 'A4988'; else if (/drv8825/.test(t)) out.stepperType = 'DRV8825'
    if (out.stepperType) out.known.push('stepperType')
    const a = new RegExp(`(?:${STEP_KEY})[^.;]{0,30}?(?<![\\d.,])(\\d(?:[.,]\\d+)?)\\s*a(?![a-zäöüß])`).exec(t); if (a) { out.stepperCurrent = Number(a[1].replace(',', '.')); out.known.push('stepperCurrent') }
  }
  // Poti und Drehknopf bleiben stehen: „Drehzahl mit Poti“ entscheidet, dass geregelt und nicht gemessen wird
  const knob = /poti|poten|dreh|schieb/.test(new RegExp(KEYS.ana_in).exec(t)?.[0] ?? '')
  out.rest = blank(t, knob ? out.extras.filter(id => id !== 'ana_in') : out.extras)
  return out
}
