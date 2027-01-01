// Was der Name eines Bauteils schon verrät, damit niemand danach gefragt wird: Übertrager und Messwandler (keine Transistoren, auch wenn sie T heißen),
// Heißleiter, Spulen für Hochfrequenz und isolierte Spannungswandler.
import type { Footprint } from '../model'
import { partValue } from '../circuit/values'
import { mpnOf } from '../export/jlc'

type Named = Pick<Footprint, 'ref' | 'value' | 'props' | 'lib' | 'descr'>
// Der Footprint steht zuletzt: Er trägt oft den Namen eines anderen Typs derselben Bauform. Die Katalogart (descr) fehlt mit Absicht, sie nennt ganze Gruppen
const text = (f: Named) => `${f.value} ${mpnOf(f.props ?? {})} ${f.props?.Description ?? ''} ${f.lib}`

/** Kleiner Messwandler einer bekannten Reihe: überträgt einige Milliampere, keine Leistung. ZMPT101B: 2 mA zu 2 mA an 100 Ω (Hersteller, nachgelesen 2026-12-31).
 *  Wörter wie „Voltage Transformer“ reichen nicht, so heißt auch ein Netztrafo */
export const isSenseTrafo = (f: Named): boolean => /(?<![A-Z])ZM(PT|CT)\d/i.test(text(f))
/** Scheinleistung eines Netztrafos (VA) aus Wert oder Beschreibung */
export const trafoVA = (f: Named): number | undefined => { const m = /(?<![\d.,])(\d+(?:[.,]\d+)?)\s*VA(?![A-Z])/i.exec(`${f.value} ${f.props?.Description ?? ''}`); return m && +m[1].replace(',', '.') > 0 ? +m[1].replace(',', '.') : undefined }
/** Übertrager, auch mit der Kennung T, die sonst einen Transistor meint */
export const isTrafo = (f: Named): boolean => isSenseTrafo(f) || /übertrager|uebertrager|trafo|transformer|stromwandler|messwandler|(?<![A-Z])XFMR/i.test(`${f.value} ${f.lib} ${f.props?.Description ?? ''}`)

/** Heißleiter: Widerstand bei 25 °C (Ω) aus Wert oder Bestellnummer („NCP18XH103…“, „…/10KF3950“) */
export function ntcOhm(f: Named): number | undefined {
  const t = text(f).toUpperCase(); if (!/NTC|THERMIST|HEI(ß|SS)LEITER|(?<![A-Z])NCP(03|15|18|21)[A-Z]{2}\d{3}|(?<![A-Z])MF5[258]|(?<![A-Z])B57\d/.test(t)) return undefined
  const code = /NCP(?:03|15|18|21)[A-Z]{2}(\d\d)(\d)/.exec(t); if (code) return +code[1] * 10 ** +code[2]
  const k = /(?<![\dA-Z.])(\d+(?:[.,]\d+)?)\s*K(?!V|HZ|G)/.exec(t.replace(/.*\//, '')) ?? /(?<![\dA-Z.])(\d+(?:[.,]\d+)?)\s*K(?!V|HZ|G)/.exec(t); return k ? 1000 * +k[1].replace(',', '.') : partValue(f, 'Ω').value?.v
}

/** Induktivität einer Hochfrequenzspule (H): aus dem Wert, sonst aus der Bestellnummer („LQW15AN4N7“, „LQG15HS27N“); undefined = über 220 nH oder nicht lesbar */
export function rfHenry(f: Named): number | undefined {
  const m = /LQ[WGP]\d{2}[A-Z]{2}(\d+)N(\d)?/i.exec(text(f)), v = m ? +`${m[1]}.${m[2] ?? 0}` * 1e-9 : partValue(f, 'H').value?.v; return v !== undefined && v > 0 && v <= 220e-9 ? v : undefined
}

/** Isolierter Festspannungswandler: Reihe, Eingang, Ausgang, Bauform, Leistung („F0505S-1WR3“, „B1212LS-1W“, „IB0505LS-1W“, „B0505XT-1WR3“) */
export function isoModule(f: Named): { vIn: number; vOut: number; watts: number; /** zwei Ausgänge, plus und minus (Reihen A, E, G) */ dual?: true } | undefined {
  const m = /(?<![A-Z\d])[A-H]?([ABEFGH])(03|05|09|12|15|24)(03|05|09|12|15|24)(?:S|D|LS|LD|XT|XES|T|M)?-(\d(?:\.\d)?)W/i.exec(text(f)) ?? /(?<![A-Z\d])I([ABEFGH])(03|05|09|12|15|24)(03|05|09|12|15|24)(?:S|D|LS|LD|XT)?-(\d(?:\.\d)?)W/i.exec(text(f)); if (!m) return undefined
  const v = (s: string) => s === '03' ? 3.3 : +s; return { vIn: v(m[2]), vOut: v(m[3]), watts: +m[4], ...(/[AEG]/i.test(m[1]) ? { dual: true as const } : {}) }
}
