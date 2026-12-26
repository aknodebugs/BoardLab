// LED-Streifen nach Metern: „10 m mit 60 LEDs pro Meter" sind 600 LEDs. Nur die Dichte zu lesen hieße, ein Zehntel des Stroms zu planen.
const NUM: Record<string, number> = { ein: 1, eine: 1, einen: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, acht: 8, zehn: 10 }
const num = (s: string) => NUM[s] ?? Number(s.replace(',', '.'))
const N = '(\\d{1,3}(?:[.,]\\d+)?|ein(?:e|en)?|zwei|drei|vier|fünf|sechs|acht|zehn)', M = '(?:m|meter[ns]?|lfm|laufmeter)(?![a-zäöüß²³])'
const PER = new RegExp(`(\\d{1,3})\\s*(?:x\\s*)?(?:rgbw?[- ]?)?(?:leds?|pixel|stück)?\\s*(?:/\\s*|(?:pro|je|per)\\s+(?:laufende[nmr]?\\s+)?)${M}`)
/** übliche Dichten: Nur so eine Zahl hinter der Länge gilt ohne „pro Meter" als Dichte („5m mit 30") */
const DENSITY = new Set([30, 48, 60, 72, 74, 96, 100, 120, 144])
export interface Strip { per: number; /** Meter je Streifen, fehlt = nicht genannt */ len?: number; strips: number; total?: number; /** Dichte nur vermutet */ guessed?: boolean }
export function stripIn(text: string): Strip | undefined {
  const t = text.toLowerCase(), p = PER.exec(t), rest = p ? t.slice(0, p.index) + ' '.repeat(p[0].length) + t.slice(p.index + p[0].length) : t
  const l = new RegExp(`(?<![\\wäöüß.,/])${N}\\s*-?\\s*${M}`).exec(rest)
  let per = p ? Number(p[1]) : 0, guessed = false
  if (!per && l) { const d = /^\s*(?:lang\w*\s*)?(?:mit|à|a|x|mal|,)\s*(\d{2,3})(?!\d|[.,]\d|\s*-?\s*(?:v|a|ma|w|mm|cm|leds?|pixel|stück)(?![a-zäöüß]))/.exec(rest.slice(l.index + l[0].length)); if (d && DENSITY.has(Number(d[1]))) { per = Number(d[1]); guessed = true } }
  if (!per) return undefined
  const s = new RegExp(`(?<![\\wäöüß.,])(\\d|zwei|drei|vier|fünf|sechs|acht)\\s+(?:[\\w-]*(?:streifen|strips?|bänder))[^.;]{0,20}\\b(?:je|à|jeweils)\\b`).exec(t), strips = s ? num(s[1]) : 1, len = l ? num(l[1]) : undefined
  return { per, strips, ...(len ? { len, total: Math.round(per * len * strips) } : {}), ...(guessed ? { guessed } : {}) }
}
