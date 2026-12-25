// Anzahlen, die hinter dem Hauptwort oder auf mehrere Hauptwörter verteilt stehen, in die Grundform „4 Relais" bringen, bevor gezählt wird:
// „Relais ×3", „Relais 4 Stück", „Relais 1 bis 6", „3 Stück je 2 A", „je 2 Eingänge und Ausgänge", „vier Beete mit je einem Ventil", „2-Kanal-Schalter".
const WORD: Record<string, number> = { ein: 1, eine: 1, einem: 1, einen: 1, einer: 1, zwei: 2, zwo: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, zwölf: 12 }
const N = `(\\d{1,2}|${Object.keys(WORD).join('|')})`, num = (s: string) => WORD[s.toLowerCase()] ?? Number(s)
const NO_UNIT = '(?![\\d]|[.,]\\d|\\s*-?\\s*(?:v|volt|m?a|ampere|amp|w|watt|mm|cm|m|[kmg]?hz|%|°c?)(?![a-zäöüß]))'
const KIND = '(?<![\\wäöüß])((?:[a-zäöüß]+-)?(?:[a-zäöüß]*(?:relais|relays?|taster[n]?|eing[aä]nge?n?|ausg[aä]nge?n?|endschaltern?|optokopplern?|ventile?n?|pumpen?|lüftern?|lampen?|leuchten?|strahlern?|kan[aä]len?|motor(?:en)?|heizungen)|leds?|outputs?|inputs?|buttons?))(?![\\wäöüß])'

export function countOrder(text: string): string {
  const re = (s: string) => new RegExp(s, 'gi')
  let t = text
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
