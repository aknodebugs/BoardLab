// Was der Wunsch selbst schon beantwortet: je Frage des Katalogs und je Antwort das Muster, an dem sie im Satz zu erkennen ist.
// Die Muster für Antworten (match in questions.ts) taugen dafür nicht: „eine", „app" oder „10" stehen in fast jedem Satz.
//   genau eine Antwort getroffen → gilt als Antwort des Nutzers · mehrere → fragen, auch bei „entscheide selbst" · keine → wie bisher
type P = RegExp | null
/** Reihenfolge wie options in questions.ts; null = an keinem Wort zu erkennen */
export const SAID: Record<string, P[]> = {
  'drohne.motor': [/(?:kleine?[nr]?|winzige?[nr]?)\s+(?:bürsten\w*|dc-?\s?motor\w*|motor\w*|glockenanker\w*)|\b(?:615|716)(?:er)?\b/, /\b(?:8520|1020)(?:er)?\b|größere?[nr]?\s+(?:bürsten\w*|dc-?\s?motor\w*|motor\w*)/, /bldc|brushless|bürstenlos\w*|\bescs?\b|fahrtenregler/],
  'drohne.rahmen': [/platine (?:ist|soll|als|wird|dient)[^.;]{0,25}rahmen|rahmen aus (?:der )?platine/, /25[,.]5/, /30[,.]5/],
  'esc.bec': [null, /\bbec\b/],
  'esc.rahmen': [null, /30[,.]5/, /25[,.]5/, /platine (?:ist|soll|als|wird|dient)[^.;]{0,25}rahmen|rahmen aus (?:der )?platine/],
  'eingang.art': [/endschalter\w*|reed\w*|trocken\w* kontakt\w*/, /\bsps\b|näherungsschalter\w*|initiator\w*/],
  'drohne.imu': [/(?:\bimu\b|gyro\w*|lagesensor\w*)[^.;,]{0,20}(?:auf (?:der|die) platine|onboard)/, /(?:\bimu\b|gyro\w*|lagesensor\w*|mpu-?\d+)[^.;,]{0,25}(?:als modul|modul\b|am stecker|extern)/],
  'drohne.funk': [/handy\w*|smartphone\w*|\bapp\b|(?:über|per) (?:wlan|wifi)/, /fernsteuer\w*|fernbedienung\w*|empfänger\w*|\bs\.?bus\b|\belrs\b|expresslrs|\bcrsf\b/],
  'drohne.akkustand': [/akku(?:spannung|stand)\w*[^.;,]{0,12}(?:mess|überwach|anzeig)\w*|akkumess\w*/, /(?:ohne|keine?)\s+akku(?:mess|stand|spannungs)\w*|akku(?:spannung|stand) nicht messen/],
  'rfid.aktion': [/türöffner\w*|tür\w*[^.;,]{0,12}(?:öffn|aufmach|entriegel)\w*|relais\w*|türschloss\w*/, /nur (?:melden|protokollieren|anzeigen|eine nachricht)|(?:meld|schick|send)\w*[^.;,]{0,25}(?:handy|server|nachricht|wlan)/],
  'rfid.belegung': [/blaue\w* (?:standard|rc522|lese)?-?modul|standard-?modul/, /joy-?\s?it/],
  'rfid.lage': [/(?:leser|lesemodul|antenne)\w*[^.;,]{0,20}(?:abgesetzt|am kabel|extern)|abgesetzte\w* (?:leser|lesemodul|antenne)/, /(?:leser|lesemodul|antenne)\w*[^.;,]{0,20}(?:über|auf) der platine/],
  'audio.quelle': [/bluetooth\w*/, /web-?radio\w*|internetradio\w*|stream\w*|wlan-?radio\w*/, /klinke\w*|\baux\b|line-?in/],
  'audio.leistung': [/(?<![\d.,x])3\s*w(?:att)?\b/, /(?<![\d.,])[1-9]\d+\s*w(?:att)?\b/],
  'audio.laufzeit': [/(?<!\d)[345]\s*(?:std|stunden|h)\b/, /(?<!\d)(?:[89]|[12]\d)\s*(?:std|stunden|h)\b|den ganzen tag/],
  'relais.aufgabe': [/tastereingang\w*|taster(?:kontakt|anschluss)\w*|(?:potential|potenzial)frei\w*|impuls\w*|wandtaster\w*/, /motor\w* direkt|direkt (?:den |am )?motor\w*/],
  'relais.last': [/(?<![\d,.])(?:1|ein|eine[mn]|eins)\s+(?:externe[ns]?\s+)?(?:relais|schütz)\b/, /(?<![\d,.])(?:4|vier)\s+(?:externe\s+)?(?:relais|schütze)\b/, /nur (?:messen|melden|anzeigen)/],
  'relais.endlage': [/endschalter\w*|endlagen?\w*|reed\w*|offen oder zu|rückmeldung/, /(?:ohne|keine?) (?:rückmeldung|endschalter|endlagen?\w*)/],
  'relais.bedienung': [/handy\w*|smartphone\w*|\bapp\b/, /nur (?:mit |per |über )?(?:einen? |einem )?taster\w*|ohne (?:wlan|funk|handy)/],
  'relais.ort': [/extern\w*\s+(?:relais|schütz)\w*|relais\w*[^.;,]{0,20}(?:extern|außen|an klemmen)|ausg[aä]ng[^.;,]{0,40}für\s+[^.;,]{0,20}relais\w*|relais\w* nicht auf (?:der|die) platine|relaisspule\w*|ansteuer\w*[^.;,]{0,20}relais|relais\w*[^.;,]{0,20}ansteuer\w*/, /relais\w*[^.;,]{0,30}(?:auf (?:der|die) platine|onboard)|(?:auf (?:der|die) platine|onboard)[^.;,]{0,20}relais\w*/],
  'relais.kontakt': [/kontakt\w*[^.;,]{0,25}(?<!\d)(?:5|12|24|30)\s*v\b|kleinspannung\w*/, /(?<!\d)230\s*-?\s*v\b|netzspannung\w*/],
  'relais.ausfall': [/(?:stromausfall|neustart|einschalten)[^.;]{0,30}\baus\b/, /zustand[^.;,]{0,25}(?:bleib|halten|merken|gemerkt)\w*|bistabil\w*/],
  'relais.fuehler': [/(?:fühler|feuchte\w*|sensor\w*)[^.;,]{0,25}i[2²]c|i[2²]c-?\s?(?:fühler|feuchte|sensor)\w*/, /analog\w*|kapazitiv\w*/],
  'motor.servo': [/servo\w*[^.;,]{0,40}(?:eigene|extern|separat)\w*\s+[^.;,]{0,12}(?:netzteil|versorgung)|(?:eigene|externe|separate)\w* (?:netzteil|versorgung) für (?:die )?servo\w*/, /servo\w*[^.;,]{0,30}(?:aus|von) der platine/],
  'motor.richtung': [/(?:beide|zwei) richtungen|vor(?:wärts)?\s*(?:und|\/)\s*(?:zu)?rück\w*|links- und rechtslauf|h-?brücke\w*/, /(?:nur )?(?:in )?eine (?:dreh)?richtung/],
  'motor.endschalter': [/ohne (?:endschalter|drehgeber|encoder)/, /endschalter\w*/, /drehgeber\w*|encoder\w*/],
  'led.art': [/einfarbig\w*|(?:warm|kalt)weiß\w*/, /\brgb\b/, /ws28\w*|sk68\w*|neopixel\w*|adressier\w*|digital\w*/],
  'led.summe': [/alle (?:kanäle |ausgänge )?gleichzeitig/, /nicht alle (?:kanäle |ausgänge )?gleichzeitig|nie (?:alle )?gleichzeitig|höchstens die hälfte/],
  'led.sicherung': [/(?:eine|gemeinsame|zentrale) sicherung(?!\s*(?:je|pro))|sicherung in der zuleitung/, /(?:je|pro) (?:kanal|ausgang)[^.;,]{0,15}sicherung\w*|sicherung(?:en)? (?:je|pro) (?:kanal|ausgang)|einzeln abgesichert/],
  'anzeige.typ': [/\boled\w*/, /farb-?display\w*|\btft\w*|spi-?display\w*/, /nur (?:übers? |am |auf dem |im )?(?:handy|browser)/],
  'anzeige.fuehler': [/(?:fühler|sensor|bm[ep]280)\w*[^.;,]{0,20}auf (?:der|die) platine/, /(?:fühler|sensor)\w*[^.;,]{0,20}(?:abgesetzt|am kabel|mit kabel)|(?:abgesetzte|externe)\w* (?:fühler|sensor)\w*|außenfühler\w*/],
  'anzeige.uhrzeit': [/\bntp\b|(?:zeit|uhr)\w*[^.;,]{0,25}(?:wlan|internet)/, /\brtc\b|ds3231|uhrenmodul\w*|echtzeituhr\w*|ohne (?:wlan|internet)/],
  'anzeige.weckton': [/summer\b|buzzer\w*|piep\w*|weckton\w*|alarmton\w*/, /lichtwecker\w*|nur (?:mit |per )?licht/],
  'sensor.fuehler': [/luftfeucht\w*|luftdruck\w*/, /(?:am|mit) (?:\w+ )?kabel|wassertemperatur\w*|vorlauf\w*/, /i[2²]c-?\s?(?:fühler|sensor)\w*|qwiic/],
  'sensor.platz': [/(?:sensor|fühler)\w*[^.;,]{0,20}auf (?:der|die) platine/, /(?:sensor|fühler)\w*[^.;,]{0,25}(?:als modul|anstecken|ansteckbar)/],
  'sensor.intervall': [/jede minute|minütlich/, /alle (?:5|10|15|20|30) min\w*/, /stündlich|jede stunde|einmal (?:pro|die|in der) stunde/],
  'sensor.zelle': [/18650\w*/, /flache\w* (?:lipo|akku)\w*/],
  'sensor.laden': [/(?:über|per|mit) usb(?:-c)?[^.;,]{0,12}(?:laden|geladen|aufladbar)|(?:laden|geladen|aufladbar)[^.;,]{0,12}(?:über|per|mit) usb|aufladbar\w*/, /akku\w*[^.;,]{0,12}(?:getauscht|tauschen|wechseln)|wechselakku\w*/],
  'sensor.schutz': [/schutz(?:schaltung)? auf (?:der|die) platine/, /(?:zelle|akku|18650)\w* mit (?:\w+ )?schutz\w*/],
  'bus.fahrzeug': [/gebäude\w*|\blabor\b/, /(?<![\wäöüß-])autos?\b|\bkfz\b|fahrzeug\w*|\bobd\w*|\b[pl]kw\b|wohnwagen|wohnmobil/],
  'bus.abschluss': [/abschluss\w*[^.;,]{0,12}schaltbar|abschluss\w* per (?:jumper|lötbrücke)/, /am ende (?:der|des) (?:bus|leitung)\w*|mit abschluss\w*/, /in der mitte (?:der|des) (?:bus|leitung)\w*|ohne abschluss\w*/],
  'bus.trennung': [/gemeinsame\w* masse|(?:ohne|keine?) galvanische\w* trennung/, /(?<!(?:eing[aä]ng|ausg[aä]ng|relais|kontakt)[^.;,]{0,20})galvanisch\w*[\s-]+(?:ge)?trenn\w*(?![a-zäöüß])(?!\s+(?:\w+\s+)?(?:eing|ausg|relais|kontakt|signal))|(?:\bcan\b|\bbus|rs-?485)(?:(?!eing|ausg|relais|kontakt)[^.;]){0,40}\bisoliert(?![a-zäöüß])|(?:\bcan\b|\bbus|rs-?485)\w*[^.;,]{0,25}(?:galvanisch|isoliert)\w*|(?:galvanisch getrennt|isoliert)\w* (?:can|bus|rs-?485)\w*/],
  'lader.zellen': [/(?<![\d,.])(?:1|eine|einzelne)\s+(?:li-?ion-?\s?)?(?:zelle|18650)\w*|\b1s\b/, /\b[2-9]s\b|(?<![\d,.])(?:[2-9]|zwei|drei|vier|mehrere)\s+(?:li-?ion-?\s?|18650-?\s?)?(?:zellen|akkus|18650)\w*/, /lifepo\w*/],
  'regler.waerme': [/(?:frei an der luft|offen aufgebaut|ohne gehäuse)/, /(?:strom |last )?nur kurz\w*|kurzzeitig\w*|(?:strom|last)spitzen?/, /im (?:geschlossenen |engen |kleinen )?gehäuse|warme[rn]? umgebung/],
  umgebung: [/wohnzimmer\w*|innenraum\w*|drinnen|\bbüro\b|schlafzimmer\w*/, /garten\w*|gewächshaus\w*|balkon\w*|feuchtraum\w*|badezimmer\w*/, /schaltschrank\w*/, /(?:im|fürs?|ins) (?:auto|kfz|fahrzeug|wohnmobil|camper)\b|bordnetz\w*/],
  'batterie.art': [/(?<![\d,.])(?:6|sechs)\s*(?:x\s*)?(?:aa|mignon)[a-zäöüß-]*(?![a-zäöüß])/, /bleiakku\w*|(?:auto|motorrad|starter)batterie\w*/, /(?<![\d,.])(?:1|einer?|einzelne)\s+(?:li-?ion-?\s?|lipo-?\s?)(?:zelle|18650)\w*/],
  'akku.art': [/(?<![\d,.])(?:1|eine|einzelne)\s+(?:li-?ion-?\s?|lipo-?\s?)?(?:zelle|18650)\w*|\b1s\b/, /\b2s\b/, /(?<![\d,.])12\s?-?\s?v[\s-]*(?:akku|batterie)\w*|\b[34]s\b|bleiakku\w*/, /(?<![\d,.])24\s?-?\s?v[\s-]*(?:akku|batterie)\w*|\b6s\b/],
  'led.laenge': [/(?<![\d,.])1\s?m(?:eter)?\b/, /(?<![\d,.])2\s?m(?:eter)?\b/, /(?<![\d,.])5\s?m(?:eter)?\b/, /(?<![\d,.])10\s?m(?:eter)?\b/],
  'led.einspeisung': [/(?:mehrfach|alle \d+ m\w*) (?:ein(?:ge)?speis\w*)|einspeisung alle \d+ ?m\w*/, /helligkeit (?:auf \S+ )?(?:begrenz\w*|reduzier\w*)/],
  'usb.daten': [/über usb (?:programmier|flash)\w*|usb-?seriell\w*/, /(?:externe\w*|ftdi)[- ]?(?:\w+ )?adapter\w*|stiftleiste zum (?:programmieren|flashen)/],
  befestigung: [/verschraub\w*|anschraub\w*/, /hutschiene\w*/, /(?:ohne|keine) (?:befestigungs)?(?:löcher|bohrungen)|ein(?:ge)?kleb\w*/],
  bestueckung: [/bestück\w*[^.;,]{0,20}(?:lassen|vom fertiger)|(?:fertig )?bestückt (?:bestellen|geliefert|liefern)/, /(?:selbst|selber|von hand)\s+(?:ge)?löte\w*|handlöt\w*|(?:selbst|selber|von hand) bestück\w*/]
}
const NEGATED = /(?<![a-zäöüß])(?:ohne|kein\w*|nicht|statt|nie)\s+(?:[\wäöüß-]+\s+)?$/
export interface Said { option: number; quote: string }
/** Antworten auf eine Frage, die im Wunsch stehen („ohne …", „keine …" davor zählt nicht) */
export function saidIn(field: string, text: string): Said[] {
  const t = text.toLowerCase(), out: Said[] = []
  SAID[field]?.forEach((re, option) => {
    if (!re) return
    const own = /nicht|ohne|kein|\bnie\b/.test(re.source)
    const m = [...t.matchAll(new RegExp(re.source, 'g'))].find(m => !NEGATED.test(t.slice(Math.max(0, m.index! - 26), m.index!)) && (own || !/\b(?:nicht|ohne|kein\w*)\b/.test(m[0])))
    if (m) out.push({ option, quote: m[0].trim() })
  })
  return out
}
