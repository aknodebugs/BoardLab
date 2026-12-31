// Bauteilmodelle der Schaltungssimulation: Kennwerte je Typ mit typischem, kleinstem und größtem Wert und Fundstelle, dazu die
// Umrechnung in die Größen des Lösers (engine.ts). Andere Module dürfen die Kennwerte mitbenutzen.
//
// Herkunft: trust 'datenblatt' = im genannten Datenblatt nachgeschlagen (Tabelle) oder aus der Kennlinie abgelesen; 'richtwert' = üblicher
// Wert der Bauart, nicht für dieses Teil nachgeschlagen; 'geschaetzt' = Annahme. Alles bei 25 °C Sperrschichttemperatur.
import type { Trust } from '../calc/basis'
import type { PartData } from '../parts/db'
import { DAY } from '../parts/origin'
import { VT_DEFAULT } from './netlist'

export interface Par { typ: number; min?: number; max?: number; unit: string; trust: Trust; src: string }
const de = (v: number) => String(+v.toPrecision(3)).replace('.', ',')
const par = (typ: number, unit: string, trust: Trust, src: string, min?: number, max?: number): Par => ({ typ, unit, trust, src, ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) })
/** Klartext eines Kennwerts: „0,66 V (0,58–0,7 V, Datenblatt …)“ */
export function parText(p: Par): string {
  const r = p.min !== undefined && p.max !== undefined ? `${de(p.min)}–${de(p.max)} ${p.unit}` : p.max !== undefined ? `höchstens ${de(p.max)} ${p.unit}` : p.min !== undefined ? `mindestens ${de(p.min)} ${p.unit}` : ''
  return `${de(p.typ)} ${p.unit} (${r ? r + '; ' : ''}${p.trust === 'datenblatt' ? '' : p.trust === 'richtwert' ? 'Richtwert: ' : 'geschätzt: '}${p.src})`
}
/** Vermerk an jeder Fundstelle, die wirklich gelesen wurde (siehe parts/origin.ts); tests/partSources.ts prüft, dass keine Zeile „datenblatt“ ohne ihn steht */
const GEL = `(nachgelesen ${DAY})`
const RW = 'übliche Datenblattwerte dieses Typs, nicht nachgeschlagen'
/** Eine Zeile gilt auch für ähnliche Typen; „Datenblatt“ darf aber nur am nachgeschlagenen Typ (exact) stehen, sonst ist es ein Richtwert */
const asRow = <T extends { trust?: Trust; src: string; name: string; exact?: RegExp }>(r: T, text: string): T => r.exact && (r.trust ?? 'datenblatt') === 'datenblatt' && !r.exact.test(text) ? { ...r, trust: 'richtwert', src: `wie ${r.name} gerechnet, für diesen Typ nicht nachgeschlagen; ${r.src}` } : r

// ------------------------------------------------------------------ Dioden
/** Größen des Lösers für eine Diode */
export interface DiodeEl { is: number; n: number; rs: number; bv?: number; ibv?: number; nvz?: number }
export type DiodeKind = 'silizium' | 'schottky' | 'led' | 'zener' | 'tvs'
export interface DiodeModel { kind: DiodeKind; name: string; el: DiodeEl; par: Record<string, Par>; /** Zweirichtungstyp (TVS …CA) */ bidir?: boolean }

/** Kennlinie U = n·Ut·ln(I/Is) + Rs·I durch bis zu drei Punkte [I, U] (genau, solange Rs ≥ 0); bei nur einem Punkt mit dem Idealitätsfaktor n1. */
export function fitDiode(pts: [number, number][], n1 = 1.8): DiodeEl {
  const from = (a: number, rs: number, [i, u]: [number, number]): DiodeEl => ({ is: Math.exp(-(u - rs * i) / a) * i, n: a / VT_DEFAULT, rs })
  if (pts.length === 1) return from(n1 * VT_DEFAULT, 0, pts[0])
  const [p, q, s] = pts, l1 = Math.log(q[0] / p[0])
  if (s) {
    const l2 = Math.log(s[0] / q[0]), d1 = q[1] - p[1], d2 = s[1] - q[1], i1 = q[0] - p[0], i2 = s[0] - q[0], det = l1 * i2 - l2 * i1
    const a = (d1 * i2 - d2 * i1) / det, rs = (l1 * d2 - l2 * d1) / det
    if (a > 0 && rs >= 0) return from(a, rs, q)
    return fitDiode([p, s])
  }
  return from((q[1] - p[1]) / l1, 0, q)
}
/** Spannung an einer Diode beim Strom i (Umkehrung der Kennlinie, Durchlass) */
export const diodeV = (d: DiodeEl, i: number) => d.n * VT_DEFAULT * Math.log(i / d.is + 1) + d.rs * i

interface DiodeRow { re: RegExp; /** nachgeschlagener Typ, siehe asRow */ exact?: RegExp; name: string; kind: 'silizium' | 'schottky'; pts: [number, number][]; max: [number, number]; src: string; trust?: Trust }
const DIODES: DiodeRow[] = [
  { re: /1N4148|1N914|LL4148|BAV(16|19|20|21|70|99)|BAS16|BAW56|1SS355|1N4448/, exact: /1N4148/, name: '1N4148', kind: 'silizium', pts: [[1e-3, 0.605], [1e-2, 0.725], [0.1, 0.873]], max: [0.01, 1], src: `Vishay 81857 Rev. 1.6, Abb. 2 (abgelesen ±0,01 V) und Tabelle ${GEL}` },
  { re: /1N400[1-7]|(?<![0-9])M[17](?![0-9])|SM400\d|(?<![A-Z])R?S1[A-M](?![0-9A-Z])/, exact: /1N400[1-7]/, name: '1N400x', kind: 'silizium', pts: [[0.1, 0.748], [1, 0.904], [3, 1.03]], max: [1, 1.1], src: `Vishay 88503 (29.04.2020), Abb. 4 und Tabelle ${GEL}` },
  { re: /SS1[2-4](?![0-9])|1N581[789]|B5819|SK1[2-4](?![0-9])|MBR0?5\d0|MBRS1[34]0|B581[789]W/, exact: /SS1[2-4]/, name: 'SS14', kind: 'schottky', pts: [[0.1, 0.32], [1, 0.4255], [3, 0.565]], max: [1, 0.5], src: `Vishay 88746 (23.04.2020), Abb. 3 und Tabelle ${GEL}` },
  { re: /SS3[2-4](?![0-9])|1N582[012]|SK3[2-4](?![0-9])|MBRS3[34]0|SS5[2-4](?![0-9])|B3[34]0A/, exact: /SS3[2-4]/, name: 'SS34', kind: 'schottky', pts: [[0.1, 0.285], [1, 0.363], [3, 0.4215]], max: [3, 0.5], src: `Vishay 88751 (23.04.2020), Abb. 3 und Tabelle ${GEL}` },
  { re: /BAT4\d|BAT54|BAT8[56]|SD103|BAS8[56]/, name: 'BAT43', kind: 'schottky', pts: [[1e-3, 0.24], [0.015, 0.35], [0.2, 0.75]], max: [0.015, 0.45], src: 'übliche Kennlinie kleiner Schottky-Dioden, nicht nachgeschlagen', trust: 'richtwert' },
  { re: /BAS[47]0/, name: 'BAS40/BAS70', kind: 'schottky', pts: [[1e-3, 0.36], [0.01, 0.48], [0.04, 0.8]], max: [1e-3, 0.41], src: 'Kennlinie nach den Grenzwerten 0,38–0,41 V bei 1 mA geschätzt', trust: 'geschaetzt' },
  { re: /(?<![A-Z])(US1|ES1|UF400|HER10|MUR1)[1-9A-M]/, name: 'schnelle Gleichrichterdiode', kind: 'silizium', pts: [[0.1, 0.95], [1, 1.25], [3, 1.6]], max: [1, 1.7], src: 'schnelle Dioden 1 A haben je nach Spannungsklasse höchstens 1,0 bis 1,7 V, typischer Verlauf angenommen', trust: 'geschaetzt' }
]
/** LED je Farbe: Kennlinie aus dem Herstellerdiagramm [I, U], Höchstwert bei 20 mA aus der Tabelle */
const LED_SRC = (t: string) => `Würth Elektronik WL-SMCW ${t}, Diagramm „Forward Current vs. Forward Voltage“ und Tabelle ${GEL}`
const LEDS: { re: RegExp; exact?: RegExp; name: string; pts: [number, number][]; max: number; src: string; trust?: Trust }[] = [
  { re: /\bir\b|infrared|infrarot|\b(940|850)\s*nm/i, name: 'Infrarot', pts: [[0.02, 1.2], [0.1, 1.35]], max: 1.6, src: 'übliche Werte für GaAlAs-Sender 940 nm', trust: 'richtwert' },
  { re: /blue|blau/i, exact: /150060BS75000/, name: 'blau', pts: [[1e-3, 2.47], [1e-2, 2.942], [2e-2, 3.101]], max: 3.5, src: LED_SRC('150060BS75000') },
  { re: /white|weiss|weiß|warm|\d{4}\s?K\b/i, name: 'weiß', pts: [[1e-3, 2.47], [1e-2, 2.942], [2e-2, 3.101]], max: 3.5, src: 'Kennlinie der blauen LED (weiße LED = blauer Chip mit Leuchtstoff): ' + LED_SRC('150060BS75000'), trust: 'richtwert' },
  { re: /yellow[-_ ]?green|gelbgrün|570\s*nm/i, exact: /150060VS75000/, name: 'gelbgrün', pts: [[1e-3, 1.925], [1e-2, 2.057], [2e-2, 2.099]], max: 2.4, src: LED_SRC('150060VS75000') },
  { re: /green|grün|gruen/i, exact: /150060GS75000/, name: 'grün', pts: [[1e-3, 2.638], [1e-2, 3.088], [2e-2, 3.239]], max: 3.5, src: LED_SRC('150060GS75000') + ' (ältere gelbgrüne LED: etwa 2,06 V)' },
  { re: /orange|amber|bernstein|yellow|gelb/i, exact: /150060YS75000/, name: 'gelb', pts: [[1e-3, 1.873], [1e-2, 1.974], [2e-2, 2.005]], max: 2.4, src: LED_SRC('150060YS75000') },
  { re: /(?<![a-zäöü])(red|rot)\b/i, exact: /150060RS75000/, name: 'rot', pts: [[1e-3, 1.778], [1e-2, 1.912], [2e-2, 1.954]], max: 2.4, src: LED_SRC('150060RS75000') }
]
export function ledModel(text: string): DiodeModel {
  const hit = LEDS.find(l => l.re.test(text)) ?? LEDS.find(l => l.exact?.test(text)), known = hit && asRow({ ...hit, name: `LED ${hit.name}` }, text), l = known ?? LEDS[LEDS.length - 1]
  const el = fitDiode(l.pts), v = diodeV(el, 0.01), hi = known ? diodeV(el, 0.01) + (l.max - diodeV(el, 0.02)) : 3.4
  return { kind: 'led', name: known ? l.name : 'LED (Farbe unbekannt, wie rot gerechnet)', el, par: { Vf: par(v, 'V bei 10 mA', known ? l.trust ?? 'datenblatt' : 'geschaetzt', known ? l.src : 'Farbe steht nicht am Bauteil; rot 1,9 V, blau und weiß etwa 3 V', known ? undefined : 1.7, hi) } }
}

/** Z-Dioden 350 mW: Diodes Inc. BZX84C, DS18001: Uz je Typ [Nennwert, min, max, Izt in mA, Zzt max bei Izt, Zzk max in Ω bei Izt/5 (ab 27 V Izt/4)] */
const BZX84: [number, number, number, number, number, number][] = [
  [2.4, 2.2, 2.6, 5, 100, 600], [2.7, 2.5, 2.9, 5, 100, 600], [3, 2.8, 3.2, 5, 95, 600], [3.3, 3.1, 3.5, 5, 95, 600], [3.6, 3.4, 3.8, 5, 90, 600], [3.9, 3.7, 4.1, 5, 90, 600], [4.3, 4, 4.6, 5, 90, 600], [4.7, 4.4, 5, 5, 80, 500],
  [5.1, 4.8, 5.4, 5, 60, 480], [5.6, 5.2, 6, 5, 40, 400], [6.2, 5.8, 6.6, 5, 10, 150], [6.8, 6.4, 7.2, 5, 15, 80], [7.5, 7, 7.9, 5, 15, 80], [8.2, 7.7, 8.7, 5, 15, 80], [9.1, 8.5, 9.6, 5, 15, 100], [10, 9.4, 10.6, 5, 20, 150],
  [11, 10.4, 11.6, 5, 20, 150], [12, 11.4, 12.7, 5, 25, 150], [13, 12.4, 14.1, 5, 30, 170], [15, 13.8, 15.6, 5, 30, 200], [16, 15.3, 17.1, 5, 40, 200], [18, 16.8, 19.1, 5, 45, 225], [20, 18.8, 21.2, 5, 55, 225], [22, 20.8, 23.3, 5, 55, 250],
  [24, 22.8, 25.6, 5, 70, 250], [27, 25.1, 28.9, 2, 80, 300], [30, 28, 32, 2, 80, 300], [33, 31, 35, 2, 80, 325], [36, 34, 38, 2, 90, 350], [39, 37, 41, 2, 130, 350]
]
const E_1N47 = [3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1, 10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36]
const E_52 = [2.4, 2.5, 2.7, 2.8, 3, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6, 6.2, 6.8, 7.5, 8.2, 8.7, 9.1, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 22, 24, 25, 27, 28, 30, 33, 36, 39, 43, 47, 51, 56, 60, 62, 68, 75]
/** 1N5333 … 1N5372 (5 W), Prüfstrom etwa 1,25 W / Uz */
const E_53 = [3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6, 6.2, 6.8, 7.5, 8.2, 8.7, 9.1, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 22, 24, 25, 27, 28, 30, 33, 36, 39, 43, 47, 51, 56, 60, 62]
const FWD = fitDiode(DIODES[0].pts)
/** Woran eine Z-Diode zu erkennen ist (Baureihe oder Text) */
export const ZENER_RE = /ZENER|Z-?DIODE|BZ[TXVGD]|MM[SB]Z|MM[35]Z|1N47[2-6]\d|1N5[23]\d\d|1N59\d\d|1SMA59|TZMC|DDZ|ZMM|ZP[DY]\d|PZU\d|[UK]DZ[VS]?\d|\bZD?\d/i
/** Z-Diode aus Typ oder Wert („BZX84C5V1“, „MMSZ5231“, „1N4733A“, „Zener 5,1V“); undefined, wenn keine Spannung erkennbar ist */
export function zenerModel(text: string): DiodeModel | undefined {
  const t = text.toUpperCase().replace(/,/g, '.')
  let vz: number | undefined, izt: number | undefined, m: RegExpExecArray | null
  if ((m = /1N47(\d\d)/.exec(t)) && +m[1] >= 28) { vz = E_1N47[+m[1] - 28]; izt = vz && 0.25 / vz }
  else if ((m = /(?:MM[SB]Z|1N|MMSZ|BZT)52(\d\d)/.exec(t)) && +m[1] >= 21) { vz = E_52[+m[1] - 21]; izt = vz === undefined ? undefined : +m[1] <= 42 ? 0.02 : 0.125 / vz }
  else if ((m = /1N53(\d\d)/.exec(t)) && +m[1] >= 33) { vz = E_53[+m[1] - 33]; izt = vz && 1.25 / vz }
  else if ((m = /(?:BZ[TXVGD]\d*|MM3Z|ZENER|Z-?DIODE|ZD|MMSZ|TZMC|DDZ|^\s*D?Z?)[^0-9]{0,4}[ABC]?(\d{1,2})V(\d)/.exec(t))) vz = +`${m[1]}.${m[2]}`
  else if ((m = /(?:BZ[TXV]\d+[-_ ]?[ABC]?|MM3Z|ZENER|Z-?DIODE|ZD|TZMC|DDZ|^)[-_ ]{0,2}(\d{1,2}(?:\.\d+)?)\s?V?(?![0-9A-Z])/.exec(t))) vz = +m[1]
  else if ((m = /(?:ZPD|ZPY|ZMM|PZU|[UK]DZ[VS]?|MM3Z|MMSZ|BZ[GD]\d\d[ABC]?)[-_ ]?(\d{1,2}(?:\.\d+)?)(?!\d)/.exec(t))) vz = +m[1] // „MM3Z12VT1G“, „UDZV5.1B“
  if (vz === undefined || !(vz >= 2) || vz > 75) return undefined
  const row = BZX84.reduce((a, b) => Math.abs(b[0] - vz!) < Math.abs(a[0] - vz!) ? b : a), near = Math.abs(row[0] - vz) < 0.02 * vz, ds = near && !izt && /BZX84-?C/.test(t)
  // Der Zuwachs je Faktor e hält beide Grenzen ein: Zzt bei Izt und Zzk bei Izk
  const iz = izt ?? row[3] / 1000, nvz = Math.min(row[4] * row[3], row[5] * (row[3] === 2 ? 0.5 : 1)) / 1000, rz = nvz / iz
  return {
    kind: 'zener', name: `Z-Diode ${de(vz)} V`, el: { ...FWD, bv: vz, ibv: iz, nvz },
    par: {
      Vz: par(vz, `V bei ${de(iz * 1000)} mA`, ds ? 'datenblatt' : 'richtwert', ds ? `Diodes Inc. DS18001 (BZX84C), Tabelle ${GEL}` : izt ? '±5 %, Prüfstrom der Baureihe' : '±5 % und Prüfstrom wie BZX84C angenommen; Leistungstypen werden bei größerem Strom gemessen', ds ? row[1] : 0.95 * vz, ds ? row[2] : 1.05 * vz),
      Rz: par(rz, `Ω bei ${de(iz * 1000)} mA`, ds ? 'datenblatt' : 'richtwert', `Diodes Inc. DS18001, aus den Höchstwerten Zzt und Zzk (typisch weniger) ${GEL}`, undefined, row[4] * row[3] / 1000 / iz)
    }
  }
}
/** Überspannungs-Schutzdioden: Vishay 88390 (SMAJ, 09.01.2024; nachgeschlagen 5, 12, 15, 24, 33 und 58 V, die übrigen nach der genormten Reihe): Sperrspannung → [UBR min, UBR max, Prüfstrom A, Klemmspannung bei Ipp] */
const TVS: Record<string, [number, number, number, number]> = {
  5: [6.4, 7.07, 0.01, 9.2], 6: [6.67, 7.37, 0.01, 10.3], 6.5: [7.22, 7.98, 0.01, 11.2], 7: [7.78, 8.6, 0.01, 12], 7.5: [8.33, 9.21, 0.001, 12.9], 8: [8.89, 9.83, 0.001, 13.6], 8.5: [9.44, 10.4, 0.001, 14.4], 9: [10, 11.1, 0.001, 15.4],
  10: [11.1, 12.3, 0.001, 17], 11: [12.2, 13.5, 0.001, 18.2], 12: [13.3, 14.7, 0.001, 19.9], 13: [14.4, 15.9, 0.001, 21.5], 14: [15.6, 17.2, 0.001, 23.2], 15: [16.7, 18.5, 0.001, 24.4], 16: [17.8, 19.7, 0.001, 26], 17: [18.9, 20.9, 0.001, 27.6],
  18: [20, 22.1, 0.001, 29.2], 20: [22.2, 24.5, 0.001, 32.4], 22: [24.4, 26.9, 0.001, 35.5], 24: [26.7, 29.5, 0.001, 38.9], 26: [28.9, 31.9, 0.001, 42.1], 28: [31.1, 34.4, 0.001, 45.4], 30: [33.3, 36.8, 0.001, 48.4], 33: [36.7, 40.6, 0.001, 53.3],
  36: [40, 44.2, 0.001, 58.1], 40: [44.4, 49.1, 0.001, 64.5], 43: [47.8, 52.8, 0.001, 69.4], 48: [53.3, 58.9, 0.001, 77.4], 51: [56.7, 62.7, 0.001, 82.4], 54: [60, 66.3, 0.001, 87.1], 58: [64.4, 71.2, 0.001, 93.6]
}
const PPP: Record<string, number> = { SMF: 200, SMAJ: 400, P4SMA: 400, SMBJ: 600, P6SMB: 600, P6KE: 600, SMCJ: 1500, '1.5KE': 1500, SMDJ: 3000, '5.0SMDJ': 5000 }
export function tvsModel(text: string): DiodeModel | undefined {
  const t = text.toUpperCase().replace(/,/g, '.')
  let m = /(SMF|SMAJ|SMBJ|SMCJ|SMDJ)(\d+(?:\.\d+)?)(CA?|A)?/.exec(t), r: [number, number, number, number] | undefined, vwm = 0, fam = ''
  if (m) { vwm = +m[2]; fam = m[1]; r = TVS[String(vwm)] }
  else if ((m = /(P4SMA|P6SMB|P6KE|1\.5KE)(\d+(?:\.\d+)?)(CA?|A)?/.exec(t))) { const v = +m[2]; vwm = 0.855 * v; fam = m[1]; r = [0.95 * v, 1.05 * v, v < 10 ? 0.01 : 0.001, (v < 10 ? 1.54 : 1.4) * v] } // UBR steht im Namen, Uc ≈ 1,4·UBR
  if (!m || !r) return undefined
  const [lo, hi, it, uc] = r, ipp = PPP[fam] / uc, nvz = 0.004 * hi, bidir = /^C/.test(m[3] ?? '')
  const rs = Math.max(1e-3, (uc - hi - nvz * Math.log(ipp / it)) / ipp), verified = fam === 'SMAJ' && [5, 12, 15, 24, 33, 58].includes(vwm)
  return {
    kind: 'tvs', name: `Schutzdiode ${fam}${m[2]}`, bidir, el: { ...FWD, rs, bv: (lo + hi) / 2, ibv: it, nvz },
    par: {
      Vbr: par((lo + hi) / 2, `V bei ${de(it * 1000)} mA`, verified ? 'datenblatt' : 'richtwert', `Vishay 88390 (SMAJ), Tabelle; andere Baugrößen haben dieselben Spannungen ${GEL}`, lo, hi),
      Vc: par(uc - (hi - lo) / 2, `V bei ${de(ipp)} A`, verified ? 'datenblatt' : 'richtwert', `Vishay 88390 (SMAJ), Tabelle: Klemmspannung beim Stoßstrom 10/1000 µs, Höchstwert ${GEL}`, undefined, uc)
    }
  }
}
/** Einstellbare Z-Diode (Shunt-Referenz): hält ihren REF-Pin auf vref über der Anode. k = Teilerverhältnis REF/Kathode (1 = REF direkt an der Kathode), rth = Innenwiderstand des Teilers */
export interface ShuntRef { name: string; vref: number; min: number; max: number; iref: number }
export function shuntRef(text: string): ShuntRef | undefined {
  const m = /(?<![A-Z0-9])((?:TL|LM|KA|AZ|SC|CJ|TS|NCP|APL)43[12]|(?:TLV|LMV|TSCA?|APL)43[12])(?!\d)/.exec(text.toUpperCase())
  if (!m) return undefined
  return /^(TLV|LMV)/.test(m[1]) ? { name: m[1], vref: 1.24, min: 1.222, max: 1.258, iref: 0.15e-6 } : { name: m[1], vref: 2.495, min: 2.44, max: 2.55, iref: 2e-6 }
}
/** Kleinste Kathodenspannung (V), wenn der REF-Pin über der Schwelle liegt: Darunter reicht es für die innere Schaltung nicht (Richtwerte; TL431 etwa 2 V, TLV431 etwa 1 V) */
export const shuntLow = (r: ShuntRef): number => r.vref < 2 ? 1 : 2
/** Als Komparator (REF an einer fremden Spannung): Ausgang zieht nach unten, dazu eine Strecke, an der die kleinste Kathodenspannung stehen bleibt */
export function shuntSwitch(r: ShuntRef) {
  return { el: { a0: 2e5, gbw: 1e8, sr: 0.5 / 1.3e-6, rout: 0, hi: 0, lo: 0, isrc: 1, isink: r.vref < 2 ? 0.015 : 0.1, oc: true, vs: 0.05 }, low: { ...FWD, is: 1e-14, n: shuntLow(r) / (0.02585 * Math.log(1e11)) },
    par: { Vref: par(r.vref, 'V am REF-Pin', 'richtwert', RW, r.min, r.max), Vk: par(shuntLow(r), 'V kleinste Kathodenspannung', 'richtwert', RW) } }
}
export function shuntModel(r: ShuntRef, k: number, rth: number): DiodeModel {
  // Kathodenspannung = (Uref + Iref·Rth)/k; der Innenwiderstand von etwa 0,2 Ω wächst mit dem Teiler, als Zuwachs je Faktor e bei 10 mA geschrieben
  const v = (r.vref + r.iref * rth) / k, rz = 0.2 / k
  return { kind: 'zener', name: `Referenz ${r.name}, eingestellt auf ${de(v)} V`, el: { ...FWD, bv: v, ibv: 0.01, nvz: Math.max(2e-3, rz * 0.01) },
    par: { Vz: par(v, `V an der Kathode`, 'richtwert', `Referenz ${de(r.vref)} V und Teiler am REF-Pin; ${RW}. Unter etwa 1 mA Kathodenstrom regelt der Baustein nicht, das wird nicht gerechnet`, r.min / k, r.max / k), Rz: par(rz, 'Ω', 'richtwert', RW) } }
}
export const PROTECT_RE = /TVS|ESD|SMAJ|SMBJ|SMCJ|SMDJ|SMF\d|P6KE|P6SMB|P4SMA|1\.5KE|PESD|USBLC|TPD\d|PRTR|SRV05/i
export const SCHOTTKY = /SS\d|1N58|BAT|BAS([47]0|8[56])|B58[12]\d|\bSR\d{3}|\bSTPS|\bNSR\d|\bSX3\d|MBR|SB\d|SK\d|B5819|PMEG|RB\d|\bB[1-5][2-6]0|SD103|SDM\d|schottky/i
/** Gleichrichter- und Signaldioden: nach Typ, sonst durch den Vf-Wert der Bauteildatenbank, sonst nach der Bauart */
export function diodeModel(text: string, seed?: PartData): DiodeModel {
  const t = text.toUpperCase(), d0 = DIODES.find(x => x.re.test(t)), d = d0 && asRow(d0, t)
  if (d) { const el = fitDiode(d.pts), i = d.max[0], v = diodeV(el, i); return { kind: d.kind, name: d.name, el, par: { Vf: par(v, `V bei ${de(i)} A`, d.trust ?? 'datenblatt', d.src, undefined, Math.max(d.max[1], v)) } } }
  const sch = SCHOTTKY.test(text)
  if (seed?.vf) {
    const i = Math.max(0.01, (seed.ifMax ?? 0.02) / 2), el = fitDiode([[i, seed.vf]], sch ? 1.05 : 1.8)
    return { kind: sch ? 'schottky' : 'silizium', name: seed.mpn, el, par: { Vf: par(seed.vf, `V bei ${de(i)} A`, 'geschaetzt', `Bauteildatenbank nennt ${de(seed.vf)} V ohne Strom, angenommen bei halbem Nennstrom`) } }
  }
  const b = DIODES[sch ? 2 : 1], el = fitDiode(b.pts)
  return { kind: b.kind, name: sch ? 'Schottky-Diode' : 'Siliziumdiode', el, par: { Vf: par(b.pts[1][1], `V bei ${de(b.pts[1][0])} A`, 'geschaetzt', `Typ nicht erkannt, Kennlinie der ${b.name}`) } }
}
/** Diode eines Brückengleichrichters (je Zweig), wie 1N400x */
export const bridgeModel = (): DiodeModel => { const m = diodeModel('1N4007'); return { ...m, name: 'Brückengleichrichter', par: { Vf: { ...m.par.Vf, trust: 'richtwert', src: 'je Diode wie 1N400x (' + DIODES[1].src + ')' } } } }

// ------------------------------------------------------------------ MOSFET
interface MosRow { re: RegExp; name: string; /** Betrag der Schwelle [min, typ, max] in V bei ith (A) */ vth: [number, number, number]; ith: number; /** [Ugs, Rds(on) typ, max] in V, mΩ */ ron: [number, number, number?][]; /** Ciss, Coss, Crss in pF */ c?: [number, number, number]; trust: Trust; src: string }
const RWM: Trust = 'richtwert'
const mrow = (re: RegExp, name: string, vth: [number, number, number], ron: [number, number, number?][], c?: [number, number, number], src = RW, trust: Trust = RWM, ith = 250e-6): MosRow => ({ re, name, vth, ith, ron, c, trust, src })
const MOSFETS: MosRow[] = [
  mrow(/AO3400/, 'AO3400A', [0.65, 1.05, 1.45], [[10, 18, 26.5], [4.5, 19, 32], [2.5, 24, 48]], [630, 75, 50], `Alpha & Omega AO3400A Rev. 3.1 (07/2023), Tabelle ${GEL}`, 'datenblatt'),
  mrow(/AO3401/, 'AO3401A', [0.5, 0.9, 1.3], [[10, 41, 50], [4.5, 47, 60], [2.5, 60, 85]], [645, 80, 55], `Alpha & Omega AO3401A Rev. 3.1 (12/2023), Tabelle ${GEL}`, 'datenblatt'),
  mrow(/2N7002/, '2N7002', [1, 1.75, 2.5], [[5, 3200, 7500]], [22, 11, 2], `Diodes Inc. DS11303 Rev. 33 (07/2013), Tabelle; Schwelle nur min/max, Mitte angenommen ${GEL}`, 'datenblatt'),
  mrow(/IRLML6344/, 'IRLML6344', [0.5, 0.8, 1.1], [[4.5, 22, 29], [2.5, 27, 37]], [650, 65, 46], `International Rectifier/Infineon IRLML6344PbF, Tabelle ${GEL}`, 'datenblatt', 10e-6),
  mrow(/IRLZ44/, 'IRLZ44N', [1, 1.5, 2], [[10, 22, 22], [5, 25, 25], [4, 35, 35]], [1700, 400, 150], `International Rectifier/Infineon IRLZ44NPbF, Tabelle (nur Höchstwerte) ${GEL}`, 'datenblatt'),
  mrow(/SI2302/, 'SI2302', [0.4, 0.65, 0.85], [[4.5, 45, 57], [2.5, 57, 75]], [340, 85, 50]), mrow(/SI2301/, 'SI2301', [0.4, 0.7, 1], [[4.5, 90, 112], [2.5, 110, 142]], [405, 75, 55]),
  mrow(/AO3407/, 'AO3407', [1.4, 1.9, 2.4], [[10, 40, 52], [4.5, 65, 87]], [830, 125, 85]), mrow(/AO4407/, 'AO4407', [1.7, 2.3, 2.8], [[10, 10, 13], [6, 13, 17]], [2060, 370, 295]),
  mrow(/BSS138/, 'BSS138', [0.8, 1.3, 1.5], [[10, 700, 3500], [4.5, 1000, 6000]], [27, 13, 6]), mrow(/2N7000/, '2N7000', [0.8, 2.1, 3], [[10, 1200, 5000], [4.5, 1800, 5300]], [20, 11, 4]),
  mrow(/BS170/, 'BS170', [0.8, 2, 3], [[10, 1200, 5000]], [24, 17, 7]), mrow(/BSS84/, 'BSS84', [0.8, 1.6, 2], [[5, 6000, 10000]], [25, 15, 4.5]),
  mrow(/IRLML2502/, 'IRLML2502', [0.6, 0.8, 1.2], [[4.5, 35, 45], [2.5, 50, 80]], [740, 90, 66]), mrow(/IRLML6402/, 'IRLML6402', [0.4, 0.55, 1.2], [[4.5, 50, 65], [2.5, 80, 135]], [633, 145, 110]),
  mrow(/DMG2305/, 'DMG2305UX', [0.5, 0.7, 0.9], [[4.5, 40, 52], [2.5, 52, 100]], [808, 85, 77]),
  mrow(/IRLZ34/, 'IRLZ34N', [1, 1.5, 2], [[10, 35, 35], [5, 46, 46]], [880, 220, 94]), mrow(/IRLB8721/, 'IRLB8721', [1.35, 1.8, 2.35], [[10, 6.5, 8.7], [4.5, 13.1, 16]], [1077, 360, 110]),
  mrow(/IRLR7843/, 'IRLR7843', [1.4, 1.9, 2.3], [[10, 2.6, 3.3], [4.5, 3.2, 4]], [4380, 940, 430]), mrow(/IRLB3034/, 'IRLB3034', [1, 1.7, 2.5], [[10, 1.4, 1.7], [4.5, 1.6, 2]], [10315, 1980, 935]),
  mrow(/IRFZ44/, 'IRFZ44N', [2, 3, 4], [[10, 17.5, 17.5]], [1470, 360, 88]), mrow(/IRF540/, 'IRF540N', [2, 3, 4], [[10, 44, 44]], [1960, 250, 40]), mrow(/IRF3205/, 'IRF3205', [2, 3, 4], [[10, 8, 8]], [3247, 781, 211]),
  mrow(/IRF(520|640|740(?!\d)|840(?!\d)|3710|1404|1405|B4110|P250|P260)|STP55NF06|IRF4905|IRF9540|IRF5305/, 'Leistungs-MOSFET', [2, 3, 4], [])
]
/** Typnummern mit P-Kanal, falls die Datenbank nichts sagt. Bei Si23xx (und den Nachbauten …23xx), Si44xx, AO34xx, AO44xx, AO48xx und AOD4… sind ungerade Nummern P-Kanal, gerade N-Kanal */
const PMOS = /P[-_ ]?(CH|KANAL|MOS)|PMOS|\bIR[FL][A-Z]{0,2}9\d|IRF[RU]?(4905|5210|5305|5505|6215)|IRF7(20[45]|210|220|233|240|30[46]|31[46]|324|328|40[46]|410|416|42[0456])|IRLML(224[46]|5[12]03|6302|640[12]|930[13])|\b(SI|CJ|LP|HM|WPM|KI|TSM|NX|ME|AP|SL|UT|GSM|DMG|MDD|HX)23\d[13579]|\bSI44\d[13579]|\bAO(34|44|48)\d[13579]|\bAO[DI]4\d?\d?[13579](?!\d)|\b[A-Z]{2,4}(4435|4953|6675|6679|9435)|DMG34\d[13579]|DMG1013|DMP\d|SSM\dJ|PMV\d+[XU]P|BSH20\d|\bBS250|\bZ[VX]M?P\d|\bCSD2[35]\d|\b[A-Z]{2,4}\d{1,3}P\d{2}(?!\d)|\bNX\d+P|BSS84|\bBS[SCZOP]\d+P|\b(IP|SP)[A-Z]\d+P|\bFD[A-Z]{1,2}\d+P\b|\bNTR\w?\d+P|\bNDS\d+A?P|NDS06(05|10)|TP0610/i
export interface MosModel { name: string; pmos: boolean; el: { k: number; vt0: number; lambda: number; nvt: number; /** Bahnwiderstand in Ω, liegt am Drain */ r0: number }; cgs: number; cgd: number; cds: number; body: DiodeEl; par: Record<string, Par> }
const NVT = 1.5 * VT_DEFAULT
/** Kleinste Gate-Spannung mit zugesichertem Rds(on) und größte Schwelle eines MOSFET-Typs */
export function mosGate(text: string): { spec: number; mohm: number; vth: number; /** kleinste Schwelle: darunter leitet kein Exemplar mehr als den Prüfstrom */ vmin: number; read: boolean; src: string } | undefined {
  const r = MOSFETS.find(x => x.re.test(text.toUpperCase())); if (!r?.ron.length) return undefined
  const low = r.ron.reduce((a, b) => b[0] < a[0] ? b : a); return { spec: low[0], mohm: low[2] ?? low[1], vth: r.vth[2], vmin: r.vth[0], read: r.trust === 'datenblatt', src: r.src }
}
/** Kanalwerte aus Schwelle (bei ith) und Rds(on): R(Ugs) = r0 + 1/(k·(Ugs − vt0)), durch den höchsten und niedrigsten Ugs-Punkt; mit nur einem Punkt je zur Hälfte Kanal und Bahn. */
export function fitMos(vth: number, ith: number, ron: [number, number][]): { k: number; vt0: number; r0: number } {
  const a = ron.reduce((x, y) => y[0] > x[0] ? y : x), b = ron.reduce((x, y) => y[0] < x[0] ? y : x)
  let vt0 = vth, k = 1, r0 = 0
  for (let n = 0; n < 60; n++) {
    const ga = 1 / Math.max(a[0] - vt0, 0.05), gb = 1 / Math.max(b[0] - vt0, 0.05)
    let ik = a === b ? 0.5 * a[1] / ga : (b[1] - a[1]) / (gb - ga)
    r0 = a[1] - ik * ga
    if (r0 < 0 || !(ik > 0)) { r0 = 0; ik = b[1] / gb }
    k = 1 / ik
    const e = Math.exp(Math.sqrt(2 * ith / k) / (2 * NVT)) - 1
    vt0 = vth - 2 * NVT * Math.log(e)
  }
  return { k, vt0, r0 }
}
export function mosfetModel(text: string, seed?: PartData): MosModel {
  const t = `${seed?.mpn ?? ''} ${text}`.toUpperCase(), r = MOSFETS.find(x => x.re.test(t)), pmos = seed?.channel ? seed.channel === 'P' : PMOS.test(text)
  const p: Record<string, Par> = {}
  const vth = r?.vth ?? [1, 2, 4], tr: Trust = r?.trust ?? 'geschaetzt', src = r?.src ?? 'Typ nicht in der Tabelle'
  let ron: [number, number][] = (r?.ron ?? []).map(x => [x[0], x[1] / 1000])
  if (ron.length) for (const x of r!.ron) p[`Rds${de(x[0])}`] = par(x[1], `mΩ bei ${de(x[0])} V`, tr, src, undefined, x[2])
  else { ron = [[seed?.vgsDrive ?? 4.5, (seed?.rdsOn ?? 100) / 1000]]; p.Rds = par(ron[0][1] * 1000, `mΩ bei ${de(ron[0][0])} V`, seed?.rdsOn ? 'richtwert' : 'geschaetzt', seed?.rdsOn ? 'Bauteildatenbank (Höchstwert); bei anderer Gate-Spannung geschätzt' : 'kein Datenbankeintrag') }
  p.Vth = par(vth[1], `V bei ${de((r?.ith ?? 250e-6) * 1e6)} µA`, tr, src, vth[0], vth[2])
  if (!seed?.channel) p.Kanal = par(pmos ? -1 : 1, pmos ? '(P-Kanal)' : '(N-Kanal)', 'geschaetzt', 'nach der Typnummer')
  const f = fitMos(vth[1], r?.ith ?? 250e-6, ron), c = r?.c
  if (c) p.C = par(c[0], 'pF Ciss', tr, `${src}; Coss ${de(c[1])} pF, Crss ${de(c[2])} pF, als konstant gerechnet`)
  return { name: r && r.name !== 'Leistungs-MOSFET' ? r.name : seed?.mpn ?? '(Typ unbekannt)', pmos, el: { k: f.k, vt0: f.vt0, lambda: 0.01, nvt: NVT, r0: f.r0 }, cgs: c ? (c[0] - c[2]) * 1e-12 : 0, cgd: c ? c[2] * 1e-12 : 0, cds: c ? Math.max(0, c[1] - c[2]) * 1e-12 : 0, body: fitDiode([[1, 0.75]], 1.6), par: p }
}

// ------------------------------------------------------------------ Bipolartransistoren
interface BjtRow { re: RegExp; exact?: RegExp; name: string; pnp?: boolean; hfe: [number, number, number]; ic: number; vbe: [number, number]; ikf: number; rc: number; /** Kollektorspannung, bei der hFE und Ube gelten */ vce?: number; darl?: boolean; trust: Trust; src: string }
const BC_SRC = `Diodes Inc. DS11108 Rev. 28 (BC846–848), Tabelle ${GEL}`, b = (re: RegExp, name: string, hfe: [number, number, number], ic: number, vbe: [number, number], ikf: number, rc: number, o: Partial<BjtRow> = {}): BjtRow => ({ re, name, hfe, ic, vbe, ikf, rc, trust: RWM, src: RW, ...o })
const BJTS: BjtRow[] = [
  b(/BC8[45][678]-?A|BC5[45][678]A/, 'BC847A', [110, 180, 220], 2e-3, [2e-3, 0.66], 0.15, 1.2, { trust: 'datenblatt', exact: /BC84[678]/, src: BC_SRC }), b(/BC8(4[6-9]|5\d|60)-?C|BC5(4[6-9]|5\d|60)C/, 'BC847C', [420, 520, 800], 2e-3, [2e-3, 0.66], 0.15, 1.2, { trust: 'datenblatt', exact: /BC84[678]/, src: BC_SRC }),
  b(/BC8(4[6-9]|5\d|60)-?B|BC5(4[6-9]|5\d|60)B/, 'BC847B', [200, 290, 450], 2e-3, [2e-3, 0.66], 0.15, 1.2, { trust: 'datenblatt', exact: /BC84[678]/, src: BC_SRC }), b(/BC8(4[6-9]|5\d|60)|BC5(4[6-9]|5\d|60)/, 'BC847 (Gruppe unbekannt, wie B)', [110, 290, 800], 2e-3, [2e-3, 0.66], 0.15, 1.2, { trust: 'datenblatt', exact: /BC84[678]/, src: BC_SRC }),
  b(/3904/, '2N3904', [100, 200, 300], 1e-2, [1e-2, 0.72], 0.067, 1.5, { vce: 1, trust: 'datenblatt', src: `onsemi 2N3903/D Rev. 9 (08/2021), Tabelle; hFE nur min/max, Mitte angenommen ${GEL}` }), b(/3906/, '2N3906', [100, 200, 300], 1e-2, [1e-2, 0.72], 0.067, 2, { vce: 1 }),
  b(/2222/, '2N2222', [100, 200, 300], 0.15, [1e-2, 0.66], 0.5, 0.4), b(/2907/, '2N2907', [100, 200, 300], 0.15, [1e-2, 0.66], 0.4, 0.6),
  b(/(BC817|BC807|BC33[78]|BC32[78])-?40/, 'BC817-40', [250, 400, 630], 0.1, [1e-2, 0.65], 0.5, 0.5), b(/(BC817|BC807|BC33[78]|BC32[78])-?25/, 'BC817-25', [160, 260, 400], 0.1, [1e-2, 0.65], 0.5, 0.5), b(/BC817|BC807|BC33[78]|BC32[78]/, 'BC817', [100, 250, 630], 0.1, [1e-2, 0.65], 0.5, 0.5),
  b(/(MPSA|KSP|MMBTA|PMBTA|KST)[49][23]/, 'MPSA42/MPSA92', [40, 80, 200], 1e-2, [1e-2, 0.7], 0.1, 5), b(/BC(23[789]|30[789]|10[789]|17[789])/, 'BC237/BC307', [120, 290, 800], 2e-3, [2e-3, 0.66], 0.15, 1.2),
  b(/8050|8550/, 'S8050', [120, 200, 400], 0.1, [1e-2, 0.65], 0.8, 0.4), b(/5551|5401/, '2N5551', [80, 150, 250], 1e-2, [1e-2, 0.7], 0.1, 3), b(/BD1(3[5-9]|40)/, 'BD139', [40, 100, 250], 0.15, [0.1, 0.7], 1, 0.3),
  b(/TIP12\d|BDX53|BDX54/, 'TIP12x', [1000, 2500, 5000], 3, [3, 1.6], 8, 0.1, { darl: true }), b(/TIP(31|32|41|42)/, 'TIP31', [25, 50, 100], 1, [1, 0.8], 3, 0.15), b(/2N3055|MJE?3055/, '2N3055', [20, 50, 70], 4, [1, 0.8], 8, 0.05)
]
/** PNP-Typnummern. BC550 und BC850 sind NPN (die PNP-Reihen beginnen bei BC556 und BC856); bei BD… und BDX/BDW/BDV sind gerade Nummern PNP */
const PNP = /PNP|(MPS|KSP|KST|[MPS]MBT|PZT)A?(5[56]|6[34]|70|9[23])(?!\d)|BC(17[789]|21[234]|25[1-36-9]|30[789]|32[0-278]|35[78]|41[56]|51[234]|55[6-9]|560|63[68]|640|80[78]|85[6-9]|860|869)|BCP(5[1-3]|69)|BCX(1[78]|5[1-3]|69|71)|BCW(29|30|61|6[789]|70|89)|\b(2N|PN|[MPS]MBT)(290\d|3905|3906|4125|4126|440[23]|508[67]|540[01]|6107)|3906|2907|8550|5401|S901[25]|\b2S[AB]\d|\bKS[AB]\d|\bKTA\d|(?<![A-Z0-9])(A(733|950|970|1013|1015|1273|1943|1980)|B(772|817|688))(?!\d)|\bBD\d?\d?[02468](?!\d)|\bBD[XWV]\d[02468]|TIP((30|32|34|36|42)(?!\d)|1[1-4][567]|2955)|\bMJE?(2955|350|17[012]|210|15004|11015)|\bMJD(32|42|45|117|127|2955)|\bD45|FMMT[57]\d|\b(ZTX|FZT)[579]\d/i
export interface BjtModel { name: string; pnp: boolean; darl: boolean; el: { is: number; bf: number; br: number; vaf: number; ikf: number; vt: number }; rc: number; par: Record<string, Par> }
/** Stromverstärkung im Modell: β = Bf·q / (1 + Ic/(q·Ikf)) mit q = 1 − Ubc/Vaf – daraus folgen Bf und Is so, dass hFE und Ube des Datenblatts genau herauskommen */
export function bjtModel(text: string, seed?: PartData): BjtModel {
  const t = `${text} ${seed?.mpn ?? ''}`.toUpperCase(), r0 = BJTS.find(x => x.re.test(t)), r = r0 && asRow(r0, t), pnp = seed?.polarity ? seed.polarity === 'PNP' : PNP.test(text)
  const q = r ?? { name: 'Transistor', hfe: [50, 150, 400] as [number, number, number], ic: 0.01, vbe: [0.01, 0.7] as [number, number], ikf: seed?.icMax ? seed.icMax * 0.7 : 0.1, rc: 1, vce: 5, darl: false, trust: 'geschaetzt' as Trust, src: 'Typ nicht in der Tabelle' }
  const vt = VT_DEFAULT, vaf = 75, dl = !!q.darl, hfe = dl ? Math.sqrt(q.hfe[1]) : q.hfe[1], vbe = dl ? q.vbe[1] / 2 : q.vbe[1], kq = 1 + ((q.vce ?? 5) - vbe) / vaf
  return {
    name: q.name, pnp, darl: dl, rc: q.rc, el: { is: q.vbe[0] * (1 + q.vbe[0] / (kq * q.ikf)) / kq / Math.exp(vbe / vt), bf: hfe * (1 + q.ic / (kq * q.ikf)) / kq, br: 1, vaf, ikf: q.ikf, vt },
    par: { hFE: par(q.hfe[1], `bei ${de(q.ic * 1000)} mA`, q.trust, q.src, q.hfe[0], q.hfe[2]), Vbe: par(q.vbe[1], `V bei ${de(q.vbe[0] * 1000)} mA`, q.trust, q.src) }
  }
}

// ------------------------------------------------------------------ Operationsverstärker und Komparatoren
interface OpRow { re: RegExp; exact?: RegExp; name: string; comp: boolean; ch: 1 | 2 | 4; a0: number; gbw: number; sr: number; hi: number; lo: number; isrc: number; isink: number; iq: number; vs?: number; trust: Trust; src: string; /** Grenze, die das Modell nicht kennt */ /** schwache Senke nahe V− (siehe SimElem OP) */ isl?: number; vk?: number; gs?: number; note?: string }
const TI358 = `TI LM358 (SLOS068AB), Tabelle Spalte LM358 ${GEL}`, TI393 = `TI LM393 (SLCS005AH, 04/2025), Tabelle ${GEL}`
// isl, vk, gs: Unter 0,6 V über V− nimmt der Ausgang nur typ. 30 µA auf (Tabelle, Senke bei UO = 200 mV: min. 12, typ. 30 µA); darüber folgt die
// Näherung Abb. 5-47 „Output Sinking Characteristics“ (abgelesen 0,6 V bei 0,1 mA, 0,75 V bei 1 mA, 1,2 V bei 10 mA; Abweichung höchstens 0,1 V)
const OPS: OpRow[] = [
  { re: /LM358|LM2904|LM258/, exact: /LM358(?![BL])/, name: 'LM358', comp: false, ch: 2, a0: 1e5, gbw: 0.7e6, sr: 0.3e6, hi: 1.5, lo: 0.005, isrc: 0.03, isink: 0.02, isl: 30e-6, vk: 0.6, gs: 1 / 60, iq: 0.35e-3, trust: 'datenblatt', src: TI358 },
  { re: /LM324|LM2902|LM224/, name: 'LM324', comp: false, ch: 4, a0: 1e5, gbw: 1.2e6, sr: 0.5e6, hi: 1.5, lo: 0.005, isrc: 0.03, isink: 0.02, isl: 30e-6, vk: 0.6, gs: 1 / 60, iq: 0.35e-3, trust: 'richtwert', src: RW },
  { re: /MCP6002|MCP6L02/, exact: /MCP6002/, name: 'MCP6002', comp: false, ch: 2, a0: 4e5, gbw: 1e6, sr: 0.6e6, hi: 0.025, lo: 0.025, isrc: 0.023, isink: 0.023, iq: 0.1e-3, trust: 'datenblatt', src: `Microchip DS20001733L, Tabellen DC und AC ${GEL}` },
  { re: /MCP6004|MCP6L04/, exact: /MCP6004/, name: 'MCP6004', comp: false, ch: 4, a0: 4e5, gbw: 1e6, sr: 0.6e6, hi: 0.025, lo: 0.025, isrc: 0.023, isink: 0.023, iq: 0.1e-3, trust: 'datenblatt', src: `Microchip DS20001733L, Tabellen DC und AC ${GEL}` },
  { re: /TLV2372/, name: 'TLV2372', comp: false, ch: 2, a0: 1e5, gbw: 3e6, sr: 2.4e6, hi: 0.1, lo: 0.1, isrc: 0.05, isink: 0.05, iq: 0.55e-3, trust: 'richtwert', src: RW },
  { re: /LMV822/, name: 'LMV822', comp: false, ch: 2, a0: 1e5, gbw: 5e6, sr: 1.9e6, hi: 0.1, lo: 0.1, isrc: 0.04, isink: 0.04, iq: 0.22e-3, trust: 'richtwert', src: RW },
  { re: /LMV358/, name: 'LMV358', comp: false, ch: 2, a0: 1e5, gbw: 1e6, sr: 1e6, hi: 0.1, lo: 0.06, isrc: 0.06, isink: 0.1, iq: 0.1e-3, trust: 'richtwert', src: RW },
  { re: /TL062/, name: 'TL062', comp: false, ch: 2, a0: 6e3, gbw: 1e6, sr: 3.5e6, hi: 1.5, lo: 1.5, isrc: 0.01, isink: 0.01, iq: 0.2e-3, trust: 'richtwert', src: RW },
  { re: /TL064/, name: 'TL064', comp: false, ch: 4, a0: 6e3, gbw: 1e6, sr: 3.5e6, hi: 1.5, lo: 1.5, isrc: 0.01, isink: 0.01, iq: 0.2e-3, trust: 'richtwert', src: RW },
  { re: /TL061/, name: 'TL061', comp: false, ch: 1, a0: 6e3, gbw: 1e6, sr: 3.5e6, hi: 1.5, lo: 1.5, isrc: 0.01, isink: 0.01, iq: 0.2e-3, trust: 'richtwert', src: RW },
  { re: /LM741|UA741/, name: 'LM741', comp: false, ch: 1, a0: 2e5, gbw: 1e6, sr: 0.5e6, hi: 1.5, lo: 1.5, isrc: 0.025, isink: 0.025, iq: 1.7e-3, trust: 'richtwert', src: RW },
  { re: /TL0[78]2/, name: 'TL072', comp: false, ch: 2, a0: 2e5, gbw: 3e6, sr: 13e6, hi: 1.5, lo: 1.5, isrc: 0.026, isink: 0.026, iq: 1.4e-3, trust: 'richtwert', src: RW },
  { re: /TL0[78]4/, name: 'TL074', comp: false, ch: 4, a0: 2e5, gbw: 3e6, sr: 13e6, hi: 1.5, lo: 1.5, isrc: 0.026, isink: 0.026, iq: 1.4e-3, trust: 'richtwert', src: RW },
  { re: /TL0[78]1/, name: 'TL071', comp: false, ch: 1, a0: 2e5, gbw: 3e6, sr: 13e6, hi: 1.5, lo: 1.5, isrc: 0.026, isink: 0.026, iq: 1.4e-3, trust: 'richtwert', src: RW },
  { re: /4558/, name: 'RC4558', comp: false, ch: 2, a0: 3e5, gbw: 3e6, sr: 1.7e6, hi: 1.5, lo: 1.5, isrc: 0.025, isink: 0.025, iq: 1.25e-3, trust: 'richtwert', src: RW },
  { re: /NE5532/, name: 'NE5532', comp: false, ch: 2, a0: 1e5, gbw: 10e6, sr: 9e6, hi: 2, lo: 2, isrc: 0.038, isink: 0.038, iq: 4e-3, trust: 'richtwert', src: RW },
  { re: /LM393|LM2903|LM293/, exact: /LM393(?!B)/, name: 'LM393', comp: true, ch: 2, a0: 2e5, gbw: 0, sr: 0, hi: 0, lo: 0, isrc: 1, isink: 0.016, iq: 0.225e-3, vs: 0.587, trust: 'datenblatt', src: TI393 },
  { re: /LM339|LM2901|LM239/, name: 'LM339', comp: true, ch: 4, a0: 2e5, gbw: 0, sr: 0, hi: 0, lo: 0, isrc: 1, isink: 0.016, iq: 0.2e-3, vs: 0.587, trust: 'richtwert', src: RW }
]
export interface OpModel { name: string; note?: string; comp: boolean; iq: number; el: { a0: number; gbw: number; sr: number; rout: number; hi: number; lo: number; isrc: number; isink: number; oc?: boolean; isl?: number; vk?: number; gs?: number; vs?: number }; /** Anschlüsse je Kanal nach der genormten Belegung [Ausgang, −, +], dann V+, V− */ pins: { ch: [string, string, string][]; vp: string; vn: string }; par: Record<string, Par> }
const P2: OpModel['pins'] = { ch: [['1', '2', '3'], ['7', '6', '5']], vp: '8', vn: '4' }, P4: OpModel['pins'] = { ch: [['1', '2', '3'], ['7', '6', '5'], ['8', '9', '10'], ['14', '13', '12']], vp: '4', vn: '11' }
const P1: OpModel['pins'] = { ch: [['6', '2', '3']], vp: '7', vn: '4' }, P339: OpModel['pins'] = { ch: [['2', '4', '5'], ['1', '6', '7'], ['14', '8', '9'], ['13', '10', '11']], vp: '3', vn: '12' }
/** Komparator: Die innere Stufe läuft in tpd = 1,3 µs um die halbe Spanne (LM393: Antwortzeit typisch 1,3 µs mit 5 mV Übersteuerung) */
export function opModel(text: string): OpModel | undefined {
  const t = text.toUpperCase(), r0 = OPS.find(x => x.re.test(t)), r = r0 && asRow(r0, t)
  if (!r) return undefined
  const p: Record<string, Par> = r.comp ? { Uol: par(0.15, 'V bei 4 mA', r.trust, r.src, undefined, 0.4), Isink: par(r.isink * 1000, 'mA', 'richtwert', `typischer Wert aus allgemeiner Kenntnis, nicht nachgeschlagen; garantiert sind nur 6 mA (${r.src})`, 6), A0: par(r.a0 / 1000, 'V/mV', r.trust, r.src) }
    : { GBW: par(r.gbw / 1e6, 'MHz', r.trust, r.src), SR: par(r.sr / 1e6, 'V/µs', r.trust, r.src), A0: par(r.a0 / 1000, 'V/mV', r.trust, r.src), Uaus: par(r.hi, 'V unter V+', r.trust, r.src), ...(r.isl ? { Isenke: par(r.isl * 1e6, `µA Senke unter ${de(r.vk!)} V über V−`, r.trust, r.src, 12) } : {}) }
  return { name: r.name, note: r.note, comp: r.comp, iq: r.iq, pins: r.comp && r.ch === 4 ? P339 : r.ch === 4 ? P4 : r.ch === 1 ? P1 : P2, par: p,
    el: r.comp ? { a0: r.a0, gbw: 1e8, sr: 0.5 / 1.3e-6, rout: 0, hi: 0, lo: 0, isrc: 1, isink: r.isink, oc: true, vs: r.vs } : { a0: r.a0, gbw: r.gbw, sr: r.sr, rout: 50, hi: r.hi, lo: r.lo, isrc: r.isrc, isink: r.isink, ...(r.isl ? { isl: r.isl, vk: r.vk, gs: r.gs } : {}) } }
}

// ------------------------------------------------------------------ Optokoppler, Relais
export interface OptoModel { name: string; ctr: number; led: DiodeEl; vs: number; par: Record<string, Par> }
export function optoModel(text: string): OptoModel | undefined {
  const t = text.toUpperCase()
  const m = /(PC817|EL817|LTV-?817|K817|TLP785|TLP181|TLP291|EL357|PC357|LTV-?357|4N(?:25|26|27|28|35|36|37))(?:[-_ ]?([ABCD])(?![A-Z]))?/.exec(t)
  if (!m) return undefined
  const [lo, typ, hi] = /4N3/.test(m[1]) ? [1, 1.5, 3] : /4N2/.test(m[1]) ? [0.2, 0.5, 1] : ({ A: [0.8, 1.2, 1.6], B: [1.3, 1.9, 2.6], C: [2, 3, 4], D: [3, 4.5, 6] } as Record<string, number[]>)[m[2] ?? ''] ?? [0.5, 1, 6]
  return { name: m[1], ctr: typ, led: fitDiode([[1e-3, 1.05], [2e-2, 1.2]]), vs: 0.1,
    par: { CTR: par(typ * 100, '% bei 5 mA', 'richtwert', m[2] ? `Ausbeuteklasse ${m[2]}; als konstant über dem LED-Strom gerechnet` : 'Ausbeuteklasse steht nicht am Bauteil; als konstant über dem LED-Strom gerechnet', lo * 100, hi * 100), Vf: par(1.2, 'V bei 20 mA', 'richtwert', RW, undefined, 1.4) } }
}
export interface RelayModel { name: string; r: number; l: number; ion: number; ioff: number; par: Record<string, Par> }
const SRD: Record<number, number> = { 3: 25, 5: 70, 6: 100, 9: 225, 12: 400, 24: 1600, 48: 6400 }
/**
 * Spulenspannung aus der Typnummer. Nur Stellen, an denen sie wirklich steht: „12VDC“, „DC12“, „12V“, sonst der dreistellige Schlüssel der Hersteller
 * („HF115F/012-…“, „JZC-32F 012“, „40.52.9.024“, „RT314024“) oder eine Zahl nach dem Schrägstrich („HF46F/5-…“). Andere Ziffern im Namen
 * (JQC-3FF, G5LA-14) sind keine Spannung. Wechselspannungsspulen haben kein Modell.
 */
function coilVolts(t: string): number | undefined {
  if (/VAC|\bAC\s?\d|~|\.8\.\d{3}/.test(t)) return undefined
  const m = /(?<![\d.])0?(\d{1,2})\s?V(?:DC)?(?![A-Z0-9])/.exec(t) ?? /DC\s?0?(\d{1,2})(?!\d)/.exec(t) ?? /0(\d\d)(?!\d)/.exec(t) ?? /\/(\d{1,2})(?!\d)/.exec(t)
  return m ? +m[1] : undefined
}
/** Relais: Spulenwiderstand, Anzugs- und Haltestrom aus den Spannungsangaben des Datenblatts */
export function relayModel(text: string): RelayModel | undefined {
  const t = text.toUpperCase(), u = coilVolts(t) ?? 0
  if (!SRD[u]) return undefined
  const srd = /SRD/.test(t), r = SRD[u], tr: Trust = srd ? 'datenblatt' : 'geschaetzt', src = srd ? `Songle SRD, Tabelle Coil Data (0,36 W) ${GEL}` : 'Spulenleistung 0,36 W angenommen; Signalrelais haben 0,1–0,2 W, größere Printrelais 0,4–0,7 W'
  // Induktivität steht in keiner Tabelle: aus der Ansprechzeit unter 10 ms und 75 % Anzugsspannung folgt L/R ≈ 5 ms als Richtwert
  return { name: `Relais ${u} V`, r, l: 5e-3 * r, ion: 0.75 * u / r, ioff: 0.1 * u / r, par: { R: par(r, 'Ω', tr, src, (srd ? 0.9 : 0.5) * r, (srd ? 1.1 : 3.6) * r), Uan: par(0.75 * u, 'V Anzug', tr, src + ' (Höchstwert, typisch früher)', undefined, 0.75 * u), Uab: par(0.1 * u, 'V Abfall', tr, src + ' (Mindestwert, typisch höher)', 0.1 * u), L: par(5 * r, 'mH', 'geschaetzt', 'Zeitkonstante L/R 5 ms') } }
}

// ------------------------------------------------------------------ Kondensatoren und Spulen
/** Verlustfaktor bei 120 Hz je Nennspannung (Panasonic FK, ABA0000C1181, Kennwertliste) */
const TAN: [number, number][] = [[6.3, 0.26], [10, 0.19], [16, 0.16], [25, 0.14], [35, 0.12], [50, 0.1], [100, 0.08]]
export function esrModel(farad: number, kind: 'keramik' | 'elko' | 'tantal' | 'film', volt?: number): Par {
  if (kind === 'keramik') return par(farad >= 1e-6 ? 5e-3 : farad >= 1e-7 ? 0.02 : 0.05, 'Ω', 'richtwert', 'Keramik, in der Nähe der Eigenresonanz')
  if (kind === 'film') return par(0.02, 'Ω', 'richtwert', 'Folienkondensator')
  if (kind === 'tantal') return par(farad >= 47e-6 ? 0.3 : farad >= 10e-6 ? 1 : 3, 'Ω', 'richtwert', 'Tantal mit MnO2, 100 kHz')
  const td = (TAN.find(t => t[0] >= (volt ?? 16)) ?? TAN[TAN.length - 1])[1], hi = td / (2 * Math.PI * 120 * farad), z = farad >= 470e-6 ? 0.16 : farad >= 47e-6 ? 0.35 : 1.35
  return par(Math.min(hi, z), 'Ω', 'richtwert', `Panasonic FK (ABA0000C1181): Impedanz bei 100 kHz für diese Größe; bei 120 Hz aus tan δ ${de(td)}`, undefined, hi)
}
/** Umrechnung des Kapazitätsverlusts (review/physics.ts: R = 1/(1 + (E/E0)^n), E = U·√(C/V)) in die Spannung, bei der die halbe Kapazität bleibt */
export const biasHalf = (retention: (u: number) => number | undefined, n: number): number | undefined => { const r = retention(10); return r === undefined || r >= 1 || r <= 0 ? undefined : 10 / Math.pow(1 / r - 1, 1 / n) }
/** Sättigungsparameter aus dem Datenblattwert „30 % Verlust bei Isat“: Ld/L = 0,99/(1+x²)^1,5 + 0,01 = 0,7 → x = 0,522 */
export const satParam = (isat: number) => isat / Math.sqrt(Math.pow(0.99 / 0.69, 2 / 3) - 1)
/** Gleichstromwiderstand einer Speicherdrossel, wenn nichts angegeben ist: wächst etwa mit √L (Richtwert geschirmter Drosseln um 5 × 5 mm: 10 µH ≈ 60 mΩ) */
export const dcrModel = (l: number): Par => par(Math.min(5, 0.06 * Math.sqrt(l / 1e-5)), 'Ω', 'geschaetzt', 'nicht im Schaltplan; geschirmte Drossel um 5 × 5 mm, je nach Größe 0,2- bis 3-fach', Math.min(1, 0.012 * Math.sqrt(l / 1e-5)), Math.min(15, 0.18 * Math.sqrt(l / 1e-5)))

// ------------------------------------------------------------------ Regler
export interface RegRow { re: RegExp; exact?: RegExp; name: string; kind: 'ldo' | 'buck' | 'boost'; /** Auf-/Abwärtswandler (als Aufwärtswandler gerechnet, der auch über dem Sollwert regelt) */ bb?: boolean; /** Referenz am Rückführpin [min, typ, max] */ vref?: [number, number, number]; /** eigene Fundstelle der Referenz, wenn die übrige Zeile nur Richtwerte hat */ vsrc?: string; drop0?: number; rdrop?: number; ilim?: [number | undefined, number, number | undefined]; /** Strom bei kurzgeschlossenem Ausgang (Rückregelung) */ isc?: number; iq?: number; tss?: number; uvlo?: number; uvhyst?: number; ven?: number; fsw?: number; rout?: number; trust: Trust; src: string; /** Größen dieser Zeile, die nicht im Datenblatt nachgeschlagen sind (Schlüssel wie in translate.ts) */ rw?: string[] }
const REGS: RegRow[] = [
  { re: /AP2112/, name: 'AP2112', kind: 'ldo', drop0: 0, rdrop: 0.25 / 0.6, ilim: [0.6, 0.8, undefined], isc: 0.05, iq: 55e-6, tss: 20e-6, uvlo: 2, ven: 1, rout: 0.0066, trust: 'datenblatt', src: `Diodes Inc. DS39724 Rev. 2 (AP2112), Tabelle (Kurzschlussstrom typ. 50 mA); Strombegrenzung typ. 0,8 A und geradlinige Rückregelung aus dem Diagramm auf S. 11 abgelesen ${GEL}`, rw: ['uvlo', 'ven'] },
  { re: /(?:(AMS|LM|LD|NCP|TLV|AZ|SPX|REG)1117)(?!\d)/, exact: /LM1117/, name: '1117', kind: 'ldo', vref: [1.238, 1.25, 1.262], drop0: 1.086, rdrop: 0.143, ilim: [0.8, 1.2, 1.5], iq: 5e-3, rout: 0.005, trust: 'datenblatt', src: `TI LM1117 (SNOS412Q, 01/2023), Tabelle; gilt für baugleiche 1117 als Richtwert ${GEL}`, rw: ['rout'] },
  { re: /LM317L/, name: 'LM317L', kind: 'ldo', vref: [1.2, 1.25, 1.3], drop0: 1.5, rdrop: 2, ilim: [0.1, 0.2, 0.3], iq: 50e-6, rout: 0.02, trust: 'richtwert', src: RW },
  { re: /LM317M/, name: 'LM317M', kind: 'ldo', vref: [1.2, 1.25, 1.3], drop0: 1.5, rdrop: 0.8, ilim: [0.5, 0.9, undefined], iq: 50e-6, rout: 0.01, trust: 'richtwert', src: RW },
  { re: /LM317/, name: 'LM317', kind: 'ldo', vref: [1.2, 1.25, 1.3], vsrc: `TI LM317 (SLVS044Z), Tabelle: VREF 1,20–1,30 V ${GEL}`, drop0: 1.5, rdrop: 0.3, ilim: [1.5, 2.2, 3.4], iq: 50e-6, rout: 0.005, trust: 'richtwert', src: RW },
  { re: /78M\d/, name: '78Mxx', kind: 'ldo', drop0: 1.6, rdrop: 0.8, ilim: [0.5, 0.7, undefined], iq: 4.5e-3, rout: 0.02, trust: 'richtwert', src: RW },
  { re: /78(05|06|08|09|10|12|15|18|24)/, name: '78xx', kind: 'ldo', drop0: 1.6, rdrop: 0.4, ilim: [1.5, 2.2, undefined], iq: 4.5e-3, rout: 0.01, trust: 'richtwert', src: RW },
  // sparsame Regler: Der Ruhestrom entscheidet über die Laufzeit an der Batterie
  { re: /XC6206/, name: 'XC6206', kind: 'ldo', drop0: 0, iq: 1e-6, rout: 0.1, trust: 'richtwert', src: RW },
  { re: /MCP170[02]/, name: 'MCP1700', kind: 'ldo', drop0: 0, iq: 1.6e-6, rout: 0.1, trust: 'richtwert', src: RW },
  { re: /HT73/, name: 'HT73xx', kind: 'ldo', drop0: 0, iq: 4e-6, rout: 0.1, trust: 'richtwert', src: RW },
  { re: /HT75\d\d/, name: 'HT75xx', kind: 'ldo', drop0: 0, rdrop: 1, iq: 2.5e-6, rout: 0.1, trust: 'richtwert', src: RW },
  { re: /(?<![A-Z0-9])LF(33|50|80)(?=[AC])/, name: 'LFxx', kind: 'ldo', drop0: 0, rdrop: 0.9, iq: 0.5e-3, rout: 0.02, trust: 'richtwert', src: RW },
  { re: /AP2114|AP7361/, name: 'LDO 1 A', kind: 'ldo', drop0: 0, rdrop: 0.4, iq: 60e-6, tss: 100e-6, ven: 1, rout: 0.02, trust: 'richtwert', src: RW },
  { re: /LP5907|SGM2036|RT9193|XC6220|AP2127|AP7333|TPS7(?:3[0-9]|17|[89]\d)\d|TPS7A(0[2-8]|2\d)|RT90(78|80)|LP591\d|SGM20(19|2\d)|XC62(10|28)|AP220[45]|AP7343|TLV75[579]|NCP(163|718)|MIC5365/, name: 'LDO bis 0,6 A', kind: 'ldo', drop0: 0, rdrop: 0.7, iq: 50e-6, tss: 100e-6, ven: 1, rout: 0.02, trust: 'richtwert', src: RW },
  { re: /ME6211|RT9013|TLV70|LP2985|MIC5219|MIC5205|AP2210|MCP170/, name: 'LDO', kind: 'ldo', drop0: 0, iq: 50e-6, tss: 100e-6, ven: 1, rout: 0.02, trust: 'richtwert', src: RW },
  { re: /TLV62569(?!\d)/, name: 'TLV62569', kind: 'buck', vref: [0.588, 0.6, 0.612], ilim: [undefined, 3, undefined], iq: 35e-6, tss: 700e-6, uvlo: 2.4, uvhyst: 0.1, ven: 0.95, fsw: 1.5e6, trust: 'richtwert', src: 'wie TLV62568, für 2 A Ausgangsstrom' },
  { re: /TLV62568(?!\d)/, name: 'TLV62568', kind: 'buck', vref: [0.588, 0.6, 0.612], ilim: [undefined, 1.5, undefined], iq: 35e-6, tss: 700e-6, uvlo: 2.4, uvhyst: 0.1, ven: 0.95, fsw: 1.5e6, trust: 'datenblatt', src: `TI TLV62568 (SLVSD89B, 11/2017), Tabelle 6.5 ${GEL}` },
  { re: /AP63201(?!\d)/, name: 'AP63201', kind: 'buck', vref: [0.792, 0.8, 0.808], ilim: [2.5, 2.8, 3.1], iq: 258e-6, tss: 4e-3, uvlo: 3.5, uvhyst: 0.44, ven: 1.18, fsw: 500e3, trust: 'datenblatt', src: `Diodes Inc. DS41326 Rev. 3 (AP63200–205), Tabelle ${GEL}` },
  { re: /AP63200(?!\d)/, name: 'AP63200', kind: 'buck', vref: [0.792, 0.8, 0.808], ilim: [2.5, 2.8, 3.1], iq: 22e-6, tss: 4e-3, uvlo: 3.5, uvhyst: 0.44, ven: 1.18, fsw: 500e3, trust: 'datenblatt', src: `Diodes Inc. DS41326 Rev. 3 (AP63200–205), Tabelle ${GEL}` },
  // AP63203/AP63205: feste Ausgangsspannung, FB gehört an den Ausgang. Ohne Referenz hier, sonst rechnete ein Teiler mit den 0,8 V des AP63200
  { re: /AP6320[0-5](?!\d)/, name: 'AP6320x', kind: 'buck', ilim: [2.5, 2.8, 3.1], iq: 22e-6, tss: 4e-3, uvlo: 3.5, uvhyst: 0.44, ven: 1.18, fsw: 1.1e6, trust: 'datenblatt', src: `Diodes Inc. DS41326 Rev. 3 (AP63200–205), Tabelle ${GEL}` },
  { re: /LM2596(?!\d)/, name: 'LM2596', kind: 'buck', vref: [1.193, 1.23, 1.267], ilim: [3.6, 4.5, 6.9], iq: 5e-3, fsw: 150e3, trust: 'datenblatt', src: `TI LM2596 (SNVS124G, 03/2023), Tabelle; kein Sanftanlauf ${GEL}` },
  { re: /LM2575(?!\d)/, name: 'LM2575', kind: 'buck', vref: [1.217, 1.23, 1.243], ilim: [1.7, 2.2, 3], iq: 5e-3, fsw: 52e3, trust: 'richtwert', src: RW },
  { re: /TPS54332(?!\d)/, name: 'TPS54332', kind: 'buck', vref: [0.772, 0.8, 0.828], ilim: [undefined, 6.5, undefined], iq: 110e-6, tss: 4e-3, uvlo: 3.5, uvhyst: 0.1, ven: 1.25, fsw: 1e6, trust: 'richtwert', src: 'wie TPS54331, für 3,5 A und 1 MHz' },
  { re: /TPS543[46]0(?!\d)/, name: 'TPS54360', kind: 'buck', vref: [0.792, 0.8, 0.808], vsrc: `TI TPS54360B (SNVSB93), Tabelle: VFB 0,792–0,808 V ${GEL}`, ilim: [4.5, 5.5, 6.8], iq: 146e-6, uvlo: 4.3, uvhyst: 0.3, ven: 1.2, fsw: 500e3, trust: 'richtwert', src: RW },
  { re: /TPS54331(?!\d)/, name: 'TPS54331', kind: 'buck', vref: [0.772, 0.8, 0.828], ilim: [3.5, 5.8, undefined], iq: 110e-6, tss: 4e-3, uvlo: 3.5, uvhyst: 0.1, ven: 1.25, fsw: 570e3, trust: 'datenblatt', src: `TI TPS54331 (SLVS839H, 10/2023); Anlaufzeit für 10 nF am SS-Pin angenommen (0,8 V · 10 nF / 2 µA) ${GEL}`, rw: ['tss'] },
  { re: /(?:MT3608|SX1308)(?!\d)/, exact: /MT3608/, name: 'MT3608', kind: 'boost', vref: [0.588, 0.6, 0.612], ilim: [undefined, 4, undefined], iq: 1.6e-3, tss: 1e-3, uvlo: 1.98, uvhyst: 0.1, ven: 1, fsw: 1.2e6, trust: 'datenblatt', src: `Aerosemi MT3608, Tabelle ${GEL}`, rw: ['ven', 'tss'] },
  { re: /TPS61088(?!\d)/, name: 'TPS61088', kind: 'boost', vref: [1.186, 1.204, 1.222], ilim: [undefined, 10, undefined], iq: 110e-6, tss: 5e-3, uvlo: 2.5, uvhyst: 0.2, ven: 1.2, fsw: 6e5, trust: 'richtwert', src: RW },
  { re: /MP1584(?!\d)/, name: 'MP1584', kind: 'buck', vref: [0.776, 0.8, 0.824], ilim: [4, 4.7, undefined], iq: 100e-6, tss: 1.5e-3, uvlo: 3, uvhyst: 0.35, ven: 1.5, fsw: 1e6, trust: 'richtwert', src: RW },
  { re: /MP2307(?!\d)/, name: 'MP2307', kind: 'buck', vref: [0.9, 0.925, 0.95], ilim: [undefined, 5.8, undefined], iq: 1.3e-3, tss: 15e-3, uvlo: 4, uvhyst: 0.21, ven: 1.5, fsw: 340e3, trust: 'richtwert', src: RW },
  { re: /LM2576(?!\d)/, name: 'LM2576', kind: 'buck', vref: [1.217, 1.23, 1.243], ilim: [4.2, 5.8, 6.9], iq: 5e-3, uvlo: 4, fsw: 52e3, trust: 'richtwert', src: RW },
  { re: /XL1509(?!\d)/, name: 'XL1509', kind: 'buck', vref: [1.2, 1.23, 1.26], ilim: [undefined, 3, undefined], iq: 3e-3, uvlo: 4, fsw: 150e3, trust: 'richtwert', src: RW },
  { re: /XL401[56](?!\d)/, name: 'XL4015', kind: 'buck', vref: [1.225, 1.25, 1.275], ilim: [undefined, 7, undefined], iq: 2e-3, uvlo: 6.5, fsw: 180e3, trust: 'richtwert', src: RW },
  { re: /(?:SY8089|SY8088)(?!\d)/, name: 'SY8089', kind: 'buck', vref: [0.588, 0.6, 0.612], ilim: [undefined, 3, undefined], iq: 55e-6, tss: 1e-3, uvlo: 2.5, uvhyst: 0.1, ven: 1, fsw: 1e6, trust: 'richtwert', src: RW },
  { re: /TPS56[23]20\d/, name: 'TPS56x20x', kind: 'buck', vref: [0.749, 0.768, 0.787], ilim: [undefined, 4, undefined], iq: 200e-6, tss: 1e-3, uvlo: 4, uvhyst: 0.4, ven: 1.3, fsw: 580e3, trust: 'richtwert', src: RW },
  { re: /TPS5430(?!\d)/, name: 'TPS5430', kind: 'buck', vref: [1.202, 1.221, 1.239], ilim: [4, 5, 6], iq: 3e-3, tss: 8e-3, uvlo: 5.3, uvhyst: 0.33, ven: 1.3, fsw: 500e3, trust: 'richtwert', src: RW },
  // Nur die Referenz ist nachgelesen; die übrigen Größen fehlen und gelten in der Rechnung als geschätzt
  { re: /TPS54302(?!\d)/, name: 'TPS54302', kind: 'buck', vref: [0.581, 0.596, 0.611], vsrc: `TI TPS54302 (SLVSDG6B), Tabelle: VFB 0,581–0,611 V bei 12 V ${GEL}`, trust: 'richtwert', src: RW },
  // Nur die Referenzspannung, aus allgemeiner Kenntnis der Baureihen (± 2 %, Richtwert): genügt, um einen falschen Teiler zu erkennen
  { re: /LMR16(?:01|02|03)0(?!\d)/, name: 'LMR16030', kind: 'buck', vref: [0.735, 0.75, 0.765], trust: 'richtwert', src: RW },
  { re: /LMR140(?:20|30|50)(?!\d)/, name: 'LMR14030', kind: 'buck', vref: [0.735, 0.75, 0.765], trust: 'richtwert', src: RW },
  { re: /LMR1[46]006(?!\d)|DRV832[03]R/, exact: /LMR16006|DRV832[03]R/, name: 'LMR16006', kind: 'buck', vref: [0.747, 0.765, 0.782], uvlo: 4, uvhyst: 1, ven: 1.25, fsw: 700e3, trust: 'datenblatt', src: 'TI LMR16006 (SNVSA24, 10/2014), Kap. 7.5 und 7.6 (Ausführung X; DRV8320R und DRV8323R enthalten sie), nachgelesen 2026-12-31' },
  { re: /TPS54202(?!\d)/, name: 'TPS54202', kind: 'buck', vref: [0.581, 0.596, 0.611], vsrc: 'TI TPS54202 (SLVSD26C), Tabelle: VFB 0,581–0,611 V bei 12 V (nachgelesen 2026-12-31)', ven: 1.21, fsw: 500e3, trust: 'richtwert', src: RW },
  { re: /TPS5450(?!\d)/, name: 'TPS5450', kind: 'buck', vref: [1.1966, 1.221, 1.2454], trust: 'richtwert', src: RW },
  { re: /TPS62130(?!\d)/, name: 'TPS62130', kind: 'buck', vref: [0.784, 0.8, 0.816], trust: 'richtwert', src: RW },
  { re: /LM267[456](?!\d)/, name: 'LM2675', kind: 'buck', vref: [1.1858, 1.21, 1.2342], trust: 'richtwert', src: RW },
  { re: /XL4005(?!\d)/, name: 'XL4005', kind: 'buck', vref: [0.784, 0.8, 0.816], trust: 'richtwert', src: RW },
  { re: /TPS61023(?!\d)/, name: 'TPS61023', kind: 'boost', vref: [0.5831, 0.595, 0.6069], trust: 'richtwert', src: RW },
  { re: /LMR3363/, name: 'LMR33630', kind: 'buck', vref: [0.985, 1, 1.015], ilim: [undefined, 4.5, undefined], iq: 25e-6, tss: 4e-3, uvlo: 3.6, uvhyst: 0.6, ven: 1.23, fsw: 400e3, trust: 'richtwert', src: RW },
  { re: /LT1373(?!\d)/, name: 'LT1373', kind: 'boost', vref: [1.23, 1.245, 1.26], ilim: [1.5, 1.9, 2.7], iq: 1e-3, uvlo: 2.4, uvhyst: 0.1, fsw: 250e3, trust: 'richtwert', src: RW },
  { re: /TPS6380[25]/, name: 'TPS63802', kind: 'boost', bb: true, vref: [0.495, 0.5, 0.505], vsrc: 'TI TPS63802 (SLVSEU9D), Tab. „Electrical Characteristics": VFB 500 mV ± 1 % (PWM), nachgelesen 2026-12-31', trust: 'richtwert', src: RW },
  { re: /TPS630[0-3][0-2]/, name: 'TPS6300x–TPS6303x', kind: 'boost', bb: true, vref: [0.495, 0.5, 0.505], ilim: [0.9, 1, 1.1], iq: 50e-6, tss: 1e-3, uvlo: 1.8, uvhyst: 0.1, ven: 0.8, fsw: 2.4e6, trust: 'richtwert', src: RW },
  { re: /XL6009(?!\d)/, name: 'XL6009', kind: 'boost', vref: [1.225, 1.25, 1.275], ilim: [undefined, 4, undefined], iq: 2.5e-3, uvlo: 4, ven: 1.4, fsw: 400e3, trust: 'richtwert', src: RW }
]
/** Übliche Pinbelegung für Platinen ohne Pinnamen: [Typ, Anschlusszahl ohne Kühlfläche, Namen der Reihe nach] (aus allgemeiner Kenntnis der Typen, Richtwert) */
const REG_PINS: [RegExp, number, string][] = [
  [/AP2210|AP2112|MIC52(05|19)|LP2985|ME6211|RT9013|TLV70\d|XC6219/, 5, 'VIN GND EN BYP VOUT'],
  [/LMR336[1-3]0/, 8, 'GND VIN EN PG FB VCC BOOT SW'],
  [/TPS6303[01]/, 10, 'VOUT L2 GND L1 VIN EN PS VINA GND FB']
]
export function regPins(text: string, nums: string[]): Record<string, string> | undefined {
  const r = REG_PINS.find(x => x[0].test(text.toUpperCase())), names = r?.[2].split(' ')
  // Kühlfläche (eine Nummer mehr) liegt auf Masse
  if (!r || !names || !names.every((_, i) => nums.includes(String(i + 1))) || nums.some(n => !/^\d+$/.test(n) || +n > r[1] + 1)) return undefined
  return Object.fromEntries(nums.map(n => [n, names[+n - 1] ?? 'GND']))
}
export interface VrefRow { name: string; min: number; typ: number; max: number; trust: Trust; src: string; /** Strom aus dem ADJ-Pin in A: Die Referenz liegt zwischen Ausgang und ADJ */ iadj?: number }
/** Strom aus dem ADJ-Pin: LM317 typ. 50 µA (TI SLVS044, Tabelle), 1117 typ. 60 µA (TI SNOS412); für beide wird mit 50 µA gerechnet */
export const I_ADJ = 50e-6
/** Referenzspannung eines einstellbaren Reglers: die gemeinsame Tabelle für Simulation, Spannungsverfolgung und Inbetriebnahme */
export function vrefOf(text: string): VrefRow | undefined {
  const r = regRow(text), v = r?.vref; if (!r || !v) return undefined
  return { name: r.name, min: v[0], typ: v[1], max: v[2], trust: r.vsrc || !r.rw?.includes('vref') && r.trust === 'datenblatt' ? 'datenblatt' : 'richtwert', src: r.vsrc ?? r.src, ...(r.kind === 'ldo' ? { iadj: I_ADJ } : {}) }
}
/** Elektrische Größen eines Reglers für beide Simulationen: Abfall (V und V je Ampere), Ruhestrom, Innenwiderstand, Wirkungsgrad. seed: Eintrag der Bauteildatenbank */
export function regElec(row: RegRow | undefined, seed: Partial<PartData> | undefined, sw: boolean, boost: boolean): { drop: number; rdrop: number; iq: number; rout: number; eff: number } {
  let drop = boost ? 0 : row?.drop0, rdrop = row?.rdrop ?? 0
  if (!boost && drop !== undefined && !rdrop && !sw && seed?.dropout) rdrop = seed.dropout / (seed.ioutMax || 0.5)
  drop ??= seed?.dropout || (sw ? 0.5 : 1)
  return { drop, rdrop, iq: row?.iq ?? (sw ? 2e-3 : 5e-3), rout: row?.rout ?? (sw ? 0.01 : 0.05), eff: sw ? seed?.efficiency ?? 0.85 : 1 }
}
export const regRow = (text: string): RegRow | undefined => { const t = text.toUpperCase(), r = REGS.find(x => x.re.test(t)); return r && asRow(r, t) }

// ------------------------------------------------------------------ Batterien, Stromverbraucher
export interface BatteryModel { name: string; v: number; ri: number; par: Record<string, Par> }
export function batteryModel(text: string): BatteryModel | undefined {
  const t = text.toUpperCase(), q = (name: string, v: [number, number, number], ri: [number, number, number], src: string): BatteryModel => ({ name, v: v[1], ri: ri[1], par: { U: par(v[1], 'V Leerlauf', 'richtwert', src, v[0], v[2]), Ri: par(ri[1] * 1000, 'mΩ', 'richtwert', src, ri[0] * 1000, ri[2] * 1000) } })
  if (/CR(20|24)(32|50|77)|CR2025|CR2016|CR1220/.test(t)) return q('Lithium-Knopfzelle', [2, 3, 3.3], [11, 15, 20], 'Innenwiderstand bei 1 kHz, frisch: Duracell CR2032 11 bis 20 Ω je Ausführung; steigt beim Entladen stark')
  if (/18650|21700|LI-?ION|LIION/.test(t)) return q('Li-Ion-Zelle', [3, 3.7, 4.2], [0.02, 0.05, 0.1], 'übliche Werte für Rundzellen')
  if (/LIPO|LI-?PO/.test(t)) return q('LiPo-Zelle', [3, 3.7, 4.2], [0.03, 0.1, 0.2], 'übliche Werte für kleine Flachzellen mit Schutzschaltung')
  const m = /(\d)?\s?X?\s?(AAA|AA|MIGNON|MICRO|LR6|LR03)(?![A-Z])/.exec(t)
  if (m) { const n = m[1] ? +m[1] : 1; return q(`${n} × Alkali-Mangan`, [0.9 * n, 1.5 * n, 1.6 * n], [0.15 * n, 0.25 * n, 0.4 * n], 'frische Zelle 150–300 mΩ') }
  if (/6LR61|9V[- ]?BLOCK|6F22/.test(t)) return q('9-V-Block', [6, 9, 9.6], [1, 1.7, 3], 'übliche Werte Alkali-Mangan')
  return undefined
}
export interface LoadModel { i: Par; /** Spannung, auf die sich der Strom bezieht */ note: string }
const mA = (typ: number, max: number, src: string, trust: Trust = 'richtwert') => ({ typ, max, src, trust })
const LOADS: [RegExp, { typ: number; max: number; src: string; trust: Trust }][] = [
  [/ESP32-?S3/, mA(90, 340, 'aktiv mit Funkempfang; Spitze beim Senden')], [/ESP32-?C3/, mA(85, 335, 'aktiv mit Funkempfang; Spitze beim Senden')], [/ESP32/, mA(100, 380, 'aktiv mit Funkempfang; Spitze beim Senden')], [/ESP8266|ESP-?12|ESP-?07|ESP-?01/, mA(70, 300, 'aktiv mit Funkempfang; Spitze beim Senden')],
  [/STM32F0/, mA(20, 35, 'Lauf bei 48 MHz')], [/STM32F1/, mA(36, 50, 'Lauf bei 72 MHz, Peripherie an')], [/STM32F4/, mA(60, 120, 'Lauf bei 84–168 MHz')], [/STM32G0/, mA(7, 12, 'Lauf bei 64 MHz')], [/STM32/, mA(30, 100, 'Lauf mit vollem Takt')], [/RP2040/, mA(25, 90, 'beide Kerne aktiv')],
  [/ATMEGA/, mA(10, 20, '16 MHz, 5 V')], [/ATTINY/, mA(5, 12, 'Lauf bei 8–16 MHz')], [/NRF52/, mA(7, 15, 'Funk aktiv')], [/W5500/, mA(132, 140, '100 Mbit/s')], [/CH340|CH9102/, mA(12, 30, 'in Betrieb')], [/CP210/, mA(20, 26, 'in Betrieb')], [/FT232/, mA(15, 25, 'in Betrieb')],
  [/WS281[23]|SK6812/, mA(36, 60, 'alle drei Farben voll an; dunkel etwa 0,6 mA')], [/APA102|SK9822/, mA(45, 60, 'alle drei Farben voll an; dunkel etwa 0,9 mA')], [/MAX3?485|SP3485|SN75176/, mA(1, 60, 'ohne Sendestrom; beim Senden an 60 Ω bis 60 mA')], [/SN65HVD23|TJA105|MCP25[56]/, mA(10, 60, 'Empfang; beim Senden 40–60 mA')],
  [/MCP2515/, mA(5, 10, 'in Betrieb')], [/W25Q|GD25Q/, mA(4, 25, 'Lesen; Schreiben bis 25 mA')], [/NE555/, mA(3, 6, '5 V; bei 15 V etwa 10 mA')], [/BME280|BMP280|SHT3|SHT4/, mA(0.5, 3, 'während der Messung')], [/DS18B20/, mA(1, 1.5, 'während der Messung')], [/DS323/, mA(0.2, 0.3, 'an VCC')], [/SX127|RFM9/, mA(12, 120, 'Empfang; Senden bis 120 mA')], [/SSD1306|OLED/, mA(15, 30, 'halbe Fläche hell')]
]
/** Stromaufnahme eines ICs als Verbraucher (seine Funktion wird nicht simuliert); undefined = nicht bekannt */
export function icLoad(text: string, seed: PartData | undefined, volts: number | undefined): LoadModel | undefined {
  const l = LOADS.find(x => x[0].test(text.toUpperCase()))
  if (l) return { i: par(l[1].typ, 'mA', l[1].trust, l[1].src, undefined, l[1].max), note: l[1].src }
  if (seed?.pTyp && volts && volts > 0.5) return { i: par(1000 * seed.pTyp / volts, 'mA', 'geschaetzt', `aus der typischen Verlustleistung ${de(seed.pTyp)} W der Bauteildatenbank bei ${de(volts)} V`), note: 'aus der typischen Verlustleistung' }
  return undefined
}
