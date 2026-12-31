// LCSC-Nummer ohne Netz beurteilen: Die eingebaute Liste (partMeta.gen.ts) kennt die Teile der Bausteine mit Herstellernummer. Daraus
// lässt sich lesen, ob Nummer und Wert zusammengehören. Eine Nummer, die dort fehlt, ist „nicht geprüft" – nie stillschweigend richtig.
import { parseFarad, parseHenry, partOhm } from '../circuit/values'
import { PART_META } from '../design/partMeta.gen'
import type { Footprint } from '../model'
import { lcscOf } from './jlc'
import { noReel } from './partSpec'

/** Nummern aus Bausteinen älterer Versionen, die heute eine andere haben; Herstellernummer aus dem JLC-Sortiment vom 03.12.2026 bzw. dem Baustein buck5v */
const FORMER: Record<string, string> = { C440198: 'GRM21BR61H106KE43L', C780769: 'AP63203WU' }
export interface NumberCheck { /** kein Eintrag = keine Nummer */ state: 'passt' | 'unbekannt' | 'falsch'; code: string; text: string }

/** Widerstand aus der Herstellernummer: „0603WAF1502T5E" = 150 · 10², „…510KT5E" = 510 · 0,01, „RC0603FR-0715KL" */
export function ohmOfMpn(mpn: string): number | undefined {
  let m = /^\d{4}W[A-Z\d]{2}(\d{3})([\dJKL])T/.exec(mpn); if (m) return +m[1] * (m[2] === 'J' ? 0.1 : m[2] === 'K' ? 0.01 : m[2] === 'L' ? 0.001 : 10 ** +m[2])
  m = /^RC\d{4}[A-Z]{2}-\d{2}([\dRKM]+)L$/.exec(mpn); return m ? partOhm(m[1]) : undefined
}
/** Kemet „C0603C104K5RAC7867“: Bauform, Reihe, Wert, Toleranz, Spannung, Dielektrikum; dahinter nur Gurtkürzel. Gruppen: Bauform, Wert (zwei), Spannung, Dielektrikum */
const KEMET = /^C(\d{4})[CFSTX](\d\d)(\d)[A-Z]([\dA-D])([A-Z])AC/
/** Kapazität aus der Herstellernummer: dreistelliger Code in pF an der üblichen Stelle */
export function faradOfMpn(mpn: string): number | undefined {
  const m = /^CL\d\d[A-Z](\d\d)(\d)[A-Z]/.exec(mpn) ?? /^\d{4}(?:B|CG|X|F|N)(\d\d)(\d)[A-Z]\d{3}/.exec(mpn) ?? /^GRM\w{6}[A-Z](\d\d)(\d)[A-Z]/.exec(mpn) ?? /^TAJ[A-Z](\d\d)(\d)[A-Z]/.exec(mpn) ?? /^CS?\d{4}X\d[A-Z](?:\d[A-Z])?(\d\d)(\d)[A-Z]/.exec(mpn) ?? /^CC\d{4}[A-Z]{2}(?:X[57]R|NPO|Y5V)\d[A-Z]{2}(\d\d)(\d)$/.exec(mpn) ?? KEMET.exec(mpn)?.slice(1)
  return m ? +m[1] * 10 ** (+m[2] - 12) : undefined
}
/** Induktivität aus der Herstellernummer: „CKCS5040-4.7uH/M“, „FNR4030S2R2MT“. „2R2“ zählt nur mit Toleranzbuchstabe dahinter: AMS1117-3R3 und ESP32-S3R8 sind keine Drosseln */
export function henryOfMpn(mpn: string): number | undefined {
  const m = /(\d+(?:\.\d+)?)UH/i.exec(mpn); if (m) return +m[1] * 1e-6
  const r = /[-S](\d+)R(\d)-?[KMN](?=T|-|$)/.exec(mpn); return r ? +`${r[1]}.${r[2]}` * 1e-6 : undefined
}
/** Bezeichner, hinter denen sicher kein Widerstand oder Kondensator steckt; alles andere (RPA1, JP1 …) bleibt offen */
const OTHER = /^(?:U|IC|Q|D|LED|J|K|L|FB|SW|Y|X)$/
const near = (a: number, b: number) => Math.abs(a - b) <= 0.011 * Math.max(Math.abs(a), Math.abs(b))
const pre = (ref: string) => /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() ?? ''
const bare = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, '')
/** Wie bare, aber das Dezimalzeichen bleibt: SMAJ5.0CA ist nicht SMAJ50CA. „3.3V“ und „3.3“ meinen dieselbe Ausgangsspannung. */
const exact = (t: string) => t.toUpperCase().replace(/(\d)[.,](?=\d)/g, '$1·').replace(/(·\d+)V\b/g, '$1').replace(/[^A-Z0-9·]/g, '')
const num = (t: string) => +t.replace(',', '.')
/** Zusätze im Wert, die ein anderes Teil verlangen: Toleranz (%), Dielektrikum, Strom (A), Leistung (W), Sonderbauart */
function asksOf(v: string) {
  const pct = /(\d+(?:[.,]\d+)?)\s*%/.exec(v), amps = /(\d+(?:[.,]\d+)?)\s*A(?![A-Za-z])/i.exec(v), frac = /(\d+)\/(\d+)\s*W(?![A-Za-z])/i.exec(v), w = /(\d+(?:[.,]\d+)?)\s*(m?)W(?![A-Za-z])/i.exec(v), d = /C[0O]G|NP[0O]|X[5-8][RSTU]|Y5V|Z5U/i.exec(v)
  return { pct: pct ? num(pct[1]) : undefined, amps: amps ? num(amps[1]) : undefined, watts: frac ? +frac[1] / +frac[2] : w ? num(w[1]) * (w[2] ? 1e-3 : 1) : undefined, diel: d ? /^[CN]/i.test(d[0]) ? 'C0G' : d[0].toUpperCase() : undefined, special: /NTC|PTC|VDR|MELF|puls|surge|sicherung|dünnfilm|thin/i.test(v) }
}
/** Toleranz eines Widerstands aus der Herstellernummer (Uniroyal, Yageo) */
const tolOfMpn = (mpn: string) => ({ B: 0.1, D: 0.5, F: 1, G: 2, J: 5 } as Record<string, number>)[(/^\d{4}W.([A-Z])/.exec(mpn) ?? /^RC\d{4}([A-Z])/.exec(mpn))?.[1] ?? '']
/** Übliche Belastbarkeit eines Dickschichtwiderstands je Bauform bei 70 °C (Richtwert, W) */
const SIZE_W: Record<string, number> = { '0201': 0.05, '0402': 0.0625, '0603': 0.1, '0805': 0.125, 1206: 0.25, 1210: 0.5, 2010: 0.75, 2512: 1 }
/** Dielektrikum eines Kondensators aus der Herstellernummer */
export function dielOfMpn(mpn: string): string | undefined {
  let m = /^CL\d\d([A-Z])/.exec(mpn); if (m) return ({ A: 'X5R', B: 'X7R', C: 'C0G', F: 'Y5V', X: 'X6S' } as Record<string, string>)[m[1]]
  m = /^\d{4}(B|CG|X|F|N)\d{3}/.exec(mpn); if (m) return ({ B: 'X7R', CG: 'C0G', N: 'C0G', X: 'X5R', F: 'Y5V' } as Record<string, string>)[m[1]]
  m = /^GRM\w{3}(R7|R6|5C)/.exec(mpn); if (m) return ({ R7: 'X7R', R6: 'X5R', '5C': 'C0G' } as Record<string, string>)[m[1]]
  m = KEMET.exec(mpn); if (m) return ({ R: 'X7R', P: 'X5R', G: 'C0G', U: 'Z5U', V: 'Y5V' } as Record<string, string>)[m[5]]
  m = /^C[SC]?\d{4}(?:[A-Z]{2})?(X[5-8][RSTU]|NPO)/.exec(mpn); return m ? m[1] === 'NPO' ? 'C0G' : m[1] : undefined
}
/** Gehäuse der Halbleiter und Elkos aus der Liste, dazu Namen anderer Gehäuse: Nennt der Footprint eins davon und nicht das richtige, ist die Nummer offen */
const BODY: [RegExp, RegExp][] = [
  [/^(?:SS\d\d|SMAJ[\d.]+C?A)$/, /SMA(?![A-Z])|DO-?214AC/i], [/^B560C/, /SMC(?![A-Z])|DO-?214AB/i], [/^SBR8U60P5/, /PowerDI-?5/i], [/^(?:1N4148W|BZT52C[\dV]+)(?![\dVS])/, /SOD-?123/i], [/^(?:PESD24VL1BA|1N4148WS|BZT52C[\dV]+S)/, /SOD-?323/i],
  [/^(?:AO340\dA|MMBT|BAV99|BAT54S|MAX809|SSM3K2615R|PSM712)/, /SOT-?23(?!-?[568])/i], [/^(?:IRLR|SUD50|SQD50)/, /TO-?252|DPAK/i], [/^AMS1117/, /SOT-?223/i], [/^RVT\d+UF/, /CP_Elec|SMD,?D\d/i],
  // Kürzel der Hersteller im Teilnamen: TI „DBV“ und Microchip „OT“ = SOT-23-5, TI „D“ und MaxLinear „EN“ = SOIC-8, TI „DCN“ = SOT-23-8, ST „T6“ = LQFP, Atmel „AU“ = TQFP
  [/^(?:SN74\w+DBV|MCP141[56]T-E\/OT|AP2112K)/, /SOT-?23-?5|SOT-?25/i], [/^(?:USBLC6-2SC6|DW01A|AP6320\dWU)/, /SOT-?23-?6|SOT-?26/i], [/^INA219AIDCN/, /SOT-?23-?8/i],
  [/^(?:SN65HVD230D|SP3485EN)/, /(?<![A-Z])SO(?:IC|P)?-?8(?!\d)/i], [/^CH340C/, /(?<![A-Z])SO(?:IC|P)?-?16(?!\d)/i], [/^STM32(?:F103C8|G431CB)T6/, /QFP-?48/i], [/^RP2040/, /QFN-?56/i], [/^W25Q\d+JVS/, /(?<![A-Z])SO(?:IC|P)?-?8(?!\d)/i], [/^ATMEGA328P-AU/, /QFP-?32/i]
]
const BODY_NAME = /SM[ABC](?![A-Z])|SOD-?\d+|SOT-?\d+|TO-?\d+|DO-?\d+|[DQ]FN|QFP|DIP|SOIC|SOP|PowerDI/i
/** Gehäusebuchstabe der Tantalreihe TAJ → Grundfläche (EIA 535, 0,1 mm) */
const TAJ_BODY: Record<string, string> = { A: '3216', B: '3528', C: '6032', D: '7343', E: '7343' }
/** Falsches Gehäuse. Bei den beiden Elkos, die als Bausteinteil vorkommen, zählt der Durchmesser (mm, Maßzeichnung bei LCSC) */
const wrongBody = (mpn: string, id: string): boolean => {
  const b = BODY.find(x => x[0].test(mpn)); if (b && BODY_NAME.test(id) && !b[1].test(id)) return true
  const t = TAJ_BODY[/^TAJ([A-E])/.exec(mpn)?.[1] ?? ''], eia = /(?<!\d)(3216|3528|6032|7343)(?!\d)/.exec(id)?.[1]; if (t && eia && t !== eia) return true
  const d = /CP_Elec_(\d+(?:\.\d+)?)x/i.exec(id)?.[1]; return !!d && /^RVT470UF/.test(mpn) && +d !== 10
}
const TONES = /rot|red|grün|green|blau|blue|gelb|yellow|weiß|white|orange|rgb|infra|\bir\b/gi

const METRIC: Record<string, string> = { 1005: '0402', 1608: '0603', 2012: '0805', 3216: '1206', 3225: '1210', 4532: '1812', 6332: '2512' }
const CL_SIZE: Record<string, string> = { '05': '0402', 10: '0603', 21: '0805', 31: '1206', 32: '1210' }, GRM_SIZE: Record<string, string> = { 15: '0402', 18: '0603', 21: '0805', 31: '1206', 32: '1210' }
/** Spannungsbuchstabe von Samsung (CL-Reihe) und Ziffer von Yageo (CC-Reihe) nach deren Bestellschlüssel, Ziffer von Kemet ebenso, EIA-Kürzel bei TDK und Murata */
const KEMET_V: Record<string, number> = { 9: 6.3, 8: 10, 4: 16, 3: 25, 6: 35, 5: 50, 1: 100, 2: 200, A: 250, C: 500, B: 630, D: 1000 }
const CL_V: Record<string, number> = { R: 4, Q: 6.3, P: 10, O: 16, A: 25, L: 35, B: 50, C: 100, D: 200, E: 250 }, CC_V: Record<string, number> = { 5: 6.3, 6: 10, 7: 16, 8: 25, 9: 50, 0: 100, A: 200, B: 500 }, EIA_V: Record<string, number> = { '0J': 6.3, '1A': 10, '1C': 16, '1E': 25, '1V': 35, '1H': 50, '1J': 63, '1K': 80, '2A': 100, '2D': 200, '2E': 250, '2J': 630, '2W': 450 }
/** Bauform (Zoll) und Nennspannung eines Kondensators aus der Herstellernummer */
export function capOf(mpn: string): { size?: string; volts?: number } {
  let m = /^CL(\d\d)[A-Z]\d{3}[A-Z]([A-Z])/.exec(mpn); if (m) return { size: CL_SIZE[m[1]], volts: CL_V[m[2]] }
  m = /^(\d{4})(?:B|CG|X|F|N)\d{3}[A-Z](\d{3})/.exec(mpn); if (m) return { size: m[1], volts: +m[2].slice(0, 2) * 10 ** (+m[2][2]) }
  m = /^CC(\d{4})[A-Z]{2}(?:X[57]R|NPO|Y5V)([\dAB])/.exec(mpn); if (m) return { size: m[1], volts: CC_V[m[2]] }
  m = /^GRM(\d\d)\w{3}(\d[A-Z])/.exec(mpn); if (m) return { size: GRM_SIZE[m[1]], volts: EIA_V[m[2]] }
  m = /^C(\d{4})X\d[A-Z](\d[A-Z])/.exec(mpn); if (m) return { size: METRIC[m[1]], volts: EIA_V[m[2]] }
  m = KEMET.exec(mpn); if (m) return { size: m[1], volts: KEMET_V[m[4]] }
  m = /^CS(\d{4})X\d[A-Z]\d{3}[A-Z](\d{3})/.exec(mpn); if (m) return { size: METRIC[m[1]], volts: +m[2].slice(0, 2) * 10 ** (+m[2][2]) }
  m = /^TAJ[A-Z]\d{3}[A-Z](\d{3})/.exec(mpn); if (m) return { volts: +m[1] }
  // Dreistelliger Spannungscode wie beim Wert (250 = 25 V, 251 = 250 V): TCC0402X7R224K250, C1206N222K251
  m = /^TCC(\d{4})[A-Z\d]{3}\d{3}[A-Z](\d{3})/.exec(mpn) ?? /^C(\d{4})[BNX]\d{3}[A-Z](\d{3})T/.exec(mpn); if (m) return { size: m[1], volts: +m[2].slice(0, 2) * 10 ** (+m[2][2]) }
  // Elkos, die ihre Spannung ausschreiben: RVT470UF25V, XT470UF16V, NXA63V1000M, 35YXJ2200M; Panasonic EEHZS1H221 mit dem EIA-Kürzel (1H = 50 V)
  m = /^[A-Z]{2,4}\d+(?:\.\d+)?UF(\d+(?:\.\d)?)V/.exec(mpn) ?? /^[A-Z]{2,4}(4|6\.3|\d{2,3})V\d+M/.exec(mpn) ?? /^(\d+(?:\.\d)?)(?:YX[A-Z]|ZL[A-Z]?|PX|ZA|TXW|MXC)\d+M/.exec(mpn) ?? /^RVT(1[ACEVHJ])\d{3}M/.exec(mpn); if (m) return { volts: EIA_V[m[1]] ?? +m[1] }
  m = /^EE[A-Z][A-Z\d-]{1,4}?(\d[A-Z])\d{3}/.exec(mpn); if (m) return { volts: EIA_V[m[1]] }
  return {}
}
/** Bauform (Zoll) aus dem Footprint-Namen, auch „R0603“ wie bei EasyEDA */
const sizeOf = (id: string) => /(?:^|[_:]|(?:^|[_:])[RCL])-?(01005|0201|0402|0603|0805|1008|1206|1210|1806|1812|2010|2512)(?=_|$)/.exec(id)?.[1]
const scale = (p?: string) => ({ k: 1e3, K: 1e3, m: 1e-3, M: 1e6 }[p ?? ''] ?? 1)
const voltsIn = (v: string) => { const m = /(\d+(?:[.,]\d+)?)\s*([km]?)V(?![A-Za-z])/i.exec(v); return m ? num(m[1]) * scale(m[2]) : undefined }
/** Teile ohne Typ im Wert (Farbe, Beschriftung, Frequenz): Woran man am Bauteil erkennt, dass die Nummer gemeint ist */
const KIND: Record<string, RegExp> = {
  C2286: /(?=.*\b(?:rot|red)\b)(?=.*LED_0603)/i, C165948: /USB_C_Receptacle_HRO_TYPE-C-31-M-12/i, C231329: /SW_SPST_B3U-1000P/i, C240840: /FanPinHeader_1x04/i, C585350: /Molex_104031/i,
  C20625731: /(?=.*\b12(?:[.,]0+)?\s*MHz)(?=.*3225-4Pin)/i, C2682775: /(?=.*\b8(?:[.,]0+)?\s*MHz)(?=.*3225-4Pin)/i, C105366: /(?=.*\b10\s*mΩ)(?=.*2512)/i, C424093: /MCP73831-?T?-?2/i, C2653552: /VNH5019A/i
}
/** Speicherdrossel: Nennstrom aus der Nummer. TDK schreibt ihn bei SLF, VLF und VLCF hinter die Toleranz: „SLF6025T-100M1R0“ = 10 µH, ± 20 %, 1,0 A (Bestellschlüssel, allgemeine Kenntnis) */
export function coilOf(mpn: string): { amps: number } | undefined {
  const m = /^(?:SLF|VLF|VLCF)\d{4,6}[A-Z]*-\d{3}[KMNY](\d)?R(\d{1,2})(?=-|$)/i.exec(mpn); return m ? { amps: +`${m[1] ?? 0}.${m[2]}` } : undefined
}
/** Sicherung: Nennstrom und Spannung aus der Nummer („0451005.MRL“ = 5 A, „1812L050/30PR“ = 0,5 A bis 30 V) */
export function fuseOf(mpn: string): { amps: number; volts?: number; body: RegExp } | undefined {
  // Littelfuse: Reihe und dreistelliger Strom mit Komma (0452005. = 5 A, 0452.500 = 0,5 A, 045201.5 = 1,5 A); 0215 bis 0218 sind 5 × 20 mm für 250 V
  let m = /^0(45[1-4]|21[5-8])(\d{3}\.|\.\d{3}|\d{1,2}\.\d)/.exec(mpn); if (m) return { amps: +m[2], ...(m[1][0] === '2' ? { volts: 250 } : {}), body: m[1][0] === '2' ? /21[5-8]|5x20|20x5/i : /45[1-4]/ }
  m = /^1812L(\d{3})(?:\/(\d+))?/.exec(mpn); return m ? { amps: +m[1] / 100, volts: m[2] ? +m[2] : undefined, body: /1812/ } : undefined
}
/** Reihen, bei denen der Buchstabe hinter der Ziffer ein anderes Teil meint: BAT54 (einzeln, A/C/S = zwei Dioden verschieden verschaltet), CH340
 *  (C mit eingebautem Takt, G nur mit Quarz), MAX809 (Schwellspannung), 1N4148W (WS und WT sind kleinere Gehäuse). Ohne ihn ist die Ausführung offen. */
const VARIANT = /^(?:BAT54[ACSW]|1N4148W[ST]?|CH340[A-Z]|MAX809[JLMRSTZ])/
const REEL = /(?:[-_]GE3|-TA1(?:-C)?|-LF(?:-T7)?)$/i, unreel = (s: string) => noReel(s).replace(REEL, '')
/** Typ aus dem Wert gegen Herstellernummer: ja, nein oder nicht zu entscheiden. Kürzel für Gehäuse und Gurt am Ende dürfen fehlen, eine weitere Ziffer nicht (BZT52C1 ist kein BZT52C10). */
function sameType(value: string, mpn: string): boolean | undefined {
  // Gurt- und Lieferkürzel (Diodes „-7“, Vishay „-GE3“, Lite-On „-TA1-C“, ProTek „-LF-T7“) sind keine Ausführung; „_C15127“ hängt EasyEDA an den Wert
  value = value.replace(/_C\d+$/i, '')
  value = value.replace(/,\d{3}$/, '')
  // Wer die Herstellernummer vollständig samt Gurtkürzel einträgt, nennt dasselbe Teil
  if (exact(value) === exact(mpn.replace(/\(.*$|,.*$/, ''))) return true
  value = unreel(value.trim())
  const base = unreel(mpn.replace(/\(.*$|,.*$/, '')), have = exact(base).replace(/^SN(?=74)/, '')
  // Eine Ziffer dahinter gehört zum Typ (BZT52C1|0), außer die Herstellernummer trennt dort selbst (AMS1117-3.3)
  const cuts = new Set([...base.matchAll(/[^A-Za-z0-9.]/g)].map(m => exact(base.slice(0, m.index)).replace(/^SN(?=74)/, '').length)), fits = (w: string) => w === have || w.length >= 4 && have.startsWith(w) && !(/\d$/.test(w) && /^[\d·]/.test(have.slice(w.length)) && !cuts.has(w.length))
  const whole = exact(value).replace(/^SN(?=74)/, ''), [first, ...rest] = value.trim().split(/[\s/,(]+/), word = exact(first).replace(/^SN(?=74)/, '')
  // Fehlt im Wert ein Teil mit Ziffern (G5V-1 ohne Spulenspannung, AMS1117 ohne Ausgangsspannung), ist die Ausführung offen
  // Bei Schutzdioden entscheidet der Buchstabe am Ende über die Richtung (A eine, CA beide)
  const full = (w: string) => !/\d/.test(have.slice(w.length)) && !(/^(?:SM[ABC]J|P\dSM)/.test(have) && w !== have) && w.length >= (VARIANT.exec(have)?.[0].length ?? 0)
  if (fits(whole)) return full(whole) || undefined
  if (fits(word)) return rest.some(x => /\d/.test(x)) || !full(word) ? undefined : true
  return /^(?=.*[A-Z])(?=(?:.*\d){2})[A-Z0-9·]{4,}$/.test(word) ? false : undefined
}

export function checkNumber(f: Pick<Footprint, 'ref' | 'value' | 'props'> & { lib?: string }): NumberCheck | undefined {
  const code = lcscOf(f.props); if (!code) return undefined
  const mpn = (PART_META[code]?.mpn ?? FORMER[code])?.toUpperCase(), id = f.props.FootprintId ?? f.lib ?? '', open: NumberCheck = { state: 'unbekannt', code, text: `${f.ref} (${code})` }, good: NumberCheck = { state: 'passt', code, text: '' }
  if (!mpn) return open
  const p = pre(f.ref), r = ohmOfMpn(mpn), rv = /^RVT(\d+)UF/.exec(mpn), c = rv ? +rv[1] * 1e-6 : faradOfMpn(mpn), l = henryOfMpn(mpn), no = (what: string): NumberCheck => ({ state: 'falsch', code, text: `${f.ref} soll ${f.value} sein, ${code} ist ${what} (${mpn})` })
  const size = sizeOf(id), ask = asksOf(f.value), body = (have?: string) => size && have && size !== have ? no(`Bauform ${have} statt ${size}`) : undefined
  // Steht die Herstellernummer selbst im Wert, stimmt der Typ; auf den Platz passen muss das Teil trotzdem
  const chip = r !== undefined && c === undefined ? /^(?:RC)?(\d{4})/.exec(mpn)?.[1] : c !== undefined ? capOf(mpn).size : undefined, row = l !== undefined ? /^[A-Z]+\d{3,4}/.exec(mpn)?.[0] : undefined
  // Zuerst die Bauteilart: Eine Kondensatornummer am Widerstand bleibt falsch, auch wenn dieselbe Nummer im Wert steht
  const kind = KIND[code] ? undefined : r !== undefined && c === undefined ? 'R' : c !== undefined ? 'C' : l !== undefined ? 'L' : fuseOf(mpn) ? 'F' : 'X', NAME = { R: 'ein Widerstand', C: 'ein Kondensator', L: 'eine Drossel', F: 'eine Sicherung', X: 'ein anderes Teil' }
  if (kind && kind !== p && (/^[RC]$/.test(p) || kind !== 'X' && kind !== 'F' && OTHER.test(p) && !(kind === 'L' && p === 'FB'))) return no(NAME[kind])
  if (sameType(f.value, mpn)) return body(chip) ?? (wrongBody(mpn, id) || chip && !size || row && !bare(id).includes(row) || fuseOf(mpn)?.body.test(id) === false ? open : good)
  // Zweifarbig oder mit eigener Lastkapazität: Das steht nicht in der Nummer
  if (KIND[code]) return !KIND[code].test(`${f.value} ${id}`) ? no('ein anderes Teil') : new Set(f.value.toLowerCase().match(TONES)).size > 1 || /\d\s*pF/i.test(f.value) ? open : good
  if (r !== undefined && c === undefined) {
    if (p === 'C' || OTHER.test(p)) return no('ein Widerstand')
    const want = partOhm(f.value), have = chip
    return want === undefined ? open : !near(want, r) ? no('ein anderer Wert')
      : ask.pct !== undefined && (tolOfMpn(mpn) ?? 100) > ask.pct + 1e-9 ? tolOfMpn(mpn) ? no(`nur auf ${String(tolOfMpn(mpn)).replace('.', ',')} % genau`) : open : ask.watts && have && SIZE_W[have] && ask.watts > SIZE_W[have] + 1e-9 ? no(`nur für rund ${String(SIZE_W[have]).replace('.', ',')} W`)
      : body(have) ?? (size && !ask.special ? good : open)
  }
  if (c !== undefined) {
    if (p === 'R' || OTHER.test(p)) return no('ein Kondensator')
    const want = parseFarad(f.value), k = capOf(mpn), v = voltsIn(f.value)
    return want === undefined ? open : !near(want, c) ? no('ein anderer Wert') : v && k.volts && k.volts < v - 1e-6 ? no(`nur für ${String(k.volts).replace('.', ',')} V`)
      : ask.diel && dielOfMpn(mpn) !== ask.diel ? dielOfMpn(mpn) ? no(`${dielOfMpn(mpn)} statt ${ask.diel}`) : open : wrongBody(mpn, id) ? open
      : body(k.size) ?? (v && !k.volts || k.size && !size || ask.special || ask.pct !== undefined && ask.pct < 20 ? open : good)
  }
  if (l !== undefined) {
    if (p !== 'L') return no('eine Drossel')
    const want = parseHenry(f.value)
    return want === undefined ? open : !near(want, l) ? no('ein anderer Wert') : row && bare(id).includes(row) && ask.amps === undefined ? good : open
  }
  const fu = fuseOf(mpn)
  if (fu) {
    if (!/^F/.test(p)) return no('eine Sicherung')
    const a = /(\d+(?:[.,]\d+)?)\s*A(?![A-Za-z])/i.exec(f.value), v = voltsIn(f.value)
    return !a ? open : !near(+a[1].replace(',', '.'), fu.amps) ? no('für einen anderen Strom') : v && fu.volts && fu.volts < v ? no(`nur für ${fu.volts} V`) : fu.body.test(id) ? good : open
  }
  if (p === 'R' || p === 'C' || p === 'L') return no('ein anderes Teil')
  const type = sameType(f.value, mpn)
  return type === undefined ? open : type ? wrongBody(mpn, id) ? open : good : no('ein anderes Teil')
}

/** Meint der neue Wert dasselbe Teil („15k" und „15 kΩ")? Dann bleibt die Bestellnummer gültig. */
export function sameMeaning(ref: string, a: string, b: string): boolean {
  const p = pre(ref), rcl = p === 'R' ? partOhm : p === 'C' ? parseFarad : p === 'L' ? parseHenry : undefined, digits = (t: string) => (t.match(/\d+/g) ?? []).join()
  // „1M“ und „1m“ sind verschiedene Werte: Lässt sich gerechnet vergleichen, zählt die Zahl
  const va = voltsIn(a), vb = voltsIn(b)
  if (exact(a) === exact(b) && (va === undefined || vb === undefined || va === vb) && (rcl?.(a) === undefined || rcl(a) === rcl(b))) return true
  const tone = (t: string) => ({ red: 'rot', green: 'grün', blue: 'blau', yellow: 'gelb', white: 'weiß' })[t.trim().toLowerCase()] ?? t.trim().toLowerCase()
  // Taster und Stecker tragen eine Beschriftung statt eines Werts; Farbe auf Englisch ist dieselbe Farbe
  if (/^(?:SW|S|J|X|TP|H)$/.test(p) && !/\d{3}/.test(a + b) && digits(a) === digits(b) && !/USB|JST|Molex|RJ|Sub|SD|schiebe|kipp|dreh|DIP|encoder/i.test(a + b) || p === 'D' && tone(a) === tone(b)) return true
  const x = rcl?.(a), y = rcl?.(b)
  if (x === undefined || y === undefined || !near(x, y)) return false
  // Zusätze wie Spannung oder Leistung machen ein anderes Teil daraus
  const extra = (t: string) => [...t.replace(/(\d+)\/(\d+)\s*W/gi, (_, n: string, d: string) => `${+n / +d}W`).matchAll(/(\d+(?:[.,]\d+)?)\s*([km]?)([VW])(?![A-Za-z])/gi)].map(m => +(num(m[1]) * scale(/W/i.test(m[3]) && m[2] === 'M' ? 'm' : m[2])).toPrecision(6) + m[3].toUpperCase()).sort().join()
  // 1 % und 5 % sind die üblichen Dickschichtwerte, die niemand hinschreibt: Nur wo eine Seite schweigt, gelten sie als dasselbe
  const q = asksOf(a), z = asksOf(b), fine = (t?: number) => t === 1 || t === 5 ? undefined : t, tol = q.pct === undefined || z.pct === undefined ? fine(q.pct) === fine(z.pct) : q.pct === z.pct
  return extra(a) === extra(b) && q.diel === z.diel && q.amps === z.amps && q.special === z.special && tol
}

const RCL: Record<string, (t: string) => number | undefined> = { R: partOhm, C: parseFarad, L: parseHenry }
/** Zwei lesbare Werte an R, C oder L, die nicht dieselbe Zahl sind */
export function otherValue(ref: string, a: string, b: string): boolean { const f = RCL[pre(ref)], x = f?.(a), y = f?.(b); return x !== undefined && y !== undefined && !near(x, y) }
/** 0-Ω-Brücke: 0, 0R, 0r0, 0E, 0 ohm, „Jumper 0R". Ein Bereich („0-5V"), „0%" oder „0 V" ist keine */
const zeroOhm = (t: string) => /(?:^|[\s/(])0+(?:[.,]0+)?(?:\s*-?\s*(?:[RrE]0*|\u03a9|\u2126|[oO][hH][mM][sS]?)(?![\w.,\u00b5\u03bc])|(?![\w.,\u00b5\u03bc])(?!\s*(?:[-\u2013\u2014%\u2026~]|\.\.|bis\b|to\b|m?[VA]\b|\u00b0)))/.test(t)
/** Ausdrücklich ein Widerstandswert: 10k, 4R7, R10, 100 Ω, 10kohm. Eine nackte Zahl oder „10u" ist keiner */
const ohmText = (t: string) => /(?:^|[\s/(])(?:[Rr]\d+|\d*[.,]?\d+\s*(?:[RrE]\d*|[kKM]\d*[RrE]?|[kKM]?\s*(?:\u03a9|\u2126|[oO][hH][mM][sS]?)))(?![\w\u00b5\u03bc])/.test(t) ? partOhm(t) : undefined
/** Dieselbe Nummer an verschiedenen Arten (Widerstand und Kondensator). Ein Widerstand auf einem Spulen- oder Kondensatorplatz (0-Ω-Brücke) ist auf beiden Seiten dasselbe Teil und zählt nicht. */
export function otherKind(refA: string, a: string, refB: string, b: string): boolean {
  const f = RCL[pre(refA)], g = RCL[pre(refB)]
  if (!f || !g || f === g) return false
  if (zeroOhm(a) && zeroOhm(b)) return false
  // Sonst muss eines der beiden wirklich ein Widerstand sein: „4R7" an Spule und Kondensator sind 4,7 µH und 4,7 pF
  if (f !== partOhm && g !== partOhm) return true
  const x = f === partOhm ? partOhm(a) : ohmText(a), y = g === partOhm ? partOhm(b) : ohmText(b); return x === undefined || y === undefined || !near(x, y)
}
/** Nichts als Wert, Toleranz, Spannung, Strom, Leistung und Dielektrikum. Freier Text („10k linear", „10k nur Rev B") kann ein anderes Teil meinen und zählt im Wortlaut. */
const plainValue = (t: string) => !/[\p{L}\p{N}?!]/u.test(t.replace(/^\s*[\d.,]+\s*(?:meg|[pnuµμmkMGR])?\s*\d*\s*(?:Ω|Ω|Ohm|F|H|R)?(?![A-Za-z])/i, '').replace(/\d+(?:[.,]\d+)?\s*(?:%|k?V|m?A|m?W)(?![A-Za-z])|\d+\/\d+\s*W(?![A-Za-z])|C[0O]G|NP[0O]|X[5-8][RSTU]|Y5V|Z5U/gi, ''))
const words = (ref: string, a: string, b: string) => !RCL[pre(ref)] || plainValue(a) && plainValue(b) || exact(a) === exact(b)
/** Ohne Bestellnummer: Am Taster oder Stecker sagt eine andere Beschriftung nicht, ob es dasselbe Teil ist – dann bleibt es bei zwei Positionen. */
export const sameUnnumbered = (ref: string, a: string, b: string): boolean => !/^(?:SW|S|J|X|TP|H)$/.test(pre(ref)) && words(ref, a, b) && sameMeaning(ref, a, b)
/** Dieselbe Bestellnummer ist dasselbe Teil: Dort darf eine Seite Spannung, Toleranz oder Bauart weglassen („100n" und „100n 50V"), nur widersprechen darf sie nicht. */
export function sameOrder(ref: string, a: string, b: string): boolean {
  if (!words(ref, a, b)) return false
  if (sameMeaning(ref, a, b)) return true
  const f = RCL[pre(ref)], x = f?.(a), y = f?.(b); if (x === undefined || y === undefined || !near(x, y)) return false
  const p = asksOf(a), q = asksOf(b), fits = (u: unknown, v: unknown) => u === undefined || v === undefined || u === v
  return fits(p.pct, q.pct) && fits(p.amps, q.amps) && fits(p.watts, q.watts) && fits(p.diel, q.diel) && fits(voltsIn(a), voltsIn(b)) && p.special === q.special
}
