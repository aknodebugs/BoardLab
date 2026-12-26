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
/** So viele Datenausgänge für LED-Streifen setzt der Entwurf höchstens */
export const STRIP_MAX = 4
/** Zahl der LEDs für die Stromrechnung; ohne Angabe 30 je Streifen (geschätzt, steht so bei den Annahmen) */
export const ledsFor = (c: { pixel?: number; strip?: number }): number => c.pixel ?? 30 * (c.strip ?? 1)
const COUNT: Record<string, number> = { zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, zwölf: 12 }
const HOW_MANY = `(?<![\\wäöüß.,-])(\\d{1,2}|${Object.keys(COUNT).join('|')})\\s*(?:x\\s*|×\\s*|stück\\s+)?`
const CHIP = '(?:ws28\\d\\d\\w?|sk68\\d\\d\\w?|neopixel\\w*)', KIND_WORDS = `(?:(?:${CHIP}|adressierbare\\w*|digitale\\w*|rgbw?|leds?|5\\s*-?\\s*v|getrennte\\w*|einzelne\\w*|unabhängige\\w*|separate\\w*|eigene\\w*|lange\\w*)[\\s-]+)*`
const STRIPS = new RegExp(`${HOW_MANY}${KIND_WORDS}(?:[\\wäöüß]+-)*(?:streifen|strips?|stripes?|bändern?|led-?stränge\\w*|ringen?|(?:lichter)?ketten|matrizen|panels?)(?![\\wäöüß])`, 'g')
const OUTS = new RegExp(`${HOW_MANY}${KIND_WORDS}((?:daten|led-?|pixel-?|streifen-?|${CHIP}-?)?)(ausg[aä]nge?n?|kan[aä]le?n?|anschl[uü]sse?n?|outputs?|stränge?n?|zweige?n?|segmente?n?|daten(?:leitungen|pins?|kabel))(?![\\wäöüß])`, 'g')
const LEDS = '(\\d{1,4})\\s*(?:x\\s*|stück\\s+)?(?:rgbw?[\\s-]+)?(?:leds?|pixeln?|ws28\\d\\d\\w?|neopixeln?|stück)(?![a-zäöüß])'
const ONE = '(?:streifen|strip|ausgang|datenausgang|kanal|strang|anschluss|zweig|segment|output)'
const EACH = new RegExp(`(?:(?<![\\wäöüß])(?:je(?:weils)?|à|a|pro\\s+${ONE}|je\\s+${ONE})\\s+(?:(?:mit|bis|zu|max\\.?|maximal|höchstens|ca\\.?|etwa|rund)\\s+)*)${LEDS}`), EACH_AFTER = new RegExp(`(?<![\\d.,])${LEDS}\\s+(?:je|pro|per|an\\s+jedem)\\s+${ONE}`)
export interface StripOuts { /** Datenausgänge, mindestens 2 */ n: number; /** LEDs je Ausgang */ per?: number; /** Summe, wenn jeder Streifen seine eigene Zahl hat */ total?: number; /** „3 Streifen mit 60 LEDs": je Streifen nur vermutet */ guessed?: boolean; /** Stellen im Text, die damit verbraucht sind */ at: [number, number][] }
/**
 * Mehrere Streifen bzw. Datenausgänge: „3 WS2812B-Streifen", „für WS2812B, 2 Ausgänge mit je 100 LEDs". Nur aufrufen, wenn der Text adressierbare
 * LEDs meint. Ausgänge mit eigenem Strom, für andere Verbraucher oder ausdrücklich zusätzlich („und 2 Ausgänge") bleiben geschaltete Ausgänge.
 */
export function stripOuts(text: string): StripOuts | undefined {
  const t = text.toLowerCase(), cnt = (s: string) => COUNT[s] ?? Number(s), at: [number, number][] = []
  let strips = 0, outs = 0, guess = 0
  for (const m of t.matchAll(STRIPS)) {
    const end = m.index! + m[0].length, near = t.slice(Math.max(0, m.index! - 12), m.index!) + t.slice(end, end + 18)
    if (/(?:12|24)\s*-?\s*v(?![a-zäöüß])|einfarbig|(?:warm|kalt)wei/.test(near + m[0]) && !new RegExp(CHIP).test(m[0]) || /^\s*-?\s*(?:kan[aä]l|ausg)/.test(t.slice(end))) continue
    strips += cnt(m[1]); at.push([m.index!, end])
    const own = new RegExp(`^[^.;,\\d]{0,24}\\bmit\\s+${LEDS}(?!\\s*(?:/|pro|je|insgesamt|zusammen|gesamt))`).exec(t.slice(end)); if (own && cnt(m[1]) >= 2) guess = Number(own[1])
  }
  for (const m of t.matchAll(OUTS)) {
    const end = m.index! + m[0].length, after = t.slice(end, end + 46), before = t.slice(Math.max(0, m.index! - 16), m.index!)
    const named = !!m[2] || new RegExp(`^\\s*(?:für|mit|an)\\s+(?:(?:die|den|je|adressierbare\\w*|digitale\\w*)\\s+)*(?:${CHIP}|leds?|(?:led-?)?streifen)`).test(after) && !/(?:12|24)\s*-?\s*v/.test(after.slice(0, 24)) || new RegExp(`^[^.;\\d]{0,20}(?:je(?:weils)?|à|a|mit|pro\\s+\\S+)\\s+${LEDS}`).test(after)
    const other = /(?:schalt|last|leistungs|relais|pwm)[\wäöüß-]*\s*$/.test(before) || /^[^.;]{0,20}?(?:12|24)\s*-?\s*v(?![a-zäöüß])/.test(after) || /^\s*(?:für|zum|zur)\s/.test(after) || /(?:und|dazu|plus|sowie|außerdem|zusätzlich|weitere|noch|\+)\s*$/.test(before)
    if (!named && other) continue
    outs += cnt(m[1]); at.push([m.index!, end])
  }
  // „ein Streifen mit 60 LEDs und einer mit 30 LEDs": jeder mit eigener Zahl
  const each = [...t.matchAll(new RegExp(`(?:(?:streifen|strip|ring|kette|stripe|band)(?:\\s+${CHIP})?|(?<![a-zäöüß])(?:eine[rsnm]?|zweite[rsnm]?|andere[rsnm]?))\\s+(?:mit|hat|à|von)\\s+(?:etwa\\s+|ca\\.?\\s+)?${LEDS}`, 'g'))]
  if (strips < 2 && outs < 2 && each.length > 1 || each.length > 1 && each.length === Math.max(strips, outs)) return { n: each.length, total: each.reduce((s, m) => s + Number(m[1]), 0), at: [...at, ...each.map((m): [number, number] => [m.index! + m[0].search(/\d+\s*(?:x|stück|rgb|led|pixel|ws|neo)/), m.index! + m[0].length])] }
  const n = Math.max(strips, outs); if (!(n >= 2 && n <= 99)) return undefined
  const e = EACH.exec(t) ?? EACH_AFTER.exec(t), per = e ? Number(e[1]) : guess
  return { n, at, ...(per > 0 ? { per } : {}), ...(!e && guess > 0 ? { guessed: true } : {}) }
}
/** Text ohne die Zahlen, die Streifen und Datenausgänge zählen (gleich lang) – sonst gälten sie als geschaltete Ausgänge */
export function withoutStripOuts(text: string): string {
  let out = text; for (const [a, b] of stripOuts(text)?.at ?? []) out = out.slice(0, a) + ' '.repeat(b - a) + out.slice(b)
  return out
}
/** Meint der Text adressierbare LEDs? */
export const PIXEL_KEY = 'ws28\\d\\d\\w*|sk68\\d\\d\\w*|neopixel\\w*|adressierbare\\w*[- ](?:rgbw?[- ])?leds?|digitale\\w*\\s+led[- ]?streifen'
