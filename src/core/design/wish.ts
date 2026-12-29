// Ehrliche Abdeckung: Jedes Hauptwort, jede Typnummer und jede Zahl mit Einheit aus dem Wunsch ist umgesetzt, angenommen
// oder offen – nichts verschwindet still. coverage() in requirements.ts zählt die erkannten Funktionen; hier steht, was der
// Parser gar nicht verbraucht hat. Zu jedem offenen Punkt gehört der Weg, ihn von Hand zu bauen.
import { NOT_POSSIBLE, isRated, kiloVolts, thousands } from './division'
import { dropLater } from './countOrder'
import { unitDigits } from './numberWords'
import { controllerInText, coverage, LIMITS, loadLimit, parseRequirements, type Coverage, type Requirements } from './requirements'
import { VNH5019 } from './bridge'
import { SENSE_MAX_A } from './sense'
import { IO_IDS, IO_NAMES, ioCount } from './io'
import { DRV8871, motorRunAmps } from './modules'
import { controllerById, findController } from './controllers'
import type { DesignPlan } from './plan'
import { builtFacts, relayPlanned } from './built'
import { ambientSaid, DEVICES, handFor, openFromAnswers, wantsFromAnswers } from './questions'
import { CERTIFIED, CUT, CUT_LOOSE, EMERGENCY, EXPLOSION, REDUNDANT } from './safety'
import { stripIn } from './pixels'
import { ntcGap, sourceNeed } from './functions'
import { notesOf, settle, sounder, unheard, type Unheard } from './unheard'
import type { Board } from '../model'

export type WishState = 'umgesetzt' | 'angenommen' | 'offen'
export interface WishItem { what: string; state: WishState; why?: string; hand?: string; /** gehört zu keinem Baustein: Pflichtfrage */ unknown?: boolean; /** nur ein Wort, das niemand ausgewertet hat – oft Ort oder Zweck */ word?: boolean; /** was dieser Satzteil auf der Platine bräuchte */ needs?: string; /** Ortsangabe */ place?: boolean; /** eingehaltene Verneinung („ohne Display") */ kept?: boolean; /** genannter Strom (A) oder genannte Spannung (V), die nichts auf der Platine erfüllt: sperrt die Freigabe */ unmet?: 'A' | 'V' }
interface Ctx { t: string; req: Requirements; plan: DesignPlan; board?: Board; answers: ReadonlyMap<string, string> }
type Verdict = Omit<WishItem, 'what'>
interface Concept { re: RegExp; what: string; /** ohne Ergebnis bleibt die Stelle für die folgenden Erkenner frei */ loose?: true; /** ohne diesen Punkt fehlt der Zweck der Platine: Pflichtfrage */ unknown?: boolean; check: (c: Ctx, word: string) => Verdict & { what?: string } | undefined }

const yes = (why?: string): Verdict => ({ state: 'umgesetzt', ...(why ? { why } : {}) })
const taken = (why: string): Verdict => ({ state: 'angenommen', why })
const open = (why: string, hand: string): Verdict => ({ state: 'offen', why, hand })
const has = (c: Ctx, ...ids: string[]) => c.plan.blocks.some(b => ids.includes(b.block.id))
const PART = 'search_library, mit schematic_apply setzen und nach Datenblatt verdrahten, dann place_parts, route_all.'

/** Was wirklich auf der gebauten Platine ist (Löcher, Prüfpunkte, freie Texte) – gilt mehr als jede Absicht */
export function onBoard(b: Board | undefined): { holes: number; testPoints: number; texts: number } {
  if (!b) return { holes: 0, testPoints: 0, texts: 0 }
  const holes = b.footprints.filter(f => !f.pads.some(p => p.net > 0) && f.pads.some(p => p.type === 'np_thru' || p.type === 'thru') && Math.max(...f.pads.map(p => p.drill?.d ?? 0)) >= 2 && f.pads.length <= 9).length
  return { holes, testPoints: b.footprints.filter(f => f.role === 'test').length, texts: b.texts.length }
}

const MOTORS = ['motor', 'motor_1', 'motor_hv', 'motor_big', 'motor_ls']
/** Gehört nicht auf diese Platine: steht in der Aufteilung unter „geht nicht", nie unter „ergänzen" */
const never = (t: string) => `${NOT_POSSIBLE}: ${t}`
/** Geht es um den Schutz von Menschen? „zertifiziertes Funkmodul" und „redundante Speicherung" nicht */
const SAFETY = /sicherheits|\bsil\s?-?[1-4]\b|13849|13850|61508|62061|60204|fehlersicher|fail-?\s?safe/
const EXTERN = never('Sicherheitsrelais oder Schütz außen in die Zuleitung der Antriebe setzen; ein eigener Öffner des Not-Aus-Tasters schaltet es direkt, ohne die Platine.')
/** Gefahr für Menschen im Spiel: Not-Aus oder Motor */
const danger = (c: Ctx) => EMERGENCY.test(c.t) || has(c, 'estop', ...MOTORS)
const cutOff = (c: Ctx) => open('der Not-Aus sperrt nur die Steuereingänge, die Treiber bleiben an der Versorgung', EXTERN)
const side = (what: string, hand: string, why = 'nicht nachgewiesen') => ({ what: `Nachweis ${what}`, ...open(why, hand) })
const CONCEPTS: Concept[] = [
  // Sicherheitsforderungen zuerst: Kein anderer Erkenner darf sie für erfüllt halten (safety.ts)
  { re: CUT, what: 'Sichere Trennung der Versorgung', check: c => danger(c) ? cutOff(c) : has(c, 'relay') ? { what: 'Stromlos schalten', ...yes('Relaiskontakt') } : side('der Stromlosigkeit', 'Relais oder Trennschalter in die Zuleitung setzen.', 'ein Halbleiterschalter sperrt, trennt aber nicht') },
  { re: CUT_LOOSE, what: 'Sichere Trennung der Versorgung', loose: true, check: (c, w) => EMERGENCY.test(c.t) || has(c, 'estop') ? cutOff(c) : /^sicher/.test(w) && danger(c) ? side('der sicheren Abschaltung', EXTERN, 'die Endstufe schaltet über die Firmware ab') : undefined },
  { re: CERTIFIED, what: 'Zertifizierte Sicherheitsfunktion', check: c => danger(c) ? open('BoardLab baut keine zertifizierte Sicherheitsfunktion', never('Zugelassenes Sicherheitsrelais oder Sicherheitssteuerung außen verwenden.')) : side('der Zertifizierung', SAFETY.test(c.t) ? never('Prüfstelle oder zugelassene Fertiggeräte einplanen.') : 'Prüfstelle oder zugelassene Fertiggeräte einplanen.') },
  { re: REDUNDANT, what: 'Redundante Sicherheitsfunktion', check: c => danger(c) ? open('alles ist einkanalig aufgebaut', never('Zugelassenes zweikanaliges Sicherheitsrelais außen verwenden.')) : side('der Ausfallsicherheit', SAFETY.test(c.t) ? never('Zweiten, unabhängigen Weg außen vorsehen.') : 'Zweiten, unabhängigen Weg vorsehen.', 'alles ist einkanalig aufgebaut') },
  { re: EXPLOSION, what: 'Explosionsschutz', check: () => open('nur zugelassene Geräte dürfen in diese Umgebung', never('Platine außerhalb des Bereichs anbringen und zugelassene Barrieren verwenden.')) },
  { re: /kurzschluss-?(?:fest|sicher|geschützt|schutz)\w*/g, what: 'Kurzschlussschutz', check: c => /akku|batterie/.test(c.t) && has(c, 'bat_guard', 'bat_fuse') ? yes('Sicherung oder Zellenschutz am Akku') : side('der Kurzschlussfestigkeit', 'Je Ausgang eine Sicherung passend zur Leitung setzen; die Belastungsprobe rechnet den Kurzschluss.') },
  { re: /(?:befestigungs|montage|schraub)l[oö]ch\w*|(?:befestigungs)?bohrung\w*|\bm[2-5]\b(?:[- ]?(?:löcher|loch|schrauben?|bohrung\w*))?/g, what: 'Befestigungslöcher', check: c => onBoard(c.board).holes >= (c.req.board.holes?.n || 2) ? yes(`${onBoard(c.board).holes} auf der Platine`) : open(c.board ? `auf der Platine sind ${onBoard(c.board).holes || 'keine'}` : 'nach dem Bau prüfen', 'add_hole mit size "M3" und corners 4 (Abstand der Lochmitten vom Rand in mm).') },
  { re: /(?:prüf|test|mess)punkt\w*|test[- ]?points?/g, what: 'Prüfpunkte', check: c => onBoard(c.board).testPoints ? yes(`${onBoard(c.board).testPoints} gesetzt`) : open('noch nicht gesetzt', 'Nach dem Bau add_test_point für jede Versorgung, GND und wichtige Signale.') },
  { re: /beschriftung\w*|beschriftet\w*|aufdruck\w*|\blogo\b|version\s*\d+(?:[.,]\d+)?/g, what: 'Beschriftung', check: c => onBoard(c.board).texts ? taken('Texte sind auf der Platine – Wortlaut prüfen') : open('noch kein Text auf der Platine', 'Im BoardLab-Fenster Text auf die Lage F.SilkS setzen.') },
  { re: /tiefentlad\w*|unterspannungsabschalt\w*|schutzschaltung\w*|zellenschutz\w*|\bbms\b|dw01\w*/g, what: 'Tiefentladeschutz', check: c => has(c, 'bat_guard') ? yes('Zellenschutz DW01A') : open('kein Zellenschutz im Plan', 'Zelle mit eingebauter Schutzschaltung verwenden.') },
  { re: /strom-?mess\w*|strom\s+messen|\bina\d{3}\w*|energiemess\w*|leistungsmess\w*|stromsensor\w*/g, what: 'Strommessung', check: c => has(c, 'isense') ? yes('Messwiderstand und Messbaustein in der Versorgung') : open('nicht vorgesehen (nur bei Versorgung über die Klemme)', 'INA219 mit Messwiderstand in die Plusleitung setzen und an SDA/SCL legen, oder ein fertiges INA219-Modul am I²C-Stecker verwenden.') },
  { re: /not-?\s?(?:aus|halt|stopp?)(?![a-zäöüß])|e-?stop\b|emergency[- ]stop|pilztaster\w*|not-?taster\w*/g, what: 'Not-Aus-Eingang', check: c => has(c, 'estop') ? yes('eigener Eingang') : open('fehlt im Baukasten', never('Der Not-Aus gehört in die Versorgung der Antriebe und muss sie ohne Firmware trennen (Schütz oder Sicherheitsrelais außen); zusätzlich ein Eingang als Meldung an den Controller.')) },
  { re: /ohne\s+(?:zu\s+|eigene?s?\s+)?(?:programmier\w*|firmware|software|coden|code\b)|nichts\s+programmier\w*|nicht\s+programmier\w*/g, what: 'Betrieb ohne Programmieren', check: c => c.req.mcu === 'none' ? yes('kein Controller auf der Platine') : open('der Controller tut ohne eigene Firmware nichts', 'Schaltung ohne Controller planen (requirements mcu none) oder dem Nutzer sagen, dass eine Firmware aufgespielt werden muss.') },
  { re: /(?:temperatur\w*\s+(?:mit|über|per)\s+(?:einem\s+)?)?(?:\bntc\b(?:[\s-]*\d+\s?k\w*)?|thermistor\w*|\bpt-?\s?1000?\b|kaltleiter\w*|heißleiter\w*)/g, what: 'NTC-Eingang', check: c => { const g = ntcGap(c.plan, c.req.ntcOhm); return g ? open(g.what.replace(/^NTC-Eingang /, ''), g.how) : has(c, 'ntc_in') ? yes(`Spannungsteiler am ADC-Pin${c.req.ntcBeta ? `, B-Wert ${c.req.ntcBeta} in die Firmware eintragen` : ''}`) : open('fehlt im Baukasten', 'NTC mit 10 kΩ als Teiler zwischen 3,3 V und GND, 100 nF, an einen ADC-Pin. ' + PART) } },
  { re: /drehgeber\w*|encoder\w*|inkrementalgeber\w*/g, what: 'Drehgeber', check: c => has(c, 'encoder') ? yes('Eingänge A und B') : open('fehlt im Baukasten', 'Zwei Eingänge mit 10 kΩ Pull-up und 10 nF, dazu ein Tastereingang. ' + PART) },
  { re: /(?:pc-?)?lüfter\w*[^.;,]{0,14}(?:4|vier)[- ]?(?:pol|pin)\w*|(?:4|vier)[- ]?(?:pol|pin)\w*[^.;,]{0,14}lüfter\w*/g, what: '4-poliger Lüfteranschluss mit PWM und Tacho', check: c => has(c, 'fan4') ? yes() : open('fehlt im Baukasten; ein Lastausgang taktet nur die Versorgung', 'Vierpolige Stiftleiste: Masse, 12 V, Tacho mit Pull-up, PWM 25 kHz über Open-Drain. ' + PART) },
  { re: /zündung\w*|klemme\s?15|\bkl\.?\s?15\b/g, what: 'Zündungseingang', check: c => has(c, 'input') ? yes('über einen Schalteingang') : open('kein Eingang eingeplant', 'requirements extras inputs, counts.input 1: ein Eingang für 12-V-Signale.') },
  { re: /\bpotis?\b|potentiometer\w*|potenziometer\w*|dreh-?(?:regler|kn[oö]pf)\w*|schieberegler\w*/g, what: 'Potentiometer-Eingang', check: c => has(c, 'ana_in') ? yes('Analogeingang') : has(c, 'encoder') ? yes('Drehgeber') : open('Analogeingang dafür fehlt im Baukasten', 'Poti (10 kΩ) zwischen 3,3 V und GND, Schleifer mit 100 nF an einen freien ADC-Pin. ' + PART) },
  { re: /\b(?:mikro|modellbau)?-?servos?\b|servomotor\w*/g, what: 'Servo-Anschlüsse', check: () => open('fehlen im Baukasten', 'Je Servo eine 3-polige Stiftleiste (Signal, 5 V, GND) und ausreichend 5-V-Strom vorsehen. ' + PART) },
  { re: /usb-?\s?hub\w*/g, what: 'USB-Hub', unknown: true, check: () => open('Hub-Baustein fehlt im Baukasten', 'Hub-IC (z. B. USB2514B) mit Quarz und Buchsen nach Datenblatt setzen, Datenleitungen als Paar (set_net_rules). ' + PART) },
  { re: /\buhr\b|uhrzeit\w*|echtzeituhr\w*|\brtc\b|ds3231|zeitstempel\w*/g, what: 'Uhrzeit', check: c => c.answers.has('anzeige.uhrzeit') && (has(c, 'i2c') || c.req.features.includes('wifi')) || c.req.features.includes('wifi') ? taken('aus dem Netz über WLAN oder Uhrenmodul am I²C-Stecker (Firmware)') : has(c, 'i2c') ? taken('Uhrenmodul am I²C-Stecker') : open('keine Zeitquelle eingeplant', 'Uhrenmodul (DS3231) am I²C-Stecker oder Zeit über WLAN.') },
  { re: /wecker\w*|alarm\w*(?:\s+schl(?:agen|ägt))?|piepser\w*|piezo\w*/g, what: 'Signalton', check: c => sounder(c) || /wecker/.test(c.t) && has(c, 'lowside', 'highside') ? taken('Summer an einem Lastausgang') : open('kein Ausgang für einen Signalgeber', 'place_block "lowside" und einen aktiven Summer anschließen.') },
  { re: /hutschiene\w*/g, what: 'Hutschiene', check: () => open('Halter und Gehäusemaß sind nicht ausgelegt', 'Platinenmaß an das Hutschienengehäuse anpassen (set_outline), Klemmen an die langen Kanten.') },
  { re: /wasserdicht\w*|wetterfest\w*|(?:spritz)?wasser-?(?:fest|geschützt|schutz)\w*|spritzwasser\w*|(?:feuchte|feuchtigkeits|staub)-?(?:fest|geschützt|schutz|dicht)\w*|\bip\s?[4-6]\d\b|im freien|draußen|außenbereich\w*|outdoor/g, what: 'Einsatz draußen', check: () => open('Feuchteschutz ist Sache des Gehäuses', 'Dichtes Gehäuse und Schutzlack vorsehen, Temperaturbereich der Bauteile prüfen.') },
  { re: /(?:potential|potenzial)frei\w*|galvanisch\w*\s+getrennt\w*|galvanische\s+trennung/g, what: 'Galvanische Trennung', check: c => dryOnly(c.t) && (has(c, 'relay') || c.req.extras?.includes('inputs')) ? yes([has(c, 'relay') ? 'Relaiskontakte auf der Platine' : '', c.req.extras?.includes('inputs') ? 'Eingang für einen trockenen Kontakt' : ''].filter(Boolean).join(', ')) : has(c, 'relay') && !/eing[aä]ng\w*|\bbus\b|\bcan\b|rs-?485/.test(c.t) ? yes('Relaiskontakte auf der Platine') : c.req.extras?.includes('inputs') && !has(c, 'di_feed') ? taken('nur die Eingänge haben Optokoppler – Abstände auf der Platine prüfen') : c.req.extras?.includes('inputs') ? open('die Eingänge haben Optokoppler, werden aber von der Platine gespeist', 'Eingänge aus einer eigenen, getrennten Quelle speisen und die gemeinsame Masse auftrennen.') : open('nicht vorgesehen', 'Ausgänge über externe Relais trennen; Bus: isolierten Transceiver setzen. ' + PART) },
  { re: /drehzahl\w*[^.;,]{0,18}(?:nach|abhängig|regel|steuer|einstell|(?:mit|über|per)(?=\s+(?:dem\s+|einem\s+)?(?:poti|dreh|handy)))\w*|(?:regel|steuer|einstell)\w*[^.;,]{0,18}drehzahl\w*/g, what: 'Drehzahl stellen', check: c => c.req.features.includes('motor') || c.req.pwm || has(c, 'fan4') ? taken('über PWM in der Firmware') : open('kein PWM-fähiger Ausgang vorgesehen', 'plan_design mit requirements pwm true.') },
  { re: /drehzahl\w*/g, what: 'Drehzahl', check: c => has(c, 'fan4') ? yes('Tacho am 4-poligen Lüfteranschluss') : c.req.features.includes('motor') || c.req.pwm ? taken('über PWM in der Firmware') : has(c, 'signal') ? yes('Signaleingang') : open('kein Eingang und kein Ausgang dafür', 'Signaleingang ergänzen (suggest_design, pick "signal").') },
  { re: /\bfliegen\b|flugfähig\w*|\bfliegt\b/g, what: 'Flugfähigkeit', check: () => open('Schub, Gewicht und Regelung kann BoardLab nicht nachweisen', 'Schub der Motoren gegen Gesamtgewicht rechnen (Richtwert: mindestens doppelter Schub), Firmware mit Lageregelung verwenden.') },
  { re: /\bservice-?life|laufzeit\w*|(?:\d+|ein(?:e|en)?|zwei|drei|halbes?)\s+(?:jahre?n?|monate?n?|wochen?|tage?n?)\b(?:\s+(?:laufen|halten|durchhalten|betrieb))?/g, what: 'Laufzeit', check: () => taken('nur geschätzt (runtime), am Muster messen') },
  { re: /garagentor\w*|torantrieb\w*|toröffner\w*|rolll?ad\w*|jalousie\w*|markise\w*|türöffner\w*|haustür\w*[^.;,]{0,20}öffn\w*/g, what: 'Antrieb ansteuern', check: c => has(c, ...MOTORS) ? yes('über Motortreiber') : has(c, 'relay') ? yes('über Relaiskontakt') : has(c, 'lowside', 'highside') ? yes('über Lastausgänge') : open('kein Ausgang eingeplant', 'place_block "lowside" ergänzen und ein externes Relais anschließen.') },
  { re: /bodenfeuchte\w*/g, what: 'Bodenfeuchtefühler', check: c => has(c, 'ana_in') ? yes('Analogeingang je Fühler') : has(c, 'i2c') ? taken('Fühler mit I²C am gemeinsamen Stecker') : open('kein Anschluss eingeplant', 'I²C-Fühler: place_block "i2c"; analoge Fühler: ADC-Pin mit 1 kΩ und 100 nF.') },
  { re: /drohnen?\b|(?:quad(?:ro)?|hexa|okto|octo|tri|multi)[ck]opter\w*/g, what: 'Drohne: Motoren', check: c => has(c, ...MOTORS) ? yes('Motorstufe') : has(c, 'j_esc1') ? yes('Anschlüsse für fertige ESC; der Motorstrom läuft nicht über die Platine') : open('keine Motorstufe im Plan', 'place_block "lowside" je Bürstenmotor oder Stiftleiste für fertige ESC.') },
  { re: /bus-?schutz\w*/g, what: 'Busschutz', check: c => c.req.extras?.includes('busprotect') ? undefined : open('ohne CAN oder RS-485 nicht eingesetzt', 'Bus im Wunsch nennen.') },
  { re: /\bpico\b/g, what: 'Pico', check: c => /^pico/.test(c.req.mcu) ? undefined : open('gemeint ist wohl der Raspberry Pi Pico – Controller noch nicht entschieden', 'answers {"mcu": "Raspberry Pi Pico"}') },
  { re: /relais\w*/g, what: 'Relais', check: c => has(c, 'relay') ? yes('auf der Platine') : !has(c, 'lowside', 'highside') ? undefined : /auf der platine/.test(c.answers.get('relais.ort') ?? '') ? open('neben anderen Lasten nur als Lastausgang gebaut', 'place_block "relay" je Relais ergänzen oder die Relais außen anschließen.') : taken('extern an den Lastausgängen, nicht auf der Platine') },
  { re: /wandladegerät\w*|ladegerät\w*|\blader\b/g, what: 'Laden', check: c => has(c, 'lipo') ? yes('Laderegler mit Lastpfad für eine Li-Ion-Zelle, höchstens 0,5 A') : open('kein Laderegler im Plan', 'place_block "lipo" ergänzen.') },
  { re: /lastabwurf|load[- ]?dump|\bkfz\b|(?<![\wäöüß-])auto\b|fahrzeug\w*|bordnetz\w*|\b[pl]kw\b/g, what: 'Betrieb im Fahrzeug', check: c => /nein/.test(c.answers.get('bus.fahrzeug') ?? '') ? taken('laut Antwort nicht im Fahrzeug') : open('Lastabwurf, Ruhestrom und Temperatur sind nicht nachgewiesen', 'Eingang mit 40-V-festem Regler und starker TVS auslegen, Ruhestrom messen.') }
]

/** Wörter ohne eigene Forderung an die Schaltung: Umgangssprache, Zweck, Ort, allgemeine Technik */
const FILLER = new Set(('platine platinen leiterplatte board pcb projekt entwurf schaltung gerät geräte ding teil sache idee wunsch bitte danke hallo steuerung regelung ansteuerung servus hallo grüezi moin sommer winter nacht laden meldung befehl zoll hardware ganze zurück slave master anbindung home assistant dutzend system modul version prototyp hobby bastelprojekt lösung ' +
  'haus wohnung wohnzimmer schlafzimmer küche bad keller werkstatt garten balkon büro zimmer raum garage auto fahrrad kinderzimmer flur dach pflanze pflanzen blumen kind kinder freund frau mann eltern oma opa hund katze ' +
  'handy smartphone app browser internet netz netzwerk heimnetz cloud computer rechner laptop pc daten datenlogger werte wert anzeige status betrieb funktion funktionen verbindung schnittstelle anschluss anschlüsse stecker klemme klemmen kabel leitung draht ' +
  'spannung strom leistung versorgung stromversorgung netzteil akku batterie zelle zellen eingang eingänge ausgang ausgänge kanal kanäle pin pins signal signale größe breite höhe länge gewicht farbe form ' +
  'temperatur feuchte luftfeuchte luftdruck wetter messung genauigkeit zeit stunde minute sekunde jahr monat tag woche mal stück anzahl kosten preis budget euro geld qualität ' +
  'mikrocontroller controller prozessor chip firmware software programm code esp arduino hersteller fertigung bestückung jlc jlcpcb smd tht bauteil bauteile lagen lage lötstopp grün schwarz weiß blau rot ' +
  'steckdose schaltschrank hutschiene gehäuse schrank wand decke tür fenster motor motoren led leds licht streifen lampe lampen taster knopf schalter sensor sensoren fühler relais ventil ventile pumpe lüfter bus knoten usb wlan bluetooth funk ' +
  'verstärker lautsprecher musik ton bluetooth-lautsprecher regler wandler treiber motortreiber lader ladegerät leser karte karten station bewässerung drohne logger erstelle erstell mach baue bau brauche kannst könntest möchte hätte würde soll sollte will alle alles möglichst ' +
  'entscheide selbst einfach klein kleine kleiner groß drehzahl dimmer steuern schalten messen laufen halten fliegen').split(/\s+/))
const LOWER_SKIP = /^(?:eine?[mnrs]?|nem|ner|nen|ne|mein\w*|dein\w*|sein\w*|der|die|das|dem|den|des|und|oder|mit|für|zum|zur|vom|von|auf|aus|bei|über|übers|unter|damit|dass|wenn|dann|auch|noch|mal|was|wie|gut|gute[nrs]?|neue?[nrs]?|alte?[nrs]?|schöne?[nrs]?|einfache?[nrs]?|günstige?[nrs]?|kleine?[nrs]?|große?[nrs]?|passende?[nrs]?|eigene?[nrs]?|paar|beide\w*|mehrere\w*|viele\w*|bisschen|zwei|drei|vier|fünf|sechs|acht|zehn|sich|nicht|kein\w*|ohne|ganz|sehr|etwas|irgend\w*|alles|kann|geht|gehen|the|and|with|for|board)$/

/** Eigenschaftswörter („4 unabhängige Kanäle", „gemeinsame") sind keine Bauteile */
const ADJ = /(?:ig|lich|isch|sam|bar|ell|los|iv|haft|fach|abel|förmig|polig|lagig)(?:e[nrsm]?)?$/
/** Bauteilfamilien: Typnummer im Wunsch → womit die Bausteine dieselbe Aufgabe lösen */
const FAMILIES: [RegExp, RegExp][] = [
  [/ina\d{3}\w*|acs7\d\d\w*/, /^INA\d/i], [/ch34\d\w*|cp210\d\w*|ft23\d\w*|pl2303\w*/, /^CH34/i], [/tja\d{4}\w*|mcp25[56]\d\w*|sn65hvd\d*\w*/, /HVD23\d/i], [/max\d*485\w*|max348\d\w*|sp3485\w*|sn75176\w*/, /3485|SP485|MAX/i],
  [/bm[ep]\d{3}\w*|sht\d\d\w*|dht\d\d|aht\d\d/, /^BM[EP]\d/i], [/mpu-?\d{4}\w*|icm-?\d{5}\w*|bmi\d{3}\w*|lsm6\w+|qmi8658\w*/, /^LSM6/i], [/tp4056\w*|mcp7383\d\w*|bq2\d{4}\w*|tp5100/, /^(?:MCP738|BQ2|TP4)/i],
  [/drv8\d{3}\w*|l29[38]\w*|tb6612\w*|vnh\d{4}\w*|bts7960\w*/, /^(?:DRV8|VNH)/i], [/lm2596\w*|mp1584\w*|mp2307\w*|ap632\d\d\w*|tps5\d{4}\w*|lmr\d{5}\w*/, /^(?:AP632|TPS5|LMR)/i], [/ams1117\w*|ld1117\w*|ap2112\w*|me6211\w*|xc6206\w*|ht7333\w*/, /1117|AP2112|ME6211|XC6206|HT73|TLV7/i],
  [/ir[lf]z?\d{2,4}\w*|ao3\d{3}\w*|si2302\w*|bss138|2n700\d/, /^(?:AO3|SQD|SUD|IRL|SI2)/i], [/ltv-?8\d\d\w*|pc817\w*|el817\w*|tlp\d{3}\w*/, /LTV|PC817|EL817|TLP/i]
]
/** Bauteile, die der Baukasten nicht kennt und die sonst nur als „nicht ausgewertetes Wort" untergingen */
const PARTS = /\b(?:(?:mems-?)?mikrofon\w*|mikro\b(?!-)|kamera(?!-?\s?(?:slider|schlitten|schiene|dolly|stativ|halter|arm|wagen|kran|fahrt))\w*|lautsprecher\w*|tastenfeld\w*|tastatur\w*|keypad\w*|joystick\w*|schieberegler\w*|(?:dreh)?encoder\w*|drehgeber\w*|ultraschall\w*|lidar\w*|laser\w*|lichtschranke\w*|lichtsensor\w*|helligkeitssensor\w*|fotodiode\w*|photodiode\w*|fototransistor\w*|\bldr\b|bewegungsmelder\w*|\bpir\b|radarsensor\w*|gassensor\w*|co2-?sensor\w*|wägezelle\w*|dehnungsmess\w*|thermoelement\w*|pt100\w*|pt1000\w*|gps\w*|gsm\w*|lte-?modul\w*|simkarte\w*|sim-karte\w*|fingerabdruck\w*|infrarot\w*|vibrationsmotor\w*|elektromagnet\w*|solarzelle\w*|solarmodul\w*|knopfzelle\w*|eeprom\w*|summer\b|buzzer\w*)/g
const num = (s: string) => parseFloat(s.replace(',', '.'))
const near = (a: number | undefined, b: number, tol = 0.02) => a !== undefined && Math.abs(a - b) <= Math.max(1e-6, Math.abs(b) * tol)
const EIN: Record<string, number> = { ein: 1, eine: 1, einen: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10 }

/** Zahl mit Einheit: gehört sie zu einem Wert der Anforderungen? */
function numberState(v: number, unit: string, around: string, c: Ctx, rated = false): Verdict {
  const r = c.req, u = unit.toLowerCase(), p = r.power, nom = p.source === 'usb' ? 5 : p.source === 'battery' ? 3.7 : (p.vMin + p.vMax) / 2
  const miss = (k: 'A' | 'V', why: string, hand: string): Verdict => ({ ...open(why, hand), unmet: k })
  const HAND = 'Wert prüfen und Bauteil oder Regel von Hand anpassen (set_part_fields, set_net_rules).'
  if (u === 'kv' && !kiloVolts(String(v), around)) return taken('Drehzahlkonstante des Motors')
  if (/^(?:k?v|volt)$/.test(u) && rated && (v > 60 || u === 'kv')) return taken('Spannungsfestigkeit, keine Versorgung')
  if (/^(?:k?v|volt)$/.test(u)) {
    if (v > 60 || u === 'kv' && v > 0.06) return open('Netz- und Hochspannung kommt nicht auf die Platine', 'Fertige, geprüfte Geräte außerhalb verwenden; Anschluss durch eine Elektrofachkraft.')
    if (v >= p.vMin * 0.98 && v <= p.vMax * 1.02 || near(nom, v, 0.03)) return yes('Eingangsspannung')
    if (r.rails.some(x => near(x, v, 0.02))) return yes('Versorgungsschiene')
    if (near(r.motorVoltage, v) && has(c, 'j_esc1')) return taken('Spannung der Motoren; die Regler hängen direkt am Akku, nicht an der Platine')
    if (near(r.motorVoltage, v)) return c.plan.blocks.some(b => /^motor/.test(b.block.id)) ? yes('Motorspannung') : open('kein passender Motortreiber im Plan', 'Fertiges Motortreiber-Modul außen anschließen.')
    // Regler hängen direkt am Akku, ein Schrittmotortreiber regelt den Strom: Beide Nennspannungen muss die Platine nicht liefern
    if (/schrittmotor|stepper|nema/.test(around) && has(c, 'stepper') && v < p.vMin) return taken('Nennspannung des Schrittmotors; der Treiber begrenzt den Strom, nicht die Spannung')
    if (near(r.anaRange, v) && has(c, 'ana_in')) return yes('Messbereich der Analogeingänge')
    if (near(r.loadVoltage, v)) return taken('Lastspannung – siehe Hinweise')
    if (/relais|kontakt/.test(around) && v <= 30 && has(c, 'relay')) return taken('Spannung am Relaiskontakt')
    return miss('V', 'keiner Versorgung zugeordnet', HAND)
  }
  if (/^(?:m?a|amp\w*|milliampere)$/.test(u)) {
    const a = /^m/.test(u) ? v / 1000 : v
    if (near(r.loadCurrentWish, a) && !near(r.loadCurrent, a)) return miss('A', `gebaut für höchstens ${String(r.loadCurrent ?? 0.5).replace('.', ',')} A`, 'Last über externes Schütz oder Leistungsmodul schalten.')
    if (near(r.loadCurrent, a) && r.features.includes('load')) return a <= loadLimit(r) ? yes('Strom je Lastausgang') : miss('A', 'mehr, als der Lastschalter im Baukasten schafft', 'Last über externes Schütz oder Leistungsmodul schalten.')
    if (near(r.relayAmps, a)) return yes('Strom je Relaiskontakt')
    if (near(r.motorRun, a) && !near(r.motorCurrent, a)) return yes('Dauerstrom des Motors')
    if (near(r.motorCurrent, a)) return a <= (r.motorDrive === 'single' ? LIMITS.brushedA : has(c, 'motor_big') ? VNH5019.amps : has(c, 'motor_hv') ? near(motorRunAmps(r), a) ? DRV8871.amps : DRV8871.peak : LIMITS.drv8833A) && r.features.includes('motor') ? yes(r.motorRun === undefined && r.motorPeak === undefined ? 'Motorstrom, als Dauerstrom gerechnet' : 'Motorstrom') : miss('A', 'über der Grenze des Motortreibers', 'Fertiges Motortreiber-Modul außen anschließen.')
    if (near(r.railCurrent, a)) return a <= LIMITS.railA ? yes('Strom der Schiene') : miss('A', `Regler schafft ${LIMITS.railA} A`, handFor(''))
    if (r.railCurrent && a > r.railCurrent && r.mcu === 'none') return miss('A', `gebaut für höchstens ${String(r.railCurrent).replace('.', ',')} A`, 'Regler durch einen stärkeren ersetzen, Leiterbahnen und Klemme anpassen.')
    if (near(r.stepperCurrent, a) && has(c, 'stepper')) return yes('Strom je Phase des Schrittmotors')
    if (near(r.pixelCurrent, a) && has(c, 'ledstrip')) return yes('Strom des LED-Streifens')
    if (near(r.senseCurrent, a) && r.extras?.includes('isense')) return a <= SENSE_MAX_A ? yes('Strom durch die Messung') : miss('A', `der Messwiderstand trägt ${SENSE_MAX_A} A`, 'Kleineren Messwiderstand mit mehr Leistung und stärkere Klemmen von Hand einsetzen.')
    if (r.features.includes('load') && r.counts.load > 1 && r.relayAmps === undefined && a < (r.loadCurrent ?? 0.5)) return yes(`Lastausgang, ausgelegt für ${String(r.loadCurrent ?? 0.5).replace('.', ',')} A`)
    if (/sicherung|fuse|ladestrom/.test(around)) return taken('Angabe zur Versorgung – mit net_currents vergleichen')
    // „24 V 3 A Netzteil", „über USB-C 3A": Das liefert die Quelle; entscheidend ist, ob es reicht
    if (/netzteil|versorgung|(?:über|per|via|aus|von|mit|strom)\s+(?:de[mr]\s+)?usb/.test(around)) { const need = sourceNeed(c.plan); return need > a * 1.02 ? open(`die Quelle liefert weniger als die gerechneten ${String(Math.round(need * 10) / 10).replace('.', ',')} A`, 'Stärkeres Netzteil nehmen oder Verbraucher begrenzen (net_currents).') : taken(`liefert die Quelle, gerechnet sind bis zu ${String(Math.round(need * 10) / 10).replace('.', ',')} A`) }
    return miss('A', 'keinem Ausgang und keiner Schiene zugeordnet', HAND)
  }
  if (/^(?:m?w|watt|kw)$/.test(u)) return r.features.includes('load') && r.loadCurrent && near(v / nom, r.loadCurrent, 0.15) ? yes('in Strom je Ausgang umgerechnet') : open('Leistung ist nirgends nachgewiesen', 'Strom = Leistung / Spannung rechnen und mit set_net_rules eintragen.')
  if (/^(?:mm|cm)$/.test(u)) { const mm = u === 'cm' ? v * 10 : v; return near(r.board.w, mm) || near(r.board.h, mm) ? yes('Platinenmaß') : open('Maß nicht verwendet', 'set_outline oder Lage von Hand.') }
  if (/^(?:m|meter)$/.test(u) && r.extras?.includes('pixel') && near(stripIn(r.summary)?.len, v)) return yes('Streifenlänge, daraus die Zahl der LEDs')
  if (/^(?:m|meter)$/.test(u) && r.features.includes('load') && near(stripIn(r.summary)?.len, v)) return yes('Streifenlänge, für die Schätzung des Stroms')
  if (/^(?:m|meter)$/.test(u)) return open('Leitungslänge ist nicht berücksichtigt', 'Bei langen Leitungen Busschutz und Spannungsabfall prüfen (calc_trace).')
  if (/^(?:mah|ah)$/.test(u)) return taken('Akkukapazität – nur für die Laufzeitschätzung')
  if (/^(?:°c|grad)$/.test(u) && has(c, 'ntc_in', 'env', 'i2c') && /regel|halten|hält|heiz|kühl|sollwert|thermostat|einschalt|ausschalt/.test(c.t)) return taken('Schalt- oder Sollwert, steht in der Firmware')
  if (/^(?:°c|grad)$/.test(u)) return open('Temperaturbereich wird nicht nachgewiesen', 'Temperaturbereich der Bauteile im Datenblatt prüfen, Wärmerechnung im BoardLab-Fenster.')
  if (/^(?:hz|khz|mhz|ghz)$/.test(u)) return r.extras?.includes('signal') ? taken('Signaleingang – Grenzfrequenz siehe Entscheidungen') : r.pwm ? taken('PWM-Frequenz stellt die Firmware ein') : open('Frequenz keiner Funktion zugeordnet', handFor(''))
  if (/^(?:s|sek\w*|min\w*|h|std|stunden?|tage?n?|wochen?|monate?n?|jahre?n?)$/.test(u)) return taken('Zeitangabe – Sache der Firmware bzw. der Laufzeitschätzung')
  if (/^(?:ohm|ω)$/.test(u)) { const k = v >= 1000 ? `${String(v / 1000).replace('.', '(?:[.,]|k)')}\\s*k` : `${v}`; if (c.plan.blocks.some(b => b.block.parts.some(p => new RegExp(`^${k}(?!\\d)`, 'i').test(p.value) && /:R/.test(p.symbol)))) return yes('Widerstand im Plan') }
  if (/^(?:ohm|ω)$/.test(u)) return open('Widerstandswert nicht verwendet', 'Bauteilwert mit set_part_fields setzen.')
  return open('Angabe nicht verwendet', HAND)
}
const UNIT = /(?<![a-wyzäöüß\d.,-]|[a-zäöüß]x)(-?\d+(?:[.,]\d+)?)\s*-?\s*(volt|kv|v|milliampere|ampere|amps?|mah|ah|ma|a|watt|mw|kw|w|mm|cm|meter|m|°c|grad|khz|mhz|ghz|hz|ohm|Ω|sekunden?|sek|minuten?|min|stunden?|std|h|tagen?|tage?|wochen?|monaten?|monate?|jahren?|jahre?)(?![\wäöüß°])/gi
/** „potentialfrei" meint bei Relais und Schaltern nur den trockenen Kontakt; eine getrennte Seite verlangt erst „galvanisch" oder ein potentialfreier Eingang oder Bus */
const dryOnly = (t: string): boolean => /poten[tz]ialfrei/.test(t) && !/galvanisch|poten[tz]ialfrei\w*\s+(?:\w+\s+)?(?:eing[aä]ng|bus|can|rs-?485|signal|versorgung|spannung)/.test(t)
/** Welche geplante Funktion genau n-mal vorkommt */
const sameCount = (r: Requirements, n: number): string | undefined => {
  const c = r.counts, x = r.extras ?? [], f = r.features
  return ([...IO_IDS.map(id => [x.includes(id), ioCount(r, id), IO_NAMES[id][1]] as const), [x.includes('inputs'), c.input ?? 4, 'Eingänge'], [f.includes('load'), c.load, r.relayAmps !== undefined ? 'Relais' : 'Lastausgänge'], [f.includes('motor'), c.motor, 'Motorausgänge'], [x.includes('button'), c.button ?? 1, 'Taster']] as [boolean, number, string][]).filter(([on, k]) => on && k === n).map(([, k, name]) => `${k} ${name}`)[0]
}
/** Räume, Behälter und Geräte, um die es geht, ohne dass sie auf die Platine gehören */
const PLACE = /^(?:(?:heiz)?kessel|boiler|(?:warmwasser|puffer|wasser)?speicher|(?:kühl|gefrier|schalt)?schrank|gefriertruhe|(?:gewächs|garten|treppen)?haus|raum|zimmer|(?:heizungs)?keller|garage|stall|beet|becken|teich|pool|aquarium|terrarium|(?:wasser)?tank|zisterne|ofen|etage|stockwerk|wohnung)$/i
const COUNTED = /(?<![\wäöüß.,-])(\d{1,3}|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn)\s*x?\s+([A-Za-zÄÖÜäöüß][\wÄÖÜäöüß-]{2,})/g
const TYPE = /(?<![\w-])([A-Z]{2,}[A-Z0-9]*-?\d{2,}[A-Z0-9-]*|(?:bm[ep]|sht|mpu|lsm|icm|qmi|ssd13|sh11|pn5|ds3|vl53|tsl|veml|ina|tmc|drv|sx12|bq2|max|mcp)\d+[a-z0-9]*)(?![\w-])/g

/** Steckerarten: im Wunsch, Bezeichnung, an den Bauteilen des Plans */
const PLUGS: [RegExp, string, RegExp][] = [
  [/\busb[- ]?(?:typ[- ]?|type[- ]?)?c\b|\btyp(?:e)?-c\b/g, 'USB-C-Buchse', /USB_C|Type-?C/i], [/\bmicro-?\s?usb\b|\busb[- ]micro\b/g, 'Micro-USB-Buchse', /USB_Micro|RaspberryPi_Pico/i], [/\bmini-?\s?usb\b/g, 'Mini-USB-Buchse', /USB_Mini/i], [/\busb-?a\b/g, 'USB-A-Buchse', /USB_A/i],
  [/hohl(?:stecker|buchse)\w*|\bdc-?\s?buchse\w*|barrel/g, 'DC-Hohlbuchse', /Barrel/i], [/\bjst\b/g, 'JST-Stecker', /JST/i], [/\bxt-?[369]0\b/g, 'XT-Stecker', /AMASS|XT[369]0/i], [/schraub(?:klemm|anschl)\w*/g, 'Schraubklemme', /TerminalBlock|Screw_Terminal/i],
  [/feder(?:kraft)?klemm\w*|\bwago\b/g, 'Federklemme', /WAGO|Spring|PTSA/i], [/(?:stift|buchsen)leiste\w*|pinheader|pin-?leiste\w*/g, 'Stiftleiste', /PinHeader|PinSocket|Conn_/i], [/klinken?(?:buchse|stecker)\w*/g, 'Klinkenbuchse', /Jack_3|Audio/i]
]
const CORE = /^(?:usb(?:-?c)?|i2c|spi|uart|can|rs-?485|wlan|wifi|ble|gnd|pwm|tvs|m[2-6]|ip\d\d)$/i
/** Versteht der Parser das Wort (Funktion, Ergänzung, „fehlt im Baukasten") oder eine Geräteart? Dann zählt coverage() es schon. */
function known(word: string): boolean {
  const p = parseRequirements('2 ' + word)
  return p.req.features.length > 0 || !!p.req.extras?.length || !!p.req.missing?.length || p.known.some(k => !/^(?:name|features)$/.test(k)) || !!controllerInText(word) || !!findController(word.toLowerCase())
}

/** Alles aus dem Wunsch, was coverage() nicht zählt: Zahlen, Typnummern, Begriffe, unbekannte Hauptwörter */
export function wishItems(text: string, req: Requirements, plan: DesignPlan, answers: ReadonlyMap<string, string> = new Map(), board?: Board): WishItem[] {
  text = unitDigits(dropLater(thousands(text)))   // ein späterer Ausbau ist nicht verlangt, er steht bei den Annahmen; „drei Ampere" sind 3 Ampere
  const c: Ctx = { t: text.toLowerCase(), req, plan, answers, ...(board ? { board } : {}) }, out: WishItem[] = [], taken2: [number, number][] = []
  const add = (i: WishItem) => { if (!out.some(x => x.what === i.what)) out.push(i) }
  const warm = req.ambient === undefined ? undefined : ambientSaid(text)
  if (warm) { const tail = /^[a-zäöüß]*(?:\s+(?:heiß|warm)\w*(?:\s+(?:wird|werden|ist|sein))?)?/.exec(c.t.slice(warm.at + warm.quote.length))![0].length; taken2.push([warm.at, warm.at + warm.quote.length + tail]); out.push({ what: text.slice(warm.at, warm.at + warm.quote.length + tail), ...taken(`gerechnet wird mit ${req.ambient} °C Umgebung`) }) }
  const free = (a: number, b: number) => !taken2.some(([x, y]) => a < y && b > x)
  // „ohne Poti", „kein Servo": nicht gewünscht
  const negated = (a: number) => /(?<![a-zäöüß])(?:ohne|kein\w*|nicht|statt)\s+(?:[\wäöüß-]+\s+)?$/.test(c.t.slice(Math.max(0, a - 26), a))
  const typed = new Set<string>()
  const mixed = /[a-zäöüß,]\s+[A-ZÄÖÜ][a-zäöüß]{2,}/.test(text)
  // Ausdrücklich genannter Typ, gebaut wird ein anderer derselben Art: sagen, sonst passt die Bibliothek der Firmware nicht
  for (const [re, built] of FAMILIES) for (const m of c.t.matchAll(new RegExp(`(?<![\\w-])(?:${re.source})(?![\\w-])`, 'g'))) {
    const w = m[0].replace(/[^a-z0-9]/g, ''), values = plan.blocks.flatMap(b => b.block.parts.map(p => p.value)), same = values.some(v => { const x = v.toLowerCase().replace(/[^a-z0-9]/g, ''); return x.startsWith(w) || w.startsWith(x) && x.length >= 5 }), other = values.find(v => built.test(v))
    if (same || !other || negated(m.index!)) continue
    typed.add(m[0]); add({ what: m[0].toUpperCase(), ...open(`gebaut wird ${other}: gleiche Aufgabe, aber andere Register, Anschlüsse oder Grenzwerte`, `Firmware und Stückliste auf ${other} auslegen. Muss es der ${m[0].toUpperCase()} sein: ${PART}`) })
  }
  for (const k of CONCEPTS) for (const m of c.t.matchAll(k.re)) {
    const a = m.index!, b = a + m[0].length
    if (!free(a, b)) continue
    if (k.loose && (negated(a) || !k.check(c, m[0]))) continue
    taken2.push([a, b])
    if (negated(a)) continue
    const v = k.check(c, m[0])
    if (v) add({ what: k.what, ...v, ...(k.unknown && v.state === 'offen' ? { unknown: true } : {}) })
  }
  // genannte Steckerart gegen die gebaute
  const parts = plan.blocks.flatMap(b => b.block.parts.map(p => `${p.footprint} ${p.symbol} ${p.value}`)).join(' ')
  for (const [re, what, built] of PLUGS) for (const m of c.t.matchAll(re)) if (!negated(m.index!) && free(m.index!, m.index! + m[0].length) && !built.test(parts)) {
    taken2.push([m.index!, m.index! + m[0].length])
    const got = PLUGS.filter(p => p[1] !== what && p[2].test(parts) && (/USB/.test(what) === /USB/.test(p[1]))).map(p => p[1])
    add({ what, ...open(`gebaut ist ${got.join(', ') || 'keine'}`, /USB-C/.test(what) && req.mcu.startsWith('pico') ? 'Das Pico-Modul bringt Micro-USB mit. Einen anderen Controller mit eigener USB-C-Buchse wählen (ESP32-S3) oder ein Pico-kompatibles Modul mit USB-C einsetzen.' : `Stecker tauschen: ${PART}`) })
  }
  for (const m of c.t.matchAll(PARTS)) {
    const a = m.index!, b = a + m[0].length, w = m[0]
    if (!free(a, b) || negated(a) || known(w) || DEVICES.some(d => d.re.test(w))) continue
    // Lichtfühler am Analogeingang: Die Speiseklemme und der Eingang sind da, der Teiler gehört dazu
    if (/^(?:\bldr|fotodiode|photodiode|fototransistor|lichtsensor|helligkeitssensor)/.test(w) && has(c, 'ana_in')) { taken2.push([a, b]); add({ what: text.slice(a, b), ...taken('am Analogeingang gegen dessen Teiler, misst nur grob hell und dunkel; genauer mit einem Widerstand um 10 kΩ vom Eingang nach Masse') }); continue }
    // „Makro-Tastatur, 8 Taster": Die Taster sind die Tastatur
    if (/^(?:tastatur|tastenfeld|keypad)/.test(w) && has(c, 'button') && /tast(?:e|er|en)(?![a-zäöüß])|kn[oö]pf/.test(c.t)) { taken2.push([a, b]); add({ what: text.slice(a, b), ...yes(`${req.counts.button ?? 1} Taster`) }); continue }
    // „Eingänge für 5 Lichtschranken": Das Gerät hängt außen, der Anschluss dafür ist gebaut
    if (/(?:eing[aä]ng|ausg[aä]ng|anschl[uü]ss|klemme|stecker)\w*\s+für\s+[^.;,]{0,20}$/.test(c.t.slice(Math.max(0, a - 50), a))) continue
    taken2.push([a, b]); add({ what: text.slice(a, b).replace(/^./, x => x.toUpperCase()), ...open('kein Baustein dafür, fehlt auf der Platine', PART) })
  }
  // „20x15 mm": ein Maß
  for (const m of c.t.matchAll(/(\d+(?:[.,]\d+)?)\s*(?:mm|cm)?\s*(?:x|×|mal)\s*(\d+(?:[.,]\d+)?)\s*(mm|cm)/g)) {
    const k = m[3] === 'cm' ? 10 : 1, w = num(m[1]) * k, h = num(m[2]) * k
    taken2.push([m.index!, m.index! + m[0].length])
    add({ what: `${m[1]} × ${m[2]} ${m[3]}`, ...(near(req.board.w, w) && near(req.board.h, h) ? yes('Platinenmaß') : open('die Platine wird anders als gewünscht', 'Weniger Funktionen oder kleinere Bauformen wählen, dann set_outline.')) })
  }
  for (const m of text.matchAll(UNIT)) {
    const a = m.index!, b = a + m[0].length
    if (!free(a, b)) continue
    taken2.push([a, b])
    if (negated(a)) continue
    add({ what: m[0].trim(), ...numberState(num(m[1]), m[2], c.t.slice(Math.max(0, a - 25), b + 25), c, isRated(c.t, a, b)) })
  }
  for (const m0 of text.matchAll(TYPE)) {
    // „bme680" klein geschrieben ist derselbe Baustein
    const a = m0.index!, b = a + m0[0].length, m = [m0[0].toUpperCase(), m0[1].toUpperCase()]
    if (!free(a, b) || CORE.test(m[1])) continue
    taken2.push([a, b])
    if (typed.has(m[1].toLowerCase())) continue
    const id = controllerInText(m[1]), w = m[1].toLowerCase().replace(/[^a-z0-9]/g, '')
    if (/^(?:ESP|EPS)-?\d+$/.test(m[1]) && req.mcu.startsWith('esp')) continue   // „ESP32" ohne Variante zählt coverage() als Mikrocontroller
    if (id) { if (id !== req.mcu && !req.mcuWish) add({ what: m[1], ...open(`gebaut wird ${controllerById(req.mcu)?.short ?? 'ohne Mikrocontroller'}`, 'Controller über answers entscheiden.') }); continue }
    const inPlan = plan.blocks.some(x => x.block.parts.some(p => (p.value + p.symbol).toLowerCase().replace(/[^a-z0-9]/g, '').includes(w)))
    // Der Nutzer hat ein anderes Treibermodul genommen: erfüllt, die Abweichung führt mainGaps
    if (!inPlan && /^(?:tmc22\d\d|a4988|drv8825)$/.test(w) && (req.extras as string[] | undefined)?.includes('stepper')) { add({ what: m[1], ...yes(`als ${req.stepperType ?? 'anderes'}-Modul im selben Steckplatz`) }); continue }
    if (inPlan) add({ what: m[1], ...yes('im Plan') })
    else if (/^(?:BM[EP]|SHT|MPU|LSM|ICM|QMI|SSD13|SH11|PN532|DS3231|VL53|TSL|VEML|INA)/i.test(m[1])) add({ what: m[1], ...(has(c, 'i2c') ? taken('als Modul am I²C-Stecker, nicht auf der Platine') : open('nicht auf der Platine und kein I²C-Stecker eingeplant', `place_block "i2c" für ein Modul, oder das IC setzen: ${PART}`)) })
    else if (!known(m[1])) add({ what: m[1], ...open('kein Baustein dafür', PART), unknown: true })
  }
  for (const m of text.matchAll(COUNTED)) {
    const n = EIN[m[1].toLowerCase()] ?? Number(m[1]), w = m[2], a = m.index!, b = a + m[0].length
    if (/^(?:plus|minus|masse)$/i.test(w) && /^[- ]?schalt/i.test(text.slice(b))) continue // „4 Plus schaltende Ausgänge" zählt coverage() als Lastausgänge
    if (/^(?:pro|je|per)$/i.test(w) && stripIn(text)) continue // „60 pro Meter"
    if (/^stränge?n?$/i.test(w) && req.counts.strip === n) continue // „4 Stränge mit je 50 LEDs" sind Datenausgänge
    if (!free(a, b) || (/^[a-zäöü]/.test(w) && (mixed || ADJ.test(w))) || LOWER_SKIP.test(w.toLowerCase()) || FILLER.has(w.toLowerCase()) || known(w) || DEVICES.some(d => d.re.test(w.toLowerCase())) || /^(?:lagen?|layer|zellen?|platinen?|kan[aä]l|pins?$|adern?$|pole?n?$)/i.test(w)) continue
    taken2.push([a, b])
    // „an zwei Stellen messen", „für 3 Kühlschränke": Ort oder Zweck, und genau so viele Ein- oder Ausgänge sind geplant
    const many = n > 1 && /(?:^|\s)(?:an|in|bei|für|von|auf)\s+(?:den\s+|die\s+|meine[nr]?\s+|unsere[nr]?\s+)?$/i.test(text.slice(Math.max(0, a - 16), a)) ? sameCount(req, n) : undefined
    if (n === 1 && PLACE.test(w)) { add({ what: `${n} ${w}`, ...taken('nur als Ort oder Zweck gelesen'), place: true }); continue }
    add(many ? { what: `${n} ${w}`, ...taken(`${many} im Plan, je einer`) } : { what: `${n} ${w}`, ...open('keinem Baustein zugeordnet', PART), unknown: true })
  }
  // alles Übrige: Was niemand gehört hat, steht mit Zitat da (unheard.ts)
  const heard = unheard(text, req, plan, answers, taken2, w => DEVICES.some(d => d.re.test(w)))
  for (const u of heard.open) out.push({ what: u.quote, ...open('nicht zugeordnet', 'Den Nutzer fragen, ob das auf die Platine gehört.'), word: true, ...(u.needs ? { needs: u.needs } : {}) })
  for (const k of heard.kept) out.push({ what: k, ...taken('eingehalten'), kept: true })
  for (const p of heard.soft) out.push({ what: p, ...taken('nur als Beschreibung gelesen'), place: true })
  return out
}

/** Was der Nutzer bei den Annahmen sehen muss: als unwichtig Eingestuftes, fremde Zuordnungen und Ortsangaben */
export function wishAssumptions(text: string, req: Requirements, plan: DesignPlan, answers: ReadonlyMap<string, string>): { field: string; text: string }[] {
  const items = wishItems(text, req, plan, answers), { settled } = settle(items.filter(i => i.word).map(i => ({ quote: i.what, ...(i.needs ? { needs: i.needs } : {}) })), notesOf(answers), plan), at = items.filter(i => i.place).map(i => `„${i.what}"`)
  return [...settled.map(n => ({ field: 'wunsch', text: `„${n.quote}" im Wunsch: ${n.as === 'unwichtig' ? 'ohne Bedeutung für die Platine' : n.as === 'geht_nicht' ? 'geht nicht' : 'umgesetzt laut Assistent'} (${n.reason})` })), ...(at.length ? [{ field: 'wunsch', text: `Nur als Ort, Zweck oder Eigenschaft gelesen, nicht gebaut: ${at.join(', ')}` }] : []), ...(items.some(i => i.kept) ? [{ field: 'wunsch', text: `Weggelassen wie gewünscht: ${items.filter(i => i.kept).map(i => `„${i.what}"`).join(', ')}` }] : [])]
}

/** Akku im Spiel – auch einer an der Eingangsklemme (Bleiakku, mehrzelliger LiPo) */
const PACK = /blei[a-zäöü]*|\bagm\b|autobatterie|bordbatterie|\d\s?s\b[^.;,]{0,12}(?:li|akku)|(?:li-?ion|lipo|lifepo4?|akku)[^.;,]{0,12}\d\s?s\b|(?<![a-zäöü])(?:akku|batterie)\w*/i
/** Gefahren, die der Nutzer vor der Bestellung sehen muss: Tiefentladung und Kurzschluss getrennt, dazu jede Warnung des Plans dieser Art */
export function risks(req: Requirements, plan: DesignPlan, answers: ReadonlyMap<string, string>): { what: string; why: string; how: string }[] {
  const out: { what: string; why: string; how: string }[] = [], has = (re: RegExp) => plan.blocks.some(b => re.test(b.block.id))
  const cell = req.power.source === 'battery', pack = req.power.source === 'dc' && (PACK.test(req.summary.replace(/(?:ohne|kein\w*|statt)\s+(?:akku|batterie)\w*/gi, ' ')) || [...answers].some(([f, v]) => /^power/.test(f) && /akku|batterie/i.test(v)))
  const own = /^ja, Zelle mit eingebautem Schutz/.test(answers.get('sensor.schutz') ?? ''), ptc = plan.blocks.some(b => b.block.parts.some(p => /polyfuse|fuse/i.test(p.symbol)))
  const fuse = plan.warnings.find(w => /^Akkuleitung absichern/.test(w))
  if ((cell || pack) && !own) {
    if (!has(/^bat_(?:guard|watch)$/)) out.push({ what: 'Tiefentladung', why: 'nichts auf der Platine trennt den Akku, wenn er leer ist', how: req.extras?.includes('vsense') ? 'Die Akkuspannung wird gemessen: Die Firmware muss rechtzeitig abschalten; sicherer ist ein Akku mit eingebauter Abschaltung.' : 'Akku mit eingebauter Abschaltung verwenden oder Akkuspannung messen (extras vsense) und in der Firmware abschalten.' })
    if (!has(/^bat_(?:guard|fuse)$/) && !ptc) out.push({ what: 'Kurzschlussschutz am Akku', why: fuse ? fuse.replace(/^Akkuleitung absichern:\s*/, '').replace(/\.$/, '') : 'keine Sicherung zwischen Akku und Platine', how: fuse ?? 'Schmelzsicherung passend zum Strom und zum Kabelquerschnitt nahe am Pluspol des Akkus in die Leitung setzen.' })
  }
  // Eine PTC, die niemand verlangt hat, ist kein unerfüllter Wunsch: Die Warnung steht als Gefahr da, die der Nutzer entscheidet (hazards.ts)
  const noPtc = (w: string) => /^Eingangsschutz ohne PTC/.test(w) && !/sicherung|\bptc\b|polyfuse/i.test(req.summary)
  for (const w of plan.warnings) if (w !== fuse && !noPtc(w) && !/^Große Ströme/.test(w) && /sicherung|kurzschlu|tiefentlad|brennt|überhitz|zu heiß/i.test(w)) { const what = w.split(':')[0].slice(0, 80); const rest = w.slice(what.length).replace(/^:\s*/, ''); out.push({ what, why: rest.replace(/\.$/, '') || 'Warnung des Plans', how: rest || w }) }
  return out
}

/** Abdeckung des ganzen Auftrags: erkannte Funktionen, der Rest des Satzes und was Antworten offenlassen */
export interface FullCoverage extends Coverage {
  /** übernommen, aber nur angenommen */
  assumed: string[]
  /** Satzteile des Wunsches, die nichts auf der Platine erfüllt und die niemand zugeordnet hat */
  unassigned: Unheard[]
  /** genannte Ströme und Spannungen, die nichts auf der Platine erfüllt – sperren die Freigabe */
  unmet?: { unit: 'A' | 'V'; text: string }[]
  /** offene Punkte mit dem Weg von Hand */
  by_hand: { what: string; how: string }[]
}
export function fullCoverage(req: Requirements, plan: DesignPlan, dropped: string[] = [], answers: ReadonlyMap<string, string> = new Map(), board?: Board, /** Wunschmaß behalten, aber die Bauteile passen nicht: Begründung */ tight = '', /** Felder in answers, die BoardLab angenommen hat, ohne zu fragen */ guess: readonly string[] = []): FullCoverage {
  const base = coverage(req, plan.blocks.map(b => b.block.id), dropped), items = wishItems(req.summary, req, plan, answers, board)
  const done = [...base.done], open = [...base.open], assumed: string[] = [...base.assumed ?? []]
  const hand: { what: string; how: string }[] = base.open.map(o => { const what = o.replace(/\s*\(.*$/, ''); return { what, how: /^Mikrocontroller/.test(what) ? 'Mit new_project beginnen und den Controller aus der vollen Bibliothek mit schematic_apply setzen (Beschaltung nach Datenblatt).' : /^Sensor/.test(what) ? 'Klimasensor BME280 auf der Platine: requirements extras env. Oder place_block "i2c" für ein Fühlermodul.' : handFor(what) } })
  for (const i of items) {
    if (i.word || i.place || i.kept) continue
    const line = i.why ? `${i.what} (${i.why})` : i.what
    if (i.state === 'umgesetzt') { if (!done.includes(line)) done.push(line) } else if (i.state === 'angenommen') assumed.push(line)
    else if (!open.some(o => o.startsWith(i.what))) { open.push(line); hand.push({ what: i.what, how: i.hand ?? PART }) }
  }
  // nicht gehörte Satzteile samt den Zuordnungen des Assistenten; „umgesetzt" ist seine Aussage, kein Nachweis – deshalb angenommen
  const notes = settle(items.filter(i => i.word).map(i => ({ quote: i.what, ...(i.needs ? { needs: i.needs } : {}) })), notesOf(answers), plan)
  // steht schon als „fehlt im Baukasten" da: nicht doppelt führen
  notes.open = notes.open.filter(u => !open.some(o => { const l = o.replace(/\s*\(.*$/, '').toLowerCase(); return l.length > 3 && (l.includes(u.quote.toLowerCase()) || u.quote.toLowerCase().includes(l)) }))
  for (const n of notes.settled) if (n.as === 'geht_nicht') { open.push(`„${n.quote}" (geht nicht: ${n.reason})`); hand.push({ what: `„${n.quote}"`, how: `Laut Zuordnung nicht möglich: ${n.reason}` }) }
    else assumed.push(`„${n.quote}" (${n.as === 'unwichtig' ? 'ohne Bedeutung für die Platine' : `durch ${plan.blocks.find(b => b.block.id === n.block || b.block.title === n.block)!.block.title}`}: ${n.reason})`)
  for (const u of notes.open) { open.push(`Nicht zugeordnet: „${u.quote}"${u.rejected ? ` (Zuordnung abgelehnt: ${u.rejected})` : u.needs ? ` (nötig: ${u.needs})` : ''}`); hand.push({ what: `„${u.quote}"`, how: u.needs ? `Nötig: ${u.needs}. Mit plan_design und passenden requirements ergänzen, sonst über wish_notes zuordnen.` : 'Den Nutzer fragen, ob das auf die Platine gehört, dann über wish_notes zuordnen.' }) }
  for (const o of openFromAnswers(answers)) if (!open.some(x => x.startsWith(o.what) || o.what.startsWith(x.replace(/\s*\(.*$/, '')))) { open.push(`${o.what} (${guess.includes(o.field) ? 'von BoardLab angenommen, nicht nachgefragt' : 'laut Antwort gewünscht'}; nicht automatisch gebaut)`); hand.push({ what: o.what, how: o.hand }) }
  // Antworten, die ein Relais verlangen: Ein Lastausgang schaltet nur Spannung, ein potentialfreier Kontakt ist er nicht
  const relay = wantsFromAnswers(answers).find(w => w.key === 'relay'), relays = relay ? board ? builtFacts(board).relay : relayPlanned(plan.blocks) : 0
  if (relay && relays < relay.n!) {
    open.push(`Relais mit potentialfreiem Kontakt (${relays} von ${relay.n}; der Lastausgang schaltet nur die Versorgungsspannung nach Masse)`)
    hand.push({ what: 'Relais mit potentialfreiem Kontakt', how: `Kleinrelais mit einer Spule für die Eingangsspannung außen an die Klemme des Lastausgangs anschließen, seinen Kontakt an den Tastereingang. Den Lastausgang nie direkt an einen fremden Tastereingang legen. Oder das Relais auf die Platine setzen: ${PART}` })
  }
  for (const r of risks(req, plan, answers)) if (!open.some(o => o.startsWith(r.what))) { open.push(`${r.what} (${r.why})`); hand.push({ what: r.what, how: r.how }) }
  // gewünschtes Maß gegen das gebaute
  if (board && req.board.w && req.board.h) {
    const w = board.bbox.maxX - board.bbox.minX, h = board.bbox.maxY - board.bbox.minY, d = (v: number) => String(Math.round(v * 10) / 10).replace('.', ',')
    if (Math.abs(w - req.board.w) > 1 || Math.abs(h - req.board.h) > 1) { open.push(`Platinenmaß ${d(req.board.w)} × ${d(req.board.h)} mm (gebaut ${d(w)} × ${d(h)} mm)`); hand.push({ what: 'Platinenmaß', how: 'set_outline auf das Wunschmaß, Bauteile mit place_parts verteilen.' }) }
  }
  if (tight && !open.some(x => x.startsWith('Platinenmaß'))) { open.push(`Platinenmaß (${tight})`); hand.push({ what: 'Platinenmaß', how: 'Größer bauen oder Funktionen weglassen; der Nutzer entscheidet.' }) }
  // freigegebene Löcher, die auf der Platine fehlen: Sonst hielte der Nutzer die Annahme für erfüllt
  if (board && /Löcher M3/.test(answers.get('befestigung') ?? '') && onBoard(board).holes < 2 && !open.some(x => x.startsWith('Befestigungslöcher'))) { open.push('Befestigungslöcher (freigegeben, auf der Platine sind noch keine)'); hand.push({ what: 'Befestigungslöcher M3', how: 'add_hole mit size "M3" und corners 4.' }) }
  const total = done.length + assumed.length + open.length
  return {
    done, open, assumed, unassigned: notes.open, ...(items.some(i => i.unmet) ? { unmet: items.filter(i => i.unmet).map(i => ({ unit: i.unmet!, text: `${i.what} (${i.why})` })) } : {}), by_hand: hand, covered: done.length, total, complete: open.length === 0,
    text: `Auftrag abgedeckt: ${done.length} von ${total}` + (assumed.length ? `, ${assumed.length} angenommen` : '') + (open.length ? ` – nicht umgesetzt: ${open.join('; ')}` : '')
  }
}
