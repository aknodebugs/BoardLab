// Zahlen in Worten und zwei Lesarten, die der Parser und die Nachzählung gleich sehen müssen: „drei Ampere" sind 3 Ampere, eine LED mit
// 0,5 A ist eine geschaltete Lampe und keine Anzeige, „ich brauche 20 Stück" ist die Auflage.
import { N, num } from './spread'

/** Ausgeschriebene Zahlen vor einer Einheit („zwölf Volt", „anderthalb Ampere"). */
const UNIT_WORDS: Record<string, string> = { ein: '1', zwei: '2', zwo: '2', drei: '3', vier: '4', fünf: '5', sechs: '6', sieben: '7', acht: '8', neun: '9', zehn: '10', elf: '11', zwölf: '12', dreizehn: '13', vierzehn: '14', fünfzehn: '15', sechzehn: '16', siebzehn: '17', achtzehn: '18', neunzehn: '19', zwanzig: '20', vierundzwanzig: '24', fünfundzwanzig: '25', dreißig: '30', sechsunddreißig: '36', vierzig: '40', achtundvierzig: '48', fünfzig: '50', sechzig: '60', anderthalb: '1,5', eineinhalb: '1,5', zweieinhalb: '2,5', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12', fifteen: '15', twenty: '20', thirty: '30', fifty: '50', 'twenty-four': '24', 'forty-eight': '48' }
const UNIT_WORD_RE = new RegExp(`(?<![\\wäöüß-])(${Object.keys(UNIT_WORDS).sort((a, b) => b.length - a.length).join('|')})[ -](volts?|amperes?|amps?|milliamperes?|watts?)(?![a-zäöüß])`, 'gi')
export const unitDigits = (s: string): string => s
  // „LEDs+eine Lampe“: Ohne Leerzeichen hielte die Zählung es für ein Wort; „VIN+5V“ bleibt eine Spannung
  .replace(/(?<=[a-zäöüß])([+&])(?=[a-zäöüß]|\d+(?![\d.,]*\s*v))/gi, ' $1 ')
  .replace(/(?<![\wäöüß])(?:ein(?:em|en|es)?\s+)?halbe[sn]?\s+(ampere|volt)(?![a-zäöüß])/gi, '0,5 $1')
  .replace(UNIT_WORD_RE, (_, w: string, u: string) => `${UNIT_WORDS[w.toLowerCase()]} ${u}`)
  .replace(/(?<=\d\s*-?\s*)(volt|(?:milli)?ampere|watt)s(?![a-zäöüß])/gi, '$1')

/** Eine Anzeige-LED am Controllerpin führt einige mA; ab hier (A bzw. W, Richtwert) braucht eine LED einen Schalter */
const LAMP_A = 0.1, LAMP_W = 0.5
const AMOUNT = '(\\d+(?:[.,]\\d+)?)\\s*-?\\s*(m?)(a|ampere|amps?|milliampere|w|watt)'
const lamp = (n: string, milli: string, unit: string): boolean => { const v = parseFloat(n.replace(',', '.')) / (milli || /^milli/i.test(unit) ? 1000 : 1); return v >= (/^w/i.test(unit) ? LAMP_W : LAMP_A) }
const lampWord = (led: string) => /leds$/i.test(led) ? 'LED-Lampen' : 'LED-Lampe'
const LED = '(?:(?:power|hochleistungs|high-?power|leistungs)[- ]?)?leds?(?![\\wäöüß])(?![- ]?(?:streifen|strips?|stripes?|bänder|band|leisten?|lampen?|leuchten?|strahler|spots?|birnen?|kette|matri|panel|ring|kan[aä]l|dimmer|treiber|pro|je|\\/))'
const PIXEL = /ws28\d\d|sk68\d\d|neopixel|adressier/i, CLAUSE = /[.;](?!\d)|,(?!\d)|\n|\s(?:und|sowie|oder|dazu|plus|neben|zusätzlich|außerdem)\s|\s*[+&](?!\s?\d+(?:[.,]\d+)?\s*-?\s*v)\s*/gi
/** Gehört die LED an dieser Stelle zu adressierbaren LEDs? Im selben Teilsatz immer; „60 LEDs" in einem anderen kann denselben Streifen meinen */
function pixelLed(s: string, at: number, led: string): boolean {
  if (!PIXEL.test(s)) return false
  let from = 0, to = s.length
  for (const m of s.matchAll(CLAUSE)) { if (m.index < at) from = m.index + 1; else { to = m.index; break } }
  return PIXEL.test(s.slice(from, to)) || /^leds$/i.test(led)
}
// Neben adressierbaren LEDs steht „Lampe" statt „LED-Lampe": „LED-Lampe mit …" gilt dort als Name des Geräts (requirements.ts)
/** „LED mit 0,5 A", „0,5 A LED", „Power-LED 3 W": als LED-Lampe schreiben, dann zählt sie als geschalteter Ausgang */
export function powerLeds(s: string): string {
  return s
    .replace(new RegExp(`(?<![\\wäöüß.,-])${AMOUNT}([\\s-]+)(${LED})`, 'gi'), (m, n: string, k: string, u: string, gap: string, led: string, at: number) => lamp(n, k, u) && !pixelLed(s, at, led) && !/(?:netzteil|versorgung|sicherung)[^.;]{0,16}$/i.test(s.slice(0, at)) ? m.slice(0, m.length - led.length - gap.length) + gap + lampWord(led) : m)
    .replace(new RegExp(`(?<![\\wäöüß-])(${LED})(\\s+(?:(?:mit|zu|à|von|zieht|ziehen|braucht|brauchen)\\s+)?(?:(?:je(?:weils)?|ca\\.?|etwa|rund|bis(?:\\s+zu)?|max\\.?)\\s+)*)${AMOUNT}(?![a-zäöüß])(?!\\s*-?\\s*(?:netzteil|versorgung|sicherung))`, 'gi'), (m, led: string, mid: string, n: string, k: string, u: string, at: number, all: string) => lamp(n, k, u) && !pixelLed(all, at, led) ? (PIXEL.test(all) ? lampWord(led).slice(4) : lampWord(led)) + m.slice(led.length) : m)
}

/** „12 V auf 5 V 3 A und 3,3 V 1 A, zwei Ausgänge": Die Ausgänge sind die beiden Spannungen, keine geschalteten Lasten */
export function railOutputs(s: string): string {
  const m = /\d\s*-?\s*v(?:olt)?\s+(?:auf|zu|nach)\s+(?=\d)(?:[^.;]|[.](?=\d))*/i.exec(s), n = m ? [...m[0].matchAll(/\d\s*-?\s*v(?:olt)?(?![a-zäöüß])/gi)].length - 1 : 0
  if (n < 2 || /schalt|last|relais|pumpe|ventil|lampe|motor|lüfter/i.test(s)) return s
  return s.replace(new RegExp(`(?<![\\wäöüß.,])${N}\\s+(?:getrennte\\w*\\s+)?(?:ausgänge\\w*|outputs)(?![a-zäöüß])`, 'gi'), (x, k: string) => num(k) === n ? ' ' : x)
}

const ORDER = new RegExp(`((?:ich|wir)\\s+(?:brauch|bräucht|benötig|möcht|will|woll|hätt|nehm|bestell)[a-zäöü]*\\s+(?:(?:davon|gern\\w*|gleich|insgesamt|dann|erst\\s?mal|bitte)\\s+)*|(?:davon|insgesamt)\\s+)${N}\\s*(?:stück|stk\\.?)(?=\\s*(?:[.,;!?]|$|davon|insgesamt|bestell|fertig|gebaut))`, 'gi')
/** „ich brauche 20 Stück": die Auflage, nicht die Zahl des Bauteils davor */
export const orderPieces = (s: string): string => s.replace(ORDER, (_m, pre: string, n: string) => `${pre}${num(n)} Platinen`)
/** Eine kleine Zahl hinter einem Bauteil ohne eigene Zahl kann beides meinen („Relais für 24 V, ich brauche 4 Stück") */
export const orderedPieces = (s: string): { quote: string; at: number; n: number } | undefined => { const m = new RegExp(ORDER.source, 'i').exec(s); return m ? { quote: m[0].trim(), at: m.index, n: num(m[2]) } : undefined }
