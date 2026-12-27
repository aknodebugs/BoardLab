// Was im Wunsch steht und niemand gehört hat. Umgekehrte Beweislast: Jedes inhaltstragende Wort gilt als „nicht zugeordnet", bis ein
// Beleg es verbraucht – ein Erkenner mit Ergebnis im Plan, eine Antwort, ein Ort oder ein Wort ohne eigene Bedeutung. Fehlt hier ein
// Wort, entsteht eine Rückfrage und keine stille Lücke. Was übrig bleibt, ordnet der Assistent zu (wish_notes) oder der Nutzer in der App.
import type { DesignPlan } from './plan'
import { dropLater } from './countOrder'
import { cellsAtTerminal, parseRequirements, type Requirements } from './requirements'
import { controllerById } from './controllers'
import { SAID, saidIn } from './said'
import { PROPERTY, proven } from './safety'

export type NoteAs = 'umgesetzt' | 'geht_nicht' | 'unwichtig'
/** Zuordnung eines Eintrags: umgesetzt durch einen Baustein des Plans, nicht möglich oder ohne Bedeutung für die Platine */
export interface WishNote { quote: string; as: NoteAs; block?: string; reason: string }
export interface Unheard { quote: string; /** was es auf der Platine bräuchte, wenn das bekannt ist */ needs?: string; /** warum eine Zuordnung abgelehnt wurde */ rejected?: string }
export interface Heard { open: Unheard[]; /** Ort, Zweck, Gerätename oder Beiwort: steht bei den Annahmen, sperrt aber nichts */ soft: string[]; /** eingehaltene Verneinungen */ kept: string[] }

const words = (s: string) => new Set(s.split(/\s+/).filter(Boolean))
/** Wörter ohne eigene Forderung: Artikel, Fürwörter, Verhältnis-, Binde- und Hilfswörter, Höflichkeit, Bitten, allgemeine Eigenschaften */
const EMPTY = words(`
der die das dem den des ein eine einen einem einer eines nen ne nem ner n s und oder aber sondern sowie bzw beziehungsweise plus mit für fürs von vom zu zum zur in im ins an am ans auf aufs aus bei beim über übers unter durch gegen um nach vor hinter neben
zwischen seit bis pro per je jeweils jede jeder jedes jeden jedem alle alles allem beide beiden mehrere mehreren einige paar wenige viele viel mehr weniger mindestens höchstens maximal max min minimal etwa ca circa rund ungefähr genau nur noch schon auch sogar
ich du er sie es wir ihr man mir mich dir dich ihm ihn ihnen uns euch mein meine meinen meinem meiner meines dein deine deinen deinem unser unsere unseren unserem unserer sein seine seinen seinem seiner ihre ihren ihrem ihrer sich
dieser diese dieses diesen diesem jener welche welcher welches welchen was wer wie wo wann warum wieso womit wofür dafür damit davon dazu daran darauf darin darüber dabei daneben dahinter davor dadurch daher deshalb deswegen also denn weil da dass das ob wenn falls sobald solange während bevor
nachdem sonst dann danach dort hier hin her immer manchmal oft gleich gleichzeitig direkt einfach mal eben halt wohl vielleicht eventuell möglichst bitte danke hallo hi hey moin servus grüezi gerne gern sehr ganz ziemlich etwas bisschen bissl ja 
ist sind war wäre wären sei bin bist habe hab hat haben hast hätte hätten hätt wird werden wurde würde würden will wollen wollte möchte möchten mag kann kannst können könnte könntest könnten könnt soll sollen sollte sollten muss müssen müsste darf dürfen lässt lassen lass geht gehen ginge gibt geben gib
kommt kommen kommst bekommen bekommt kriegen kriegt krieg brauche brauch braucht brauchen bräuchte bräucht benötige benötigt benötigen suche wünsche wünsch hätt bauen bau baue baust gebaut erstelle erstell erstellen mach mache machst machen macht gemacht entwirf entwerfen entwickle entwickeln
plane planen konstruiere designe zeichne basteln bastle basteln schaffen helfen hilf zeig nimm nehmen genommen verwenden verwendet benutzen nutzen nutze setzen setze steht stehen sitzt sitzen liegt liegen hängt hängen bleibt bleiben passt passen funktioniert funktionieren arbeiten arbeitet
läuft laufen lauf betrieben betreiben betreibe betreibt versorgt versorgen gespeist angeschlossen anschließen anschliessen angeschlossene verbinden verbunden kombiniert enthalten beinhalten dient dienen eingebaut einbauen montieren montiert fertig
wissen weiß weiss glaube denke finde heißt sagen sagt entscheide entscheiden selbst selber egal
platine platinen leiterplatte leiterplatten board boards pcb schaltung schaltungen elektronik gerät geräte gerätes ding dings teil teile sache kasten kästchen box gehäuse projekt projekts entwurf prototyp version lösung system anlage modul module aufbau bausatz variante
steuerung steuergerät steuern steuert gesteuert ansteuern ansteuerung angesteuert regelung controller mikrocontroller mikrokontroller prozessor chip firmware software programm code betrieb funktion funktionen sensor sensoren fühler messgerät stecker klemme klemmen buchse kabel
schraubklemme schraubklemmen strang stränge masse minus gnd leitung leitungen draht drähte last lasten verbraucher verbrauchern low high spannung strom stromversorgung versorgung netzteil steckernetzteil netzgerät ausgang ausgänge ausgängen eingang eingänge eingängen kanal kanäle kanälen anschluss anschlüsse anschlüssen schnittstelle bus signal signale pin pins gpio hardware
 seite seiten lage lagen layer lagig jlcpcb jlc mm cm grad prozent stück stk volt ampere watt ohm bereich wert werte größe
klein kleine kleinen kleiner kleines kleinem groß große großen großer großes winzig winzige winzigen kompakt kompakte kompakten günstig günstige günstigen billig einfache einfachen einfacher einfaches simpel simple gut gute guten guter gutes schön schöne schönen neu neue neuen neuer neues alt alte alten alter altes
eigene eigenen eigener eigenes passend passende passenden normale normalen normal übliche üblich üblichen sauber saubere hochwertig professionell verschieden verschiedene verschiedenen einzeln einzelne einzelnen gemeinsam gemeinsame zusätzlich zusätzliche zusätzlichen
erste ersten zweite zweiten dritte dritten letzte weitere weiteren weiterer andere anderen anderer anderes insgesamt zusammen ideal super toll cool nice schick praktisch wichtig aktuell kurz lang lange langen langem 
null eins zwei zwo drei vier fünf sechs sieben acht neun zehn elf zwölf fünfzehn sechzehn zwanzig dreißig vierzig fünfzig hundert tausend anderthalb eineinhalb halbe halben halbes dutzend fach zweifach vierfach achtfach halb hälfte
a and the with for of to on my i want need please make build that this it is can should would like from by at or one two three four board controlled control controls using use small simple which when if some via each
hoch runter rauf auf ab an aus ein zu weg los rein raus zurück vorwärts rückwärts links rechts oben unten rum herum
schalten schaltet schalte geschaltet schaltbar einschalten ausschalten einschaltet ausschaltet eingeschaltet ausgeschaltet anschalten angeschaltet umschalten bedienen bedienbar bedient bedienung fahren fährt öffnen schließen öffnet schließt starten startet stoppen stoppt drehen dreht bewegen
zieht ziehen gezogen verträgt vertragen aushalten hält halten maximalstrom dauerstrom nennstrom anlaufstrom spitzenstrom
guten machbar regeln regelt ergebnis ergebnisse als deko dekoration anhand möglichkeit abend schönen schönes baut erzeugen erzeugt messwert messwerte wled esphome tasmota meter metern tag grüß grüße mini fragen fragt zahl zahlen problem probleme problemen
misst messen gemessen miss vorhanden dran steuerbar angehen angeht fuer ueber hausen dahin daheim
liest lesen mitlesen gelesen erkennen erkennt erkannt wirklich tatsächlich störung störungen
dazu außerdem ebenfalls zb usw etc evtl ggf inkl inklusive samt eigentlich nämlich überhaupt halbwegs mindest soviel`)
/** Eigenschaften mit möglicher technischer Bedeutung, die BoardLab nicht prüft: stehen sichtbar bei den Annahmen */
const SOFT = words('anlöten lötpads smd tht löten bestückt robust robuste zuverlässig zuverlässige unabhängig unabhängige unabhängigen getrennt getrennte getrennten separat separate reserve ständig dauernd dauerhaft schnell schnelle langsam sicher sichere doppelt fertiger bestellen')
/** Orte, Dinge des Alltags und Personen: sagen, wo oder wofür, nicht was auf die Platine soll */
const PLACES = /^(?:haus|wohnung|wohn|schlaf|kinder|bade|arbeits|gäste|hobby)?(?:zimmers?|haus(?:es)?|häuser|wohnung|küche|bad|keller|werkstatt|garten|balkon|terrasse|büro|raum|räume|garage|carport|schuppen|stall|hühnerstall|gewächshaus|flur|dach|dachboden|hof|labor|schule|verein|firma|serverschrank|schaltschrank|schrank|regal|wand|decke|boden|tisch|bett|sofa|auto|kfz|wohnmobil|camper|wohnwagen|boot|fahrrad|roller|anhänger|modellbahn|modelleisenbahn|aquarium|terrarium|teich|pool|kühlschranks?|kühltruhe|gefriertruhe|gefrierschrank|gefrierfach|tiefkühler|backofen|herd|waschmaschine|trockner|spülmaschine|kaffeemaschine|heizkeller|briefkasten|fenster|tür|tor|haustür|garagentor|schloss|klappe|zuluftklappe|deckel|treppe|treppenhaus|bienenstock|weinkeller|sauna|kamin|kind(?:er|ern)?|frau|mann|freund(?:in|e)?|mutter|vater|mama|papa|eltern|oma|opa|sohn|tochter|bruder|schwester|nachbar(?:n|in)?|chef|kollegen?|hause|grill|klassenzimmer|gartenhaus|hund(?:e|es)?|katze(?:n)?|hühner|bienen|pflanzen?|blumen|tomaten|beet(?:e|en)?|rasen|computer|pc|rechner|laptop|drucker|werkbank|weihnachten|geburtstag|sommer|winter|urlaub|raspberry|arduino|home|assistant)s?$/

interface C { t: string; req: Requirements; plan: DesignPlan; answers: ReadonlyMap<string, string> }
const block = (c: C, re: RegExp) => c.plan.blocks.some(b => re.test(b.block.id))
const F = (c: C, ...f: string[]) => f.some(x => (c.req.features as string[]).includes(x) || !!(c.req.extras as string[] | undefined)?.includes(x))
const radio = (c: C) => F(c, 'wifi') || !!controllerById(c.req.mcu)?.radio
const out = (c: C) => F(c, 'load')
/** Bekannte Bedeutungen mit Beleg am Plan. ok = der Plan enthält etwas, das es leistet; sonst steht der Satzteil mit needs in der Liste. */
interface Rule { re: RegExp; needs: string; ok: (c: C, word: string) => boolean }
const RULES: Rule[] = [
  // „Not-Aus Taster" ist der Not-Aus selbst, kein weiterer Bedientaster
  { re: /(?<=(?:not-?\s?(?:aus|halt|stopp?)|e-?stop)[\s-]+)(?:pilz-?)?(?:taste?r?n?|schaltern?|kn(?:opf|öpfen?)|button)(?![a-zäöüß])/, needs: 'Not-Aus-Eingang (extras estop)', ok: c => F(c, 'estop') },
  // Eigenschaften mit Sicherheitsbezug zuerst, sonst hielte „Überhitzungsschutz" ein Fühler für erfüllt
  { re: PROPERTY, needs: 'Nachweis am fertigen Gerät oder das passende Schutzbauteil', ok: (c, w) => proven(w, re => block(c, re), id => F(c, id)) },
  { re: /(?:wie ?viel|welchen|wieviel) strom[^.;]{0,60}?(?:zieht|braucht|verbraucht|fließt|nimmt)|strom-?\s?(?:verbrauch|aufnahme|messung|sensor|mess)\w*|stromverbrauch\w*|strom[^.;,]{0,20}(?:mess|überwach|anzeig|protokoll)\w*|(?:mess|überwach|anzeig)\w*[^.;,]{0,20}\bstrom\b|energieverbrauch\w*|leistungsmess\w*/, needs: 'Strommessung in der Versorgung (extras isense)', ok: c => F(c, 'isense') },
  { re: /spannung[^.;,]{0,16}(?:mess|überwach|anzeig)\w*|(?:akku|batterie)(?:stand|spannung|anzeige|warnung)\w*|unterspannung\w*/, needs: 'Spannungsmessung (extras vsense)', ok: c => F(c, 'vsense', 'isense') },
  { re: /warm-?wei(?:ß|ss)\w*|kalt-?wei(?:ß|ss)\w*/, needs: '', ok: () => true },
  { re: /drehzahl\w*[^.;,]{0,18}(?:nach|abhängig|regel|steuer|einstell|änder)\w*|(?:regel|steuer|einstell)\w*[^.;,]{0,18}(?:drehzahl|geschwindigkeit)\w*|dimm\w*|helligkeit\w*[^.;,]{0,14}(?:einstell|regel|steuer|änder)\w*|stufenlos\w*/, needs: 'PWM-fähiger Ausgang (requirements pwm true)', ok: c => !!c.req.pwm || F(c, 'fan4', 'motor', 'pixel') },
  { re: /\b(?:leiser?|lauter)\s+(?:werden|wird|laufen|läuft|drehen|sein|ist)\b/, needs: 'PWM-fähiger Ausgang (requirements pwm true)', ok: c => !!c.req.pwm || F(c, 'fan4', 'motor') },
  { re: /drehzahl\w*|umdrehung\w*|durchfluss\w*|\bzähl(?:en?|t|er|impuls)\w*|\bimpulse?\b/, needs: 'Zähleingang (extras signal)', ok: (c, w) => /^zähler(?!impuls)/.test(w) && /modbus|m-?bus|rs-?485|auslesen/.test(c.t) && F(c, 'rs485') || F(c, 'signal', 'motor', 'fan4') || !!c.req.pwm },
  { re: /handy[^.;,]{0,12}(?:lädt|laden|auflad\w*)|ladestation\w*/, needs: 'Ladeausgang (fehlt im Baukasten)', ok: () => false },
  { re: /\bstart(?:en)?(?:-|\s+und\s+|\s*\/\s*)stopp?(?:en)?(?=[\s-]*(?:tast|kn(?:o|ö)pf|schalt))/, needs: 'zwei Taster (extras button, counts.button 2)', ok: c => (c.req.counts.button ?? 0) + (c.req.counts.input ?? 0) >= 2 },
  { re: /\bma[ck]ro\w*/, needs: 'Taster (extras button)', ok: c => F(c, 'button') },
  // „für einen Raspberry Pi" nennt das versorgte Gerät, nicht den Controller
  { re: /\brasp?berr?y\b(?!\s*-?pi\b(?!\s*-?pico))/, needs: 'Raspberry Pi Pico (mcu pico)', ok: c => c.req.mcu.startsWith('pico') || /raspberry pi/i.test(c.plan.blocks.map(b => b.block.title).join()) },
  // Bauart des Ventils, keine Forderung an die Platine
  { re: /stromlos\s+(?:geschlossen|offen|zu|auf|geöffnet)\w*/, needs: 'Lastausgang (features load)', ok: out },
  { re: /lüftersteuer\w*|lüfterregel\w*/, needs: 'Lüfterausgang (features load oder extras fan4)', ok: c => F(c, 'load', 'fan4', 'motor') },
  { re: /\bpwm\b/, needs: 'PWM-fähiger Ausgang (requirements pwm true)', ok: c => !!c.req.pwm || F(c, 'fan4', 'motor') },
  { re: /farbtemperatur\w*|farbwechsel\w*|farbe\w*[^.;,]{0,12}(?:änder|wechsel|einstell|wähl)\w*/, needs: 'getrennte Kanäle je Lichtfarbe oder adressierbare LEDs (extras pixel)', ok: c => F(c, 'pixel') },
  { re: /\bkontakte?\b/, needs: 'Relais oder Eingang', ok: c => F(c, 'inputs') || c.req.relayAmps !== undefined },
  { re: /(?<![a-zäöü])(?:an|aus|ein|ab)(?:zu)?(?:geh|schalt|mach)\w*|(?<![a-zäöü])(?:an|aus|ein|ab)ge(?:gangen|schaltet|macht)\b/, needs: 'geschalteter Ausgang (features load)', ok: c => out(c) || F(c, 'motor', 'pixel', 'led') },
  { re: /temperatur\w*|(?:zu|wie|so|sehr|ob|wird|es)\s+(?:warm|kalt|heiß|kühl)\w*|(?:warm|kalt|heiß)\s+(?:wird|ist)|überhitz\w*|frost\w*|thermometer\w*|thermostat\w*|hitze\w*|abkühl\w*|erhitz\w*/, needs: 'Temperaturfühler (extras env auf der Platine oder features i2c für einen Fühler am Kabel)', ok: c => F(c, 'env', 'i2c', 'ntc_in') },
  { re: /boden-?feuchte?\w*|(?:luft-?)?feuchte\w*|feuchtigkeit\w*|(?:zu|ist|wird)\s+(?:trocken|feucht|nass)\w*|trocken (?:ist|wird)|schimmel\w*/, needs: 'Feuchtefühler (extras env oder features i2c)', ok: c => F(c, 'env', 'i2c') },
  { re: /luftdruck\w*|wetterdaten|wetterstation\w*/, needs: 'Klimasensor (extras env)', ok: c => F(c, 'env', 'i2c') },
  { re: /luftqualität\w*|\bco2\w*|\bgas(?:sensor|melder|alarm|warn|leck)?\w{0,2}\b|(?<!b)rauch\w*|feinstaub\w*|\bph\b(?:-wert)?/, needs: 'passender Sensor, zum Beispiel als Modul am I²C-Stecker (features i2c)', ok: () => false },
  { re: /\bpiep\w*|\bpieps\w*|\bsumm(?:t|en|er|ern)\b|buzzer\w*|\btön\w*|\bton\b|akustisch\w*|klingel\w*|\bhup\w*|sirene\w*|alarmton\w*|\bhören\b|geräusch macht|lärm machen/, needs: 'Tongeber: Summer an einem Lastausgang (features load, counts.load)', ok: sounder },
  { re: /\balarm\w*|warnt?\b|warn(?:en|ung|ungen|signal)\w*|bescheid (?:geben|gibt|sagt|sagen)|meld(?:en|et|ung|ungen)\b|benachrichtig\w*/, needs: 'Meldeweg: Handy (features wifi), Tongeber oder LED', ok: c => F(c, 'wifi', 'led', 'load') },
  { re: /blink\w*|leuchtet|aufleucht\w*|\blämpchen\w*|kontrolllampe\w*|kontrollleuchte\w*|statusanzeige\w*|\blicht zeigt/, needs: 'Melde-LED (features led, counts.led)', ok: c => F(c, 'led', 'pixel') },
  { re: /\banzeig(?:en|t|e|er)\b|angezeigt|ablesen|display\w*|bildschirm\w*|\bzeigt\b|\bsehen\b/, needs: 'Anzeige: OLED (extras oled), LED oder Handy (features wifi)', ok: c => F(c, 'oled', 'wifi', 'led') },
  { re: /(?:fenster|tür|tor|klappe|deckel|schublade|luke)\w*[^.;,]{0,14}(?:offen|auf ist|zu ist|geöffnet|geschlossen|aufgeht|aufgemacht|steht auf)|offenes? (?:fenster|tür|tor)|reed\w*|magnetkontakt\w*|türkontakt\w*|fensterkontakt\w*|endschalter\w*|endlage\w*/, needs: 'Eingang für einen Kontakt (extras inputs, counts.input)', ok: c => F(c, 'inputs') },
  { re: /füllstand\w*|wasserstand\w*|pegel\b|schwimmer\w*|überl(?:auf|äuft)\w*|(?:tank|zisterne|tonne|behälter)\w*[^.;,]{0,10}(?:voll|leer)|(?:voll|leer) (?:ist|wird)|wassermelder\w*|\bleck(?!er)\w*/, needs: 'Eingang für Schwimmer oder Fühler (extras inputs oder ana_in)', ok: c => F(c, 'inputs', 'ana_in') },
  { re: /\bdunkel(?!kammer|braun|blau|grün|grau|rot)\w*|\bhell (?:ist|wird)|dämmer\w*|helligkeit\w*|lichtstärke\w*|sonnenauf\w*|sonnenunter\w*/, needs: 'Lichtsensor (fehlt im Baukasten, zum Beispiel Modul am I²C-Stecker)', ok: c => /dimm|einstell|regel/.test(c.t) && !!c.req.pwm || F(c, 'ana_in') && /\bldr\b|foto|photo|licht(?:sensor|fühler)|helligkeit|dämmer/.test(c.t) },
  { re: /\bbewegung(?:en|smelder\w*)?\b|\bbewegt sich\b|vorbeigeh\w*|jemand (?:kommt|vorbei|da|vor|steht)|anwesen\w*|einbr[iu]ch\w*|\bbetritt\b/, needs: 'Bewegungsmelder an einem Eingang (extras inputs)', ok: c => F(c, 'inputs', 'imu') },
  { re: /erschütter\w*|\bvibr\w*|neigung\w*|schräg\w*|umkipp\w*|umfäll\w*|beschleunig\w*|lagesensor\w*|bewegungssensor\w*/, needs: 'Lagesensor (extras imu)', ok: c => F(c, 'imu') },
  { re: /(?<![a-zäöü])(?:led-?\s?)?(?:streifen|strips?|stripes?|bänder|band)\b|(?<![a-zäöü])(?:\d+\s+)?leds?\b/, needs: 'LED-Ausgang (extras pixel, features load oder led)', ok: c => F(c, 'pixel', 'load', 'led') },
  { re: /spannungsregler\w*|\bregler\b/, needs: 'Spannungsregler (rails)', ok: c => c.req.rails.length > 0 },
  { re: /geschwindigkeit\w*[^.;,]{0,14}(?:einstell|regel|steuer|änder)\w*/, needs: 'PWM-fähiger Ausgang (requirements pwm true)', ok: c => !!c.req.pwm || F(c, 'fan4', 'motor') },
  { re: /entfernung\w*|abstand\w*|\bdistanz\w*|gewicht\w*|\bwieg(?:en|t)\b|\bwaage\w*|klatsch\w*|\bsprach\w*|geruch\w*|lautstärke\w*/, needs: 'passender Sensor (fehlt im Baukasten)', ok: () => false },
  { re: /whats-?app|telegram|push-?\w*|e-?mail\w*|\bsms\b|nachricht\w*|unterwegs|aus der ferne|fernzugriff|ferngesteuert|fernsteuer\w*|übers? (?:handy|internet|netz|wlan)\b|aufs handy|per (?:handy|app|wlan)|ins (?:netz|internet)\b(?:\s+stell\w*)?|im browser|webseite\w*|weboberfläche\w*|\bmqtt|fernbedien\w*|\b(?:ver)?schick(?:en|t|st)?\b|\bsende[nt]?\b|übertr[aä]g\w*|\bfunkt\b|home assistant|alexa|cloud/, needs: 'Funk (features wifi)', ok: radio },
  { re: /batterie\w*|akku\w*|\blipos?\b|kabellos\w*|netzunabhängig\w*|stromausf\w*|strom (?:aus)?f[aä]ll\w*(?: aus)?|\busv\b|\bmobil\w*/, needs: 'Akkuversorgung (power.source battery)', ok: c => c.req.power.source === 'battery' || c.answers.has('exit.fehlt.LiFePO4-Zelle') || c.req.power.source === 'dc' && (c.answers.has('akku.art') || c.answers.has('batterie.art') || cellsAtTerminal(c.t)) || /\d\s?s\b|(?:akku|batterie)\w*\s+(?:mit\s+)?\d+\s?-?v|\d\s?-?v[\s-]{0,3}(?:li\S*\s?)?(?:akku|batterie)|blei\w*|\bagm\b|autobatterie|bordnetz|12-?\s?v-?\s?(?:akku|batterie)/.test(c.t) && c.req.power.source === 'dc' },
  { re: /auflad\w*|\bladen\b|geladen|\blädt\b|ladefunktion\w*|laderegler\w*/, needs: 'Laderegler (features lipo)', ok: c => F(c, 'lipo') },
  { re: /\bum \d{1,2}(?::\d\d)? uhr|uhrzeit\w*|zeitplan\w*|zeitschaltuhr\w*|morgens|abends|(?<![a-zäöüß])nachts|täglich|wochentag\w*|(?:ein|zwei|drei|vier|\d+\s?)mal (?:am|pro|in der|die) (?:tag|woche|stunde)|sonntags|jeden (?:tag|morgen|abend)/, needs: 'Uhrzeit aus dem Netz (features wifi) oder Uhrenmodul (features i2c)', ok: c => F(c, 'wifi', 'i2c') },
  { re: /(?:nach|für|alle|jede[nr]?)\s+(?:\d+|ein(?:er|e|en)?|zwei|drei|fünf|zehn|halbe\w*|paar)?\s*(?:sekunden?|minuten?|stunden?|std|min|sek|tagen?|tage|wochen?|monate?n?|jahre?n?)\b|verzöger\w*|\btimer\w*|zeitgesteuert\w*|zeitschalt\w*|regelmäßig\w*|automatisch\w*/, needs: 'Controller für den Ablauf', ok: c => c.req.mcu !== 'none' },
  { re: /\b(?:micro-?)?sd[- ]?karten?\b|\bschreib(?:t|en)\b/, needs: 'SD-Karte (extras sd)', ok: c => F(c, 'sd') },
  { re: /speicher(?:n|t)\w*|aufzeichn\w*|aufgezeichnet|\blogg?(?:en|er|t|ging)?\b|daten-?logger\w*|protokollier\w*|\bmerken\b|\bverlauf\b|statistik\w*/, needs: 'Speicher: SD-Karte (extras sd) oder Netz (features wifi)', ok: c => F(c, 'sd', 'wifi') },
  { re: /\btaster?n?\b|\btasten\b|\bkn(?:opf|öpfe|öpfen)\b|\bdrücke?n?\b|\bdrückt\b|\bdrückt man\b|knopfdruck\w*|\bbutton\w*|wandschalter\w*|lichtschalter\w*|\bschaltern?\b/, needs: 'Taster (extras button) oder Eingang (extras inputs)', ok: c => F(c, 'button', 'inputs') },
  { re: /bezahl\w*|kameras?\b(?!-?\s?(?:slider|schlitten|schiene|dolly|stativ|halter|arm|wagen|kran|fahrt))|fotografier\w*|\bfotos?\b|\bvideos?\b|gesicht\w*|\bgps\b|standort\w*|\borten\b/, needs: 'fehlt im Baukasten', ok: () => false }
]
/** Ein Lastausgang für den Tongeber: Er muss zu den Lasten dazugekommen sein, die sonst im Satz stehen */
export function sounder(c: { t: string; req: Requirements; answers: ReadonlyMap<string, string> }): boolean {
  if (/Summer/.test(c.answers.get('anzeige.weckton') ?? '')) return true
  if (!c.req.features.includes('load')) return false
  const rest = parseRequirements(c.t.replace(/\S*(?:piep|summ|buzz|klingel|hup|siren|alarm|akustisch|\bton\b|tön)\S*/g, ' ')).req
  return !rest.features.includes('load') || rest.counts.load < c.req.counts.load
}

const cache = new Map<string, { f: string[]; x: string[]; m: string[]; k: boolean }>()
/** Was der Parser aus einem einzelnen Wort liest – nur ein Beleg, wenn es auch im Plan steht */
function reads(w: string) {
  let r = cache.get(w)
  if (!r) { const p = parseRequirements('2 ' + w); r = { f: p.req.features, x: p.req.extras ?? [], m: p.req.missing ?? [], k: p.known.some(k => !/^(?:name|features)$/.test(k)) }; if (cache.size > 4000) cache.clear(); cache.set(w, r) }
  return r
}
/** Tippfehler: ein Buchstabe zu viel, zu wenig, falsch oder zwei vertauscht */
function near1(a: string, b: string): boolean {
  if (a[0] !== b[0] || Math.abs(a.length - b.length) > 1) return false
  let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++
  let j = 0; while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++
  const x = a.length - i - j, y = b.length - i - j
  return x <= 1 && y <= 1 || x === 2 && y === 2 && a[i] === b[i + 1] && a[i + 1] === b[i]
}
const longEmpty = [...EMPTY].filter(w => w.length >= 6)
/** „auszufahren", „hochfährt": trennbare Vorsilbe vor einem allgemeinen Verb */
const bare = (w: string): string => w.replace(/^(?:aus|ein|an|ab|auf|zu|hoch|runter)(?:zu|ge)?(?=[a-zäöüß]{4})/, '')
const empty = (w: string): boolean => EMPTY.has(w) || w.length >= 7 && EMPTY.has(bare(w)) || w.length < 3 || ['e', 'n', 's', 'en', 'er', 'es', 'em', 't'].some(x => w.endsWith(x) && w.length - x.length >= 4 && EMPTY.has(w.slice(0, -x.length))) || w.length >= 6 && longEmpty.some(x => near1(w, x))
const place = (w: string): boolean => PLACES.test(w) || PLACES.test(w.replace(/(?:es|en|s|n)$/, ''))

/** taken: Stellen, die ein Erkenner in wish.ts schon mit eigenem Ergebnis führt (Zahlen, Typen, Begriffe); device: Wort der Geräteart */
export function unheard(text: string, req: Requirements, plan: DesignPlan, answers: ReadonlyMap<string, string>, taken: readonly [number, number][], device: (w: string) => boolean): Heard {
  const t = dropLater(text).toLowerCase(), c: C = { t, req, plan, answers }, used: [number, number][] = [...taken], miss: { a: number; b: number; needs?: string }[] = [], soft: string[] = [], maybe: { a: number; b: number; word: string }[] = []
  /** Groß- und Kleinschreibung benutzt? Sonst zählt als Ding, was hinter Artikel oder Verhältniswort steht */
  const mixed = /[A-ZÄÖÜ][a-zäöüß]{2,}/.test(text.slice(1))
  /** Der Wunsch nennt mindestens eine Aufgabe, die gebaut wird – Versorgung, Akku und Funk allein sind keine */
  const task = F(c, 'load', 'motor', 'pixel', 'led', 'can', 'rs485', 'env', 'oled', 'sd', 'inputs', 'button', 'rfid', 'isense', 'usb-serial') || !!req.esc
  const hit = (l: readonly [number, number][], a: number, b: number) => l.some(([x, y]) => a < y && b > x)
  const negated = (a: number) => /(?<![a-zäöüß])(?:ohne|kein\w*|nicht|statt|nie|weder|noch)\s+(?:[\wäöüß-]+\s+)?$/.test(t.slice(Math.max(0, a - 26), a))
  /** Namen der geplanten Bausteine: „Verpolschutz", „Buck" */
  const titles = plan.blocks.map(b => `${b.block.id} ${b.block.title}`).join(' ').toLowerCase()
  // was eine geltende Antwort schon aufgenommen hat
  for (const f of answers.keys()) if (SAID[f]) for (const s of saidIn(f, text)) { const a = t.indexOf(s.quote); if (a >= 0) used.push([a, a + s.quote.length]) }
  // Verneinungen führen: Was der Nutzer ausschließt, darf nicht im Plan stehen
  const kept: string[] = []
  for (const m of t.matchAll(/(?<![a-zäöüß])(ohne|kein(?:e[nrms]?)?|without|no)\s+(?:(?:ein|zusätzlich|eigen|extra|weiter|extern)[a-zäöü]*\s+)?([a-zäöüß][\wäöüß-]*)/g)) {
    const a = m.index!, b = a + m[0].length, w = m[2], r = reads(w)
    if (hit(used, a, b)) continue
    const names = [...r.f, ...r.x].filter(k => !(k === 'load' && /relais|relay/.test(w))), mcu = /^(?:mikro-?controller|microcontroller|controller|prozessor|esp\w*|arduino)/.test(w), cell = /akku|batterie|lipo/.test(w)
    const there = names.some(k => F(c, k)) || mcu && req.mcu !== 'none' || cell && req.power.source === 'battery' || /relais|relay/.test(w) && block(c, /^relay$/) || !names.length && w.length >= 6 && titles.split(/[^a-zäöüß0-9-]+/).includes(w)
    used.push([a, b])
    if (there) miss.push({ a, b, needs: 'weglassen, im Plan steht es trotzdem' }); else if (names.length || r.m.length || mcu || cell || !empty(w) && !place(w)) kept.push(text.slice(a, b))
  }
  for (const r of RULES) for (const m of t.matchAll(new RegExp(r.re.source, 'g'))) {
    // „Abgastemperatur": das ganze Wort zitieren
    let a = m.index!; const b = a + m[0].length
    while (a > 0 && /[a-zäöüß0-9]/.test(t[a - 1]) && /[a-zäöüß]/.test(t[a])) a--
    if (hit(used, a, b)) continue
    if (negated(a) || r.ok(c, t.slice(a, b))) used.push([a, b]); else { used.push([a, b]); miss.push({ a, b, needs: r.needs }) }
  }
  for (const m of text.matchAll(/[A-Za-zÄÖÜäöüß][A-Za-zÄÖÜäöüß0-9]*(?:-[A-Za-zÄÖÜäöüß0-9]+)*/g)) {
    const a = m.index!, b = a + m[0].length, w = m[0].toLowerCase()
    if (/^(?:nicht|nie|nein|ohne|without|no|kein\w*)$/.test(w) || w === 'not' && /\b(?:the|with|and)\b/.test(t)) continue
    if (/^leds?$/.test(w)) continue   // führt die Regel oben
    if (SOFT.has(w) && !hit(used, a, b)) { soft.push(m[0]); continue }
    if (hit(used, a, b) || empty(w) || /(?<![a-zäöüß])(?:ohne|kein\w*)\s+(?:[\wäöüß-]+\s+)?$/.test(t.slice(Math.max(0, a - 26), a)) || !/^not-|-(?:aus|halt)$/.test(w) && w.split('-').every(x => empty(x) || /^\d+[a-z]{0,2}$/.test(x))) continue
    const inside = w.split('-').filter(x => !empty(x)), ok = (x: string): boolean => {
      if (empty(x) || place(x) || device(x) || x.length >= 4 && titles.includes(x)) return true
      const r = reads(x), served = (k: string) => F(c, k) || (k === 'motor' || k === 'load') && (out(c) || F(c, 'motor') || !!req.esc)
      return r.m.length > 0 || r.f.length + r.x.length > 0 && [...r.f, ...r.x].every(served) || !r.f.length && !r.x.length && r.k
    }
    if (ok(w) || inside.length > 0 && inside.every(ok)) continue
    const pre = t.slice(Math.max(0, a - 34), a), noun = /^[A-ZÄÖÜ]/.test(m[0]) || !mixed && /(?<![a-zäöüß])(?:eine?[mnrs]?|de[rmns]|die|das|im|am|ins|fürs|pro|per|mein\w*|unser\w*)\s+$/.test(pre), post = text.slice(b)
    // Beiwort vor einem Hauptwort („digitalen Eingängen"): Das Hauptwort trägt die Forderung
    if (!noun && /e[nrsm]?$/.test(w) && /^\s+[A-ZÄÖÜ][a-zäöüß]/.test(post)) { soft.push(m[0]); continue }
    // „300 m entfernt": gehört zur Zahl davor, die schon geführt wird
    if (!noun && used.some(([x, y]) => y <= a && a - y <= 1 && /^\d.*(?:m|meter)$/.test(t.slice(x, y)))) continue
    // „im Bienenstock", „für die Schildkröte": Ort oder Zweck. „bei Regen" ohne Artikel ist eine Bedingung und bleibt.
    if (noun && /(?<![a-zäöüß])(?:(?:im|am|ins|aufs|fürs|vorm)|(?:in|an|bei|neben|hinter|unter|über|auf|vor|für)\s+(?:de[rnm]|die|das|einem|einer|einen|ein|eine|meine?[mnr]?|unsere?[mnr]?))\s+(?:[a-zäöüß]+e[nrsm]?\s+)?$/.test(pre)) { soft.push(m[0]); continue }
    // „Eingänge für Lichtschranken": Das Gerät hängt außen, sein Anschluss ist gebaut
    if (noun && (F(c, 'inputs') || out(c)) && /(?:eing[aä]ng|ausg[aä]ng|anschl[uü]ss|klemme|stecker)[a-zäöü]*\s+für\s+[^.;,]{0,20}$/.test(pre)) { soft.push(m[0]); continue }
    // Name des Geräts am Anfang, dessen Aufgabe danach beschrieben wird: „Kühlbox, die …", „Kaminofen: …", „Der Rasenmäher soll …"
    if (noun && /^\s*(?:(?:der|die|das|eine?|meine?)\s+)?$/i.test(text.slice(0, a)) && /^(?:\s*:|,\s*(?:der|die|das|welche[rs]?|mit de[rm]|bei de[rm])\s|\s+(?:soll|muss)\s)/.test(post)) { soft.push(m[0]); continue }
    // Ein Ding, das weder dazukommen soll („mit Kurbel", „und Befeuchter") noch in einer Bedingung steht, benennt in einem Wunsch mit erkannter
    // Aufgabe die Maschine oder den Einsatz („Rührwerke mit 12-V-Motoren"). Es steht bei den Annahmen. Verben und Wünsche ohne Aufgabe bleiben offen.
    const clause = t.slice(0, a).split(/[.;,:!?]\s/).at(-1)!
    if (noun && task && !/(?:mit|und|oder|plus|sowie|samt|inklusive|inkl\.?|dazu|auch|noch|,)\s+(?:(?:eine?[mnrs]?|de[rmn]|die|das|zwei|drei|vier|\d+)\s+)?(?:[a-zäöüß]+e[nrsm]?\s+)?$/.test(t.slice(0, a)) && !/(?<![a-zäöüß])(?:wenn|falls|sobald|solange|bis|nach|ob|bevor|beim?|wann|wie|damit|ohne)(?![a-zäöüß])/.test(clause)) { maybe.push({ a, b, word: m[0] }); continue }
    miss.push({ a, b })
  }
  // Steht im selben Satzteil etwas Offenes („einer Linie folgen"), gehört das Ding dazu
  const part = (a: number) => t.slice(0, a).split(/[.;,:!?]\s/).length
  for (const x of maybe) if (miss.some(m => !m.needs && part(m.a) === part(x.a) || m.b < x.a && x.a - m.b < 8)) miss.push({ a: x.a, b: x.b }); else soft.push(x.word)
  // Nachbarn in derselben Teilaussage ergeben ein Zitat
  miss.sort((x, y) => x.a - y.a)
  const open: Unheard[] = []
  for (let i = 0; i < miss.length; i++) {
    const { a } = miss[i]; let { b, needs } = miss[i]
    // zwei verschiedene Forderungen („piept und blinkt") bleiben zwei Einträge
    while (i + 1 < miss.length && (!needs || !miss[i + 1].needs || needs === miss[i + 1].needs) && /^[^.;,:!?]{0,24}$/.test(text.slice(b, miss[i + 1].a))) { b = Math.max(b, miss[++i].b); needs ??= miss[i].needs }
    const quote = text.slice(a, b).trim(); if (!open.some(o => o.quote === quote)) open.push({ quote, ...(needs ? { needs } : {}) })
  }
  return { open, soft: [...new Set(soft)], kept: [...new Set(kept)] }
}

// ---------- Zuordnungen des Assistenten ----------
/** Aufforderung für die Antwort von plan_design */
export const unassignedText = (l: readonly Unheard[]): string => l.length ? `Nicht zugeordnet (coverage.unassigned): ${l.map(u => `„${u.quote}"`).join(', ')}. Zu jedem Eintrag erst entscheiden: Gehört es auf die Platine, mit answers oder requirements ergänzen (needs sagt, was es braucht). Sonst plan_design mit wish_notes [{quote, as: umgesetzt (mit block) | geht_nicht | unwichtig, reason}]; im Zweifel den Nutzer fragen. ` : ''
const KEY = 'note:'
export const isNote = (field: string): boolean => field.startsWith(KEY)
const flat = (s: string) => s.toLowerCase().replace(/[„“”"'»«.,;:!?]/g, '').replace(/\s+/g, ' ').trim()
/** Zuordnungen zu den gemerkten Antworten eines Wunsches legen; Rückgabe: was nicht zu gebrauchen war */
export function storeNotes(answers: Map<string, string>, notes: readonly unknown[]): string[] {
  const bad: string[] = []
  for (const n of notes) {
    const x = n as Partial<WishNote>, q = typeof x?.quote === 'string' ? flat(x.quote) : ''
    if (!q || !['umgesetzt', 'geht_nicht', 'unwichtig'].includes(x.as as string)) bad.push('wish_notes braucht quote und as (umgesetzt, geht_nicht oder unwichtig).')
    else if (typeof x.reason !== 'string' || x.reason.trim().length < 5) bad.push(`„${x.quote}": Begründung (reason) fehlt.`)
    else if (x.as === 'umgesetzt' && !x.block) bad.push(`„${x.quote}": „umgesetzt" braucht block, die Kennung eines Bausteins aus blocks.`)
    else answers.set(KEY + q, JSON.stringify({ quote: x.quote, as: x.as, reason: x.reason.trim().slice(0, 200), ...(x.block ? { block: String(x.block) } : {}) }))
  }
  return bad
}
export const notesOf = (answers: ReadonlyMap<string, string>): WishNote[] => [...answers].filter(([k]) => isNote(k)).map(([, v]) => JSON.parse(v) as WishNote)
/** Bausteine, die nur versorgen oder rechnen: Sie leisten nie, wofür ein eigenes Teil nötig wäre */
const BASE = /^(?:usbc|pwr_in|protect|tvs|revpol|bat_|j_bat|buck|ldo|vsys|loadcap|esp32|esp8266|pico|atmega|stm32|lipo)/
/** Zuordnungen anwenden: abgelehnte bleiben offen, mit Grund */
export function settle(open: readonly Unheard[], notes: readonly WishNote[], plan: DesignPlan): { open: Unheard[]; settled: WishNote[] } {
  const left: Unheard[] = [], settled: WishNote[] = []
  for (const u of open) {
    const q = flat(u.quote), n = notes.find(x => flat(x.quote) === q) ?? notes.find(x => { const y = flat(x.quote); return y.length >= 4 && (q.includes(y) || y.includes(q)) })
    if (!n) { left.push(u); continue }
    if (u.needs?.startsWith('Nachweis')) { left.push({ ...u, rejected: 'Eigenschaft mit Sicherheitsbezug: entscheidet der Nutzer mit Begründung (accept_warning)' }); continue }
    const b = n.as === 'umgesetzt' ? plan.blocks.find(b => b.block.id === n.block || b.block.title === n.block) : undefined
    if (n.as === 'umgesetzt' && !b) left.push({ ...u, rejected: `Baustein „${n.block}" ist nicht im Plan` })
    else if (b && u.needs && BASE.test(b.block.id)) left.push({ ...u, rejected: `„${b.block.title}" leistet das nicht, nötig: ${u.needs}` })
    else settled.push({ ...n, quote: u.quote })
  }
  return { open: left, settled }
}
