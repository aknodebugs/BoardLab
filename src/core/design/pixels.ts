// LED-Streifen nach Metern: „10 m mit 60 LEDs pro Meter" sind 600 LEDs. Nur die Dichte zu lesen hieße, ein Zehntel des Stroms zu planen.
const NUM: Record<string, number> = { ein: 1, eine: 1, einen: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, acht: 8, zehn: 10 }
const num = (s: string) => NUM[s] ?? Number(s.replace(',', '.'))
const N = '(\\d{1,3}(?:[.,]\\d+)?|ein(?:e|en)?|zwei|drei|vier|fünf|sechs|acht|zehn)', M = '(?:m|meter[ns]?|lfm|laufmeter)(?![a-zäöüß²³])'
const PER = new RegExp(`(\\d{1,3})\\s*(?:x\\s*)?(?:rgbw?[- ]?)?(?:leds?|pixel|stück)?\\s*(?:/\\s*|(?:pro|je|per)\\s+(?:laufende[nmr]?\\s+)?)${M}`)
/** übliche Dichten: Nur so eine Zahl hinter der Länge gilt ohne „pro Meter" als Dichte („5m mit 30") */
const DENSITY = new Set([30, 48, 60, 72, 74, 96, 100, 120, 144])
export interface Strip { per: number; /** Meter je Streifen, fehlt = nicht genannt */ len?: number; strips: number; total?: number; /** Dichte nur vermutet */ guessed?: boolean }
const STRIP = /(?<![a-zäöüß])(?:(?:rgbw?|led|licht)[- ]?)*(?:streifen|strips?|bänder|band|stripes?)(?![a-zäöüß])/, ONE_COLOUR = /einfarbig|(?:warm|kalt|neutral)-?\s?wei(?:ß|ss)|\bweiße?r?\b|\bcob\b|\bcct\b|(?:4|vier)[- ]?(?:adrig|polig|dräht)/
/** Streifen mit Dichte je Meter an 5 V und ohne andere Spannung: üblich sind dort adressierbare (WS2812B); einfarbige haben 12 oder 24 V */
export function pixelByVolts(text: string): boolean {
  const t = text.toLowerCase(), v = [...t.matchAll(/(?<!\d|\d[.,])(\d+(?:[.,]\d+)?)\s*-?\s*v(?:olt)?(?![a-zäöüß])/g)].map(m => num(m[1]))
  return STRIP.test(t) && !ONE_COLOUR.test(t) && v.includes(5) && !v.some(x => x > 5.5) && !!stripIn(t)
}
/** Strom eines einfarbigen Streifens (A): rund 0,08 W je LED (Bauform 2835, 60 LEDs/m = 4,8 W/m; Richtwert, das Etikett gilt) */
export const plainStripAmps = (s: Strip, volts: number): number | undefined => s.len ? s.per * s.len * 0.08 / volts : undefined
export function stripIn(text: string): Strip | undefined {
  const t = text.toLowerCase(), p = PER.exec(t), rest = p ? t.slice(0, p.index) + ' '.repeat(p[0].length) + t.slice(p.index + p[0].length) : t
  const l = new RegExp(`(?<![\\wäöüß/]|\\d[.,])${N}\\s*-?\\s*${M}`).exec(rest)
  let per = p ? Number(p[1]) : 0, guessed = false
  if (!per && l) { const d = /^\s*(?:lang\w*\s*)?(?:mit|à|a|x|mal|,)\s*(\d{2,3})(?!\d|[.,]\d|\s*-?\s*(?:v|a|ma|w|mm|cm|leds?|pixel|stück)(?![a-zäöüß]))/.exec(rest.slice(l.index + l[0].length)); if (d && DENSITY.has(Number(d[1]))) { per = Number(d[1]); guessed = true } }
  if (!per) return undefined
  const s = new RegExp(`(?<![\\wäöüß]|\\d[.,])(\\d|zwei|drei|vier|fünf|sechs|acht)\\s+(?:[\\w-]*(?:streifen|strips?|bänder))[^.;]{0,20}\\b(?:je|à|jeweils)\\b`).exec(t), strips = s ? num(s[1]) : 1, len = l ? num(l[1]) : undefined
  return { per, strips, ...(len ? { len, total: Math.round(per * len * strips) } : {}), ...(guessed ? { guessed } : {}) }
}
