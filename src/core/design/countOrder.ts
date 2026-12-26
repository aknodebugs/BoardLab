// Anzahlen, die hinter dem Hauptwort oder auf mehrere Hauptwörter verteilt stehen, in die Grundform „4 Relais" bringen, bevor gezählt wird:
// „Relais ×3", „Relais 4 Stück", „Relais 1 bis 6", „3 Stück je 2 A", „je 2 Eingänge und Ausgänge", „vier Beete mit je einem Ventil", „2-Kanal-Schalter".
const WORD: Record<string, number> = { ein: 1, eine: 1, einem: 1, einen: 1, einer: 1, zwei: 2, zwo: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, zwölf: 12 }
const N = `(\\d{1,2}|${Object.keys(WORD).join('|')})`, num = (s: string) => WORD[s.toLowerCase()] ?? Number(s)
const NO_UNIT = '(?![\\d]|[.,]\\d|\\s*-?\\s*(?:v|volt|m?a|ampere|amp|w|watt|mm|cm|m|[kmg]?hz|%|°c?)(?![a-zäöüß]))'
const KIND = '(?<![\\wäöüß])((?:[a-zäöüß]+-)?(?:[a-zäöüß]*(?:relais|relays?|taster[n]?|eing[aä]nge?n?|ausg[aä]nge?n?|endschaltern?|optokopplern?|ventile?n?|pumpen?|lüftern?|lampen?|leuchten?|strahlern?|kan[aä]len?|motor(?:en)?|heizungen)|leds?|outputs?|inputs?|buttons?))(?![\\wäöüß])'

/** Eigenschaftswort oder Umstandswort vor dem Hauptwort: „galvanisch", „getrennten", „digitale", „potentialfreien" */
const ADJ = '(?!(?:minuten?|sekunden?|monate?n?|kontakte?n?|geräte?n?|(?:zw|dr)ei|acht)(?![a-zäöüß]))[a-zäöüß-]{2,}(?:isch|ig|lich|bar|frei|los|ell|iv|al|t|end)(?:e[nrsm]?)?'
const VIA = '(?:(?:über|per|mit|durch|via)\\s+[a-zäöüß-]{3,}\\s+)?', VOLT = '(?:\\d+(?:[.,]\\d+)?\\s*-?\\s*v(?:olt)?[\\s-]+)?'
const plainKey = (s: string) => s.toLowerCase().replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u')
/** Was nur ein Maß oder eine Zeit nennt, trägt keine Stückzahl weiter („3 Meter mit je 2 Lampen" ist kein Behälter) */
const MEASURE = /^(?:lagen?|volt|v|a|ma|watt|w|minuten?|sekunden?|stunden?|tagen?|tage|grad|platinen?|stück|zellen?)$/i
/** Anzahl eines Dings irgendwo im Satz: „Kanal" findet „4 Kanäle" */
function countOf(t: string, noun: string): number {
  const key = plainKey(noun)
  for (const m of t.matchAll(new RegExp(`(?<![\\wäöüß.,])${N}\\s*-?\\s*(?:[a-zäöüß]+e[nrsm]?\\s+)?([a-zäöüß]{3,})`, 'gi'))) if (num(m[1]) >= 2 && plainKey(m[2]).startsWith(key)) return num(m[1])
  return 0
}
const EACH = `(?:je|jeweils)\\s+`, ITEM = `${N}\\s+${KIND}`
/** Ein Posten, der für jedes Stück gilt: ausdrücklich mit „je" oder mit „ein" angereiht („je ein Ventil und ein Taster") */
const MORE = `(?:\\s*(?:,|und|sowie|plus)\\s+(?:${EACH}${ITEM}|(?:1|ein(?:e[nmr]?)?)\\s+${KIND}))*`
const timesItems = (list: string, n: number): string => list.replace(new RegExp(`(?:${EACH})?${ITEM}`, 'gi'), (_m, c: string, k: string) => `${n * num(c)} ${k}`)
/** „pro Streifen 60 LEDs" zählt pixels.ts; „je Ausgang eine LED" ist eine Anzeige je Ausgang */
const ledRow = (list: string) => /leds?$/i.test(list) && !/(?:^|\s)(?:1|ein\w*)\s+\S*leds?$/i.test(list)
const fits = (list: string, n: number) => [...list.matchAll(new RegExp(ITEM, 'gi'))].every(m => n * num(m[1]) <= 99)

/** Mengen, die für jedes Stück von etwas gelten, ausmultiplizieren: „3 Fenster je 2 Relais und je 2 Taster", „pro Kanal ein Relais, 4 Kanäle", „ein Taster pro Relais" */
function spreadEach(text: string): string {
  // „Jeder der 4 Räume bekommt 2 Relais"
  let t = text.replace(new RegExp(`(?<![\\wäöüß])jede[rsnm]?\\s+(?:de[rs]\\s+)?${N}\\s+([a-zäöüß-]{3,}\\s+(?:bekommt|kriegt|hat|braucht|mit)\\s+)(${ITEM}${MORE})`, 'gi'), (m: string, a: string, w: string, list: string) => num(a) >= 2 && fits(list, num(a)) ? w + timesItems(list, num(a)) : m)
  t = t.replace(new RegExp(`(?<![\\wäöüß,.])${N}\\s+(?:[a-zäöüß]+e[nrsm]?\\s+)?(?!(?:mit|haben|hat|bekommen|und|sollen)\\s)([a-zäöüß-]{3,})\\s*,?\\s+(?:(?:mit|haben|hat|bekommen|und|sollen)\\s+)?(?=${EACH})(${EACH}${ITEM}${MORE})`, 'gi'), (m: string, a: string, w: string, list: string) => {
    const n = num(a)
    if (!(n >= 2) || MEASURE.test(w) || !fits(list, n)) return m
    const same = (re: RegExp) => re.test(w) && re.test(list)
    // „2 Ausgänge mit je 8 LEDs" zählt pixels.ts; „4 Kanäle mit je 2 Relais": Der Behälter ist kein eigener Posten
    if (/leds?$/i.test(list) && /streifen|strip|band|bänder|ausg|kan[aä]l|str[aä]ng/i.test(w)) return m
    const own = new RegExp(`^${KIND}$`, 'i').test(w) && !same(/ausg|relais|kan[aä]l|ventil|pumpe|lüfter|lampe/i) && !/^kan[aä]l/i.test(w)
    return `${own ? `${a} ${w}, ` : ''}${timesItems(list, n)}`
  })
  const spent: string[] = [], PER = '(?:pro|je|per)\\s+([a-zäöüß]{3,})'
  t = t.replace(new RegExp(`(?<![\\wäöüß])${PER}\\s+(${ITEM}${MORE})`, 'gi'), (m: string, w: string, list: string) => { const n = countOf(t, w); if (!n || ledRow(list) || !fits(list, n)) return m; if (!new RegExp(KIND, 'i').test(w)) spent.push(w); return timesItems(list, n) })
  // „vier Heizkreise, je Heizkreis ein Ventil": Der Behälter ist verteilt und zählt nicht noch einmal
  for (const w of spent) t = t.replace(new RegExp(`(?<![\\wäöüß.,])${N}\\s+(?=([a-zäöüß]{3,}))`, 'gi'), (m: string, _n: string, x: string) => plainKey(x).startsWith(plainKey(w)) ? '' : m)
  return t.replace(new RegExp(`(?<![\\wäöüß.,])(${ITEM})\\s+${PER}(?![a-zäöüß])`, 'gi'), (m: string, item: string, _c: string, k: string, w: string) => { const n = countOf(t, w); return n && !ledRow(`${_c} ${k}`) && fits(item, n) ? timesItems(item, n) : m })
}

export function countOrder(text: string): string {
  const re = (s: string) => new RegExp(s, 'gi')
  let t = spreadEach(text
    // „6 Taster-Eingänge": Der Taster hängt außen, gezählt wird der Eingang
    .replace(/(?<![\wäöüß-])(?:taster|schalter|kontakt)[- ]?(?=eing[aä]ng)/gi, '')
    // „ne Pumpe und n Lüfter"
    .replace(/(?<![\wäöüß.\-])['’]?(nen|nem|ner|ne|n)(?=\s+[A-Za-zÄÖÜäöüß]{3,})(?!\s+(?:[Kk]anal|channel|FET|MOSFET|fet|mosfet)(?![a-zäöüß]))/g, 'ei$1')
    // „8 galvanisch getrennte 24-V-Eingänge", „5 über Optokoppler getrennte Eingänge": Die Zahl rückt an ihr Hauptwort, kein Wort geht verloren
    .replace(re(`(?<![\\wäöüß.,])${N}${NO_UNIT}\\s+((?:${VIA}${ADJ},?\\s+){1,4}?)(${VOLT})${KIND}`), (m, n: string, adj: string, v: string, k: string) => adj.trim().split(/\s+/).length < 2 ? m : `${adj}${n} ${v}${k}`))
    // „2x2 Relais", „fünf (5) Relais"
    .replace(re(`(?<![\\wäöüß.,])(\\d)\\s*[x×]\\s*(\\d)\\s+${KIND}`), (_m, a: string, b: string, k: string) => `${Number(a) * Number(b)} ${k}`)
    .replace(re(`(?<![\\wäöüß])${N}\\s*\\(\\s*(\\d{1,2})\\s*\\)`), (m, a: string, b: string) => num(a) === Number(b) ? b : m)
    // „Ausgänge: 6", „Ausgänge 4x 24 V", „Eingänge für 5 Lichtschranken"
    .replace(re(`${KIND}\\s*:\\s*(\\d{1,2})${NO_UNIT}(?!\\s*x?\\s*[a-zäöüß])`), '$2 $1')
    .replace(re(`${KIND}\\s*:?\\s+(\\d{1,2})\\s*x(?=\\s*(?:\\d+(?:[.,]\\d+)?\\s*-?\\s*v|,|$))`), '$2 $1')
    .replace(re(`(?<![\\wäöüß]|(?:\\d|zwei|drei|vier|fünf|sechs|acht)\\s)((?:eing[aä]nge|ausg[aä]nge))\\s+für\\s+${N}${NO_UNIT}\\s+(?=[a-zäöüß])`), '$2 $1 für ')
    // „zwei Relais für Licht, eins für den Lüfter"
    .replace(re(`(${N}\\s+${KIND}[^.;]{0,30}?),?\\s+(?:und\\s+)?(?:eins|eine[rsn]?)\\s+für`), '$1 und 1 $3 für')
    .replace(re(`${KIND}\\s*(?:\\(\\s*)?[×x*]\\s*(\\d{1,2})${NO_UNIT}(?:\\s*\\))?`), '$2 $1')
    .replace(re(`${KIND}\\s*[:(,]?\\s*${N}\\s*(?:stück|stueck|stk\\.?|mal)(?![a-zäöüß])\\)?`), (m, k: string, n: string, at: number, all: string) => /(?:\d|zwei|drei|vier|fünf|sechs|acht)\s*x?\s*$/i.test(all.slice(0, at)) ? m : `${num(n)} ${k}`)
    .replace(re(`${KIND}\\s+1\\s*(?:bis|-|–|to)\\s*(\\d{1,2})${NO_UNIT}`), '$2 $1')
    .replace(re(`(?<![\\wäöüß])(?:je|jeweils)\\s+${N}\\s+${KIND}\\s+und\\s+${KIND}`), '$1 $2 und $1 $3')
    .replace(re(`(?<![\\wäöüß,.])${N}\\s+(?!(?:relais|taster|leds?|motoren|ventile|pumpen|lagen?|volt|v|a|ma)(?![a-zäöüß]))([a-zäöüß]{3,})\\s*,?\\s+(?:mit|haben|hat|bekommen|und)\\s+(?:je|jeweils)\\s+${N}\\s+${KIND}`), (m, a: string, _w, b: string, k: string) => num(a) >= 2 && num(a) * num(b) <= 16 ? `${num(a) * num(b)} ${k}` : m)
    .replace(re(`(?<![\\wäöüß])${N}[- ]?(?:kanal|fach|x)[- ](?=(?:schalter|modul|karte|platine|board|steuerung|treiber|last|leistung)[a-zäöüß]*)`), '$1 Kanäle ')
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
  return t
}
