// Zahlen mit Einheit aus dem Wunsch und aus den Namen der Funktionsliste.
export const near = (a: number, b: number, tol = 0.02): boolean => Math.abs(a - b) <= Math.max(0.005, tol * Math.max(a, b))
const WORDS = ['', 'ein', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn']
/** Steht der Wert im Satz? Mit Einheit nur vor dieser Einheit, eine Anzahl nur ohne; „ein" ist meist ein Artikel und belegt nichts */
export const inText = (t: string, v: number, unit = ''): boolean => [...t.matchAll(/(?<!\d|\d[.,])(\d+(?:[.,]\d+)?)\s*-?\s*(m?a|v|volt|ampere|w|watt|mm|cm|m|meter|mah|%)?(?![a-zäöüß])/g)].some(m => {
  const x = Number(m[1].replace(',', '.')) / (m[2] === 'ma' ? 1000 : 1)
  return near(x, v) && (unit ? !!m[2]?.replace(/^m(?=a$)/, '').startsWith(unit) : !m[2])
}) || !unit && v > 1 && (!!WORDS[v] && new RegExp(`(?<![a-zäöü])${WORDS[v]}(?![a-zäöü])`).test(t) || new RegExp(`(?<![\\d.,])${v}\\s*x?\\s*[a-zäöü]{3,}`).test(t))
/** Der einzige Wert mit dieser Einheit im Text; bei einem Bereich („0–10 V") die obere Grenze, bei mehreren verschiedenen keiner */
export function unitValue(s: string, unit: 'v' | 'a'): number | undefined {
  const t = s.toLowerCase(), all = [...t.matchAll(unit === 'v' ? /(?<!\d|\d[.,])(\d+(?:[.,]\d+)?)\s*-?\s*()(?:v|volt)(?![a-zäöüß])/g : /(?<!\d|\d[.,])(\d+(?:[.,]\d+)?)\s*-?\s*(m)?(?:a|ampere)(?![a-zäöüß])/g)].map(m => Number(m[1].replace(',', '.')) / (m[2] ? 1000 : 1))
  return new Set(all).size === 1 && all[0] > 0 ? all[0] : undefined
}
/** Kennwerte eines NTC: Nennwiderstand bei 25 °C und B-Wert */
export function ntcIn(text: string): { ohm?: number; beta?: number } {
  const t = text.toLowerCase(), K = '(?:ntcs?|thermistor\\w*|heißleiter\\w*)'
  if (!new RegExp(`(?<![a-zäöüß])${K}`).test(t)) return {}
  const R = '(?<![\\d.,b=])(\\d+(?:[.,]\\d+)?)\\s*(k|kilo)?\\s*-?\\s*(?:ohm|ω|Ω)?', m = new RegExp(`${K}[^.;,\\d]{0,24}?${R}(?![a-zäöüß\\d%°])`).exec(t) ?? new RegExp(`${R}[\\s-]*${K}`).exec(t)
  const ohm = m && (m[2] || /ohm|ω|Ω/.test(m[0])) ? Number(m[1].replace(',', '.')) * (m[2] ? 1000 : 1) : undefined
  const b = /(?<![a-zäöüß])b(?:eta)?[\s-]*(?:wert|value)?[\s=:]*(\d{4})(?!\d)/.exec(t)
  return { ...(ohm && ohm >= 100 && ohm <= 2e6 ? { ohm } : {}), ...(b ? { beta: Number(b[1]) } : {}) }
}
