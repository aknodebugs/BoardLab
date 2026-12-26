// LCSC-Nummer ohne Netz beurteilen: Die eingebaute Liste (partMeta.gen.ts) kennt die Teile der Bausteine mit Herstellernummer. Daraus
// lässt sich lesen, ob Nummer und Wert zusammengehören. Eine Nummer, die dort fehlt, ist „nicht geprüft" – nie stillschweigend richtig.
import { parseFarad, parseHenry, partOhm } from '../circuit/values'
import { PART_META } from '../design/partMeta.gen'
import type { Footprint } from '../model'
import { lcscOf } from './jlc'

/** Nummern aus Bausteinen älterer Versionen, die heute eine andere haben; Herstellernummer aus dem JLC-Sortiment vom 03.12.2026 bzw. dem Baustein buck5v */
const FORMER: Record<string, string> = { C440198: 'GRM21BR61H106KE43L', C780769: 'AP63203WU' }
export interface NumberCheck { /** kein Eintrag = keine Nummer */ state: 'passt' | 'unbekannt' | 'falsch'; code: string; text: string }

/** Widerstand aus der Herstellernummer: „0603WAF1502T5E" = 150 · 10², „…510KT5E" = 510 · 0,01, „RC0603FR-0715KL" */
export function ohmOfMpn(mpn: string): number | undefined {
  let m = /^\d{4}W[A-Z\d]{2}(\d{3})([\dJKL])T/.exec(mpn); if (m) return +m[1] * (m[2] === 'J' ? 0.1 : m[2] === 'K' ? 0.01 : m[2] === 'L' ? 0.001 : 10 ** +m[2])
  m = /^RC\d{4}[A-Z]{2}-\d{2}([\dRKM]+)L$/.exec(mpn); return m ? partOhm(m[1]) : undefined
}
/** Kapazität aus der Herstellernummer: dreistelliger Code in pF an der üblichen Stelle */
export function faradOfMpn(mpn: string): number | undefined {
  const m = /^CL\d\d[A-Z](\d\d)(\d)[A-Z]/.exec(mpn) ?? /^\d{4}(?:B|CG|X|F|N)(\d\d)(\d)[A-Z]\d{3}/.exec(mpn) ?? /^GRM\w{6}[A-Z](\d\d)(\d)[A-Z]/.exec(mpn) ?? /^TAJ[A-Z](\d\d)(\d)[A-Z]/.exec(mpn) ?? /^CS?\d{4}X\d[A-Z](?:\d[A-Z])?(\d\d)(\d)[A-Z]/.exec(mpn) ?? /^(?:CC|C)\d{4}.*?(\d\d)(\d)$/.exec(mpn)
  return m ? +m[1] * 10 ** (+m[2] - 12) : undefined
}
/** Induktivität aus der Herstellernummer: „CKCS5040-4.7uH/M“, „FNR4030S2R2MT“ */
export function henryOfMpn(mpn: string): number | undefined {
  const m = /(\d+(?:\.\d+)?)UH/i.exec(mpn); if (m) return +m[1] * 1e-6
  const r = /[-S](\d+)R(\d)(?=[-M]|$)/.exec(mpn); return r ? +`${r[1]}.${r[2]}` * 1e-6 : undefined
}
/** Bezeichner, hinter denen sicher kein Widerstand oder Kondensator steckt; alles andere (RPA1, JP1 …) bleibt offen */
const OTHER = /^(?:U|IC|Q|D|LED|J|K|L|SW|Y|X)$/
const near = (a: number, b: number) => Math.abs(a - b) <= 0.011 * Math.max(Math.abs(a), Math.abs(b))
const pre = (ref: string) => /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() ?? ''
const bare = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, '')

const METRIC: Record<string, string> = { 1005: '0402', 1608: '0603', 2012: '0805', 3216: '1206', 3225: '1210', 4532: '1812', 6332: '2512' }
const CL_SIZE: Record<string, string> = { '05': '0402', 10: '0603', 21: '0805', 31: '1206', 32: '1210' }, GRM_SIZE: Record<string, string> = { 15: '0402', 18: '0603', 21: '0805', 31: '1206', 32: '1210' }
/** Spannungsbuchstabe von Samsung (CL-Reihe) und Ziffer von Yageo (CC-Reihe) nach deren Bestellschlüssel, EIA-Kürzel bei TDK und Murata */
const CL_V: Record<string, number> = { R: 4, Q: 6.3, P: 10, O: 16, A: 25, L: 35, B: 50, C: 100, D: 200, E: 250 }, CC_V: Record<string, number> = { 5: 6.3, 6: 10, 7: 16, 8: 25, 9: 50, 0: 100 }, EIA_V: Record<string, number> = { '0J': 6.3, '1A': 10, '1C': 16, '1E': 25, '1V': 35, '1H': 50, '2A': 100 }
/** Bauform (Zoll) und Nennspannung eines Kondensators aus der Herstellernummer */
function capOf(mpn: string): { size?: string; volts?: number } {
  let m = /^CL(\d\d)[A-Z]\d{3}[A-Z]([A-Z])/.exec(mpn); if (m) return { size: CL_SIZE[m[1]], volts: CL_V[m[2]] }
  m = /^(\d{4})(?:B|CG|X|F|N)\d{3}[A-Z](\d{3})/.exec(mpn); if (m) return { size: m[1], volts: +m[2].slice(0, 2) * 10 ** (+m[2][2]) }
  m = /^CC(\d{4})[A-Z]{2}(?:X[57]R|NPO|Y5V)(\d)/.exec(mpn); if (m) return { size: m[1], volts: CC_V[m[2]] }
  m = /^GRM(\d\d)\w{3}(\d[A-Z])/.exec(mpn); if (m) return { size: GRM_SIZE[m[1]], volts: EIA_V[m[2]] }
  m = /^C(\d{4})X\d[A-Z](\d[A-Z])/.exec(mpn); if (m) return { size: METRIC[m[1]], volts: EIA_V[m[2]] }
  m = /^CS(\d{4})X\d[A-Z]\d{3}[A-Z](\d{3})/.exec(mpn); if (m) return { size: METRIC[m[1]], volts: +m[2].slice(0, 2) * 10 ** (+m[2][2]) }
  m = /^TAJ[A-Z]\d{3}[A-Z](\d{3})/.exec(mpn); if (m) return { volts: +m[1] }
  m = /^RVT\d+UF(\d+)V/.exec(mpn); if (m) return { volts: +m[1] }
  return {}
}
/** Bauform (Zoll) aus dem Footprint-Namen */
const sizeOf = (id: string) => /(?:^|[_:])(0201|0402|0603|0805|1206|1210|1812|2010|2512)(?=_|$)/.exec(id)?.[1]
const voltsIn = (v: string) => { const m = /(\d+(?:[.,]\d+)?)\s*V(?![A-Za-z])/i.exec(v); return m ? +m[1].replace(',', '.') : undefined }
/** Teile ohne Typ im Wert (Farbe, Beschriftung, Frequenz): Woran man am Bauteil erkennt, dass die Nummer gemeint ist */
const KIND: Record<string, RegExp> = {
  C2286: /(?=.*\b(?:rot|red)\b)(?=.*LED_0603)/i, C165948: /USB_C_Receptacle_HRO_TYPE-C-31-M-12/i, C231329: /SW_SPST_B3U-1000P/i, C240840: /FanPinHeader_1x04/i, C585350: /Molex_104031/i,
  C2682775: /(?=.*\b8(?:[.,]0+)?\s*MHz)(?=.*3225-4Pin)/i, C105366: /(?=.*\b10\s*mΩ)(?=.*2512)/i, C424093: /MCP73831-?T?-?2/i, C2653552: /VNH5019A/i
}
/** Sicherung: Nennstrom und Spannung aus der Nummer („0451005.MRL“ = 5 A, „1812L050/30PR“ = 0,5 A bis 30 V) */
function fuseOf(mpn: string): { amps: number; volts?: number; body: RegExp } | undefined {
  let m = /^0451(\d{3})\./.exec(mpn); if (m) return { amps: +m[1], body: /451/ }
  m = /^1812L(\d{3})(?:\/(\d+))?/.exec(mpn); return m ? { amps: +m[1] / 100, volts: m[2] ? +m[2] : undefined, body: /1812/ } : undefined
}
/** Typ aus dem Wert gegen Herstellernummer: ja, nein oder nicht zu entscheiden. Kürzel für Gehäuse und Gurt am Ende dürfen fehlen, eine weitere Ziffer nicht (BZT52C1 ist kein BZT52C10). */
function sameType(value: string, mpn: string): boolean | undefined {
  // Gurt- und Lieferkürzel (Diodes „-7“, Vishay „-GE3“, Lite-On „-TA1-C“, ProTek „-LF-T7“) sind keine Ausführung; „_C15127“ hängt EasyEDA an den Wert
  value = value.replace(/_C\d+$/i, '')
  // Wer die Herstellernummer vollständig samt Gurtkürzel einträgt, nennt dasselbe Teil
  if (bare(value) === bare(mpn.replace(/\(.*$|,.*$/, ''))) return true
  const have = bare(mpn.replace(/\(.*$|,.*$/, '').replace(/(?:-(?:7|13)(?:-F)?|[-_]GE3|-TA1(?:-C)?|-LF(?:-T7)?)$/, '')).replace(/^SN(?=74)/, ''), fits = (w: string) => w === have || w.length >= 4 && have.startsWith(w) && !(/\d$/.test(w) && /^\d/.test(have.slice(w.length)))
  const whole = bare(value).replace(/^SN(?=74)/, ''), [first, ...rest] = value.trim().split(/[\s/,(]+/), word = bare(first).replace(/^SN(?=74)/, '')
  // Fehlt im Wert ein Teil mit Ziffern (G5V-1 ohne Spulenspannung, AMS1117 ohne Ausgangsspannung), ist die Ausführung offen
  const full = (w: string) => !/\d/.test(have.slice(w.length))
  if (fits(whole)) return full(whole) || undefined
  if (fits(word)) return rest.some(x => /\d/.test(x)) || !full(word) ? undefined : true
  return /^(?=.*[A-Z])(?=(?:.*\d){2})[A-Z0-9]{4,}$/.test(word) ? false : undefined
}

export function checkNumber(f: Pick<Footprint, 'ref' | 'value' | 'props'> & { lib?: string }): NumberCheck | undefined {
  const code = lcscOf(f.props); if (!code) return undefined
  const mpn = (PART_META[code]?.mpn ?? FORMER[code])?.toUpperCase(), id = f.props.FootprintId ?? f.lib ?? '', open: NumberCheck = { state: 'unbekannt', code, text: `${f.ref} (${code})` }, good: NumberCheck = { state: 'passt', code, text: '' }
  if (!mpn) return open
  const p = pre(f.ref), r = ohmOfMpn(mpn), rv = /^RVT(\d+)UF/.exec(mpn), c = rv ? +rv[1] * 1e-6 : faradOfMpn(mpn), l = henryOfMpn(mpn), no = (what: string): NumberCheck => ({ state: 'falsch', code, text: `${f.ref} soll ${f.value} sein, ${code} ist ${what} (${mpn})` })
  const size = sizeOf(id), body = (have?: string) => size && have && size !== have ? no(`Bauform ${have} statt ${size}`) : undefined
  if (sameType(f.value, mpn)) return good
  if (KIND[code]) return KIND[code].test(`${f.value} ${id}`) ? good : no('ein anderes Teil')
  if (r !== undefined && c === undefined) {
    if (p === 'C' || OTHER.test(p)) return no('ein Widerstand')
    const want = partOhm(f.value), have = /^(?:RC)?(\d{4})/.exec(mpn)?.[1]
    return want === undefined ? open : !near(want, r) ? no('ein anderer Wert') : body(have) ?? (size ? good : open)
  }
  if (c !== undefined) {
    if (p === 'R' || OTHER.test(p)) return no('ein Kondensator')
    const want = parseFarad(f.value), k = capOf(mpn), v = voltsIn(f.value)
    return want === undefined ? open : !near(want, c) ? no('ein anderer Wert') : v && k.volts && k.volts < v - 1e-6 ? no(`nur für ${String(k.volts).replace('.', ',')} V`) : body(k.size) ?? (v && !k.volts || k.size && !size ? open : good)
  }
  if (l !== undefined) {
    if (p !== 'L') return no('eine Drossel')
    const want = parseHenry(f.value), row = /^[A-Z]+\d{3,4}/.exec(mpn)?.[0]
    return want === undefined ? open : !near(want, l) ? no('ein anderer Wert') : row && bare(id).includes(row) ? good : open
  }
  const fu = fuseOf(mpn)
  if (fu) {
    if (!/^F/.test(p)) return no('eine Sicherung')
    const a = /(\d+(?:[.,]\d+)?)\s*A(?![A-Za-z])/i.exec(f.value), v = voltsIn(f.value)
    return !a ? open : !near(+a[1].replace(',', '.'), fu.amps) ? no('für einen anderen Strom') : v && fu.volts && fu.volts < v ? no(`nur für ${fu.volts} V`) : fu.body.test(id) ? good : open
  }
  if (p === 'R' || p === 'C' || p === 'L') return no('ein anderes Teil')
  const type = sameType(f.value, mpn)
  return type === undefined ? open : type ? good : no('ein anderes Teil')
}

/** Meint der neue Wert dasselbe Teil („15k" und „15 kΩ")? Dann bleibt die Bestellnummer gültig. */
export function sameMeaning(ref: string, a: string, b: string): boolean {
  if (bare(a) === bare(b)) return true
  const p = pre(ref), tone = (t: string) => ({ red: 'rot', green: 'grün', blue: 'blau', yellow: 'gelb', white: 'weiß' })[t.trim().toLowerCase()] ?? t.trim().toLowerCase()
  // Taster und Stecker tragen eine Beschriftung statt eines Werts; Farbe auf Englisch ist dieselbe Farbe
  if (/^(?:SW|S|J|X|TP|H)$/.test(p) && !/\d{3}/.test(a + b) || p === 'D' && tone(a) === tone(b)) return true
  const num = p === 'R' ? partOhm : p === 'C' ? parseFarad : p === 'L' ? parseHenry : undefined, x = num?.(a), y = num?.(b)
  if (x === undefined || y === undefined || !near(x, y)) return false
  // Zusätze wie Spannung oder Leistung machen ein anderes Teil daraus
  const extra = (t: string) => [...t.toUpperCase().replace(/,/g, '.').matchAll(/\d+(?:\.\d+)?\s*(?:V|W)(?![A-Z])/g)].map(m => m[0].replace(/\s/g, '')).sort().join()
  return extra(a) === extra(b)
}
