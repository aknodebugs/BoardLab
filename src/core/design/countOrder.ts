// Anzahlen, die hinter dem Hauptwort oder auf mehrere Hauptwörter verteilt stehen, in die Grundform „4 Relais" bringen, bevor gezählt wird:
// „Relais ×3", „Relais 4 Stück", „Relais 1 bis 6", „3 Stück je 2 A", „je 2 Eingänge und Ausgänge", „vier Beete mit je einem Ventil", „2-Kanal-Schalter".
import { orderPieces, powerLeds, railOutputs, unitDigits } from './numberWords'
import { KIND, N, NO_UNIT, num, spread, type Idle, type Loose, type Mark } from './spread'

/** Eigenschaftswort oder Umstandswort vor dem Hauptwort: „galvanisch", „getrennten", „digitale", „potentialfreien" */
const ADJ = '(?!(?:minuten?|sekunden?|monate?n?|kontakte?n?|geräte?n?|(?:zw|dr)ei|acht)(?![a-zäöüß]))[a-zäöüß-]{2,}(?:isch|ig|lich|bar|frei|los|ell|iv|al|t|end)(?:e[nrsm]?)?'
const VIA = '(?:(?:über|per|mit|durch|via)\\s+[a-zäöüß-]{3,}\\s+)?', VOLT = '(?:\\d+(?:[.,]\\d+)?\\s*-?\\s*v(?:olt)?[\\s-]+)?'
/** „erst mal nur 2 Relais, später sollen es 8 werden": Gebaut wird der erste Schritt. Der spätere fällt weg (gleich lang, damit Stellen im Satz passen) */
const LATER = new RegExp(`(?<![a-zäöüß])(?:und\\s+)?(?:später|irgendwann|zukünftig|künftig|in\\s+zukunft)\\s+(?:(?:dann|mal|vielleicht|evtl\\.?|eventuell|sollen?|werden|wird|es|auf|noch|bis|zu|mal)\\s+)*${N}${NO_UNIT}(?:\\s+(?:${KIND}|stück|werden|sein|haben))*`, 'gi')
export const laterPart = (text: string): string[] => [...text.matchAll(LATER)].map(m => m[0])
export const dropLater = (text: string): string => text.replace(LATER, m => ' '.repeat(m.length)).replace(/(?<![a-zäöüß])erst\s?mal(?:\s+nur)?(?![a-zäöüß])/gi, m => laterPart(text).length ? ' '.repeat(m.length) : m)
/** Streifen, die nur als Baustein mit Stückzahl dastehen: „4x WS2812B mit je 50 LEDs", „WS2812B-Streifen, 3 Stück" */
const CHIP = '(?:ws28\\d\\d\\w?|sk68\\d\\d\\w?|neopixel\\w*)', PIXEL = new RegExp(`${CHIP}|adressierbar`, 'i')
function stripPieces(text: string): string {
  if (!PIXEL.test(text)) return text
  const re = (s: string) => new RegExp(s, 'gi'), EACH = '(?:je(?:weils)?|jede[rsnm]?|à|a|mit)'
  return text
    // „2 Regale, jedes Regal 1,5 m WS2812B": je Regal ein Streifen
    .replace(re(`(?<![\\wäöüß.,])${N}\\s+([a-zäöüß]{3})[a-zäöüß]*\\s*,?\\s+(?:(?:mit|und|für|an|in)\\s+)?(?:je|jede[rsnm]?|pro)\\s+(?!streifen|strip|ausg|kan)\\2[a-zäöüß]*\\s+(?:(?:mit|hat|bekommt)\\s+)?(?=\\d+(?:[.,]\\d+)?\\s*(?:m|meter|leds?)(?![a-zäöüß]))`), (_m, n: string) => `${num(n)} Streifen, je `)
    // „4 Bahnen zu je 30 LEDs", „3 x 100 LEDs"
    .replace(re(`(?<![\\wäöüß.,])${N}\\s+(?!(?:streifen|strips?|meter|ausg|kan[aä]l|stück|status|leds?|v|m|a)(?![a-zäöüß]))[a-zäöüß-]{4,}\\s+(?:(?:zu|mit|von)\\s+)?(?=(?:je|jeweils|à)\\s+\\d+\\s*(?:leds?|pixel)(?![a-zäöüß]))`), (m, n: string) => /streifen|strip|ausg|kan[aä]l|str[aä]ng|kette|ring|matri|panel|anschl|segment|zweig/i.test(m) || num(n) < 2 ? m : `${num(n)} Streifen `)
    .replace(/(?<![\wäöüß.,])(\d)\s*[x×]\s*(?=\d{2,4}\s*(?:leds?|pixel)(?![a-zäöüß]))/gi, (m, n: string) => /matri|panel/i.test(text) ? m : `${n} Streifen je `)
    // „4 x 1 m WS2812B"
    .replace(re(`(?<![\\wäöüß.,])${N}\\s*(?:[x×]|mal|stück)\\s*(\\d+(?:[.,]\\d+)?\\s*m(?:eter)?)(?=\\s+[^.;,]{0,20}(?:${CHIP}|streifen|strip))`), (_m, n: string, l: string) => `${num(n)} Streifen je ${l}`)
    .replace(re(`((?:${CHIP}[\\s-]+)?(?:led-?\\s?)?(?:streifen|strips?))\\s*[,:(]?\\s*${N}\\s*(?:stück|stueck|stk\\.?|mal|x)(?![a-zäöüß])\\)?`), (_m, k: string, n: string) => `${num(n)} ${k}`)
    .replace(re(`(?<![\\wäöüß.,])${N}\\s*(?:[x×]|mal)\\s*(?=${CHIP}(?![\\s-]*(?:streifen|strip|led|ring|matri|panel))\\s*,?\\s*${EACH}\\s)`), (_m, n: string) => `${num(n)} Streifen `)
    // „Neopixel an ESP32, 2 Stück, jeweils 72 LEDs": Stück ohne eigenes Hauptwort, dahinter die LEDs je Stück
    .replace(re(`(?<![\\wäöüß.,])${N}\\s*(?:stück|stueck|stk\\.?)(?=\\s*,?\\s*${EACH}\\s[^.;]{0,20}?\\d+\\s*(?:leds?|pixel|m(?![a-zäöüß])|meter))`), (_m, n: string) => `${num(n)} Streifen`)
}

export const countOrder = (text: string): string => readOrder(text).text
/** Wie countOrder, dazu was aus jedem „je", „pro" und „jeder" wurde */
export function readOrder(text: string): { text: string; marks: Mark[]; loose: Loose[]; idle: Idle[] } {
  const re = (s: string) => new RegExp(s, 'gi')
  const spreadOut = spread(stripPieces(orderPieces(railOutputs(powerLeds(unitDigits(dropLater(text))))))
    // „2x4 digitale Eingänge": ausrechnen, bevor die Zahl an ihr Hauptwort rückt
    .replace(re(`(?<![\\wäöüß.,])(\\d)\\s*[x×]\\s*(\\d)(?=\\s+(?:${VIA}${ADJ},?\\s+){1,4}${VOLT}${KIND})`), (_m, a: string, b: string) => String(Number(a) * Number(b)))
    // „Relais K1 bis K6", „Ventile V1-V4"
    .replace(re(`${KIND}\\s+([a-z]{1,2})1\\s*(?:bis|-|–|to)\\s*\\2?(\\d{1,2})${NO_UNIT}`), '$3 $1')
    // „Pumpe 1, Pumpe 2 und Pumpe 3"
    .replace(/(?<![\wäöüß-])([a-zäöüß]{4,})\s+1((?:\s*(?:,|und)\s*\1\s+\d)+)(?![\wäöüß.]|,\d)/gi, (m, w: string, l: string) => { const n = [...l.matchAll(/\d/g)].map(x => Number(x[0])); return n.every((x, i) => x === i + 2) ? `${n.length + 1} ${w}` : m })
    // „Eingänge 4, Ausgänge 6", „Ventile (4)", aber nicht „Pumpe 2,5 kV"
    .replace(re(`${KIND}\\s*(?:\\(\\s*(\\d{1,4})\\s*\\)|\\s(\\d{1,4})(?=\\s*(?:,(?!\\d)|;|\\.?$|und\\s)))`), (m, k: string, a: string | undefined, b: string | undefined, at: number, all: string) => Number(a ?? b) < 2 || /(?:\d|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn)\s*(?:x\s*)?(?:[\wäöüß-]+\s+)?$/i.test(all.slice(Math.max(0, at - 24), at)) || new RegExp(`(?<![a-zäöüß])${k}\\s+\\d`, 'gi').exec(all.slice(at + m.length)) ? m : `${a ?? b} ${k}`)
    // „zwei Doppelrelais", „2-mal 4 Relais", „zwei 4fach-Relais"
    .replace(/(?<![\wäöüß.,])(\d{1,2}|ein(?:e[nmr]?)?|zwei|drei|vier|fünf|sechs|acht)\s+doppel-?(?=(?:relais|taster)(?![a-zäöüß]))/gi, (_m, n: string) => `${2 * num(n)} `)
    .replace(re(`(?<![\\wäöüß.,])${N}\\s*-?\\s*mal\\s+${N}\\s+(?=${KIND})`), (_m, a: string, b: string) => `${num(a) * num(b)} `)
    .replace(re(`(?<![\\wäöüß.,])${N}\\s+(\\d)\\s?-?fach[-\\s]+(?=${KIND})`), (_m, a: string, b: string) => `${num(a) * num(b)} `)
    // „zwei Dutzend Taster? nein, 6 Taster reichen": Es gilt die Berichtigung
    .replace(re(`(?<![\\wäöüß.,])(?:${N}\\s+)?(?:dutzend\\s+)?${KIND}\\s*\\?\\s*(?:nein|nee|ne|quatsch|doch)\\s*,?\\s*`), '')
    // „ein halbes Dutzend", „ein Dutzend", „einem Paar Relais" (groß geschrieben sind es zwei), „ein paar Taster (4)"
    .replace(/(?<![\wäöüß])(?:ein(?:em|es)?\s+)?halbe[sn]?\s+dutzend(?![a-zäöüß])/gi, '6').replace(/(?<![\wäöüß])(zwei|drei|2|3)\s+dutzend(?![a-zäöüß])/gi, (_m, n: string) => String(12 * num(n))).replace(/(?<![\wäöüß])ein(?:em|es)?\s+dutzend(?![a-zäöüß])/gi, '12')
    .replace(/(?<![\wäöüß])[Ee]in(?:em|es)?\s+Paar(?=\s+[A-ZÄÖÜ])/g, '2')
    .replace(re(`(?<![\\wäöüß])(?:ein\\s+)?(?:paar|einige|mehrere)\\s+${KIND}\\s*\\(\\s*(?:ca\\.?\\s*)?${N}\\s*(?:stück|stk\\.?)?\\s*\\)`), (_m, k: string, n: string) => `${num(n)} ${k}`)
    // „8fach Eingang", „6 mal Eingang"
    .replace(re(`(?<![\\wäöüß.,])${N}\\s?-?(?:fach|mal)[-\\s]+${KIND}`), (_m, n: string, k: string) => `${num(n)} ${k}`)
    // „6 Taster-Eingänge": Der Taster hängt außen, gezählt wird der Eingang
    .replace(/(?<![\wäöüß-])(?:taster|schalter|kontakt)[- ]?(?=eing[aä]ng)/gi, '')
    // „ne Pumpe und n Lüfter"
    .replace(/(?<![\wäöüß.\-])['’]?(nen|nem|ner|ne|n)(?=\s+[A-Za-zÄÖÜäöüß]{3,})(?!\s+(?:[Kk]anal|channel|FET|MOSFET|fet|mosfet)(?![a-zäöüß]))/g, 'ei$1')
    // „8 galvanisch getrennte 24-V-Eingänge", „5 über Optokoppler getrennte Eingänge": Die Zahl rückt an ihr Hauptwort, kein Wort geht verloren
    .replace(re(`(?<![\\wäöüß.,])${N}${NO_UNIT}\\s+((?:${VIA}${ADJ},?\\s+){1,4}?)(${VOLT})${KIND}`), (m, n: string, adj: string, v: string, k: string) => adj.trim().split(/\s+/).length < 2 ? m : `${adj}${n} ${v}${k}`)
    // „Jeder der ..." und „je" werden erst verteilt, wenn die Zahl bei ihrem Hauptwort steht
    .replace(re(`(?<![\\wäöüß])${N}\\s*-?\\s*kanal[-\\s]+(?=(?:relais|dimmer))`), (_m, n: string) => `${num(n)} Kanäle `))
  let t = spreadOut.text
  t = t
    // „2x2 Relais", „fünf (5) Relais"
    .replace(re(`(?<![\\wäöüß.,])(\\d)\\s*[x×]\\s*(\\d)\\s+${KIND}`), (_m, a: string, b: string, k: string) => `${Number(a) * Number(b)} ${k}`)
    .replace(re(`(?<![\\wäöüß])${N}\\s*\\(\\s*(\\d{1,2})\\s*\\)`), (m, a: string, b: string) => num(a) === Number(b) ? b : m)
    // „Ausgänge: 6", „Ausgänge 4x 24 V", „Eingänge für 5 Lichtschranken"
    .replace(re(`${KIND}\\s*:\\s*(\\d{1,4})${NO_UNIT}(?!\\s*x?\\s*[a-zäöüß])`), '$2 $1')
    .replace(re(`${KIND}\\s*:?\\s+(\\d{1,2})\\s*x(?=\\s*(?:\\d+(?:[.,]\\d+)?\\s*-?\\s*v|,|$))`), '$2 $1')
    .replace(re(`(?<![\\wäöüß]|(?:\\d|zwei|drei|vier|fünf|sechs|acht)\\s)((?:eing[aä]nge|ausg[aä]nge))\\s+für\\s+${N}${NO_UNIT}\\s+(?=[a-zäöüß])`), '$2 $1 für ')
    // „zwei Relais für Licht, eins für den Lüfter"
    .replace(re(`(${N}\\s+${KIND}[^.;]{0,30}?),?\\s+(?:und\\s+)?(?:eins|eine[rsn]?)\\s+für`), '$1 und 1 $3 für')
    .replace(re(`${KIND}\\s*(?:\\(\\s*)?[×x*]\\s*(\\d{1,4})${NO_UNIT}(?:\\s*\\))?`), '$2 $1')
    .replace(re(`${KIND}\\s*[:(,]?\\s*${N}\\s*(?:stück|stueck|stk\\.?|mal)(?![a-zäöüß])\\)?`), (m, k: string, n: string, at: number, all: string) => /(?:\d|zwei|drei|vier|fünf|sechs|acht)\s*x?\s*$/i.test(all.slice(0, at)) ? m : `${num(n)} ${k}`)
    .replace(re(`${KIND}\\s+1\\s*(?:bis|-|–|to)\\s*(\\d{1,4})${NO_UNIT}`), '$2 $1')
    .replace(re(`(?<![\\wäöüß])(?:je|jeweils)\\s+${N}\\s+(?!leds?)${KIND}\\s+und\\s+${KIND}`), '$1 $2 und $1 $3')
    .replace(re(`(?<![\\wäöüß])${N}[- ]?(?:kanal|fach|x)[- ](?=(?:schalter|modul|karte|platine|board|steuerung|treiber|last|leistung|dimmer)[a-zäöüß]*)`), '$1 Kanäle ')
  t = t.replace(/(?<![\wäöüß.,])([2-9]|\d\d)\s+(ein|aus)gang(?![a-zäöüß])/gi, '$1 $2gänge')
  // „Lampen am Plus schalten, 3 Stück je 2 A": die Stückzahl gehört zum einzigen Verbraucher davor, der noch keine Zahl hat
  const piece = new RegExp(`(?<![\\wäöüß])${N}\\s*(?:stück|stueck|stk\\.?)\\s*(?=,|\\(|je(?![a-zäöüß])|pro|à|mit|bei|$)`, 'i').exec(t)
  if (piece) {
    const kinds = [...t.slice(0, piece.index).matchAll(re(KIND))].filter(m => !/(?:\d|zwei|drei|vier|fünf|sechs|acht)\s*x?\s*$/i.test(t.slice(0, m.index)))
    if (kinds.length === 1) t = t.slice(0, piece.index) + `${num(piece[1])} ${kinds[0][1]} ` + t.slice(piece.index + piece[0].length)
  }
  // „2 Kanäle, Status-LED pro Kanal": je Kanal eine
  const ch = new RegExp(`(?<![\\wäöüß])${N}[ -]*(?:kan[aä]l|ausg[aä]ng|relais)`, 'i').exec(t)
  if (ch) t = t.replace(/(status-?\s?leds?|kontroll-?leds?|leds?|taster)\s+(?:pro|je)\s+(?:kanal|ausgang|relais)(?![a-zäöüß])/i, (_m, k: string) => `${num(ch[1])} ${k}`)
  return { text: t, marks: spreadOut.marks, loose: spreadOut.loose, idle: spreadOut.idle }
}
